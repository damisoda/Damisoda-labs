"""글자 두 개씩을 해시해 벡터로 만들고, 특징 세 개를 선형 모델로 합쳐 점수를 낸다."""
import json
import math
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
FEATURES = ("cosine", "title_overlap", "body_overlap")
MODEL_FILE = ROOT / "model.json"


def ngrams(text):
    n = CONFIG["encoder"]["ngram"]
    text = "".join(text.split())
    return [text[i : i + n] for i in range(len(text) - n + 1)]


def encode(text):
    """글 하나를 길이 1 인 벡터로. 배우는 값이 없다."""
    v = [0.0] * CONFIG["encoder"]["dim"]
    for gram in ngrams(text):
        v[zlib.crc32(gram.encode()) % len(v)] += 1.0
    size = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / size for x in v]


def features(question, article):
    grams = set(ngrams(question))
    share = lambda text: len(grams & set(ngrams(text))) / (len(grams) or 1)
    cosine = sum(a * b for a, b in zip(encode(question), encode(article["title"] + article["body"])))
    return [cosine, share(article["title"]), share(article["body"])]


def score(x, w, b):
    z = sum(xi * wi for xi, wi in zip(x, w)) + b
    return 1.0 / (1.0 + math.exp(-z))


def load():
    saved = json.loads(MODEL_FILE.read_text(encoding="utf-8"))
    return saved["w"], saved["b"]
