const FONT = '"Apple SD Gothic Neo","Pretendard","Noto Sans KR","NanumGothic",sans-serif'
export const clock = (at: number) => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })

function wrap(c: CanvasRenderingContext2D, text: string, max: number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (c.measureText(next).width <= max || !line) line = next
    else { lines.push(line); line = word }
  }
  return [...lines, line]
}

export type Chat = { from: string; inbox: string; reply: string; at: number }
export async function drawChat(o: Chat): Promise<Blob> {
  const W = 1080, pad = 44, lh = 68, size = 50
  const cv = document.createElement('canvas')
  const c = cv.getContext('2d')!
  const text = `${size}px ${FONT}`
  c.font = text
  const a = wrap(c, o.inbox, 720), b = wrap(c, o.reply, 720)
  const h = (l: string[]) => l.length * lh + 52
  cv.width = W
  cv.height = 190 + 70 + h(a) + 40 + h(b) + 150
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, cv.height)
  c.textBaseline = 'middle'; c.textAlign = 'center'
  c.fillStyle = '#000'; c.font = `bold 50px ${FONT}`; c.fillText(o.from, W / 2, 100)
  c.fillStyle = '#e2e2e7'; c.fillRect(0, 188, W, 2)

  const bubble = (lines: string[], y: number, mine: boolean) => {
    c.font = text
    const w = Math.max(...lines.map(l => c.measureText(l).width)) + pad * 2
    const H = h(lines), x = mine ? W - 70 - w : 70
    c.fillStyle = mine ? '#007aff' : '#e5e5ea'
    c.beginPath(); c.roundRect(x, y, w, H, 58); c.fill()
    const e = mine ? x + w : x, s = mine ? 1 : -1, bot = y + H
    c.beginPath(); c.moveTo(e, bot - 60); c.quadraticCurveTo(e, bot - 8, e + s * 32, bot)
    c.quadraticCurveTo(e - s * 6, bot + 2, e - s * 40, bot - 22); c.fill()
    c.fillStyle = mine ? '#fff' : '#000'; c.textAlign = 'left'
    lines.forEach((l, i) => c.fillText(l, x + pad, y + 26 + lh * (i + 0.5)))
    return bot
  }
  const y1 = bubble(a, 260, false)
  const y2 = bubble(b, y1 + 40, true)
  c.fillStyle = '#6e6e73'; c.textAlign = 'right'
  c.font = `36px ${FONT}`
  const time = ` ${clock(o.at)}`
  c.fillText(time, W - 74, y2 + 48)
  const tw = c.measureText(time).width
  c.font = `bold 36px ${FONT}`; c.fillText('읽음', W - 74 - tw, y2 + 48)
  return new Promise((res, rej) => cv.toBlob(x => x ? res(x) : rej(new Error('image')), 'image/png'))
}

export async function shareChat(o: Chat) {
  const file = new File([await drawChat(o)], 'reply.png', { type: 'image/png' })
  const touch = matchMedia('(pointer: coarse)').matches
  if (touch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  const url = URL.createObjectURL(file)
  const link = Object.assign(document.createElement('a'), { href: url, download: 'reply.png' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
