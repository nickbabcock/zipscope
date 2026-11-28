// Paints syntax tokens on the text of the preview with the CSS Custom
// Highlight API. The text stays one text node for each line (or one for
// all), so selection, copy and find see only the text. Each window has its
// own highlight registry: the popup paints in its own.
//
// The cost of a paint and of each later frame grows with the count of
// ranges in the registry: 50 000 ranges give frames of 250 ms in Chromium.
// A text with few tokens gets all its ranges at once. A larger text gets
// only the ranges near the part that shows, and they follow the scroll.
import { SYNTAX_CLASSES } from "./syntax";

/** A text with at most this many tokens gets all its ranges at once. */
export const PAINT_ALL = 10_000;
/** The most ranges of one paint. A token that spans lines has one range
 *  for each line. */
export const PAINT_RANGES = 12_000;
/** The characters before and after the part that shows that also get
 *  their ranges, at least. */
const MARGIN_CHARS = 4000;

/** True when the window of `node` can paint highlights. */
export function canPaint(node: Node): boolean {
  const view = node.ownerDocument?.defaultView;
  return view !== null && view !== undefined && "highlights" in view.CSS;
}

type View = Window & typeof globalThis;

/** The highlights of a window, one for each class. Each preview adds and
 *  removes only its own ranges. */
function highlightsOf(view: View): Highlight[] {
  return SYNTAX_CLASSES.map((name) => {
    let highlight = view.CSS.highlights.get(name);
    if (highlight === undefined) {
      highlight = new view.Highlight();
      view.CSS.highlights.set(name, highlight);
    }
    return highlight;
  });
}

/** The first index in `0..count` for which `after` is true. `after` is
 *  false and then true. */
function search(count: number, after: (index: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (after(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Paints `tokens` on the text nodes in `root`, in document order. The
 * offsets of the tokens are offsets in the text of those nodes, one after
 * the other. `scroller` is the element that scrolls the text. Returns a
 * function that removes the ranges and stops to follow the scroll.
 */
export function paint(root: Element, scroller: Element, tokens: Uint32Array): () => void {
  const doc = root.ownerDocument;
  const view = doc.defaultView as View | null;
  if (view === null || !canPaint(root)) return () => {};
  const highlights = highlightsOf(view);

  const nodes: Text[] = [];
  /** The offset of the start of each node, and the length of the text. */
  const bases: number[] = [];
  const indexOf = new Map<Node, number>();
  let length = 0;
  const walker = doc.createTreeWalker(root, view.NodeFilter.SHOW_TEXT);
  for (
    let node = walker.nextNode() as Text | null;
    node !== null;
    node = walker.nextNode() as Text | null
  ) {
    indexOf.set(node, nodes.length);
    nodes.push(node);
    bases.push(length);
    length += node.length;
  }
  const count = tokens.length / 3;

  let painted: [Highlight, StaticRange][] = [];
  const clear = () => {
    for (const [highlight, range] of painted) highlight.delete(range);
    painted = [];
  };

  /** The ranges of a token, clipped to `start..end`, one for each node. */
  const pieces = (token: number, start: number, end: number) => {
    const out: { node: number; from: number; to: number }[] = [];
    const tokenTo = Math.min(tokens[3 * token + 1]!, end);
    let at = Math.max(tokens[3 * token]!, start);
    let node = search(nodes.length, (index) => bases[index]! > at) - 1;
    while (node >= 0 && node < nodes.length && at < tokenTo) {
      const stop = Math.min(tokenTo, bases[node]! + nodes[node]!.length);
      out.push({ node, from: at, to: stop });
      // The token goes on in the next node: the next line.
      at = stop;
      node++;
    }
    return out;
  };

  /**
   * Adds the ranges of the tokens in `start..end` while there are fewer
   * than `most` ranges, from `start` on, or back from `end`. Returns the
   * offset that the ranges reached: `end`, or `start` back, when all fit.
   */
  const add = (start: number, end: number, forward: boolean, most: number): number => {
    if (start >= end) return forward ? end : start;
    const first = search(count, (index) => tokens[3 * index + 1]! > start);
    const last = search(count, (index) => tokens[3 * index]! >= end) - 1;
    for (let step = 0; step <= last - first; step++) {
      const token = forward ? first + step : last - step;
      const highlight = highlights[tokens[3 * token + 2]!];
      if (highlight === undefined) continue;
      const parts = pieces(token, start, end);
      if (!forward) parts.reverse();
      for (const part of parts) {
        if (painted.length >= most) return forward ? part.from : part.to;
        const range = new view.StaticRange({
          startContainer: nodes[part.node]!,
          startOffset: part.from - bases[part.node]!,
          endContainer: nodes[part.node]!,
          endOffset: part.to - bases[part.node]!,
        });
        highlight.add(range);
        painted.push([highlight, range]);
      }
    }
    return forward ? end : start;
  };

  // Paint all, unless the ranges run out: a block comment over many lines
  // has a range on each line.
  if (count <= PAINT_ALL) {
    if (add(0, length, true, PAINT_RANGES) === length) return clear;
    clear();
  }

  /** The offset in the text at a point of the window, or undefined. */
  const offsetAt = (x: number, y: number): number | undefined => {
    let node: Node | undefined;
    let offset = 0;
    if ("caretPositionFromPoint" in doc) {
      const position = doc.caretPositionFromPoint(x, y);
      node = position?.offsetNode;
      offset = position?.offset ?? 0;
    } else if ("caretRangeFromPoint" in doc) {
      const range = (doc as Document).caretRangeFromPoint(x, y);
      node = range?.startContainer;
      offset = range?.startOffset ?? 0;
    }
    const index = node === undefined ? undefined : indexOf.get(node);
    return index === undefined ? undefined : bases[index]! + offset;
  };

  /**
   * The characters that show, as spans in text order. Text that wraps (or
   * fits the width) shows one span: from the top left corner to the bottom
   * right one. Text wider than the scroller shows a span on each row, so
   * the columns out of view at the sides get no ranges first.
   */
  const visible = (): [number, number][] => {
    // The part of the scroller that shows its content, in the window: not
    // its border, its scroll bars or what is out of the window, where a
    // point finds no text.
    const outer = scroller.getBoundingClientRect();
    const portLeft = outer.left + scroller.clientLeft;
    const portTop = outer.top + scroller.clientTop;
    const box = root.getBoundingClientRect();
    const page = doc.documentElement;
    const left = Math.max(portLeft, box.left, 0) + 2;
    const right = Math.min(portLeft + scroller.clientWidth, box.right, page.clientWidth) - 2;
    const top = Math.max(portTop, box.top, 0) + 1;
    const bottom = Math.min(portTop + scroller.clientHeight, box.bottom, page.clientHeight) - 1;
    if (right <= left || bottom <= top) return [];
    // A point off the text (in a gap) gives no offset: then the share of
    // the height gives one.
    const share = (y: number) => Math.round(((y - box.top) / box.height) * length);
    const at = (x: number, y: number) => offsetAt(x, y) ?? share(y);
    const row = parseFloat(view.getComputedStyle(root).lineHeight);
    // The text is cut at a side: it is wider than the part that shows, or
    // starts after a gutter and goes past the right edge.
    const cut = box.left < portLeft - 1 || box.right > portLeft + scroller.clientWidth + 1;
    if (!cut || !(row > 0)) {
      const first = at(left, top);
      const last = at(right, bottom);
      return [[Math.min(first, last), Math.max(first, last)]];
    }
    const spans: [number, number][] = [];
    // Each row that shows, also in part: a point in its middle, or in the
    // part of it that shows.
    const firstRow = Math.floor((top - box.top) / row);
    const lastRow = Math.floor((bottom - box.top) / row);
    for (let index = firstRow; index <= lastRow; index++) {
      const y = Math.min(Math.max(box.top + (index + 0.5) * row, top), bottom);
      const first = at(left, y);
      const last = at(right, y);
      spans.push([Math.min(first, last), Math.max(first, last)]);
    }
    return spans;
  };

  /** The characters that have their ranges, as sorted spans that do not
   *  touch. */
  let covered: [number, number][] = [];
  /** True when the last paint ran out of ranges. */
  let full = false;
  /** The margin of the last paint. */
  let margin = 0;
  const cover = (start: number, end: number) => {
    if (end > start) covered.push([start, end]);
  };
  /** True when `start..end` has its ranges. An empty span has. */
  const isCovered = (start: number, end: number) =>
    start >= end || covered.some(([from, to]) => from <= start && end <= to);

  /**
   * Paints the spans that show first, then a margin at the sides of each
   * span, then the text after them and the text before them, with half of
   * the ranges that are left each.
   */
  const paintAround = (spans: [number, number][]) => {
    clear();
    covered = [];
    full = true;
    const first = spans[0]![0];
    const last = spans.at(-1)![1];
    const width = spans.reduce((sum, [start, end]) => sum + end - start, 0);
    margin = Math.max(MARGIN_CHARS, width);
    done: {
      for (const [start, end] of spans) {
        const reached = add(start, end, true, PAINT_RANGES);
        cover(start, reached);
        if (reached < end) break done;
      }
      if (spans.length > 1) {
        // The columns next to the ones that show, for a scroll to the side.
        const most = painted.length + (PAINT_RANGES - painted.length) / 2;
        for (const [start, end] of spans) {
          const side = end - start;
          const after = add(end, Math.min(length, end + side), true, most);
          cover(end, after);
          const before = add(Math.max(0, start - side), start, false, most);
          cover(before, start);
          if (painted.length >= most) break done;
        }
      }
      const end = Math.min(length, last + 2 * margin);
      const after = add(last, end, true, painted.length + (PAINT_RANGES - painted.length) / 2);
      cover(last, after);
      const start = Math.max(0, first - margin);
      const before = add(start, first, false, PAINT_RANGES);
      cover(before, first);
      full = after < end || before > start;
    }
    // Join the spans that touch.
    covered.sort((a, b) => a[0] - b[0]);
    const joined: [number, number][] = [];
    for (const span of covered) {
      const previous = joined.at(-1);
      if (previous !== undefined && span[0] <= previous[1]) {
        previous[1] = Math.max(previous[1], span[1]);
      } else {
        joined.push([...span]);
      }
    }
    covered = joined;
  };

  const update = () => {
    const spans = visible();
    if (spans.length === 0) return;
    const first = spans[0]![0];
    const last = spans.at(-1)![1];
    // Paint again when a span that shows has no ranges, or (while the
    // ranges did not run out) when the part that shows went half of the way
    // to an end of the text that has its ranges.
    const inside =
      painted.length > 0 &&
      spans.every(([start, end]) => isCovered(start, end)) &&
      (full ||
        (isCovered(Math.max(0, first - margin / 2), first) &&
          isCovered(last, Math.min(length, last + margin / 2))));
    if (!inside) paintAround(spans);
  };

  let frame: number | undefined;
  const schedule = () => {
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  update();
  scroller.addEventListener("scroll", schedule, { passive: true });
  const observer = new view.ResizeObserver(schedule);
  observer.observe(scroller);
  return () => {
    scroller.removeEventListener("scroll", schedule);
    observer.disconnect();
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    clear();
  };
}
