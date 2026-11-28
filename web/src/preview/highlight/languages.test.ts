import { describe, expect, test } from "vitest";
import { fenceLanguage, languageOf } from "./languages";

describe("languageOf", () => {
  test("picks a language by extension, in any case", () => {
    expect(languageOf("src/Main.JAVA", "")).toBe("java");
    expect(languageOf("lib/a.rs", "")).toBe("rust");
    expect(languageOf("web/app.min.js", "")).toBe("javascript");
    expect(languageOf("pom.xml", "")).toBe("xml");
    expect(languageOf("docs/README.md", "")).toBe("markdown");
    expect(languageOf("a.d.ts", "")).toBe("typescript");
    expect(languageOf("styles/a.sass", "")).toBe("sass");
    expect(languageOf("styles/a.scss", "")).toBe("scss");
  });

  test("uses the last folder separator, also a backslash", () => {
    expect(languageOf("dir.json\\notes", "")).toBeUndefined();
    expect(languageOf("win\\path\\data.json", "")).toBe("json");
  });

  test("a dotfile has no extension, but some names pick a language", () => {
    expect(languageOf("pkg/.babelrc", "")).toBe("json");
    expect(languageOf("pkg/.json", "")).toBeUndefined();
    expect(languageOf("pkg/.gitignore", "")).toBeUndefined();
  });

  test("never takes a key of Object as a language", () => {
    expect(languageOf("a.constructor", "")).toBeUndefined();
    expect(languageOf("__proto__", "")).toBeUndefined();
    expect(languageOf("a.toString", "")).toBeUndefined();
  });

  test("reads a #! line when the name gives no language", () => {
    expect(languageOf("bin/tool", "#!/usr/bin/env python3\nprint(1)")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/local/bin/node\n")).toBe("javascript");
    expect(languageOf("bin/tool", "#!/bin/sh\n")).toBeUndefined();
    expect(languageOf("bin/tool", "#!/usr/bin/env -S deno run --allow-net\n")).toBe("typescript");
    expect(languageOf("bin/tool", "#!/usr/bin/env NODE_ENV=production node\n")).toBe("javascript");
    expect(languageOf("bin/tool", "#! /usr/bin/python3\r\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S -u PYTHONPATH python3\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -iu HOME -C /tmp node\n")).toBe("javascript");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S -uCC python3\n")).toBe("python");
    expect(languageOf("bin/tool", '#!/usr/bin/env -S "python3" -I\n')).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -Spython3 -I\n")).toBe("python");
    expect(languageOf("bin/tool", '#!/usr/bin/env -S PYTHONPATH="/opt/My App" python3\n')).toBe(
      "python",
    );
    expect(languageOf("bin/tool", "#!/usr/bin/env -S A='x y' \"B=z w\" node\n")).toBe("javascript");
    expect(
      languageOf("bin/tool", '#!/usr/bin/env -S PYTHONPATH="/opt/My App"\\_python3 -I\n'),
    ).toBe("python");
    expect(languageOf("bin/tool", '#!/usr/bin/env -S "A=x\\_y" node\n')).toBe("javascript");
    expect(languageOf("bin/tool", "#!/usr/bin/env --split-string=python3 -I\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S --split-string 'python3 -I'\n")).toBe(
      "python",
    );
    // A quoted path with a space, attached to -S, splits one time.
    expect(languageOf("bin/tool", '#!/usr/bin/env -S"/opt/My App/python3" -I\n')).toBe("python");
    expect(languageOf("bin/tool", '#!/usr/bin/env --split-string="/opt/My App/node"\n')).toBe(
      "javascript",
    );
    // -a names argv[0]: the command is the word after its argument.
    expect(languageOf("bin/tool", "#!/usr/bin/env -S -a node python3\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S --argv0 node python3\n")).toBe("python");
    // An -S in the string takes the next word as its string.
    expect(languageOf("bin/tool", '#!/usr/bin/env -S -iS "python3 -I"\n')).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S -S 'python3 -I'\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S python3\\c -I\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -iSnode\n")).toBe("javascript");
    // In `-uS` the argument of -u is "S".
    expect(languageOf("bin/tool", "#!/usr/bin/env -uS node\n")).toBe("javascript");
    expect(languageOf("bin/tool", "#!/usr/bin/env --unset=HOME --chdir /tmp node\n")).toBe(
      "javascript",
    );
    expect(languageOf("bin/tool", "plain text")).toBeUndefined();
    // Flags after the command, `-` (as `-i`) and an empty long argument.
    expect(languageOf("bin/tool", "#!/usr/bin/env python3 -I\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S - python3\n")).toBe("python");
    expect(languageOf("bin/tool", "#!/usr/bin/env -S --argv0= python3\n")).toBe("python");
    // The name wins.
    expect(languageOf("bin/tool.rs", "#!/usr/bin/env python3\n")).toBe("rust");
  });
});

describe("fenceLanguage", () => {
  test("reads the first word of the info string", () => {
    expect(fenceLanguage("rust")).toBe("rust");
    expect(fenceLanguage("ts title=a.ts")).toBe("typescript");
    expect(fenceLanguage("{.python}")).toBe("python");
    expect(fenceLanguage("JSON")).toBe("json");
    expect(fenceLanguage("c++")).toBe("cpp");
    expect(fenceLanguage("console")).toBeUndefined();
    expect(fenceLanguage("")).toBeUndefined();
    expect(fenceLanguage("constructor")).toBeUndefined();
  });
});
