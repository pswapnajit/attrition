"""Deterministic generator of a FICTIONAL pro League of Legends league.

Produces data in exactly the ``Game`` shape defined in ``attrition.grid`` so the
same engine code (pools, tendencies, predictor, Fearless simulation) can run
against it. Used for the public demo and for tests; it never touches the real
GRID data.
"""

from __future__ import annotations

import json
import math
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .grid import DraftAction, Game, MacroEvent, Player, ROLES

# ---------------------------------------------------------------------------
# Static fictional "universe": team names, player handles and champion pools.
# ---------------------------------------------------------------------------

TEAM_NAMES = [
    "Cloud9 Kia",
    "Aurora Owls",
    "Harbor Kings",
    "Frostbite Lions",
    "Ember Wolves",
    "Neon Serpents",
    "Granite Titans",
    "Tidal Ravens",
    "Solar Falcons",
    "Obsidian Hawks",
    "Crimson Vipers",
    "Glacier Guardians",
    "Wildfire Comets",
    "Shadow Monarchs",
    "Starlight Sentinels",
    "Ironcliff Battalion",
]

CLOUD9_NAME = "Cloud9 Kia"
CLOUD9_ID = "47351"

PLAYER_HANDLES = [
    "Zephyra", "Nullkite", "Wrathbyte", "Emberlynx", "Frostbyte", "Glimmer",
    "Voidwhisper", "Starcaller", "Duskrunner", "Ironclad", "Shadowpeak", "Lumina",
    "Quicksilver", "Thornback", "Ashveil", "Mistral", "Ravenstep", "Solstice",
    "Driftwood", "Nightshade", "Pulsefire", "Gravemind", "Hollowpoint", "Winterthorn",
    "Sunspear", "Moonflare", "Blazeheart", "Ironvale", "Stormcleave", "Hexbound",
    "Cinderfall", "Driftglass", "Nightfall", "Starlance", "Thundercrest", "Shiverbolt",
    "Dawnbreaker", "Grimhold", "Silverfang", "Ashenblade", "Wraithcall", "Crimsonyx",
    "Frostfang", "Novaflare", "Rimewatch", "Emberclaw", "Stormshade", "Voidrunner",
    "Glacierborn", "Suncrest", "Nightglass", "Pyrewatch", "Oakenshield", "Sablewind",
    "Wyrmling", "Faewing", "Hollowcrest", "Brightspear", "Duskhollow", "Tidecaller",
    "Starforge",
]

# ~90 real League of Legends champion names, grouped by their usual role(s).
# A few flex champions (Volibear, Sett, Irelia, Qiyana, Lux, Senna, Swain)
# appear in two role lists on purpose, because denial across roles matters.
ROLE_POOLS: dict[str, list[str]] = {
    "top": [
        "Aatrox", "Camille", "Darius", "Fiora", "Garen", "Gnar", "Gwen", "Irelia",
        "Jax", "Jayce", "Kennen", "Malphite", "Ornn", "Renekton", "Sett", "Shen",
        "Volibear", "Yone", "Rumble", "Trundle",
    ],
    "jungle": [
        "Diana", "Ekko", "Elise", "Evelynn", "Graves", "Gragas", "Hecarim",
        "Jarvan IV", "Kha'Zix", "Kindred", "Lee Sin", "Nidalee", "Qiyana", "Rengar",
        "Sejuani", "Vi", "Viego", "Volibear", "Sett", "Zac", "Poppy",
    ],
    "mid": [
        "Ahri", "Akali", "Anivia", "Annie", "Azir", "Cassiopeia", "Fizz", "Irelia",
        "Katarina", "LeBlanc", "Lissandra", "Lux", "Orianna", "Qiyana", "Swain",
        "Syndra", "Twisted Fate", "Viktor", "Yasuo", "Zed", "Taliyah",
    ],
    "bot": [
        "Aphelios", "Ashe", "Caitlyn", "Draven", "Ezreal", "Jhin", "Jinx", "Kai'Sa",
        "Kalista", "Lucian", "Miss Fortune", "Senna", "Sivir", "Tristana", "Varus",
        "Xayah", "Samira",
    ],
    "support": [
        "Alistar", "Bard", "Blitzcrank", "Braum", "Janna", "Karma", "Leona", "Lulu",
        "Nami", "Nautilus", "Pyke", "Rakan", "Senna", "Soraka", "Swain", "Thresh",
        "Lux", "Zyra", "Yuumi",
    ],
}

# A handful of generically strong champions that show up as ban targets even
# when they are not in anyone's comfort pool.
META_CHAMPIONS = ["Ahri", "Jinx", "Thresh", "Lee Sin", "Azir", "Varus", "Camille", "Orianna"]

DRAFT_ORDER: list[tuple[int, str, str]] = [
    (1, "ban", "blue"), (2, "ban", "red"), (3, "ban", "blue"), (4, "ban", "red"),
    (5, "ban", "blue"), (6, "ban", "red"),
    (7, "pick", "blue"), (8, "pick", "red"), (9, "pick", "red"), (10, "pick", "blue"),
    (11, "pick", "blue"), (12, "pick", "red"),
    (13, "ban", "red"), (14, "ban", "blue"), (15, "ban", "red"), (16, "ban", "blue"),
    (17, "pick", "red"), (18, "pick", "blue"), (19, "pick", "blue"), (20, "pick", "red"),
]

EVENT_NAME = "Synthetic League - Split 1 2026"
LEAGUE_NAME = "Synthetic League"
SEASON_SPAN_DAYS = 84  # ~12 weeks, 6 patches of 2 weeks each
SPLIT_GAP_DAYS = 150  # each extra split starts this many days after the previous one


@dataclass
class _PlayerGen:
    player_id: str
    name: str
    role: str
    pool: list[tuple[str, float]]  # (champion, weight), sorted by weight desc
    topside_bias: float = 0.5


@dataclass
class _TeamGen:
    team_id: str
    name: str
    players: dict[str, _PlayerGen]
    strength: float
    priority_role: str
    ban_focus: str


def _all_champions() -> list[str]:
    seen: list[str] = []
    for pool in ROLE_POOLS.values():
        for c in pool:
            if c not in seen:
                seen.append(c)
    return seen


def _zipf_weights(n: int) -> list[float]:
    return [1.0 / (i + 1) for i in range(n)]


def _make_teams(rng: random.Random, n_teams: int) -> list[_TeamGen]:
    if n_teams <= len(TEAM_NAMES):
        names = TEAM_NAMES[:n_teams]
    else:
        names = TEAM_NAMES + [f"Synthetic Team {i}" for i in range(len(TEAM_NAMES), n_teams)]

    handle_pool = list(PLAYER_HANDLES)
    rng.shuffle(handle_pool)
    handles: list[str] = []
    i = 0
    while len(handles) < n_teams * len(ROLES):
        base = handle_pool[i % len(handle_pool)]
        suffix = i // len(handle_pool)
        handles.append(base if suffix == 0 else f"{base}{suffix + 1}")
        i += 1
    handle_iter = iter(handles)

    teams: list[_TeamGen] = []
    counter = 9001
    player_num = 1
    for name in names:
        team_id = CLOUD9_ID if name == CLOUD9_NAME else str(counter)
        if name != CLOUD9_NAME:
            counter += 1
        players: dict[str, _PlayerGen] = {}
        for role in ROLES:
            pool_source = ROLE_POOLS[role]
            k = rng.randint(4, min(8, len(pool_source)))
            chosen = rng.sample(pool_source, k)
            rng.shuffle(chosen)
            weights = _zipf_weights(len(chosen))
            pool = list(zip(chosen, weights))
            player_id = f"p{player_num:04d}"
            player_num += 1
            players[role] = _PlayerGen(
                player_id=player_id, name=next(handle_iter), role=role, pool=pool
            )
        teams.append(
            _TeamGen(
                team_id=team_id,
                name=name,
                players=players,
                strength=rng.gauss(0.0, 0.4),
                priority_role=rng.choice(ROLES),
                ban_focus=rng.choice(ROLES),
            )
        )

    # One jungler in the league has a strong habit of starting topside; the
    # rest have their own, milder preference. Deterministic given the seed.
    if teams:
        habit_idx = rng.randrange(len(teams))
        for i, t in enumerate(teams):
            jg = t.players["jungle"]
            jg.topside_bias = 0.8 if i == habit_idx else round(rng.uniform(0.35, 0.65), 2)

    return teams


def _role_order(rng: random.Random, team: _TeamGen) -> list[str]:
    roles = list(ROLES)
    roles.remove(team.priority_role)
    rng.shuffle(roles)
    roles.insert(0, team.priority_role)
    return roles


def _choose_pick(rng: random.Random, team: _TeamGen, role: str, used: set[str], locked: set[str]) -> str:
    player = team.players[role]
    available = [(c, w) for c, w in player.pool if c not in used and c not in locked]
    if available:
        champs, weights = zip(*available)
        return rng.choices(champs, weights=weights, k=1)[0]
    fallback = [c for c in ROLE_POOLS[role] if c not in used and c not in locked]
    if fallback:
        return rng.choice(fallback)
    rest = [c for c in _all_champions() if c not in used and c not in locked]
    return rng.choice(rest)


def _choose_ban(rng: random.Random, team: _TeamGen, opp: _TeamGen, used: set[str], locked: set[str]) -> str:
    candidates: dict[str, float] = {}
    for role, player in opp.players.items():
        for c, w in player.pool:
            if c in used or c in locked:
                continue
            weight = w * 1.6 if team.ban_focus == role else w
            candidates[c] = max(candidates.get(c, 0.0), weight)
    for c in META_CHAMPIONS:
        if c in used or c in locked:
            continue
        candidates[c] = candidates.get(c, 0.0) + 0.4
    if not candidates:
        rest = [c for c in _all_champions() if c not in used and c not in locked]
        return rng.choice(rest) if rest else "Unknown"
    ranked = sorted(candidates.items(), key=lambda kv: -kv[1])
    top = ranked[: min(5, len(ranked))]
    champs = [c for c, _ in top]
    weights = [w + 0.1 for _, w in top]
    return rng.choices(champs, weights=weights, k=1)[0]


def _draft_game(
    rng: random.Random, blue: _TeamGen, red: _TeamGen, locked: set[str]
) -> tuple[list[DraftAction], list[Player], list[Player], list[str]]:
    used: set[str] = set()
    actions: list[DraftAction] = []
    blue_roles = _role_order(rng, blue)
    red_roles = _role_order(rng, red)
    blue_idx = 0
    red_idx = 0
    blue_champs: dict[str, str] = {}
    red_champs: dict[str, str] = {}

    for seq, kind, side in DRAFT_ORDER:
        team = blue if side == "blue" else red
        opp = red if side == "blue" else blue
        if kind == "ban":
            champ = _choose_ban(rng, team, opp, used, locked)
        else:
            roles = blue_roles if side == "blue" else red_roles
            idx = blue_idx if side == "blue" else red_idx
            role = roles[idx]
            champ = _choose_pick(rng, team, role, used, locked)
            if side == "blue":
                blue_champs[role] = champ
                blue_idx += 1
            else:
                red_champs[role] = champ
                red_idx += 1
        used.add(champ)
        actions.append(DraftAction(seq=seq, kind=kind, team_id=team.team_id, champion=champ))

    blue_players = [
        Player(player_id=blue.players[r].player_id, name=blue.players[r].name, role=r, champion=blue_champs[r])
        for r in ROLES
    ]
    red_players = [
        Player(player_id=red.players[r].player_id, name=red.players[r].name, role=r, champion=red_champs[r])
        for r in ROLES
    ]
    picks = list(blue_champs.values()) + list(red_champs.values())
    return actions, blue_players, red_players, picks


def _decide_winner(rng: random.Random, blue: _TeamGen, red: _TeamGen, blue_players: list[Player], red_players: list[Player]) -> _TeamGen:
    def top3_count(team: _TeamGen, players: list[Player]) -> int:
        count = 0
        for p in players:
            top3 = [c for c, _ in team.players[p.role].pool[:3]]
            if p.champion in top3:
                count += 1
        return count

    bonus = 0.12
    blue_side_bonus = 0.12  # logit shift ~= +3% win probability near even odds
    logit = (
        (blue.strength - red.strength)
        + bonus * (top3_count(blue, blue_players) - top3_count(red, red_players))
        + blue_side_bonus
    )
    p_blue = 1.0 / (1.0 + math.exp(-logit))
    return blue if rng.random() < p_blue else red


def _macro_events(
    rng: random.Random, blue: _TeamGen, red: _TeamGen, blue_players: list[Player], red_players: list[Player], winner: _TeamGen
) -> list[MacroEvent]:
    macro: list[MacroEvent] = []
    blue_jg_id = next(p.player_id for p in blue_players if p.role == "jungle")
    red_jg_id = next(p.player_id for p in red_players if p.role == "jungle")
    blue_top = rng.random() < blue.players["jungle"].topside_bias
    red_top = rng.random() < red.players["jungle"].topside_bias

    if blue_top and not red_top:
        top_team, top_pid = blue.team_id, blue_jg_id
        bot_team, bot_pid = red.team_id, red_jg_id
    elif red_top and not blue_top:
        top_team, top_pid = red.team_id, red_jg_id
        bot_team, bot_pid = blue.team_id, blue_jg_id
    else:
        # Contested lane: both pick the same side first, resolve with a coin flip.
        if rng.random() < 0.5:
            top_team, top_pid = blue.team_id, blue_jg_id
        else:
            top_team, top_pid = red.team_id, red_jg_id
        if rng.random() < 0.5:
            bot_team, bot_pid = blue.team_id, blue_jg_id
        else:
            bot_team, bot_pid = red.team_id, red_jg_id

    macro.append(MacroEvent(t=round(rng.uniform(170, 260), 1), kind="scuttle_top", team_id=top_team, player_id=top_pid))
    macro.append(MacroEvent(t=round(rng.uniform(170, 260), 1), kind="scuttle_bot", team_id=bot_team, player_id=bot_pid))

    # Same event kinds as the GRID ingest (grid.py): "kill", "tower", "void_grub", "herald", "dragon".
    # The eventual winner gets a mild edge on early objectives, as in real games.
    def side(edge: float) -> tuple[_TeamGen, list[Player]]:
        win_blue = winner is blue
        p_blue = 0.5 + (edge if win_blue else -edge)
        return (blue, blue_players) if rng.random() < p_blue else (red, red_players)

    t = rng.uniform(90, 420)
    for _ in range(rng.randint(2, 6)):
        team, players = side(0.08)
        macro.append(MacroEvent(t=round(t, 1), kind="kill", team_id=team.team_id, player_id=rng.choice(players).player_id,
                                x=round(rng.uniform(0, 15000), 1), y=round(rng.uniform(0, 15000), 1)))
        t += rng.uniform(40, 200)

    for i in range(3):
        team, _ = side(0.1)
        macro.append(MacroEvent(t=round(rng.uniform(330, 560) + i * 15, 1), kind="void_grub", team_id=team.team_id,
                                player_id=team.players["jungle"].player_id, detail=f"voidGrub{i + 1}"))
    if rng.random() < 0.6:
        team, _ = side(0.1)
        macro.append(MacroEvent(t=round(rng.uniform(900, 1150), 1), kind="herald", team_id=team.team_id,
                                player_id=team.players["jungle"].player_id, detail="riftHerald"))

    for i in range(rng.randint(1, 3)):
        team, _ = side(0.1)
        dragon_type = rng.choice(["infernalDrake", "oceanDrake", "mountainDrake", "cloudDrake", "hextechDrake", "chemtechDrake"])
        macro.append(MacroEvent(t=round(rng.uniform(360, 700) + i * 330, 1), kind="dragon", team_id=team.team_id, detail=dragon_type))

    t = rng.uniform(660, 1000)
    for _ in range(rng.randint(1, 4)):
        team, players = side(0.15)
        other = "red" if team is blue else "blue"
        macro.append(MacroEvent(t=round(t, 1), kind="tower", team_id=team.team_id, player_id=rng.choice(players).player_id,
                                detail=f"{other}-turret-{rng.choice(['top', 'mid', 'bot'])}-1"))
        t += rng.uniform(60, 220)

    macro = [m for m in macro if m.t <= 20 * 60]
    macro.sort(key=lambda m: m.t)
    return macro


def _patch_for(date: datetime, start_date: datetime, patch_offset: int = 0) -> str:
    days = (date - start_date).days
    idx = min(5, max(0, days // 14)) + patch_offset
    return f"26.{idx + 1}"


def _play_series(
    rng: random.Random,
    home: _TeamGen,
    away: _TeamGen,
    best_of: int,
    series_id: str,
    stage: str,
    series_date: datetime,
    patch: str,
    event_name: str = EVENT_NAME,
) -> list[Game]:
    needed = best_of // 2 + 1
    wins = {home.team_id: 0, away.team_id: 0}
    locked: set[str] = set()
    games: list[Game] = []
    game_number = 1
    base = series_date.replace(hour=18, minute=0, second=0, microsecond=0)

    while True:
        blue, red = (home, away) if game_number % 2 == 1 else (away, home)
        draft, blue_players, red_players, picks = _draft_game(rng, blue, red, locked)
        locked |= set(picks)
        winner = _decide_winner(rng, blue, red, blue_players, red_players)
        macro = _macro_events(rng, blue, red, blue_players, red_players, winner)
        started_at = (base + timedelta(minutes=(game_number - 1) * 55)).strftime("%Y-%m-%dT%H:%M:%SZ")
        games.append(
            Game(
                series_id=series_id,
                game_id=f"{series_id}-g{game_number}",
                game_number=game_number,
                event=event_name,
                stage=stage,
                league=LEAGUE_NAME,
                started_at=started_at,
                patch=patch,
                blue_id=blue.team_id,
                blue_name=blue.name,
                red_id=red.team_id,
                red_name=red.name,
                winner_id=winner.team_id,
                draft=draft,
                blue_players=blue_players,
                red_players=red_players,
                macro=macro,
            )
        )
        wins[winner.team_id] += 1
        if wins[home.team_id] == needed or wins[away.team_id] == needed:
            break
        game_number += 1

    return games


def _series_winner(games: list[Game], id_a: str, id_b: str) -> str:
    wins = {id_a: 0, id_b: 0}
    for g in games:
        wins[g.winner_id] = wins.get(g.winner_id, 0) + 1
    return id_a if wins[id_a] > wins[id_b] else id_b


def _standings(teams: list[_TeamGen], series_games: list[list[Game]]) -> list[_TeamGen]:
    series_wins = {t.team_id: 0 for t in teams}
    game_wins = {t.team_id: 0 for t in teams}
    for games in series_games:
        tally: dict[str, int] = {}
        for g in games:
            tally[g.winner_id] = tally.get(g.winner_id, 0) + 1
            game_wins[g.winner_id] = game_wins.get(g.winner_id, 0) + 1
        winner_id = max(tally, key=lambda k: tally[k])
        series_wins[winner_id] = series_wins.get(winner_id, 0) + 1
    return sorted(teams, key=lambda t: (-series_wins[t.team_id], -game_wins[t.team_id], t.team_id))


def _play_split(
    rng: random.Random,
    teams: list[_TeamGen],
    team_by_id: dict[str, _TeamGen],
    start_date: datetime,
    series_no: int,
    patch_offset: int,
    event_name: str,
) -> tuple[list[Game], int]:
    """Play one double round robin + playoffs split, returning its games and
    the next free series number (so ids stay unique across splits)."""
    # Double round robin: every pair meets twice, home side alternates.
    pairs = [(i, j) for i in range(len(teams)) for j in range(i + 1, len(teams))]
    schedule = [(i, j) for i, j in pairs] + [(j, i) for i, j in pairs]
    n_reg = max(1, len(schedule))

    games: list[Game] = []
    series_games: list[list[Game]] = []
    for k, (hi, aj) in enumerate(schedule):
        home, away = teams[hi], teams[aj]
        day_offset = round(k * SEASON_SPAN_DAYS / n_reg)
        series_date = start_date + timedelta(days=day_offset)
        patch = _patch_for(series_date, start_date, patch_offset)
        series_id = f"series-{series_no:04d}"
        series_no += 1
        sgames = _play_series(rng, home, away, 3, series_id, "Groups", series_date, patch, event_name)
        games.extend(sgames)
        series_games.append(sgames)

    if len(teams) >= 4:
        order = _standings(teams, series_games)
        top4 = order[:4]
        playoff_date = start_date + timedelta(days=SEASON_SPAN_DAYS + 7)
        patch = _patch_for(playoff_date, start_date, patch_offset)

        semi1_id = f"series-{series_no:04d}"
        series_no += 1
        semi1 = _play_series(rng, top4[0], top4[3], 5, semi1_id, "Playoffs", playoff_date, patch, event_name)

        semi2_id = f"series-{series_no:04d}"
        series_no += 1
        semi2 = _play_series(rng, top4[1], top4[2], 5, semi2_id, "Playoffs", playoff_date, patch, event_name)

        games.extend(semi1)
        games.extend(semi2)

        w1 = _series_winner(semi1, top4[0].team_id, top4[3].team_id)
        w2 = _series_winner(semi2, top4[1].team_id, top4[2].team_id)
        final_date = playoff_date + timedelta(days=7)
        patch = _patch_for(final_date, start_date, patch_offset)
        final_id = f"series-{series_no:04d}"
        series_no += 1
        final_games = _play_series(
            rng, team_by_id[w1], team_by_id[w2], 5, final_id, "Playoffs", final_date, patch, event_name
        )
        games.extend(final_games)

    return games, series_no


def generate(seed: int = 7, n_teams: int = 8, start: str = "2026-01-10", splits: int = 1) -> list[Game]:
    """Generate a deterministic, fully fictional league in the ``Game`` shape.

    ``splits`` replays the double round robin + playoffs with the same teams
    and players for additional splits, each starting ``SPLIT_GAP_DAYS`` after
    the previous split's start date and advancing to a new patch sequence.
    The default (``splits=1``) behaves exactly as before.
    """
    rng = random.Random(seed)
    teams = _make_teams(rng, n_teams)
    team_by_id = {t.team_id: t for t in teams}
    start_date = datetime.strptime(start, "%Y-%m-%d").replace(tzinfo=timezone.utc)

    games: list[Game] = []
    series_no = 1
    for split_idx in range(max(1, splits)):
        split_start = start_date + timedelta(days=SPLIT_GAP_DAYS * split_idx)
        patch_offset = split_idx * 6
        event_name = EVENT_NAME if split_idx == 0 else f"Synthetic League - Split {split_idx + 1} 2026"
        split_games, series_no = _play_split(
            rng, teams, team_by_id, split_start, series_no, patch_offset, event_name
        )
        games.extend(split_games)

    return games


def write_bundle(path, games: list[Game]) -> None:
    """Write a plain (non-gzipped) JSON bundle, matching the shape used by the web app."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"version": 1, "source": "synthetic", "games": [g.to_json() for g in games]}, f)
