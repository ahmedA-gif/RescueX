"""Small vector index: TF-IDF vectors with cosine similarity over headed sections of the knowledge base."""
from __future__ import annotations
import math
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

STOP = set("a an and are as at be by for from has have how if in into is it its many of on or that the their them then they this to was what when which who why will with".split())


def tokens(text: str) -> list[str]:
    out = []
    for w in re.findall(r"[a-z]{2,}", text.lower()):
        if w in STOP:
            continue
        for end in ("ing", "ies", "es", "s", "ed"):
            if w.endswith(end) and len(w) - len(end) >= 3:
                w = w[: -len(end)] + ("y" if end == "ies" else "")
                break
        out.append(w)
    return out


class Index:
    def __init__(self, folder: Path):
        self.docs = []
        for f in sorted(folder.glob("*.md")):
            title, *sections = re.split(r"^## ", f.read_text(), flags=re.M)
            name = title.splitlines()[0].lstrip("# ").strip()
            for s in sections:
                head, _, body = s.partition("\n")
                self.docs.append({"title": name, "section": head.strip(), "text": " ".join(body.split()), "source": f.name})
        counts = [Counter(tokens(f"{d['section']} {d['section']} {d['text']}")) for d in self.docs]
        n = len(counts)
        df = Counter(w for c in counts for w in c)
        self.idf = {w: math.log((1 + n) / (1 + k)) + 1 for w, k in df.items()}
        self.vec = [self._norm(c) for c in counts]

    def _norm(self, c: Counter) -> dict[str, float]:
        v = {w: (1 + math.log(k)) * self.idf[w] for w, k in c.items() if w in self.idf}
        length = math.sqrt(sum(x * x for x in v.values())) or 1
        return {w: x / length for w, x in v.items()}

    def search(self, query: str, k: int = 3) -> list[dict]:
        q = self._norm(Counter(tokens(query)))
        scored = [(sum(x * v.get(w, 0) for w, x in q.items()), d) for v, d in zip(self.vec, self.docs)]
        scored.sort(key=lambda s: -s[0])
        return [{**d, "score": round(s, 3)} for s, d in scored[:k] if s > 0.02]


@lru_cache
def index() -> Index:
    return Index(Path(__file__).parent / "knowledge")
