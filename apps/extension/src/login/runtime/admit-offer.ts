import { returnTarget } from "../entry";
import { sameSiteAs, rawPath, logCode } from "./steps";
import {
  entryClaim,
  entryOfferRefusal,
  entryPast,
  generateEntryFor,
  switchingTab,
} from "./entry-press";
import { agentPageHeld } from "./agent-account";
import { publish } from "./attempt";
import { type Readiness, type GenerationMiss, type OfferMiss } from "./types";
import { listReadiness, showsNow, listedNames } from "./markers";
import { skipGeneration, skipCode, generateFor } from "./generation";
import { signedInElsewhere } from "./hold";
import {
  offersOther,
  generationSlotsFor,
  pageGenerationScope,
  offersGeneration,
} from "./generation-scope";
import { manualPending, endManual } from "./manual-scope";
import { offerAfterClassified } from "./confirm-admit";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import { passiveSignIn } from "./sign-in-fill";
import type { ListOffer, Unoffered } from "./types";
import { heldBackSignedIn, sendsPage } from "./admit-recipe-policy";

type Answer = { answer: Readiness };
const refused = (reason: "stale-document" | "generating"): Answer => ({
  answer: { ok: false, reason },
});

/** What a stage of the offer leaves: the page's answer, or whether it is still offered. */
type Offered = Answer | { offer: boolean };

/**
 * The chooser's path shows a sign-in form instead of its list, and the chooser has no
 * `other` branch yet, as after the person pressed its button for another account: the page
 * is sent as that branch's first page, as after Pateat's own click, and once stored the form
 * starts as `other-shown` (ADR 0028, owner 2026-10-17). Otherwise answers whether that
 * branch may still be sent.
 */
export async function offerOtherBranch(
  rt: Runtime,
  ctx: AdmitContext,
): Promise<Answer | { otherBranch: boolean }> {
  const otherless =
    ctx.chooser?.chooser.other && !ctx.chooser.chooser.afterOther && !ctx.previous
      ? ctx.chooser
      : undefined;
  const otherOffer = otherless && (await offersOther(rt, ctx.live, otherless));
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  const plain = plainSignIn(ctx);
  const otherShown = otherless && plain?.path === ctx.live.path ? otherless : undefined;
  // Logged only for a shown form: the list may still show on this path.
  if (
    otherShown &&
    (otherOffer === "sending" || otherOffer === "sent" || otherOffer === "not-connected")
  )
    skipGeneration(rt, ctx.live, otherOffer, "other");
  if (otherShown && otherOffer === true) {
    // Neither the page right after a sign-in is sent, nor one of a paused site (ADR 0062).
    if (ctx.paused) skipGeneration(rt, ctx.live, "paused", "other");
    else if (
      !manualPending(rt, ctx.live) &&
      rt.afterSignIn.get(ctx.document.tabId) === ctx.document.documentId
    )
      skipGeneration(rt, ctx.live, "after-sign-in", "other");
    // Nor a page whose list shows meanwhile: the login clicks there (ADR 0028).
    else if (await showsNow(rt, ctx.live, listReadiness(rt, otherShown))) {
      if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
      skipGeneration(rt, ctx.live, "list-shown", "other");
    } else {
      let missed: [GenerationMiss, (string | undefined)?] = ["vault-unavailable", "error"];
      const scope = await pageGenerationScope(rt, ctx.live, (...reason) => {
        missed = reason;
      }).catch(() => undefined);
      if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
      if (scope) {
        ctx.live.state = "generating";
        delete ctx.live.reason;
        await publish(rt, ctx.live);
        void generateFor(rt, ctx.live, scope, undefined, otherShown);
        return refused("generating");
      }
      skipGeneration(rt, ctx.live, missed[0], "other", missed[1]);
    }
  }
  return { otherBranch: otherOffer === true && !ctx.paused };
}

/**
 * Sends a page without a recipe for generation, or answers whether it is still offered, may be
 * sent as the site's sign-in entry, or was sent just before (`held`), and why it was not sent
 * (`unsent`), for the log: why it is not offered, else why an announcement of the document was
 * skipped, else that it offered nothing to send.
 */
export async function offerPage(
  rt: Runtime,
  ctx: AdmitContext,
): Promise<Answer | { offer: boolean; entryPage: boolean; held: boolean; unsent: string }> {
  let missed: OfferMiss | undefined;
  const availability = ctx.recipe
    ? undefined
    : await offersGeneration(rt, ctx.live, (why) => {
        missed = why;
      });
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  let offer = availability === true;
  // A paused site sends no page for generation (ADR 0062).
  if (offer && ctx.paused) {
    skipGeneration(rt, ctx.live, "paused");
    offer = false;
  }
  // Only a page that was sent is held, so the log says why it is not sent again.
  if (availability === "sending" || availability === "sent") {
    skipGeneration(rt, ctx.live, availability);
    agentPageHeld(rt, ctx.live, availability, showsForm(ctx));
  }
  // Without the service no page is sent; logged at debug level, as every page is.
  if (availability === "not-connected") skipGeneration(rt, ctx.live, availability);
  const plain = plainSignIn(ctx);
  const shownList = !plain && ctx.list?.path === ctx.live.path ? ctx.list : undefined;
  const listing = shownList && (shownList.names || !shownList.missed) ? shownList : undefined;
  // A page whose URL names a page of its site to return to may be sent as a sign-in entry
  // once no sign-in input showed (ADR 0031); a list of accounts goes first.
  // A frame's page is never one: an entry's press leads the tab's page (ADR 0086). Nor
  // is a page that only fills, which never presses the entry it would pay to generate
  // (ADR 0035).
  const maybeEntry =
    offer &&
    ctx.document.frameId === 0 &&
    !entryPast(rt, ctx.live) &&
    (returnTarget(new URL(ctx.live.url), sameSiteAs(ctx.live.url)) !== undefined ||
      (await switchingTab(rt, ctx.live))) &&
    !(await passiveSignIn(rt, ctx.live));
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  // Asked for within the retry window, the entry is not asked for again; the page may still
  // show its form (ADR 0031 amendment of 2026-12-25).
  const entryHeld = maybeEntry ? await entryClaim(rt, ctx.live) : undefined;
  const entryPage = maybeEntry && entryHeld === undefined;
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  const entryOffer = !plain && ctx.entryHello?.path === ctx.live.path;
  // A page with a passkey button is sent as a passkey-only page when a matching item
  // holds a discoverable passkey; otherwise the entry it also shows is handled below as
  // on a page without the button, logged as such (ADR 0053, owner 2026-10-19 22:44 UTC).
  // With an entry to use instead, every matching item must hold one: the recipe is
  // shared, and an item without a passkey could not run it. A list of accounts beside the
  // button is sent as a list, which carries the button for the chooser's passkey route
  // (ADR 0079, owner 2026-10-25), and says nothing of the items' passkeys; the button
  // alone is sent only when the list is not, as a heading read as names no item has.
  // A frame's page never is: Pateat answers passkey requests in the tab's page only.
  const passkeyPage =
    offer &&
    ctx.document.frameId === 0 &&
    ctx.signIn?.passkey === true &&
    ctx.signIn.path === ctx.live.path;
  if (passkeyPage && !listing) {
    const sent = await sendPasskeyButton(rt, ctx, entryOffer);
    if ("answer" in sent) return sent;
    if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
    ({ offer } = sent);
  }
  // A shown email address that is no list entry is logged only (ADR 0028).
  if (offer && shownList?.missed)
    skipGeneration(rt, ctx.live, "not-a-list", undefined, shownList.missed);
  // A list announced only for the log is never sent, but may hold the site's entry.
  if (shownList && !listing && !entryOffer) offer = false;
  if (offer && (listing || ctx.signIn?.identifier)) {
    const held = heldBackSignedIn({
      list: listing,
      identifier: ctx.signIn?.identifier === true,
      entry: entryOffer,
      manual: manualPending(rt, ctx.live) !== undefined,
      asking: ctx.ask !== undefined,
      afterSignIn: rt.afterSignIn.get(ctx.document.tabId) === ctx.document.documentId,
      elsewhere: signedInElsewhere(rt, ctx.document.tabId, ctx.document.origin),
    });
    if (held?.log) skipGeneration(rt, ctx.live, held.log);
    if (held) offer = false;
  }
  if (offer && (plain?.path === ctx.live.path || listing)) {
    const sent = await sendSignInPage(rt, ctx, listing, { entryOffer, passkeyPage });
    if ("answer" in sent) return sent;
    if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
    ({ offer } = sent);
  }
  if (offer && entryOffer) {
    if (manualPending(rt, ctx.live)) {
      endManual(rt, ctx.document.tabId, "sign-in-page-required");
      return { answer: await ctx.refuse("sign-in-page-required") };
    }
    const offered = entryPage
      ? await entryOfferRefusal(rt, ctx.live)
      : { refusal: entryHeld ?? "no-return-target" };
    if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
    if ("matched" in offered) {
      ctx.live.state = "generating";
      delete ctx.live.reason;
      await publish(rt, ctx.live);
      void generateEntryFor(rt, ctx.live, offered.matched);
      return refused("generating");
    }
    skipGeneration(rt, ctx.live, offered.refusal, "entry");
    offer = false;
  }
  if (offer && ctx.unoffered?.path === ctx.live.path) {
    await noteUnoffered(rt, ctx, ctx.unoffered.why, !ctx.signIn && !shownList && !entryOffer);
    if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  }
  return {
    offer,
    entryPage,
    held: availability === "sending" || availability === "sent",
    unsent: missed ?? skipCode(ctx.live) ?? "nothing-offered",
  };
}

/**
 * The page's sign-in form. A passkey page carries the list and entry it would be announced
 * with otherwise (ADR 0053); only a plain sign-in page counts as one.
 */
const plainSignIn = (ctx: AdmitContext) => (ctx.signIn?.passkey ? undefined : ctx.signIn);

/** Whether the page said that it asks for a sign-in, also only for the log. */
const showsForm = (ctx: AdmitContext) =>
  plainSignIn(ctx) !== undefined ||
  (ctx.shown?.path === ctx.live.path &&
    !ctx.shown.opens &&
    !ctx.shown.accounts &&
    !ctx.shown.passkey);

/**
 * Sends a page for its passkey button alone. With `other`, the page is offered for
 * something else too: it then stays offered, and a refusal is not logged here. With `every`,
 * all matching items must hold a passkey, not only one of them.
 */
async function sendPasskeyButton(
  rt: Runtime,
  ctx: AdmitContext,
  other: boolean,
  every = other,
): Promise<Offered> {
  // The page right after a sign-in is never sent as a passkey-only page.
  if (
    !manualPending(rt, ctx.live) &&
    rt.afterSignIn.get(ctx.document.tabId) === ctx.document.documentId
  ) {
    if (!other) skipGeneration(rt, ctx.live, "after-sign-in");
    return { offer: other };
  }
  let missed: [GenerationMiss, (string | undefined)?] = ["vault-unavailable", "error"];
  const scope = await generationSlotsFor(
    rt,
    ctx.live,
    (...reason) => {
      missed = reason;
    },
    every ? "every" : "some",
  ).catch(() => undefined);
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  if (scope) {
    ctx.live.state = "generating";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
    void generateFor(rt, ctx.live, scope, undefined, undefined, true);
    return refused("generating");
  }
  if (!other) skipGeneration(rt, ctx.live, missed[0], undefined, missed[1]);
  return { offer: other };
}

/** Sends a page as a sign-in form or as a list of accounts, for the matching vault items. */
async function sendSignInPage(
  rt: Runtime,
  ctx: AdmitContext,
  listing: ListOffer | undefined,
  { entryOffer, passkeyPage }: { entryOffer: boolean; passkeyPage: boolean },
): Promise<Offered> {
  let missed: [GenerationMiss, (string | undefined)?] = ["vault-unavailable", "error"];
  const scope = await pageGenerationScope(rt, ctx.live, (...reason) => {
    missed = reason;
  }).catch(() => undefined);
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  const listed =
    scope && listing
      ? await listedNames(rt, ctx.live, scope, listing.names ?? [], rawPath(ctx.live))
      : undefined;
  if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  const sends = sendsPage(scope, listing, listed);
  if (sends.scope) {
    ctx.live.state = "generating";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
    const { live } = ctx;
    void generateFor(rt, live, sends.scope, sends.names ? { names: sends.names } : undefined).then(
      () => offerAfterClassified(rt, live),
    );
    return refused("generating");
  }
  const { miss, button, entry } = sends;
  // A passkey page whose shown texts name no item's account is sent for its button
  // alone (ADR 0053, ADR 0079), which asks for no slot, so also without the list's
  // scope; otherwise it is logged as for the list alone.
  if (passkeyPage && button) {
    const sent = await sendPasskeyButton(rt, ctx, true, entryOffer);
    if ("answer" in sent) return sent;
    if (rt.documents.get(ctx.key) !== ctx.live) return refused("stale-document");
  }
  // No vault item matches this page, the vault could not tell, or no shown text names
  // an item's username, so it is not sent. A page offered only by its short texts is
  // mostly ordinary browsing, so that is logged at debug level (ADR 0019): most pages
  // show a short text beside a button. Such a page may still hold the site's sign-in
  // entry.
  if (miss || listing?.names)
    skipGeneration(
      rt,
      ctx.live,
      "no-listed-account",
      undefined,
      miss ?? logCode(missed.filter(Boolean).join(":")),
    );
  else skipGeneration(rt, ctx.live, missed[0], undefined, missed[1]);
  return { offer: entry && entryOffer };
}

/**
 * Logs why a page offered for generation showed nothing to send by the end of the step wait;
 * mostly ordinary browsing, so at debug level (ADR 0019). The tab's next document after a
 * submitted sign-in form is known only here. A page that looks like a verification but is
 * never sent, a secret answer of `type="text"`, is counted at info level when a vault item
 * matches it, as it would for a page that is sent (ADR 0035).
 */
async function noteUnoffered(
  rt: Runtime,
  ctx: AdmitContext,
  why: NonNullable<Unoffered>["why"],
  nothing: boolean,
): Promise<void> {
  // A secret answer on the tab's next document after a sign-in is part of that sign-in,
  // so it is not counted.
  const afterSubmit = rt.afterSignIn.get(ctx.document.tabId) === ctx.document.documentId;
  if (why === "text-answer" && !afterSubmit) {
    const counted = (await generationSlotsFor(rt, ctx.live).catch(() => undefined)) !== undefined;
    if (rt.documents.get(ctx.key) !== ctx.live) return;
    if (counted) {
      skipGeneration(rt, ctx.live, why);
      return;
    }
  }
  if (nothing)
    skipGeneration(
      rt,
      ctx.live,
      "nothing-offered",
      undefined,
      (why === "no-list" || why === "text-answer") && afterSubmit ? "after-sign-in" : why,
    );
}
