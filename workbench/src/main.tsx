import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './app.css'
import { App } from './App'
import { httpCall, queryOver, savedCall, type Call } from './query/client'

// 페이지가 저장해 둔 응답을 가리키면 그것으로, 아니면 이 컴퓨터의 조회 서버로 연다
const src = document.querySelector<HTMLMetaElement>('meta[name="saved-responses"]')?.content
const pairs = src ? fetch(src).then((r) => { if (!r.ok) throw new Error(`저장해 둔 응답을 읽지 못했습니다 (${r.status})`); return r.json() as Promise<[string, unknown][]> }).then(Object.fromEntries) : null
const call: Call = pairs ? async (fn, args) => savedCall(await pairs)(fn, args) : httpCall
createRoot(document.getElementById('root')!).render(<App q={queryOver(call)} saved={!!src} />)
