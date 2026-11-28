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

/** A container of a block: a quote, or a list item whose text starts at
 *  column `width`. */
type Container = { quote: true } | { quote: false; width: number };

/** The column after the spaces and tabs at the start of a line (a tab goes
 *  to the next column of 4). */
function indentOf(line: string): number {
  let column = 0;
  for (const char of line) {
    if (char === " ") column++;
    else if (char === "\t") column += 4 - (column % 4);
    else break;
  }
  return column;
}

/** The column at the end of a text (a tab goes to the next column of 4). */
function columnOf(text: string): number {
  let column = 0;
  for (const char of text) column += char === "\t" ? 4 - (column % 4) : 1;
  return column;
}

/** A line without its first `width` columns of spaces and tabs. */
function dropColumns(line: string, width: number): string {
  let column = 0;
  let at = 0;
  while (column < width && (line[at] === " " || line[at] === "\t")) {
    column += line[at] === "\t" ? 4 - (column % 4) : 1;
    at++;
  }
  // A tab that goes past `width` leaves spaces.
  return " ".repeat(column - width) + line.slice(at);
}

/**
 * The text of a line in `containers`, or undefined when the line is out of
 * them: a quote needs its mark (with any indent, in a quote that is open);
 * a list item needs its indent, or a blank line (a carriage return is
 * blank there). On the line of a list mark, each item before it has its
 * own mark in its place: its width goes, whatever it is.
 */
function inside(
  line: string,
  containers: readonly Container[],
  markLine = false,
): string | undefined {
  let rest = line;
  for (const container of containers) {
    if (container.quote) {
      const mark = /^[ \t]*> ?/.exec(rest);
      if (mark === null) return undefined;
      rest = rest.slice(mark[0].length);
    } else if (markLine) {
      rest = rest.slice(container.width);
    } else if (/^[ \t\r]*$/.test(rest)) {
      rest = "";
    } else if (indentOf(rest) >= container.width) {
      rest = dropColumns(rest, container.width);
    } else {
      return undefined;
    }
  }
  return rest;
}

/**
 * The end of a block of code or raw HTML that starts at `from`, by the
 * rules of Markdown: after the closing fence (or at the end of the text),
 * before the first line with less indent than indented code, after the
 * line with the end mark of raw HTML, or before the blank line that ends
 * other HTML. Each later line is read in `containers`: a line out of them
 * ends the block. Undefined when the first line opens no fence after all
 * (a ` in the info string of a ``` fence, past the window that parsed it).
 */
function linearEnd(
  name: string,
  text: string,
  from: number,
  containers: readonly Container[],
): number | undefined {
  const all = linesFrom(text, from);
  const first = all.next().value!;
  const lines = (function* () {
    for (const line of all) {
      const rest = inside(line.line, containers);
      yield { ...line, raw: line.line, line: rest ?? "", out: rest === undefined };
      if (rest === undefined) return;
    }
  })();
  if (name === "FencedCode") {
    const open = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(first.line);
    if (open === null || (open[1]![0] === "`" && open[2]!.includes("`"))) return undefined;
    const fence = open[1]!;
    const close = new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t\\r]*$`);
    for (const { start, end, line, out } of lines) {
      if (out) return start;
      if (close.test(line)) return end;
    }
    return text.length;
  }
  if (name === "CodeBlock") {
    for (const { start, line, out } of lines) {
      if (out || (indentOf(line) < 4 && !/^[ \t\r]*$/.test(line))) return start;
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
  // Other HTML ends at a blank line, of the whole line: a quote mark alone
  // is not blank.
  for (const { start, raw, out } of lines) if (out || /^[ \t]*$/.test(raw)) return start;
  return text.length;
}

/**
 * The end of a block of code or raw HTML that is the last block of the
 * quotes and list items of `node` (a block at the top level), or undefined
 * when its last block is other text.
 */
function codeEnd(node: SyntaxNode, text: string, start: number): number | undefined {
  const containers: Container[] = [];
  let current = node;
  while (!LINEAR.has(current.name)) {
    if (current.name === "Blockquote") {
      containers.push({ quote: true });
    } else if (current.name === "ListItem") {
      // The text of the item starts after its mark and 1 to 4 spaces.
      const at = start + current.from;
      const lineEnd = text.indexOf("\n", at);
      const line = inside(
        text.slice(lineStart(text, at), lineEnd === -1 ? text.length : lineEnd),
        containers,
        true,
      );
      const marker =
        line === undefined ? null : /^([ \t]*(?:[-*+]|\d{1,9}[.)]))([ \t]*)/.exec(line);
      if (marker === null) return undefined;
      // A tab after the mark goes to the next column of 4.
      const mark = columnOf(marker[1]!);
      const spaces = columnOf(marker[1]! + marker[2]!) - mark;
      const width = mark + (spaces >= 1 && spaces <= 4 ? spaces : 1);
      containers.push({ quote: false, width });
    } else if (current.name !== "BulletList" && current.name !== "OrderedList") {
      return undefined;
    }
    const last = blocksIn(current).at(-1);
    if (last === undefined) return undefined;
    current = last;
  }
  return linearEnd(current.name, text, start + current.from, containers);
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
    let end = Math.min(text.length, start + CHUNK_MOST);
    // A window ends at a line, so that the parser sees no part of one: a
    // `#` that a cut left alone is a heading. A line longer than a window
    // is cut.
    if (end < text.length && lineStart(text, end) > start) end = lineStart(text, end);
    const to = end === text.length ? end : chunkEnd(parse(start, end), text, start, end);
    yield [start, to];
    start = to;
  }
}
