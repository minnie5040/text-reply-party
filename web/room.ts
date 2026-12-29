import { Mqtt } from './mqtt.ts'

/**
 * 공개 MQTT 중계 서버. 가입 없이 쓰는 무료 서버라 가용성 보장이 없으므로 여러 곳에 동시에 보내고,
 * 하나라도 살아 있으면 게임이 이어진다. 내용은 링크에 든 열쇠로 암호화해서 중계 서버는 읽을 수 없다.
 */
const BROKERS = window.__brokers ?? [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
const BEAT = 3000, GONE = 10_000, GAP = 120

const enc = new TextEncoder(), dec = new TextDecoder()
export function newSecret() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}
export const isSecret = (s: string) => /^[\w-]{22}$/.test(s)
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))
export async function roomTopic(secret: string) {
  return 'text-reply-party/' + Array.from((await digest('topic:' + secret)).slice(0, 12), b => b.toString(16).padStart(2, '0')).join('')
}

type Wire = { i: string; n: number; p: Record<string, unknown> | null; t: number }
type Entry = { n: number; seen: number; skew: number; peer: Peer | null }

/** 아티팩트의 room 기능과 같은 모양으로, 같은 링크를 연 사람들의 상태를 서로 전달한다. */
export async function openRoom(secret: string): Promise<ClaudeRoom> {
  const topic = await roomTopic(secret)
  const key = await crypto.subtle.importKey('raw', await digest('key:' + secret), 'AES-GCM', false, ['encrypt', 'decrypt'])
  const id = newSecret()
  let mine: Record<string, unknown> = {}, n = 0, list: readonly Peer[] = []
  const others = new Map<string, Entry>()
  const peerFns = new Set<() => void>(), linkFns = new Set<(c: boolean) => void>()
  const wrap = (peer: string, presence: Record<string, unknown>, me: boolean): Peer => ({ peer, presence, kind: 'viewer', isMe: me, sameTab: me })
  const changed = () => {
    list = [wrap(id, mine, true), ...[...others.values()].flatMap(e => e.peer ?? [])]
    for (const f of peerFns) f()
  }

  const send = async (p: Wire['p']) => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const body = enc.encode(JSON.stringify({ i: id, n: ++n, p, t: Date.now() } satisfies Wire))
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body))
    const out = new Uint8Array(12 + sealed.length)
    out.set(iv); out.set(sealed, 12)
    for (const l of links) l.publish(out)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (ms = GAP) => { timer ??= setTimeout(() => { timer = undefined; void send(mine) }, ms) }

  const hear = async (raw: Uint8Array) => {
    let m: Wire
    try {
      const data = raw as Uint8Array<ArrayBuffer>
      m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12))))
    } catch { return } // 열쇠가 다른 메시지는 무시한다
    if (typeof m.i !== 'string' || m.i === id || typeof m.n !== 'number') return
    const old = others.get(m.i)
    if (old && m.n <= old.n) return // 다른 중계 서버로 이미 받은 메시지
    if (!old?.peer && m.p) soon(Math.random() * 200) // 새로 온 사람에게 내 상태를 바로 알린다
    const same = old?.peer && m.p && JSON.stringify(old.peer.presence) === JSON.stringify(m.p)
    // 전달 시간이 가장 짧았던 메시지로 두 폰의 시계 차이를 잰다
    const skew = Math.min(old?.skew ?? Infinity, Number.isFinite(m.t) ? Date.now() - m.t : Infinity)
    const peer = same ? old.peer : m.p ? wrap(m.i, m.p, false) : null
    if (peer) peer.skew = Number.isFinite(skew) ? skew : 0
    others.set(m.i, { n: m.n, seen: Date.now(), skew, peer })
    if (!same && (old?.peer || m.p)) changed()
  }

  let up = false
  const links = BROKERS.map(url => new Mqtt(url, topic, b => void hear(b), open => {
    if (open) soon(0)
    const now = links.some(l => l.open)
    if (now !== up) { up = now; for (const f of linkFns) f(up) }
  }))

  let beat = Date.now()
  setInterval(() => {
    const now = Date.now(), slept = now - beat > GONE / 2
    beat = now
    void send(mine)
    // 내 폰이 잠들었거나 끊겼던 동안은 남들이 나간 것으로 보지 않는다
    if (slept || !up) { for (const e of others.values()) e.seen = now; return }
    let lost = false
    for (const [k, e] of others) if (now - e.seen > GONE) { others.delete(k); lost ||= !!e.peer }
    if (lost) changed()
  }, BEAT)
  addEventListener('pagehide', () => void send(null))
  addEventListener('pageshow', e => { if (e.persisted) void send(mine) })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void send(mine) })

  changed()
  await new Promise<void>((ok, no) => {
    if (links.some(l => l.open)) return ok()
    const t = setTimeout(() => no(new Error('offline')), 11_000)
    linkFns.add(() => { clearTimeout(t); ok() })
  }).catch(() => {}) // 못 이어도 화면은 열고 계속 다시 시도한다
  // 먼저 와 있던 사람들의 상태가 도착할 시간을 준다
  await new Promise(r => setTimeout(r, 700))

  return {
    presence: async patch => {
      mine = { ...mine, ...patch }
      for (const k of Object.keys(mine)) if (mine[k] === null) delete mine[k]
      changed(); soon()
    },
    peers: () => list,
    onPeers: fn => { peerFns.add(fn); queueMicrotask(fn); return () => { peerFns.delete(fn) } },
    connected: () => up,
    onConnection: fn => { linkFns.add(fn); queueMicrotask(() => fn(up)); return () => { linkFns.delete(fn) } },
  }
}
