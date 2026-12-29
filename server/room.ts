import { MAX_PLAYERS, MIN_PLAYERS, NAME_MAX, PARTY_MIN, passed } from '../shared/types.ts'
import type { Action, Highlight, InboxCard, Phase, ReplyCard, RoomView } from '../shared/types.ts'
import { Deck, pack, shuffle, unpack } from './deck.ts'

export const HAND = 7
/** 2인 규칙: 한 라운드에 보내는 답장 수와 한 사람이 문자를 보내는 횟수 */
export const DUO = { replies: 2, turns: 5 }
/** 2인 규칙에서 섞이는 랜덤 답장의 작성자 */
const NOBODY = '', NOBODY_NAME = '랜덤 답장'
export const TIMES = {
  pick: 20_000, reply: 45_000, rate: 12_000, reveal: 10_000, judge: 30_000,
  result: 10_000, waiting: 60_000, final: 60_000, hostGrace: 15_000,
}

export interface Player {
  id: string; token: string; name: string; color: number; score: number
  hand: ReplyCard[]; swapped: boolean; online: boolean; away: boolean
  spectator: boolean; left: boolean; missed: number
}
interface Submission { card: ReplyCard; playerId: string }
interface Options {
  code: string; inbox: InboxCard[]; replies: ReplyCard[]
  onChange?: () => void; rng?: () => number; timeScale?: number
}

export interface Snapshot {
  ph: Phase; ho: string; ro: number; qu: string[]; ju: string | null
  pl: [string, string, string, number, number, number[], string, number][]
  ch: number[]; in: number | null; su: [number, string][]; rv: number
  vo: [string, boolean][]; ta: [number, number][]; be: [string, number][]; bd: boolean
  re: [number, boolean] | null
  hi: [number, number, number, string, number, number][]
  du?: boolean
  en: number | null; sq: number; ui: string; ur: string
}

export class GameError extends Error {}

export class Room {
  readonly code: string
  phase: Phase = 'lobby'
  players: Player[] = []
  hostId = ''
  round = 0
  private duo = false
  lastActive = Date.now()
  private queue: string[] = []
  private sender: string | null = null
  private choices: InboxCard[] = []
  private inbox: InboxCard | null = null
  private subs: Submission[] = []
  private revealed = 0
  /** 지금 공개된 답장에 대한 투표. true가 붐업 */
  private votes = new Map<string, boolean>()
  /** 투표가 끝난 답장의 결과. subs와 순서가 같다 */
  private tally: { up: number; down: number }[] = []
  private best = new Map<string, number>()
  private bestDone = false
  private result: RoomView['result'] = null
  private highlights: (Highlight & { authorId: string })[] = []
  private endsAt: number | null = null
  private timer?: ReturnType<typeof setTimeout>
  private hostTimer?: ReturnType<typeof setTimeout>
  private inboxDeck: Deck<InboxCard>
  private replyDeck: Deck<ReplyCard>
  private rng: () => number
  private scale: number
  private onChange: () => void
  private seq = 0
  private replyIds: Map<string, number>

  constructor(o: Options) {
    this.code = o.code
    this.rng = o.rng ?? Math.random
    this.scale = o.timeScale ?? 1
    this.onChange = o.onChange ?? (() => {})
    this.inboxDeck = new Deck(o.inbox, this.rng)
    this.replyDeck = new Deck(o.replies, this.rng)
    this.replyIds = new Map(o.replies.map((c, i) => [c.text, i]))
  }

  // ---------- 입장과 접속 ----------
  join(token: string, rawName: string, color: number): Player {
    const known = this.players.find(p => p.token === token && !p.left)
    if (known) { this.setOnline(known.id, true); return known }
    if (this.present().length >= MAX_PLAYERS) throw new GameError('방이 가득 찼어요. 최대 8명까지 들어올 수 있어요.')
    const name = this.uniqueName(rawName)
    const player: Player = {
      id: `p${++this.seq}`, token, name, color, score: 0, hand: [], swapped: false,
      online: true, away: false, spectator: this.phase !== 'lobby', left: false, missed: 0,
    }
    this.players.push(player)
    if (!this.host()) this.hostId = player.id
    this.touch()
    return player
  }

  setOnline(id: string, online: boolean) {
    const p = this.player(id)
    if (!p || p.left) return
    p.online = online
    if (online) {
      p.missed = 0
      p.away = false
      if (id === this.hostId) { clearTimeout(this.hostTimer); this.hostTimer = undefined }
      else if (!this.host()?.online && !this.hostTimer) this.passHost()
      if (this.phase === 'waiting' && this.active().length >= this.need()) return this.nextRound()
    } else if (id === this.hostId) {
      // 새로고침 정도로는 방장이 바뀌지 않게 잠깐 기다린다
      this.watchHost()
    }
    if (!online) this.checkVotes()
    this.touch()
  }

  leave(id: string) {
    const p = this.player(id)
    if (!p || p.left) return
    p.left = true
    p.online = false
    this.replyDeck.discard(p.hand)
    p.hand = []
    if (id === this.hostId) this.passHost()
    if (this.phase === 'lobby') this.players = this.players.filter(x => x !== p)
    else if (this.phase === 'final') this.checkBest()
    else if (!p.spectator && this.active().length < this.need() && this.phase !== 'waiting' && this.phase !== 'result') this.wait()
    else if (this.phase === 'reply') this.checkReplies()
    else this.checkVotes()
    this.touch()
  }

  // ---------- 조작 ----------
  act(id: string, a: Action) {
    const p = this.player(id)
    if (!p || p.left) throw new GameError('방에 참가하고 있지 않아요.')
    if (a.type === 'leave') return this.leave(id)
    const sender = id === this.sender
    switch (a.type) {
      case 'start':
        if (id !== this.hostId) throw new GameError('방장만 시작할 수 있어요.')
        this.expect('lobby', 'final')
        this.start()
        break
      case 'pick': {
        this.expect('pick')
        if (!sender) throw new GameError('문자를 보낼 차례가 아니에요.')
        const card = this.choices.find(c => c.id === a.id)
        if (!card) throw new GameError('고를 수 없는 문자예요.')
        this.setInbox(card)
        break
      }
      case 'reply': {
        this.expect('reply')
        if (!this.mustReply(p)) throw new GameError('지금은 답장할 수 없어요.')
        const card = p.hand.find(c => c.id === a.id)
        if (!card) throw new GameError('손에 없는 카드예요.')
        this.submit(p, card)
        this.checkReplies()
        break
      }
      case 'swap':
        this.expect('reply')
        if (!this.mustReply(p) || this.sent(p)) throw new GameError('지금은 바꿀 수 없어요.')
        if (p.swapped) throw new GameError('손패 교체는 한 판에 한 번만 할 수 있어요.')
        {
          const old = p.hand
          p.hand = this.replyDeck.draw(HAND)
          this.replyDeck.discard(old)
          p.swapped = true
        }
        break
      case 'reveal':
        this.expect('reveal')
        if (!sender) throw new GameError('문자를 보낸 사람만 넘길 수 있어요.')
        this.revealNext()
        break
      case 'judge': {
        this.expect('judge')
        if (!sender) throw new GameError('문자를 보낸 사람만 뽑을 수 있어요.')
        const s = this.subs.find(x => x.card.id === a.id)
        if (!s) throw new GameError('고를 수 없는 답장이에요.')
        this.choose(s, false)
        break
      }
      case 'vote': {
        const s = this.subs[this.revealed - 1]
        // 누르는 사이에 다음 답장으로 넘어갔으면 엉뚱한 답장에 들어가지 않게 버린다
        if (this.phase !== 'rate' || s.card.id !== a.id) return
        if (p.spectator || p.away) throw new GameError('투표할 수 없어요.')
        if (s.playerId === id) throw new GameError('자기 답장에는 투표할 수 없어요.')
        this.votes.set(id, a.up === true)
        this.checkVotes()
        break
      }
      case 'best': {
        this.expect('final')
        const h = this.highlights.find(x => x.round === a.round)
        if (!h || this.bestDone) throw new GameError('투표할 수 없어요.')
        if (h.authorId === id) throw new GameError('자기 답장에는 투표할 수 없어요.')
        this.best.set(id, a.round)
        this.checkBest()
        break
      }
    }
    this.touch()
  }

  // ---------- 진행 ----------
  private start() {
    const joining = this.players.filter(p => !p.left && p.online)
    if (joining.length < MIN_PLAYERS) throw new GameError('2명 이상 접속해야 시작할 수 있어요.')
    this.duo = joining.length < PARTY_MIN
    for (const p of this.players) this.replyDeck.discard(p.hand)
    this.players = this.players.filter(p => !p.left)
    for (const p of this.players) Object.assign(p, {
      score: 0, hand: [], swapped: false, missed: 0, away: false, spectator: !p.online,
    })
    for (const p of joining) p.hand = this.replyDeck.draw(HAND)
    const first = Math.floor(this.rng() * joining.length)
    const order = [...joining.slice(first), ...joining.slice(0, first)].map(p => p.id)
    const turns = this.duo ? DUO.turns : joining.length <= 5 ? 2 : 1
    this.queue = Array.from({ length: turns }, () => order).flat()
    this.round = 0
    this.highlights = []
    this.best.clear()
    this.bestDone = false
    this.nextRound()
  }

  private nextRound() {
    this.clearRound()
    if (this.active().length < this.need()) return this.wait()
    let next: Player | undefined
    // 자리를 비운 사람의 차례는 건너뛰고 보충하지 않는다
    while (this.queue.length && !next) {
      const p = this.player(this.queue.shift()!)
      if (p && !p.left && !p.away) next = p
    }
    if (!next) return this.finish()
    this.round++
    this.sender = next.id
    for (const p of this.active()) p.hand.push(...this.replyDeck.draw(HAND - p.hand.length))
    this.choices = this.inboxDeck.draw(3)
    this.go('pick')
  }

  private setInbox(card: InboxCard) {
    this.inbox = card
    this.go('reply')
  }

  private submit(p: Player, card: ReplyCard) {
    p.hand = p.hand.filter(c => c !== card)
    this.subs.push({ card, playerId: p.id })
  }

  private checkReplies() {
    if (this.phase === 'reply' && !this.active().some(p => this.mustReply(p))) this.startReveal()
  }

  private startReveal() {
    if (!this.subs.length) return this.nextRound()
    if (this.duo) for (const card of this.replyDeck.draw(1)) this.subs.push({ card, playerId: NOBODY })
    this.subs = shuffle(this.subs, this.rng)
    this.revealed = this.duo ? 0 : 1
    this.go(this.duo ? 'reveal' : 'rate')
  }

  private revealNext() {
    this.revealed++
    if (this.revealed < this.subs.length) return this.go('reveal')
    this.go('judge')
  }

  /** 지금 답장에 투표할 수 있는 사람 */
  private voters() {
    const author = this.subs[this.revealed - 1]?.playerId
    return this.active().filter(p => p.id !== author && (p.online || this.votes.has(p.id)))
  }

  private checkVotes() {
    if (this.phase !== 'rate') return
    const can = this.voters()
    if (can.length && can.every(p => this.votes.has(p.id))) this.countVotes()
  }

  private countVotes() {
    const up = [...this.votes.values()].filter(Boolean).length
    this.tally.push({ up, down: this.votes.size - up })
    if (this.revealed === this.subs.length) return this.settle(false)
    this.revealed++
    this.votes.clear()
    this.go('rate')
  }

  /** 2인 규칙에서 하나를 뽑는다. 뽑힌 답장은 붐업, 나머지는 붐따가 된다. */
  private choose(picked: Submission, auto: boolean) {
    this.tally = this.subs.map(s => s === picked ? { up: 1, down: 0 } : { up: 0, down: 1 })
    this.settle(auto)
  }

  private settle(auto: boolean) {
    const at = Date.now()
    this.result = { at, auto }
    const good = this.subs.map((s, i) => ({ ...s, ...this.tally[i] })).filter(passed)
    for (const s of good) { const p = this.player(s.playerId); if (p) p.score++ }
    // 라운드마다 붐업을 가장 많이 받은 답장 하나를 마지막 투표 후보로 남긴다
    const top = good.reduce<(typeof good)[number] | null>((a, b) => a && a.up >= b.up ? a : b, null)
    if (top) this.highlights.push({
      round: this.round, inbox: this.inbox!, reply: top.card.text, author: this.player(top.playerId)?.name ?? NOBODY_NAME,
      authorId: top.playerId, at, votes: 0, mine: false,
    })
    this.go('result')
  }

  /** 인원 부족. 하던 라운드는 없던 일로 하고, 돌아오면 같은 사람 차례부터 다시 한다. */
  private wait() {
    for (const s of this.subs) {
      const p = this.player(s.playerId)
      if (p && !p.left) p.hand.push(s.card)
      else this.replyDeck.discard([s.card])
    }
    this.subs = []
    if (this.sender) { this.queue.unshift(this.sender); this.round-- }
    this.clearRound()
    this.go('waiting')
  }

  private finish() {
    this.clearRound()
    if (!this.highlights.length) this.bestDone = true
    this.go('final')
    this.checkBest()
  }

  private checkBest() {
    if (this.phase !== 'final' || this.bestDone) return
    const can = this.present().filter(p => p.online && this.highlights.some(h => h.authorId !== p.id))
    if (can.every(p => this.best.has(p.id))) this.closeBest()
  }

  private closeBest() {
    clearTimeout(this.timer)
    this.endsAt = null
    this.bestDone = true
    for (const h of this.highlights) h.votes = [...this.best.values()].filter(r => r === h.round).length
  }

  private clearRound() {
    this.inboxDeck.discard(this.choices)
    this.replyDeck.discard(this.subs.map(s => s.card))
    this.sender = null
    this.choices = []
    this.inbox = null
    this.subs = []
    this.revealed = 0
    this.votes.clear()
    this.tally = []
    this.result = null
  }

  private go(phase: Exclude<Phase, 'lobby'>) {
    this.phase = phase
    this.endsAt = Date.now() + TIMES[phase] * this.scale
    this.arm()
  }

  private arm() {
    clearTimeout(this.timer)
    if (this.endsAt === null) return
    this.timer = setTimeout(() => { this.timeUp(); this.onChange() }, Math.max(0, this.endsAt - Date.now()))
  }

  private timeUp() {
    switch (this.phase) {
      case 'pick':
        if (this.duoGone()) return this.wait()
        return this.setInbox(this.pickOne(this.choices))
      case 'reply':
        for (const p of this.active()) {
          if (!this.mustReply(p)) continue
          // 두 명이면 상대 없이 계속하지 않고 바로 멈춰서 기다린다
          if (!p.online && ++p.missed >= (this.duo ? 1 : 2)) { p.away = true; continue }
          while (this.mustReply(p)) this.submit(p, this.pickOne(p.hand))
        }
        return this.active().length < this.need() ? this.wait() : this.startReveal()
      case 'reveal': return this.revealNext()
      case 'judge':
        if (this.duoGone()) return this.wait()
        return this.choose(this.pickOne(this.subs), true)
      case 'rate': return this.countVotes()
      case 'result': return this.nextRound()
      case 'waiting': return this.finish()
      case 'final': return this.closeBest()
    }
  }

  dispose() { clearTimeout(this.timer); clearTimeout(this.hostTimer) }

  private watchHost() {
    clearTimeout(this.hostTimer)
    this.hostTimer = setTimeout(() => {
      this.hostTimer = undefined
      if (!this.host()?.online) { this.passHost(); this.onChange() }
    }, TIMES.hostGrace * this.scale)
  }

  // ---------- 저장과 복원 (아티팩트판에서 진행을 다른 폰으로 넘길 때 쓴다) ----------
  /** 게임 전체를 4KB 안에 들어가는 JSON으로 만든다. 카드는 번호로만 적는다. */
  snapshot(): Snapshot {
    const n = (c: { id: string }) => Number(c.id.slice(1))
    return {
      ph: this.phase, ho: this.hostId, ro: this.round, qu: this.queue, ju: this.sender,
      pl: this.players.map(p => [p.id, p.token, p.name, p.color, p.score, p.hand.map(n),
        [p.swapped, p.online, p.away, p.spectator, p.left].map(Number).join(''), p.missed]),
      ch: this.choices.map(n), in: this.inbox ? n(this.inbox) : null,
      su: this.subs.map(x => [n(x.card), x.playerId]), rv: this.revealed,
      vo: [...this.votes], ta: this.tally.map(t => [t.up, t.down]), be: [...this.best], bd: this.bestDone,
      re: this.result && [this.result.at, this.result.auto],
      hi: this.highlights.map(h => [h.round, n(h.inbox), this.replyIds.get(h.reply)!, h.authorId, h.at, h.votes]),
      ...(this.duo && { du: true }), en: this.endsAt, sq: this.seq, ui: pack(this.inboxDeck.spent.map(n)), ur: pack(this.replyDeck.spent.map(n)),
    }
  }

  /** live가 아니면 보기 전용이라 시간이 흘러도 스스로 진행하지 않는다. */
  static restore(o: Options, s: Snapshot, live: boolean): Room {
    const r = new Room(o)
    const I = (i: number) => o.inbox[i], R = (i: number) => o.replies[i]
    r.phase = s.ph; r.hostId = s.ho; r.round = s.ro; r.queue = [...s.qu]; r.sender = s.ju; r.duo = !!s.du
    r.players = s.pl.map(([id, token, name, color, score, hand, f, missed]) => ({
      id, token, name, color, score, hand: hand.map(R), missed,
      swapped: f[0] === '1', online: f[1] === '1', away: f[2] === '1', spectator: f[3] === '1', left: f[4] === '1',
    }))
    r.choices = s.ch.map(I); r.inbox = s.in === null ? null : I(s.in)
    r.subs = s.su.map(([c, playerId]) => ({ card: R(c), playerId })); r.revealed = s.rv
    r.votes = new Map(s.vo); r.tally = s.ta.map(([up, down]) => ({ up, down })); r.best = new Map(s.be); r.bestDone = s.bd
    const name = (id: string) => id === NOBODY ? NOBODY_NAME : r.player(id)?.name ?? '손님'
    r.result = s.re && { at: s.re[0], auto: s.re[1] }
    r.highlights = s.hi.map(([round, i, c, authorId, at, votes]) => ({
      round, inbox: I(i), reply: R(c).text, authorId, author: name(authorId), at, votes, mine: false,
    }))
    r.endsAt = s.en; r.seq = s.sq
    if (!live) return r
    const onTable = new Set([...r.players.flatMap(p => p.hand), ...r.subs.map(x => x.card)])
    r.replyDeck = new Deck(o.replies, r.rng, unpack(s.ur).map(R), onTable)
    r.inboxDeck = new Deck(o.inbox, r.rng, unpack(s.ui).map(I), new Set(r.choices))
    // 넘겨받는 사이에 시간이 지났어도 바로 끝나지 않게 조금 여유를 준다
    if (r.endsAt !== null) { r.endsAt = Math.max(r.endsAt, Date.now() + 3000 * r.scale); r.arm() }
    if (!r.host()?.online) r.watchHost()
    return r
  }

  // ---------- 도우미 ----------
  private player(id: string) { return this.players.find(p => p.id === id) }
  private present() { return this.players.filter(p => !p.left) }
  private active() { return this.players.filter(p => !p.left && !p.away && !p.spectator) }
  private host() { return this.players.find(p => p.id === this.hostId && !p.left) }
  private pickOne<T>(xs: T[]): T { return xs[Math.floor(this.rng() * xs.length)] }
  private mustReply(p: Player) {
    return !p.left && !p.away && !p.spectator && p.id !== this.sender && p.hand.length > 0
      && this.sent(p) < this.quota()
  }
  private need() { return this.duo ? MIN_PLAYERS : PARTY_MIN }
  private quota() { return this.duo ? DUO.replies : 1 }
  private sent(p: Player) { return this.subs.filter(s => s.playerId === p.id).length }
  /** 2인 규칙에서 문자를 보낸 사람이 끊겼으면 자리 비움으로 바꾼다. */
  private duoGone() {
    const j = this.duo && this.sender ? this.player(this.sender) : undefined
    if (!j || j.online) return false
    j.away = true
    return true
  }
  private passHost() {
    clearTimeout(this.hostTimer)
    this.hostTimer = undefined
    const next = this.present().find(p => p.online) ?? this.present()[0]
    if (next) this.hostId = next.id
  }
  private expect(...phases: Phase[]) {
    if (!phases.includes(this.phase)) throw new GameError('이미 다음 단계로 넘어갔어요.')
  }
  private touch() { this.lastActive = Date.now(); this.onChange() }
  private uniqueName(raw: string) {
    const base = [...raw.replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('') || '손님'
    const taken = new Set(this.present().map(p => p.name))
    let name = base
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`
    return name
  }

  /** 한 사람에게 보여줄 정보만 담는다. 남의 손패와 공개 전 작성자는 들어가지 않는다. */
  view(id: string): RoomView {
    const me = this.player(id)!
    const shown = ['judge', 'result'].includes(this.phase) ? this.subs.length : ['reveal', 'rate'].includes(this.phase) ? this.revealed : 0
    return {
      code: this.code, phase: this.phase, hostId: this.hostId, you: id, duo: this.duo,
      players: this.players.filter(p => !p.left || (this.phase === 'final' && !p.spectator)).map(p => ({
        id: p.id, name: p.name, color: p.color, score: p.score, online: p.online, away: p.away,
        spectator: p.spectator, submitted: this.phase === 'reply' && this.sent(p) >= this.quota(),
      })),
      round: this.round, totalRounds: this.round + this.queue.length, senderId: this.sender,
      remaining: this.endsAt === null || this.phase === 'lobby' ? null : Math.max(0, this.endsAt - Date.now()),
      choices: this.phase === 'pick' && id === this.sender ? this.choices : [],
      inbox: this.inbox,
      hand: me.hand, canSwap: this.phase === 'reply' && !me.swapped && this.mustReply(me) && !this.sent(me),
      mySubmissions: this.subs.filter(s => s.playerId === id).map(s => s.card.text),
      replies: this.subs.slice(0, shown).map((s, i) => ({
        id: s.card.id, text: s.card.text, mine: s.playerId === id, votes: this.tally[i] ?? null,
        author: this.phase === 'result' ? this.player(s.playerId)?.name ?? NOBODY_NAME : null,
      })),
      replyCount: this.phase === 'reply' ? 0 : this.subs.length,
      myVote: this.votes.get(id) ?? null, voted: this.votes.size, voters: this.phase === 'rate' ? this.voters().length : 0,
      result: this.result,
      highlights: this.phase === 'final'
        ? this.highlights.map(({ authorId, ...h }) => ({ ...h, mine: authorId === id })) : [],
      bestDone: this.bestDone, myBest: this.best.get(id) ?? null,
    }
  }
}
