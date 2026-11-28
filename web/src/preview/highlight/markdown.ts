// The Markdown parsers: CommonMark and the GitHub extensions, but for the
// bare URLs of GFM, which take time in n * n in a long paragraph (50 000
// lines of URLs: 7.6 s, 0.15 s without). A URL in angle brackets, or in a
// link, keeps its colors. The code of a fenced block and HTML parse on
// their own: see `tokens.ts`.
import type { Parser } from "@lezer/common";
import { parser, Strikethrough, Table, TaskList } from "@lezer/markdown";

/**
 * The parsers: `full` for the colors; `blocks`, with no inline syntax, for
 * the windows that find where a chunk ends (see `markdown-chunks.ts`); and
 * `outline`, also with no link references (whose titles take time in n * n
 * when they do not end) and no tables (whose test of a delimiter row takes
 * time in n * n on a long line), for a window that grows over long code,
 * which is not bounded.
 */
export type MarkdownMode = "full" | "blocks" | "outline";

const INLINE = [
  "Link",
  "Image",
  "LinkEnd",
  "Emphasis",
  "InlineCode",
  "HTMLTag",
  "Escape",
  "Entity",
  "HardBreak",
];

export function markdownParser(mode: MarkdownMode): Parser {
  if (mode === "blocks") return parser.configure([Table, TaskList, { remove: INLINE }]);
  if (mode === "outline") {
    return parser.configure([TaskList, { remove: [...INLINE, "LinkReference"] }]);
  }
  return parser.configure([Table, TaskList, Strikethrough]);
}
