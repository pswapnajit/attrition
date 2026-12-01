import { League } from '../src/engine/league';
import { playerPool, DEFAULT_POOL } from '../src/engine/pools';
import { loadLocalGames } from './load-local';
const league = new League(loadLocalGames());
const by: Record<string, { n: number; top3: number; top5: number; seen: number; new_: number }> = {};
for (const g of league.games) {
  const t = Date.parse(g.started_at);
  if (t < Date.parse('2025-04-01')) continue;
  const k = g.game_number >= 3 ? 'G3+' : 'G' + g.game_number;
  for (const p of [...g.blue_players, ...g.red_players]) {
    const pool = playerPool(league, p, '', { ...DEFAULT_POOL, asOf: t });
    if (pool.games < 15) continue;
    const r = pool.entries.findIndex((e) => e.champion === p.champion);
    const b = (by[k] ??= { n: 0, top3: 0, top5: 0, seen: 0, new_: 0 });
    b.n++; if (r >= 0 && r < 3) b.top3++; if (r >= 0 && r < 5) b.top5++; if (r >= 0) b.seen++; else b.new_++;
  }
}
for (const [k, b] of Object.entries(by)) console.log(k, b.n, 'top3', (b.top3 / b.n).toFixed(3), 'top5', (b.top5 / b.n).toFixed(3), 'ever', (b.seen / b.n).toFixed(3), 'new', (b.new_ / b.n).toFixed(3));
const faker = league.roster('47494')[2];
console.log(faker, playerPool(league, faker, '47494', { ...DEFAULT_POOL, asOf: league.lastDate }).entries.slice(0, 8).map((e) => e.champion + ':' + e.games));
