import type { Entity, Fact, Where } from '../query/types'
import { STATUS, TYPE, WHY, factText, kindText, say, typeOf } from '../projection/facts'
import { shapeText, type Pick } from './svg'

const REL: Record<string, [string, string]> = {
  contains: ['안에 있음', '들어 있는 곳'], uses: ['쓰는 것', '쓰이는 곳'], precedes: ['다음', '앞'], consumes: ['읽는 데이터', '읽는 처리'], produces: ['만드는 데이터', '만든 처리'],
  derived_from: ['바탕이 된 것', '여기서 나온 것'], loads: ['읽어 들이는 파일', '읽어 들이는 모델'], instance_of: ['실행한 처리', '실행 기록'], used: ['쓴 것', '쓴 실행'], generated: ['만든 것', '만든 실행'], evaluates: ['평가한 대상', '평가'],
}
const spot = (w: Where) => (w.path ? `${w.path}${w.lines ? `:${w.lines[0]}` : ''}${w.pointer ? ` ${w.pointer}` : ''}` : w.from?.join(', ') ?? w.pointer ?? '')
const Proof = ({ list }: { list?: Where[] }) => (list?.length ? <ul className="proof">{list.filter((w) => spot(w)).map((w, i) => <li key={i}><code>{spot(w)}</code>{w.commit && <span>{w.commit}</span>}</li>)}</ul> : null)
const Mark = ({ f }: { f: Fact }) => <span className={`st ${f.status}`}>{f.code_default && '코드의 기본값 · '}{f.freshness === 'stale' ? '오래됨' : f.freshness === 'review_required' ? '다시 확인 필요' : f.basis === 'rerun' ? '다시 돌려 얻음' : STATUS[f.status] ?? f.status}</span>

const Changed = ({ f }: { f: Fact }) => <>{f.changed?.map((c, i) => <p key={i} className="changed">{c.why}{c.found !== undefined && ` 지금 코드의 값: ${say(c.found)}`}</p>)}</>
function FactRow({ name, f }: { name: string; f: Fact }) {
  return <div className={`fact ${f.status}`}><dt>{name}</dt><dd>
    {f.status === 'conflict' && f.claims ? f.claims.map((c, i) => <div className="claim" key={i}><b>{'value' in c ? say(c.value) : WHY[c.unknown ?? '']}</b>{c.scope && <span>{Object.values(c.scope).join(', ')}</span>}{f.evidence?.[i] && <code>{spot(f.evidence[i]!)}</code>}</div>) : <span className="val">{factText(f)}</span>}
    <Mark f={f} /><Changed f={f} />{f.note && <p>{f.note}</p>}{f.status !== 'conflict' && <Proof list={f.evidence} />}</dd></div>
}
export function Inspector({ e, names, pick, step, commit }: { e: Entity; names: Map<string, string>; pick: Pick; step: Entity | null; commit: string }) {
  const c = e.computation, groups = new Map<string, NonNullable<Entity['links']>>()
  for (const l of e.links ?? []) { const k = REL[l.type]?.[l.dir === 'out' ? 0 : 1] ?? l.type; groups.set(k, [...(groups.get(k) ?? []), l]) }
  const facts = Object.entries(e.facts ?? {})
  return <div className="insp">
    <div className="kind">{kindText(e)}</div><h2>{e.name}</h2>
    {e.summary && <p className="sum">{factText(e.summary)} <Mark f={e.summary} /></p>}
    {c?.expr && <section><h3>식</h3><pre>{factText(c.expr)}</pre><Mark f={c.expr} /><Changed f={c.expr} /><Proof list={c.expr.evidence} /></section>}
    {c?.ports?.length ? <section><h3>입력과 출력</h3><table><tbody>{c.ports.map((p) => <tr key={p.dir + p.name}><td>{{ in: '입력', param: '파라미터', state: '상태', const: '상수', out: '출력' }[p.dir]}</td><td><code>{p.name}</code></td><td><code>{[p.dtype, shapeText(p)].filter(Boolean).join(' ')}</code></td></tr>)}</tbody></table></section> : null}
    {facts.length > 0 && <section><h3>사실</h3><dl>{facts.map(([k, f]) => <FactRow key={k} name={k} f={f} />)}</dl></section>}
    {e.settings?.differs_from_default && <section><h3>기본값과 다르게 쓴 설정</h3><dl>{Object.entries(e.settings.differs_from_default).map(([k, d]) => <div className="fact" key={k}><dt>{k}</dt><dd><span className="val">{d.run.map(say).join(', ')}</span><span className="st">기본값 {say(d.code_default)}</span></dd></div>)}</dl></section>}
    {e.settings?.not_declared_for_run && <section><h3>이 실행에 적혀 있지 않은 설정</h3><dl>{Object.entries(e.settings.not_declared_for_run).map(([k, d]) => <div className="fact" key={k}><dt>{k}</dt><dd><span className="st">코드의 기본값 {say(d.code_default)}. 이 실행에 썼는지는 모름</span></dd></div>)}</dl></section>}
    {step && Object.keys(step.facts ?? {}).length > 0 && <section className="now"><h3>고른 실행에서</h3><dl>{Object.entries(step.facts!).map(([k, f]) => <FactRow key={k} name={k} f={{ ...f, evidence: undefined }} />)}</dl></section>}
    {[...groups].map(([k, ls]) => <section key={k}><h3>{k}</h3><ul className="links">{ls.map((l, i) => <li key={i}><button type="button" onClick={() => pick(l.id)}>{names.get(l.id) ?? l.id}</button><span>{[TYPE[typeOf(l.id)], l.role, l.when, l.loop, l.at?.unknown && `코드 판 ${WHY[l.at.unknown]}`, l.at?.commit && l.at.commit.slice(0, 7)].filter(Boolean).join(' · ')}</span></li>)}</ul></section>)}
    {e.evidence?.length ? <section><h3>근거</h3><Proof list={e.evidence} /></section> : null}
    <p className="snap">{commit} 기준</p>
  </div>
}
