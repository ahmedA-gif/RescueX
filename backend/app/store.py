"""Run history in SQLite. On Vercel the file lives in /tmp, so it is a cache there; browsers keep their own copy."""
from __future__ import annotations
import json
import os
import sqlite3
import statistics
from contextlib import closing
from pathlib import Path

PATH = Path(os.getenv("RESQX_DB") or ("/tmp/resqx.sqlite" if os.getenv("VERCEL") else Path(__file__).parents[1] / "resqx.sqlite"))


def db() -> sqlite3.Connection:
    c = sqlite3.connect(PATH, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("""CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, at TEXT, scenario TEXT, label TEXT, agents INT, load TEXT, seed INT, policy TEXT,
        survival REAL, completion REAL, response REAL, metrics TEXT, agent_metrics TEXT, failures TEXT)""")
    return c


def save(r: dict) -> None:
    m = r["metrics"]
    with closing(db()) as c, c:
        c.execute("INSERT OR REPLACE INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (r["id"], r["at"], r["scenario"], r["label"], r["agents"], r["load"], r["seed"], r["policy"],
                  m.get("survival"), m.get("completionRate"), m.get("avgResponse"), json.dumps(m), json.dumps(r["agentMetrics"]), json.dumps(r["failures"])))
        c.execute("DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY at DESC LIMIT 2000)")


def runs(limit: int = 100) -> list[dict]:
    with closing(db()) as c:
        rows = c.execute("SELECT * FROM runs ORDER BY at DESC LIMIT ?", (limit,)).fetchall()
    return [{**{k: r[k] for k in ("id", "at", "scenario", "label", "agents", "load", "seed", "policy")}, "metrics": json.loads(r["metrics"]), "agentMetrics": json.loads(r["agent_metrics"]), "failures": json.loads(r["failures"])} for r in rows]


def stats() -> list[dict]:
    with closing(db()) as c:
        rows = c.execute("SELECT agents, load, policy, survival, completion, response FROM runs").fetchall()
    groups: dict[tuple, list] = {}
    for r in rows:
        groups.setdefault((r["agents"], r["load"], r["policy"]), []).append(r)
    f = lambda v: {"mean": round(statistics.fmean(v), 2), "sd": round(statistics.stdev(v), 2) if len(v) > 1 else 0}
    return [{"agents": k[0], "load": k[1], "policy": k[2], "n": len(g), **{q: f([x[q] for x in g]) for q in ("survival", "completion", "response")}} for k, g in groups.items()]
