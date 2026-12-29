import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { MAX_PLAYERS, MIN_PLAYERS, NAME_MAX, PARTY_MIN } from '../shared/types.ts'
import { urlCode, useGame, type Game } from './net.ts'
import { Final, Play } from './game.tsx'
import { Avatar, Bubble, COLORS } from './ui.tsx'

type Room = NonNullable<Game['room']>
type Props = { g: Game; r: Room }

export function App() {
  const g = useGame()
  const r = g.room
  return <main>
    {!g.ready ? <p className="center muted">연결하는 중…</p>
      : !r ? <Entry g={g} />
      : r.phase === 'lobby' ? <Lobby g={g} r={r} />
      : r.phase === 'final' ? <Final g={g} r={r} />
      : <Play g={g} r={r} />}
    {g.ready && !g.online && <div className="toast" role="status">연결이 끊겼어요. 다시 연결하는 중…</div>}
    {g.error && <div className="toast" role="alert">{g.error}</div>}
  </main>
}

// ---------- 홈, 입장 ----------
function Entry({ g }: { g: Game }) {
  const [mode, setMode] = useState<'home' | 'new' | 'join'>(urlCode() ? 'join' : 'home')
  const [code, setCode] = useState(urlCode() ?? '')
  const [name, setName] = useState(localStorage.getItem('name') ?? '')
  const [color, setColor] = useState(() => Number(localStorage.getItem('color') ?? Math.floor(Math.random() * 8)))
  const [busy, setBusy] = useState(false)

  if (mode === 'home') return <div className="page">
    <div className="hero">
      <h1>읽씹금지</h1>
      <div className="demo" aria-hidden>
        <Bubble side="in">돈 좀 빌려줄 수 있어?</Bubble>
        <Bubble side="out">좋아. 근데 이번엔 불 켜고 하자</Bubble>
      </div>
      <p className="muted">제일 웃긴 답장을 보내는 사람이 이기는 파티게임</p>
    </div>
    <details>
      <summary>30초 규칙</summary>
      <ol>
        <li>한 명씩 돌아가며 문자를 보냅니다.</li>
        <li>나머지는 손에 든 7장 중 가장 웃긴 답장을 보냅니다.</li>
        <li>답장이 하나씩 열리면 다 같이 붐업 👍 붐따 👎를 누릅니다. 붐업이 붐따보다 적지 않으면 1점입니다.</li>
        <li>점수가 가장 높은 사람이 이깁니다.</li>
        <li>두 명이면 답장을 2장 보내고, 거기에 랜덤 답장 1장이 섞입니다. 문자를 보낸 사람이 하나를 뽑습니다. 랜덤 답장이 뽑히면 점수가 없습니다.</li>
      </ol>
    </details>
    <div className="stack">
      <button className="btn" onClick={() => setMode('new')}>방 만들기</button>
      <button className="btn ghost" onClick={() => setMode('join')}>코드로 입장</button>
      <p className="small muted">2~8명, 각자 폰으로 접속하세요. 욕설과 성적인 농담이 나오는 성인용 게임이에요.</p>
    </div>
  </div>

  const joining = mode === 'join'
  return <form className="page" onSubmit={async e => {
    e.preventDefault()
    localStorage.setItem('name', name.trim()); localStorage.setItem('color', String(color))
    setBusy(true)
    if (!await g.join(joining ? code : null, name, color)) setBusy(false)
  }}>
    <h2>{joining ? '방 들어가기' : '방 만들기'}</h2>
    {joining && <label>방 코드
      <input className="code" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required autoComplete="off" placeholder="4자리 숫자"
        value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>}
    <label>닉네임
      <input maxLength={NAME_MAX} required autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
    <fieldset><legend>프로필 색</legend>
      <div className="colors">{COLORS.map((c, i) =>
        <button type="button" key={c} style={{ background: c }} aria-label={`색 ${i + 1}`} aria-pressed={i === color} onClick={() => setColor(i)}>{i === color ? '✓' : ''}</button>)}
      </div></fieldset>
    <div className="stack">
      <button className="btn" disabled={busy || !name.trim()}>{joining ? '들어가기' : '방 만들기'}</button>
      <button type="button" className="btn ghost" onClick={() => setMode('home')}>뒤로</button>
    </div>
  </form>
}

// ---------- 대기실 ----------
function Lobby({ g, r }: Props) {
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}/?r=${r.code}`
  useEffect(() => { void QRCode.toString(link, { type: 'svg', margin: 1 }).then(setQr) }, [link])
  const host = r.hostId === r.you
  const ready = r.players.filter(p => p.online).length
  return <div className="page">
    <div className="invite">
      <div className="qr" role="img" aria-label="입장 QR 코드" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="muted">방 코드</p>
      <strong className="big-code">{r.code}</strong>
      <button className="btn ghost slim" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) }
        catch { prompt('링크를 복사하세요', link) }
      }}>{copied ? '복사했어요' : '초대 링크 복사'}</button>
    </div>
    <h2>참가자 {r.players.length}/{MAX_PLAYERS}</h2>
    <ul className="people">{r.players.map(p => <li key={p.id}>
      <Avatar p={p} /><b>{p.name}{p.id === r.you && ' (나)'}</b>
      <span className="muted">{!p.online ? '연결 끊김' : p.id === r.hostId ? '방장' : ''}</span></li>)}</ul>
    {ready === 2 && <p className="small muted">둘이서는 번갈아 문자를 보내고, 문자를 보낸 사람이 가장 웃긴 답장을 뽑아요. 상대 답장 2장에 랜덤 답장 1장이 섞여요.</p>}
    <div className="stack sticky">
      {host
        ? <button className="btn" disabled={ready < MIN_PLAYERS} onClick={() => g.act({ type: 'start' })}>
          {ready < MIN_PLAYERS ? `${MIN_PLAYERS - ready}명 더 필요해요` : ready < PARTY_MIN ? '둘이서 시작하기' : '시작하기'}</button>
        : <p className="muted center-text">방장이 시작하기를 기다리고 있어요</p>}
      <button className="btn ghost" onClick={g.leave}>나가기</button>
    </div>
  </div>
}
