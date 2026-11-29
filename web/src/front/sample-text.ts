// The text files of the demo archive other than the web assets: the default
// config, the SQL migrations, the JSON schemas, the docs, the third-party
// license folders and the gettext catalogs. Each one is in the real format
// of its type. The seeded `Content` varies the names, the values and the
// lengths.
import { pascal, plural, WORDS } from "./sample-content";
import type { Content } from "./sample-content";
import { APACHE, MIT } from "./sample-licenses";

/** A crate of the build, with the crates that it depends on. */
export interface Crate {
  name: string;
  version: string;
  dependencies: Crate[];
}

const LEVELS = ["error", "warn", "info", "debug", "trace"];

/** "a" or "an", then the word. */
function a(word: string): string {
  return `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;
}

// The heads of the config files and one table that repeats until the file
// has its length.
const CONFIG: Record<string, [head: (c: Content) => string, table: (c: Content) => string]> = {
  app: [
    (c) => `[app]
# "system" follows the language of the operating system.
language = "system"
update_channel = "stable"
check_for_updates = true
restore_session = true
recent_files = ${c.int(8, 20)}
confirm_quit = false

[window]
width = 1280
height = 800
min_width = 640
min_height = 480
remember_position = true
decorations = "native"

[editor]
tab_width = ${c.pick([2, 4, 8])}
word_wrap = "${c.pick(["off", "on", "bounded"])}"
show_whitespace = false
autosave_ms = ${c.int(5, 30) * 100}`,
    (c) => `[[keybindings]]
keys = "ctrl+${c.chance(0.4) ? "shift+" : ""}${String.fromCharCode(c.int(97, 122))}"
command = "${c.word()}.${c.word()}"
when = "${c.word()}_focus"`,
  ],
  logging: [
    (c) => `[logging]
level = "${c.pick(LEVELS.slice(1, 3))}"
format = "${c.pick(["compact", "pretty", "json"])}"
directory = "$XDG_STATE_HOME/demo-app/logs"
max_files = ${c.int(3, 10)}
max_file_size = "${c.int(1, 8) * 8} MiB"
ansi_colors = true
redact = ["token", "password", "cookie"]

[logging.panic]
backtrace = "short"
write_crash_report = true`,
    (c) => `[[logging.targets]]
module = "demo_${c.pick(["core", "render", "net", "store", "plugin", "search", "media", "sync"])}::${c.word()}"
level = "${c.pick(LEVELS)}"
# The share of the events of this module that the log keeps.
sample_rate = ${c.pick(["1.0", "0.5", "0.1", "0.01"])}`,
  ],
  network: [
    (c) => `[network]
user_agent = "demo-app/2.4.0"
connect_timeout_ms = ${c.int(2, 10) * 1000}
request_timeout_ms = ${c.int(10, 60) * 1000}
max_connections = ${c.pick([4, 8, 16, 32])}
http2 = true
proxy = "system"

[network.retry]
attempts = ${c.int(2, 6)}
initial_backoff_ms = ${c.int(1, 5) * 100}
max_backoff_ms = 30000
jitter = true

[network.tls]
min_version = "1.2"
verify_certificates = true
extra_roots = []`,
    (c) => `[[network.mirrors]]
name = "${c.word()}-${c.pick(["eu", "us", "ap", "sa"])}"
url = "https://${c.word()}.mirror.demo-app.example/releases"
priority = ${c.int(1, 100)}
enabled = ${c.chance(0.8)}`,
  ],
  plugins: [
    (c) => `[plugins]
directory = "$XDG_DATA_HOME/demo-app/plugins"
allow_unsigned = false
auto_update = true
max_memory_mb = ${c.pick([64, 128, 256, 512])}
startup_timeout_ms = ${c.int(1, 10) * 500}

[plugins.sandbox]
filesystem = "workspace"
network = "ask"
clipboard = "read"`,
    (c) => `[[plugins.bundled]]
id = "demo.${c.word()}-${c.word()}"
version = "${c.int(0, 3)}.${c.int(0, 12)}.${c.int(0, 9)}"
enabled = ${c.chance(0.7)}
permissions = [${c
      .some(["fs:read", "fs:write", "net", "clipboard", "shell", "notifications"], c.int(1, 3))
      .map((p) => `"${p}"`)
      .join(", ")}]`,
  ],
  search: [
    (c) => `[search]
engine = "fulltext"
index_on_start = true
max_results = ${c.pick([100, 200, 500, 1000])}
fuzzy = true
min_query_length = ${c.int(1, 3)}
debounce_ms = ${c.int(5, 30) * 10}

[search.ranking]
title = ${c.int(5, 10)}.0
path = ${c.int(1, 4)}.5
body = 1.0
recency_half_life_days = ${c.int(7, 90)}`,
    (c) => `[[search.sources]]
name = "${plural(c.word())}"
include = ["**/*.${c.pick(["md", "txt", "toml", "json", "rs", "ts"])}"]
exclude = ["**/${c.pick(["target", "node_modules", ".git", "dist"])}/**"]
weight = ${c.int(1, 9)}.${c.int(0, 9)}`,
  ],
  storage: [
    (c) => `[storage]
database = "$XDG_DATA_HOME/demo-app/demo-app.sqlite3"
journal_mode = "wal"
synchronous = "normal"
busy_timeout_ms = ${c.int(1, 10) * 1000}
vacuum_on_quit = false
backup_count = ${c.int(1, 7)}

[storage.cache]
directory = "$XDG_CACHE_HOME/demo-app"
max_size = "${c.pick([256, 512, 1024, 2048])} MiB"
eviction = "lru"`,
    (c) => `[[storage.buckets]]
name = "${c.word()}_${plural(c.word())}"
compression = "${c.pick(["none", "zstd", "lz4"])}"
# 0 keeps the entries until the bucket is full.
ttl_hours = ${c.pick([0, 1, 24, 168, 720])}
quota = "${c.int(1, 64) * 8} MiB"`,
  ],
  theme: [
    (c) => `[theme]
name = "${c.pick(["Stone", "Harbor", "Meadow", "Slate"])}"
appearance = "system"
font_family = "Inter"
font_size = ${c.pick([12, 13, 14])}
monospace_family = "Inter Mono"
density = "${c.pick(["compact", "comfortable"])}"

[theme.light]
background = "#fafaf9"
foreground = "#1c1917"
accent = "#0284c7"

[theme.dark]
background = "#1c1917"
foreground = "#f5f5f4"
accent = "#38bdf8"`,
    (c) => `[[theme.syntax]]
scope = "${c.pick(["keyword", "string", "comment", "number", "type", "function", "variable", "tag"])}"
light = "#${c.hex(6)}"
dark = "#${c.hex(6)}"
bold = ${c.chance(0.3)}
italic = ${c.chance(0.2)}`,
  ],
};

/** A default config file of about `bytes` bytes. */
export function config(c: Content, name: string, bytes: number): string {
  const [head, table] = CONFIG[name]!;
  let text = `# The ${name} defaults of demo-app 2.4.0. An update replaces this file:
# copy a key to ~/.config/demo-app/${name}.toml to change it.

${head(c)}
`;
  while (text.length < bytes) text += `\n${table(c)}\n`;
  return text;
}

// The column types of the migrations. A column that a later migration adds
// has a default or allows null.
const COLUMNS: Record<string, string> = {
  label: "TEXT",
  path: "TEXT NOT NULL DEFAULT ''",
  size: "INTEGER NOT NULL DEFAULT 0",
  position: "INTEGER NOT NULL DEFAULT 0",
  state: "TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived', 'deleted'))",
  payload: "TEXT CHECK (payload IS NULL OR json_valid(payload))",
  hash: "BLOB",
  enabled: "INTEGER NOT NULL DEFAULT 1",
  version: "TEXT",
  priority: "INTEGER NOT NULL DEFAULT 0",
  format: "TEXT",
  expires_at: "INTEGER",
  opened_at: "INTEGER",
  color: "TEXT",
  checksum: "TEXT",
  locale: "TEXT NOT NULL DEFAULT 'en'",
  source: "TEXT",
  pinned: "INTEGER NOT NULL DEFAULT 0",
};

function sqlValue(c: Content, column: string): string {
  const quote = (text: string) => `'${text}'`;
  switch (column) {
    case "name":
      return quote(`${c.word()}-${c.word()}`);
    case "label":
      return quote(`${pascal(c.word())} ${c.word()}`);
    case "path":
      return quote(`${c.word()}/${c.word()}.${c.pick(["md", "toml", "json", "txt"])}`);
    case "state":
      return quote(c.pick(["active", "archived"]));
    case "payload":
      return quote(`{"${c.word()}": ${c.int(0, 99)}}`);
    case "hash":
      return `X'${c.hex(32)}'`;
    case "version":
      return quote(`2.${c.int(0, 4)}.${c.int(0, 3)}`);
    case "format":
      return quote(c.pick(["json", "toml", "markdown", "csv"]));
    case "expires_at":
    case "opened_at":
      return String(1_750_000_000 + c.int(0, 40_000_000));
    case "color":
      return quote(`#${c.hex(6)}`);
    case "checksum":
      return quote(`sha256:${c.hex(32)}`);
    case "locale":
      return quote(c.pick(["en", "de", "fr", "ja", "pt_BR"]));
    case "source":
      return quote(c.pick(["user", "plugin", "import", "sync"]));
    case "enabled":
    case "pinned":
      return String(c.int(0, 1));
    default:
      return String(c.int(1, 64));
  }
}

/** The tables of the app database, as singular nouns. */
const TABLES = (
  "workspace folder file entry session plugin theme token event label " +
  "filter layout query cache release setting bookmark snapshot tag note job"
).split(" ");

/** The 64 migrations of the app database (SQLite), in order. Each name says
 *  what its migration does. */
export function migrations(c: Content, count: number): [name: string, sql: string][] {
  // The tables, with their columns other than the id and the times.
  const tables = new Map<string, string[]>();
  const singular = new Map(TABLES.map((word) => [plural(word), word]));
  const indexes = new Set<string>();
  const out: [string, string][] = [];
  const created = (table: string) => tables.get(table)!;
  for (let i = 1; i <= count; i++) {
    const free = [...singular.keys()].filter((table) => !tables.has(table));
    const kind =
      i <= 5
        ? "create"
        : c.pick([
            "create",
            "create",
            "add",
            "add",
            "add",
            "index",
            "index",
            "seed",
            "seed",
            "seed",
            "backfill",
          ]);
    const table = kind === "create" ? c.pick(free) : c.pick([...tables.keys()]);
    const columns = kind === "create" ? [] : created(table);
    const extra = columns.filter((column) => column in COLUMNS);
    const plain = extra.filter(
      (column) => column !== "payload" && !indexes.has(`${table}_${column}`),
    );
    const missing = Object.keys(COLUMNS).filter((column) => !columns.includes(column));
    let name: string;
    let sql: string;
    if (kind === "create") {
      const parent = tables.size > 0 && c.chance(0.6) ? c.pick([...tables.keys()]) : undefined;
      const picked = c.some(Object.keys(COLUMNS), c.int(2, 5));
      const key = parent === undefined ? undefined : `${singular.get(parent)}_id`;
      const lines = ["id INTEGER PRIMARY KEY", "name TEXT NOT NULL"];
      if (key !== undefined) {
        lines.push(`${key} INTEGER NOT NULL REFERENCES ${parent} (id) ON DELETE CASCADE`);
      }
      lines.push(...picked.map((column) => `${column} ${COLUMNS[column]}`));
      lines.push("created_at INTEGER NOT NULL DEFAULT (unixepoch())");
      lines.push("updated_at INTEGER NOT NULL DEFAULT (unixepoch())");
      tables.set(table, ["name", ...(key === undefined ? [] : [key]), ...picked]);
      name = `create_${table}`;
      sql = `CREATE TABLE ${table} (\n  ${lines.join(",\n  ")}\n) STRICT;\n`;
      if (key !== undefined) {
        sql += `\nCREATE INDEX ${table}_${key}_idx ON ${table} (${key});\n`;
      }
      sql += `\nCREATE UNIQUE INDEX ${table}_name_idx ON ${table} (name);

CREATE TRIGGER ${table}_touch
AFTER UPDATE ON ${table}
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE ${table} SET updated_at = unixepoch() WHERE id = NEW.id;
END;
`;
    } else if ((kind === "add" || extra.length === 0) && missing.length > 0) {
      const column = c.pick(missing);
      columns.push(column);
      name = `add_${column}_to_${table}`;
      sql = `ALTER TABLE ${table} ADD COLUMN ${column} ${COLUMNS[column]};\n`;
      if (c.chance(0.5)) {
        sql += `\nUPDATE ${table}\nSET ${column} = ${sqlValue(c, column)}\nWHERE id IN (SELECT id FROM ${table} ORDER BY updated_at DESC LIMIT ${c.int(1, 50) * 10});\n`;
      }
    } else if (kind === "index" && plain.length > 0) {
      const column = c.pick(plain);
      indexes.add(`${table}_${column}`);
      name = `index_${table}_${column}`;
      const unique = column === "checksum" || column === "hash" ? "UNIQUE " : "";
      const where = columns.includes("state") ? "\nWHERE state <> 'deleted'" : "";
      sql = `CREATE ${unique}INDEX IF NOT EXISTS ${table}_${column}_idx\nON ${table} (${column}${c.chance(0.4) ? ", id" : ""})${where};\n`;
    } else if (i % 16 === 0 && extra.length > 1) {
      // A partial index may use the state, so it stays.
      const column = c.pick(extra.filter((name) => name !== "state"));
      columns.splice(columns.indexOf(column), 1);
      name = `drop_${column}_from_${table}`;
      sql = `DROP INDEX IF EXISTS ${table}_${column}_idx;\n\nALTER TABLE ${table} DROP COLUMN ${column};\n`;
    } else if (kind === "backfill" && extra.length > 0) {
      const column = c.pick(extra);
      name = `backfill_${table}_${column}`;
      sql = `UPDATE ${table}\nSET ${column} = CASE\n`;
      for (let k = c.int(2, 6); k > 0; k--) {
        sql += `  WHEN name LIKE '${c.word()}%' THEN ${sqlValue(c, column)}\n`;
      }
      sql += `  ELSE ${column}\nEND\nWHERE ${column} IS NULL OR ${column} = ${sqlValue(c, column)};\n`;
    } else {
      name = `seed_${table}`;
      sql = `INSERT INTO ${table} (${columns.join(", ")})\nVALUES\n`;
      const bytes = c.int(1, 8) * 1024;
      const rows: string[] = [];
      for (let length = sql.length; length < bytes; length += rows.at(-1)!.length) {
        rows.push(`  (${columns.map((column) => sqlValue(c, column)).join(", ")})`);
      }
      sql += `${rows.join(",\n")}\nON CONFLICT (name) DO NOTHING;\n`;
    }
    const file = `${String(i).padStart(4, "0")}_${name}.sql`;
    out.push([
      file,
      `-- ${file}\n-- Migration ${i} of the demo-app database. It runs once, in a transaction.\n\n${sql}`,
    ]);
  }
  return out;
}

function schemaProperty(c: Content, key: string, owner: string, defs: readonly string[]) {
  const of = `The ${key} of the ${owner}.`;
  switch (c.int(0, 6)) {
    case 0:
      return {
        type: "string",
        description: of,
        minLength: 1,
        maxLength: c.pick([64, 128, 256, 1024]),
      };
    case 1: {
      const values = c.some(WORDS, c.int(2, 5));
      return {
        type: "string",
        description: `The kind of ${key}.`,
        enum: values,
        default: values[0],
      };
    }
    case 2:
      return {
        type: "integer",
        description: `The largest ${key} that the ${owner} accepts.`,
        minimum: 0,
        maximum: c.pick([100, 1000, 65535]),
        default: c.int(0, 100),
      };
    case 3:
      return {
        type: "boolean",
        description: `Whether the ${owner} has ${a(key)}.`,
        default: c.chance(0.5),
      };
    case 4: {
      const format = c.pick(["date-time", "uri", "uuid", "email"]);
      return { type: "string", description: of, format };
    }
    case 5:
      return {
        type: "array",
        description: `The ${plural(key)} of the ${owner}, with no repeats.`,
        items: { type: "string" },
        uniqueItems: true,
        maxItems: c.int(1, 8) * 8,
      };
    default:
      return defs.length > 0
        ? { $ref: `#/$defs/${c.pick(defs)}` }
        : { type: "string", description: of };
  }
}

/** A JSON Schema of about `bytes` bytes, for the `<name>.schema.json` file. */
export function jsonSchema(c: Content, name: string, bytes: number): string {
  const defs: Record<string, unknown> = {};
  const properties: Record<string, unknown> = {};
  const required = new Set<string>();
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `https://schemas.demo-app.example/2.4/${name}.schema.json`,
    title: pascal(name.replace("-", " ")),
    description: `${pascal(a(name.replace("-", " ")))} of demo-app, as the app reads and writes it.`,
    type: "object",
    additionalProperties: false,
    required: [] as string[],
    properties,
    $defs: defs,
  };
  properties.id = { type: "string", format: "uuid" };
  properties.version = { const: 2 };
  required.add("id").add("version");
  const owner = name.replace("-", " ");
  for (let i = c.int(2, 6); i > 0; i--) {
    const key = c.word();
    properties[key] = schemaProperty(c, key, owner, []);
  }
  for (;;) {
    schema.required = [...required];
    if (JSON.stringify(schema, null, 2).length >= bytes) break;
    const [first, second] = [c.word(), c.word()];
    const def = first + pascal(second);
    const fields: Record<string, unknown> = {};
    for (let i = c.int(2, 6); i > 0; i--) {
      const key = c.word();
      fields[key] = schemaProperty(c, key, `${first} ${second}`, Object.keys(defs));
    }
    defs[def] = { type: "object", required: Object.keys(fields).slice(0, 1), properties: fields };
    const key = c.chance(0.5) ? plural(def) : def;
    properties[key] =
      key === def
        ? { $ref: `#/$defs/${def}` }
        : { type: "array", items: { $ref: `#/$defs/${def}` } };
    if (c.chance(0.4)) required.add(key);
  }
  return `${JSON.stringify(schema, null, 2)}\n`;
}

export const README = `# Demo App

Demo App is a desktop workspace for your files, notes and plugins. It opens
large folders in a moment, searches them as you type, and keeps everything on
your device.

- **Fast.** The index is incremental, so a folder of a million files opens in
  about a second.
- **Local.** Your data stays in a SQLite database in your profile. No account
  is needed.
- **Extensible.** Plugins run in a sandbox with the permissions that you give
  them.

## Install

Unpack the release archive and run the binary:

\`\`\`sh
unzip demo-app-2.4.0-release.zip
./demo-app-2.4.0/bin/demo-app
\`\`\`

The archive has the binaries in \`bin/\`, the shared libraries in \`lib/\`, and
the data files in \`share/\`. The \`debug/\` folder has the debug symbols: you
need them only to read a crash report.

## Configuration

The defaults are in \`config/defaults/\`. Do not edit them: an update replaces
them. Copy a key to the file of the same name in \`~/.config/demo-app/\`
instead.

| File           | What it sets                                  |
| -------------- | --------------------------------------------- |
| \`app.toml\`     | The language, the window and the key bindings |
| \`logging.toml\` | The log level and the log files               |
| \`network.toml\` | The timeouts, the proxy and the mirrors       |
| \`plugins.toml\` | The plugin folder and the sandbox             |
| \`search.toml\`  | The index and the ranking                     |
| \`storage.toml\` | The database and the cache                    |
| \`theme.toml\`   | The fonts and the colors                      |

For example, to keep the logs of the network code at the debug level:

\`\`\`toml
[[logging.targets]]
module = "demo_net"
level = "debug"
\`\`\`

## Command line

\`\`\`text
demo-app [OPTIONS] [PATH]...

Options:
  -n, --new-window       Open the paths in a new window
      --safe-mode        Start with no plugins
      --profile <DIR>    Use another profile folder
  -v, --verbose          Log more (repeat for more)
  -h, --help             Print help
  -V, --version          Print the version
\`\`\`

## Plugins

A plugin is a folder with a \`plugin.toml\` manifest and a WebAssembly module.
See the [plugin guide](https://docs.demo-app.example/plugins) and the schemas
in \`share/demo-app/schemas/\`.

## Build from source

\`\`\`sh
git clone https://git.demo-app.example/demo-app.git
cd demo-app
cargo build --release
\`\`\`

## License

Demo App is under the Apache License 2.0: see [LICENSE](LICENSE). The licenses
of the third-party crates are in \`share/licenses/third-party/\`, and
[NOTICE](NOTICE) lists them.
`;

/** The security policy, with the fingerprint of a made-up key. */
export function security(c: Content): string {
  return `# Security policy

## Supported versions

| Version | Supported          |
| ------- | ------------------ |
| 2.4.x   | :white_check_mark: |
| 2.3.x   | :white_check_mark: |
| 2.2.x   | Security fixes only until 2026-12-31 |
| < 2.2   | :x:                |

## Report a vulnerability

Please do not open a public issue for a security problem. Send an email to
security@demo-app.example with:

1. The version of Demo App and the operating system.
2. The steps to reproduce the problem, or a proof of concept.
3. What an attacker can do with it.

You can encrypt the report with our key (\`gpg --recv-keys 0x${c.hex(16).toUpperCase()}\`).

We answer within three working days. When the fix is ready, we publish a
release and an advisory, and we credit you unless you ask us not to.

## Scope

- The app, its bundled plugins and its update service are in scope.
- Third-party plugins are not: report them to their authors.
- A finding that needs local admin rights is usually not a vulnerability.
`;
}

const PLACES = [
  "file list",
  "search",
  "outline",
  "settings",
  "plugin manager",
  "tab bar",
  "status bar",
];

const CHANGES: Record<string, ((c: Content) => string)[]> = {
  Added: [
    (c) => `${pascal(c.pick(FEATURES))} (#${c.int(100, 2400)}).`,
    (c) => `${pascal(c.pick(FEATURES))}.`,
    (c) =>
      `The \`--${c.pick(["safe-mode", "profile", "new-window", "wait", "log-file", "no-sandbox"])}\` option.`,
    (c) =>
      `The \`${c.word()}_${c.word()}\` key in \`${c.pick(["app", "search", "theme", "storage"])}.toml\`.`,
  ],
  Changed: [
    (c) => `The ${c.pick(PLACES)} opens up to ${c.int(2, 9)} times faster.`,
    (c) => `The ${c.pick(PLACES)} uses ${c.int(10, 60)}% less memory.`,
    (c) =>
      `Plugins now need the \`${c.pick(["fs:write", "net", "shell", "clipboard"])}\` permission for this.`,
    (c) =>
      `The minimum version of ${c.pick(["glibc is 2.31", "macOS is 12", "Windows is 10 22H2"])}.`,
  ],
  Fixed: [
    (c) => `A crash when the ${c.pick(PLACES)} had no ${plural(c.word())} (#${c.int(100, 2400)}).`,
    (c) => `The ${c.pick(PLACES)} did not update after a rename.`,
    (c) => `Blurry icons on screens with a scale of ${c.pick(["125", "150", "175"])}%.`,
    (c) =>
      `A leak of file handles in the ${c.pick(["index", "sync", "search", "preview"])} worker (#${c.int(100, 2400)}).`,
    (c) => `The ${c.pick(PLACES)} lost its scroll position on a theme change.`,
    (c) => `Wrong sort order of names with digits in the ${c.pick(PLACES)}.`,
  ],
  Security: [
    (c) =>
      `Check the signature of each plugin before it loads (${c.pick(["GHSA", "CVE"])}-${c.hex(4)}).`,
    () => "Do not follow symbolic links out of the workspace.",
  ],
};

const FEATURES = [
  "split view",
  "tabs that you can pin",
  "a command palette",
  "drag and drop of whole folders",
  "spell check in notes",
  "an outline of Markdown headings",
  "a high contrast theme",
  "export to PDF",
  "a portable mode",
  "sync of the settings",
  "a plugin API for status bar items",
  "a filter by file type in the search",
  "previews of images in the file list",
  "recovery of unsaved notes after a crash",
  "a reading mode",
  "bookmarks in long files",
];

/** The changelog, from 2.4.0 back to 0.1.0. */
export function changelog(c: Content): string {
  const versions: string[] = [];
  for (const [major, minors] of [
    [0, 9],
    [1, 6],
    [2, 4],
  ] as const) {
    for (let minor = major === 0 ? 1 : 0; minor <= minors; minor++) {
      const patches = major === 2 && minor === 4 ? 0 : c.int(0, 3);
      for (let patch = 0; patch <= patches; patch++) versions.push(`${major}.${minor}.${patch}`);
    }
  }
  versions.reverse();
  let date = Date.UTC(2026, 8, 14);
  let text = `# Changelog

All notable changes to Demo App are in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
`;
  const links: string[] = [];
  versions.forEach((version, index) => {
    const day = new Date(date).toISOString().slice(0, 10);
    text += `\n## [${version}] - ${day}\n`;
    const sections = version.endsWith(".0") ? ["Added", "Changed", "Fixed"] : ["Fixed"];
    if (c.chance(0.15)) sections.push("Security");
    for (const section of sections) {
      // A line that comes again is left out.
      const lines = new Set<string>();
      for (let i = c.int(1, version.endsWith(".0") ? 5 : 2); i > 0; i--) {
        lines.add(`- ${c.pick(CHANGES[section]!)(c)}\n`);
      }
      text += `\n### ${section}\n\n${[...lines].join("")}`;
    }
    const previous = versions[index + 1];
    links.push(
      previous === undefined
        ? `[${version}]: https://git.demo-app.example/demo-app/releases/tag/v${version}`
        : `[${version}]: https://git.demo-app.example/demo-app/compare/v${previous}...v${version}`,
    );
    date -= c.int(14, 60) * 86_400_000;
  });
  return `${text}\n${links.join("\n")}\n`;
}

/** The NOTICE file: the copyright of the app and the list of crates. */
export function notice(crates: readonly Crate[]): string {
  const rows = crates.map(
    (crate) => `  ${`${crate.name} ${crate.version}`.padEnd(32)}MIT OR Apache-2.0`,
  );
  return `Demo App
Copyright 2021-2026 The Demo App authors

This product includes software developed by third parties. Each crate below
is in share/licenses/third-party/<name>-<version>/ with its license texts.

${rows.join("\n")}
`;
}

const CRATE_ABOUT: Record<string, string> = {
  anyhow: "Flexible concrete Error type built on std::error::Error",
  base64: "Encodes and decodes base64 as bytes or utf8",
  bitflags: "A macro to generate structures which behave like bitflags",
  bytes: "Types and traits for working with bytes",
  "cfg-if":
    "A macro to ergonomically define an item depending on a large number of #[cfg] parameters",
  chrono: "Date and time library for Rust",
  clap: "A simple to use, efficient, and full-featured Command Line Argument Parser",
  crc32fast: "Fast, SIMD-accelerated CRC32 (IEEE) checksum computation",
  crossbeam: "Tools for concurrent programming",
  either: "The enum Either with variants Left and Right",
  flate2: "DEFLATE compression and decompression exposed as Read/BufRead/Write streams",
  futures: "An implementation of futures and streams featuring zero allocations",
  getrandom: "A small cross-platform library for retrieving random data from system source",
  hashbrown: "A Rust port of Google's SwissTable hash map",
  http: "A set of types for representing HTTP requests and responses",
  indexmap: "A hash table with consistent order and fast iteration",
  itoa: "Fast integer primitive to string conversion",
  libc: "Raw FFI bindings to platform libraries like libc",
  log: "A lightweight logging facade for Rust",
  memchr:
    "Provides extremely fast (uses SIMD on x86_64, aarch64 and wasm32) routines for 1, 2 or 3 byte search",
  mime: "Strongly Typed Mimes",
  once_cell: "Single assignment cells and lazy values",
  parking_lot:
    "More compact and efficient implementations of the standard synchronization primitives",
  "percent-encoding": "Percent encoding and decoding",
  "proc-macro2": "A substitute implementation of the compiler's `proc_macro` API",
  quote: "Quasi-quoting macro quote!(...)",
  rand: "Random number generators and other randomness functionality",
  regex: "An implementation of regular expressions for Rust",
  ring: "Safe, fast, small crypto using Rust",
  rustls: "Rustls is a modern TLS library written in Rust",
  ryu: "Fast floating point to string conversion",
  serde: "A generic serialization/deserialization framework",
  serde_json: "A JSON serialization file format",
  smallvec: "'Small vector' optimization: store up to a small number of items on the stack",
  syn: "Parser for Rust source code",
  thiserror: "derive(Error)",
  tokio: "An event-driven, non-blocking I/O platform for writing asynchronous applications",
  toml: "A native Rust encoder and decoder of TOML-formatted files and streams",
  tracing: "Application-level tracing for Rust",
  "unicode-ident": "Determine whether characters have the XID_Start or XID_Continue properties",
  url: "URL library for Rust, based on the WHATWG URL Standard",
  uuid: "A library to generate and parse UUIDs",
  walkdir: "Recursively walk a directory",
  winapi: "Raw FFI bindings for all of Windows API",
  zstd: "Binding for the zstd compression library",
};

/** The four files of a crate folder in `share/licenses/third-party/`. */
export function crateFiles(c: Content, crate: Crate): [file: string, text: string][] {
  const { name, version } = crate;
  const ident = name.replace(/-/g, "_");
  const about = CRATE_ABOUT[name] ?? `The ${name} crate`;
  const short = version.startsWith("0.")
    ? version.split(".").slice(0, 2).join(".")
    : version.split(".")[0]!;
  const type = pascal(c.word());
  const local = c.word();
  const rust = c.int(56, 80);
  const readme = `# ${name}

[![crates.io](https://img.shields.io/crates/v/${name}.svg)](https://crates.io/crates/${name})
[![docs.rs](https://docs.rs/${name}/badge.svg)](https://docs.rs/${name})
[![msrv](https://img.shields.io/badge/rustc-1.${rust}+-lightgray.svg)](https://blog.rust-lang.org/)

${about}.

## Usage

Add this to your \`Cargo.toml\`:

\`\`\`toml
[dependencies]
${name} = "${short}"
\`\`\`

Then:

\`\`\`rust
use ${ident}::${type};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let ${local} = ${type}::new();
    println!("{:?}", ${local});
    Ok(())
}
\`\`\`

## Minimum supported Rust version

This crate requires Rust 1.${rust} or later. A raise of the minimum version is
not a breaking change.

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or
  https://www.apache.org/licenses/LICENSE-2.0)
- MIT license ([LICENSE-MIT](LICENSE-MIT) or https://opensource.org/licenses/MIT)

at your option.

### Contribution

Unless you explicitly state otherwise, any contribution intentionally submitted
for inclusion in the work by you, as defined in the Apache-2.0 license, shall be
dual licensed as above, without any additional terms or conditions.
`;
  const dependencies = crate.dependencies
    .map((dependency) => {
      const optional = c.chance(0.3) ? "\noptional = true" : "";
      const features = c.chance(0.3)
        ? `\nfeatures = ["${c.pick(["std", "alloc", "derive"])}"]`
        : "";
      return `\n[dependencies.${dependency.name}]\nversion = "${dependency.version}"${optional}${features}\ndefault-features = false\n`;
    })
    .join("");
  const cargo = `# THIS FILE IS AUTOMATICALLY GENERATED BY CARGO
#
# When uploading crates to the registry Cargo will automatically
# "normalize" Cargo.toml files for maximal compatibility
# with all versions of Cargo and also rewrite \`path\` dependencies
# to registry (e.g., crates.io) dependencies.
#
# If you are reading this file be aware that the original Cargo.toml
# will likely look very different (and much more reasonable).
# See Cargo.toml.orig for the original contents.

[package]
edition = "${c.pick(["2018", "2021", "2024"])}"
rust-version = "1.${rust}"
name = "${name}"
version = "${version}"
authors = ["The ${name} developers"]
build = false
autobins = false
autoexamples = false
autotests = false
autobenches = false
description = "${about.replace(/"/g, '\\"')}"
documentation = "https://docs.rs/${name}"
readme = "README.md"
keywords = [${c
    .some(WORDS, c.int(2, 5))
    .map((word) => `\n    "${word}",`)
    .join("")}
]
license = "MIT OR Apache-2.0"
repository = "https://github.com/${name}-rs/${name}"

[features]
default = ["std"]
std = []
alloc = []

[lib]
name = "${ident}"
path = "src/lib.rs"
${dependencies}`;
  const copyright = c.chance(0.4)
    ? `Copyright (c) ${c.int(2014, 2022)} The ${name} developers\n\n`
    : "";
  return [
    ["LICENSE-MIT", copyright + MIT],
    ["LICENSE-APACHE", APACHE],
    ["README.md", readme],
    ["Cargo.toml", cargo],
  ];
}

// The letters of the pseudo translations of the catalogs: a translation has
// the words of its language's script, with the placeholders of the source.
const LATIN = "aeiou";
const CONSONANTS = "bcdfghklmnprstvz";
const ACCENTS: Record<string, string> = {
  de: "äöüß",
  fr: "éèêàç",
  es: "ñáéíó",
  ca: "àèéòç",
  pt: "ãõáçé",
  pt_BR: "ãõáçé",
  it: "àèìòù",
  pl: "ąćęłńóśż",
  cs: "áčéěřšž",
  sk: "áäčľňšž",
  hu: "áéöőüű",
  ro: "ăâîșț",
  tr: "çğışöü",
  sv: "åäö",
  fi: "äö",
  et: "äõöü",
  da: "æøå",
  nb: "æøå",
  lt: "ąčėįšųž",
  lv: "āčēģīņšž",
  hr: "čćđšž",
  sl: "čšž",
  vi: "ăâđêôơưạấềổữ",
};
/** The first and last code point of the letters of a script. */
const SCRIPTS: Record<string, [number, number, number]> = {
  ru: [0x430, 0x44f, 0],
  uk: [0x430, 0x44f, 0],
  bg: [0x430, 0x44f, 0],
  sr: [0x430, 0x44f, 0],
  el: [0x3b1, 0x3c9, 0],
  ar: [0x627, 0x64a, 0],
  he: [0x5d0, 0x5ea, 0],
  hi: [0x915, 0x939, 0],
  th: [0xe01, 0xe2e, 1],
  ja: [0x3041, 0x3093, 1],
  ko: [0xac00, 0xd7a3, 0],
  zh_CN: [0x4e00, 0x9fa5, 1],
  zh_TW: [0x4e00, 0x9fa5, 1],
};
const PLURALS: Record<string, string> = {
  ja: "nplurals=1; plural=0;",
  ko: "nplurals=1; plural=0;",
  th: "nplurals=1; plural=0;",
  vi: "nplurals=1; plural=0;",
  id: "nplurals=1; plural=0;",
  zh_CN: "nplurals=1; plural=0;",
  zh_TW: "nplurals=1; plural=0;",
  fr: "nplurals=2; plural=(n > 1);",
  pt_BR: "nplurals=2; plural=(n > 1);",
  cs: "nplurals=3; plural=(n==1) ? 0 : (n>=2 && n<=4) ? 1 : 2;",
  sk: "nplurals=3; plural=(n==1) ? 0 : (n>=2 && n<=4) ? 1 : 2;",
  pl: "nplurals=3; plural=(n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);",
  ru: "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);",
  uk: "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);",
  sr: "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);",
  hr: "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);",
  ar: "nplurals=6; plural=(n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n%100>=3 && n%100<=10 ? 3 : n%100>=11 ? 4 : 5);",
};

const MESSAGES = [
  "Open {n}",
  "Close {n}",
  "Save {n}",
  "Delete {n}",
  "Rename {n}…",
  "New {n}",
  "Show {ns}",
  "Hide {ns}",
  "Reload {n}",
  "Export {n}…",
  "Import {ns}…",
  "Copy {n} path",
  "No {ns} found.",
  "Could not load the {n}: %s",
  "Could not save the {n}.",
  "The {n} was updated.",
  "Search {ns}",
  "Sort by {n}",
  "{N} settings",
  "Remove this {n}?",
  "Loading {ns}…",
  "The {n} is read-only.",
  "Recent {ns}",
  "{N} details",
];

/** A gettext catalog (`.mo`) of about `bytes` bytes for the locale. The
 *  strings are sorted, as `msgfmt` writes them, with no hash table. */
export function catalog(c: Content, locale: string, bytes: number): Uint8Array {
  const words = new Map<string, string>();
  const script = SCRIPTS[locale];
  const accents = ACCENTS[locale] ?? "";
  const invent = (): string => {
    let out = "";
    const length = script?.[2] === 1 ? c.int(1, 3) : c.int(3, 9);
    for (let i = 0; i < length; i++) {
      if (script !== undefined) out += String.fromCodePoint(c.int(script[0], script[1]));
      else if (accents && c.chance(0.12)) out += c.pick([...accents]);
      else out += c.pick([...(i % 2 === 0 ? CONSONANTS : LATIN)]);
    }
    return out;
  };
  const translate = (text: string): string => {
    if (locale === "en_GB") return text;
    const out = text.split(" ").map((word) => {
      const [, core = "", tail = ""] = /^(.*?)([.:?…]*)$/.exec(word)!;
      if (core.startsWith("%") || core === "") return word;
      const key = core.toLowerCase();
      if (!words.has(key)) words.set(key, invent());
      return words.get(key)! + tail;
    });
    return out.join(script?.[2] === 1 ? "" : " ");
  };
  const plurals = PLURALS[locale] ?? "nplurals=2; plural=(n != 1);";
  const forms = Number(/nplurals=(\d)/.exec(plurals)![1]);
  const header = `Project-Id-Version: demo-app 2.4.0
Report-Msgid-Bugs-To: https://git.demo-app.example/demo-app/issues
POT-Creation-Date: 2026-09-01 09:12+0000
PO-Revision-Date: 2026-09-${c.int(2, 12)} ${c.int(10, 23)}:${c.int(10, 59)}+0000
Last-Translator: Demo App translators
Language-Team: ${locale}
Language: ${locale}
MIME-Version: 1.0
Content-Type: text/plain; charset=UTF-8
Content-Transfer-Encoding: 8bit
Plural-Forms: ${plurals}
`;
  const encoder = new TextEncoder();
  const messages = new Map<string, string>([["", header]]);
  let size = 28 + header.length;
  while (size < bytes) {
    const noun = c.word();
    let id: string;
    let text: string;
    if (c.chance(0.15)) {
      id = `%d ${noun}\0%d ${plural(noun)}`;
      text = Array.from(
        { length: forms },
        (_, k) => `%d ${translate(k === 0 ? noun : plural(noun))}`,
      ).join("\0");
    } else {
      id = c
        .pick(MESSAGES)
        .replace("{ns}", plural(noun))
        .replace("{n}", noun)
        .replace("{N}", pascal(noun));
      text = translate(id);
    }
    if (!messages.has(id)) {
      messages.set(id, text);
      size += 18 + id.length + encoder.encode(text).length;
    }
  }
  const sorted = [...messages].sort(([a], [b]) => (a < b ? -1 : 1));
  const count = sorted.length;
  const ids = sorted.map(([id]) => encoder.encode(id));
  const texts = sorted.map(([, text]) => encoder.encode(text));
  const start = 28 + 16 * count;
  const total = [...ids, ...texts].reduce((sum, item) => sum + item.length + 1, start);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x950412de, true);
  view.setUint32(4, 0, true);
  view.setUint32(8, count, true);
  view.setUint32(12, 28, true);
  view.setUint32(16, 28 + 8 * count, true);
  view.setUint32(20, 0, true);
  view.setUint32(24, start, true);
  let offset = start;
  [...ids, ...texts].forEach((item, index) => {
    view.setUint32(28 + 8 * index, item.length, true);
    view.setUint32(32 + 8 * index, offset, true);
    out.set(item, offset);
    offset += item.length + 1;
  });
  return out;
}
