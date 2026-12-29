// 아티팩트판을 room 기능의 모형 위에서 시험한다. 실행: npm run build:artifact && npm run e2e:artifact
import { mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
const N = Number(process.env.N ?? 5), CASE = process.env.CASE ?? 'full', shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const html = readFileSync(new URL('../dist-artifact/index.html', import.meta.url))
const web = createServer((_q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html) }).listen(0)
const URL_ = `http://localhost:${web.address().port}/`
const browser = await chromium.launch()
const errors = [], ok = (c, m) => { if (!c) throw new Error(m) }

// ---- room 모형: 참가자별 presence를 합쳐 모두에게 전달. 4KB 제한과 지연을 흉내 낸다 ----
const peers = new Map(); let next = 0, maxBytes = 0
const push = () => { const all = [...peers.values()].map(({ page, frame, ...p }) => p); for (const p of peers.values()) setTimeout(() => p.page.evaluate(a => window.__peers?.(a), all).catch(() => {}), 40) }
async function phone(i, admitted = true) {
  const c = await browser.newContext({ viewport: i % 2 ? { width: 375, height: 600 } : { width: 390, height: 760 }, isMobile: true, hasTouch: true })
  const p = await c.newPage(); p.setDefaultTimeout(12_000)
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()))
  const drop = () => { for (const [k, v] of peers) if (v.page === p) peers.delete(k); push() }
  p.on('close', drop); p.on('framenavigated', drop)
  await p.exposeFunction('__hello', () => { const id = 'peer' + String(++next).padStart(4, '0'); peers.set(id, { peer: id, presence: {}, page: p }); push(); return id })
  await p.exposeFunction('__presence', (id, json) => { const x = peers.get(id); if (!x) return; maxBytes = Math.max(maxBytes, Buffer.byteLength(json)); x.presence = JSON.parse(json); push() })
  await p.addInitScript(admitted => {
    window.__scale = 0.3
    const random = Math.random; Math.random = () => window.__random ?? random()
    window.claude = { use: async name => {
      if (name !== 'room' || !admitted) return null
      const id = await window.__hello(); let list = [], mine = {}, fn = () => {}
      const cache = new Map()
      const mk = q => { const key = JSON.stringify(q.presence), o = cache.get(q.peer); if (o?.key === key) return o.v; const v = Object.freeze({ peer: q.peer, by: null, guest: true, kind: 'viewer', isMe: q.peer === id, sameTab: q.peer === id, presence: q.presence }); cache.set(q.peer, { key, v }); return v }
      window.__peers = a => { list = a.map(q => mk(q.peer === id ? { ...q, presence: mine } : q)); fn() }
      let timer
      return {
        presence: async patch => {
          const m = JSON.parse(JSON.stringify({ ...mine, ...patch })); for (const k in m) if (m[k] === null) delete m[k]
          if (new TextEncoder().encode(JSON.stringify(m)).length > 4096) throw { code: 'invalid_argument', message: '4KB 초과' }
          mine = m; clearTimeout(timer); timer = setTimeout(() => window.__presence(id, JSON.stringify(mine)), 30)
        },
        peers: () => list, onPeers: f => { fn = f; queueMicrotask(f); return () => {} },
        connected: () => true, onConnection: f => { queueMicrotask(() => f(true)); return () => {} },
      }
    } }
  }, admitted)
  await p.goto(URL_); return p
}
const shot = async (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` })
const names = ['민지', '준호', '서연', '도윤', '하은', '지후', '수아', '열글자닉네임테스트용']
let ps = [], fail
const find = async sel => { for (let k = 0; k < 400; k++) { for (const p of ps) if (await p.locator(sel).count()) return p; await ps[0].waitForTimeout(40) } throw new Error('없음: ' + sel) }
const enter = async (p, name) => { await p.click('.game'); await p.fill('#nick', name); await p.click('button.btn:not(.ghost)') }
try {
  for (let i = 0; i < N; i++) ps.push(await phone(i))
  const host = ps[0]
  if (CASE === 'full') { const x = await phone(0, false); await x.waitForSelector('text=연결할 수 없어요'); await x.context().close() }
  await host.click('text=방 만들기'); await host.fill('#nick', names[0]); await host.click('button.btn:not(.ghost)'); await host.waitForSelector('text=대기실')
  await ps[1].waitForSelector('text=민지 님의 방'); await shot(ps[1], 'a1-home')
  if (CASE === 'handover') {
    // 도중에 사라지는 두 사람이 문자를 보낼 차례와 겹치지 않게 입장 순서와 첫 차례(두 번째 사람)을 고정한다
    for (let i = 1; i < N; i++) { await enter(ps[i], names[i]); await ps[i].waitForSelector('text=대기실') }
    await host.evaluate(n => { window.__random = 1.5 / n }, N)
  } else await Promise.all(ps.slice(1).map((p, i) => enter(p, names[i + 1])))
  await host.waitForSelector(`text=참가자 ${N}/8`); await shot(host, 'a2-lobby')
  await host.click('text=시작하기')
  await host.evaluate(() => { window.__random = undefined })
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
  const playRound = async (hooks = {}) => {
    const judge = await find('text=보낼 문자를 골라주세요')
    if (hooks.pick) await hooks.pick(judge)
    await judge.click('.card >> nth=0'); await judge.click('text=이 문자 보내기')
    let rest = ps.filter(p => p !== judge)
    await Promise.all(rest.map(p => p.waitForSelector('text=내 답장 카드 7장')))
    if (hooks.reply) { await hooks.reply(judge, rest); rest = rest.filter(p => ps.includes(p)) }
    if (!ps.includes(judge)) return 'judge-gone'
    await Promise.all(rest.map(async p => { if (await p.locator('text=내 답장 카드 7장').count()) { await p.click('.card >> nth=1'); await p.click('.tray .btn') } }))
    await judge.waitForSelector('.rate', { timeout: 20_000 })
    if (hooks.reveal) await hooks.reveal(judge)
    if (hooks.rate) await hooks.rate(judge)
    await rateAll()
    if (hooks.result) await hooks.result(judge)
  }
  const reload = async (p, sel) => { await p.reload(); await p.waitForSelector(sel, { timeout: 12_000 }) }
  const hand = p => p.locator('.card').allTextContents()
  if (CASE === 'full') {
    await playRound({
      pick: async j => { const o = ps.find(p => p !== j && p !== host); await reload(o, 'text=님이 문자를 고르는 중') },
      reply: async (_j, rest) => { const p = rest.find(x => x !== host), a = await hand(p); await reload(p, 'text=내 답장 카드 7장'); ok(JSON.stringify(a) === JSON.stringify(await hand(p)), '손패가 바뀜'); await p.click('text=전체 교체'); await p.click('text=모두 바꾸기'); await p.waitForFunction(x => document.querySelector('.card')?.textContent !== x, a[0]) },
      reveal: j => shot(j, 'a3-reveal'), rate: j => reload(j, '.rate'), result: j => shot(j, 'a4-result'),
    })
    const total = N <= 5 ? N * 2 : N
    for (let r = 2; r <= total; r++) await playRound()
    await host.waitForSelector('text=오늘의 답장을 뽑아주세요')
    await Promise.all(ps.map(p => p.click('.row .btn:not(.ghost) >> nth=0'))); await host.waitForSelector('.best')
    await host.click('text=이미지 저장 >> nth=0'); await host.waitForSelector('.shot'); await host.waitForTimeout(200); await shot(host, 'a5-image'); await host.click('text=닫기')
    await host.click('text=같은 멤버로 한 판 더'); await find('text=보낼 문자를 골라주세요')
  }
  if (CASE === 'handover') {
    // 진행자 새로고침 → 진행자 폰 꺼짐 → 새 진행자 나가기. 매번 게임이 이어져야 한다
    await playRound({ reply: async (j, rest) => {
      const o = rest.find(x => x !== host); const a = await hand(o)
      await reload(host, host === j ? 'text=답장을 기다리는 중' : 'text=내 답장 카드')
      await o.click('.card >> nth=2'); await o.click('.tray .btn'); await o.waitForSelector('text=전송됨')
      ok(a.length === 7, '손패')
    } })
    const round = async () => (await ps[1].locator('header p').innerText())
    console.log('진행자 새로고침 후 이어짐:', await round())
    await find('text=보낼 문자를 골라주세요')
    await host.context().close(); ps = ps.slice(1)
    await find('text=/2\\/\\d+ 라운드/')
    // 새 진행자가 정해질 때까지 기다린 뒤 누군가의 답장이 처리되는지 본다
    let j
    for (let k = 0; k < 3; k++) { j = await find('text=보낼 문자를 골라주세요'); await j.waitForTimeout(3500); if (await j.locator('text=이 문자 보내기').count()) break }
    await playRound(); console.log('진행자 폰이 꺼진 뒤 한 라운드 완료:', await round())
    await find('text=보낼 문자를 골라주세요')
    await ps[0].click('text=나가기'); await ps[0].click('.sheet >> text=나가기'); await ps[0].waitForSelector('text=열려 있는 방')
    const gone = ps[0]; ps = ps.slice(1)
    await playRound(); console.log('새 진행자가 나간 뒤 한 라운드 완료')
    await enter(gone, '다시온사람'); await gone.waitForSelector('header'); ok((await gone.locator('.scores .muted').allTextContents()).includes('관전'), '관전 표시'); console.log('나간 사람이 관전으로 재입장')
    ok(await ps[0].locator('header').count() === 1, '화면')
  }
  ok(!errors.length, '브라우저 오류: ' + errors.join(' | '))
  console.log(`통과 [${CASE}] ${N}명, presence 최대 ${maxBytes}바이트`)
} catch (e) { fail = e; console.error(`실패 [${CASE}]`, e.message, errors); if (shots) for (const [i, p] of ps.entries()) await p.screenshot({ path: `${shots}/fail-${CASE}-${i}.png` }).catch(() => {}) }
await browser.close(); web.close(); process.exit(fail ? 1 : 0)
