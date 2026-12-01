import { League } from '../src/engine/league';
import { evaluatePredictor } from '../src/engine/evaluate';
import { loadLocalGames } from './load-local';

const games = loadLocalGames(process.argv[2]);
const league = new League(games);
const cutoff = Date.parse(process.argv[3] ?? '2026-01-01');
const test = league.games.filter((g) => Date.parse(g.started_at) >= cutoff);
const t0 = Date.now();
const r = evaluatePredictor(league, test);
console.log(JSON.stringify(r, null, 1), (Date.now() - t0) / 1000 + 's');
