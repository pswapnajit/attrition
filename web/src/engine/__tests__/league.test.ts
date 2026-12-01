import { describe, expect, it } from 'vitest';
import { League } from '../league';
import { ROLES } from '../types';
import { loadSyntheticGames } from './fixture';

describe('League', () => {
  it('groups games by series_id and sorts games within a series by game_number', () => {
    const league = new League(loadSyntheticGames());
    expect(league.series.size).toBeGreaterThan(0);
    for (const s of league.series.values()) {
      expect(s.games.length).toBeGreaterThan(0);
      for (const g of s.games) expect(g.series_id).toBe(s.id);
      const numbers = s.games.map((g) => g.game_number);
      const sorted = [...numbers].sort((a, b) => a - b);
      expect(numbers).toEqual(sorted);
    }
  });

  it('lockedBefore follows the Fearless rule: every earlier pick in the series, both teams', () => {
    const league = new League(loadSyntheticGames());
    for (const s of league.series.values()) {
      if (s.games.length < 2) continue;
      const seenPicks: string[] = [];
      for (const g of s.games) {
        for (const side of ['blue', 'red'] as const) {
          const teamId = side === 'blue' ? g.blue_id : g.red_id;
          const tg = league.byTeam.get(teamId)!.find((x) => x.game.game_id === g.game_id)!;
          expect(new Set(tg.lockedBefore)).toEqual(new Set(seenPicks));
        }
        const picks = g.draft.filter((a) => a.kind === 'pick').map((a) => a.champion);
        seenPicks.push(...picks);
      }
    }
  });

  it('does not mutate the input games array passed to the constructor', () => {
    const games = loadSyntheticGames();
    const before = JSON.parse(JSON.stringify(games));
    // eslint-disable-next-line no-new
    new League(games);
    expect(games).toEqual(before);
  });

  it('roster returns 5 players in role order (top, jungle, mid, bot, support)', () => {
    const league = new League(loadSyntheticGames());
    for (const teamId of league.teams.keys()) {
      const roster = league.roster(teamId);
      expect(roster).toHaveLength(5);
      expect(roster.map((p) => p.role)).toEqual(ROLES);
    }
  });
});
