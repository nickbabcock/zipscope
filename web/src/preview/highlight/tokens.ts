// Parses a text with its Lezer parser and gives its syntax tokens. The
// highlight worker runs this, as one parse is synchronous and can take a
// second on a large file. This file has no DOM code, so the unit tests use
// it too.
import type { Parser } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { fenceLanguage } from "./languages";
import type { LanguageId } from "./languages";
import { loadMarkdown, loadParser } from "./parsers";
import type { PlainLanguage } from "./parsers";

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

/** The most characters that the worker parses: the first ones, to the end
 *  of a line. The first read of an entry (1 MiB) always fits. */
export const SYNTAX_CHARS = 2 * 1024 * 1024;
/** The most tokens of one text. */
export const SYNTAX_TOKENS = 400_000;
/** The most languages of the code blocks of one Markdown text. */
const FENCE_LANGUAGES = 8;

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
 * The class of each tag. A tag takes the class of its nearest parent with
 * one: `t.bool` and `t.null` are literals, `t.heading1` is a heading, and a
 * variable name has no class. Operators and punctuation have none, so the
 * text stays quiet.
 */
const highlighter = tagHighlighter([
  { tag: t.comment, class: "0" },
  { tag: [t.keyword, t.heading], class: "1" },
  { tag: [t.string, t.regexp, t.url, t.monospace], class: "2" },
  { tag: [t.literal, t.null, t.atom, t.self], class: "3" },
  {
    tag: [t.typeName, t.propertyName, t.className, t.namespace, t.labelName, t.macroName],
    class: "4",
  },
  { tag: t.meta, class: "5" },
]);

/** The parsers that a Markdown text needs for its code blocks. */
function fenceLanguages(text: string): PlainLanguage[] {
  const found = new Set<PlainLanguage>();
  // The fence takes up to three spaces of indent, then 3 or more ` or ~.
  for (const match of text.matchAll(/^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\s`]+)/gm)) {
    const id = fenceLanguage(match[1]!);
    if (id !== undefined && id !== "markdown") found.add(id);
    if (found.size === FENCE_LANGUAGES) break;
  }
  // Markdown can have HTML.
  if (/<[a-z!]/i.test(text)) found.add("html");
  return [...found];
}

async function parserOf(language: LanguageId, text: string): Promise<Parser> {
  if (language !== "markdown") return loadParser(language);
  const code = new Map<LanguageId, Parser>();
  for (const id of fenceLanguages(text)) {
    // A code block whose parser does not load shows plain.
    const parser = await loadParser(id).catch(() => undefined);
    if (parser !== undefined) code.set(id, parser);
  }
  return loadMarkdown(code);
}

/** The first characters of a text, to the end of a line, up to `limit`.
 *  A text with no line feed there is cut at `limit`. */
export function syntaxPrefix(text: string, limit = SYNTAX_CHARS): string {
  if (text.length <= limit) return text;
  const end = text.lastIndexOf("\n", limit - 1);
  return text.slice(0, end === -1 ? limit : end + 1);
}

/** Thrown to stop `highlightTree` at the token limit. */
const FULL = Symbol("full");

/**
 * The tokens of `text`. Undefined when the parser cannot load or the parse
 * fails, for example when a deep nesting overflows the stack: then the text
 * shows plain.
 */
export async function syntaxTokens(
  text: string,
  language: LanguageId,
  limits: { chars?: number; tokens?: number } = {},
): Promise<SyntaxTokens | undefined> {
  const prefix = syntaxPrefix(text, limits.chars);
  const most = limits.tokens ?? SYNTAX_TOKENS;
  let parser: Parser;
  try {
    parser = await parserOf(language, prefix);
  } catch {
    return undefined;
  }
  let out = new Uint32Array(3 * 1024);
  let count = 0;
  let covered = prefix.length;
  try {
    const tree = parser.parse(prefix);
    highlightTree(tree, highlighter, (from, to, classes) => {
      if (count === most) {
        covered = from;
        throw FULL;
      }
      // A token in a styled parent has the classes of both: the inner one,
      // at the end, wins.
      const id = Number(classes.slice(classes.lastIndexOf(" ") + 1));
      if (3 * count === out.length) {
        const grown = new Uint32Array(out.length * 2);
        grown.set(out);
        out = grown;
      }
      out[3 * count] = from;
      out[3 * count + 1] = to;
      out[3 * count + 2] = id;
      count++;
    });
  } catch (error) {
    if (error !== FULL) return undefined;
  }
  return { tokens: out.slice(0, 3 * count), covered };
}
