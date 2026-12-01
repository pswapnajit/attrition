# Attrition: guidelines for Junie

Attrition is a Fearless Draft war room for League of Legends coaches (Cloud9 x JetBrains "Sky's The Limit" 2026, Category 2). It reads the official GRID data, models each opponent's champion pools and draft habits, and shows how those pools erode across a Bo3/Bo5 under Fearless rules.

## Hard rules (data licence)

- NEVER read, copy, commit or print the GRID data into this repository. The data lives in `../stl-hackathon-2026-grid-starter` (or `$STL_DATA_DIR`). Derived files go only to `.attrition/` (git-ignored).
- Never `git add -A` / `git add .`. Stage files by name and check `git diff --cached --name-only` has no `.zst`, `.jsonl`, `.json.gz` or data copies.
- Tests and the public demo use only the synthetic league from `attrition/synthetic.py`, never real GRID data.
- Do not commit. The maintainer reviews and commits.

## Layout

- `attrition/grid.py` streams GRID feeds into `Game` records (draft, rosters by role, early macro events).
- `attrition/cache.py` writes/reads `.attrition/games.json.gz`.
- `attrition/synthetic.py` generates a fictional league in the same `Game` shape (demo + tests).
- `attrition/cli.py` is the `attrition` command (`build`, `serve`, `demo`).
- `web/` is the Vite + Preact + TypeScript front end. All analysis (pools, tendencies, predictor, win model, Fearless series simulation) runs in the browser in `web/src/engine/`, so the same code serves the local tool and the static demo. Engine tests use Vitest.

## Conventions

- Python 3.10+, standard library plus `zstandard` only. Type hints, dataclasses, no global state.
- TypeScript strict mode. Engine code is pure functions with no DOM access, so it is unit-testable.
- Every number shown to a coach carries its evidence: sample size (games), and the date/patch window.
- Draft order (pro play): bans B1 R1 B2 R2 B3 R3, picks B1 R1 R2 B2 B3 R3, bans R4 B4 R5 B5, picks R4 B4 B5 R5. Sequence numbers 1-20.
- Fearless: a champion picked in an earlier game of the series cannot be picked by either team for the rest of the series. Bans do not carry over.
- Roles are `top`, `jungle`, `mid`, `bot`, `support` (roster order in GRID).

## Commands

- Python tests: `../.venv/bin/python -m pytest -q`
- Front end: `cd web && npm run build` (outputs to `attrition/web/`), `npm test` (Vitest).
