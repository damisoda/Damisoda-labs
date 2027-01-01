// 시험용으로 지어낸 작은 시스템. 실제 프로젝트의 내용은 들어 있지 않다.
import { queryOver, type Query } from '../src/query/client'
import type { Comp, Edge, Entity, Fact, Id, Link, Overview, Port, Tree } from '../src/query/types'

const ok = (value: Fact['value']): Fact => ({ value, status: 'located', basis: 'code' })
const no = (unknown: string): Fact => ({ unknown, status: 'unknown' })
const port = (dir: Port['dir'], name: string, shape?: Port['shape'], more: Partial<Port> = {}): Port => ({ dir, name, shape, dtype: 'float32', ...more })
type Row = [Id, string, string, Partial<Entity>?]
export interface Options { roles?: boolean; trained?: boolean }

export function example({ roles = true, trained = true }: Options = {}): { q: Query; at: Map<Id, Entity>; over: Overview } {
  const score: Comp = { id: 'operation:score', name: '점수 내기', steps: [
    { id: 'operation:score.linear', name: '선형층', expr: { value: 'h = X @ W.T', status: 'located' }, ports: [port('in', 'X', ['N', 8]), port('param', 'W', [3, 8], { tensor: 'artifact:weights#W' }), port('out', 'h', ['N', 3])] },
    { id: 'operation:score.soft', name: '소프트맥스', expr: { value: 'p = softmax(h)', status: 'located' }, ports: [port('in', 'h', ['N', 3]), port('out', 'p', ['N', 3])] },
  ], order: [{ from: 'operation:score.linear', to: 'operation:score.soft' }] }
  const sort: Comp = { id: 'operation:sort', name: '편지 나누기', steps: [{ id: 'operation:read', name: '읽기' }, score, { id: 'operation:send', name: '보내기' }, { id: 'operation:ask', name: '사람에게 묻기' }, { id: 'operation:log', name: '적어 두기' }],
    order: [{ from: 'operation:read', to: 'operation:score' }, { from: 'operation:score', to: 'operation:send' }, { from: 'operation:score', to: 'operation:ask', when: '점수가 0.5 미만' }, { from: 'operation:send', to: 'operation:read', loop: '편지가 남아 있는 동안' }] }
  const loss: Comp = { id: 'operation:fit.loss', name: '교차 엔트로피', expr: { value: 'L = -log p[y]', status: 'located' }, ports: [port('in', 'p', ['B', 3], roles ? { role: 'prediction' } : {}), port('in', 'y', ['B'], roles ? { role: 'target' } : {}), port('out', 'L', [])] }
  const fit: Comp = { id: 'operation:fit', name: '분류기 학습', steps: [{ id: 'operation:fit.pairs', name: '묶음 만들기' }, loss, { id: 'operation:fit.step', name: 'SGD' }],
    order: [{ from: 'operation:fit.pairs', to: 'operation:fit.loss' }, { from: 'operation:fit.loss', to: 'operation:fit.step' }, { from: 'operation:fit.step', to: 'operation:fit.pairs', loop: '5 epoch' }] }
  const rows: Row[] = [
    ['component:app', '우체국', 'service', { facts: { tech: ok('Flask') } }], ['component:box', '편지함', 'store'], ['component:web', '웹 화면', 'service'],
    ['operation:sort', '편지 나누기', 'pipeline', { computation: sort }], ['operation:read', '읽기', 'io'], ['operation:score', '점수 내기', 'compute', { computation: score }], ['operation:send', '보내기', 'io'],
    ['operation:ask', '사람에게 묻기', 'decision', { facts: { threshold: { status: 'conflict', claims: [{ value: 0.5, scope: { where: '코드' } }, { value: 0.6, scope: { where: '문서' } }], evidence: [{ path: 'a.py', lines: [3, 3] }, { path: 'README.md', lines: [9, 9] }] } } }], ['operation:log', '적어 두기', 'io'],
    ['operation:score.linear', '선형층', 'compute', { computation: score.steps![0] }], ['operation:score.soft', '소프트맥스', 'compute', { computation: score.steps![1] }],
    ['model:mail', '편지 분류기', 'linear', { facts: { parameters: ok(24) } }], ['model:outside', '번역기', 'api', { facts: { training: no('external_closed') } }], ['model:unknown', '요약기', 'llm'], ['artifact:weights', 'weights.npz', 'checkpoint'],
    ['data:letters', '편지 묶음', 'store'], ['data:words', '단어 벡터', 'value', { facts: { shape: ok(['N', 8]) } }], ['data:labels', '분류해 둔 편지', 'dataset', { facts: { rows: ok(900) } }],
  ]
  const links: [Id, string, Id, Partial<Link>?][] = [
    ['component:app', 'contains', 'operation:sort'], ['component:web', 'uses', 'component:app', { role: 'call' }], ['component:app', 'uses', 'component:box', { role: 'storage' }],
    ...(['read', 'score', 'send', 'ask', 'log'] as const).map((s): [Id, string, Id] => ['operation:sort', 'contains', `operation:${s}`]),
    ['operation:score', 'contains', 'operation:score.linear'], ['operation:score', 'contains', 'operation:score.soft'],
    ['operation:read', 'consumes', 'data:letters'], ['operation:read', 'produces', 'data:words'], ['operation:score.linear', 'consumes', 'data:words'],
    ['operation:score', 'uses', 'model:mail', { role: 'model' }], ['operation:send', 'uses', 'model:outside', { role: 'model' }], ['operation:log', 'uses', 'model:unknown', { role: 'model' }], ['model:mail', 'loads', 'artifact:weights', { role: 'base' }],
  ]
  if (trained) {
    rows.push(['operation:fit', '분류기 학습', 'pipeline', { computation: fit, facts: { lr: ok(0.1) } }], ['operation:fit.pairs', '묶음 만들기', 'decision', { facts: { negative: ok('다른 분류의 편지') } }], ['operation:fit.loss', '교차 엔트로피', 'objective', { computation: loss }], ['operation:fit.step', 'SGD', 'optimize'],
      ['run:fit-1', '첫 학습', 'training', { facts: { epochs: ok(5), seed: no('not_recorded') } }], ['run:eval-1', '시험 점수', 'evaluation', { facts: { accuracy: ok(0.91) } }])
    links.push(['operation:fit', 'contains', 'operation:fit.pairs'], ['operation:fit', 'contains', 'operation:fit.loss'], ['operation:fit', 'contains', 'operation:fit.step'], ['operation:fit.pairs', 'consumes', 'data:labels'], ['operation:fit.loss', 'uses', 'model:mail', { role: 'model' }],
      ['run:fit-1', 'instance_of', 'operation:fit', { at: { unknown: 'not_recorded' } }], ['run:fit-1', 'generated', 'artifact:weights'], ['run:fit-1', 'used', 'data:labels'], ['run:eval-1', 'evaluates', 'artifact:weights'])
  }
  const at = new Map<Id, Entity>(rows.map(([id, name, kind, more]) => [id, { id, name, kind, links: [], ...more }]))
  for (const [a, type, b, more] of links) { at.get(a)!.links!.push({ dir: 'out', type, id: b, ...more }); at.get(b)!.links!.push({ dir: 'in', type, id: a, ...more }) }
  const brief = (id: Id) => { const e = at.get(id)!; return { id, name: e.name, kind: e.kind! } }
  const tree = (id: Id): Tree => ({ ...brief(id), children: at.get(id)!.links!.filter((l) => l.dir === 'out' && l.type === 'contains').map((l) => tree(l.id)) })
  const of = (t: string) => [...at.keys()].filter((i) => i.startsWith(`${t}:`)).map(brief)
  const over: Overview = { project: 'post', snapshot: 'post@1', coverage: { covers: '편지 나누기만 담았다.' }, models: of('model'), runs: of('run'), issues: { conflict: 1, unknown: 2, review_required: 0, stale: 0 }, tree: [tree('component:app'), tree('component:box'), tree('component:web'), ...(trained ? [tree('operation:fit')] : [])] }
  const q = queryOver(async (fn, a) => {
    if (fn === 'projects') return { projects: [{ id: 'post', name: '우체국', built: true }] }
    if (fn === 'system_overview') return over
    if (fn === 'get_entity') { const e = at.get(String(a.id)); if (!e) throw new Error(`없음: ${a.id}`); return e }
    if (fn === 'trace') {
      const files = at.get(String(a.id))!.links!.filter((l) => l.dir === 'out' && l.type === 'loads').map((l) => l.id)
      const edges: Edge[] = trained && files.length ? [{ from: 'run:fit-1', type: 'generated', to: files[0]! }, { from: 'run:fit-1', type: 'instance_of', to: 'operation:fit' }, { from: 'run:eval-1', type: 'evaluates', to: files[0]! }] : []
      return { view: 'training', start: a.id, edges, truncated: false, issues: [], nodes: [...new Set([...files, ...edges.flatMap((e) => [e.from, e.to])])].map((i) => ({ ...brief(i), depth: 1 })) }
    }
    throw new Error(fn)
  })
  return { q, at, over }
}
