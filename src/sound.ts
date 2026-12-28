let ctx: AudioContext | null = null
let on = false
try { on = localStorage.getItem('sound') === 'on' } catch { /* 저장소가 막힌 화면 */ }
export const soundOn = () => on
export function setSound(v: boolean) {
  on = v
  try { localStorage.setItem('sound', v ? 'on' : 'off') } catch { /* 이번 방문에만 적용 */ }
  if (v) pop()
}
export function pop() {
  if (!soundOn()) return
  ctx ??= new AudioContext()
  ctx.resume().catch(() => {})
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime
  o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(980, t + 0.08)
  g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16)
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.17)
}
