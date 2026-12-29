/** rate: 답장을 하나씩 열어 다 같이 투표(3명 이상). reveal과 judge: 문자를 보낸 사람이 열고 하나를 뽑음(2명) */
export type Phase = 'lobby' | 'pick' | 'reply' | 'rate' | 'reveal' | 'judge' | 'result' | 'waiting' | 'final'
export interface InboxCard { id: string; from: string; text: string }
export interface ReplyCard { id: string; text: string }
export interface PlayerView {
  id: string; name: string; color: number; score: number
  online: boolean; away: boolean; spectator: boolean; submitted: boolean
}
/** 붐업이 하나라도 있고 붐따보다 적지 않으면 성공 */
export const passed = (t: { up: number; down: number }) => t.up > 0 && t.up >= t.down
/** 공개된 답장. votes는 투표가 끝난 답장에만, 작성자(author)는 결과 단계에만 있다. */
export interface ReplyView { id: string; text: string; mine: boolean; votes: { up: number; down: number } | null; author: string | null }
export interface Highlight { round: number; inbox: InboxCard; reply: string; author: string; at: number; votes: number; mine: boolean }
export interface RoomView {
  code: string; phase: Phase; hostId: string; you: string
  /** 2인 규칙으로 하는 중 */
  duo: boolean
  players: PlayerView[]
  round: number; totalRounds: number; senderId: string | null
  /** 남은 시간(ms). 제한이 없으면 null */
  remaining: number | null
  choices: InboxCard[]; inbox: InboxCard | null
  hand: ReplyCard[]; canSwap: boolean; mySubmissions: string[]
  replies: ReplyView[]; replyCount: number; myVote: boolean | null; voted: number; voters: number
  /** 라운드 결과. auto는 2인 규칙에서 시간이 지나 무작위로 뽑혔다는 뜻 */
  result: { at: number; auto: boolean } | null
  highlights: Highlight[]; bestDone: boolean; myBest: number | null
}
export type Action =
  | { type: 'start' } | { type: 'pick'; id: string } | { type: 'reply'; id: string } | { type: 'swap' }
  | { type: 'reveal' } | { type: 'judge'; id: string } | { type: 'vote'; id: string; up: boolean }
  | { type: 'best'; round: number } | { type: 'leave' }
export type JoinRequest = { code: string | null; name: string; color: number }
export type Ack = { ok: true; code?: string; token?: string } | { ok: false; error: string }
/** 두 명이면 2인 규칙(답장 2장 + 랜덤 답장 1장), PARTY_MIN명부터 원래 규칙으로 한다. */
export const MIN_PLAYERS = 2
export const PARTY_MIN = 3
export const MAX_PLAYERS = 8
export const NAME_MAX = 10
