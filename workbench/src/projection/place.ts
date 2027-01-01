// 고른 것을 어느 그림에서 보여 줄지 정한다. 종류와 관계만 보고, 이름은 보지 않는다.
import type { Entity, Id } from '../query/types'
import type { Query } from '../query/client'
import { typeOf } from './facts'
import { below, gather } from './process'
import { tensorView } from './tensor'

export interface Place { kind: 'process' | 'model'; op: Id | null; model: Id | null; /** 바깥부터 안쪽으로, 지나온 처리 과정 */ chain: Id[] }
export const placeKey = (p: Place | null): string => (p ? [p.kind, p.op, p.model].join('|') : 'system')

const link = (e: Entity, dir: 'in' | 'out', type: string, to: string): Id[] => (e.links ?? []).filter((l) => l.dir === dir && l.type === type && typeOf(l.id) === to).map((l) => l.id)
const tensors = (e: Entity) => tensorView(e)?.cells.some((c) => c.expr || [...c.takes, ...c.params, ...c.gives].some((p) => p.shape)) ?? false

async function chainOf(q: Query, project: string, id: Id): Promise<Entity[]> {
  const list: Entity[] = [], seen = new Set<Id>()
  for (let now: Id | undefined = id; now && !seen.has(now);) {
    seen.add(now)
    const e: Entity = await q.entity(project, now)
    list.unshift(e); now = link(e, 'in', 'contains', 'operation')[0]
  }
  return list
}
export async function placeOf(q: Query, project: string, id: Id): Promise<Place | null> {
  const e = await q.entity(project, id), type = typeOf(id)
  if (type === 'model') return modelPlace(q, project, id)
  if (type === 'artifact') { const m = link(e, 'in', 'loads', 'model')[0]; return m ? modelPlace(q, project, m) : null }
  if (type === 'run') {
    for (const a of [...link(e, 'out', 'generated', 'artifact'), ...link(e, 'out', 'evaluates', 'artifact')]) { const p = await placeOf(q, project, a); if (p) return p }
    const m = link(e, 'out', 'evaluates', 'model')[0] ?? link(e, 'out', 'used', 'model')[0]
    if (m && e.kind !== 'inference') return modelPlace(q, project, m)
    const d = link(e, 'out', 'instance_of', 'operation')[0]
    return d ? placeOf(q, project, d) : null
  }
  if (type !== 'operation') return null
  const chain = await chainOf(q, project, id)
  for (let i = chain.length - 1; i >= 0; i--) {
    const x = chain[i]!, c = x.computation, up = chain.slice(0, i), ids = up.map((u) => u.id)
    if (!c) continue
    if (c.steps?.length) {
      const view = tensorView(x)
      if (view && view.cells.length === c.steps.length && view.cells[0]!.id !== x.id && tensors(x) && !(await teaches(q, project, x))) return { kind: 'model', op: x.id, model: await modelOf(q, project, x), chain: ids }
      if (await teaches(q, project, x)) { const m = await modelOf(q, project, x); if (m) return modelPlace(q, project, m) }
      return { kind: 'process', op: x.id, model: null, chain: ids }
    }
    const parent = chain[i - 1]
    if (parent && ((await teaches(q, project, parent)) || (tensorView(parent)?.cells.some((t) => t.id === x.id) && tensors(parent)))) continue
    const m = await modelOf(q, project, x)
    if (m || tensors(x)) return { kind: 'model', op: x.id, model: m, chain: ids }
  }
  return null
}
/** 안에 목적함수나 최적화가 있으면 학습 과정이다 */
async function teaches(q: Query, project: string, e: Entity): Promise<boolean> {
  const ids = (e.computation?.steps ?? []).map((s) => s.id)
  return [...(await gather(q, project, ids)).values()].some((s) => s.kind === 'objective' || s.kind === 'optimize')
}
async function modelOf(q: Query, project: string, e: Entity): Promise<Id | null> {
  const all = [e, ...(await gather(q, project, e.computation ? below(e.computation) : [])).values()]
  const used = all.flatMap((x) => link(x, 'out', 'uses', 'model'))[0]
  if (used) return used
  for (const a of all.flatMap((x) => tensorView(x)?.artifacts ?? [])) { const m = link(await q.entity(project, a), 'in', 'loads', 'model')[0]; if (m) return m }
  // 학습 과정이 모델을 직접 가리키지 않으면, 그 과정의 실행이 만든 파일에서 찾는다
  for (const r of link(e, 'in', 'instance_of', 'run')) for (const a of link(await q.entity(project, r), 'out', 'generated', 'artifact')) { const m = link(await q.entity(project, a), 'in', 'loads', 'model')[0]; if (m) return m }
  return null
}
/** 모델은 그 모델을 쓰는 추론 자리에서 연다 */
async function modelPlace(q: Query, project: string, model: Id): Promise<Place> {
  const e = await q.entity(project, model)
  for (const u of link(e, 'in', 'uses', 'operation')) {
    const chain = await chainOf(q, project, u), me = chain[chain.length - 1]!, parent = chain[chain.length - 2]
    if (me.kind === 'objective' || (parent && (await teaches(q, project, parent)))) continue
    const inParent = parent && tensors(parent) && tensorView(parent)?.cells.some((t) => t.id === me.id)
    return { kind: 'model', op: inParent ? parent.id : u, model, chain: chain.slice(0, inParent ? -2 : -1).map((x) => x.id) }
  }
  return { kind: 'model', op: null, model, chain: [] }
}
