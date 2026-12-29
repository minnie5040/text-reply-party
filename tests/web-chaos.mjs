// 나쁜 환경에서 게임이 멈추거나 화면이 어긋나는지 본다. 실행: CASE=slow|skew|small|freeze|monkey node tests/web-chaos.mjs
import { createRequire } from 'node:module'; import { createServer } from 'node:http'; import { readFileSync, existsSync } from 'node:fs'; import path from 'node:path'
const r = createRequire(import.meta.url); const { Aedes } = r('aedes'), { WebSocketServer, createWebSocketStream } = r('ws'); const { chromium } = createRequire(import.meta.url)('playwright')
const CASE = process.env.CASE, N = Number(process.env.N ?? 4), root = process.env.ROOT ?? new URL('../dist-web/', import.meta.url).pathname, T0 = Date.now(), say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1), ...a)
const mk = async lag => { const a = await Aedes.createBroker(), h = createServer(); new WebSocketServer({ server: h, handleProtocols: () => 'mqtt' }).on('connection', s => { if (lag) { const send = s.send.bind(s); s.send = (d, ...a) => { const c = Buffer.from(d); setTimeout(() => { try { send(c) } catch {} }, lag()); setImmediate(() => a.at(-1)?.()) } } const st = createWebSocketStream(s); st.on('error', () => {}); a.handle(st) }); await new Promise(f => h.listen(0, f)); return `ws://localhost:${h.address().port}` }
const brokers = CASE === 'slow' ? [await mk(() => 900), await mk(() => 1500)] : [await mk(), await mk()]
const web = createServer((q, s) => { const f = path.join(root, q.url === '/' ? 'index.html' : q.url); if (!existsSync(f)) { s.statusCode = 404; return s.end() } s.setHeader('content-type', { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] ?? ''); s.end(readFileSync(f)) }).listen(0)
const base = `http://localhost:${web.address().port}/`, b = await chromium.launch(), ps = [], errs = [], problems = []
const bad = m => { if (!problems.includes(m)) { problems.push(m); say('문제:', m) } }
for (let i = 0; i < N; i++) { const c = await b.newContext({ viewport: CASE === 'small' ? { width: 320, height: 480 } : { width: 390, height: 700 }, isMobile: true, hasTouch: true }); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/WebSocket/.test(m.text()) && errs.push(m.text()))
  await p.addInitScript(([u, sc, skew]) => { window.__brokers = u; window.__scale = sc; if (skew) { const D = Date.now.bind(Date); Date.now = () => D() + skew } }, [brokers, CASE === 'slow' ? 0.6 : 0.4, CASE === 'skew' && i === 1 ? 120_000 : CASE === 'skew' && i === 2 ? -120_000 : 0]); ps.push(p) }
const name = i => ['민지', '준호', '서연', '도윤', '하은'][i]
await ps[0].goto(base); await ps[0].click('text=방 만들기'); await ps[0].fill('#nick', name(0)); await ps[0].click('button.btn:not(.ghost)'); await ps[0].waitForSelector('.qr svg'); const link = ps[0].url()
await Promise.all(ps.slice(1).map(async (p, i) => { await p.goto(link); const t = Date.now(); let wrong = 0; while (!await p.locator('#nick').count()) { if (await p.locator('text=아직 열린 방이 없어요').count()) wrong ||= Date.now(); if (Date.now() - t > 12000) throw Error('입장 화면 안 뜸'); await p.waitForTimeout(30) } if (wrong) bad(`방이 있는데 "아직 열린 방이 없어요"가 ${Date.now() - wrong}ms 보임`); await p.fill('#nick', name(i + 1)); await p.dblclick('button.btn:not(.ghost)').catch(() => {}) }))
await ps[0].waitForSelector(`text=참가자 ${N}/8`); await ps[0].dblclick('text=/시작하기/').catch(() => {})
const tap = async (p, s) => { const l = p.locator(s); if (await l.count()) { if (CASE === 'monkey') await l.first().dblclick({ timeout: 700 }).catch(() => {}); else await l.first().click({ timeout: 700 }).catch(() => {}) } }
const step = async (p, i) => { // 화면에 보이는 대로 한 번 조작
  if (await p.locator('.toast[role=alert]').count()) { const t = await p.locator('.toast[role=alert]').innerText().catch(() => ''); if (t) toasts[t] = (toasts[t] ?? 0) + 1 }
  if (await p.locator('.rate').count()) return tap(p, `.rate:not(:has([aria-pressed=true])) .btn >> nth=${(i + turn) % 3 === 0 ? 1 : 0}`)
  if (await p.locator('.hand').count()) { await tap(p, `.card >> nth=${(i + turn) % 3}`); return tap(p, '.tray .btn:not([disabled])') }
  if (await p.locator('text=/답장 보기$/').count()) return tap(p, '.tray .btn')
  if (await p.locator('text=이 답장 뽑기').count()) { await tap(p, '.chat button.bubble'); return tap(p, 'text=이 답장 뽑기') } }
const toasts = {}; let turn = 0, frozen = null; const state = p => p.evaluate(() => { const s = document.querySelector('header p')?.innerText ?? ''; return { h: s, over: document.documentElement.scrollWidth > innerWidth, sec: Number(/(\d+)초/.exec(s)?.[1] ?? -1), final: !!document.querySelector('.final'), judge: document.querySelector('header h1')?.innerText, inv: document.querySelector('.chat .bubble.in:not(.dots)')?.innerText, b: [...document.querySelectorAll('button.btn')].filter(x => { const r = x.getBoundingClientRect(); return r.width && !x.closest('.convo') && (r.bottom > innerHeight + 1 || r.top < 0) }).map(x => x.innerText) } }).catch(() => null)
let skewed = 0, diff = 0, lastRound = '', lastAt = Date.now(), maxStall = 0
const LIMIT = 75_000; let acted = 0
while (Date.now() - T0 < LIMIT) {
  turn++
  await Promise.all(ps.map((p, i) => i === frozen?.i ? 0 : step(p, i)))
  const st = (await Promise.all(ps.map((p, i) => i === frozen?.i ? null : state(p)))).filter(Boolean)
  if (st.length && st.every(s => s.final)) { say('최종 결과 도달'); break }
  if (st.some(s => s.over)) bad('가로로 넘침'); for (const s of st) if (s.b.length) bad('버튼이 화면 밖: ' + s.b.join(','))
  const rounds = new Set(st.map(s => /\d+\/\d+ 라운드/.exec(s.h)?.[0]).filter(Boolean)); if (rounds.size > 1) diff++; else diff = 0; if (diff > 25) bad('폰마다 라운드가 다름: ' + [...rounds])
  if (CASE === 'skew') { const all = st.map(s => s.sec).filter(s => s >= 0); skewed = all.length > 1 && Math.max(...all) - Math.min(...all) > 4 ? skewed + 1 : 0; if (skewed > 6) bad('남은 시간이 폰마다 다름: ' + all) }
  const now = st.map(s => s.h.replace(/ · .*/, '') + s.inv).join('|'); if (now !== lastRound) { lastRound = now; lastAt = Date.now() } maxStall = Math.max(maxStall, Date.now() - lastAt)
  if (CASE === 'freeze' && turn % 1 === 0) { const t = Date.now() - T0
    if (!frozen && t > 14_000 * (acted + 1) && acted < 3) { const i = acted % 2 === 0 ? 0 : 1; const cdp = await ps[i].context().newCDPSession(ps[i]); await cdp.send('Page.setWebLifecycleState', { state: 'frozen' }); await ps[i].context().setOffline(true); frozen = { i, cdp, at: t }; say('화면 꺼짐', name(i)) }
    else if (frozen && t - frozen.at > 15_000 / (acted + 1) ) { await ps[frozen.i].context().setOffline(false); await frozen.cdp.send('Page.setWebLifecycleState', { state: 'active' }); say('다시 켜짐', name(frozen.i)); frozen = null; acted++ } }
  if (CASE === 'monkey' && turn % 23 === 0) { const i = turn % N; say('새로고침', name(i)); await ps[i].reload().catch(() => {}) }
  await new Promise(f => setTimeout(f, 60))
}
const end = await Promise.all(ps.map(state)); say('마지막 상태', JSON.stringify(end.map(s => s && (s.final ? '최종' : s.h)))); say('가장 오래 멈춘 시간', maxStall, 'ms / 안내 문구', JSON.stringify(toasts)); if (errs.length) bad('브라우저 오류 ' + errs.slice(0, 3).join(' | '))
console.log(problems.length ? `문제 ${problems.length}건 [${CASE}]` : `이상 없음 [${CASE}]`); process.exit(problems.length ? 1 : 0)
