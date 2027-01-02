import {
  onlyChoicesSince,
  getItemEligibility,
  itemAsksForMasterPassword,
  loginFieldFacts,
  runsLogin,
  TOTP_HANDLER_SLOT,
  type LoginRecipe,
  type SettingsResponse,
  type SettingsSnapshot,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { recordFor, tabAttempt, switchingElsewhere } from "./hold";
import { codeFieldOf, frameKey, siteOf } from "./steps";
import { idle, terminal } from "./attempt-state";
import { liveScope, topScope, bindingFor } from "./plan";
import { heldSettings } from "./plan-2";
import { routesOf } from "./generation-scope";
import { pauseOf } from "./pause";
import { pagePermission } from "./page-permission";
import { probeMode } from "./constants";
import { manualPending } from "./manual-scope";
import { confirmPickFor, endConfirmPick } from "./confirm-pick-scope";
import { confirmScopeKey, hasConfirmAuthentication, type ConfirmWork } from "./confirm-state";
import { openPasswordWindow } from "./master-password";
import { settleConfirmFill } from "./not-started";
import { LOGIN_STEP_WAIT_MS } from "../wire";
import type { Runtime } from "./state";

/** An item's own password. */
export const PASSWORD_FIELD = "login.password";

/**
 * Whether two reads of a confirmation's authority agree: the same values, or the same
 * apart from settings that only gained choice-only revisions since (`onlyChoicesSince`).
 */
export function sameAuthority<T extends { snapshot: { snapshot: SettingsSnapshot } }>(
  earlier: T,
  later: T,
): boolean {
  if (later.snapshot.snapshot.revision === earlier.snapshot.snapshot.revision)
    return JSON.stringify(later) === JSON.stringify(earlier);
  const rest = (value: T) =>
    JSON.stringify({ ...value, snapshot: { ...value.snapshot, snapshot: 0 } });
  return (
    onlyChoicesSince(later.snapshot.snapshot, earlier.snapshot.snapshot.revision) &&
    rest(earlier) === rest(later)
  );
}

/**
 * Whether the work's authority holds: the tab's confirmed login is still the origin's
 * record, or the person's **Fill** press still names this document, path and page.
 */
function authorityCurrent(rt: Runtime, work: ConfirmWork): boolean {
  const { live, parent, pick } = work;
  if (pick) {
    const flow = rt.sso.flows.get(live.document.tabId);
    return confirmPickFor(rt, live) === pick && (!flow || flow.ended === true);
  }
  // The account the page shows, or its only matching account, holds until the person
  // presses **Fill**, a login of the tab's origin is recorded or an SSO flow runs in the tab.
  // A reset often follows a login that failed there, whose record changes nothing.
  if (work.shown) {
    const flow = rt.sso.flows.get(live.document.tabId);
    return (
      confirmPickFor(rt, live) === undefined &&
      (work.shown === "reset" ||
        recordFor(rt, live.document.tabId, live.document.origin) === undefined) &&
      (!flow || flow.ended === true)
    );
  }
  const latest = recordFor(rt, live.document.tabId, live.document.origin);
  return (
    parent !== undefined &&
    latest?.id === parent.id &&
    hasConfirmAuthentication(rt, latest) &&
    latest.account.connectionId === parent.account.connectionId &&
    latest.account.itemId === parent.account.itemId
  );
}

export function confirmCurrent(rt: Runtime, work: ConfirmWork): boolean {
  const { live } = work;
  const top = rt.documents.get(frameKey({ tabId: live.document.tabId, frameId: 0 }));
  const running = tabAttempt(rt, live.document.tabId);
  return (
    !work.cancelled &&
    rt.confirmFill.healthy &&
    rt.vars.storageHealthy &&
    rt.confirmFill.work.get(live.document.tabId) === work &&
    rt.documents.get(frameKey(live.document)) === live &&
    authorityCurrent(rt, work) &&
    (!running || terminal(running) || (work.shown === "reset" && idle(running))) &&
    !manualPending(rt, live) &&
    !rt.manualStarts.get(live.document.tabId)?.pick &&
    !rt.switchesRunning.has(live.document.tabId) &&
    !switchingElsewhere(rt, live.document.tabId, siteOf(live.document.origin)) &&
    !rt.accountPicks.switchingHere(
      live.document.tabId,
      siteOf(live.document.origin),
      live.incognito,
    ) &&
    (live.document.frameId === 0 || top?.document.documentId === work.topDocumentId)
  );
}

type ReadSettings = (rt: Runtime) => Promise<SettingsResponse>;
const freshSettings: ReadSettings = (rt) =>
  rt.settings.handle({ version: 1, type: "settings.get" });

async function snapshotFor(rt: Runtime, work: ConfirmWork, read: ReadSettings) {
  if (!confirmCurrent(rt, work)) return;
  const { live } = work;
  const tab = await browser.tabs.get(live.document.tabId).catch(() => undefined);
  if (!tab?.url || tab.url !== (live.topUrl ?? live.url) || !confirmCurrent(rt, work)) return;
  const admissions = await Promise.all(
    [live.url, ...(live.topUrl ? [live.topUrl] : [])].map(async (value) => {
      const url = new URL(value);
      return (
        (probeMode && url.origin === rt.vars.origin) ||
        (await rt.sites?.admission(url).catch(() => "settings-unavailable")) === "admitted"
      );
    }),
  );
  if (!admissions.every(Boolean) || !confirmCurrent(rt, work)) return;
  // The person's own press works on a paused site and in a private window, as a popup
  // account pick does (ADR 0062); automatic filling does not.
  if (!work.pick && (await pauseOf(rt, live))) return;
  if (!confirmCurrent(rt, work)) return;
  const snapshot = await read(rt);
  if (!snapshot.ok || !confirmCurrent(rt, work)) return;
  const permission = pagePermission(snapshot.snapshot.settings, live.url, "confirm");
  // Only automatic classification goes on under `off`; a press is never offered there.
  if ((work.pick || !work.generation) && permission.permission !== "fill") return;
  if (
    work.policyRevision !== undefined &&
    !onlyChoicesSince(snapshot.snapshot, work.policyRevision)
  )
    return;
  return snapshot;
}

/**
 * Eligibility is checked for the authenticated account, or the account the person chose
 * with **Fill**; never by a default or another popup choice. The page's only matching
 * account (amended 2026-12-10) is that no longer once the settings or a vault's snapshot
 * changed since it was found (`confirmScopeKey`), as a sync may have added another.
 *
 * `read` gives the settings with the vault's metadata. In a managed browser each fresh read
 * takes seconds, so the check of the same authority at the end uses the metadata of the last
 * read (`heldSettings`, ADR 0093 amendment of 2026-12-30).
 */
export async function confirmAccount(
  rt: Runtime,
  work: ConfirmWork,
  read: ReadSettings = freshSettings,
) {
  const snapshot = await snapshotFor(rt, work, read);
  if (!snapshot) return;
  if (
    (work.shown === "only" ||
      work.shown === "registration" ||
      (work.shown === "reset" && work.onlyScope !== undefined)) &&
    work.onlyScope !== confirmScopeKey(snapshot)
  )
    return;
  const { account } = work;
  const scoped = await liveScope(rt, snapshot, work.live, account);
  if ("reason" in scoped || !confirmCurrent(rt, work)) return;
  // A frame-only URI grant must never authorize its top page, even on the same origin.
  if (await topScope(rt, snapshot, work.live, account, snapshot.catalog)) return;
  const connection = scoped.catalog.connections.find((entry) => entry.id === account.connectionId);
  const item = connection?.items.find((entry) => entry.id === account.itemId);
  const eligible = getItemEligibility(
    snapshot.snapshot.settings,
    scoped.catalog,
    account.connectionId,
    account.itemId,
  );
  if (
    !connection ||
    !item ||
    !eligible.eligible ||
    !item.allowedOrigins.includes(work.live.document.origin) ||
    (connection.state !== undefined && !["ready", "review-required"].includes(connection.state)) ||
    connection.quarantinedItemIds?.includes(item.id) ||
    (connection.provider === "bitwarden" && !connection.snapshotId) ||
    (work.snapshotId !== undefined && connection.snapshotId !== work.snapshotId)
  )
    return;
  const scope = await rt.options.bindingScope?.(snapshot.snapshot).catch(() => undefined);
  if (rt.options.bindingScope && scope === undefined) return;
  if (work.scopeMark !== undefined && scope !== work.scopeMark) return;
  const latest = await snapshotFor(rt, work, heldSettings);
  if (!latest || !sameAuthority({ snapshot }, { snapshot: latest }) || !confirmCurrent(rt, work))
    return;
  return { snapshot, catalog: scoped.catalog, connection, item, eligible, scope };
}

/** How often one check reads its authority while the recipe cache keeps being written. */
const PLAN_READS = 3;

/**
 * Fresh recipe head, policy, vault snapshot and field bindings authorize each delivery. A
 * sync writes the recipe cache or the pairing record even when it brings nothing new, as
 * the one a login's saved account starts does. A check it interrupts is made again from the
 * start once that sync ended, so only a recipe that changed or is gone stops the fill.
 * `read` is as for `confirmAccount`: a check just after a fresh one may use what that read.
 */
export async function confirmPlan(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
  slots: readonly string[],
  read: ReadSettings = freshSettings,
) {
  // Each read must end before the next may start.
  /* eslint-disable no-await-in-loop */
  for (let round = 1; round <= PLAN_READS; round += 1) {
    const plan = await planOnce(rt, work, recipe, slots, read);
    if (plan !== "recipes-written") return plan;
    if (round === PLAN_READS) return;
    // This also waits, for a few seconds at most, for the running sync to end.
    if (await rt.recipes.withdrawn?.(recipe.origin, recipe.id, recipe.layout).catch(() => true))
      return;
    if (!confirmCurrent(rt, work)) return;
  }
  /* eslint-enable no-await-in-loop */
  return;
}

type Found = NonNullable<Awaited<ReturnType<typeof confirmAccount>>>;

/** Every slot takes the item's own password, or nothing where it holds or allows none. */
function passwordBinding({ item, eligible }: Found, slots: readonly string[]) {
  if (
    !eligible.fieldIds.includes(PASSWORD_FIELD) ||
    !loginFieldFacts(item, eligible.fieldIds).password
  )
    return undefined;
  return { slots: slots.map((slot) => ({ slot, fieldId: PASSWORD_FIELD })) };
}

/** The one slot takes the code of the item's authenticator key. */
function codeBinding({ connection, item, eligible }: Found, recipe: LoginRecipe) {
  const fieldId = codeFieldOf(connection, item.id, [], recipe);
  return fieldId !== undefined && eligible.fieldIds.includes(fieldId)
    ? { slots: [{ slot: TOTP_HANDLER_SLOT, fieldId }] }
    : undefined;
}

/** The bindings of a verification's recipe, while it is the origin's current one. */
async function recipeBinding(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
  slots: readonly string[],
  found: Found,
) {
  const routes = await routesOf(rt, work.live.document.origin);
  const current = routes?.find((entry) => entry.id === recipe.id && entry.layout === recipe.layout);
  if (!current || runsLogin(current) || JSON.stringify(current) !== JSON.stringify(recipe)) return;
  if (await rt.recipes.withdrawn?.(recipe.origin, recipe.id, recipe.layout).catch(() => true))
    return;
  if (!confirmCurrent(rt, work)) return;
  const bound = await bindingFor(
    rt,
    found.catalog,
    found.snapshot.snapshot.settings,
    recipe,
    { ...work.account, saved: false, source: "match" },
    work.live.document.origin,
    slots,
    async () => {
      const { answer } = work;
      if (answer) return [{ slot: answer.slot, field: answer.field }];
      return Promise.resolve(rt.generation?.slotFields(recipe.id)).catch(() => undefined);
    },
    true,
  );
  return bound.ok &&
    bound.binding.slots.every((field) => found.eligible.fieldIds.includes(field.fieldId))
    ? bound.binding
    : undefined;
}

/** One read of the authority: undefined when it refuses, or the recipes were being written. */
async function planOnce(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
  slots: readonly string[],
  read: ReadSettings,
) {
  // The recipe of a page that registers an account or resets a password is made of the page
  // itself and never stored.
  const registers = work.shown === "registration";
  const resets = work.shown === "reset";
  const recipeCurrent =
    registers || resets ? () => true : await rt.recipes.fence?.(recipe).catch(() => undefined);
  if (!recipeCurrent) return "recipes-written" as const;
  const found = await confirmAccount(rt, work, read);
  if (!found) return;
  const snapshotCurrent = () =>
    found.connection.provider !== "bitwarden" ||
    (found.connection.snapshotId !== undefined &&
      rt.options.bindingSnapshotCurrent?.(found.connection.id, found.connection.snapshotId) ===
        true);
  if (!snapshotCurrent()) return;
  if (!recipeCurrent()) return "recipes-written" as const;
  const binding = registers
    ? passwordBinding(found, slots)
    : resets
      ? codeBinding(found, recipe)
      : await recipeBinding(rt, work, recipe, slots, found);
  if (!binding) return;
  const latest = await confirmAccount(rt, work, heldSettings);
  if (!latest || !sameAuthority(found, latest) || !confirmCurrent(rt, work) || !snapshotCurrent())
    return;
  if (!recipeCurrent()) return "recipes-written" as const;
  const fence = () => confirmCurrent(rt, work) && recipeCurrent() && snapshotCurrent();
  return {
    ...found,
    fence,
    binding,
    account: { ...work.account, fieldIds: found.eligible.fieldIds },
  };
}

/**
 * A confirmation gets its own document-bound reprompt, never a saved login grant. Its
 * window does not hold the tab: the work ends while it is open (`asked`), so the tab's
 * other frames, **Log in now** and an account switch go on meanwhile. Once the vault
 * accepts the password for the same vault account, while the document, still on the same
 * path, and the authenticated login are the tab's, the document announces again and that
 * announcement's fill uses the answer, once, on that path with the same recipe, within
 * `LOGIN_STEP_WAIT_MS`. A window answered for another vault account, as a login's that
 * was open already, is followed by one for this account. A window the person closed leaves
 * the page to them until the document moves to another path; an unavailable one asks again
 * at the document's next announcement.
 */
export async function confirmReprompt(
  rt: Runtime,
  work: ConfirmWork,
  found: NonNullable<Awaited<ReturnType<typeof confirmAccount>>>,
): Promise<boolean | "asked"> {
  if (!itemAsksForMasterPassword(found.snapshot.snapshot.settings, found.item, work.live.url))
    return true;
  // A fill for the account the page shows never asks for the master password.
  if (work.shown || !rt.options.askMasterPassword || !confirmCurrent(rt, work)) return false;
  const { live, pick } = work;
  const { tabId, frameId, documentId } = live.document;
  const key = tabId + " " + documentId;
  const grant = work.id + " " + found.connection.id;
  // The login, or the person's press, whose fill the window answers for.
  const stillAsks = () =>
    pick
      ? rt.confirmFill.picks.get(tabId) === pick && pick.active
      : recordFor(rt, tabId, live.document.origin)?.id === work.id;
  const state = rt.confirmFill;
  const recipeId = work.recipe?.id;
  const granted = state.granted.get(live);
  state.granted.delete(live);
  if (granted?.grant === grant && granted.recipeId === recipeId && Date.now() < granted.expires)
    return true;
  if (!recipeId) return false;
  if (state.asking.has(key)) return "asked";
  state.asking.add(key);
  const ask = () => {
    // A window already open for the document, as its login's or a detail's, is answered once.
    const asked =
      rt.passwordAsks.get(key) ??
      openPasswordWindow(rt, "detail", key, {
        tabId,
        origin: live.document.origin,
        account: work.account,
        connection: found.connection,
        item: found.item,
      });
    void asked.answer
      .then(async ({ answer, aborted }) => {
        const page = rt.documents.get(frameKey(live.document));
        const here = page?.document.documentId === documentId ? page : undefined;
        const current = !aborted && here?.path === live.path && stillAsks();
        // Checked for another vault account: once it ends, the page asks for its own.
        if (current && asked.connectionId !== found.connection.id) return ask();
        state.asking.delete(key);
        if (!current || answer !== "verified") {
          // The press ends with its window; the person may press **Fill** again.
          if (pick) endConfirmPick(pick, "blocked", answer === "closed" ? "closed" : "unavailable");
          // Only the person closing the window leaves the page to them; an unavailable
          // vault or prompt asks again at the document's next announcement.
          if (here)
            await settleConfirmFill(
              rt,
              here,
              live.path,
              "confirm-fill-stopped",
              current && answer === "closed",
              pick ? "pick" : "login",
              "reprompt",
            );
          return undefined;
        }
        const entry = {
          grant,
          path: live.path,
          recipeId,
          expires: Date.now() + LOGIN_STEP_WAIT_MS,
        };
        state.verified.set(key, entry);
        await browser.tabs
          .sendMessage(tabId, { version: 1, type: "login.reconnect" }, { frameId, documentId })
          .catch(() => {
            if (state.verified.get(key) === entry) state.verified.delete(key);
          });
        return undefined;
      })
      .catch(() => state.asking.delete(key));
  };
  ask();
  return "asked";
}
