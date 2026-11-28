// JSON with comments. The Lezer JSON parser has no comments: it would read
// a commented key as a key. So the comments of the JSON are found first, the
// parser reads the text with spaces in their place, and the comments become
// tokens of their own.
import type { Input } from "@lezer/common";
import { search } from "./syntax";

/**
 * The comments of a JSON text, as start and end pairs: `//` to the end of
 * the line (a line feed or a carriage return) and a block comment to its end
 * mark or the end of the text. Strings end at their quote or the line end.
 */
export function commentSpans(text: string): number[] {
  const spans: number[] = [];
  const lineEnd = (from: number) => {
    for (let at = from; at < text.length; at++) {
      const code = text.charCodeAt(at);
      if (code === 0x0a || code === 0x0d) return at;
    }
    return text.length;
  };
  let at = 0;
  while (at < text.length) {
    const code = text.charCodeAt(at);
    if (code === 0x22) {
      at++;
      while (at < text.length) {
        const next = text.charCodeAt(at);
        if (next === 0x5c) at += 2;
        else if (next === 0x22 || next === 0x0a || next === 0x0d) break;
        else at++;
      }
      at++;
    } else if (code === 0x2f && text.charCodeAt(at + 1) === 0x2f) {
      const end = lineEnd(at);
      spans.push(at, end);
      at = end;
    } else if (code === 0x2f && text.charCodeAt(at + 1) === 0x2a) {
      const close = text.indexOf("*/", at + 2);
      const end = close === -1 ? text.length : close + 2;
      spans.push(at, end);
      at = end;
    } else {
      at++;
    }
  }
  return spans;
}

/** A text with the characters of `spans` (sorted pairs) as spaces, but its
 *  line ends, so the offsets and the lines stay. */
class MaskedInput implements Input {
  readonly lineChunks = false;
  /** A window of masked text, for `chunk`: the parse asks for many
   *  chunks, and the masked text from each to the end would be n * n. */
  private window = "";
  private windowFrom = -1;

  constructor(
    private readonly text: string,
    private readonly spans: readonly number[],
  ) {}

  get length(): number {
    return this.text.length;
  }

  chunk(from: number): string {
    if (
      this.windowFrom < 0 ||
      from < this.windowFrom ||
      from >= this.windowFrom + this.window.length
    ) {
      this.windowFrom = from;
      this.window = this.read(from, Math.min(this.length, from + 65_536));
    }
    return this.window.slice(from - this.windowFrom);
  }

  read(from: number, to: number): string {
    const text = this.text.slice(from, to);
    // One pass from the first span that ends after `from`: the text between
    // the spans, and spaces in them.
    let out = "";
    let last = 0;
    const first = search(this.spans.length / 2, (index) => this.spans[2 * index + 1]! > from);
    for (let index = 2 * first; index < this.spans.length && this.spans[index]! < to; index += 2) {
      const start = Math.max(this.spans[index]!, from) - from;
      const end = Math.min(this.spans[index + 1]!, to) - from;
      out += text.slice(last, start) + text.slice(start, end).replace(/[^\r\n]/g, " ");
      last = end;
    }
    return last === 0 ? text : out + text.slice(last);
  }
}

/**
 * The comments of a JSON text, as start and end pairs, and the text for the
 * JSON parser: with spaces in their place. The JSON parser has no comments:
 * it would read a commented key as a key.
 */
export function maskComments(text: string): { input: Input | string; spans: number[] } {
  const spans = commentSpans(text);
  return { input: spans.length === 0 ? text : new MaskedInput(text, spans), spans };
}
