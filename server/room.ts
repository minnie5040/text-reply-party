import { MAX_PLAYERS, MIN_PLAYERS, NAME_MAX } from '../shared/types.ts'
import type { Action, Highlight, InboxCard, Phase, ReplyCard, RoomView } from '../shared/types.ts'
import { Deck, pack, shuffle, unpack } from './deck.ts'

export const HAND = 7
export const TIMES = {
  pick: 20_000, reply: 45_000, reveal: 10_000, judge: 30_000, vote: 15_000,
  result: 8_000, waiting: 60_000, final: 60_000, hostGrace: 15_000,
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
  vo: [string, string][]; be: [string, number][]; bd: boolean
  wi: [string, string, number, boolean] | null
  hi: [number, number, number, string, number, number][]
  en: number | null; sq: number; ui: string; ur: string
}

export class GameError extends Error {}

export class Room {
  readonly code: string
  phase: Phase = 'lobby'
  players: Player[] = []
  hostId = ''
  round = 0
  lastActive = Date.now()
  private queue: string[] = []
  private judge: string | null = null
  private choices: InboxCard[] = []
  private inbox: InboxCard | null = null
  private subs: Submission[] = []
  private revealed = 0
  private votes = new Map<string, string>()
  private best = new Map<string, number>()
  private bestDone = false
  private winner: RoomView['winner'] = null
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
      if (this.phase === 'waiting' && this.active().length >= MIN_PLAYERS) return this.nextRound()
    } else if (id === this.hostId) {
      // 새로고침 정도로는 방장이 바뀌지 않게 잠깐 기다린다
      this.watchHost()
    }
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
    else if (!p.spectator && this.active().length < MIN_PLAYERS && this.phase !== 'waiting' && this.phase !== 'result') this.wait()
    else if (this.phase === 'reply') this.checkReplies()
    else if (this.phase === 'vote') this.checkVotes()
    this.touch()
  }

  // ---------- 조작 ----------
  act(id: string, a: Action) {
    const p = this.player(id)
    if (!p || p.left) throw new GameError('방에 참가하고 있지 않아요.')
    if (a.type === 'leave') return this.leave(id)
    const judge = id === this.judge
    switch (a.type) {
      case 'start':
        if (id !== this.hostId) throw new GameError('방장만 시작할 수 있어요.')
        this.expect('lobby', 'final')
        this.start()
        break
      case 'pick': {
        this.expect('pick')
        if (!judge) throw new GameError('심사위원만 고를 수 있어요.')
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
        if (!this.mustReply(p)) throw new GameError('지금은 바꿀 수 없어요.')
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
        if (!judge) throw new GameError('심사위원만 넘길 수 있어요.')
        this.revealNext()
        break
      case 'judge': {
        this.expect('judge')
        if (!judge) throw new GameError('심사위원만 뽑을 수 있어요.')
        const s = this.subs.find(x => x.card.id === a.id)
        if (!s) throw new GameError('고를 수 없는 답장이에요.')
        this.win(s, false)
        break
      }
      case 'vote': {
        this.expect('vote')
        const s = this.subs.find(x => x.card.id === a.id)
        if (!s || p.spectator) throw new GameError('투표할 수 없어요.')
        if (s.playerId === id) throw new GameError('자기 답장에는 투표할 수 없어요.')
        this.votes.set(id, a.id)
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
    if (joining.length < MIN_PLAYERS) throw new GameError('3명 이상 접속해야 시작할 수 있어요.')
    for (const p of this.players) this.replyDeck.discard(p.hand)
    this.players = this.players.filter(p => !p.left)
    for (const p of this.players) Object.assign(p, {
      score: 0, hand: [], swapped: false, missed: 0, away: false, spectator: !p.online,
    })
    for (const p of joining) p.hand = this.replyDeck.draw(HAND)
    const first = Math.floor(this.rng() * joining.length)
    const order = [...joining.slice(first), ...joining.slice(0, first)].map(p => p.id)
    this.queue = joining.length <= 5 ? [...order, ...order] : order
    this.round = 0
    this.highlights = []
    this.best.clear()
    this.bestDone = false
    this.nextRound()
  }

  private nextRound() {
    this.clearRound()
    if (this.active().length < MIN_PLAYERS) return this.wait()
    let next: Player | undefined
    // 자리를 비운 사람의 차례는 건너뛰고 보충하지 않는다
    while (this.queue.length && !next) {
      const p = this.player(this.queue.shift()!)
      if (p && !p.left && !p.away) next = p
    }
    if (!next) return this.finish()
    this.round++
    this.judge = next.id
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
    this.subs = shuffle(this.subs, this.rng)
    this.revealed = 0
    this.go('reveal')
  }

  private revealNext() {
    this.revealed++
    if (this.revealed < this.subs.length) return this.go('reveal')
    this.go('judge')
  }

  private checkVotes() {
    if (this.phase !== 'vote') return
    const can = this.active().filter(p => p.online && this.subs.some(s => s.playerId !== p.id))
    if (can.every(p => this.votes.has(p.id))) this.countVotes()
  }

  private countVotes() {
    const count = (s: Submission) => [...this.votes.values()].filter(v => v === s.card.id).length
    const top = Math.max(...this.subs.map(count))
    this.win(this.pickOne(this.subs.filter(s => count(s) === top)), true)
  }

  private win(s: Submission, byVote: boolean) {
    const p = this.player(s.playerId)!
    p.score++
    const at = Date.now()
    this.winner = { replyId: s.card.id, playerId: p.id, name: p.name, at, byVote }
    this.highlights.push({
      round: this.round, inbox: this.inbox!, reply: s.card.text, author: p.name, authorId: p.id, at, votes: 0, mine: false,
    })
    this.go('result')
  }

  /** 인원 부족. 하던 라운드는 없던 일로 하고, 돌아오면 같은 심사위원부터 다시 한다. */
  private wait() {
    for (const s of this.subs) {
      const p = this.player(s.playerId)
      if (p && !p.left) p.hand.push(s.card)
      else this.replyDeck.discard([s.card])
    }
    this.subs = []
    if (this.judge) { this.queue.unshift(this.judge); this.round-- }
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
    this.judge = null
    this.choices = []
    this.inbox = null
    this.subs = []
    this.revealed = 0
    this.votes.clear()
    this.winner = null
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
      case 'pick': return this.setInbox(this.pickOne(this.choices))
      case 'reply':
        for (const p of this.active()) {
          if (!this.mustReply(p)) continue
          if (!p.online && ++p.missed >= 2) { p.away = true; continue }
          this.submit(p, this.pickOne(p.hand))
        }
        return this.active().length < MIN_PLAYERS ? this.wait() : this.startReveal()
      case 'reveal': return this.revealNext()
      case 'judge': return this.go('vote')
      case 'vote': return this.countVotes()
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
      ph: this.phase, ho: this.hostId, ro: this.round, qu: this.queue, ju: this.judge,
      pl: this.players.map(p => [p.id, p.token, p.name, p.color, p.score, p.hand.map(n),
        [p.swapped, p.online, p.away, p.spectator, p.left].map(Number).join(''), p.missed]),
      ch: this.choices.map(n), in: this.inbox ? n(this.inbox) : null,
      su: this.subs.map(x => [n(x.card), x.playerId]), rv: this.revealed,
      vo: [...this.votes], be: [...this.best], bd: this.bestDone,
      wi: this.winner && [this.winner.replyId, this.winner.playerId, this.winner.at, this.winner.byVote],
      hi: this.highlights.map(h => [h.round, n(h.inbox), this.replyIds.get(h.reply)!, h.authorId, h.at, h.votes]),
      en: this.endsAt, sq: this.seq, ui: pack(this.inboxDeck.spent.map(n)), ur: pack(this.replyDeck.spent.map(n)),
    }
  }

  /** live가 아니면 보기 전용이라 시간이 흘러도 스스로 진행하지 않는다. */
  static restore(o: Options, s: Snapshot, live: boolean): Room {
    const r = new Room(o)
    const I = (i: number) => o.inbox[i], R = (i: number) => o.replies[i]
    r.phase = s.ph; r.hostId = s.ho; r.round = s.ro; r.queue = [...s.qu]; r.judge = s.ju
    r.players = s.pl.map(([id, token, name, color, score, hand, f, missed]) => ({
      id, token, name, color, score, hand: hand.map(R), missed,
      swapped: f[0] === '1', online: f[1] === '1', away: f[2] === '1', spectator: f[3] === '1', left: f[4] === '1',
    }))
    r.choices = s.ch.map(I); r.inbox = s.in === null ? null : I(s.in)
    r.subs = s.su.map(([c, playerId]) => ({ card: R(c), playerId })); r.revealed = s.rv
    r.votes = new Map(s.vo); r.best = new Map(s.be); r.bestDone = s.bd
    const name = (id: string) => r.player(id)?.name ?? '손님'
    r.winner = s.wi && { replyId: s.wi[0], playerId: s.wi[1], name: name(s.wi[1]), at: s.wi[2], byVote: s.wi[3] }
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
    return !p.left && !p.away && !p.spectator && p.id !== this.judge && p.hand.length > 0
      && !this.subs.some(s => s.playerId === p.id)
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
    const mine = this.subs.find(s => s.playerId === id)
    const shown = ['judge', 'vote', 'result'].includes(this.phase) ? this.subs.length : this.phase === 'reveal' ? this.revealed : 0
    return {
      code: this.code, phase: this.phase, hostId: this.hostId, you: id,
      players: this.players.filter(p => !p.left || (this.phase === 'final' && !p.spectator)).map(p => ({
        id: p.id, name: p.name, color: p.color, score: p.score, online: p.online, away: p.away,
        spectator: p.spectator, submitted: this.phase === 'reply' && this.subs.some(s => s.playerId === p.id),
      })),
      round: this.round, totalRounds: this.round + this.queue.length, judgeId: this.judge,
      remaining: this.endsAt === null || this.phase === 'lobby' ? null : Math.max(0, this.endsAt - Date.now()),
      choices: this.phase === 'pick' && id === this.judge ? this.choices : [],
      inbox: this.inbox,
      hand: me.hand, canSwap: this.phase === 'reply' && !me.swapped && this.mustReply(me),
      mySubmission: mine?.card.text ?? null,
      replies: this.subs.slice(0, shown).map(s => ({ id: s.card.id, text: s.card.text, mine: s.playerId === id })),
      replyCount: this.phase === 'reply' ? 0 : this.subs.length,
      myVote: this.votes.get(id) ?? null,
      winner: this.winner,
      highlights: this.phase === 'final'
        ? this.highlights.map(({ authorId, ...h }) => ({ ...h, mine: authorId === id })) : [],
      bestDone: this.bestDone, myBest: this.best.get(id) ?? null,
    }
  }
}
