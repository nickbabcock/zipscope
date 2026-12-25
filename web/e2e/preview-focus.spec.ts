// The keyboard in the content of the preview: a tab stop with a name and
// the focus ring, from which the keys scroll and close.
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openEntries, previewEntry } from "./preview-page";

/** The colors of the 2 px at the left and at the right side of `control`, at
 *  half its height, from a screenshot. */
async function sides(page: Page, control: Locator): Promise<string[]> {
  const shot = (await control.screenshot()).toString("base64");
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [0, 1, image.width - 2, image.width - 1].map((x) =>
      context.getImageData(x, image.height >> 1, 1, 1).data.join(),
    );
  }, shot);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the content of the preview is a named tab stop with the focus ring (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openEntries(
      page,
      [{ name: "a/long.txt", data: Buffer.from("line\n".repeat(500)) }],
      "focus.zip",
    );
    await previewEntry(page, "long.txt");
    await expect(page.locator("#preview-text")).toBeVisible();
    const content = page.getByRole("region", { name: "Contents of a/long.txt" });
    const close = page.locator("#preview-close");
    const ring = (control: Locator) =>
      control.evaluate((element) => {
        const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(element);
        return { outlineColor, outlineStyle, outlineWidth };
      });

    await close.focus();
    await page.keyboard.press("Tab");
    await expect(content).toBeFocused();
    const shown = await ring(content);
    expect(shown).toMatchObject({ outlineStyle: "solid", outlineWidth: "2px" });
    // The pane cuts a ring that is outside the edge.
    await expect(content).toHaveCSS("outline-offset", "-2px");
    await page.keyboard.press("Shift+Tab");
    await expect(close).toBeFocused();
    expect(await ring(close)).toEqual(shown);
    await page.keyboard.press("Tab");

    await page.keyboard.press("PageDown");
    await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#preview-pane")).toHaveCount(0);
  });

  // More than 5000 lines do not wrap, and have a fade at the right edge.
  test(`the fade of a long text does not cover the focus ring (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openEntries(
      page,
      [{ name: "fade.txt", data: Buffer.from("line\n".repeat(5200)) }],
      "fade.zip",
    );
    await previewEntry(page, "fade.txt");
    await expect(page.locator("#preview-text")).toHaveCSS("white-space", "pre");
    await page.locator("#preview-close").focus();
    await page.keyboard.press("Tab");
    const content = page.locator("#preview-content");
    await expect(content).toBeFocused();
    const colors = await sides(page, content);
    expect(colors).toEqual(Array(4).fill(colors[0]));
  });
}

test("Escape closes the preview after a click in its text", async ({ page }) => {
  await openEntries(page, [{ name: "note.txt", data: Buffer.from("a line\n") }], "click.zip");
  await previewEntry(page, "note.txt");
  await page.locator("#preview-text").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview-pane")).toHaveCount(0);
});
