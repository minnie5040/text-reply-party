export function shuffle<T>(xs: T[], rng: () => number): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** 같은 방에서 아직 안 나온 카드를 먼저 주고, 다 떨어지면 버린 카드를 섞어 다시 쓴다. */
export class Deck<T> {
  private pile: T[]
  private rng: () => number
  constructor(cards: T[], rng: () => number, private used: T[] = [], out: Set<T> = new Set()) {
    this.rng = rng
    this.pile = shuffle(cards.filter(c => !used.includes(c) && !out.has(c)), rng)
  }
  get spent(): readonly T[] { return this.used }
  draw(n: number): T[] {
    const out: T[] = []
    while (out.length < n) {
      if (!this.pile.length) {
        if (!this.used.length) break
        this.pile = shuffle(this.used, this.rng)
        this.used = []
      }
      out.push(this.pile.pop()!)
    }
    return out
  }
  discard(cards: T[]) { this.used.push(...cards) }
}

/** 번호 목록을 짧은 글자로 줄인다 (번호 하나에 1비트). */
export function pack(ns: number[]): string {
  const out: number[] = []
  for (const n of ns) { const i = Math.floor(n / 5); while (out.length <= i) out.push(0); out[i] |= 1 << (n % 5) }
  return out.map(x => x.toString(32)).join('')
}
export function unpack(s: string): number[] {
  return [...s].flatMap((c, i) => [0, 1, 2, 3, 4].filter(b => parseInt(c, 32) & (1 << b)).map(b => i * 5 + b))
}
