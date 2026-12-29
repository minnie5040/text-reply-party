import { useEffect, useState, useSyncExternalStore } from 'react'
import { MAX_PLAYERS, MIN_PLAYERS, NAME_MAX, PARTY_MIN } from '../shared/types.ts'
import { Final, Play, type Game, type LiveRoom } from '../src/game.tsx'
import { drawChat, type Chat } from '../src/share.ts'
import { Avatar, Bubble, COLORS, Modal } from '../src/ui.tsx'
import { Net } from '../src/mesh.ts'

const net = new Net()
void net.start(() => window.claude?.use('room'))

export function App() {
  const s = useSyncExternalStore(net.subscribe, net.get)
  const [image, setImage] = useState<{ url: string; blob: Blob } | null>(null)
  const g: Game = {
    act: a => net.act(a),
    leave: () => net.leave(),
    async saveImage(c: Chat) {
      try { const blob = await drawChat(c); setImage({ blob, url: URL.createObjectURL(blob) }) }
      catch { net.fail('이미지를 만들지 못했어요.') }
    },
  }
  const r = s.room
  return <main>
    {s.status === 'loading' ? <p className="center muted">연결하는 중…</p>
      : s.status === 'off' ? <Off />
      : r ? r.phase === 'lobby' ? <Lobby g={g} r={r} /> : r.phase === 'final' ? <Final g={g} r={r} /> : <Play g={g} r={r} />
      : s.joining ? <div className="center"><div className="stack"><p className="muted">방에 들어가는 중…</p><button className="btn ghost" onClick={() => net.leave()}>취소</button></div></div>
      : <Home games={s.games} />}
    {s.status === 'ready' && !s.online && <div className="toast" role="status">연결이 끊겼어요. 다시 연결하는 중…</div>}
    {s.error && <div className="toast" role="alert">{s.error}</div>}
    {image && <ImageSheet {...image} onClose={() => { URL.revokeObjectURL(image.url); setImage(null) }} />}
  </main>
}

function Off() {
  return <div className="page"><h1>읽씹금지</h1>
    <p>지금 화면에서는 친구들과 연결할 수 없어요.</p>
    <p className="muted">Claude에 로그인한 뒤, 초대받은 계정으로 이 페이지를 다시 열어주세요. 공개 링크로만 들어오면 게임에 참가할 수 없어요.</p></div>
}

const saved = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }

function Home({ games }: { games: ReturnType<Net['get']>['games'] }) {
  const [target, setTarget] = useState<string | null>(null) // 'new' 또는 들어갈 방
  const [name, setName] = useState(saved('name') ?? '')
  const [color, setColor] = useState(() => Number(saved('color') ?? Math.floor(Math.random() * 8)))
  const joining = games.find(x => x.g === target)
  if (!target || (target !== 'new' && !joining)) return <div className="page">
    <div className="top"><h1>읽씹금지</h1><claude-share /></div>
    <div className="demo" aria-hidden>
      <Bubble side="in">돈 좀 빌려줄 수 있어?</Bubble>
      <Bubble side="out">좋아. 근데 이번엔 불 켜고 하자</Bubble>
    </div>
    <section><h2>열려 있는 방</h2>
      {games.length ? <div className="games">{games.map(x => <button key={x.g} className="game" disabled={x.count >= MAX_PLAYERS} onClick={() => setTarget(x.g)}>
        <Avatar p={{ name: x.host, color: x.color }} /><span><b>{x.host} 님의 방</b><span className="muted">{x.count}/{MAX_PLAYERS}명{x.playing ? ' · 게임 중, 관전으로 입장' : ''}</span></span>
        <span className="go">{x.count >= MAX_PLAYERS ? '가득 참' : '들어가기'}</span></button>)}</div>
        : <p className="muted">아직 없어요. 한 명이 방을 만들면 여기에 나타나요.</p>}</section>
    <details><summary>30초 규칙</summary><ol>
      <li>한 명씩 돌아가며 문자를 보냅니다.</li>
      <li>나머지는 손에 든 7장 중 가장 웃긴 답장을 보냅니다.</li>
      <li>답장이 하나씩 열리면 다 같이 붐업 👍 붐따 👎를 누릅니다. 붐업이 붐따보다 적지 않으면 1점입니다.</li>
      <li>점수가 가장 높은 사람이 이깁니다.</li>
      <li>두 명이면 답장을 2장 보내고, 거기에 랜덤 답장 1장이 섞입니다. 문자를 보낸 사람이 하나를 뽑습니다. 랜덤 답장이 뽑히면 점수가 없습니다.</li></ol></details>
    <div className="stack"><button className="btn" onClick={() => setTarget('new')}>방 만들기</button>
      <p className="small muted">2~8명, 각자 폰으로 이 페이지를 여세요. 욕설과 성적인 농담이 나오는 성인용 게임이에요.</p></div>
  </div>
  return <form className="page" onSubmit={e => {
    e.preventDefault()
    try { localStorage.setItem('name', name.trim()); localStorage.setItem('color', String(color)) } catch { /* 기억하지 않음 */ }
    if (joining) net.join(joining.g, name.trim(), color); else net.create(name.trim(), color)
  }}>
    <h2>{joining ? `${joining.host} 님의 방` : '방 만들기'}</h2>
    <label>닉네임<input id="nick" maxLength={NAME_MAX} required autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
    <fieldset><legend>프로필 색</legend><div className="colors">{COLORS.map((c, i) =>
      <button type="button" key={c} style={{ background: c }} aria-label={`색 ${i + 1}`} aria-pressed={i === color} onClick={() => setColor(i)}>{i === color ? '✓' : ''}</button>)}</div></fieldset>
    <div className="stack"><button className="btn" disabled={!name.trim()}>{joining ? '들어가기' : '방 만들기'}</button>
      <button type="button" className="btn ghost" onClick={() => setTarget(null)}>뒤로</button></div>
  </form>
}

function Lobby({ g, r }: { g: Game; r: LiveRoom }) {
  const host = r.hostId === r.you
  const ready = r.players.filter(p => p.online).length
  return <div className="page">
    <div className="top"><h1>대기실</h1><claude-share /></div>
    <p className="muted">친구들이 이 페이지를 열면 첫 화면에 <b>{r.players.find(p => p.id === r.hostId)?.name} 님의 방</b>이 보여요. 눌러서 들어오면 됩니다.</p>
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

function ImageSheet({ url, blob, onClose }: { url: string; blob: Blob; onClose: () => void }) {
  const [dl, setDl] = useState<Awaited<ReturnType<NonNullable<Window['claude']>['use']>>>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => { let on = true; void window.claude?.use('downloads').then(d => { if (on) setDl(() => d as never) }).catch(() => {}); return () => { on = false } }, [])
  const save = dl && 'save' in dl ? (dl as unknown as { save(f: { filename: string; data: Blob }): Promise<unknown> }) : null
  return <Modal onClose={onClose}>
    <img className="shot" src={url} alt="저장할 대화 이미지" />
    <p className="small muted">{msg || '이미지를 길게 누르거나 화면을 캡처해서 저장할 수 있어요.'}</p>
    {save && <button className="btn" onClick={() => save.save({ filename: 'reply.png', data: blob }).then(() => setMsg('저장했어요.'), () => setMsg('저장하지 않았어요. 화면을 캡처해도 돼요.'))}>저장</button>}
    <button className="btn ghost" onClick={onClose}>닫기</button></Modal>
}
