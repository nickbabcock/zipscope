// The Markdown parser: CommonMark and the GitHub extensions, but for the
// bare URLs of GFM, which take time in n * n in a long paragraph (50 000
// lines of URLs: 7.6 s, 0.15 s without). A URL in angle brackets, or in a
// link, keeps its colors. The code of a fenced block and HTML parse on
// their own: see `tokens.ts`.
import type { Parser } from "@lezer/common";
import { parser, Strikethrough, Table, TaskList } from "@lezer/markdown";

export function markdownParser(): Parser {
  return parser.configure([Table, TaskList, Strikethrough]);
}
