import * as v from "valibot";
import {
  type LoginAttemptMetadata,
  type LoginBindingTemplate,
  type LoginOperation,
  type LoginRecipe,
  loginDocumentSchema,
  sameLoginDocument,
} from "@pateat/contracts";
import { storage } from "wxt/utils/storage";
import type { AskedQuestion } from "../wire";
import type { ConfirmVisit, LiveDocument } from "./types";
import type { Runtime } from "./state";
import type { ConfirmPick } from "./confirm-pick-scope";
import type { IdentityWork } from "./identity-press";
import { signedInByPateat } from "./signed-in-by-hand";
import { frameKey } from "./steps";
import { MAX_PRESS_CLAIMS, pressClaimSchema, type PressClaim } from "./identity-claims";

const KEY = "session:pateat.confirm-fills.v1" as const;
const proofSchema = v.strictObject({
  id: v.string(),
  tabId: v.number(),
  origin: v.string(),
  connectionId: v.string(),
  itemId: v.string(),
  /** A page that asks for the birth date got it after this login (amendment of 2026-12-31). */
  birthDate: v.optional(v.literal(true)),
});
const claimSchema = v.strictObject({
  key: v.string(),
  tabId: v.number(),
  document: loginDocumentSchema,
  /** The tab's top document when it was claimed; a new top document drops the claim. */
  top: v.optional(v.string()),
});
/**
 * A value typed after the login on a page that may send itself with it, and would get it again
 * at each load (ADR 0035 amendment of 2026-12-31).
 */
const typedSchema = v.strictObject({
  tabId: v.number(),
  /** The account's origin, whose next login in the tab starts anew. */
  origin: v.string(),
  /** The account, the page and the slots ({@link typedKey}). */
  key: v.string(),
  /** Of an authenticator app's code: the page the tab showed, as {@link pressedOn} names it. */
  page: v.optional(v.string()),
});
export const MAX_CHOICE_CLAIMS = 100;
/** A press of the button beside a mailed password's choices (`choice-claims.ts`). */
const choiceClaimSchema = v.strictObject({
  /** The login that stopped at the page, or that the page came after. */
  login: v.string(),
  /** The page stopped that login. */
  during: v.boolean(),
  /** The page's origin, vault connection and item. */
  account: v.string(),
  path: v.string(),
  /**
   * `sent` before the page is asked to press, and until it is known what became of it; `unsent`
   * when it was not pressed; `passed` once the tab showed another path or the login was confirmed;
   * `refused` once choices or an error showed again, or the site signed the tab out.
   */
  state: v.picklist(["sent", "unsent", "passed", "refused"]),
});
export type ChoiceClaim = v.InferOutput<typeof choiceClaimSchema>;
/** A page whose choices wait for their mail. */
const choiceWaitedSchema = v.strictObject({
  login: v.string(),
  tabId: v.number(),
  documentId: v.string(),
  /** When its mail can no longer arrive. */
  until: v.number(),
  /** It ended without its mail. */
  over: v.optional(v.literal(true)),
  /** The person chose by hand, so the wait counts only for the tab's `next` page. */
  byHand: v.optional(v.literal(true)),
  next: v.optional(v.string()),
});
export type ChoiceWaited = v.InferOutput<typeof choiceWaitedSchema>;
/** Of normal windows and of private ones each. */
export const MAX_BY_HAND = 200;
/**
 * A sign-in page where the person may have signed in themselves (`signed-in-by-hand.ts`). With
 * neither site nor items it counts for every account on every site, with a site alone there.
 */
const byHandSchema = v.strictObject({
  /** The page's site, only where an item of the vault matches the page. */
  site: v.optional(v.string()),
  /** The items that match it, or may; a connection alone stands for each of its items. */
  items: v.optional(
    v.array(v.strictObject({ connectionId: v.string(), itemId: v.optional(v.string()) })),
  ),
  /** The document it showed in, until the vault could be asked about all of its items. */
  document: v.optional(v.string()),
  /** The page's origin, in a normal window, while a part of the vault could not be asked. */
  origin: v.optional(v.string()),
  /** The sites that a login of Pateat signed in to since. */
  except: v.optional(v.pipe(v.array(v.string()), v.maxLength(MAX_BY_HAND))),
  /** In private windows, which have a session of their own. */
  private: v.optional(v.literal(true)),
});
export type ByHand = v.InferOutput<typeof byHandSchema>;
const schema = v.strictObject({
  proofs: v.pipe(v.array(proofSchema), v.maxLength(100)),
  claims: v.pipe(v.array(claimSchema), v.maxLength(512)),
  typed: v.pipe(v.array(typedSchema), v.maxLength(512)),
  presses: v.optional(v.pipe(v.array(pressClaimSchema), v.maxLength(MAX_PRESS_CLAIMS))),
  choices: v.optional(v.pipe(v.array(choiceClaimSchema), v.maxLength(MAX_CHOICE_CLAIMS))),
  waited: v.optional(v.pipe(v.array(choiceWaitedSchema), v.maxLength(MAX_CHOICE_CLAIMS))),
  byHand: v.optional(v.pipe(v.array(byHandSchema), v.maxLength(2 * MAX_BY_HAND))),
});
type Proof = v.InferOutput<typeof proofSchema>;
type Claim = v.InferOutput<typeof claimSchema>;
type Typed = v.InferOutput<typeof typedSchema>;
/** One tab never holds more claims, or typed values, than this, so it cannot use up every other tab's. */
export const TAB_CLAIMS = 64;
/** Closed master password windows remembered for one tab's pages it no longer shows. */
export const DECLINED_KEPT = 16;
/** How a document's confirmation fill on a path ended, for the popup (ADR 0038). */
export type ConfirmOutcome =
  | "confirm-filled"
  | "confirm-fill-kept"
  | "confirm-fill-stopped"
  | RegistrationOutcome;
/** How the fill of a registration page ended (ADR 0018 amendment of 2026-12-30). */
export type RegistrationOutcome = "registration-filled" | "registration-fill-stopped";
/**
 * Whose account fills a verification page, as its log entries name it, never the account:
 * the tab's confirmed login's, the person's **Fill** pick's, the one account whose username
 * the page shows (amended 2026-11-22), or the page's only matching account (amended
 * 2026-12-10); `registration` for a registration page, filled with the account a login there
 * would use (ADR 0018 amendment of 2026-12-30).
 */
export type ConfirmAccountSource = "login" | "pick" | "shown" | "only" | "registration" | "reset";
/**
 * A master password the confirmation's own window accepted for `attemptId connectionId`:
 * it fills the document once, on the path and with the recipe it was asked for, before it
 * expires (ADR 0035 delivery 3).
 */
export type ConfirmGrant = { grant: string; path: string; recipeId: string; expires: number };
/** Whose account a confirmation work fills, for its log rows. */
export const sourceOf = (work: Pick<ConfirmWork, "pick" | "shown">): ConfirmAccountSource =>
  work.pick ? "pick" : work.shown === "username" ? "shown" : (work.shown ?? "login");

/**
 * What a fill for the page's only matching account (amended 2026-12-10) found its scope
 * with: the settings revision and each vault connection's snapshot and state. Any sync
 * replaces a snapshot ID, so an item a sync added meanwhile is noticed, as for a login's
 * single match (`choice-save.ts`).
 */
export const confirmScopeKey = (snapshot: {
  snapshot: { revision: number };
  catalog: {
    connections: readonly {
      id: string;
      snapshotId?: string | undefined;
      state?: string | undefined;
      signedOut?: true | undefined;
    }[];
  };
}): string =>
  JSON.stringify([
    snapshot.snapshot.revision,
    snapshot.catalog.connections.map((entry) => [
      entry.id,
      entry.snapshotId,
      entry.state,
      entry.signedOut,
    ]),
  ]);

export type ConfirmWork = {
  live: LiveDocument;
  /** Whose fill this is: the tab's confirmed login's ID, or the person's popup press's. */
  id: string;
  /** The account that fills: the confirmed login's, or the one the person chose. */
  account: { origin: string; connectionId: string; itemId: string };
  /** The tab's confirmed login whose account fills automatically (ADR 0035 delivery 3). */
  parent?: LoginAttemptMetadata;
  /** The person's **Fill** press in the popup, in place of `parent` (amended 2026-11-17). */
  pick?: ConfirmPick;
  /**
   * In place of both, in a tab without Pateat's login: the page shows the username of
   * this one matching account (`username`, ADR 0035, amended 2026-11-22), or it is the
   * page's only matching account (`only`, amended 2026-12-10), or the page registers an
   * account (`registration`, ADR 0018 amendment of 2026-12-30), or it resets a password and
   * asks for an authenticator app's code (`reset`, ADR 0035 amendment of 2027-01-02).
   */
  shown?: "username" | "only" | "registration" | "reset";
  /**
   * For `only` and `registration`, and for the only match of a `reset`: the `confirmScopeKey`
   * the account was found with.
   */
  onlyScope?: string;
  /** For `only`: the page shows an account that is not this one's username. */
  otherShown?: true;
  topDocumentId: string | undefined;
  policyRevision?: number;
  snapshotId?: string;
  scopeMark?: string;
  reprompted?: true;
  operation?: LoginOperation;
  /** The operation the page was last allowed to type, so one that then leaves took its value. */
  authorized?: LoginOperation;
  recipe?: LoginRecipe;
  /**
   * The field of the account's item that answers the question the page asks at a slot which
   * nothing else names (`findAnswer`), and what the page must still ask as it is typed.
   */
  answer?: LoginBindingTemplate[number] & { ask: AskedQuestion };
  /** The press that follows the fill of a page that only confirms the person. */
  press?: IdentityWork;
  /** Where a fill that stopped stopped, for its log row only (ADR 0035 delivery 3). */
  stoppedAt?: ConfirmStop;
  cancelled: boolean;
  generation: boolean;
};

/**
 * Where a confirmation fill stopped: the recipe has no fillable step on the path
 * (`no-step`); no account, or the page, settings or vault no longer admit the fill
 * (`account`); no master password could be asked or it was not given (`reprompt`); no
 * binding for its slots (`plan`), or its item makes no authenticator app's code (`no-code`);
 * the page's content script did not answer (`unreachable`)
 * or the step never became ready there (`not-ready`); the page's card judgement names one of
 * the step's inputs as a card's security code (`card-code`); another fill's claim (`claim`); the
 * page may send itself with the value, which was typed there before (`typed`); a
 * value it may not use, could not read or that its inputs cannot take (`value`); its
 * authority changed meanwhile (`changed`); the page refused the delivery (`delivery`); or
 * an error (`error`). A fill that waits for its master password window or found its step
 * already claimed logs `asked` or `claimed` instead, on its `confirm-fill` row.
 */
export type ConfirmStop =
  | "no-step"
  | "account"
  | "reprompt"
  | "plan"
  | "no-code"
  | "unreachable"
  | "not-ready"
  | "card-code"
  | "claim"
  | "typed"
  | "value"
  | "changed"
  | "delivery"
  | "error"
  | "asked"
  | "claimed";

/** No account is known for a page, with why a login there would be refused (`choose`). */
export type NoAccount = `no-account:${string}`;

/** Session evidence outlives the worker, never a browser restart. No values are stored. */
export function createConfirmState() {
  const state = {
    proofs: [] as Proof[],
    claims: [] as Claim[],
    /** Which values went to a page that only confirms the person (`identity-claims.ts`). */
    presses: [] as PressClaim[],
    /** Where the button beside a mailed password's choices was pressed (`choice-claims.ts`). */
    choices: [] as ChoiceClaim[],
    /** Which pages of which login waited for a mail that names their choices. */
    waited: [] as ChoiceWaited[],
    /** Where the account of a tab without a login is not known by the vault alone. */
    byHand: [] as ByHand[],
    typed: [] as Typed[],
    work: new Map<number, ConfirmWork>(),
    /** Each tab's latest **Fill** press from the popup, in memory only. */
    picks: new Map<number, ConfirmPick>(),
    /**
     * `tabId documentId` to how its fill on `path` ended, in memory only; `declined` when
     * the person closed its master password window.
     */
    outcomes: new Map<
      string,
      {
        path: string;
        reason: ConfirmOutcome;
        declined?: true;
        accountSource?: ConfirmAccountSource;
        stoppedAt?: ConfirmStop | NoAccount;
        /** The visit the fill ended in, whose rows alone log this end. */
        visit?: ConfirmVisit;
      }
    >(),
    /** `tabId documentId` to the grant its window left for the document's next announcement. */
    verified: new Map<string, ConfirmGrant>(),
    /** The announcement that took its document's grant, for its own fill only. */
    granted: new WeakMap<LiveDocument, ConfirmGrant>(),
    /** Documents whose confirmation waits for its master password window to answer. */
    asking: new Set<string>(),
    healthy: true,
    queue: Promise.resolve(),
    loaded: Promise.resolve(),
  };
  state.loaded = storage
    .getItem(KEY)
    .then((value) => {
      if (value === null || value === undefined) return undefined;
      const parsed = v.safeParse(schema, value);
      if (!parsed.success) {
        state.healthy = false;
        return undefined;
      }
      state.proofs = parsed.output.proofs;
      state.claims = parsed.output.claims;
      state.presses = parsed.output.presses ?? [];
      state.choices = parsed.output.choices ?? [];
      state.waited = parsed.output.waited ?? [];
      state.byHand = parsed.output.byHand ?? [];
      state.typed = parsed.output.typed;
      return undefined;
    })
    .catch(() => {
      state.healthy = false;
    });
  return state;
}

export async function writeConfirmState(rt: Runtime): Promise<void> {
  const state = rt.confirmFill;
  state.queue = state.queue.then(async () => {
    if (!state.healthy) throw new Error("confirmation-storage-failed");
    const { proofs, claims, typed, presses, choices, waited, byHand } = state;
    await storage.setItem(KEY, {
      proofs,
      claims,
      typed,
      ...(presses.length ? { presses } : {}),
      ...(choices.length ? { choices } : {}),
      ...(waited.length ? { waited } : {}),
      ...(byHand.length ? { byHand } : {}),
    });
    return undefined;
  });
  try {
    await state.queue;
  } catch {
    state.healthy = false;
    throw new Error("confirmation-storage-failed");
  }
}

/** Called only at a newly confirmed authentication, after its local journal write. */
export async function rememberConfirmAuthentication(rt: Runtime, metadata: LoginAttemptMetadata) {
  await rt.confirmFill.loaded;
  if (
    !rt.confirmFill.healthy ||
    metadata.state !== "authenticated" ||
    metadata.unconfirmed ||
    // The person may have finished it with another account (ADR 0029).
    metadata.failureShown ||
    metadata.fillOnly ||
    metadata.signInFill
  )
    return;
  const { proofs } = rt.confirmFill;
  const found = proofs.find((entry) => entry.id === metadata.id);
  if (found) return;
  rt.confirmFill.proofs = proofs.filter(
    (entry) => entry.tabId !== metadata.document.tabId || entry.origin !== metadata.account.origin,
  );
  rt.confirmFill.typed = rt.confirmFill.typed.filter(
    (entry) => entry.tabId !== metadata.document.tabId || entry.origin !== metadata.account.origin,
  );
  signedInByPateat(rt, metadata.document.tabId, metadata.account.origin);
  if (rt.confirmFill.proofs.length >= 100) return;
  rt.confirmFill.proofs.push({
    id: metadata.id,
    tabId: metadata.document.tabId,
    origin: metadata.account.origin,
    connectionId: metadata.account.connectionId,
    itemId: metadata.account.itemId,
  });
  // The choices it sent were the right ones.
  for (const claim of rt.confirmFill.choices)
    if (claim.login === metadata.id && claim.state === "sent") claim.state = "passed";
  await writeConfirmState(rt);
  rt.options.cardPage?.ready(metadata.document.tabId);
}

/** Whether a page after the login `id` already got the birth date, also before a restart. */
export const birthDateGiven = (rt: Runtime, id: string): boolean =>
  rt.confirmFill.proofs.some((entry) => entry.id === id && entry.birthDate === true);

/**
 * Keeps that a page after the login `id` gets the birth date, before it does: once per login,
 * whatever becomes of it. False when one had it before, or when that cannot be kept.
 */
export async function claimBirthDate(rt: Runtime, id: string): Promise<boolean> {
  const proof = rt.confirmFill.proofs.find((entry) => entry.id === id);
  if (!rt.confirmFill.healthy || !proof || proof.birthDate) return false;
  proof.birthDate = true;
  await writeConfirmState(rt);
  return true;
}

/**
 * Whether the login's tab still shows the page it left when a tab it opened proved the
 * sign-in (ADR 0022 amendment of 2026-12-26): a step of that finished login, whose form still
 * shows. Before the tab's page announced itself to a restarted worker, that is not known and
 * the page counts as left.
 */
export function onLeftPage(rt: Runtime, metadata: LoginAttemptMetadata): boolean {
  if (metadata.openedTab !== true) return false;
  const { tabId, documentId } = metadata.document;
  const top = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  return top === undefined || top.document.documentId === documentId;
}

/**
 * Whether the page the login's tab shows now, or a frame of it, comes after that confirmed
 * login, so that it may be a verification of the login's account. The page a login left is
 * none: it would get the login's own secrets a second time.
 */
export function hasConfirmAuthentication(rt: Runtime, metadata: LoginAttemptMetadata): boolean {
  return (
    rt.confirmFill.healthy &&
    !onLeftPage(rt, metadata) &&
    metadata.state === "authenticated" &&
    !metadata.unconfirmed &&
    !metadata.fillOnly &&
    !metadata.signInFill &&
    rt.confirmFill.proofs.some(
      (entry) =>
        entry.id === metadata.id &&
        entry.tabId === metadata.document.tabId &&
        entry.origin === metadata.account.origin &&
        entry.connectionId === metadata.account.connectionId &&
        entry.itemId === metadata.account.itemId,
    )
  );
}

/**
 * One classification attempt per authenticated document and path, or per **Fill** press:
 * `id` is the login's or the press's.
 */
export const confirmationGenerationKey = (id: string, live: LiveDocument) =>
  JSON.stringify(["generation", id, live.document, live.path]);

export const hasConfirmClaim = (rt: Runtime, key: string): boolean =>
  rt.confirmFill.claims.some((entry) => entry.key === key);

/**
 * The generation claim of a **Fill** press (amended 2026-11-17): one per document and
 * path, whichever press sent it. Kept in the session store with the other claims, it also
 * holds that document from starting a login on that path, across a worker restart. A
 * generation the service gave no answer to drops it (`releaseConfirmClaim`).
 */
export const pressGenerationKey = (live: LiveDocument) => confirmationGenerationKey("pick", live);

const PRESS_PREFIX = '["generation","pick",';

/** Drops the press holds of `live`'s document on the paths it left. */
export function releasePressHolds(rt: Runtime, live: LiveDocument): void {
  const left = (key: string) => {
    if (!key.startsWith(PRESS_PREFIX)) return false;
    try {
      const [, , document, path] = JSON.parse(key) as [string, string, unknown, string];
      const parsed = v.safeParse(loginDocumentSchema, document);
      return (
        parsed.success && sameLoginDocument(parsed.output, live.document) && path !== live.path
      );
    } catch {
      return false;
    }
  };
  if (!rt.confirmFill.claims.some((entry) => left(entry.key))) return;
  update(rt, (state) => {
    const before = state.claims.length;
    state.claims = state.claims.filter((entry) => !left(entry.key));
    return state.claims.length !== before;
  });
}

/**
 * Drops the claim `key`: a press's generation that got no answer from the service leaves
 * no claim, so it holds nothing and a later press may send the page again.
 */
export async function releaseConfirmClaim(rt: Runtime, key: string): Promise<void> {
  const state = rt.confirmFill;
  const before = state.claims.length;
  state.claims = state.claims.filter((entry) => entry.key !== key);
  if (state.claims.length !== before) await writeConfirmState(rt);
}

/** Claim before any read/delivery; an unknown acknowledgement is never replayed. */
export async function claimConfirm(rt: Runtime, work: ConfirmWork, key: string): Promise<boolean> {
  const state = rt.confirmFill;
  const { tabId, frameId, documentId } = work.live.document;
  if (
    !state.healthy ||
    state.claims.some((entry) => entry.key === key) ||
    state.claims.length >= 512 ||
    state.claims.filter((entry) => entry.tabId === tabId).length >= TAB_CLAIMS
  )
    return false;
  const top = frameId === 0 ? documentId : work.topDocumentId;
  state.claims.push({
    key,
    tabId,
    document: work.live.document,
    ...(top === undefined ? {} : { top }),
  });
  await writeConfirmState(rt);
  return !work.cancelled && state.work.get(work.live.document.tabId) === work;
}

/** Names what `work` types into `slots` of its page, whichever login or press has it typed. */
export const typedKey = ({ account, live }: ConfirmWork, slots: readonly string[]): string =>
  JSON.stringify([
    account.origin,
    account.connectionId,
    account.itemId,
    live.document.origin,
    live.path,
    slots,
  ]);
const pageName = (origin: string, path: string) => JSON.stringify([origin, path]);

/** Whether the value `key` names went into its page in the tab before. */
export const typedBefore = (rt: Runtime, tabId: number, key: string): boolean =>
  rt.confirmFill.typed.some((entry) => entry.tabId === tabId && entry.key === key);

/**
 * Keeps that the value `key` names goes into its page, before it does, as a page that sends
 * itself may be gone before it answers. `known` when it was kept already, `full` when the tab
 * has too many, so nothing may go in.
 */
export async function noteTyped(
  rt: Runtime,
  { live, account }: ConfirmWork,
  key: string,
  code: boolean,
): Promise<"new" | "known" | "full"> {
  const { typed } = rt.confirmFill;
  const { tabId } = live.document;
  if (typedBefore(rt, tabId, key)) return "known";
  if (typed.length >= 512 || typed.filter((entry) => entry.tabId === tabId).length >= TAB_CLAIMS)
    return "full";
  // A frame's page is the one around it, whose presses alone are told.
  const top = code ? rt.documents.get(frameKey({ tabId, frameId: 0 })) : undefined;
  typed.push({
    tabId,
    origin: account.origin,
    key,
    ...(top ? { page: pageName(top.document.origin, top.path) } : {}),
  });
  await writeConfirmState(rt);
  return "new";
}

/** Drops what {@link noteTyped} kept of a value that did not go in after all. */
export async function forgetTyped(rt: Runtime, tabId: number, key: string): Promise<void> {
  const state = rt.confirmFill;
  const before = state.typed.length;
  state.typed = state.typed.filter((entry) => entry.tabId !== tabId || entry.key !== key);
  if (state.typed.length !== before) await writeConfirmState(rt);
}

/**
 * The person, or their agent, pressed something on a page of the tab: the codes typed on its
 * other pages may go in there once more, as for a second transfer after the same login. A page
 * that sends itself and comes back without such a press gets none.
 */
export function pressedOn(rt: Runtime, tabId: number, origin: string, path: string): void {
  const page = pageName(origin, path);
  update(rt, (state) => {
    const typed = state.typed.filter(
      (entry) => entry.tabId !== tabId || entry.page === undefined || entry.page === page,
    );
    if (typed.length === state.typed.length) return false;
    state.typed = typed;
    return true;
  });
}

export function confirmBusy(rt: Runtime, tabId?: number): boolean {
  return tabId === undefined ? rt.confirmFill.work.size > 0 : rt.confirmFill.work.has(tabId);
}

/**
 * A fill in the tab other than one for the account the page shows or its only matching
 * account, which yields.
 */
export function confirmBusyBesideShown(rt: Runtime, tabId: number): boolean {
  const work = rt.confirmFill.work.get(tabId);
  return work !== undefined && !work.shown;
}

/**
 * The person's own **Fill**, **Log in now** or account switch in the tab stops a fill
 * Pateat started for the account the page shows (ADR 0035, amended 2026-11-22) or for its
 * only matching account (amended 2026-12-10), rather than being refused for it. Called once the press is accepted, in the same step that
 * registers it, so a press refused for another reason leaves that fill at work.
 */
export function yieldShownFill(rt: Runtime, tabId: number): void {
  if (rt.confirmFill.work.get(tabId)?.shown) cancelConfirm(rt, tabId);
}

const presses = new WeakMap<Runtime, Map<number, number>>();

/** Whether the person's **Fill**, **Log in now** or account switch is being checked. */
export function pressPending(rt: Runtime, tabId: number): boolean {
  return (presses.get(rt)?.get(tabId) ?? 0) > 0;
}

const refusedPress = new WeakMap<Runtime, Map<number, () => void>>();

/**
 * Runs `then` once the press being checked in the tab is refused, so a fill it held
 * back may start after all; an accepted press drops it.
 */
export function afterRefusedPress(rt: Runtime, tabId: number, then: () => void): void {
  let waiting = refusedPress.get(rt);
  if (!waiting) refusedPress.set(rt, (waiting = new Map()));
  waiting.set(tabId, then);
}

/**
 * Runs the person's press in the tab, during which no fill for the account the page
 * shows starts there, so the press is never refused for one that started meanwhile.
 */
export async function asPress<T extends { ok: boolean }>(
  rt: Runtime,
  tabId: number,
  run: () => Promise<T>,
): Promise<T> {
  let counts = presses.get(rt);
  if (!counts) presses.set(rt, (counts = new Map()));
  counts.set(tabId, (counts.get(tabId) ?? 0) + 1);
  let accepted = false;
  try {
    const result = await run();
    accepted = result.ok;
    return result;
  } finally {
    const left = (counts.get(tabId) ?? 1) - 1;
    if (left > 0) counts.set(tabId, left);
    else {
      counts.delete(tabId);
      const then = refusedPress.get(rt)?.get(tabId);
      refusedPress.get(rt)?.delete(tabId);
      if (!accepted) then?.();
    }
  }
}

export function cancelConfirm(rt: Runtime, tabId?: number): void {
  for (const [id, work] of rt.confirmFill.work) {
    if (tabId !== undefined && id !== tabId) continue;
    work.cancelled = true;
    rt.confirmFill.work.delete(id);
  }
}

/** A tab that closed or was replaced takes its **Fill** press with it. */
function dropPick(rt: Runtime, tabId: number): void {
  const pick = rt.confirmFill.picks.get(tabId);
  if (!pick) return;
  clearTimeout(pick.timer);
  pick.active = false;
  rt.confirmFill.picks.delete(tabId);
}

/** Runs `change` once the session state is read, and writes it only when it changed. */
function update(
  rt: Runtime,
  change: (state: { proofs: Proof[]; claims: Claim[]; typed: Typed[] }) => boolean,
) {
  void rt.confirmFill.loaded
    .then(async () => {
      if (change(rt.confirmFill)) await writeConfirmState(rt);
      return undefined;
    })
    .catch(() => undefined);
}

/**
 * Drops what is kept in memory of documents `keep` refuses. With `declined`, the closed
 * windows of the latest `DECLINED_KEPT` of them stay, so a page brought back from the
 * back/forward cache does not open its window again; older ones go first.
 */
const dropDocuments = (rt: Runtime, keep: (key: string) => boolean, declined = false) => {
  const { outcomes, verified } = rt.confirmFill;
  // Map order is insertion order, and a settled outcome is inserted anew: oldest first.
  const gone = [...outcomes].filter(([key]) => !keep(key));
  const kept = declined ? gone.filter(([, outcome]) => outcome.declined).slice(-DECLINED_KEPT) : [];
  for (const [key] of gone) if (!kept.some(([other]) => other === key)) outcomes.delete(key);
  for (const key of verified.keys()) if (!keep(key)) verified.delete(key);
};

export function forgetConfirmTab(rt: Runtime, tabId: number): void {
  cancelConfirm(rt, tabId);
  dropPick(rt, tabId);
  dropDocuments(rt, (key) => !key.startsWith(`${tabId} `));
  rt.birthDates.work.delete(tabId);
  rt.birthDates.submitted.delete(tabId);
  rt.birthDates.waiting.delete(tabId);
  rt.identityPresses.delete(tabId);
  rt.passkeyPresses.delete(tabId);
  rt.choicePresses.delete(tabId);
  update(rt, (state) => {
    const proofs = state.proofs.filter((entry) => entry.tabId !== tabId);
    const claims = state.claims.filter((entry) => entry.tabId !== tabId);
    const typed = state.typed.filter((entry) => entry.tabId !== tabId);
    if (
      proofs.length === state.proofs.length &&
      claims.length === state.claims.length &&
      typed.length === state.typed.length
    )
      return false;
    state.proofs = proofs;
    state.claims = claims;
    state.typed = typed;
    return true;
  });
}

/**
 * The tab shows the top document `documentId`: claims of the documents it left, its old
 * page's and that page's frames', are dropped, so a long-lived tab does not keep them until
 * it closes. A document the tab still shows keeps its claims, as a frame that announced
 * before its page's top document did. A document brought back from the back/forward cache
 * still keeps the inputs it was filled into from another fill (`claimFill`), and its filled
 * values from being replaced, but its page may be filled again.
 */
export function leaveConfirmDocuments(rt: Runtime, tabId: number, documentId: string): void {
  const shown = new Set(
    [...rt.documents.values()].map((live) => `${live.document.tabId} ${live.document.documentId}`),
  );
  // A page brought back from the back/forward cache does not open a window closed on it,
  // for the tab's latest such pages.
  dropDocuments(
    rt,
    (key) => !key.startsWith(`${tabId} `) || key === `${tabId} ${documentId}` || shown.has(key),
    true,
  );
  update(rt, (state) => {
    let changed = false;
    state.claims = state.claims.flatMap((entry) => {
      const kept = shown.has(`${entry.tabId} ${entry.document.documentId}`);
      if (entry.tabId !== tabId || entry.top === documentId || (kept && entry.top)) return [entry];
      changed = true;
      // A frame claimed before its page's top document announced belongs to that page.
      return kept ? [{ ...entry, top: documentId }] : [];
    });
    return changed;
  });
}

/**
 * Each announcement of a document takes the grant its master password window left for it,
 * which only an announcement on the path the window was asked for may use, before it
 * expires; any other announcement drops it. A window the person closed on a path leaves
 * the page to them until the document announces another path.
 */
export function enterConfirmPath(rt: Runtime, live: LiveDocument): void {
  const state = rt.confirmFill;
  const key = `${live.document.tabId} ${live.document.documentId}`;
  const grant = state.verified.get(key);
  state.verified.delete(key);
  if (grant && grant.path === live.path && Date.now() < grant.expires)
    state.granted.set(live, grant);
  const outcome = state.outcomes.get(key);
  if (outcome?.declined && outcome.path !== live.path) state.outcomes.delete(key);
}

/** The tab's login record of the origin was released (ADR 0062): so is its proof. */
export function forgetConfirmProof(rt: Runtime, tabId: number, origin: string): void {
  update(rt, (state) => {
    const proofs = state.proofs.filter((entry) => entry.tabId !== tabId || entry.origin !== origin);
    if (proofs.length === state.proofs.length) return false;
    state.proofs = proofs;
    return true;
  });
}

/**
 * Chrome replaced tab `removed` with `added` (`tabs.onReplaced`): the proofs move with the
 * login records, which move to the new tab too, and so does what was typed on its pages. The
 * gone page's claims and outcomes go with its documents.
 */
export function moveConfirmTab(rt: Runtime, removed: number, added: number): void {
  cancelConfirm(rt, removed);
  dropPick(rt, removed);
  dropDocuments(rt, (key) => !key.startsWith(`${removed} `));
  update(rt, (state) => {
    const typed = state.typed.some((entry) => entry.tabId === removed);
    if (typed)
      state.typed = state.typed
        .filter((entry) => entry.tabId !== added)
        .map((entry) => (entry.tabId === removed ? { ...entry, tabId: added } : entry));
    if (!state.proofs.some((entry) => entry.tabId === removed)) return typed;
    const moved = new Set(
      state.proofs.flatMap((entry) => (entry.tabId === removed ? [entry.origin] : [])),
    );
    state.proofs = state.proofs
      .filter((entry) => entry.tabId !== added || !moved.has(entry.origin))
      .map((entry) => (entry.tabId === removed ? { ...entry, tabId: added } : entry));
    state.claims = state.claims.filter((entry) => entry.tabId !== removed);
    return true;
  });
}
