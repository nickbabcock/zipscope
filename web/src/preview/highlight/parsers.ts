// Loads the Lezer parser of each language, in a chunk of its own, so the
// highlight worker loads only the parsers that it uses.
import type { Parser } from "@lezer/common";
import type { LanguageId } from "./languages";

/** The languages that have a parser of their own. The parser of Markdown
 *  needs the parsers of its code blocks at once: see `loadMarkdown`. */
export type PlainLanguage = Exclude<LanguageId, "markdown">;

const LOADERS: Record<PlainLanguage, () => Promise<Parser>> = {
  cpp: () => import("@lezer/cpp").then((m) => m.parser),
  css: () => import("@lezer/css").then((m) => m.parser),
  go: () => import("@lezer/go").then((m) => m.parser),
  html: () => import("./html").then((m) => m.htmlParser()),
  java: () => import("@lezer/java").then((m) => m.parser),
  javascript: () => import("@lezer/javascript").then((m) => m.parser),
  json: () => import("@lezer/json").then((m) => m.parser),
  jsx: () => import("@lezer/javascript").then((m) => m.parser.configure({ dialect: "jsx" })),
  lezer: () => import("@lezer/lezer").then((m) => m.parser),
  php: () => import("./php").then((m) => m.phpParser()),
  python: () => import("@lezer/python").then((m) => m.parser),
  rust: () => import("@lezer/rust").then((m) => m.parser),
  sass: () => import("@lezer/sass").then((m) => m.parser.configure({ dialect: "indented" })),
  scss: () => import("@lezer/sass").then((m) => m.parser),
  tsx: () => import("@lezer/javascript").then((m) => m.parser.configure({ dialect: "ts jsx" })),
  typescript: () => import("@lezer/javascript").then((m) => m.parser.configure({ dialect: "ts" })),
  xml: () => import("@lezer/xml").then((m) => m.parser),
  yaml: () => import("@lezer/yaml").then((m) => m.parser),
};

const cache = new Map<PlainLanguage, Promise<Parser>>();

/** Loads the parser of a language. Each loads one time; a load that
 *  failed can try again. */
export function loadParser(id: PlainLanguage): Promise<Parser> {
  let loading = cache.get(id);
  if (loading === undefined) {
    loading = LOADERS[id]();
    loading.catch(() => cache.delete(id));
    cache.set(id, loading);
  }
  return loading;
}

/** Loads the Markdown parser, with the parsers of the code blocks and the
 *  parser of its HTML. */
export function loadMarkdown(
  code: ReadonlyMap<LanguageId, Parser>,
  html?: Parser,
): Promise<Parser> {
  return import("./markdown").then((m) => m.markdownParser(code, html));
}
