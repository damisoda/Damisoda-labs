import type { Id, Port } from '../query/types'
import type { LearningView } from '../projection/learning'
import { artifactOf, type Cell, type TensorView } from '../projection/tensor'
import { factText, flagOf, shownFacts } from '../projection/facts'
import { Arrow, DataMark, Flagged, G, Lines, T, Tensor, W, shapeText, tensorSize, textWidth, wrap, type Pick } from './svg'

/** 위에서 아래로 추론의 연산, 파일, 학습. 학습이 만든 파일이 연산의 파라미터로 올라간다. */
export function ModelFigure({ tensor, learn, pick, on }: { tensor: TensorView | null; learn: LearningView | null; pick: Pick; on: string | null }) {
  const parts: React.ReactNode[] = [], drops: { x: number; y: number; file: Id | null }[] = []
  let y = 0, low = { x: 0, y: 0 }
  const files = learn?.files ?? []
  if (tensor) {
    parts.push(<T key="h1" x={0} y={18} c="band">{learn ? '추론' : '연산'}</T>)
    y = 44
    const per = tensor.cells.length > 4 ? 4 : tensor.cells.length
    for (let r = 0; r < tensor.cells.length; r += per) y = cells(tensor.cells.slice(r, r + per), y, r > 0) + 14
    // 파라미터가 적혀 있지 않은 연산도 모델을 쓰면 파일과 잇는다
    if (!drops.length && learn && files.length) parts.push(<Arrow key="uses" c="learn" d={`M${low.x} ${y + 14}V${low.y + 2}`} />, <T key="np" x={low.x + 9} y={y + 6} c="s">파라미터별 모양은 적혀 있지 않음</T>)
  }
  function cells(list: Cell[], y0: number, cont: boolean): number {
    const mid = y0 + 44, n = list.length
    const first = list[0]!.takes, inW = first.length ? Math.max(...first.map((p) => Math.max(tensorSize(p).w, textWidth(shapeText(p), 12, true))), 64) + 24 : cont ? 18 : 0
    const outW = list.map((c) => Math.max(...c.gives.map((p) => tensorSize(p).w), 52)), cw = Math.min(330, (W - inW - outW.reduce((a, b) => a + b + 38, 0)) / n)
    let x = 0, deep = y0
    const col = (ps: Port[], px: number, tone: string) => { const max = ps.length > 2 ? 30 : 62, hs = ps.map((p) => Math.max(tensorSize(p, max).h, 14) + 38), all = hs.reduce((a, b) => a + b, 0); let ty = Math.max(y0 - 8, mid - all / 2 + 6)
      return ps.map((p, i) => { const s = tensorSize(p, max), here = ty; ty += hs[i]!; deep = Math.max(deep, ty)
        return <g key={p.name}><Tensor x={px} y={here} p={p} tone={tone} max={max} /><T x={px} y={here + s.h + 15} c="m2">{p.name}</T><T x={px + textWidth(p.name, 12.5, true) + 5} y={here + s.h + 15} c="m">{''}</T><T x={px} y={here + s.h + 29} c="m">{shapeText(p)}</T></g> }) }
    if (first.length) parts.push(<g key={`in${y0}`}>{col(first, 0, 'data')}</g>)
    x = inW
    list.forEach((c, i) => {
      const expr = c.expr ? wrap(c.expr.text, cw - 26, 12.5, 5, true) : [], name = wrap(c.name, cw - 24, 13.5, 2)
      const extra = i > 0 ? c.takes : [], h = 20 + name.length * 17 + expr.length * 17 + (c.consts.length + extra.length) * 17 + 6, top = Math.max(y0 - 6, mid - h / 2)
      parts.push(<Arrow key={`a${c.id}`} c="data" d={`M${x - (i || first.length || cont ? 16 : 0)} ${mid}H${x + 6}`} />)
      parts.push(<G key={c.id} id={c.id} label={c.name} pick={pick} on={on === c.id}><rect x={x + 8} y={top} width={cw - 10} height={h} rx="4" className="box op" /><Lines x={x + 19} y={top + 21} lines={name} gap={17} c="t2" /><Lines x={x + 19} y={top + 23 + name.length * 17} lines={expr} gap={17} c="x" />
        {[...extra, ...c.consts].map((p, k) => <T key={p.name} x={x + 19} y={top + 25 + (name.length + expr.length + k) * 17} c="m">{p.name} {shapeText(p)}</T>)}</G>)
      deep = Math.max(deep, top + h); low = { x: x + 30, y: top + h }
      // 파라미터: 아래 파일에서 올라온다
      let px = x + 18
      const py = Math.max(top + h, mid + 34) + 20
      c.params.forEach((p) => { const s = tensorSize(p, 46), tw = Math.max(s.w, textWidth(`${p.name} ${shapeText(p)}`, 12, true)) + 10
        parts.push(<g key={c.id + p.name}><Arrow c="learn" d={`M${px + 8} ${py - 2}V${top + h + 2}`} /><Tensor x={px} y={py} p={p} tone="learn" max={46} /><T x={px} y={py + s.h + 14} c="m2 p">{p.name}</T><T x={px} y={py + s.h + 28} c="m">{shapeText(p)}</T></g>)
        drops.push({ x: px + 8, y: py + s.h + 34, file: artifactOf(p) }); deep = Math.max(deep, py + s.h + 36); px += Math.max(44, Math.min(tw, (cw - 20) / c.params.length)) })
      x += cw
      parts.push(<Arrow key={`b${c.id}`} c="data" d={`M${x - 1} ${mid}H${x + 16}`} />, <g key={`o${c.id}`}>{col(c.gives, x + 20, 'data')}</g>)
      x += outW[i]! + 38
    })
    return deep
  }
  // ── 파일 ──
  const bar = new Map<Id, number>()
  if (learn) {
    const closed = learn.train === null
    if (tensor) y += 14
    parts.push(<G key="model" id={learn.model.id} label={learn.model.name} pick={pick} on={on === learn.model.id}><rect x="0" y={y} width="150" height={Math.max(1, files.length) * 42 - 6} rx="5" className="box learn" /><Lines x={12} y={y + 23} lines={wrap(learn.model.name, 130, 13.5, 2)} gap={16} c="t2" /><Flagged x={146} y={y + 4} flag={flagOf(learn.model)} /></G>)
    files.forEach((f, i) => { const fy = y + i * 42; bar.set(f.id, fy)
      const role = f.role === 'base' ? '기반' : f.role === 'adapter' ? '어댑터' : f.role
      parts.push(<G key={f.id} id={f.id} label={f.name} pick={pick} on={on === f.id}><path d={`M150 ${fy + 18}H166`} className="line learn" /><rect x="166" y={fy} width={W - 167} height="36" rx="4" className={`file ${f.madeBy ? 'made-here' : ''}`} /><rect x="178" y={fy + 13} width="10" height="10" className="chip" /><T x={196} y={fy + 23} c="t2">{f.name}<tspan className="s" dx="8">{[f.kind === 'checkpoint' ? '체크포인트' : f.kind === 'adapter' ? '' : f.kind, role].filter(Boolean).join(' · ')}</tspan><tspan className="s" dx="14">{f.madeBy ? '아래 학습이 만든 파일' : f.closed ? '외부에서 가져옴. 학습 정보 비공개' : '만든 학습 기록 없음'}</tspan></T></G>) })
    if (!files.length) parts.push(<T key="nofile" x={166} y={y + 22} c="s">모델 파일이 적혀 있지 않습니다.</T>)
    drops.forEach((d, i) => { const to = d.file ? bar.get(d.file) : files.length ? y : undefined; if (to !== undefined) parts.unshift(<path key={`d${i}`} d={`M${d.x} ${d.y}V${to}`} className="line learn" />) })
    y += Math.max(1, files.length) * 42 + 4
    learn.evals.forEach((e) => { const fs = shownFacts(e, 9, 40).filter((q) => q.name !== 'queries'), text = fs.slice(0, 4).map((q) => `${q.name} ${q.text}`).join('   ')
      parts.push(<G key={e.id} id={e.id} label={e.name} pick={pick} on={on === e.id}><rect x="166" y={y - 2} width={W - 167} height="24" rx="3" className="wash" /><T x={178} y={y + 14} c="t3">평가</T><T x={212} y={y + 14} c="w">{e.name}</T><T x={212 + textWidth(e.name, 13) + 14} y={y + 14} c="m">{text}{fs.length > 4 ? `   외 ${fs.length - 4}개` : ''}</T><Flagged x={W - 26} y={y + 1} flag={flagOf(e)} /></G>); y += 26 })
    if (closed) { parts.push(<T key="why" x={0} y={y + 24} c="w">{learn.why}</T>); y += 40 } else y = training(learn, y + 30, bar)
  }
  return <svg viewBox={`0 -4 ${W} ${y + 10}`} className="fig" role="group" aria-label="연산, 파일, 학습">{parts}</svg>

  // ── 학습 ──
  function training(l: LearningView, y0: number, bars: Map<Id, number>): number {
    const t = l.train!, k: React.ReactNode[] = []
    k.push(<g key="h"><T x={0} y={y0 + 4} c="band">학습</T>{t.pipe && <G id={t.pipe.id} label={t.pipe.name} pick={pick} on={on === t.pipe.id}><rect x="38" y={y0 - 12} width={textWidth(t.pipe.name, 13) + 12} height="22" rx="3" className="wash" /><T x={44} y={y0 + 4} c="w">{t.pipe.name}</T></G>}</g>)
    // 윗줄: 자료와 준비
    const top = y0 + 26, LX = 0, LW = 168
    let dy = top
    const mids: number[] = []
    t.data.forEach((d) => { const ls = d.facts.flatMap((f) => wrap(`${f.name} ${f.text}`, LW - 22, 12, 2, true)), nm = wrap(d.name, LW - 40, 13, 2), h = 14 + nm.length * 16 + ls.length * 15 + 4
      k.push(<G key={d.id} id={d.id} label={d.name} pick={pick} on={on === d.id}><rect x={LX} y={dy} width={LW} height={h} rx="4" className="box data" /><DataMark x={LX + 10} y={dy + 9} kind={at(d.id)} /><Lines x={LX + 30} y={dy + 20} lines={nm} c="t2" /><Lines x={LX + 12} y={dy + 22 + nm.length * 16} lines={ls} gap={15} c="m" /></G>); mids.push(dy + Math.min(h / 2, 22)); dy += h + 10 })
    if (!t.data.length) { k.push(<T key="nd" x={0} y={top + 20} c="s">학습 데이터가 적혀 있지 않음</T>); dy = top + 34 }
    const n = Math.max(1, t.prep.length), px0 = LW + 26, room = W - px0 - 24, bw = Math.min(270, (room - (n - 1) * 22) / n)
    const prep = t.prep.map((b) => ({ b, nm: wrap(b.name, bw - 22, 13.5, 2), fs: b.facts.flatMap((f) => wrap(`${f.name}: ${f.text}`, bw - 22, 12, 3)) }))
    const ph = Math.max(40, ...prep.map((p) => 14 + p.nm.length * 17 + p.fs.length * 15 + 8))
    prep.forEach((p, i) => { const x = px0 + i * (bw + 22)
      k.push(i && t.next.some((o) => o.from === prep[i - 1]!.b.id && o.to === p.b.id) ? <Arrow key={`pa${i}`} d={`M${x - 22} ${top + 22}H${x - 2}`} /> : null, <G key={p.b.id} id={p.b.id} label={p.b.name} pick={pick} on={on === p.b.id}><rect x={x} y={top} width={bw} height={ph} rx="4" className="box" /><Lines x={x + 11} y={top + 21} lines={p.nm} gap={17} c="t2" /><Lines x={x + 11} y={top + 24 + p.nm.length * 17} lines={p.fs} gap={15} c="s" /></G>) })
    // 자료를 실제로 읽는 준비 단계로만 잇는다
    let under = 0
    t.data.forEach((d, i) => prep.forEach((p, j) => { if (!p.b.takes.includes(d.id)) return
      const y = mids[i]!, x = px0 + j * (bw + 22)
      if (j === 0 && y < top + ph - 6) { k.push(<Arrow key={d.id + j} c="data" d={`M${LW} ${y}H${x - 2}`} />); return }
      const g = LW + 9 + under * 5, by = top + ph + 12 + under * 8; under++
      k.push(<Arrow key={d.id + j} c="data" d={`M${LW} ${y}H${g}V${by}H${x + 24 + under * 8}V${top + ph + 2}`} />) }))
    const lastX = prep.length ? px0 + (prep.length - 1) * (bw + 22) : 0, rowB = Math.max(dy - 10, top + ph + 8)
    if (!t.loss) { k.push(<T key="nl" x={0} y={rowB + 30} c="s">목적함수가 적혀 있지 않음</T>); parts.push(...k); return rowB + 44 }
    // 준비 단계가 없으면 자료가 어디로 들어가는지 잇지 않고 말로 적는다
    if (!prep.length) t.data.forEach((d, i) => { if (!d.step) k.push(<T key={`ns${d.id}`} x={px0} y={mids[i]! + 4} c="s">이 학습이 읽는 데이터. 어느 단계가 읽는지는 적혀 있지 않음</T>) })
    // 아랫줄: 모델 → 예측 → 손실 ← 정답, 손실 → 갱신 → 모델
    const y1 = rowB + (prep.length ? 62 : 26), ls = t.loss, mx = 0, mw = 186, lx = 330, lw = 436, ux = 810, uw = 226
    const role = (r: string[]) => ls.ports.filter((p) => p.role && r.includes(p.role)), pred = role(['prediction']), goal = role(['target', 'mask', 'reference']), other = ls.ports.filter((p) => p.dir !== 'out' && !pred.includes(p) && !goal.includes(p))
    const expr = ls.expr ? wrap(ls.expr, lw - 30, 13, 4, true) : [], inH = Math.max(0, ...ls.ports.filter((p) => p.dir !== 'out').map((p) => tensorSize(p, 46).h)) + (ls.ports.some((p) => p.role || p.dir === 'const') ? 36 : 20)
    const nm = wrap(ls.name, lw - 30, 14.5, 2), usedH = ls.used.length ? 22 : 0, lh = 20 + nm.length * 18 + inH + 12 + expr.length * 18 + usedH + ls.facts.length * 16 + 12, mid = y1 + Math.min(lh / 2, 70)
    k.push(<G key={ls.id} id={ls.id} label={ls.name} pick={pick} on={on === ls.id}><rect x={lx} y={y1} width={lw} height={lh} rx="5" className="box goal" /><Lines x={lx + 15} y={y1 + 25} lines={nm} gap={18} c="t1" />
      {(() => { let x = lx + 15; const py = y1 + 22 + nm.length * 18; const draw = (p: Port, tone: string, tag: string) => { const s = tensorSize(p, 46), w = Math.max(s.w, textWidth(`${p.name} ${shapeText(p)}`, 12, true), textWidth(tag, 12)) + 22, here = x; x += w
        return <g key={p.name}><Tensor x={here} y={py} p={p} tone={tone} max={46} /><T x={here} y={py + s.h + 15} c="m2">{p.name} <tspan className="m">{shapeText(p)}</tspan></T><T x={here} y={py + s.h + 29} c={`s ${tone}`}>{tag}</T></g> }
        return [...pred.map((p) => draw(p, 'learn', '예측')), ...goal.map((p) => draw(p, 'goal', ({ target: '정답', mask: '가림', reference: '참조' }[p.role!] ?? '') + (p.dir === 'const' ? ', 안에서 만듦' : ''))), ...other.map((p) => draw(p, 'plain', p.dir === 'const' ? '안에서 만든 값' : ''))] })()}
      <Lines x={lx + 15} y={y1 + 44 + nm.length * 18 + inH} lines={expr} gap={18} c="x" />{usedH > 0 && <T x={lx + 15} y={y1 + 46 + nm.length * 18 + inH + expr.length * 18} c="t3">실제 학습에서 {ls.used.join(', ')}</T>}<Lines x={lx + 15} y={y1 + 46 + nm.length * 18 + inH + expr.length * 18 + usedH} lines={ls.facts.map((f) => wrap(`${f.name}: ${f.text}`, lw - 30, 12, 1)[0]!)} c="s" /></G>)
    if (!pred.length && !goal.length && other.length) k.push(<T key="nr" x={lx} y={y1 + lh + 17} c="s">어느 값이 예측이고 정답인지 적혀 있지 않습니다.</T>)
    // 모델
    k.push(<G key="m2" id={l.model.id} label={l.model.name} pick={pick} on={on === l.model.id}><rect x={mx} y={mid - 36} width={mw} height="72" rx="5" className="box learn" /><Lines x={mx + 14} y={mid - 12} lines={wrap(l.model.name, mw - 26, 14, 2)} gap={17} c="t2" /><T x={mx + 14} y={mid + 24} c="s">{learned(l)}</T></G>)
    k.push(<Arrow key="mp" c="learn" d={`M${mx + mw} ${mid}H${lx - 2}`} />, <T key="mpt" x={(mx + mw + lx) / 2} y={mid - 8} mid c="w p">{pred.length ? `예측 ${pred.map((p) => p.name).join(', ')}` : '모델의 출력'}</T>)
    if (prep.length) {
      const sx = lastX + bw / 2, ly = rowB + 30
      k.push(<Arrow key="in" c="data" d={`M${sx - 20} ${top + ph}V${ly - 8}H${mx + mw / 2}V${mid - 38}`} />, <T key="int" x={mx + mw / 2 + 8} y={ly + 8} c="d">입력</T>)
      // 손실이 안에서 만드는 정답은 준비 단계에서 오지 않는다
      const given = goal.filter((p) => p.role === 'target' && p.dir !== 'const')
      if (given.length) { const gx = lx + Math.min(lw - 40, 250); k.push(<Arrow key="go" c="goal" d={`M${sx} ${top + ph}V${ly + 2}H${gx}V${y1 - 2}`} />, <T key="got" x={gx + 8} y={ly + 20} c="w goal">정답 {given.map((p) => p.name).join(', ')}</T>) }
    }
    // 갱신
    let uy = y1
    const now = ([['코드의 기본값', true], ['지금 코드의 값', false]] as const).map(([tag, d]) => ({ tag, lines: wrap(shownFacts(t.pipe ?? undefined, 12, 30, (f) => !!f.code_default === d).map((f) => `${f.name} ${f.text}`).join(', '), uw - 22, 12, 5, true).filter(Boolean) })).filter((x) => x.lines.length), runUnknown = Object.entries(t.run?.facts ?? {}).filter(([, f]) => f.status === 'unknown').map(([n]) => n)
    t.update.forEach((b, i) => { const un = wrap(b.name, uw - 24, 13.5, 2), opt = b.kind === 'optimize' ? now : [], optH = opt.reduce((a, o) => a + 18 + o.lines.length * 15, 0), fs = b.facts.flatMap((f) => wrap(`${f.name}: ${f.text}`, uw - 24, 12, 2)), h = 16 + un.length * 17 + optH + fs.length * 15 + 6
      k.push(<Arrow key={`ua${i}`} d={i ? `M${ux + 40} ${uy - 18}V${uy - 2}` : `M${lx + lw} ${uy + 24}H${ux - 2}`} />, <G key={b.id} id={b.id} label={b.name} pick={pick} on={on === b.id}><rect x={ux} y={uy} width={uw} height={h} rx="4" className="box" /><Lines x={ux + 12} y={uy + 22} lines={un} gap={17} c="t2" />{opt.map((o, n) => { const oy = uy + 23 + un.length * 17 + opt.slice(0, n).reduce((a, q) => a + 18 + q.lines.length * 15, 0); return <g key={o.tag}><T x={ux + 12} y={oy} c="s">{o.tag}</T><Lines x={ux + 12} y={oy + 16} lines={o.lines} gap={15} c="m" /></g> })}<Lines x={ux + 12} y={uy + 24 + un.length * 17 + optH} lines={fs} gap={15} c="s" /></G>); uy += h + 18 })
    if (!t.update.length) { k.push(<T key="nu" x={ux} y={y1 + 24} c="s">갱신 방법이 적혀 있지 않음</T>); uy += 44 }
    const yb = Math.max(y1 + lh + (other.length ? 24 : 0), uy - 18, mid + 40) + 22
    if (t.update.length) { const u0 = ux + 20; k.push(<Arrow key="th" c="learn" d={`M${u0} ${uy - 18}V${yb}H${mx + mw / 2}V${mid + 38}`} />, <T key="tht" x={mx + mw / 2 + 12} y={yb - 7} c="w p">파라미터 갱신<tspan className="s" dx="8">{t.loops[0] ?? ''}</tspan></T>) }
    // 만든 파일로
    const made = l.files.filter((f) => f.madeBy), rx = W - 6
    made.forEach((f) => { const fy = bars.get(f.id)!; k.push(<Arrow key={`mk${f.id}`} c="learn bold" d={`M${ux + uw} ${t.update.length ? uy - 34 : y1 + 40}H${rx}V${fy + 38}`} />) })
    let end = yb + 14
    if (t.run) { const rf = shownFacts(t.run, 99, 46), rec = wrap(rf.map((f) => `${f.name} ${f.text}`).join('   '), W - 30, 12, 8, true), set = [t.differs.length ? `기본값과 다르게 쓴 설정: ${t.differs.join(', ')}` : '', t.undeclared.length ? `이 실행에 적혀 있지 않은 설정: ${t.undeclared.join(', ')}` : ''].filter(Boolean).flatMap((x) => wrap(x, W - 30, 12.5, 2)), ry = end + 50 + rec.length * 16, h = 52 + (rec.length + set.length) * 16
      k.push(<G key={t.run.id} id={t.run.id} label={t.run.name} pick={pick} on={on === t.run.id}><rect x="0.5" y={end + 8} width={W - 1} height={h} rx="4" className="box rec" /><T x={14} y={end + 29} c="t2">{t.run.name}<tspan className="s" dx="10">{made.map((f) => f.name).join(', ')} 파일을 만든 실제 학습</tspan></T><Lines x={14} y={end + 49} lines={rec} c="m" />
        <Lines x={14} y={ry} lines={set} gap={16} c="t3" /><T x={14} y={ry + set.length * 16} c="e">{[t.codeKnown ? '' : '실행한 코드 판', ...runUnknown].filter(Boolean).length ? `기록 안 됨: ${[t.codeKnown ? '' : '실행한 코드 판', ...runUnknown].filter(Boolean).join(', ')}. 위의 학습 과정은 지금 코드 기준입니다.` : ''}</T></G>); end += h + 12 }
    parts.push(...k)
    return end
    function at(id: string): string { return t.run?.links?.some((q) => q.id === id) || id ? 'dataset' : '' }
  }
}
/** 어떤 파일이 학습되고 어떤 파일이 그대로인지는, 학습 실행이 만들었는지로만 말한다 */
function learned(l: LearningView): string {
  const made = l.files.filter((f) => f.madeBy), kept = l.files.filter((f) => !f.madeBy)
  return made.length && kept.length ? `갱신되는 것: ${made.map((f) => f.name).join(', ')}` : (l.model.facts?.parameters && `파라미터 ${factText(l.model.facts.parameters)}개`) || ''
}
