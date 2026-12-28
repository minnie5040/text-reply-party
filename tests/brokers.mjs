// 공개 중계 서버마다 메시지를 하나 보내 되돌아오는지 확인한다. 한 곳이라도 되면 성공. 실행: node tests/brokers.mjs
import { build } from 'vite'
import { readFileSync } from 'node:fs'
const out = await build({ configFile: false, logLevel: 'error', build: { write: false, lib: { entry: new URL('../web/mqtt.ts', import.meta.url).pathname, formats: ['es'] } } })
const { Mqtt } = await import('data:text/javascript,' + encodeURIComponent((Array.isArray(out) ? out[0] : out).output[0].code))
const urls = process.argv.slice(2).length ? process.argv.slice(2) : [...readFileSync(new URL('../web/room.ts', import.meta.url), 'utf8').matchAll(/'(wss:[^']+)'/g)].map(m => m[1])
const topic = 'text-reply-party/check-' + crypto.randomUUID()
const results = await Promise.all(urls.map(url => new Promise(done => {
  const t = Date.now(), body = crypto.getRandomValues(new Uint8Array(3000))
  const m = new Mqtt(url, topic, b => { if (Buffer.from(b).equals(Buffer.from(body))) { console.log(`정상 ${url} ${Date.now() - t}ms`); done(true) } }, open => open && m.publish(body))
  setTimeout(() => { console.log(`실패 ${url}`); done(false) }, 15_000)
})))
const n = results.filter(Boolean).length
console.log(`${n}/${urls.length} 사용 가능`)
process.exit(n ? 0 : 1)
