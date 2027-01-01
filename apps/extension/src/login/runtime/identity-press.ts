import * as v from "valibot";
import type { LoginAttemptMetadata, LoginStep } from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import type { IdentityValue } from "../../page/identity-page";
import { loginFillsUsername } from "../vault";
import {
  identityLookResultSchema,
  identityPressResultSchema,
  type AskedQuestion,
  type executionResultSchema,
  type LoginSecretKind,
} from "../wire";
import { report, send } from "./attempt";
import { confirmCurrent, type confirmPlan } from "./confirm-scope";
import type { ConfirmWork } from "./confirm-state";
import { accountUnsure } from "./identity-account";
import {
  barringClaim,
  claimPress,
  recentClaim,
  settlePress,
  type PressClaim,
  type PressKey,
} from "./identity-claims";
import type { Runtime } from "./state";
import { signInsLooked } from "./signed-in-by-hand";
import { siteOf } from "./steps";
import type { LiveDocument } from "./types";

// The press after the fill of a page that only confirms who the person is, by a password or a
// secret answer (ADR 0035 amendment of 2026-12-31; owner, 2026-12-31 13:13 UTC), also in a tab
// where Pateat did not log in (amendment of 2027-01-01). The fill itself
// is every verification page's (`confirm-fill.ts`); this decides before it whether the page is
// one to press, keeps that, and has the document press once. Whatever is in doubt leaves the page
// filled and the button to the person, with the reason in the log.

/** The press of one confirmation fill, in memory only and without the value. */
export type IdentityWork = {
  id: string;
  /** `typed` once the document may ask for the press, `pressed` once it may press. */
  stage: "typing" | "typed" | "pressed";
};
/** A press the tab made last, until its page is known to have taken or refused the value. */
export type IdentityPressed = {
  id: string;
  claim: PressClaim;
  origin: string;
  documentId: string;
  /**
   * The first page the tab showed after it, which may be the site's sign-in page, or then the
   * page of the press again.
   */
  next?: { documentId: string; path: string };
};

type Fill = Extract<LoginStep, { kind: "fill" }>;
type Plan = NonNullable<Awaited<ReturnType<typeof confirmPlan>>>;
type Execution = v.SafeParseResult<typeof executionResultSchema>;
type Outcome = "submitted" | "fill-only" | "shown-again";

function log(rt: Runtime, live: LiveDocument, outcome: Outcome, reason?: string): void {
  const { tabId, origin } = live.document;
  report(rt, live.document, {
    type: "identity-page",
    tabId,
    origin,
    outcome,
    ...(reason ? { reason } : {}),
  });
}

/** The value of a fill's one field, as the page is asked about it: by its vault field's name. */
function valueOf(
  plan: Plan,
  fieldId: string,
  value: { secret?: LoginSecretKind | undefined; question?: AskedQuestion | undefined },
): IdentityValue | undefined {
  if (value.secret === "password") return { password: true };
  const { connection, account, item } = plan;
  if (loginFillsUsername(connection, account.itemId, fieldId)) return undefined;
  const name = item.fields.find((field) => field.id === fieldId)?.name?.trim();
  return name && name.length <= 200
    ? { name, ...(value.question ? { question: value.question } : {}) }
    : undefined;
}

/** Names the account of a claim: the page's origin, the vault connection and the item. */
const accountOf = ({ live, account: { connectionId, itemId } }: ConfirmWork) =>
  JSON.stringify([live.document.origin, connectionId, itemId]);

/**
 * The page of `work` shows again and gets nothing, as it sends itself with the value it got after
 * this login (`typedBefore`): the site refused that value, so no later login sends it either.
 * `asks` says whether the page still shows the field: a site may show at the same address what
 * comes after a value it took.
 */
export async function identityAgain(
  rt: Runtime,
  work: ConfirmWork,
  asks: () => Promise<boolean>,
): Promise<void> {
  const { live, parent } = work;
  const { tabId, frameId } = live.document;
  const account = accountOf(work);
  const claim = rt.confirmFill.presses.find(
    (entry) =>
      entry.state === "sent" &&
      entry.itself &&
      entry.login === parent?.id &&
      (parent || entry.tabId === tabId) &&
      entry.account === account &&
      entry.path === live.path,
  );
  if (!claim || frameId !== 0 || !(await asks()) || claim.state !== "sent") return;
  await settlePress(rt, claim, "refused");
  if (rt.identityPresses.get(tabId)?.claim === claim) rt.identityPresses.delete(tabId);
  log(rt, live, "shown-again");
}

/**
 * Whether the page `work` is about to fill gets its button pressed too, asked before anything is
 * typed: a page of the tab's own confirmed login, or of the account that a tab without one shows
 * (`identity-account.ts`), in its top document, that only confirms the person by the fill's one
 * value, was reached by links or addresses alone, and did not get this value before. That it gets
 * it now is kept first. Undefined when it is only filled, which is logged with the reason, and
 * `refused` when typing alone would send again a value that was sent before: the page sent
 * itself with it then, or may by the recipe (`goesOn`). `alone` says that the page's recipe
 * fills nothing else there, as a code beside the value.
 */
export async function preparePress(
  rt: Runtime,
  work: ConfirmWork,
  plan: Plan,
  step: Fill,
  values: readonly {
    slot: string;
    secret?: LoginSecretKind | undefined;
    question?: AskedQuestion | undefined;
  }[],
  { alone, goesOn }: { alone: boolean; goesOn: boolean },
) {
  const { pageReach } = rt.options;
  const { live, parent } = work;
  // A registration page confirms nobody.
  if (work.shown === "registration") return undefined;
  const fillOnly = (reason: string) => {
    log(rt, live, "fill-only", reason);
    return undefined;
  };
  const { tabId, frameId, documentId, origin } = live.document;
  if (work.pick) return fillOnly("popup-fill");
  if (!pageReach) return fillOnly("reached-unknown");
  if (frameId !== 0) return fillOnly("frame");
  const [field, ...more] = step.fields;
  const [first] = values;
  const fieldId = plan.binding.slots.find(({ slot }) => slot === field?.slot)?.fieldId;
  if (!field || !first || !fieldId || more.length || field.split || field.characters)
    return fillOnly("fields");
  const key: PressKey = {
    ...(parent ? { login: parent.id } : {}),
    tabId,
    account: accountOf(work),
    path: live.path,
    fieldId,
  };
  // The site may answer a wrong value by the same question under another path.
  const last = rt.identityPresses.get(tabId);
  if (
    last?.next?.documentId === documentId &&
    last.next.path === live.path &&
    last.claim.path !== key.path &&
    last.claim.login === key.login &&
    last.claim.account === key.account &&
    last.claim.fieldId === key.fieldId
  ) {
    const {
      claim,
      claim: { itself },
    } = last;
    rt.identityPresses.delete(tabId);
    await settlePress(rt, claim, "refused");
    const here = await claimPress(rt, key).catch(() => undefined);
    if (here) await settlePress(rt, here, "refused", itself);
    log(rt, live, "shown-again", "other-path");
    return itself || goesOn ? ("refused" as const) : undefined;
  }
  const barring = barringClaim(rt, key);
  if (barring) {
    // The same page asks again right after it: the site refused the value.
    const again =
      barring.state === "sent" &&
      barring.login === parent?.id &&
      (parent !== undefined || (barring.tabId === tabId && recentClaim(barring)));
    if (again) {
      await settlePress(rt, barring, "refused");
      rt.identityPresses.delete(tabId);
      log(rt, live, "shown-again");
    } else
      fillOnly(
        // Where a page in between led back here, that is all that is known of it.
        barring.state === "refused" && !(last?.claim === barring && last.next)
          ? "refused-before"
          : "sent-before",
      );
    // Where the page sends itself, typing the value again would send it again.
    return barring.state !== "unsent" && (barring.itself || goesOn)
      ? ("refused" as const)
      : undefined;
  }
  if (!alone) return fillOnly("fields");
  const value = valueOf(plan, fieldId, first);
  if (!value) return fillOnly("unnamed");
  if (work.shown === "only") await signInsLooked(rt, work);
  const unsure = accountUnsure(rt, work);
  if (unsure) return fillOnly(unsure);
  const id = newId();
  const looked = v.safeParse(
    identityLookResultSchema,
    await send(rt, live, {
      type: "login.identity.look",
      pressId: id,
      path: live.path,
      origin,
      target: field.target,
      value,
    }).catch(() => undefined),
  );
  if (!looked.success) return fillOnly("unreachable");
  if (!looked.output.ok) return fillOnly(looked.output.reason);
  const reach = await pageReach.of(tabId, { documentId, path: live.path });
  if (reach !== "link") return fillOnly(`reached-${reach}`);
  if (!confirmCurrent(rt, work)) return fillOnly("changed");
  const claim = await claimPress(rt, key).catch(() => undefined);
  if (!claim) return fillOnly("claim");
  const press: IdentityWork = { id, stage: "typing" };
  work.press = press;
  const pressed = () => press.stage === "pressed";
  let typing = false;
  let ended = false;
  const end = async (outcome: Outcome, reason: string | undefined, itself = false) => {
    ended = true;
    if (outcome === "submitted" || itself) {
      rt.identityPresses.set(tabId, { id, claim, origin, documentId });
      if (itself) await settlePress(rt, claim, "sent", true);
    } else await settlePress(rt, claim, "unsent");
    log(rt, live, outcome, reason);
  };
  return {
    /** The value goes to the page now. */
    typing: () => {
      typing = true;
    },
    /** The value went in, and the page sends itself with it: nothing is pressed. */
    sent: () => end("submitted", "by-itself", true),
    /** Has the document press, once the fill went in. */
    run: async (typed: string, expiresAt: number, username: string | undefined) => {
      press.stage = "typed";
      const command = {
        type: "login.identity.press",
        pressId: id,
        expiresAt,
        value: typed,
        ...(username ? { account: { username } } : {}),
      };
      const answer = v.safeParse(
        identityPressResultSchema,
        await send(rt, live, command)
          .catch(() => undefined)
          .finally(() => {
            command.value = "";
            if (command.account) command.account.username = "";
          }),
      );
      // Without an answer the page left, as the press has it do, or by itself before that.
      if (!answer.success)
        await (pressed() ? end("submitted", undefined) : end("fill-only", "page-left", true));
      else if (answer.output.ok)
        await end(
          "submitted",
          answer.output.itself ? "by-itself" : undefined,
          answer.output.itself === true,
        );
      else await end("fill-only", answer.output.reason);
    },
    /**
     * The fill ended, with the document's answer to it when it was sent one. `authorized` says
     * that the document was allowed to type.
     */
    done: async (response: Execution | undefined, authorized: boolean) => {
      delete work.press;
      if (ended) return;
      if (!typing) await end("fill-only", "changed");
      // A page that left while the value was typed, as at its last key, may have sent it.
      else if (!response?.success) await end("fill-only", "page-left", authorized);
      else if (response.output.reason === "submitted") await end("submitted", "by-itself", true);
      else await end("fill-only", response.output.ok ? "kept" : "not-filled");
    },
  };
}

/**
 * The tab's top document announced itself, `signIn` when it is a sign-in page. The first one at
 * another path took the value, unless it turns out to be the site's sign-in page, which the end
 * of the tab's login tells (`identitySignedOut`), or without a login this announcement.
 */
export function identityMoved(rt: Runtime, live: LiveDocument, signIn: boolean): void {
  const { document, path } = live;
  const { tabId, documentId, origin } = document;
  const pressed = rt.identityPresses.get(tabId);
  if (!pressed) return;
  const { claim, next } = pressed;
  if (
    signIn &&
    claim.login === undefined &&
    (!next || (next.documentId === documentId && next.path === path)) &&
    siteOf(origin) === siteOf(pressed.origin)
  ) {
    rt.identityPresses.delete(tabId);
    void settlePress(rt, claim, "refused");
    log(rt, live, "shown-again", "signed-out");
    return;
  }
  if (next) {
    if (next.documentId === documentId && next.path === path) return;
    if (origin === pressed.origin && path === claim.path) {
      // One page in between, as one that only says the value was wrong, leads back to the question.
      pressed.next = { documentId, path };
      void settlePress(rt, claim, "refused");
    } else rt.identityPresses.delete(tabId);
    return;
  }
  if (origin === pressed.origin && path === claim.path) return;
  pressed.next = { documentId, path };
  void settlePress(rt, claim, "passed");
}

/**
 * The site signed the tab out of `login`: its sign-in form shows on `live`. Right after a value
 * was sent, that is how the site refused it, so the next login does not send it again.
 */
export function identitySignedOut(
  rt: Runtime,
  login: LoginAttemptMetadata,
  live: LiveDocument,
): void {
  const { tabId } = live.document;
  const pressed = rt.identityPresses.get(tabId);
  if (pressed?.claim.login !== login.id) return;
  rt.identityPresses.delete(tabId);
  void settlePress(rt, pressed.claim, "refused");
  log(rt, live, "shown-again", "signed-out");
}

/** The page showed an error in place after the press `id`. */
export function identityRefused(rt: Runtime, live: LiveDocument, id: string): void {
  const pressed = rt.identityPresses.get(live.document.tabId);
  if (pressed?.id !== id || pressed.documentId !== live.document.documentId) return;
  rt.identityPresses.delete(live.document.tabId);
  void settlePress(rt, pressed.claim, "refused");
  log(rt, live, "shown-again", "error");
}
