// The Markdown parser: CommonMark and the GitHub extensions, with the code
// of fenced blocks in its own language.
import { NodeType, Parser, Tree } from "@lezer/common";
import type { Input, PartialParse, TreeFragment } from "@lezer/common";
import { GFM, parseCode, parser } from "@lezer/markdown";
import { fenceLanguage } from "./languages";
import type { LanguageId } from "./languages";

/** The most ranges of a code block that gets its colors. A code block in
 *  a quote or a list has a range on each line, and the colors of a mounted
 *  tree with n ranges take time in n * n: 10 000 lines take 1.7 s. */
export const CODE_RANGES = 1000;

/** A parser of code (or of the HTML) of Markdown that gives an empty
 *  tree to a part of more than `CODE_RANGES` ranges, which then shows
 *  plain. */
class Bounded extends Parser {
  constructor(private readonly inner: Parser) {
    super();
  }

  createParse(
    input: Input,
    fragments: readonly TreeFragment[],
    ranges: readonly { from: number; to: number }[],
  ): PartialParse {
    if (ranges.length <= CODE_RANGES) return this.inner.startParse(input, fragments, ranges);
    const length = ranges.at(-1)!.to - ranges[0]!.from;
    return {
      parsedPos: ranges.at(-1)!.to,
      stoppedAt: null,
      advance: () => new Tree(NodeType.none, [], [], length),
      stopAt: () => {},
    };
  }
}

/** `code` has the parsers of the code blocks. A block of another language
 *  shows plain. The parser asks for them at once, so they load first.
 *  `html` parses the HTML of the text, apart from the code blocks. */
export function markdownParser(code: ReadonlyMap<LanguageId, Parser>, html?: Parser): Parser {
  const bounded = new Map([...code].map(([id, inner]) => [id, new Bounded(inner)]));
  return parser.configure([
    GFM,
    parseCode({
      codeParser: (info) => {
        const id = fenceLanguage(info);
        return (id === undefined ? undefined : bounded.get(id)) ?? null;
      },
      htmlParser: html === undefined ? undefined : new Bounded(html),
    }),
  ]);
}
