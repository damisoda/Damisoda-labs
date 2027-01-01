import type { LiveEvent, Pipeline, RunDoc, RunSummary } from './types'

/** 서버가 꺼져 있으면 브라우저의 영어 문구 대신 우리말로 알린다 */
const call = (url: string, init?: RequestInit): Promise<Response> =>
  fetch(url, init).catch(() => { throw new Error('Lab 서버와 연결되지 않습니다. 서버가 켜져 있는지 확인해 주세요.') })

async function check(res: Response): Promise<Response> {
  if (res.ok) return res
  const body: unknown = await res.json().catch(() => null)
  const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null
  throw new Error(typeof detail === 'string' ? detail : `서버가 답하지 않습니다 (${res.status})`)
}
const get = async <T,>(url: string): Promise<T> => (await check(await call(url))).json() as Promise<T>

export const loadPipeline = () => get<Pipeline>('/api/pipeline')
export const loadRuns = () => get<RunSummary[]>('/api/runs')
export const loadRun = (id: string) => get<RunDoc>(`/api/runs/${encodeURIComponent(id)}`)
export const loadSource = (ref: string) => get<{ text: string; start: number }>(`/api/source?ref=${encodeURIComponent(ref)}`)

/** 검색을 돌리고, 단계가 바뀔 때마다 알려 준다. */
export async function startRun(query: string, name: string, onEvent: (e: LiveEvent) => void): Promise<void> {
  const res = await check(await call('/api/runs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, name }),
  }))
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Error('검색 도중 서버와 연결이 끊겼습니다. 아래는 그때까지 받은 단계입니다.') })
    rest += value ?? ''
    const lines = rest.split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) if (line) onEvent(JSON.parse(line) as LiveEvent)
    if (done) return
  }
}
