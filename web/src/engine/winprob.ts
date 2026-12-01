import { League } from './league';
import type { Game, Player } from './types';

/**
 * Draft win model: Elo for team strength, plus two draft terms that a coach can act on.
 *   comfort: how much the assigned players have played their champions (last 365 days)
 *   meta:    how the picked champions have been doing league-wide on recent patches
 * Logistic regression (draft weights constrained to be >= 0), trained on games before the cutoff
 * and tested on games after it.
 */

export interface EloTable {
  before: Map<string, { blue: number; red: number }>; // game_id -> ratings before the game
  current: Map<string, number>; // team -> rating after the last game
  at(teamId: string, t: number): number;
}

export function elo(league: League, k = 32, yearRegress = 0.3): EloTable {
  const r = new Map<string, number>();
  const history = new Map<string, { t: number; v: number }[]>();
  const before = new Map<string, { blue: number; red: number }>();
  let year = 0;
  for (const g of league.games) {
    const t = Date.parse(g.started_at);
    const y = new Date(t).getUTCFullYear();
    if (year && y !== year) for (const [id, v] of r) r.set(id, 1500 + (v - 1500) * (1 - yearRegress));
    year = y;
    const rb = r.get(g.blue_id) ?? 1500;
    const rr = r.get(g.red_id) ?? 1500;
    before.set(g.game_id, { blue: rb, red: rr });
    const eb = 1 / (1 + Math.pow(10, (rr - rb) / 400));
    const sb = g.winner_id === g.blue_id ? 1 : 0;
    r.set(g.blue_id, rb + k * (sb - eb));
    r.set(g.red_id, rr + k * (1 - sb - (1 - eb)));
    for (const id of [g.blue_id, g.red_id]) {
      const h = history.get(id) ?? [];
      h.push({ t, v: r.get(id)! });
      history.set(id, h);
    }
  }
  return {
    before,
    current: r,
    at(teamId, t) {
      const h = history.get(teamId) ?? [];
      let v = 1500;
      for (const x of h) {
        if (x.t >= t) break;
        v = x.v;
      }
      return v;
    },
  };
}

/** Champion strength: recent league-wide win rate, shrunk toward 50% (prior of 10 games). */
export function championStrength(league: League, asOf: number, windowDays = 90): Map<string, { games: number; wins: number; rate: number }> {
  const since = asOf - windowDays * 86_400_000;
  const m = new Map<string, { games: number; wins: number; rate: number }>();
  for (const g of league.games) {
    const t = Date.parse(g.started_at);
    if (t < since || t >= asOf) continue;
    for (const a of g.draft) {
      if (a.kind !== 'pick') continue;
      const e = m.get(a.champion) ?? { games: 0, wins: 0, rate: 0.5 };
      e.games++;
      if (g.winner_id === a.team_id) e.wins++;
      m.set(a.champion, e);
    }
  }
  for (const e of m.values()) e.rate = (e.wins + 5) / (e.games + 10);
  return m;
}

/** Games each player has on each champion in the year before `asOf`. */
export function experience(league: League, asOf: number, days = 365): Map<string, Map<string, number>> {
  const since = asOf - days * 86_400_000;
  const m = new Map<string, Map<string, number>>();
  for (const g of league.games) {
    const t = Date.parse(g.started_at);
    if (t < since || t >= asOf) continue;
    for (const p of [...g.blue_players, ...g.red_players]) {
      const pm = m.get(p.player_id) ?? new Map<string, number>();
      pm.set(p.champion, (pm.get(p.champion) ?? 0) + 1);
      m.set(p.player_id, pm);
    }
  }
  return m;
}

export interface DraftFeatures {
  elo: number; // (blue - red) / 400
  comfort: number; // sum log(1 + games) blue - red
  meta: number; // sum (rate - 0.5) blue - red
}

export function features(
  eloDiff: number,
  blue: { player?: Player; champion: string }[],
  red: { player?: Player; champion: string }[],
  exp: Map<string, Map<string, number>>,
  strength: Map<string, { rate: number }>,
): DraftFeatures {
  const side = (xs: { player?: Player; champion: string }[]) => {
    let comfort = 0;
    let meta = 0;
    for (const x of xs) {
      comfort += x.player ? Math.log(1 + (exp.get(x.player.player_id)?.get(x.champion) ?? 0)) : 0;
      meta += (strength.get(x.champion)?.rate ?? 0.5) - 0.5;
    }
    return { comfort, meta };
  };
  const b = side(blue);
  const r = side(red);
  return { elo: eloDiff / 400, comfort: b.comfort - r.comfort, meta: b.meta - r.meta };
}

export interface WinModel {
  bias: number;
  wElo: number;
  wComfort: number;
  wMeta: number;
  trainedOn: number;
  test: { games: number; accuracy: number; logLoss: number; brier: number; eloOnlyAccuracy: number; eloOnlyLogLoss: number; baseRateLogLoss: number };
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export function predictWin(m: WinModel, f: DraftFeatures): number {
  return sigmoid(m.bias + m.wElo * f.elo + m.wComfort * f.comfort + m.wMeta * f.meta);
}

/** Build features for every game (only data from before that game is used). */
export function gameFeatures(league: League, table: EloTable, games: Game[]): { f: DraftFeatures; y: number; t: number }[] {
  const out: { f: DraftFeatures; y: number; t: number }[] = [];
  // Recompute experience/strength monthly to keep this fast but leak-free.
  let monthKey = '';
  let exp = new Map<string, Map<string, number>>();
  let strength = new Map<string, { games: number; wins: number; rate: number }>();
  for (const g of games) {
    const t = Date.parse(g.started_at);
    const d = new Date(t);
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    if (key !== monthKey) {
      const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      exp = experience(league, monthStart);
      strength = championStrength(league, monthStart);
      monthKey = key;
    }
    const r = table.before.get(g.game_id)!;
    const f = features(
      r.blue - r.red,
      g.blue_players.map((p) => ({ player: p, champion: p.champion })),
      g.red_players.map((p) => ({ player: p, champion: p.champion })),
      exp,
      strength,
    );
    out.push({ f, y: g.winner_id === g.blue_id ? 1 : 0, t });
  }
  return out;
}

export function trainWinModel(league: League, cutoff: number, l2 = 0.01, epochs = 600, lr = 0.5): WinModel {
  const table = elo(league);
  const rows = gameFeatures(league, table, league.games);
  const train = rows.filter((r) => r.t < cutoff);
  const test = rows.filter((r) => r.t >= cutoff);
  const fit = (useDraft: boolean) => {
    let b = 0, we = 0, wc = 0, wm = 0;
    for (let e = 0; e < epochs; e++) {
      let gb = 0, ge = 0, gc = 0, gm = 0;
      for (const { f, y } of train) {
        const p = sigmoid(b + we * f.elo + (useDraft ? wc * f.comfort + wm * f.meta : 0));
        const d = p - y;
        gb += d;
        ge += d * f.elo;
        gc += d * f.comfort;
        gm += d * f.meta;
      }
      const n = train.length || 1;
      b -= (lr * gb) / n;
      we -= lr * (ge / n + l2 * we);
      if (useDraft) {
        // Sign constraint: playing a comfort champion, or one in good form, can only help.
        // On small samples the unconstrained fit can flip a sign through noise alone.
        wc = Math.max(0, wc - lr * (gc / n + l2 * wc));
        wm = Math.max(0, wm - lr * (gm / n + l2 * wm));
      }
    }
    return { b, we, wc, wm };
  };
  const full = fit(true);
  const eloOnly = fit(false);
  const evalRows = (p: (f: DraftFeatures) => number) => {
    let acc = 0, ll = 0, br = 0;
    for (const { f, y } of test) {
      const q = Math.min(1 - 1e-6, Math.max(1e-6, p(f)));
      acc += (q >= 0.5 ? 1 : 0) === y ? 1 : 0;
      ll += -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
      br += (q - y) ** 2;
    }
    const n = test.length || 1;
    return { accuracy: acc / n, logLoss: ll / n, brier: br / n };
  };
  const baseRate = train.reduce((s, r) => s + r.y, 0) / (train.length || 1);
  const m = evalRows((f) => sigmoid(full.b + full.we * f.elo + full.wc * f.comfort + full.wm * f.meta));
  const e = evalRows((f) => sigmoid(eloOnly.b + eloOnly.we * f.elo));
  const base = evalRows(() => baseRate);
  return {
    bias: full.b,
    wElo: full.we,
    wComfort: full.wc,
    wMeta: full.wm,
    trainedOn: train.length,
    test: { games: test.length, accuracy: m.accuracy, logLoss: m.logLoss, brier: m.brier, eloOnlyAccuracy: e.accuracy, eloOnlyLogLoss: e.logLoss, baseRateLogLoss: base.logLoss },
  };
}
