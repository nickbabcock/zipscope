// JSON with comments. The Lezer JSON parser has no comments: it would read
// a commented key as a key. This parser finds the comments in the parse
// ranges, gives the JSON parser the text with spaces in their place, and
// keeps the comments, so the tokens can have them.
import { Parser } from "@lezer/common";
import type { Input, PartialParse, TreeFragment } from "@lezer/common";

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

/** Replaces the characters of `spans` (sorted pairs in `input`) with
 *  spaces, but keeps line ends, so the offsets and the lines stay. */
class MaskedInput implements Input {
  readonly lineChunks = false;
  constructor(
    private readonly input: Input,
    private readonly spans: number[],
  ) {}

  get length(): number {
    return this.input.length;
  }

  chunk(from: number): string {
    return this.read(from, Math.min(this.length, from + 4096));
  }

  read(from: number, to: number): string {
    let text = this.input.read(from, to);
    // The first span that ends after `from`.
    let low = 0;
    let high = this.spans.length / 2;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.spans[2 * middle + 1]! > from) high = middle;
      else low = middle + 1;
    }
    for (let index = 2 * low; index < this.spans.length && this.spans[index]! < to; index += 2) {
      const start = Math.max(this.spans[index]!, from) - from;
      const end = Math.min(this.spans[index + 1]!, to) - from;
      text =
        text.slice(0, start) + text.slice(start, end).replace(/[^\r\n]/g, " ") + text.slice(end);
    }
    return text;
  }
}

/** The JSON parser with comments. Each parse adds its comments to `found`,
 *  as start and end pairs of the document, in the parse ranges only. */
export class JsoncParser extends Parser {
  constructor(
    private readonly json: Parser,
    private readonly found: number[],
  ) {
    super();
  }

  createParse(
    input: Input,
    fragments: readonly TreeFragment[],
    ranges: readonly { from: number; to: number }[],
  ): PartialParse {
    // The text of the ranges, one after the other, and where each starts.
    const starts: number[] = [];
    const size = (index: number) => ranges[index]!.to - ranges[index]!.from;
    let joined = "";
    for (const range of ranges) {
      starts.push(joined.length);
      joined += input.read(range.from, range.to);
    }
    const spans: number[] = [];
    const comments = commentSpans(joined);
    // The comments and the ranges are in order: the first range that a
    // comment can be in only moves forward.
    let range = 0;
    for (let index = 0; index < comments.length; index += 2) {
      const commentFrom = comments[index]!;
      const commentTo = comments[index + 1]!;
      while (range < ranges.length && starts[range]! + size(range) <= commentFrom) range++;
      // A comment can go over ranges (a block comment in a Markdown quote):
      // each piece in a range is a span of the document.
      for (let piece = range; piece < ranges.length && starts[piece]! < commentTo; piece++) {
        const base = starts[piece]!;
        const start = Math.max(commentFrom, base);
        const end = Math.min(commentTo, base + size(piece));
        if (start < end) {
          spans.push(ranges[piece]!.from + start - base, ranges[piece]!.from + end - base);
        }
      }
    }
    // One at a time: a spread of many comments would overflow the stack.
    for (const span of spans) this.found.push(span);
    const masked = spans.length === 0 ? input : new MaskedInput(input, spans);
    return this.json.startParse(masked, fragments, ranges);
  }
}
