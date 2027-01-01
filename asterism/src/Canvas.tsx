import {
  Background, BackgroundVariant, BaseEdge, Controls, EdgeLabelRenderer, Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnNodesChange,
} from '@xyflow/react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { BOX, H, W, frameOf, isMain, key, passed, pathOf, placeOf, routeOf, worst } from './graph'
import { KINDS, STATUS, ms } from './labels'
import type { EdgeKind, NodeRun, Pipeline, PipelineNode, Status } from './types'

type CardData = { def: PipelineNode; runs: NodeRun[] | null; blank: string }
type CardNode = Node<CardData, 'card'>
type BoxNode = Node<{ title: string; index: string }, 'box'>
type FrameNode = Node<Record<string, never>, 'frame'>
type WireData = { from: string; to: string; kind: EdgeKind; label?: string; ran: boolean | null; count: number }
type Wire = Edge<WireData, 'wire'>

/** 한 번 돌았으면 "335 → 72편", 여러 번이면 돌 때마다 나간 편수 "335 · 50편" */
function counts(runs: NodeRun[]): string | null {
  const [first] = runs
  if (!first || runs.some((r) => r.n_out === null)) return null
  if (runs.length > 1) return `${runs.slice(0, 4).map((r) => r.n_out).join(' · ')}${runs.length > 4 ? ' …' : ''}편`
  return first.n_in !== null && first.n_in !== first.n_out ? `${first.n_in} → ${first.n_out}편` : `${first.n_out}편`
}

const Card = memo(function Card({ data, selected }: NodeProps<CardNode>) {
  const { def, runs } = data
  const status: Status | null = runs && worst(runs.map((r) => r.status))
  const time = runs?.length && runs.every((r) => r.ms !== null) ? runs.reduce((a, r) => a + (r.ms ?? 0), 0) : null
  const flow = runs?.length ? counts(runs) : null
  return (
    <div className={`card k-${def.kind}`} data-selected={selected} data-idle={runs !== null && !runs.length} data-status={status ?? undefined}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="card-title">
        <i className="dot" />
        <b>{def.name}</b>
        {runs && runs.length > 1 && <span className="times">{runs.length}번</span>}
        {status && <span className={`state s-${status}`} title={STATUS[status]} aria-label={STATUS[status]} />}
      </div>
      <div className="card-en">{def.en}</div>
      <div className="card-fact">
        {runs === null ? def.hint : !runs.length ? data.blank : <><span>{flow ?? (status === 'running' ? '실행 중' : def.hint)}</span><span className="num">{status === 'running' ? '' : ms(time)}</span></>}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
})

const Box = memo(function Box({ data }: NodeProps<BoxNode>) {
  return <div className="box"><span>{data.index} {data.title}</span></div>
})

function WireLine({ source, target, data, markerEnd }: EdgeProps<Wire>) {
  const flow = useReactFlow()
  const s = flow.getNode(source)?.position, t = flow.getNode(target)?.position
  if (!data || !s || !t) return null
  const { points, at } = routeOf(data.from, data.to, s, t)
  const cls = `wire w-${data.kind} ${data.ran === null ? '' : data.ran ? 'ran' : 'idle'}`
  const text = data.label && data.ran && data.count > 1 ? `${data.label} ${data.count}번` : data.label
  return (
    <>
      <BaseEdge path={pathOf(points)} className={cls} {...(markerEnd ? { markerEnd } : {})} />
      {text && (
        <EdgeLabelRenderer>
          <div className={`wire-label l-${data.kind} ${data.ran === false ? 'idle' : ''}`} style={{ transform: `translate(-50%,-50%) translate(${at.x}px,${at.y}px)` }}>{text}</div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
const Frame = () => null
const FIT = { x: '20px', top: '28px', bottom: '76px' } as const
const nodeTypes = { card: Card, box: Box, frame: Frame }
const edgeTypes = { wire: WireLine }
const COLOR: Record<EdgeKind, string> = { flow: '#8d84b8', branch: '#9aa3b5', loop: '#bd8f4c', stop: '#c08484' }

interface Props {
  pipeline: Pipeline
  /** null 이면 구조 화면 */
  runs: NodeRun[] | null
  blank: string
  selected: string | null
  onSelect: (id: string | null) => void
  onOpen: (id: string) => void
  /** 바뀌면 화면에 다시 맞춘다 */
  fitKey: string
}

function Inner({ pipeline, runs, blank, selected, onSelect, onOpen, fitKey }: Props) {
  const [idle, setIdle] = useState(false)
  const [moved, setMoved] = useState<Node[]>([])
  const { fitView } = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState('')   // 창이나 옆 칸 크기가 바뀌면 다시 맞춘다
  useEffect(() => {
    const seen = new ResizeObserver(([e]) => e && setSize(`${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`))
    if (box.current) seen.observe(box.current)
    return () => seen.disconnect()
  }, [])

  // 기준 논문 경로는 지나갔을 때만 보인다. 구조 화면과 "지나가지 않은 길도 보기"에서는 늘 보인다
  const seedRan = !runs || idle || runs.some((r) => pipeline.nodes.find((n) => n.id === r.node)?.group === 'seed')
  const frame = frameOf(seedRan, !runs || idle || (runs.length > 0 && runs.every((r) => r.node === 'understand' || r.node === 'present')))

  const base = useMemo<(CardNode | BoxNode | FrameNode)[]>(() => [
    { id: 'frame', type: 'frame', position: { x: frame.x, y: frame.y }, width: frame.w, height: frame.h, data: {}, draggable: false, selectable: false, focusable: false, zIndex: -2 },
    ...pipeline.groups.filter((g) => BOX[g.id] && (seedRan || g.id !== 'seed')).map((g, i): BoxNode => {
      const b = BOX[g.id]!
      return { id: `box-${g.id}`, type: 'box', position: { x: b.x, y: b.y }, width: b.w, height: b.h, data: { title: g.en, index: `0${i + 1}` }, draggable: false, selectable: false, focusable: false, zIndex: -1 }
    }),
    ...pipeline.nodes.filter((n) => seedRan || n.group !== 'seed').map((def, i): CardNode => ({
      id: def.id, type: 'card', position: placeOf(def.id, i), width: W, height: H, ariaLabel: def.name,
      data: { def, runs: runs && runs.filter((r) => r.node === def.id), blank }, selected: def.id === selected,
    })),
  ], [pipeline, runs, blank, selected, seedRan, frame.x, frame.y, frame.w, frame.h])

  // 옮긴 자리만 기억하고, 나머지는 늘 지금 기록에서 새로 만든다
  const place = useCallback((old: Node[]): Node[] => {
    const at = new Map(old.map((n) => [n.id, n]))
    return base.map((n) => {
      const m = at.get(n.id)
      return m && n.type === 'card' ? { ...n, position: m.position, ...(m.measured ? { measured: m.measured } : {}) } : n
    })
  }, [base])
  const nodes = useMemo(() => place(moved), [place, moved])

  const edges = useMemo<Wire[]>(() => {
    const wire = (d: WireData): Wire => ({
      id: key(d.from, d.to), source: d.from, target: d.to, type: 'wire', data: d, focusable: false, selectable: false,
      markerEnd: { type: 'arrowclosed', width: 15, height: 15, color: d.ran === false ? '#d5d9e2' : COLOR[d.kind] } as NonNullable<Wire['markerEnd']>,
    })
    const label = (from: string, to: string) => pipeline.edges.find((e) => e.from === from && e.to === to)?.label
    const of = (from: string, to: string, kind: EdgeKind, ran: boolean | null, count: number): Wire => {
      const text = label(from, to)
      return wire({ from, to, kind, ran, count, ...(text ? { label: text } : {}) })
    }
    if (!runs) return pipeline.edges.filter((e) => isMain(e) || selected === e.from || selected === e.to).map((e) => of(e.from, e.to, e.kind, null, 0))
    const went = passed(runs, pipeline.edges)
    const seen = new Set(went.map((e) => key(e.from, e.to)))
    const rest = idle ? pipeline.edges.filter((e) => !seen.has(key(e.from, e.to)) && (isMain(e) || selected === e.from || selected === e.to)) : []
    return [...rest.map((e) => of(e.from, e.to, e.kind, false, 0)), ...went.map((e) => of(e.from, e.to, e.kind, true, e.count))]
  }, [pipeline, runs, selected, idle])

  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    setMoved((old) => {
      const now = changes.applyTo(place(old)), ids = new Set(now.map((n) => n.id))
      return [...now, ...old.filter((n) => !ids.has(n.id))]   // 지금 감춘 카드의 자리도 잊지 않는다
    })
  }, [place])

  useEffect(() => {
    const t = setTimeout(() => void fitView({ padding: FIT, duration: 250 }), 60)
    return () => clearTimeout(t)
  }, [fitKey, fitView, seedRan, frame.h, size])

  // 카드에 초점을 두고 Enter 나 Space 로도 열 수 있다
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const id = e.target instanceof HTMLElement && e.target.classList.contains('react-flow__node') ? e.target.dataset.id : undefined
    if (e.key === 'Escape') onSelect(null)
    if (id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(id) }
  }

  return (
    <div className="canvas" ref={box} onKeyDown={onKeyDown}>
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange}
      onNodeClick={(_, n) => n.type === 'card' && onSelect(n.id)} onNodeDoubleClick={(_, n) => n.type === 'card' && onOpen(n.id)} onPaneClick={() => onSelect(null)}
      nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} zoomOnDoubleClick={false}
      minZoom={0.3} maxZoom={1.8} fitView fitViewOptions={{ padding: FIT }} proOptions={{ hideAttribution: false }}
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#dfe3ea" />
      <Controls showInteractive={false} position="bottom-left" />
      <MiniMap position="bottom-right" pannable zoomable style={{ width: 108, height: 58 }} nodeColor={(n) => (n.type !== 'card' ? 'transparent' : '#cfd4e0')} nodeStrokeWidth={0} maskColor="rgba(244,246,249,.72)" />
      {!runs && <Panel position="top-left" className="legend">
        {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => <span key={k} className={`k-${k}`}><i className="dot" />{KINDS[k]}</span>)}
      </Panel>}
      {runs && (
        <Panel position="top-right">
          <label className="check"><input type="checkbox" checked={idle} onChange={(e) => setIdle(e.target.checked)} />지나가지 않은 길도 보기</label>
        </Panel>
      )}
    </ReactFlow>
    </div>
  )
}

export default function Canvas(props: Props) {
  return <ReactFlowProvider><Inner {...props} /></ReactFlowProvider>
}
