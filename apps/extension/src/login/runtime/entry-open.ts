import * as v from "valibot";
import type { LoginRecipe } from "@pateat/contracts";
import { type LoginReadiness, LOGIN_STEP_WAIT_MS, entryCheckResultSchema } from "../wire";
import { pauseOf } from "./pause";
import { askFor } from "./choice";
import { signedInElsewhere } from "./hold";
import { frameKey, siteOf } from "./steps";
import { showsAnyMarker } from "./markers";
import { skipGeneration } from "./generation";
import { generationSlotsFor, startsFor } from "./generation-scope";
import { manualPending } from "./manual-scope";
import { passiveSignIn } from "./sign-in-fill";
import {
  entryClaim,
  entryOfferRefusal,
  entryPast,
  generateEntryFor,
  pressEntry,
  refuseEntry,
  siteHeldElsewhere,
} from "./entry-press";
import { publish, send } from "./attempt";
import type { AdmitContext } from "./admit-context";
import type { LiveDocument, Readiness, VaultMatch } from "./types";
import type { Runtime } from "./state";

/**
 * Why a page that shows only controls where `recipe`'s first step is stored is neither sent
 * for the control that opens its form nor pressed (ADR 0031 amendment of 2026-12-25): it
 * may be a signed-in page, a page only filled, or one another way signs in on.
 */
async function opensRefusal(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginRecipe,
): Promise<string | undefined> {
  const { tabId, documentId, origin } = live.document;
  if (rt.afterSignIn.get(tabId) === documentId) return "after-sign-in";
  if (signedInElsewhere(rt, tabId, origin)) return "signed-in-elsewhere";
  const site = siteOf(origin);
  if (site !== undefined && siteHeldElsewhere(rt, tabId, site)) return "site-held";
  // The tab waits for the person to choose an account, or asks after a login that failed.
  if (rt.pending.has(tabId) || askFor(rt, tabId, origin)) return "asking";
  if (await passiveSignIn(rt, live)) return "sign-in-fill";
  if (await showsAnyMarker(rt, live, recipe)) return "signed-in";
  // A passkey the page offers goes first (ADR 0085): the page is repaired for its button, or
  // starts at the stored one.
  if (
    live.opens?.passkey &&
    (await generationSlotsFor(rt, live, undefined, "some").catch(() => undefined))
  )
    return "passkey";
  return undefined;
}

/**
 * Asks the service for the control that opens the form, once the page showed none for the
 * step wait too: a form that only loads slowly needs no control, and asking costs a model
 * call. The conditions are checked again then.
 */
async function askEntry(
  rt: Runtime,
  live: LiveDocument,
  held: () => Promise<{ refusal: string } | { matched: VaultMatch }>,
): Promise<void> {
  const gone = () => rt.documents.get(frameKey(live.document)) !== live;
  const starts = (await startsFor(rt, live.document.origin)).filter((start) => !start.handler);
  const shows = v.safeParse(
    entryCheckResultSchema,
    await send(rt, live, {
      type: "login.entry.check",
      starts,
      timeoutMs: LOGIN_STEP_WAIT_MS,
    }).catch(() => undefined),
  );
  if (!shows.success || gone()) return;
  const { signIn, start, signUp } = shows.output;
  if (signIn || start || signUp) return;
  const offered = await held();
  if (gone()) return;
  if ("refusal" in offered) skipGeneration(rt, live, offered.refusal, "entry");
  else await generateEntryFor(rt, live, offered.matched);
}

/**
 * On a page that shows only controls where `recipe`'s first step is stored, as JetBrains
 * Account's sign-in page, presses the stored control that opens the form, or asks the
 * service for it (ADR 0031 amendment of 2026-12-25). The page keeps watching for the first
 * step meanwhile, so a form the person opens starts the login as before. `undefined` for any
 * other page, and for one nothing is done on.
 */
export async function openForm(
  rt: Runtime,
  ctx: AdmitContext,
  recipe: LoginRecipe,
  starts: LoginReadiness[],
): Promise<Readiness | undefined> {
  const { live, document } = ctx;
  if (
    !live.opens ||
    ctx.chooser ||
    ctx.later ||
    document.frameId !== 0 ||
    live.topUrl !== undefined ||
    manualPending(rt, live) ||
    entryPast(rt, live)
  )
    return undefined;
  const stale = () => rt.documents.get(ctx.key) !== live;
  const watching = async (): Promise<Readiness> => {
    live.state = "watching";
    delete live.reason;
    await publish(rt, live);
    return { ok: false, reason: "entry", starts };
  };
  const refusal = () => opensRefusal(rt, live, recipe);
  const entry = (await rt.recipes.entries(document.origin).catch(() => [])).find(
    (candidate) => candidate.entry.path === live.path,
  );
  if (stale()) return { ok: false, reason: "stale-document" };
  if (entry) {
    void pressEntry(rt, live, entry, refusal).catch(() =>
      refuseEntry(rt, live, entry, "exception"),
    );
    return watching();
  }
  if (!rt.generation) return undefined;
  const offer = async () => {
    const held =
      (await refusal()) ??
      ((await pauseOf(rt, live)) === undefined ? await entryClaim(rt, live) : "paused");
    return held ? { refusal: held } : await entryOfferRefusal(rt, live, true);
  };
  const offered = await offer();
  if (stale()) return { ok: false, reason: "stale-document" };
  if ("refusal" in offered) {
    skipGeneration(rt, live, offered.refusal, "entry");
    return undefined;
  }
  void askEntry(rt, live, offer).catch(() => undefined);
  return watching();
}
