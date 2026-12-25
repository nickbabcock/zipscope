// The keyboard in the content of the preview: a tab stop with a name and
// the focus ring, from which the keys scroll and close.
import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { openEntries, previewEntry } from "./preview-page";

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
}

test("Escape closes the preview after a click in its text", async ({ page }) => {
  await openEntries(page, [{ name: "note.txt", data: Buffer.from("a line\n") }], "click.zip");
  await previewEntry(page, "note.txt");
  await page.locator("#preview-text").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview-pane")).toHaveCount(0);
});
