import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PlayerView } from '../shared/types.ts'

export const COLORS = ['#c9344a', '#b5520a', '#7d6608', '#2b7a3d', '#0f7583', '#3d5bc4', '#7b44b8', '#a83280']

export function Avatar({ p }: { p: Pick<PlayerView, 'name' | 'color'> }) {
  return <i className="avatar" style={{ background: COLORS[p.color] }} aria-hidden>{[...p.name][0]}</i>
}

export function Bubble({ side, children, onClick, selected, faded, label, mark, others }: {
  side: 'in' | 'out'; children: ReactNode; onClick?: () => void; selected?: boolean; faded?: boolean; label?: string
  /** 다른 사람이 보낸 답장. 조금 더 밝은 파랑으로 보인다 */
  others?: boolean
  /** 붐업(성공) 또는 붐따(실패) */
  mark?: 'up' | 'down'
}) {
  const cls = `bubble ${side}${selected ? ' selected' : ''}${faded ? ' faded' : ''}${others ? ' others' : ''}`
  const badge = mark && <span className="mark" role="img" aria-label={mark === 'up' ? '붐업' : '붐따'}>{mark === 'up' ? '👍' : '👎'}</span>
  return <div className={`line ${side}${mark ? ' marked' : ''}`}>
    {selected && !mark && <span className="check" aria-hidden>✓</span>}
    {onClick
      ? <button className={cls} onClick={onClick} aria-pressed={!!selected}>{children}{badge}</button>
      : <div className={cls} aria-label={label}>{children}{badge}</div>}
  </div>
}

export function Typing() {
  return <div className="line out"><div className="bubble out dots" role="img" aria-label="입력 중"><i /><i /><i /></div></div>
}

export function Seconds({ deadline }: { deadline: number | null }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 250); return () => clearInterval(t) }, [])
  if (deadline === null) return null
  const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  return <span className={s <= 5 ? 'hurry' : ''}>{s}초 남음</span>
}

export function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="sheet">{children}</div></dialog>
}

export function Confirm({ text, yes, onClose }: { text: string; yes: string; onClose: (ok: boolean) => void }) {
  return <Modal onClose={() => onClose(false)}><p>{text}</p>
    <button className="btn" onClick={() => onClose(true)}>{yes}</button>
    <button className="btn ghost" onClick={() => onClose(false)}>취소</button></Modal>
}
