// The Markdown parser: CommonMark and the GitHub extensions, but for the
// bare URLs of GFM, which take time in n * n in a long paragraph (50 000
// lines of URLs: 7.6 s, 0.15 s without). A URL in angle brackets, or in a
// link, keeps its colors. The code of a fenced block and HTML parse on
// their own: see `tokens.ts`. See `markdown-mode.ts` for the modes.
import type { Parser } from "@lezer/common";
import { parser, Strikethrough, Table, TaskList } from "@lezer/markdown";
import type { MarkdownMode } from "./markdown-mode";

const LINKS = ["Link", "Image", "LinkEnd"];
const INLINE = [...LINKS, "Emphasis", "InlineCode", "HTMLTag", "Escape", "Entity", "HardBreak"];

export function markdownParser(mode: MarkdownMode): Parser {
  if (mode === "minimal") return parser.configure([Table, TaskList, { remove: INLINE }]);
  if (mode === "noLinks")
    return parser.configure([Table, TaskList, Strikethrough, { remove: LINKS }]);
  return parser.configure([Table, TaskList, Strikethrough]);
}
