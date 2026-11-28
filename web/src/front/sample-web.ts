// The web assets of the demo app: the JavaScript chunks, the stylesheets and
// the HTML shell, as a bundler writes them. Most chunks are minified, as in a
// real release build. One chunk in four is readable, so that the preview of
// the sample also shows plain code. Each file comes from small templates that
// the seeded `Content` fills with names and values.
import { pascal, plural, WORDS } from "./sample-content";
import type { Content } from "./sample-content";

const BANNER = `/**
 * demo-app 2.4.0
 * (c) 2021-2026 The demo-app authors
 * Released under the Apache-2.0 license.
 */
`;

interface Part {
  text: string;
  kind: "code" | "string" | "comment";
}

/** The index after the string that starts at `i`. */
function stringEnd(source: string, i: number): number {
  const quote = source[i];
  let depth = 0;
  for (let j = i + 1; j < source.length; j++) {
    const next = source[j];
    if (next === "\\") j += 1;
    else if (quote === "`" && next === "$" && source[j + 1] === "{") depth += 1;
    else if (depth > 0 && next === "}") depth -= 1;
    else if (depth === 0 && next === quote) return j + 1;
  }
  return source.length;
}

/** Splits source text into code, strings and comments. A template literal
 *  is one string, with its `${}` parts. */
function split(source: string): Part[] {
  const out: Part[] = [];
  const special = /["'`]|\/[/*]/g;
  let start = 0;
  for (let match = special.exec(source); match !== null; match = special.exec(source)) {
    const i = match.index;
    const token = match[0];
    let end = source.length;
    if (token === "/*") end = source.indexOf("*/", i) + 2;
    else if (token === "//") end = source.includes("\n", i) ? source.indexOf("\n", i) : end;
    else end = stringEnd(source, i);
    if (start < i) out.push({ text: source.slice(start, i), kind: "code" });
    out.push({ text: source.slice(i, end), kind: token.length === 2 ? "comment" : "string" });
    start = special.lastIndex = end;
  }
  if (start < source.length) out.push({ text: source.slice(start), kind: "code" });
  return out;
}

const WORD = /[\w$]/;
/** CSS needs no space next to these characters. */
const CSS_BEFORE = /[{};:,>(]/;
const CSS_AFTER = /[{};:,>)]/;
const SHORTER: Record<string, string> = { true: "!0", false: "!1", undefined: "void 0" };

/** Removes what a minifier removes: the spaces it does not need, the
 *  comments other than `/*!` ones, and the last `;` or `,` of a block. */
function minify(source: string, css: boolean): string {
  const parts = split(source).filter((part) => part.kind !== "comment" || part.text[2] === "!");
  let out = "";
  // The last character of `out`. A read of `out` itself would flatten it.
  let before = "";
  parts.forEach((part, index) => {
    if (part.kind !== "code") {
      out += part.text;
      before = part.text.at(-1)!;
      return;
    }
    const text = css
      ? part.text
      : part.text.replace(/\b(true|false|undefined)\b/g, (word) => SHORTER[word]!);
    const after = parts[index + 1]?.text[0] ?? "";
    const squeezed = text.replace(/\s+/g, (space, offset: number) => {
      const prev = offset > 0 ? text[offset - 1]! : before;
      const next = text[offset + space.length] ?? after;
      if (prev === "" || next === "") return "";
      const keep = css
        ? !CSS_BEFORE.test(prev) && !CSS_AFTER.test(next)
        : WORD.test(prev) && WORD.test(next);
      return keep ? " " : "";
    });
    out += squeezed;
    before = squeezed.at(-1) ?? before;
  });
  return out.replace(/;(})|,([}\])])/g, "$1$2");
}

/** The names of a minifier, in its order. */
const SHORT = "etnrisoalcudhfpmgbvykwxjqzETNRISOALCUDHFPMGBVYKWXJQZ";

/** The short name number `index`: one letter, then two. */
function shortName(index: number): string {
  if (index < SHORT.length) return SHORT[index]!;
  return SHORT[index % 26]! + SHORT[Math.floor(index / 26) % SHORT.length]!;
}

/** The functions that each chunk imports from the entry chunk. */
const HELPERS = ["createSignal", "createEffect", "onCleanup", "h", "t", "request", "logger"];
const HELPER_SET = new Set(HELPERS);

type Piece = (c: Content, top: (name: string) => string, peers: readonly string[]) => string;

function value(c: Content): string {
  switch (c.int(0, 4)) {
    case 0:
      return String(c.int(0, 500));
    case 1:
      return `"${c.word()}"`;
    case 2:
      return String(c.chance(0.5));
    case 3:
      return "null";
    default:
      return `["${c.word()}", "${c.word()}"]`;
  }
}

// The code of a chunk. A name with `@` is a local or top-level name: the
// minified form gives it a short name. Other names are globals and
// properties, and stay.
const PIECES: Piece[] = [
  (c, top) => {
    const name = top(`${c.word().toUpperCase()}_DEFAULTS`);
    const keys = c.some(WORDS, c.int(3, 6)).map((key) => `  ${key}: ${value(c)},`);
    return `const ${name} = Object.freeze({\n${keys.join("\n")}\n});`;
  },
  (c, top) => {
    const n = c.word();
    return `async function ${top(`load${pascal(n)}`)}(@id, @options = {}) {
  const @response = await fetch(\`/api/v${c.int(1, 3)}/${plural(n)}/\${encodeURIComponent(@id)}\`, {
    headers: { Accept: "application/json" },
    signal: @options.signal,
  });
  if (!@response.ok) {
    throw new Error(\`Could not load the ${n} \${@id}: \${@response.status}\`);
  }
  return @response.json();
}`;
  },
  (c, top) => `class ${top(`${pascal(c.word())}Store`)} {
  #items = new Map();
  #listeners = new Set();

  get size() {
    return this.#items.size;
  }

  get(@key) {
    return this.#items.get(@key);
  }

  set(@key, @value) {
    this.#items.set(@key, @value);
    this.#emit("${c.word()}", @key);
  }

  delete(@key) {
    if (this.#items.delete(@key)) this.#emit("delete", @key);
  }

  subscribe(@listener) {
    this.#listeners.add(@listener);
    return () => this.#listeners.delete(@listener);
  }

  #emit(@type, @key) {
    for (const @listener of this.#listeners) @listener({ type: @type, key: @key });
  }
}`,
  (c, top) => `// Waits until the calls stop for a moment, then runs the last one.
function ${top(`schedule${pascal(c.word())}`)}(@callback, @wait = ${c.int(5, 40) * 10}) {
  let @timer = 0;
  return (...@args) => {
    clearTimeout(@timer);
    @timer = setTimeout(() => @callback(...@args), @wait);
  };
}`,
  (
    c,
    top,
  ) => `function ${top(`format${pascal(c.pick(["size", "bytes", "total", "rate"]))}`)}(@bytes) {
  if (@bytes < 1024) return \`\${@bytes} B\`;
  const @units = ["KiB", "MiB", "GiB", "TiB"];
  let @amount = @bytes / 1024;
  let @unit = 0;
  while (@amount >= 1024 && @unit < @units.length - 1) {
    @amount /= 1024;
    @unit += 1;
  }
  return \`\${@amount.toFixed(${c.int(0, 2)})} \${@units[@unit]}\`;
}`,
  (c, top) => {
    const n = c.word();
    const part = c.pick(["panel", "list", "toolbar", "dialog", "card", "menu"]);
    return `function ${top(`${pascal(n)}${pascal(part)}`)}(@props) {
  const [@open, @setOpen] = @createSignal(${c.chance(0.5)});
  const [@items, @setItems] = @createSignal([]);
  @createEffect(() => {
    const @controller = new AbortController();
    @request(\`/${plural(n)}?limit=${c.int(1, 20) * 10}\`, { signal: @controller.signal }).then(@setItems);
    @onCleanup(() => @controller.abort());
  });
  return @h(
    "section",
    { class: "${n}-${part}", "aria-label": @t("${pascal(n)} ${c.word()}") },
    @h("header", { class: "${n}-${part}__header", onClick: () => @setOpen(!@open()) }, @props.title),
    @open() ? @items().map((@item) => @h("${c.pick(["li", "div", "button"])}", { key: @item.id }, @item.${c.word()})) : null,
  );
}`;
  },
  (c, top, peers) => {
    const routes = c.some(peers, c.int(2, 5)).map((peer) => {
      const path = c.word();
      return `  { path: "/${path}", title: "${pascal(path)}", load: () => import("./${peer}") },`;
    });
    return `const ${top(`${c.word()}Routes`)} = [\n${routes.join("\n")}\n];`;
  },
  (c, top) => `function ${top(`on${pascal(c.word())}Keydown`)}(@event, @view) {
  if (@event.defaultPrevented || @event.isComposing) return;
  switch (@event.key) {
    case "ArrowDown":
      @view.move(1);
      break;
    case "ArrowUp":
      @view.move(-1);
      break;
    case "Home":
      @view.moveTo(0);
      break;
    case "End":
      @view.moveTo(@view.count - 1);
      break;
    case "Enter":
      @view.open${pascal(c.word())}(@view.selected);
      break;
    default:
      return;
  }
  @event.preventDefault();
}`,
  (c, top) => {
    const n = c.word();
    return `function ${top(`reduce${pascal(n)}`)}(@state, @action) {
  switch (@action.type) {
    case "${n}/load":
      return { ...@state, loading: true, error: null };
    case "${n}/loaded":
      return { ...@state, loading: false, ${plural(n)}: @action.${plural(n)} };
    case "${n}/failed":
      return { ...@state, loading: false, error: @action.error };
    default:
      return @state;
  }
}`;
  },
  (c, top) => {
    const store = plural(c.word());
    return `function ${top(`open${pascal(c.word())}Database`)}() {
  return new Promise((@resolve, @reject) => {
    const @open = indexedDB.open("demo-app-${c.word()}", ${c.int(1, 9)});
    @open.onupgradeneeded = () => {
      const @db = @open.result;
      if (!@db.objectStoreNames.contains("${store}")) {
        @db.createObjectStore("${store}", { keyPath: "id" });
      }
    };
    @open.onsuccess = () => @resolve(@open.result);
    @open.onerror = () => @reject(@open.error);
  });
}`;
  },
  (c, top) => {
    const n = c.word();
    const many = plural(n);
    return `const ${top(`${n.toUpperCase()}_MESSAGES`)} = {
  "${n}.empty": "No ${many} yet.",
  "${n}.loading": "Loading ${many}…",
  "${n}.failed": "Could not load the ${many}.",
  "${n}.count": "{count} ${many}",
  "${n}.${c.word()}": "${pascal(c.word())} the ${n}",
};`;
  },
  (
    c,
    top,
  ) => `function ${top(`sort${pascal(plural(c.word()))}`)}(@items, @key = "${c.word()}", @direction = 1) {
  const @collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...@items].sort((@a, @b) => @direction * @collator.compare(String(@a[@key]), String(@b[@key])));
}`,
  (c, top) => {
    const n = c.word();
    return `function ${top(`serve${pascal(n)}`)}(@handlers) {
  self.addEventListener("message", async (@event) => {
    const { id: @id, type: @type, payload: @payload } = @event.data;
    const @handler = @handlers[@type];
    if (!@handler) {
      self.postMessage({ id: @id, error: \`Unknown ${n} request: \${@type}\` });
      return;
    }
    try {
      self.postMessage({ id: @id, result: await @handler(@payload) });
    } catch (@error) {
      @logger.warn("The ${n} request failed", @error);
      self.postMessage({ id: @id, error: String(@error) });
    }
  });
}`;
  },
  (c, top) => {
    const name = `${pascal(c.word())}Error`;
    return `class ${top(name)} extends Error {
  constructor(@message, @options) {
    super(@message, @options);
    this.name = "${name}";
    this.code = "${c.word().toUpperCase()}_${c.word().toUpperCase()}";
  }
}`;
  },
  (c, top) => `// Yields one JSON value for each line of the stream.
async function* ${top(`read${pascal(plural(c.word()))}`)}(@stream) {
  const @reader = @stream.getReader();
  const @decoder = new TextDecoder();
  let @buffer = "";
  try {
    for (;;) {
      const { done: @done, value: @chunk } = await @reader.read();
      if (@done) break;
      @buffer += @decoder.decode(@chunk, { stream: true });
      let @newline;
      while ((@newline = @buffer.indexOf("\\n")) >= 0) {
        yield JSON.parse(@buffer.slice(0, @newline));
        @buffer = @buffer.slice(@newline + 1);
      }
    }
  } finally {
    @reader.releaseLock();
  }
}`,
  (c, top) => `// The least recently used entry goes first when the cache is full.
function ${top(`create${pascal(c.word())}Cache`)}(@limit = ${c.int(1, 16) * 32}) {
  const @entries = new Map();
  return {
    get(@key) {
      if (!@entries.has(@key)) return undefined;
      const @value = @entries.get(@key);
      @entries.delete(@key);
      @entries.set(@key, @value);
      return @value;
    },
    set(@key, @value) {
      @entries.delete(@key);
      @entries.set(@key, @value);
      if (@entries.size > @limit) @entries.delete(@entries.keys().next().value);
    },
  };
}`,
];

/** A JavaScript chunk of about `bytes` bytes. `peers` are the names of the
 *  other chunks: the first one is the chunk with the helpers. */
export function script(c: Content, bytes: number, peers: readonly string[], minified: boolean) {
  const short = new Map<string, string>();
  const tops = new Set<string>();
  const helpers = new Set<string>();
  let next = 0;
  const local = (name: string) => {
    let out = short.get(name);
    while (out === undefined || out === "do" || out === "if" || out === "in")
      out = shortName(next++);
    short.set(name, out);
    return out;
  };
  // A name that is already in the chunk gets a suffix, as Rollup does.
  const top = (name: string) => {
    let unique = name;
    for (let i = 1; tops.has(unique); i++) unique = `${name}$${i}`;
    tops.add(unique);
    return `@${unique}`;
  };
  const names = (code: string) =>
    code.replace(/@([\w$]+)/g, (_, name: string) => {
      if (HELPER_SET.has(name)) helpers.add(name);
      return minified ? local(name) : name;
    });

  const body: string[] = [];
  let length = 0;
  while (length < bytes) {
    let code = names(c.pick(PIECES)(c, top, peers.slice(1)));
    if (minified) code = minify(code, false);
    body.push(code);
    length += code.length + 2;
  }
  const used = HELPERS.filter((name) => helpers.has(name));
  const exported = [...tops];
  if (minified) {
    const as = (local: string, name: string) => (local === name ? name : `${local} as ${name}`);
    const imports = used.map((name) => as(shortName(HELPERS.indexOf(name) + 26), local(name)));
    const head = used.length > 0 ? `import{${imports.join(",")}}from"./${peers[0]}";` : "";
    const tail = `export{${exported.map((name, i) => as(local(name), shortName(i))).join(",")}};`;
    return `${head}${body.join("")}${tail}\n`;
  }
  const head = used.length > 0 ? `import { ${used.join(", ")} } from "./${peers[0]}";\n\n` : "";
  return `${BANNER}${head}${body.join("\n\n")}\n\nexport { ${exported.join(", ")} };\n`;
}

const DECLARATIONS = [
  "display: flex",
  "display: grid",
  "display: inline-flex",
  "flex-direction: column",
  "align-items: center",
  "justify-content: space-between",
  "gap: {px}",
  "padding: {px} {px}",
  "margin: 0",
  "border: 1px solid var(--{tone})",
  "border-radius: {radius}",
  "background: var(--{tone})",
  "color: var(--{ink})",
  "font-size: {font}",
  "font-weight: {weight}",
  "line-height: {leading}",
  "overflow: hidden",
  "text-overflow: ellipsis",
  "white-space: nowrap",
  "min-width: 0",
  "flex: 1 1 auto",
  "position: relative",
  "position: absolute",
  "inset: 0",
  "z-index: {z}",
  "cursor: pointer",
  "opacity: {opacity}",
  "transition: {property} 120ms ease-out",
  "box-shadow: 0 {px} {px} rgb(0 0 0 / {alpha})",
  "outline: 2px solid var(--focus)",
  "outline-offset: -2px",
  "grid-template-columns: repeat(auto-fill, minmax({wide}, 1fr))",
  "width: calc(100% - {px})",
  "max-height: {vh}vh",
  "font-variant-numeric: tabular-nums",
  "text-transform: uppercase",
  "letter-spacing: 0.04em",
  "user-select: none",
];

const FILLS: Record<string, (c: Content) => string> = {
  px: (c) => c.pick(["0", "2px", "4px", "6px", "8px", "12px", "16px", "24px"]),
  radius: (c) => `${c.pick([2, 4, 6, 8, 999])}px`,
  tone: (c) => c.pick(["ground", "panel", "raised", "overlay", "rule", "rule-strong", "water"]),
  ink: (c) => c.pick(["ink", "ink-muted", "water", "warn", "crit"]),
  font: (c) => `${c.pick([11, 12, 13, 14, 16, 20])}px`,
  weight: (c) => String(c.pick([400, 500, 600, 700])),
  leading: (c) => c.pick(["1", "1.25", "1.4", "1.5"]),
  z: (c) => String(c.int(1, 10) * 10),
  opacity: (c) => c.pick(["0", "0.5", "0.6", "0.85"]),
  alpha: (c) => c.pick(["0.08", "0.12", "0.2"]),
  property: (c) => c.pick(["background", "color", "opacity", "transform", "border-color"]),
  wide: (c) => `${c.int(8, 40) * 8}px`,
  vh: (c) => String(c.int(4, 9) * 10),
};

function rule(c: Content, selector: string, indent = ""): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (let i = c.int(2, 7); i > 0; i--) {
    const line = c.pick(DECLARATIONS).replace(/\{(\w+)\}/g, (_, key: string) => FILLS[key]!(c));
    const property = line.slice(0, line.indexOf(":"));
    if (!seen.has(property)) {
      seen.add(property);
      lines.push(`${indent}  ${line};`);
    }
  }
  return `${indent}${selector} {\n${lines.join("\n")}\n${indent}}`;
}

/** The custom properties, the fonts and the reset of the first stylesheet. */
const BASE_CSS = `:root {
  --font-ui: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "Inter Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --ground: #fafaf9;
  --panel: #f5f5f4;
  --raised: #e7e5e4;
  --overlay: #ffffff;
  --rule: #e7e5e4;
  --rule-strong: #a8a29e;
  --ink: #1c1917;
  --ink-muted: #57534e;
  --water: #0284c7;
  --focus: #0ea5e9;
  --warn: #b45309;
  --crit: #b91c1c;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :root {
    --ground: #1c1917;
    --panel: #292524;
    --raised: #44403c;
    --overlay: #292524;
    --rule: #44403c;
    --rule-strong: #78716c;
    --ink: #f5f5f4;
    --ink-muted: #a8a29e;
    --water: #38bdf8;
  }
}

@font-face {
  font-family: "Inter";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url("../fonts/inter-regular.woff2") format("woff2");
}

@font-face {
  font-family: "Inter";
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url("../fonts/inter-semibold.woff2") format("woff2");
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  font: 13px/1.4 var(--font-ui);
  color: var(--ink);
  background: var(--ground);
}`;

/** A stylesheet of about `bytes` bytes. The first sheet has the custom
 *  properties and the fonts. */
export function stylesheet(c: Content, bytes: number, base: boolean, minified: boolean): string {
  const blocks: string[] = [];
  const push = (text: string) => blocks.push(minified ? minify(text, true) : text);
  if (base) push(BASE_CSS);
  while (blocks.join("").length < bytes) {
    const block = `${c.word()}-${c.pick(["panel", "list", "bar", "card", "menu", "dialog", "row", "tabs", "field"])}`;
    const element = c.some(
      ["header", "body", "item", "label", "icon", "footer", "title", "badge", "count"],
      3,
    );
    const state = c.pick(["compact", "active", "disabled", "loading", "open", "error"]);
    const rules = [
      rule(c, `.${block}`),
      rule(c, `.${block}__${element[0]}`),
      rule(c, `.${block}__${element[1]}:hover,\n.${block}__${element[1]}:focus-visible`),
      rule(c, `.${block}--${state} .${block}__${element[2]}`),
    ];
    if (c.chance(0.3)) {
      rules.push(`@media (max-width: 700px) {\n${rule(c, `.${block}`, "  ")}\n}`);
    }
    if (c.chance(0.15)) {
      rules.push(`@keyframes ${block}-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}`);
    }
    push(rules.join("\n\n"));
  }
  return `${blocks.join(minified ? "" : "\n\n")}\n`;
}

/** The shell of the app. `scripts` and `styles` are the names of the chunks
 *  and the stylesheets: the first script is the entry. */
export function shell(c: Content, scripts: readonly string[], styles: readonly string[]): string {
  const preload = c
    .some(scripts.slice(1), 6)
    .map((name) => `    <link rel="modulepreload" crossorigin href="./static/js/${name}">`);
  const sheets = styles
    .slice(0, 2)
    .map((name) => `    <link rel="stylesheet" crossorigin href="./static/css/${name}">`);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://updates.demo-app.example">
    <meta name="description" content="Demo App 2.4.0">
    <title>Demo App</title>
    <link rel="icon" type="image/svg+xml" href="../icons/hicolor/scalable/apps/demo-app.svg">
    <link rel="preload" as="font" type="font/woff2" crossorigin href="./static/fonts/inter-regular.woff2">
    <script type="module" crossorigin src="./static/js/${scripts[0]}"></script>
${preload.join("\n")}
${sheets.join("\n")}
    <style>
      html, body { height: 100%; margin: 0; }
      .boot { display: grid; place-items: center; height: 100%; font: 13px system-ui, sans-serif; color: #57534e; }
      .boot svg { width: 64px; height: 64px; animation: boot-pulse 1.2s ease-in-out infinite alternate; }
      @keyframes boot-pulse { from { opacity: 0.4; } to { opacity: 1; } }
      @media (prefers-color-scheme: dark) { body { background: #1c1917; } .boot { color: #a8a29e; } }
    </style>
  </head>
  <body>
    <noscript>Demo App needs JavaScript. Turn it on, then reload the window.</noscript>
    <div id="app" data-version="2.4.0" data-channel="stable">
      <div class="boot" role="status" aria-live="polite">
        <div>
          <svg viewBox="0 0 256 256" aria-hidden="true">
            <rect x="8" y="8" width="240" height="240" rx="56" fill="#1d4ed8"/>
            <path d="M128 56 204 96 128 136 52 96Z" fill="#fff"/>
          </svg>
          <p>Opening your workspace…</p>
        </div>
      </div>
    </div>
    <template id="crash">
      <section class="crash" role="alert">
        <h1>Something went wrong</h1>
        <p>Demo App could not start. Your files are safe.</p>
        <button type="button" data-action="reload">Reload</button>
        <button type="button" data-action="report">Copy a report</button>
      </section>
    </template>
    <script type="application/json" id="boot-config">{"version":"2.4.0","build":"${c.hex(12)}","channel":"stable","telemetry":false,"locale":"system"}</script>
  </body>
</html>
`;
}
