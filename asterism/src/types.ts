// Lab 서버가 주는 값의 모양. 기록 형식은 "asterism-lab-run/1"
export type Status = 'running' | 'done' | 'partial' | 'error' | 'unreadable'
export type Kind = 'model' | 'data' | 'verify' | 'output'
export type EdgeKind = 'flow' | 'branch' | 'loop' | 'stop'
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
export type Obj = { [k: string]: Json }

export interface Code { name: string; file: string; start: number; end: number }
export interface PipelineNode {
  id: string; group: string; kind: Kind; name: string; en: string; hint: string; role: string; ref: string; models: string[]; code: Code
}
export interface PipelineEdge { from: string; to: string; kind: EdgeKind; label?: string }
export interface Part {
  id: string; name: string; en: string; ref: string; col: number; row: number; after: string[]; facts: [string, string][]; code: Code
}
export interface Env {
  commit: string | null; branch: string | null; dirty: boolean | null
  data: { papers: number | null; vectors: number; created_at?: string | null; manifest_sha256?: string }
  models: Record<string, { file: string | null; sha256: string | null }>
  settings: Obj
  machine: { python: string; system: string; arch: string; cpus: number | null }
}
export interface Pipeline {
  groups: { id: string; name: string; en: string }[]; nodes: PipelineNode[]; edges: PipelineEdge[]; parts: Record<string, Part[]>
  reasons: Record<string, string>; repo: string | null; code: { commit: string | null; dirty: boolean }; can_run: boolean; env: Env | null
}
export interface Trigger { from: string; kind: 'next' | 'loop'; reason?: string; data?: Obj }
export interface NodeRun {
  id: string; seq: number; node: string; n: number; parent: string | null; trigger: Trigger | null; status: Status
  started_at: string; ended_at: string | null; offset_ms: number; ms: number | null
  input: Obj | null; output: Obj | null; config: Obj; cache: Record<string, number>
  drops: { paper: number; reason: string; term?: string; p_yes?: number }[]; notes: Obj[]; warnings: string[]
  error: { type: string; message: string } | null; recorded: boolean; n_in: number | null; n_out: number | null
}
export interface Paper { pid: string; title: string; year: number | null; venue: string | null; citations: number | null }
export interface RunDoc {
  schema: string; run_id: string; started_at: string; ended_at: string | null; status: Status; warnings: string[]
  error: { type: string; message: string } | null; ms: number; recorder_ms: number
  path: { to?: string; mode?: string }; stopped: string | null; nodes: NodeRun[]; papers: Record<string, Paper>
  integrity: { complete: boolean; problems: string[] }; name: string; request: { query: string; limit: number; overrides?: Obj | null }
  env: Env; state?: { nth_in_process: number; sentence_memory: number; sentence_disk: number | null; latest_paper_date_seen: string | null }
}
export interface RunSummary {
  run_id: string; query: string; name: string; status: Status; complete: boolean; started_at?: string; ms?: number
  n_runs?: number; shown?: number | null; commit?: string | null; dirty?: boolean | null
}
/** 검색이 도는 동안 한 줄씩 오는 소식 */
export type LiveEvent =
  | { type: 'start'; run_id: string }
  | { type: 'node'; id: string; seq: number; node: string; n: number; parent: string | null; trigger: Trigger | null; offset_ms: number; status: Status; ms: number | null }
  | { type: 'end'; run_id: string | null; status: Status; message?: string; saved: boolean }
