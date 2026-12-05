// concert-preparation-members : avancement de la préparation d'un concert par membre.
// BAR-24 : contrôle d'accès via _shared/auth.ts (JWT → e-mail confirmé → membre
// actif → client service-role) et CORS limité aux origines autorisées.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";
import { corsHeadersFor, jsonResponse, requireMember } from "../_shared/auth.ts";

type RequestBody =
  | { action: "list"; concertId: string }
  | { action: "set-completed"; concertId: string; isCompleted: boolean };

async function listStatuses(supabase: SupabaseClient, concertId: string) {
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
    return new Response("ok", { headers: corsHeadersFor(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "Method not allowed" }, 405);
  }

  const auth = await requireMember(req);
  if (!auth.ok) return auth.response;
  const { caller, admin: supabase } = auth;

  let body: RequestBody;
  try {
    body = JSON.parse(await req.text()) as RequestBody;
  } catch {
    return jsonResponse(req, { error: "Invalid JSON body" }, 400);
  }

  if (!body.concertId?.trim()) {
    return jsonResponse(req, { error: "Missing concertId" }, 400);
  }

  if (body.action === "list") {
    try {
      const statuses = await listStatuses(supabase, body.concertId);
      return jsonResponse(req, { statuses });
    } catch (error) {
      return jsonResponse(req, { error: (error as Error).message }, 500);
    }
  }

  if (body.action === "set-completed") {
    const completedAt = body.isCompleted ? new Date().toISOString() : null;

    const { error } = await supabase.from("concert_preparation_member_statuses").upsert(
      {
        concert_id: body.concertId,
        member_email: caller.email,
        completed_at: completedAt,
      },
      { onConflict: "concert_id,member_email" },
    );

    if (error) {
      return jsonResponse(req, { error: error.message }, 500);
    }

    return jsonResponse(req, {
      status: {
        memberEmail: caller.email,
        memberName: caller.name,
        isCompleted: body.isCompleted,
        completedAt,
      },
    });
  }

  return jsonResponse(req, { error: "Unsupported action" }, 400);
});