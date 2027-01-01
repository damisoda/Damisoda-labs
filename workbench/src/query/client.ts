import type { Entity, Id, Items, Overview, Project, Run, Trace, View } from './types'

/** 조회 기능을 부르는 유일한 통로. 여기서는 계산하지 않는다. */
export interface Query {
  projects(): Promise<Project[]>
  overview(project: string): Promise<Overview>
  entity(project: string, id: Id): Promise<Entity>
  trace(project: string, id: Id, view: View): Promise<Trace>
  run(project: string, id: Id): Promise<Run>
  items(project: string, run: Id, step: Id): Promise<Items>
}
export type Call = (fn: string, args: Record<string, string | number | boolean>) => Promise<unknown>

export const keyOf = (fn: string, args: Record<string, unknown>): string =>
  `${fn}?${Object.keys(args).sort().map((k) => `${k}=${String(args[k])}`).join('&')}`

export function queryOver(call: Call): Query {
  const seen = new Map<string, Promise<unknown>>()
  const ask = <T,>(fn: string, args: Record<string, string | number | boolean>): Promise<T> => {
    const k = keyOf(fn, args)
    let p = seen.get(k)
    if (!p) { p = call(fn, args); seen.set(k, p); p.catch(() => seen.delete(k)) }
    return p as Promise<T>
  }
  return {
    projects: async () => (await ask<{ projects: Project[] }>('projects', {})).projects.filter((p) => p.built),
    overview: (project) => ask('system_overview', { project, depth: 4 }),
    entity: (project, id) => ask('get_entity', { project, id, evidence: true }),
    trace: (project, id, view) => ask('trace', { project, id, view }),
    run: (project, run_id) => ask('get_run', { project, run_id }),
    items: (project, run_id, step) => ask('get_run', { project, run_id, step, items: true, limit: 500 }),
  }
}

/** 이 컴퓨터의 조회 서버 */
export const httpCall: Call = async (fn, args) => {
  const q = new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]))
  const res = await fetch(`/api/${fn}?${q}`).catch(() => { throw new Error('조회 서버와 연결되지 않습니다. 서버가 켜져 있는지 확인해 주세요.') })
  if (!res.ok) throw new Error(`조회 서버가 답하지 않습니다 (${res.status})`)
  return res.json()
}
/** 미리 받아 둔 응답. 서버 없이 열 때와 시험에 쓴다. */
export const savedCall = (saved: Record<string, unknown>): Call => (fn, args) => {
  const k = keyOf(fn, args)
  return k in saved ? Promise.resolve(saved[k]) : Promise.reject(new Error(`저장해 둔 응답에 없습니다: ${k}`))
}
