// The HTML parser, with the scripts in JavaScript or JSON and the styles
// in CSS. A script of another type (a template) shows plain.
import type { Parser } from "@lezer/common";
import { parser as css } from "@lezer/css";
import { configureNesting, parser as html } from "@lezer/html";
import { parser as javascript } from "@lezer/javascript";
import { parser as json } from "@lezer/json";

const typeOf = (attrs: Record<string, string>) => attrs.type?.trim().toLowerCase();

/** No type, a JavaScript type or "module". */
const isScript = (attrs: Record<string, string>) => {
  const type = typeOf(attrs);
  return (
    type === undefined ||
    type === "" ||
    /^(?:module|(?:text|application)\/(?:java|ecma)script)$/.test(type)
  );
};

/** JSON, JSON-LD and import maps. */
const isJson = (attrs: Record<string, string>) => {
  const type = typeOf(attrs);
  return (
    type !== undefined &&
    /^(?:importmap|speculationrules|application\/(?:[\w.+-]+\+)?json)$/.test(type)
  );
};

export function htmlParser(): Parser {
  return html.configure({
    wrap: configureNesting([
      { tag: "script", attrs: isScript, parser: javascript },
      { tag: "script", attrs: isJson, parser: json },
      { tag: "style", parser: css },
    ]),
  });
}
