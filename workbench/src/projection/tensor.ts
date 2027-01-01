// 연산 그림: 적혀 있는 포트와 식만으로 텐서가 바뀌는 길을 만든다
import type { Comp, Entity, Id, Port } from '../query/types'
import { factText } from './facts'

export interface Cell { id: Id; name: string; expr: { text: string; status: string } | null; takes: Port[]; params: Port[]; consts: Port[]; gives: Port[] }
export interface TensorView { id: Id; name: string; cells: Cell[]; artifacts: Id[] }

export const artifactOf = (p: Port): Id | null => (p.tensor?.startsWith('artifact:') ? p.tensor.split('#')[0]! : null)
const cellOf = (c: Comp): Cell => {
  const of = (d: string) => (c.ports ?? []).filter((p) => p.dir === d)
  return { id: c.id, name: c.name, expr: c.expr ? { text: factText(c.expr), status: c.expr.status } : null, takes: of('in'), params: of('param'), consts: [...of('const'), ...of('state')], gives: of('out') }
}
export function tensorView(e: Entity): TensorView | null {
  const c = e.computation
  if (!c) return null
  const steps = (c.steps ?? []).filter((s) => s.ports?.length)
  const cells = steps.length && steps.length === c.steps?.length ? steps.map(cellOf) : c.ports?.length ? [cellOf(c)] : []
  if (!cells.length) return null
  // 앞 연산이 낸 값은 그 자리에서 이어지므로 들어온 값으로 다시 그리지 않는다
  const made = new Set<string>()
  for (const x of cells) { x.takes = x.takes.filter((p) => !made.has(p.name)); x.gives.forEach((p) => made.add(p.name)) }
  return { id: e.id, name: e.name, cells, artifacts: [...new Set(cells.flatMap((x) => x.params.map(artifactOf)).filter((a): a is Id => !!a))] }
}
/** 차원 크기를 그림 크기로. 기호 차원(M, N)은 크기를 모르므로 정해진 길이에 물결 끝으로 그린다. */
export const span = (d: number | string | undefined, max: number): { px: number; open: boolean } =>
  typeof d === 'number' ? { px: Math.max(7, Math.min(max, 5 + Math.sqrt(d) * 3.2)), open: false } : { px: max * 0.72, open: true }
