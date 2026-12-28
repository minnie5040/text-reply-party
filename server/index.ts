import { randomInt, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import express from 'express'
import { Server } from 'socket.io'
import type { Ack, Action, JoinRequest } from '../shared/types.ts'
import { GameError, Room } from './room.ts'

const PORT = Number(process.env.PORT ?? 3000)
const SCALE = Number(process.env.TIME_SCALE ?? 1) // 자동 테스트에서 시간을 줄일 때만 사용
const IDLE = 30 * 60_000
const MAX_ROOMS = 500
const root = path.resolve(import.meta.dirname, '..')

const raw = JSON.parse(readFileSync(path.join(root, 'cards/spicy.json'), 'utf8')) as
  { inbox: { from: string; text: string }[]; reply: string[] }
const inbox = raw.inbox.map((c, i) => ({ id: `i${i}`, ...c }))
const replies = raw.reply.map((text, i) => ({ id: `r${i}`, text }))

const app = express()
app.disable('x-powered-by')
app.use((_q, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next() })
app.get('/healthz', (_q, res) => { res.send('ok') })
const dist = path.join(root, 'dist')
if (existsSync(dist)) {
  app.use(express.static(dist))
  app.use((_q, res) => { res.sendFile(path.join(dist, 'index.html')) })
}

const http = createServer(app)
const io = new Server(http, { maxHttpBufferSize: 10_000 })
const rooms = new Map<string, Room>()

function broadcast(room: Room) {
  for (const p of room.players) if (!p.left && p.online) io.to(`${room.code}:${p.id}`).emit('state', room.view(p.id))
}

function createRoom() {
  if (rooms.size >= MAX_ROOMS) throw new GameError('지금은 방을 더 만들 수 없어요. 잠시 후 다시 해주세요.')
  let code: string
  do code = String(randomInt(1000, 10000)); while (rooms.has(code))
  const room: Room = new Room({ code, inbox, replies, timeScale: SCALE, onChange: () => broadcast(room) })
  rooms.set(code, room)
  return room
}

io.on('connection', socket => {
  let seat: { room: Room; id: string } | null = null
  let misses = 0

  const enter = (room: Room, token: string, name: string, color: number) => {
    const old = seat
    if (old && old.room !== room) { socket.leave(`${old.room.code}:${old.id}`); old.room.leave(old.id) }
    const p = room.join(token, name, color)
    seat = { room, id: p.id }
    socket.join(`${room.code}:${p.id}`)
    broadcast(room)
  }
  const guard = (ack: unknown, fn: () => Ack) => {
    let out: Ack
    try { out = fn() } catch (e) {
      if (!(e instanceof GameError)) console.error(e)
      out = { ok: false, error: e instanceof GameError ? e.message : '문제가 생겼어요. 다시 시도해 주세요.' }
    }
    if (typeof ack === 'function') ack(out)
  }
  const find = (code: unknown) => {
    if (misses >= 10) throw new GameError('코드를 너무 많이 틀렸어요. 페이지를 새로 열어주세요.')
    const room = rooms.get(String(code))
    if (!room) { misses++; throw new GameError('방을 찾을 수 없어요. 코드를 확인해 주세요.') }
    return room
  }

  socket.on('join', (r: JoinRequest, ack: unknown) => guard(ack, () => {
    const room = r?.code ? find(r.code) : createRoom()
    const token = randomUUID()
    const color = Number.isInteger(r?.color) ? Math.min(7, Math.max(0, r.color)) : 0
    enter(room, token, String(r?.name ?? ''), color)
    return { ok: true, code: room.code, token }
  }))
  socket.on('resume', (r: { code: string; token: string }, ack: unknown) => guard(ack, () => {
    const room = rooms.get(String(r?.code))
    const p = room?.players.find(x => x.token === r?.token && !x.left)
    if (!room || !p) throw new GameError('이전 방이 끝났어요.')
    enter(room, p.token, p.name, p.color)
    return { ok: true, code: room.code }
  }))
  socket.on('act', (a: Action, ack: unknown) => guard(ack, () => {
    if (!seat) throw new GameError('방에 참가하고 있지 않아요.')
    const { room, id } = seat
    room.act(id, a)
    if (a?.type === 'leave') { socket.leave(`${room.code}:${id}`); seat = null }
    return { ok: true }
  }))
  socket.on('disconnect', () => {
    if (!seat) return
    // 탭을 여러 개 열었다면 마지막 탭이 닫힐 때만 끊긴 것으로 본다
    if (!io.sockets.adapter.rooms.get(`${seat.room.code}:${seat.id}`)?.size) seat.room.setOnline(seat.id, false)
  })
})

setInterval(() => {
  for (const [code, room] of rooms) {
    if (Date.now() - room.lastActive > IDLE || room.players.every(p => p.left)) { room.dispose(); rooms.delete(code) }
  }
}, 60_000).unref()

http.listen(PORT, () => console.log(`http://localhost:${PORT}`))
