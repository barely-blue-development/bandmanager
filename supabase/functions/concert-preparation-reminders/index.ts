// concert-preparation-reminders : rappels de checklist J-14 / J-7 / J-1.
// Appelée une fois par jour par pg_cron (supabase/ops/concert_preparation_reminders_cron.sql).
// BAR-6 : accès réservé à la tâche planifiée (x-cron-secret) ou à la clé service-role.
// BAR-335 : échéances en jours calendaires Europe/Paris, concerts annulés ou
// refusés exclus, anti-doublon par réservation atomique avant l'envoi.
// BAR-1172 (G17) : les groupes sont traités un par un, chacun avec son client
// borné (scheduler.ts) : concerts, membres, statuts et abonnements du groupe
// seulement. Un groupe en erreur n'empêche pas les suivants. Le Slack reste
// réservé à Barely Blue (preparationRemindersJob.ts).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { parisDateKey } from "../_shared/preparationReminders.ts";
import {
  runPreparationRemindersForBand,
  type PushOutcome,
  type ReminderSubscription,
} from "../_shared/preparationRemindersJob.ts";
import { isSchedulerRequest, listBandsForSchedule, schedulerConfigured } from "../_shared/scheduler.ts";

const SLACK_WEBHOOK_URL = Deno.env.get("SLACK_WEBHOOK_URL") ?? "";
const WEB_PUSH_PUBLIC_KEY = Deno.env.get("WEB_PUSH_PUBLIC_KEY") ?? "";
const WEB_PUSH_PRIVATE_KEY = Deno.env.get("WEB_PUSH_PRIVATE_KEY") ?? "";
const WEB_PUSH_SUBJECT = Deno.env.get("WEB_PUSH_SUBJECT") ?? "mailto:admin@example.com";

if (WEB_PUSH_PUBLIC_KEY && WEB_PUSH_PRIVATE_KEY) {
  webpush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY);
}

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

async function sendPush(subscription: ReminderSubscription, payload: Record<string, unknown>): Promise<PushOutcome> {
  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expiration_time ? new Date(subscription.expiration_time).getTime() : null,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
    );
    return { ok: true };
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    return {
      ok: false,
      gone: statusCode === 404 || statusCode === 410,
      reason: String((error as Error).message ?? error),
    };
  }
}

Deno.serve(async (req: Request) => {
  if (!schedulerConfigured()) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  // BAR-6 : la clé publique (anon) ne suffit pas. Seule la tâche planifiée
  // (x-cron-secret) ou un appel avec la clé service-role est accepté.
  if (!isSchedulerRequest(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (!WEB_PUSH_PUBLIC_KEY || !WEB_PUSH_PRIVATE_KEY) {
    return json({ error: "Missing web push env" }, 500);
  }

  const now = new Date();
  let bands;
  try {
    bands = await listBandsForSchedule();
  } catch (err) {
    console.error("[concert-preparation-reminders]", (err as Error).message ?? err);
    return json({ error: "Internal error" }, 500);
  }

  const summary = {
    today: parisDateKey(now),
    bands: bands.length,
    failedBands: 0,
    concerts: 0,
    notifiedMembers: 0,
    devices: 0,
  };

  // G17 : boucle explicite, un groupe à la fois.
  for (const band of bands) {
    try {
      const result = await runPreparationRemindersForBand(band, { now, sendPush, postSlack });
      summary.concerts += result.concerts;
      summary.notifiedMembers += result.notifiedMembers;
      summary.devices += result.devices;
    } catch (err) {
      summary.failedBands += 1;
      // Le slug n'est pas une donnée personnelle ; jamais d'e-mail dans les journaux.
      console.error("[concert-preparation-reminders] band failed", {
        band: band.slug,
        message: (err as Error).message ?? String(err),
      });
    }
  }

  // Pas d'e-mail ni d'identifiant de membre dans la réponse (journal pg_net).
  return json({ ok: summary.failedBands === 0, ...summary }, summary.failedBands === 0 ? 200 : 500);
});
