import type { Json, Status } from './types'

export const STATUS: Record<Status, string> = { running: '실행 중', done: '완료', partial: '일부 실패', error: '실패', unreadable: '읽을 수 없음' }
export const KINDS = { model: '모델 판단', data: '데이터 처리', verify: '근거 확인', output: '결과' } as const

/** 기록의 이름을 화면의 말로. 없는 이름은 그대로 보여 준다. */
const WORDS: Record<string, string> = {
  query: '질문', limit: '편수', overrides: '고친 조건', topic: '주제', search_text: '검색 문장', lexical_terms: '키워드', must_not: '제외어',
  targets: '비교 대상', extra_terms: '더한 용어', extra_channels: '추가 검색', channel: '검색 방법', papers: '논문', order: '순위', checks: '확인할 조건',
  unjudged: '읽지 않은 논문', notices: '알림', seed: '기준 논문', references: '선행 논문', cited_by: '후속 논문', neighbors: '비슷한 논문', n: '논문 수',
  then_ranked: '모자라면 순위에서 더 봄', language: '언어', primary_intent: '의도', secondary_intents: '다른 의도', confidence: '확신', pattern: '검색 방식',
  template: '화면 틀', filters: '조건', filter_mode: '조건 적용', facets: '나누는 축', relevance_criteria: '판정 기준', term_map: '용어 대응',
  intent_scores: '의도 점수', slots: '조건 조각', steps: '계획 단계', unsupported_constraints: '처리 못 하는 조건', allow_empty_result: '빈 결과 허용',
  query_text: '질문', plan_version: '계획 형식', fallback: '대안', dense_text: '의미 검색 문장', conditions: '조건', claims: '주장', survey_query: '서베이 검색',
  n_dense: '의미 검색', n_fts: '키워드 검색', match: '키워드 검색식', topic_terms: '주제 용어', topic_phrases: '주제 구', prf_terms: '확장 용어',
  prf_phrases: '확장 구', kept: '통과', surveys: '서베이', headline: '제목', groups: '묶음', shown: '보여준 논문', total: '전체 수', final: '최종 순서',
  k: '최대 편수', k_dense: '의미 검색 편수', k_full: '전체 질문 검색 편수', k_fts: '키워드 검색 편수', year_from: '시작 연도', year_to: '끝 연도',
  only_authors: '저자로 좁힘', expand: '용어 확장', require_abstract: '초록 필요', min_abstract_chars: '초록 최소 글자', n_out: '고르는 편수',
  topic_floor: '주제 유사도 하한', timeline_pool: '연도별 후보', yes: '충족 기준', no: '미확인 기준', max_candidates: '최대 편수', n_each: '목록별 편수',
  n_similar: '비슷한 논문 편수', n_neighbors: '이웃 편수', sentence_hits: '저장해 둔 문장 사용', sentence_misses: '새로 읽은 논문',
  years: '연도', venues: '학회', authors: '저자', survey_only: '서베이만', time_mode: '시기', with_evidence: '근거 있음', checked: '확인한 조건',
  paper: '논문', rank: '순위', score: '점수', raw: '원점수', reason: '이유', found_by: '찾은 방법', sim_topic: '주제 유사도', sim_query: '질문 유사도',
  sim_rank: '유사도 순위', dense_rank: '의미 순위', bm25: '키워드 점수', bm25_rank: '키워드 순위', sim: '유사도', relevance: '등급', criteria_met: '충족도',
  branch: '갈래', seed_sim: '기준 논문 유사도', embedder: '문장 임베딩', understanding: '질문 이해', ranker: '순위 모델', facet_judge: '조건 판정',
  glossary: '용어집', term_stats: '용어 통계', topic_evidence: '주제 근거', condition: '조건', claim: '주장', facet: '나누는 축', target: '비교 대상',
}
export const word = (key: string): string => WORDS[key] ?? key

const VALUES: Record<string, string> = {
  'dense:topic': '의미(주제)', 'dense:query': '의미(질문)', fts5: '키워드', 'dense:survey': '서베이 검색', 'dense:facet': '축 보충', 'dense:seed': '비슷한 논문',
  'graph:references': '선행', 'graph:cited_by': '후속', references: '선행', cited_by: '후속', neighbors: '비슷함', similar: '비슷함',
  high: '높음', medium: '중간', low: '낮음', soft: '가점으로', hard: '꼭 지킴', any: '상관없음',
}
export function say(v: Json | undefined): string {
  if (v === null || v === undefined || v === '') return '없음'
  if (typeof v === 'boolean') return v ? '예' : '아니요'
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('ko-KR') : String(Number(v.toFixed(4)))
  if (typeof v === 'string') return VALUES[v] ?? (v.startsWith('dense:target') ? '대상 검색' : v)
  if (Array.isArray(v)) return v.length ? [...new Set(v.map(say))].join(', ') : '없음'
  return Object.entries(v).map(([k, x]) => `${word(k)} ${k.startsWith('year') && x ? String(x) : say(x)}`).join(' · ')
}

export const ms = (v: number | null | undefined): string =>
  v === null || v === undefined ? '–' : v >= 1000 ? `${(v / 1000).toFixed(2)}초` : v >= 10 ? `${Math.round(v)}ms` : `${v.toFixed(1)}ms`
export const when = (iso: string | undefined): string =>
  iso ? new Date(iso).toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : ''
export const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : '모름')
