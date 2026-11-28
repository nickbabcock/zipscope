// The paint of syntax tokens as CSS highlights, in a real browser: the
// range budget, and the window of ranges that follows the scroll.
import { afterEach, expect, test } from "vitest";
import { PAINT_RANGES, paint } from "../src/preview/highlight/paint";

const LINE = 20;
let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.textContent = "";
});

/** A scroller (400 px high by default) with one 20 px line element for each line, as the
 *  wrapped text view. Returns the text root, the scroller and the offset of
 *  the start of each line. */
function lines(texts: string[], size = "height: 400px; width: 600px") {
  const scroller = document.createElement("div");
  scroller.style.cssText = `${size}; overflow: auto; font: 12px/20px monospace`;
  const root = document.createElement("div");
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    const line = document.createElement("div");
    line.style.cssText = `height: ${LINE}px; white-space: pre`;
    line.textContent = text;
    root.append(line);
    starts.push(length);
    length += text.length;
  }
  scroller.append(root);
  document.body.append(scroller);
  return { root, scroller, starts };
}

const frame = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** The start offsets of the painted ranges of a class, from the start of
 *  the text. */
function painted(root: Element, name: string, starts: number[]): Set<number> {
  const lineOf = new Map<Node, number>();
  [...root.children].forEach((line, index) => lineOf.set(line.firstChild!, index));
  const out = new Set<number>();
  for (const range of CSS.highlights.get(name) ?? []) {
    out.add(starts[lineOf.get(range.startContainer)!]! + range.startOffset);
  }
  return out;
}

const total = () =>
  [...CSS.highlights.values()].reduce((sum, highlight) => sum + highlight.size, 0);

test("few tokens with too many ranges fall back to the window, and the end gets its colors", async () => {
  // Three comments over 5000 lines each: 3 tokens, 15 000 ranges.
  const texts = Array.from({ length: 15_001 }, () => "/* comment line */\n");
  texts[15_000] = "end\n";
  const { root, scroller, starts } = lines(texts);
  const tokens = new Uint32Array([
    starts[0]!,
    starts[5000]!,
    0,
    starts[5000]!,
    starts[10_000]!,
    0,
    starts[10_000]!,
    starts[15_000]!,
    0,
    starts[15_000]!,
    starts[15_000]! + 3,
    1,
  ]);
  cleanup = paint(root, scroller, tokens);
  expect(total()).toBeLessThanOrEqual(PAINT_RANGES);
  expect(painted(root, "zs-keyword", starts).size).toBe(0);
  scroller.scrollTop = scroller.scrollHeight;
  await frame();
  expect(painted(root, "zs-keyword", starts)).toEqual(new Set([starts[15_000]]));
});

test("a dense text gets colors on every line that shows, wherever it scrolls", async () => {
  // A token on each character: 200 on each of 1000 lines. The part that
  // shows (40 lines, 8000 tokens) and its margins have more tokens than
  // one paint has ranges.
  const WIDTH = 200;
  const texts = Array.from({ length: 1000 }, () => `${"x".repeat(WIDTH - 1)}\n`);
  const { root, scroller, starts } = lines(texts, "height: 800px; width: 1800px");
  const tokens = new Uint32Array(1000 * WIDTH * 3);
  for (let at = 0; at < 1000 * WIDTH; at++) {
    tokens[3 * at] = at;
    tokens[3 * at + 1] = at + 1;
    tokens[3 * at + 2] = 3;
  }
  cleanup = paint(root, scroller, tokens);
  for (const top of [0, 6000, 7000, 19_200, 2000]) {
    scroller.scrollTop = top;
    await frame();
    expect(total()).toBeLessThanOrEqual(PAINT_RANGES);
    const shown = painted(root, "zs-literal", starts);
    const first = Math.floor(scroller.scrollTop / LINE);
    const last = Math.min(999, Math.floor((scroller.scrollTop + 799) / LINE));
    let missing = 0;
    for (let line = first; line <= last; line++) {
      for (let index = 0; index < WIDTH; index++) {
        if (!shown.has(starts[line]! + index)) missing++;
      }
    }
    expect(missing, `at ${top}`).toBe(0);
  }
});

test("the ranges go when the paint ends", () => {
  const { root, scroller, starts } = lines(["let a\n"]);
  cleanup = paint(root, scroller, new Uint32Array([starts[0]!, 3, 1]));
  expect(total()).toBe(1);
  cleanup();
  cleanup = undefined;
  expect(total()).toBe(0);
});
