You are working in the Attrition repo (read .junie/guidelines.md first; its data-licence rules are hard rules).

Task A - synthetic data, more history:
- In attrition/synthetic.py add a `splits: int = 1` parameter to `generate()`. Each extra split replays the double round robin + playoffs with the SAME teams and players, starting ~150 days after the previous split's start, with a new patch sequence. Series and game ids must stay unique. Default behaviour (splits=1) must not change, so the existing tests in tests/test_synthetic.py keep passing.
- Add tests for splits=2 to tests/test_synthetic.py (unique ids, dates increase, same team ids).
- Run: ../.venv/bin/python -m pytest -q

Task B - engine tests (TypeScript, Vitest):
- Create test files ONLY under web/src/engine/__tests__/. Load games from web/public/synthetic.json (fictional data, safe to use) with node:fs in a shared helper web/src/engine/__tests__/fixture.ts.
- Cover: rules.ts (DRAFT_ORDER has 20 slots in pro order: bans B R B R B R, picks B R R B B R, bans R B R B, picks R B B R); league.ts (series grouping, lockedBefore follows Fearless, constructor does not mutate the input games, roster returns 5 players in role order); pools.ts (shares sum to ~1, remainingShare drops when champions are locked); predict.ts (sampleSlot never returns a locked, banned or already-picked champion; scoreSlot probabilities sum to ~1); series.ts (forecastSeries is deterministic for a fixed seed, each player's `remaining` never increases game to game, a forced pick appears in likelyPicks for that game with p=1, planSeries returns items with non-empty reason and evidence); winprob.ts (elo ratings update in the right direction; trainWinModel returns finite metrics); tendencies.ts and macro.ts (every Count has n <= of, rates in [0,1]).
- Run from web/: npx vitest run
- If a test exposes a real engine bug, make the smallest fix in web/src/engine/ and describe each fix (file, bug, fix) in a short section at the end of your final answer.

Do not touch any other files. Do not create files outside those listed. Do not run git commands.
