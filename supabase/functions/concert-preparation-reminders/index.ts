// concert-preparation-reminders : rappels de checklist J-14 / J-7 / J-1.
// Appelée une fois par jour par pg_cron (supabase/ops/concert_preparation_reminders_cron.sql).
// BAR-6 : accès réservé à la tâche planifiée (x-cron-secret) ou à la clé service-role.
// BAR-335 : échéances en jours calendaires Europe/Paris, concerts annulés ou
// refusés exclus, anti-doublon par réservation atomique avant l'envoi.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";
import webpush from "npm:web-push@3.6.7";
import { isAuthorizedSchedulerCall } from "../_shared/security.ts";
import {
  buildReminderPayload,
  isRemindableConcertStatus,
  parisCalendarDaysBetween,
  parisDateKey,
  REMINDER_COLUMNS,
  reminderLabel,
  reminderOffsetFor,
  type MemberReminderStatus,
  type ReminderOffsetDays,
  selectMembersToRemind,
} from "../_shared/preparationReminders.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SLACK_WEBHOOK_URL = Deno.env.get("SLACK_WEBHOOK_URL") ?? "";
const WEB_PUSH_PUBLIC_KEY = Deno.env.get("WEB_PUSH_PUBLIC_KEY") ?? "";
const WEB_PUSH_PRIVATE_KEY = Deno.env.get("WEB_PUSH_PRIVATE_KEY") ?? "";
const WEB_PUSH_SUBJECT = Deno.env.get("WEB_PUSH_SUBJECT") ?? "mailto:admin@example.com";
// BAR-6 : secret partagé avec la tâche planifiée (en-tête x-cron-secret).
const CRON_SECRET = (Deno.env.get("CRON_SECRET") ?? "").trim();

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

if (WEB_PUSH_PUBLIC_KEY && WEB_PUSH_PRIVATE_KEY) {
  webpush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY);
}

type Subscription = {
  id: string;
  app_user_email: string;
  endpoint: string;
  expiration_time: string | null;
  p256dh: string;
  auth: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function postSlack(text: string) {
  if (!SLACK_WEBHOOK_URL) return;
  await fetch(SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

/**
 * Réserve le rappel (concert, membre, échéance) AVANT l'envoi : la mise à jour
 * conditionnelle « colonne encore vide » est atomique côté Postgres, donc deux
 * exécutions simultanées ou successives ne peuvent pas envoyer deux fois.
 */
async function claimReminder(concertId: string, memberEmail: string, offsetDays: ReminderOffsetDays): Promise<boolean> {
  const column = REMINDER_COLUMNS[offsetDays];
  const { error: insertError } = await supabase
    .from("concert_preparation_member_statuses")
    .upsert({ concert_id: concertId, member_email: memberEmail }, {
      onConflict: "concert_id,member_email",
      ignoreDuplicates: true,
    });
  if (insertError) throw insertError;

  const { data, error } = await supabase
    .from("concert_preparation_member_statuses")
    .update({ [column]: new Date().toISOString() })
    .eq("concert_id", concertId)
    .eq("member_email", memberEmail)
    .is(column, null)
    .is("completed_at", null)
    .select("id");
  if (error) throw error;
  return (data ?? []).length === 1;
}

/** Aucun appareil n'a reçu le rappel : on libère la réservation pour le prochain passage. */
async function releaseReminder(concertId: string, memberEmail: string, offsetDays: ReminderOffsetDays) {
  const { error } = await supabase
    .from("concert_preparation_member_statuses")
    .update({ [REMINDER_COLUMNS[offsetDays]]: null })
    .eq("concert_id", concertId)
    .eq("member_email", memberEmail);
  // Sans libération, ce rappel ne sera pas retenté. Pas d'e-mail dans les journaux.
  if (error) console.error("releaseReminder failed", { concertId, offsetDays, code: error.code, message: error.message });
}

async function sendToSubscription(subscription: Subscription, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expiration_time ? new Date(subscription.expiration_time).getTime() : null,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
    );
    await supabase
      .from("push_subscriptions")
      .update({ last_success_at: new Date().toISOString(), last_failure_at: null, last_failure_reason: null })
      .eq("id", subscription.id);
    return true;
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 404 || statusCode === 410) {
      // Abonnement expiré ou révoqué par le navigateur.
      await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
    } else {
      await supabase
        .from("push_subscriptions")
        .update({
          last_failure_at: new Date().toISOString(),
          last_failure_reason: String((error as Error).message ?? error).slice(0, 500),
        })
        .eq("id", subscription.id);
    }
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  // BAR-6 : la clé publique (anon) ne suffit pas. Seule la tâche planifiée
  // (x-cron-secret) ou un appel avec la clé service-role est accepté.
  const authorized = isAuthorizedSchedulerCall({
    cronSecretHeader: req.headers.get("x-cron-secret"),
    authorizationHeader: req.headers.get("Authorization"),
    expectedCronSecret: CRON_SECRET,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!authorized) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (!WEB_PUSH_PUBLIC_KEY || !WEB_PUSH_PRIVATE_KEY) {
    return json({ error: "Missing web push env" }, 500);
  }

  const now = new Date();
  // Fenêtre large (UTC) : le filtrage fin se fait en jours calendaires de Paris.
  const windowStart = new Date(now.getTime() - 2 * 86_400_000);
  const windowEnd = new Date(now.getTime() + 16 * 86_400_000);

  const { data: concerts, error } = await supabase
    .from("concerts")
    .select("id,date_start,status,venues(name,city)")
    .gte("date_start", windowStart.toISOString())
    .lte("date_start", windowEnd.toISOString());

  if (error) {
    return json({ error: error.message }, 500);
  }

  const summary = { today: parisDateKey(now), concerts: 0, notifiedMembers: 0, devices: 0 };

  try {
    for (const concert of concerts ?? []) {
      if (!isRemindableConcertStatus(concert.status)) continue;

      const concertDate = new Date(concert.date_start);
      const daysToConcert = parisCalendarDaysBetween(now, concertDate);
      if (daysToConcert < 0 || daysToConcert > 14) continue;
      summary.concerts += 1;

      const { data: preparation } = await supabase
        .from("concert_preparation")
        .select("status")
        .eq("concert_id", concert.id)
        .maybeSingle();

      if (!preparation) {
        await supabase.from("concert_preparation").upsert(
          { concert_id: concert.id, status: "not_started" },
          { onConflict: "concert_id", ignoreDuplicates: true },
        );
      }

      const offsetDays = reminderOffsetFor(daysToConcert);
      if (offsetDays) {
        const [membersRes, statusesRes, subscriptionsRes] = await Promise.all([
          supabase.from("app_users").select("email").eq("is_active", true),
          supabase
            .from("concert_preparation_member_statuses")
            .select("member_email,completed_at,reminder_sent_14_days_at,reminder_sent_7_days_at,reminder_sent_1_day_at")
            .eq("concert_id", concert.id),
          supabase.from("push_subscriptions").select("id,app_user_email,endpoint,expiration_time,p256dh,auth"),
        ]);
        const loadError = membersRes.error ?? statusesRes.error ?? subscriptionsRes.error;
        if (loadError) throw loadError;

        const subscriptionsByEmail = new Map<string, Subscription[]>();
        for (const subscription of (subscriptionsRes.data ?? []) as Subscription[]) {
          const list = subscriptionsByEmail.get(subscription.app_user_email) ?? [];
          list.push(subscription);
          subscriptionsByEmail.set(subscription.app_user_email, list);
        }

        const targets = selectMembersToRemind({
          activeMemberEmails: (membersRes.data ?? []).map((m) => m.email as string),
          subscribedEmails: new Set(subscriptionsByEmail.keys()),
          statuses: (statusesRes.data ?? []) as MemberReminderStatus[],
          offsetDays,
        });

        const payload = buildReminderPayload({
          concertId: concert.id,
          concertDate,
          offsetDays,
          // Relation plusieurs-à-un : objet (ou tableau selon l'inférence du client).
          venue: Array.isArray(concert.venues) ? concert.venues[0] : concert.venues,
        });
        let deliveredMembers = 0;
        for (const email of targets) {
          if (!(await claimReminder(concert.id, email, offsetDays))) continue;

          let delivered = 0;
          for (const subscription of subscriptionsByEmail.get(email) ?? []) {
            if (await sendToSubscription(subscription, payload)) delivered += 1;
          }

          if (delivered > 0) {
            deliveredMembers += 1;
            summary.devices += delivered;
          } else {
            await releaseReminder(concert.id, email, offsetDays);
          }
        }

        summary.notifiedMembers += deliveredMembers;
        if (deliveredMembers > 0) {
          await postSlack(
            `🎸 Rappel checklist ${reminderLabel(offsetDays)}: ${deliveredMembers} membre(s) notifié(s) pour le concert du ${parisDateKey(concertDate)}.`,
          );
        }
      }

      if (daysToConcert <= 1 && preparation?.status !== "completed") {
        await supabase
          .from("concert_preparation")
          .upsert({ concert_id: concert.id, status: "overdue" }, { onConflict: "concert_id" });
      }
    }
  } catch (err) {
    console.error("[concert-preparation-reminders]", (err as Error).message ?? err);
    return json({ error: "Internal error" }, 500);
  }

  // Pas d'e-mail ni d'identifiant de membre dans la réponse (journal pg_net).
  return json({ ok: true, ...summary });
});
