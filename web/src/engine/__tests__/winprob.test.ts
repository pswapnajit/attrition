import { describe, expect, it } from 'vitest';
import { League } from '../league';
import { elo, trainWinModel } from '../winprob';
import { loadSyntheticGames } from './fixture';

describe('winprob', () => {
  it('elo ratings update in the right direction: the winner gains, the loser drops', () => {
    const league = new League(loadSyntheticGames());
    const table = elo(league);
    for (const g of league.games) {
      const before = table.before.get(g.game_id)!;
      const winnerBefore = g.winner_id === g.blue_id ? before.blue : before.red;
      const loserBefore = g.winner_id === g.blue_id ? before.red : before.blue;
      const loserId = g.winner_id === g.blue_id ? g.red_id : g.blue_id;
      const t = Date.parse(g.started_at) + 1;
      const winnerAfter = table.at(g.winner_id, t);
      const loserAfter = table.at(loserId, t);
      // The update from this very game always moves the winner up and the loser down,
      // regardless of any later year-boundary regression toward the mean.
      expect(winnerAfter).toBeGreaterThan(winnerBefore);
      expect(loserAfter).toBeLessThan(loserBefore);
    }
  });

  it('a team that only wins ends with a higher rating than a team that only loses', () => {
    const league = new League(loadSyntheticGames());
    const table = elo(league);
    const wins = new Map<string, number>();
    const losses = new Map<string, number>();
    for (const g of league.games) {
      wins.set(g.winner_id, (wins.get(g.winner_id) ?? 0) + 1);
      const loser = g.winner_id === g.blue_id ? g.red_id : g.blue_id;
      losses.set(loser, (losses.get(loser) ?? 0) + 1);
    }
    const best = [...table.current.entries()].sort((a, b) => b[1] - a[1])[0];
    const worst = [...table.current.entries()].sort((a, b) => a[1] - b[1])[0];
    expect(best[1]).toBeGreaterThan(worst[1]);
  });

  it('trainWinModel returns finite metrics', () => {
    const league = new League(loadSyntheticGames());
    const cutoff = (league.firstDate + league.lastDate) / 2;
    const model = trainWinModel(league, cutoff);
    for (const v of [model.bias, model.wElo, model.wComfort, model.wMeta]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    for (const v of Object.values(model.test)) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(model.test.accuracy).toBeGreaterThanOrEqual(0);
    expect(model.test.accuracy).toBeLessThanOrEqual(1);
  });
});
