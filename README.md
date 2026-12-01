# Attrition

**A Fearless Draft war room for League of Legends coaches.** In Fearless, every champion picked in a series is gone for both teams for the rest of that series. Attrition forecasts whose comfort picks run out first, and which picks make the opponent's run out faster.

**Live demo (fictional league, no install):** https://pswapnajit.github.io/attrition/
**Video (under 3 min):** _link added on submission_

![Series plan: pool erosion with a what-if commitment applied](docs/series-whatif.png)

Built for the Cloud9 x JetBrains "Sky's The Limit" hackathon, Category 2: LoL macro scouting and draft management (Fearless Draft).

## The problem, in numbers

In the official match data provided for the hackathon (1,680 pro games, LCK, LEC, LTA and LCS, 2025 to 2026, every one of them Fearless), players leave their comfort pool as a series goes on:

| Game in series | Pick is one of the player's top-3 champions | Pick is a champion the player had not played in 400 days | Player-games |
|---|---|---|---|
| Game 1 | 39.6% | 13.4% | 5,567 |
| Game 2 | 30.8% | 15.8% | 4,771 |
| Game 3+ | 18.9% | 22.7% | 3,758 |

By game 3, comfort picks are half as common and "fresh" picks almost double. A coach who plans every game of a series on its own is planning with champions that won't be there. The question that matters is a series-level one: *which of their options can we take away, which of ours must we protect, and when?*

## What it does

**Series plan.** Simulates the whole series 200 times. Both teams draft the way they have recently drafted, and every pick is locked for the games that follow. You see each player's pool shrink game by game, plus three lists of actions, each with the games it is based on:
- **Deny early:** comfort picks in both teams' pools. Whoever locks one first takes it from the other for the whole series.
- **Late-game bans:** once their first choices are burned, the few champions that make up most of what each opponent has left.
- **Hold for the decider:** our comfort picks they rarely ban or play.

**What-if.** Commit a champion to a game ("we take Miss Fortune in G1") and the series is simulated again. The opponent cells that drop show what that one pick costs them across the series.

**Draft board.** A live board for the actual draft. For every slot it shows the predicted ban or pick, with reasons (team habit, meta presence, which player it suits). On our picks it adds how much of an opponent's *remaining* pool the pick denies, and the change in win chance. Finish a game and its ten picks are locked; the series plan then starts again from the next game.

**Opponent report.** A printable scouting sheet:
- Pools per player.
- First picks and phase-1 bans by side.
- Which roles they first-pick, counter-pick and ban against.
- Their own Fearless shift (G1 vs G3+ comfort).
- Early-game macro: first blood, tower, dragon, grubs, the jungler's first scuttle by side, and win rate with or without first tower.

Every rate shows its sample as n/N. The report exports to CSV, and the plan to JSON.

![Draft board](docs/board.png)

## Try it

The demo above runs on a fictional league that the project generates (`attrition demo`), so it can be public. With the official data it runs locally:

```bash
pip install -e .
(cd web && npm ci && npm run build)          # builds the UI into the Python package
attrition build --data ../stl-hackathon-2026-grid-starter   # ~80 s: index the series feeds into .attrition/
attrition serve                              # http://127.0.0.1:8765
```

`attrition serve` binds to 127.0.0.1 only. The data stays on the machine, and nothing derived from it is committed to this repository (see [Data](#data)).

## Methodology

Everything analytical runs in the browser (`web/src/engine/`, TypeScript). The local tool and the static demo therefore share one implementation, and every number in the UI can be traced to one function.

**1. Ingest** (`attrition/grid.py`). Streams each series' event feed and keeps:
- The 20 draft actions per game, with team and order.
- Rosters with the champion each player played.
- Objectives from the first 20 minutes, relative to the game clock: kills, towers, scuttles, grubs, herald, dragons, Atakhan.

It drops games without a complete 20-action draft. 1,680 games remain.

**2. Roles** (`league.ts: repairRoles`). The feeds list players in role order for most teams, but not all. Attrition learns two tables: a champion-to-role table from the roster order, and each player's role mix from the champions they play. It then gives every team-game the one of the 120 role orderings that best fits both. 7 team-games were reassigned. The champion-to-role table is learned from the whole dataset, which leaks only which lane a champion is played in, never an outcome.

**3. Pools** (`pools.ts`). Every champion a player played in the 400 days before the date being analysed, weighted by recency (half-life 120 days).

**4. Draft predictor** (`predict.ts`). For each slot, a softmax over legal champions (about 138 per decision). Its features:
- The team's own pick and ban rates (recency-weighted).
- League-wide meta presence over the last 60 days.
- Fit to a role the team has not filled yet.
- For bans, how much of the opponent's pools the champion covers.
- Bans repeated from earlier games of the same series.

The weights were tuned by coordinate descent on 2025 games, maximising the log-probability of what teams actually drafted.

**5. Series simulation** (`series.ts`). Monte Carlo: both teams draft each game with the predictor. Picks are locked by Fearless, bans reset, and sides alternate. Committed picks are forced into their game, and the opponent cannot pick or ban them. 200 series take about half a second in the browser.

**6. Win chance** (`winprob.ts`). Logistic regression on three terms:
- Elo difference.
- Player comfort on the drafted champions (log of games in the last year).
- Champion form (recent win rate, shrunk toward 50%).

The draft weights are constrained to be ≥ 0, since playing a comfort or in-form champion should never count against you.

### How well it holds up

Trained on games before 2026-01-01 and tested on the 439 games after it. Every feature uses only games played before the game being predicted.

| Draft predictor (8,780 actions) | Top 1 | Top 5 |
|---|---|---|
| Picks | 14.0% | 45.7% |
| Bans | 16.4% | 50.0% |
| Baseline: most-present meta champions | | 37.7% |

| Win model (439 games) | Accuracy | Log loss |
|---|---|---|
| Elo + comfort + form | 65.4% | 0.638 |
| Elo only | 64.0% | 0.648 |
| Blue-side base rate | | 0.691 |

The draft terms add a little over Elo, and team strength still decides most games. The board shows win chance as context, and its value is in the pool arithmetic, which is exact. The Method tab reruns both tests live on whichever data is loaded.

### Limits

- Pools only see official matches. Champions practised in scrims or solo queue are invisible until they are played on stage.
- The simulation assumes a series goes the distance and that sides alternate. The draft board lets you set the real side each game.
- Comfort is measured by games played, not by how well the player played them.
- Player-pool affinity tuned to zero weight for *picks*: teams pick by their own habits and the meta, more than by any one player's history. It still matters for *bans*, where teams target opponent pools.

## How it was built: JetBrains tooling

| Tool | Used for | Evidence |
|---|---|---|
| **Junie CLI** (JetBrains AI coding agent) | Wrote the synthetic league generator and its multi-split extension; wrote the 21-test Vitest suite for the engine; found and fixed a real bug in the series simulator; reviewed the UI and local server (found a DNS-rebinding hole and two draft-board state bugs, all fixed) | [`.junie/guidelines.md`](.junie/guidelines.md), [`.junie/tasks/`](.junie/tasks/), [AI_SHOWCASE.md](AI_SHOWCASE.md), commit `678f8ee` |
| `.junie/guidelines.md` | The project contract Junie works under: data-licence rules (never commit GRID data, synthetic data only in tests), the pro draft order, Fearless rules, and "every number carries its evidence" | committed |

The rest of the code was written with Claude Code (Anthropic). The full AI workflow, including where Junie was right and what was checked by hand, is in [AI_SHOWCASE.md](AI_SHOWCASE.md).

## Repository

```
attrition/        Python: GRID ingest, local cache, CLI (build / serve / demo), synthetic league
web/src/engine/   TypeScript analysis engine (pure, unit-tested)
web/src/app/      Preact UI
web/scripts/      evaluation and tuning scripts (run against the local cache)
tests/            pytest for the synthetic generator
.junie/           Junie guidelines and task specs
```

Tests: `pytest` (12) and `cd web && npm test` (21, on the fictional league).

## Data

The official match data is licensed for this hackathon only, and none of it, raw or derived, is in this repository:
- `.attrition/` and all feed formats are git-ignored.
- Every commit is staged file by file.
- Tests and the public demo use a fictional league generated by `attrition/synthetic.py`. Its team and player names are invented, apart from the demo's home team.

Not affiliated with or endorsed by Riot Games. League of Legends and champion names are trademarks of Riot Games, Inc. Champion names appear as text only.

## License

MIT
