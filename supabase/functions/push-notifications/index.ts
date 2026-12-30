// push-notifications : statut, abonnement et désabonnement Web Push du membre appelant.
// BAR-24 : contrôle d'accès via _shared/auth.ts (JWT → e-mail confirmé → membre
// actif → client service-role) et CORS limité aux origines autorisées.
// BAR-849 : `status` accepte l'`endpoint` de l'appareil et répond alors pour la
// ligne de CET appareil (toujours filtrée aussi par l'e-mail de l'appelant).
// BAR-858 : gardes d'entrée (corps objet, champs de type chaîne, endpoint d'un
// service push de navigateur, longueur des clés) et messages d'erreur fixes
// (BAR-21) : ni détail Postgres ni endpoint dans la réponse ou les journaux.
// Après BAR-916, cette fonction est le seul chemin d'écriture dans push_subscriptions.
// BAR-1172 (G13) : client borné au groupe de l'appelant (requireMember → db) ;
// chaque requête est filtrée par ce groupe ET par l'e-mail de l'appelant, et
// l'abonnement est rangé sous ce groupe (upsert sur (app_user_email, endpoint, band_id)).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeadersFor, jsonResponse, requireMember } from "../_shared/auth.ts";
import { isJsonObject, validatePushSubscription } from "../_shared/validation.ts";

/** User-Agent enregistré avec l'abonnement : tronqué, c'est une donnée fournie par le client. */
const MAX_USER_AGENT_LENGTH = 512;

/** `endpoint` optionnel de `status` et `unsubscribe` : chaîne, null ou absent. */
function readOptionalEndpoint(value: unknown): { ok: true; endpoint: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, endpoint: null };
  if (typeof value !== "string") return { ok: false };
  return { ok: true, endpoint: value.trim() || null };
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
  const { caller, db } = auth;

  // Corps vide : `status` (comportement historique). Sinon, un objet JSON obligatoire.
  let body: Record<string, unknown> = { action: "status" };
  try {
    const raw = await req.text();
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (!isJsonObject(parsed)) {
        return jsonResponse(req, { error: "Invalid request body" }, 400);
      }
      body = parsed;
    }
  } catch {
    return jsonResponse(req, { error: "Invalid JSON body" }, 400);
  }

  if (body.action === "status") {
    // `endpoint` absent, null ou vide : réponse d'avant BAR-849 (le membre a au moins une ligne).
    const parsedEndpoint = readOptionalEndpoint(body.endpoint);
    if (!parsedEndpoint.ok) {
      return jsonResponse(req, { error: "Invalid endpoint" }, 400);
    }
    const { endpoint } = parsedEndpoint;

    const memberRows = db
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("app_user_email", caller.email);
    // Client service-role : on filtre toujours par l'appelant, jamais par l'endpoint seul
    // (un même navigateur peut être abonné pour deux membres, clé unique (e-mail, endpoint)).
    const deviceRow = endpoint
      ? db
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("app_user_email", caller.email)
        .eq("endpoint", endpoint)
      : null;

    const [member, device] = await Promise.all([memberRows, deviceRow]);
    // Message fixe (BAR-21) : ni détail Postgres ni endpoint dans la réponse.
    if (member.error || device?.error) {
      return jsonResponse(req, { error: "Push status unavailable" }, 500);
    }

    const subscriptionCount = member.count ?? 0;
    const subscribed = device ? (device.count ?? 0) > 0 : subscriptionCount > 0;
    return jsonResponse(req, { subscribed, subscriptionCount });
  }

  if (body.action === "subscribe") {
    // Endpoint d'un service push de navigateur (https, hôte autorisé, forme canonique)
    // et clés de la bonne longueur ; sinon 400 avec un message fixe, sans écriture.
    const checked = validatePushSubscription(body.subscription);
    if (!checked.ok) {
      return jsonResponse(req, { error: checked.error }, 400);
    }
    const { endpoint, p256dh, auth, expirationTime } = checked.subscription;

    const { error } = await db.from("push_subscriptions").upsert(
      {
        app_user_email: caller.email,
        endpoint,
        p256dh,
        auth,
        expiration_time: expirationTime,
        user_agent: req.headers.get("user-agent")?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
        last_failure_at: null,
        last_failure_reason: null,
      },
      { onConflict: "app_user_email,endpoint,band_id" },
    );

    // Message fixe (BAR-21) : l'erreur Postgres peut citer l'endpoint ou l'e-mail.
    if (error) {
      return jsonResponse(req, { error: "Push subscription unavailable" }, 500);
    }

    return jsonResponse(req, { subscribed: true });
  }

  if (body.action === "unsubscribe") {
    const parsedEndpoint = readOptionalEndpoint(body.endpoint);
    if (!parsedEndpoint.ok) {
      return jsonResponse(req, { error: "Invalid endpoint" }, 400);
    }

    // Toujours filtré par l'appelant ; sans endpoint, toutes ses lignes (comportement inchangé).
    let query = db.from("push_subscriptions").delete().eq("app_user_email", caller.email);
    if (parsedEndpoint.endpoint) {
      query = query.eq("endpoint", parsedEndpoint.endpoint);
    }

    const { error } = await query;
    // Message fixe (BAR-21), comme pour `status` et `subscribe`.
    if (error) {
      return jsonResponse(req, { error: "Push unsubscription unavailable" }, 500);
    }

    return jsonResponse(req, { subscribed: false });
  }

  return jsonResponse(req, { error: "Unsupported action" }, 400);
});