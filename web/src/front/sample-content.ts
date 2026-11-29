// The seeded source of the demo archive: a random number generator, the
// words of the names, and the bytes of the binary files.

export const WORDS = (
  "archive build config default demo entry error event file folder index " +
  "layout load module option output panel parse path plugin read release " +
  "render request result schema search session size state store stream " +
  "string table theme tree update value view window worker write cache " +
  "client server token query filter format header label limit offset"
).split(" ");

/** A small seeded random number generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "search" gives "Search". */
export function pascal(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The plural of an English noun of `WORDS`. */
export function plural(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** The parts of a text generator and a binary generator, with one seed. */
export class Content {
  private readonly next: () => number;
  private readonly encoder = new TextEncoder();

  constructor(seed: number) {
    this.next = random(seed);
  }

  /** Fills `out` from `start` to `end` with random bytes, four bytes for
   *  each random number. */
  fill(out: Uint8Array, start: number, end: number): void {
    for (let i = start; i < end; i += 4) {
      const value = (this.next() * 4294967296) >>> 0;
      out[i] = value;
      if (i + 1 < end) out[i + 1] = value >>> 8;
      if (i + 2 < end) out[i + 2] = value >>> 16;
      if (i + 3 < end) out[i + 3] = value >>> 24;
    }
  }

  int(low: number, high: number): number {
    return low + Math.floor(this.next() * (high - low + 1));
  }

  /** True with the chance `p`. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(list: readonly T[]): T {
    return list[this.int(0, list.length - 1)]!;
  }

  /** `count` different items of the list, in a random order. */
  some<T>(list: readonly T[], count: number): T[] {
    const out = new Set<T>();
    while (out.size < Math.min(count, list.length)) out.add(this.pick(list));
    return [...out];
  }

  word(): string {
    return this.pick(WORDS);
  }

  hex(length: number): string {
    let text = "";
    for (let i = 0; i < length; i++) text += this.int(0, 15).toString(16);
    return text;
  }

  encode(text: string): Uint8Array {
    return this.encoder.encode(text);
  }

  /** Bytes that compress a little: random bytes with runs of zeros and
   *  repeated words, as in machine code. */
  binary(bytes: number, noise = 0.6): Uint8Array {
    const out = new Uint8Array(bytes);
    let i = 0;
    while (i < bytes) {
      const run = this.int(16, 256);
      const end = Math.min(bytes, i + run);
      if (this.next() < noise) {
        this.fill(out, i, end);
        i = end;
      } else if (this.next() < 0.5) {
        i = end;
      } else {
        const word = this.encode(`${this.word()}_${this.word()}::${this.word()}`);
        for (let k = 0; i < end; i++, k++) out[i] = word[k % word.length]!;
      }
    }
    return out;
  }

  /** Bytes that do not compress, as in PNG or WOFF2 files. */
  noise(bytes: number): Uint8Array {
    const out = new Uint8Array(bytes);
    this.fill(out, 0, bytes);
    return out;
  }
}
