"""Local, git-ignored cache of the games extracted from the GRID feeds.

The cache lives in ``.attrition/`` (ignored by git) so derived data never ends up
in the repository, as the data licence requires.
"""

from __future__ import annotations

import gzip
import json
import os
from pathlib import Path

from .grid import Game, iter_games

CACHE_DIR = Path(os.environ.get("ATTRITION_CACHE", ".attrition"))
CACHE_FILE = "games.json.gz"


def build(data_dir: Path, cache_dir: Path = CACHE_DIR, on_progress=None) -> int:
    cache_dir.mkdir(parents=True, exist_ok=True)
    games = [g.to_json() for g in iter_games(data_dir, on_progress=on_progress)]
    with gzip.open(cache_dir / CACHE_FILE, "wt", encoding="utf-8") as f:
        json.dump({"version": 1, "source": "grid", "games": games}, f)
    return len(games)


def load(cache_dir: Path = CACHE_DIR) -> list[Game]:
    path = cache_dir / CACHE_FILE
    if not path.exists():
        raise FileNotFoundError(f"No cache at {path}. Run `attrition build --data <path to stl-hackathon-2026-grid-starter>` first.")
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return [Game.from_json(d) for d in json.load(f)["games"]]
