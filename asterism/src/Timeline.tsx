// 실행 순서와 시간. 한 줄이 실행 한 번이다.
import { ms } from './labels'
import type { NodeRun, Pipeline } from './types'

export default function Timeline({ pipeline, runs, total, live, selected, onSelect, open, onToggle }: {
  pipeline: Pipeline; runs: NodeRun[]; total: number | null; live: boolean; selected: string | null; onSelect: (r: NodeRun) => void; open: boolean; onToggle: () => void
}) {
  const end = Math.max(1, total ?? 0, ...runs.map((r) => r.offset_ms + (r.ms ?? 0)))
  const defs = new Map(pipeline.nodes.map((n) => [n.id, n]))
  const many = new Set(runs.filter((r) => r.n > 1).map((r) => r.node))
  return (
    <section className="timeline" data-open={open} aria-label="실행 순서와 시간">
      <button type="button" className="timeline-head" onClick={onToggle} aria-expanded={open}>
        <b>실행 순서</b><span className="muted">{runs.length}단계 · {live ? '도는 중' : `전체 ${ms(total)}`}</span><span className="chev" aria-hidden />
      </button>
      {open && (
        <ol data-live={live}>
          {runs.map((r) => {
            const def = defs.get(r.node)
            const left = (r.offset_ms / end) * 100, width = ((r.ms ?? 0) / end) * 100
            const why = r.trigger?.reason
            return (
              <li key={r.id}>
                <button type="button" className={`k-${def?.kind ?? 'data'}`} aria-pressed={selected === r.id} onClick={() => onSelect(r)}>
                  <span className="t-name" data-child={r.parent !== null}>
                    {def?.name ?? r.node}{many.has(r.node) && <em>#{r.n}</em>}
                    {(r.status === 'error' || r.status === 'partial') && <i className={`state s-${r.status}`} />}
                  </span>
                  <span className="t-why" title={why ? pipeline.reasons[why] : undefined}>{why ? pipeline.reasons[why] ?? why : ''}</span>
                  <span className="t-track"><i style={{ left: `${Math.min(left, 99.6)}%`, width: `max(3px, ${width}%)` }} data-live={r.status === 'running'} /></span>
                  <span className="t-ms">{r.status === 'running' ? '…' : ms(r.ms)}</span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
