import { useEffect, useState, type ReactNode } from 'react'
import { loadSource } from './api'
import { KINDS, STATUS, ms, say, word } from './labels'
import type { Code, Env, Json, NodeRun, Obj, Paper, Part, Pipeline, PipelineNode, RunDoc } from './types'

type Tab = 'sum' | 'in' | 'out' | 'left' | 'conf' | 'code'
const TABS: [Tab, string][] = [['sum', '요약'], ['in', '입력'], ['out', '출력'], ['left', '빠진 논문'], ['conf', '모델·설정'], ['code', '코드']]
const PAGE = 30

interface Table { cols: string[]; rows: Json[][] }
const isTable = (v: Json | undefined): v is Json & Table =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Array.isArray(v.cols) && Array.isArray(v.rows)
const isObj = (v: Json | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const PAPER_LISTS = new Set(['papers', 'order', 'final', 'shown', 'unjudged', 'surveys'])

function More<T>({ items, children }: { items: T[]; children: (x: T, i: number) => ReactNode }) {
  const [n, setN] = useState(PAGE)
  useEffect(() => setN(PAGE), [items])
  return <>{items.slice(0, n).map(children)}{items.length > n && <button type="button" className="more" onClick={() => setN(n + 100)}>{items.length - n}개 더 보기</button>}</>
}

function PaperName({ id, papers }: { id: Json | undefined; papers: Record<string, Paper> }) {
  const p = papers[String(id)]
  return p
    ? <><span className="p-title">{p.title}</span><span className="p-meta">{[p.year, p.venue, p.pid].filter(Boolean).join(' · ')}</span></>
    : <><span className="p-title muted">{String(id)}</span><span className="p-meta">제목을 적지 못한 논문</span></>
}

function Papers({ table, papers, reasons, hide = [] }: { table: Table; papers: Record<string, Paper>; reasons: Record<string, string>; hide?: string[] }) {
  const at = table.cols.indexOf('paper')
  const cols = table.cols.map((c, i) => [c, i] as const).filter(([c, i]) => i !== at && !hide.includes(c))
  if (!table.rows.length) return <p className="empty">없음</p>
  return (
    <ol className="papers">
      <More items={table.rows}>{(row, i) => (
        <li key={i}>
          <PaperName id={row[at]} papers={papers} />
          <span className="p-facts">{cols.map(([c, k]) => {
            const v = row[k]
            if (v === null || v === undefined || (c.endsWith('rank') && v === 0) || (c === 'bm25' && v === 0)) return null
            return <span key={c}>{c === 'reason' ? <b>{reasons[String(v)] ?? String(v)}</b> : <>{word(c)} <b>{say(v)}</b></>}</span>
          })}</span>
        </li>
      )}</More>
    </ol>
  )
}

/** 점수의 순서대로 놓는다. 순위가 있으면 순위, 아니면 적힌 순서 그대로 */
function sorted(t: Table): Table {
  const k = t.cols.indexOf('rank')
  if (k < 0) return t
  const v = (r: Json[]) => (typeof r[k] === 'number' ? r[k] : Infinity)
  return { cols: t.cols, rows: [...t.rows].sort((a, b) => v(a) - v(b)) }
}

interface Judged { paper: number; score: number; relevance: string; kept: boolean; checks: Record<string, { label: string; p_yes: number | null; evidence: string | null }>; evidence: { score: number; text: string }[] }
const VERDICT: Record<string, string> = { yes: '확인', no: '초록에서 못 찾음', unknown: '확실하지 않음', unk: '확실하지 않음' }

function Verdicts({ list, names, papers }: { list: Judged[]; names: Record<string, string>; papers: Record<string, Paper> }) {
  return (
    <ol className="papers">
      <More items={list}>{(j, i) => (
        <li key={i} data-out={!j.kept}>
          <PaperName id={j.paper} papers={papers} />
          <span className="p-facts"><span>점수 <b>{say(j.score)}</b></span><span>등급 <b>{say(j.relevance)}</b></span>{!j.kept && <b className="bad">제외</b>}</span>
          {Object.entries(j.checks).map(([k, c]) => (
            <span key={k} className="verdict" data-v={c.label}><em>{VERDICT[c.label] ?? c.label}</em>{names[k] ?? k}<span className="num" title="판정기가 본, 조건에 맞을 확률">{c.p_yes === null ? '' : c.p_yes.toFixed(2)}</span></span>
          ))}
          {j.evidence[0] && <q>{j.evidence[0].text}</q>}
        </li>
      )}</More>
    </ol>
  )
}

function Value({ k, v, doc, reasons }: { k: string; v: Json; doc: RunDoc; reasons: Record<string, string> }) {
  if (isTable(v)) {
    if (v.cols.includes('paper')) return <Papers table={sorted(v)} papers={doc.papers} reasons={reasons} />
    return <p className="muted">{v.cols.length}가지 값 × {v.rows.length}편</p>
  }
  if (Array.isArray(v)) {
    if (!v.length) return <span className="muted">없음</span>
    if (PAPER_LISTS.has(k) && v.every((x) => typeof x === 'number')) return <Papers table={{ cols: ['paper'], rows: v.map((x) => [x]) }} papers={doc.papers} reasons={reasons} />
    if (k === 'groups') return <ul className="lines">{v.filter(isObj).map((g, i) => <li key={i}>{say(g.title)} <span className="muted">{Array.isArray(g.papers) ? g.papers.length : 0}편</span></li>)}</ul>
    if (v.every((x) => typeof x !== 'object' || x === null)) return <span className="chips">{v.map((x, i) => <span key={i}>{say(x)}</span>)}</span>
    return <ul className="lines">{v.map((x, i) => <li key={i}>{isObj(x) && typeof (x.name ?? x.text) === 'string' ? String(x.name ?? x.text) : say(x)}</li>)}</ul>
  }
  if (typeof v === 'number' && k.startsWith('year')) return <>{v}</>
  return <>{say(v)}</>
}

const long = (k: string, v: Json): boolean => isTable(v) || (Array.isArray(v) && v.length > 0 && (PAPER_LISTS.has(k) || typeof v[0] === 'object'))
function Fields({ obj, doc, reasons, skip = [] }: { obj: Obj; doc: RunDoc; reasons: Record<string, string>; skip?: string[] }) {
  const items = Object.entries(obj).filter(([k, v]) => !skip.includes(k) && v !== undefined)
  const short = items.filter(([k, v]) => !long(k, v)), rest = items.filter(([k, v]) => long(k, v))
  if (!items.length) return <p className="empty">적힌 내용이 없습니다</p>
  return (
    <>
      {short.length > 0 && <dl className="fields">{short.map(([k, v]) => <div key={k}><dt>{word(k)}</dt><dd><Value k={k} v={v} doc={doc} reasons={reasons} /></dd></div>)}</dl>}
      {rest.map(([k, v]) => <section key={k}><h4>{word(k)}<span>{(isTable(v) ? v.rows : (v as Json[])).length}</span></h4><Value k={k} v={v} doc={doc} reasons={reasons} /></section>)}
    </>
  )
}

function Source({ refName, code, repo, commit, ran, now }: { refName: string; code: Code; repo: string | null; commit: string | null; ran: Env | null; now: string | null }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    setText(null)
    loadSource(refName).then((s) => on && setText(s.text), (e: Error) => on && setText(e.message))
    return () => { on = false }
  }, [refName])
  return (
    <>
      {ran && (ran.commit !== now || ran.dirty || !commit) && <p className="alert note">이 기록은 {ran.commit?.slice(0, 7) ?? '모르는 커밋'}{ran.dirty ? '에 커밋 안 한 변경을 더한 코드' : ''}로 돌았습니다. 아래는 지금 코드라 다를 수 있습니다.</p>}
      <p className="code-at">{code.file}:{code.start}{repo && commit && <> <a href={`${repo}/blob/${commit}/${code.file}#L${code.start}-L${code.end}`} target="_blank" rel="noreferrer">GitHub에서 열기</a></>}</p>
      <pre className="code">{text === null ? '불러오는 중' : text.split('\n').map((l, i) => <div key={i}><i>{code.start + i}</i>{l || ' '}</div>)}</pre>
    </>
  )
}

function Models({ def, env }: { def: PipelineNode; env: Env | null }) {
  if (!env) return <p className="empty">실행 기록을 열면 그때 쓴 모델이 보입니다</p>
  if (!def.models.length) return <p className="empty">모델을 쓰지 않는 단계</p>
  return <dl className="fields">{def.models.map((m) => <div key={m}><dt>{word(m)}</dt><dd>{env.models[m]?.file ?? '파일 없음'}<span className="hash">{env.models[m]?.sha256?.slice(0, 12)}</span></dd></div>)}</dl>
}

function Summary({ def, run, pipeline, doc }: { def: PipelineNode; run: NodeRun; pipeline: Pipeline; doc: RunDoc }) {
  const from = run.trigger && doc.nodes.find((r) => r.id === run.trigger!.from)
  const fromName = from && pipeline.nodes.find((n) => n.id === from.node)?.name
  const why = run.trigger?.reason
  const data = run.trigger?.data
  return (
    <>
      <p className="role">{def.role}</p>
      <div className="stats">
        <div><span>시간</span><b>{ms(run.ms)}</b></div>
        {run.n_in !== null && <div><span>들어온 논문</span><b>{run.n_in}</b></div>}
        {run.n_out !== null && <div><span>나간 논문</span><b>{run.n_out}</b></div>}
      </div>
      <dl className="fields">
        <div><dt>상태</dt><dd><i className={`state s-${run.status}`} /> {STATUS[run.status]}</dd></div>
        <div><dt>앞 단계</dt><dd>{from ? `${fromName} #${from.n}` : '처음'}</dd></div>
        {why && <div><dt>다시 돈 이유</dt><dd>{pipeline.reasons[why] ?? why}{data && <span className="sub">{say(data.name)}{data.side ? (data.side === 'yes' ? ' 해당하는 쪽' : ' 해당하지 않는 쪽') : ''} · {say(data.need)}편이 되어야 함</span>}</dd></div>}
        {Object.entries(run.cache).map(([k, v]) => <div key={k}><dt>{word(k)}</dt><dd>{v}편</dd></div>)}
      </dl>
      {run.error && <p className="alert bad"><b>{run.error.type}</b> {run.error.message}</p>}
      {run.warnings.map((w, i) => <p key={i} className="alert">{w}</p>)}
      {!run.recorded && <p className="alert">이 실행은 일부를 적지 못했습니다</p>}
    </>
  )
}

/** 무엇이 빠졌는지 엔진이 알려 주지 않는 단계. "없음"이라고 말하지 않는다. */
const SILENT: Record<string, string> = {
  understand: '논문을 다루지 않는 단계입니다', encode: '논문을 다루지 않는 단계입니다',
  retrieve: '중복이거나 초록이 없어 거른 논문은 기록하지 않습니다', graph_collect: '유사도가 낮아 모으지 않은 논문은 기록하지 않습니다',
}

/** 빠진 논문: 출력의 left, 제외어로 뺀 것, 순위의 조건 필터, 서베이 검색에서 거른 것을 모은다. */
function leftOut(run: NodeRun): Table {
  const rows: Json[][] = []
  const seen = new Set<number>()
  const add = (p: number, reason: string, more = '') => { if (!seen.has(p)) { seen.add(p); rows.push([p, reason, more || null]) } }
  for (const d of run.drops) add(d.paper, d.reason, d.term ?? '')
  const left = run.output?.left
  if (isTable(left)) for (const [p, r] of left.rows) add(Number(p), String(r))
  if (run.node === 'rank' && isTable(run.output?.papers)) {
    const t = run.output.papers, k = t.cols.indexOf('reason')
    for (const r of t.rows) if (r[k]) add(Number(r[0]), String(r[k]))
  }
  const got = run.output?.papers
  const picked = new Set(isTable(got) ? got.rows.map((r) => Number(r[0])) : [])   // 일반 순위로 뽑힌 논문은 빠진 것이 아니다
  for (const n of run.notes) {
    if (n.kind !== 'survey_filter') continue
    const near = new Set(n.near as number[]), on = new Set(n.on_topic as number[])
    for (const i of n.ids as number[]) if (!on.has(i) && !picked.has(i)) add(i, near.has(i) ? 'survey_terms' : 'survey_far')
  }
  return { cols: ['paper', 'reason', 'must_not'], rows }
}

function LeftOut({ run, doc, reasons }: { run: NodeRun; doc: RunDoc; reasons: Record<string, string> }) {
  const [only, setOnly] = useState<string | null>(null)
  useEffect(() => setOnly(null), [run.id])
  if (!run.output) return <p className="empty">기록 없음</p>
  const silent = SILENT[run.node]
  if (silent) return <p className="empty">{silent}</p>
  const all = leftOut(run)
  if (!all.rows.length) return <p className="empty">이 실행에서 빠진 논문이 없습니다</p>
  const counts = new Map<string, number>()
  for (const r of all.rows) counts.set(String(r[1]), (counts.get(String(r[1])) ?? 0) + 1)
  return (
    <>
      <div className="reasons">{[...counts].map(([r, n]) => (
        <button type="button" key={r} aria-pressed={only === r} onClick={() => setOnly(only === r ? null : r)}>{reasons[r] ?? r}<b>{n}</b></button>
      ))}</div>
      <Papers table={{ cols: all.cols, rows: only ? all.rows.filter((r) => r[1] === only) : all.rows }} papers={doc.papers} reasons={reasons} />
    </>
  )
}

export default function Inspector({ pipeline, def, part, runs, run, doc, onRun, onOpen, onClose }: {
  pipeline: Pipeline; def: PipelineNode; part: Part | null; runs: NodeRun[]; run: NodeRun | null; doc: RunDoc | null
  onRun: (r: NodeRun) => void; onOpen: (() => void) | null; onClose: () => void
}) {
  const [want, setTab] = useState<Tab>('sum')
  const env = doc?.env ?? pipeline.env
  const tabs = TABS.filter(([t]) => (run && doc) || t === 'sum' || t === 'conf' || t === 'code')
  const tab = part ? 'code' : tabs.some(([t]) => t === want) ? want : 'sum'
  const judged = run?.node === 'judge' && Array.isArray(run.output?.papers) ? (run.output.papers as unknown as Judged[]) : null
  const names: Record<string, string> = {}
  for (const c of Array.isArray(run?.input?.checks) ? run.input.checks : []) if (isObj(c)) names[String(c.key)] = String(c.name)
  const code = (part ?? def).code
  return (
    <aside className="inspector" aria-label="노드 상세">
      <header className={`k-${def.kind}`}>
        <div><h2><i className="dot" />{part ? part.name : def.name}</h2><p>{(part ?? def).en} <span>· {KINDS[def.kind]}</span></p></div>
        <button type="button" className="icon" aria-label="닫기" onClick={onClose}>×</button>
      </header>
      {!part && runs.length > 1 && (
        <div className="run-pick" role="group" aria-label="실행 고르기">
          {runs.map((r) => <button type="button" key={r.id} aria-pressed={r.id === run?.id} onClick={() => onRun(r)}>#{r.n}<span>{ms(r.ms)}</span></button>)}
        </div>
      )}
      {!part && <nav>{tabs.map(([t, name]) => <button type="button" key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>{name}</button>)}</nav>}
      <div className="body" key={`${run?.id ?? def.id}-${tab}-${part?.id ?? ''}`}>
        {tab === 'sum' && (run && doc ? <Summary def={def} run={run} pipeline={pipeline} doc={doc} /> : <p className="role">{def.role}</p>)}
        {tab === 'sum' && onOpen && <button type="button" className="quiet" onClick={onOpen}>안쪽 처리 보기</button>}
        {tab === 'sum' && !run && doc && <p className="empty">이번 검색에서는 지나가지 않은 단계</p>}
        {tab === 'sum' && !run && <dl className="fields">{pipeline.edges.filter((e) => e.from === def.id && e.label).map((e) => (
          <div key={e.to + e.kind}><dt>{e.label}</dt><dd>{pipeline.nodes.find((n) => n.id === e.to)?.name}(으)로</dd></div>))}</dl>}
        {tab === 'in' && run && doc && (run.input ? <Fields obj={run.input} doc={doc} reasons={pipeline.reasons} /> : <p className="empty">기록 없음</p>)}
        {tab === 'out' && run && doc && (!run.output ? <p className="empty">기록 없음</p>
          : judged ? <Verdicts list={judged} names={names} papers={doc.papers} />
            : <Fields obj={run.output} doc={doc} reasons={pipeline.reasons} skip={['left', 'pool_n', 'channel_n', 'features', ...(isTable(run.output.papers) ? ['order', 'final'] : [])]} />)}
        {tab === 'left' && run && doc && <LeftOut run={run} doc={doc} reasons={pipeline.reasons} />}
        {tab === 'conf' && <><h4>모델</h4><Models def={def} env={env} />{run && doc && Object.keys(run.config).length > 0 && <><h4>설정</h4><Fields obj={run.config} doc={doc} reasons={pipeline.reasons} /></>}</>}
        {tab === 'code' && <Source refName={(part ?? def).ref} code={code} repo={pipeline.repo} commit={pipeline.code.dirty ? null : pipeline.code.commit} ran={doc?.env ?? null} now={pipeline.code.commit} />}
      </div>
    </aside>
  )
}
