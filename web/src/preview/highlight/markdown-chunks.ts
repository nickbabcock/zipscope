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
// blocks, and a chunk ends at the start of one. Code and raw HTML (whose
// parse is linear) are not cut: a window grows until it shows their end.
// Other text longer than `CHUNK_MOST` is cut at a line, which can change
// the colors there.
//
// A chunk can start in list items: then it parses after its context, lines
// that open those items again (`contextAt`), and the tokens of the context
// are left out. So the lines of the chunk are in the items as in the whole
// text, and its code in them ends where it does there.
import type { SyntaxNode, Tree } from "@lezer/common";
import { cutAt } from "./syntax";

/** The most characters of a chunk, but for code or raw HTML. */
export const CHUNK_MOST = 16_384;

/** The most characters of the context of a chunk: items deeper than that
 *  (each line of the context has the indent of all of them) have none. */
const CONTEXT_MOST = 1024;

/** The blocks whose parse is linear: not cut. */
const LINEAR = new Set([
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "CommentBlock",
  "ProcessingInstructionBlock",
]);
/** The blocks whose blocks can start a chunk. */
const CONTAINERS = new Set(["Document", "BulletList", "OrderedList", "ListItem", "Blockquote"]);
/** The marks of the containers, which are not blocks. */
const MARKS = new Set(["QuoteMark", "ListMark"]);

/** The start of the line of `at`. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** The start of the line after the one of `at`. */
function nextLine(text: string, at: number): number {
  const feed = text.indexOf("\n", at);
  return feed === -1 ? text.length : feed + 1;
}

/**
 * The places of a window where a chunk can start, in order (each the start
 * of the line of a block), and the code and raw HTML of the window. The
 * window starts with the context of its chunk, of `skip` characters, and
 * the first line of the chunk: neither has a place.
 */
function structureOf(tree: Tree, source: string, skip: number) {
  const starts: number[] = [];
  const code: SyntaxNode[] = [];
  const visit = (node: SyntaxNode) => {
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      if (MARKS.has(child.name)) continue;
      // The walk is in text order: a line with more blocks is one start.
      const line = lineStart(source, child.from);
      if (line > (starts.at(-1) ?? skip)) starts.push(line);
      if (LINEAR.has(child.name)) code.push(child);
      else if (CONTAINERS.has(child.name)) visit(child);
    }
  };
  visit(tree.topNode);
  return { starts, code };
}

/** The blocks of text that a chunk which starts in them goes on with. */
const TEXT = new Set(["Paragraph", "SetextHeading1", "SetextHeading2", "Task", "Table"]);

/** The start of a line up to `at`, with its marks as spaces but for quote
 *  marks: the start of a line that goes on in the same containers. */
const blankOf = (prefix: string) => prefix.replace(/[^\s>]/g, " ");

/**
 * The context of a chunk that starts at `at` of a window. For each list
 * item that holds it: the start of the line of its mark up to its text
 * (with the quote marks and the indent of the items around it) and a
 * paragraph, then a blank line in the same quotes. With `inText` (a cut in
 * a block of text), then the start of that block: a paragraph, or the
 * first two rows of a table, which the lines of the chunk go on with.
 */
function contextAt(tree: Tree, source: string, at: number, inText: boolean): string {
  let context = "";
  for (let node = tree.topNode; ;) {
    let child = node.lastChild;
    while (child !== null && (child.from >= at || MARKS.has(child.name))) child = child.prevSibling;
    if (child === null) break;
    // A block that goes on after `at` holds it; at a cut in text also one
    // that only blank lines and quote marks come after, which the parse
    // leaves out of it.
    if (child.to <= at && !(inText && /^[\s>]*$/.test(source.slice(child.to, at)))) break;
    if (inText && TEXT.has(child.name)) {
      const lead = blankOf(source.slice(lineStart(source, child.from), child.from));
      const rows = child.name === "Table" ? nextLine(source, nextLine(source, child.from)) : -1;
      context += rows === -1 ? `${lead}x\n` : lead + source.slice(child.from, rows);
      break;
    }
    if (!CONTAINERS.has(child.name)) break;
    const mark = child.name === "ListItem" ? child.getChild("ListMark") : null;
    if (mark !== null) {
      const text = mark.nextSibling;
      const sameLine = text !== null && text.from < nextLine(source, mark.to);
      let prefix = source.slice(lineStart(source, mark.from), sameLine ? text.from : mark.to);
      if (!/\s$/.test(prefix)) prefix += " ";
      // Lezer takes an item whose line is not longer than the column of its
      // text (a tab counts more columns than characters) as one with a
      // blank first line, which a blank line ends.
      const tabs = prefix.split("\t").length - 1;
      context += `${prefix}${"x".repeat(1 + 3 * tabs)}\n${blankOf(prefix).trimEnd()}\n`;
    }
    node = child;
  }
  return context.length > CONTEXT_MOST ? "" : context;
}

/** Parses the structure of a window: `long` for a window that grows over
 *  long code, which is not bounded, so its parse must be linear (no link
 *  references and no tables). */
type StructureParse = (source: string, long: boolean) => Tree;

/** Where the chunk that starts at `start`, after `context`, ends, and the
 *  context of the next. */
function chunkEnd(
  text: string,
  start: number,
  context: string,
  parse: StructureParse,
): { to: number; context: string } {
  const most = start + CHUNK_MOST;
  for (let size = CHUNK_MOST; ; size *= 2) {
    // A window ends at a line, so that the parser sees no part of one.
    const reach = Math.min(text.length, start + size);
    const end =
      reach === text.length ? reach : Math.max(lineStart(text, reach), nextLine(text, start));
    const source = context + text.slice(start, end);
    // The place in the text of a place in the window.
    const offset = start - context.length;
    const tree = parse(source, size > CHUNK_MOST);
    const { starts, code } = structureOf(tree, source, context.length);
    const next = (to: number, inText = false) => ({
      to,
      context: contextAt(tree, source, to - offset, inText),
    });
    // The last start at most `CHUNK_MOST` on.
    const within = starts.filter((at) => at + offset <= most).at(-1);
    if (within !== undefined) return next(within + offset);
    // The first block goes past `CHUNK_MOST`: it is cut at a line, or in a
    // long line; but code that the cut is in, or that the window ends in
    // (or in the blank lines after it, which the parse does not give to the
    // code yet) and that can go on after it, is not cut.
    const line = lineStart(text, most);
    const cut = line > start ? line : cutAt(text, most);
    const open = (node: SyntaxNode) => end < text.length && /^[\s>]*$/.test(source.slice(node.to));
    const inCode = code.find(
      (node) => node.from + offset < cut && (node.to + offset > cut || open(node)),
    );
    if (inCode === undefined) return next(cut, true);
    if (!open(inCode)) {
      // The next start after the code, or the end of the text; or the line
      // after the code, when more than `CHUNK_MOST` comes between.
      const after = nextLine(text, inCode.to + offset);
      const following =
        starts.map((at) => at + offset).find((at) => at >= after) ??
        (end === text.length ? end : undefined);
      // The window grows until it shows `CHUNK_MOST` after the code.
      if (following === undefined && end < after + CHUNK_MOST) continue;
      return next(following !== undefined && following - after <= CHUNK_MOST ? following : after);
    }
  }
}

/**
 * The chunks of a Markdown text, as [from, to, context] that follow each
 * other: a chunk parses as its context and then its text.
 */
export function* markdownChunks(
  text: string,
  parse: StructureParse,
): Generator<[number, number, string]> {
  let context = "";
  for (let start = 0; start < text.length;) {
    if (text.length - start <= CHUNK_MOST) {
      yield [start, text.length, context];
      return;
    }
    let to: number;
    let after = context;
    // A chunk that starts in a line goes on with a line of text that was
    // too long: it is cut again, with no parse of the rest of the line, and
    // the next goes on in the same context.
    if (start > 0 && text[start - 1] !== "\n" && nextLine(text, start) - start > CHUNK_MOST) {
      to = cutAt(text, start + CHUNK_MOST);
    } else {
      ({ to, context: after } = chunkEnd(text, start, context, parse));
    }
    yield [start, to, context];
    context = after;
    start = to;
  }
}
