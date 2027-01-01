import type { LoginHandler } from "@pateat/contracts";
import { change } from "./attempt";
import { answeredAtStop, stopsPastPlan } from "./attempt-state";
import { REQUEST_HOLD_MS } from "./constants";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/**
 * Whether the page on `path` may still exchange the passkey answer that the login gave at such
 * a stop (ADR 0036 amendment of 2027-01-01): the answer's own path, also in a new document, or
 * any path for a worker that restarted since and no longer knows it.
 */
function answeredHere(rt: Runtime, { metadata, live }: Execution, path: string): boolean {
  if (!answeredAtStop(metadata) || !stopsPastPlan(metadata)) return false;
  const effect = rt.effects.get(live.document.tabId);
  return effect?.attemptId !== metadata.id || (effect.stopPath ?? path) === path;
}

/**
 * The handlers among those `shown` on `path` that the login may enter: all but on a page that
 * may still exchange its answer. There one with a button that signs in by the passkey, or only
 * one that leaves it for a code, is held while the answer may go through in its own document,
 * and is then the person's (`challenge`), so neither a username beside the button nor the
 * judge takes it for a signed-in page. Returns `held`, or true once the login ended so.
 */
export async function codesAfterAnswer<Entry extends { handler: LoginHandler }>(
  rt: Runtime,
  run: Execution,
  path: string,
  shown: Entry[],
): Promise<Entry[] | true | "held"> {
  if (!shown.length || !answeredHere(rt, run, path)) return shown;
  const others = shown.filter((entry) => entry.handler.kind !== "authenticator");
  if (others.length && others.every((entry) => entry.handler.kind !== "passkey")) return others;
  if (run.answeredAt !== undefined && Date.now() - run.answeredAt < REQUEST_HOLD_MS) return "held";
  await change(rt, run, { type: "OBSERVED", result: "challenge", document: run.live.document });
  return true;
}
