interface Peer { peer: string; isMe: boolean; sameTab: boolean; kind: 'viewer' | 'agent'; presence: Readonly<Record<string, unknown>>
  /** 내 시계가 상대보다 얼마나 앞서는지(ms). 웹판에서만 잰다 */
  skew?: number }
interface ClaudeRoom {
  presence(patch: Record<string, unknown>): Promise<void>
  peers(): readonly Peer[]
  onPeers(fn: () => void, onError?: (e: { code: string }) => void): () => void
  connected(): boolean
  onConnection(fn: (c: boolean) => void, onError?: (e: { code: string }) => void): () => void
}
interface Window {
  claude?: { use(name: 'room'): Promise<ClaudeRoom | null>; use(name: 'downloads'): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> }
  /** 자동 테스트에서만 쓰는 시간 배율 */
  __scale?: number
  /** 자동 테스트에서만 쓰는 중계 서버 주소 */
  __brokers?: string[]
}
declare namespace React { namespace JSX { interface IntrinsicElements { 'claude-share': object } } }
