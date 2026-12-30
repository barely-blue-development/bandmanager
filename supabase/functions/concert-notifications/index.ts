// concert-notifications : notification Web Push « concert créé » aux membres actifs.
// BAR-24 : contrôle d'accès via _shared/auth.ts (JWT → e-mail confirmé → membre
// actif → client service-role) et CORS limité aux origines autorisées.
// BAR-847 : destinataires limités aux abonnements de membres actifs.
// BAR-1172 (G13, G17) : client borné au groupe de l'appelant (requireMember → db).
// Le concert doit être un concert de ce groupe (sinon 404, comme un concert
// inexistant) et seuls les membres actifs de ce groupe reçoivent la notification.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { corsHeadersFor, jsonResponse, requireMember } from "../_shared/auth.ts";
import type { BandScopedClient } from "../_shared/bandScope.ts";
import { isUuid } from "../_shared/validation.ts";

const WEB_PUSH_PUBLIC_KEY = Deno.env.get("WEB_PUSH_PUBLIC_KEY") ?? "";
const WEB_PUSH_PRIVATE_KEY = Deno.env.get("WEB_PUSH_PRIVATE_KEY") ?? "";
const WEB_PUSH_SUBJECT = Deno.env.get("WEB_PUSH_SUBJECT") ?? "mailto:admin@example.com";

if (WEB_PUSH_PUBLIC_KEY && WEB_PUSH_PRIVATE_KEY) {
  webpush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY);
}

type RequestBody = { action: "concert-created"; concertId: string };

const SUBSCRIPTION_COLUMNS = "id,app_user_email,endpoint,expiration_time,p256dh,auth";
// Jointure interne nommée par sa clé étrangère : reste non ambiguë si une autre
// relation vers app_users apparaît un jour. Depuis BAR-1168, cette clé est
// composite (app_user_email, band_id) : la jointure reste dans le groupe.
const ACTIVE_MEMBER_JOIN = "app_users!push_subscriptions_app_user_email_fkey!inner(is_active)";

function formatConcertDate(dateStart: string) {
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(new Date(dateStart));
  } catch {
    return dateStart;
  }
}

async function markSubscriptionSuccess(db: BandScopedClient, subscriptionId: string) {
  await db
    .from("push_subscriptions")
    .update({
      last_success_at: new Date().toISOString(),
      last_failure_at: null,
      last_failure_reason: null,
    })
    .eq("id", subscriptionId);
}

async function markSubscriptionFailure(db: BandScopedClient, subscriptionId: string, errorMessage: string) {
  await db
    .from("push_subscriptions")
    .update({
      last_failure_at: new Date().toISOString(),
      last_failure_reason: errorMessage.slice(0, 500),
    })
    .eq("id", subscriptionId);
}

async function deleteSubscription(db: BandScopedClient, subscriptionId: string) {
  await db.from("push_subscriptions").delete().eq("id", subscriptionId);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersFor(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "Method not allowed" }, 405);
  }

  const auth = await requireMember(req);
  if (!auth.ok) return auth.response;
  const { db } = auth;

  if (!WEB_PUSH_PUBLIC_KEY || !WEB_PUSH_PRIVATE_KEY) {
    return jsonResponse(req, { error: "Missing web push env" }, 500);
  }

  let body: RequestBody;
  try {
    body = JSON.parse(await req.text()) as RequestBody;
  } catch {
    return jsonResponse(req, { error: "Invalid JSON body" }, 400);
  }

  if (!body || typeof body !== "object" || body.action !== "concert-created" || typeof body.concertId !== "string" || !body.concertId.trim()) {
    return jsonResponse(req, { error: "Unsupported action" }, 400);
  }
  const concertId = body.concertId.trim();
  if (!isUuid(concertId)) {
    return jsonResponse(req, { error: "Invalid concertId" }, 400);
  }

  // G13 / G17 : concert cherché dans le groupe de l'appelant seulement. Un
  // concert d'un autre groupe et un concert inexistant donnent la même réponse.
  const { data: concert, error: concertError } = await db
    .from("concerts")
    .select("id,date_start,venue_id,venues(name)")
    .eq("id", concertId)
    .maybeSingle();

  // Message fixe (BAR-21) : ni détail Postgres ni identifiant.
  if (concertError) {
    return jsonResponse(req, { error: "Concert notification unavailable" }, 500);
  }
  if (!concert) {
    return jsonResponse(req, { error: "Concert not found" }, 404);
  }

  const venueName = Array.isArray(concert.venues)
    ? concert.venues[0]?.name ?? null
    : (concert.venues as { name?: string } | null)?.name ?? null;
  const payload = {
    title: "Nouveau concert ajoute",
    body: `${venueName ?? 'Lieu a definir'} · ${formatConcertDate(concert.date_start)}`,
    tag: `concert-created-${concert.id}`,
    data: {
      concertId: concert.id,
      url: `/concerts/${concert.id}`,
    },
  };

  // BAR-847 : seuls les abonnements de membres actifs, comme
  // concert-preparation-reminders. Le filtre est fait par la base (jointure
  // interne sur app_users par la clé étrangère app_user_email → email) : les
  // abonnements d'un membre désactivé ne sont jamais lus, donc ni envoyés, ni
  // comptés dans `delivered`, ni modifiés (last_success_at…).
  // BAR-1172 (G17) : abonnements du groupe du concert (= celui de l'appelant)
  // seulement ; la jointure suit la clé composite (app_user_email, band_id).
  const { data: subscriptions, error: subscriptionsError } = await db
    .from("push_subscriptions")
    .select(`${SUBSCRIPTION_COLUMNS},${ACTIVE_MEMBER_JOIN}`)
    .eq("app_users.is_active", true);

  if (subscriptionsError) {
    return jsonResponse(req, { error: "Concert notification unavailable" }, 500);
  }

  let delivered = 0;
  for (const subscription of subscriptions ?? []) {
    try {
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
      delivered += 1;
      await markSubscriptionSuccess(db, subscription.id);
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      const message = (error as Error).message;

      if (statusCode === 404 || statusCode === 410) {
        await deleteSubscription(db, subscription.id);
      } else {
        await markSubscriptionFailure(db, subscription.id, message);
      }
    }
  }

  return jsonResponse(req, { ok: true, delivered });
});