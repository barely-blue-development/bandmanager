import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { isAuthorizedSchedulerCall } from "../_shared/security.ts";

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

const REMINDER_OFFSETS_DAYS = [14, 7, 1] as const;

if (WEB_PUSH_PUBLIC_KEY && WEB_PUSH_PRIVATE_KEY) {
  webpush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY);
}

function toDateOnly(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function diffDays(a: Date, b: Date) {
  const utcA = toDateOnly(a).getTime();
  const utcB = toDateOnly(b).getTime();
  return Math.floor((utcB - utcA) / (1000 * 60 * 60 * 24));
}

async function postSlack(text: string) {
  if (!SLACK_WEBHOOK_URL) return;
  await fetch(SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

function formatDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function getReminderOffsetDays(daysToConcert: number) {
  return REMINDER_OFFSETS_DAYS.includes(daysToConcert as (typeof REMINDER_OFFSETS_DAYS)[number])
    ? (daysToConcert as (typeof REMINDER_OFFSETS_DAYS)[number])
    : null;
}

function reminderColumnName(offsetDays: 14 | 7 | 1) {
  switch (offsetDays) {
    case 14:
      return "reminder_sent_14_days_at";
    case 7:
      return "reminder_sent_7_days_at";
    default:
      return "reminder_sent_1_day_at";
  }
}

function buildReminderPayload(params: { concertId: string; concertDate: Date; offsetDays: 14 | 7 | 1 }) {
  const { concertId, concertDate, offsetDays } = params;
  const whenLabel = offsetDays === 14 ? "dans 2 semaines" : offsetDays === 7 ? "dans 1 semaine" : "demain";
  const body =
    offsetDays === 1
      ? `Concert ${whenLabel}. Pense a valider ta checklist de preparation avant le depart.`
      : `Concert ${whenLabel}. Pense a remplir ta checklist de preparation.`;

  return {
    title: "Checklist de preparation a completer",
    body,
    tag: `concert-preparation-${concertId}-${offsetDays}`,
    data: {
      concertId,
      url: `/concerts/${concertId}/preparation`,
      concertDate: formatDate(concertDate),
      reminderOffsetDays: offsetDays,
    },
  };
}

async function markSubscriptionSuccess(subscriptionId: string) {
  await supabase
    .from("push_subscriptions")
    .update({
      last_success_at: new Date().toISOString(),
      last_failure_at: null,
      last_failure_reason: null,
    })
    .eq("id", subscriptionId);
}

async function markSubscriptionFailure(subscriptionId: string, errorMessage: string) {
  await supabase
    .from("push_subscriptions")
    .update({
      last_failure_at: new Date().toISOString(),
      last_failure_reason: errorMessage.slice(0, 500),
    })
    .eq("id", subscriptionId);
}

async function deleteSubscription(subscriptionId: string) {
  await supabase.from("push_subscriptions").delete().eq("id", subscriptionId);
}

async function markReminderSent(params: { concertId: string; memberEmail: string; offsetDays: 14 | 7 | 1 }) {
  const columnName = reminderColumnName(params.offsetDays);
  await supabase.from("concert_preparation_member_statuses").upsert(
    {
      concert_id: params.concertId,
      member_email: params.memberEmail,
      [columnName]: new Date().toISOString(),
    },
    { onConflict: "concert_id,member_email" },
  );
}

async function sendPushNotification(subscription: {
  endpoint: string;
  expiration_time: string | null;
  p256dh: string;
  auth: string;
}, payload: Record<string, unknown>) {
  await webpush.sendNotification(
    {
      endpoint: subscription.endpoint,
      expirationTime: subscription.expiration_time ? new Date(subscription.expiration_time).getTime() : null,
      keys: {
        p256dh: subscription.p256dh,
        auth: subscription.auth,
      },
    },
    JSON.stringify(payload),
  );
}

Deno.serve(async (req: Request) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: "Missing Supabase env" }), { status: 500 });
  }

  // BAR-6 : la clé publique (anon) ne suffit plus. Seule la tâche planifiée
  // (x-cron-secret) ou un appel avec la clé service-role est accepté.
  const authorized = isAuthorizedSchedulerCall({
    cronSecretHeader: req.headers.get("x-cron-secret"),
    authorizationHeader: req.headers.get("Authorization"),
    expectedCronSecret: CRON_SECRET,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!authorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  if (!WEB_PUSH_PUBLIC_KEY || !WEB_PUSH_PRIVATE_KEY) {
    return new Response(JSON.stringify({ error: "Missing web push env" }), { status: 500 });
  }

  const now = new Date();
  const windowStart = new Date(now);
  windowStart.setUTCDate(windowStart.getUTCDate() - 1);
  const windowEnd = new Date(now);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + 14);

  const { data: concerts, error } = await supabase
    .from("concerts")
    .select("id,date_start")
    .gte("date_start", windowStart.toISOString())
    .lte("date_start", windowEnd.toISOString());

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  for (const concert of concerts ?? []) {
    const concertDate = new Date(concert.date_start);
    const daysToConcert = diffDays(now, concertDate);
    const reminderOffsetDays = getReminderOffsetDays(daysToConcert);

    const { data: preparation } = await supabase
      .from("concert_preparation")
      .select("*")
      .eq("concert_id", concert.id)
      .maybeSingle();

    if (!preparation) {
      await supabase.from("concert_preparation").insert({
        concert_id: concert.id,
        status: "not_started",
      });
    }

    if (reminderOffsetDays) {
      const [{ data: members, error: membersError }, { data: memberStatuses, error: statusesError }] = await Promise.all([
        supabase
          .from("app_users")
          .select("email,name")
          .eq("is_active", true),
        supabase
          .from("concert_preparation_member_statuses")
          .select("member_email,completed_at,reminder_sent_14_days_at,reminder_sent_7_days_at,reminder_sent_1_day_at")
          .eq("concert_id", concert.id),
      ]);

      if (membersError || statusesError) {
        const message = membersError?.message ?? statusesError?.message ?? "Failed to load reminder targets";
        return new Response(JSON.stringify({ error: message }), { status: 500 });
      }

      const statusesByEmail = new Map((memberStatuses ?? []).map((row) => [row.member_email, row]));
      const reminderColumn = reminderColumnName(reminderOffsetDays);
      const pendingMembers = (members ?? []).filter((member) => {
        const memberStatus = statusesByEmail.get(member.email);
        return !memberStatus?.completed_at && !memberStatus?.[reminderColumn];
      });

      if (pendingMembers.length > 0) {
        const targetEmails = pendingMembers.map((member) => member.email);
        const { data: subscriptions, error: subscriptionsError } = await supabase
          .from("push_subscriptions")
          .select("id,app_user_email,endpoint,expiration_time,p256dh,auth")
          .in("app_user_email", targetEmails);

        if (subscriptionsError) {
          return new Response(JSON.stringify({ error: subscriptionsError.message }), { status: 500 });
        }

        const subscriptionsByEmail = new Map<string, typeof subscriptions>();
        for (const subscription of subscriptions ?? []) {
          const list = subscriptionsByEmail.get(subscription.app_user_email) ?? [];
          list.push(subscription);
          subscriptionsByEmail.set(subscription.app_user_email, list);
        }

        let deliveredMembers = 0;
        for (const member of pendingMembers) {
          const memberSubscriptions = subscriptionsByEmail.get(member.email) ?? [];
          if (memberSubscriptions.length === 0) {
            continue;
          }

          const payload = buildReminderPayload({
            concertId: concert.id,
            concertDate,
            offsetDays: reminderOffsetDays,
          });

          let delivered = false;
          for (const subscription of memberSubscriptions) {
            try {
              await sendPushNotification(subscription, payload);
              delivered = true;
              await markSubscriptionSuccess(subscription.id);
            } catch (error) {
              const statusCode = (error as { statusCode?: number }).statusCode;
              const message = (error as Error).message;

              if (statusCode === 404 || statusCode === 410) {
                await deleteSubscription(subscription.id);
              } else {
                await markSubscriptionFailure(subscription.id, message);
              }
            }
          }

          if (delivered) {
            deliveredMembers += 1;
            await markReminderSent({
              concertId: concert.id,
              memberEmail: member.email,
              offsetDays: reminderOffsetDays,
            });
          }
        }

        if (deliveredMembers > 0) {
          const label = reminderOffsetDays === 14 ? "J-14" : reminderOffsetDays === 7 ? "J-7" : "J-1";
          await postSlack(
            `🎸 Rappel checklist ${label}: ${deliveredMembers} membre(s) notifié(s) pour le concert du ${formatDate(concertDate)}.`,
          );
        }
      }
    }

    if (daysToConcert <= 1 && preparation?.status !== "completed") {
      await supabase
        .from("concert_preparation")
        .upsert({
          concert_id: concert.id,
          status: "overdue",
        }, { onConflict: "concert_id" });
    }
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200 });
});
