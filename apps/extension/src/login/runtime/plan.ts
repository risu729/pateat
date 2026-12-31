import {
  sameLoginDocument,
  sentRouteFits,
  fillOnlyStep,
  routeSteps,
  bindingGaps,
  chooseLoginRoute,
  defaultLoginBinding,
  fillLoginBinding,
  findLoginBinding,
  heldRouteMissing,
  identifierLeadsToPassword,
  identifierOnlyBefore,
  identifierOnlyButton,
  handoffStopOrMiss,
  loginFieldSource,
  loginDisplayNames,
  passkeyAnswersRequest,
  passwordStopOrMiss,
  passwordVariants,
  recipeHasRoute,
  resolveBindingFields,
  sameNameTemplate,
  resolveLoginPlan,
  routeSlots,
  templateLoginBinding,
  TOTP_HANDLER_SLOT,
  totpFieldMismatch,
  type LoginBindingTemplate,
  type LoginAccountBinding,
  type LoginChoiceAccount,
  type LoginItemFacts,
  type LoginRecipe,
  type LoginRouteChoice,
  type SavedLoginBinding,
  type SettingsResponse,
  type SettingsSnapshot,
  type VaultCatalog,
} from "@pateat/contracts";
import { grantProbeOrigin, probeBinding } from "../dummy";
import { findLiveSiteCandidates } from "../../vault/site-candidates";
import { passkeyScriptsRun } from "../../passkeys/rp-id";
import { type LiveDocument, type Choice, type UnsavedChoice } from "./types";
import {
  withItemOrigin,
  accountTargetsOn,
  codeFieldOf,
  passwordMiss,
  unsearchedCode,
  type AccountPlace,
} from "./steps";
import { probeMode } from "./constants";
import { choose } from "./choice-save";
import { recordFor } from "./hold";
import { signInPermission } from "./page-permission";
import { listedBrowserSite } from "./pause";
import type { Runtime } from "./state";
import { bindingReviewSnapshot } from "./binding-review";
import { itemFacts } from "./item-facts";
import { withoutItem } from "./without-item";
import { sentItemOf, sentMissBefore, sentMissShown, sentNotTaken } from "./sent-miss";
import type { BindingIssue } from "./binding-review-state";

/**
 * Origin scope for the chosen account of this document. A live provider URI match for
 * the document's own URL satisfies the item origin check for that document only; it is
 * never saved as `allowedOrigins`. Only the chosen account's connection is asked, and a
 * match is reused while that connection's snapshot is unchanged.
 */
export async function liveScope(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  selected: { connectionId: string; itemId: string },
): Promise<
  | { catalog: VaultCatalog }
  | { reason: "vault-unavailable" | "item-uri-unevaluated" | "url-too-long"; detail?: string }
> {
  const { catalog } = snapshot;
  const connection = catalog.connections.find((entry) => entry.id === selected.connectionId);
  const item = connection?.items.find((entry) => entry.id === selected.itemId);
  if (!rt.uris || !connection?.snapshotId || connection.provider !== "bitwarden")
    return { catalog };
  if (!item || item.allowedOrigins.includes(live.document.origin)) return { catalog };
  // An item awaiting field review is unavailable; do not report it as a URI mismatch.
  if (connection.quarantinedItemIds?.includes(item.id))
    return { reason: "vault-unavailable", detail: "item-in-review" };
  const cached = live.uriMatch;
  if (
    !cached ||
    cached.connectionId !== selected.connectionId ||
    cached.itemId !== selected.itemId ||
    cached.snapshotId !== connection.snapshotId
  ) {
    delete live.uriMatch;
    const scope = await findLiveSiteCandidates({
      settings: snapshot.snapshot.settings,
      catalog: { ...catalog, connections: [connection] },
      url: live.url,
      match: rt.uris,
    });
    if (!scope.ok) return scope.reason === "url-too-long" ? { reason: scope.reason } : { catalog };
    const matched = scope.candidates.some(
      (entry) => entry.itemId === selected.itemId && entry.snapshotId === connection.snapshotId,
    );
    if (!matched) {
      // Unevaluated rules may still cover this page; never treat them as a mismatch.
      if (scope.unavailableConnections.length > 0)
        return {
          reason: "vault-unavailable",
          detail: unsearchedCode(scope.unavailableConnections[0]!.reason),
        };
      return scope.incompleteItems.some((entry) => entry.itemId === selected.itemId)
        ? { reason: "item-uri-unevaluated" }
        : { catalog };
    }
    live.uriMatch = {
      connectionId: selected.connectionId,
      itemId: selected.itemId,
      snapshotId: connection.snapshotId,
    };
  }
  return { catalog: withItemOrigin(catalog, selected, live.document.origin) };
}

/**
 * Whether the chosen item matches `url`: by its static `allowedOrigins` in `granted`, or
 * by a live provider URI match of the full URL, which needs a Bitwarden connection with a
 * snapshot. `vault-unavailable` and `item-uri-unevaluated` when rules that could match
 * were not evaluated, and the matcher's own reason when it could not run.
 */
export async function itemMatchesUrl(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  selected: { connectionId: string; itemId: string },
  url: string,
  granted: VaultCatalog,
): Promise<{ snapshotId?: string } | { reason: string; detail?: string }> {
  const item = granted.connections
    .find((entry) => entry.id === selected.connectionId)
    ?.items.find((entry) => entry.id === selected.itemId);
  if (item?.allowedOrigins.includes(new URL(url).origin)) return {};
  const connection = snapshot.catalog.connections.find(
    (entry) => entry.id === selected.connectionId,
  );
  if (!rt.uris || !connection?.snapshotId || connection.provider !== "bitwarden")
    return { reason: "mismatch" };
  const scope = await findLiveSiteCandidates({
    settings: snapshot.snapshot.settings,
    catalog: { ...snapshot.catalog, connections: [connection] },
    url,
    match: rt.uris,
  });
  if (!scope.ok) return { reason: scope.reason };
  if (
    scope.candidates.some(
      (entry) => entry.itemId === selected.itemId && entry.snapshotId === connection.snapshotId,
    )
  )
    return { snapshotId: connection.snapshotId };
  if (scope.unavailableConnections.length > 0)
    return {
      reason: "vault-unavailable",
      detail: unsearchedCode(scope.unavailableConnections[0]!.reason),
    };
  if (scope.incompleteItems.some((entry) => entry.itemId === selected.itemId))
    return { reason: "item-uri-unevaluated" };
  return { reason: "mismatch" };
}

/**
 * For a document in a frame inside the page, the chosen item must also match the tab's
 * URL, as the official Bitwarden client requires before it fills a frame (ADR 0017).
 * `granted` is the catalog whose static `allowedOrigins` count; a live provider URI
 * match is reused while that connection's snapshot is unchanged.
 */
export async function topScope(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  selected: { connectionId: string; itemId: string },
  granted: VaultCatalog,
): Promise<{ reason: string; detail?: string } | undefined> {
  if (!live.topUrl) return undefined;
  const connection = snapshot.catalog.connections.find(
    (entry) => entry.id === selected.connectionId,
  );
  const cached = live.topMatch;
  if (
    cached?.connectionId === selected.connectionId &&
    cached.itemId === selected.itemId &&
    cached.snapshotId === connection?.snapshotId
  )
    return undefined;
  delete live.topMatch;
  const matched = await itemMatchesUrl(rt, snapshot, selected, live.topUrl, granted);
  if ("reason" in matched)
    return {
      reason: matched.reason === "mismatch" ? "frame-top-mismatch" : matched.reason,
      ...("detail" in matched && matched.detail ? { detail: matched.detail } : {}),
    };
  if (matched.snapshotId)
    live.topMatch = {
      connectionId: selected.connectionId,
      itemId: selected.itemId,
      snapshotId: matched.snapshotId,
    };
  return undefined;
}

/**
 * The chosen item's binding for one route's `slots` (ADR 0027): the synced binding, else the
 * automatic one for built-in slots, else one built from a template: another item's saved binding
 * of the recipe, this device's slot map, or on a verification page `findAnswer` or
 * `sameNameTemplate`. The synced binding's entries are used as they are, those for other slots
 * ignored. With `fillGaps`, the slots it holds no entry for are filled as for an item without one
 * (amended 2026-10-19, `fillLoginBinding`), and the widened binding counts as unsaved, so it is
 * saved after `authenticated`; without, such a binding refuses `binding-slots-mismatch`. It is
 * mapped to this device's field IDs by the catalog's raw field names. A binding that would fill a
 * field holding a TOTP key as text, or make the code from a custom field holding none, refuses
 * `totp-field-mismatch` (`totpFieldMismatch`).
 */
export async function bindingFor(
  _rt: Runtime,
  catalog: VaultCatalog,
  settingsValue: SettingsSnapshot["settings"],
  recipe: LoginRecipe,
  choice: Choice,
  documentOrigin: string,
  slots: readonly string[],
  slotMap: () => Promise<LoginBindingTemplate | undefined>,
  fillGaps: boolean,
): Promise<
  | {
      ok: true;
      binding: LoginAccountBinding;
      synced: SavedLoginBinding;
      saved: boolean;
      /** The settings entry read, as a popup repair's override replaced it. */
      stored?: SavedLoginBinding;
    }
  | { ok: false; reason: string; detail?: string; repair?: BindingIssue }
> {
  const connection = catalog.connections.find((entry) => entry.id === choice.connectionId);
  const item = connection?.items.find((entry) => entry.id === choice.itemId);
  if (!connection?.userId || !item) return withoutItem(catalog, connection, choice.itemId);
  const owner = {
    provider: connection.provider,
    server: connection.server,
    userId: connection.userId,
    itemId: item.id,
  };
  const named = { ...owner, itemName: item.label, accountName: connection.label };
  // Names, and the flags that pick the `totp` slot's field (`totpFieldReference`).
  const fieldNames = item.fields.map(({ id, name, empty, totpSeed }) => ({
    id,
    name,
    ...(empty ? { empty } : {}),
    ...(totpSeed ? { totpSeed } : {}),
  }));
  // Sibling bindings were proven by an authenticated login, so they go first.
  const templates = async () => {
    const found: LoginBindingTemplate[] = settingsValue.bindings
      .filter((entry) => entry.recipeId === recipe.id && entry.origin === recipe.origin)
      .map((entry) => entry.slots);
    const generated = await slotMap();
    if (generated) found.push(generated);
    found.push(sameNameTemplate(recipe, slots, fieldNames, found.flat()));
    return found;
  };
  const saved = findLoginBinding(settingsValue.bindings, recipe, owner);
  let binding = saved ?? defaultLoginBinding(slots, recipe, named, fieldNames);
  let widened = false;
  if (saved && fillGaps && bindingGaps(saved, slots).length > 0) {
    const filled = fillLoginBinding(saved, slots, await templates(), fieldNames);
    if (!filled.ok) return { ok: false, reason: filled.reason };
    binding = filled.binding;
    widened = filled.widened;
  } else if (!binding) {
    const built = templateLoginBinding(slots, recipe, named, await templates(), fieldNames);
    if (!built.ok) return { ok: false, reason: built.reason };
    binding = built.binding;
  }
  const resolved = resolveBindingFields(binding, slots, fieldNames);
  if (!resolved.ok) {
    const broken =
      "slot" in resolved ? saved?.slots.find((entry) => entry.slot === resolved.slot) : undefined;
    const repair =
      saved &&
      broken &&
      typeof broken.field !== "string" &&
      ["field-missing", "field-ambiguous", "field-count-changed"].includes(resolved.reason)
        ? { binding: saved, connectionId: connection.id, slots: [...slots] }
        : undefined;
    return { ok: false, reason: resolved.reason, ...(repair ? { repair } : {}) };
  }
  // A TOTP key is never filled as text and a code is made only from a key, so such a
  // binding is refused before any step runs (ADR 0027, owner 2026-10-23).
  if (
    resolved.slots.some(({ slot, fieldId }) =>
      totpFieldMismatch(
        slot,
        item.fields.find((field) => field.id === fieldId),
      ),
    )
  )
    return { ok: false, reason: "totp-field-mismatch" };
  return {
    ok: true,
    binding: {
      origin: documentOrigin,
      connectionId: connection.id,
      itemId: item.id,
      slots: resolved.slots,
    },
    // A default saved from a stored binding is named after this device's connection
    // too. The stored binding itself is only ever widened, keeping its entries.
    synced: saved ? { ...binding, accountName: connection.label } : binding,
    saved: saved !== undefined && !widened,
    ...(saved ? { stored: saved } : {}),
  };
}

/**
 * The chosen item named as a saved default names it, for a login whose route fills
 * nothing (ADR 0027); undefined when its connection or item cannot name it.
 */
export function choiceAccount(
  _rt: Runtime,
  catalog: VaultCatalog,
  choice: Choice,
  documentOrigin: string,
): LoginChoiceAccount | undefined {
  const connection = catalog.connections.find((entry) => entry.id === choice.connectionId);
  const item = connection?.items.find((entry) => entry.id === choice.itemId);
  if (!connection?.userId || !item) return undefined;
  return {
    origin: documentOrigin,
    provider: connection.provider,
    server: connection.server,
    userId: connection.userId,
    itemId: item.id,
    // Named as a binding built for the item is.
    ...loginDisplayNames(item.id, item.label, connection.label),
  };
}

/**
 * One account must resolve from a usable connection, and its item must not await review.
 * A new login reads the item's facts once and chooses its route in the owner's order
 * (ADR 0027): the `passkey` route when the recipe has it and the item holds a
 * discoverable passkey, whatever its bindings; otherwise the first password variant
 * whose binding resolves, whose fields are all allowed and whose bound password or TOTP
 * fields hold values. A recipe with one variant keeps that variant's own refusal, and
 * one with several refuses `no-route` with the first variant's reason as its detail. A
 * running or resumed login passes its recorded `route`, which is checked alone and never
 * reads the facts again. On a recipe without a passkey button, the `passkey` route is
 * chosen when the page asked for a passkey by itself (`pageRequest`), and its plan names
 * the password variant it falls back to, when one fits (ADR 0034).
 */
export async function planFor(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  recipe: LoginRecipe,
  request: {
    /** The tab asks for an account, refused with this reason unless a pick logs in. */
    asking?: "account-asked" | "relogin-limit";
    /** While the tab asks, the single account to use may fill the page (ADR 0021 D). */
    fill?: boolean;
    route?: LoginRouteChoice;
    /** Slots of the handlers a running login entered; `totp` reads the code field. */
    handlerSlots?: readonly string[];
    /** The document asked for a passkey by itself, with conditional mediation (ADR 0034). */
    pageRequest?: boolean;
    /**
     * The login starts at a later step (ADR 0049): the `passkey` route's button, on the
     * first page, is not there to click.
     */
    later?: boolean;
    /**
     * The login starts at a handler its page shows alone (ADR 0049 amendment of
     * 2026-12-19): the first page's passkey button is not there either, and the variant's
     * steps never run, so the variant needs none of the values it fills.
     */
    handlerStart?: boolean;
    /**
     * Automatic login of the page's site is paused (ADR 0062): only an account picked in
     * the popup logs in, once, on the password route.
     */
    paused?: boolean;
    /** Where else than in its account inputs the page may name its account. */
    place?: Omit<AccountPlace, "targets">;
    /** The page may take the `sent` route (`sentRouteAllowed`, ADR 0092 delivery 8). */
    sent?: boolean;
    /** Why it may not, for the log (`sentRouteMiss`), when `sent` is unset. */
    sentMiss?: string;
  } = {},
) {
  snapshot = await bindingReviewSnapshot(rt, snapshot, live, recipe, request.route !== undefined);
  let catalog: VaultCatalog;
  let chosen: Choice | undefined;
  let savedDefault = false;
  if (probeMode && recipe.origin === rt.vars.origin) {
    // The tab asks, as `choose` answers it (ADR 0021 D); the probe has no list to offer. A
    // page to fill while the tab asks still logs in fully here, without production's
    // fill-only.
    if (request.paused) return { ok: false as const, reason: "paused" as const };
    if (request.asking && !request.fill)
      return { ok: false as const, reason: request.asking, ask: true as const };
    catalog = grantProbeOrigin(snapshot.catalog, rt.vars.origin, rt.vars.account);
    const top = await topScope(rt, snapshot, live, rt.vars.account, catalog);
    if (top) return { ok: false as const, ...top };
  } else {
    const found = await choose(
      rt,
      snapshot,
      live,
      request.asking,
      request.paused === true,
      request.fill === true,
      { targets: accountTargetsOn(recipe, live.path), ...request.place },
      recipe.pageKind === "confirm",
      request.route !== undefined,
    );
    // A sign-in fill goes on only with the account it began with, which its later pages
    // must still choose as a new one would: the default or the only match (ADR 0035).
    const recorded = recordFor(rt, live.document.tabId, live.document.origin);
    if (
      request.route &&
      recorded?.signInFill &&
      !("reason" in found) &&
      (found.connectionId !== recorded.account.connectionId ||
        found.itemId !== recorded.account.itemId)
    )
      return { ok: false as const, reason: "account-changed" as const };
    if ("reason" in found)
      return {
        ok: false as const,
        reason: found.reason,
        ...(found.candidates ? { candidates: found.candidates } : {}),
        ...(found.ask ? { ask: true as const } : {}),
        ...(found.paused ? { paused: true as const } : {}),
        ...(found.noUriMatch ? { noUriMatch: true as const } : {}),
        ...(found.detail ? { detail: found.detail } : {}),
      };
    chosen = found;
    savedDefault = found.saved;
    const scope = await liveScope(rt, snapshot, live, found);
    if ("reason" in scope) return { ok: false as const, ...scope };
    const top = await topScope(rt, snapshot, live, found, snapshot.catalog);
    if (top) return { ok: false as const, ...top };
    catalog = scope.catalog;
  }
  const signInFill =
    signInPermission(snapshot.snapshot.settings, live).permission !== "auto" &&
    chosen?.source !== "pick" &&
    chosen?.source !== "switch";
  // The generated slot map is read at most once per plan.
  let generated: Promise<LoginBindingTemplate | undefined> | undefined;
  const slotMap = () =>
    (generated ??= Promise.resolve(rt.generation?.slotFields(recipe.id)).catch(() => undefined));
  /**
   * The plan for one route, or why it does not resolve. Without `fillGaps`, a saved binding
   * that holds no entry for one of the route's slots refuses `binding-slots-mismatch`
   * rather than having it filled (ADR 0027, amended 2026-10-19).
   */
  const resolveRoute = async (route: LoginRouteChoice, fillGaps = true) => {
    // Passive execution never delivers the code, effectful-fill or keypad fields.
    // Their omitted bindings must not prevent the ordinary fields from being filled.
    const slots =
      signInFill && route.route === "password"
        ? [
            ...new Set(
              routeSteps(recipe, route).flatMap((step) => {
                const fill = fillOnlyStep(step);
                return fill?.kind === "fill" ? fill.fields.map((field) => field.slot) : [];
              }),
            ),
          ]
        : routeSlots(recipe, route);
    let policy = snapshot.snapshot;
    let binding: LoginAccountBinding;
    let choice: UnsavedChoice | undefined;
    let stored: SavedLoginBinding | undefined;
    if (!chosen) binding = probeBinding(recipe, rt.vars.account, slots);
    else {
      let named: SavedLoginBinding | LoginChoiceAccount;
      let unsaved: boolean;
      if (route.route === "passkey") {
        // The route fills nothing, so no binding is read, built or saved (ADR 0027).
        const owner = choiceAccount(rt, catalog, chosen, live.document.origin);
        if (!owner)
          return withoutItem(
            catalog,
            catalog.connections.find((entry) => entry.id === chosen.connectionId),
            chosen.itemId,
          );
        binding = {
          origin: live.document.origin,
          connectionId: chosen.connectionId,
          itemId: chosen.itemId,
          slots: [],
        };
        named = owner;
        unsaved = !chosen.saved;
      } else {
        const bound = await bindingFor(
          rt,
          catalog,
          snapshot.snapshot.settings,
          recipe,
          chosen,
          live.document.origin,
          slots,
          slotMap,
          fillGaps,
        );
        if (!bound.ok)
          return {
            ok: false as const,
            reason: bound.reason,
            ...(bound.detail ? { detail: bound.detail } : {}),
            ...(bound.repair ? { repair: bound.repair } : {}),
          };
        binding = bound.binding;
        named = bound.synced;
        stored = bound.stored;
        unsaved = !chosen.saved || !bound.saved;
      }
      if (!chosen.saved) {
        // The automatic choice acts as this document's default in memory only, named by
        // the chosen item's provider account as a saved default would be. An account
        // connected more than once therefore stays ambiguous, as it would once saved.
        policy = structuredClone(policy);
        // A found account replaces a saved default for this document.
        policy.settings.siteDefaults = policy.settings.siteDefaults.filter(
          (entry) => entry.origin !== live.document.origin,
        );
        policy.settings.siteDefaults.push({
          origin: live.document.origin,
          provider: named.provider,
          server: named.server,
          userId: named.userId,
          itemId: named.itemId,
          itemName: named.itemName,
          ...(named.accountName ? { accountName: named.accountName } : {}),
        });
      }
      // A pick made for this login only is never saved, nor an account the page's own
      // value picked (ADR 0028 amendment of 2026-10-23) or an agent named (ADR 0093).
      if (
        unsaved &&
        chosen.source !== "site-value" &&
        chosen.source !== "named" &&
        (!chosen.pick || chosen.pick.makeDefault)
      )
        choice = {
          binding: named,
          connectionId: chosen.connectionId,
          // An account found to become the default replaces another saved one.
          ...(chosen.pick?.makeDefault ? { replace: true } : {}),
        };
    }
    // An entered `totp` handler makes its code from the item's code field (`codeFieldOf`,
    // ADR 0027), for this login only: the binding saved after it authenticates covers the
    // route's slots.
    let planSlots = slots;
    if (request.handlerSlots?.includes(TOTP_HANDLER_SLOT)) {
      const owner = catalog.connections.find((entry) => entry.id === binding.connectionId);
      const code =
        owner && codeFieldOf(owner, binding.itemId, snapshot.snapshot.settings.bindings, recipe);
      if (!code) return { ok: false as const, reason: "code-field-missing" as const };
      binding = {
        ...binding,
        slots: [...binding.slots, { slot: TOTP_HANDLER_SLOT, fieldId: code }],
      };
      planSlots = [...slots, TOTP_HANDLER_SLOT];
    }
    const plan = resolveLoginPlan(policy, catalog, live.url, recipe, binding, planSlots);
    // A saved default's item that no longer matches the page, as after its URI was edited
    // on another device, is also no matching item.
    if (!plan.ok && plan.reason === "item-origin-mismatch" && savedDefault)
      return { ...plan, noUriMatch: true as const };
    if (!plan.ok)
      return plan.reason === "vault-unavailable" && catalog.settingsSyncPending
        ? { ...plan, detail: "settings-sync-pending" }
        : plan;
    const connection = catalog.connections.find((entry) => entry.id === plan.account.connectionId);
    if (
      !connection ||
      (connection.state !== undefined &&
        connection.state !== "ready" &&
        connection.state !== "review-required")
    )
      return {
        ok: false as const,
        reason: "vault-unavailable" as const,
        detail: unsearchedCode(connection?.state ?? "vault-unavailable"),
      };
    // Review blocks only the affected items; unrelated items in the connection stay usable.
    if (connection.quarantinedItemIds?.includes(plan.account.itemId))
      return {
        ok: false as const,
        reason: "vault-unavailable" as const,
        detail: "item-in-review",
      };
    return {
      ...plan,
      connection,
      route,
      ...(chosen
        ? {
            chosen: {
              source: chosen.source,
              ...(chosen.pick ? { pick: chosen.pick } : {}),
              ...(chosen.moved ? { moved: true as const } : {}),
              ...(chosen.candidates === undefined ? {} : { candidates: chosen.candidates }),
            },
          }
        : {}),
      ...(choice ? { choice } : {}),
      ...(stored ? { stored } : {}),
      ...(chosen?.fillOnly && !signInFill
        ? { fillOnly: true as const, asked: chosen.asked ?? [] }
        : {}),
      ...(signInFill ? { signInFill: true as const } : {}),
    };
  };
  // A running or resumed login checks its recorded route alone.
  if (request.route) return resolveRoute(request.route);
  const selectedMethod = rt.sso.native.get(live.document.tabId);
  const explicitMethod =
    selectedMethod &&
    sameLoginDocument(selectedMethod.document, live.document) &&
    // An agent may have named another account since the method was chosen (ADR 0093), or the
    // person picked one where the site had refused this one's password.
    ((!rt.options.agentAccounts && !selectedMethod.refused) ||
      selectedMethod.account.itemId === chosen?.itemId)
      ? selectedMethod.route
      : undefined;
  // A hand-off types the SSO item's identifier and presses Continue (#1847).
  const handoff = explicitMethod === "password" && selectedMethod?.handoff === true;
  let facts: LoginItemFacts | undefined;
  // Only a page the passkey scripts run on can answer a passkey request (ADR 0050), and
  // none on a site whose passkey requests go to the browser (ADR 0007): there the item
  // holds no passkey, so the login takes a password route or none.
  const passkeyScripts = passkeyScriptsRun(live.document.origin, probeMode);
  const browserSite =
    passkeyScripts && listedBrowserSite(rt, snapshot.snapshot.settings, live.document.origin);
  const passkeyPage = passkeyScripts && !browserSite;
  const factsOf = async (
    resolved: Extract<Awaited<ReturnType<typeof resolveRoute>>, { ok: true }>,
  ): Promise<LoginItemFacts> => {
    const read = await itemFacts(
      rt,
      resolved.connection,
      { ...resolved.account, origin: live.document.origin },
      passkeyPage,
    );
    // The `totp` fact describes the field a `totp` handler makes its code from: a custom
    // field the saved binding names, or the one flagged as holding a key when the built-in
    // TOTP holds no value, counts when the account may read it, and the built-in TOTP then
    // does not. A binding naming a field no code is made from leaves none.
    const code = codeFieldOf(
      resolved.connection,
      resolved.account.itemId,
      snapshot.snapshot.settings.bindings,
      recipe,
    );
    if (!code) return { ...read, totp: false };
    return code.startsWith("custom.")
      ? { ...read, totp: resolved.account.fieldIds.includes(code) }
      : read;
  };
  const pageRequest =
    request.pageRequest === true && !chosen?.fillOnly && passkeyAnswersRequest(recipe);
  const { passkey: _button, ...buttonless } = recipe;
  const routeRecipe: LoginRecipe = request.later || request.handlerStart ? buttonless : recipe;
  // A pick on a paused site takes the route any pick takes (ADR 0062, amended 2026-11-08):
  // its login answers the passkey request of its own step with the picked item, as the
  // bridge asks no chooser while a login runs.
  if (
    explicitMethod !== "password" &&
    !signInFill &&
    passkeyPage &&
    (recipeHasRoute(routeRecipe, "passkey") || pageRequest)
  ) {
    const resolved = await resolveRoute({ route: "passkey" });
    if (resolved.ok) {
      facts = await factsOf(resolved);
      // No binding matters on this route, so a password variant that does not fit never
      // refuses such a login.
      if (chooseLoginRoute(routeRecipe, facts, [], pageRequest)?.route === "passkey") {
        // Answering the page's request falls back to the variant that fits (ADR 0034), and so
        // does a press of its button that led to no request (amendment of 2026-12-25), never
        // to one that stops before the password the item lacks (ADR 0036). After a passkey
        // picked for an item with SSO methods, those come first (`ssoAfterPasskey`, ADR 0085).
        const chooserNext =
          explicitMethod === "passkey" &&
          (selectedMethod?.automatic === true || selectedMethod?.methods === true);
        const password = await passwordPlan(buttonless);
        return {
          ...resolved,
          facts,
          ...(!chooserNext &&
          password.ok &&
          password.route.route === "password" &&
          !("stopAt" in password)
            ? { fallback: password.route.variant }
            : {}),
        };
      }
    }
    // Otherwise the password route decides, with its own refusals.
  }
  // A passkey the method chooser or the person picked goes for its button alone, never on to
  // the password: a recipe without that button may be made again with it (ADR 0058 A). A page
  // of a handler has no route's first page, so its own checks decide.
  if (explicitMethod === "passkey" && !request.handlerStart) {
    const resolved = await resolveRoute({ route: "passkey" });
    if (!resolved.ok) return resolved;
    // With the button, the item lost its passkey since the choice, which no repair changes.
    return recipeHasRoute(routeRecipe, "passkey")
      ? { ok: false as const, reason: "no-route" as const, detail: "passkey-unresolved" }
      : {
          ok: false as const,
          reason: "no-route" as const,
          detail: "passkey-button-missing",
          unfit: "passkey" as const,
        };
  }
  // A password the method chooser or the person picked is not given up for the passkey, whose
  // button may be missing (ADR 0034 amendment of 2026-12-30).
  const password = await passwordPlan(explicitMethod === "password" ? buttonless : routeRecipe);
  // Last, the `sent` route, for an item with a username and neither a password nor any
  // passkey, on a page the person opened (ADR 0092), never on a site whose passkey requests
  // go to the browser (ADR 0007); or why it was not taken, in place of the refusal.
  if (!password.ok) {
    const miss = sentMissBefore(request, { handoff, signInFill, explicitMethod, browserSite });
    const sent =
      miss === undefined ? await sentPlan(password) : await sentCandidate(miss, password);
    if (sent && "ok" in sent) return sent;
    if (sent) return sentNotTaken(password, sent.miss);
  }
  // A paused site never hands a login on to the browser's passkey sign-in: an item
  // without a password stops before anything, pressing nothing (ADR 0062).
  if ((request.paused || signInFill) && password.ok && "stopAt" in password)
    return {
      ok: false as const,
      reason: "no-route" as const,
      detail: `${handoff ? "sso-identifier" : "password-empty"}:${request.paused ? "paused" : "sign-in-fill"}`,
    };
  return password;
  /**
   * The `sent` route's plan for an item that fits it (`sentItemOf`, ADR 0092), in any tab
   * (ADR 0092 amendment of 2026-12-18); on a recipe without it, the refusal
   * names `sent` as the route it lacks (ADR 0058 A); otherwise `miss`, or undefined.
   */
  async function sentPlan(
    refused: Extract<Awaited<ReturnType<typeof passwordPlan>>, { ok: false }>,
  ) {
    const item = await sentItem();
    if (!item.held) return item.miss === undefined ? undefined : { miss: item.miss };
    const { resolved, known, username } = item;
    if (item.has) {
      // Read only where it matters; layouts that cannot be read name no password.
      const layouts = identifierOnlyButton(recipe)
        ? await Promise.resolve(rt.recipes.layoutsOf?.(recipe.origin, recipe.id)).catch(() => [])
        : [];
      if (identifierLeadsToPassword(recipe, layouts)) return { miss: "password-next" };
      if (!sentRouteFits(recipe, known, username)) return { miss: "route-unfit" };
      return { ...resolved, facts: known };
    }
    if (refused.reason !== "no-route" || "unfit" in refused) return undefined;
    return heldRouteMissing(recipe, { ...known, passkey: false }, passkeyPage, username) === "sent"
      ? { ...refused, unfit: "sent" as const }
      : { miss: "not-learnable" };
  }
  /** `miss` for an item the `sent` route would fit, read without a passkey search. */
  async function sentCandidate(miss: string, refused: { reason: string; detail?: unknown }) {
    if (!sentMissShown(miss, refused)) return undefined;
    const item = await sentItem(false);
    return item.held || item.miss !== undefined ? { miss } : undefined;
  }
  /** The chosen item as the `sent` route reads it (`sentItemOf`), or why it could not. */
  async function sentItem(passkeys = true) {
    const resolved = await resolveRoute({ route: "sent" });
    if (!resolved.ok || "fillOnly" in resolved) return { held: false as const, miss: undefined };
    const known = facts ?? (await factsOf(resolved));
    facts = known;
    const item = await sentItemOf(rt, live.document.origin, recipe, resolved, known, passkeys);
    return item.held ? { ...item, resolved, known } : item;
  }
  /**
   * The first password variant that fits, or why none does. A saved binding is first tried
   * as it is on every variant, so an item keeps the variant its binding fits even when an
   * earlier one could be filled; only when none fits are its gaps filled (ADR 0027,
   * amended 2026-10-19).
   */
  async function passwordPlan(chosenOn: LoginRecipe) {
    let gapped = false;
    const exact = await variantPlan(chosenOn, false, () => {
      gapped = true;
    });
    return exact.ok || !gapped ? exact : variantPlan(chosenOn, true);
  }
  /**
   * The first password variant that fits, with or without filling a saved binding.
   * `chosenOn` is the recipe the route is chosen on: without its passkey button for the
   * variant a `passkey` login keeps to go on with, and for a picked password.
   */
  async function variantPlan(chosenOn: LoginRecipe, fillGaps: boolean, gap?: () => void) {
    const routes: LoginRouteChoice[] = passwordVariants(recipe).map((_, variant) => ({
      route: "password",
      variant,
    }));
    const fits: boolean[] = [];
    const refusals: (string | undefined)[] = [];
    /** For a `no-route` refusal, which fact was missing (never a value). */
    const missing: (string | undefined)[] = [];
    let repair: BindingIssue | undefined;
    /**
     * An item without a password, but with a passkey, goes on up to the step that fills
     * its password, or to the end of a route that fills none, in the tab's own page (ADR
     * 0036), also on a chooser's route, whose click on the list advances to its branch
     * (owner, 2026-10-13 06:32 UTC). Its binding still names the empty password, so the
     * item signs in with its password once it has one. Undefined for a password the
     * account may not fill. Otherwise the stop, or why there is none, for a value-free
     * `password-empty:<why>` detail in the log. A route whose binding reads a password
     * from another field (`passwordField`) fills one, so it never stops at its end
     * (`password-field`).
     */
    const stopOrMiss = (
      route: LoginRouteChoice,
      miss: ReturnType<typeof passwordMiss>,
      known: LoginItemFacts,
      passwordSlots: readonly string[],
      lacking: readonly string[],
      passwordField = false,
    ) => {
      if (miss !== "password-empty") return undefined;
      if (live.document.frameId !== 0) return { miss: "frame" as const };
      const result = passwordStopOrMiss(recipe, route, known, passwordSlots, lacking);
      // The item's passkey is not used there, so the copy names the list (ADR 0007).
      if (browserSite && "miss" in result && result.miss === "no-passkey")
        return { miss: "passkey-browser-site" as const };
      return passwordField && ("stop" in result || result.miss === "no-password-step")
        ? { miss: "password-field" as const }
        : result;
    };
    /** The stop, marked when the steps before it type only the identifier (#1847). */
    const stopped = (
      slots: Parameters<typeof identifierOnlyBefore>[3],
      item: Parameters<typeof identifierOnlyBefore>[4],
      route: LoginRouteChoice,
      stop: number,
    ) => ({
      stopAt: stop,
      ...(identifierOnlyBefore(recipe, route, stop, slots, item)
        ? { identifierStop: true as const }
        : {}),
    });
    // Variants are tried in recipe order and the first that fits stops the search, so the
    // facts and the generated map are read once.
    /* eslint-disable no-await-in-loop */
    for (const [index, route] of routes.entries()) {
      const resolved = await resolveRoute(route, fillGaps);
      if (!resolved.ok) {
        if (index === 0 && "repair" in resolved) repair = resolved.repair;
        if (!rt.variantRefusals.has(resolved.reason)) return resolved;
        if (resolved.reason === "binding-slots-mismatch") gap?.();
        refusals[index] = resolved.reason;
        continue;
      }
      facts ??= await factsOf(resolved);
      // The password route needs every bound password or TOTP field, built in or Linked to
      // one, to hold a value the account may fill.
      const item = resolved.connection.items.find((entry) => entry.id === resolved.account.itemId);
      const known = facts;
      const lacking = resolved.binding.slots
        .map(({ slot, fieldId }) => ({
          slot,
          source: item ? loginFieldSource(item, fieldId) : fieldId,
        }))
        .filter(
          ({ source }) =>
            (source === "login.password" && !known.password) ||
            (source === "login.totp-code" && !known.totp),
        );
      // A hand-off stops after its identifier whatever the item holds (ADR 0036, #1847).
      if (handoff) {
        const stop =
          "fillOnly" in resolved || live.document.frameId !== 0
            ? { miss: "fillOnly" in resolved ? "fill-only" : "frame" }
            : handoffStopOrMiss(recipe, route, lacking, resolved.binding.slots, item);
        if ("stopAt" in stop) return { ...resolved, facts: known, ...stop, handoff: true as const };
        refusals[index] = "no-route";
        missing[index] = `sso-identifier:${stop.miss}`;
        continue;
      }
      // A start at a `passkey` handler runs none of the variant's steps; its passkey is
      // checked by the caller (`handlerPlanMiss`).
      if (request.handlerStart) return { ...resolved, facts: known };
      const unheld = lacking[0]?.source;
      if (unheld) {
        const miss = passwordMiss(item, resolved.account.fieldIds);
        const passwordSlots = lacking
          .filter(({ source }) => source === "login.password")
          .map(({ slot }) => slot);
        const stop =
          passwordSlots.length === 0
            ? undefined
            : stopOrMiss(
                route,
                miss,
                known,
                passwordSlots,
                lacking.map(({ slot }) => slot),
              );
        if (stop && "stop" in stop)
          return {
            ...resolved,
            facts: known,
            ...stopped(resolved.binding.slots, item, route, stop.stop),
          };
        refusals[index] = "no-route";
        missing[index] =
          unheld !== "login.password" ? "no-totp" : stop ? `${miss}:${stop.miss}` : miss;
        continue;
      }
      fits[index] = true;
      // Passive autofill always evaluates the password variant. Its item may still
      // advertise a passkey, which remains available for the person's own request.
      const taken = signInFill
        ? known.password
          ? route
          : undefined
        : chooseLoginRoute(chosenOn, known, fits);
      if (taken?.route === "password" && taken.variant === index)
        return { ...resolved, facts: known };
      // The first variant that fits decides; without the item's password none is taken.
      // The passkey route, when the facts choose it here, did not resolve, so nothing is.
      refusals[index] = "no-route";
      if (taken?.route === "passkey") {
        missing[index] = "passkey-unresolved";
        break;
      }
      // A variant whose binding reads nothing from the empty password, as one whose page
      // after the identifier is not generated yet, stops at the end of its route, unless
      // a slot reads a password from another field: the `password` slot, the password
      // through a Linked field, or a concealed (hidden) custom field.
      const miss = passwordMiss(item, resolved.account.fieldIds);
      const passwordField = resolved.binding.slots.some(
        ({ slot, fieldId }) =>
          slot === "password" ||
          (item ? loginFieldSource(item, fieldId) : fieldId) === "login.password" ||
          item?.fields.find((field) => field.id === fieldId)?.kind === "hidden",
      );
      const stop = stopOrMiss(route, miss, known, [], [], passwordField);
      if (stop && "stop" in stop)
        return {
          ...resolved,
          facts: known,
          ...stopped(resolved.binding.slots, item, route, stop.stop),
        };
      missing[index] = stop ? `${miss}:${stop.miss}` : miss;
      break;
    }
    /* eslint-enable no-await-in-loop */
    const first = refusals[0] ?? "no-route";
    // A `no-route` names the fact the first variant missed, so the log tells an item
    // without a password from one without its TOTP secret.
    const detail = first === "no-route" ? missing[0] : first;
    // Every variant tried was refused for the item's facts, not for a binding or field it
    // names, and the item holds what another route needs, which the recipe lacks: a recipe
    // generated again for the page may have it (ADR 0058 A). The caller decides whether
    // that may happen.
    const unfit =
      facts && !handoff && refusals.every((reason) => reason === "no-route")
        ? heldRouteMissing(recipe, facts, passkeyPage)
        : undefined;
    const marked = unfit ? { unfit } : {};
    return routes.length === 1
      ? {
          ok: false as const,
          reason: first,
          ...(repair ? { repair } : {}),
          ...(detail && detail !== first ? { detail } : {}),
          ...marked,
        }
      : {
          ok: false as const,
          reason: "no-route" as const,
          ...(repair ? { repair } : {}),
          ...(detail ? { detail } : {}),
          ...marked,
        };
  }
}
