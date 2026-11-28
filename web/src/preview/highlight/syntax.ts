// What the UI and the highlight worker share: the classes of the tokens,
// the limits, the cut of a text to the part that gets colors, and two small
// helpers. This file imports only types, so the UI does not load a parser
// through it.
import type { LanguageId } from "./languages";

/** The classes of the tokens, in the order of their ids. The preview
 *  paints each with `::highlight(<name>)`. */
export const SYNTAX_CLASSES = [
  "zs-comment",
  "zs-keyword",
  "zs-string",
  "zs-literal",
  "zs-name",
  "zs-meta",
] as const;

/** The most characters that get colors: the first ones. The first read of
 *  an entry (1 MiB) always fits. */
const SYNTAX_CHARS = 2 * 1024 * 1024;
/** The most tokens of one text. */
export const SYNTAX_TOKENS = 400_000;
/** The tokens of a text. */
export interface SyntaxTokens {
  /** Three numbers for each token, in order: its start, its end (UTF-16
   *  offsets in the text) and the index of its class. */
  tokens: Uint32Array;
  /** The characters that the tokens cover. The text after them shows
   *  plain. */
  covered: number;
}

/** The API of the highlight worker. */
export interface HighlightWorkerApi {
  tokens(text: string, language: LanguageId): Promise<SyntaxTokens | undefined>;
}

/**
 * The first characters of a text, up to `limit`. The cut does not go back
 * to a line end: then one more byte from "Load more" could take the colors
 * from a long line that had them. It never splits a surrogate pair.
 */
export function syntaxPrefix(text: string, limit = SYNTAX_CHARS): string {
  return text.length <= limit ? text : text.slice(0, cutAt(text, limit));
}

/** The end of a cut of `text` at `at`, or before it when that would split
 *  a surrogate pair. */
export function cutAt(text: string, at: number): number {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
}

/** The first index in `0..count` for which `after` is true. `after` is
 *  false and then true. */
export function search(count: number, after: (index: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (after(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}
