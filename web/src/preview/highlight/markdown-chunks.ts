// The chunks that a Markdown text parses in.
//
// One step of the Markdown parse handles a whole block, and some blocks
// take time in n * n in their size: the links of a paragraph with many
// brackets, emphasis marks with no match, a reference title with no end
// (a paragraph of 64 000 `[a]` takes minutes). The time limit cannot stop
// a step, so a text parses in chunks of at most `CHUNK_MOST`, and the time
// limit is checked between them.
//
// The parser finds where a chunk ends. A parse of a window from the start
// of the chunk with no inline syntax (the `blocks` parser) gives the
// blocks. A chunk ends at the start of a block that the next chunk reads as
// the same: one at the top, or out of list items, whose line has only
// quote marks, less than 4 columns of indent and a list mark before it.
// Code and raw HTML (whose parse is linear) are not cut: a window grows
// until it shows their end. Other text longer than `CHUNK_MOST` is cut at a
// line, which can change the colors there.
import type { SyntaxNode, Tree } from "@lezer/common";
import { cutAt } from "./syntax";

/** The most characters of a chunk, but for code or raw HTML. */
export const CHUNK_MOST = 16_384;

/** The blocks whose parse is linear: not cut. */
const LINEAR = new Set([
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "CommentBlock",
  "ProcessingInstructionBlock",
]);
/** The blocks of text in which Lezer can start a table. */
const LEAVES = new Set(["Paragraph", "Task", "SetextHeading1", "SetextHeading2"]);
/** The blocks whose blocks can start a chunk. */
const CONTAINERS = new Set(["Document", "BulletList", "OrderedList", "ListItem", "Blockquote"]);
/**
 * True when what comes before a block on its line lets it start a chunk:
 * quote marks, then less than 4 columns of indent (which do not make it
 * indented code) and a list mark. A scan, not one regular expression: the
 * spaces around quote marks would let one take time in 2 ** n.
 */
function openPrefix(prefix: string): boolean {
  let at = 0;
  for (;;) {
    let spaces = 0;
    while (spaces < 3 && prefix[at + spaces] === " ") spaces++;
    if (prefix[at + spaces] !== ">") break;
    at += spaces + 1;
    if (prefix[at] === " ") at++;
  }
  return /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])[ \t]*)?$/.test(prefix.slice(at));
}

/** The start of the line of `at`. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** The start of the line after the one of `at`. */
function nextLine(text: string, at: number): number {
  const feed = text.indexOf("\n", at);
  return feed === -1 ? text.length : feed + 1;
}

/**
 * The places of a window (from `start`) where a chunk can start, in order,
 * and the code and raw HTML of the window. A chunk can start at the line of
 * a block at the top, or of a block or a list item out of list items (in a
 * list at the top, or in a quote), when that line has only an open prefix
 * before it. Not in a list item: the next chunk would read the lines after
 * it out of the item, and its code with an indent of 4 as indented code.
 */
function structureOf(tree: Tree, text: string, start: number) {
  const starts: number[] = [];
  const code: SyntaxNode[] = [];
  const visit = (node: SyntaxNode, inItem: boolean) => {
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      if (child.name === "QuoteMark" || child.name === "ListMark") continue;
      const at = start + child.from;
      const line = lineStart(text, at);
      const place = node.name === "Document" || !inItem;
      // The walk is in text order: a line with more blocks is one start.
      const last = starts.at(-1) ?? start;
      if (place && line > last && openPrefix(text.slice(line, at))) starts.push(line);
      if (LINEAR.has(child.name)) code.push(child);
      else if (CONTAINERS.has(child.name)) visit(child, inItem || child.name === "ListItem");
    }
  };
  visit(tree.topNode, false);
  return { starts, code };
}

/** Parses the structure of a window of a text: `long` for a window that
 *  grows over long code, which is not bounded, so its parse must be linear
 *  (no link references and no tables). */
type StructureParse = (from: number, to: number, long: boolean) => Tree;

/**
 * Where the text of the line at `at` starts after its quote marks, when no
 * list item can hold it: at most 1 space before each mark and after the
 * last (as the text of a list item is at least 2 columns in). Then the text
 * starts with no space.
 */
function shallowText(text: string, at: number): number {
  for (;;) {
    if (text[at] === " ") at++;
    if (text[at] !== ">") return at;
    at++;
    if (text[at] === " ") at++;
  }
}

/** The cells of a row of a table, as Lezer counts them (all but spaces
 *  and tabs is text, also a carriage return), or undefined with no `|`
 *  that is not escaped. */
function cellsOf(row: string): number | undefined {
  let cells = 0;
  let pipe = false;
  let open = false;
  for (let at = 0; at < row.length; at++) {
    const char = row[at]!;
    if (char === "|") {
      if (pipe || open) cells++;
      pipe = true;
      open = false;
    } else if (char !== " " && char !== "\t") {
      open = true;
      if (char === "\\") at++;
    }
  }
  if (!pipe) return undefined;
  return open ? cells + 1 : cells;
}

/** True for a delimiter row of a table (`| - | :-: |`), as Lezer reads all
 *  of its line: after quote marks, cells of dashes with a colon at either
 *  end, each but the last ended by a `|`. Lezer's regular expression for
 *  it takes time in n * n. */
function isDelimiterRow(row: string): boolean {
  const pieces = row.replace(/^[>\s]*\|?/, "").split("|");
  const cell = /^\s*:?-+:?\s*$/;
  const last = pieces.pop()!;
  return (
    pieces.length > 0 &&
    pieces.every((piece) => cell.test(piece)) &&
    (last === "" || cell.test(last))
  );
}

/** Where Lezer counts the cells of a line from: after its quote marks
 *  (each with the space after it), or the line start with none. */
function quoteBase(text: string, at: number): number {
  let base = at;
  for (let mark = at; ;) {
    let spaces = 0;
    while (spaces < 3 && text[mark + spaces] === " ") spaces++;
    if (text[mark + spaces] !== ">") return base;
    mark += spaces + 1;
    if (text[mark] === " ") mark++;
    base = mark;
  }
}

/** The end of the spaces and tabs at `at`. */
function blanks(text: string, at: number): number {
  while (text[at] === " " || text[at] === "\t") at++;
  return at;
}

/** The first `|` that is not escaped on the line of `at`, from `at`. */
function firstPipe(text: string, at: number): number {
  for (; at < text.length && text[at] !== "\n"; at++) {
    if (text[at] === "|") return at;
    if (text[at] === "\\") at++;
  }
  return at;
}

/**
 * The first line from `from` to `to`, out of `code`, that starts a table
 * that no list item holds, as Lezer reads a table that interrupts a
 * paragraph: a line with a `|`, then a delimiter row with as many cells
 * from the same column. Lezer starts no table in a paragraph (a leaf of
 * the linear parse, by `leafOf`) whose first line has a `|`, or that a
 * table interrupted before: the rest of it is that table. A table ends the
 * list items before it, but the linear parse does not know tables and
 * reads one as more of them. `code` is in text order and does not overlap,
 * so the search is linear.
 *
 * This follows the rules of Lezer that plain lists and quotes meet, not
 * all of them (link references, indents of 4 more in an item, quotes in an
 * item): where it does not, a cut after the code takes the rest of the item
 * out of it, which `afterCut` bounds.
 */
function tableStart(
  text: string,
  from: number,
  to: number,
  code: readonly [number, number][],
  leafOf: (at: number) => { from: number; line: number } | undefined,
): number | undefined {
  const piped = new Set<number>();
  let span = 0;
  for (let at = from; at < to; at = nextLine(text, at)) {
    while (span < code.length && code[span]![1] <= at) span++;
    if (span < code.length && code[span]![0] <= at) continue;
    // Lezer reads the lines with a carriage return at their end.
    const base = quoteBase(text, at);
    const next = nextLine(text, at);
    const cells = cellsOf(text.slice(base, next).replace(/\n$/, ""));
    if (cells === undefined) continue;
    const row = text.slice(next, nextLine(text, next)).replace(/\n$/, "");
    // The leaf of the line: its first `|` is in the text of the leaf, not
    // in a list or quote mark.
    const leaf = leafOf(firstPipe(text, base));
    const first = leaf === undefined || leaf.line === at;
    const table = isDelimiterRow(row) && cellsOf(row.slice(base - at)) === cells;
    const head = shallowText(text, at);
    if (table && (first || !piped.has(leaf.from)) && /[^\s]/.test(text[head] ?? "")) return at;
    if (leaf !== undefined && (first || table)) piped.add(leaf.from);
  }
  return undefined;
}

/** Where the chunk that starts at `start` ends. */
function chunkEnd(
  text: string,
  start: number,
  parse: StructureParse,
  afterCut: number | undefined,
): { to: number; cut: number | undefined } {
  const most = start + CHUNK_MOST;
  for (let size = CHUNK_MOST; ; size *= 2) {
    // A window ends at a line, so that the parser sees no part of one.
    const reach = Math.min(text.length, start + size);
    const end =
      reach === text.length ? reach : Math.max(lineStart(text, reach), nextLine(text, start));
    const tree = parse(start, end, size > CHUNK_MOST);
    const { starts, code } = structureOf(tree, text, start);
    // The last start at most `CHUNK_MOST` on.
    const within = starts.filter((at) => at <= most).at(-1);
    if (within !== undefined) return { to: within, cut: undefined };
    // The first block goes past `CHUNK_MOST`: it is cut at a line, or in a
    // long line; but code that the cut is in, or that the window ends in
    // (or in the blank lines after it, which the parse does not give to the
    // code yet) and that can go on after it, is not cut.
    const line = lineStart(text, most);
    const cut = line > start ? line : cutAt(text, most);
    const open = (node: SyntaxNode) =>
      end < text.length && /^[\s>]*$/.test(text.slice(start + node.to, end));
    const inCode = code.find(
      (node) => start + node.from < cut && (start + node.to > cut || open(node)),
    );
    // A cut in list items can take the next chunks out of them: the column
    // of the text of the outermost, after its quote marks. An item holds
    // the cut when only blank lines (which the parse leaves out of it) and
    // quote marks come between: from the top, the last block that starts
    // before the cut.
    const inItem = (at: number) => {
      for (let node: SyntaxNode | null = tree.topNode; node !== null;) {
        let child: SyntaxNode | null = node.lastChild;
        while (child !== null && start + child.from >= at) child = child.prevSibling;
        if (child === null || !CONTAINERS.has(child.name)) return undefined;
        if (child.name === "ListItem" && /^[\s>]*$/.test(text.slice(start + child.to, at))) {
          const mark = start + (child.getChild("ListMark")?.to ?? child.from);
          return mark + 1 - quoteBase(text, lineStart(text, mark));
        }
        node = child;
      }
      return undefined;
    };
    if (inCode === undefined) return { to: cut, cut: inItem(cut) };
    // After a cut in a block, the chunk can start out of the containers of
    // code that is in it, and read a fence that does not close for them (an
    // indent of 4), or HTML that a blank line in a quote does not end: such
    // code, that goes on to the end of the text, is cut as other text, so
    // the rest of the text is not code.
    const unclosed =
      inCode.name === "HTMLBlock" ||
      (inCode.name === "FencedCode" && inCode.getChildren("CodeMark").length < 2);
    if (
      afterCut !== undefined &&
      unclosed &&
      end === text.length &&
      /^[\s>]*$/.test(text.slice(start + inCode.to))
    ) {
      return { to: cut, cut: inItem(cut) ?? afterCut };
    }
    const after = nextLine(text, start + inCode.to);
    if (!open(inCode)) {
      // The next start after the code, or table at the first column, or the
      // end of the text: the text after the code in its containers stays in
      // them. Or the line after the code, when more than
      // `CHUNK_MOST` comes between.
      const spans = code.map((node): [number, number] => [start + node.from, start + node.to]);
      // The leaf of the linear parse at a place: its start and the start
      // of its line. Leaves do not nest, so the last one holds the places
      // in it with no new search (which takes the depth of the tree).
      let last: { from: number; to: number; line: number } | undefined;
      const leafOf = (at: number) => {
        if (last !== undefined && last.from <= at && at < last.to) return last;
        for (
          let node: SyntaxNode | null = tree.resolveInner(at - start, 1);
          node;
          node = node.parent
        ) {
          if (!LEAVES.has(node.name)) continue;
          const from = start + node.from;
          last = { from, to: start + node.to, line: lineStart(text, from) };
          return last;
        }
        return undefined;
      };
      const next =
        [starts.find((at) => at >= after), tableStart(text, after, end, spans, leafOf)]
          .filter((at) => at !== undefined)
          .sort((a, b) => a - b)[0] ?? (end === text.length ? end : undefined);
      // The window grows until it shows `CHUNK_MOST` after the code.
      if (next === undefined && end < after + CHUNK_MOST) continue;
      // An end right after the code, in an item, is a cut like the others.
      if (next !== undefined && next - after <= CHUNK_MOST) return { to: next, cut: undefined };
      return { to: after, cut: inItem(after) };
    }
  }
}

/**
 * The chunks of a Markdown text, as [from, to] pairs that follow each
 * other.
 */
export function* markdownChunks(text: string, parse: StructureParse): Generator<[number, number]> {
  /** After a cut in a list item, the column of its text, while the chunks
   *  start at that column or more: they can be out of the item, which the
   *  parse of each does not see. */
  let afterCut: number | undefined;
  for (let start = 0; start < text.length;) {
    let to: number;
    if (text.length - start <= CHUNK_MOST) to = text.length;
    // A chunk that starts in a line goes on with a line of text that was
    // too long: it is cut again, with no parse of the rest of the line.
    else if (start > 0 && text[start - 1] !== "\n" && nextLine(text, start) - start > CHUNK_MOST) {
      // It is in the same containers as the cut before it: `afterCut` stays.
      to = cutAt(text, start + CHUNK_MOST);
    } else {
      const end = chunkEnd(text, start, parse, afterCut);
      to = end.to;
      const base = quoteBase(text, to);
      afterCut =
        end.cut ??
        (afterCut !== undefined && blanks(text, base) - base >= afterCut ? afterCut : undefined);
    }
    yield [start, to];
    start = to;
  }
}
