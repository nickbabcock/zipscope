// The demo archive of "Try a sample archive". The browser generates it on
// the device: no file comes from the network. It looks like the release
// build of a desktop app, with about one thousand entries in nested
// folders. One file is a clear space hog: the unstripped debug symbols.
// The archive also has two mild health findings that the tool detects:
// one name occurs two times, and a few KiB of data follow the end record.
// The same seed always gives the same archive.
import { Content } from "./sample-content";
import { APACHE } from "./sample-licenses";
import {
  catalog,
  changelog,
  config,
  crateFiles,
  jsonSchema,
  migrations,
  notice,
  README,
  security,
} from "./sample-text";
import type { Crate } from "./sample-text";
import { script, shell, stylesheet } from "./sample-web";
import { writeZip } from "./zip";
import type { ZipEntry } from "./zip";

import {
  SAMPLE_DUPLICATE,
  SAMPLE_HOG,
  SAMPLE_NAME,
  SAMPLE_PICTURE,
  SAMPLE_ROOT as ROOT,
  SAMPLE_TRAILER_BYTES,
} from "./sample-names";

export { SAMPLE_DUPLICATE, SAMPLE_HOG, SAMPLE_NAME, SAMPLE_PICTURE, SAMPLE_TRAILER_BYTES };

/** The icon of the demo app: three layers on a blue tile. */
const APP_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#38bdf8"/>
      <stop offset="1" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#tile)"/>
  <g fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
    <path d="M128 56 204 96 128 136 52 96Z" fill="#fff"/>
    <path d="M52 132 128 172 204 132" stroke-opacity="0.8"/>
    <path d="M52 168 128 208 204 168" stroke-opacity="0.6"/>
  </g>
</svg>
`;

const LOCALES = (
  "ar bg ca cs da de el en_GB es et fi fr he hi hr hu id it ja ko lt lv nb " +
  "nl pl pt pt_BR ro ru sk sl sr sv th tr uk vi zh_CN zh_TW"
).split(" ");

const CRATES = (
  "anyhow base64 bitflags bytes cfg-if chrono clap crc32fast crossbeam " +
  "either flate2 futures getrandom hashbrown http indexmap itoa libc log " +
  "memchr mime once_cell parking_lot percent-encoding proc-macro2 quote " +
  "rand regex ring rustls ryu serde serde_json smallvec syn thiserror " +
  "tokio toml tracing unicode-ident url uuid walkdir winapi zstd"
).split(" ");

const ICONS = (
  "app archive back bookmark calendar chart check clock close cloud copy " +
  "download edit file filter folder gear help home info link lock menu " +
  "open play refresh save search share star trash upload user"
).split(" ");

/** Returns the entries of the demo archive, in archive order. */
export function sampleEntries(seed = 240): ZipEntry[] {
  const c = new Content(seed);
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  // A random name that is already in the archive is not added again.
  const add = (name: string, data: Uint8Array, executable = false) => {
    if (!names.has(name)) {
      names.add(name);
      // PNG and WOFF2 files are compressed already.
      const store = /\.(png|woff2)$/.test(name);
      entries.push({ name: `${ROOT}/${name}`, data, executable, store });
    }
  };
  const KiB = 1024;

  add("bin/demo-app", c.binary(900 * KiB), true);
  add("bin/demo-app-helper", c.binary(180 * KiB), true);
  for (const lib of ["core", "render", "net", "store", "plugin", "search", "media", "sync"]) {
    add(`lib/libdemo_${lib}.so.2.4.0`, c.binary(c.int(40, 160) * KiB));
  }
  add("debug/demo-app.debug", c.binary(12 * 1024 * KiB, 0.4));
  add("debug/demo-app-helper.debug", c.binary(240 * KiB, 0.45));
  // A real picture, so the preview of the sample can show one.
  add(SAMPLE_PICTURE.slice(ROOT.length + 1), c.encode(APP_ICON));

  for (const name of ["app", "logging", "network", "plugins", "search", "storage", "theme"]) {
    add(`config/defaults/${name}.toml`, c.encode(config(c, name, c.int(1, 6) * KiB)));
  }
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    for (const icon of ICONS) {
      const bytes = Math.max(200, Math.round((size * size) / 6) + c.int(0, 400));
      add(`share/demo-app/icons/hicolor/${size}x${size}/actions/${icon}.png`, c.noise(bytes));
    }
  }
  for (const locale of LOCALES) {
    add(`share/locale/${locale}/LC_MESSAGES/demo-app.mo`, catalog(c, locale, c.int(6, 18) * KiB));
  }
  // The chunks import from each other, so their names come first. The first
  // chunk is the entry of the app.
  const scripts = new Map<string, number>();
  for (let i = 0; i < 140; i++) {
    scripts.set(`${i === 0 ? "index" : c.word()}-${c.hex(8)}.js`, c.int(2, 24) * KiB);
  }
  const chunks = [...scripts.keys()];
  chunks.forEach((name, i) => {
    // The entry imports its helpers from the second chunk.
    const peers = i === 0 ? chunks.slice(1) : chunks.filter((peer) => peer !== name);
    const code = script(c, scripts.get(name)!, peers, i % 4 !== 1);
    add(`share/demo-app/web/static/js/${name}`, c.encode(code));
  });
  const styles: string[] = [];
  for (let i = 0; i < 18; i++) {
    const name = `${i === 0 ? "index" : c.word()}-${c.hex(8)}.css`;
    styles.push(name);
    const css = stylesheet(c, c.int(1, 20) * KiB, i === 0, i % 4 !== 1);
    add(`share/demo-app/web/static/css/${name}`, c.encode(css));
  }
  for (const weight of ["regular", "italic", "medium", "semibold", "bold", "mono"]) {
    add(`share/demo-app/web/static/fonts/inter-${weight}.woff2`, c.noise(c.int(20, 60) * KiB));
  }
  add("share/demo-app/web/index.html", c.encode(shell(c, chunks, styles)));
  for (const [name, sql] of migrations(c, 64)) {
    add(`share/demo-app/migrations/${name}`, c.encode(sql));
  }
  for (let i = 0; i < 36; i++) {
    const name = `${c.word()}-${c.word()}`;
    add(
      `share/demo-app/schemas/${name}.schema.json`,
      c.encode(jsonSchema(c, name, c.int(1, 12) * KiB)),
    );
  }
  // Each crate has one license folder per version. Two or three versions of
  // some crates are in the build.
  const crates = new Map<string, Crate>();
  for (const name of CRATES) {
    for (let v = c.int(1, 3); v > 0; v--) {
      const version = `${c.int(0, 4)}.${c.int(0, 30)}.${c.int(0, 12)}`;
      crates.set(`${name}-${version}`, { name, version, dependencies: [] });
    }
  }
  const builds = [...crates.values()];
  for (const crate of builds) {
    // A crate depends on one version of each other crate.
    const others = new Map(
      builds.filter((other) => other.name !== crate.name).map((other) => [other.name, other]),
    );
    const picked = c.some([...others.keys()], c.int(0, 4)).sort();
    crate.dependencies = picked.map((name) => others.get(name)!);
  }
  const docs: [string, string][] = [
    ["README.md", README],
    ["CHANGELOG.md", changelog(c)],
    ["LICENSE", APACHE],
    ["NOTICE", notice(builds)],
    ["SECURITY.md", security(c)],
  ];
  for (const [name, text] of docs) add(`share/doc/demo-app/${name}`, c.encode(text));
  for (const [folder, crate] of crates) {
    for (const [file, text] of crateFiles(c, crate)) {
      add(`share/licenses/third-party/${folder}/${file}`, c.encode(text));
    }
  }
  // The packaging step added the changelog a second time.
  const again = entries.find((entry) => entry.name === SAMPLE_DUPLICATE)!;
  entries.push({ ...again });
  return entries;
}

/** The bytes after the end record: a build stamp that a packaging tool
 *  appended. */
function trailer(): Uint8Array {
  const c = new Content(7);
  const line = "demo-app 2.4.0 release build stamp\n";
  let text = line;
  while (text.length < SAMPLE_TRAILER_BYTES) text += `${c.hex(64)}\n`;
  return new TextEncoder().encode(text.slice(0, SAMPLE_TRAILER_BYTES));
}

/** Generates the demo archive as a File. */
export async function buildSample(): Promise<File> {
  const blob = await writeZip(sampleEntries(), {
    time: new Date(Date.UTC(2026, 8, 14, 10, 32, 0)),
    trailer: trailer(),
  });
  return new File([blob], SAMPLE_NAME, { type: "application/zip" });
}
