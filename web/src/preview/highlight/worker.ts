// The highlight worker. It starts on the first text preview that has a
// language, and parses each text with its Lezer parser. A parse is
// synchronous, so the UI stops this worker when a parse takes too long or
// when a newer text replaces it.
import * as Comlink from "comlink";
import { syntaxTokens } from "./tokens";
import type { HighlightWorkerApi } from "./syntax";

const api: HighlightWorkerApi = {
  async tokens(text, language, minimal) {
    const result = await syntaxTokens(text, language, { minimal });
    return result === undefined ? undefined : Comlink.transfer(result, [result.tokens.buffer]);
  },
};

Comlink.expose(api);
