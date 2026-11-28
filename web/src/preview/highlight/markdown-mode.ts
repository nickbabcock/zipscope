// The Markdown parsers, and the chunks that a Markdown text parses in.
//
// One step of the Markdown parse handles a whole block, and some blocks
// take time in n * n in their size: the links of a paragraph with many
// brackets, emphasis marks with no match, a reference title with no end
// (a paragraph of 64 000 `[a]` takes minutes). The time limit cannot stop
// a step, so a text parses in chunks of about 4 KiB, from the start of a
// block, and no chunk is over 16 KiB: a block that is larger parses in
// parts, which can change the colors where it is cut. The time limit is
// checked between the chunks.

/** The Markdown parsers: all, or without any inline syntax (a retry, after
 *  a parse that ran out of the time of the UI). */
export type MarkdownMode = "full" | "minimal";

/** The size of a chunk where a block can start a new one. */
export const CHUNK_CHARS = 4096;
/** The most characters of a chunk, but in fenced code or raw HTML, whose
 *  parse is linear. */
export const CHUNK_MOST = 16_384;
/** The most characters of a chunk in a fence with an indent of 4 or more:
 *  it is a fence in a list item, or a line of an indented code block that
 *  only looks like one, which must not keep the rest of the text in one
 *  chunk. */
export const CHUNK_CODE_MOST = 65_536;

/** A fence that opens a code block: three or more ` (with no ` in its
 *  info string) or ~. */
const OPEN_FENCE = /^ *(`{3,}(?=[^`]*$)|~{3,})/;
/** A list marker and its spaces: the text after it is the item. */
const LIST_MARKER = /^ *(?:[-*+]|\d{1,9}[.)]) +/;
/** Raw HTML that goes on to its end mark, also over blank lines, and that
 *  mark: script, pre, style and textarea, a comment, a processing
 *  instruction, CDATA, and a declaration. */
const RAW: [RegExp, (open: RegExpExecArray) => string][] = [
  [/^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i, (open) => `</${open[1]!.toLowerCase()}>`],
  [/^ {0,3}<!--/, () => "-->"],
  [/^ {0,3}<\?/, () => "?>"],
  [/^ {0,3}<!\[CDATA\[/, () => "]]>"],
  [/^ {0,3}<![a-z]/i, () => ">"],
];
/** A blank line, as Markdown has it: spaces and tabs only. */
const BLANK = /^[ \t]*$/;

/** The count of the quote marks at the start of a line, and the rest. */
function unquote(line: string): { depth: number; rest: string } {
  let depth = 0;
  let rest = line;
  for (let mark = /^ {0,3}> ?/.exec(rest); mark !== null; mark = /^ {0,3}> ?/.exec(rest)) {
    depth++;
    rest = rest.slice(mark[0].length);
  }
  return { depth, rest };
}

/** The spaces at the start of a line. */
const indentOf = (line: string) => /^ */.exec(line)![0].length;

/** A code block or raw HTML that is open: it ends on a line for which
 *  `closes` is true, or a chunk can end in it once it has `most`. */
type Open = { closes: (line: string) => boolean; most: number };

/** The raw HTML that a line (after its quote marks) starts: the end mark,
 *  and where the search for it starts. */
function rawOf(rest: string): { mark: string; from: number } | undefined {
  for (const [open, mark] of RAW) {
    const found = open.exec(rest);
    if (found !== null) return { mark: mark(found), from: found[0].length };
  }
  return undefined;
}

/** The code block or raw HTML that a line opens, or undefined. */
function openerOf(line: string): Open | undefined {
  const { depth, rest: quoted } = unquote(line);
  const marker = LIST_MARKER.exec(quoted)?.[0] ?? "";
  const rest = quoted.slice(marker.length);
  const fence = OPEN_FENCE.exec(rest)?.[1];
  if (fence !== undefined) {
    // In a list item, the code is in the item: a line with less indent
    // ends the item and the code.
    const item = marker.length;
    const close = new RegExp(`^ *\\${fence[0]}{${fence.length},}[ \t]*$`);
    return {
      most: marker === "" && indentOf(rest) >= 4 ? CHUNK_CODE_MOST : Infinity,
      closes: (next) => {
        const { depth: nextDepth, rest: nextRest } = unquote(next);
        // The end of the quote ends the code in it. A quote mark in the
        // code of a block out of a quote is code.
        if (nextDepth < depth) return true;
        if (nextDepth > depth) return false;
        if (item > 0 && !BLANK.test(nextRest) && indentOf(nextRest) < item) return true;
        return close.test(nextRest);
      },
    };
  }
  const raw = rawOf(rest);
  // The mark can be on the same line.
  if (raw === undefined || rest.toLowerCase().includes(raw.mark, raw.from)) return undefined;
  return {
    closes: (next) => unquote(next).depth < depth || next.toLowerCase().includes(raw.mark),
    most: Infinity,
  };
}

/** The end of a cut at `at`, or before it when that would split a
 *  surrogate pair. */
function cutAt(text: string, at: number): number {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
}

/**
 * The chunks of a Markdown text, as [from, to] pairs that follow each
 * other. A chunk ends before a line that starts at its first column after a
 * blank line, once it has `CHUNK_CHARS`; or anywhere past `CHUNK_MOST`. A
 * chunk does not end in fenced code or raw HTML (also a line of it), whose
 * parse is linear, but for a fence with an indent of 4 or more past
 * `CHUNK_CODE_MOST`.
 */
export function markdownChunks(text: string): [number, number][] {
  const chunks: [number, number][] = [];
  let start = 0;
  /** The code block or raw HTML that is open. */
  let open: Open | undefined;
  let blank = false;
  let at = 0;
  const cut = (to: number) => {
    chunks.push([start, to]);
    start = to;
  };
  while (at < text.length) {
    const feed = text.indexOf("\n", at);
    const end = feed === -1 ? text.length : feed + 1;
    // A carriage return before the line feed is not part of the line.
    const line = text.slice(at, feed === -1 ? text.length : feed).replace(/\r$/, "");
    // A fence that may be none is cut as other text once it is long.
    if (open !== undefined && at - start >= open.most) open = undefined;
    if (open === undefined && at > start) {
      const size = at - start;
      if ((blank && !BLANK.test(line[0] ?? "") && size >= CHUNK_CHARS) || size >= CHUNK_MOST)
        cut(at);
    }
    if (open !== undefined && open.closes(line)) {
      // A closing fence ends the code. A line that ends it otherwise (the
      // end of its quote or of its list item) is a line of its own, which
      // can open another block.
      const fence = /^ *(?:`{3,}|~{3,})[ \t]*$/.test(unquote(line).rest);
      open = fence || BLANK.test(line) ? undefined : openerOf(line);
    } else if (open === undefined) {
      open = openerOf(line);
      // A line that goes past the most starts a chunk, and a line longer
      // than the most is cut too, but not a line that opens code or that is
      // raw HTML, up to `CHUNK_CODE_MOST`.
      if (end - start > CHUNK_MOST && at > start) cut(at);
      // A line of raw HTML parses in linear time: it is not cut.
      const most = open?.most ?? (rawOf(unquote(line).rest) !== undefined ? Infinity : CHUNK_MOST);
      while (end - start > most) cut(cutAt(text, start + most));
    }
    blank = BLANK.test(line);
    at = end;
  }
  if (start < text.length || chunks.length === 0) chunks.push([start, text.length]);
  return chunks;
}
