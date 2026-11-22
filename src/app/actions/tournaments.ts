"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { parseScoreInput } from "@/lib/tournaments";

export async function createTournamentAction(input: {
  title: string;
  playedOn: string;
  courts: number;
  format?: "singles" | "doubles" | "mixed";
  participants: {
    displayName: string;
    athleteId: string | null;
    partnerAthleteId?: string | null;
  }[];
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const me = await requireRole(["coach", "admin"]);
  const clean = input.participants
    .map((p) => ({
      displayName: p.displayName.trim(),
      athleteId: p.athleteId || null,
      partnerAthleteId: p.partnerAthleteId || null,
    }))
    .filter((p) => p.displayName.length > 0);
  if (clean.length < 2) {
    return { ok: false, error: "min_players" };
  }
  const format = ["singles", "doubles", "mixed"].includes(input.format ?? "")
    ? input.format!
    : "singles";
  const supabase = await createClient();
  const { data: t, error: tErr } = await supabase
    .from("tournaments")
    .insert({
      title: input.title.trim() || "Мини-турнир",
      played_on: input.playedOn,
      courts: Math.max(1, Math.min(12, input.courts || 4)),
      format,
      created_by: me.id,
    })
    .select("id")
    .single();
  if (tErr || !t) return { ok: false, error: tErr?.message ?? "create_failed" };

  const playerRows = clean.map((p, idx) => ({
    tournament_id: t.id,
    seed: idx,
    display_name: p.displayName,
    athlete_id: p.athleteId,
    partner_athlete_id: format === "singles" ? null : p.partnerAthleteId,
  }));
  const { error: pErr } = await supabase.from("tournament_players").insert(playerRows);
  if (pErr) return { ok: false, error: pErr.message };

  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true, id: t.id as string };
}

export async function saveMatchScoreAction(input: {
  tournamentId: string;
  seedA: number;
  seedB: number;
  rawScore: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  const i = Math.min(input.seedA, input.seedB);
  const j = Math.max(input.seedA, input.seedB);

  const trimmed = input.rawScore.trim();
  if (!trimmed) {
    await supabase
      .from("tournament_matches")
      .delete()
      .eq("tournament_id", input.tournamentId)
      .eq("player_a_seed", i)
      .eq("player_b_seed", j);
  } else {
    const parsed = parseScoreInput(trimmed);
    if (!parsed) return { ok: false, error: "bad_score" };
    const scoreA = input.seedA < input.seedB ? parsed.x : parsed.y;
    const scoreB = input.seedA < input.seedB ? parsed.y : parsed.x;
    const { error } = await supabase.from("tournament_matches").upsert(
      {
        tournament_id: input.tournamentId,
        player_a_seed: i,
        player_b_seed: j,
        score_a: scoreA,
        score_b: scoreB,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tournament_id,player_a_seed,player_b_seed" },
    );
    if (error) return { ok: false, error: error.message };
  }

  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

export async function linkPlayerAthleteAction(input: {
  playerId: string;
  tournamentId: string;
  athleteId: string | null;
}): Promise<{ ok: boolean }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  await supabase
    .from("tournament_players")
    .update({ athlete_id: input.athleteId || null })
    .eq("id", input.playerId);
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

export async function linkPartnerAthleteAction(input: {
  playerId: string;
  tournamentId: string;
  partnerAthleteId: string | null;
}): Promise<{ ok: boolean }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  await supabase
    .from("tournament_players")
    .update({ partner_athlete_id: input.partnerAthleteId || null })
    .eq("id", input.playerId);
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

export async function importTournamentJsonAction(input: {
  tournamentId: string;
  results: Record<string, { a: number; b: number }>;
}): Promise<{ ok: boolean; count: number }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  const rows: {
    tournament_id: string;
    player_a_seed: number;
    player_b_seed: number;
    score_a: number;
    score_b: number;
  }[] = [];
  for (const [key, val] of Object.entries(input.results)) {
    const [sa, sb] = key.split("-").map(Number);
    const a = Number(val?.a);
    const b = Number(val?.b);
    if (
      Number.isInteger(sa) &&
      Number.isInteger(sb) &&
      sa < sb &&
      Number.isInteger(a) &&
      Number.isInteger(b) &&
      a !== b &&
      a >= 0 &&
      b >= 0 &&
      a <= 99 &&
      b <= 99
    ) {
      rows.push({
        tournament_id: input.tournamentId,
        player_a_seed: sa,
        player_b_seed: sb,
        score_a: a,
        score_b: b,
      });
    }
  }
  if (rows.length > 0) {
    await supabase
      .from("tournament_matches")
      .upsert(rows, { onConflict: "tournament_id,player_a_seed,player_b_seed" });
  }
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/athlete/tournaments");
  return { ok: true, count: rows.length };
}

/** Update basic tournament settings (title/date/courts). */
export async function updateTournamentAction(input: {
  tournamentId: string;
  title: string;
  playedOn: string;
  courts: number;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  const { error } = await supabase
    .from("tournaments")
    .update({
      title: input.title.trim() || "Мини-турнир",
      played_on: input.playedOn,
      courts: Math.max(1, Math.min(12, input.courts || 4)),
    })
    .eq("id", input.tournamentId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

/** Rename a participant row (free-text label for pairs/guests). */
export async function renamePlayerAction(input: {
  playerId: string;
  tournamentId: string;
  displayName: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const name = input.displayName.trim();
  if (!name) return { ok: false, error: "empty_name" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("tournament_players")
    .update({ display_name: name })
    .eq("id", input.playerId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

/** Update a participant's athlete links AND label in one write. */
export async function updateTournamentPlayerAction(input: {
  playerId: string;
  tournamentId: string;
  displayName: string;
  athleteId: string | null;
  partnerAthleteId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const name = input.displayName.trim();
  if (!name) return { ok: false, error: "empty_name" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("tournament_players")
    .update({
      display_name: name,
      athlete_id: input.athleteId || null,
      partner_athlete_id: input.partnerAthleteId || null,
    })
    .eq("id", input.playerId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

/** Append a participant to an existing tournament (seed = max + 1). */
export async function addTournamentPlayerAction(input: {
  tournamentId: string;
  displayName: string;
  athleteId: string | null;
  partnerAthleteId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const name = input.displayName.trim();
  if (!name) return { ok: false, error: "empty_name" };
  const supabase = await createClient();
  const [{ data: tRes }, { data: maxRows }] = await Promise.all([
    supabase.from("tournaments").select("format").eq("id", input.tournamentId).single(),
    supabase
      .from("tournament_players")
      .select("seed")
      .eq("tournament_id", input.tournamentId)
      .order("seed", { ascending: false })
      .limit(1),
  ]);
  const format = (tRes as { format?: string } | null)?.format ?? "singles";
  const seed = ((maxRows as { seed: number }[] | null)?.[0]?.seed ?? -1) + 1;
  const { error } = await supabase.from("tournament_players").insert({
    tournament_id: input.tournamentId,
    seed,
    display_name: name,
    athlete_id: input.athleteId || null,
    partner_athlete_id: format === "singles" ? null : input.partnerAthleteId || null,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

/**
 * Remove a participant — only the LAST seed is removable so seeds stay
 * contiguous for the matrix/Berger rounds. Their recorded matches go too.
 */
export async function deleteTournamentPlayerAction(input: {
  playerId: string;
  tournamentId: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  const { data: players } = await supabase
    .from("tournament_players")
    .select("id,seed")
    .eq("tournament_id", input.tournamentId)
    .order("seed");
  const list = (players as { id: string; seed: number }[]) ?? [];
  const last = list[list.length - 1];
  const target = list.find((p) => p.id === input.playerId);
  if (!target) return { ok: false, error: "not_found" };
  if (!last || last.id !== input.playerId || list.length <= 2) {
    return { ok: false, error: "only_last" };
  }
  await supabase
    .from("tournament_matches")
    .delete()
    .eq("tournament_id", input.tournamentId)
    .or(`player_a_seed.eq.${target.seed},player_b_seed.eq.${target.seed}`);
  const { error } = await supabase
    .from("tournament_players")
    .delete()
    .eq("id", input.playerId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/coach/tournaments/${input.tournamentId}`);
  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}

export async function deleteTournamentAction(tournamentId: string): Promise<{ ok: boolean }> {
  await requireRole(["coach", "admin"]);
  const supabase = await createClient();
  await supabase.from("tournaments").delete().eq("id", tournamentId);
  revalidatePath("/coach/tournaments");
  revalidatePath("/athlete/tournaments");
  return { ok: true };
}
