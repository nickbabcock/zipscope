// The highlight worker on the UI side. Each preview has its own, so the
// pane and the popup do not stop the parses of each other.
import * as Comlink from "comlink";
import type { LanguageId } from "./languages";
import { syntaxPrefix } from "./syntax";
import type { HighlightWorkerApi, SyntaxTokens } from "./syntax";

/** How long one parse can take, with the load of its parsers. Then the
 *  worker stops and the text shows plain. The worker stops a parse on its
 *  own before (`SYNTAX_MS`), with the colors that it has: this is for a
 *  parse that does not end. */
export const SYNTAX_WAIT_MS = 7000;

export interface HighlighterDeps {
  /** Starts a worker. The tests give a fake one. */
  start(): { worker: Pick<Worker, "terminate">; api: Comlink.Remote<HighlightWorkerApi> };
  wait?: number;
}

const startWorker = () => {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  return { worker, api: Comlink.wrap<HighlightWorkerApi>(worker) };
};

/** Runs one parse at a time. An idle worker takes the next parse, with the
 *  parsers that it loaded. A parse cannot stop on its own, so a new parse,
 *  a parse that takes too long and `stop` end the worker that runs it. The
 *  next parse then starts a new worker. */
export class Highlighter {
  private running: ReturnType<HighlighterDeps["start"]> | undefined;
  /** Ends the parse that runs, with undefined. */
  private end: (() => void) | undefined;

  constructor(private readonly deps: HighlighterDeps = { start: startWorker }) {}

  /** The tokens of `text`, or undefined when it shows plain. Markdown that
   *  runs out of time gets one more parse, with no inline syntax: a step of
   *  its parse cannot stop at the time limit of the worker. */
  async tokens(text: string, language: LanguageId): Promise<SyntaxTokens | undefined> {
    const first = await this.run(text, language, false);
    if (first.late && language === "markdown") return (await this.run(text, language, true)).result;
    return first.result;
  }

  /** One parse. `late` is true when it ran out of time. */
  private async run(
    text: string,
    language: LanguageId,
    minimal: boolean,
  ): Promise<{ result: SyntaxTokens | undefined; late: boolean }> {
    this.stop();
    let running: NonNullable<typeof this.running>;
    try {
      running = this.running ??= this.deps.start();
    } catch {
      // The browser did not start the worker: the text shows plain.
      return { result: undefined, late: false };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let late = false;
    const ended = new Promise<undefined>((resolve) => {
      this.end = () => resolve(undefined);
      timer = setTimeout(() => {
        late = true;
        if (this.running === running) this.stop();
        resolve(undefined);
      }, this.deps.wait ?? SYNTAX_WAIT_MS);
    });
    try {
      // Only the part that gets colors goes to the worker.
      const tokens = running.api.tokens(syntaxPrefix(text), language, minimal);
      return { result: await Promise.race([tokens, ended]), late };
    } catch {
      return { result: undefined, late: false };
    } finally {
      clearTimeout(timer);
      // The worker stays for the next parse: its parsers have loaded.
      if (this.running === running) this.end = undefined;
    }
  }

  /** Stops the parse that runs, if any. The worker stays only while it is
   *  idle. */
  stop(): void {
    const end = this.end;
    this.end = undefined;
    if (end !== undefined) {
      this.running?.worker.terminate();
      this.running = undefined;
      end();
    }
  }

  /** Stops the worker. */
  dispose(): void {
    this.stop();
    this.running?.worker.terminate();
    this.running = undefined;
  }
}
