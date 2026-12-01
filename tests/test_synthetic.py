"""Tests for the fictional synthetic league generator.

These only exercise ``attrition.synthetic``, which never touches real GRID
data, so they are safe to run anywhere (and are the basis for the public demo).
"""

from __future__ import annotations

from attrition.grid import Game, ROLES
from attrition.synthetic import generate

EXPECTED_ORDER = [
    (1, "ban", "blue"), (2, "ban", "red"), (3, "ban", "blue"), (4, "ban", "red"),
    (5, "ban", "blue"), (6, "ban", "red"),
    (7, "pick", "blue"), (8, "pick", "red"), (9, "pick", "red"), (10, "pick", "blue"),
    (11, "pick", "blue"), (12, "pick", "red"),
    (13, "ban", "red"), (14, "ban", "blue"), (15, "ban", "red"), (16, "ban", "blue"),
    (17, "pick", "red"), (18, "pick", "blue"), (19, "pick", "blue"), (20, "pick", "red"),
]


def test_deterministic_for_seed():
    a = generate(seed=7)
    b = generate(seed=7)
    assert [g.to_json() for g in a] == [g.to_json() for g in b]

    # A different seed must (almost certainly) produce a different league.
    c = generate(seed=8)
    assert [g.to_json() for g in a] != [g.to_json() for g in c]


def test_every_game_has_20_actions_in_pro_order():
    games = generate()
    assert games, "generator produced no games"
    for g in games:
        assert len(g.draft) == 20
        for action, (seq, kind, side) in zip(g.draft, EXPECTED_ORDER):
            assert action.seq == seq
            assert action.kind == kind
            expected_team = g.blue_id if side == "blue" else g.red_id
            assert action.team_id == expected_team


def test_ten_picks_five_per_team_no_repeats_within_game():
    games = generate()
    for g in games:
        picks = [a for a in g.draft if a.kind == "pick"]
        bans = [a for a in g.draft if a.kind == "ban"]
        assert len(picks) == 10
        assert len(bans) == 10
        blue_picks = [a.champion for a in picks if a.team_id == g.blue_id]
        red_picks = [a.champion for a in picks if a.team_id == g.red_id]
        assert len(blue_picks) == 5
        assert len(red_picks) == 5

        all_champs = [a.champion for a in g.draft]
        assert len(all_champs) == len(set(all_champs)), f"repeated champion within game {g.game_id}"


def test_fearless_rule_holds_across_every_series():
    games = generate()
    by_series: dict[str, list[Game]] = {}
    for g in games:
        by_series.setdefault(g.series_id, []).append(g)

    for series_id, sgames in by_series.items():
        sgames = sorted(sgames, key=lambda g: g.game_number)
        seen_picks: set[str] = set()
        for g in sgames:
            picks = [a.champion for a in g.draft if a.kind == "pick"]
            overlap = seen_picks & set(picks)
            assert not overlap, f"Fearless violated in series {series_id} game {g.game_number}: {overlap}"
            seen_picks |= set(picks)


def test_each_team_picks_one_champion_per_role_and_rosters_match():
    games = generate()
    for g in games:
        for players, team_picks in (
            (g.blue_players, [a.champion for a in g.draft if a.kind == "pick" and a.team_id == g.blue_id]),
            (g.red_players, [a.champion for a in g.draft if a.kind == "pick" and a.team_id == g.red_id]),
        ):
            assert len(players) == 5
            assert [p.role for p in players] == list(ROLES)
            roster_champs = sorted(p.champion for p in players)
            assert roster_champs == sorted(team_picks)
            # Every role was filled by exactly one champion.
            assert len({p.role for p in players}) == 5


def test_series_lengths_are_valid_bo3_bo5():
    games = generate()
    by_series: dict[str, list[Game]] = {}
    stage_by_series: dict[str, str] = {}
    for g in games:
        by_series.setdefault(g.series_id, []).append(g)
        stage_by_series[g.series_id] = g.stage

    for series_id, sgames in by_series.items():
        n = len(sgames)
        stage = stage_by_series[series_id]
        if stage == "Playoffs":
            assert 3 <= n <= 5
        else:
            assert 2 <= n <= 3

        wins: dict[str, int] = {}
        for g in sorted(sgames, key=lambda g: g.game_number):
            wins[g.winner_id] = wins.get(g.winner_id, 0) + 1
        needed = 3 if stage == "Playoffs" else 2
        assert max(wins.values()) == needed
        # the series must stop as soon as a team reaches `needed` wins
        assert len(sgames) <= 2 * needed - 1


def test_cloud9_kia_exists():
    games = generate()
    names = set()
    for g in games:
        names.add(g.blue_name)
        names.add(g.red_name)
    assert "Cloud9 Kia" in names
    ids = {g.blue_id for g in games if g.blue_name == "Cloud9 Kia"} | {
        g.red_id for g in games if g.red_name == "Cloud9 Kia"
    }
    assert ids == {"47351"}


def test_game_json_roundtrip():
    games = generate()
    for g in games[:10]:
        assert Game.from_json(g.to_json()) == g


def test_splits_default_matches_single_split():
    single = generate()
    explicit = generate(splits=1)
    assert [g.to_json() for g in single] == [g.to_json() for g in explicit]


def test_splits_two_unique_ids_and_increasing_dates():
    one_split = generate(splits=1)
    two_splits = generate(splits=2)

    # Everything from the first split is reproduced verbatim as a prefix.
    assert [g.to_json() for g in two_splits[: len(one_split)]] == [g.to_json() for g in one_split]
    # The second split plays out its own (different) random game outcomes, so
    # its length need not match exactly, but it must add a comparable number
    # of games (same number of series: double round robin + playoffs).
    assert len(two_splits) > len(one_split)

    # Game ids (and thus series ids, since they're the id prefix) must stay
    # unique across both splits: a series_id repeats once per game within the
    # same series, but never across splits.
    game_ids = [g.game_id for g in two_splits]
    assert len(game_ids) == len(set(game_ids)), "game ids must be unique across splits"

    first_split_series = {g.series_id for g in two_splits[: len(one_split)]}
    second_split_series = {g.series_id for g in two_splits[len(one_split) :]}
    assert not (first_split_series & second_split_series), "series ids must not repeat across splits"
    # Same schedule shape (double round robin + playoffs) means the same
    # number of series per split, even though individual series lengths vary.
    assert len(first_split_series) == len(second_split_series)

    # The second split must start well after the first one (~150 days later).
    first_split_start = min(g.started_at for g in two_splits[: len(one_split)])
    second_split_start = min(g.started_at for g in two_splits[len(one_split) :])
    assert second_split_start > first_split_start

    def _parse(ts: str):
        from datetime import datetime

        return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ")

    gap_days = (_parse(second_split_start) - _parse(first_split_start)).days
    assert gap_days >= 140


def test_splits_two_same_teams_and_players():
    one_split = generate(splits=1)
    two_splits = generate(splits=2)

    team_ids_1 = {g.blue_id for g in one_split} | {g.red_id for g in one_split}
    team_ids_2 = {g.blue_id for g in two_splits} | {g.red_id for g in two_splits}
    assert team_ids_1 == team_ids_2

    player_ids_1 = {p.player_id for g in one_split for p in g.blue_players + g.red_players}
    player_ids_2 = {p.player_id for g in two_splits for p in g.blue_players + g.red_players}
    assert player_ids_1 == player_ids_2

    # "Cloud9 Kia" must keep its fixed team id in every split.
    cloud9_ids = {
        g.blue_id if g.blue_name == "Cloud9 Kia" else g.red_id
        for g in two_splits
        if g.blue_name == "Cloud9 Kia" or g.red_name == "Cloud9 Kia"
    }
    assert cloud9_ids == {"47351"}


def test_splits_two_new_patch_sequence():
    two_splits = generate(splits=2)
    one_split_len = len(generate(splits=1))
    first_split_patches = {g.patch for g in two_splits[:one_split_len]}
    second_split_patches = {g.patch for g in two_splits[one_split_len:]}

    def _minor(patch: str) -> int:
        return int(patch.split(".")[1])

    # The second split must move on to a later patch sequence, not restart or
    # overlap with the first split's patches.
    assert not (first_split_patches & second_split_patches)
    assert max(_minor(p) for p in first_split_patches) < min(_minor(p) for p in second_split_patches)
