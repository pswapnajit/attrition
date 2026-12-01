import { describe, expect, it } from 'vitest';
import { League } from '../league';
import { DraftState, matchContext, sampleSlot, scoreSlot, Side2 } from '../predict';
import { DRAFT_ORDER } from '../rules';
import type { Side } from '../types';
import { mulberry32 } from '../series';
import { loadSyntheticGames } from './fixture';

function pickTeams(league: League): [string, string] {
  const ids = [...league.teams.keys()];
  return [ids[0], ids[1]];
}

describe('predict', () => {
  it('sampleSlot never returns a locked, banned or already-picked champion', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    const [blueId, redId] = pickTeams(league);
    const ctx = matchContext(league, blueId, redId, asOf);
    const rnd = mulberry32(123);

    // Lock a handful of champions (Fearless), as if picked in an earlier game of the series.
    const locked = new Set(league.champions.slice(0, 15));
    const prevBans: Side2<Set<string>> = { blue: new Set(league.champions.slice(15, 18)), red: new Set(league.champions.slice(18, 21)) };
    const state: DraftState = { actions: [], locked, prevBans };

    for (const slot of DRAFT_ORDER) {
      const champion = sampleSlot(league, ctx, state, slot.kind, slot.side as Side, rnd);
      if (!champion) continue; // ran out of legal champions is acceptable, but never illegal ones
      expect(locked.has(champion)).toBe(false);
      expect(state.actions.some((a) => a.champion === champion)).toBe(false);
      state.actions.push({ seq: slot.seq, kind: slot.kind, side: slot.side as Side, champion });
    }
  });

  it('scoreSlot probabilities sum to ~1 over the legal champions', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    const [blueId, redId] = pickTeams(league);
    const ctx = matchContext(league, blueId, redId, asOf);
    const state: DraftState = { actions: [], locked: new Set() };

    const firstSlot = DRAFT_ORDER[0];
    const ranked = scoreSlot(league, ctx, state, firstSlot.kind, firstSlot.side as Side);
    expect(ranked.length).toBeGreaterThan(0);
    const sum = ranked.reduce((s, r) => s + r.p, 0);
    expect(sum).toBeGreaterThan(0.999);
    expect(sum).toBeLessThan(1.001);

    // Later in the draft, with some champions already taken and some locked by Fearless.
    const midState: DraftState = { actions: [], locked: new Set(league.champions.slice(0, 5)) };
    for (const slot of DRAFT_ORDER.slice(0, 6)) {
      const ranked2 = scoreSlot(league, ctx, midState, slot.kind, slot.side as Side);
      const champion = ranked2[0].champion;
      midState.actions.push({ seq: slot.seq, kind: slot.kind, side: slot.side as Side, champion });
    }
    const nextSlot = DRAFT_ORDER[6];
    const ranked3 = scoreSlot(league, ctx, midState, nextSlot.kind, nextSlot.side as Side);
    const sum3 = ranked3.reduce((s, r) => s + r.p, 0);
    expect(sum3).toBeGreaterThan(0.999);
    expect(sum3).toBeLessThan(1.001);
    for (const r of ranked3) {
      expect(midState.locked.has(r.champion)).toBe(false);
      expect(midState.actions.some((a) => a.champion === r.champion)).toBe(false);
    }
  });
});
