// 노드 안: 그 단계에서 도는 처리들
import { Background, BackgroundVariant, BaseEdge, Handle, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import { memo, useMemo } from 'react'
import { dig, pathOf } from './graph'
import { say } from './labels'
import type { Json, NodeRun, Part, PipelineNode } from './types'

const PW = 216, PH = 104
type PartNode = Node<{ part: Part; run: NodeRun | null; kind: string }, 'part'>

function facts(part: Part, run: NodeRun): [string, string][] {
  return part.facts.flatMap(([name, path]): [string, string][] => {
    const v = dig(run, path) as Json | undefined
    if (v === undefined || v === null) return []
    return [[name, Array.isArray(v) ? (v.length && v.every((x) => typeof x === 'string') && v.length <= 3 ? v.join(', ') : `${v.length}개`) : say(v)]]
  })
}

const PartCard = memo(function PartCard({ data, selected }: NodeProps<PartNode>) {
  const rows = data.run && facts(data.part, data.run)
  return (
    <div className={`card part k-${data.kind}`} data-selected={selected} data-idle={rows !== null && !rows.length}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="card-title"><i className="dot" /><b>{data.part.name}</b></div>
      <div className="card-en">{data.part.en}</div>
      {rows === null ? null : rows.length
        ? <dl className="part-facts">{rows.slice(0, 2).map(([k, v]) => <div key={k}><dt>{k}</dt><dd title={v}>{v}</dd></div>)}</dl>
        : <div className="card-fact">이번 실행에서는 쓰지 않음</div>}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
})
function PartWire({ sourceX: a, sourceY: b, targetX: c, targetY: d, markerEnd, data }: EdgeProps) {
  const x = c - 36
  return <BaseEdge className={`wire w-flow ${data?.idle ? 'idle' : ''}`} path={pathOf([{ x: a, y: b }, { x, y: b }, { x, y: d }, { x: c, y: d }])} {...(markerEnd ? { markerEnd } : {})} />
}
const nodeTypes = { part: PartCard }
const edgeTypes = { part: PartWire }

export default function Inside({ def, parts, run, selected, onSelect, onClose }: {
  def: PipelineNode; parts: Part[]; run: NodeRun | null; selected: string | null; onSelect: (id: string | null) => void; onClose: () => void
}) {
  const nodes = useMemo<PartNode[]>(() => parts.map((part) => ({
    id: part.id, type: 'part', position: { x: part.col * (PW + 72), y: part.row * (PH + 40) }, width: PW, height: PH, selected: part.id === selected, data: { part, run, kind: def.kind },
  })), [parts, run, def.kind, selected])
  const edges = useMemo<Edge[]>(() => parts.flatMap((p) => p.after.map((from) => ({
    data: { idle: run !== null && [p, parts.find((x) => x.id === from)!].some((x) => !facts(x, run).length) },
    id: `${from}>${p.id}`, source: from, target: p.id, type: 'part', selectable: false, focusable: false, markerEnd: { type: 'arrowclosed', width: 15, height: 15, color: '#8d84b8' } as NonNullable<Edge['markerEnd']>,
  }))), [parts, run])
  return (
    <div className="inside">
      <header>
        <button type="button" className="link" onClick={onClose}>전체 구조</button><span className="sep">/</span><b>{def.name}</b>
        {run && <span className="muted">#{run.n} 실행</span>}
      </header>
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: '8%', maxZoom: 1.15 }}
        nodesConnectable={false} nodesDraggable={false} deleteKeyCode={null} zoomOnDoubleClick={false} onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#dfe3ea" />
      </ReactFlow>
    </div>
  )
}
