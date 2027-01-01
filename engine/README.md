# dlabs 공통 엔진

AI 프로젝트의 구조, 연산, 학습, 실행을 하나의 표현으로 적고, 원본 코드와 대조하고, 조회한다.
화면, 명령줄, HTTP, MCP 는 모두 `src/dlabs/query.py` 의 같은 여섯 기능을 부른다. 프로젝트 이름을 보고 갈라지는 코드는 없다.

```
선언 파일 (사람이나 에이전트가 쓴다) ─┐
저장소의 코드, 설정, 체크포인트 ──────┼─ dlabs build ─→ 한 판의 표현 (JSON) ─→ 여섯 조회 기능
프로젝트별 수집기 (선택) ─────────────┘
```

## 써 보기

```
pip install -e '.[mcp,dev]'
cd examples
dlabs build faq-search
dlabs import-run faq-search faq-search/forgot-password.json
dlabs query faq-search trace id=model:scorer view=training
dlabs serve                      # http://127.0.0.1:8791/api/<기능>
pytest ..                        # 테스트
```

`examples/faq-search` 는 지어낸 작은 시스템이다. 코드는 실제로 돌고, 모델 파일과 기록은 그 코드가 남긴 것이다.

## 파일

| 파일 | 누가 쓰나 | 어디에 두나 |
|---|---|---|
| `manifest.yaml` 선언 | 사람, 에이전트 | 그 프로젝트의 저장소 |
| `manifest.lock.json` 받아들인 근거의 지문 | `dlabs accept` | 선언 파일 옆 |
| `dlabs.yaml` 작업 공간 | 사람 | 자기 컴퓨터. 저장소에 올리지 않는다 |
| `.dlabs/` 만든 판과 실행 기록 | `dlabs build`, `import-run` | 자기 컴퓨터. 저장소에 올리지 않는다 |

비공개 프로젝트의 선언 파일, 수집기, 판, 실행 기록은 이 저장소에 넣지 않는다.

## 선언 파일

```yaml
sources:
  train: repo:faq/train.py
entities:
  operation:train:
    kind: pipeline
    name: 점수 모델 학습
    at: 'train :: def main('                    # 이 글자가 있는 자리가 근거다
    facts:
      lr: {read: 'train @ arg:--lr'}            # 값은 적지 않고 원본에서 읽는다
      reason: {unknown: not_recorded}           # 모르는 것은 모른다고 적는다
relations:
  - [uses, 'operation:train.loss', 'model:scorer', 'train :: s = score(x, w, b)', {role: model}]
```

- 개체 여섯 가지: component, operation, data, model, artifact, run
- 관계 열한 가지: contains, uses, precedes, consumes, produces, derived_from, loads, instance_of, used, generated, evaluates
- 읽는 자리: `키.키` (JSON, YAML, TOML, .pt, .safetensors), `arg:--lr`, `const:NAME`, `default:함수.인자`, `re:정규식`, `#rows`
- 주장이 여럿이면 모두 남기고, 조건(scope)이 겹치는데 값이 다르면 불일치로 보인다.
- 적지 않은 관계는 없는 관계가 아니다. 다 적었으면 `closed: ['out:precedes']` 처럼 선언한다.

## 확인은 서로 따로 적는다

| checks | 뜻 |
|---|---|
| reference | 근거 글자나 자리가 그 커밋에 있다. 설명이 맞다는 뜻은 아니다 |
| value | 적은 값이 원본의 값과 같다 |
| semantics | 누군가 뜻을 검토하고 받아들였다 (`--reviewed-by`) |
| observed | 그 실행에서 관측했다 |
| recomputed | 다시 계산해 같은 값을 얻었다 |

## 코드가 바뀐 뒤

```
dlabs drift <프로젝트>                       # 무엇을 다시 봐야 하나
(선언 파일을 고친다)
dlabs accept <프로젝트> <개체나 주장> --reviewed-by <이름>
dlabs check <프로젝트>                       # 남은 것이 있으면 1 로 끝난다. CI 나 커밋 훅에 쓴다
```

값을 대신 고치지 않는다. 바뀐 값은 `stale`, 근거 둘레의 코드가 바뀐 것은 `review_required`,
부르는 함수만 바뀐 것은 `calls_changed_code` 로 따로 알린다.

알려진 한계
- 근거 글자가 있는 파일이 바뀌지 않으면 뜻이 바뀌어도 알 수 없다. `watch` 에 적은 파일의 새 코드는 목록으로만 알린다.
- 함수 사이의 부름은 Python 에서 이름으로만 어림한다.
- 근거 대조는 글자와 값이 있는지만 본다. 설명이 맞는지는 검토가 필요하다.

## MCP

```
dlabs --workspace /경로/dlabs.yaml mcp
```

`system_overview`, `find`, `get_entity`, `trace`, `get_run`, `compare` 여섯 개이고 모두 읽기 전용이다.

## 기본값과 실제로 쓴 값

코드의 인자에서 읽은 값(`train @ arg:--lr`)에는 `code_default` 표시가 붙습니다. 학습 실행을 조회하면 `settings` 가 기본값과 다른 값, 그 실행에 적혀 있지 않은 값을 따로 알려 줍니다. 적혀 있지 않은 설정을 기본값으로 썼다고 읽으면 안 됩니다.
