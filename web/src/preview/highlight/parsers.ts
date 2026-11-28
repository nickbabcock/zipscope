// Loads the Lezer parser of each language, in a chunk of its own, so the
// highlight worker loads only the parsers that it uses.
import type { Parser } from "@lezer/common";
import type { LanguageId } from "./languages";
import type { MarkdownMode } from "./markdown";

/** The languages that have a parser of their own. Markdown parses its
 *  code blocks apart: see `tokens.ts`. */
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

/** Loads a Markdown parser. Each loads one time. */
export function loadMarkdown(mode: MarkdownMode): Promise<Parser> {
  let loading = markdownCache.get(mode);
  if (loading === undefined) {
    loading = import("./markdown").then((m) => m.markdownParser(mode));
    loading.catch(() => markdownCache.delete(mode));
    markdownCache.set(mode, loading);
  }
  return loading;
}

const markdownCache = new Map<MarkdownMode, Promise<Parser>>();
