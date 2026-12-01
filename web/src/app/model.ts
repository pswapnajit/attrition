import { League } from '../engine/league';
import { assignRoles, MatchContext, matchContext } from '../engine/predict';
import type { Bundle, Role, Side } from '../engine/types';
import { championStrength, elo, EloTable, experience, features, predictWin, trainWinModel, WinModel } from '../engine/winprob';

export interface Loaded {
  league: League;
  source: Bundle['source'];
  win: WinModel;
  elo: EloTable;
  /** Games before this date trained the win model; games after it are the held-out test. */
  cutoff: number;
  loadMs: number;
}

/** Load the real data from the local server if it is running, otherwise the synthetic demo bundle. */
export async function loadBundle(): Promise<Bundle> {
  // The GitHub Pages build never has local data: go straight to the demo league.
  if (import.meta.env.MODE !== 'pages') try {
    const r = await fetch('api/games', { cache: 'no-store' });
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) {
      const b = (await r.json()) as Bundle;
      return { ...b, source: b.source ?? 'grid' };
    }
  } catch {
    /* static hosting: fall through to the demo data */
  }
  const r = await fetch('synthetic.json');
  if (!r.ok) throw new Error(`Could not load data (${r.status})`);
  return (await r.json()) as Bundle;
}

export function quantileDate(league: League, q: number): number {
  const ts = league.games.map((g) => Date.parse(g.started_at));
  return ts[Math.min(ts.length - 1, Math.floor(ts.length * q))] ?? 0;
}

export function prepare(b: Bundle): Loaded {
  const t = performance.now();
  const league = new League(b.games);
  // Real data: train on 2025, test on 2026 (matches the write-up). Demo data: last 30% held out.
  const fixed = Date.parse('2026-01-01');
  const cutoff = b.source === 'grid' && league.lastDate > fixed && league.firstDate < fixed ? fixed : quantileDate(league, 0.7);
  const win = trainWinModel(league, cutoff);
  return { league, source: b.source, win, elo: elo(league), cutoff, loadMs: Math.round(performance.now() - t) };
}

const ctxCache = new Map<string, MatchContext>();
export function ctxFor(d: Loaded, blue: string, red: string, asOf: number): MatchContext {
  const key = `${blue}|${red}|${asOf}`;
  let c = ctxCache.get(key);
  if (!c) {
    if (ctxCache.size > 40) ctxCache.clear();
    c = matchContext(d.league, blue, red, asOf);
    ctxCache.set(key, c);
  }
  return c;
}

const featureCache = new Map<number, { exp: ReturnType<typeof experience>; strength: ReturnType<typeof championStrength> }>();
function featureMaps(d: Loaded, asOf: number) {
  let f = featureCache.get(asOf);
  if (!f) {
    if (featureCache.size > 8) featureCache.clear();
    f = { exp: experience(d.league, asOf), strength: championStrength(d.league, asOf) };
    featureCache.set(asOf, f);
  }
  return f;
}

/** P(our team wins) given the picks so far (Elo + comfort + champion form). */
export function winChance(d: Loaded, ctx: MatchContext, usSide: Side, bluePicks: string[], redPicks: string[], asOf: number): number {
  const { exp, strength } = featureMaps(d, asOf);
  const side = (picks: string[], s: Side) => {
    const pools = ctx.pools[s];
    const roles = assignRoles(d.league, picks, pools);
    return picks.map((champion) => ({ champion, player: pools.find((p) => p.role === roles.get(champion))?.player }));
  };
  const diff = d.elo.at(ctx.teams.blue, asOf) - d.elo.at(ctx.teams.red, asOf);
  const p = predictWin(d.win, features(diff, side(bluePicks, 'blue'), side(redPicks, 'red'), exp, strength));
  return usSide === 'blue' ? p : 1 - p;
}

export const ROLE_SHORT: Record<Role, string> = { top: 'TOP', jungle: 'JGL', mid: 'MID', bot: 'BOT', support: 'SUP' };

export const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
