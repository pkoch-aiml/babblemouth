"""Babblemouth: a local word helper for Towers of Babble. Run: python server.py"""

import argparse
import json
import re
import sqlite3
import threading
import webbrowser
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FILES = {
    "/": (ROOT / "static/index.html", "text/html"),
    "/app.js": (ROOT / "static/app.js", "text/javascript"),
    "/style.css": (ROOT / "static/style.css", "text/css"),
    "/words.txt": (ROOT / "data/words.txt", "text/plain"),
}
STATUSES = ("seen", "learned", "mastered")  # "unknown" means there is no entry
KINDS = ("tower", "harvester", "modifier", "curse")
RESOURCES = ("wood", "ore", "crystal")
WORD_PATH = re.compile(r"/api/(entries|rejected)/([a-z]{3,15})")

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries (
    word      TEXT PRIMARY KEY,
    status    TEXT NOT NULL,
    kind      TEXT NOT NULL,
    resources TEXT NOT NULL,  -- JSON list
    stats     TEXT NOT NULL,  -- JSON list of [name, value], without mastery boost
    notes     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rejected (word TEXT PRIMARY KEY);  -- not accepted by the game
"""


def clean_entry(data):
    """Validate an entry from the client. Raises ValueError if it is malformed."""
    if not isinstance(data, dict):
        raise ValueError("entry must be an object")
    if data.get("status") not in STATUSES:
        raise ValueError("invalid status")
    if data.get("kind") not in KINDS:
        raise ValueError("invalid kind")
    resources = data.get("resources", [])
    if not isinstance(resources, list) or any(r not in RESOURCES for r in resources):
        raise ValueError("invalid resources")
    stats = data.get("stats", [])
    if not isinstance(stats, list) or not all(
        isinstance(s, list) and len(s) == 2 and all(isinstance(x, str) for x in s)
        for s in stats
    ):
        raise ValueError("invalid stats")
    notes = data.get("notes", "")
    if not isinstance(notes, str):
        raise ValueError("invalid notes")
    return data["status"], data["kind"], json.dumps(resources), json.dumps(stats), notes


class Handler(BaseHTTPRequestHandler):
    db_path = None

    def connect(self):
        return closing(sqlite3.connect(self.db_path))

    def reply(self, code, body=b"", content_type="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def error(self, code, message):
        self.reply(code, json.dumps({"error": message}).encode())

    def do_GET(self):
        if self.path == "/api/entries":
            with self.connect() as db:
                rows = db.execute(
                    "SELECT word, status, kind, resources, stats, notes FROM entries"
                ).fetchall()
            entries = {
                word: {
                    "status": status,
                    "kind": kind,
                    "resources": json.loads(resources),
                    "stats": json.loads(stats),
                    "notes": notes,
                }
                for word, status, kind, resources, stats, notes in rows
            }
            self.reply(200, json.dumps(entries).encode())
        elif self.path == "/api/rejected":
            with self.connect() as db:
                words = [word for (word,) in db.execute("SELECT word FROM rejected")]
            self.reply(200, json.dumps(words).encode())
        elif self.path in FILES:
            path, content_type = FILES[self.path]
            self.reply(200, path.read_bytes(), content_type)
        else:
            self.error(404, "not found")

    def do_PUT(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        match = WORD_PATH.fullmatch(self.path)
        if not match:
            return self.error(404, "words must be 3 to 15 letters")
        table, word = match.groups()
        if table == "rejected":
            with self.connect() as db, db:
                db.execute("INSERT OR IGNORE INTO rejected VALUES (?)", (word,))
            return self.reply(204)
        try:
            values = clean_entry(json.loads(body))
        except ValueError as exc:
            return self.error(400, str(exc))
        with self.connect() as db, db:
            db.execute(
                "INSERT OR REPLACE INTO entries VALUES (?, ?, ?, ?, ?, ?)",
                (word, *values),
            )
        self.reply(204)

    def do_DELETE(self):
        match = WORD_PATH.fullmatch(self.path)
        if not match:
            return self.error(404, "not found")
        table, word = match.groups()  # the pattern allows only the two table names
        with self.connect() as db, db:
            db.execute(f"DELETE FROM {table} WHERE word = ?", (word,))
        self.reply(204)

    def log_message(self, *args):
        pass


def make_server(port, db_path):
    with closing(sqlite3.connect(db_path)) as db, db:
        db.executescript(SCHEMA)
    handler = type("BoundHandler", (Handler,), {"db_path": str(db_path)})
    return ThreadingHTTPServer(("127.0.0.1", port), handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--db", type=Path, default=ROOT / "data/dictionary.db")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    server = make_server(args.port, args.db)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"Babblemouth is running at {url} (Ctrl+C to stop)", flush=True)
    if not args.no_browser:
        threading.Timer(0.3, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
