// Which Markdown parser a text gets. The links of Markdown take time in
// n * n in one paragraph with many brackets (a paragraph of 64 000 `[a]`
// takes minutes), all in one step of the parse, which the time limit
// cannot stop. Such a text gets no links.

/** The Markdown parsers: all, without links, or without any inline syntax
 *  (a retry, after a parse that ran out of time). */
export type MarkdownMode = "full" | "noLinks" | "minimal";

/** The most brackets of one paragraph for the links to parse. 1000 take
 *  about 50 ms. */
export const PARAGRAPH_BRACKETS = 1000;

/** True when a line (after its quote marks) starts a new paragraph: it is
 *  blank, or starts a list item, a heading, a fence or a table row. */
const BREAK = /^\s*$|^\s{0,3}(?:[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|#|```|~~~|\|)/;

/** The most `[` of one paragraph of the text, about: a run of lines up to
 *  a line that starts a new block. */
export function paragraphBrackets(text: string): number {
  let most = 0;
  let count = 0;
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).replace(/^(?:\s{0,3}>)+/, "");
    if (BREAK.test(line)) count = 0;
    for (let at = line.indexOf("["); at !== -1; at = line.indexOf("[", at + 1)) count++;
    if (count > most) most = count;
    start = end + 1;
  }
  return most;
}

export function markdownMode(text: string, minimal: boolean): MarkdownMode {
  if (minimal) return "minimal";
  return paragraphBrackets(text) > PARAGRAPH_BRACKETS ? "noLinks" : "full";
}
