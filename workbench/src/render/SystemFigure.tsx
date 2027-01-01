import type { Line, Part, SystemView } from '../projection/system'
import { KIND } from '../projection/facts'
import { Arrow, DataMark, Flagged, G, Lines, T, W, textWidth, wrap, type Pick } from './svg'

interface Spot { x: number; y: number; w: number }
interface Card { line: Line; x: number; y: number; w: number; h: number; at: Map<string, Spot> }
const SRC = 168

/** 단계 이름을 글처럼 흘려 놓는다. 이름마다 자리를 돌려준다. */
function flowText(line: Line, x0: number, y0: number, width: number): { at: Map<string, Spot>; h: number } {
  const at = new Map<string, Spot>()
  let x = x0, y = y0
  for (const w of line.words) {
    const tw = textWidth(w.name, 13) + 12
    if (w.row !== null) { x = x0 + (w.row ? textWidth(w.row, 12) + 14 : 0); if (at.size) y += 30 }
    if (x + tw > x0 + width && x > x0) { x = x0; y += 30 }
    at.set(w.id, { x, y, w: tw }); x += tw + 20
  }
  return { at, h: y - y0 + 26 }
}

/** 아래 줄의 말을 가로지르지 않고 내려갈 수 있는 자리 */
function clear(at: Map<string, Spot>, p: Spot): number | null {
  const mid = p.x + p.w / 2, tries = Array.from({ length: Math.floor(p.w / 4) }, (_, i) => p.x + 4 + i * 4).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))
  return tries.find((x) => ![...at.values()].some((q) => q.y > p.y && x > q.x - 2 && x < q.x + q.w + 15)) ?? null
}
export function SystemFigure({ v, pick, on }: { v: SystemView; pick: Pick; on: string | null }) {
  const L = v.callers.length ? 176 : 0, R = v.used.length ? 196 : 0
  const fx = L, fw = W - L - R
  const fed = (l: Line) => v.supplies.some((s) => s.line === l.id && s.files.some((f) => f.by))
  const serve = v.frames.map((f) => ({ ...f, lines: f.lines.filter((l) => !l.trains) })).filter((f) => f.lines.length).sort((a, b) => Number(a.lines.some(fed)) - Number(b.lines.some(fed)))
  const train = v.frames.map((f) => ({ ...f, lines: f.lines.filter((l) => l.trains) })).filter((f) => f.lines.length)
  // 부르는 쪽과 저장소를 바로 잇는 길은 그림 위로 지나간다
  const over = v.wires.filter((w) => v.callers.some((p) => p.id === w.from) && v.used.some((p) => p.id === w.to)), lift = over.length ? 14 + over.length * 8 : 0
  let y = 6 + lift
  const cards = new Map<string, Card>(), frames: { part: Part | null; y: number; h: number; trains: boolean }[] = []
  const boxes: { id: string; name: string; files: SystemView['supplies'][number]['files']; x: number; y: number; w: number; h: number; to: { x: number; y: number; via: number | null }[] }[] = []
  const place = (f: (typeof serve)[number], trains: boolean) => {
    const top = y
    y += f.part || trains ? 36 : 12
    for (const line of f.lines) {
      const src = line.sources.length ? SRC : 0, x = fx + 14, w = fw - 28
      const t = flowText(line, x + src + 14, y + 40, w - src - 26), h = Math.max(t.h + 52, line.sources.length * 22 + 44)
      cards.set(line.id, { line, x, y, w, h, at: t.at }); y += h + 12
      const mine = new Map<string, (typeof boxes)[number]>()
      for (const s of v.supplies.filter((q) => q.line === line.id)) {
        const p = t.at.get(s.step)!, b = mine.get(s.model) ?? { id: s.model, name: s.modelName, files: s.files, x: p.x, y: 0, w: 0, h: 0, to: [] }
        const free = clear(t.at, p); b.to.push({ x: free ?? p.x + 12, y: p.y + 20, via: free === null ? x + src + 4 : null }); mine.set(s.model, b)
      }
      if (mine.size) {
        y += 22
        let x0 = fx + 14
        const list = [...mine.values()].sort((a, b) => a.to[0]!.x - b.to[0]!.x)
        const need = list.map((b) => Math.max(textWidth(b.name, 13) + 30, ...b.files.map((q) => textWidth(q.name + (q.by ? '' : ' · 만든 학습 기록 없음'), 12) + 40), b.files.length ? 0 : 150))
        list.forEach((b, i) => {
          const rest = need.slice(i).reduce((a, n) => a + n + 14, 0)
          b.w = need[i]!; b.h = 30 + Math.max(1, b.files.length) * 19
          b.x = Math.max(x0, Math.min(b.to[0]!.x - b.w / 2, fx + fw - 14 - rest + 14)); b.y = y; x0 = b.x + b.w + 14
        })
        boxes.push(...list); y += Math.max(...list.map((b) => b.h)) + 20
      }
    }
    frames.push({ part: f.part, y: top, h: y - top, trains }); y += 26
  }
  serve.forEach((f) => place(f, false)); train.forEach((f) => place(f, true))
  const H = Math.max(y - 20, lift + 10 + Math.max(v.callers.length, v.used.length) * 82)
  const side = new Map<string, { x: number; y: number; w: number; h: number }>()
  const put = (ps: Part[], x: number, w: number) => ps.forEach((p, i) => side.set(p.id, { x, y: 10 + lift + i * 82, w, h: 68 }))
  put(v.callers, 0, 146); put(v.used, W - 164, 164)
  const frameY = (id: string) => { const f = frames.find((q) => q.part?.id === id); return f ? f.y + 18 : null }
  const wireAt = new Map<string, number>()
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="fig" role="group" aria-label="전체 구성">
      {frames.map((f, i) => <g key={i}>
        <rect x={fx + 0.5} y={f.y} width={fw - 1} height={f.h} rx="6" className={`frame ${f.trains ? 'train' : ''}`} />
        {f.part ? <G id={f.part.id} label={f.part.name} pick={pick} on={on === f.part.id}><rect x={fx + 10} y={f.y + 7} width={textWidth(f.part.name, 13.5) + 12} height="23" rx="4" className="wash" /><T x={fx + 16} y={f.y + 23} c="t3">{f.part.name}</T>
          <T x={fx + 26 + textWidth(f.part.name, 13.5)} y={f.y + 23} c="s">{[KIND[f.part.kind], f.part.tech].filter(Boolean).join(' · ')}</T></G>
          : <T x={fx + 16} y={f.y + 23} c="t3">{f.trains ? '학습' : ''}<tspan className="s" dx="8">{f.trains ? '실행하는 곳은 적혀 있지 않음' : ''}</tspan></T>}
      </g>)}
      {v.wires.map((w) => {
        const a = side.get(w.from), b = side.get(w.to), ay = a ? a.y + 30 : frameY(w.from), by = b ? b.y + 30 : frameY(w.to)
        if (ay === null || by === null) return null
        const n = wireAt.get(w.to) ?? 0; wireAt.set(w.to, n + 1)
        const x1 = a ? a.x + a.w : fx + fw, x2 = b ? b.x : fx, y2 = by + n * 9 - 4
        if (a && b && a.x === b.x) { const down = b.y > a.y; return <Arrow key={w.from + w.to} d={`M${a.x + 24} ${down ? a.y + a.h : a.y}V${down ? b.y - 2 : b.y + b.h + 2}`} /> }
        if (a && b) { const k = over.indexOf(w), first = b.y < 20 + lift; return <Arrow key={w.from + w.to} d={`M${a.x + a.w - 20 - k * 10} ${a.y}V${4 + k * 8}H${first ? b.x + 40 + k * 10 : W - 2}${first ? `V${b.y + 1}` : `V${b.y + 30}H${b.x + b.w + 1}`}`} /> }
        return <Arrow key={w.from + w.to} d={`M${x1} ${ay}H${(x1 + x2) / 2 + n * 5}V${y2}H${x2 - 2}`} />
      })}
      {[...v.callers, ...v.used].map((p) => { const s = side.get(p.id)!; return <G key={p.id} id={p.id} label={p.name} pick={pick} on={on === p.id}>
        {p.kind === 'store' ? <path className="box store" d={`M${s.x} ${s.y + 7}a${s.w / 2} 7 0 0 1 ${s.w} 0v${s.h - 14}a${s.w / 2} 7 0 0 1 ${-s.w} 0zM${s.x} ${s.y + 7}a${s.w / 2} 7 0 0 0 ${s.w} 0`} /> : <rect x={s.x + 0.5} y={s.y} width={s.w - 1} height={s.h} rx="5" className={`box ${p.kind === 'external' ? 'ext' : ''}`} />}
        <Lines x={s.x + 12} y={s.y + (p.kind === 'store' ? 30 : 23)} lines={wrap(p.name, s.w - 22, 13, 2)} c="t3" /><T x={s.x + 12} y={s.y + (p.kind === 'store' ? 47 : 42) + (wrap(p.name, s.w - 22, 13, 2).length - 1) * 14} c="s">{wrap([p.tech || KIND[p.kind]].filter(Boolean).join(''), s.w - 20, 12, 1)[0]}</T><Flagged x={s.x + s.w - 6} y={s.y + 6} flag={p.flag} /></G> })}
      {[...cards.values()].map((c) => <g key={c.line.id}>
        <G id={c.line.id} label={`${c.line.name} 열기`} pick={pick} on={on === c.line.id}><rect x={c.x} y={c.y} width={c.w} height={c.h} rx="5" className="box" />
          <T x={c.x + 14} y={c.y + 24} c="t1">{c.line.name}</T><Flagged x={c.x + c.w - 8} y={c.y + 9} flag={c.line.flag} /></G>
        {c.line.sources.map((s, i) => <G key={s.id} id={s.id} label={s.name} pick={pick} on={on === s.id}><rect x={c.x + 10} y={c.y + 37 + i * 22} width={SRC - 22} height="21" rx="3" className="wash" /><DataMark x={c.x + 14} y={c.y + 41 + i * 22} kind={s.kind} /><T x={c.x + 33} y={c.y + 52 + i * 22} c="d">{wrap(s.name, SRC - 50, 12.5, 1)[0]}</T></G>)}
        {c.line.sources.length > 0 && c.line.words.length > 0 && <Arrow c="data" d={`M${c.x + SRC - 10} ${c.y + 48}H${c.x + SRC + 8}`} />}
        {c.line.words.map((w, i) => { const p = c.at.get(w.id)!, next = c.line.words[i + 1] && c.at.get(c.line.words[i + 1]!.id)
          return <g key={w.id}><G id={w.id} label={w.name} pick={pick} on={on === w.id}><rect x={p.x} y={p.y - 2} width={p.w} height="22" rx="3" className={`word ${w.models.length ? 'learn' : w.objective ? 'goal' : ''}`} /><T x={p.x + 6} y={p.y + 13.5} c="w">{w.name}</T></G>
            {w.row && <T x={c.x + (c.line.sources.length ? SRC : 0) + 14} y={p.y + 13.5} c="s">{w.row}</T>}
            {next && c.line.words[i + 1]!.joined && <path d={`M${p.x + p.w + 7} ${p.y + 5}l5 4-5 4`} className="tick" />}</g> })}
      </g>)}
      {boxes.map((b) => <g key={b.id + b.y}>
        {b.to.map((p, i) => <Arrow key={i} c="learn" d={p.via !== null ? `M${b.x + 14} ${b.y}V${b.y - 10}H${p.via}V${p.y + 6}H${p.x}V${p.y + 1}` : `M${Math.max(b.x + 10, Math.min(p.x, b.x + b.w - 10))} ${b.y}${p.x < b.x + 10 || p.x > b.x + b.w - 10 ? `V${b.y - 10}H${p.x}` : ''}V${p.y + 2}`} />)}
        {b.files.map((f, i) => { const c = f.by && cards.get(f.by); return c ? <Arrow key={f.id} c="learn" d={`M${b.x + b.w - 14 - i * 12} ${c.y}V${b.y + b.h + 2}`} /> : null })}
        <G id={b.id} label={`${b.name}, 모델`} pick={pick} on={on === b.id}><rect x={b.x} y={b.y} width={b.w} height={b.h} rx="5" className="box learn" /><T x={b.x + 12} y={b.y + 20} c="t3">{b.name}</T></G>
        {b.files.length ? b.files.map((f, i) => <G key={f.id} id={f.id} label={f.name} pick={pick} on={on === f.id}><rect x={b.x + 6} y={b.y + 26 + i * 19} width={b.w - 12} height="18" rx="3" className="wash" /><rect x={b.x + 13} y={b.y + 31 + i * 19} width="8" height="8" className="chip" /><T x={b.x + 28} y={b.y + 39 + i * 19} c="s">{f.name}{f.by ? '' : ' · 만든 학습 기록 없음'}</T></G>) : <T x={b.x + 12} y={b.y + 39} c="s">파일 기록 없음</T>}
      </g>)}
    </svg>
  )
}
