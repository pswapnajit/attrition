import { League, recency } from './league';
import type { Player, Role } from './types';

export interface PoolEntry {
  champion: string;
  games: number; // raw games on this champion in the window
  wins: number;
  weight: number; // recency-weighted games
  share: number; // weight / total weight of the pool (0..1)
  lastPlayed: number;
}

export interface PlayerPool {
  player: Player;
  teamId: string;
  role: Role;
  games: number;
  entries: PoolEntry[]; // sorted by weight, descending
  total: number;
}

export interface PoolOptions {
  asOf: number;
  halfLifeDays: number;
  windowDays: number;
}

export const DEFAULT_POOL: Omit<PoolOptions, 'asOf'> = { halfLifeDays: 120, windowDays: 400 };

/**
 * A player's champion pool: every champion they played (in any team, any role
 * they hold now) within the window, weighted by recency.
 */
export function playerPool(league: League, player: Player, teamId: string, opts: PoolOptions): PlayerPool {
  const since = opts.asOf - opts.windowDays * 86_400_000;
  const map = new Map<string, PoolEntry>();
  let games = 0;
  for (const g of league.games) {
    const t = Date.parse(g.started_at);
    if (t >= opts.asOf || t < since) continue;
    const blue = g.blue_players.find((p) => p.player_id === player.player_id);
    const p = blue ?? g.red_players.find((q) => q.player_id === player.player_id);
    if (!p) continue;
    games += 1;
    const team = blue ? g.blue_id : g.red_id;
    const e = map.get(p.champion) ?? { champion: p.champion, games: 0, wins: 0, weight: 0, share: 0, lastPlayed: 0 };
    e.games += 1;
    e.wins += g.winner_id === team ? 1 : 0;
    e.weight += recency(t, opts.asOf, opts.halfLifeDays);
    e.lastPlayed = Math.max(e.lastPlayed, t);
    map.set(p.champion, e);
  }
  const entries = [...map.values()].sort((a, b) => b.weight - a.weight || b.games - a.games);
  const total = entries.reduce((s, e) => s + e.weight, 0);
  for (const e of entries) e.share = total > 0 ? e.weight / total : 0;
  return { player, teamId, role: player.role, games, entries, total };
}

export function teamPools(league: League, teamId: string, opts: PoolOptions): PlayerPool[] {
  return league.roster(teamId, opts.asOf).map((p) => playerPool(league, p, teamId, opts));
}

/** Share of a pool still available once `locked` champions are gone. */
export function remainingShare(pool: PlayerPool, locked: Set<string>): number {
  let s = 0;
  for (const e of pool.entries) if (!locked.has(e.champion)) s += e.share;
  return s;
}

/** Index of a champion in a pool by weight (0 = most played), or -1. */
export function comfortRank(pool: PlayerPool, champion: string): number {
  return pool.entries.findIndex((e) => e.champion === champion);
}

/** Smoothed share used by the predictor: unseen champions still get a little mass. */
const weightIndex = new WeakMap<PlayerPool, Map<string, number>>();

export function smoothedShare(pool: PlayerPool | undefined, champion: string, alpha = 0.15): number {
  if (!pool || pool.total === 0) return 0;
  let idx = weightIndex.get(pool);
  if (!idx) {
    idx = new Map(pool.entries.map((e) => [e.champion, e.weight]));
    weightIndex.set(pool, idx);
  }
  return ((idx.get(champion) ?? 0) + alpha / 20) / (pool.total + alpha);
}
