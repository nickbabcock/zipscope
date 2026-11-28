// What the UI and the highlight worker share: the classes of the tokens,
// the limits, and the cut of a text to the part that gets colors. This
// file imports nothing, so the UI does not load a parser through it.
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
export const SYNTAX_CHARS = 2 * 1024 * 1024;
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
  /** With `minimal`, Markdown parses with no inline syntax: a retry after
   *  a parse that ran out of the time of the UI. */
  tokens(text: string, language: LanguageId, minimal?: boolean): Promise<SyntaxTokens | undefined>;
}

/**
 * The first characters of a text, up to `limit`. The cut does not go back
 * to a line end: then one more byte from "Load more" could take the colors
 * from a long line that had them. It never splits a surrogate pair.
 */
export function syntaxPrefix(text: string, limit = SYNTAX_CHARS): string {
  if (text.length <= limit) return text;
  const code = text.charCodeAt(limit - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
}
