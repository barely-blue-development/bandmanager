import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

type RequestBody =
  | { action: "status" }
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  const appUser = await getAuthenticatedAppUser(req);
  if (!appUser) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body = { action: "status" } as RequestBody;
  try {
    const raw = await req.text();
    if (raw) {
      body = JSON.parse(raw) as RequestBody;
    }
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (body.action === "status") {
    const { count, error } = await supabase
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("app_user_email", appUser.email);

    if (error) {
      return json({ error: error.message }, 500);
    }

    return json({ subscribed: (count ?? 0) > 0, subscriptionCount: count ?? 0 });
  }

  if (body.action === "subscribe") {
    const endpoint = body.subscription?.endpoint?.trim();
    const p256dh = body.subscription?.keys?.p256dh?.trim();
    const auth = body.subscription?.keys?.auth?.trim();

    if (!endpoint || !p256dh || !auth) {
      return json({ error: "Missing push subscription payload" }, 400);
    }

    const expirationTime = typeof body.subscription.expirationTime === "number"
      ? new Date(body.subscription.expirationTime).toISOString()
      : null;

    const { error } = await supabase.from("push_subscriptions").upsert(
      {
        app_user_email: appUser.email,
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
      return json({ error: error.message }, 500);
    }

    return json({ subscribed: true });
  }

  if (body.action === "unsubscribe") {
    let query = supabase.from("push_subscriptions").delete().eq("app_user_email", appUser.email);
    if (body.endpoint?.trim()) {
      query = query.eq("endpoint", body.endpoint.trim());
    }

    const { error } = await query;
    if (error) {
      return json({ error: error.message }, 500);
    }

    return json({ subscribed: false });
  }

  return json({ error: "Unsupported action" }, 400);
});