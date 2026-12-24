// push-notifications : statut, abonnement et désabonnement Web Push du membre appelant.
// BAR-24 : contrôle d'accès via _shared/auth.ts (JWT → e-mail confirmé → membre
// actif → client service-role) et CORS limité aux origines autorisées.
// BAR-849 : `status` accepte l'`endpoint` de l'appareil et répond alors pour la
// ligne de CET appareil (toujours filtrée aussi par l'e-mail de l'appelant).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeadersFor, jsonResponse, requireMember } from "../_shared/auth.ts";

type RequestBody =
  | { action: "status"; endpoint?: string | null }
  | {
      action: "subscribe";
      subscription: {
        endpoint: string;
        expirationTime?: number | null;
        keys?: {
          p256dh?: string;
          auth?: string;
        };
      };
    }
  | { action: "unsubscribe"; endpoint?: string | null };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersFor(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "Method not allowed" }, 405);
  }

  const auth = await requireMember(req);
  if (!auth.ok) return auth.response;
  const { caller, admin: supabase } = auth;

  let body = { action: "status" } as RequestBody;
  try {
    const raw = await req.text();
    if (raw) {
      body = JSON.parse(raw) as RequestBody;
    }
  } catch {
    return jsonResponse(req, { error: "Invalid JSON body" }, 400);
  }

  if (body.action === "status") {
    // `endpoint` absent, null ou vide : réponse d'avant BAR-849 (le membre a au moins une ligne).
    const rawEndpoint = body.endpoint;
    if (rawEndpoint !== undefined && rawEndpoint !== null && typeof rawEndpoint !== "string") {
      return jsonResponse(req, { error: "Invalid endpoint" }, 400);
    }
    const endpoint = rawEndpoint?.trim() || null;

    const memberRows = supabase
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("app_user_email", caller.email);
    // Client service-role : on filtre toujours par l'appelant, jamais par l'endpoint seul
    // (un même navigateur peut être abonné pour deux membres, clé unique (e-mail, endpoint)).
    const deviceRow = endpoint
      ? supabase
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
    const endpoint = body.subscription?.endpoint?.trim();
    const p256dh = body.subscription?.keys?.p256dh?.trim();
    const auth = body.subscription?.keys?.auth?.trim();

    if (!endpoint || !p256dh || !auth) {
      return jsonResponse(req, { error: "Missing push subscription payload" }, 400);
    }

    const expirationTime = typeof body.subscription.expirationTime === "number"
      ? new Date(body.subscription.expirationTime).toISOString()
      : null;

    const { error } = await supabase.from("push_subscriptions").upsert(
      {
        app_user_email: caller.email,
        endpoint,
        p256dh,
        auth,
        expiration_time: expirationTime,
        user_agent: req.headers.get("user-agent"),
        last_failure_at: null,
        last_failure_reason: null,
      },
      { onConflict: "app_user_email,endpoint" },
    );

    if (error) {
      return jsonResponse(req, { error: error.message }, 500);
    }

    return jsonResponse(req, { subscribed: true });
  }

  if (body.action === "unsubscribe") {
    let query = supabase.from("push_subscriptions").delete().eq("app_user_email", caller.email);
    if (body.endpoint?.trim()) {
      query = query.eq("endpoint", body.endpoint.trim());
    }

    const { error } = await query;
    if (error) {
      return jsonResponse(req, { error: error.message }, 500);
    }

    return jsonResponse(req, { subscribed: false });
  }

  return jsonResponse(req, { error: "Unsupported action" }, 400);
});