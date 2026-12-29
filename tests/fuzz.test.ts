import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Room } from '../server/room.ts'
import { MAX_PLAYERS } from '../shared/types.ts'

const raw = JSON.parse(readFileSync(new URL('../cards/spicy.json', import.meta.url), 'utf8'))
const inbox = raw.inbox.map((c: object, i: number) => ({ id: `i${i}`, ...c }))
const replies = raw.reply.map((text: string, i: number) => ({ id: `r${i}`, text }))
const random = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

it('무작위로 끊기고 나가고 들어오고 아무 버튼이나 눌러도 게임이 멈추거나 어긋나지 않는다', () => {
  vi.useFakeTimers()
  let finals = 0
  for (let seed = 1; seed <= 600; seed++) {
    const R = random(seed), pick = <T,>(xs: T[]) => xs[Math.floor(R() * xs.length)]
    let room = new Room({ code: '1', inbox, replies, rng: R })
    const n = 2 + (seed % 7); let joined = n
    for (let i = 0; i < n; i++) room.join(`t${i}`, `이름${i}`, i)
    room.act(room.hostId, { type: 'start' })
    const check = () => {
      const at = `seed ${seed} ${room.phase}`
      const cards = [...room.players.flatMap(p => p.hand.map(c => c.id))]
      expect(new Set(cards).size, at).toBe(cards.length)
      for (const p of room.players) {
        expect(p.hand.length, at).toBeLessThanOrEqual(7)
        if (p.left) continue
        const v = room.view(p.id)
        if (room.phase !== 'lobby' && !(room.phase === 'final' && v.bestDone)) expect(v.remaining, at).not.toBeNull()
        if (room.phase !== 'result') expect(v.replies.every(r => r.author === null), at).toBe(true)
        expect(v.voted, at).toBeLessThanOrEqual(v.voters || Infinity)
        if (['reply', 'rate', 'reveal', 'judge'].includes(room.phase)) expect(v.inbox, at).not.toBeNull()
      }
      expect(new TextEncoder().encode(JSON.stringify(room.snapshot())).length, at).toBeLessThan(3300)
    }
    for (let k = 0; k < 150; k++) {
      const x = R(), p = pick(room.players), v = p.left ? null : room.view(p.id)
      try {
        if (x < .04) room.setOnline(p.id, false)
        else if (x < .1) room.setOnline(p.id, true)
        else if (x < .11) room.leave(p.id)
        else if (x < .13 && room.players.filter(q => !q.left).length < MAX_PLAYERS) room.join(`t${joined++}`, '새사람', 0)
        else if (x < .2) vi.advanceTimersByTime(R() * 30_000)
        else if (x < .23) { const s = JSON.parse(JSON.stringify(room.snapshot())); room.dispose(); room = Room.restore({ code: '1', inbox, replies, rng: R }, s, true) }
        else if (v) room.act(p.id, pick<Parameters<Room['act']>[1]>([
          { type: 'start' }, { type: 'pick', id: pick(v.choices)?.id }, { type: 'reply', id: pick(v.hand)?.id }, { type: 'swap' }, { type: 'reveal' },
          { type: 'judge', id: pick(v.replies)?.id }, { type: 'vote', id: v.replies.at(-1)?.id ?? '', up: R() < .5 }, { type: 'best', round: pick(v.highlights)?.round },
        ]))
      } catch (e) { if ((e as Error).name === 'TypeError' || (e as Error).name === 'AssertionError' || !/요/.test((e as Error).message)) throw new Error(`seed ${seed} step ${k} ${room.phase}: ${(e as Error).stack}`) }
      check()
    }
    // 이후 아무도 손대지 않아도 반드시 끝난다
    vi.advanceTimersByTime(40 * 60_000); check()
    expect(room.phase, `seed ${seed}`).toBe('final'); finals++
    room.dispose()
  }
  expect(finals).toBe(600)
  vi.useRealTimers()
}, 60_000)
