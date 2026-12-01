import { DAY_MS, League } from './league';
import type { Count } from './tendencies';

/**
 * Early-game macro habits from the first 20 minutes of each game: who gets first blood, the first
 * tower, the first dragon, how many void grubs, and where the jungler starts (which scuttle crab
 * they take first). Each rate carries its sample.
 */
export interface MacroProfile {
  teamId: string;
  games: number; // games that had macro events at all
  firstBlood: Count;
  firstTower: Count;
  firstDragon: Count;
  herald: Count;
  /** Mean void grubs taken (0-3) and the share of games where they took 2+. */
  grubs: { mean: number; twoPlus: Count };
  /** First neutral objective the team took: grubs vs. dragon vs. herald. */
  firstObjective: Count[];
  /** First scuttle the team took, by side of the map, split by which side they were on. */
  firstScuttle: { blue: Count[]; red: Count[] };
  /** Win rate when they take first tower vs. when they do not. */
  firstTowerWin: { with: Count; without: Count };
  /** Median minute of their first tower. */
  firstTowerMinute: number | null;
}

const c = (key: string, n: number, of: number, wins?: number): Count => ({ key, n, of, rate: of ? n / of : 0, wins });

export function macroProfile(league: League, teamId: string, asOf: number, windowDays = 180): MacroProfile {
  const since = asOf - windowDays * DAY_MS;
  const games = league.teamGames(teamId, asOf).filter((g) => g.t >= since && g.game.macro.length > 0);
  let fb = 0, ft = 0, fd = 0, herald = 0, grubSum = 0, grub2 = 0;
  let ftWins = 0, noFtWins = 0;
  const firstObj = new Map<string, number>();
  const scuttle = { blue: new Map<string, number>(), red: new Map<string, number>() };
  const sideGames = { blue: 0, red: 0 };
  const towerMinutes: number[] = [];

  for (const tg of games) {
    const ev = [...tg.game.macro].sort((a, b) => a.t - b.t);
    const first = (kind: string) => ev.find((e) => e.kind === kind);
    const blood = first('kill');
    if (blood?.team_id === teamId) fb++;
    const tower = first('tower');
    if (tower?.team_id === teamId) {
      ft++;
      towerMinutes.push(tower.t / 60);
      if (tg.won) ftWins++;
    } else if (tg.won) noFtWins++;
    if (first('dragon')?.team_id === teamId) fd++;
    if (ev.some((e) => e.kind === 'herald' && e.team_id === teamId)) herald++;
    const grubs = ev.filter((e) => e.kind === 'void_grub' && e.team_id === teamId).length;
    grubSum += grubs;
    if (grubs >= 2) grub2++;
    const obj = ev.find((e) => e.team_id === teamId && (e.kind === 'void_grub' || e.kind === 'dragon' || e.kind === 'herald'));
    if (obj) firstObj.set(obj.kind, (firstObj.get(obj.kind) ?? 0) + 1);
    sideGames[tg.side]++;
    const sc = ev.find((e) => e.team_id === teamId && (e.kind === 'scuttle_top' || e.kind === 'scuttle_bot'));
    if (sc) scuttle[tg.side].set(sc.kind === 'scuttle_top' ? 'top' : 'bot', (scuttle[tg.side].get(sc.kind === 'scuttle_top' ? 'top' : 'bot') ?? 0) + 1);
  }
  const n = games.length;
  towerMinutes.sort((a, b) => a - b);
  const objTotal = [...firstObj.values()].reduce((s, v) => s + v, 0);
  return {
    teamId,
    games: n,
    firstBlood: c('first blood', fb, n),
    firstTower: c('first tower', ft, n),
    firstDragon: c('first dragon', fd, n),
    herald: c('rift herald', herald, n),
    grubs: { mean: n ? grubSum / n : 0, twoPlus: c('2+ grubs', grub2, n) },
    firstObjective: ['void_grub', 'dragon', 'herald'].map((k) => c(k, firstObj.get(k) ?? 0, objTotal)),
    firstScuttle: {
      blue: ['top', 'bot'].map((k) => c(k, scuttle.blue.get(k) ?? 0, sideGames.blue)),
      red: ['top', 'bot'].map((k) => c(k, scuttle.red.get(k) ?? 0, sideGames.red)),
    },
    firstTowerWin: { with: c('won with first tower', ftWins, ft), without: c('won without', noFtWins, n - ft) },
    firstTowerMinute: towerMinutes.length ? towerMinutes[Math.floor(towerMinutes.length / 2)] : null,
  };
}
