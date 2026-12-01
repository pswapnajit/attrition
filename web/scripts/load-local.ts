// Loads the git-ignored local cache built by `attrition build` (real GRID data never leaves this machine).
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Game } from '../src/engine/types';

export function loadLocalGames(path = '../.attrition/games.json.gz'): Game[] {
  return JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')).games as Game[];
}
