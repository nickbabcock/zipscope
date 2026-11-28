// The paint of syntax tokens as CSS highlights, in a real browser: the
// range budget, and the window of ranges that follows the scroll.
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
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
function lines(texts: string[], size = "height: 400px; width: 380px", line = LINE) {
  const scroller = document.createElement("div");
  scroller.style.cssText = `${size}; overflow: auto; font: ${line * 0.6}px/${line}px monospace`;
  const root = document.createElement("div");
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    const element = document.createElement("div");
    element.style.cssText = `height: ${line}px; white-space: pre`;
    element.textContent = text;
    root.append(element);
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
  // A token on each character, with 8 px lines: about 100 rows of 100
  // tokens show. The part that shows fits in one paint, but not with the
  // margin before it, which is as large.
  const LINE_SMALL = 8;
  const WIDTH = 100;
  const ROWS = 4000;
  const texts = Array.from({ length: ROWS }, () => `${"x".repeat(WIDTH - 1)}\n`);
  const { root, scroller, starts } = lines(texts, "height: 800px; width: 400px", LINE_SMALL);
  const tokens = new Uint32Array(ROWS * WIDTH * 3);
  for (let at = 0; at < ROWS * WIDTH; at++) {
    tokens[3 * at] = at;
    tokens[3 * at + 1] = at + 1;
    tokens[3 * at + 2] = 3;
  }
  cleanup = paint(root, scroller, tokens);
  for (const top of [0, 12_000, 12_400, 31_200, 4000]) {
    scroller.scrollTop = top;
    await frame();
    expect(total()).toBeLessThanOrEqual(PAINT_RANGES);
    const shown = painted(root, "zs-literal", starts);
    const first = Math.floor(scroller.scrollTop / LINE_SMALL);
    const last = Math.min(ROWS - 1, Math.floor((scroller.scrollTop + 799) / LINE_SMALL));
    let missing = 0;
    for (let line = first; line <= last; line++) {
      for (let index = 0; index < WIDTH; index++) {
        if (!shown.has(starts[line]! + index)) missing++;
      }
    }
    expect(missing, `at ${top}`).toBe(0);
  }
});

test("text wider than the scroller gets colors in the columns that show", async () => {
  // One text node, as the view of a long text, with rows of 13 000
  // tokens: the rows that show, from end to end, have far more tokens
  // than one paint has ranges.
  const WIDTH = 13_000;
  const ROWS = 100;
  const scroller = document.createElement("div");
  scroller.style.cssText = "height: 400px; width: 380px; overflow: auto";
  const root = document.createElement("pre");
  root.style.cssText = "margin: 0; font: 12px/20px monospace; width: max-content";
  root.textContent = `${"x".repeat(WIDTH - 1)}\n`.repeat(ROWS);
  scroller.append(root);
  document.body.append(scroller);
  const tokens = new Uint32Array(WIDTH * ROWS * 3);
  for (let at = 0; at < WIDTH * ROWS; at++) {
    tokens[3 * at] = at;
    tokens[3 * at + 1] = at + 1;
    tokens[3 * at + 2] = 3;
  }
  cleanup = paint(root, scroller, tokens);
  const char = root.getBoundingClientRect().width / WIDTH;
  // A position where 9 px of the bottom row show.
  const partial = 600 + ((((9 - ((600 + scroller.clientHeight) % LINE)) % LINE) + LINE) % LINE);
  for (const [left, top] of [
    [0, 0],
    [40_000, 600],
    [40_100, 620],
    [10_000, 1600],
    [40_000, partial],
  ] as const) {
    scroller.scrollLeft = left;
    scroller.scrollTop = top;
    await frame();
    expect(total()).toBeLessThanOrEqual(PAINT_RANGES);
    const shown = new Set<number>();
    for (const range of CSS.highlights.get("zs-literal") ?? []) shown.add(range.startOffset);
    const first = Math.floor(scroller.scrollTop / LINE);
    const last = Math.floor((scroller.scrollTop + scroller.clientHeight - 1) / LINE);
    // The columns that show, without the one cut at each side.
    const from = Math.ceil(scroller.scrollLeft / char) + 1;
    const to = Math.floor((scroller.scrollLeft + scroller.clientWidth) / char) - 2;
    let missing = 0;
    for (let row = first; row <= last; row++) {
      for (let column = from; column <= Math.min(to, WIDTH - 2); column++) {
        if (!shown.has(row * WIDTH + column)) missing++;
      }
    }
    expect(missing, `at ${left}, ${top}`).toBe(0);
  }
});

test("text after a gutter that goes past the right edge gets colors in each row that shows", async () => {
  // As the view of a long text: the line numbers, then the text, which is
  // narrower than the scroller but goes past its right edge. A token on
  // each character: the rows that show have fewer tokens than one paint
  // has ranges, but the rows from end to end have more.
  await page.viewport(1800, 1600);
  const COLUMNS = 180;
  const ROWS = 200;
  const scroller = document.createElement("div");
  scroller.style.cssText = "height: 1400px; width: 1700px; overflow: auto";
  const grid = document.createElement("div");
  grid.style.cssText =
    "display: grid; grid-template-columns: 500px max-content; width: max-content";
  const gutter = document.createElement("div");
  const root = document.createElement("pre");
  root.style.cssText = "margin: 0; font: 12px/20px monospace";
  root.textContent = `${"x".repeat(COLUMNS - 1)}\n`.repeat(ROWS);
  grid.append(gutter, root);
  scroller.append(grid);
  document.body.append(scroller);
  const box = root.getBoundingClientRect();
  expect(box.width).toBeLessThan(scroller.clientWidth);
  expect(box.right).toBeGreaterThan(scroller.clientWidth);
  const tokens = new Uint32Array(COLUMNS * ROWS * 3);
  for (let at = 0; at < COLUMNS * ROWS; at++) {
    tokens[3 * at] = at;
    tokens[3 * at + 1] = at + 1;
    tokens[3 * at + 2] = 3;
  }
  cleanup = paint(root, scroller, tokens);
  await frame();
  const shown = new Set<number>();
  for (const range of CSS.highlights.get("zs-literal") ?? []) shown.add(range.startOffset);
  const char = box.width / COLUMNS;
  const visibleColumns = Math.floor((scroller.clientWidth - 500) / char) - 1;
  const rows = Math.floor(scroller.clientHeight / LINE);
  let missing = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < visibleColumns; column++) {
      if (!shown.has(row * COLUMNS + column)) missing++;
    }
  }
  expect(rows * visibleColumns).toBeLessThan(PAINT_RANGES);
  expect(missing).toBe(0);
});

test("the ranges go when the paint ends", () => {
  const { root, scroller, starts } = lines(["let a\n"]);
  cleanup = paint(root, scroller, new Uint32Array([starts[0]!, 3, 1]));
  expect(total()).toBe(1);
  cleanup();
  cleanup = undefined;
  expect(total()).toBe(0);
});
