// 조회 기능 여섯 개의 응답 모양. 화면은 이 응답만 읽는다.
export type Id = string
export type Status = 'verified' | 'located' | 'calculated' | 'declared' | 'inferred' | 'unchecked' | 'unknown' | 'conflict' | 'stale' | 'review_required'
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
export interface Where { path?: string; lines?: [number, number]; pointer?: string; commit?: string; from?: string[] }
export interface Claim { value?: Json; unknown?: string; scope?: Record<string, string>; note?: string; basis?: string }
export interface Fact extends Claim { status: Status; checks?: string[]; freshness?: 'current' | 'review_required' | 'stale' | 'untracked'; claims?: Claim[]; code_default?: boolean; changed?: { state: string; why?: string; found?: Json }[]; evidence?: Where[] }
export interface Port { dir: 'in' | 'param' | 'state' | 'const' | 'out'; name: string; dtype?: string; shape?: (number | string)[]; tensor?: string; role?: string }
export interface Order { from: Id; to: Id; when?: string; loop?: string }
export interface Comp { id: Id; name: string; ports?: Port[]; expr?: Fact; steps?: Comp[]; order?: Order[] }
export interface Link { dir: 'in' | 'out'; type: string; id: Id; role?: string; when?: string; loop?: string; port?: string; at?: { commit?: string; unknown?: string }; basis?: string; evidence?: Where | null }
export interface Brief { id: Id; kind?: string; name: string }
export interface Tree extends Brief { children?: Tree[] }
export interface Issue { id: Id; fact: string; status: Status; reason?: string; values?: Json[] }
/** 학습 실행이 실제로 쓴 설정과 코드 기본값의 차이. 적혀 있지 않은 것을 기본값으로 썼다고 읽지 않는다 */
export interface Settings { differs_from_default?: Record<string, { code_default: Json; run: Json[] }>; not_declared_for_run?: Record<string, { code_default: Json }> }
export interface Entity extends Brief { settings?: Settings; summary?: Fact; facts?: Record<string, Fact>; computation?: Comp; links?: Link[]; evidence?: Where[]; issues?: Issue[] }
export interface Overview {
  project: string; snapshot: string; coverage: { covers: string; not_covered?: string[] }; snapshots?: string[]
  tree: Tree[]; models: Brief[]; runs: Brief[]; issues: { conflict: number; unknown: number; review_required: number; stale: number }
}
export interface Edge { from: Id; type: string; to: Id; role?: string; when?: string; loop?: string; at?: { commit?: string; unknown?: string } }
export interface Trace { view: string; start: Id; nodes: (Brief & { depth: number })[]; edges: Edge[]; truncated: boolean; issues: Issue[] }
export interface RunStep { id: Id; operation: Id | null; after: Id[]; facts?: Record<string, Json> }
export interface Run extends Brief { definition: { id: Id; at?: { commit?: string; unknown?: string }; same_as_snapshot?: boolean | null }; facts: Record<string, Fact>; steps: RunStep[]; issues?: Issue[] }
export interface ItemRow { item: string; label?: string | null; in: boolean | null; out: boolean | null; rank?: number; values?: Record<string, Json>; reason?: string; basis: string }
export interface Items { step: Id; operation: Id | null; total: number; items: ItemRow[]; next_offset: number | null }
export interface Project { id: string; name: string; built: boolean }
export type View = 'upstream' | 'downstream' | 'training' | 'impact'
