import { League, recency } from './league';
import { PlayerPool, teamPools, smoothedShare, DEFAULT_POOL } from './pools';
import { DRAFT_ORDER } from './rules';
import type { Kind, Role, Side } from './types';
import { ROLES } from './types';

/** Recency-weighted draft habits of one team. */
export interface TeamHabits {
  teamId: string;
  games: number;
  weight: number;
  pick: Map<string, number>; // champion -> weighted picks / weighted games
  ban: Map<string, number>;
  ban1: Map<string, number>; // first-phase bans only
  firstPick: Map<string, number>; // first-rotation picks (B1, R1, R2)
}

export interface Side2<T> {
  blue: T;
  red: T;
}

/** Everything the predictor needs about a matchup at a point in time. */
export interface MatchContext {
  asOf: number;
  teams: Side2<string>;
  pools: Side2<PlayerPool[]>;
  habits: Side2<TeamHabits>;
  meta: Map<string, number>; // league-wide pick+ban presence, recent
}

/** Floor added to player-pool affinity before the log, so off-pool picks are unlikely but possible. */
export let AFF_EPS = 0.01;
export function setAffEps(v: number) {
  AFF_EPS = v;
}

export interface Weights {
  pickAffinity: number;
  pickTeam: number;
  pickMeta: number;
  pickRoleFit: number;
  banTarget: number;
  banTeam: number;
  banMeta: number;
  banRepeat: number; // this team banned it earlier in the series
  banOppRepeat: number; // the opponent banned it earlier in the series
  pickOppBanned: number; // the opponent banned it earlier in the series (they fear it)
}

// Tuned by coordinate descent on Jun-Dec 2025 games (scripts/tune.ts), then checked on
// held-out 2026 games (scripts/eval.ts). The tuner drops player-pool affinity for picks:
// under Fearless, pros leave their comfort pools more and more as a series goes on, so
// picks follow team habits and the meta. Bans, though, do target the opponent's pools.
export const DEFAULT_WEIGHTS: Weights = {
  pickAffinity: 0,
  pickTeam: 0.487,
  pickMeta: 1.061,
  pickRoleFit: 0.9,
  banTarget: 0.358,
  banTeam: 0.252,
  banMeta: 1.415,
  banRepeat: 1,
  banOppRepeat: 0.333,
  pickOppBanned: 0.375,
};

export function teamHabits(league: League, teamId: string, asOf: number, halfLifeDays = 90): TeamHabits {
  const h: TeamHabits = { teamId, games: 0, weight: 0, pick: new Map(), ban: new Map(), ban1: new Map(), firstPick: new Map() };
  for (const tg of league.teamGames(teamId, asOf)) {
    const w = recency(tg.t, asOf, halfLifeDays);
    h.games += 1;
    h.weight += w;
    for (const a of tg.game.draft) {
      if (a.team_id !== teamId) continue;
      if (a.kind === 'pick') {
        add(h.pick, a.champion, w);
        if (a.seq <= 9) add(h.firstPick, a.champion, w);
      } else {
        add(h.ban, a.champion, w);
        if (a.seq <= 6) add(h.ban1, a.champion, w);
      }
    }
  }
  for (const m of [h.pick, h.ban, h.ban1, h.firstPick]) for (const [k, v] of m) m.set(k, h.weight ? v / h.weight : 0);
  return h;
}

export function metaPresence(league: League, asOf: number, windowDays = 60, halfLifeDays = 30): Map<string, number> {
  const since = asOf - windowDays * 86_400_000;
  const m = new Map<string, number>();
  let wsum = 0;
  for (let i = league.games.length - 1; i >= 0; i--) {
    const g = league.games[i];
    const t = Date.parse(g.started_at);
    if (t >= asOf) continue;
    if (t < since) break;
    const w = recency(t, asOf, halfLifeDays);
    wsum += w;
    for (const a of g.draft) add(m, a.champion, w);
  }
  for (const [k, v] of m) m.set(k, wsum ? v / wsum : 0);
  return m;
}

export function matchContext(league: League, blueId: string, redId: string, asOf: number): MatchContext {
  const opts = { ...DEFAULT_POOL, asOf };
  return {
    asOf,
    teams: { blue: blueId, red: redId },
    pools: { blue: teamPools(league, blueId, opts), red: teamPools(league, redId, opts) },
    habits: { blue: teamHabits(league, blueId, asOf), red: teamHabits(league, redId, asOf) },
    meta: metaPresence(league, asOf),
  };
}

export interface StateAction {
  seq: number;
  kind: Kind;
  side: Side;
  champion: string;
}

export interface DraftState {
  actions: StateAction[]; // actions so far in this game, seq 1..n
  locked: Set<string>; // Fearless: picked in earlier games of the series
  /** Bans each side's team made in earlier games of this series (bans reset each game but habits repeat). */
  prevBans?: Side2<Set<string>>;
}

export interface Prediction {
  champion: string;
  p: number;
  why: { affinity: number; team: number; meta: number; role?: Role; player?: string };
}

/** Assign a team's current picks to roles, maximising role fit x player comfort. */
export function assignRoles(league: League, picks: string[], pools: PlayerPool[]): Map<string, Role> {
  const best = { score: -Infinity, perm: [] as Role[] };
  const roles = ROLES;
  const rec = (i: number, used: Set<Role>, perm: Role[], score: number) => {
    if (i === picks.length) {
      if (score > best.score) {
        best.score = score;
        best.perm = [...perm];
      }
      return;
    }
    for (const r of roles) {
      if (used.has(r)) continue;
      const pool = pools.find((p) => p.role === r);
      const s = Math.log(league.roleProb(picks[i], r)) + Math.log(0.05 + smoothedShare(pool, picks[i]));
      used.add(r);
      perm.push(r);
      rec(i + 1, used, perm, score + s);
      perm.pop();
      used.delete(r);
    }
  };
  rec(0, new Set(), [], 0);
  const m = new Map<string, Role>();
  picks.forEach((c, i) => m.set(c, best.perm[i]));
  return m;
}

export function openRoles(league: League, picks: string[], pools: PlayerPool[]): Role[] {
  const taken = new Set(assignRoles(league, picks, pools).values());
  return ROLES.filter((r) => !taken.has(r));
}

function unavailable(state: DraftState, kind: Kind): Set<string> {
  const s = new Set(state.actions.map((a) => a.champion));
  if (kind === 'pick') for (const c of state.locked) s.add(c);
  return s;
}

/** Rank every legal champion for the next slot of the draft. */
export function predictNext(league: League, ctx: MatchContext, state: DraftState, w: Weights = DEFAULT_WEIGHTS, limit = 10): Prediction[] {
  const slot = DRAFT_ORDER[state.actions.length];
  if (!slot) return [];
  return scoreSlot(league, ctx, state, slot.kind, slot.side, w).slice(0, limit);
}

export function scoreSlot(league: League, ctx: MatchContext, state: DraftState, kind: Kind, side: Side, w: Weights = DEFAULT_WEIGHTS): Prediction[] {
  const opp: Side = side === 'blue' ? 'red' : 'blue';
  const blocked = unavailable(state, kind);
  // For bans, Fearless-locked champions are pointless to ban; skip them too.
  if (kind === 'ban') for (const c of state.locked) blocked.add(c);
  const myPicks = state.actions.filter((a) => a.kind === 'pick' && a.side === side).map((a) => a.champion);
  const oppPicks = state.actions.filter((a) => a.kind === 'pick' && a.side === opp).map((a) => a.champion);
  const habits = ctx.habits[side];
  const out: { champion: string; logit: number; why: Prediction['why'] }[] = [];

  const rolesFor = kind === 'pick' ? openRoles(league, myPicks, ctx.pools[side]) : openRoles(league, oppPicks, ctx.pools[opp]);
  const pools = kind === 'pick' ? ctx.pools[side] : ctx.pools[opp];

  const poolFor = rolesFor.map((r) => pools.find((p) => p.role === r));
  for (const c of league.champions) {
    if (blocked.has(c)) continue;
    let aff = 0;
    let roleFit = 0;
    let bestRole: Role | undefined;
    let bestVal = -1;
    for (let ri = 0; ri < rolesFor.length; ri++) {
      const r = rolesFor[ri];
      const rp = league.roleProb(c, r);
      const pool = poolFor[ri];
      const v = rp * smoothedShare(pool, c);
      aff += v;
      roleFit += rp;
      if (v > bestVal) {
        bestVal = v;
        bestRole = r;
      }
    }
    const meta = ctx.meta.get(c) ?? 0;
    const player = pools.find((p) => p.role === bestRole)?.player.name;
    if (kind === 'pick') {
      const team = habits.pick.get(c) ?? 0;
      const feared = state.prevBans?.[opp].has(c) ? 1 : 0;
      const logit = w.pickAffinity * Math.log(aff + AFF_EPS) + w.pickTeam * Math.log(team + 0.01) + w.pickMeta * Math.log(meta + 0.01) + w.pickRoleFit * Math.log(roleFit + 1e-3) + w.pickOppBanned * feared;
      out.push({ champion: c, logit, why: { affinity: aff, team, meta, role: bestRole, player } });
    } else {
      const team = habits.ban.get(c) ?? 0;
      const own = state.prevBans?.[side].has(c) ? 1 : 0;
      const theirs = state.prevBans?.[opp].has(c) ? 1 : 0;
      const logit = w.banTarget * Math.log(aff + AFF_EPS) + w.banTeam * Math.log(team + 0.01) + w.banMeta * Math.log(meta + 0.01) + w.banRepeat * own + w.banOppRepeat * theirs;
      out.push({ champion: c, logit, why: { affinity: aff, team, meta, role: bestRole, player } });
    }
  }
  const max = Math.max(...out.map((o) => o.logit));
  let z = 0;
  for (const o of out) z += Math.exp(o.logit - max);
  return out
    .map((o) => ({ champion: o.champion, p: Math.exp(o.logit - max) / z, why: o.why }))
    .sort((a, b) => b.p - a.p);
}

const baseCache = new WeakMap<MatchContext, Map<string, Float64Array>>();
const rolesCache = new WeakMap<MatchContext, Map<string, Role[]>>();

function cachedOpenRoles(league: League, ctx: MatchContext, picks: string[], side: Side): Role[] {
  let m = rolesCache.get(ctx);
  if (!m) rolesCache.set(ctx, (m = new Map()));
  const key = side + '|' + picks.join(',');
  let r = m.get(key);
  if (!r) m.set(key, (r = openRoles(league, picks, ctx.pools[side])));
  return r;
}

/**
 * Fast path used by the series simulator: same model as `scoreSlot`, but caches the parts of
 * each champion's score that do not change during a draft and samples without sorting.
 */
export function sampleSlot(
  league: League,
  ctx: MatchContext,
  state: DraftState,
  kind: Kind,
  side: Side,
  rnd: () => number,
  exclude?: Set<string>,
  w: Weights = DEFAULT_WEIGHTS,
): string | undefined {
  const opp: Side = side === 'blue' ? 'red' : 'blue';
  const forSide = kind === 'pick' ? side : opp;
  const picks = state.actions.filter((a) => a.kind === 'pick' && a.side === forSide).map((a) => a.champion);
  const rolesFor = cachedOpenRoles(league, ctx, picks, forSide);
  let m = baseCache.get(ctx);
  if (!m) baseCache.set(ctx, (m = new Map()));
  const key = kind + '|' + side + '|' + rolesFor.join(',');
  let base = m.get(key);
  if (!base) {
    // Score every champion once for this (kind, side, open roles) situation.
    base = new Float64Array(league.champions.length);
    const pools = ctx.pools[forSide];
    const poolFor = rolesFor.map((r) => pools.find((p) => p.role === r));
    const habits = ctx.habits[side];
    league.champions.forEach((c, i) => {
      let aff = 0;
      let roleFit = 0;
      for (let ri = 0; ri < rolesFor.length; ri++) {
        const rp = league.roleProb(c, rolesFor[ri]);
        aff += rp * smoothedShare(poolFor[ri], c);
        roleFit += rp;
      }
      const meta = ctx.meta.get(c) ?? 0;
      base![i] =
        kind === 'pick'
          ? w.pickAffinity * Math.log(aff + AFF_EPS) + w.pickTeam * Math.log((habits.pick.get(c) ?? 0) + 0.01) + w.pickMeta * Math.log(meta + 0.01) + w.pickRoleFit * Math.log(roleFit + 1e-3)
          : w.banTarget * Math.log(aff + AFF_EPS) + w.banTeam * Math.log((habits.ban.get(c) ?? 0) + 0.01) + w.banMeta * Math.log(meta + 0.01);
    });
    m.set(key, base);
  }
  const taken = new Set(state.actions.map((a) => a.champion));
  const champs = league.champions;
  const logits = new Float64Array(champs.length);
  let max = -Infinity;
  for (let i = 0; i < champs.length; i++) {
    const c = champs[i];
    if (taken.has(c) || state.locked.has(c) || exclude?.has(c)) {
      logits[i] = -Infinity;
      continue;
    }
    let l = base[i];
    if (state.prevBans) {
      if (kind === 'pick') l += state.prevBans[opp].has(c) ? w.pickOppBanned : 0;
      else l += (state.prevBans[side].has(c) ? w.banRepeat : 0) + (state.prevBans[opp].has(c) ? w.banOppRepeat : 0);
    }
    logits[i] = l;
    if (l > max) max = l;
  }
  if (max === -Infinity) return undefined;
  let z = 0;
  for (let i = 0; i < champs.length; i++) if (logits[i] !== -Infinity) z += (logits[i] = Math.exp(logits[i] - max));
  let r = rnd() * z;
  for (let i = 0; i < champs.length; i++) {
    if (logits[i] === -Infinity) continue;
    r -= logits[i];
    if (r <= 0) return champs[i];
  }
  return undefined;
}

/** Fearless locks and earlier bans for game `gameNumber` of a recorded series. */
export function seriesStateFor(league: League, g: { series_id: string; game_number: number; blue_id: string; red_id: string }): DraftState {
  const locked = new Set<string>();
  const prevBans: Side2<Set<string>> = { blue: new Set(), red: new Set() };
  for (const prev of league.series.get(g.series_id)?.games ?? []) {
    if (prev.game_number >= g.game_number) continue;
    for (const a of prev.draft) {
      if (a.kind === 'pick') locked.add(a.champion);
      else if (a.team_id === g.blue_id) prevBans.blue.add(a.champion);
      else if (a.team_id === g.red_id) prevBans.red.add(a.champion);
    }
  }
  return { actions: [], locked, prevBans };
}

function add(m: Map<string, number>, k: string, v: number) {
  m.set(k, (m.get(k) ?? 0) + v);
}
