import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { loadPipeline, loadRun, loadRuns, startRun } from './api'
import Canvas from './Canvas'
import { applyEvent } from './graph'
import Inside from './Inside'
import Inspector from './Inspector'
import { STATUS, day, ms, say, when, word } from './labels'
import Timeline from './Timeline'
import type { Env, NodeRun, Pipeline, RunDoc, RunSummary } from './types'

const fromHash = (): string | null => new URLSearchParams(location.hash.slice(1)).get('run')

function EnvBox({ env, doc }: { env: Env; doc: RunDoc | null }) {
  return (
    <details className="env">
      <summary>{doc ? '이 실행의 환경' : '로컬 환경'} <code>{env.commit?.slice(0, 7) ?? '커밋 모름'}</code>{env.dirty && <span className="warn">커밋 안 한 변경 있음</span>}</summary>
      <div className="env-box">
        <dl className="fields">
          <div><dt>코드</dt><dd>{env.commit?.slice(0, 12) ?? '모름'}<span className="sub">{env.branch}</span></dd></div>
          <div><dt>데이터</dt><dd>{day(env.data.created_at)} 판<span className="sub">논문 {say(env.data.papers)}편</span></dd></div>
          {Object.entries(env.models).map(([k, m]) => <div key={k}><dt>{word(k)}</dt><dd>{m.file ?? '없음'}<span className="hash">{m.sha256?.slice(0, 8)}</span></dd></div>)}
          <div><dt>컴퓨터</dt><dd>{env.machine.system} {env.machine.arch}, CPU {env.machine.cpus}개, 파이썬 {env.machine.python}</dd></div>
          {doc?.state && <div><dt>캐시</dt><dd>{doc.state.sentence_memory ? `문장 ${say(doc.state.sentence_memory)}편이 메모리에 있었음` : '빈 상태'}<span className="sub">서버를 켠 뒤 {doc.state.nth_in_process}번째 검색</span></dd></div>}
          {doc && <div><dt>기록 비용</dt><dd>{ms(doc.recorder_ms)}</dd></div>}
        </dl>
      </div>
    </details>
  )
}

export default function App() {
  const [pipeline, setPipeline] = useState<Pipeline | null>(null)
  const [list, setList] = useState<RunSummary[]>([])
  const [doc, setDoc] = useState<RunDoc | null>(null)
  const [live, setLive] = useState<{ query: string; runs: NodeRun[]; over: boolean } | null>(null)
  const [view, setView] = useState<'map' | 'run'>('map')
  const [node, setNode] = useState<string | null>(null)
  const [runId, setRunId] = useState<string | null>(null)
  const [inside, setInside] = useState<string | null>(null)
  const [part, setPart] = useState<string | null>(null)
  const [timeline, setTimeline] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const wanted = useRef<string | null>(null)   // 마지막으로 열려고 한 기록. 늦게 온 답이 화면을 덮지 않게 한다

  const refresh = useCallback(() => loadRuns().then(setList, (e: Error) => setError(e.message)), [])

  const open = useCallback(async (id: string) => {
    wanted.current = id
    setError(null)
    try {
      const got = await loadRun(id)
      if (wanted.current !== id) return
      setDoc(got); setLive((old) => (old?.over ? null : old)); setView('run'); setInside(null); setPart(null)
      const bad = got.nodes.find((r) => r.status === 'error')   // 실패한 단계가 있으면 바로 보여 준다
      setNode(bad?.node ?? null); setRunId(bad?.id ?? null)
      history.replaceState(null, '', `#run=${id}`)
    } catch (e) {
      if (wanted.current === id) setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    loadPipeline().then(setPipeline, () => setError('Lab 서버에 연결하지 못했습니다. 서버를 켠 뒤 새로고침해 주세요.'))
    void refresh()
    const id = fromHash()
    if (id) void open(id)
  }, [open, refresh])

  const busy = live !== null && !live.over
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (!q || busy) return
    wanted.current = null
    setError(null); setDoc(null); setNode(null); setRunId(null); setInside(null); setPart(null); setView('run')
    setLive({ query: q, runs: [], over: false })
    let result: { id: string | null; saved: boolean; failed: boolean } | null = null
    try {
      await startRun(q, name.trim(), (ev) => {
        if (ev.type === 'node') setLive((old) => old && { ...old, runs: applyEvent(old.runs, ev) })
        if (ev.type === 'end') result = { id: ev.run_id, saved: ev.saved, failed: ev.status === 'error' }
      })
    } catch (err) {
      setError((err as Error).message)
    }
    setLive((old) => old && { ...old, over: true })   // 기록이 열릴 때까지, 또는 끊긴 채로 받은 단계를 남겨 둔다
    await refresh()
    const got = result as { id: string | null; saved: boolean; failed: boolean } | null
    if (wanted.current !== null) { setLive(null); return }   // 그사이 다른 기록을 열었다
    if (got?.saved && got.id) await open(got.id)
    else if (got) setError(got.failed ? '검색이 실패했고 기록 파일도 저장하지 못했습니다' : '검색은 끝났지만 기록 파일을 저장하지 못했습니다')
    else setError((old) => old ?? '서버와 연결이 끊겨 검색이 끝났는지 알 수 없습니다')
  }

  const liveNow = busy && !doc
  const runs = live && !doc ? live.runs : doc?.nodes ?? null
  const def = pipeline?.nodes.find((n) => n.id === node) ?? null
  const mine = useMemo(() => (view === 'run' && runs && node ? runs.filter((r) => r.node === node) : []), [runs, node, view])
  const run = mine.find((r) => r.id === runId) ?? mine[0] ?? null
  const parts = inside ? pipeline?.parts[inside] : undefined
  const insideDef = pipeline?.nodes.find((n) => n.id === inside)
  const shownList = list.filter((r) => !filter || `${r.query} ${r.name}`.toLowerCase().includes(filter.toLowerCase()))

  const pick = (id: string | null) => { setNode(id); setRunId(null); setPart(null) }
  const openInside = (id: string) => { pick(id); if (pipeline?.parts[id]) setInside(id) }

  const env = view === 'run' && doc ? doc.env : pipeline?.env ?? null
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><svg viewBox="0 0 24 24" aria-hidden><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="13" width="8" height="8" rx="2" /><path d="M7 11v3a3 3 0 0 0 3 3h3" /></svg><b>Asterism Lab</b><span>검색 엔진</span></div>
        <div className="switch" role="group" aria-label="보기">
          <button type="button" aria-pressed={view === 'map'} onClick={() => { setView('map'); setRunId(null) }}>구조</button>
          <button type="button" aria-pressed={view === 'run'} disabled={!runs} onClick={() => setView('run')}>실행</button>
        </div>
        <div className="topbar-end">{env ? <EnvBox env={env} doc={view === 'run' ? doc : null} /> : pipeline && <span className="muted">기록만 보기</span>}</div>
      </header>

      <aside className="side">
        {pipeline?.can_run && (
          <form onSubmit={submit}>
            <label htmlFor="q">새 검색</label>
            <textarea id="q" rows={3} maxLength={500} placeholder="질문을 적어 주세요" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
            <input aria-label="실험 이름" maxLength={80} placeholder="실험 이름 (선택)" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="primary" disabled={!query.trim() || busy}>{busy ? '검색 중' : '검색 실행'}</button>
          </form>
        )}
        <div className="list-head"><b>실행 기록</b><span className="muted">{list.length}</span></div>
        {list.length > 8 && <input className="filter" aria-label="기록 찾기" placeholder="질문이나 이름으로 찾기" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        <ul className="runs">
          {shownList.map((r) => (
            <li key={r.run_id}>
              <button type="button" aria-current={doc?.run_id === r.run_id} disabled={r.status === 'unreadable'} onClick={() => void open(r.run_id)}>
                <span className="q">{r.query}</span>
                <span className="m">
                  <i className={`state s-${r.status === 'done' && !r.complete ? 'partial' : r.status}`} title={STATUS[r.status]} />
                  {r.status !== 'done' ? <span>{STATUS[r.status]}</span> : !r.complete && <span>기록 불완전</span>}
                  <span>{when(r.started_at)}</span>{r.ms !== undefined && <span>{ms(r.ms)}</span>}{r.name && <span className="tag">{r.name}</span>}
                </span>
              </button>
            </li>
          ))}
          {!list.length && !error && <li className="empty">아직 기록이 없습니다</li>}
          {list.length > 0 && !shownList.length && <li className="empty">맞는 기록이 없습니다</li>}
        </ul>
      </aside>

      <main>
        {view === 'run' && (doc || live) && (
          <div className="run-head">
            <h1>{doc?.request.query ?? live?.query}</h1>
            {doc ? (
              <p><i className={`state s-${doc.status}`} />{STATUS[doc.status]}<span>{ms(doc.ms)}</span><span>{doc.nodes.length}단계</span>
                {doc.stopped && <span className="warn">{pipeline?.reasons[doc.stopped] ?? doc.stopped}</span>}<span className="muted">{when(doc.started_at)}</span></p>
            ) : busy ? <p><i className="state s-running" />검색 중</p> : <p><i className="state s-partial" />{error ? '끝까지 받지 못함' : '기록 여는 중'}</p>}
          </div>
        )}
        {view === 'run' && doc && (!doc.integrity.complete || doc.warnings?.length > 0) && (
          <details className="banner"><summary>{doc.error ? `검색이 도중에 실패해 기록이 여기서 끝났습니다 (${doc.error.type})` : !doc.integrity.complete ? '이 기록은 온전하지 않습니다' : '단계 밖에서 난 경고가 있습니다'}</summary><ul>{doc.integrity.problems.map((p) => <li key={p}>{p}</li>)}{doc.warnings?.map((w) => <li key={w}>{w}</li>)}{doc.error && <li>{doc.error.message}</li>}</ul></details>
        )}
        {error && <p className="banner bad" role="alert">{error}</p>}
        <div className="stage">
          {pipeline && <Canvas pipeline={pipeline} runs={view === 'run' ? runs ?? [] : null} blank={liveNow ? '아직' : live && !doc ? '기록 없음' : '실행하지 않음'} selected={node} onSelect={pick} onOpen={openInside} fitKey={`${view}-${Boolean(def)}-${timeline}-${doc?.run_id ?? ''}`} />}
          {insideDef && parts && <Inside def={insideDef} parts={parts} run={run} selected={part} onSelect={setPart} onClose={() => { setInside(null); setPart(null) }} />}
        </div>
        {view === 'run' && runs && pipeline && (
          <Timeline pipeline={pipeline} runs={runs} total={doc?.ms ?? null} live={liveNow} selected={run?.id ?? null} open={timeline} onToggle={() => setTimeline(!timeline)}
            onSelect={(r) => { setNode(r.node); setRunId(r.id); setPart(null); if (inside && inside !== r.node) setInside(null) }} />
        )}
      </main>

      {pipeline && def && (
        <Inspector pipeline={pipeline} def={def} part={parts?.find((p) => p.id === part) ?? null} runs={mine} run={run} doc={view === 'run' ? doc : null}
          onRun={(r) => setRunId(r.id)} onOpen={pipeline.parts[def.id] && inside !== def.id ? () => setInside(def.id) : null} onClose={() => { pick(null); setInside(null) }} />
      )}
    </div>
  )
}
