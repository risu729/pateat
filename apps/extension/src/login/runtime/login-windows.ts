import { loginStepEffect, type LoginOperation } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { removeWindowsPermission, windowsPermitted } from "../windows-permission";
import { HELD_CLICK_WAIT_MS } from "../wire";
import { report } from "./attempt";
import { terminal } from "./attempt-state";
import { SITE_MOVE_MS, SITE_WAIT_MS } from "./constants";
import { asksForPasskey, selfSubmitStep } from "./steps";
import type { StepReply } from "./step-reply-policy";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// Chrome's pop-up blocker stops a window that a site opens after Pateat's own press, which
// carries no user activation. With the optional `contentSettings` permission, Pateat allows
// pop-ups for the page's origin just before such a press. It takes that back once the login
// ended, the page is gone or Pateat makes its next press, and at the latest `SITE_MOVE_MS`
// after the press or Pateat's passkey (ADR 0009 amendment of 2026-12-26, #2210). A window that
// opens ends nothing: the site may open another, and Chrome names no opener for a popup window.
//
// Chrome keeps an extension's rules in a layer of their own over the person's setting, so
// clearing them brings that setting back. It clears all of an extension's rules at once.

/** The incognito rule is apart, so it allows nothing in an ordinary window. */
type Scope = "regular" | "incognito_session_only";
const SCOPES = ["regular", "incognito_session_only"] as const satisfies readonly Scope[];

/** Why a press no longer needs the site's windows, as the log names it. */
type Over =
  | "timed-out"
  | "step-ended"
  | "login-ended"
  | "page-left"
  | "tab-closed"
  | "not-pressed"
  | "left-to-person"
  | "permission-removed";

/** One press whose page may open a window. */
interface Allowance {
  readonly tabId: number;
  readonly origin: string;
  readonly documentId: string;
  readonly attemptId: string;
  readonly operationId: string;
  readonly scope: Scope;
  /** When it was asked for: a passkey request from then on is the press's own. */
  readonly since: number;
  /** When the press was made, first taken as just before its rule is set. */
  pressedAt?: number;
  /** Chrome holds the rule for it. */
  allowed?: true;
}

export function createLoginWindows() {
  return {
    /** By tab. The origins named here are the ones that stay allowed. */
    held: new Map<number, Allowance>(),
    /** The origins Chrome allows for Pateat; none known when the worker starts. */
    applied: new Map<Scope, Set<string>>(),
    /** Changes run one after another, so a rule is never set after its take-back. */
    queue: Promise.resolve() as Promise<unknown>,
    /** When the alarm is set for; `NaN` after a failed call. */
    alarmAt: undefined as number | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  };
}

/** Undefined until the person gives the permission, and always in the managed build. */
const popups = () => browser.contentSettings?.popups;

function queued<Result>(rt: Runtime, change: () => Promise<Result>): Promise<Result> {
  const done = rt.loginWindows.queue.then(change);
  rt.loginWindows.queue = done.catch(() => undefined);
  return done;
}

function log(
  rt: Runtime,
  { tabId, origin }: Allowance,
  outcome: "allowed" | "restored" | "kept" | "failed",
  reason?: Over | "allow" | "site-allowed" | "site-blocked" | "other-login",
) {
  report(
    rt,
    { frameId: 0 },
    { type: "windows", tabId, origin, outcome, ...(reason ? { reason } : {}) },
  );
}

const isHeld = (rt: Runtime, scope: Scope, origin: string) =>
  rt.loginWindows.held.values().some((other) => other.scope === scope && other.origin === origin);

const setRule = (scope: Scope, origin: string) =>
  popups()!.set({ primaryPattern: `${origin}/*`, setting: "allow", scope });

/**
 * Clears the scope's rules when one of them is no longer needed, or when they are not known,
 * and sets the others again: between the two calls their sites are not allowed either.
 */
async function dropUnheld(rt: Runtime, scope: Scope): Promise<void> {
  const { applied, held } = rt.loginWindows;
  const known = applied.get(scope);
  if (known && [...known].every((origin) => isHeld(rt, scope, origin))) return;
  // Not known until the call succeeds, so a failed one is made again by the next change.
  applied.delete(scope);
  await popups()?.clear({ scope });
  const again = new Set<string>();
  applied.set(scope, again);
  for (const entry of [...held.values()])
    if (entry.scope === scope && entry.allowed && !again.has(entry.origin))
      // One after another, as every change of the rules.
      // eslint-disable-next-line no-await-in-loop
      await setRule(scope, entry.origin).then(
        () => again.add(entry.origin),
        () => log(rt, entry, "failed", "allow"),
      );
}

/**
 * When a press's rule ends at the latest: `SITE_MOVE_MS` after the press or Pateat's passkey
 * answer, whichever came last. While Pateat still works on the page's passkey request, as while
 * the person chooses one, that waits as long as the login holds the pressed button. An answer
 * can come at the end of that hold, so no number of answers moves the end past `SITE_WAIT_MS`.
 */
function endsAt(rt: Runtime, entry: Allowance): number {
  const { pressedAt } = entry;
  // Chrome has not been asked for the rule yet.
  if (pressedAt === undefined) return Number.POSITIVE_INFINITY;
  const page = `${entry.tabId} ${entry.origin}`;
  const answeredAt = rt.passkeyAnswers.get(page)?.at ?? 0;
  const answering =
    (rt.passkeyRequests.get(page) ?? 0) >= entry.since &&
    rt.options.passkeyActive?.(entry.documentId) === true;
  const last = Math.max(pressedAt, answeredAt) + SITE_MOVE_MS;
  return Math.min(
    answering ? Math.max(last, pressedAt + HELD_CLICK_WAIT_MS) : last,
    pressedAt + SITE_WAIT_MS,
  );
}

/**
 * Sets the timer and the alarm for the rule that ends first. The alarm only wakes a stopped
 * worker, which clears every rule as it starts. Runs in the queue, so the alarm is there before
 * its rule and goes after it. Throws when Chrome refuses the alarm.
 */
async function arm(rt: Runtime): Promise<void> {
  const state = rt.loginWindows;
  const first = Math.min(...state.held.values().map((entry) => endsAt(rt, entry)));
  const when = Number.isFinite(first) ? first : undefined;
  clearTimeout(state.timer);
  if (when !== undefined)
    state.timer = setTimeout(() => reviewWindows(rt), Math.max(0, when - Date.now()));
  if (when === state.alarmAt) return;
  state.alarmAt = Number.NaN;
  await rt.options.windowsEnd?.(when);
  state.alarmAt = when;
}

/**
 * The site's setting where a rule would change nothing or go against the person: pop-ups are
 * allowed already, or blocked for this site while they are allowed for others. Chrome answers
 * `block` alike for a site the person blocked and for its own default, so a block under that
 * default cannot be told apart.
 */
async function siteSetting(origin: string, incognito: boolean) {
  const setting = async (primaryUrl: string) =>
    (await popups()!.get({ primaryUrl, incognito })).setting;
  if ((await setting(`${origin}/`)) === "allow") return "site-allowed" as const;
  // A host no rule names (RFC 2606).
  const elsewhere = await setting(`${new URL(origin).protocol}//pateat.invalid/`);
  return elsewhere === "allow" ? ("site-blocked" as const) : undefined;
}

async function allow(rt: Runtime, entry: Allowance): Promise<void> {
  const { held, applied } = rt.loginWindows;
  const waits = () => held.get(entry.tabId) === entry;
  const drop = () => {
    if (waits()) held.delete(entry.tabId);
  };
  try {
    if (!waits()) return;
    // The API's object outlives the permission in a running worker.
    if (!(await windowsPermitted())) return drop();
    await dropUnheld(rt, entry.scope);
    const set = applied.get(entry.scope)!.has(entry.origin);
    if (!set) {
      const incognito = entry.scope !== "regular";
      // An ordinary window's rule counts in incognito too, only as long as its own login.
      const own = incognito && applied.get("regular")?.has(entry.origin) === true;
      const kept = own ? undefined : await siteSetting(entry.origin, incognito);
      if (kept) {
        drop();
        log(rt, entry, "kept", kept);
        return;
      }
    }
    entry.pressedAt = Date.now();
    await arm(rt);
    if (!waits()) return;
    if (!set) {
      await setRule(entry.scope, entry.origin);
      applied.get(entry.scope)!.add(entry.origin);
    }
    entry.allowed = true;
    log(rt, entry, "allowed");
  } catch {
    // Without the rule the site's window may be blocked, as without the permission.
    drop();
    // One the tab's press before set goes too.
    await dropUnheld(rt, entry.scope).catch(() => undefined);
    await arm(rt).catch(() => undefined);
    log(rt, entry, "failed", "allow");
  }
}

/** Ends one press's need of the windows; its site's rule goes with the last such press. */
function over(rt: Runtime, entry: Allowance, reason: Over): void {
  const { held } = rt.loginWindows;
  if (held.get(entry.tabId) !== entry) return;
  held.delete(entry.tabId);
  void queued(rt, async () => {
    const restored = await dropUnheld(rt, entry.scope).then(
      () => true,
      () => false,
    );
    await arm(rt).catch(() => undefined);
    if (!entry.allowed) return;
    if (!restored) log(rt, entry, "failed", reason);
    else if (isHeld(rt, entry.scope, entry.origin)) log(rt, entry, "kept", "other-login");
    else log(rt, entry, "restored", reason);
  });
}

/** Whether the step submits the login, also by a fill's own keys, or asks for a passkey. */
function mayOpenWindow({ recipe, metadata }: Execution, { step, stepIndex }: LoginOperation) {
  return (
    loginStepEffect(step) === "submit" ||
    (step.kind === "click" && asksForPasskey(recipe, metadata, stepIndex)) ||
    selfSubmitStep(recipe, metadata, stepIndex) === "fill"
  );
}

/**
 * Allows the page's origin to open windows before `operation`, a press that submits the login
 * or asks for a passkey on the tab's own page; any other fill or click ends what the press
 * before it was allowed. Resolves once Chrome answered, whatever it answered, and at once
 * without the permission: a login never depends on it.
 */
export async function allowWindows(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
): Promise<void> {
  const { tabId, origin, documentId, frameId } = run.live.document;
  if (!popups()) return;
  if (frameId !== 0 || !mayOpenWindow(run, operation)) {
    const before = rt.loginWindows.held.get(tabId);
    const { kind } = operation.step;
    if (before && (kind === "fill" || kind === "click")) over(rt, before, "step-ended");
    return;
  }
  const entry: Allowance = {
    tabId,
    origin,
    documentId,
    attemptId: run.metadata.id,
    operationId: operation.operationId,
    scope: run.live.incognito === true ? "incognito_session_only" : "regular",
    since: Date.now(),
  };
  rt.loginWindows.held.set(tabId, entry);
  await queued(rt, () => allow(rt, entry));
}

/** What a tab's press was allowed, unless a later press, as of a newer login, took its place. */
function heldFor(rt: Runtime, tabId: number, operationId: string | undefined) {
  const entry = rt.loginWindows.held.get(tabId);
  return entry?.operationId === operationId ? entry : undefined;
}

/** Takes back what the press of `operationId` was allowed, if it still is. */
export function windowsOver(
  rt: Runtime,
  tabId: number,
  operationId: string | undefined,
  reason: Over,
): void {
  const entry = heldFor(rt, tabId, operationId);
  if (entry) over(rt, entry, reason);
}

/**
 * The page answered the press: its time counts from now, as the page may have waited for its
 * button, or ends when nothing was pressed, as under a CAPTCHA that the person solves first.
 */
export function windowsAnswered(
  rt: Runtime,
  tabId: number,
  operationId: string,
  reply: StepReply,
): void {
  const entry = heldFor(rt, tabId, operationId);
  if (!entry) return;
  if (!reply.ok && reply.reason === "captcha") over(rt, entry, "left-to-person");
  else if (!reply.ok && reply.mutation === "none") over(rt, entry, "not-pressed");
  else if (reply.ok) {
    entry.pressedAt = Date.now();
    reviewWindows(rt);
  }
}

/** Why the press of `entry` needs no window anymore, or undefined while it still may. */
function pressOver(rt: Runtime, entry: Allowance): Over | undefined {
  if (rt.documents.get(`${entry.tabId}:0`)?.document.documentId !== entry.documentId)
    return "page-left";
  const run = rt.attempts.get(entry.tabId);
  const stored = rt.persisted.values().find(({ id }) => id === entry.attemptId);
  if (!stored || run?.metadata.id !== entry.attemptId) return "login-ended";
  // A result settled as unknown is no end: a slow site may still open its window.
  if (terminal(stored) || terminal(run.metadata)) return "login-ended";
  const now = Date.now();
  // A clock set back ends it too.
  return now >= endsAt(rt, entry) || now < entry.since ? "timed-out" : undefined;
}

/**
 * Takes back what no press needs anymore and sets the end of the rest. Called whenever a
 * login's record is written or dropped, which every end of a login does, when a tab shows a new
 * page, when a passkey request of a page is over, and when a rule's time may have run out.
 */
export function reviewWindows(rt: Runtime): void {
  const { held } = rt.loginWindows;
  if (!held.size) return;
  for (const entry of [...held.values()]) {
    const reason = pressOver(rt, entry);
    if (reason) over(rt, entry, reason);
  }
  void queued(rt, () => arm(rt)).catch(() => undefined);
}

/** Clears what a stopped worker left and listens for what ends a press's need. */
export function installLoginWindows(rt: Runtime): void {
  // A login that still waits is not allowed again: its press was made before the stop.
  if (popups())
    void queued(rt, async () => {
      for (const scope of SCOPES)
        // A scope that fails does not keep the other from being cleared.
        // eslint-disable-next-line no-await-in-loop
        await dropUnheld(rt, scope).catch(() => undefined);
    });
  const gone = (tabId: number, reason: Over) => {
    const entry = rt.loginWindows.held.get(tabId);
    if (entry) over(rt, entry, reason);
  };
  browser.tabs.onRemoved.addListener((tabId) => gone(tabId, "tab-closed"));
  browser.tabs.onReplaced.addListener((_added, removed) => gone(removed, "page-left"));
}

/**
 * Gives the permission back for the settings page. The rules go first: Chrome keeps an
 * extension's rules when the permission goes, and without it nothing can clear them. Every
 * change waits its turn, so no login sets one in between. Returns whether the permission went;
 * it stays when the rules could not be cleared.
 */
export function withdrawWindowsPermission(rt: Runtime): Promise<boolean> {
  for (const entry of [...rt.loginWindows.held.values()]) over(rt, entry, "permission-removed");
  return queued(rt, async () => {
    if (!(await windowsPermitted())) return true;
    for (const entry of [...rt.loginWindows.held.values()]) over(rt, entry, "permission-removed");
    for (const scope of SCOPES) {
      rt.loginWindows.applied.delete(scope);
      // eslint-disable-next-line no-await-in-loop
      await popups()!.clear({ scope });
    }
    return removeWindowsPermission();
  }).catch(() => false);
}
