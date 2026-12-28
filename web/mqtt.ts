/** 이 게임에 필요한 만큼만 구현한 MQTT 3.1.1 클라이언트 (QoS 0, WebSocket). 끊기면 스스로 다시 연결한다. */
export class Mqtt {
  open = false
  private ws?: WebSocket
  private buf = new Uint8Array(0)
  private ping?: ReturnType<typeof setInterval>
  private wait = 1000
  private heard = 0

  constructor(private url: string, private topic: string, private onMessage: (body: Uint8Array) => void, private onOpen: (open: boolean) => void) {
    this.connect()
  }

  private connect() {
    let ws: WebSocket
    try { ws = new WebSocket(this.url, 'mqtt') } catch { return }
    this.ws = ws
    this.buf = new Uint8Array(0)
    ws.binaryType = 'arraybuffer'
    const giveUp = setTimeout(() => { if (!this.open) ws.close() }, 8000)
    ws.onopen = () => {
      const id = 'trp' + Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(16).padStart(2, '0')).join('')
      // 깨끗한 세션, 30초 keepalive
      ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str(id)]))
    }
    ws.onmessage = e => { this.heard = Date.now(); this.read(new Uint8Array(e.data as ArrayBuffer)) }
    ws.onclose = () => {
      clearTimeout(giveUp); clearInterval(this.ping)
      if (this.open) { this.open = false; this.onOpen(false) }
      setTimeout(() => this.connect(), this.wait)
      this.wait = Math.min(this.wait * 2, 15_000)
    }
  }

  private read(chunk: Uint8Array) {
    const all = new Uint8Array(this.buf.length + chunk.length)
    all.set(this.buf); all.set(chunk, this.buf.length)
    let at = 0
    for (;;) {
      let len = 0, shift = 0, i = at + 1
      for (; ; i++) {
        if (i >= all.length || shift > 21) { this.buf = all.slice(at); return }
        len |= (all[i] & 127) << shift; shift += 7
        if (all[i] < 128) break
      }
      const from = i + 1
      if (from + len > all.length) { this.buf = all.slice(at); return }
      this.handle(all[at], all.subarray(from, from + len))
      at = from + len
    }
  }

  private handle(head: number, body: Uint8Array) {
    const type = head >> 4
    if (type === 2) {
      if (body[1] !== 0) return this.ws?.close()
      this.ws?.send(packet(0x82, [0, 1, ...str(this.topic), 0]))
    } else if (type === 9) {
      if (body[2] === 0x80) return this.ws?.close()
      this.open = true; this.wait = 1000
      this.ping = setInterval(() => {
        // 조용히 끊긴 연결은 응답이 없는 것으로 알아낸다
        if (Date.now() - this.heard > 25_000) this.ws?.close(); else this.ws?.send(packet(0xc0, []))
      }, 10_000)
      this.onOpen(true)
    } else if (type === 3) {
      const n = (body[0] << 8) | body[1]
      this.onMessage(body.slice(2 + n + ((head >> 1) & 3 ? 2 : 0)))
    }
  }

  publish(body: Uint8Array) {
    if (this.open && this.ws?.readyState === WebSocket.OPEN) this.ws.send(packet(0x30, [...str(this.topic), ...body]))
  }
}

const str = (s: string) => { const b = new TextEncoder().encode(s); return [b.length >> 8, b.length & 255, ...b] }
function packet(head: number, body: number[]): Uint8Array<ArrayBuffer> {
  const len: number[] = []
  let n = body.length
  do { len.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7 } while (n)
  return new Uint8Array([head, ...len, ...body])
}
