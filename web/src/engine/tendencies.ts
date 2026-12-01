import { DAY_MS, League, TeamGame } from './league';
import { DEFAULT_POOL, playerPool } from './pools';
import type { Role } from './types';
import { ROLES } from './types';

/** A count with its sample: every number in a scouting report must say how many games it is from. */
export interface Count {
  key: string;
  n: number; // times it happened
  of: number; // opportunities
  rate: number;
  wins?: number;
}

export interface FearlessShift {
  bucket: 'G1' | 'G2' | 'G3+';
  picks: number;
  /** Share of picks that were one of the player's top-3 champions (by recency-weighted pool) going in. */
  top3: number;
  /** Share of picks on a champion the player had not played in the previous 400 days. */
  fresh: number;
}

export interface TeamTendencies {
  teamId: string;
  games: number;
  since: number;
  asOf: number;
  /** Champions this team takes with its first pick (B1, or R1/R2 on red). */
  firstPicks: Count[];
  /** First-phase bans, by side. */
  firstBans: { blue: Count[]; red: Count[] };
  /** Which role their first-rotation picks fill, and which role they leave for the last pick. */
  firstPickRole: Count[];
  lastPickRole: Count[];
  /** Which opposing role their bans are aimed at (by each banned champion's main role). */
  banRole: Count[];
  /** Champions picked in this team's game 1s, the openers they come back to. */
  game1Openers: Count[];
  /** Blind vs. flex: share of first-rotation picks on champions played in 2+ roles league-wide. */
  flexShare: Count;
  fearless: FearlessShift[];
}

const count = (m: Map<string, { n: number; wins: number }>, of: number, top = 8): Count[] =>
  [...m.entries()]
    .map(([key, v]) => ({ key, n: v.n, of, rate: of ? v.n / of : 0, wins: v.wins }))
    .sort((a, b) => b.n - a.n || a.key.localeCompare(b.key))
    .slice(0, top);

const bump = (m: Map<string, { n: number; wins: number }>, key: string, won: boolean) => {
  const e = m.get(key) ?? { n: 0, wins: 0 };
  e.n++;
  if (won) e.wins++;
  m.set(key, e);
};

/** The team's own picks in draft order with their slot sequence numbers. */
function ownPicks(tg: TeamGame) {
  return tg.game.draft.filter((a) => a.kind === 'pick' && a.team_id === tg.teamId).sort((a, b) => a.seq - b.seq);
}

function roleOf(tg: TeamGame, champion: string): Role | undefined {
  return tg.players.find((p) => p.champion === champion)?.role;
}

export function teamTendencies(league: League, teamId: string, asOf: number, windowDays = 180): TeamTendencies {
  const since = asOf - windowDays * DAY_MS;
  const games = league.teamGames(teamId, asOf).filter((g) => g.t >= since);
  const firstPicks = new Map<string, { n: number; wins: number }>();
  const firstBans = { blue: new Map<string, { n: number; wins: number }>(), red: new Map<string, { n: number; wins: number }>() };
  const firstPickRole = new Map<string, { n: number; wins: number }>();
  const lastPickRole = new Map<string, { n: number; wins: number }>();
  const banRole = new Map<string, { n: number; wins: number }>();
  const openers = new Map<string, { n: number; wins: number }>();
  let flex = 0;
  let firstRotation = 0;
  let sides = { blue: 0, red: 0 };
  let g1 = 0;
  let bans = 0;

  for (const tg of games) {
    const picks = ownPicks(tg);
    if (picks.length < 5) continue;
    bump(firstPicks, picks[0].champion, tg.won);
    sides[tg.side]++;
    for (const b of tg.game.draft.filter((a) => a.kind === 'ban' && a.team_id === teamId && a.seq <= 6)) bump(firstBans[tg.side], b.champion, tg.won);
    for (const b of tg.bans) {
      const r = league.mainRole(b);
      if (r) {
        bump(banRole, r, tg.won);
        bans++;
      }
    }
    // First rotation = picks in slots 7-12; blue has 3 of them (7, 10, 11), red has 3 (8, 9, 12).
    for (const p of picks.filter((a) => a.seq <= 12)) {
      const r = roleOf(tg, p.champion);
      if (r) bump(firstPickRole, r, tg.won);
      firstRotation++;
      const roles = league.championRoles.get(p.champion);
      if (roles) {
        const total = [...roles.values()].reduce((s, v) => s + v, 0);
        const flexRoles = [...roles.values()].filter((v) => v / total >= 0.15).length;
        if (flexRoles >= 2) flex++;
      }
    }
    const last = roleOf(tg, picks[picks.length - 1].champion);
    if (last) bump(lastPickRole, last, tg.won);
    if (tg.game.game_number === 1) {
      g1++;
      for (const p of picks) bump(openers, p.champion, tg.won);
    }
  }
  const n = games.length;
  return {
    teamId,
    games: n,
    since,
    asOf,
    firstPicks: count(firstPicks, n),
    firstBans: { blue: count(firstBans.blue, sides.blue), red: count(firstBans.red, sides.red) },
    firstPickRole: ROLES.map((r) => ({ key: r, n: firstPickRole.get(r)?.n ?? 0, of: firstRotation, rate: firstRotation ? (firstPickRole.get(r)?.n ?? 0) / firstRotation : 0 })),
    lastPickRole: ROLES.map((r) => ({ key: r, n: lastPickRole.get(r)?.n ?? 0, of: n, rate: n ? (lastPickRole.get(r)?.n ?? 0) / n : 0 })),
    banRole: ROLES.map((r) => ({ key: r, n: banRole.get(r)?.n ?? 0, of: bans, rate: bans ? (banRole.get(r)?.n ?? 0) / bans : 0 })),
    game1Openers: count(openers, g1, 10),
    flexShare: { key: 'flex', n: flex, of: firstRotation, rate: firstRotation ? flex / firstRotation : 0 },
    fearless: fearlessShift(league, games),
  };
}

/**
 * How Fearless bends this team's picks away from comfort: for each game number, how often a
 * player is on one of their top-3 champions, and how often on something they have not played
 * in the previous 400 days.
 */
export function fearlessShift(league: League, games: TeamGame[]): FearlessShift[] {
  const acc = { G1: { picks: 0, top3: 0, fresh: 0 }, G2: { picks: 0, top3: 0, fresh: 0 }, 'G3+': { picks: 0, top3: 0, fresh: 0 } };
  for (const tg of games) {
    const bucket = tg.game.game_number === 1 ? 'G1' : tg.game.game_number === 2 ? 'G2' : 'G3+';
    for (const p of tg.players) {
      const pool = playerPool(league, p, tg.teamId, { ...DEFAULT_POOL, asOf: tg.t });
      if (pool.games < 10) continue; // need a real pool to call something "comfort"
      const rank = pool.entries.findIndex((e) => e.champion === p.champion);
      acc[bucket].picks++;
      if (rank >= 0 && rank < 3) acc[bucket].top3++;
      if (rank < 0) acc[bucket].fresh++;
    }
  }
  return (['G1', 'G2', 'G3+'] as const).map((bucket) => ({
    bucket,
    picks: acc[bucket].picks,
    top3: acc[bucket].picks ? acc[bucket].top3 / acc[bucket].picks : 0,
    fresh: acc[bucket].picks ? acc[bucket].fresh / acc[bucket].picks : 0,
  }));
}
