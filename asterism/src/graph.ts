// 그림의 계산: 자리, 선이 지나는 길, 기록에서 실제로 지나간 연결
import type { EdgeKind, LiveEvent, NodeRun, PipelineEdge, Status } from './types'

export const W = 204
export const H = 86
type XY = { x: number; y: number }
export type Rect = XY & { w: number; h: number }

export const PLACE: Record<string, XY> = {
  understand: { x: 16, y: 62 }, encode: { x: 16, y: 222 },
  retrieve: { x: 296, y: 62 }, rank: { x: 296, y: 182 }, select: { x: 296, y: 302 },
  judge: { x: 576, y: 182 },
  finalize: { x: 856, y: 102 }, present: { x: 856, y: 262 },
  graph_collect: { x: 296, y: 482 }, graph_rank: { x: 576, y: 482 },
}
/** 묶음 상자. 이름은 서버가 준 것을 쓴다. */
export const BOX: Record<string, Rect> = {
  question: { x: 0, y: 0, w: 236, h: 412 }, retrieval: { x: 280, y: 0, w: 236, h: 412 }, reasoning: { x: 560, y: 0, w: 236, h: 412 },
  output: { x: 840, y: 0, w: 236, h: 412 }, seed: { x: 280, y: 436, w: 516, h: 148 },
}
/** 화면에 맞출 범위. 묶음 밖으로 지나는 선까지 넣는다. */
export const frameOf = (seed: boolean, outside: boolean): Rect =>
  outside ? { x: -40, y: -44, w: 1156, h: 680 } : { x: 0, y: -44, w: 1076, h: seed ? 628 : 462 }
export const placeOf = (id: string, i: number): XY => PLACE[id] ?? { x: 24 + (i % 4) * 280, y: 660 }

export const key = (from: string, to: string): string => `${from}>${to}`

/** 선의 길. s, t 는 두 카드의 왼쪽 위. 카드를 옮겨도 따라간다. at 은 글자를 놓을 자리. */
type Route = (s: XY, t: XY) => { points: XY[]; at?: XY }
const mid = H / 2
const between = (s: XY, t: XY) => (s.x + W + t.x) / 2
const straightDown: Route = (s, t) => ({ points: s.x === t.x ? [{ x: s.x + W / 2, y: s.y + H }, { x: t.x + W / 2, y: t.y }]
  : [{ x: s.x + W / 2, y: s.y + H }, { x: s.x + W / 2, y: (s.y + H + t.y) / 2 }, { x: t.x + W / 2, y: (s.y + H + t.y) / 2 }, { x: t.x + W / 2, y: t.y }] })
/** 오른쪽으로 나가 왼쪽으로 들어간다. dy 는 나가는 높이, dx 는 꺾는 자리 */
const across = (dy = mid, dx = 0, ty = mid): Route => (s, t) => {
  const x = between(s, t) + dx
  return { points: [{ x: s.x + W, y: s.y + dy }, { x, y: s.y + dy }, { x, y: t.y + ty }, { x: t.x, y: t.y + ty }] }
}
const loopSelf: Route = (s) => ({ points: [
  { x: s.x + W, y: s.y + 24 }, { x: s.x + W + 10, y: s.y + 24 }, { x: s.x + W + 10, y: s.y - 14 }, { x: s.x + W - 30, y: s.y - 14 }, { x: s.x + W - 30, y: s.y }] })
/** 묶음 아래로 지나 결과 정리의 아래로 들어간다 */
const under = (y: number, dx: number): Route => (s, t) => ({ points: [
  { x: s.x + W / 2 + dx, y: s.y + H }, { x: s.x + W / 2 + dx, y }, { x: t.x + W / 2 + dx / 2, y }, { x: t.x + W / 2 + dx / 2, y: t.y + H }], at: { x: t.x - 52, y } })

const ROUTES: Record<string, Route> = {
  'understand>encode': straightDown, 'retrieve>rank': straightDown, 'rank>select': straightDown, 'finalize>present': straightDown,
  'encode>retrieve': across(), 'select>judge': across(62), 'judge>finalize': across(34), 'graph_collect>graph_rank': across(),
  'judge>present': (s, t) => ({ ...across(60, 10)(s, t), at: { x: between(s, t), y: (s.y + t.y) / 2 + 50 } }),
  'understand>graph_collect': (s, t) => ({ points: [
    { x: s.x, y: s.y + 60 }, { x: s.x - 9, y: s.y + 60 }, { x: s.x - 9, y: t.y + mid }, { x: t.x, y: t.y + mid }], at: { x: (s.x + t.x) / 2 + 24, y: t.y + mid } }),
  'understand>present': (s, t) => {
    const y = Math.max(s.y, t.y) + 350
    return { points: [{ x: s.x, y: s.y + 30 }, { x: s.x - 36, y: s.y + 30 }, { x: s.x - 36, y }, { x: t.x + W + 36, y }, { x: t.x + W + 36, y: t.y + mid }, { x: t.x + W, y: t.y + mid }], at: { x: (s.x + t.x + W) / 2, y } }
  },
  'graph_rank>judge': (s, t) => ({ points: [{ x: s.x + W / 2, y: s.y }, { x: t.x + W / 2, y: t.y + H }] }),
  'select>retrieve': (s, t) => {
    const x = Math.max(s.x, t.x) + W + 10
    return { points: [{ x: s.x + W, y: s.y + 24 }, { x, y: s.y + 24 }, { x, y: t.y + mid }, { x: t.x + W, y: t.y + mid }], at: { x: x - 46, y: t.y + H + 17 } }
  },
  'judge>retrieve': (s, t) => {
    const y = Math.min(s.y, t.y) - 90
    return { points: [{ x: s.x + W / 2, y: s.y }, { x: s.x + W / 2, y }, { x: t.x + W / 2, y }, { x: t.x + W / 2, y: t.y }], at: { x: (s.x + t.x + W) / 2, y } }
  },
  'judge>select': (s, t) => {
    const y = Math.max(s.y, t.y) + H + 14
    return { points: [{ x: s.x + 40, y: s.y + H }, { x: s.x + 40, y }, { x: t.x + W - 40, y }, { x: t.x + W - 40, y: t.y + H }], at: { x: (s.x + t.x + W) / 2, y } }
  },
  'retrieve>retrieve': loopSelf,
  'select>select': (s) => ({ points: [
    { x: s.x, y: s.y + 60 }, { x: s.x - 9, y: s.y + 60 }, { x: s.x - 9, y: s.y + H + 12 }, { x: s.x + 40, y: s.y + H + 12 }, { x: s.x + 40, y: s.y + H }], at: { x: s.x + 56, y: s.y + H + 13 } }),
  // 판정할 논문이 없으면 근거 확인을 건너뛴다. 카드 아래로 돌아간다
  'select>finalize': (s, t) => {
    const x = between({ x: t.x - 280, y: 0 }, t) + 10
    return { points: [{ x: s.x + W, y: s.y + 74 }, { x, y: s.y + 74 }, { x, y: t.y + 66 }, { x: t.x, y: t.y + 66 }], at: { x: (s.x + W + t.x) / 2, y: s.y + 74 } }
  },
  'encode>present': under(424, 0), 'retrieve>present': under(424, 60), 'select>present': under(424, 0),
}
export function routeOf(from: string, to: string, s: XY, t: XY): { points: XY[]; at: XY } {
  const r = (ROUTES[key(from, to)] ?? across())(s, t)
  return { points: r.points, at: r.at ?? middle(r.points) }
}
function middle(p: XY[]): XY {
  const i = Math.max(1, Math.floor(p.length / 2))
  return { x: (p[i - 1]!.x + p[i]!.x) / 2, y: (p[i - 1]!.y + p[i]!.y) / 2 }
}

/** 꺾이는 곳을 둥글게 한 선 */
export function pathOf(points: XY[], r = 8): string {
  let d = `M ${points[0]!.x} ${points[0]!.y}`
  for (let i = 1; i < points.length; i++) {
    const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]]
    if (!c) { d += ` L ${b.x} ${b.y}`; break }
    const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y)
    const q = Math.min(r, ab / 2, bc / 2)
    if (q < 0.5) { d += ` L ${b.x} ${b.y}`; continue }
    d += ` L ${b.x - ((b.x - a.x) / ab) * q} ${b.y - ((b.y - a.y) / ab) * q} Q ${b.x} ${b.y} ${b.x + ((c.x - b.x) / bc) * q} ${b.y + ((c.y - b.y) / bc) * q}`
  }
  return d
}

/** 구조 화면에서 늘 보이는 선. 나머지 예외 경로는 그 노드를 골랐을 때 보인다. */
export const MAIN_LOOPS = new Set(['judge>retrieve', 'select>retrieve'])
export const isMain = (e: PipelineEdge): boolean => e.kind === 'flow' || e.kind === 'branch' || MAIN_LOOPS.has(key(e.from, e.to))

export interface Passed { from: string; to: string; kind: EdgeKind; count: number; reasons: string[] }
type Step = Pick<NodeRun, 'id' | 'node' | 'trigger'>

/** 실제로 지나간 연결. 기록의 trigger 만 본다. */
export function passed(runs: Step[], edges: PipelineEdge[]): Passed[] {
  const byId = new Map(runs.map((r) => [r.id, r]))
  const kinds = new Map(edges.map((e) => [key(e.from, e.to), e.kind]))
  const out = new Map<string, Passed>()
  for (const r of runs) {
    const from = r.trigger && byId.get(r.trigger.from)
    if (!r.trigger || !from) continue
    const k = key(from.node, r.node)
    const item = out.get(k) ?? { from: from.node, to: r.node, kind: kinds.get(k) ?? (r.trigger.kind === 'loop' ? 'loop' : 'flow'), count: 0, reasons: [] }
    item.count += 1
    if (r.trigger.reason && !item.reasons.includes(r.trigger.reason)) item.reasons.push(r.trigger.reason)
    out.set(k, item)
  }
  return [...out.values()]
}

const WORST: Status[] = ['error', 'running', 'partial', 'done']
export function worst(list: Status[]): Status | null {
  return WORST.find((s) => list.includes(s)) ?? null
}

/** 검색이 도는 동안 온 소식을 실행 목록으로 바꾼다. 아직 모르는 값은 비워 둔다. */
export function applyEvent(runs: NodeRun[], e: Extract<LiveEvent, { type: 'node' }>): NodeRun[] {
  const at = runs.findIndex((r) => r.id === e.id)
  if (at >= 0) return runs.map((r, i) => (i === at ? { ...r, status: e.status, ms: e.ms } : r))
  return [...runs, {
    id: e.id, seq: e.seq, node: e.node, n: e.n, parent: e.parent, trigger: e.trigger, status: e.status, ms: e.ms, offset_ms: e.offset_ms, started_at: '', ended_at: null,
    input: null, output: null, config: {}, cache: {}, drops: [], notes: [], warnings: [], error: null, recorded: true, n_in: null, n_out: null,
  }]
}

/** "output.n_dense" 같은 위치의 값 */
export function dig(run: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), run)
}
