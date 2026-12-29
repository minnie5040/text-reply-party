// 깃허브 페이지판을 진짜 MQTT 서버(aedes) 두 대로 시험한다. 실행: npm run build:web && npm run e2e:web
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { Aedes } from 'aedes'
import { WebSocketServer, createWebSocketStream } from 'ws'
const { chromium } = createRequire(import.meta.url)('playwright')
const N = Number(process.env.N ?? 5), CASE = process.env.CASE ?? 'full', shots = process.env.SHOTS
const LIVE = process.env.LIVE // 실제 중계 서버로 짧게 시험한다. 배포 주소를 넣거나, 1이면 방금 빌드한 파일을 쓴다
if (shots) mkdirSync(shots, { recursive: true })
const errors = [], heard = [], ok = (c, m) => { if (!c) throw new Error(m) }

async function broker() {
  const a = await Aedes.createBroker(), h = createServer(), w = new WebSocketServer({ server: h, handleProtocols: () => 'mqtt' })
  w.on('connection', (s, q) => { const st = createWebSocketStream(s); st.on('error', () => {}); a.handle(st, q) })
  a.on('publish', (p, c) => c && heard.push(p.topic + ' ' + p.payload.toString('latin1') + ' ' + p.payload.toString('utf8')))
  await new Promise(r => h.listen(0, r))
  return { url: `ws://localhost:${h.address().port}`, stop: () => { for (const c of w.clients) c.terminate(); h.close() } }
}
const root = new URL('../dist-web/', import.meta.url).pathname
const web = createServer((q, r) => {
  const f = path.join(root, q.url.replace(/^\/sub/, '').replace(/\/$/, '/index.html'))
  if (!f.startsWith(root) || !existsSync(f)) { r.statusCode = 404; return r.end() }
  r.setHeader('content-type', { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] ?? ''); r.end(readFileSync(f))
}).listen(0)
const base = LIVE?.startsWith('http') ? LIVE : `http://localhost:${web.address().port}/sub/`
const brokers = LIVE ? [] : [await broker(), await broker()]
const browser = await chromium.launch(process.env.PROXY ? { proxy: { server: process.env.PROXY } } : {})
async function phone(i) {
  const c = await browser.newContext({ viewport: i % 2 ? { width: 375, height: 600 } : { width: 390, height: 760 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: false })
  const p = await c.newPage(); p.setDefaultTimeout(20_000)
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/WebSocket/.test(m.text()) && errors.push(m.text()))
  await p.addInitScript(b => { window.__scale = 0.4; const random = Math.random; Math.random = () => window.__random ?? random(); if (b.length) window.__brokers = [...b, 'ws://localhost:9'] }, brokers.map(b => b.url))
  return p
}
const names = ['민지', '준호', '서연', '도윤', '하은', '지후', '수아', '열글자닉네임테스트용']
const shot = async (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` })
let ps = [], fail
const duo = N === 2, HAND = duo ? 'text=내 답장 2장 보내기' : 'text=내 답장 카드 7장'
const PICK = 'text=보낼 문자를 골라주세요'
const send = async p => { for (let k = 0; k < (duo ? 2 : 1); k++) { if (k) await p.waitForSelector('text=1/2').catch(() => {}); if (!await p.locator(HAND).count()) return; await p.click('.card >> nth=1'); await p.click('.tray .btn') } }
const find = async sel => { for (let k = 0; k < 700; k++) { for (const p of ps) if (await p.locator(sel).count()) return p; await ps[0].waitForTimeout(40) } throw new Error('없음: ' + sel) }
const submit = async (p, n) => { await p.fill('#nick', n); await p.click('button.btn:not(.ghost)') }
// 결과가 나올 때까지 모두가 답장마다 붐업이나 붐따를 누른다
const rateAll = () => Promise.all(ps.map(async (p, i) => {
  for (const t = Date.now(); Date.now() - t < 60_000;) {
    if (await p.locator('.winner').count()) return
    const b = p.locator('.rate:not(:has([aria-pressed=true])) .btn').nth(i % 3 === 2 ? 1 : 0)
    if (await b.count()) await b.click({ timeout: 1500 }).catch(() => {})
    await p.waitForTimeout(50)
  }
  throw new Error('투표가 끝나지 않음')
}))
const playRound = async mid => {
  const judge = await find(PICK)
  await judge.click('.card >> nth=0'); await judge.click('.tray .btn')
  const rest = ps.filter(p => p !== judge)
  await Promise.all(rest.map(p => p.waitForSelector(HAND)))
  if (mid) await mid(judge, rest)
  await Promise.all(rest.map(send))
  if (duo) {
    await judge.waitForSelector('text=첫 답장 보기', { timeout: 30_000 })
    for (let k = 1; k <= 3; k++) { if (await judge.locator('text=/답장 보기$/').count()) await judge.click('.tray .btn').catch(() => {}); await judge.waitForFunction(k => document.querySelectorAll('.chat .bubble.out:not(.dots)').length >= k, k) }
    await judge.waitForSelector('text=가장 웃긴 답장을'); await judge.click('.chat button.bubble >> nth=0')
    ok(await judge.locator('[aria-label=붐업]').count() === 1 && await judge.locator('[aria-label=붐따]').count() === 2, '붐업/붐따 표시')
    if (!shot.done) await shot(judge, 'm-judge')
    await judge.click('text=이 답장 뽑기')
  } else {
    await judge.waitForSelector('.rate', { timeout: 30_000 })
    if (!shot.done && N > 3) { // 한 명만 먼저 눌러 투표 화면을 찍는다
      await judge.click('.rate .btn >> nth=0'); await judge.waitForSelector('.rate [aria-pressed=true]'); await judge.waitForTimeout(400); await shot(judge, 'm-judge')
    }
  }
  if (!duo) await rateAll()
  await Promise.all(ps.map(p => p.waitForSelector('.winner')))
  const mineCount = p => p.locator('.chat .bubble.out:not(.others)').count()
  ok(duo ? await mineCount(judge) === 3 : await mineCount(rest[0]) === 1 && await mineCount(judge) === 0, '내 답장과 남의 답장 색 구분')
  ok(await rest[0].locator('.chat .mark').count() >= (duo ? 3 : rest.length), '모든 답장에 결과가 붙지 않음')
  if (!shot.done) { shot.done = true; await rest[0].waitForTimeout(400); await shot(rest[0], 'm-result') }
}
try {
  for (let i = 0; i < N; i++) ps.push(await phone(i))
  const host = ps[0]
  await host.goto(base); await shot(host, 'w1-home'); await host.click('text=방 만들기'); await submit(host, names[0]); await host.waitForSelector('.qr svg')
  const link = host.url(); ok(/#[\w-]{22}$/.test(link), '링크 ' + link)
  await Promise.all(ps.slice(1).map(async (p, i) => { await p.goto(link); await p.waitForSelector('text=민지 님의 방'); if (!i) await shot(p, 'w2-join'); await submit(p, names[i + 1]) }))
  await host.waitForSelector(`text=참가자 ${N}/8`); await shot(host, 'w3-lobby'); 
  // 도중에 사라지는 방장이 바로 문자 보낼 차례가 되지 않게 두 번째 사람부터 시작한다
  if (CASE === 'handover' && !duo) await host.evaluate(n => { window.__random = 1.5 / n }, N)
  await host.click(duo ? 'text=둘이서 시작하기' : 'text=시작하기'); await host.evaluate(() => { window.__random = undefined })
  if (CASE === 'full') {
    await playRound(async (_j, rest) => { const p = rest.at(-1), a = await p.locator('.card').allTextContents(); if (duo) await shot(p, 'd-reply'); await p.reload(); await p.waitForSelector(HAND); ok(JSON.stringify(a) === JSON.stringify(await p.locator('.card').allTextContents()), '손패가 바뀜') })
    if (brokers.length) { brokers[0].stop(); console.log('중계 서버 한 대를 끔') }
    const total = LIVE ? 2 : duo ? 10 : N <= 5 ? N * 2 : N
    for (let r = 2; r <= total; r++) await playRound()
    if (!LIVE) {
      await host.waitForSelector('text=오늘의 답장을 뽑아주세요'); await Promise.all(ps.map(p => p.click('.row .btn:not(.ghost) >> nth=0'))); await host.waitForSelector('.best')
      await host.click('text=/한 판 더/'); await find(PICK)
      ok(heard.length > 50 && !heard.some(h => /민지|준호|"p"|snapshot/.test(h)), '중계 서버에 내용이 보임')
      console.log(`중계 서버가 받은 메시지 ${heard.length}개 모두 암호화됨`)
    }
  } else {
    await playRound(async j => { await host.reload(); await host.waitForSelector(host === j ? 'text=답장을 기다리는 중' : 'text=내 답장') })
    console.log('진행자 새로고침 후 라운드 완료')
    await host.context().setOffline(true); ps = ps.slice(1) // 폰이 갑자기 꺼진 것처럼 인사 없이 사라진다
    const t = Date.now(); await ps[0].waitForTimeout(500); await host.evaluate(() => { WebSocket.prototype.send = () => {} })
    if (duo) { await ps[0].waitForSelector('text=상대가 자리를 비워서', { timeout: 50_000 }); await shot(ps[0], 'd-wait') }
    else { await ps[0].waitForTimeout(18_000); await playRound() }
    console.log(`진행자가 사라진 뒤 라운드 완료 (${Math.round((Date.now() - t) / 1000)}초)`)
  }
  ok(!errors.length, '브라우저 오류: ' + errors.join(' | '))
  console.log(`통과 [${CASE}] ${N}명`)
} catch (e) { fail = e; console.error(`실패 [${CASE}]`, e.message, errors); if (shots) for (const [i, p] of ps.entries()) await p.screenshot({ path: `${shots}/fail-${CASE}-${i}.png` }).catch(() => {}) }
await browser.close(); process.exit(fail ? 1 : 0)
