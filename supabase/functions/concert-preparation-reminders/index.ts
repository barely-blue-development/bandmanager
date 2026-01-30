import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SLACK_WEBHOOK_URL = Deno.env.get("SLACK_WEBHOOK_URL") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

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

Deno.serve(async () => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: "Missing Supabase env" }), { status: 500 });
  }

  const now = new Date();
  const windowStart = new Date(now);
  windowStart.setUTCDate(windowStart.getUTCDate() - 1);
  const windowEnd = new Date(now);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + 3);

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

    if (daysToConcert === 3 && !(preparation?.reminder_sent_3_days ?? false)) {
      await supabase
        .from("concert_preparation")
        .upsert({
          concert_id: concert.id,
          status: preparation?.status === "not_started" ? "in_progress" : preparation?.status,
          reminder_sent_3_days: true,
        }, { onConflict: "concert_id" });

      await postSlack(
        `🎸 Préparation J-3: concert le ${formatDate(concertDate)}. Pensez à valider votre matériel.`
      );
    }

    if (daysToConcert === 1 && !(preparation?.reminder_sent_1_day ?? false)) {
      const { data: equipmentRows } = await supabase
        .from("concert_equipment")
        .select("status,equipment(name)")
        .eq("concert_id", concert.id);

      const missingCount = (equipmentRows ?? []).filter((row) => row.status === "missing").length;
      const issueCount = (equipmentRows ?? []).filter((row) => row.status === "issue").length;

      await supabase
        .from("concert_preparation")
        .upsert({
          concert_id: concert.id,
          reminder_sent_1_day: true,
        }, { onConflict: "concert_id" });

      await postSlack(
        `⏰ Préparation J-1: concert le ${formatDate(concertDate)}. ` +
          `Manquants: ${missingCount}, problèmes: ${issueCount}.`
      );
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
