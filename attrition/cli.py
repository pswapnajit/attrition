"""Attrition command line.

    attrition build --data <stl-hackathon-2026-grid-starter>   index the GRID feeds into .attrition/ (local, git-ignored)
    attrition serve [--port 8765] [--demo]                    open the war room on http://127.0.0.1:<port>
    attrition demo [--out synthetic.json]                     write the fictional demo league

`serve` binds to 127.0.0.1 only: the GRID data is served to this machine and nowhere else.
"""

from __future__ import annotations

import argparse
import http.server
import sys
import time
import webbrowser
from functools import partial
from pathlib import Path

from . import cache
from .grid import DEFAULT_DATA_DIR

PKG_WEB = Path(__file__).parent / "web"


def _cmd_build(args: argparse.Namespace) -> int:
    data = Path(args.data)
    if not (data / "meta").exists():
        print(f"{data} does not look like the GRID starter repo (no meta/ folder).", file=sys.stderr)
        return 2
    t = time.time()
    last = [0.0]

    def progress(done: int, total: int) -> None:
        if time.time() - last[0] > 2 or done == total:
            print(f"  {done}/{total} series", flush=True)
            last[0] = time.time()

    n = cache.build(data, Path(args.cache), on_progress=progress)
    print(f"Indexed {n} games into {Path(args.cache) / cache.CACHE_FILE} in {time.time() - t:.0f}s")
    return 0


class _Handler(http.server.SimpleHTTPRequestHandler):
    cache_path: Path | None = None

    def do_GET(self) -> None:  # noqa: N802 (http.server naming)
        # Binding to 127.0.0.1 stops other machines; checking Host also stops DNS rebinding,
        # where a page from another site re-points its own hostname at this machine.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost", "[::1]"):
            self.send_error(403, "Forbidden host")
            return
        if self.path.split("?")[0] in ("/api/games", "/api/games/"):
            if self.cache_path is None or not self.cache_path.exists():
                self.send_error(404, "No local data (demo mode or no cache)")
                return
            body = self.cache_path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt: str, *a) -> None:  # quieter console
        if a and "/api/" in str(a[0]):
            sys.stderr.write("  " + fmt % a + "\n")


def _cmd_serve(args: argparse.Namespace) -> int:
    web = Path(args.web) if args.web else PKG_WEB
    if not (web / "index.html").exists():
        print(f"No built UI at {web}. Run `npm ci && npm run build` in web/ first.", file=sys.stderr)
        return 2
    cache_path = None if args.demo else Path(args.cache) / cache.CACHE_FILE
    if cache_path is not None and not cache_path.exists():
        print(f"No local data at {cache_path}; serving the synthetic demo. Run `attrition build --data ...` to use GRID data.")
        cache_path = None
    handler = type("Handler", (_Handler,), {"cache_path": cache_path})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), partial(handler, directory=str(web)))
    url = f"http://127.0.0.1:{args.port}/"
    print(f"Attrition war room on {url} ({'GRID data, local only' if cache_path else 'synthetic demo data'}). Ctrl+C to stop.")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def _cmd_demo(args: argparse.Namespace) -> int:
    from .synthetic import generate, write_bundle

    games = generate(seed=args.seed, splits=args.splits)
    write_bundle(args.out, games)
    print(f"Wrote {len(games)} fictional games to {args.out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="attrition", description="Fearless Draft war room.")
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="index the GRID feeds into the local cache")
    b.add_argument("--data", default=str(DEFAULT_DATA_DIR))
    b.add_argument("--cache", default=str(cache.CACHE_DIR))
    b.set_defaults(fn=_cmd_build)
    s = sub.add_parser("serve", help="run the war room locally")
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--cache", default=str(cache.CACHE_DIR))
    s.add_argument("--web", default=None, help="folder with the built UI (default: packaged copy)")
    s.add_argument("--demo", action="store_true", help="ignore local data and use the synthetic league")
    s.add_argument("--no-browser", action="store_true")
    s.set_defaults(fn=_cmd_serve)
    d = sub.add_parser("demo", help="write the synthetic demo league")
    d.add_argument("--out", default="synthetic.json")
    d.add_argument("--seed", type=int, default=7)
    d.add_argument("--splits", type=int, default=2)
    d.set_defaults(fn=_cmd_demo)
    args = p.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
