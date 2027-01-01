import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './app.css'
import { App } from './App'
import { httpCall, queryOver, savedCall } from './query/client'

// 저장해 둔 응답이 페이지에 들어 있으면 그것으로, 아니면 이 컴퓨터의 조회 서버로 연다
const saved = document.getElementById('saved-responses')?.textContent
createRoot(document.getElementById('root')!).render(<App q={queryOver(saved ? savedCall(JSON.parse(saved)) : httpCall)} saved={!!saved} />)
