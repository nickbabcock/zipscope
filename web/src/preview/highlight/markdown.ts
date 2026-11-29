// The Markdown parser: CommonMark and the GitHub extensions, with limits on
// the syntax whose parse takes time in n * n. One step of the parse handles
// a whole block, and the time limit cannot stop a step, so no block may be
// slow:
//
// - Inline syntax (links with many brackets, emphasis marks with no match)
//   is left out of a block longer than `INLINE_MOST`: its text is plain.
// - A link reference definition with a title that has no end rescans its
//   lines at each line: a paragraph longer than `INLINE_MOST` is none.
// - A row of a table is checked in linear time before Lezer's regular
//   expression for it, which backtracks on a long line that fails.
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

/** Ends the other parsers of a paragraph that gets longer than
 *  `INLINE_MOST` (a link reference definition, a setext heading), but a
 *  table: it is a paragraph. It is the first parser of each paragraph, so
 *  it sees each line first. */
class LongParagraph implements LeafBlockParser {
  nextLine(_cx: BlockContext, _line: Line, leaf: LeafBlock): boolean {
    if (leaf.content.length > INLINE_MOST && leaf.parsers.length > 1) {
      leaf.parsers = leaf.parsers.filter((each) => each === this || each instanceof TableStart);
    }
    return false;
  }

  finish(): boolean {
    return false;
  }
}

const longParagraphs: MarkdownConfig = {
  parseBlock: [{ name: "LongParagraph", leaf: () => new LongParagraph(), before: "LinkReference" }],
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
 *  line only when that is a delimiter row. */
class TableStart implements LeafBlockParser {
  private second = true;
  private table = true;

  constructor(private readonly inner: LeafBlockParser) {}

  nextLine(cx: BlockContext, line: Line, leaf: LeafBlock): boolean {
    if (this.second) {
      this.second = false;
      this.table = isDelimiterRow(line.text.slice(line.pos));
    }
    return this.table && this.inner.nextLine(cx, line, leaf);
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
  longParagraphs,
  tables,
  TaskList,
  Strikethrough,
]);
