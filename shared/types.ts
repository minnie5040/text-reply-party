export type Phase = 'lobby' | 'pick' | 'reply' | 'reveal' | 'judge' | 'vote' | 'result' | 'waiting' | 'final'
export interface InboxCard { id: string; from: string; text: string }
export interface ReplyCard { id: string; text: string }
export interface PlayerView {
  id: string; name: string; color: number; score: number
  online: boolean; away: boolean; spectator: boolean; submitted: boolean
}
/** 공개된 답장. 작성자(author)는 결과 단계 전까지 보내지 않는다. */
export interface ReplyView { id: string; text: string; mine: boolean }
export interface Highlight { round: number; inbox: InboxCard; reply: string; author: string; at: number; votes: number; mine: boolean }
export interface RoomView {
  code: string; phase: Phase; hostId: string; you: string
  players: PlayerView[]
  round: number; totalRounds: number; judgeId: string | null
  /** 남은 시간(ms). 제한이 없으면 null */
  remaining: number | null
  choices: InboxCard[]; inbox: InboxCard | null
  hand: ReplyCard[]; canSwap: boolean; mySubmission: string | null
  replies: ReplyView[]; replyCount: number; myVote: string | null
  winner: { replyId: string; playerId: string; name: string; at: number; byVote: boolean } | null
  highlights: Highlight[]; bestDone: boolean; myBest: number | null
}
export type Action =
  | { type: 'start' } | { type: 'pick'; id: string } | { type: 'reply'; id: string } | { type: 'swap' }
  | { type: 'reveal' } | { type: 'judge'; id: string } | { type: 'vote'; id: string }
  | { type: 'best'; round: number } | { type: 'leave' }
export type JoinRequest = { code: string | null; name: string; color: number }
export type Ack = { ok: true; code?: string; token?: string } | { ok: false; error: string }
export const MIN_PLAYERS = 3
export const MAX_PLAYERS = 8
export const NAME_MAX = 10
