import type { Order } from '../query/types'
import { sideOf, type ProcessView, type Stage } from '../projection/process'
import { stack } from '../projection/flow'
import type { RunView } from '../projection/run'
import { Arrow, DataMark, Flagged, G, Lines, T, W, textWidth, wrap, type Pick } from './svg'

const PAD = 11, RAIL = 27
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}초` : v >= 10 ? `${Math.round(v)}ms` : `${v.toFixed(1)}ms`)

export function ProcessFigure({ v, pick, on, run, item, onItem, all }: { v: ProcessView; all: boolean; pick: Pick; on: string | null; run: RunView | null; item: string | null; onItem: (i: string) => void }) {
  const f = v.flow, gut = 0
  const loose = f.loose.map((id, i) => ({ id, col: i, lane: f.lanes }))
  const cols = Math.max(f.cols, loose.length, 1), cw = Math.min(cols < 5 ? 262 : 190, (W - gut) / cols), bw = cw - PAD * 2
  const spots = [...f.spots, ...loose], at = new Map(spots.map((s) => [s.id, s]))
  const X = (c: number) => gut + c * cw + PAD, C = (id: string) => X(at.get(id)!.col) + bw / 2
  const ranHere = run && spots.some((s) => run.ran.has(s.id))
  const body = (s: Stage) => {
    const name = wrap(s.name, bw - 18, 13.5, 4), inner = s.inner.slice(0, 5).map((i) => wrap(i.name, bw - 24, 12, 2))
    const facts = s.facts.flatMap((q) => wrap(`${q.name} ${q.text}`, bw - 18, 12, 2, true)), models = s.models.map((m) => wrap(m.name, bw - 26, 12, 2))
    return { name, inner, facts, models, more: s.inner.length - inner.length, h: 16 + name.length * 17 + (inner.reduce((a, l) => a + l.length, 0) + facts.length) * 16 + (inner.length || facts.length ? 6 : 0) + models.reduce((a, m) => a + m.length * 15 + 6, 0) + (ranHere ? 24 : 0) + 4 }
  }
  const view = new Map(spots.map((s) => [s.id, body(v.stages.get(s.id)!)]))
  const rows = (b: ReturnType<typeof body>) => b.inner.reduce((a, l) => a + l.length, 0)
  const lanes = f.lanes + (loose.length ? 1 : 0), laneH = Array.from({ length: lanes }, (_, l) => Math.max(0, ...spots.filter((s) => s.lane === l).map((s) => view.get(s.id)!.h)))
  const side = sideOf(v, on, all), arcs = stack(side.filter((o) => o.from !== o.to).map((o) => ({ ...o, a: C(o.from), b: C(o.to) })))
  const top = (arcs.length ? (Math.max(...arcs.map((a) => a.level)) + 1) * 24 + 10 : 4) + (v.folded ? 22 : 0) + (side.some((o) => o.from === o.to) ? 18 : 0) + (!f.lanes ? 18 : f.main.some((o) => o.when && at.get(o.from)!.lane === 0 && at.get(o.to)!.lane === 0) ? 16 : 6)
  const laneY = laneH.reduce<number[]>((a, _, i) => [...a, i ? a[i - 1]! + laneH[i - 1]! + (i === f.lanes ? 40 : 26 + 14 * Math.max(0, ...f.main.filter((o) => o.when && at.get(o.to)!.lane === i).map((o) => wrap(o.when!, bw + 10, 12, 2).length))) : top], [])
  const Y = (id: string) => laneY[at.get(id)!.lane]!, Hh = (id: string) => view.get(id)!.h
  const railY = laneY[lanes - 1]! + laneH[lanes - 1]! + 34, ry = (i: number) => railY + i * RAIL
  // 한 단계가 닿는 데이터마다 내려오는 자리를 나눈다
  const touch = new Map<string, string[]>()
  v.rails.forEach((r) => [...r.from, ...r.to].forEach((s) => touch.set(s, [...(touch.get(s) ?? []), r.id])))
  const drop = (s: string, r: string) => { const t = touch.get(s)!, k = t.indexOf(r); return X(at.get(s)!.col) + (bw * (k + 1)) / (t.length + 1) }
  const blocked = (s: string) => spots.some((q) => q.col === at.get(s)!.col && q.lane > at.get(s)!.lane)
  const stem = (s: string, r: string, y: number, up: boolean) => {
    const y0 = Y(s) + Hh(s), x = drop(s, r), k = touch.get(s)!.indexOf(r), g = X(at.get(s)!.col) - 4 - k * 4
    if (!blocked(s)) return { x, d: up ? `M${x} ${y}V${y0 + 2}` : `M${x} ${y0}V${y}` }
    return { x: g, d: up ? `M${g} ${y}V${y0 - 12 - k * 7}H${g + 4 + k * 4 - 1}` : `M${g + 4 + k * 4} ${y0 - 12 - k * 7}H${g}V${y}` }
  }
  const counts = (id: string) => ({ when: f.side.filter((o) => o.from === id && o.when).length, loop: f.side.filter((o) => o.from === id && o.loop).length, skip: f.side.filter((o) => o.from === id && !o.when && !o.loop).length })
  const H0 = v.rails.length ? ry(v.rails.length - 1) + 18 : railY - 18
  const items = ranHere && run.items.size ? [...run.items] : [], H = H0 + (items.length ? 236 : 0)
  const label = (o: Order) => o.when ?? o.loop ?? ''
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="fig" role="group" aria-label={`${v.name}의 처리 단계와 데이터`}>
      {f.main.map((o) => { const a = at.get(o.from)!, b = at.get(o.to)!, same = a.lane === b.lane
        const x1 = X(a.col) + bw, x2 = X(b.col), y1 = Y(a.id) + 22, y2 = Y(b.id) + 22
        const mx = b.col - a.col > 1 && a.lane > b.lane ? x2 - PAD : x1 + PAD
        const go = b.col - a.col > 1 && !same && a.lane > b.lane ? `M${x1} ${y1}H${mx}V${y2 + 14}H${x2 - 2}` : same ? `M${x1} ${y1}H${x2 - 2}` : `M${x1} ${y1 + 8}H${mx}V${y2}H${x2 - 2}`
        return <g key={o.from + o.to}><Arrow d={go} c={o.when ? 'when' : ''} />{o.when && <Lines x={same ? x1 : x2 - 1} y={same ? Y(a.id) - 8 : y2 - 24 - 14 * (wrap(o.when, bw, 12, 2).length - 1)} lines={wrap(o.when, bw + 10, 12, 2)} gap={14} c="s halo" />}</g> })}
      {arcs.map((o) => { const y = top - (v.folded ? 22 : 0) - 8 - o.level * 24, w = Math.abs(o.b - o.a), d = o.b > o.a ? 9 : -9
        return <g key={o.from + o.to + label(o)}><Arrow c={o.loop ? 'loop' : o.when ? 'when' : ''} d={`M${o.a + d} ${Y(o.from) - 2}V${y + 6}Q${o.a + d} ${y} ${o.a + d * 1.7} ${y}H${o.b - d * 1.7}Q${o.b - d} ${y} ${o.b - d} ${y + 6}V${Y(o.to) - 3}`} />
          <T x={(o.a + o.b) / 2} y={y + 4} mid c="s halo">{wrap(`${o.loop ? '되돌아감: ' : ''}${label(o)}`, Math.max(w - 40, 150), 12, 1)[0]}</T></g> })}
      {side.filter((o) => o.from === o.to).map((o) => <g key={o.from}><Arrow c="loop" d={`M${C(o.from) - 22} ${Y(o.from) - 1}v-11h44v9`} /><T x={C(o.from) + 28} y={Y(o.from) - 8} c="s halo">{label(o)}</T></g>)}
      {loose.length > 0 && <T x={X(0)} y={laneY[f.lanes]! - 10} c="s">순서가 적혀 있지 않은 처리</T>}
      {(() => { const all = v.rails.map((r, i) => { const y = ry(i), hot = on === r.id || (on !== null && [...r.from, ...r.to].includes(on))
        const xs = [...r.from.map((s) => stem(s, r.id, y, false).x), ...r.to.map((s) => stem(s, r.id, y, true).x)], x1 = r.outside ? 0 : Math.min(...xs), end = Math.max(...xs), tw = textWidth(`${r.name} ${r.note}`, 12.5) + (r.outside ? 24 : 0), room = end - x1 > tw + 20, x2 = r.to.length ? end : Math.min(W - 8, Math.max(end + 40, end + textWidth(r.name + r.note, 12.5) + 44))
        const marks = <g key={r.id} className={`rail ${hot ? 'hot' : ''}`}>
          {r.from.map((s) => <Arrow key={s} c="data" head={false} d={stem(s, r.id, y, false).d} />)}{r.to.map((s) => <Arrow key={s} c="data" d={stem(s, r.id, y, true).d} />)}
          <Arrow c="data bold" head={!r.to.length} d={`M${x1} ${y}H${x2}`} />
          {r.from.map((s) => <rect key={s} x={stem(s, r.id, y, false).x - 4} y={y - 4} width="8" height="8" className="made" />)}{r.to.map((s) => <circle key={s} cx={stem(s, r.id, y, true).x} cy={y} r="3.4" className="took" />)}</g>
        return { marks, name: <G key={`n${r.id}`} id={r.id} label={`${r.name}, 데이터`} pick={pick} on={on === r.id}>{(() => { const lx = room || !r.to.length ? x1 + 9 : x2 + 10, ly = room || !r.to.length ? y - 5 : y + 4.5; return <><rect x={lx - 4} y={ly - 12} width={tw + 8} height="16" className={`under ${r.outside ? 'out' : ''}`} />{r.outside && <DataMark x={lx} y={ly - 11} kind={r.kind} />}<T x={lx + (r.outside ? 19 : 0)} y={ly} c="d halo">{r.name}{r.note && <tspan className="m" dx="6">{r.note}</tspan>}</T></> })()}</G> } })
        // 이름은 세로줄에 가려지지 않게 맨 위에
        return [...all.map((x) => x.marks), ...all.map((x) => x.name)] })()}
      {spots.map((s) => { const g = v.stages.get(s.id)!, b = view.get(s.id)!, x = X(s.col), y = Y(s.id), h = Hh(s.id), r = run?.ran.get(s.id), c = counts(s.id)
        let ty = y + 21 + b.name.length * 17
        const shape = g.kind === 'decision' ? `M${x + 9} ${y}H${x + bw - 9}L${x + bw} ${y + 9}V${y + h - 9}L${x + bw - 9} ${y + h}H${x + 9}L${x} ${y + h - 9}V${y + 9}Z` : `M${x} ${y}H${x + bw}V${y + h}H${x}Z`
        return <g key={s.id}>
          {v.folded && !side.length && (c.when > 0 || c.loop > 0) && <T x={x + bw / 2} y={y - 8} mid c="s">{[c.when && `조건 ${c.when}`, c.loop && `반복 ${c.loop}`].filter(Boolean).join(' · ')}</T>}
          <G id={s.id} label={g.name} pick={pick} on={on === s.id} c={ranHere && !r ? 'idle' : ''}>
            <path d={shape} className={`stage k-${g.kind} ${g.silent ? 'silent' : ''}`} />
            <Lines x={x + 10} y={y + 21} lines={b.name} gap={17} c="t2" /><Flagged x={x + bw - 4} y={y - 9} flag={g.flag} />
            {b.inner.map((n, i) => { const iy = ty + 16 * b.inner.slice(0, i).reduce((a, l) => a + l.length, 0); return <g key={i}><path d={`M${x + 10} ${iy + 4}h5`} className="tick" /><Lines x={x + 19} y={iy + 8} lines={n} c="s" />{i === b.inner.length - 1 && b.more > 0 && <T x={x + bw - 8} y={iy + 8 + (n.length - 1) * 16} end c="s halo">외 {b.more}</T>}</g> })}
            {(() => { ty += rows(b) * 16; return null })()}<Lines x={x + 10} y={ty + 8} lines={b.facts} c="m" />
            {b.models.map((m, i) => { const up = b.models.slice(i).reduce((t, q) => t + q.length * 15 + 6, 0), my = y + h - 4 - up - (ranHere ? 22 : 0); return <g key={i}><rect x={x + 7} y={my} width={bw - 14} height={m.length * 15 + 3} rx="3" className="tag" /><Lines x={x + 13} y={my + 13} lines={m} gap={15} c="p" /></g> })}
            {ranHere && <><rect x={x + 7} y={y + h - 8} width={bw - 14} height="3" className="track" />{r?.ms != null && run.total > 0 && <rect x={x + 7} y={y + h - 8} width={Math.max(2, ((bw - 14) * r.ms) / run.total)} height="3" className="bar" />}<T x={x + 8} y={y + h - 12} c="m">{r ? (r.ms === null ? '시간 기록 안 됨' : ms(r.ms)) + (r.times > 1 ? ` · ${r.times}번` : '') : '돌지 않음'}</T></>}
          </G></g> })}
      {items.length > 0 && <Paths {...{ items, item, onItem, C, y0: H0 + 52, run: run!, ids: f.spots.map((s) => s.id) }} />}
    </svg>
  )
}

/** 항목마다 선 하나. 높이가 순위이고, 선이 끊긴 곳에서 빠졌다. */
function Paths({ items, item, onItem, C, y0, run, ids }: { items: [string, RunView['items'] extends Map<string, infer V> ? V : never][]; item: string | null; onItem: (i: string) => void; C: (id: string) => number; y0: number; run: RunView; ids: string[] }) {
  const cols = ids.filter((i) => run.counts.has(i)), max = Math.max(2, ...items.flatMap(([, v]) => [...v.path.values()].map((p) => p.rank ?? 0)))
  const ry = (r: number) => y0 + 150 * Math.pow((r - 1) / (max - 1), 0.5)
  const line = (v: (typeof items)[number][1]) => { let last: number | null = null; return cols.flatMap((c) => { const p = v.path.get(c); if (!p || p.in === false && p.out !== true) return []; const y = p.rank ? ry(p.rank) : last; if (y === null) return []; last = y; return [{ c, x: C(c), y, out: p.out, rank: p.rank }] }) }
  const path = (q: { x: number; y: number }[]) => q.map((p, i) => (i ? `C${(q[i - 1]!.x + p.x) / 2} ${q[i - 1]!.y} ${(q[i - 1]!.x + p.x) / 2} ${p.y} ${p.x} ${p.y}` : `M${p.x} ${p.y}`)).join('')
  const lastCol = cols[cols.length - 1]!, drawn = items.map(([id, v]) => ({ id, v, q: line(v) })), me = drawn.find((d) => d.id === item)
  return <g>
    <T x={0} y={y0 - 26} c="t3">항목이 지나간 길<tspan className="s" dx="8">선 하나가 항목 하나. 높이가 순위이고, 끊긴 곳에서 빠졌습니다.</tspan></T>
    {[...new Set([1, Math.round(max / 8), max])].map((r) => <T key={r} x={C(cols[0]!) - 52} y={ry(r) + 4} c="s" end>{r}위</T>)}
    {cols.map((c) => <g key={c}><path d={`M${C(c)} ${y0 - 6}V${y0 + 156}`} className="axis" /><T x={C(c)} y={y0 + 174} mid c="m">{run.counts.get(c)}개</T></g>)}
    {drawn.map((d) => <path key={d.id} d={path(d.q)} className={`path ${d.v.path.get(lastCol)?.out ? 'kept' : ''}`} />)}
    {drawn.map((d) => <path key={d.id} d={path(d.q)} className="path-hit" onClick={() => onItem(d.id)}><title>{d.v.label}</title></path>)}
    {me && <g className="me"><path d={path(me.q)} className="path under-me" /><path d={path(me.q)} className="path mine" />{me.q.map((p) => <g key={p.c}><circle cx={p.x} cy={p.y} r="4.5" className={p.out === false ? 'gone' : ''} />{p.rank && <T x={p.x + 9} y={p.y - 7} c="m halo">{p.rank}위</T>}{p.out === false && <T x={p.x + 9} y={p.y + 15} c="e halo">빠짐</T>}</g>)}</g>}
  </g>
}

/** 위 단계는 이름만 남긴 띠가 되고, 지금 연 곳에서 아래 그림으로 이어진다. */
export function Strip({ v, pick, open }: { v: ProcessView; pick: Pick; open: string }) {
  // 옆 줄은 아래에 둔다. 나란히 놓으면 순서로 읽히기 때문이다
  const spots = [...v.flow.spots, ...v.flow.loose.map((id, i) => ({ id, col: i, lane: v.flow.lanes }))], cw = W / Math.max(1, ...spots.map((s) => s.col + 1))
  const lanes = Math.max(...spots.map((s) => s.lane)) + 1, hs = Array.from({ length: lanes }, (_, l) => (spots.some((s) => s.lane === l && wrap(v.stages.get(s.id)!.name, cw - 14, 12.5, 2).length > 1) ? 38 : 26)), top = hs.map((_, l) => hs.slice(0, l).reduce((a, h) => a + h + 4, 2))
  const H = top[lanes - 1]! + hs[lanes - 1]!, me = spots.find((s) => s.id === open)
  return <svg viewBox={`0 0 ${W} ${H + 20}`} className="fig strip" role="group" aria-label={`${v.name} 안에서의 위치`}>
    {me && <path d={`M${me.col * cw + 1} ${top[me.lane]! + hs[me.lane]!}L0 ${H + 20}H${W}L${(me.col + 1) * cw - 7} ${top[me.lane]! + hs[me.lane]!}Z`} className="wedge" />}
    {spots.map((s, i) => { const nm = v.stages.get(s.id)!.name, ls = wrap(nm, cw - 14, 12.5, 2), x = s.col * cw, y = top[s.lane]!, h = hs[s.lane]!, prev = v.flow.main.some((o) => o.to === s.id && spots.some((p) => p.id === o.from && p.lane === s.lane))
      return <g key={s.id}><G id={s.id} label={nm} pick={pick} on={s.id === open}><rect x={x + 1} y={y} width={cw - 8} height={h} rx="3" className={`seg ${s.lane === v.flow.lanes ? 'loose' : ''}`}>{s.lane === v.flow.lanes && <title>순서가 적혀 있지 않은 처리</title>}</rect><Lines x={x + cw / 2 - 3} y={y + h / 2 + 4.5 - (ls.length - 1) * 7.5} lines={ls} gap={15} mid c="w" /></G>{prev && i >= 0 && <path d={`M${x - 5} ${y + h / 2 - 4}l4 4-4 4`} className="tick" />}</g> })}
  </svg>
}
