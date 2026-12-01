# AI workflow: how Junie helped build Attrition

Attrition was built by one developer with two AI agents:
- **Junie**, the JetBrains coding agent, run as the Junie CLI with bring-your-own-key Anthropic models.
- **Claude Code**.

Junie worked as an independent second engineer. It got self-contained jobs with a written spec, under a project contract, and its output was checked before it was committed. This page shows that loop, including what it caught and what had to be corrected.

Everything referenced here is in the repository:
- [`.junie/guidelines.md`](.junie/guidelines.md): the contract.
- [`.junie/tasks/`](.junie/tasks/): the exact task specs given to Junie.
- [`.junie/logs/`](.junie/logs/): Junie's session logs, with ANSI codes, tool output and local paths stripped.

## 1. The contract: `.junie/guidelines.md`

Junie reads `.junie/guidelines.md` before every task. Three kinds of rules there matter more than any prompt.

**Hard rules from the data licence:**
- The official match data must never be committed, and neither may anything derived from it.
- Files are staged by name only.
- Tests and the public demo use the fictional league only.

Junie respected these in all three sessions: it never touched the data folder or the local cache, and it never ran git.

**Domain rules that are easy to get wrong:**
- The pro draft order: bans B R B R B R, picks B R R B B R, bans R B R B, picks R B B R.
- Fearless: picks lock for the series, bans reset each game.
- The role order.

**A product rule:** every number shown carries its sample. This is why the UI says "14/33", not "42%".

## 2. Task 1: the fictional league ([spec](.junie/tasks/01-synthetic-league.md), [log](.junie/logs/task1.log))

**Problem.** The real data cannot be published, but judges need a live demo and the engine needs tests.

**Junie built `attrition/synthetic.py`**, a deterministic generator of a fictional league in exactly the `Game` shape produced by the real ingest:
- Teams with comfort pools.
- Double round robin in Bo3, then Bo5 playoffs.
- Drafts in the exact pro order, with Fearless locks.
- A winner model.
- Early-game events.

It came with 8 pytest tests: determinism, the 20-action order, Fearless compliance and a JSON round-trip.

**What needed correcting.** The generator emitted early-game kills as `first_blood`, but the real ingest emits `kill` events. The opponent report built on the demo data showed "first blood 0/60". I spotted it while reviewing the video recording. I rewrote the event section to emit the same kinds as `grid.py` (kill, tower, grubs, herald, dragons), with a mild edge for the eventual winner. The lesson went into this page: the spec said "the `Game` shape", and the dataclass shape was right, but the *vocabulary* inside a string field was not.

## 3. Task 2: the engine test suite ([spec](.junie/tasks/02-engine-tests.md), [log](.junie/logs/task2.log))

**Problem.** The TypeScript engine (pools, predictor, Monte Carlo series forecast, win model, tendencies) had been checked against the real data by scripts, but had no unit tests that could run in public CI.

**Junie did three things:**
- Extended the generator to several splits, so the fictional league has history.
- Wrote 21 Vitest tests across 7 files on that fictional data.
- Added 4 more pytest tests for the splits.

**It found a real bug.** One test asserted that a pick the coach commits to ("we take X in game 1") shows up with probability 1. It came back at 0.95. Junie traced it to `forecastSeries` in [`web/src/engine/series.ts`](web/src/engine/series.ts): the opponent's *ban* slots were sampled without excluding committed champions. In about 1 in 20 simulated series, a random ban burned the champion before our pick slot came up, which quietly weakened every what-if result. Junie made the smallest fix (exclude committed champions from ban sampling too), reran the suite (21/21) and reported the bug with file, cause and fix, as the spec asked. I reviewed the diff and kept it; it is in commit `678f8ee`.

## 4. Task 3: review of the UI and local server ([spec](.junie/tasks/03-ui-review.md), [log](.junie/logs/task3.log))

The first try used `junie --review`. It reported "no changes to review", because review mode looks at changes to tracked files and the new UI files were untracked. I reran the same brief as a normal task with "do not edit files".

| Finding | Verdict | Fix |
|---|---|---|
| `DraftBoard.tsx`: the effect that resets the board ignored `nextSide`. Flipping "G1 side" before the first pick left the board, and the win-chance perspective, on the old side. | Real | Added the dependency. |
| `DraftBoard.tsx`: a planned pick already locked by Fearless in an earlier game still showed as a clickable "planned" chip that did nothing. | Real | Filter out locked champions. |
| `cli.py`: the server binds to 127.0.0.1 but never checked `Host`, so a hostile web page could use DNS rebinding to read the local data through `/api/games`. | Real, and the most important one: it is about the data licence | The server now rejects any Host other than 127.0.0.1, localhost or [::1] with 403. Verified: 200 for `127.0.0.1`, 403 for `evil.example`. |
| `SeriesView.tsx`: the commitment form's game selector did not resync when the series advanced. | Latent | Fixed. |
| Several hook dependency arrays that are only safe because values are stable. | Fair; no change needed now | Left as is. |

## 5. What worked, and what I would do again

- **A written contract beats repeating rules in prompts.** The guidelines file kept three separate sessions inside the licence rules without restating them.
- **Give the agent a job with a test it can run.** Junie's best work (the bug) came from a spec that listed properties to assert, not lines to write. Probability 1 for a forced pick is a property, and the code didn't satisfy it.
- **Ask for reports, not just edits.** "Describe each fix (file, bug, fix)" and "report each finding with a failure scenario" made every change quick to verify.
- **Check the agent's assumptions about *data*, not just code.** The one mistake that slipped through, the macro event names, was invisible to type checks and tests. It showed up only when the output was looked at.
- **Read-only review as a separate pass.** A fresh agent reading the UI found the DNS-rebinding hole, which the author of the server had not considered.

## How to reproduce

```bash
npm install -g @jetbrains/junie   # or use the IDE plugin
junie --provider anthropic --model claude-sonnet-5 --task "$(cat .junie/tasks/02-engine-tests.md)"
```
