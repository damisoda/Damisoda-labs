// 학습 그림: 모델에서 시작해 파일, 그 파일을 만든 학습, 목적함수까지. 관계가 없으면 그 자리는 비운다.
import type { Comp, Entity, Id, Port, Trace } from '../query/types'
import type { Query } from '../query/client'
import { factText, say, shownFacts, typeOf } from './facts'
import { gather } from './process'

export interface File { id: Id; name: string; kind: string; role: string; madeBy: Id | null; closed: boolean }
export interface Block { id: Id; name: string; kind: string; facts: { name: string; text: string }[]; takes: Id[] }
export interface LearningView {
  model: Entity; files: File[]; evals: Entity[]
  /** 이 모델을 쓰는 추론 쪽 처리 */
  usedBy: { id: Id; name: string }[]
  train: null | {
    pipe: Entity | null; run: Entity | null; codeKnown: boolean; data: { id: Id; name: string; facts: { name: string; text: string }[]; step: boolean }[]
    prep: Block[]; loss: (Block & { ports: Port[]; expr: string | null; used: string[] }) | null; update: Block[]; loops: string[]
    /** 실제 학습의 설정 가운데 코드 기본값과 다른 것, 그 실행에 적혀 있지 않은 것 */
    differs: string[]; undeclared: string[]
    /** 적혀 있는 순서만 */
    next: { from: Id; to: Id }[]
  }
  why: string | null
}
export async function learningView(q: Query, project: string, modelId: Id): Promise<LearningView> {
  const t = await q.trace(project, modelId, 'training')
  const at = await gather(q, project, [modelId, ...t.nodes.map((n) => n.id)])
  const users = (at.get(modelId)!.links ?? []).filter((l) => l.dir === 'in' && l.type === 'uses').map((l) => l.id)
  const pipes = new Set([...at.values()].filter((e) => typeOf(e.id) === 'operation' && e.computation?.steps?.length).map((e) => e.id))
  // 파일이 기록되지 않은 모델도 학습 코드의 목적함수가 모델을 가리키면 그 과정을 연다
  for (const u of await gather(q, project, users)) { at.set(...u); if (u[1].kind === 'objective') for (const l of u[1].links ?? []) if (l.dir === 'in' && l.type === 'contains') pipes.add(l.id) }
  for (const p of await gather(q, project, [...pipes])) at.set(...p)
  const deep = [...pipes].flatMap((p) => (at.get(p)?.computation?.steps ?? []).map((s) => s.id))
  for (const s of await gather(q, project, deep)) at.set(...s)
  const data = [...at.values()].flatMap((e) => (e.links ?? []).filter((l) => l.dir === 'out' && (l.type === 'consumes' || l.type === 'used') && typeOf(l.id) === 'data').map((l) => l.id))
  for (const d of await gather(q, project, data)) at.set(...d)
  return buildLearning(modelId, t, at)
}
/** 식에 나오는 값 가운데 그 학습이 실제로 쓴 값이 적힌 것 */
function usedValue(run: Entity | null, name: string): string[] {
  const f = run?.facts?.[name], d = run?.settings?.differs_from_default?.[name]
  return f && f.status !== 'unknown' ? [`${name} = ${factText(f)}${d ? ` (코드 기본값은 ${say(d.code_default)})` : ''}`] : []
}
const block = (e: Entity | undefined, c: Comp): Block => ({ id: c.id, name: c.name, kind: e?.kind ?? '', facts: shownFacts(e, 3, 70), takes: (e?.links ?? []).filter((l) => l.dir === 'out' && l.type === 'consumes').map((l) => l.id) })

export function buildLearning(modelId: Id, t: Trace, at: Map<Id, Entity>): LearningView {
  const model = at.get(modelId)!
  const files: File[] = (model.links ?? []).filter((l) => l.dir === 'out' && l.type === 'loads').map((l) => {
    const f = at.get(l.id)
    return { id: l.id, name: f?.name ?? l.id, kind: f?.kind ?? '', role: l.role ?? '', madeBy: t.edges.find((e) => e.type === 'generated' && e.to === l.id)?.from ?? null, closed: f?.facts?.training?.unknown === 'external_closed' }
  })
  const evals = [...new Set(t.edges.filter((e) => e.type === 'evaluates').map((e) => e.from))].map((i) => at.get(i)!).filter(Boolean)
  const users = (model.links ?? []).filter((l) => l.dir === 'in' && l.type === 'uses').map((l) => at.get(l.id)!).filter(Boolean)
  const run: Entity | null = files.map((f) => (f.madeBy ? at.get(f.madeBy) : undefined)).find((x) => x) ?? null
  const def = run ? (run.links ?? []).find((l) => l.dir === 'out' && l.type === 'instance_of') : undefined
  const teach = users.filter((u) => u.kind === 'objective')
  const holder = teach.flatMap((u) => (u.links ?? []).filter((l) => l.dir === 'in' && l.type === 'contains').map((l) => at.get(l.id))).find((x) => x)
  const pipe: Entity | null = (def ? at.get(def.id) : undefined) ?? holder ?? null
  const usedBy = users.filter((u) => u.kind !== 'objective').map((u) => ({ id: u.id, name: u.name }))
  const own = model.facts?.training
  if (!pipe && !run) {
    const outside = own?.unknown === 'external_closed' || (files.length > 0 && files.every((f) => f.closed))
    return { model, files, evals, usedBy, train: null, why: outside ? '외부에서 만든 모델입니다. 학습 정보는 공개되지 않았습니다.' : '이 모델의 학습은 아직 적혀 있지 않습니다. 학습이 없다는 뜻이 아닙니다.' }
  }
  const steps = pipe?.computation?.steps ?? [], order = pipe?.computation?.order ?? []
  const lossAt = steps.find((s) => at.get(s.id)?.kind === 'objective')
  // 목적함수에서 앞으로 이어지는 것은 갱신, 나머지는 준비
  const after = new Set<Id>()
  const go = (i: Id): void => { for (const o of order) if (o.from === i && !o.loop && !after.has(o.to)) { after.add(o.to); go(o.to) } }
  if (lossAt) go(lossAt.id)
  const loss = lossAt ? { ...block(at.get(lossAt.id), lossAt), ports: lossAt.ports ?? [], expr: lossAt.expr ? factText(lossAt.expr) : null, used: (lossAt.ports ?? []).filter((p) => p.dir === 'param' || p.dir === 'const').flatMap((p) => usedValue(run, p.name)) } : null
  const byStep = steps.flatMap((s) => at.get(s.id)?.links ?? [])
  const ids = new Set([...(run?.links ?? []), ...byStep, ...(pipe?.links ?? [])].filter((l) => l.dir === 'out' && (l.type === 'used' || l.type === 'consumes') && typeOf(l.id) === 'data').map((l) => l.id))
  return {
    model, files, evals, usedBy, why: null,
    train: {
      differs: Object.entries(run?.settings?.differs_from_default ?? {}).map(([n, d]) => `${n} ${d.run.map(say).join(', ')} (기본값 ${say(d.code_default)})`), undeclared: Object.keys(run?.settings?.not_declared_for_run ?? {}),
      pipe, run, codeKnown: !!def?.at?.commit, data: [...ids].map((i) => at.get(i)!).filter((d) => d && d.kind !== 'value').map((d) => ({ id: d.id, name: d.name, facts: shownFacts(d, 2, 40), step: byStep.some((l) => l.id === d.id && l.dir === 'out' && l.type === 'consumes') })),
      prep: steps.filter((s) => s.id !== lossAt?.id && !after.has(s.id)).map((s) => block(at.get(s.id), s)), loss,
      update: steps.filter((s) => after.has(s.id)).map((s) => block(at.get(s.id), s)), next: order.filter((o) => !o.loop).map((o) => ({ from: o.from, to: o.to })), loops: order.filter((o) => o.loop).map((o) => o.loop!),
    },
  }
}
