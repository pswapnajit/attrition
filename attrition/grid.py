"""Read the official GRID League of Legends data (Sky's The Limit 2026 starter repo).

Everything here streams the compressed feeds line by line and keeps only what
Attrition needs: the 20-step draft of every game and a handful of early-game
macro events. Nothing read from the data repository is ever written inside the
project tree except to the git-ignored cache directory (see ``cache.py``).
"""

from __future__ import annotations

import csv
import json
import os
from dataclasses import dataclass, field, asdict
from datetime import datetime
from pathlib import Path
from typing import Iterator

ROLES = ("top", "jungle", "mid", "bot", "support")

DEFAULT_DATA_DIR = Path(os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter"))

# Only lines that contain one of these markers are JSON-decoded; this keeps a
# full ingest of ~750 series to roughly half a minute.
_MARKERS = (
    '"team-banned-character"',
    '"team-picked-character"',
    '"game-started-gameClock"',
    '"player-killed-player"',
    '"player-killed-BTierNPC"',
    '"player-killed-ATierNPC"',
    '"player-killed-STierNPC"',
    '"player-destroyed-tower"',
)

# Objectives we keep as macro context, keyed by NPC id prefix.
_OBJECTIVES = {
    "riftScuttlerTop": "scuttle_top",
    "riftScuttlerBot": "scuttle_bot",
    "voidGrub": "void_grub",
    "riftHerald": "herald",
    "dragon": "dragon",
    "baron": "baron",
    "atakhan": "atakhan",
}

EARLY_WINDOW_S = 20 * 60  # macro context only looks at the first 20 minutes


@dataclass
class DraftAction:
    seq: int
    kind: str  # "ban" | "pick"
    team_id: str
    champion: str


@dataclass
class Player:
    player_id: str
    name: str
    role: str
    champion: str


@dataclass
class MacroEvent:
    t: float  # seconds after the game clock started
    kind: str  # first_blood | scuttle_top | scuttle_bot | void_grub | herald | dragon | baron | atakhan | tower
    team_id: str
    player_id: str = ""
    detail: str = ""
    x: float | None = None
    y: float | None = None


@dataclass
class Game:
    series_id: str
    game_id: str
    game_number: int
    event: str
    stage: str
    league: str
    started_at: str
    patch: str
    blue_id: str
    blue_name: str
    red_id: str
    red_name: str
    winner_id: str
    draft: list[DraftAction] = field(default_factory=list)
    blue_players: list[Player] = field(default_factory=list)
    red_players: list[Player] = field(default_factory=list)
    macro: list[MacroEvent] = field(default_factory=list)

    def to_json(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_json(d: dict) -> "Game":
        g = Game(**{k: v for k, v in d.items() if k not in ("draft", "blue_players", "red_players", "macro")})
        g.draft = [DraftAction(**a) for a in d.get("draft", [])]
        g.blue_players = [Player(**p) for p in d.get("blue_players", [])]
        g.red_players = [Player(**p) for p in d.get("red_players", [])]
        g.macro = [MacroEvent(**m) for m in d.get("macro", [])]
        return g


def _open_zst(path: Path):
    try:  # Python 3.14+
        from compression import zstd  # type: ignore

        return zstd.open(path, "rt", encoding="utf-8")
    except ImportError:
        import zstandard

        return zstandard.open(path, "rt", encoding="utf-8")


def _ts(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def league_of(event: str) -> str:
    head = event.split(" - ")[0]
    return head.replace("Cross-Conference", "").strip()


def read_meta(data_dir: Path) -> tuple[dict, dict, dict]:
    """Return (series by id, valid game rows by game id, rosters by game id)."""
    series = {r["series_id"]: r for r in csv.DictReader(open(data_dir / "lol" / "series.csv", encoding="utf-8"))}
    games: dict[str, dict] = {}
    for r in csv.DictReader(open(data_dir / "meta" / "games.csv", encoding="utf-8")):
        if r["title"] != "lol" or r["session_valid"] != "True" or r["finished"] != "True":
            continue
        games[r["game_id"]] = r
    rosters: dict[str, dict[str, list[dict]]] = {}
    for r in csv.DictReader(open(data_dir / "meta" / "rosters.csv", encoding="utf-8")):
        if r["title"] != "lol" or r["participation_status"] != "active":
            continue
        rosters.setdefault(r["game_id"], {}).setdefault(r["team_id"], []).append(r)
    return series, games, rosters


def _players(rows: list[dict]) -> list[Player]:
    # The roster table lists each team in role order: top, jungle, mid, bot, support.
    return [
        Player(player_id=r["player_id"], name=r["player_name"].strip(), role=ROLES[i] if i < 5 else f"sub{i}", champion=r["character_name"])
        for i, r in enumerate(rows)
    ]


def _scan_feed(path: Path) -> tuple[dict[str, dict[str, DraftAction]], dict[str, float], dict[str, list[MacroEvent]]]:
    drafts: dict[str, dict[str, DraftAction]] = {}
    clock0: dict[str, float] = {}
    raw_macro: dict[str, list[tuple[float, MacroEvent]]] = {}
    with _open_zst(path) as f:
        for line in f:
            if not any(m in line for m in _MARKERS):
                continue
            env = json.loads(line)
            at = _ts(env["occurredAt"])
            for ev in env["events"]:
                t = ev["type"]
                delta_games = (ev.get("seriesStateDelta") or {}).get("games") or []
                gid = delta_games[0]["id"] if delta_games else None
                if t in ("team-banned-character", "team-picked-character"):
                    for g in delta_games:
                        for a in g.get("draftActions") or []:
                            drafter = (a.get("drafter") or {}).get("id")
                            champ = (a.get("draftable") or {}).get("name")
                            if not drafter or not champ or a.get("sequenceNumber") is None:
                                continue
                            drafts.setdefault(g["id"], {})[a["id"]] = DraftAction(
                                seq=int(a["sequenceNumber"]), kind=a.get("type", ""), team_id=str(drafter), champion=champ
                            )
                    continue
                if gid is None:
                    continue
                if t == "game-started-gameClock":
                    clock0.setdefault(gid, at)
                    continue
                actor = ev.get("actor") or {}
                st = (actor.get("state") or {})
                team = str(st.get("teamId", ""))
                pos = ((st.get("game") or {}).get("position")) or {}
                x, y = pos.get("x"), pos.get("y")
                if t == "player-killed-player":
                    raw_macro.setdefault(gid, []).append((at, MacroEvent(0, "kill", team, str(actor.get("id", "")), str((ev.get("target") or {}).get("id", "")), x, y)))
                elif t == "player-destroyed-tower":
                    raw_macro.setdefault(gid, []).append((at, MacroEvent(0, "tower", team, str(actor.get("id", "")), str((ev.get("target") or {}).get("id", "")), x, y)))
                elif t.startswith("player-killed-") and t.endswith("NPC"):
                    npc = str((ev.get("target") or {}).get("id", ""))
                    kind = next((v for k, v in _OBJECTIVES.items() if npc.startswith(k)), None)
                    if kind is None and (npc.endswith("Drake") or npc == "elderDragon"):
                        kind = "dragon"  # detail keeps the element, e.g. "mountainDrake"
                    if npc.startswith("voracious"):
                        kind = "atakhan"
                    if kind:
                        raw_macro.setdefault(gid, []).append((at, MacroEvent(0, kind, team, str(actor.get("id", "")), npc, x, y)))
    macro: dict[str, list[MacroEvent]] = {}
    for gid, items in raw_macro.items():
        t0 = clock0.get(gid)
        if t0 is None:
            continue
        out = []
        for at, m in sorted(items, key=lambda p: p[0]):
            m.t = round(at - t0, 1)
            if 0 <= m.t <= EARLY_WINDOW_S:
                out.append(m)
        macro[gid] = out
    return drafts, clock0, macro


def iter_games(data_dir: Path = DEFAULT_DATA_DIR, on_progress=None) -> Iterator[Game]:
    """Yield every valid, finished game with its full draft, rosters and early macro events."""
    data_dir = Path(data_dir)
    series, games, rosters = read_meta(data_dir)
    by_series: dict[str, list[dict]] = {}
    for g in games.values():
        by_series.setdefault(g["series_id"], []).append(g)
    ids = [sid for sid in series if sid in by_series]
    for i, sid in enumerate(ids):
        s = series[sid]
        path = data_dir / s["file"]
        if not path.exists():
            continue
        drafts, _, macro = _scan_feed(path)
        for row in sorted(by_series[sid], key=lambda r: int(r["game_number"] or 0)):
            gid = row["game_id"]
            actions = sorted(drafts.get(gid, {}).values(), key=lambda a: a.seq)
            if len(actions) < 20:
                continue  # incomplete or remade draft: not usable for draft analysis
            blue, red = ("team1", "team2") if row["team1_side"] == "blue" else ("team2", "team1")
            ros = rosters.get(gid, {})
            yield Game(
                series_id=sid,
                game_id=gid,
                game_number=int(row["game_number"]),
                event=s["event"],
                stage=s["stage"],
                league=league_of(s["event"]),
                started_at=row["started_at"],
                patch=row["patch"],
                blue_id=row[f"{blue}_id"],
                blue_name=row[f"{blue}_name"],
                red_id=row[f"{red}_id"],
                red_name=row[f"{red}_name"],
                winner_id=row["winner_team_id"],
                draft=actions,
                blue_players=_players(ros.get(row[f"{blue}_id"], [])),
                red_players=_players(ros.get(row[f"{red}_id"], [])),
                macro=macro.get(gid, []),
            )
        if on_progress:
            on_progress(i + 1, len(ids))
