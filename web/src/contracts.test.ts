// Compares the values of contracts.ts with the values of the Rust crates, which
// `mise run gen:contract` writes to target/contract.json
// (crates/read/examples/contract.rs). It finds only what that file lists. A
// vitest run without `mise run test:web` needs that task first, or it reads old
// values.
import { expect, test } from "vitest";
import * as contracts from "./contracts";
import { COLUMN_LAYOUT, HEALTH_FIELDS, HealthField } from "./contracts";
import { alwaysMarked, isJoiner, isVariation } from "./label";

/** The exports that the Rust side must write. The list is here too, so a name
 *  that is no longer in the Rust example fails the test. */
const SHARED: (keyof typeof contracts)[] = [
  "LAYOUT_VERSION",
  "PAGE_ROWS",
  "PAGE_BYTES",
  "CHUNK_BITS",
  "CHUNK_BYTES",
  "NONE",
  "FOLDER_TAG",
  "FOLDER_RECORD_BYTES",
  "ROLLUP_RECORD_BYTES",
  "TREE_RECORD_WORDS",
  "SORT_DESCENDING",
  "LARGEST_FILES",
  "HEALTH_FIELDS",
  "EXTRACT_CONFIRM_RATIO",
  "EXTRACT_RATIO_MIN_BYTES",
  "TreeOrder",
  "State",
  "NameSource",
  "TimeKind",
  "Encryption",
  "Marks",
  "HealthField",
  "TreeInfo",
  "SortColumn",
  "LocalMismatch",
  "RegionKind",
  "RegionLabel",
  "Zip64Use",
  "ExtractSkip",
  "Renamed",
];

/** The first and the last code point of each range that matches. */
function ranges(matches: (code: number) => boolean): [number, number][] {
  const list: [number, number][] = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    if (!matches(code)) continue;
    const last = list[list.length - 1];
    if (last !== undefined && last[1] + 1 === code) last[1] = code;
    else list.push([code, code]);
  }
  return list;
}

test("contracts.ts has the values of the Rust crates", async () => {
  const response = await fetch(new URL("../../target/contract.json", import.meta.url));
  const { layout, columns, marked, attached, ...groups } = await response.json();
  const web: Record<string, unknown> = contracts;
  expect(Object.fromEntries(SHARED.map((name) => [name, web[name]]))).toEqual({
    ...layout,
    ...groups,
  });
  expect(COLUMN_LAYOUT.map((c) => [c.name[0]!.toUpperCase() + c.name.slice(1), c.width])).toEqual(
    columns,
  );
  expect(ranges(alwaysMarked)).toEqual(marked);
  expect(ranges((code) => isJoiner(code) || isVariation(code))).toEqual(attached);
});

test("the health fields use each index one time", () => {
  const indexes = Object.values(HealthField).flatMap((index) =>
    // The counts of the six encryption kinds.
    index === HealthField.ENCRYPTED ? [0, 1, 2, 3, 4, 5].map((kind) => index + kind) : [index],
  );
  expect(indexes.toSorted((a, b) => a - b)).toEqual([...Array(HEALTH_FIELDS).keys()]);
});
