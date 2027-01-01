import type { Entity, Trace } from '../src/query/types'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { factText, flagOf } from '../src/projection/facts'
import { layoutFlow } from '../src/projection/flow'
import { buildLearning, learningView } from '../src/projection/learning'
import { placeKey, placeOf } from '../src/projection/place'
import { processView, sideOf } from '../src/projection/process'
import { systemView } from '../src/projection/system'
import { tensorView } from '../src/projection/tensor'
import { example } from './example'

const P = 'post'
describe('처리 순서', () => {
  it('무조건 이어지는 길이 본류이고 조건이 붙은 것은 아래 줄로 간다', () => {
    const f = layoutFlow(['a', 'b', 'c', 'd'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'd' }, { from: 'a', to: 'c', when: '조건' }])
    expect(f.spots.filter((s) => s.lane === 0).map((s) => s.id)).toEqual(['a', 'b', 'd'])
    expect(f.spots.find((s) => s.id === 'c')!.lane).toBe(1)
  })
  it('순서가 적혀 있지 않은 것은 본류에도 옆 줄에도 넣지 않는다', () => expect(layoutFlow(['a', 'b', 'c'], [{ from: 'a', to: 'b' }]).loose).toEqual(['c']))
  it('적히지 않은 순환이 있어도 멈춘다', () => expect(layoutFlow(['a', 'b'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]).spots).toHaveLength(2))
})
describe('전체 구성', () => {
  it('학습이 만든 파일이 그 모델을 쓰는 단계로 이어진다', async () => {
    const v = await systemView(example().q, P), s = v.supplies.find((x) => x.model === 'model:mail')!
    expect(s).toMatchObject({ step: 'operation:score', line: 'operation:sort', files: [{ id: 'artifact:weights', by: 'operation:fit' }] })
  })
  it('순서가 적힌 이웃 사이에만 화살표를 놓는다', async () => {
    const w = (await systemView(example().q, P)).frames.flatMap((f) => f.lines).find((l) => l.id === 'operation:sort')!.words
    expect(w.filter((x) => x.joined).map((x) => x.id)).toEqual(['operation:score', 'operation:send'])
    expect(w.find((x) => x.id === 'operation:ask')!.row).toBe('점수가 0.5 미만')
    expect(w.find((x) => x.id === 'operation:log')!.row).toBe('순서가 적혀 있지 않음')
  })
  it('부르는 쪽과 쓰이는 쪽을 관계로 나눈다', async () => {
    const v = await systemView(example().q, P)
    expect([v.callers.map((p) => p.id), v.used.map((p) => p.id)]).toEqual([['component:web'], ['component:box']])
  })
})
describe('처리 과정', () => {
  it('안쪽 처리의 데이터 관계를 지금 층의 단계로 올린다', async () => {
    const v = (await processView(example().q, P, 'operation:sort'))!
    expect(v.rails.find((r) => r.id === 'data:words')).toMatchObject({ from: ['operation:read'], to: ['operation:score'], outside: false })
    expect(v.rails.find((r) => r.id === 'data:letters')).toMatchObject({ outside: true })
  })
  it('데이터 관계가 적혀 있지 않은 단계를 표시한다', async () => {
    const v = (await processView(example().q, P, 'operation:sort'))!
    expect([...v.stages.values()].filter((s) => s.silent).map((s) => s.id)).toEqual(['operation:send', 'operation:ask', 'operation:log'])
  })
  it('곁길이 많으면 접고, 고른 단계의 것만 편다', async () => {
    const v = { ...(await processView(example().q, P, 'operation:sort'))!, folded: true }
    expect([sideOf(v, null).length, sideOf(v, 'operation:send').length, sideOf(v, null, true).length]).toEqual([0, 1, 1])
  })
})
describe('연산과 학습', () => {
  it('앞 연산이 낸 값은 다시 들어온 값으로 그리지 않는다', () => {
    const v = tensorView(example().at.get('operation:score')!)!
    expect(v.cells.map((c) => c.takes.map((p) => p.name))).toEqual([['X'], []])
    expect(v.artifacts).toEqual(['artifact:weights'])
  })
  it('파일에서 학습 실행, 학습 과정, 데이터, 목적함수, 갱신까지 모은다', async () => {
    const v = await learningView(example().q, P, 'model:mail'), t = v.train!
    expect(v.files[0]).toMatchObject({ id: 'artifact:weights', madeBy: 'run:fit-1' })
    expect([t.pipe!.id, t.data.map((d) => d.id), t.prep.map((b) => b.id), t.loss!.id, t.update.map((b) => b.id), t.loops]).toEqual(['operation:fit', ['data:labels'], ['operation:fit.pairs'], 'operation:fit.loss', ['operation:fit.step'], ['5 epoch']])
    expect(t.codeKnown).toBe(false)
    expect(v.evals.map((e) => e.id)).toEqual(['run:eval-1'])
  })
  it('외부 모델의 학습은 지어내지 않고, 안 적힌 것과 비공개를 나눈다', async () => {
    const { q } = example(), a = await learningView(q, P, 'model:outside'), b = await learningView(q, P, 'model:unknown')
    expect([a.train, b.train]).toEqual([null, null])
    expect(a.why).toContain('공개되지 않았습니다'); expect(b.why).toContain('학습이 없다는 뜻이 아닙니다')
  })
})
it('어느 단계가 읽는지 몰라도 과정 전체가 읽는 학습 데이터를 빠뜨리지 않는다', () => {
  const link = (dir: 'in' | 'out', type: string, id: string) => ({ dir, type, id })
  const at = new Map([
    { id: 'model:g', name: 'g', links: [link('in', 'uses', 'operation:t.loss')] }, { id: 'data:graph', name: 'graph', kind: 'dataset' },
    { id: 'operation:t', name: 't', kind: 'pipeline', links: [link('out', 'consumes', 'data:graph')], computation: { id: 'operation:t', name: 't', steps: [{ id: 'operation:t.loss', name: 'loss' }] } },
    { id: 'operation:t.loss', name: 'loss', kind: 'objective', links: [link('in', 'contains', 'operation:t'), link('out', 'uses', 'model:g')] },
  ].map((e) => [e.id, e as unknown as Entity]))
  const v = buildLearning('model:g', { nodes: [], edges: [] } as unknown as Trace, at)
  expect(v.train!.data.map((d) => [d.id, d.step])).toEqual([['data:graph', false]])
})
it('코드의 기본값과 실제 학습에 쓴 값을 나누고, 적혀 있지 않은 설정을 기본값으로 채우지 않는다', async () => {
  const { q, at } = example(), run = at.get('run:fit-1')!, loss = at.get('operation:fit')!.computation!.steps![1]!
  loss.ports!.push({ dir: 'param', name: 'w' })
  run.facts!.w = { value: 0, status: 'declared' }
  run.settings = { differs_from_default: { w: { code_default: 1, run: [0] } }, not_declared_for_run: { lr: { code_default: 0.1 } } }
  const t = (await learningView(q, P, 'model:mail')).train!
  expect(t.loss!.used).toEqual(['w = 0 (코드 기본값은 1)'])
  expect(t.differs).toEqual(['w 0 (기본값 1)']); expect(t.undeclared).toEqual(['lr'])
})
describe('고른 것을 여는 그림', () => {
  const at = async (id: string) => placeOf(example().q, P, id)
  it('모델, 파일, 학습 실행, 목적함수, 추론 연산이 모두 같은 그림에서 만난다', async () => {
    const keys = await Promise.all(['model:mail', 'artifact:weights', 'run:fit-1', 'run:eval-1', 'operation:fit', 'operation:fit.loss', 'operation:score', 'operation:score.linear'].map(async (i) => placeKey(await at(i))))
    expect(new Set(keys)).toEqual(new Set(['model|operation:score|model:mail']))
  })
  it('지나온 처리 과정을 함께 준다', async () => expect((await at('model:mail'))!.chain).toEqual(['operation:sort']))
  it('안쪽이 없는 단계는 들어 있는 과정을 열고, 데이터와 구성요소는 그림을 바꾸지 않는다', async () => {
    expect(placeKey(await at('operation:read'))).toBe('process|operation:sort|')
    expect(await at('data:letters')).toBeNull(); expect(await at('component:app')).toBeNull()
  })
})
describe('값과 상태', () => {
  it('충돌은 두 값을 모두 보인다', () => { const e = example().at.get('operation:ask')!; expect(factText(e.facts!.threshold!)).toBe('0.5 (코드)  ↔  0.6 (문서)'); expect(flagOf(e)).toBe('conflict') })
  it('모름, 0, 빈 값을 섞지 않는다', () => { expect(factText({ status: 'unknown', unknown: 'not_recorded' })).toBe('기록 안 됨'); expect(factText({ status: 'located', value: 0 })).toBe('0') })
  it('낡은 사실을 알린다', () => expect(flagOf({ id: 'data:x', name: 'x', facts: { a: { status: 'located', value: 1, freshness: 'review_required' } } })).toBe('stale'))
})
it('화면 코드에 특정 개체의 식별자나 프로젝트로 갈라지는 조건이 없다', () => {
  const files = ['query', 'projection', 'render', '.'].flatMap((d) => readdirSync(new URL(`../src/${d}/`, import.meta.url), { withFileTypes: true }).filter((f) => f.isFile()).map((f) => new URL(`../src/${d}/${f.name}`, import.meta.url)))
  expect(files.length).toBeGreaterThan(12)
  for (const f of files) expect(readFileSync(f, 'utf8'), f.pathname).not.toMatch(/['"`](component|operation|data|model|artifact|run):[a-z0-9]|project(\.id)?\s*[!=]==?\s*['"`]/)
})
