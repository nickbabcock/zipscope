// Parses a text with its Lezer parser and gives its syntax tokens. The
// highlight worker runs this, as one parse is synchronous and can take a
// second on a large file. This file has no DOM code, so the unit tests use
// it too.
//
// Markdown parses alone, then each code block (and each part of HTML)
// parses as the text of its ranges joined, and gets its colors on its own
// tree. A tree mounted in the Markdown tree would do the same work, but the
// colors of a mounted tree revisit it for each of its ranges (each line of
// a quote): time in n * n in @lezer/highlight. A parse on the ranges reads
// the same text, but @lezer/lr walks the ranges from the first at each
// read of its input: time in n * n too.
import type { Input, Parser, PartialParse, SyntaxNode, Tree } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { fenceLanguage } from "./languages";
import type { LanguageId } from "./languages";
import { maskComments } from "./jsonc";
import { markdownChunks } from "./markdown-chunks";
import { loadMarkdown, loadParser } from "./parsers";
import type { PlainLanguage } from "./parsers";
import { search, SYNTAX_TOKENS, syntaxPrefix } from "./syntax";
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
const SYNTAX_MS = 2000;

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

  /** The tokens that start before `end`, cut there, in text order. They
   *  come in text order but for the quote marks between the lines of a
   *  part of Markdown, which come after the tokens of the part. */
  upTo(end: number): Uint32Array {
    let sorted = true;
    for (let at = 3; at < 3 * this.count && sorted; at += 3)
      sorted = this.out[at - 3]! <= this.out[at]!;
    let result: Uint32Array;
    if (sorted) {
      result = this.out.slice(0, 3 * search(this.count, (index) => this.out[3 * index]! >= end));
    } else {
      const order = Array.from({ length: this.count }, (_, index) => index)
        .filter((index) => this.out[3 * index]! < end)
        .sort((a, b) => this.out[3 * a]! - this.out[3 * b]!);
      result = new Uint32Array(3 * order.length);
      order.forEach((index, at) => result.set(this.out.subarray(3 * index, 3 * index + 3), 3 * at));
    }
    for (let at = 1; at < result.length; at += 3) result[at] = Math.min(result[at]!, end);
    return result;
  }
}

/** How often a parse checks the time and where it is: each 64 steps, and
 *  at most each 20 ms. Each check of a mixed parse walks its nested
 *  parses. */
const CHECK_STEPS = 63;
const CHECK_MS = 20;

/** The fields of a mixed parse of @lezer/common 1.5.7 that `progress`
 *  reads: the parse of its outer grammar while it runs, then its nested
 *  parses, of which the first `innerDone` have ended. */
type MixedParse = {
  baseParse?: PartialParse | null;
  inner?: readonly { from: number; parse: PartialParse }[];
  innerDone?: number;
};

/**
 * Where a parse is, past `start`, or undefined when it does not say. A
 * mixed parse (HTML with its scripts) says 0 while the parse of its outer
 * grammar runs: then that parse says. After it, the mixed parse is at its
 * first nested parse that runs, which can be a mixed parse too (the HTML
 * of PHP): a nested parse that does not say is at its start.
 */
function progress(parse: PartialParse, start: number): number | undefined {
  const mixed = parse as MixedParse;
  if (mixed.baseParse)
    return mixed.baseParse.parsedPos > start ? mixed.baseParse.parsedPos : undefined;
  if (
    mixed.inner !== undefined &&
    mixed.innerDone !== undefined &&
    mixed.innerDone < mixed.inner.length
  ) {
    let at = Infinity;
    for (let index = mixed.innerDone; index < mixed.inner.length; index++) {
      const inner = mixed.inner[index]!;
      at = Math.min(at, progress(inner.parse, inner.from) ?? inner.from);
    }
    return at > start ? at : undefined;
  }
  return parse.parsedPos > start ? parse.parsedPos : undefined;
}

/**
 * Parses until the deadline: then the parse stops where it is. A nested
 * parse can start before the stop (a script that the outer parse read past
 * before the deadline): the stop moves back to it. When the parse does not
 * say where it is, the stop is at the furthest point that it said. Returns
 * the tree and, when the parse stopped, the position where it did: a
 * nested parse can stop before the end of the tree of the parse around it,
 * so the tree length does not say it.
 */
function parseUntil(
  parser: Parser,
  input: Input | string,
  deadline: number,
): { tree: Tree; stopped: number | undefined } {
  const parse = parser.startParse(input);
  let stopped: number | undefined;
  let furthest = 0;
  let check = 0;
  for (let steps = 0; ; steps++) {
    const tree = parse.advance();
    if (tree !== null) return { tree, stopped };
    if ((steps & CHECK_STEPS) !== 0) continue;
    const now = performance.now();
    if (now < check) continue;
    check = now + CHECK_MS;
    const at = progress(parse, 0);
    if (at !== undefined && stopped === undefined) furthest = Math.max(furthest, at);
    if (now <= deadline) continue;
    // A stop can only move back.
    const stop = at ?? furthest;
    if (stopped === undefined || stop < stopped) {
      stopped = stop;
      parse.stopAt(stop);
    }
  }
}

/** A time limit that a job spends in steps. */
class Budget {
  constructor(private left: number) {}

  /** The deadline of a step that starts now. */
  deadline(): number {
    return performance.now() + this.left;
  }

  /** Runs a step and takes its time. */
  spend<T>(step: () => T): T {
    const started = performance.now();
    try {
      return step();
    } finally {
      this.left -= performance.now() - started;
    }
  }
}

type Span = { from: number; to: number };

/** The text of `ranges` (sorted spans) of a text, joined, and the places
 *  in the text of its spans. */
class Joined {
  readonly text: string;
  /** Where each range ends in the joined text. */
  private readonly ends: number[] = [];

  constructor(
    source: string,
    private readonly ranges: readonly Span[],
  ) {
    let end = 0;
    for (const range of ranges) this.ends.push((end += range.to - range.from));
    this.text = ranges.map((range) => source.slice(range.from, range.to)).join("");
  }

  /** Calls `each` with the pieces of the text that `from` to `to` of the
   *  joined text is in, in order. */
  pieces(from: number, to: number, each: (from: number, to: number) => void): void {
    const first = search(this.ends.length, (index) => this.ends[index]! > from);
    for (let index = first; index < this.ranges.length; index++) {
      const start = index === 0 ? 0 : this.ends[index - 1]!;
      if (start >= to) break;
      const base = this.ranges[index]!.from - start;
      const end = Math.min(to, this.ends[index]!);
      if (Math.max(from, start) < end) each(base + Math.max(from, start), base + end);
    }
  }

  /** The place in the text of `at` of the joined text: at a joint, the end
   *  of the range before it. */
  place(at: number): number {
    const index = Math.min(
      search(this.ends.length, (each) => this.ends[each]! >= at),
      this.ranges.length - 1,
    );
    return this.ranges[index]!.to - (this.ends[index]! - at);
  }
}

/**
 * Adds the tokens of `tree` from `from` (0 by default) to `tokens`, in
 * order: in the text of `joined`, or else (at `base` in the text) those out
 * of `outside` (sorted spans, none by default). `before` runs before each
 * token with its start, to add the tokens of other trees in their place.
 */
function colors(
  tree: Tree,
  base: number,
  tokens: TokenList,
  clip: { joined?: Joined; outside?: readonly Span[]; from?: number },
  before: (from: number) => void,
): void {
  let at = 0;
  const put = (start: number, end: number, classes: string) => {
    // A token in a styled parent has the classes of both: the inner one,
    // at the end, wins. Each class is one digit.
    const id = classes.charCodeAt(classes.length - 1) - 48;
    if (clip.joined !== undefined) {
      let first = true;
      clip.joined.pieces(start, end, (from, to) => {
        if (first) before(from);
        first = false;
        tokens.push(from, to, id);
      });
      return;
    }
    let from = start + base;
    const to = end + base;
    before(from);
    const holes = clip.outside ?? [];
    while (at < holes.length && holes[at]!.to <= from) at++;
    for (let hole = at; hole < holes.length && holes[hole]!.from < to; hole++) {
      tokens.push(from, Math.min(to, holes[hole]!.from), id);
      // The tokens of the part come before the rest of this token.
      before(holes[hole]!.to);
      from = Math.max(from, holes[hole]!.to);
    }
    tokens.push(from, to, id);
  };
  highlightTree(tree, highlighter, put, clip.from);
}

/** Adds the comments of a JSON parse (sorted start and end pairs) before
 *  each position that it gets, in order. */
function commentsIn(spans: readonly number[], tokens: TokenList): (until: number) => void {
  let index = 0;
  return (until) => {
    for (; index < spans.length && spans[index]! < until; index += 2) {
      tokens.push(spans[index]!, spans[index + 1]!, 0);
    }
  };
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
 *  `FENCE_LANGUAGES` languages (in `fences`, over all the chunks of a
 *  text); HTML (also an HTML comment block, with the markup after it on its
 *  line) does not count. */
function blocksOf(tree: Tree, text: string, fences: Set<PlainLanguage>): Block[] {
  const blocks: Block[] = [];
  tree.iterate({
    enter: (ref) => {
      if (ref.name === "HTMLBlock" || ref.name === "HTMLTag" || ref.name === "CommentBlock") {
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
  limits: {
    chars?: number;
    tokens?: number;
    /** The time of the parse, and of the colors with `colorMs` unset. */
    ms?: number;
    colorMs?: number;
  } = {},
): Promise<SyntaxTokens | undefined> {
  const prefix = syntaxPrefix(text, limits.chars);
  const ms = limits.ms ?? SYNTAX_MS;
  const tokens = new TokenList(limits.tokens ?? SYNTAX_TOKENS);
  let parser: Parser;
  try {
    parser = await (language === "markdown" ? loadMarkdown("full") : loadParser(language));
  } catch {
    return undefined;
  }
  // The parse, and the colors (with the parse of the parts of Markdown),
  // each have their own time. It starts when the parser has loaded.
  const parseTime = new Budget(ms);
  const colorTime = new Budget(limits.colorMs ?? ms);
  let covered = prefix.length;
  /** Where the tokens that a stop leaves out can start before the stop. */
  let gap = Infinity;
  try {
    if (language !== "markdown") {
      // JSON can have comments: see `jsonc.ts`.
      const { input, spans } =
        language === "json" ? maskComments(prefix) : { input: prefix, spans: [] };
      const { tree, stopped } = parseTime.spend(() =>
        parseUntil(parser, input, parseTime.deadline()),
      );
      covered = Math.min(covered, tree.length, stopped ?? Infinity);
      tokens.deadline = colorTime.deadline();
      const before = commentsIn(spans, tokens);
      colors(tree, 0, tokens, {}, before);
      before(covered);
    } else {
      // A parser that does not load leaves its part plain. Each loads when a
      // chunk first has its language, with the others of the chunk.
      const parsers = new Map<PlainLanguage, Promise<Parser | undefined>>();
      const fences = new Set<PlainLanguage>();
      // The structure of a window. One that the deadline stops is shorter:
      // then the parse of its chunk stops too, and the colors end there.
      const [blocks, outline] = await Promise.all([
        loadMarkdown("blocks"),
        loadMarkdown("outline"),
      ]);
      const window = (source: string, long: boolean) =>
        parseTime.spend(
          () => parseUntil(long ? outline : blocks, source, parseTime.deadline()).tree,
        );
      for (const [from, to, context] of markdownChunks(prefix, window)) {
        // A chunk parses after its context, whose tokens are left out.
        const chunk = context + prefix.slice(from, to);
        const base = from - context.length;
        const { tree, stopped } = parseTime.spend(() =>
          parseUntil(parser, chunk, parseTime.deadline()),
        );
        const end = Math.max(from, base + Math.min(tree.length, stopped ?? Infinity));
        if (end < to) covered = Math.min(covered, end);
        const found = blocksOf(tree, chunk, fences);
        for (const { id } of found) {
          if (!parsers.has(id))
            parsers.set(
              id,
              loadParser(id).catch(() => undefined),
            );
        }
        const loaded = await Promise.all(found.map(({ id }) => parsers.get(id)!));
        const parts: { id: PlainLanguage; ranges: Span[]; parser: Parser }[] = [];
        found.forEach((block, index) => {
          const ranges = block.ranges.map((range) => ({
            from: range.from + base,
            to: range.to + base,
          }));
          if (loaded[index] !== undefined)
            parts.push({ id: block.id, ranges, parser: loaded[index] });
        });
        /** Parses and adds the parts that start before `until`. */
        let next = 0;
        const partsBefore = (until: number) => {
          while (next < parts.length && parts[next]!.ranges[0]!.from < until) {
            const part = parts[next++]!;
            const partFrom = part.ranges[0]!.from;
            const partTo = part.ranges.at(-1)!.to;
            if (partFrom >= covered) throw new Stop(covered);
            const joined = new Joined(prefix, part.ranges);
            const masked =
              part.id === "json" ? maskComments(joined.text) : { input: joined.text, spans: [] };
            const inner = parseUntil(part.parser, masked.input, tokens.deadline);
            // A part that the deadline cut ends the colors there.
            const partEnd = joined.place(
              Math.min(inner.stopped ?? Infinity, inner.tree.length, joined.text.length),
            );
            const spans: number[] = [];
            for (let index = 0; index < masked.spans.length; index += 2) {
              joined.pieces(masked.spans[index]!, masked.spans[index + 1]!, (start, end) =>
                spans.push(start, end),
              );
            }
            if (partEnd < partTo) covered = Math.min(covered, partEnd);
            // The quote marks between the lines of the part come after its
            // tokens: a stop in the part leaves them out from the end of its
            // first line on.
            gap = part.ranges.length > 1 ? part.ranges[0]!.to : Infinity;
            const before = commentsIn(spans, tokens);
            colors(inner.tree, 0, tokens, { joined }, before);
            before(partEnd);
            if (partEnd < partTo) throw new Stop(partEnd);
            gap = Infinity;
          }
        };
        tokens.deadline = colorTime.deadline();
        colorTime.spend(() => {
          // The Markdown tokens, but in the parts: there the code has its own.
          const holes = parts.flatMap((part) => part.ranges);
          colors(tree, base, tokens, { outside: holes, from: context.length }, partsBefore);
          partsBefore(end);
        });
        if (end < to) throw new Stop(end);
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) return undefined;
    covered = Math.min(covered, error.at, gap);
  }
  return { tokens: tokens.upTo(covered), covered };
}
