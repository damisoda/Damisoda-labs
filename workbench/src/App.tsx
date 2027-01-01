import { useCallback, useEffect, useRef, useState } from 'react'
import type { Entity, Id, Overview, Project, Tree } from './query/types'
import type { Query } from './query/client'
import { learningView, type LearningView } from './projection/learning'
import { placeKey, placeOf, type Place } from './projection/place'
import { gather, processView, type ProcessView } from './projection/process'
import { runView, type RunView } from './projection/run'
import { systemView, type SystemView } from './projection/system'
import { tensorView, type TensorView } from './projection/tensor'
import { Inspector } from './render/Inspector'
import { ModelFigure } from './render/ModelFigure'
import { ProcessFigure, Strip } from './render/ProcessFigure'
import { SystemFigure } from './render/SystemFigure'
import { Heads } from './render/svg'

interface Here { project: string; at: Id | null; pick: Id | null; run: Id | null; item: string | null }
const read = (): Here => { const h = new URLSearchParams(location.hash.slice(1)); return { project: h.get('project') ?? '', at: h.get('at'), pick: h.get('pick'), run: h.get('run'), item: h.get('item') } }
const write = (h: Here): string => `#${new URLSearchParams(Object.entries(h).filter((e): e is [string, string] => !!e[1]))}`

interface Sheet { project: string; place: Place | null; over: Overview; system: SystemView | null; strips: ProcessView[]; process: ProcessView | null; tensor: TensorView | null; learn: LearningView | null; names: Map<Id, string> }
const flat = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(flat)]

async function load(q: Query, project: string, at: Id | null): Promise<Sheet> {
  const over = await q.overview(project), place = at ? await placeOf(q, project, at) : null
  const names = new Map([...over.tree.flatMap(flat), ...over.models, ...over.runs].map((b) => [b.id, b.name]))
  const strips = (await Promise.all((place?.chain ?? []).map((c) => processView(q, project, c)))).filter((v): v is ProcessView => !!v)
  const op = place?.op ? await q.entity(project, place.op) : null
  for (const e of (await gather(q, project, place?.chain ?? [])).values()) names.set(e.id, e.name)
  if (op) names.set(op.id, op.name)
  return {
    project, over, place, strips, names, system: place ? null : await systemView(q, project),
    process: place?.kind === 'process' ? await processView(q, project, place.op!) : null,
    tensor: place?.kind === 'model' && op ? tensorView(op) : null, learn: place?.model ? await learningView(q, project, place.model) : null,
  }
}

export function App({ q, saved }: { q: Query; saved: boolean }) {
  const [here, setHere] = useState(read), [projects, setProjects] = useState<Project[]>([]), [sheet, setSheet] = useState<Sheet | null>(null)
  const [error, setError] = useState(''), [picked, setPicked] = useState<{ e: Entity; names: Map<Id, string> } | null>(null), [run, setRun] = useState<RunView | null>(null)
  const [step, setStep] = useState<Entity | null>(null), [all, setAll] = useState(false)
  const main = useRef<HTMLElement>(null), now = useRef(sheet)
  now.current = sheet
  const go = useCallback((h: Partial<Here>) => setHere((p) => { const n = { ...p, ...h }; if (!saved && write(n) !== location.hash) history.pushState(null, '', write(n)); return n }), [saved])
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e))

  useEffect(() => { const f = () => setHere(read()); addEventListener('popstate', f); addEventListener('hashchange', f); return () => { removeEventListener('popstate', f); removeEventListener('hashchange', f) } }, [])
  useEffect(() => { q.projects().then((p) => { setProjects(p); setHere((h) => (h.project ? h : { ...h, project: p[0]?.id ?? '' })) }).catch(fail) }, [q])
  useEffect(() => { if (!here.project) return; let live = true; load(q, here.project, here.at).then((s) => { if (live) { setSheet(s); setError(''); setAll(false) } }).catch((e) => live && fail(e)); return () => { live = false } }, [q, here.project, here.at])
  useEffect(() => { main.current?.scrollTo({ top: 0 }) }, [sheet?.place && placeKey(sheet.place), sheet?.project])
  const target = here.pick ?? sheet?.place?.op ?? sheet?.place?.model ?? null
  useEffect(() => {
    if (!target || !here.project) { setPicked(null); return }
    let live = true
    q.entity(here.project, target).then(async (e) => { const n = await gather(q, here.project, (e.links ?? []).map((l) => l.id)); if (live) setPicked({ e, names: new Map([...n].map(([k, v]) => [k, v.name])) }) }).catch((e) => live && fail(e))
    return () => { live = false }
  }, [q, here.project, target])
  useEffect(() => { if (!here.run || !here.project) { setRun(null); return } let live = true; runView(q, here.project, here.run).then((r) => live && setRun(r)).catch((e) => live && fail(e)); return () => { live = false } }, [q, here.project, here.run])
  const ranStep = target ? run?.ran.get(target)?.step : undefined
  useEffect(() => { setStep(null); if (!ranStep) return; let live = true; q.entity(here.project, ranStep).then((e) => live && setStep(e)).catch(() => undefined); return () => { live = false } }, [q, here.project, ranStep])

  // 고르면 오른쪽에 내용이 나오고, 안쪽이 있으면 그림도 그곳으로 옮겨 간다
  const pick = useCallback((id: Id) => {
    const s = now.current
    if (!s) return
    placeOf(q, s.project, id).then((p) => go(p && placeKey(p) !== placeKey(s.place) ? { at: id, pick: id } : { pick: id })).catch(fail)
  }, [q, go])

  const place = sheet?.place ?? null, trail = place ? [...place.chain, ...(place.op ? [place.op] : []), ...(!place.op && place.model ? [place.model] : [])] : []
  const nameOf = (i: Id) => sheet?.names.get(i) ?? i
  const runs = (sheet?.over.runs ?? []).filter((r) => r.kind === 'inference')
  const item = here.item && run?.items.get(here.item), home = sheet?.system && !target
  return <div className="app"><Heads />
    <header>
      <b className="logo">Damisoda Labs</b>
      <select aria-label="프로젝트" value={here.project} onChange={(e) => go({ project: e.target.value, at: null, pick: null, run: null, item: null })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <nav aria-label="지금 위치"><button type="button" aria-current={!place || undefined} onClick={() => go({ at: null, pick: null })}>전체 구성</button>
        {trail.map((i, k) => <span key={i}><i>›</i><button type="button" aria-current={k === trail.length - 1 || undefined} onClick={() => go({ at: i, pick: i })}>{nameOf(i)}</button></span>)}</nav>
      {runs.length > 0 && <label className="run">실행 겹쳐 보기<select value={here.run ?? ''} onChange={(e) => go({ run: e.target.value || null, item: null })}><option value="">없음</option>{runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
      {sheet && <span className="snap">{sheet.over.snapshot}{saved ? ' · 저장해 둔 응답' : ''}</span>}
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    <main ref={main}>{sheet && <div className="sheet" key={sheet.project + placeKey(place)}>
      {sheet.system && <><div className="cap"><h1>{projects.find((p) => p.id === sheet.project)?.name ?? sheet.project}</h1><p>{sheet.over.coverage.covers}{sheet.over.coverage.not_covered?.length ? ` 아직 담지 않은 것: ${sheet.over.coverage.not_covered.join(', ')}.` : ''}</p></div><SystemFigure v={sheet.system} pick={pick} on={target} /></>}
      {sheet.strips.map((v, i) => <section key={v.id} className="up"><button type="button" className="upname" onClick={() => go({ at: v.id, pick: v.id })}>{v.name}</button><Strip v={v} pick={pick} open={place!.chain[i + 1] ?? place!.op ?? ''} /></section>)}
      {sheet.process && <section><div className="cap"><h1>{sheet.process.name}</h1>{sheet.process.folded && <button type="button" className="toggle" aria-pressed={all} onClick={() => setAll(!all)}>{all ? '조건과 반복 접기' : `조건과 반복 ${sheet.process.flow.side.length}개 펴기`}</button>}{run && !run.ran.size && <p>고른 실행에는 단계별 기록이 없습니다.</p>}{run && run.run.definition.same_as_snapshot !== true && <p>{run.run.definition.same_as_snapshot === false ? '이 실행은 지금 보는 것과 다른 코드 판에서 돌았습니다.' : '이 실행이 어느 코드 판에서 돌았는지 기록되지 않았습니다.'}</p>}</div>
        <ProcessFigure v={sheet.process} pick={pick} on={here.pick} run={run} item={here.item} onItem={(i) => go({ item: i })} all={all} /></section>}
      {place?.kind === 'model' && <section><div className="cap"><h1>{place.op ? nameOf(place.op) : sheet.learn?.model.name}</h1></div><ModelFigure tensor={sheet.tensor} learn={sheet.learn} pick={pick} on={here.pick} /></section>}
      <Legend kind={place?.kind ?? 'system'} />
    </div>}</main>
    <aside>{item && run && <section className="item"><div className="kind">고른 항목</div><h2>{item.label}</h2><ol>{[...item.path].map(([op, r]) => <li key={op}><button type="button" onClick={() => pick(op)}>{nameOf(op)}</button><span>{[r.rank && `${r.rank}위`, r.out === false && '빠짐'].filter(Boolean).join(' · ')}</span>{r.reason && <p>{r.reason}</p>}</li>)}</ol><button type="button" className="toggle" onClick={() => go({ item: null })}>항목 닫기</button></section>}
      {picked && !home ? <Inspector e={picked.e} names={picked.names} pick={pick} step={step} commit={sheet?.over.snapshot ?? ''} /> : sheet && <div className="insp"><div className="kind">기록 상태</div><dl className="counts"><div><dt>충돌</dt><dd>{sheet.over.issues.conflict}</dd></div><div><dt>모름</dt><dd>{sheet.over.issues.unknown}</dd></div><div><dt>다시 확인</dt><dd>{sheet.over.issues.review_required + sheet.over.issues.stale}</dd></div></dl><h3>모델</h3><ul className="links">{sheet.over.models.map((m) => <li key={m.id}><button type="button" onClick={() => pick(m.id)}>{m.name}</button></li>)}</ul><h3>기록된 실행</h3><ul className="links">{sheet.over.runs.map((r) => <li key={r.id}><button type="button" onClick={() => pick(r.id)}>{r.name}</button></li>)}</ul></div>}
    </aside>
  </div>
}
const Legend = ({ kind }: { kind: string }) => <p className="legend">
  {kind === 'process' && <><span><i className="l-made" />데이터를 만듦</span><span><i className="l-took" />데이터를 읽음</span><span><i className="l-silent" />데이터 관계가 적혀 있지 않음</span></>}
  {kind !== 'process' && <><span><i className="l-learn" />학습된 것과 그 길</span><span><i className="l-data" />데이터</span><span><i className="l-goal" />목적함수와 정답</span></>}
  <span><i className="l-unknown" />모르는 값이 있음</span>
</p>
