// The PHP parser. The text outside `<?php ?>` is HTML.
import type { Parser } from "@lezer/common";
import { parseMixed } from "@lezer/common";
import { parser as php } from "@lezer/php";
import { htmlParser } from "./html";

export function phpParser(): Parser {
  const html = htmlParser();
  return php.configure({
    wrap: parseMixed((node) =>
      node.type.isTop ? { parser: html, overlay: (child) => child.type.name === "Text" } : null,
    ),
  });
}
