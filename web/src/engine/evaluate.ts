import { League } from './league';
import { DraftState, matchContext, scoreSlot, seriesStateFor, Weights, DEFAULT_WEIGHTS } from './predict';
import { DRAFT_ORDER } from './rules';
import type { Game, Side } from './types';

export interface PredictorReport {
  games: number;
  actions: number;
  pickTop1: number;
  pickTop5: number;
  banTop1: number;
  banTop5: number;
  baselineTop5: number; // "most present champion in the recent meta" baseline
  meanLegal: number; // average number of legal champions per decision
}

/**
 * Replays every draft of `games` and records where the real action ranked.
 * Context (pools, habits, meta) only uses games played strictly before each game.
 */
export function evaluatePredictor(league: League, games: Game[], w: Weights = DEFAULT_WEIGHTS): PredictorReport {
  let pick1 = 0, pick5 = 0, picks = 0, ban1 = 0, ban5 = 0, bans = 0, base5 = 0, legal = 0;
  for (const g of games) {
    const asOf = Date.parse(g.started_at);
    const ctx = matchContext(league, g.blue_id, g.red_id, asOf);
    const state: DraftState = seriesStateFor(league, g);
    for (const a of g.draft) {
      const slot = DRAFT_ORDER[a.seq - 1];
      if (!slot) break;
      const side: Side = a.team_id === g.blue_id ? 'blue' : 'red';
      const ranked = scoreSlot(league, ctx, state, slot.kind, side, w);
      legal += ranked.length;
      const rank = ranked.findIndex((r) => r.champion === a.champion);
      const metaRank = [...ranked].sort((x, y) => (ctx.meta.get(y.champion) ?? 0) - (ctx.meta.get(x.champion) ?? 0)).findIndex((r) => r.champion === a.champion);
      if (rank >= 0 && metaRank >= 0 && metaRank < 5) base5++;
      if (slot.kind === 'pick') {
        picks++;
        if (rank === 0) pick1++;
        if (rank >= 0 && rank < 5) pick5++;
      } else {
        bans++;
        if (rank === 0) ban1++;
        if (rank >= 0 && rank < 5) ban5++;
      }
      state.actions.push({ seq: a.seq, kind: a.kind, side, champion: a.champion });
    }
  }
  const n = picks + bans;
  return {
    games: games.length,
    actions: n,
    pickTop1: pick1 / picks,
    pickTop5: pick5 / picks,
    banTop1: ban1 / bans,
    banTop5: ban5 / bans,
    baselineTop5: base5 / n,
    meanLegal: legal / n,
  };
}
