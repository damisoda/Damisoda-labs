// 그림에 함께 쓰는 조각. 글자 폭은 어림해서 줄을 나눈다.
import type { KeyboardEvent, ReactNode } from 'react'
import type { Port } from '../query/types'
import { span } from '../projection/tensor'

export const W = 1060
export type Pick = (id: string) => void
const wide = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3\u4e00-\u9fff]/
export const textWidth = (s: string, size: number, mono = false): number => [...s].reduce((a, c) => a + (wide.test(c) ? 0.88 : mono ? 0.61 : c === ' ' ? 0.28 : /[A-Z@MW]/.test(c) ? 0.68 : /[ilj.,:;'|()[\]]/.test(c) ? 0.32 : 0.56), 0) * size

export function wrap(s: string, width: number, size: number, max = 9, mono = false): string[] {
  const lines: string[] = []
  let now = ''
  for (const word of s.split(/(?<=[ _/])/)) {
    if (textWidth((now + word).trimEnd(), size, mono) <= width) { now += word; continue }
    if (now) lines.push(now.trimEnd())
    now = word
    while (textWidth(now.trimEnd(), size, mono) > width) {
      let k = now.length - 1
      while (k > 1 && textWidth(now.slice(0, k), size, mono) > width) k--
      lines.push(now.slice(0, k)); now = now.slice(k)
    }
  }
  if (now.trim()) lines.push(now.trimEnd())
  if (lines.length > max) { const l = lines.slice(0, max); l[max - 1] = `${l[max - 1]!.slice(0, -1)}…`; return l }
  return lines
}
export const T = ({ x, y, c = '', end, mid, children }: { x: number; y: number; c?: string; end?: boolean; mid?: boolean; children: ReactNode }) =>
  <text x={x} y={y} className={c} textAnchor={end ? 'end' : mid ? 'middle' : undefined}>{children}</text>
export const Lines = ({ x, y, lines, gap = 16, c = '', mid }: { x: number; y: number; lines: string[]; gap?: number; c?: string; mid?: boolean }) =>
  <>{lines.map((l, i) => <T key={i} x={x} y={y + i * gap} c={c} mid={mid}>{l}</T>)}</>

/** 고를 수 있는 묶음 */
export const G = ({ id, label, pick, on, c = '', children }: { id: string; label: string; pick: Pick; on?: boolean; c?: string; children: ReactNode }) =>
  <g className={`hit ${c} ${on ? 'on' : ''}`} tabIndex={0} role="button" aria-pressed={!!on} aria-label={label} data-id={id}
    onClick={(e) => { e.stopPropagation(); pick(id) }} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id) } }}>{children}</g>

export const Arrow = ({ d, c = '', head = true }: { d: string; c?: string; head?: boolean }) => <path d={d} className={`line ${c}`} markerEnd={head ? `url(#h-${/learn|data|goal|pick/.exec(c)?.[0] ?? 'base'})` : undefined} />
export const Heads = () => <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden><defs>{['base', 'learn', 'data', 'goal', 'pick'].map((k) =>
  <marker key={k} id={`h-${k}`} viewBox="0 0 8 8" refX="7.2" refY="4" markerUnits="userSpaceOnUse" markerWidth="9.5" markerHeight="9.5" orient="auto-start-reverse"><path d="M0 .7 7.5 4 0 7.3z" className={`head ${k}`} /></marker>)}</defs></svg>

export const Flagged = ({ x, y, flag }: { x: number; y: number; flag: string | null }) => flag === 'conflict' ? <g><rect x={x - 32} y={y} width="32" height="17" rx="3" className="f-conflict" /><T x={x - 16} y={y + 12.5} mid c="flag">충돌</T></g>
  : flag === 'stale' ? <g><rect x={x - 56} y={y} width="56" height="17" rx="3" className="f-stale" /><T x={x - 28} y={y + 12.5} mid c="flag">다시 확인</T></g> : flag === 'unknown' ? <circle cx={x - 6} cy={y + 8} r="4.5" className="f-unknown"><title>모르는 값이 있습니다</title></circle> : null

/** 저장소는 원통, 데이터셋은 겹친 종이, 나머지 데이터는 네모 */
export const DataMark = ({ x, y, kind }: { x: number; y: number; kind: string }) => kind === 'store'
  ? <path className="dm" d={`M${x} ${y + 3}a6.5 2.6 0 0 1 13 0v8a6.5 2.6 0 0 1-13 0zM${x} ${y + 3}a6.5 2.6 0 0 0 13 0`} />
  : kind === 'dataset' ? <path className="dm" d={`M${x + 3} ${y}h10v10M${x} ${y + 3}h10v10H${x}z`} /> : <rect className="dm" x={x + 1} y={y + 1} width="11" height="11" />

export const shapeText = (p: Port): string => (p.shape ? (p.shape.length ? `[${p.shape.join(', ')}]` : '값 하나') : '모양 기록 안 됨')
/** 텐서 한 개. 마지막 차원이 가로, 그 앞이 세로, 더 있으면 겹쳐 그린다. */
export function Tensor({ x, y, p, tone, max = 62 }: { x: number; y: number; p: Port; tone: string; max?: number }) {
  const s = p.shape
  if (!s) return <rect x={x} y={y} width="30" height="30" className={`tx ${tone} none`} />
  if (!s.length) return <circle cx={x + 7} cy={y + 7} r="6" className={`tx ${tone}`} />
  const w = s.length === 1 ? { px: 9, open: false } : span(s[s.length - 1], max), h = span(s.length === 1 ? s[0] : s[s.length - 2], max)
  const deep = Math.min(3, Math.max(0, s.length - 2)), grid: ReactNode[] = []
  const cells = (d: number | string | undefined, px: number) => (typeof d === 'number' && d > 1 && d <= 16 && px / d >= 2 ? d : 0)
  const cw = s.length === 1 ? 0 : cells(s[s.length - 1], w.px), ch = cells(s.length === 1 ? s[0] : s[s.length - 2], h.px)
  for (let i = 1; i < cw; i++) grid.push(<path key={`c${i}`} d={`M${x + (i * w.px) / cw} ${y}v${h.px}`} />)
  for (let i = 1; i < ch; i++) grid.push(<path key={`r${i}`} d={`M${x} ${y + (i * h.px) / ch}h${w.px}`} />)
  return <g className={`tensor ${tone}`}>
    {Array.from({ length: deep }, (_, i) => <rect key={i} x={x + (deep - i) * 4} y={y - (deep - i) * 4} width={w.px} height={h.px} className={`tx ${tone}`} />)}
    <rect x={x} y={y} width={w.px} height={h.px} className={`tx ${tone}`} /><g className="grid">{grid}</g>
    {h.open && <path d={`M${x - 3} ${y + h.px - 9}l${w.px + 6} -5M${x - 3} ${y + h.px - 5}l${w.px + 6} -5`} className="cutline" />}
  </g>
}
export const tensorSize = (p: Port, max = 62): { w: number; h: number } => {
  const s = p.shape
  if (!s) return { w: 30, h: 30 }
  if (!s.length) return { w: 14, h: 14 }
  const deep = Math.min(3, Math.max(0, s.length - 2)) * 4
  return { w: (s.length === 1 ? 9 : span(s[s.length - 1], max).px) + deep, h: span(s.length === 1 ? s[0] : s[s.length - 2], max).px }
}
