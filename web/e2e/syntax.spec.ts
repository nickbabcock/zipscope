// Syntax colors of the text preview: the highlight worker parses the text,
// and the preview paints the tokens as CSS highlights on the text nodes.
// The tests check the registry, the colors that the built stylesheet gives
// and the pixels on the screen.
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { contentZip } from "./content-zip";
import type { ContentEntry } from "./content-zip";
import { openArchive, waitForOutcome } from "./listing";

async function open(page: Page, entries: ContentEntry[], file = "syntax.zip") {
  const path = test.info().outputPath(file);
  writeFileSync(path, contentZip(entries));
  await page.goto("/");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openArchive(page, path);
  const result = await waitForOutcome(page);
  expect(result.outcome, result.status).toBe("complete");
}

async function preview(page: Page, label: string) {
  await page.locator('#list-viewport [data-part="label"]', { hasText: label }).first().dblclick();
}

/** The count of ranges of each syntax highlight of the window. */
function ranges(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const [name, highlight] of CSS.highlights) out[name] = highlight.size;
    return out;
  });
}

const total = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, count) => sum + count, 0);

/** The texts of the ranges of one highlight, in order. */
function painted(page: Page, name: string): Promise<string[]> {
  return page.evaluate((highlightName) => {
    const highlight = CSS.highlights.get(highlightName);
    if (highlight === undefined) return [];
    return [...highlight].map((range) => {
      const text = range.startContainer.textContent ?? "";
      return text.slice(range.startOffset, range.endOffset);
    });
  }, name);
}

/** The pixels of a screenshot of `selector`, read in the page. */
async function hasColor(page: Page, selector: string, rgb: [number, number, number]) {
  const shot = (await page.locator(selector).screenshot()).toString("base64");
  return page.evaluate(
    async ([png, [r, g, b]]) => {
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, image.width, image.height).data;
      // Text is anti-aliased: a few pixels near the color are enough.
      let near = 0;
      for (let at = 0; at < data.length; at += 4) {
        const distance =
          Math.abs(data[at]! - r) + Math.abs(data[at + 1]! - g) + Math.abs(data[at + 2]! - b);
        if (distance < 40) near++;
      }
      return near >= 10;
    },
    [shot, rgb] as const,
  );
}

const json = '{\n  "name": "zipscope",\n  "private": true,\n  "count": 12\n}\n';

test("colors a JSON entry, and the text stays plain text", async ({ page }) => {
  await open(page, [{ name: "package.json", data: Buffer.from(json) }]);
  await preview(page, "package.json");
  const text = page.locator("#preview-text");
  await expect(text).toHaveText(json);
  await expect.poll(async () => (await ranges(page))["zs-name"] ?? 0).toBe(3);
  expect(await painted(page, "zs-name")).toEqual(['"name"', '"private"', '"count"']);
  expect(await painted(page, "zs-string")).toEqual(['"zipscope"']);
  expect(await painted(page, "zs-literal")).toEqual(["true", "12"]);
  // The built stylesheet gives each highlight its color: blue-700 for names.
  const line = text.locator("> div").nth(1);
  const color = await line.evaluate(
    (element) => getComputedStyle(element, "::highlight(zs-name)").color,
  );
  expect(color).toBe("rgb(25, 60, 184)");
  // And the screen shows it.
  expect(await hasColor(page, "#preview-text", [25, 60, 184])).toBe(true);
  // The DOM has only the text: one text node for each line.
  expect(await text.locator("span").count()).toBe(0);
});

test("a text with no language has no colors, and a new entry drops the old colors", async ({
  page,
}) => {
  await open(page, [
    { name: "a.json", data: Buffer.from(json) },
    { name: "b.txt", data: Buffer.from('"name": true\n') },
    { name: "c.rs", data: Buffer.from('fn main() { let s = "x"; }\n') },
  ]);
  await preview(page, "a.json");
  await expect.poll(async () => total(await ranges(page))).toBeGreaterThan(0);
  await preview(page, "b.txt");
  await expect(page.locator("#preview-text")).toHaveText('"name": true\n');
  await expect.poll(async () => total(await ranges(page))).toBe(0);
  await preview(page, "c.rs");
  await expect.poll(async () => painted(page, "zs-keyword")).toEqual(["fn", "let"]);
  expect(await painted(page, "zs-name")).toEqual([]);
});

test("a parse that ends after the preview moved on paints nothing", async ({ page }) => {
  await open(page, [
    { name: "a.json", data: Buffer.from('{"old": 1}\n') },
    { name: "b.txt", data: Buffer.from("plain\n") },
    { name: "c.rs", data: Buffer.from("fn main() {}\n") },
  ]);
  // Hold the script of the highlight worker, so its first parse ends only
  // after the preview shows another entry.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let requested = false;
  await page.route(/\/assets\/worker-[^/]+\.js$/, async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  await preview(page, "a.json");
  await expect.poll(() => requested).toBe(true);
  await preview(page, "b.txt");
  await expect(page.locator("#preview-text")).toHaveText("plain\n");
  release();
  await preview(page, "c.rs");
  await expect.poll(async () => painted(page, "zs-keyword")).toEqual(["fn"]);
  // The parse of a.json never paints, also not in the text of c.rs.
  expect(await painted(page, "zs-name")).toEqual([]);
  expect(await painted(page, "zs-literal")).toEqual([]);
});

test("a selection copies the text alone, as in a text with no colors", async ({ page }) => {
  await open(page, [
    { name: "package.json", data: Buffer.from(json) },
    { name: "package.txt", data: Buffer.from(json) },
  ]);
  const selectAll = () =>
    page.locator("#preview-text").evaluate((element) => {
      getSelection()!.selectAllChildren(element);
      return getSelection()!.toString();
    });
  await preview(page, "package.txt");
  await expect(page.locator("#preview-text")).toHaveText(json);
  const plain = await selectAll();
  await preview(page, "package.json");
  await expect.poll(async () => total(await ranges(page))).toBeGreaterThan(0);
  expect(await selectAll()).toBe(plain);
  expect(plain).toContain('"private": true');
});

/** The lowest and the highest offset of the ranges of a highlight, and
 *  their count, in the text of their nodes from the start of the text. */
function span(page: Page, name: string) {
  return page.evaluate((highlightName) => {
    const root = document.querySelector("#preview-text")!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const bases = new Map<Node, number>();
    let length = 0;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      bases.set(node, length);
      length += (node as Text).length;
    }
    let low = Infinity;
    let high = 0;
    let count = 0;
    for (const range of CSS.highlights.get(highlightName) ?? []) {
      const base = bases.get(range.startContainer) ?? NaN;
      low = Math.min(low, base + range.startOffset);
      high = Math.max(high, base + range.endOffset);
      count++;
    }
    return { low, high, count, length };
  }, name);
}

const scrollTo = (page: Page, share: number) =>
  page.locator("#preview-content").evaluate((element, value) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * value;
  }, share);

test("a long text gets colors where it shows, also after Load more", async ({ page }) => {
  // More than 5000 lines, so the text is one text node, and more than the
  // first read (1 MiB).
  const line = '{"key": "value", "n": 1},\n';
  const body = `[\n${line.repeat(60_000)}0]\n`;
  await open(page, [{ name: "long.json", data: Buffer.from(body), method: 0 }]);
  await preview(page, "long.json");
  await expect(page.locator("#preview-more")).toBeVisible();
  // Only the ranges near the top: far fewer than the 80 000 tokens.
  await expect.poll(async () => (await span(page, "zs-name")).count).toBeGreaterThan(100);
  const top = await span(page, "zs-name");
  expect(top.low).toBeLessThan(100);
  expect(top.high).toBeLessThan(100_000);
  // The ranges follow the scroll.
  await scrollTo(page, 1);
  await expect.poll(async () => (await span(page, "zs-name")).high).toBeGreaterThan(1_000_000);
  expect((await span(page, "zs-name")).low).toBeGreaterThan(900_000);
  // The one text node shows the colors.
  expect(await hasColor(page, "#preview-content", [25, 60, 184])).toBe(true);
  await page.locator("#preview-more").click();
  await expect.poll(async () => (await span(page, "zs-name")).length).toBe(body.length);
  await scrollTo(page, 1);
  await expect.poll(async () => (await span(page, "zs-name")).high).toBeGreaterThan(1_500_000);
});

test("a minified line gets colors where it shows", async ({ page }) => {
  // One line of about 1 MiB: one text node that wraps.
  const body = `[${'{"key":"value","n":1},'.repeat(45_000)}0]`;
  await open(page, [{ name: "app.min.json", data: Buffer.from(body), method: 0 }]);
  await preview(page, "app.min.json");
  await expect.poll(async () => (await span(page, "zs-name")).count).toBeGreaterThan(100);
  expect((await span(page, "zs-name")).high).toBeLessThan(100_000);
  await scrollTo(page, 0.5);
  await expect
    .poll(async () => {
      const shown = await span(page, "zs-name");
      return shown.low < body.length / 2 && shown.high > body.length / 2;
    })
    .toBe(true);
  expect(await hasColor(page, "#preview-content", [25, 60, 184])).toBe(true);
});

test("the popup paints in its own window", async ({ page }) => {
  await open(page, [
    { name: "a.json", data: Buffer.from(json) },
    { name: "b.rs", data: Buffer.from("fn main() {}\n") },
  ]);
  await preview(page, "a.json");
  await expect.poll(async () => (await ranges(page))["zs-name"] ?? 0).toBe(3);
  const popupEvent = page.waitForEvent("popup");
  await page.locator("#preview-popout").click();
  const popup = await popupEvent;
  await expect(popup.locator("#preview-text")).toHaveText(json);
  await expect.poll(async () => (await ranges(popup))["zs-name"] ?? 0).toBe(3);
  // The pane preview closed, so the app window has no ranges.
  await expect.poll(async () => total(await ranges(page))).toBe(0);
  expect(await hasColor(popup, "#preview-text", [25, 60, 184])).toBe(true);
  // The popup follows the selection.
  await page.locator("#list-viewport").focus();
  await page.keyboard.press("ArrowDown");
  await expect(popup.locator("#preview-text")).toHaveText("fn main() {}\n");
  await expect.poll(async () => painted(popup, "zs-keyword")).toEqual(["fn"]);
  expect(await painted(popup, "zs-name")).toEqual([]);
});
