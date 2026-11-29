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

/** The named character references of the signs that a type of script
 *  that this file knows can have, or that end or trim one: another sign
 *  leaves a type that matches nothing, decoded or not. A letter or a digit
 *  has no name. */
const NAMED: Record<string, string> = {
  Tab: "\t",
  NewLine: "\n",
  excl: "!",
  num: "#",
  dollar: "$",
  amp: "&",
  AMP: "&",
  plus: "+",
  period: ".",
  sol: "/",
  semi: ";",
  Hat: "^",
  lowbar: "_",
  UnderBar: "_",
};

/** The names of `NAMED` that decode without a semicolon, as in HTML. */
const LEGACY = new Set(["amp", "AMP"]);

/** Decodes the character references of an attribute value: the parser
 *  gives the value as it is in the source. */
function decode(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z]+)(;?))/gi,
    (whole, hex, decimal, name, semi) => {
      if (name !== undefined) {
        // Only the old names decode without a semicolon.
        const named = Object.hasOwn(NAMED, name) ? NAMED[name]! : undefined;
        return named !== undefined && (semi === ";" || LEGACY.has(name)) ? named : whole;
      }
      const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

/** A value without the ASCII white space at its ends, which is what HTML
 *  trims. A scan: a regular expression for the end would retry at each
 *  space of a run in the value. */
function trimAscii(value: string): string {
  const space = (at: number) => " \t\n\f\r".includes(value[at]!);
  let from = 0;
  let to = value.length;
  while (from < to && space(from)) from++;
  while (to > from && space(to - 1)) to--;
  return value.slice(from, to);
}

/** The type of a script: the value of its `type` attribute in any case of
 *  letters, decoded, without parameters, in lower case. Undefined with
 *  none. */
function typeOf(attrs: Record<string, string>): string | undefined {
  for (const [name, value] of Object.entries(attrs)) {
    if (name.toLowerCase() === "type") {
      return trimAscii(decode(value).split(";", 1)[0]!).toLowerCase();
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
      /^(?:application|text)\/json$|^[\w!#$&^.+-]+\/[\w!#$&^.+-]+\+json$/.test(type))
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
