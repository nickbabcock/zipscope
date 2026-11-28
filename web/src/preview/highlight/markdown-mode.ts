// The Markdown parsers, and the chunks that a Markdown text parses in.
//
// One step of the Markdown parse handles a whole block, and some blocks
// take time in n * n in their size: the links of a paragraph with many
// brackets, emphasis marks with no match, a reference title with no end
// (a paragraph of 64 000 `[a]` takes minutes). The time limit cannot stop
// a step, so a text parses in chunks of at most `CHUNK_MOST`, and the time
// limit is checked between them.
//
// The parser itself finds where a chunk ends: it parses a window of
// `CHUNK_MOST` from the start of the chunk, and the chunk ends where the
// last block of the window starts, which the next window parses again
// from its start. A window of one block: fenced code, indented code and
// raw HTML (whose parse is linear), also as the last block of quotes and
// list items, end where the rules of Markdown end them, so they are not
// cut; a list or a quote ends before its last item; any other block is
// cut at a line, which can change the colors there.
import type { SyntaxNode, Tree } from "@lezer/common";

/** The Markdown parsers: all, or without any inline syntax (a retry, after
 *  a parse that ran out of the time of the UI). */
export type MarkdownMode = "full" | "minimal";

/** The most characters of a chunk, but for one block of code or raw HTML,
 *  and of a window. */
export const CHUNK_MOST = 16_384;

/** The blocks whose parse is linear: not cut. */
const LINEAR = new Set([
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "CommentBlock",
  "ProcessingInstructionBlock",
]);
/** The blocks that end before their last item when they are too long. */
const CONTAINERS = new Set(["BulletList", "OrderedList", "Blockquote"]);
/** The marks of a container, which are not items. */
const MARKS = new Set(["QuoteMark", "ListMark"]);

/** The blocks in a node (the top of a tree, or a container). */
function blocksIn(node: SyntaxNode): SyntaxNode[] {
  const blocks: SyntaxNode[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (!MARKS.has(child.name)) blocks.push(child);
  }
  return blocks;
}

/** The lines of a text from `from` on: each with its start, its end (after
 *  its line feed) and its text (with a carriage return, as the parser has
 *  it). */
function* linesFrom(
  text: string,
  from: number,
): Generator<{ start: number; end: number; line: string }> {
  for (let start = from; start < text.length;) {
    const feed = text.indexOf("\n", start);
    const end = feed === -1 ? text.length : feed + 1;
    yield { start, end, line: text.slice(start, feed === -1 ? text.length : feed) };
    start = end;
  }
}

/** Raw HTML that ends on a line with a mark: script, pre, style and
 *  textarea, a comment, a processing instruction, CDATA, a declaration. */
const RAW: [RegExp, (open: RegExpExecArray) => string][] = [
  [/^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i, (open) => `</${open[1]!.toLowerCase()}>`],
  [/^ {0,3}<!--/, () => "-->"],
  [/^ {0,3}<\?/, () => "?>"],
  [/^ {0,3}<!\[CDATA\[/, () => "]]>"],
  [/^ {0,3}<![a-z]/i, () => ">"],
];

/** The text of a line in the containers of a block (quotes and list
 *  items), or undefined when the line is out of them. */
type Inner = (line: string) => string | undefined;

/**
 * The end of a block of code or raw HTML that starts at `from`, by the
 * rules of Markdown: after the closing fence (or at the end of the text),
 * before the first line with less indent than indented code, after the
 * line with the end mark of raw HTML, or before the blank line that ends
 * other HTML. `inner` gives the text of each later line in the containers
 * of the block; a line out of them ends it.
 */
function linearEnd(name: string, text: string, from: number, inner: Inner): number {
  const lines = (function* () {
    const all = linesFrom(text, from);
    yield all.next().value!;
    for (const line of all) {
      const rest = inner(line.line);
      if (rest === undefined) {
        yield { ...line, line: "", out: true };
        return;
      }
      yield { ...line, line: rest, out: false };
    }
  })();
  const first = lines.next().value!;
  if (name === "FencedCode") {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(first.line)![1]!;
    const close = new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t\\r]*$`);
    for (const { start, end, line, out } of lines) {
      if (out) return start;
      if (close.test(line)) return end;
    }
    return text.length;
  }
  if (name === "CodeBlock") {
    for (const { start, line, out } of lines) {
      if (out || !/^(?: {4}| {0,3}\t|[ \t]*$)/.test(line)) return start;
    }
    return text.length;
  }
  for (const [open, mark] of RAW) {
    const found = open.exec(first.line);
    if (found === null) continue;
    const end = mark(found);
    if (first.line.toLowerCase().includes(end, found[0].length)) return first.end;
    for (const { start, end: after, line, out } of lines) {
      if (out) return start;
      if (line.toLowerCase().includes(end)) return after;
    }
    return text.length;
  }
  // Other HTML ends at a blank line.
  for (const { start, line, out } of lines) if (out || /^[ \t]*$/.test(line)) return start;
  return text.length;
}

/** The text of a line in a quote: after its quote mark. */
const inQuote: Inner = (line) => {
  const mark = /^ {0,3}> ?/.exec(line);
  return mark === null ? undefined : line.slice(mark[0].length);
};

/** The text of a line in a list item whose text starts at `width`: a blank
 *  line, or a line with that indent. */
const inItem =
  (width: number): Inner =>
  (line) => {
    if (/^[ \t]*$/.test(line)) return "";
    return /^ */.exec(line)![0].length >= width ? line.slice(width) : undefined;
  };

/**
 * The end of a block of code or raw HTML that is the last block of the
 * quotes and list items of `node` (a block at the top level), or undefined
 * when its last block is other text.
 */
function codeEnd(node: SyntaxNode, text: string, start: number): number | undefined {
  const inners: Inner[] = [];
  const inside: Inner = (line) => {
    let rest: string | undefined = line;
    for (const inner of inners) {
      rest = inner(rest);
      if (rest === undefined) return undefined;
    }
    return rest;
  };
  let current = node;
  while (!LINEAR.has(current.name)) {
    if (current.name === "Blockquote") {
      inners.push(inQuote);
    } else if (current.name === "ListItem") {
      // The text of the item starts after its mark and 1 to 4 spaces.
      const at = start + current.from;
      const line = inside(
        text.slice(lineStart(text, at), text.indexOf("\n", at) + 1 || text.length),
      );
      const marker = line === undefined ? null : /^( *(?:[-*+]|\d{1,9}[.)]))( *)/.exec(line);
      if (marker === null) return undefined;
      const spaces = marker[2]!.length;
      inners.push(inItem(marker[1]!.length + (spaces >= 1 && spaces <= 4 ? spaces : 1)));
    } else if (current.name !== "BulletList" && current.name !== "OrderedList") {
      return undefined;
    }
    const last = blocksIn(current).at(-1);
    if (last === undefined) return undefined;
    current = last;
  }
  return linearEnd(current.name, text, start + current.from, inside);
}

/** The start of the line of `at`. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** The end of a cut at `at`, or before it when that would split a
 *  surrogate pair. */
function cutAt(text: string, at: number): number {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
}

/** Where the chunk that starts at `start` ends, from the tree of the window
 *  from `start` to `end`. */
function chunkEnd(tree: Tree, text: string, start: number, end: number): number {
  const top = blocksIn(tree.topNode);
  // The last block can go on after the window: the next chunk starts with
  // it.
  const last = top.at(-1);
  if (top.length >= 2) {
    const next = lineStart(text, start + last!.from);
    if (next > start) return next;
  }
  if (last !== undefined) {
    const code = codeEnd(last, text, start);
    if (code !== undefined && code > start) return code;
  }
  if (last !== undefined && CONTAINERS.has(last.name)) {
    const items = blocksIn(last);
    const item = lineStart(text, start + (items.at(-1)?.from ?? 0));
    if (items.length >= 2 && item > start) return item;
  }
  // One block, too long: it is cut at a line, or in a long line.
  const line = lineStart(text, end);
  return line > start ? line : cutAt(text, end);
}

/**
 * The chunks of a Markdown text, as [from, to] pairs that follow each
 * other. `parse` parses the window from `from` to `to` of the text.
 */
export function* markdownChunks(
  text: string,
  parse: (from: number, to: number) => Tree,
): Generator<[number, number]> {
  let start = 0;
  while (start < text.length) {
    const end = Math.min(text.length, start + CHUNK_MOST);
    const to = end === text.length ? end : chunkEnd(parse(start, end), text, start, end);
    yield [start, to];
    start = to;
  }
}
