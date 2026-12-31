import os
import tempfile

os.environ["RESQX_DB"] = os.path.join(tempfile.mkdtemp(), "t.sqlite")
os.environ["NVIDIA_API_KEY"] = ""
from fastapi.testclient import TestClient  # noqa: E402

from app import graph, llm  # noqa: E402
from app.main import HITS, app  # noqa: E402
from app.retrieval import index  # noqa: E402

c = TestClient(app)
STATE = {"power": {"sub": False, "pumps": [False, True], "tower": True}, "agents": [{"id": "boat-1", "alive": False}], "events": [{"id": "E1", "t": 5, "text": "x"}],
         "tasks": [{"id": "task-001", "kind": "power_pump", "status": "open", "priority": 0.6, "agent": None}, {"id": "task-002", "kind": "rescue", "status": "active", "priority": 0.4, "agent": "boat-2"}]}
RUN = {"id": "run-1", "at": "2027-01-01T00:00:00Z", "scenario": "s", "label": "Normal", "agents": 10, "load": "low", "seed": 1, "policy": "Contract Net", "metrics": {"survival": 80.0, "completionRate": 60.0, "avgResponse": 100.0}, "agentMetrics": [], "failures": []}


def test_runs_persist_and_aggregate():
    assert c.post("/api/runs", json=RUN).status_code == 201
    assert c.post("/api/runs", json={**RUN, "id": "run-2", "metrics": {**RUN["metrics"], "survival": 90.0}}).status_code == 201
    assert len(c.get("/api/runs").json()) == 2
    assert c.get("/api/stats").json()[0]["survival"]["mean"] == 85


def test_bad_run_rejected():
    assert c.post("/api/runs", json={**RUN, "agents": 99}).status_code == 422


def test_retrieval_finds_right_passage():
    assert index().search("hospital generator fuel running out")[0]["section"] == "Hospital generator"
    assert index().search("who takes over if the commander is lost")[0]["section"] == "Commander loss"


def test_offline_advisor_is_labelled():
    HITS.clear()
    r = c.post("/api/advisor", json={"question": "What is the biggest risk?", "state": STATE}).json()
    assert r["valid"] and "fixed rules" in r["model"] and r["proposal"]["task"] == "task-001"


def test_guardrail_blocks_bad_proposals():
    ok = {"answer": "a", "evidence": ["E1"], "proposal": {"task": "task-001", "boost": 0.1, "why": "w"}}
    assert graph.check(ok, STATE) == ""
    assert "do not exist" in graph.check({**ok, "evidence": ["E9"]}, STATE)
    assert "not open" in graph.check({**ok, "proposal": {"task": "task-9", "boost": 0.1, "why": "w"}}, STATE)
    assert "boost" in graph.check({**ok, "proposal": {"task": "task-001", "boost": 0.9, "why": "w"}}, STATE)


def test_reflection_recovers_from_a_bad_reply(monkeypatch):
    replies = iter(['{"answer":"a","evidence":[],"proposal":{"task":"nope","boost":0.1,"why":"w"}}', '{"answer":"fixed","evidence":["E1"],"proposal":null}'])
    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "chat", lambda *a, **k: {"text": next(replies), "model": "m", "latency_ms": 1, "tokens": 1})
    r = graph.advise("q?", STATE)
    assert r["valid"] and r["answer"] == "fixed" and [t["node"] for t in r["trace"]].count("propose") == 2


def test_rate_limit():
    HITS.clear()
    codes = [c.post("/api/report", json={"state": {}}).status_code for _ in range(14)]
    assert codes[-1] == 429 and codes[0] == 200
    HITS.clear()


def test_runs_with_backup_crews_are_accepted():
    crews = [{"id": f"fire-{i}"} for i in range(20)]
    assert c.post("/api/runs", json={**RUN, "id": "run-3", "agentMetrics": crews}).status_code == 201


def test_every_recovery_job_has_a_role():
    from app.main import CAN
    for kind in ("rubble", "rebuild", "unit"):
        assert kind in CAN["engineer"] and kind in CAN["commander"]
