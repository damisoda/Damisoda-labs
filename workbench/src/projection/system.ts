// 전체 구성 그림: 어디서 무엇이 돌고, 학습이 만든 파일이 어느 단계로 들어가는지
import type { Entity, Id, Overview, Tree } from '../query/types'
import type { Query } from '../query/client'
import { flagOf, typeOf, type Flag } from './facts'
import { layoutFlow } from './flow'
import { below, gather } from './process'

export interface Word { id: Id; name: string; models: Id[]; objective: boolean; /** 이 말 앞에 화살표를 놓는가. 순서가 적혀 있을 때만 */ joined: boolean; /** 새 줄의 첫 말이면, 그 줄로 들어오는 조건 */ row: string | null }
export interface Line { id: Id; name: string; words: Word[]; sources: { id: Id; name: string; kind: string }[]; trains: boolean; flag: Flag }
export interface Part { id: Id; name: string; kind: string; tech: string; flag: Flag }
export interface Frame { part: Part | null; lines: Line[] }
export interface Wire { from: Id; to: Id; role: string }
/** 학습에서 추론으로 가는 길 하나 */
export interface Supply { model: Id; modelName: string; step: Id; line: Id; files: { id: Id; name: string; by: Id | null }[] }
export interface SystemView { frames: Frame[]; callers: Part[]; used: Part[]; wires: Wire[]; supplies: Supply[]; coverage: Overview['coverage'] }

const walk = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(walk)]

export async function systemView(q: Query, project: string): Promise<SystemView> {
  const o = await q.overview(project)
  const flat = o.tree.flatMap(walk)
  const at = await gather(q, project, [...flat.map((t) => t.id), ...o.models.map((m) => m.id), ...o.runs.map((r) => r.id)])
  const more = [...at.values()].flatMap((e) => (e.computation ? below(e.computation) : []))
  for (const x of await gather(q, project, more)) at.set(...x)
  const near = [...at.values()].flatMap((e) => (e.links ?? []).map((l) => l.id)).filter((i) => ['data', 'artifact', 'component'].includes(typeOf(i)))
  for (const x of await gather(q, project, near)) at.set(...x)
  return buildSystem(o, at)
}

export function buildSystem(o: Overview, at: Map<Id, Entity>): SystemView {
  const out = (i: Id, type: string) => (at.get(i)?.links ?? []).filter((l) => l.dir === 'out' && l.type === type)
  const runs = o.runs.map((r) => at.get(r.id)!).filter(Boolean)
  const line = (t: Tree): Line => {
    const e = at.get(t.id)!, c = e.computation, steps = c?.steps ?? []
    const f = layoutFlow(steps.map((s) => s.id), c?.order ?? [])
    const spot = new Map(f.spots.map((s) => [s.id, s]))
    const sorted = [...steps].sort((a, b) => (spot.get(a.id)?.lane ?? 99) - (spot.get(b.id)?.lane ?? 99) || (spot.get(a.id)?.col ?? 0) - (spot.get(b.id)?.col ?? 0))
    const joined = (i: number) => i > 0 && f.main.some((o) => o.from === sorted[i - 1]!.id && o.to === sorted[i]!.id)
    const row = (i: number): string | null => {
      const me = spot.get(sorted[i]!.id), was = i ? spot.get(sorted[i - 1]!.id) : me
      if (!i) return me || steps.length < 2 ? null : '순서가 적혀 있지 않음'
      if (me?.lane === was?.lane && (!me || joined(i))) return null
      const enter = f.main.find((o) => o.to === sorted[i]!.id)
      return !me ? '순서가 적혀 있지 않음' : enter?.when ?? (enter ? `${steps.find((s) => s.id === enter.from)!.name} 다음` : '')
    }
    const ids = c ? [t.id, ...below(c)] : [t.id]
    const sources = [...new Set(ids.flatMap((i) => out(i, 'consumes').map((l) => l.id)))].map((i) => at.get(i)!).filter((d) => d && (d.kind === 'store' || d.kind === 'dataset')).map((d) => ({ id: d.id, name: d.name, kind: d.kind! }))
    return {
      id: t.id, name: t.name, sources, flag: flagOf(e), trains: ids.some((i) => ['objective', 'optimize'].includes(at.get(i)?.kind ?? '')),
      words: (sorted.length ? sorted : []).map((s, i) => {
        const sub = [s.id, ...below(s)], objective = at.get(s.id)?.kind === 'objective'
        return { id: s.id, name: s.name, objective, joined: joined(i), row: row(i), models: objective ? [] : [...new Set(sub.flatMap((i) => out(i, 'uses')).filter((l) => typeOf(l.id) === 'model').map((l) => l.id))] }
      }),
    }
  }
  // 구성요소 바로 아래의 처리가 한 줄. 구성요소 안의 구성요소는 자기 틀을 갖는다
  const frames: Frame[] = [], parts: Tree[] = []
  const placed = new Set<Id>()
  const visit = (t: Tree): void => {
    if (typeOf(t.id) !== 'component') return
    const ops = (t.children ?? []).filter((c) => typeOf(c.id) === 'operation' && !placed.has(c.id))
    ops.forEach((c) => placed.add(c.id))
    if (ops.length) frames.push({ part: part(t), lines: ops.map(line) }); else parts.push(t)
    ;(t.children ?? []).forEach(visit)
  }
  const part = (t: { id: Id; name: string }): Part => {
    const e = at.get(t.id)
    return { id: t.id, name: t.name, kind: e?.kind ?? '', tech: Object.values(e?.facts ?? {}).filter((f) => typeof f.value === 'string' && (f.status === 'verified' || f.status === 'located') && f.value.length <= 28).slice(0, 2).map((f) => String(f.value)).join(' · '), flag: flagOf(e) }
  }
  o.tree.forEach(visit)
  const free = o.tree.filter((t) => typeOf(t.id) === 'operation' && !placed.has(t.id)).map(line)
  if (free.length) frames.push({ part: null, lines: free })
  const frameOf = new Map<Id, Id>()
  for (const f of frames) for (const l of f.lines) for (const i of [l.id, ...below(at.get(l.id)?.computation ?? { id: '', name: '' })]) frameOf.set(i, f.part?.id ?? l.id)
  const wires = new Map<string, Wire>()
  for (const e of at.values()) for (const l of e.links ?? []) {
    if (l.dir !== 'out' || l.type !== 'uses' || typeOf(l.id) !== 'component') continue
    const from = typeOf(e.id) === 'component' ? e.id : frameOf.get(e.id)
    if (from && from !== l.id && !wires.has(`${from}>${l.id}`)) wires.set(`${from}>${l.id}`, { from, to: l.id, role: l.role ?? '' })
  }
  const list = [...wires.values()], big = new Set(frames.map((f) => f.part?.id))
  const calls = (t: Tree) => list.some((w) => w.from === t.id)
  const callers = parts.filter((t) => calls(t) || !list.some((w) => w.to === t.id)).map(part)
  const used = parts.filter((t) => !callers.some((c) => c.id === t.id) && !big.has(t.id)).map(part)
  const supplies = frames.flatMap((f) => f.lines).flatMap((l) => l.words.flatMap((w) => w.models.map((model) => ({ id: w.id, model }))).map((w): Supply => ({
    model: w.model, modelName: at.get(w.model)?.name ?? w.model, step: w.id, line: l.id,
    files: out(w.model, 'loads').filter((x) => typeOf(x.id) === 'artifact').map((x) => {
      const by = runs.find((r) => (r.links ?? []).some((k) => k.dir === 'out' && k.type === 'generated' && k.id === x.id))
      const def = by?.links?.find((k) => k.dir === 'out' && k.type === 'instance_of')?.id ?? null
      return { id: x.id, name: at.get(x.id)?.name ?? x.id, by: def }
    }),
  })))
  return { frames, callers, used, wires: list, supplies, coverage: o.coverage }
}
