import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { DUO, Room, TIMES } from '../server/room.ts'
import { Deck, pack, unpack } from '../server/deck.ts'

const raw = JSON.parse(readFileSync(new URL('../cards/spicy.json', import.meta.url), 'utf8'))
const inbox = raw.inbox.map((c: object, i: number) => ({ id: `i${i}`, ...c }))
const replies = raw.reply.map((text: string, i: number) => ({ id: `r${i}`, text }))

function setup(n: number, started = true) {
  const room = new Room({ code: '1234', inbox, replies })
  const ps = Array.from({ length: n }, (_, i) => room.join(`t${i}`, `이름${i}`, i))
  if (started) room.act(ps[0].id, { type: 'start' })
  return { room, ps }
}
const v = (r: Room, id = r.players[0].id) => r.view(id)
const senderOf = (r: Room) => v(r).senderId!
const others = (r: Room) => r.players.filter(p => !p.left && !p.away && !p.spectator && p.id !== senderOf(r))
const pick = (r: Room) => r.act(senderOf(r), { type: 'pick', id: r.view(senderOf(r)).choices[0].id })
const replyAll = (r: Room) => { for (const p of others(r)) r.act(p.id, { type: 'reply', id: p.hand[0].id }) }
const rateOne = (r: Room, up: (id: string) => boolean = () => true) => {
  const card = v(r).replies.at(-1)!.id
  for (const p of r.players) if (r.phase === 'rate' && !p.left && p.online && !p.away && !p.spectator && !r.view(p.id).replies.at(-1)!.mine)
    r.act(p.id, { type: 'vote', id: card, up: up(p.id) })
}
const rateAll = (r: Room, up?: (id: string) => boolean) => { while (r.phase === 'rate') rateOne(r, up) }
const revealAll = (r: Room) => { while (r.phase === 'reveal') r.act(senderOf(r), { type: 'reveal' }) }
const playRound = (r: Room) => { pick(r); replyAll(r); rateAll(r); vi.advanceTimersByTime(TIMES.result) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('기본 진행', () => {
  it.each([[3, 6], [4, 8], [5, 10], [6, 6], [7, 7], [8, 8]])('%i명은 %i라운드 후 끝나고 문자를 보내는 횟수가 같다', (n, rounds) => {
    const { room } = setup(n)
    const judged: Record<string, number> = {}
    let count = 0
    while (room.phase === 'pick') {
      expect(v(room).totalRounds).toBe(rounds)
      for (const p of room.players) expect(p.hand).toHaveLength(7)
      const held = room.players.flatMap(p => p.hand.map(c => c.id))
      expect(new Set(held).size).toBe(held.length)
      judged[senderOf(room)] = (judged[senderOf(room)] ?? 0) + 1
      playRound(room); count++
    }
    expect(count).toBe(rounds)
    expect(room.phase).toBe('final')
    expect(new Set(Object.values(judged)).size).toBe(1)
    // 모두 붐업이면 답장마다 1점
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(rounds * (n - 1))
    expect(v(room).highlights).toHaveLength(rounds)
  })
  it('8명이 모두 손패를 바꿔도 한 판에 같은 답장이 두 번 나오지 않는다', () => {
    const { room } = setup(8)
    const seen = new Set<string>(); let n = 0
    const swapped = new Set<string>()
    while (room.phase === 'pick') {
      pick(room)
      for (const p of others(room)) if (!swapped.has(p.id)) {
        for (const c of p.hand) { seen.add(c.id) }
        room.act(p.id, { type: 'swap' }); swapped.add(p.id)
        for (const c of p.hand) expect(seen.has(c.id)).toBe(false)
      }
      replyAll(room); rateAll(room)
      for (const r of v(room).replies) { expect(seen.has(r.id)).toBe(false); seen.add(r.id); n++ }
      vi.advanceTimersByTime(TIMES.result)
    }
    expect(n).toBe(56)
  })
  it('혼자서는 시작할 수 없고 방장만 시작한다', () => {
    const { room, ps } = setup(1, false)
    expect(() => room.act(ps[0].id, { type: 'start' })).toThrow('2명')
    const c = room.join('t9', '셋', 0)
    expect(() => room.act(c.id, { type: 'start' })).toThrow('방장')
  })
  it('손패 교체는 한 판에 한 번, 제출 전에만', () => {
    const { room } = setup(3); pick(room)
    const [a, b] = others(room)
    const before = a.hand.map(c => c.id)
    room.act(a.id, { type: 'swap' })
    expect(a.hand).toHaveLength(7)
    expect(a.hand.some(c => before.includes(c.id))).toBe(false)
    expect(() => room.act(a.id, { type: 'swap' })).toThrow('한 번')
    room.act(b.id, { type: 'reply', id: b.hand[0].id })
    expect(() => room.act(b.id, { type: 'swap' })).toThrow()
  })
  it('남의 카드, 문자 보낸 사람의 답장, 자기 답장 투표, 관전자 투표는 거부한다', () => {
    const { room } = setup(4)
    const [a, b] = others(room)
    expect(() => room.act(a.id, { type: 'pick', id: room.view(senderOf(room)).choices[0].id })).toThrow()
    pick(room)
    const j = room.players.find(p => p.id === senderOf(room))!
    expect(() => room.act(j.id, { type: 'reply', id: j.hand[0].id })).toThrow()
    expect(() => room.act(a.id, { type: 'reply', id: b.hand[0].id })).toThrow()
    replyAll(room)
    const card = v(room).replies[0].id
    const author = others(room).find(p => room.view(p.id).replies[0].mine)!
    expect(() => room.act(author.id, { type: 'vote', id: card, up: true })).toThrow('자기')
    const s = room.join('late', '관전', 0)
    expect(() => room.act(s.id, { type: 'vote', id: card, up: true })).toThrow()
    room.act(j.id, { type: 'vote', id: 'r999', up: true }); expect(room.view(j.id).myVote).toBeNull()
    expect(() => room.act(j.id, { type: 'judge', id: card })).toThrow()
  })
  it('공개 전에는 남의 손패, 답장, 작성자가 전달되지 않는다', () => {
    const { room } = setup(4); pick(room)
    const [a, b, c] = others(room)
    const secret = b.hand[0]
    room.act(b.id, { type: 'reply', id: secret.id })
    expect(JSON.stringify(room.view(a.id))).not.toContain(`"${secret.id}"`)
    expect(JSON.stringify(room.view(a.id))).not.toContain(b.hand[0].text)
    expect(JSON.stringify(room.view(a.id))).not.toContain('t1')
    room.act(a.id, { type: 'reply', id: a.hand[0].id }); room.act(c.id, { type: 'reply', id: c.hand[0].id })
    // 답장은 하나씩만 전달되고, 작성자는 라운드가 끝나야 나온다
    expect(room.view(senderOf(room)).replies).toHaveLength(1)
    rateOne(room); expect(room.view(senderOf(room)).replies).toHaveLength(2)
    expect(room.view(senderOf(room)).replies.every(r => !r.mine && r.author === null)).toBe(true)
    rateAll(room); expect(room.view(senderOf(room)).replies.every(r => r.author)).toBe(true)
  })
  it('오늘의 답장은 점수에 영향이 없고 자기 답장에는 투표할 수 없다', () => {
    const { room } = setup(3)
    while (room.phase === 'pick') playRound(room)
    const scores = room.players.map(p => p.score)
    for (const p of room.players) {
      const h = room.view(p.id).highlights
      const own = h.find(x => x.mine)
      if (own) expect(() => room.act(p.id, { type: 'best', round: own.round })).toThrow('자기')
      const o = h.find(x => !x.mine)
      if (o && !v(room).bestDone) room.act(p.id, { type: 'best', round: o.round })
    }
    expect(v(room).bestDone).toBe(true)
    expect(room.players.map(p => p.score)).toEqual(scores)
    room.act(room.hostId, { type: 'start' })
    expect(room.phase).toBe('pick')
    expect(room.players.every(p => p.score === 0 && p.hand.length === 7)).toBe(true)
  })
})

describe('시간 초과', () => {
  it('아무도 조작하지 않아도 끝까지 진행된다', () => {
    const { room } = setup(4)
    vi.advanceTimersByTime(TIMES.pick); expect(room.phase).toBe('reply')
    vi.advanceTimersByTime(TIMES.reply); expect(room.phase).toBe('rate')
    vi.advanceTimersByTime(TIMES.rate * 3); expect(room.phase).toBe('result')
    expect(v(room).replies.every(r => r.votes!.up === 0)).toBe(true)
    vi.advanceTimersByTime(60 * 60_000)
    expect(room.phase).toBe('final')
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(0)
  })
})

describe('붐업과 붐따', () => {
  it.each([[3, 0, true], [2, 1, true], [1, 1, true], [1, 2, false], [0, 3, false], [1, 0, true], [0, 0, false]])('붐업 %i 붐따 %i이면 성공은 %s', (up, down, good) => {
    const { room } = setup(4); pick(room); replyAll(room)
    const card = v(room).replies[0].id
    const author = others(room).find(p => room.view(p.id).replies[0].mine)!
    const voters = room.players.filter(p => p !== author)
    voters.slice(0, up).forEach(p => room.act(p.id, { type: 'vote', id: card, up: true }))
    voters.slice(up, up + down).forEach(p => room.act(p.id, { type: 'vote', id: card, up: false }))
    if (up + down < 3) vi.advanceTimersByTime(TIMES.rate)
    expect(v(room).replies).toHaveLength(2)
    expect(v(room).replies[0].votes).toEqual({ up, down })
    rateAll(room, () => false)
    expect(author.score).toBe(good ? 1 : 0)
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(good ? 1 : 0)
  })
  it('다 누르기 전에는 바꿀 수 있고, 다 누르면 바로 넘어간다', () => {
    const { room } = setup(4); pick(room); replyAll(room)
    const card = v(room).replies[0].id, s = senderOf(room)
    room.act(s, { type: 'vote', id: card, up: true }); room.act(s, { type: 'vote', id: card, up: false })
    expect(room.view(s)).toMatchObject({ myVote: false, voted: 1, voters: 3 })
    rateOne(room, () => false)
    expect(v(room).replies).toHaveLength(2); expect(v(room).replies[0].votes).toEqual({ up: 0, down: 3 }); expect(room.view(s).myVote).toBeNull()
  })
  it('마지막으로 안 누른 사람이 끊기거나 나가면 기다리지 않는다', () => {
    for (const how of ['끊김', '나감']) {
      const { room } = setup(5); pick(room); replyAll(room)
      const card = v(room).replies[0].id
      const voters = room.players.filter(p => !room.view(p.id).replies[0].mine)
      for (const p of voters.slice(1)) room.act(p.id, { type: 'vote', id: card, up: true })
      expect(v(room).replies).toHaveLength(1)
      if (how === '끊김') room.setOnline(voters[0].id, false); else room.act(voters[0].id, { type: 'leave' })
      expect(room.view(voters[1].id).replies).toHaveLength(2)
    }
  })
})

describe('예외 상황', () => {
  it('다시 들어오면 손패와 점수가 그대로다', () => {
    const { room, ps } = setup(3); playRound(room)
    const { score } = ps[1]; const hand = ps[1].hand.map(c => c.id)
    room.setOnline(ps[1].id, false)
    const back = room.join('t1', '딴이름', 5)
    expect(back).toBe(ps[1])
    expect(back.score).toBe(score); expect(back.hand.map(c => c.id)).toEqual(hand)
    expect(room.players).toHaveLength(3)
  })
  it('끊긴 사람은 한 번은 무작위 제출, 두 번 연속이면 자리 비움', () => {
    const { room } = setup(5)
    const x = room.players.find(p => p.id !== senderOf(room) && p.id !== nextSender(room))!
    room.setOnline(x.id, false)
    pick(room)
    for (const p of others(room)) if (p !== x) room.act(p.id, { type: 'reply', id: p.hand[0].id })
    expect(room.phase).toBe('reply')
    vi.advanceTimersByTime(TIMES.reply)
    expect(v(room).replyCount).toBe(4)
    rateAll(room); vi.advanceTimersByTime(TIMES.result)
    pick(room); vi.advanceTimersByTime(TIMES.reply)
    expect(x.away).toBe(true)
    expect(v(room).replyCount).toBe(3)
    // 자리 비움인 동안 문자 보낼 차례는 건너뛴다
    rateAll(room); vi.advanceTimersByTime(TIMES.result)
    while (room.phase === 'pick') { expect(senderOf(room)).not.toBe(x.id); playRound(room) }
    expect(room.phase).toBe('final')
  })
  it('자리 비움에서 돌아오면 다시 참가한다', () => {
    const { room, ps } = setup(5)
    ps[2].online = false; ps[2].away = true
    room.setOnline(ps[2].id, true)
    expect(ps[2].away).toBe(false)
  })
  it('문자 보낼 사람이 나가도 라운드가 끝난다', () => {
    const { room } = setup(5)
    const j = senderOf(room)
    room.act(j, { type: 'leave' })
    vi.advanceTimersByTime(TIMES.pick); expect(room.phase).toBe('reply')
    for (const p of room.players.filter(p => !p.left)) room.act(p.id, { type: 'reply', id: p.hand[0].id })
    vi.advanceTimersByTime(TIMES.rate * 4)
    expect(room.phase).toBe('result')
    vi.advanceTimersByTime(TIMES.result)
    expect(senderOf(room)).not.toBe(j)
  })
  it('방장이 나가면 바로, 끊기면 잠시 뒤에 가장 먼저 온 사람이 방장이 된다', () => {
    const { room, ps } = setup(4, false)
    room.act(ps[0].id, { type: 'leave' }); expect(room.hostId).toBe(ps[1].id)
    room.setOnline(ps[1].id, false); expect(room.hostId).toBe(ps[1].id)
    room.setOnline(ps[1].id, true); vi.advanceTimersByTime(TIMES.hostGrace); expect(room.hostId).toBe(ps[1].id)
    room.setOnline(ps[1].id, false); vi.advanceTimersByTime(TIMES.hostGrace); expect(room.hostId).toBe(ps[2].id)
  })
  it('3명 미만이면 60초 기다리고 현재 점수로 끝낸다', () => {
    const { room, ps } = setup(3); playRound(room)
    const total = () => room.players.reduce((s, p) => s + p.score, 0)
    room.act(ps[1].id, { type: 'leave' })
    expect(room.phase).toBe('waiting')
    vi.advanceTimersByTime(TIMES.waiting - 1); expect(room.phase).toBe('waiting')
    vi.advanceTimersByTime(1); expect(room.phase).toBe('final'); expect(total()).toBe(2)
  })
  it('기다리는 동안 돌아오면 같은 사람 차례부터 다시 한다', () => {
    const { room } = setup(3)
    const j = senderOf(room)
    const x = others(room)[0]
    x.missed = 1; room.setOnline(x.id, false)
    pick(room); vi.advanceTimersByTime(TIMES.reply)
    expect(room.phase).toBe('waiting')
    room.setOnline(x.id, true)
    expect(room.phase).toBe('pick'); expect(senderOf(room)).toBe(j); expect(room.round).toBe(1)
    expect(room.players.every(p => p.hand.length === 7)).toBe(true)
    expect(v(room).totalRounds).toBe(6)
  })
  it('게임 중 입장은 관전, 다음 판부터 참가', () => {
    const { room } = setup(3)
    const s = room.join('late', '늦은이', 1)
    expect(s.spectator).toBe(true); expect(s.hand).toHaveLength(0)
    while (room.phase === 'pick') playRound(room)
    room.act(room.hostId, { type: 'start' })
    expect(s.spectator).toBe(false); expect(s.hand).toHaveLength(7)
    expect(v(room).totalRounds).toBe(8)
  })
  it('9번째는 정원 초과, 같은 닉네임은 숫자를 붙인다', () => {
    const { room } = setup(6, false)
    expect(room.join('a', '이름0', 0).name).toBe('이름02')
    expect(room.join('b', '   ', 0).name).toBe('손님')
    expect(() => room.join('c', '아홉', 0)).toThrow('가득')
  })
})

it('카드 더미는 안 나온 카드를 먼저 준다', () => {
  const d = new Deck([1, 2, 3, 4, 5], Math.random)
  const a = d.draw(3); d.discard(a)
  const b = d.draw(2)
  expect([...a, ...b].sort()).toEqual([1, 2, 3, 4, 5])
  expect(d.draw(3)).toHaveLength(3); expect(d.draw(1)).toHaveLength(0)
})


describe('저장과 복원', () => {
  it('번호 목록을 줄였다가 되돌린다', () => {
    const ns = [0, 4, 5, 63, 199]
    expect(unpack(pack(ns))).toEqual(ns)
  })
  it('매 단계마다 다른 폰으로 넘겨도 한 판이 똑같이 끝나고, 상태는 3KB를 넘지 않는다', () => {
    let { room } = setup(8)
    let max = 0
    const seen = new Set<string>()
    const move = () => {
      const snap = JSON.parse(JSON.stringify(room.snapshot()))
      max = Math.max(max, new TextEncoder().encode(JSON.stringify(snap)).length)
      const next = Room.restore({ code: '1234', inbox, replies }, snap, true)
      const still = Room.restore({ code: '1234', inbox, replies }, snap, false)
      for (const p of room.players) {
        const strip = (r: Room) => ({ ...r.view(p.id), remaining: 0 })
        expect(strip(next)).toEqual(strip(room)); expect(strip(still)).toEqual(strip(room))
      }
      room.dispose(); room = next
    }
    while (room.phase === 'pick') {
      move(); pick(room); move(); replyAll(room); move()
      while ((room.phase as string) === 'rate') { const s = senderOf(room); room.act(s, { type: 'vote', id: v(room).replies.at(-1)!.id, up: true }); move(); rateOne(room) }
      for (const r of v(room).replies) { expect(seen.has(r.id)).toBe(false); seen.add(r.id) }
      move()
      vi.advanceTimersByTime(TIMES.result)
    }
    expect(room.phase).toBe('final'); move()
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(56)
    expect(max).toBeLessThan(3000)
    vi.advanceTimersByTime(TIMES.final); expect(v(room).bestDone).toBe(true)
  })
  it('보기 전용은 스스로 진행하지 않고, 넘겨받으면 시간 초과가 이어진다', () => {
    const { room } = setup(4)
    const snap = room.snapshot(); room.dispose()
    const still = Room.restore({ code: '1', inbox, replies }, snap, false)
    const live = Room.restore({ code: '1', inbox, replies }, snap, true)
    vi.advanceTimersByTime(TIMES.pick)
    expect(still.phase).toBe('pick'); expect(live.phase).toBe('reply')
  })
})

describe('2인 규칙', () => {
  const send = (r: Room) => { const p = others(r)[0]; for (let i = 0; i < DUO.replies; i++) r.act(p.id, { type: 'reply', id: p.hand[0].id }) }
  const restart = (r: Room) => Room.restore({ code: '1234', inbox, replies }, JSON.parse(JSON.stringify(r.snapshot())), true)
  it('답장 2장에 랜덤 1장이 섞이고, 랜덤이 뽑히면 점수가 없으며, 번갈아 문자를 보내 10라운드에 끝난다', () => {
    let { room } = setup(2)
    const judges: string[] = [], seen = new Set<string>()
    let points = 0, none = 0
    while (room.phase === 'pick') {
      expect(v(room).totalRounds).toBe(10); expect(v(room).duo).toBe(true)
      expect(room.players.every(p => p.hand.length === 7)).toBe(true)
      judges.push(senderOf(room)); pick(room)
      const p = others(room)[0]
      room.act(p.id, { type: 'reply', id: p.hand[0].id })
      expect(room.phase).toBe('reply')
      expect(room.view(p.id).canSwap).toBe(false); expect(() => room.act(p.id, { type: 'swap' })).toThrow()
      { const old = room; room = restart(old); old.dispose() }
      const q = others(room)[0]
      expect(room.view(q.id).mySubmissions).toHaveLength(1)
      room.act(q.id, { type: 'reply', id: q.hand[0].id })
      expect(room.phase).toBe('reveal'); revealAll(room)
      const rs = room.view(q.id).replies
      expect(rs).toHaveLength(3); expect(rs.filter(x => x.mine)).toHaveLength(2)
      expect(room.view(senderOf(room)).replies.some(x => x.mine)).toBe(false)
      for (const r of rs) { expect(seen.has(r.id)).toBe(false); seen.add(r.id) }
      const random = judges.length % 3 === 0
      room.act(senderOf(room), { type: 'judge', id: rs.find(x => x.mine !== random)!.id })
      if (random) { none++; expect(v(room).replies.find(x => x.votes!.up)!.author).toBe('랜덤 답장') } else points++
      expect(restart(room).view(q.id).replies).toEqual(room.view(q.id).replies)
      vi.advanceTimersByTime(TIMES.result)
    }
    expect(judges).toHaveLength(10)
    for (let i = 1; i < 10; i++) expect(judges[i]).not.toBe(judges[i - 1])
    expect(room.phase).toBe('final'); expect(none).toBe(3)
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(points)
    expect(v(room).highlights.filter(h => h.author === '랜덤 답장')).toHaveLength(3)
  })
  it('시간이 지나면 남은 답장을 채우고, 투표 없이 무작위로 정한다', () => {
    const { room } = setup(2); pick(room)
    const p = others(room)[0]; room.act(p.id, { type: 'reply', id: p.hand[0].id })
    vi.advanceTimersByTime(TIMES.reply); expect(v(room).replyCount).toBe(3)
    vi.advanceTimersByTime(TIMES.reveal * 3); expect(room.phase).toBe('judge')
    vi.advanceTimersByTime(TIMES.judge); expect(room.phase).toBe('result')
    vi.advanceTimersByTime(60 * 60_000); expect(room.phase).toBe('final')
  })
  it.each(['pick', 'reply', 'judge'] as const)('%s 단계에서 할 차례인 사람이 끊기면 멈추고, 돌아오면 같은 라운드를 다시 한다', phase => {
    const { room } = setup(2)
    const j = senderOf(room), x = phase === 'reply' ? others(room)[0].id : j
    if (phase !== 'pick') pick(room)
    if (phase === 'judge') { send(room); revealAll(room) }
    room.setOnline(x, false); vi.advanceTimersByTime(TIMES[phase])
    expect(room.phase).toBe('waiting')
    room.setOnline(x, true)
    expect(room.phase).toBe('pick'); expect(senderOf(room)).toBe(j)
    expect(v(room).round).toBe(1); expect(v(room).totalRounds).toBe(10)
    expect(room.players.every(p => p.hand.length === 7)).toBe(true)
  })
  it('상대가 나가면 기다렸다가 끝나고, 세 명이 되면 원래 규칙으로 돌아간다', () => {
    const { room, ps } = setup(2)
    room.act(ps[1].id, { type: 'leave' }); expect(room.phase).toBe('waiting')
    room.join('a', '새친구', 1); room.join('b', '또친구', 2)
    vi.advanceTimersByTime(TIMES.waiting); expect(room.phase).toBe('final')
    room.act(room.hostId, { type: 'start' })
    expect(v(room).duo).toBe(false); expect(v(room).totalRounds).toBe(6)
    pick(room); replyAll(room); expect(room.phase).toBe('rate'); expect(v(room).replyCount).toBe(2)
  })
  it('세 명으로 시작한 판은 두 명이 남아도 2인 규칙으로 바뀌지 않는다', () => {
    const { room, ps } = setup(3); room.act(ps[1].id, { type: 'leave' })
    expect(room.phase).toBe('waiting'); expect(v(room).duo).toBe(false)
  })
})

function nextSender(r: Room) { return (r as unknown as { queue: string[] }).queue[0] }
