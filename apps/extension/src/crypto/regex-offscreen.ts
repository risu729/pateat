import * as v from "valibot";
import { browser } from "wxt/browser";
import { onMessage, sendMessage } from "../messaging/protocol";
import { createRegexRunner, type RegexRunner } from "./regex";

// A service worker cannot start the Worker that runs a person's Regex URIs. The managed
// build has no cryptography host, so it keeps one offscreen document for them.
const PATH = "/regex-offscreen.html";
const requestSchema = v.strictObject({ patterns: v.array(v.string()), url: v.string() });
const answerSchema = v.array(v.tuple([v.string(), v.boolean()]));

/** Runs in the offscreen document. Only the background is answered. */
export function startRegexOffscreen(regex: RegexRunner = createRegexRunner()) {
  onMessage("regex", async ({ data, sender }) => {
    const request = v.safeParse(requestSchema, data);
    if (!request.success || sender.id !== browser.runtime.id || sender.tab) return undefined;
    const { patterns, url } = request.output;
    return regex.run(patterns, url).then(
      (results) => [...results],
      () => undefined,
    );
  });
}

/** The background's side. A failure leaves every pattern unevaluated, as the runner does. */
export function createOffscreenRegexRunner(): RegexRunner {
  async function open() {
    const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (contexts.length > 0) return;
    await browser.offscreen.createDocument({
      url: PATH.slice(1),
      reasons: ["WORKERS"],
      justification: "Match pages against saved patterns in a cancellable Worker.",
    });
  }
  return {
    async run(patterns, url) {
      if (patterns.length === 0) return new Map();
      try {
        await open();
        const answer: unknown = await sendMessage("regex", { patterns: [...patterns], url });
        return new Map(v.parse(answerSchema, answer));
      } catch {
        return new Map();
      }
    },
  };
}
