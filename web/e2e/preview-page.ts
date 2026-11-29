// Opens an archive of entries and previews one of them: the steps that the
// preview specs share.
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { contentZip } from "./content-zip";
import type { ContentEntry } from "./content-zip";
import { openArchive, waitForOutcome } from "./listing";

/** Opens an archive of `entries` (written to a file of the test) at
 *  1440 x 900, and waits until it is listed. */
export async function openEntries(
  page: Page,
  entries: ContentEntry[],
  file: string,
): Promise<void> {
  const path = test.info().outputPath(file);
  writeFileSync(path, contentZip(entries));
  await page.goto("/");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openArchive(page, path);
  const result = await waitForOutcome(page);
  expect(result.outcome, result.status).toBe("complete");
}

/** Double-clicks the table row of an entry, which opens its preview (a
 *  click only selects it). */
export async function previewEntry(page: Page, label: string): Promise<void> {
  await page.locator('#list-viewport [data-part="label"]', { hasText: label }).first().dblclick();
}
