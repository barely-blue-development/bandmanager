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
  | { action: "list"; concertId: string }
  | { action: "set-completed"; concertId: string; isCompleted: boolean };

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

async function listStatuses(concertId: string) {
  const [{ data: members, error: membersError }, { data: rows, error: rowsError }] = await Promise.all([
    supabase
      .from("app_users")
      .select("email,name")
      .eq("is_active", true)
      .order("created_at", { ascending: true }),
    supabase
      .from("concert_preparation_member_statuses")
      .select("member_email,completed_at")
      .eq("concert_id", concertId),
  ]);

  if (membersError) {
    throw membersError;
  }

  if (rowsError) {
    throw rowsError;
  }

  const rowsByEmail = new Map((rows ?? []).map((row) => [row.member_email as string, row]));

  return (members ?? []).map((member) => {
    const row = rowsByEmail.get(member.email);
    return {
      memberEmail: member.email,
      memberName: member.name,
      isCompleted: !!row?.completed_at,
      completedAt: row?.completed_at ?? null,
    };
  });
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

  let body: RequestBody;
  try {
    body = JSON.parse(await req.text()) as RequestBody;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!body.concertId?.trim()) {
    return json({ error: "Missing concertId" }, 400);
  }

  if (body.action === "list") {
    try {
      const statuses = await listStatuses(body.concertId);
      return json({ statuses });
    } catch (error) {
      return json({ error: (error as Error).message }, 500);
    }
  }

  if (body.action === "set-completed") {
    const completedAt = body.isCompleted ? new Date().toISOString() : null;

    const { error } = await supabase.from("concert_preparation_member_statuses").upsert(
      {
        concert_id: body.concertId,
        member_email: appUser.email,
        completed_at: completedAt,
      },
      { onConflict: "concert_id,member_email" },
    );

    if (error) {
      return json({ error: error.message }, 500);
    }

    return json({
      status: {
        memberEmail: appUser.email,
        memberName: appUser.name,
        isCompleted: body.isCompleted,
        completedAt,
      },
    });
  }

  return json({ error: "Unsupported action" }, 400);
});