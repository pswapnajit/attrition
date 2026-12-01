import { describe, expect, it } from 'vitest';
import { League } from '../league';
import { forecastSeries, planSeries, SeriesOptions } from '../series';
import { loadSyntheticGames } from './fixture';

function buildLeague(): League {
  return new League(loadSyntheticGames());
}

function seriesOptions(league: League, overrides: Partial<SeriesOptions> = {}): SeriesOptions {
  const ids = [...league.teams.keys()];
  return {
    us: ids[0],
    them: ids[1],
    bestOf: 3,
    asOf: league.lastDate + 1,
    iterations: 60,
    seed: 7,
    ...overrides,
  };
}

describe('forecastSeries', () => {
  it('is deterministic for a fixed seed', () => {
    const league = buildLeague();
    const opts = seriesOptions(league);
    const a = forecastSeries(league, opts);
    const b = forecastSeries(league, opts);
    expect(a.players.map((p) => p.remaining)).toEqual(b.players.map((p) => p.remaining));
    expect(a.likelyPicks).toEqual(b.likelyPicks);
  });

  it("each player's remaining share never increases from one game to the next", () => {
    const league = buildLeague();
    const forecast = forecastSeries(league, seriesOptions(league, { bestOf: 5, iterations: 80 }));
    for (const p of forecast.players) {
      for (let g = 1; g < p.remaining.length; g++) {
        expect(p.remaining[g]).toBeLessThanOrEqual(p.remaining[g - 1] + 1e-9);
      }
    }
  });

  it('a forced pick appears in likelyPicks for that game with p=1', () => {
    const league = buildLeague();
    const ids = [...league.teams.keys()];
    const us = ids[0];
    const them = ids[1];
    const usRoster = league.roster(us, league.lastDate + 1);
    const forcedChampion = usRoster[0]?.champion ?? league.champions[0];
    const opts = seriesOptions(league, {
      us,
      them,
      forced: [{ game: 1, team: 'us', champion: forcedChampion }],
    });
    const forecast = forecastSeries(league, opts);
    const game1 = forecast.likelyPicks[0];
    const entry = game1.find((x) => x.team === 'us' && x.champion === forcedChampion);
    expect(entry).toBeDefined();
    expect(entry!.p).toBeCloseTo(1, 6);
  });
});

describe('planSeries', () => {
  it('returns items with non-empty reason and evidence', () => {
    const league = buildLeague();
    const opts = seriesOptions(league);
    const forecast = forecastSeries(league, opts);
    const plan = planSeries(league, opts, forecast);

    const allItems = [...plan.denyEarly, ...plan.reserves, ...plan.lateBans.flatMap((lb) => lb.items)];
    expect(allItems.length).toBeGreaterThan(0);
    for (const item of allItems) {
      expect(typeof item.reason).toBe('string');
      expect(item.reason.length).toBeGreaterThan(0);
      expect(typeof item.evidence).toBe('string');
      expect(item.evidence.length).toBeGreaterThan(0);
    }
  });
});
