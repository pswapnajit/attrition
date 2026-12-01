import type { Kind, Side } from './types';

export interface Slot {
  seq: number;
  kind: Kind;
  side: Side;
  phase: 1 | 2; // ban/pick phase 1 or 2
  label: string; // e.g. "B1 ban", "R2 pick"
}

// Pro-play draft order. Bans: B R B R B R; picks: B R R B B R; bans: R B R B; picks: R B B R.
const ORDER: [Kind, Side][] = [
  ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'],
  ['pick', 'blue'], ['pick', 'red'], ['pick', 'red'], ['pick', 'blue'], ['pick', 'blue'], ['pick', 'red'],
  ['ban', 'red'], ['ban', 'blue'], ['ban', 'red'], ['ban', 'blue'],
  ['pick', 'red'], ['pick', 'blue'], ['pick', 'blue'], ['pick', 'red'],
];

export const DRAFT_ORDER: Slot[] = (() => {
  const count: Record<string, number> = {};
  return ORDER.map(([kind, side], i) => {
    const key = kind + side;
    count[key] = (count[key] ?? 0) + 1;
    const seq = i + 1;
    return { seq, kind, side, phase: seq <= 12 ? 1 : 2, label: `${side === 'blue' ? 'B' : 'R'}${count[key]} ${kind}` } as Slot;
  });
})();

/** True for the first pick of each team: B1 and the R1/R2 double pick. */
export function isFirstRotationPick(seq: number): boolean {
  return seq >= 7 && seq <= 9;
}

/** Champions locked by Fearless for the game after `previousPicks` (every earlier pick in the series, both teams). */
export function fearlessLocked(previousGamesPicks: string[][], finalGameReset = false, gameIndex?: number, bestOf?: number): Set<string> {
  if (finalGameReset && gameIndex !== undefined && bestOf !== undefined && gameIndex === bestOf - 1) return new Set();
  return new Set(previousGamesPicks.flat());
}
