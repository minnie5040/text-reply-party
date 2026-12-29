import { useEffect, useState, useSyncExternalStore } from 'react'
import QRCode from 'qrcode'
import { MAX_PLAYERS, MIN_PLAYERS, NAME_MAX, PARTY_MIN } from '../shared/types.ts'
import { Final, Play, type Game, type LiveRoom } from '../src/game.tsx'
import { Net } from '../src/mesh.ts'
import { shareChat } from '../src/share.ts'
import { Avatar, Bubble, COLORS } from '../src/ui.tsx'
import { isSecret, newSecret, openRoom } from './room.ts'

const saved = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const save = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 기억하지 않음 */ } }

// 링크의 # 뒤가 방의 열쇠다. 이 부분은 서버로 전송되지 않는다.
const fromLink = location.hash.slice(1)
let secret = isSecret(fromLink) ? fromLink : ''
const seatKey = () => 'game:' + secret.slice(0, 8)
const session = { get: (k: string) => { try { return sessionStorage.getItem(k) ?? '' } catch { return '' } }, set: (k: string, v: string) => { try { sessionStorage.setItem(k, v) } catch { /* 새로고침하면 처음부터 */ } } }
let net = new Net(seatKey(), secret && session.get(seatKey()))

/** 이 탭이 자리를 쓰고 있다는 표시. 같은 브라우저의 다른 탭이 이미 쓰고 있으면 false */
async function holdSeat(): Promise<boolean> {
  if (!navigator.locks) return true
  const name = seatKey() + session.get(seatKey())
  const once = () => new Promise<boolean>(done => {
    void navigator.locks.request(name, { ifAvailable: true }, lock => { done(!!lock); return lock ? new Promise(() => {}) : undefined }).catch(() => done(true))
  })
  // 새로고침 직후에는 이전 화면이 표시를 놓을 때까지 잠깐 걸린다
  for (let i = 0; i < 6; i++) { if (await once()) return true; await new Promise(r => setTimeout(r, 150)) }
  return false
}
const enterRoom = () => void net.start(() => openRoom(secret))
const seatFree = secret ? holdSeat() : Promise.resolve(true)
void seatFree.then(free => { if (secret && (free || !saved(seatKey()))) enterRoom() })
addEventListener('hashchange', () => { if (location.hash.slice(1) !== secret) location.reload() })

function createRoom(name: string, color: number) {
  secret = newSecret()
  history.replaceState(null, '', '#' + secret)
  net = new Net(seatKey())
  void holdSeat()
  const mine = net
  void mine.start(() => openRoom(secret)).then(() => { if (mine.get().status === 'ready') mine.create(name, color) })
}

export function App() {
  const [inRoom, setInRoom] = useState(!!secret)
  const [twin, setTwin] = useState(false)
  useEffect(() => { void seatFree.then(free => { if (!free && saved(seatKey())) setTwin(true) }) }, [])
  if (twin) return <main><div className="page"><h1>이미 참가 중이에요</h1>
    <p className="muted">이 브라우저의 다른 탭에서 이 방에 들어가 있어요.</p>
    <div className="stack"><button className="btn" onClick={() => { enterRoom(); setTwin(false) }}>이어서 하기</button>
      <button className="btn ghost" onClick={() => {
        session.set(seatKey(), newSecret().slice(0, 8)); net = new Net(seatKey(), session.get(seatKey())); void holdSeat(); enterRoom(); setTwin(false)
      }}>다른 사람으로 들어가기</button></div></div></main>
  if (!inRoom) return <main><Home onCreate={(n, c) => { createRoom(n, c); setInRoom(true) }} /></main>
  return <main><Table onHome={() => { history.replaceState(null, '', location.pathname); location.reload() }} /></main>
}

function Table({ onHome }: { onHome: () => void }) {
  const s = useSyncExternalStore(net.subscribe, net.get)
  const g: Game = { act: a => net.act(a), leave: () => net.leave(), saveImage: shareChat }
  const r = s.room, open = s.games[0]
  return <>
    {s.status === 'loading' ? <p className="center muted">연결하는 중…</p>
      : s.status === 'off' ? <div className="page"><h1>연결하지 못했어요</h1><p className="muted">인터넷 연결을 확인하고 다시 시도해 주세요. 회사나 학교 와이파이에서 안 되면 모바일 데이터로 바꿔보세요.</p>
        <div className="stack"><button className="btn" onClick={() => location.reload()}>다시 시도</button></div></div>
      : r ? r.phase === 'lobby' ? <Lobby g={g} r={r} /> : r.phase === 'final' ? <Final g={g} r={r} /> : <Play g={g} r={r} />
      : s.joining ? <div className="center"><div className="stack"><p className="muted">방에 들어가는 중…</p><button className="btn ghost" onClick={() => net.leave()}>취소</button></div></div>
      : open ? <div className="page">
        <div><h1>{open.host} 님의 방</h1><p className="muted">{open.count}/{MAX_PLAYERS}명{open.playing && ' · 게임 중이라 이번 판은 관전해요'}</p></div>
        {open.count >= MAX_PLAYERS ? <p>방이 가득 찼어요.</p> : <NameForm label="들어가기" onSubmit={(n, c) => net.join(open.g, n, c)} onBack={onHome} back="처음으로" />}</div>
      : <NoRoom onHome={onHome} />}
    {s.status === 'ready' && !s.online && <div className="toast" role="status">연결이 끊겼어요. 다시 연결하는 중…</div>}
    {s.error && <div className="toast" role="alert">{s.error}</div>}
  </>
}

/** 방장의 상태가 도착하기 전에 방이 없다고 하지 않도록 처음 몇 초는 찾는 중으로 보여준다. */
function NoRoom({ onHome }: { onHome: () => void }) {
  const [late, setLate] = useState(performance.now() > SEARCH)
  useEffect(() => { const t = setTimeout(() => setLate(true), SEARCH - performance.now()); return () => clearTimeout(t) }, [])
  if (!late) return <p className="center muted">방을 찾는 중…</p>
  return <div className="page"><h1>아직 열린 방이 없어요</h1><p className="muted">방장이 이 링크를 열고 있으면 곧 나타나요. 게임이 끝나 모두 나갔다면 새로 만들어 주세요.</p>
    <div className="stack"><button className="btn" onClick={onHome}>새로 만들기</button></div></div>
}
const SEARCH = 10_000

function Home({ onCreate }: { onCreate: (name: string, color: number) => void }) {
  const [form, setForm] = useState(false)
  if (form) return <div className="page"><h1>방 만들기</h1><NameForm label="방 만들기" onSubmit={onCreate} onBack={() => setForm(false)} back="뒤로" /></div>
  return <div className="page">
    <div className="hero"><h1>읽씹금지</h1>
      <div className="demo" aria-hidden><Bubble side="in">돈 좀 빌려줄 수 있어?</Bubble><Bubble side="out">좋아. 근데 이번엔 불 켜고 하자</Bubble></div>
      <p className="muted">제일 웃긴 답장을 보내는 사람이 이기는 파티게임</p></div>
    <details><summary>30초 규칙</summary><ol>
      <li>한 명씩 돌아가며 문자를 보냅니다.</li>
      <li>나머지는 손에 든 7장 중 가장 웃긴 답장을 보냅니다.</li>
      <li>답장이 하나씩 열리면 다 같이 붐업 👍 붐따 👎를 누릅니다. 붐업이 붐따보다 적지 않으면 1점입니다.</li>
      <li>점수가 가장 높은 사람이 이깁니다.</li>
      <li>두 명이면 답장을 2장 보내고, 거기에 랜덤 답장 1장이 섞입니다. 문자를 보낸 사람이 하나를 뽑습니다. 랜덤 답장이 뽑히면 점수가 없습니다.</li></ol></details>
    <div className="stack"><button className="btn" onClick={() => setForm(true)}>방 만들기</button>
      <p className="small muted">2~8명, 각자 폰으로 접속하세요. 친구가 만든 방은 받은 링크나 QR로 들어가면 돼요. 욕설과 성적인 농담이 나오는 성인용 게임이에요.</p></div>
  </div>
}

function NameForm({ label, onSubmit, onBack, back }: { label: string; onSubmit: (name: string, color: number) => void; onBack: () => void; back: string }) {
  const [name, setName] = useState(saved('name') ?? '')
  const [color, setColor] = useState(() => Number(saved('color') ?? Math.floor(Math.random() * 8)))
  return <form className="page-form" onSubmit={e => { e.preventDefault(); save('name', name.trim()); save('color', String(color)); onSubmit(name.trim(), color) }}>
    <label>닉네임<input id="nick" maxLength={NAME_MAX} required autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
    <fieldset><legend>프로필 색</legend><div className="colors">{COLORS.map((c, i) =>
      <button type="button" key={c} style={{ background: c }} aria-label={`색 ${i + 1}`} aria-pressed={i === color} onClick={() => setColor(i)}>{i === color ? '✓' : ''}</button>)}</div></fieldset>
    <div className="stack"><button className="btn" disabled={!name.trim()}>{label}</button>
      <button type="button" className="btn ghost" onClick={onBack}>{back}</button></div>
  </form>
}

function Lobby({ g, r }: { g: Game; r: LiveRoom }) {
  const [qr, setQr] = useState(''), [copied, setCopied] = useState(false)
  const link = location.href
  useEffect(() => { void QRCode.toString(link, { type: 'svg', margin: 1 }).then(setQr) }, [link])
  const host = r.hostId === r.you
  const ready = r.players.filter(p => p.online).length
  const invite = async () => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: '읽씹금지', url: link }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { prompt('링크를 복사하세요', link) }
  }
  return <div className="page">
    <div className="invite"><div className="qr" role="img" aria-label="입장 QR 코드" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="muted">친구 폰 카메라로 QR을 찍거나 링크를 보내세요</p>
      <button className="btn ghost slim" onClick={invite}>{copied ? '복사했어요' : '초대 링크 보내기'}</button></div>
    <h2>참가자 {r.players.length}/{MAX_PLAYERS}</h2>
    <ul className="people">{r.players.map(p => <li key={p.id}><Avatar p={p} /><b>{p.name}{p.id === r.you && ' (나)'}</b>
      <span className="muted">{!p.online ? '연결 끊김' : p.id === r.hostId ? '방장' : ''}</span></li>)}</ul>
    {ready === 2 && <p className="small muted">둘이서는 번갈아 문자를 보내고, 문자를 보낸 사람이 가장 웃긴 답장을 뽑아요. 상대 답장 2장에 랜덤 답장 1장이 섞여요.</p>}
    <div className="stack sticky">
      {host ? <button className="btn" disabled={ready < MIN_PLAYERS} onClick={() => g.act({ type: 'start' })}>{ready < MIN_PLAYERS ? `${MIN_PLAYERS - ready}명 더 필요해요` : ready < PARTY_MIN ? '둘이서 시작하기' : '시작하기'}</button>
        : <p className="muted center-text">방장이 시작하기를 기다리고 있어요</p>}
      <button className="btn ghost" onClick={() => g.leave()}>나가기</button></div>
  </div>
}
