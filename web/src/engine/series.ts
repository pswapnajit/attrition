import { League } from './league';
import { PlayerPool, remainingShare } from './pools';
import { DraftState, MatchContext, matchContext, sampleSlot, Side2 } from './predict';
import { DRAFT_ORDER } from './rules';
import type { Role, Side } from './types';

/** A pick the coach commits to: "we take `champion` in game `game`". */
export interface ForcedPick {
  game: number; // 1-based
  team: 'us' | 'them';
  champion: string;
}

export interface SeriesOptions {
  us: string;
  them: string;
  bestOf: 3 | 5;
  asOf: number;
  /** Picks already played in this series (games 1..k), both teams, in order. */
  played?: string[][];
  forced?: ForcedPick[];
  iterations?: number;
  seed?: number;
  /** Which side we are on in game 1; sides then alternate (the loser usually picks side). */
  usFirstSide?: Side;
}

export interface PlayerErosion {
  name: string;
  role: Role;
  team: 'us' | 'them';
  poolGames: number;
  /** Expected share of the player's (recency-weighted) pool still pickable at the start of each game. */
  remaining: number[];
  /** Their top champions and the probability each is still available at the start of each game. */
  top: { champion: string; share: number; games: number; available: number[] }[];
}

export interface SeriesForecast {
  bestOf: number;
  iterations: number;
  players: PlayerErosion[];
  /** Champions most often taken by each team in each simulated game. */
  likelyPicks: { game: number; team: 'us' | 'them'; champion: string; p: number }[][];
  /** Probability a champion is already locked at the start of each game. */
  lockedBy: Map<string, number[]>;
}

/** Small deterministic PRNG so forecasts are reproducible. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Monte Carlo forecast of a Fearless series that goes the distance: both teams draft with the
 * predictor, every pick is locked for the rest of the series, and we track how much of each
 * player's champion pool survives into each game.
 */
export function forecastSeries(league: League, o: SeriesOptions): SeriesForecast {
  const iterations = o.iterations ?? 200;
  const seed = o.seed ?? 42;
  // Common random numbers: one uniform per (iteration, game, slot). A what-if run then uses the
  // same draws as the baseline wherever its state is the same, so the difference between the two
  // forecasts is the effect of the commitment, not sampling noise.
  const draw = (it: number, g: number, seq: number) => mulberry32(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(it + 1, 0x85ebca6b) ^ Math.imul(g * 32 + seq + 1, 0xc2b2ae35))();
  const played = o.played ?? [];
  const ctxUsBlue = matchContext(league, o.us, o.them, o.asOf);
  const ctxUsRed: MatchContext = {
    ...ctxUsBlue,
    teams: { blue: o.them, red: o.us },
    pools: { blue: ctxUsBlue.pools.red, red: ctxUsBlue.pools.blue },
    habits: { blue: ctxUsBlue.habits.red, red: ctxUsBlue.habits.blue },
  };
  const usPools = ctxUsBlue.pools.blue;
  const themPools = ctxUsBlue.pools.red;
  const all: { pool: PlayerPool; team: 'us' | 'them' }[] = [
    ...usPools.map((pool) => ({ pool, team: 'us' as const })),
    ...themPools.map((pool) => ({ pool, team: 'them' as const })),
  ];
  const n = o.bestOf;
  const remaining = all.map(() => new Array(n).fill(0));
  const topAvail = all.map(({ pool }) => pool.entries.slice(0, 6).map(() => new Array(n).fill(0)));
  const lockedCount = new Map<string, number[]>();
  const pickCount: Map<string, number>[][] = Array.from({ length: n }, () => [new Map(), new Map()]);

  for (let it = 0; it < iterations; it++) {
    const locked = new Set<string>(played.flat());
    const prevBans: Side2<Set<string>> = { blue: new Set(), red: new Set() };
    let usBans = new Set<string>();
    let themBans = new Set<string>();
    for (let g = 0; g < n; g++) {
      // Record the state at the start of game g+1.
      all.forEach(({ pool }, i) => {
        remaining[i][g] += remainingShare(pool, locked);
        pool.entries.slice(0, 6).forEach((e, j) => {
          if (!locked.has(e.champion)) topAvail[i][j][g] += 1;
        });
      });
      for (const c of locked) {
        const arr = lockedCount.get(c) ?? new Array(n).fill(0);
        arr[g] += 1;
        lockedCount.set(c, arr);
      }
      if (g < played.length) {
        continue; // already played: its picks are in `locked` from the start
      }
      const usSide: Side = (g % 2 === 0) === ((o.usFirstSide ?? 'blue') === 'blue') ? 'blue' : 'red';
      const ctx = usSide === 'blue' ? ctxUsBlue : ctxUsRed;
      prevBans.blue = usSide === 'blue' ? usBans : themBans;
      prevBans.red = usSide === 'blue' ? themBans : usBans;
      const state: DraftState = { actions: [], locked: new Set(locked), prevBans };
      const forcedNow = (o.forced ?? []).filter((f) => f.game === g + 1 && !locked.has(f.champion));
      for (const slot of DRAFT_ORDER) {
        const team: 'us' | 'them' = slot.side === usSide ? 'us' : 'them';
        let champion: string | undefined;
        if (slot.kind === 'pick') {
          const f = forcedNow.find((x) => x.team === team && !state.actions.some((a) => a.champion === x.champion));
          if (f) champion = f.champion;
        }
        if (!champion) {
          // Nobody can take (by pick) or burn (by ban) a champion we have committed to for this game.
          const exclude =
            slot.kind === 'pick'
              ? new Set(forcedNow.filter((x) => x.team !== team).map((x) => x.champion))
              : new Set(forcedNow.map((x) => x.champion));
          const u = draw(it, g, slot.seq);
          champion = sampleSlot(league, ctx, state, slot.kind, slot.side, () => u, exclude);
          if (!champion) break;
        }
        state.actions.push({ seq: slot.seq, kind: slot.kind, side: slot.side, champion });
      }
      const gamePicks = state.actions.filter((a) => a.kind === 'pick');
      for (const a of gamePicks) {
        locked.add(a.champion);
        const team = a.side === usSide ? 0 : 1;
        pickCount[g][team].set(a.champion, (pickCount[g][team].get(a.champion) ?? 0) + 1);
      }
      usBans = new Set([...usBans, ...state.actions.filter((a) => a.kind === 'ban' && a.side === usSide).map((a) => a.champion)]);
      themBans = new Set([...themBans, ...state.actions.filter((a) => a.kind === 'ban' && a.side !== usSide).map((a) => a.champion)]);
    }
  }

  const players: PlayerErosion[] = all.map(({ pool, team }, i) => ({
    name: pool.player.name,
    role: pool.role,
    team,
    poolGames: pool.games,
    remaining: remaining[i].map((v) => v / iterations),
    top: pool.entries.slice(0, 6).map((e, j) => ({
      champion: e.champion,
      share: e.share,
      games: e.games,
      available: topAvail[i][j].map((v) => v / iterations),
    })),
  }));
  const likelyPicks = pickCount.map((teams, g) =>
    teams.flatMap((m, ti) =>
      [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([champion, c]) => ({ game: g + 1, team: (ti === 0 ? 'us' : 'them') as 'us' | 'them', champion, p: c / iterations })),
    ),
  );
  const lockedBy = new Map<string, number[]>();
  for (const [c, arr] of lockedCount) lockedBy.set(c, arr.map((v) => v / iterations));
  return { bestOf: n, iterations, players, likelyPicks, lockedBy };
}

export interface PlanItem {
  champion: string;
  score: number;
  reason: string;
  evidence: string;
  role?: Role;
}

export interface SeriesPlan {
  /** Contested comfort: in both teams' pools. Whoever locks it first denies the other for the series. */
  denyEarly: PlanItem[];
  /** For each late game: the champions that hold up most of an opponent player's surviving pool. */
  lateBans: { game: number; items: PlanItem[] }[];
  /** Our comfort picks the opponent rarely bans or plays: keep them for the deciding games. */
  reserves: PlanItem[];
}

/** Explainable series plan built from pools, habits and a baseline forecast. */
export function planSeries(league: League, o: SeriesOptions, forecast: SeriesForecast): SeriesPlan {
  const ctx = matchContext(league, o.us, o.them, o.asOf);
  const usPools = ctx.pools.blue;
  const themPools = ctx.pools.red;
  const usHabits = ctx.habits.blue;
  const themHabits = ctx.habits.red;

  const denyEarly: PlanItem[] = [];
  for (const tp of themPools) {
    for (const e of tp.entries.slice(0, 8)) {
      const ours = usPools
        .map((up) => ({ up, ue: up.entries.find((x) => x.champion === e.champion) }))
        .filter((x) => x.ue && x.ue.games >= 2)
        .sort((a, b) => (b.ue!.share ?? 0) - (a.ue!.share ?? 0))[0];
      if (!ours || e.games < 2) continue;
      const score = e.share * (0.5 + ours.ue!.share);
      denyEarly.push({
        champion: e.champion,
        role: tp.role,
        score,
        reason: `${Math.round(e.share * 100)}% of ${tp.player.name}'s pool, and ${ours.up.player.name} plays it too. Taking it first locks it out of the series for them.`,
        evidence: `${tp.player.name}: ${e.games} games (${e.wins}W). ${ours.up.player.name}: ${ours.ue!.games} games (${ours.ue!.wins}W).`,
      });
    }
  }
  denyEarly.sort((a, b) => b.score - a.score);

  const lateBans: SeriesPlan['lateBans'] = [];
  for (let g = 2; g < forecast.bestOf; g++) {
    const items: PlanItem[] = [];
    for (const p of forecast.players.filter((x) => x.team === 'them')) {
      const rem = Math.max(0.05, p.remaining[g]);
      for (const t of p.top) {
        const avail = t.available[g];
        if (avail < 0.35 || t.games < 2) continue;
        const shareOfRemaining = Math.min(1, (t.share * avail) / rem);
        items.push({
          champion: t.champion,
          role: p.role,
          score: shareOfRemaining,
          reason: `By game ${g + 1}, ${t.champion} is about ${Math.round(shareOfRemaining * 100)}% of what is left of ${p.name}'s pool (${Math.round(rem * 100)}% of the pool survives).`,
          evidence: `${p.name}: ${t.games} games on it; still unpicked in ${Math.round(avail * 100)}% of simulated series.`,
        });
      }
    }
    const seen = new Set<string>();
    lateBans.push({
      game: g + 1,
      items: items.sort((a, b) => b.score - a.score).filter((x) => (seen.has(x.champion) ? false : (seen.add(x.champion), true))).slice(0, 6),
    });
  }

  const reserves: PlanItem[] = [];
  for (const up of usPools) {
    for (const e of up.entries.slice(0, 8)) {
      if (e.games < 2) continue;
      const theyBan = themHabits.ban.get(e.champion) ?? 0;
      const theyPick = themHabits.pick.get(e.champion) ?? 0;
      const lockedByG3 = forecast.lockedBy.get(e.champion)?.[Math.min(2, forecast.bestOf - 1)] ?? 0;
      const ourUse = usHabits.pick.get(e.champion) ?? 0;
      const score = e.share * (1 - theyBan) * (1 - theyPick) * (1 - lockedByG3);
      if (score <= 0.02) continue;
      reserves.push({
        champion: e.champion,
        role: up.role,
        score,
        reason: `${up.player.name}'s comfort pick that the opponent rarely bans (${Math.round(theyBan * 100)}% of games) or plays (${Math.round(theyPick * 100)}%). Still open in game 3 in ${Math.round((1 - lockedByG3) * 100)}% of simulated series.`,
        evidence: `${up.player.name}: ${e.games} games (${e.wins}W); team picks it in ${Math.round(ourUse * 100)}% of recent games.`,
      });
    }
  }
  reserves.sort((a, b) => b.score - a.score);
  return { denyEarly: denyEarly.slice(0, 6), lateBans, reserves: reserves.slice(0, 6) };
}
