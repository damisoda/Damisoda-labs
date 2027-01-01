# 도움말 검색 (지어낸 예시)

공통 표현을 시험하려고 만든 작은 시스템이다. 글과 질문은 지어냈지만 코드는 실제로 돌고,
`model.json`, `train_record.json`, `forgot-password.json` 은 아래 명령이 실제로 남긴 것이다.

```
python -m faq.train
python -m faq.search "비밀번호를 잊어버렸어요" --record forgot-password.json
```

- 벡터가 가까운 글 10개를 고른 뒤 점수 모델로 다시 줄 세운다.
- 점수가 0.5 보다 낮으면 답하지 않고 사람에게 넘긴다.

`system-model/manifest.yaml` 이 이 시스템을 적은 선언 파일이다.
첫 항목의 10개는 일부러 설정 값(5개)과 다르게 적어 두었다. 도구가 불일치로 보여 줘야 한다.
