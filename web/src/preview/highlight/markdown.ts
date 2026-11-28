// The Markdown parser: CommonMark and the GitHub extensions, but for the
// bare URLs of GFM, which take time in n * n in a long paragraph (50 000
// lines of URLs: 7.6 s, 0.15 s without). A URL in angle brackets, or in a
// link, keeps its colors. The code of a fenced block and HTML parse on
// their own: see `tokens.ts`. See `markdown-mode.ts` for the modes.
import type { Parser } from "@lezer/common";
import { parser, Strikethrough, Table, TaskList } from "@lezer/markdown";
import type { MarkdownMode } from "./markdown-mode";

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
  if (mode === "minimal") return parser.configure([Table, TaskList, { remove: INLINE }]);
  // The structure, for a window that grows over long code: also no link
  // references, whose titles take time in n * n when they do not end, and
  // no tables, whose test of a delimiter row takes time in n * n on a long
  // line. A table starts where its paragraph would.
  if (mode === "structure") {
    return parser.configure([TaskList, { remove: [...INLINE, "LinkReference"] }]);
  }
  return parser.configure([Table, TaskList, Strikethrough]);
}
