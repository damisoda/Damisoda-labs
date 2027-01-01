"""점수 모델 학습. 질문마다 정답 글 하나와 무작위 오답을 견주는 이진 교차 엔트로피."""
import argparse
import datetime
import json
import math
import random

from faq.model import FEATURES, MODEL_FILE, ROOT, features, score
from faq.search import rank

DEV_EVERY = 4  # 네 번째 질문마다 dev


def bce(s, y):
    return -(y * math.log(s + 1e-9) + (1 - y) * math.log(1 - s + 1e-9))


def sample_negatives(articles, answer, n, rng):
    return rng.sample([a for a in articles if a["id"] != answer], n)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--lr", type=float, default=0.5)
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--negatives", type=int, default=3)
    p.add_argument("--seed", type=int, default=0)
    args = p.parse_args()
    rng = random.Random(args.seed)

    articles = json.loads((ROOT / "data/articles.json").read_text(encoding="utf-8"))
    questions = [json.loads(line) for line in (ROOT / "data/questions.jsonl").read_text(encoding="utf-8").splitlines()]
    dev = questions[::DEV_EVERY]
    train = [q for q in questions if q not in dev]

    w, b = [0.0] * len(FEATURES), 0.0
    for epoch in range(args.epochs):
        rng.shuffle(train)
        for q in train:
            positive = next(a for a in articles if a["id"] == q["answer"])
            batch = [(positive, 1)] + [(a, 0) for a in sample_negatives(articles, q["answer"], args.negatives, rng)]
            for article, y in batch:
                x = features(q["q"], article)
                s = score(x, w, b)
                loss = bce(s, y)
                grad = s - y
                w = [wi - args.lr * grad * xi for wi, xi in zip(w, x)]
                b -= args.lr * grad

    hits = [rank(q["q"], articles, w, b)[0]["id"] == q["answer"] for q in dev]
    MODEL_FILE.write_text(json.dumps({"features": FEATURES, "w": w, "b": b}, indent=1) + "\n")
    record = {
        "finished_at": datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds"),
        "args": vars(args),
        "questions": {"train": len(train), "dev": len(dev)},
        "last_loss": round(loss, 4),
        "dev": {"hit@1": round(sum(hits) / len(hits), 4)},
    }
    (ROOT / "train_record.json").write_text(json.dumps(record, indent=1) + "\n")


if __name__ == "__main__":
    main()
