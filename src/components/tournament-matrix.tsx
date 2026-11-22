"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  bergerRounds,
  computeStandings,
  matchKey,
  parseScoreInput,
} from "@/lib/tournaments";
import {
  addTournamentPlayerAction,
  deleteTournamentAction,
  deleteTournamentPlayerAction,
  importTournamentJsonAction,
  saveMatchScoreAction,
  updateTournamentAction,
  updateTournamentPlayerAction,
} from "@/app/actions/tournaments";
import type { Dictionary } from "@/i18n";
import type { Tournament, TournamentMatch, TournamentPlayer } from "@/lib/types";

export function TournamentMatrixView({
  tournament,
  players,
  matches,
  d,
  athletes = [],
  myAthleteId = null,
  editable = false,
}: {
  tournament: Tournament;
  players: TournamentPlayer[];
  matches: TournamentMatch[];
  d: Dictionary["tournaments"];
  athletes?: { id: string; name: string }[];
  myAthleteId?: string | null;
  editable?: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [tab, setTab] = useState<"matrix" | "rounds" | "ranking" | "links">("matrix");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState(tournament.title);
  const [dateDraft, setDateDraft] = useState(tournament.played_on);
  const [courtsDraft, setCourtsDraft] = useState(tournament.courts);
  const [npA, setNpA] = useState<string | null>(null);
  const [npGA, setNpGA] = useState("");
  const [npB, setNpB] = useState<string | null>(null);
  const [npGB, setNpGB] = useState("");

  const sortedPlayers = [...players].sort((a, b) => a.seed - b.seed);
  const n = sortedPlayers.length;
  const totalMatches = (n * (n - 1)) / 2;

  const [localScores, setLocalScores] = useState<Map<string, { a: number; b: number }>>(() => {
    const m = new Map<string, { a: number; b: number }>();
    for (const x of matches) {
      m.set(matchKey(x.player_a_seed, x.player_b_seed), { a: x.score_a, b: x.score_b });
    }
    return m;
  });

  const virtualMatches: TournamentMatch[] = [...localScores.entries()].map(([k, v]) => {
    const [sa, sb] = k.split("-").map(Number);
    return {
      id: k,
      tournament_id: tournament.id,
      player_a_seed: sa,
      player_b_seed: sb,
      score_a: v.a,
      score_b: v.b,
      updated_at: "",
    };
  });

  const standings = computeStandings(sortedPlayers, virtualMatches);
  const placeBySeed = new Map(standings.map((s) => [s.seed, s.place]));
  const winsBySeed = new Map(standings.map((s) => [s.seed, s.wins]));
  const doneCount = localScores.size;
  const maxWins = standings.length ? Math.max(...standings.map((s) => s.wins)) : 0;
  const leaders = standings.filter((s) => s.wins === maxWins && maxWins > 0);
  const rounds = bergerRounds(n);
  const mySeed = myAthleteId
    ? (sortedPlayers.find(
        (p) => p.athlete_id === myAthleteId || p.partner_athlete_id === myAthleteId,
      )?.seed ?? null)
    : null;

  const getScore = (i: number, j: number) => {
    const v = localScores.get(matchKey(i, j));
    if (!v) return null;
    return i < j ? { a: v.a, b: v.b } : { a: v.b, b: v.a };
  };

  const handleScoreCommit = (seedA: number, seedB: number, raw: string) => {
    const k = matchKey(seedA, seedB);
    const trimmed = raw.trim();
    if (!trimmed) {
      setLocalScores((prev) => {
        const next = new Map(prev);
        next.delete(k);
        return next;
      });
    } else {
      const p = parseScoreInput(trimmed);
      if (!p) {
        setStatusMsg(d.invalidScore);
        return;
      }
      const val = seedA < seedB ? { a: p.x, b: p.y } : { a: p.y, b: p.x };
      setLocalScores((prev) => new Map(prev).set(k, val));
    }
    setStatusMsg(d.saving);
    startTransition(async () => {
      const res = await saveMatchScoreAction({
        tournamentId: tournament.id,
        seedA,
        seedB,
        rawScore: trimmed,
      });
      setStatusMsg(
        res.ok ? d.savedOk : res.error === "bad_score" ? d.errScore : (res.error ?? d.saveErr),
      );
    });
  };

  const exportJson = () => {
    const obj: Record<string, { a: number; b: number }> = {};
    for (const [k, v] of localScores.entries()) obj[k] = v;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 1,
            title: tournament.title,
            playedOn: tournament.played_on,
            players: sortedPlayers.map((p) => p.display_name),
            results: obj,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = `tournament-${tournament.played_on}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  const exportCsv = () => {
    const header = [
      d.colPlayer,
      ...sortedPlayers.map((p) => p.display_name),
      d.colWins,
      d.colPlace,
    ];
    const rows: (string | number)[][] = [header];
    for (const p of sortedPlayers) {
      const row: (string | number)[] = [p.display_name];
      for (const q of sortedPlayers) {
        if (p.seed === q.seed) row.push("—");
        else {
          const s = getScore(p.seed, q.seed);
          row.push(s ? `${s.a}:${s.b}` : "");
        }
      }
      row.push(winsBySeed.get(p.seed) ?? 0, placeBySeed.get(p.seed) ?? "");
      rows.push(row);
    }
    const csv =
      "\uFEFF" +
      rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const u = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = u;
    a.download = `tournament-${tournament.played_on}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  const handleImportJson = async (file: File) => {
    try {
      const d = JSON.parse(await file.text());
      if (!d.results || typeof d.results !== "object") throw new Error("bad json");
      startTransition(async () => {
        const res = await importTournamentJsonAction({
          tournamentId: tournament.id,
          results: d.results,
        });
        if (res.ok) {
          setStatusMsg(d.importedN.replace("{n}", String(res.count)));
          router.refresh();
        }
      });
    } catch {
      setStatusMsg(d.badJson);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top stats */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-3">
          <div className="text-xl font-bold tabular-nums">{doneCount} / {totalMatches}</div>
          <div className="text-xs text-muted">{d.doneLabel}</div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-3">
          <div className="text-xl font-bold tabular-nums">{totalMatches - doneCount}</div>
          <div className="text-xs text-muted">{d.leftLabel}</div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-3">
          <div className="text-xl font-bold truncate">
            {leaders.length === 0
              ? "—"
              : leaders.length === 1
                ? leaders[0].name
                : `${leaders[0].name} (${d.leadersMore.replace("{n}", String(leaders.length - 1))})`}
          </div>
          <div className="text-xs text-muted">{d.leaderLabel}</div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-3">
          <div className="text-xl font-bold tabular-nums">{maxWins}</div>
          <div className="text-xs text-muted">{d.leaderWinsLabel}</div>
        </div>
      </div>

      {/* Athlete's own matches highlight */}
      {mySeed !== null && (
        <section className="rounded-xl border border-accent/40 bg-accent/5 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">
              {d.myGames} · {d.colPlace} #{placeBySeed.get(mySeed)} · {d.colWins}: {winsBySeed.get(mySeed)}/{n - 1}
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sortedPlayers
              .filter((p) => p.seed !== mySeed)
              .map((opp) => {
                const s = getScore(mySeed, opp.seed);
                const won = s ? s.a > s.b : null;
                return (
                  <div
                    key={opp.seed}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                      won === true
                        ? "border-ok/40 bg-ok/10"
                        : won === false
                          ? "border-danger/30 bg-danger/5"
                          : "border-border bg-surface"
                    }`}
                  >
                    <span className="truncate font-medium">vs {opp.display_name}</span>
                    <span className="ml-2 font-bold tabular-nums">
                      {s ? `${s.a}:${s.b}` : "—"}
                    </span>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* Sub-tabs + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["matrix", d.tabMatrix],
              ["rounds", d.tabRounds],
              ["ranking", d.tabRanking],
              ...(editable ? ([["links", d.tabLinks]] as const) : []),
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                tab === k ? "border-accent bg-accent text-white" : "border-border bg-surface"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {statusMsg && <span className="text-muted">{statusMsg}</span>}
          <button type="button" onClick={exportJson} className="rounded-lg border border-border bg-surface px-2.5 py-1.5">
            JSON
          </button>
          {editable && (
            <label className="cursor-pointer rounded-lg border border-border bg-surface px-2.5 py-1.5">
              {d.importJsonBtn}
              <input
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportJson(f);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          <button type="button" onClick={exportCsv} className="rounded-lg border border-border bg-surface px-2.5 py-1.5">
            CSV
          </button>
          <button type="button" onClick={() => window.print()} className="rounded-lg border border-border bg-surface px-2.5 py-1.5">
            {d.printBtn}
          </button>
        </div>
      </div>

      {/* Tab 1: Matrix */}
      {tab === "matrix" && (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full min-w-[780px] border-collapse text-xs">
            <thead>
              <tr className="bg-foreground/5">
                <th className="w-8 border border-border p-2 text-center">{d.colNum}</th>
                <th className="min-w-[140px] border border-border p-2 text-left">{d.colPlayer}</th>
                {sortedPlayers.map((p) => (
                  <th key={p.seed} className="w-14 border border-border p-2 text-center">
                    {p.seed + 1}
                  </th>
                ))}
                <th className="w-14 border border-border p-2 text-center font-bold">{d.colWins}</th>
                <th className="w-14 border border-border p-2 text-center font-bold">{d.colPlace}</th>
              </tr>
            </thead>
            <tbody>
              {sortedPlayers.map((rowP) => {
                const isMe = rowP.seed === mySeed;
                return (
                  <tr key={rowP.seed} className={isMe ? "bg-accent/10" : ""}>
                    <th className="border border-border bg-foreground/5 p-2 text-center">
                      {rowP.seed + 1}
                    </th>
                    <th className="border border-border p-2 text-left font-semibold">
                      {rowP.athlete_id && editable ? (
                        <Link href={`/coach/athletes/${rowP.athlete_id}`} className="text-accent hover:underline">
                          {rowP.display_name}
                        </Link>
                      ) : (
                        rowP.display_name
                      )}
                    </th>
                    {sortedPlayers.map((colP) => {
                      if (rowP.seed === colP.seed) {
                        return <td key={colP.seed} className="border border-border bg-foreground/80" />;
                      }
                      const s = getScore(rowP.seed, colP.seed);
                      const won = s ? s.a > s.b : null;
                      const isUpper = rowP.seed < colP.seed;
                      if (editable && isUpper) {
                        return (
                          <td
                            key={colP.seed}
                            className={`border border-border p-0 text-center ${
                              won === true ? "bg-ok/15 font-bold" : ""
                            }`}
                          >
                            <input
                              key={`${rowP.seed}-${colP.seed}-${s ? `${s.a}:${s.b}` : ""}`}
                              defaultValue={s ? `${s.a}:${s.b}` : ""}
                              placeholder="—"
                              onBlur={(e) => {
                                const cur = s ? `${s.a}:${s.b}` : "";
                                if (e.target.value.trim() !== cur) {
                                  handleScoreCommit(rowP.seed, colP.seed, e.target.value);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                              }}
                              className="w-full bg-transparent py-2 text-center text-xs font-semibold tabular-nums focus:bg-accent/10 focus:outline-none"
                            />
                          </td>
                        );
                      }
                      return (
                        <td
                          key={colP.seed}
                          className={`border border-border p-2 text-center tabular-nums ${
                            !isUpper ? "bg-foreground/[0.03] text-muted" : ""
                          } ${won === true ? "bg-ok/15 font-bold text-ok" : ""}`}
                        >
                          {s ? `${s.a}:${s.b}` : ""}
                        </td>
                      );
                    })}
                    <td className="border border-border bg-foreground/5 p-2 text-center font-bold tabular-nums">
                      {winsBySeed.get(rowP.seed) ?? 0}
                    </td>
                    <td className="border border-border bg-foreground/5 p-2 text-center font-bold tabular-nums">
                      {placeBySeed.get(rowP.seed) ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: Rounds & courts */}
      {tab === "rounds" && (
        <div className="space-y-3">
          {rounds.map((pairs, rIdx) => {
            const doneInRound = pairs.filter(([a, b]) => getScore(a, b) !== null).length;
            return (
              <div key={rIdx} className="rounded-xl border border-border bg-surface p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-bold">{d.roundN.replace("{n}", String(rIdx + 1))}</h3>
                  <span className="text-xs text-muted">
                    {d.roundProgress
                      .replace("{done}", String(doneInRound))
                      .replace("{total}", String(pairs.length))}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {pairs.map(([a, b], mIdx) => {
                    const pA = sortedPlayers[a];
                    const pB = sortedPlayers[b];
                    if (!pA || !pB) return null;
                    const s = getScore(a, b);
                    const courtLabel =
                      mIdx < tournament.courts
                        ? d.court.replace("{n}", String(mIdx + 1))
                        : d.freeCourt;
                    return (
                      <div
                        key={`${a}-${b}`}
                        className={`rounded-lg border p-2.5 text-xs ${
                          s ? "border-ok/40 bg-ok/5" : "border-border"
                        }`}
                      >
                        <div className="mb-1 text-[11px] text-muted">
                          {courtLabel} · {d.matchN.replace("{n}", String(mIdx + 1))}
                        </div>
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className="truncate">{pA.display_name}</span>
                          {editable ? (
                            <input
                              key={`r-${a}-${b}-${s ? `${s.a}:${s.b}` : ""}`}
                              defaultValue={s ? `${s.a}:${s.b}` : ""}
                              placeholder="21:15"
                              onBlur={(e) => {
                                const cur = s ? `${s.a}:${s.b}` : "";
                                if (e.target.value.trim() !== cur) {
                                  handleScoreCommit(a, b, e.target.value);
                                }
                              }}
                              className="w-20 rounded border border-border bg-surface px-2 py-1 text-center font-bold tabular-nums"
                            />
                          ) : (
                            <span className="font-bold text-accent tabular-nums">
                              {s ? `${s.a}:${s.b}` : "—"}
                            </span>
                          )}
                          <span className="truncate text-right">{pB.display_name}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tab 3: Ranking */}
      {tab === "ranking" && (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="p-2.5">{d.colPlace}</th>
                <th className="p-2.5">{d.colPlayer}</th>
                <th className="p-2.5">{d.colPlayed}</th>
                <th className="p-2.5">{d.colWins}</th>
                <th className="p-2.5">{d.colLosses}</th>
                <th className="p-2.5">{d.colPoints}</th>
                <th className="p-2.5">{d.colDiff}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {standings.map((r) => (
                <tr
                  key={r.seed}
                  className={`border-b border-border/50 last:border-0 ${
                    r.seed === mySeed ? "bg-accent/10 font-semibold" : ""
                  }`}
                >
                  <td className="p-2.5 font-bold">{r.place}</td>
                  <td className="p-2.5 font-medium">
                    {r.athleteId && editable ? (
                      <Link href={`/coach/athletes/${r.athleteId}`} className="text-accent hover:underline">
                        {r.name}
                      </Link>
                    ) : (
                      r.name
                    )}
                  </td>
                  <td className="p-2.5">{r.played}/{n - 1}</td>
                  <td className="p-2.5 font-bold text-ok">{r.wins}</td>
                  <td className="p-2.5 text-muted">{r.losses}</td>
                  <td className="p-2.5 text-muted">{r.pointsFor}:{r.pointsAgainst}</td>
                  <td className="p-2.5 font-semibold">
                    {r.diff > 0 ? `+${r.diff}` : r.diff}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 4: Settings, participants & athlete links */}
      {tab === "links" && editable && (
        <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
          {/* Settings: title / date / courts */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted">{d.sectionSettings}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="block min-w-40 flex-1">
                <span className="mb-0.5 block text-[11px] text-muted">{d.fieldName}</span>
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="mb-0.5 block text-[11px] text-muted">{d.fieldDate}</span>
                <input
                  type="date"
                  value={dateDraft}
                  onChange={(e) => setDateDraft(e.target.value)}
                  className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="block w-16">
                <span className="mb-0.5 block text-[11px] text-muted">{d.fieldCourts}</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={courtsDraft}
                  onChange={(e) => setCourtsDraft(Number(e.target.value) || 4)}
                  className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setStatusMsg(d.saving);
                  startTransition(async () => {
                    const res = await updateTournamentAction({
                      tournamentId: tournament.id,
                      title: titleDraft,
                      playedOn: dateDraft,
                      courts: courtsDraft,
                    });
                    setStatusMsg(res.ok ? d.savedOk : (res.error ?? d.saveErr));
                    if (res.ok) router.refresh();
                  });
                }}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold"
              >
                {d.saveBtn}
              </button>
            </div>
          </div>

          <p className="text-xs text-muted">
            {d.linksHint}
          </p>
          <div className="divide-y divide-border/60 text-sm">
            {sortedPlayers.map((p) => (
              <ParticipantRow
                key={p.id}
                p={p}
                isPair={tournament.format !== "singles"}
                athletes={athletes}
                tournamentId={tournament.id}
                d={d}
                canRemove={
                  p.seed === sortedPlayers[sortedPlayers.length - 1]?.seed &&
                  sortedPlayers.length > 2
                }
                onStatus={setStatusMsg}
                onRefresh={() => router.refresh()}
              />
            ))}
          </div>

          {/* Add participant to an existing tournament */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted">
              {tournament.format === "singles" ? d.fieldPlayers : d.fieldPairs}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <SlotEditor
                athleteId={npA}
                guest={npGA}
                athletes={athletes}
                d={d}
                onAthlete={setNpA}
                onGuest={setNpGA}
              />
              {tournament.format !== "singles" && (
                <>
                  <span className="text-muted">/</span>
                  <SlotEditor
                    athleteId={npB}
                    guest={npGB}
                    athletes={athletes}
                    d={d}
                    onAthlete={setNpB}
                    onGuest={setNpGB}
                  />
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  const isPair = tournament.format !== "singles";
                  const nameOf = (id: string | null) =>
                    athletes.find((a) => a.id === id)?.name ?? "";
                  const label = isPair
                    ? [npA ? nameOf(npA) : npGA.trim(), npB ? nameOf(npB) : npGB.trim()]
                        .filter(Boolean)
                        .join(" / ")
                    : npA
                      ? nameOf(npA)
                      : npGA.trim();
                  if (!label) {
                    setStatusMsg(d.errMinPlayers);
                    return;
                  }
                  setStatusMsg(d.saving);
                  startTransition(async () => {
                    const res = await addTournamentPlayerAction({
                      tournamentId: tournament.id,
                      displayName: label,
                      athleteId: npA,
                      partnerAthleteId: isPair ? npB : null,
                    });
                    if (res.ok) {
                      setNpA(null);
                      setNpGA("");
                      setNpB(null);
                      setNpGB("");
                      setStatusMsg(d.playerAdded);
                      router.refresh();
                    } else {
                      setStatusMsg(res.error ?? d.saveErr);
                    }
                  });
                }}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold"
              >
                {tournament.format === "singles" ? d.addPlayer : d.addPair}
              </button>
            </div>
          </div>
          <div className="border-t border-border pt-3">
            <button
              type="button"
              onClick={() => {
                if (!confirm(d.deleteConfirm)) return;
                startTransition(async () => {
                  await deleteTournamentAction(tournament.id);
                  router.push("/coach/tournaments");
                });
              }}
              className="rounded-lg border border-danger/40 px-3 py-1.5 text-xs font-medium text-danger"
            >
              {d.deleteBtn}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One tournament slot: pick a system athlete OR type a guest name. */
export function SlotEditor({
  athleteId,
  guest,
  athletes,
  d,
  onAthlete,
  onGuest,
  onGuestBlur,
}: {
  athleteId: string | null;
  guest: string;
  athletes: { id: string; name: string }[];
  d: Dictionary["tournaments"];
  onAthlete: (id: string | null) => void;
  onGuest: (name: string) => void;
  onGuestBlur?: (name: string) => void;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <select
        value={athleteId ?? ""}
        onChange={(e) => onAthlete(e.target.value || null)}
        className="w-36 shrink-0 rounded-lg border border-border bg-surface px-2 py-1.5 text-xs"
      >
        <option value="">{d.guest}</option>
        {athletes.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      {!athleteId && (
        <input
          value={guest}
          onChange={(e) => onGuest(e.target.value)}
          onBlur={(e) => onGuestBlur?.(e.target.value)}
          placeholder={d.guestNamePh}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm"
        />
      )}
    </span>
  );
}

/**
 * One participant row in the links tab. Each slot of a pair is edited
 * independently: athlete select + guest-name field. The stored
 * display_name is recomposed as "A / B" so slot ownership stays clear.
 */
function ParticipantRow({
  p,
  isPair,
  athletes,
  tournamentId,
  d,
  canRemove,
  onStatus,
  onRefresh,
}: {
  p: TournamentPlayer;
  isPair: boolean;
  athletes: { id: string; name: string }[];
  tournamentId: string;
  d: Dictionary["tournaments"];
  canRemove: boolean;
  onStatus: (msg: string | null) => void;
  onRefresh: () => void;
}) {
  const [, startTransition] = useTransition();
  const parts = p.display_name.split(" / ");
  const [aId, setAId] = useState<string | null>(p.athlete_id);
  const [bId, setBId] = useState<string | null>(p.partner_athlete_id);
  const [gA, setGA] = useState((parts[0] ?? "").trim());
  const [gB, setGB] = useState((parts[1] ?? "").trim());

  const nameOf = (id: string | null) => athletes.find((a) => a.id === id)?.name ?? "";

  const commit = (o?: {
    aId?: string | null;
    bId?: string | null;
    gA?: string;
    gB?: string;
  }) => {
    const na = o && "aId" in o ? (o.aId ?? null) : aId;
    const nb = o && "bId" in o ? (o.bId ?? null) : bId;
    const ga = o?.gA ?? gA;
    const gb = o?.gB ?? gB;
    const label = isPair
      ? [na ? nameOf(na) : ga.trim(), nb ? nameOf(nb) : gb.trim()]
          .filter(Boolean)
          .join(" / ")
      : na
        ? nameOf(na)
        : ga.trim();
    if (!label) {
      onStatus(d.emptyParticipant);
      return;
    }
    if (
      label === p.display_name &&
      na === p.athlete_id &&
      (isPair ? nb : null) === p.partner_athlete_id
    ) {
      return;
    }
    onStatus(d.saving);
    startTransition(async () => {
      const res = await updateTournamentPlayerAction({
        playerId: p.id,
        tournamentId,
        displayName: label,
        athleteId: na,
        partnerAthleteId: isPair ? nb : null,
      });
      onStatus(res.ok ? d.savedOk : (res.error ?? d.saveErr));
      if (res.ok) onRefresh();
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 py-2">
      <span className="w-6 shrink-0 text-xs text-muted">#{p.seed + 1}</span>
      <SlotEditor
        athleteId={aId}
        guest={gA}
        athletes={athletes}
        d={d}
        onAthlete={(v) => {
          setAId(v);
          commit({ aId: v });
        }}
        onGuest={setGA}
        onGuestBlur={(v) => commit({ gA: v })}
      />
      {isPair && (
        <>
          <span className="text-muted">/</span>
          <SlotEditor
            athleteId={bId}
            guest={gB}
            athletes={athletes}
            d={d}
            onAthlete={(v) => {
              setBId(v);
              commit({ bId: v });
            }}
            onGuest={setGB}
            onGuestBlur={(v) => commit({ gB: v })}
          />
        </>
      )}
      {canRemove && (
        <button
          type="button"
          title={d.removeLastPlayer}
          onClick={() => {
            if (!confirm(d.removePlayerConfirm)) return;
            startTransition(async () => {
              const res = await deleteTournamentPlayerAction({
                playerId: p.id,
                tournamentId,
              });
              onStatus(res.ok ? d.savedOk : (res.error ?? d.saveErr));
              if (res.ok) onRefresh();
            });
          }}
          className="rounded-lg border border-danger/40 px-2 py-1.5 text-xs text-danger"
        >
          ✕
        </button>
      )}
    </div>
  );
}
