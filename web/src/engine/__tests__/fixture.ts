import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Bundle, Game } from '../types';

// `synthetic.json` is the public, fictional league bundle used by the static demo;
// it never touches real GRID data, so it is safe to load from engine tests.
const SYNTHETIC_PATH = path.resolve(fileURLToPath(import.meta.url), '../../../../public/synthetic.json');

let cached: Game[] | undefined;

/** Load the fictional synthetic league bundle shared by all engine tests. */
export function loadSyntheticGames(): Game[] {
  if (!cached) {
    const raw = readFileSync(SYNTHETIC_PATH, 'utf-8');
    const bundle = JSON.parse(raw) as Bundle;
    cached = bundle.games;
  }
  return cached;
}
