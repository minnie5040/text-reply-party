import { Fragment, useEffect, useRef, useState } from 'react'
import { MIN_PLAYERS, PARTY_MIN, passed, type Action, type Highlight, type PlayerView, type ReplyView, type RoomView } from '../shared/types.ts'
import { clock, type Chat } from './share.ts'
import { pop, setSound, soundOn } from './sound.ts'
import { Avatar, Bubble, Confirm, Seconds, Typing } from './ui.tsx'

export type LiveRoom = RoomView & { deadline: number | null }
/** 화면이 필요로 하는 것. 서버판(src/net.ts)과 서버 없는 판(src/mesh.ts)이 각각 구현한다. */
export interface Game {
  act(a: Action): Promise<boolean>
  leave(): Promise<void> | void
  saveImage(c: Chat): Promise<void> | void
}
type Props = { g: Game; r: LiveRoom }

// ---------- 게임 ----------
export function Play({ g, r }: Props) {
  const [sel, setSel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)
  const chat = useRef<HTMLDivElement>(null)
  const me = r.players.find(p => p.id === r.you)!
  const sender = r.players.find(p => p.id === r.senderId)
  const iSend = r.senderId === r.you
  const senderName = sender?.name ?? '상대'
  useEffect(() => { setSel(null) }, [r.phase, r.round, r.mySubmissions.length])
  useEffect(() => { if (r.phase === 'reveal' || r.phase === 'judge' || r.phase === 'rate') pop() }, [r.replies.length, r.phase === 'judge'])
  useEffect(() => { chat.current?.scrollTo({ top: 1e6, behavior: 'smooth' }) }, [r.replies.length, r.phase, sel])
  const act = async (a: Parameters<Game['act']>[0]) => { setBusy(true); await g.act(a); setBusy(false) }

  const canPickReply = r.phase === 'judge' && iSend
  const replying = r.phase === 'reply' && !iSend && !me.spectator && !me.away && r.mySubmissions.length < (r.duo ? 2 : 1)
  const chosen = r.hand.find(c => c.id === sel)
  // 둘이 할 때 고르는 동안에는 고른 답장이 붐업, 나머지가 붐따로 보인다
  const markOf = (x: ReplyView) => x.votes ? passed(x.votes) ? 'up' as const : 'down' as const
    : canPickReply && sel ? x.id === sel ? 'up' as const : 'down' as const : undefined
  const good = r.phase === 'result' ? r.replies.filter(x => x.votes && passed(x.votes)) : []
  const top = good.reduce<ReplyView | null>((a, b) => a && a.votes!.up >= b.votes!.up ? a : b, null)
  const scorers = good.map(x => x.author!).filter(n => n !== '랜덤 답장')
  const current = r.phase === 'rate' ? r.replies.at(-1) : undefined

  let tray
  if (r.phase === 'pick') tray = iSend
    ? <><p className="hint"><span>내가 문자를 보낼 차례! 보낼 문자를 골라주세요</span></p>
      <div className="hand">{r.choices.map(c => <button key={c.id} className="card" aria-pressed={sel === c.id} onClick={() => setSel(c.id)}>
        <small>{c.from}</small>{c.text}</button>)}</div>
      <button className="btn" disabled={!sel || busy} onClick={() => act({ type: 'pick', id: sel! })}>이 문자 보내기</button></>
    : <p className="wait-text"><b>{senderName}</b> 님이 문자를 고르는 중</p>
  else if (replying) tray = <>
    <p className="hint"><span>{r.duo ? `내 답장 2장 보내기 · ${r.mySubmissions.length}/2` : `내 답장 카드 ${r.hand.length}장`}</span>
      {r.canSwap && <button className="link" disabled={busy} onClick={() => setAsk(true)}>전체 교체 1회</button>}</p>
    <div className="hand">{r.hand.map(c => <button key={c.id} className="card" aria-pressed={sel === c.id} onClick={() => setSel(c.id)}>{c.text}</button>)}</div>
    <button className="btn" disabled={!chosen || busy} onClick={() => act({ type: 'reply', id: sel! })}>보내기</button></>
  else if (r.phase === 'reply') tray = <>
    <p className="wait-text">{iSend ? '문자를 보냈어요. 답장을 기다리는 중' : me.spectator ? '관전 중이에요. 다음 판부터 참가해요' : '보냈어요. 다른 답장을 기다리는 중'}</p>
    <ul className="chips">{r.players.filter(p => !p.spectator && !p.away && p.id !== r.senderId).map(p =>
      <li key={p.id} className={p.submitted ? 'done' : ''}>{p.submitted ? '✓ ' : ''}{p.name}{!p.online && ' (끊김)'}</li>)}</ul></>
  else if (r.phase === 'reveal') tray = <>
    <p className="hint"><span>셋 중 하나는 랜덤 답장이에요</span></p>
    {iSend ? <button className="btn" disabled={busy} onClick={() => act({ type: 'reveal' })}>{r.replies.length ? '다음 답장 보기' : '첫 답장 보기'}</button>
      : <p className="wait-text"><b>{senderName}</b> 님이 답장을 여는 중</p>}</>
  else if (r.phase === 'judge') tray = iSend
    ? <><p className="hint"><span>가장 웃긴 답장을 눌러 붐업 👍 나머지는 붐따 👎</span></p>
      <button className="btn" disabled={!sel || busy} onClick={() => act({ type: 'judge', id: sel! })}>이 답장 뽑기</button></>
    : <p className="wait-text"><b>{senderName}</b> 님이 고르는 중</p>
  else if (current) tray = current.mine || me.spectator || me.away
    ? <p className="wait-text">{current.mine ? '내 답장이에요! 모르는 척하세요' : '다 같이 투표하는 중'}<br /><span className="muted">{r.voted}/{r.voters}명 투표</span></p>
    : <><p className="hint"><span>이 답장 어때요? 누가 보냈는지는 비밀</span><span>{r.voted}/{r.voters}명 투표</span></p>
      <div className="rate">{([true, false] as const).map(up => <button key={String(up)} className="btn ghost" aria-pressed={r.myVote === up}
        disabled={busy} onClick={() => act({ type: 'vote', id: current.id, up })}><span aria-hidden>{up ? '👍' : '👎'}</span>{up ? '붐업' : '붐따'}</button>)}</div></>
  else if (r.phase === 'waiting') tray = <><p className="wait-text">{r.duo ? '상대가 자리를 비워서 잠시 멈췄어요.' : '3명이 안 돼서 잠시 멈췄어요.'}<br />돌아오면 이어서 하고, 시간이 지나면 지금 점수로 끝나요.</p></>
  else if (r.result) tray = <>
    <p className="winner" role="status">{scorers.length ? <><b>{scorers.join(', ')}</b> 님 붐업! +1점</> : top ? '랜덤 답장이 뽑혀서 이번엔 점수가 없어요' : '전부 붐따! 이번엔 점수가 없어요'}{r.result.auto && ' (시간 초과, 무작위)'}</p>
    <ul className="chips">{r.players.filter(p => !p.spectator).sort((a, b) => b.score - a.score).map(p => <li key={p.id}>{p.name} <b>{p.score}점</b></li>)}</ul>
    {top && <button className="btn ghost" onClick={() => g.saveImage({ from: r.inbox!.from, inbox: r.inbox!.text, reply: top.text, at: r.result!.at })}>{good.length > 1 ? '1등 답장 이미지로 저장' : '이미지로 저장'}</button>}</>

  return <div className="play">
    <Header g={g} r={r} title={r.inbox?.from ?? (r.phase === 'waiting' ? '잠시 멈춤' : '새 문자')} />
    <div className="chat" ref={chat}>
      {r.phase === 'pick' && !iSend && <div className="line in"><div className="bubble in dots" role="img" aria-label="문자 고르는 중"><i /><i /><i /></div></div>}
      {r.phase === 'pick' && iSend && sel && <Bubble side="in" faded>{r.choices.find(c => c.id === sel)?.text}</Bubble>}
      {r.inbox && <Bubble side="in">{r.inbox.text}</Bubble>}
      {r.phase === 'reply' && r.mySubmissions.length > 0 && <>{r.mySubmissions.map(t => <Bubble key={t} side="out">{t}</Bubble>)}<p className="meta">전송됨</p></>}
      {r.phase === 'reply' && chosen && replying && <><Bubble side="out" faded>{chosen.text}</Bubble><p className="meta">미리보기</p></>}
      
      {r.replies.map(x => <Fragment key={x.id}>
        <Bubble side="out" others={!r.duo && !x.mine} selected={canPickReply && sel === x.id} mark={markOf(x)} onClick={canPickReply ? () => setSel(x.id) : undefined}>{x.text}</Bubble>
        {x.votes && <p className="meta">{x.author && <b>{x.author}</b>}{x.author && !r.duo && ' · '}{!r.duo && `붐업 ${x.votes.up} 붐따 ${x.votes.down}`}</p>}
      </Fragment>)}
      {r.phase === 'reveal' && <Typing />}
    </div>
    <div className="tray">{tray}</div>
    {ask && <Confirm text="7장을 모두 바꿀까요? 한 판에 한 번만 할 수 있어요." yes="모두 바꾸기" onClose={ok => { setAsk(false); if (ok) { setSel(null); void act({ type: 'swap' }) } }} />}
  </div>
}

function Header({ g, r, title }: Props & { title: string }) {
  const dlg = useRef<HTMLDialogElement>(null)
  const [sound, setS] = useState(soundOn())
  const [ask, setAsk] = useState(false)
  const sub = r.phase === 'reveal' || r.phase === 'rate' ? `답장 ${r.replyCount}개 중 ${r.replies.length}개 공개` : `${r.round}/${r.totalRounds} 라운드`
  return <header>
    <button className="link" onClick={() => setAsk(true)}>나가기</button>
    <div><h1>{title}</h1><p>{r.phase !== 'waiting' && <>{sub} · </>}<Seconds deadline={r.deadline} /></p></div>
    <button className="link" onClick={() => dlg.current?.showModal()}>점수</button>
    {ask && <Confirm text="게임에서 나갈까요? 점수는 사라져요." yes="나가기" onClose={ok => { setAsk(false); if (ok) void g.leave() }} />}
    <dialog ref={dlg} onClick={e => { if (e.target === dlg.current) dlg.current.close() }}>
      <div className="sheet"><h2>점수</h2><Scores players={r.players} senderId={r.senderId} />
        {/^\d{4}$/.test(r.code) && <p className="small muted">방 코드 {r.code}</p>}
        <label className="toggle"><input type="checkbox" checked={sound} onChange={e => { setSound(e.target.checked); setS(e.target.checked) }} /> 소리 켜기</label>
        <button className="btn" onClick={() => dlg.current?.close()}>닫기</button></div>
    </dialog>
  </header>
}

function Scores({ players, senderId }: { players: PlayerView[]; senderId?: string | null }) {
  return <ul className="people scores">{[...players].sort((a, b) => b.score - a.score).map(p => <li key={p.id}>
    <Avatar p={p} /><b>{p.name}</b>
    <span className="muted">{p.spectator ? '관전' : p.away ? '자리 비움' : !p.online ? '끊김' : p.id === senderId ? '문자 보낸 사람' : ''}</span>
    {!p.spectator && <strong>{p.score}점</strong>}</li>)}</ul>
}

// ---------- 최종 결과 ----------
export function Final({ g, r }: Props) {
  const playing = r.players.filter(p => !p.spectator)
  const top = Math.max(0, ...playing.map(p => p.score))
  const winners = playing.filter(p => p.score === top && top > 0)
  const max = Math.max(0, ...r.highlights.map(h => h.votes))
  const best = r.bestDone && max > 0 ? r.highlights.filter(h => h.votes === max) : []
  const rest = r.highlights.filter(h => !best.includes(h))
  const host = r.hostId === r.you
  const here = r.players.filter(p => p.online).length
  const convo = (h: Highlight) => <li key={h.round} className="convo">
    <p className="from">{h.inbox.from}</p>
    <Bubble side="in">{h.inbox.text}</Bubble><Bubble side="out">{h.reply}</Bubble>
    <p className="meta"><b>읽음</b> {clock(h.at)}</p>
    <div className="row"><span>{h.author}{r.bestDone && h.votes > 0 && ` · ${h.votes}표`}</span>
      {!r.bestDone && (h.mine ? <span className="muted">내 답장</span>
        : <button className="btn slim" aria-pressed={r.myBest === h.round} disabled={r.myBest === h.round} onClick={() => g.act({ type: 'best', round: h.round })}>{r.myBest === h.round ? '✓ 투표함' : '투표'}</button>)}
      <button className="btn ghost slim" onClick={() => g.saveImage({ from: h.inbox.from, inbox: h.inbox.text, reply: h.reply, at: h.at })}>이미지 저장</button></div>
  </li>
  return <div className="page final">
    <h1>{winners.length ? `${winners.map(p => p.name).join(', ')} ${winners.length > 1 ? '공동 우승!' : '우승!'}` : '게임 끝'}</h1>
    <Scores players={playing} />
    {best.length > 0 && <section><h2>오늘의 답장</h2><ul className="convos best">{best.map(convo)}</ul></section>}
    {rest.length > 0 && <section>
      <h2>{r.bestDone ? '오늘의 대화' : '오늘의 답장을 뽑아주세요'}</h2>
      {!r.bestDone && <p className="muted">점수에는 영향이 없어요 · <Seconds deadline={r.deadline} /></p>}
      <ul className="convos">{rest.map(convo)}</ul></section>}
    <div className="stack sticky">
      {host ? <button className="btn" disabled={here < MIN_PLAYERS} onClick={() => g.act({ type: 'start' })}>{here < MIN_PLAYERS ? `${MIN_PLAYERS - here}명 더 필요해요` : here < PARTY_MIN ? '둘이서 한 판 더' : '같은 멤버로 한 판 더'}</button>
        : <p className="muted center-text">방장이 한 판 더 시작할 수 있어요</p>}
      <button className="btn ghost" onClick={g.leave}>나가기</button>
    </div>
  </div>
}
