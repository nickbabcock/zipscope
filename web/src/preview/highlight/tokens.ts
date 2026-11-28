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
async function fenceLanguages(text: string): Promise<PlainLanguage[]> {
  const found = new Set<PlainLanguage>();
  const tree = (await loadMarkdown(new Map())).parse(text);
  tree.iterate({
    enter: (node) => {
      if (node.name === "HTMLBlock" || node.name === "HTMLTag") found.add("html");
      if (node.name !== "CodeInfo" || found.size >= FENCE_LANGUAGES) return;
      const id = fenceLanguage(text.slice(node.from, node.to));
      if (id !== undefined && id !== "markdown") found.add(id);
    },
  });
  return [...found];
}

async function parserOf(language: LanguageId, text: string): Promise<Parser> {
  if (language !== "markdown") return loadParser(language);
  const code = new Map<LanguageId, Parser>();
  for (const id of await fenceLanguages(text)) {
    // A code block whose parser does not load shows plain.
    const parser = await loadParser(id).catch(() => undefined);
    if (parser !== undefined) code.set(id, parser);
  }
  return loadMarkdown(code);
}

/**
 * The comments of a JSON text (JSON with comments: a line comment, or a
 * block comment to its end mark), as start and end pairs, and the text with
 * spaces in their place.
 * The JSON parser has no comments: it would read a commented key as a key.
 */
export function jsonComments(text: string): { text: string; comments: number[] } {
  const comments: number[] = [];
  let at = 0;
  while (at < text.length) {
    const code = text.charCodeAt(at);
    if (code === 0x22) {
      // A string: to the next quote that no backslash escapes, or the line end.
      at++;
      while (at < text.length) {
        const next = text.charCodeAt(at);
        if (next === 0x5c) at += 2;
        else if (next === 0x22 || next === 0x0a) break;
        else at++;
      }
      at++;
    } else if (code === 0x2f && text.charCodeAt(at + 1) === 0x2f) {
      const end = text.indexOf("\n", at);
      comments.push(at, end === -1 ? text.length : end);
      at = end === -1 ? text.length : end;
    } else if (code === 0x2f && text.charCodeAt(at + 1) === 0x2a) {
      const end = text.indexOf("*/", at + 2);
      comments.push(at, end === -1 ? text.length : end + 2);
      at = end === -1 ? text.length : end + 2;
    } else {
      at++;
    }
  }
  if (comments.length === 0) return { text, comments };
  let masked = "";
  let last = 0;
  for (let index = 0; index < comments.length; index += 2) {
    const [from, to] = [comments[index]!, comments[index + 1]!];
    masked += text.slice(last, from) + text.slice(from, to).replace(/[^\r\n]/g, " ");
    last = to;
  }
  return { text: masked + text.slice(last), comments };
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
  const { text: source, comments } =
    language === "json" ? jsonComments(prefix) : { text: prefix, comments: [] };
  let out = new Uint32Array(3 * 1024);
  let count = 0;
  let covered = prefix.length;
  const push = (from: number, to: number, id: number) => {
    if (count === most) {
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
    const tree = parser.parse(source);
    highlightTree(tree, highlighter, (from, to, classes) => {
      commentsBefore(from);
      // A token in a styled parent has the classes of both: the inner one,
      // at the end, wins.
      push(from, to, Number(classes.slice(classes.lastIndexOf(" ") + 1)));
    });
    commentsBefore(Infinity);
  } catch (error) {
    if (error !== FULL) return undefined;
  }
  return { tokens: out.slice(0, 3 * count), covered };
}
