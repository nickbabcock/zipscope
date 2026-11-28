import { describe, expect, test, vi } from "vitest";
import type * as Comlink from "comlink";
import { Highlighter } from "./client";
import type { HighlightWorkerApi, SyntaxTokens } from "./syntax";

/** A fake worker whose parses end when the test says. */
function fakeWorkers() {
  const started: { terminated: boolean; finish: (tokens: SyntaxTokens | undefined) => void }[] = [];
  const start = () => {
    const entry: (typeof started)[number] = { terminated: false, finish: () => {} };
    started.push(entry);
    const api = {
      tokens: () =>
        new Promise<SyntaxTokens | undefined>((resolve) => {
          entry.finish = resolve;
        }),
    } as unknown as Comlink.Remote<HighlightWorkerApi>;
    return { worker: { terminate: () => (entry.terminated = true) }, api };
  };
  return { started, start };
}

const tokens = (from: number): SyntaxTokens => ({
  tokens: new Uint32Array([from, from + 1, 0]),
  covered: 9,
});

describe("Highlighter", () => {
  test("an idle worker takes the next parse", async () => {
    const fake = fakeWorkers();
    const highlighter = new Highlighter({ start: fake.start });
    const first = highlighter.tokens("a", "json");
    fake.started[0]!.finish(tokens(1));
    expect(await first).toEqual(tokens(1));
    const second = highlighter.tokens("b", "json");
    fake.started[0]!.finish(tokens(2));
    expect(await second).toEqual(tokens(2));
    expect(fake.started).toHaveLength(1);
    expect(fake.started[0]!.terminated).toBe(false);
  });

  test("a new parse ends the worker of the parse before, which gives undefined", async () => {
    const fake = fakeWorkers();
    const highlighter = new Highlighter({ start: fake.start });
    const first = highlighter.tokens("a", "json");
    const second = highlighter.tokens("b", "json");
    expect(await first).toBeUndefined();
    expect(fake.started[0]!.terminated).toBe(true);
    fake.started[1]!.finish(tokens(2));
    expect(await second).toEqual(tokens(2));
  });

  test("a parse that takes too long ends its worker", async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeWorkers();
      const highlighter = new Highlighter({ start: fake.start, wait: 100 });
      const slow = highlighter.tokens("a", "json");
      await vi.advanceTimersByTimeAsync(100);
      expect(await slow).toBeUndefined();
      expect(fake.started[0]!.terminated).toBe(true);
      // The next parse gets a new worker.
      const next = highlighter.tokens("b", "json");
      fake.started[1]!.finish(tokens(3));
      expect(await next).toEqual(tokens(3));
    } finally {
      vi.useRealTimers();
    }
  });

  test("stop ends a parse, and leaves an idle worker", async () => {
    const fake = fakeWorkers();
    const highlighter = new Highlighter({ start: fake.start });
    const done = highlighter.tokens("a", "json");
    fake.started[0]!.finish(tokens(1));
    await done;
    highlighter.stop();
    expect(fake.started[0]!.terminated).toBe(false);
    const running = highlighter.tokens("b", "json");
    highlighter.stop();
    expect(await running).toBeUndefined();
    expect(fake.started[0]!.terminated).toBe(true);
    highlighter.dispose();
  });

  test("a worker that does not start gives undefined", async () => {
    const highlighter = new Highlighter({
      start: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    expect(await highlighter.tokens("a", "json")).toBeUndefined();
  });

  test("only the part that gets colors goes to the worker", async () => {
    let sent = "";
    const highlighter = new Highlighter({
      start: () => ({
        worker: { terminate: () => {} },
        api: {
          tokens: (text: string) => {
            sent = text;
            return Promise.resolve(undefined);
          },
        } as unknown as Comlink.Remote<HighlightWorkerApi>,
      }),
    });
    await highlighter.tokens("x".repeat(3 * 1024 * 1024), "json");
    expect(sent).toHaveLength(2 * 1024 * 1024);
  });

  test("Markdown that runs out of time gets one more parse, minimal", async () => {
    vi.useFakeTimers();
    try {
      const calls: [string, boolean | undefined][] = [];
      const highlighter = new Highlighter({
        wait: 100,
        start: () => ({
          worker: { terminate: () => {} },
          api: {
            tokens: (_: string, language: string, minimal?: boolean) => {
              calls.push([language, minimal]);
              // The first parse never ends; the minimal one does.
              return minimal === true ? Promise.resolve(tokens(4)) : new Promise(() => {});
            },
          } as unknown as Comlink.Remote<HighlightWorkerApi>,
        }),
      });
      const markdown = highlighter.tokens("a", "markdown");
      await vi.advanceTimersByTimeAsync(100);
      expect(await markdown).toEqual(tokens(4));
      expect(calls).toEqual([
        ["markdown", false],
        ["markdown", true],
      ]);
      calls.length = 0;
      const json = highlighter.tokens("a", "json");
      await vi.advanceTimersByTimeAsync(100);
      expect(await json).toBeUndefined();
      expect(calls).toEqual([["json", false]]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a worker that fails gives undefined", async () => {
    const highlighter = new Highlighter({
      start: () => ({
        worker: { terminate: () => {} },
        api: {
          tokens: () => Promise.reject(new Error("gone")),
        } as unknown as Comlink.Remote<HighlightWorkerApi>,
      }),
    });
    expect(await highlighter.tokens("a", "json")).toBeUndefined();
  });
});
