// Parses a text with its Lezer parser and gives its syntax tokens. The
// highlight worker runs this, as one parse is synchronous and can take a
// second on a large file. This file has no DOM code, so the unit tests use
// it too.
import type { Parser } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { fenceLanguage } from "./languages";
import type { LanguageId } from "./languages";
import { JsoncParser } from "./jsonc";
import { loadMarkdown, loadParser } from "./parsers";
import type { PlainLanguage } from "./parsers";
import { SYNTAX_TOKENS, syntaxPrefix } from "./syntax";
import type { SyntaxTokens } from "./syntax";

/** The most languages of the code blocks of one Markdown text. */
const FENCE_LANGUAGES = 8;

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

/**
 * The parsers that a Markdown text needs for its code blocks, from the
 * info strings of the blocks that a first parse finds. A line that only
 * looks like a fence (in a code block, or after a quote mark that the
 * parser reads as part of the fence) thus loads nothing. At most
 * `FENCE_LANGUAGES`, in the order of the blocks.
 */
async function fenceLanguages(text: string): Promise<{ fences: PlainLanguage[]; html: boolean }> {
  const fences = new Set<PlainLanguage>();
  let html = false;
  const tree = (await loadMarkdown(new Map())).parse(text);
  tree.iterate({
    enter: (node) => {
      if (node.name === "HTMLBlock" || node.name === "HTMLTag") html = true;
      if (node.name !== "CodeInfo" || fences.size >= FENCE_LANGUAGES) return;
      const id = fenceLanguage(text.slice(node.from, node.to));
      if (id !== undefined && id !== "markdown") fences.add(id);
    },
  });
  return { fences: [...fences], html };
}

/** The parser of a language. The JSON parser (also in a Markdown code
 *  block) adds the comments that it finds to `comments`. */
async function parserOf(language: LanguageId, text: string, comments: number[]): Promise<Parser> {
  const withComments = (id: PlainLanguage, parser: Parser) =>
    id === "json" ? new JsoncParser(parser, comments) : parser;
  if (language !== "markdown") return withComments(language, await loadParser(language));
  const { fences, html } = await fenceLanguages(text);
  // A parser that does not load leaves its code plain.
  const load = (id: PlainLanguage) => loadParser(id).catch(() => undefined);
  const code = new Map<LanguageId, Parser>();
  for (const id of fences) {
    const parser = await load(id);
    if (parser !== undefined) code.set(id, withComments(id, parser));
  }
  // The HTML of the text, apart from the code blocks: it does not take the
  // place of a code block language.
  return loadMarkdown(code, html ? await load("html") : undefined);
}

/** How long the parse, and then the colors, of a text can take in the
 *  worker, each. The text after the point that they reached shows plain.
 *  Some texts take time in n * n: the colors of a code block in a Markdown
 *  quote revisit its tree for each of its lines. */
export const SYNTAX_MS = 2000;

/** Thrown to stop `highlightTree` at the token limit or the deadline. */
const FULL = Symbol("full");

/**
 * The tokens of `text`. Undefined when the parser cannot load or the parse
 * fails, for example when a deep nesting overflows the stack: then the text
 * shows plain.
 */
export async function syntaxTokens(
  text: string,
  language: LanguageId,
  limits: { chars?: number; tokens?: number; ms?: number } = {},
): Promise<SyntaxTokens | undefined> {
  const prefix = syntaxPrefix(text, limits.chars);
  const most = limits.tokens ?? SYNTAX_TOKENS;
  /** The comments of JSON, which the JSON parser has no tokens for. */
  const comments: number[] = [];
  let parser: Parser;
  try {
    parser = await parserOf(language, prefix, comments);
  } catch {
    return undefined;
  }
  // The parse and then the colors have this much time each. The time
  // starts when the parsers have loaded.
  const ms = limits.ms ?? SYNTAX_MS;
  let deadline = performance.now() + ms;
  let out = new Uint32Array(3 * 1024);
  let count = 0;
  let covered = prefix.length;
  const push = (from: number, to: number, id: number) => {
    // The first 256 tokens always come: the time is checked after each 256.
    if (count === most || (count > 0 && (count & 255) === 0 && performance.now() > deadline)) {
      covered = from;
      throw FULL;
    }
    if (3 * count === out.length) {
      const grown = new Uint32Array(out.length * 2);
      grown.set(out);
      out = grown;
    }
    out[3 * count] = from;
    out[3 * count + 1] = to;
    out[3 * count + 2] = id;
    count++;
  };
  /** The next comment of a JSON text, in order with the other tokens. */
  let comment = 0;
  const commentsBefore = (offset: number) => {
    for (; comment < comments.length && comments[comment]! < offset; comment += 2) {
      push(comments[comment]!, comments[comment + 1]!, 0);
    }
  };
  try {
    // The parse stops at the deadline: the text after it shows plain.
    const parse = parser.startParse(prefix);
    let tree = parse.advance();
    while (tree === null) {
      if (parse.stoppedAt === null && performance.now() > deadline) parse.stopAt(parse.parsedPos);
      tree = parse.advance();
    }
    covered = Math.min(covered, tree.length);
    deadline = performance.now() + ms;
    // The code blocks of Markdown parse in any order.
    const pairs = Array.from({ length: comments.length / 2 }, (_, index) => [
      comments[2 * index]!,
      comments[2 * index + 1]!,
    ]).sort((a, b) => a[0]! - b[0]!);
    pairs.forEach(([start, end], index) => {
      comments[2 * index] = start!;
      comments[2 * index + 1] = end!;
    });
    highlightTree(tree, highlighter, (from, to, classes) => {
      commentsBefore(from);
      // A token in a styled parent has the classes of both: the inner one,
      // at the end, wins.
      push(from, to, Number(classes.slice(classes.lastIndexOf(" ") + 1)));
    });
    commentsBefore(covered);
  } catch (error) {
    if (error !== FULL) return undefined;
  }
  return { tokens: out.slice(0, 3 * count), covered };
}
