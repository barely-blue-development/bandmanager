import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const WEB_PUSH_PUBLIC_KEY = Deno.env.get("WEB_PUSH_PUBLIC_KEY") ?? "";
const WEB_PUSH_PRIVATE_KEY = Deno.env.get("WEB_PUSH_PRIVATE_KEY") ?? "";
const WEB_PUSH_SUBJECT = Deno.env.get("WEB_PUSH_SUBJECT") ?? "mailto:admin@example.com";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

if (WEB_PUSH_PUBLIC_KEY && WEB_PUSH_PRIVATE_KEY) {
  webpush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY);
}

type RequestBody = { action: "concert-created"; concertId: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function getAuthenticatedAppUser(req: Request) {
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : "";

  if (!token) {
    return null;
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser(token);

  if (userError || !user?.email) {
    return null;
  }

  const { data: appUser, error: appUserError } = await supabase
    .from("app_users")
    .select("email,name,is_active")
    .eq("email", user.email)
    .maybeSingle();

  if (appUserError || !appUser?.is_active) {
    return null;
  }

  return appUser;
}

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  if (!WEB_PUSH_PUBLIC_KEY || !WEB_PUSH_PRIVATE_KEY) {
    return json({ error: "Missing web push env" }, 500);
  }

  const appUser = await getAuthenticatedAppUser(req);
  if (!appUser) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: RequestBody;
  try {
    body = JSON.parse(await req.text()) as RequestBody;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (body.action !== "concert-created" || !body.concertId?.trim()) {
    return json({ error: "Unsupported action" }, 400);
  }

  const { data: concert, error: concertError } = await supabase
    .from("concerts")
    .select("id,date_start,venue_id,venues(name)")
    .eq("id", body.concertId)
    .maybeSingle();

  if (concertError || !concert) {
    return json({ error: concertError?.message ?? "Concert not found" }, 500);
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

  const { data: subscriptions, error: subscriptionsError } = await supabase
    .from("push_subscriptions")
    .select("id,app_user_email,endpoint,expiration_time,p256dh,auth");

  if (subscriptionsError) {
    return json({ error: subscriptionsError.message }, 500);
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

  return json({ ok: true, delivered });
});