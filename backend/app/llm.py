"""NVIDIA NIM chat client with a fallback model. The key stays on the server."""
from __future__ import annotations
import json
import os
import re
import time

import httpx

URL = "https://integrate.api.nvidia.com/v1/chat/completions"


class LLMError(RuntimeError):
    pass


def available() -> bool:
    return bool(os.getenv("NVIDIA_API_KEY"))


def models() -> list[str]:
    return [os.getenv("NVIDIA_MODEL") or "nvidia/nemotron-3.5-super-vl-120b-a12b", os.getenv("NVIDIA_FALLBACK_MODEL") or "nvidia/nemotron-3.5-lightning-30b-a3b"]


def chat(system: str, user: str, max_tokens: int = 700) -> dict:
    if not available():
        raise LLMError("No NVIDIA key configured")
    last = "unknown error"
    for model in models():
        t = time.perf_counter()
        try:
            r = httpx.post(URL, timeout=28, headers={"Authorization": f"Bearer {os.environ['NVIDIA_API_KEY']}"}, json={
                "model": model, "temperature": 0.2, "max_tokens": max_tokens, "chat_template_kwargs": {"enable_thinking": False},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
            if r.status_code == 200:
                d = r.json()
                text = d["choices"][0]["message"].get("content") or ""
                if text.strip():
                    return {"text": re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip(), "model": model.split("/")[-1], "latency_ms": round((time.perf_counter() - t) * 1000), "tokens": d.get("usage", {}).get("total_tokens", 0)}
                last = "empty reply"
            else:
                last = f"HTTP {r.status_code}"
        except httpx.HTTPError as e:
            last = type(e).__name__
    raise LLMError(f"NVIDIA models did not answer ({last})")


def as_json(text: str) -> dict:
    m = re.search(r"\{.*\}", text, flags=re.S)
    if not m:
        raise ValueError("reply was not JSON")
    v = json.loads(m.group(0))
    if not isinstance(v, dict):
        raise ValueError("reply was not a JSON object")
    return v
