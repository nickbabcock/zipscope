// The HTML parser, with the scripts in JavaScript or JSON and the styles
// in CSS. A script of another type (a template) shows plain.
import type { Parser } from "@lezer/common";
import { parser as css } from "@lezer/css";
import { configureNesting, parser as html } from "@lezer/html";
import { parser as javascript } from "@lezer/javascript";
import { parser as json } from "@lezer/json";

/** The JavaScript MIME types of the MIME Sniffing standard. */
const JAVASCRIPT_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/** The named character references that a type can have. */
const NAMED: Record<string, string> = { amp: "&", plus: "+", sol: "/", period: ".", hyphen: "-" };

/** Decodes the character references of an attribute value: the parser
 *  gives the value as it is in the source. */
function decode(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));?/gi, (whole, hex, decimal, name) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name]! : whole;
    const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** The type of a script: the value of its `type` attribute in any case of
 *  letters, decoded, without parameters, in lower case. Undefined with
 *  none. */
function typeOf(attrs: Record<string, string>): string | undefined {
  for (const [name, value] of Object.entries(attrs)) {
    if (name.toLowerCase() === "type") {
      return decode(value).split(";", 1)[0]!.trim().toLowerCase();
    }
  }
  return undefined;
}

/** A script with no type, an empty type, a JavaScript type or "module". */
const isScript = (attrs: Record<string, string>) => {
  const type = typeOf(attrs);
  return type === undefined || type === "" || type === "module" || JAVASCRIPT_TYPES.has(type);
};

/** JSON, a type with the `+json` suffix, import maps and speculation
 *  rules. */
const isJson = (attrs: Record<string, string>) => {
  const type = typeOf(attrs);
  return (
    type !== undefined &&
    (type === "importmap" ||
      type === "speculationrules" ||
      /^(?:application|text)\/json$|^[\w.+-]+\/[\w.+-]+\+json$/.test(type))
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
