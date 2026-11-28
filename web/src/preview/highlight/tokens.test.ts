import { describe, expect, test } from "vitest";
import type { LanguageId } from "./languages";
import { SYNTAX_CLASSES, syntaxPrefix } from "./syntax";
import { commentSpans } from "./jsonc";
import { markdownParser } from "./markdown";
import { CHUNK_MOST, markdownChunks } from "./markdown-chunks";
import { syntaxTokens } from "./tokens";

/** The tokens of a text, as "text:class" with no "zs-". */
async function spans(text: string, language: LanguageId, limits = {}): Promise<string[]> {
  const result = await syntaxTokens(text, language, limits);
  if (result === undefined) throw new Error("no tokens");
  const out: string[] = [];
  for (let at = 0; at < result.tokens.length; at += 3) {
    const piece = text.slice(result.tokens[at], result.tokens[at + 1]);
    out.push(`${piece}:${SYNTAX_CLASSES[result.tokens[at + 2]!]!.slice(3)}`);
  }
  return out;
}

describe("syntaxTokens", () => {
  test("JSON: keys are names, true and null are literals", async () => {
    expect(await spans('{"a": true, "b": null, "c": [1.5, "x"]}', "json")).toEqual([
      '"a":name',
      "true:literal",
      '"b":name',
      "null:literal",
      '"c":name',
      "1.5:literal",
      '"x":string',
    ]);
  });

  test("JavaScript", async () => {
    expect(await spans('import x from "y";\n// note\nconst n = 42;', "javascript")).toEqual([
      "import:keyword",
      "from:keyword",
      '"y":string',
      "// note:comment",
      "const:keyword",
      "42:literal",
    ]);
  });

  test("TypeScript and TSX use their dialects", async () => {
    expect(await spans("let c: A = null as any;", "typescript")).toEqual([
      "let:keyword",
      "A:name",
      "null:literal",
      "as:keyword",
      "any:name",
    ]);
    expect(await spans("const a = <B c={1} />;", "tsx")).toContain("B:name");
  });

  test("Java and Rust", async () => {
    expect(await spans('class Foo extends Bar { String s = "hi"; /* c */ }', "java")).toEqual([
      "class:keyword",
      "extends:keyword",
      "Bar:name",
      "String:name",
      '"hi":string',
      "/* c */:comment",
    ]);
    expect(await spans('#[derive(Debug)]\nfn main() { let s = "a"; 0x1F; }', "rust")).toEqual([
      "#[derive(Debug)]:meta",
      "fn:keyword",
      "let:keyword",
      '"a":string',
      "0x1F:literal",
    ]);
  });

  test("XML", async () => {
    expect(await spans('<?xml version="1.0"?>\n<!-- c --><r a="1"/>', "xml")).toEqual([
      '<?xml version="1.0"?>:meta',
      "<!-- c -->:comment",
      "r:name",
      "a:name",
      '"1":string',
    ]);
  });

  test("HTML: scripts are JavaScript or JSON, styles are CSS, a template is plain", async () => {
    const tokens = await spans(
      "<script>let a = 1;</script><style>p { color: red; }</style>" +
        '<script type="application/ld+json">{"k": 2}</script>' +
        '<script type="text/template">let b = 3;</script>',
      "html",
    );
    expect(tokens).toContain("let:keyword");
    expect(tokens).toContain("color:name");
    expect(tokens).toContain('"k":name');
    expect(tokens).toContain("2:literal");
    expect(tokens).not.toContain("3:literal");
  });

  test("JSON with comments: a commented key is a comment, not a key", async () => {
    const text = '{\n  // "timeout": 4500,\n  "a": 1 /* "b": 2 */, "c": "//x"\n}';
    expect(await spans(text, "json")).toEqual([
      '// "timeout": 4500,:comment',
      '"a":name',
      "1:literal",
      '/* "b": 2 */:comment',
      '"c":name',
      '"//x":string',
    ]);
  });

  test("JSON comments: line comments end at a line feed or a carriage return", async () => {
    expect(commentSpans('{"a": "/*"} // x\n/* y\nz */ 1 /* open')).toEqual([
      12, 16, 17, 26, 29, 36,
    ]);
    expect(await spans('{\r// disabled\r"active": 1\r}', "json")).toEqual([
      "// disabled:comment",
      '"active":name',
      "1:literal",
    ]);
  });

  test("JSON comments in a Markdown code block, also in a quote", async () => {
    const text =
      '```jsonc\n{\n  // "timeout": 4500,\n  "a": 1\n}\n```\n\n> ```json\n> /* "b":\n> 2 */ {"c": 3}\n> ```\n';
    const tokens = await spans(text, "markdown");
    expect(tokens).toContain('// "timeout": 4500,:comment');
    expect(tokens).not.toContain('"timeout":name');
    expect(tokens).not.toContain("4500:literal");
    expect(tokens).toContain('"a":name');
    // The block comment goes over the quote mark: each line is a token.
    expect(tokens).toContain('/* "b":\n:comment');
    expect(tokens).toContain("2 */:comment");
    expect(tokens).toContain(">:meta");
    expect(tokens).toContain('"c":name');
  });

  test("HTML: the type of a script in any case, with parameters and every JavaScript type", async () => {
    const tokens = await spans(
      '<script TYPE="application/json">{"k": 2}</script>' +
        '<script type="text/jscript">let a = 1;</script>' +
        '<script type="text/javascript; charset=utf-8">let b = 1;</script>' +
        '<script Type="text/template">let c = 3;</script>' +
        '<script type="model/gltf+json">{"m": 4}</script>' +
        '<script type="application&#x2f;json">{"e": 5}</script>' +
        '<script type="application/json&semi;charset=utf-8">{"s": 6}</script>' +
        '<script type="application/foo!bar+json">{"x": 7}</script>' +
        '<script type="application/json&semi">{"n": 8}</script>',
      "html",
    );
    expect(tokens).toContain('"k":name');
    expect(tokens.filter((token) => token === "let:keyword")).toHaveLength(2);
    expect(tokens).not.toContain("3:literal");
    expect(tokens).toContain('"m":name');
    expect(tokens).toContain('"e":name');
    expect(tokens).toContain('"s":name');
    expect(tokens).toContain('"x":name');
    // A name that is not one of the old ones needs its semicolon.
    expect(tokens).not.toContain('"n":name');
  });

  test("Markdown: a fence in a quote or a list item gets its language", async () => {
    const tokens = await spans(
      "> ```js\n> let a = 1;\n> ```\n\n- item\n\n  ```rust\n  fn b() {}\n  ```\n",
      "markdown",
    );
    expect(tokens).toContain("let:keyword");
    expect(tokens).toContain("fn:keyword");
  });

  test("Markdown: lines that only look like fences load no parser", async () => {
    // Eight fake fences in a code block, then a real Rust block.
    const fake = ["cpp", "css", "go", "java", "python", "php", "yaml", "xml"]
      .map((id) => "```" + id)
      .join("\n");
    const tokens = await spans("````\n" + fake + "\n````\n\n```rust\nfn a() {}\n```\n", "markdown");
    expect(tokens).toContain("fn:keyword");
  });

  test("Markdown: HTML does not take the place of a code block language", async () => {
    const fences = ["cpp", "css", "go", "java", "python", "php", "yaml", "rust"]
      .map((id) => "```" + id + "\nfn a() {}\n```")
      .join("\n\n");
    const tokens = await spans('<div class="x">hi</div>\n\n' + fences + "\n", "markdown");
    expect(tokens).toContain("fn:keyword");
    expect(tokens).toContain("div:name");
  });

  test("Markdown: the HTML of the text does not give a ninth code block language", async () => {
    const fences = ["cpp", "css", "go", "java", "python", "php", "yaml", "rust", "html"]
      .map((id) => "```" + id + "\n" + (id === "html" ? "<b>x</b>" : "x") + "\n```")
      .join("\n\n");
    const tokens = await spans('<div class="x">hi</div>\n\n' + fences + "\n", "markdown");
    expect(tokens).toContain("div:name");
    expect(tokens).not.toContain("b:name");
  });

  test("Markdown: headings, code, marks and fenced code in its language", async () => {
    const text =
      "# Title\n\nSome `code`.\n\n```rust\nfn a() {}\n```\n\n```nothing\nfn b() {}\n```\n";
    const tokens = await spans(text, "markdown");
    expect(tokens.slice(0, 2)).toEqual(["#:meta", " Title:keyword"]);
    expect(tokens).toContain("code:string");
    // The Rust block has its colors; the block of an unknown language has none.
    expect(tokens.filter((token) => token === "fn:keyword")).toHaveLength(1);
  });

  test("PHP: the text around the code is HTML", async () => {
    const tokens = await spans('<p>hi</p><?php echo "x"; ?>', "php");
    expect(tokens).toEqual([
      "p:name",
      "p:name",
      "<?php:meta",
      "echo:keyword",
      '"x":string',
      "?>:meta",
    ]);
  });

  test("the other parsers load and give tokens", async () => {
    const samples: [LanguageId, string, string][] = [
      ["python", "def f():\n    return True  # c", "# c:comment"],
      ["cpp", "int main() { return 0; }", "return:keyword"],
      ["go", 'package main\nvar s = "x"', '"x":string'],
      ["css", ".a { color: #fff; }", "#fff:literal"],
      ["scss", ".a { .b { color: red; } }", "color:name"],
      ["sass", ".a\n  color: red", "color:name"],
      ["yaml", "key: 'two' # c", "key:name"],
      ["jsx", "const a = <B />;", "B:name"],
      ["lezer", '@top P { "a" }', "@top:keyword"],
    ];
    for (const [language, text, token] of samples) {
      expect(await spans(text, language), language).toContain(token);
    }
  });

  test("offsets are UTF-16 offsets of the text, with surrogate pairs and CRLF", async () => {
    const text = '﻿{"😀": "é",\r\n "b": 1}';
    expect(await spans(text, "json")).toEqual(['"😀":name', '"é":string', '"b":name', "1:literal"]);
  });
});

describe("limits", () => {
  test("a text within the limit is whole", () => {
    expect(syntaxPrefix("ab\ncd\nef", 8)).toBe("ab\ncd\nef");
    expect(syntaxPrefix("ab\ncd\nef", 5)).toBe("ab\ncd");
  });

  test("the cut is at the limit, so more text never takes colors away", () => {
    const text = `// header\n${"a".repeat(200_000)}`;
    expect(syntaxPrefix(text, 100_000)).toHaveLength(100_000);
    const lines = `${"a".repeat(99_000)}\n${"b".repeat(5000)}`;
    expect(syntaxPrefix(lines, 100_000)).toHaveLength(100_000);
  });

  test("the cut never splits a surrogate pair", () => {
    expect(syntaxPrefix("ab😀cd", 3)).toBe("ab");
    expect(syntaxPrefix("ab😀cd", 4)).toBe("ab😀");
  });

  test("only the prefix has tokens", async () => {
    const result = await syntaxTokens("[1,\n2,\n3]", "json", { chars: 6 });
    expect(result?.covered).toBe(6);
    expect(Array.from(result!.tokens)).toEqual([1, 2, 3, 4, 5, 3]);
  });

  test("the tokens stop at the token limit, and say where", async () => {
    const result = await syntaxTokens("[1, 2, 3, 4]", "json", { tokens: 2 });
    expect(result?.tokens.length).toBe(6);
    expect(result?.covered).toBe(7);
  });
});

describe("many comments", () => {
  test("a JSON text with 70 000 comments keeps its colors", async () => {
    const text = `${"// note\n".repeat(70_000)}{"active": 1}\n`;
    const result = await syntaxTokens(text, "json");
    expect(result).toBeDefined();
    const tokens = await spans(text, "json");
    expect(tokens.at(-2)).toBe('"active":name');
    expect(tokens).toHaveLength(70_002);
  });

  test("a quoted JSON code block maps its comments in one pass", async () => {
    const text = `> \`\`\`json\n${"> // c\n".repeat(900)}> {"k": 1}\n> \`\`\`\n`;
    const tokens = await spans(text, "markdown");
    expect(tokens.filter((token) => token === "// c:comment")).toHaveLength(900);
    expect(tokens).toContain('"k":name');
  });

  test("a quoted JSON code block of 60 000 lines gets its colors", async () => {
    // Each line of a quote is a range of the code. The time is not the
    // limit here: the counts are.
    const text = `> \`\`\`json\n${"> // c\n".repeat(60_000)}> {"k": 1}\n> \`\`\`\n`;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === "// c:comment")).toHaveLength(60_000);
    expect(tokens).toContain('"k":name');
    expect(tokens.filter((token) => token === ">:meta")).toHaveLength(60_003);
  });
});

describe("time", () => {
  test("a parse stops at the deadline with the colors that it has", async () => {
    const text = `[${"1, ".repeat(300_000)}0]`;
    const result = await syntaxTokens(text, "json", { ms: 0 });
    expect(result).toBeDefined();
    expect(result!.covered).toBeLessThan(text.length);
    for (let at = 0; at < result!.tokens.length; at += 3) {
      expect(result!.tokens[at + 1]!).toBeLessThanOrEqual(result!.covered);
    }
  });

  test("a parse that stops at once keeps the colors of the text before the stop", async () => {
    // A dense code block in a quote: its colors take time in n * n (about
    // 8 s with no limit, on a fast machine).
    const line = `> ${"0, ".repeat(380)}// c\n`;
    const text = `# Title\n\n> \`\`\`jsonc\n> [\n${line.repeat(990)}> 0]\n> \`\`\`\n`;
    const result = await syntaxTokens(text, "markdown", { ms: 0 });
    expect(result).toBeDefined();
    expect(result!.covered).toBeLessThan(text.length);
    // The heading: its mark and its text.
    expect(Array.from(result!.tokens.slice(0, 6))).toEqual([0, 1, 5, 1, 7, 1]);
  });

  test("bare URLs in a long paragraph do not make the Markdown parse slow", async () => {
    // 50 000 lines of URLs, one paragraph: 7.6 s to parse with the bare URL
    // extension of GFM, which the parser leaves out. Thus the whole text
    // gets its colors in the time limit.
    const text = `# Links\n${"https://example.com/a/b?c=d\n".repeat(50_000)}<https://x.y>\n`;
    const result = await syntaxTokens(text, "markdown");
    expect(result!.covered).toBe(text.length);
    const tokens = await spans(text, "markdown");
    expect(tokens.slice(0, 2)).toEqual(["#:meta", " Links:keyword"]);
    expect(tokens).toContain("https://x.y:string");
    expect(tokens).not.toContain("https://example.com/a/b?c=d:string");
  });

  test("white space in the type of a script takes linear time", async () => {
    const text = `<script type="text/javascript${" ".repeat(100_000)}x"></script>\n<script>const a = 1;</script>\n`;
    const result = await withinTime(() => syntaxTokens(text, "html"));
    expect(result!.covered).toBe(text.length);
  });

  test("a code block with few tokens stops at the deadline in its parse", async () => {
    // A call with many arguments in a list item: few tokens to check the
    // time at, and a long parse.
    const text = `# T\n\n- \`\`\`js\n  f(\n${`  ${"a, ".repeat(500)}\n`.repeat(990)}  )\n  \`\`\`\n`;
    const result = await syntaxTokens(text, "markdown", { ms: 60_000, colorMs: 0 });
    expect(result!.covered).toBeLessThan(text.length);
    expect(result!.covered).toBeGreaterThanOrEqual(text.indexOf("f("));
    expect(Array.from(result!.tokens.slice(0, 6))).toEqual([0, 1, 5, 1, 3, 1]);
  });

  test("a long code block in a quote or a list item gets its colors in time", async () => {
    for (const text of [
      `# Top\n\n> \`\`\`js\n${"> let x = 1;\n".repeat(40_000)}> \`\`\`\n\n# After\n`,
      `- a\n\n  \`\`\`js\n${"  let x = 1;\n".repeat(40_000)}  \`\`\`\n\n# After\n`,
    ]) {
      const tokens = await spans(text, "markdown");
      expect(tokens.at(-1)).toBe(" After:keyword");
    }
  });

  test("quoted HTML of 25 000 lines gets its colors", async () => {
    const text = `> <div>\n${"> <span>x</span>\n".repeat(25_000)}> </div>\n`;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === "span:name")).toHaveLength(50_000);
    expect(tokens.filter((token) => token === ">:meta")).toHaveLength(25_002);
  });
});

describe("order and limits", () => {
  test("the token limit keeps the tokens at the start: a code block first", async () => {
    const text = "```js\nconst n = 42;\n```\n" + "# x\n".repeat(1000);
    const tokens = await spans(text, "markdown", { tokens: 6 });
    expect(tokens).toEqual([
      "```:meta",
      "js:name",
      "const:keyword",
      "42:literal",
      "```:meta",
      "#:meta",
    ]);
  });

  test("the token limit keeps a comment at the start of JSON", async () => {
    const text = `// license\n[${"1, ".repeat(100)}1]`;
    const tokens = await spans(text, "json", { tokens: 3 });
    expect(tokens).toEqual(["// license:comment", "1:literal", "1:literal"]);
  });

  test("no token goes past the stop: a comment cut in a code block", async () => {
    const text = `\`\`\`jsonc\n[/*${"x".repeat(450_000)}*/ 1]\n\`\`\`\n# After\n`;
    const result = await syntaxTokens(text, "markdown", { ms: 60_000, colorMs: 0 });
    expect(result!.covered).toBeLessThan(text.length);
    for (let at = 1; at < result!.tokens.length; at += 3) {
      expect(result!.tokens[at]!).toBeLessThanOrEqual(result!.covered);
    }
  });

  test("a script that the deadline cuts in HTML ends the colors there", async () => {
    const script = `<script>f(${"a,".repeat(570_000)}0); const tail = 999;</script>\n`;
    const html = await syntaxTokens(script, "html", { ms: 0 });
    expect(html!.covered).toBeLessThan(script.indexOf("const tail"));
    const markdown = `${script}\n# After\n`;
    const result = await syntaxTokens(markdown, "markdown", { ms: 60_000, colorMs: 0 });
    expect(result!.covered).toBeLessThan(markdown.indexOf("const tail"));
  });

  test("an HTML comment block keeps the colors of the markup on its line", async () => {
    const tokens = await spans('<!-- generated --><div class="x">Hi</div>\n\n<div>\n', "markdown");
    expect(tokens).toEqual([
      "<!-- generated -->:comment",
      "div:name",
      "class:name",
      '"x":string',
      "div:name",
      "div:name",
    ]);
  });
});

describe("order in quotes", () => {
  test("a quoted code block gives its tokens in text order, with the quote marks", async () => {
    const text = `> \`\`\`js\n${"> const a = 1;\n".repeat(6000)}> \`\`\`\n`;
    const result = await syntaxTokens(text, "markdown", { ms: 60_000 });
    const tokens = result!.tokens;
    for (let at = 3; at < tokens.length; at += 3) {
      expect(tokens[at]!).toBeGreaterThanOrEqual(tokens[at - 2]!);
    }
    // The quote mark and the fence, then a quote mark, `const` and `1` on
    // each line, then the closing quote mark and fence.
    expect(tokens.length / 3).toBe(1 + 2 + 6000 * 3 + 2);
  });

  test("the token limit in a quoted code block keeps no gap before the stop", async () => {
    const text = "> ```js\n> const a = 1;\n> const b = 2;\n> ```\n";
    const result = await syntaxTokens(text, "markdown", { tokens: 7 });
    // The stop is in the second line of code: the colors end at the end of
    // the first line, before the quote mark that did not come.
    expect(result!.covered).toBe(text.indexOf("> const b"));
    const tokens = await spans(text, "markdown", { tokens: 7 });
    expect(tokens).toEqual([
      ">:meta",
      "```:meta",
      "js:name",
      ">:meta",
      "const:keyword",
      "1:literal",
    ]);
  });

  test("a stop in a quoted part leaves no plain quote mark before it", async () => {
    const text = `> <script>f(\n${"> a,\n".repeat(100_000)}> 0); const tail = 999;</script>\n\n# After\n`;
    const result = await syntaxTokens(text, "markdown", { chars: text.length, colorMs: 30 });
    expect(result!.covered).toBeLessThan(text.length);
    const starts = new Set<number>();
    for (let at = 0; at < result!.tokens.length; at += 3) starts.add(result!.tokens[at]!);
    for (let at = 0; at < result!.covered; at = text.indexOf("\n", at) + 1) {
      expect(starts.has(at)).toBe(true);
    }
  });

  test("a nested parse that starts after the stop is stopped too", async () => {
    // The outer parse can read past a long script before the deadline: the
    // stop is then after the script, and its parse would run to its end.
    const html = `<script>f(${"a,".repeat(570_000)}0); const tail = 999;</script>\n${"<p>x</p>\n".repeat(20_000)}`;
    const result = await syntaxTokens(html, "html", { ms: 5, chars: html.length });
    const tail = html.indexOf("999");
    for (let at = 0; at < result!.tokens.length; at += 3) {
      expect(result!.tokens[at]!).not.toBe(tail);
    }
  });

  test("a stop in the HTML of PHP keeps the colors of the PHP before it", async () => {
    // The HTML of PHP is a mixed parse in a mixed parse: it says 0 as its
    // position, and the stop goes to the furthest point that was known.
    const text = `<?php echo 42; ?>\n${'<div class="x"><script>let a = 1;</script></div>\n'.repeat(40_000)}`;
    const result = await syntaxTokens(text, "php", { ms: 20, chars: text.length });
    expect(result!.covered).toBeGreaterThan(text.indexOf("42") + 2);
    expect(Array.from(result!.tokens.slice(0, 9))).toEqual([0, 5, 5, 6, 10, 1, 11, 13, 3]);
  });

  test("a stop in the HTML of PHP after its outer parse keeps the colors of the PHP", async () => {
    // The outer parse of PHP ends between two checks of the time: then
    // its nested HTML parse says where the parse is, or its start.
    const text = `<?php echo 42; ?>\n${'<tr><td class="x">y</td></tr>\n'.repeat(8000)}`;
    await syntaxTokens(text, "php");
    for (let run = 0; run < 3; run++) {
      const result = await syntaxTokens(text, "php", { ms: 100 });
      expect(Array.from(result!.tokens.slice(0, 9))).toEqual([0, 5, 5, 6, 10, 1, 11, 13, 3]);
    }
  });

  test("many scripts in one HTML text end with their colors, also after a stop", async () => {
    const text = `<h1>Title</h1>\n${"<script>0</script>\n".repeat(105_000)}`;
    const result = await syntaxTokens(text, "html", { chars: text.length });
    expect(result!.tokens.slice(0, 3)).toEqual(new Uint32Array([1, 3, 4]));
  });

  test("a stop in the outer HTML parse keeps the colors before it", async () => {
    // While the outer grammar of a mixed parse runs, its position says 0.
    // 2 MiB of HTML takes far more than 5 ms to parse, so the deadline is
    // in the outer grammar: the colors before it stay.
    const big = `${'<div class="x">hello</div>\n'.repeat(80_000)}<script>let a = 1;</script>\n`;
    const alone = await syntaxTokens(big, "html", { ms: 5, chars: big.length });
    expect(alone!.covered).toBeGreaterThan(0);
    expect(alone!.covered).toBeLessThan(big.length);
    expect(alone!.tokens.length).toBeGreaterThan(0);
    const html = `${'<div class="x">hello</div>\n'.repeat(2500)}<script>let a = 1;</script>\n`;
    const markdown = `# Title\n\n${html}`;
    const result = await syntaxTokens(markdown, "markdown", { ms: 60_000, colorMs: 0 });
    expect(Array.from(result!.tokens.slice(0, 6))).toEqual([0, 1, 5, 1, 7, 1]);
  });
});

/** Runs `step` and checks that it takes less than 10 s: for a defect whose
 *  symptom is the time (minutes before the fix), with a large margin. */
async function withinTime<T>(step: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const result = await step();
  expect(performance.now() - started).toBeLessThan(10_000);
  return result;
}

describe("Markdown chunks", () => {
  // As the worker: link references in a window, but not in a long one.
  const parser = markdownParser("blocks");
  const outline = markdownParser("outline");
  const chunksOf = (text: string) => [
    ...markdownChunks(text, (source, long) => (long ? outline : parser).parse(source)),
  ];
  /** The chunks follow each other over all of the text. */
  const whole = (text: string, chunks: readonly (readonly [number, number, ...unknown[]])[]) => {
    expect(chunks[0]![0]).toBe(0);
    expect(chunks.at(-1)![1]).toBe(text.length);
    for (let index = 1; index < chunks.length; index++) {
      expect(chunks[index]![0]).toBe(chunks[index - 1]![1]);
    }
  };
  /** The starts of the lines of the blocks at the top of a parse of all of
   *  the text. */
  const blockStarts = (text: string) => {
    const starts = new Set<number>();
    for (let node = parser.parse(text).topNode.firstChild; node !== null; node = node.nextSibling) {
      starts.add(text.lastIndexOf("\n", node.from - 1) + 1);
    }
    return starts;
  };

  test("a chunk ends where the parser starts a block", () => {
    const blocks = [
      "# Heading\n",
      "A paragraph with `code` and [a link](x).\nIt goes on.\n",
      "- an item\n- another\n  - nested\n",
      "> a quote\n> more\n",
      "```js\nlet a = 1;\n\n# not a heading\n```\n",
      "<div>\nraw\r\n\r\n# not a heading\n</div>\n",
      "<![CDATA[\n\n# not a heading\n]]>\n",
      '~~~py\n"""\n> ~~~\n    ~~~\n\n# not a heading\n"""\n~~~\n',
      "| a | b |\n| - | - |\n| 1 | 2 |\n",
      "    indented code\n",
    ];
    const text = Array.from({ length: 2000 }, (_, index) => blocks[index % blocks.length]).join(
      "\n",
    );
    const chunks = chunksOf(text);
    whole(text, chunks);
    expect(chunks.length).toBeGreaterThan(3);
    const starts = blockStarts(text);
    for (const [from] of chunks.slice(1)) expect(starts.has(from), `cut at ${from}`).toBe(true);
    for (const [from, to] of chunks) expect(to - from).toBeLessThanOrEqual(CHUNK_MOST);
  });

  test("code and raw HTML longer than a chunk are not cut, also in quotes and lists", () => {
    const code = (prefix: string) => `${prefix}let x = 1;\n`.repeat(3000);
    for (const text of [
      `\`\`\`js\r\n${code("")}\`\`\`\r\n\nafter\n`,
      `> \`\`\`js\n${code("> ")}> \`\`\`\n\nafter\n`,
      `- a\n\n  \`\`\`js\n${code("  ")}  \`\`\`\n\nafter\n`,
      `- > \`\`\`js\n${code("  > ")}  > \`\`\`\n\nafter\n`,
      `- a\n  - b\n\n    \`\`\`js\n${code("    ")}    \`\`\`\n\nafter\n`,
      `<script>${"let x = 1; ".repeat(2000)}</script>\n\nafter\n`,
      `- <script>${"let x = 1; ".repeat(2000)}</script>\n\nafter\n`,
    ]) {
      const chunks = chunksOf(text);
      whole(text, chunks);
      // No cut is in the code: from its first line to its last.
      const first = text.lastIndexOf("\n", text.search(/```|<script/)) + 1;
      const last = text.indexOf("\n", text.search(/```\r?\n\n|<\/script>/)) + 1;
      for (const [from] of chunks.slice(1)) {
        expect(from <= first || from >= last, `${text.slice(0, 12)} cut at ${from}`).toBe(true);
      }
    }
  });

  test("a window ends at a line, so the parser sees no part of one", () => {
    const text = `${"A paragraph with #tag and `code`.\n".repeat(3000)}`;
    let windows = 0;
    const chunks = [
      ...markdownChunks(text, (source) => {
        windows++;
        expect(source.at(-1)).toBe("\n");
        return parser.parse(source);
      }),
    ];
    whole(text, chunks);
    expect(windows).toBeGreaterThan(3);
  });

  // Code longer than a chunk, after a cut or in containers, keeps its
  // colors to the `const` near its end.
  const tail = "const tail = 42;";
  const fence = (indent: string) => `${indent}\`\`\`js\n${`${indent}let x = 1;\n`.repeat(1500)}`;
  const longCode: [string, string][] = [
    [
      "in a nested list item",
      `- a\n  - b\n\n    \`\`\`js\n${"    let x = 1;\n".repeat(1500)}    ${tail}\n    \`\`\`\n`,
    ],
    [
      "a script on one line in a list item",
      `- <script>${"let x = 1; ".repeat(1600)}${tail}</script>\n`,
    ],
    [
      "in a quote in a list item, with tabs",
      `-\t> \`\`\`js\n${"\t> let x = 1;\n".repeat(1500)}\t> ${tail}\n\t> \`\`\`\n`,
    ],
    [
      "with CRLF and blank lines",
      `- a\r\n- b\r\n\r\n  \`\`\`js\r\n${"  let x = 1;\r\n\r\n".repeat(1000)}  ${tail}\r\n  \`\`\`\r\n`,
    ],
    [
      "after two marks on one line",
      `- - \`\`\`js\n${"    let x = 1;\n".repeat(1500)}    ${tail}\n    \`\`\`\n`,
    ],
    [
      "in a quote that goes on with more indent",
      `> \`\`\`js\n${"    > let x = 1;\n".repeat(1200)}    > ${tail}\n> \`\`\`\n`,
    ],
    [
      "after a list mark and a tab in a quote",
      `> -\t\`\`\`js\n${">   let x = 1;\n".repeat(1500)}>   ${tail}\n>   \`\`\`\n`,
    ],
    // The inner item's text starts at column 6, after the tab.
    [
      "after a tab between two marks",
      `-\t- \`\`\`js\n${"      let x = 1;\n".repeat(1500)}      ${tail}\n      \`\`\`\n`,
    ],
    [
      "closed at the end, after a cut in a paragraph",
      `${"words in a long paragraph\n".repeat(700)}\n${fence("  ")}  ${tail}\n  \`\`\`\n`,
    ],
    // As the first read of a long entry: the closing fence is past it.
    [
      "open at the end, after a cut in a paragraph",
      `${"words in a long paragraph\n".repeat(700)}\n${fence("  ")}  ${tail}\n`,
    ],
    // The line of a paragraph at the first column is lazy: the paragraph
    // and the fence after it stay in the item.
    [
      "before a lazy line in a nested item",
      `- a\n  - b\n\n${fence("    ")}    \`\`\`\n\n    words\nlazy words\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n`,
    ],
    [
      "open at the end, after a cut in one long line",
      `${"word ".repeat(10_000)}\n\n${fence("  ")}  ${tail}\n`,
    ],
    // A table after the list ends it there, also when the code has a line
    // over a chunk.
    ...(["let x = 1;\n".repeat(1500), `${"let x = 1; ".repeat(2000)}\n`].map((body, index) => [
      `before a table after the list (${index})`,
      `- a\n  - b\n\n    \`\`\`js\n${body.replace(/^/gm, "    ")}    \`\`\`\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n\n    prose\n| a | b |\n| - | - |\n${"| 1 | 2 |\n".repeat(2000)}`,
    ]) as [string, string][]),
    // A pipe line that is not a table, as its row is not a delimiter row
    // or has more cells, is more of the paragraph in the item.
    ...[
      [">     prose\n> | a | b |\n> |---|\n", "> "],
      ["    prose\n | a | b |\n | - - |\n", ""],
      ["    prose\n| a | b |\n| - | - | - |\n", ""],
      // As Lezer: the first line of the paragraph has a `|`, and the rows
      // count from the column of the line before them.
      ["    Pipe it with `a | b`:\n| a | b |\n| - | - |\n", ""],
      [">     prose\n| a | b |\n> | - |-\n", "> "],
      [">     prose\n a | b\n> | - |-\n", "> "],
      // The rows after a table in the item are more of it.
      ["    Results:\n    | x | y |\n    | - | - |\n| 1 | 2 |\n| - | - |\n", ""],
      // The first line of an item or a quote in it, and a task or a setext
      // heading, are the paragraph too.
      ["  - Use a | b:\n| a | b |\n| - | - |\n", ""],
      ["    > Use a | b:\n| a | b |\n| - | - |\n", ""],
      ["  - [ ] Use a | b:\n| a | b |\n| - | - |\n", ""],
      ["    Use a | b:\n| a | b |\n| - | - |\n    ===\n", ""],
    ].map(([lines, quote], index): [string, string] => {
      const item = `${quote}- a\n${quote}  - b\n${quote}\n`;
      const code = fence(`${quote}    `);
      return [
        `before a pipe line in the item (${index})`,
        `${item}${code}${quote}    \`\`\`\n${quote}\n${lines}${quote}\n${quote}    \`\`\`js\n${quote}    ${tail}\n${quote}    \`\`\`\n`,
      ];
    }),
    // A header with a space before it counts its cells from the line start.
    [
      "before a table with a space before its header",
      `- a\n  - b\n\n${fence("    ")}    \`\`\`\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n\n    prose\n a | b\n-|-\n${"| 1 | 2 |\n".repeat(2000)}`,
    ],
    // Lezer reads a row with its carriage return: it is not a delimiter
    // row with a `|` at its end.
    [
      "before a pipe line in the item with CRLF",
      `- a\n  - b\n\n${fence("    ")}    \`\`\`\n\n    prose\n| a | b |\n| - | - |\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n`.replace(
        /\n/g,
        "\r\n",
      ),
    ],
    // Also in a quote, and with an indent that no item holds.
    [
      "before a table after a list in a quote",
      `> - a\n>   - b\n>\n${fence(">     ")}>     \`\`\`\n>\n>     \`\`\`js\n>     ${tail}\n>     \`\`\`\n>\n>     prose\n> | a | b |\n> | - | - |\n${"> | 1 | 2 |\n".repeat(2000)}`,
    ],
    [
      "before an indented table after the list",
      `- a\n  - b\n\n${fence("    ")}    \`\`\`\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n\n    prose\n | a | b |\n | - | - |\n${" | 1 | 2 |\n".repeat(2000)}`,
    ],
  ];
  for (const [label, text] of longCode) {
    test(`long code ${label} keeps its colors`, async () => {
      expect(await spans(text, "markdown", { ms: 60_000 })).toContain("const:keyword");
    });
  }

  test("the text after long code in a nested item stays in the item", async () => {
    const nested = `- a\n  - b\n\n    \`\`\`js\n${"    let x = 1;\n".repeat(1500)}    \`\`\`\n\n    # Details\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n`;
    const tokens = await spans(nested, "markdown", { ms: 60_000 });
    expect(tokens).toContain(" Details:keyword");
    expect(tokens).toContain("const:keyword");
  });

  test("raw HTML in a quote goes on over a line with only the quote mark", async () => {
    const text = `> <div>\n${"> raw text\n".repeat(2000)}>\n> # inside raw HTML\n> </div>\n`;
    expect(await spans(text, "markdown", { ms: 60_000 })).not.toContain(" inside raw HTML:keyword");
  });

  test("a fence that its list item or quote ends does not go on", () => {
    const after = `# Real heading\n\n${"word ".repeat(4000)}\n`;
    for (const text of [
      `- Example\n\n  \`\`\`js\n  let a = 1;\n${after}`,
      `> \`\`\`\n> x\n${after}`,
    ]) {
      const chunks = chunksOf(text);
      whole(text, chunks);
      expect(chunks.length).toBeGreaterThan(1);
    }
  });

  test("a chunk in a list item parses in it", async () => {
    const item = "- item\n\n  # Details\n\n    ```js\n    let a = 1;\n    ```\n\n";
    const text = item.repeat(1000);
    expect(chunksOf(text).length).toBeGreaterThan(1);
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === " Details:keyword").length).toBe(1000);
    expect(tokens.filter((token) => token === "let:keyword").length).toBe(1000);
  });

  test("code that ends at the limit is not cut at its closing fence", async () => {
    // The closing fence ends at 16 384 (its line feed is there), at the
    // end of a long list item.
    const code = "  ```js\n  let a = 1;\n  ```\n";
    const line = `  ${"word ".repeat(15)}\n`;
    const room = CHUNK_MOST - "- item\n".length - code.length;
    const fill = line.repeat(Math.floor(room / line.length));
    const pad = `  ${"x".repeat(room - fill.length - 2)}\n`;
    const text = `- item\n${fill}${pad}${code}\n# After\n\n[link](https://x.y)\n${"\nmore words".repeat(100)}\n`;
    expect(text.indexOf("```\n", text.indexOf("let a")) + 3).toBe(CHUNK_MOST);
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens).toContain(" After:keyword");
    expect(tokens).toContain("https://x.y:string");
  });

  test("deep quote marks before a block take linear time", async () => {
    // A regular expression for the marks took 61 s on this text: here the
    // time is the defect, so the test checks it, with a large margin.
    const quote = "> ".repeat(28);
    const text = `${quote}\n${quote}    code\n\n${"some words\n".repeat(3000)}\n# After\n`;
    const result = await withinTime(() => syntaxTokens(text, "markdown"));
    expect(result!.covered).toBe(text.length);
  });

  test("a fence after a cut in its list item closes in the item", async () => {
    // A list item of more than a chunk of prose is cut in it: the next
    // chunk parses in the item, where the closing fence (an indent of 4)
    // closes it.
    const prose = "  some words in a long list item\n".repeat(700);
    const text = `- item\n${prose}\n  \`\`\`js\n  let a = 1;\n    \`\`\`\n\n${"# After\n\nwords\n\n".repeat(6000)}`;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === " After:keyword").length).toBe(6000);
  });

  test("a fence that closes only in its item, after long code in the item, closes", async () => {
    const after = "\n# After\n\n[link](https://x.y)\n";
    const words = "  words in the item\n\n".repeat(1000);
    for (const text of [
      `- a\n\n${fence("  ")}  \`\`\`\n\n  ~~~js\n  const tail = 42;\n    ~~~\n\n${words}${after}`,
      `- a\n  - b\n\n${fence("    ")}    \`\`\`\n\n  ~~~js\n  const tail = 42;\n    ~~~\n\n${words}${after}`,
    ]) {
      const tokens = await spans(text, "markdown", { ms: 60_000 });
      expect(tokens).toContain(" After:keyword");
      expect(tokens).toContain("https://x.y:string");
    }
  });

  test("a chunk after long code in an item ends its context with the item", async () => {
    // The next item and its fence (cut by the first read) are out of it.
    const words = "  words in the item\n\n".repeat(1000);
    const text = `- a\n\n${fence("  ")}  \`\`\`\n\n${words} - b\n\n   ~~~py\n${"   x = 1  # c\n".repeat(4000)}`;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === "# c:comment").length).toBe(4000);
  });

  test("HTML in a quoted item, after a cut in the item, ends in the item", async () => {
    const lines = `- a\n\n${"  words in the item\n\n".repeat(1000)}  <details>\n  <summary>s</summary>\n  </details>\n\n# After\n\n[l](https://x.y)\n${"more *em* `c`\n\n".repeat(3000)}`;
    const text = lines.replace(/^/gm, "> ");
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens).toContain(" After:keyword");
    expect(tokens.filter((token) => token === "`:meta").length).toBe(6000);
  });

  test("text after a chunk in an item keeps its colors past the item", async () => {
    const words = "  words in the item\n\n".repeat(1000);
    // A quote in the item before a fence that closes only in the item.
    const quoted = `- a\n\n${words}${"  more words\n\n".repeat(700)}${"  > quoted in the item\n".repeat(200)}\n  \`\`\`js\n${"  let x = 1;\n".repeat(1500)}    \`\`\`\n\n# After\n\n[l](https://x.y)\n`;
    expect(await spans(quoted, "markdown", { ms: 60_000 })).toContain(" After:keyword");
    // A script after the item, open at the end of a first read.
    const script = `- a\n\n${words}# Heading\n\n${"top words\n\n".repeat(600)}  <script>\n${"  let y = 2; // c\n".repeat(3000)}`;
    const tokens = await spans(script, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token === "// c:comment").length).toBe(3000);
    // Bare fences after HTML in a quoted item.
    const sections = Array.from(
      { length: 200 },
      (_, index) =>
        `## Section ${index}\n\nSome *em* text and \`code\` and [a link](https://x.y).\n\n\`\`\`\n${"$ make build # c\n".repeat(30)}\`\`\`\n\n`,
    ).join("");
    const html =
      `- a\n\n${words}  <details>\n  <summary>s</summary>\n  </details>\n\n# After\n\n${sections}`.replace(
        /^/gm,
        "> ",
      );
    const links = (await spans(html, "markdown", { ms: 60_000 })).filter(
      (token) => token === "https://x.y:string",
    );
    expect(links.length).toBe(200);
  });

  test("a chunk in an item after a tab, a table or a paragraph goes on with it", async () => {
    const count = (tokens: string[], token: string) =>
      tokens.filter((each) => each === token).length;
    // A tab after the indent of a nested item.
    let tabbed = "- Project notes\n\t- Meeting log\n";
    let notes = 0;
    for (; tabbed.length < 80_000; notes++) {
      tabbed += `\n\t  Note ${notes} with \`code\` [l](https://x.y)\n\n\t  \`\`\`py\n\t  x = ${notes}  # c\n\t  \`\`\`\n`;
    }
    expect(count(await spans(tabbed, "markdown", { ms: 60_000 }), "# c:comment")).toBe(notes);
    // A table, also its rows after a cut.
    const table = (rows: number) =>
      `| name | value | note |\n| --- | ---: | --- |\n${"| row | 1 | some `code` |\n".repeat(rows)}`;
    const short = count(await spans(table(10), "markdown"), "|:meta");
    expect(count(await spans(table(800), "markdown", { ms: 60_000 }), "|:meta")).toBe(
      short + 4 * 790,
    );
    // A paragraph whose lines have an indent of 5.
    const indented = `start\n${"     words of a long paragraph, [l](https://x.y)\n".repeat(900)}`;
    expect(count(await spans(indented, "markdown", { ms: 60_000 }), "https://x.y:string")).toBe(
      900,
    );
  });

  test("a chunk after an item that a blank line ended is not in it", async () => {
    let text = "";
    while (text.length < 16_250) text += "para *e* `c` [l](https://x.y)\n\n";
    text += `-\n\n  \`\`\`sh\n${"  $ cargo build --release # c\n".repeat(20)}  \`\`\`\n\n`;
    text +=
      "## Section\n\nSome *em* and `code` [l](https://x.y).\n\n```\n$ make build # c\n```\n\n".repeat(
        60,
      );
    // The fence is out of the empty item, and has no language.
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens.filter((token) => token.startsWith("$ cargo"))).toEqual([]);
    expect(tokens.filter((token) => token === " Section:keyword").length).toBe(60);
  });

  test("pipe lines in a deep quote after long code take linear time", () => {
    const text = `- a\n\n  \`\`\`js\n${"  let x = 1;\n".repeat(40_000)}  \`\`\`\n\n  ${"> ".repeat(4000)}prose\n${"a | b\n".repeat(100_000)}`;
    const started = performance.now();
    whole(text, chunksOf(text));
    expect(performance.now() - started).toBeLessThan(1500);
  });

  test("a reference title with no end after long code does not stall the window", async () => {
    const text = `\`\`\`text\n${"line of text\n".repeat(40_000)}\`\`\`\n[ref]: /dest "open\n${"line\n".repeat(90_000)}\n# Title\n`;
    const result = await withinTime(() => syntaxTokens(text, "markdown", { chars: text.length }));
    expect(result).toBeDefined();
  });

  test("many short fences after long code take linear time", async () => {
    const text = `- a\n  - b\n\n\t\`\`\`text\n${"\tline of text\n".repeat(40_000)}\t\`\`\`\n\n${"\t~~~\n\t~~~\n\n".repeat(47_000)}# After\n`;
    const result = await withinTime(() => syntaxTokens(text, "markdown", { chars: text.length }));
    expect(result).toBeDefined();
  });

  test("a long line after long code does not slow the window that grows over it", async () => {
    const text = `- a\n\n  \`\`\`js\n${"  let x = 1;\n".repeat(1500)}  \`\`\`\n\n  words\n  |\n  ${" ".repeat(96 * 1024)}x\n`;
    const result = await withinTime(() => syntaxTokens(text, "markdown", { chars: text.length }));
    expect(result!.covered).toBe(text.length);
  });

  test("a chunk that starts at a nested list item parses in its parent", async () => {
    const intro = `${"word ".repeat(3218)}\n\n`;
    const section = `- parent\n${"  - a nested item with words\n".repeat(16)}\n  # Details\n\n    \`\`\`js\n    const tail = 42;\n    \`\`\`\n`;
    const text = intro + section;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    expect(tokens).toContain("const:keyword");
    const many = `${intro}${section.repeat(40)}`;
    expect(chunksOf(many).length).toBeGreaterThan(1);
    const all = await spans(many, "markdown", { ms: 60_000 });
    expect(all.filter((token) => token === "const:keyword").length).toBe(40);
  });

  test("the context of a chunk stays as the parser reads it", async () => {
    const filler = `${"word ".repeat(3000)}\n\n`;
    // A link reference before HTML: the HTML is not a paragraph.
    const html = `${filler}${"[ref]: /url\n<span>\n# Details\n</span>\n\n".repeat(400)}`;
    expect(await spans(html, "markdown", { ms: 60_000 })).not.toContain(" Details:keyword");
    // Quoted indented code with blank quote lines in it, past a window.
    const code = `> para\n>\n${">     let a = 1;\n>\n>\n>\n".repeat(1200)}>\n> # Details\n`;
    expect(await spans(code, "markdown", { ms: 60_000 })).toContain(" Details:keyword");
    // The text after long code in a list item, more than a window after
    // its start.
    const tail = "const tail = 42;";
    const nested = `- a\n  - b\n\n    \`\`\`js\n${"    let x = 1;\n".repeat(2100)}    \`\`\`\n\n${"    more words\n".repeat(280)}\n    # Details\n\n    \`\`\`js\n    ${tail}\n    \`\`\`\n`;
    const tokens = await spans(nested, "markdown", { ms: 60_000 });
    expect(tokens).toContain(" Details:keyword");
    expect(tokens).toContain("const:keyword");
  });

  test("a line of text near the limit is cut with no parse of its rest", async () => {
    const text = `${"x".repeat(2 * 1024 * 1024 - 100)}\n\n# Details\n`;
    let parsed = 0;
    const chunks = [
      ...markdownChunks(text, (source) => {
        parsed += source.length;
        return parser.parse(source);
      }),
    ];
    whole(text, chunks);
    expect(parsed).toBeLessThan(text.length);
    const result = await syntaxTokens(text, "markdown", { ms: 60_000, chars: text.length });
    expect(result!.covered).toBe(text.length);
  });

  test("a list too long ends before its last item, other text at a line", () => {
    const list = "- an item with words\n".repeat(2000);
    const chunks = chunksOf(list);
    whole(list, chunks);
    for (const [from] of chunks.slice(1)) expect(list.slice(from, from + 2)).toBe("- ");
    const paragraph = "[a] ".repeat(60_000);
    const cut = chunksOf(paragraph);
    whole(paragraph, cut);
    for (const [from, to] of cut) expect(to - from).toBeLessThanOrEqual(CHUNK_MOST);
    const emoji = "😀".repeat(20_000);
    for (const [from] of chunksOf(emoji)) expect(from % 2).toBe(0);
  });

  // Each of these takes time in n * n in one block: with chunks, the whole
  // text gets its colors.
  const heavy: [string, string][] = [
    ["a paragraph of links", `[x](https://x.y)\n`.repeat(60_000)],
    ["a reference title with no end", `[ref]: /dest "open\n${"line\n".repeat(60_000)}`],
    ["emphasis marks with no match", "x* ".repeat(100_000)],
    ["a task item of brackets", `- [ ] ${"[a] ".repeat(60_000)}\n`],
    ["a table cell of brackets", `| a |\n| - |\n| ${"[a] ".repeat(60_000)}|\n`],
    ["a heading of brackets", `# ${"[a] ".repeat(60_000)}\n`],
    ["closing brackets after code", "`x` ]\n".repeat(60_000)],
    [
      "a title after a fence with CRLF",
      `\`\`\`\r\nx\r\n\`\`\`\r\n\r\n[ref]: /dest "open\n${"line\n".repeat(60_000)}`,
    ],
  ];
  for (const [label, body] of heavy) {
    test(`${label} gets its colors, all of the text`, async () => {
      const text = `# Title\n\n${body}`;
      const result = await syntaxTokens(text, "markdown", { ms: 60_000 });
      expect(result!.covered).toBe(text.length);
      expect(Array.from(result!.tokens.slice(0, 6))).toEqual([0, 1, 5, 1, 7, 1]);
    });
  }

  test("the links of a large paragraph keep their colors", async () => {
    const text = `${"[x](https://x.y)\n".repeat(60_000)}`;
    const tokens = await spans(text, "markdown", { ms: 60_000 });
    // About all: a link that a cut splits loses its colors.
    expect(tokens.filter((token) => token === "https://x.y:string").length).toBeGreaterThan(59_900);
  });

  test("links in list items keep their colors", async () => {
    const list = "- [x](https://x.y)\n".repeat(2000);
    const tokens = await spans(list, "markdown");
    expect(tokens.filter((token) => token === "https://x.y:string").length).toBeGreaterThan(1990);
  });

  test("a JSON sample with many brackets leaves the links of the text", async () => {
    const text = `[Docs](guide.md)\n\n\`\`\`json\n${"[".repeat(1005)}${"]".repeat(1005)}\n\`\`\`\n`;
    expect(await spans(text, "markdown")).toContain("guide.md:string");
  });
});

describe("hostile text", () => {
  const KiB = 1024;
  // Each must end with tokens or with undefined, never throw, and stay
  // within the limits.
  const cases: [string, LanguageId, string][] = [
    ["deep JSON arrays", "json", "[".repeat(100_000)],
    ["deep HTML elements", "html", "<a>".repeat(100_000)],
    ["deep JavaScript parentheses", "javascript", "(".repeat(100_000)],
    ["an open block comment", "java", `/*${"x".repeat(512 * KiB)}`],
    ["an open string", "rust", `"${"\\".repeat(256 * KiB)}`],
    ["one long Markdown line", "markdown", `${"*a ".repeat(80_000)}\n`],
    ["many fences", "markdown", "```rust\n```python\n```go\n".repeat(5000)],
    [
      "bytes as text",
      "cpp",
      String.fromCharCode(...Array.from({ length: 64 * KiB }, (_, i) => (i * 7919) % 256)),
    ],
  ];
  for (const [label, language, text] of cases) {
    test(label, async () => {
      const result = await syntaxTokens(text, language, { tokens: 50_000 });
      if (result !== undefined) {
        expect(result.tokens.length).toBeLessThanOrEqual(3 * 50_000);
        expect(result.covered).toBeLessThanOrEqual(text.length);
        for (let at = 3; at < result.tokens.length; at += 3) {
          expect(result.tokens[at]!).toBeGreaterThanOrEqual(result.tokens[at - 2]!);
        }
      }
    });
  }
});
