// 가상 폰 여러 대로 한 판을 끝까지 진행한다. 실행: npm run build && npm run e2e
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch { console.error('playwright가 필요해요: npm i -D playwright'); process.exit(1) }

const PORT = Number(process.env.PORT ?? 3111), N = Number(process.env.N ?? 8), URL = `http://localhost:${PORT}`
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT, TIME_SCALE: '0.4', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'inherit'] })
const browser = await chromium.launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error(m) }
let fail
try {
  await new Promise(r => server.stdout.once('data', r))
  const names = ['민지', '준호', '서연', '도윤', '하은', '지후', '수아', '열글자닉네임테스트용']
  const phone = async i => {
    const c = await browser.newContext({ viewport: i % 2 ? { width: 375, height: 600 } : { width: 390, height: 760 }, hasTouch: true, isMobile: true, acceptDownloads: true })
    const p = await c.newPage()
    p.setDefaultTimeout(9000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('dialog', d => d.accept())
    return p
  }
  const shot = async (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` })
  const ps = []
  for (let i = 0; i < N; i++) ps.push(await phone(i))
  const host = ps[0]
  await host.goto(URL); await host.waitForSelector('text=방 만들기'); await shot(host, '01-home')
  await host.click('text=방 만들기'); await host.fill('input', names[0]); await shot(host, '02-join'); await host.click('button.btn:not(.ghost)')
  const code = await host.textContent('.big-code')
  const t = Date.now()
  await Promise.all(ps.slice(1).map(async (p, i) => { await p.goto(`${URL}/?r=${code}`); await p.fill('label:nth-of-type(2) input', names[i + 1]); await p.click('button.btn:not(.ghost)'); await p.waitForSelector('.big-code') }))
  console.log(`링크 입장 ${Date.now() - t}ms`)
  await host.waitForSelector(`text=참가자 ${N}/8`); await shot(host, '03-lobby')
  if (N === 8) {
    const x = await phone(0); await x.goto(`${URL}/?r=${code}`); await x.fill('label:nth-of-type(2) input', '아홉'); await x.click('button.btn:not(.ghost)')
    await x.waitForSelector('text=가득 찼어요'); await x.context().close()
  }
  await host.click('text=시작하기')
  const find = async sel => { for (let k = 0; k < 80; k++) { for (const p of ps) if (await p.locator(sel).count()) return p; await host.waitForTimeout(50) } throw new Error('없음: ' + sel) }
  const reload = async (p, sel) => { await p.reload(); await p.waitForSelector(sel, { timeout: 4000 }) }
  const rounds = N <= 5 ? N * 2 : N
  for (let r = 1; r <= rounds; r++) {
    const judge = await find('text=받은 문자를 골라주세요')
    if (r === 1) await reload(judge, 'text=받은 문자를 골라주세요')
    await judge.click('.card >> nth=0'); if (r === 1) await shot(judge, '04-pick'); await judge.click('text=이 문자로 시작')
    const rest = ps.filter(p => p !== judge)
    await Promise.all(rest.map(async (p, i) => {
      await p.waitForSelector('text=내 답장 카드 7장')
      if (r === 1 && i === 0) { const a = await p.locator('.card').allTextContents(); await reload(p, 'text=내 답장 카드 7장'); ok(JSON.stringify(a) === JSON.stringify(await p.locator('.card').allTextContents()), '새로고침 후 손패가 바뀜') }
      if (r === 2 && i === 1) { const a = await p.locator('.card').allTextContents(); await p.click('text=전체 교체'); await p.click('text=모두 바꾸기'); await p.waitForFunction(x => document.querySelector('.card')?.textContent !== x, a[0]) }
      await p.click('.card >> nth=1')
      if (r === 1 && i < 2) { await p.waitForTimeout(400); await shot(p, `05-reply-${i}`) }
      if (r === 1 && i === 3) await p.waitForTimeout(900)
      await p.click('.tray >> text=보내기')
      if (r === 1 && i === 2) { await p.waitForSelector('text=보냈어요'); await shot(p, '06-sent') }
    }))
    await judge.waitForSelector('text=첫 답장 보기')
    for (let k = 0; k < N - 1; k++) {
      if (r === 1 && k === 3) { await reload(judge, 'text=다음 답장 보기'); await shot(judge, '07-reveal') }
      await judge.click('.tray .btn'); await judge.waitForFunction(n => document.querySelectorAll('.chat .bubble.out:not(.dots)').length === n, k + 1)
    }
    if (r === 1) { await reload(rest[0], 'text=님이 고르는 중'); await reload(judge, 'text=가장 웃긴 답장을') }
    if (r === 3) { // 심사위원이 고르지 않으면 투표로 넘어간다
      await rest[0].waitForSelector('text=투표로 정해요', { timeout: 15000 }); await reload(rest[0], 'text=투표로 정해요')
      await Promise.all(ps.map(async p => { await p.waitForSelector('text=투표로 정해요'); await p.click('.chat button.bubble >> nth=0'); await p.click('text=투표하기') }))
    } else {
      await judge.click('.chat button.bubble >> nth=1'); if (r === 1) { await judge.waitForTimeout(400); await shot(judge, '08-judge') }
      await judge.click('text=이 답장 뽑기')
    }
    await rest[0].waitForSelector('text=+1점'); if (r === 1) { await reload(rest[0], 'text=+1점'); await shot(rest[0], '09-result') }
  }
  await host.waitForSelector('text=오늘의 답장을 뽑아주세요'); await reload(host, 'text=오늘의 답장을 뽑아주세요'); await shot(host, '10-final')
  await Promise.all(ps.map(p => p.click('.row .btn:not(.ghost) >> nth=0')))
  await host.waitForSelector('.best'); await shot(host, '11-best')
  await host.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: undefined }) })
  const [dl] = await Promise.all([host.waitForEvent('download'), host.click('text=이미지 저장 >> nth=0')])
  if (shots) await dl.saveAs(`${shots}/12-share.png`)
  const over = await Promise.all(ps.map(p => p.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  ok(!over.some(Boolean), '가로로 넘치는 화면이 있음')
  await host.click('text=같은 멤버로 한 판 더'); await find('text=받은 문자를 골라주세요')
  ok(!errors.length, '브라우저 오류: ' + errors.join(' | '))
  console.log(`통과: ${N}명 ${rounds}라운드 완주, 단계별 새로고침, 투표 전환, 이미지 저장, 다시 하기`)
} catch (e) { fail = e; console.error(e, errors) }
await browser.close(); server.kill(); process.exit(fail ? 1 : 0)
