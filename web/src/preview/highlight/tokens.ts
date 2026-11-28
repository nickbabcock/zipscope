// Parses a text with its Lezer parser and gives its syntax tokens. The
// highlight worker runs this, as one parse is synchronous and can take a
// second on a large file. This file has no DOM code, so the unit tests use
// it too.
//
// Markdown parses alone, then each code block (and each part of HTML)
// parses on its own ranges, and gets its colors on its own tree. A tree
// mounted in the Markdown tree would do the same work, but the colors of a
// mounted tree revisit it for each of its ranges (each line of a quote):
// time in n * n in @lezer/highlight.
import type { Parser, SyntaxNode, Tree } from "@lezer/common";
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

/** How long the parse, and then the colors, of a text can take in the
 *  worker, each. The text after the point that they reached shows plain. */
export const SYNTAX_MS = 2000;

/** Thrown to stop at the token limit or the deadline, at `at`. */
class Stop {
  constructor(readonly at: number) {}
}

/** The tokens as they come, three numbers for each, up to `most`. */
class TokenList {
  out = new Uint32Array(3 * 1024);
  count = 0;
  deadline = 0;
  constructor(private readonly most: number) {}

  push(from: number, to: number, id: number): void {
    if (from >= to) return;
    // The first 256 tokens always come: the time is checked after each 256.
    const late = this.count > 0 && (this.count & 255) === 0 && performance.now() > this.deadline;
    if (this.count === this.most || late) throw new Stop(from);
    if (3 * this.count === this.out.length) {
      const grown = new Uint32Array(this.out.length * 2);
      grown.set(this.out);
      this.out = grown;
    }
    this.out[3 * this.count] = from;
    this.out[3 * this.count + 1] = to;
    this.out[3 * this.count + 2] = id;
    this.count++;
  }

  /** The tokens that start before `end`, in order of their starts. */
  sorted(end: number): Uint32Array {
    const order = Array.from({ length: this.count }, (_, index) => index).filter(
      (index) => this.out[3 * index]! < end,
    );
    order.sort((a, b) => this.out[3 * a]! - this.out[3 * b]!);
    const result = new Uint32Array(3 * order.length);
    order.forEach((index, at) => result.set(this.out.subarray(3 * index, 3 * index + 3), 3 * at));
    return result;
  }
}

/** Parses until the deadline: then the parse stops where it is, and the
 *  tree ends there. */
function parseUntil(
  parser: Parser,
  text: string,
  ranges: readonly { from: number; to: number }[] | undefined,
  deadline: number,
): Tree {
  const parse = parser.startParse(text, [], ranges);
  let tree = parse.advance();
  while (tree === null) {
    if (parse.stoppedAt === null && performance.now() > deadline) parse.stopAt(parse.parsedPos);
    tree = parse.advance();
  }
  return tree;
}

type Span = { from: number; to: number };

/**
 * Adds the tokens of `tree` to `tokens`: those in `inside` (sorted spans),
 * else those out of `outside` (sorted spans), else all. The positions of
 * the tree start at `base`.
 */
function colors(
  tree: Tree,
  base: number,
  tokens: TokenList,
  clip: { inside?: readonly Span[]; outside?: readonly Span[] } = {},
): void {
  let at = 0;
  highlightTree(tree, highlighter, (start, end, classes) => {
    // A token in a styled parent has the classes of both: the inner one,
    // at the end, wins.
    const id = Number(classes.slice(classes.lastIndexOf(" ") + 1));
    let from = start + base;
    const to = end + base;
    if (clip.inside !== undefined) {
      const spans = clip.inside;
      while (at < spans.length && spans[at]!.to <= from) at++;
      for (let span = at; span < spans.length && spans[span]!.from < to; span++) {
        tokens.push(Math.max(from, spans[span]!.from), Math.min(to, spans[span]!.to), id);
      }
    } else if (clip.outside !== undefined) {
      const holes = clip.outside;
      while (at < holes.length && holes[at]!.to <= from) at++;
      for (let hole = at; hole < holes.length && holes[hole]!.from < to; hole++) {
        tokens.push(from, Math.min(to, holes[hole]!.from), id);
        from = Math.max(from, holes[hole]!.to);
      }
      tokens.push(from, to, id);
    } else {
      tokens.push(from, to, id);
    }
  });
}

/** Adds the comments that a JSON parser found, and empties the list. */
function addComments(comments: number[], tokens: TokenList): void {
  for (let index = 0; index < comments.length; index += 2) {
    tokens.push(comments[index]!, comments[index + 1]!, 0);
  }
  comments.length = 0;
}

/** The parser of a language that is not Markdown. The JSON parser adds
 *  the comments that it finds to `comments`. */
async function plainParser(id: PlainLanguage, comments: number[]): Promise<Parser> {
  const parser = await loadParser(id);
  return id === "json" ? new JsoncParser(parser, comments) : parser;
}

/** A part of a Markdown text in another language: the code of a fenced
 *  block, or HTML. */
interface Block {
  id: PlainLanguage;
  ranges: Span[];
}

/** The text of a node apart from its children (the quote marks of HTML in a
 *  quote), as the parser of the HTML of Markdown reads it. */
function leftOver(node: SyntaxNode): Span[] {
  const ranges: Span[] = [];
  let pos = node.from;
  for (let child = node.firstChild; ; child = child.nextSibling) {
    const next = child === null ? node.to : child.from;
    if (next > pos) ranges.push({ from: pos, to: next });
    if (child === null) break;
    pos = child.to;
  }
  return ranges;
}

/** The parts of a Markdown tree in other languages, in order. A fenced
 *  block gets its language from its info string, for at most
 *  `FENCE_LANGUAGES` languages; HTML does not count. */
function blocksOf(tree: Tree, text: string): Block[] {
  const blocks: Block[] = [];
  const fences = new Set<PlainLanguage>();
  tree.iterate({
    enter: (ref) => {
      if (ref.name === "HTMLBlock" || ref.name === "HTMLTag") {
        blocks.push({ id: "html", ranges: leftOver(ref.node) });
        return false;
      }
      if (ref.name !== "FencedCode") return undefined;
      const node = ref.node;
      const info = node.getChild("CodeInfo");
      const id = info === null ? undefined : fenceLanguage(text.slice(info.from, info.to));
      if (id === undefined || id === "markdown") return false;
      if (!fences.has(id)) {
        if (fences.size === FENCE_LANGUAGES) return false;
        fences.add(id);
      }
      const ranges: Span[] = [];
      for (const code of node.getChildren("CodeText"))
        ranges.push({ from: code.from, to: code.to });
      if (ranges.length > 0) blocks.push({ id, ranges });
      return false;
    },
  });
  return blocks;
}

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
  const ms = limits.ms ?? SYNTAX_MS;
  const tokens = new TokenList(limits.tokens ?? SYNTAX_TOKENS);
  /** The comments of JSON, which the JSON parser has no tokens for. */
  const comments: number[] = [];
  let parser: Parser;
  try {
    parser = language === "markdown" ? await loadMarkdown() : await plainParser(language, comments);
  } catch {
    return undefined;
  }
  let covered = prefix.length;
  try {
    // The parse, then the colors, have `ms` each. The time starts when the
    // parser has loaded.
    const tree = parseUntil(parser, prefix, undefined, performance.now() + ms);
    covered = Math.min(covered, tree.length);
    if (language !== "markdown") {
      tokens.deadline = performance.now() + ms;
      colors(tree, 0, tokens);
      addComments(comments, tokens);
    } else {
      const blocks = blocksOf(tree, prefix);
      // A parser that does not load leaves its part plain.
      const parsers = new Map<PlainLanguage, Parser | undefined>();
      for (const { id } of blocks) {
        if (!parsers.has(id))
          parsers.set(id, await plainParser(id, comments).catch(() => undefined));
      }
      const parts = blocks.filter((block) => parsers.get(block.id) !== undefined);
      tokens.deadline = performance.now() + ms;
      // The Markdown tokens, but in the parts: there the code has its own.
      colors(tree, 0, tokens, { outside: parts.flatMap((part) => part.ranges) });
      for (const part of parts) {
        if (part.ranges[0]!.from >= covered) break;
        const inner = parseUntil(parsers.get(part.id)!, prefix, part.ranges, tokens.deadline);
        colors(inner, part.ranges[0]!.from, tokens, { inside: part.ranges });
        addComments(comments, tokens);
        // A part that the deadline cut ends the colors there.
        if (inner.length < part.ranges.at(-1)!.to - part.ranges[0]!.from) {
          covered = Math.min(covered, part.ranges[0]!.from + inner.length);
          break;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) return undefined;
    covered = Math.min(covered, error.at);
  }
  return { tokens: tokens.sorted(covered), covered };
}
