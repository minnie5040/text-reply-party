/**
 * 서버 없이 참가자끼리 공유하는 상태(presence)만으로 게임을 진행한다.
 * 상태를 전달하는 방법은 아티팩트의 room 기능(artifact/)이나 MQTT 중계(web/)로 바꿔 끼운다.
 * - 한 폰이 진행자(호스트)가 되어 규칙(server/room.ts)을 돌리고, 게임 전체 상태를 presence.h로 알린다.
 * - 나머지는 조작을 presence.p.q에 번호를 붙여 올리고, 진행자가 처리한 번호(h.k)를 보고 완료를 안다.
 * - 진행자가 사라지면 모두가 마지막 상태를 갖고 있으므로, 입장 순서대로 다음 사람이 이어받는다.
 */
import type { Action, RoomView } from '../shared/types.ts'
import { GameError, Room, type Snapshot } from '../server/room.ts'
import cards from '../cards/spicy.json'

const inbox = cards.inbox.map((c, i) => ({ id: `i${i}`, ...c }))
const replies = cards.reply.map((text, i) => ({ id: `r${i}`, text }))
const scale = window.__scale ?? 1
const GONE = 6000 * scale, STEP = 3000 * scale, LOST = 20_000 * scale, STALE = 30 * 60_000

type Seat = { g: string; t: string; n: string; c: number }
type Me = Partial<Seat> & { t: string; q: [number, Action][] }
type Hosting = { g: string; e: number; s: Snapshot; k: Record<string, [number, string]>; bye?: boolean }
export type OpenGame = { g: string; host: string; color: number; count: number; playing: boolean }
export type State = {
  status: 'loading' | 'ready' | 'off'; online: boolean; error: string
  room: (RoomView & { deadline: number | null }) | null; joining: boolean; games: OpenGame[]
}

const store = {
  get<T>(k: string): T | null { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T } catch { return null } },
  set(k: string, v: unknown) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)) } catch { /* 저장 없이 진행 */ } },
}
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0')

export class Net {
  state: State = { status: 'loading', online: true, error: '', room: null, joining: false, games: [] }
  private listeners = new Set<() => void>()
  private io: ClaudeRoom | null = null
  private token = store.get<string>('token') ?? newId()
  private seat: Seat | null = null
  private queue: [number, Action][] = []
  private pending = new Map<number, (err: string) => void>()
  private last: Hosting | null = null // 마지막으로 들은 게임 상태. 시각은 내 시계 기준
  private heard: Hosting | null = null // 그 상태의 원본
  private engine: Room | null = null // 내가 진행자일 때만 있다
  private epoch = 0
  private acks: Hosting['k'] = {}
  private takeover?: ReturnType<typeof setTimeout>
  private lost?: ReturnType<typeof setTimeout>
  private errorTimer?: ReturnType<typeof setTimeout>
  private wasHost = false
  private dirty = false
  private syncing = false

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  get = () => this.state
  private set(p: Partial<State>) { this.state = { ...this.state, ...p }; for (const f of this.listeners) f() }
  fail(error: string) { this.set({ error }); clearTimeout(this.errorTimer); this.errorTimer = setTimeout(() => this.set({ error: '' }), 3500) }

  private key: string
  /** token을 주면 이 탭에서만 쓰는 다른 사람이 된다. */
  constructor(key = 'game', private tabToken = '') {
    this.key = tabToken ? `${key}:${tabToken}` : key
    if (tabToken) this.token = tabToken
  }

  async start(connect: () => Promise<ClaudeRoom | null | undefined> | undefined) {
    if (this.io) return
    if (!this.tabToken) store.set('token', this.token)
    const slow = setTimeout(() => this.set({ status: 'off' }), 12_000)
    const io = await connect()?.catch(() => null)
    clearTimeout(slow)
    if (!io) return this.set({ status: 'off' })
    this.io = io
    const dead = () => { this.engine?.dispose(); this.engine = null; this.set({ status: 'off', room: null }) }
    const saved = store.get<{ seat: Seat; last: Hosting | null; host: boolean; at: number }>(this.key)
    if (saved && Date.now() - saved.at < STALE) { this.seat = saved.seat; this.last = saved.last; this.wasHost = saved.host; this.set({ joining: true }) }
    this.sendMe()
    io.onPeers(() => this.onPeers(), dead)
    io.onConnection(online => this.set({ online }), dead)
    this.set({ status: 'ready' })
  }

  // ---------- 내 자리 ----------
  private sendMe() {
    const p: Me = { t: this.token, q: this.queue, ...(this.seat ?? {}) }
    this.io?.presence({ p }).catch(() => {})
  }
  private save() {
    store.set(this.key, this.seat && { seat: this.seat, last: this.last, host: !!this.engine, at: Date.now() })
  }

  create(name: string, color: number) {
    this.sit(newId(), name, color)
    this.host(new Room({ code: this.seat!.g, inbox, replies, timeScale: scale, onChange: () => this.changed() }), 1, {})
  }
  join(g: string, name: string, color: number) {
    this.sit(g, name, color)
    this.onPeers()
  }
  private sit(g: string, n: string, c: number) {
    this.seat = { g, t: this.token, n, c }
    this.last = null; this.queue = []; this.wasHost = false
    this.set({ joining: true, room: null })
    this.sendMe()
  }
  private stand(error?: string) {
    this.stopTimers()
    this.seat = null; this.last = null; this.queue = []
    for (const done of this.pending.values()) done('')
    this.pending.clear()
    this.sendMe(); this.save()
    this.set({ room: null, joining: false })
    if (error) this.fail(error)
  }
  leave() {
    if (this.engine) {
      const me = this.engine.players.find(p => p.token === this.token && !p.left)
      if (me) this.engine.leave(me.id)
      const h = this.pack()
      this.engine.dispose(); this.engine = null
      // 다음 사람이 바로 이어받게 마지막 상태를 잠시 남겨둔다
      this.io?.presence({ h: { ...h, bye: true } }).catch(() => {})
      setTimeout(() => { if (!this.engine) this.io?.presence({ h: null }).catch(() => {}) }, STEP * 4)
    }
    this.stand()
  }

  act(a: Action): Promise<boolean> {
    if (this.engine) {
      try { this.engine.act(this.engine.players.find(p => p.token === this.token && !p.left)!.id, a); return Promise.resolve(true) }
      catch (e) { this.fail(e instanceof GameError ? e.message : '문제가 생겼어요. 다시 시도해 주세요.'); return Promise.resolve(false) }
    }
    const seq = Math.max(Date.now(), (this.queue.at(-1)?.[0] ?? 0) + 1)
    this.queue = [...this.queue, [seq, a]]
    this.sendMe()
    return new Promise(resolve => {
      const finish = (err: string) => {
        clearTimeout(timer); this.pending.delete(seq)
        if (err) this.fail(err)
        resolve(!err)
      }
      const timer = setTimeout(() => {
        this.queue = this.queue.filter(q => q[0] !== seq); this.sendMe()
        finish('연결이 불안정해요. 다시 시도해 주세요.')
      }, 12_000)
      this.pending.set(seq, finish)
    })
  }

  // ---------- 다른 사람들의 상태 ----------
  private others() {
    return (this.io?.peers() ?? []).filter(p => p.kind === 'viewer').map(p => ({
      peer: p.peer, me: p.sameTab,
      skew: p.skew ?? 0, p: p.presence.p as Me | undefined, h: p.presence.h as Hosting | undefined,
    }))
  }

  private onPeers() {
    const peers = this.others()
    this.listGames(peers)
    if (!this.seat) return
    const g = this.seat.g
    const myPeer = peers.find(p => p.me)?.peer ?? ''
    const hosts = peers.filter(p => !p.me && p.h?.g === g && p.h.s && Number.isFinite(p.h.e))
      .sort((a, b) => b.h!.e - a.h!.e || (a.peer < b.peer ? -1 : 1))
    const best = hosts[0]
    if (this.engine) {
      // 진행자가 둘이면 나중에 이어받은 쪽이 남는다
      if (best && !best.h!.bye && (best.h!.e > this.epoch || (best.h!.e === this.epoch && best.peer < myPeer))) {
        this.engine.dispose(); this.engine = null
        this.io?.presence({ h: null }).catch(() => {})
      } else return this.serve(peers)
    }
    if (best && best.h!.e >= (this.last?.e ?? 0)) {
      if (!this.follow(best.h!, best.skew)) return
      if (!best.h!.bye) return this.stopTimers()
      this.waitForHost(peers, 0)
    } else this.waitForHost(peers, this.wasHost ? GONE / 2.5 : GONE)
  }

  private listGames(peers: ReturnType<Net['others']>) {
    const games: OpenGame[] = []
    for (const { h } of peers) {
      if (!h?.s?.pl || h.bye || games.some(x => x.g === h.g)) continue
      const here = h.s.pl.filter(p => p[6][4] !== '1')
      const host = here.find(p => p[0] === h.s.ho)
      if (host) games.push({ g: h.g, host: String(host[2]), color: Number(host[3]) || 0, count: here.length, playing: h.s.ph !== 'lobby' })
    }
    if (JSON.stringify(games) !== JSON.stringify(this.state.games)) this.set({ games })
  }

  /** 진행자가 알린 상태를 내 화면으로 바꾼다. 자리를 잃었으면 false. */
  private follow(h: Hosting, skew: number): boolean {
    const changed = h !== this.heard
    this.heard = h
    // 시계가 틀린 폰에서도 남은 시간이 맞게 보이도록 옮긴다. 작은 차이는 전달 시간이라 무시한다
    if (changed || !this.last) this.last = h.s.en === null || Math.abs(skew) < 2000 ? h : { ...h, s: { ...h.s, en: h.s.en + skew } }
    const ack = h.k?.[this.token]
    if (ack) {
      const before = this.queue.length
      this.queue = this.queue.filter(([seq]) => seq > ack[0])
      for (const [seq, done] of [...this.pending]) if (seq <= ack[0]) done(seq === ack[0] ? ack[1] : '')
      if (this.queue.length !== before) this.sendMe()
      if (ack[0] === 0 && ack[1]) { this.stand(ack[1]); return false }
    }
    if (!changed && this.state.room) return true
    try {
      const r = Room.restore({ code: h.g, inbox, replies }, this.last.s, false)
      this.show(r)
      this.save()
    } catch (e) { console.error(e) }
    return true
  }
  private show(r: Room) {
    const me = r.players.find(p => p.token === this.token && !p.left)
    if (!me) return
    const v = r.view(me.id)
    this.set({ joining: false, room: { ...v, deadline: v.remaining === null ? null : Date.now() + v.remaining } })
  }

  // ---------- 진행자 이어받기 ----------
  private stopTimers() { clearTimeout(this.takeover); clearTimeout(this.lost); this.takeover = this.lost = undefined }

  private waitForHost(peers: ReturnType<Net['others']>, delay: number) {
    const g = this.seat!.g
    this.lost ??= setTimeout(() => { this.lost = undefined; if (this.seat && !this.engine) this.stand('방이 사라졌어요. 다시 만들어 주세요.') }, LOST)
    if (this.takeover || !this.last) return
    const here = new Set(peers.filter(p => p.p?.g === g).map(p => p.p!.t))
    here.add(this.token)
    const order = this.last.s.pl.filter(p => p[6][4] !== '1' && here.has(p[1])).map(p => p[1])
    const rank = order.indexOf(this.token)
    if (rank < 0) return
    this.takeover = setTimeout(() => {
      this.takeover = undefined
      if (!this.seat || this.engine || !this.last) return
      const { s, e, k } = this.last
      const room = Room.restore({ code: g, inbox, replies, timeScale: scale, onChange: () => this.changed() }, s, true)
      this.host(room, e + 1, { ...k })
    }, delay + rank * STEP)
  }

  // ---------- 진행 ----------
  private host(room: Room, epoch: number, acks: Hosting['k']) {
    this.stopTimers()
    this.engine = room; this.epoch = epoch; this.acks = acks; this.dirty = true
    // 이어받기 전에 올려둔 내 조작도 처리한다
    this.serve(this.others())
    this.publish()
  }

  private serve(peers: ReturnType<Net['others']>) {
    const room = this.engine!, g = this.seat!.g
    this.syncing = true
    const here = new Map<string, Me[]>(), away = new Set<string>()
    for (const { p, me } of peers) {
      if (me || !p || typeof p.t !== 'string') continue
      if (p.g === g) here.set(p.t, [...(here.get(p.t) ?? []), p]); else away.add(p.t)
    }
    here.set(this.token, [{ ...this.seat!, q: this.queue }])
    for (const p of [...room.players]) {
      if (p.left) continue
      const on = here.has(p.token)
      if (!on && away.has(p.token)) room.leave(p.id)
      else if (p.online !== on) room.setOnline(p.id, on)
    }
    for (const [t, tabs] of here) {
      let player = room.players.find(p => p.token === t && !p.left)
      if (!player) {
        try {
          player = room.join(t, String(tabs[0].n ?? ''), Math.min(7, Math.max(0, Number(tabs[0].c) | 0)))
          this.ack(t, 0, '')
        } catch (e) { this.ack(t, 0, e instanceof GameError ? e.message : '들어갈 수 없어요.'); continue }
      }
      for (const [seq, a] of tabs.flatMap(p => Array.isArray(p.q) ? p.q : []).sort((x, y) => x[0] - y[0])) {
        if (!(seq > (this.acks[t]?.[0] ?? 0))) continue
        let err = ''
        try { room.act(player.id, a) } catch (e) { err = e instanceof GameError ? e.message : '다시 시도해 주세요.' }
        this.ack(t, seq, err)
      }
    }
    for (const t of Object.keys(this.acks)) if (!here.has(t) && !room.players.some(p => p.token === t && !p.left)) delete this.acks[t]
    const mine = this.acks[this.token]?.[0] ?? 0
    for (const [seq, done] of [...this.pending]) if (seq <= mine) done('')
    this.queue = this.queue.filter(([seq]) => seq > mine)
    this.syncing = false
    if (this.dirty) this.publish()
  }
  private ack(t: string, seq: number, err: string) {
    const old = this.acks[t]
    if (old && old[0] === seq && old[1] === err) return
    this.acks[t] = [seq, err]; this.dirty = true
  }
  private changed() { this.dirty = true; if (!this.syncing) this.publish() }
  private pack(): Hosting { return { g: this.seat!.g, e: this.epoch, s: this.engine!.snapshot(), k: { ...this.acks } } }
  private publish() {
    if (!this.engine || !this.seat) return
    this.dirty = false
    this.last = this.pack()
    this.io?.presence({ h: this.last }).catch(e => { console.error(e); this.fail('상태를 보내지 못했어요. 다시 시도해 주세요.') })
    this.show(this.engine)
    this.save()
  }
}
