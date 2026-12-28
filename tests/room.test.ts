import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Room, TIMES } from '../server/room.ts'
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
const judgeOf = (r: Room) => v(r).judgeId!
const others = (r: Room) => r.players.filter(p => !p.left && !p.away && !p.spectator && p.id !== judgeOf(r))
const pick = (r: Room) => r.act(judgeOf(r), { type: 'pick', id: r.view(judgeOf(r)).choices[0].id })
const replyAll = (r: Room) => { for (const p of others(r)) r.act(p.id, { type: 'reply', id: p.hand[0].id }) }
const revealAll = (r: Room) => { while (r.phase === 'reveal') r.act(judgeOf(r), { type: 'reveal' }) }
const toJudge = (r: Room) => { pick(r); replyAll(r); revealAll(r) }
const playRound = (r: Room) => { toJudge(r); r.act(judgeOf(r), { type: 'judge', id: v(r).replies[0].id }); vi.advanceTimersByTime(TIMES.result) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('기본 진행', () => {
  it.each([[3, 6], [4, 8], [5, 10], [6, 6], [7, 7], [8, 8]])('%i명은 %i라운드 후 끝나고 심사 횟수가 같다', (n, rounds) => {
    const { room } = setup(n)
    const judged: Record<string, number> = {}
    let count = 0
    while (room.phase === 'pick') {
      expect(v(room).totalRounds).toBe(rounds)
      for (const p of room.players) expect(p.hand).toHaveLength(7)
      const held = room.players.flatMap(p => p.hand.map(c => c.id))
      expect(new Set(held).size).toBe(held.length)
      judged[judgeOf(room)] = (judged[judgeOf(room)] ?? 0) + 1
      playRound(room); count++
    }
    expect(count).toBe(rounds)
    expect(room.phase).toBe('final')
    expect(new Set(Object.values(judged)).size).toBe(1)
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(rounds)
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
      replyAll(room); revealAll(room)
      for (const r of v(room).replies) { expect(seen.has(r.id)).toBe(false); seen.add(r.id); n++ }
      room.act(judgeOf(room), { type: 'judge', id: v(room).replies[0].id })
      vi.advanceTimersByTime(TIMES.result)
    }
    expect(n).toBe(56)
  })
  it('3명 미만이면 시작할 수 없고 방장만 시작한다', () => {
    const { room, ps } = setup(2, false)
    expect(() => room.act(ps[0].id, { type: 'start' })).toThrow('3명')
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
  it('남의 카드, 심사위원의 답장, 남의 심사는 거부한다', () => {
    const { room } = setup(4)
    const [a, b] = others(room)
    expect(() => room.act(a.id, { type: 'pick', id: room.view(judgeOf(room)).choices[0].id })).toThrow()
    pick(room)
    const j = room.players.find(p => p.id === judgeOf(room))!
    expect(() => room.act(j.id, { type: 'reply', id: j.hand[0].id })).toThrow()
    expect(() => room.act(a.id, { type: 'reply', id: b.hand[0].id })).toThrow()
    replyAll(room); revealAll(room)
    expect(() => room.act(a.id, { type: 'judge', id: v(room).replies[0].id })).toThrow()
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
    expect(room.view(judgeOf(room)).replies).toHaveLength(0)
    revealAll(room)
    expect(room.view(judgeOf(room)).winner).toBeNull()
    expect(room.view(judgeOf(room)).replies.every(r => !r.mine)).toBe(true)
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
    vi.advanceTimersByTime(TIMES.reply); expect(room.phase).toBe('reveal')
    vi.advanceTimersByTime(TIMES.reveal * 3); expect(room.phase).toBe('judge')
    vi.advanceTimersByTime(TIMES.judge); expect(room.phase).toBe('vote')
    vi.advanceTimersByTime(TIMES.vote); expect(room.phase).toBe('result')
    expect(v(room).winner?.byVote).toBe(true)
    vi.advanceTimersByTime(60 * 60_000)
    expect(room.phase).toBe('final')
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(8)
  })
  it('투표는 최다 득표가 이기고 자기 답장은 뽑을 수 없다', () => {
    const { room } = setup(4); toJudge(room)
    vi.advanceTimersByTime(TIMES.judge)
    const target = others(room)[0]
    const id = room.view(target.id).replies.find(r => r.mine)!.id
    expect(() => room.act(target.id, { type: 'vote', id })).toThrow('자기')
    for (const p of room.players) if (p !== target) room.act(p.id, { type: 'vote', id })
    room.act(target.id, { type: 'vote', id: room.view(target.id).replies.find(r => !r.mine)!.id })
    expect(room.phase).toBe('result')
    expect(v(room).winner?.playerId).toBe(target.id)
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
    const x = room.players.find(p => p.id !== judgeOf(room) && p.id !== nextJudge(room))!
    room.setOnline(x.id, false)
    pick(room)
    for (const p of others(room)) if (p !== x) room.act(p.id, { type: 'reply', id: p.hand[0].id })
    expect(room.phase).toBe('reply')
    vi.advanceTimersByTime(TIMES.reply)
    expect(v(room).replyCount).toBe(4)
    revealAll(room); room.act(judgeOf(room), { type: 'judge', id: v(room).replies[0].id }); vi.advanceTimersByTime(TIMES.result)
    pick(room); vi.advanceTimersByTime(TIMES.reply)
    expect(x.away).toBe(true)
    expect(v(room).replyCount).toBe(3)
    // 자리 비움인 동안 심사 차례는 건너뛴다
    revealAll(room); room.act(judgeOf(room), { type: 'judge', id: v(room).replies[0].id }); vi.advanceTimersByTime(TIMES.result)
    while (room.phase === 'pick') { expect(judgeOf(room)).not.toBe(x.id); playRound(room) }
    expect(room.phase).toBe('final')
  })
  it('자리 비움에서 돌아오면 다시 참가한다', () => {
    const { room, ps } = setup(5)
    ps[2].online = false; ps[2].away = true
    room.setOnline(ps[2].id, true)
    expect(ps[2].away).toBe(false)
  })
  it('심사위원이 끊기거나 나가도 라운드가 끝난다', () => {
    const { room } = setup(5)
    const j = judgeOf(room)
    room.act(j, { type: 'leave' })
    vi.advanceTimersByTime(TIMES.pick); expect(room.phase).toBe('reply')
    for (const p of room.players.filter(p => !p.left)) room.act(p.id, { type: 'reply', id: p.hand[0].id })
    vi.advanceTimersByTime(TIMES.reveal * 4 + TIMES.judge + TIMES.vote)
    expect(room.phase).toBe('result')
    vi.advanceTimersByTime(TIMES.result)
    expect(judgeOf(room)).not.toBe(j)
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
    vi.advanceTimersByTime(1); expect(room.phase).toBe('final'); expect(total()).toBe(1)
  })
  it('기다리는 동안 돌아오면 같은 심사위원부터 다시 한다', () => {
    const { room } = setup(3)
    const j = judgeOf(room)
    const x = others(room)[0]
    x.missed = 1; room.setOnline(x.id, false)
    pick(room); vi.advanceTimersByTime(TIMES.reply)
    expect(room.phase).toBe('waiting')
    room.setOnline(x.id, true)
    expect(room.phase).toBe('pick'); expect(judgeOf(room)).toBe(j); expect(room.round).toBe(1)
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
      move(); pick(room); move(); replyAll(room); move(); revealAll(room); move()
      for (const r of v(room).replies) { expect(seen.has(r.id)).toBe(false); seen.add(r.id) }
      room.act(judgeOf(room), { type: 'judge', id: v(room).replies[0].id }); move()
      vi.advanceTimersByTime(TIMES.result)
    }
    expect(room.phase).toBe('final'); move()
    expect(room.players.reduce((s, p) => s + p.score, 0)).toBe(8)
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

function nextJudge(r: Room) { return (r as unknown as { queue: string[] }).queue[0] }
