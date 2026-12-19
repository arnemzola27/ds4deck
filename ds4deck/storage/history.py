import contextlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path.home() / ".local" / "share" / "ds4deck" / "history.db"


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            mac TEXT NOT NULL,
            name TEXT NOT NULL,
            family TEXT NOT NULL,
            transport TEXT NOT NULL,
            fw TEXT NOT NULL,
            genuine INTEGER NOT NULL,
            kind TEXT NOT NULL,
            verdict TEXT NOT NULL,
            summary_json TEXT NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def save_report(
    mac: str,
    name: str,
    family: str,
    transport: str,
    fw: str,
    genuine: bool,
    kind: str,
    verdict: str,
    payload: dict,
) -> int:
    ts = datetime.now(timezone.utc).isoformat()
    with contextlib.closing(_connect()) as conn:
        with conn:
            cur = conn.execute(
                """
                INSERT INTO reports (created_at, mac, name, family, transport, fw, genuine, kind, verdict, summary_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (ts, mac, name, family, transport, fw, 1 if genuine else 0, kind, verdict, json.dumps(payload)),
            )
            return int(cur.lastrowid)


def list_reports(mac: str | None = None, limit: int = 50) -> list[dict]:
    lim = max(1, min(200, int(limit)))
    with contextlib.closing(_connect()) as conn:
        if mac:
            rows = conn.execute(
                "SELECT * FROM reports WHERE mac = ? ORDER BY id DESC LIMIT ?",
                (mac, lim),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM reports ORDER BY id DESC LIMIT ?",
                (lim,),
            ).fetchall()
    out = []
    for r in rows:
        out.append({
            "id": r["id"],
            "createdAt": r["created_at"],
            "mac": r["mac"],
            "name": r["name"],
            "family": r["family"],
            "transport": r["transport"],
            "fw": r["fw"],
            "genuine": bool(r["genuine"]),
            "kind": r["kind"],
            "verdict": r["verdict"],
            "summary": json.loads(r["summary_json"]),
        })
    return out
