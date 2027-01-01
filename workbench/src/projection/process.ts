// 처리 과정 그림: 위에는 단계, 아래에는 데이터가 만들어진 곳에서 쓰이는 곳까지 가는 길
import type { Comp, Entity, Id, Order } from '../query/types'
import type { Query } from '../query/client'
import { flagOf, shownFacts, typeOf, type Flag } from './facts'
import { layoutFlow, type Flow } from './flow'

export interface Stage { id: Id; name: string; kind: string; inner: { id: Id; name: string }[]; models: { id: Id; name: string }[]; facts: { name: string; text: string }[]; flag: Flag; silent: boolean }
export interface Rail { id: Id; name: string; kind: string; note: string; from: Id[]; to: Id[]; outside: boolean }
export interface ProcessView { id: Id; name: string; stages: Map<Id, Stage>; flow: Flow; rails: Rail[]; folded: boolean; note: string | null }

export const below = (c: Comp): Id[] => (c.steps ?? []).flatMap((s) => [s.id, ...below(s)])
/** 이보다 많은 곁길은 접어 두고, 고른 단계의 것만 편다 */
export const SIDE_MAX = 4

export async function gather(q: Query, project: string, ids: Id[]): Promise<Map<Id, Entity>> {
  const list = [...new Set(ids)]
  return new Map(await Promise.all(list.map(async (i) => [i, await q.entity(project, i)] as const)))
}

export async function processView(q: Query, project: string, id: Id): Promise<ProcessView | null> {
  const e = await q.entity(project, id), c = e.computation
  if (!c?.steps?.length) return null
  const all = await gather(q, project, below(c))
  const names = new Map<Id, Entity>()
  const other = new Set<Id>()
  for (const x of all.values()) for (const l of x.links ?? []) if (['data', 'model', 'artifact'].includes(typeOf(l.id)) && l.dir === 'out') other.add(l.id)
  for (const [k, v] of await gather(q, project, [...other])) names.set(k, v)
  return buildProcess(e, all, names)
}

export function buildProcess(e: Entity, all: Map<Id, Entity>, others: Map<Id, Entity>): ProcessView {
  const c = e.computation!, steps = c.steps!
  const owner = new Map<Id, Id>()
  for (const s of steps) for (const i of [s.id, ...below(s)]) owner.set(i, s.id)
  // 안쪽 처리의 데이터 관계를 이 층의 단계로 올린다
  const makes = new Map<Id, Set<Id>>(), takes = new Map<Id, Set<Id>>()
  const put = (m: Map<Id, Set<Id>>, k: Id, v: Id) => { const s = m.get(k) ?? new Set(); s.add(v); m.set(k, s) }
  const models = new Map<Id, Set<Id>>()
  for (const [i, x] of all) for (const l of x.links ?? []) {
    if (l.dir !== 'out') continue
    const at = owner.get(i)!
    if (l.type === 'produces') put(makes, l.id, at)
    if (l.type === 'consumes') put(takes, l.id, at)
    if (l.type === 'uses' && typeOf(l.id) === 'model') put(models, at, l.id)
  }
  const flow = layoutFlow(steps.map((s) => s.id), c.order ?? [])
  const col = new Map(flow.spots.map((s) => [s.id, s.col]))
  const rails: Rail[] = [...new Set([...makes.keys(), ...takes.keys()])].map((d) => {
    const from = [...(makes.get(d) ?? [])], to = [...(takes.get(d) ?? [])], x = others.get(d)
    return { id: d, name: x?.name ?? d, kind: x?.kind ?? '', note: x ? shownFacts(x, 1, 24).filter((f) => f.name === 'shape').map((f) => f.text).join('') : '', from, to: to.filter((t) => !(from.length === 1 && from[0] === t)), outside: !from.length }
  }).filter((r) => r.outside || r.to.length || !isInner(r, makes, all, owner, e))
  const first = (r: Rail) => Math.min(...(r.from.length ? r.from : r.to).map((i) => col.get(i) ?? 99))
  rails.sort((a, b) => Number(a.outside) - Number(b.outside) || first(a) - first(b))
  const talked = new Set(rails.flatMap((r) => [...r.from, ...r.to]))
  const stages = new Map(steps.map((s): [Id, Stage] => {
    const x = all.get(s.id)
    return [s.id, {
      id: s.id, name: s.name, kind: x?.kind ?? '', inner: (s.steps ?? []).map((k) => ({ id: k.id, name: k.name })),
      models: [...(models.get(s.id) ?? [])].map((m) => ({ id: m, name: others.get(m)?.name ?? m })), facts: s.steps?.length ? [] : shownFacts(x, 2, 34), flag: flagOf(x), silent: !talked.has(s.id),
    }]
  }))
  const silent = [...stages.values()].filter((s) => s.silent).length
  const note = !rails.length ? '이 과정의 데이터 관계는 아직 적혀 있지 않습니다.' : silent ? `점선 테두리 ${silent}곳은 데이터 관계가 아직 적혀 있지 않습니다. 관계가 없다는 뜻이 아닙니다.` : null
  return { id: e.id, name: e.name, stages, flow, rails, folded: flow.side.length > SIDE_MAX, note }
}
/** 한 단계 안에서만 만들어지고 쓰인 값은 그 단계를 열었을 때 보인다 */
function isInner(r: Rail, makes: Map<Id, Set<Id>>, all: Map<Id, Entity>, owner: Map<Id, Id>, e: Entity): boolean {
  const who = [...(makes.get(r.id) ?? [])]
  if (who.length !== 1) return false
  const direct = (all.get(who[0]!)?.links ?? []).some((l) => l.dir === 'out' && l.type === 'produces' && l.id === r.id)
  const up = (e.links ?? []).some((l) => l.dir === 'out' && l.type === 'produces' && l.id === r.id)
  return !direct && !up && [...all].some(([i, x]) => owner.get(i) === who[0] && (x.links ?? []).some((l) => l.type === 'consumes' && l.id === r.id))
}
export const sideOf = (v: ProcessView, picked: Id | null, all = false): Order[] => (v.folded && !all ? v.flow.side.filter((o) => o.from === picked || o.to === picked) : v.flow.side)
