// The Markdown parser: CommonMark and the GitHub extensions, with limits on
// the syntax whose parse takes time in n * n. One step of the parse handles
// a whole block, and the time limit cannot stop a step, so no block may be
// slow:
//
// - Inline syntax (links with many brackets, emphasis marks with no match)
//   is left out of a block longer than `INLINE_MOST`: its text is plain.
// - A link reference definition with a title that has no end rescans its
//   lines at each line: a paragraph longer than `INLINE_MOST` is none.
// - A table is one block that parses the inline syntax of each row: the
//   rows past `INLINE_MOST` are plain. Its delimiter row is checked in
//   linear time before Lezer's regular expression for it, which
//   backtracks on a long line that fails.
// - No bare URLs of GFM (50 000 lines of URLs: 7.6 s, 0.15 s without). A
//   URL in angle brackets, or in a link, keeps its colors.
//
// The code of a fenced block and HTML parse on their own: see `tokens.ts`.
import type { Parser } from "@lezer/common";
import { parser, Strikethrough, Table, TaskList } from "@lezer/markdown";
import type {
  BlockContext,
  BlockParser,
  LeafBlock,
  LeafBlockParser,
  Line,
  MarkdownConfig,
} from "@lezer/markdown";

/** The longest block whose inline syntax parses. */
export const INLINE_MOST = 16_384;

/** Leaves the inline syntax out of a long block: it takes all of it. */
const longText: MarkdownConfig = {
  parseInline: [
    {
      name: "LongText",
      parse: (cx, _next, pos) => (pos === cx.offset && cx.end - pos > INLINE_MOST ? cx.end : -1),
      before: "Escape",
    },
  ],
};

/** Drops the link reference parser of a paragraph that gets longer than
 *  `INLINE_MOST`. LinkReference is Lezer's first leaf parser and this one
 *  comes right after it, so the parser before this one, if any, is its. */
class LongReference implements LeafBlockParser {
  constructor(private readonly reference: LeafBlockParser) {}

  nextLine(_cx: BlockContext, _line: Line, leaf: LeafBlock): boolean {
    if (leaf.content.length > INLINE_MOST) {
      leaf.parsers = leaf.parsers.filter((each) => each !== this.reference && each !== this);
    }
    return false;
  }

  finish(): boolean {
    return false;
  }
}

const longReferences: MarkdownConfig = {
  parseBlock: [
    {
      name: "LongReference",
      leaf: (_cx, leaf) => {
        const reference = leaf.parsers.at(-1);
        return reference === undefined ? null : new LongReference(reference);
      },
      after: "LinkReference",
    },
  ],
};

/** True for a delimiter row of a table (`| - | :-: |`), as Lezer's regular
 *  expression reads it: after quote marks, cells of dashes with a colon at
 *  either end, each but the last ended by a `|`. */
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

const table = Table.parseBlock![0] as BlockParser;

/** Lezer's parser of a table that starts a paragraph, which sees its second
 *  line only when that is a delimiter row, and no line past `INLINE_MOST`. */
class TableStart implements LeafBlockParser {
  private second = true;
  private table = true;

  constructor(private readonly inner: LeafBlockParser) {}

  nextLine(cx: BlockContext, line: Line, leaf: LeafBlock): boolean {
    const fits = leaf.content.length + line.text.length - line.pos <= INLINE_MOST;
    if (this.second) {
      this.second = false;
      this.table = fits && isDelimiterRow(line.text.slice(line.pos));
    }
    return this.table && fits && this.inner.nextLine(cx, line, leaf);
  }

  finish(cx: BlockContext, leaf: LeafBlock): boolean {
    return this.table && this.inner.finish(cx, leaf);
  }
}

/** Lezer's tables, with each delimiter row checked in linear time first. */
const tables: MarkdownConfig = {
  defineNodes: Table.defineNodes,
  parseBlock: [
    {
      name: "Table",
      leaf(cx, leaf) {
        const inner = table.leaf!(cx, leaf);
        return inner === null ? null : new TableStart(inner);
      },
      // A table in a paragraph whose first line has a `|` starts only there.
      endLeaf(cx, line, leaf) {
        if (leaf.parsers.some((each) => each instanceof TableStart)) return false;
        return isDelimiterRow(cx.peekLine()) && table.endLeaf!(cx, line, leaf);
      },
      before: "SetextHeading",
    },
  ],
};

export const markdownParser: Parser = parser.configure([
  longText,
  longReferences,
  tables,
  TaskList,
  Strikethrough,
]);
