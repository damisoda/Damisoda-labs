// 응답의 값을 화면의 짧은 글로. 뜻을 보태지 않고, 모르는 값은 이유로 바꾼다.
import type { Entity, Fact, Json } from '../query/types'

export const WHY: Record<string, string> = {
  not_recorded: '기록 안 됨', not_in_repo: '저장소에 없음', external_closed: '외부 비공개', not_applicable: '해당 없음', not_checked: '아직 안 봄',
}
export const STATUS: Record<string, string> = {
  verified: '값 대조함', located: '코드에 있음', calculated: '계산한 값', declared: '문서에 적힘', inferred: 'AI 해석', unchecked: '대조 안 함',
  unknown: '모름', conflict: '충돌', stale: '오래됨', review_required: '다시 확인 필요',
}
export const KIND: Record<string, string> = {
  system: '시스템', client: '클라이언트', service: '서비스', module: '모듈', store: '저장소', external: '외부 서비스', pipeline: '처리 과정', compute: '연산', decision: '판단', objective: '목적함수',
  optimize: '최적화', io: '입출력', external_call: '외부 호출', value: '중간 데이터', dataset: '데이터셋', checkpoint: '체크포인트', adapter: '어댑터', index: '색인', report: '보고서', file: '파일',
  inference: '추론 실행', training: '학습 실행', evaluation: '평가 실행', build: '만들기 실행', step: '실행 단계',
}
export const TYPE: Record<string, string> = { component: '구성요소', operation: '처리', data: '데이터', model: '모델', artifact: '파일', run: '실행' }
export const typeOf = (id: string): string => id.slice(0, id.indexOf(':'))
/** 모델과 파일의 kind 는 프로젝트가 정한 말이라 그대로 둔다 */
export const kindText = (e: { id: string; kind?: string }): string => (e.kind && KIND[e.kind]) ?? `${TYPE[typeOf(e.id)] ?? ''}${e.kind ? ` · ${e.kind}` : ''}`

export function say(v: Json | undefined): string {
  if (v === undefined || v === null) return ''
  if (typeof v === 'boolean') return v ? '예' : '아니요'
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : String(Number(v.toPrecision(6)))
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return `[${v.map(say).join(', ')}]`
  return Object.entries(v).map(([k, x]) => `${k} ${say(x)}`).join(', ')
}
export function factText(f: Fact): string {
  if (f.status === 'unknown') return WHY[f.unknown ?? f.claims?.[0]?.unknown ?? ''] ?? '모름'
  if (f.claims) return f.claims.map((c) => ('value' in c ? say(c.value) : WHY[c.unknown ?? ''] ?? '모름') + (c.scope ? ` (${Object.values(c.scope).join(', ')})` : '')).join(f.status === 'conflict' ? '  ↔  ' : ' / ')
  return say(f.value)
}
/** 눈에 띄어야 하는 상태만. 나머지는 골랐을 때 오른쪽에서 보인다. */
export type Flag = 'conflict' | 'unknown' | 'stale' | null
export function flagOf(e: Entity | undefined): Flag {
  const fs = [...Object.values(e?.facts ?? {}), ...(e?.computation?.expr ? [e.computation.expr] : [])]
  if (fs.some((f) => f.status === 'conflict')) return 'conflict'
  if (fs.some((f) => f.freshness === 'stale' || f.freshness === 'review_required' || f.status === 'stale' || f.status === 'review_required')) return 'stale'
  return e?.issues?.length || fs.some((f) => f.status === 'unknown') ? 'unknown' : null
}
/** 그림 안에 적을 사실. 짧은 것부터가 아니라 적힌 순서대로, 모르는 것과 긴 것은 뺀다. */
export const shownFacts = (e: Entity | undefined, max: number, len = 60, only: (f: Fact) => boolean = () => true): { name: string; text: string }[] =>
  Object.entries(e?.facts ?? {}).filter(([, f]) => f.status !== 'unknown' && only(f)).map(([name, f]) => ({ name, text: factText(f) })).filter((x) => x.text.length <= len).slice(0, max)
