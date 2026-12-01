Create `attrition/synthetic.py` and `tests/test_synthetic.py`.

Goal: a deterministic generator of a FICTIONAL pro League of Legends league in exactly the `Game` shape defined in `attrition/grid.py` (read that file first; do not change its dataclasses). It is used for the public demo and for tests, so it must never use the real GRID data.

Requirements:
1. `generate(seed: int = 7, n_teams: int = 8, start: str = "2026-01-10") -> list[Game]`.
   - Fictional team names (e.g. "Aurora Owls", "Harbor Kings"...) with string team ids "9001"...; one team must be named "Cloud9 Kia" (id "47351") so the demo shows the Cloud9 view. Five fictional players per team with roles top/jungle/mid/bot/support (fictional handles, string ids).
   - A hard-coded list of about 90 real League of Legends champion names grouped by their usual role(s) (some flex champions in two roles). No other external data.
   - Each player has a personal comfort pool: 4-8 champions in their role with Zipf-like weights, overlapping with other players in the same role (so denial matters). Each team has a style bias (e.g. some prioritise junglers, some ban mid).
   - Schedule: double round robin of Bo3 series, plus a Bo5 playoff bracket for the top 4 (standings by series wins). Series have 2-5 games; stop when a team reaches the needed wins.
   - Drafts follow the pro order: bans B1 R1 B2 R2 B3 R3, picks B1 R1 R2 B2 B3 R3, bans R4 B4 R5 B5, picks R4 B4 B5 R5 (seq 1..20, `kind` "ban"/"pick", `team_id` of the drafter). Each team picks exactly one champion per role (picks may come in any role order; flex picks allowed).
   - FEARLESS: a champion picked in any earlier game of the series is unavailable to BOTH teams for the rest of the series. Bans do not carry over. Within a game nothing is picked or banned twice.
   - Picks come mostly from the player's comfort pool (sampled by weight among still-available champions), falling back to the rest of the role pool when the comfort pool is exhausted. Bans target the opponent's strongest available comfort picks plus a few meta champions.
   - Winner: logistic on hidden team strength plus a small bonus for each player who got a top-3 comfort pick; blue side +3%.
   - Patches "26.1".."26.6" advancing every ~2 weeks; `started_at` ISO UTC with "Z". `event` like "Synthetic League - Split 1 2026", `league` "Synthetic League", `stage` "Groups" or "Playoffs".
   - `macro`: a few early `MacroEvent`s per game (first scuttle top/bot with the jungler's player id, void grubs, first dragon with a detail like "mountainDrake", first blood with x/y in a 0..15000 map), with jungler-specific habits (e.g. one jungler starts topside 80% of the time).
   - Deterministic for a given seed (use `random.Random(seed)`).
2. `write_bundle(path, games)` writing `{"version": 1, "source": "synthetic", "games": [g.to_json() ...]}` as plain JSON (not gzipped).
3. Tests (pytest) checking: determinism; every game has 20 actions in the exact pro order; 10 picks = 5 per team; no repeats within a game; the Fearless rule holds across every series; every team picks one champion per role and the rosters list 5 players in role order whose champions equal that team's picks; Bo3/Bo5 series lengths are valid; "Cloud9 Kia" exists; `Game.from_json(g.to_json())` round-trips.
Run the tests with `../.venv/bin/python -m pytest -q` and make them pass. Do not touch any other file and do not commit.
