// 처리 순서를 열과 줄로. 가장 긴 무조건 경로가 본류이고, 나머지는 아래 줄로 내려간다.
import type { Id, Order } from '../query/types'

export interface Spot { id: Id; col: number; lane: number }
export interface Flow {
  spots: Spot[]; cols: number; lanes: number
  /** 바로 이어지는 길. 본류에 그린다 */
  main: Order[]
  /** 건너뛰기, 조건, 되돌아가기. 많으면 접는다 */
  side: Order[]
  /** 순서가 하나도 적혀 있지 않은 것. 병렬이라는 뜻이 아니다 */
  loose: Id[]
}
export function layoutFlow(ids: Id[], order: Order[]): Flow {
  const inside = new Set(ids)
  const all = order.filter((o) => inside.has(o.from) && inside.has(o.to))
  const touched = new Set(all.filter((o) => o.from !== o.to).flatMap((o) => [o.from, o.to]))
  const loose = ids.length > 1 ? ids.filter((i) => !touched.has(i)) : []
  const on = ids.filter((i) => !loose.includes(i))
  const ahead = all.filter((o) => !o.loop && o.from !== o.to)
  // 되돌아가는 길이라고 적히지 않은 순환이 있어도 멈추도록, 이미 지나는 중인 것은 세지 않는다
  const depth = new Map<Id, number>(), busy = new Set<Id>()
  const at = (i: Id): number => {
    const d = depth.get(i)
    if (d !== undefined) return d
    if (busy.has(i)) return -1
    busy.add(i)
    const v = Math.max(-1, ...ahead.filter((o) => o.to === i).map((o) => at(o.from))) + 1
    busy.delete(i); depth.set(i, v)
    return v
  }
  on.forEach(at)
  const cols = Math.max(0, ...on.map(at)) + 1
  // 본류: 무조건 이어지는 길 가운데 가장 긴 것
  const plain = ahead.filter((o) => at(o.from) < at(o.to))   // 조건이 붙은 길은 짧게 쳐서, 무조건 길이 있으면 그쪽이 본류가 된다
  const best = new Map<Id, { n: number; next: Id | null }>()
  const tail = (i: Id): { n: number; next: Id | null } => {
    const b = best.get(i)
    if (b) return b
    let r: { n: number; next: Id | null } = { n: 1, next: null }
    for (const o of plain) if (o.from === i) { const t = tail(o.to); const n = t.n + (o.when ? 0.6 : 1); if (n > r.n) r = { n, next: o.to } }
    best.set(i, r)
    return r
  }
  let head: Id | null = on.reduce<Id | null>((a, i) => (a === null || tail(i).n > tail(a).n ? i : a), null)
  const trunk = new Set<Id>()
  while (head) { trunk.add(head); head = tail(head).next }
  const used = new Set<string>(), spots: Spot[] = []
  for (const i of on.filter((x) => trunk.has(x))) { used.add(`${at(i)}/0`); spots.push({ id: i, col: at(i), lane: 0 }) }
  for (const i of on.filter((x) => !trunk.has(x)).sort((a, b) => at(a) - at(b))) {
    const prev = ahead.filter((o) => o.to === i).map((o) => spots.find((s) => s.id === o.from)?.lane ?? 0)
    let lane = Math.max(1, ...prev)
    while (used.has(`${at(i)}/${lane}`)) lane++
    used.add(`${at(i)}/${lane}`); spots.push({ id: i, col: at(i), lane })
  }
  const spot = new Map(spots.map((s) => [s.id, s]))
  const near = (o: Order) => { const a = spot.get(o.from)!, b = spot.get(o.to)!; return b.col > a.col && (b.col - a.col === 1 || a.lane > 0 || b.lane > 0) }
  const main = ahead.filter((o) => near(o) && (!o.when || spot.get(o.from)!.lane !== spot.get(o.to)!.lane || spot.get(o.to)!.col - spot.get(o.from)!.col === 1))
  return { spots, cols, lanes: spots.length ? Math.max(...spots.map((s) => s.lane)) + 1 : 0, main, side: all.filter((o) => !main.includes(o)), loose }
}

/** 겹치는 호를 층으로 나눈다. 짧은 것이 아래에 온다. */
export function stack<T extends { a: number; b: number }>(arcs: T[]): (T & { level: number })[] {
  const out: (T & { level: number })[] = []
  for (const x of [...arcs].sort((p, q) => Math.abs(p.b - p.a) - Math.abs(q.b - q.a))) {
    const lo = Math.min(x.a, x.b), hi = Math.max(x.a, x.b)
    let level = 0
    while (out.some((o) => o.level === level && Math.min(o.a, o.b) < hi && Math.max(o.a, o.b) > lo)) level++
    out.push({ ...x, level })
  }
  return out
}
