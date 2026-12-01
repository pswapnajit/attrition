// Coordinate-descent tuning of predictor weights on a validation window, scored by mean log-probability of the real action.
import { League } from '../src/engine/league';
import { DraftState, matchContext, scoreSlot, seriesStateFor, Weights, DEFAULT_WEIGHTS, MatchContext } from '../src/engine/predict';
import { DRAFT_ORDER } from '../src/engine/rules';
import type { Side } from '../src/engine/types';
import { loadLocalGames } from './load-local';

const league = new League(loadLocalGames());
const [from, to] = [Date.parse(process.argv[2] ?? '2025-06-01'), Date.parse(process.argv[3] ?? '2026-01-01')];
const val = league.games.filter((g) => { const t = Date.parse(g.started_at); return t >= from && t < to; });
// Precompute contexts once (they do not depend on weights).
const prepared = val.map((g) => {
  const ctx: MatchContext = matchContext(league, g.blue_id, g.red_id, Date.parse(g.started_at));
  return { g, ctx, base: seriesStateFor(league, g) };
});
function score(w: Weights) {
  let ll = 0, n = 0, top5 = 0;
  for (const { g, ctx, base } of prepared) {
    const state: DraftState = { ...base, actions: [] };
    for (const a of g.draft) {
      const slot = DRAFT_ORDER[a.seq - 1];
      const side: Side = a.team_id === g.blue_id ? 'blue' : 'red';
      const r = scoreSlot(league, ctx, state, slot.kind, side, w);
      const i = r.findIndex((x) => x.champion === a.champion);
      ll += Math.log(i >= 0 ? r[i].p : 1e-6); n++; if (i >= 0 && i < 5) top5++;
      state.actions.push({ seq: a.seq, kind: a.kind, side, champion: a.champion });
    }
  }
  return { ll: ll / n, top5: top5 / n };
}
let w = { ...DEFAULT_WEIGHTS };
let best = score(w);
console.log('start', best);
for (let round = 0; round < 2; round++) {
  for (const k of Object.keys(w) as (keyof Weights)[]) {
    for (const f of (w[k] === 0 ? [1] : [0, 0.5, 0.75, 1.33, 2])) {
      if (w[k] === 0) { for (const v of [0.5, 1, 2]) { const c2 = { ...w, [k]: v }; const s2 = score(c2); if (s2.ll > best.ll + 1e-4) { best = s2; w = c2; console.log(k, v, s2); } } continue; }
      const cand = { ...w, [k]: +(w[k] * f).toFixed(3) || (f === 0 ? 0 : w[k]) };
      if (f === 0) cand[k] = 0;
      const s = score(cand);
      if (s.ll > best.ll + 1e-4) { best = s; w = cand; console.log(k, cand[k], s); }
    }
  }
}
console.log('BEST', JSON.stringify(w), best);
