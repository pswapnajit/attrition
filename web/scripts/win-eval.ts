import { League } from '../src/engine/league';
import { trainWinModel } from '../src/engine/winprob';
import { loadLocalGames } from './load-local';
const league = new League(loadLocalGames());
const t = Date.now();
const m = trainWinModel(league, Date.parse(process.argv[2] ?? '2026-01-01'));
console.log(JSON.stringify(m, null, 1), Date.now() - t, 'ms');
