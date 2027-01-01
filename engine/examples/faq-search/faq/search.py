"""질문 하나를 받아 도움말 글을 고른다. --record 를 주면 단계마다 남긴다."""
import argparse
import json
import time

from faq.model import CONFIG, ROOT, encode, features, load, score


def retrieve(question, articles):
    """벡터가 가까운 글을 top_k 개 고른다."""
    q = encode(question)
    rows = [(sum(x * y for x, y in zip(q, encode(a["title"] + a["body"]))), a) for a in articles]
    rows.sort(key=lambda r: -r[0])
    return rows[: CONFIG["search"]["top_k"]]


def rank(question, articles, w, b):
    rows = [{"id": a["id"], "score": score(features(question, a), w, b)} for a in articles]
    return sorted(rows, key=lambda r: -r["score"])


def decide(ranked):
    """점수가 낮으면 답하지 않고 사람에게 넘긴다."""
    return [r for r in ranked if r["score"] >= CONFIG["search"]["answer_threshold"]]


def search(question, articles, record=None):
    w, b = load()
    steps = []

    def step(name, call):
        t0 = time.perf_counter()
        out = call()
        steps.append({"node": name, "ms": round((time.perf_counter() - t0) * 1000, 3), "out": out})
        return out

    found = step("retrieve", lambda: [{"id": a["id"], "score": s} for s, a in retrieve(question, articles)])
    chosen = [a for f in found for a in articles if a["id"] == f["id"]]
    ranked = step("rank", lambda: rank(question, chosen, w, b))
    answers = step("decide", lambda: decide(ranked))
    if record is not None:
        record.update(question=question, steps=steps)
    return answers or None


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("question")
    p.add_argument("--record")
    args = p.parse_args()
    articles = json.loads((ROOT / "data/articles.json").read_text(encoding="utf-8"))
    record = {}
    print(search(args.question, articles, record))
    if args.record:
        (ROOT / args.record).write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
