// concert-preparation-members : avancement de la préparation d'un concert par membre.
// BAR-24 : contrôle d'accès via _shared/auth.ts (JWT → e-mail confirmé → membre
// actif → client service-role) et CORS limité aux origines autorisées.
// BAR-858 : gardes d'entrée (corps objet, concertId au format UUID, isCompleted
// booléen) et messages d'erreur fixes (BAR-21), sans détail Postgres.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";
import { corsHeadersFor, jsonResponse, requireMember } from "../_shared/auth.ts";
import { isJsonObject, isUuid } from "../_shared/validation.ts";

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

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(await req.text());
    if (!isJsonObject(parsed)) {
      return jsonResponse(req, { error: "Invalid request body" }, 400);
    }
    body = parsed;
  } catch {
    return jsonResponse(req, { error: "Invalid JSON body" }, 400);
  }

  const rawConcertId = body.concertId;
  if (rawConcertId !== undefined && rawConcertId !== null && typeof rawConcertId !== "string") {
    return jsonResponse(req, { error: "Invalid concertId" }, 400);
  }
  const concertId = rawConcertId?.trim();
  if (!concertId) {
    return jsonResponse(req, { error: "Missing concertId" }, 400);
  }
  // concert_id est un uuid : un autre format ferait échouer Postgres (500), on répond 400.
  if (!isUuid(concertId)) {
    return jsonResponse(req, { error: "Invalid concertId" }, 400);
  }

  if (body.action === "list") {
    try {
      const statuses = await listStatuses(supabase, concertId);
      return jsonResponse(req, { statuses });
    } catch {
      // Message fixe (BAR-21) : ni détail Postgres ni identifiant.
      return jsonResponse(req, { error: "Preparation statuses unavailable" }, 500);
    }
  }

  if (body.action === "set-completed") {
    if (typeof body.isCompleted !== "boolean") {
      return jsonResponse(req, { error: "Invalid isCompleted" }, 400);
    }
    const isCompleted = body.isCompleted;
    const completedAt = isCompleted ? new Date().toISOString() : null;

    const { error } = await supabase.from("concert_preparation_member_statuses").upsert(
      {
        concert_id: concertId,
        member_email: caller.email,
        completed_at: completedAt,
      },
      { onConflict: "concert_id,member_email" },
    );

    // Message fixe (BAR-21) : concert inexistant (clé étrangère) ou erreur base.
    if (error) {
      return jsonResponse(req, { error: "Preparation status unavailable" }, 500);
    }

    return jsonResponse(req, {
      status: {
        memberEmail: caller.email,
        memberName: caller.name,
        isCompleted,
        completedAt,
      },
    });
  }

  return jsonResponse(req, { error: "Unsupported action" }, 400);
});