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
  /** The characters that have their ranges, and the part that showed when
   *  they were painted. */
  let from = 0;
  let to = 0;
  let shownFrom = 0;
  let shownTo = 0;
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

  /** The characters that show, from the corners of the visible text. */
  const visible = (): [number, number] | undefined => {
    const port = scroller.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    const left = Math.max(port.left, box.left) + 2;
    const right = Math.min(port.right, box.right) - 2;
    const top = Math.max(port.top, box.top) + 1;
    const bottom = Math.min(port.bottom, box.bottom) - 1;
    if (right <= left || bottom <= top) return undefined;
    // A point off the text (in a gap) gives no offset: then the share of
    // the height gives one.
    const share = (y: number) => Math.round(((y - box.top) / box.height) * length);
    const first = offsetAt(left, top) ?? share(top);
    const last = offsetAt(right, bottom) ?? share(bottom);
    return [Math.min(first, last), Math.max(first, last)];
  };

  /** Paints the part that shows first, then the text after it and the
   *  text before it, with half of the ranges that are left each. */
  const paintAround = (first: number, last: number) => {
    clear();
    const margin = Math.max(MARGIN_CHARS, last - first);
    shownFrom = first;
    shownTo = last;
    to = add(first, last, true, PAINT_RANGES);
    from = first;
    if (to < last) return;
    to = add(
      last,
      Math.min(length, last + 2 * margin),
      true,
      painted.length + (PAINT_RANGES - painted.length) / 2,
    );
    from = add(Math.max(0, first - margin), first, false, PAINT_RANGES);
  };

  const update = () => {
    const shown = visible();
    if (shown === undefined) return;
    const [first, last] = shown;
    // Paint again only when the part that shows went half of the way to an
    // end of the span that has its ranges.
    const inside =
      painted.length > 0 &&
      first >= from + (from === 0 ? 0 : (shownFrom - from) / 2) &&
      last <= to - (to === length ? 0 : (to - shownTo) / 2);
    if (!inside) paintAround(first, last);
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
