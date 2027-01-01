// 실행 겹쳐 보기: 어느 단계가 돌았고, 항목 하나가 몇 위로 지나갔는지
import type { Id, ItemRow, Run } from '../query/types'
import type { Query } from '../query/client'

export interface Ran { ms: number | null; times: number; step: Id }
export interface RunView { run: Run; ran: Map<Id, Ran>; total: number; items: Map<string, { label: string; path: Map<Id, ItemRow> }>; counts: Map<Id, number>; cut: boolean }
export async function runView(q: Query, project: string, id: Id): Promise<RunView> {
  const run = await q.run(project, id), ran = new Map<Id, Ran>()
  for (const s of run.steps ?? []) if (s.operation) { const p = ran.get(s.operation); ran.set(s.operation, { ms: typeof s.facts?.ms === 'number' ? (p?.ms ?? 0) + s.facts.ms : p?.ms ?? null, times: (p?.times ?? 0) + 1, step: s.id }) }
  const items: RunView['items'] = new Map(), counts = new Map<Id, number>()
  let cut = false
  for (const s of run.steps ?? []) {
    const r = await q.items(project, id, s.id)
    if (!s.operation || !r.total) continue
    counts.set(s.operation, r.total); cut ||= r.next_offset !== null
    for (const x of r.items) {
      const it = items.get(x.item) ?? { label: x.label ?? x.item, path: new Map<Id, ItemRow>() }
      it.path.set(s.operation, x); items.set(x.item, it)
    }
  }
  return { run, ran, total: [...ran.values()].reduce((a, r) => a + (r.ms ?? 0), 0), items, counts, cut }
}
