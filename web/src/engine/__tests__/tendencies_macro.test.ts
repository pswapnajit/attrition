import { describe, expect, it } from 'vitest';
import { League } from '../league';
import type { Count } from '../tendencies';
import { teamTendencies } from '../tendencies';
import { macroProfile } from '../macro';
import { loadSyntheticGames } from './fixture';

function checkCount(c: Count) {
  expect(c.n).toBeLessThanOrEqual(c.of);
  expect(c.n).toBeGreaterThanOrEqual(0);
  expect(c.of).toBeGreaterThanOrEqual(0);
  expect(c.rate).toBeGreaterThanOrEqual(0);
  expect(c.rate).toBeLessThanOrEqual(1);
}

describe('tendencies', () => {
  it('every Count has n <= of and rate in [0, 1]', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    for (const teamId of league.teams.keys()) {
      const t = teamTendencies(league, teamId, asOf);
      for (const c of t.firstPicks) checkCount(c);
      for (const c of t.firstBans.blue) checkCount(c);
      for (const c of t.firstBans.red) checkCount(c);
      for (const c of t.firstPickRole) checkCount(c);
      for (const c of t.lastPickRole) checkCount(c);
      for (const c of t.banRole) checkCount(c);
      for (const c of t.game1Openers) checkCount(c);
      checkCount(t.flexShare);
    }
  });
});

describe('macro', () => {
  it('every Count has n <= of and rate in [0, 1]', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    for (const teamId of league.teams.keys()) {
      const m = macroProfile(league, teamId, asOf);
      checkCount(m.firstBlood);
      checkCount(m.firstTower);
      checkCount(m.firstDragon);
      checkCount(m.herald);
      checkCount(m.grubs.twoPlus);
      for (const c of m.firstObjective) checkCount(c);
      for (const c of m.firstScuttle.blue) checkCount(c);
      for (const c of m.firstScuttle.red) checkCount(c);
      checkCount(m.firstTowerWin.with);
      checkCount(m.firstTowerWin.without);
    }
  });
});
