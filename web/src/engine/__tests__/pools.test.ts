import { describe, expect, it } from 'vitest';
import { League } from '../league';
import { DEFAULT_POOL, playerPool, remainingShare, teamPools } from '../pools';
import { loadSyntheticGames } from './fixture';

describe('pools', () => {
  it('shares of a non-empty pool sum to ~1', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    for (const teamId of league.teams.keys()) {
      for (const pool of teamPools(league, teamId, { ...DEFAULT_POOL, asOf })) {
        if (pool.entries.length === 0) continue;
        const sum = pool.entries.reduce((s, e) => s + e.share, 0);
        expect(sum).toBeGreaterThan(0.999);
        expect(sum).toBeLessThan(1.001);
      }
    }
  });

  it('remainingShare drops when champions are locked', () => {
    const league = new League(loadSyntheticGames());
    const asOf = league.lastDate + 1;
    const teamId = [...league.teams.keys()][0];
    const pool = playerPool(league, league.roster(teamId, asOf)[0], teamId, { ...DEFAULT_POOL, asOf });
    expect(pool.entries.length).toBeGreaterThan(0);

    const fullShare = remainingShare(pool, new Set());
    expect(fullShare).toBeGreaterThan(0.999);
    expect(fullShare).toBeLessThan(1.001);

    const topChampion = pool.entries[0].champion;
    const lockedShare = remainingShare(pool, new Set([topChampion]));
    expect(lockedShare).toBeLessThan(fullShare);
    expect(lockedShare).toBeCloseTo(fullShare - pool.entries[0].share, 6);

    const allLocked = remainingShare(pool, new Set(pool.entries.map((e) => e.champion)));
    expect(allLocked).toBeCloseTo(0, 6);
  });
});
