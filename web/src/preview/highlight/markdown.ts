// The Markdown parser: CommonMark and the GitHub extensions, with the code
// of fenced blocks in its own language.
import type { Parser } from "@lezer/common";
import { GFM, parseCode, parser } from "@lezer/markdown";
import { fenceLanguage } from "./languages";
import type { LanguageId } from "./languages";

/** `code` has the parsers of the code blocks. A block of another language
 *  shows plain. The parser asks for them at once, so they load first. */
export function markdownParser(code: ReadonlyMap<LanguageId, Parser>): Parser {
  return parser.configure([
    GFM,
    parseCode({
      codeParser: (info) => {
        const id = fenceLanguage(info);
        return (id === undefined ? undefined : code.get(id)) ?? null;
      },
      htmlParser: code.get("html"),
    }),
  ]);
}
