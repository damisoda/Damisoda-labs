// 공통 엔진의 공개 예시(engine/examples/faq-search)가 실제로 돌려준 응답. 지어낸 시스템이지만 모양은 엔진의 것이다.
import { renderToStaticMarkup as html } from 'react-dom/server'
import { expect, it } from 'vitest'
import { learningView } from '../src/projection/learning'
import { placeOf } from '../src/projection/place'
import { processView } from '../src/projection/process'
import { runView } from '../src/projection/run'
import { systemView } from '../src/projection/system'
import { queryOver, savedCall } from '../src/query/client'
import type { Tree } from '../src/query/types'
import { ModelFigure } from '../src/render/ModelFigure'
import { ProcessFigure } from '../src/render/ProcessFigure'
import saved from './responses/faq-search.json'

const P = 'faq-search', q = queryOver(savedCall(saved as Record<string, unknown>)), none = () => undefined
it('만들어 둔 프로젝트를 읽는다', async () => expect((await q.projects()).map((p) => p.id)).toEqual([P]))
it('학습이 만든 파일이 추론 단계로 이어진다', async () => {
  const s = (await systemView(q, P)).supplies.find((x) => x.files.some((f) => f.by))
  expect(s).toBeTruthy()
})
it('손실의 예측과 정답을 적힌 역할대로 나눈다', async () => {
  const v = await learningView(q, P, 'model:scorer'), s = html(<ModelFigure tensor={null} learn={v} pick={none} on={null} />)
  expect(v.train?.loss?.ports.filter((p) => p.role).map((p) => p.role)).toEqual(['prediction', 'target'])
  expect(s).toContain('예측 s'); expect(s).toContain('정답 y'); expect(s).not.toMatch(/NaN|undefined/)
})
it('기록된 실행을 단계 위에 겹친다', async () => {
  const run = await runView(q, P, 'run:forgot-password'), v = (await processView(q, P, 'operation:search'))!
  expect(run.ran.size).toBeGreaterThan(0); expect(run.items.size).toBe(5)
  expect(html(<ProcessFigure v={v} pick={none} on={null} run={run} item="a1" onItem={none} all />)).not.toMatch(/NaN|undefined/)
})
it('모든 처리와 모델이 오류 없이 자기 그림을 찾는다', async () => {
  const o = await q.overview(P), ids: string[] = o.models.map((m) => m.id), walk = (t: Tree): void => { ids.push(t.id); t.children?.forEach(walk) }
  o.tree.forEach(walk)
  for (const i of ids) { const p = await placeOf(q, P, i); expect(p === null, i).toBe(i.startsWith('component:') || i.startsWith('data:')) }
})
