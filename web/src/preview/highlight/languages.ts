// The languages that the preview highlights, and how a name picks one.
// This file has no DOM code and loads no parser, so the UI can use it to
// decide if a text needs the highlight worker.

export type LanguageId =
  | "cpp"
  | "css"
  | "go"
  | "html"
  | "java"
  | "javascript"
  | "json"
  | "jsx"
  | "lezer"
  | "markdown"
  | "php"
  | "python"
  | "rust"
  | "sass"
  | "scss"
  | "tsx"
  | "typescript"
  | "xml"
  | "yaml";

const EXTENSIONS: Record<string, LanguageId> = {
  // C and C++ share one parser.
  c: "cpp",
  h: "cpp",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  hh: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  inl: "cpp",
  ipp: "cpp",
  css: "css",
  go: "go",
  htm: "html",
  html: "html",
  shtml: "html",
  xhtml: "html",
  java: "java",
  cjs: "javascript",
  js: "javascript",
  mjs: "javascript",
  geojson: "json",
  ipynb: "json",
  json: "json",
  jsonc: "json",
  map: "json",
  webmanifest: "json",
  jsx: "jsx",
  grammar: "lezer",
  markdown: "markdown",
  md: "markdown",
  mdown: "markdown",
  mkd: "markdown",
  php: "php",
  phtml: "php",
  py: "python",
  pyi: "python",
  pyw: "python",
  rs: "rust",
  sass: "sass",
  scss: "scss",
  tsx: "tsx",
  cts: "typescript",
  mts: "typescript",
  // A binary file named .ts (an MPEG stream) shows as hex: the bytes
  // decide that before the name picks a language.
  ts: "typescript",
  atom: "xml",
  csproj: "xml",
  fxml: "xml",
  gpx: "xml",
  iml: "xml",
  kml: "xml",
  nuspec: "xml",
  plist: "xml",
  pom: "xml",
  props: "xml",
  resx: "xml",
  rss: "xml",
  svg: "xml",
  targets: "xml",
  tld: "xml",
  vbproj: "xml",
  wsdl: "xml",
  xaml: "xml",
  xib: "xml",
  xml: "xml",
  xsd: "xml",
  xsl: "xml",
  xslt: "xml",
  xul: "xml",
  yaml: "yaml",
  yml: "yaml",
};

/** Base names that pick a language: a dotfile has no extension. */
const NAMES: Record<string, LanguageId> = {
  ".babelrc": "json",
  ".eslintrc": "json",
  ".prettierrc": "json",
  ".swcrc": "json",
  "composer.lock": "json",
};

/** The interpreters of a `#!` line. */
const INTERPRETERS: Record<string, LanguageId> = {
  bun: "javascript",
  deno: "typescript",
  node: "javascript",
  php: "php",
  python: "python",
  python2: "python",
  python3: "python",
};

/** The words of a Markdown fence that are not an extension. */
const FENCES: Record<string, LanguageId> = {
  golang: "go",
  javascript: "javascript",
  python: "python",
  rust: "rust",
  typescript: "typescript",
};

/** The short options of env that take an argument: `-u NAME`, `-C DIR`,
 *  `-P PATH` and `-a ARGV0`. */
const ENV_ARGUMENT = new Set(["u", "C", "P", "a"]);

/** True when an option word of env takes the next word as its argument:
 *  `--unset`, `--chdir`, or a group whose first option with an argument is
 *  its last letter (`-iu NAME`; in `-uCC` the argument is `CC`). */
function takesNext(word: string): boolean {
  if (word === "--unset" || word === "--chdir" || word === "--argv0") return true;
  if (word.startsWith("--")) return false;
  for (let index = 1; index < word.length; index++) {
    if (ENV_ARGUMENT.has(word[index]!)) return index === word.length - 1;
  }
  return false;
}

/** The escapes of `env -S` that stand for one character. */
const ESCAPES: Record<string, string> = { f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

/**
 * The words of a `#!` line, as `env -S` splits its string: at spaces and
 * tabs, but not in quotes. Single quotes keep all but `\\` and `\'`. A
 * backslash escape stands for a character (`\n`, `\"`, `\\`), and `\_` for
 * a space: out of quotes it ends the word.
 */
function splitWords(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let quote: string | undefined;
  const end = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    if (quote === undefined && (char === " " || char === "\t")) {
      end();
    } else if (quote === undefined && (char === '"' || char === "'")) {
      quote = char;
      word ??= "";
    } else if (char === quote) {
      quote = undefined;
    } else if (char === "\\" && at + 1 < line.length) {
      const next = line[++at]!;
      if (quote === "'" && next !== "\\" && next !== "'") word = `${word ?? ""}\\${next}`;
      // `\c` ends the string.
      else if (next === "c" && quote === undefined) break;
      else if (next === "_" && quote === undefined) end();
      else if (next === "_") word = `${word ?? ""} `;
      else word = (word ?? "") + (Object.hasOwn(ESCAPES, next) ? ESCAPES[next]! : next);
    } else {
      word = (word ?? "") + char;
    }
  }
  end();
  return words;
}

/** The command of the words after env: the first word that is not an
 *  option, an argument of an option or a variable (`NAME=value`). `-S`
 *  splits its string into words, also when the string is in the same word
 *  (`-Spython3`), and so does `--split-string`. */
function envCommand(words: string[]): string | undefined {
  const queue = [...words];
  while (queue.length > 0) {
    const word = queue.shift()!;
    if (word.startsWith("-") && !word.startsWith("--")) {
      const split = /^-[^uCPa]*?S(.*)$/.exec(word);
      // `-S` takes the rest of its word, or else the next word, and splits it.
      if (split !== null) queue.unshift(...splitWords(split[1] || (queue.shift() ?? "")));
      else if (takesNext(word)) queue.shift();
    } else if (word.startsWith("--split-string=")) {
      queue.unshift(...splitWords(word.slice("--split-string=".length)));
    } else if (word === "--split-string") {
      queue.unshift(...splitWords(queue.shift() ?? ""));
    } else if (word.startsWith("--")) {
      if (takesNext(word)) queue.shift();
    } else if (!word.includes("=")) {
      return word;
    }
  }
  return undefined;
}

/**
 * The arguments that env gets from the rest of a `#!` line. Linux gives
 * all of the rest as one argument: env reads `-S` (also after other
 * options in its group, `-iS`) or `--split-string=` at its start, and
 * splits the string after it. With no such option, the words at spaces,
 * as other systems give them.
 */
function envArguments(rest: string): string[] {
  const text = rest.trimStart();
  const short = /^-([^\s\-uCPa]*)S/.exec(text);
  if (short !== null) {
    const group = short[1] === "" ? [] : [`-${short[1]}`];
    return [...group, ...splitWords(text.slice(short[0].length))];
  }
  if (text.startsWith("--split-string=")) return splitWords(text.slice("--split-string=".length));
  return text.split(/[ \t]+/).filter((word) => word !== "");
}

/** The value of an own key of `table`, never of a key of Object. */
const own = (table: Record<string, LanguageId>, key: string): LanguageId | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/**
 * The language of an entry, from its name, else from a `#!` line at the
 * start of its text. Undefined when the preview shows the text plain.
 * A name from the archive can use `\` as the folder separator.
 */
export function languageOf(name: string, text: string): LanguageId | undefined {
  const base = name
    .slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1)
    .toLowerCase();
  const named = own(NAMES, base);
  if (named !== undefined) return named;
  const dot = base.lastIndexOf(".");
  if (dot > 0) {
    const byExtension = own(EXTENSIONS, base.slice(dot + 1));
    if (byExtension !== undefined) return byExtension;
  }
  const shebang = /^#![ \t]*([^\r\n]*)/.exec(text.slice(0, 256));
  if (shebang === null) return undefined;
  const line = shebang[1]!;
  let command = /^\S+/.exec(line)?.[0];
  // `#!/usr/bin/env python3` names the interpreter after env, also after
  // its options and variables: `#!/usr/bin/env -S deno run`.
  if (command?.slice(command.lastIndexOf("/") + 1) === "env") {
    command = envCommand(envArguments(line.slice(command.length)));
  }
  if (command === undefined) return undefined;
  return own(INTERPRETERS, command.slice(command.lastIndexOf("/") + 1));
}

/** The language of the info string of a fenced code block in Markdown,
 *  from its first word: "rust", "ts title=a.ts" or "{.python}". */
export function fenceLanguage(info: string): LanguageId | undefined {
  const word = /^[\s{.]*([\w+#-]+)/.exec(info)?.[1]?.toLowerCase();
  if (word === undefined) return undefined;
  return own(FENCES, word) ?? own(EXTENSIONS, word);
}
