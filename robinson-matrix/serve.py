"""Serve web/ locally with caching disabled, so edits and re-exported
matrices.json always show up on a normal reload.

Usage:
    python serve.py [port]
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    web = Path(__file__).parent / "web"
    handler = partial(NoCacheHandler, directory=str(web))
    print(f"Serving {web} at http://localhost:{port}")
    ThreadingHTTPServer(("", port), handler).serve_forever()


if __name__ == "__main__":
    main()
