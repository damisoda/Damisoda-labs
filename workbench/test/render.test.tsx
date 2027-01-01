import { renderToStaticMarkup as html } from 'react-dom/server'
import { expect, it } from 'vitest'
import { learningView } from '../src/projection/learning'
import { processView } from '../src/projection/process'
import { systemView } from '../src/projection/system'
import { tensorView } from '../src/projection/tensor'
import { Inspector } from '../src/render/Inspector'
import { ModelFigure } from '../src/render/ModelFigure'
import { ProcessFigure, Strip } from '../src/render/ProcessFigure'
import { SystemFigure } from '../src/render/SystemFigure'
import { example, type Options } from './example'

const none = () => undefined
const model = async (o: Options, id = 'model:mail') => { const { q, at } = example(o); return html(<ModelFigure tensor={id === 'model:mail' ? tensorView(at.get('operation:score')!) : null} learn={await learningView(q, 'post', id)} pick={none} on={null} />) }
it('네 그림 모두 좌표가 깨지지 않는다', async () => {
  const { q } = example(), p = (await processView(q, 'post', 'operation:sort'))!
  const all = [html(<SystemFigure v={await systemView(q, 'post')} pick={none} on={null} />), html(<ProcessFigure v={p} pick={none} on="operation:read" run={null} item={null} onItem={none} all />), html(<Strip v={p} pick={none} open="operation:score" />), await model({})]
  for (const s of all) { expect(s).not.toMatch(/NaN|undefined|Infinity/); expect(s).toContain('<text') }
})
it('역할이 적혀 있으면 예측과 정답을 나누고, 없으면 모른다고 적는다', async () => {
  const a = await model({ roles: true }), b = await model({ roles: false })
  expect(a).toContain('>예측<'); expect(a).toContain('>정답<'); expect(a).not.toContain('적혀 있지 않습니다.')
  expect(b).not.toContain('>예측<'); expect(b).toContain('어느 값이 예측이고 정답인지 적혀 있지 않습니다.')
})
it('학습 실행의 모르는 값과 지금 코드의 값을 구분한다', async () => { const s = await model({}); expect(s).toContain('기록 안 됨: 실행한 코드 판, seed'); expect(s).toContain('지금 코드의 값') })
it('외부 모델에는 학습 그림을 그리지 않는다', async () => { const s = await model({}, 'model:outside'); expect(s).toContain('공개되지 않았습니다'); expect(s).not.toContain('파라미터 갱신') })
it('충돌하는 값은 근거와 함께 나란히 보인다', () => {
  const s = html(<Inspector e={example().at.get('operation:ask')!} names={new Map()} pick={none} step={null} commit="post@1" />)
  for (const x of ['0.5', '0.6', 'a.py:3', 'README.md:9', '충돌']) expect(s).toContain(x)
})
