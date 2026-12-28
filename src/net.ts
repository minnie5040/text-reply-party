import { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import type { Ack, Action, RoomView } from '../shared/types.ts'
import { shareChat } from './share.ts'

const socket = io({ autoConnect: false })
const KEY = 'seat'
type Seat = { code: string; token: string }
const loadSeat = (): Seat | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const urlCode = () => new URLSearchParams(location.search).get('r')
const setUrl = (code: string | null) => history.replaceState(null, '', code ? `/?r=${code}` : '/')

function send(event: string, payload: unknown): Promise<Ack> {
  return new Promise(res => socket.timeout(8000).emit(event, payload, (err: Error | null, ack: Ack) =>
    res(err ? { ok: false, error: '연결이 불안정해요. 다시 시도해 주세요.' } : ack)))
}

export function useGame() {
  const [room, setRoom] = useState<(RoomView & { deadline: number | null }) | null>(null)
  const [online, setOnline] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const inRoom = useRef(false)

  useEffect(() => {
    socket.on('state', (v: RoomView) => {
      if (inRoom.current) setRoom({ ...v, deadline: v.remaining === null ? null : Date.now() + v.remaining })
    })
    socket.on('connect', async () => {
      setOnline(true)
      const seat = loadSeat(), code = urlCode()
      if (seat && (!code || code === seat.code)) {
        inRoom.current = true
        const r = await send('resume', seat)
        if (r.ok) setUrl(seat.code)
        else if (socket.connected) {
          inRoom.current = false
          localStorage.removeItem(KEY)
          setRoom(null)
        }
      }
      setReady(true)
    })
    socket.on('disconnect', () => setOnline(false))
    socket.connect()
    return () => { socket.off(); socket.disconnect() }
  }, [])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(''), 3500)
    return () => clearTimeout(t)
  }, [error])

  return {
    room, online, ready, error, setError, saveImage: shareChat,
    async join(code: string | null, name: string, color: number) {
      inRoom.current = true
      const r = await send('join', { code, name, color })
      if (r.ok) {
        localStorage.setItem(KEY, JSON.stringify({ code: r.code, token: r.token }))
        setUrl(r.code!)
      } else { inRoom.current = false; setRoom(null); setError(r.error) }
      return r.ok
    },
    async act(a: Action) {
      const r = await send('act', a)
      if (!r.ok) setError(r.error)
      return r.ok
    },
    async leave() {
      inRoom.current = false
      localStorage.removeItem(KEY)
      await send('act', { type: 'leave' })
      setUrl(null)
      setRoom(null)
    },
  }
}
export type Game = ReturnType<typeof useGame>
