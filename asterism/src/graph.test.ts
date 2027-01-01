import { describe, expect, it } from 'vitest'
import { PLACE, W, H, applyEvent, isMain, passed, pathOf, routeOf, worst } from './graph'
import type { NodeRun, PipelineEdge, Trigger } from './types'

const edges: PipelineEdge[] = [
  { from: 'select', to: 'judge', kind: 'flow' }, { from: 'judge', to: 'retrieve', kind: 'loop', label: '모자란 쪽 채우기' }, { from: 'judge', to: 'finalize', kind: 'flow' },
]
const step = (id: string, node: string, trigger: Trigger | null) => ({ id, node, trigger })

describe('실제로 지나간 연결', () => {
  const runs = [
    step('r1', 'select', null), step('r2', 'judge', { from: 'r1', kind: 'next' }), step('r3', 'retrieve', { from: 'r2', kind: 'loop', reason: 'thin_side' }),
    step('r4', 'judge', { from: 'r1', kind: 'loop', reason: 'thin_side' }), step('r5', 'nowhere', { from: 'r4', kind: 'loop' }), step('r6', 'x', { from: '없음', kind: 'next' }),
  ]
  const went = passed(runs, edges)
  it('기록에 있는 것만, 횟수와 이유를 센다', () => {
    expect(went.map((e) => [e.from, e.to, e.kind, e.count])).toEqual([['select', 'judge', 'flow', 2], ['judge', 'retrieve', 'loop', 1], ['judge', 'nowhere', 'loop', 1]])
    expect(went[0]!.reasons).toEqual(['thin_side'])
  })
  it('지나가지 않은 연결은 들어가지 않는다', () => expect(went.some((e) => e.to === 'finalize')).toBe(false))
})

it('선은 카드의 가장자리에서 시작하고 끝난다', () => {
  const pairs = ['understand>encode', 'encode>retrieve', 'select>judge', 'judge>finalize', 'judge>present', 'judge>retrieve', 'judge>select', 'select>retrieve', 'graph_rank>judge',
    'understand>graph_collect', 'understand>present', 'retrieve>present', 'retrieve>retrieve', 'select>select', 'select>finalize']
  const onEdge = (p: { x: number; y: number }, c: { x: number; y: number }) =>
    ((p.x === c.x || p.x === c.x + W) && p.y >= c.y && p.y <= c.y + H) || ((p.y === c.y || p.y === c.y + H) && p.x >= c.x && p.x <= c.x + W)
  for (const k of pairs) {
    const [a, b] = k.split('>') as [string, string]
    const { points } = routeOf(a, b, PLACE[a]!, PLACE[b]!)
    expect(onEdge(points[0]!, PLACE[a]!), k).toBe(true)
    expect(onEdge(points.at(-1)!, PLACE[b]!), k).toBe(true)
    for (let i = 1; i < points.length; i++) expect(points[i]!.x === points[i - 1]!.x || points[i]!.y === points[i - 1]!.y, `${k} 는 꺾은선`).toBe(true)
    expect(pathOf(points)).not.toContain('NaN')
  }
})

it('선은 다른 카드를 지나지 않는다', () => {
  for (const k of ['encode>retrieve', 'select>judge', 'judge>finalize', 'judge>present', 'judge>retrieve', 'judge>select', 'select>retrieve', 'graph_rank>judge', 'understand>graph_collect', 'understand>present', 'encode>present', 'retrieve>retrieve', 'select>select', 'select>finalize']) {
    const [a, b] = k.split('>') as [string, string]
    const { points } = routeOf(a, b, PLACE[a]!, PLACE[b]!)
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1]!, points[i]!]
      for (const [id, c] of Object.entries(PLACE)) {
        const hit = Math.max(p.x, q.x) > c.x + 1 && Math.min(p.x, q.x) < c.x + W - 1 && Math.max(p.y, q.y) > c.y + 1 && Math.min(p.y, q.y) < c.y + H - 1
        expect(hit, `${k} 가 ${id} 를 지남`).toBe(false)
      }
    }
  }
})

it('상태는 나쁜 쪽을 따른다', () => {
  expect(worst(['done', 'partial'])).toBe('partial')
  expect(worst(['done', 'error', 'running'])).toBe('error')
  expect(worst([])).toBeNull()
})

it('예외로 멈추는 길은 처음에는 감춘다', () => {
  expect(isMain({ from: 'encode', to: 'present', kind: 'stop' })).toBe(false)
  expect(isMain({ from: 'judge', to: 'retrieve', kind: 'loop' })).toBe(true)
})

it('도는 동안의 소식은 같은 실행이면 고치고, 새 실행이면 더한다', () => {
  const ev = { type: 'node', id: 'r1', seq: 1, node: 'rank', n: 1, parent: null, trigger: null, offset_ms: 5, status: 'running', ms: null } as const
  let runs: NodeRun[] = applyEvent([], ev)
  runs = applyEvent(runs, { ...ev, status: 'done', ms: 3 })
  runs = applyEvent(runs, { ...ev, id: 'r2', n: 2, offset_ms: 9 })
  expect(runs.map((r) => [r.id, r.status, r.ms, r.offset_ms])).toEqual([['r1', 'done', 3, 5], ['r2', 'running', null, 9]])
})
