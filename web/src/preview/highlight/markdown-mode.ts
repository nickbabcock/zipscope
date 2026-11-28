// Which Markdown parser a text gets. The links of Markdown take time in
// n * n in one paragraph with many brackets (`[` or `]`: a paragraph of
// 64 000 `[a]` takes minutes), all in one step of the parse, which the time
// limit cannot stop. A text with such a paragraph gets no links. The
// paragraphs come from a first parse with no inline syntax, which takes
// linear time, so they are the paragraphs of the parser itself.
import type { Tree } from "@lezer/common";

/** The Markdown parsers: all, without links, or without any inline syntax
 *  (the first parse, and a retry after a parse that ran out of time). */
export type MarkdownMode = "full" | "noLinks" | "minimal";

/** The most brackets of one paragraph for the links to parse. 1000 take
 *  about 50 ms. */
export const PARAGRAPH_BRACKETS = 1000;

/** The nodes of a tree with no inline syntax that hold the inline text of
 *  more than one line. */
const INLINE_BLOCKS = new Set(["Paragraph", "SetextHeading1", "SetextHeading2"]);

/** The most brackets (`[` and `]`) in one paragraph of `tree`, a parse of
 *  `text` with no inline syntax. */
export function paragraphBrackets(tree: Tree, text: string): number {
  let most = 0;
  tree.iterate({
    enter: (node) => {
      if (!INLINE_BLOCKS.has(node.name)) return undefined;
      let count = 0;
      for (let at = node.from; at < node.to; at++) {
        const code = text.charCodeAt(at);
        if (code === 0x5b || code === 0x5d) count++;
      }
      if (count > most) most = count;
      return false;
    },
  });
  return most;
}
