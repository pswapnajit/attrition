import { describe, expect, it } from 'vitest';
import { DRAFT_ORDER } from '../rules';

describe('DRAFT_ORDER', () => {
  it('has 20 slots', () => {
    expect(DRAFT_ORDER).toHaveLength(20);
  });

  it('has sequence numbers 1..20 in order', () => {
    DRAFT_ORDER.forEach((slot, i) => {
      expect(slot.seq).toBe(i + 1);
    });
  });

  it('follows the pro-play ban/pick order: bans B R B R B R; picks B R R B B R; bans R B R B; picks R B B R', () => {
    const expected: ['ban' | 'pick', 'blue' | 'red'][] = [
      ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'],
      ['pick', 'blue'], ['pick', 'red'], ['pick', 'red'], ['pick', 'blue'], ['pick', 'blue'], ['pick', 'red'],
      ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'],
      ['pick', 'red'], ['pick', 'blue'], ['pick', 'blue'], ['pick', 'red'],
    ];
    expect(DRAFT_ORDER.map((s) => [s.kind, s.side])).toEqual(expected);
  });

  it('has 10 bans and 10 picks, split evenly between sides', () => {
    const bans = DRAFT_ORDER.filter((s) => s.kind === 'ban');
    const picks = DRAFT_ORDER.filter((s) => s.kind === 'pick');
    expect(bans).toHaveLength(10);
    expect(picks).toHaveLength(10);
    expect(bans.filter((s) => s.side === 'blue')).toHaveLength(5);
    expect(bans.filter((s) => s.side === 'red')).toHaveLength(5);
    expect(picks.filter((s) => s.side === 'blue')).toHaveLength(5);
    expect(picks.filter((s) => s.side === 'red')).toHaveLength(5);
  });
});
