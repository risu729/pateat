import {
  canonicalJson,
  connectionEnabled,
  getItemEligibility,
  isFieldExcluded,
  recipeBranch,
  runsLogin,
  valueShapeOf,
  type LoginAccount,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginRoute,
  type SemanticSlot,
  type SettingsResponse,
  type ValueShape,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { firstReadiness, loginReadiness, type LoginReadiness } from "../wire";
import { probeStarts } from "../dummy";
import { findLiveSiteCandidates } from "../../vault/site-candidates";
import { customFieldOffers, type CustomFieldOffer } from "../generation-slots";
import type { PasskeyItem } from "../../passkeys/runtime";
import { probeMode, MAX_CUSTOM_SHAPE_READS } from "./constants";
import {
  type LiveDocument,
  type GenerationMiss,
  type GenerationScope,
  type OfferMiss,
} from "./types";
import { type GenerationHold } from "./report";
import { catalogItems, frameKey, generationSlots, offersGenerationField, logCode } from "./steps";
import { listedBrowserSite, pauseOf } from "./pause";
import { learnsCodePage } from "./confirm-code-wait";
import { skipGeneration } from "./generation";
import { manualPending } from "./manual-scope";
import { announceAgain, entryPast } from "./entry-press";
import { confirmPickFor } from "./confirm-pick-scope";
import { handoffOn } from "./sso/handoff";
import type { Runtime } from "./state";

/**
 * First steps a document watches for: every route's and variant's of each recipe,
 * deduplicated and bounded for the wire. A path where several recipes start is left out,
 * because such a page cannot start (ADR 0013); several variants of one recipe starting
 * there do not (ADR 0027).
 */
export async function startsFor(rt: Runtime, documentOrigin: string): Promise<LoginReadiness[]> {
  const all =
    probeMode && documentOrigin === rt.vars.origin
      ? probeStarts(rt.vars.origin, rt.vars.probeNoPassword)
      : await rt.recipes.starts(documentOrigin).catch(() => []);
  // A chooser's list is ready once one of its buttons or a listed account shows, and so
  // is its path once it shows a branch's first step instead (ADR 0028).
  const readiness = all
    .filter((start) => all.filter((other) => other.path === start.path).length === 1)
    .flatMap((start): LoginReadiness[] => [
      ...(start.list
        ? [
            {
              path: start.path,
              require: "clickable" as const,
              targets: start.list,
              accounts: true as const,
            },
          ]
        : []),
      ...start.steps.map(loginReadiness),
      ...(start.alone ?? []).map((step) => ({
        ...firstReadiness([step]),
        // An item with a passkey may press the page's button there instead (ADR 0036), which
        // the worker decides once the login's account is known (`planStart`).
        ...(start.orPasskey ? { orPasskey: start.orPasskey } : {}),
      })),
    ]);
  // Later steps come after every first step, so the bound for the wire drops them first
  // (ADR 0049); a path several recipes start on keeps them, as another recipe may own them.
  const later = all.flatMap((start) => start.later ?? []);
  // A handler a login may start at comes last (ADR 0049 amendment of 2026-12-19).
  const handlers = all.flatMap((start) => start.handlers ?? []);
  const unique = new Map(
    [...readiness, ...later, ...handlers].map((entry) => [JSON.stringify(entry), entry]),
  );
  return [...unique.values()].slice(0, 32);
}

/**
 * Whether this document may be sent for generation once it shows a sign-in input: a
 * page on whose path no cached recipe of its origin starts (several starting
 * there count too), and whose path was not sent within the retry window (ADR 0016). An
 * entry recipe's path counts as a start (ADR 0031), unless the document shows the sign-in
 * the entry opens by now (`entryPast`); it is added here only, since
 * `startsFor` leaves out a path several starts share. So does the first page of a recipe
 * generated as `confirm` or `unclear`, which never starts (ADR 0035). A frame inside the
 * page is offered as the tab's page is (ADR 0086): its document is sent only once it shows
 * in the tab's page, which its content script tells, and for an item that matches the
 * tab's URL as well (`generationSlotsFor`). Nor is a code page the judge was asked about, so
 * that a login may start there (`learnCodeStart`): one question is enough for a page. `miss`
 * hears why the answer is undefined, for the log.
 */
export async function offersGeneration(
  rt: Runtime,
  live: LiveDocument,
  miss: (why: OfferMiss) => void = () => undefined,
): Promise<true | GenerationHold | undefined> {
  const not = (why: OfferMiss) => {
    miss(why);
    return undefined;
  };
  if (!rt.generation || !rt.uris) return not("no-offer");
  if (probeMode && live.document.origin === rt.vars.origin) return not("no-offer");
  if (learnsCodePage(rt, live)) return not("code-page");
  const starts = await rt.recipes.starts(live.document.origin).catch(() => undefined);
  if (starts === undefined) return not("recipes-unread");
  if (starts.some((start) => start.path === live.path)) return not("path-start");
  const entries = await rt.recipes.entries(live.document.origin).catch(() => undefined);
  if (entries === undefined) return not("recipes-unread");
  if (entries.some((entry) => entry.entry.path === live.path) && !entryPast(rt, live))
    return not("path-entry");
  const routes = await routesOf(rt, live.document.origin);
  if (routes === undefined) return not("recipes-unread");
  if (routes.some((recipe) => !runsLogin(recipe) && recipe.steps[0]?.path === live.path))
    return not("path-confirm");
  const { origin } = live.document;
  return (
    manualPending(rt, live)
      ? rt.generation.available(origin, live.path, undefined, undefined, { manual: true })
      : rt.generation.available(origin, live.path)
  ).catch(() => not("no-offer"));
}

/**
 * Every route recipe of the origin whatever its kind, and each chooser branch (ADR 0035),
 * or undefined unread.
 */
export async function routesOf(
  rt: Runtime,
  pageOrigin: string,
): Promise<LoginRecipe[] | undefined> {
  if (probeMode && pageOrigin === rt.vars.origin) return [];
  return Promise.resolve(rt.recipes.routes?.(pageOrigin) ?? []).catch(() => undefined);
}

/**
 * The origin's recipe generated as `confirm` or `unclear` whose first page is `path`
 * (ADR 0035): its page never starts a login.
 */
export async function confirmRecipeOn(
  rt: Runtime,
  pageOrigin: string,
  path: string,
): Promise<LoginRecipe | undefined> {
  return (await confirmRecipesOn(rt, pageOrigin, path))[0];
}

/** Every such recipe: a page's variants are alternatives. */
export async function confirmRecipesOn(
  rt: Runtime,
  pageOrigin: string,
  path: string,
): Promise<LoginRecipe[]> {
  return ((await routesOf(rt, pageOrigin)) ?? []).filter(
    (recipe) => !runsLogin(recipe) && recipe.steps[0]?.path === path,
  );
}

/**
 * Whether a chooser's path may be sent as its `other` branch's first page (ADR 0028):
 * `true`, why not, or `undefined` for a page that is never sent.
 */
export async function offersOther(
  rt: Runtime,
  live: LiveDocument,
  chooser: LoginChooserRecipe,
): Promise<true | GenerationHold | undefined> {
  if (!rt.generation || !rt.uris) return undefined;
  if (probeMode && live.document.origin === rt.vars.origin) return undefined;
  return rt.generation
    .available(
      live.document.origin,
      live.path,
      { recipeId: chooser.id, revision: chooser.revision },
      chooser.layout === undefined ? undefined : recipeBranch(chooser.layout, "other"),
    )
    .catch(() => undefined);
}

/**
 * The slots to generate for when a vault item's URI matches the page, with the
 * matching items. No field value is read here. Without them, `miss` hears why, for the
 * log: `no-vault-match` when no item fits, or why the vault could not tell. For a
 * passkey-only page (ADR 0053), `passkeyOnly` says whether `some` matching item or
 * `every` one must hold a discoverable passkey; it is set only by a caller that holds the
 * vault.
 */
export async function generationSlotsFor(
  rt: Runtime,
  live: LiveDocument,
  miss: (reason: GenerationMiss, detail?: string) => void = () => undefined,
  passkeyOnly: false | "some" | "every" = false,
  selected?: { connectionId: string; itemId: string },
  /** Another read than a new one of the vault, for a caller that sends and fills nothing. */
  read: () => Promise<SettingsResponse> = () =>
    rt.settings.handle({ version: 1, type: "settings.get" }),
): Promise<GenerationScope | undefined> {
  if (!rt.uris) return undefined;
  const snapshot = await read();
  if (!snapshot.ok) {
    miss("vault-unavailable", "settings");
    return undefined;
  }
  // The URL the page shows now: a same-document URL change (history.pushState) since the
  // document announced shows only in the tab's committed URL.
  let url = live.url;
  const framed = live.document.frameId !== 0;
  let tabUrl: string | undefined;
  try {
    const tab = await browser.tabs.get(live.document.tabId);
    tabUrl = tab.url;
    if (!framed && tab.url && new URL(tab.url).origin === live.document.origin) url = tab.url;
  } catch {
    miss("vault-unavailable", "tab");
    return undefined;
  }
  const scope = await findLiveSiteCandidates({
    settings: snapshot.snapshot.settings,
    catalog: snapshot.catalog,
    url,
    match: rt.uris,
  });
  if (!scope.ok) {
    miss("no-vault-match", scope.reason);
    return undefined;
  }
  let { candidates } = scope;
  let topComplete = true;
  let unavailable = scope.unavailableConnections.length > 0;
  let leftOut = scope.leftOutItems > 0;
  // A frame's item must match the URL the tab shows now as well, as for every fill
  // (ADR 0017, ADR 0086), so a page of another site that embeds the frame gets nothing.
  if (framed && candidates.length) {
    const top =
      tabUrl && /^https?:$/.test(new URL(tabUrl).protocol)
        ? await findLiveSiteCandidates({
            settings: snapshot.snapshot.settings,
            catalog: snapshot.catalog,
            url: tabUrl,
            match: rt.uris,
          })
        : undefined;
    if (!top?.ok) {
      miss("no-vault-match", top ? top.reason : "tab-url");
      return undefined;
    }
    const tabOrigin = new URL(tabUrl!).origin;
    topComplete = !top.unavailableConnections.length && !top.incompleteItems.length;
    unavailable ||= top.unavailableConnections.length > 0;
    leftOut ||= top.leftOutItems > 0;
    candidates = candidates.filter(
      (candidate) =>
        top.candidates.some(
          (entry) =>
            entry.connectionId === candidate.connectionId && entry.itemId === candidate.itemId,
        ) ||
        snapshot.catalog.connections
          .find((connection) => connection.id === candidate.connectionId)
          ?.items.find((item) => item.id === candidate.itemId)
          ?.allowedOrigins.includes(tabOrigin),
    );
    if (!candidates.length) {
      const reason = top.unavailableConnections[0]?.reason;
      if (reason) miss("vault-unavailable", logCode(reason));
      else miss("no-vault-match", "frame-top-mismatch");
      return undefined;
    }
  }
  const allCandidates = candidates;
  if (selected)
    candidates = candidates.filter(
      (candidate) =>
        candidate.connectionId === selected.connectionId && candidate.itemId === selected.itemId,
    );
  const items = catalogItems(snapshot.catalog, candidates);
  // Every item that matches the frame's URL may be the one the frame shows the account of.
  const frameOnly =
    framed || selected
      ? catalogItems(
          snapshot.catalog,
          [...new Set([...scope.candidates, ...allCandidates])].filter(
            (candidate) => !candidates.includes(candidate),
          ),
        )
      : [];
  // Only slots a matching item can fill; built-in fields keep these IDs on every device.
  const slots = generationSlots.filter(({ fieldId }) =>
    items.some(({ connection, item }) =>
      offersGenerationField(
        snapshot.snapshot.settings,
        snapshot.catalog,
        { connectionId: connection.id, item },
        fieldId,
      ),
    ),
  );
  // Custom fields are offered by name only when the item allows them (ADR 0027).
  const offers = customFieldOffers(
    items.flatMap(({ connection, item }) => {
      const eligibility = getItemEligibility(
        snapshot.snapshot.settings,
        snapshot.catalog,
        connection.id,
        item.id,
      );
      return eligibility.eligible
        ? [{ connectionId: connection.id, item, allowedFieldIds: eligibility.fieldIds }]
        : [];
    }),
  );
  // A passkey-only page fills nothing, so it needs a matching item rather than a slot.
  if (passkeyOnly ? !items.length : !slots.length && !offers.length) {
    const enabled = snapshot.catalog.connections.some((connection) =>
      connectionEnabled(snapshot.snapshot.settings, snapshot.catalog, connection.id),
    );
    const reason = scope.unavailableConnections[0]?.reason;
    if (items.length) miss("no-vault-match", "no-slots");
    // A device without any vault connection is not a problem to log at info level.
    else if (!snapshot.catalog.connections.length) miss("no-vault-match", "no-connection");
    else if (!enabled) miss("connection-disabled");
    else if (reason) miss("vault-unavailable", logCode(reason));
    // An item whose URIs could not all be checked may still belong to the page.
    else if (scope.incompleteItems.length) miss("no-vault-match", "incomplete-item");
    else miss("no-vault-match", "no-item");
    return undefined;
  }
  // A passkey-only page also needs a usable discoverable passkey held by one of the
  // matching items (ADR 0053), looked up only once an item matched; passwords and
  // unrelated RP matches never authorize generation. On a site whose passkey requests go
  // to the browser no item holds one Pateat may use (ADR 0007).
  if (passkeyOnly) {
    // Only an admission asks this, and it already holds the vault (ADR 0025): a second
    // hold would wait behind a replacement that waits for the admission to leave (#1819).
    const browserSite = listedBrowserSite(rt, snapshot.snapshot.settings, live.document.origin);
    let held: readonly PasskeyItem[] = [];
    try {
      if (!browserSite) held = (await rt.options.passkeyItems?.(live.document.origin)) ?? [];
    } catch {
      held = [];
    }
    const holds = ({ connection, item }: (typeof items)[number]) =>
      held.some((key) => key.connectionId === connection.id && key.itemId === item.id);
    if (passkeyOnly === "every" ? !items.every(holds) : !items.some(holds)) {
      miss("no-vault-match", "no-passkey");
      return undefined;
    }
  }
  return {
    slots: slots.map(({ slot }) => slot),
    offers,
    items,
    ...(frameOnly.length ? { frameOnly } : {}),
    settings: snapshot.snapshot.settings,
    catalog: snapshot.catalog,
    // An item that could not be checked might have another username.
    complete: topComplete && !scope.unavailableConnections.length && !scope.incompleteItems.length,
    ...(unavailable ? { unavailable: true as const } : {}),
    ...(leftOut ? { leftOut: true as const } : {}),
  };
}

/**
 * The scope a page is generated or repaired for: as `generationSlotsFor`, but for a
 * document whose method choice is a hand-off (ADR 0085 amendment of 2026-11-28, #1847)
 * only the chosen SSO item's `username` slot, as its login types nothing else.
 */
export async function pageGenerationScope(
  rt: Runtime,
  live: LiveDocument,
  miss: (reason: GenerationMiss, detail?: string) => void = () => undefined,
): Promise<GenerationScope | undefined> {
  const handoff = handoffOn(rt, live.document);
  const scope = await generationSlotsFor(rt, live, miss, false, handoff?.account);
  if (!scope || !handoff) return scope;
  const slots = scope.slots.filter((slot) => slot.id === "username");
  if (!slots.length) {
    miss("no-vault-match", "no-slots");
    return undefined;
  }
  return { ...scope, slots, offers: [] };
}

/**
 * The shape the given values share (ADR 0010), read locally just before the page is sent
 * (owner decision, 2026-10-11): only when every non-empty value gives the same length,
 * character classes and email form. An empty value does not count; a scope with items
 * that could not be checked, a read that fails, or a value too long to shape sends no
 * shape. Values are read one at a time and never kept.
 */
export async function sharedShape(
  rt: Runtime,
  pageOrigin: string,
  scope: GenerationScope,
  reads: readonly {
    connection: VaultConnectionMetadata;
    itemId: string;
    fieldId: string;
    source: "username" | "text";
  }[],
): Promise<ValueShape | undefined> {
  if (!scope.complete) return undefined;
  let shape: ValueShape | undefined;
  for (const { connection, itemId, fieldId, source } of reads) {
    let value: string | undefined;
    try {
      // Serial reads through the shared vault host, as for a fill.
      // eslint-disable-next-line no-await-in-loop
      value = await rt.fields({
        account: { origin: pageOrigin, connectionId: connection.id, itemId },
        connection,
        fieldId,
      });
    } catch {
      value = undefined;
    }
    if (value === undefined) return undefined;
    if (!value) continue;
    const itemShape = valueShapeOf({ source, value });
    value = "";
    // A value too long to shape cannot be compared.
    if (!itemShape) return undefined;
    if (shape && JSON.stringify(shape) !== JSON.stringify(itemShape)) return undefined;
    shape = itemShape;
  }
  return shape;
}

/**
 * The matching items' username reads, also those of the items that match only a frame's
 * URL (ADR 0086): none for an item without one, with an empty one (the catalog's
 * value-free `empty` flag) or whose username the user excluded.
 */
export function usernameReads(
  _rt: Runtime,
  scope: Pick<GenerationScope, "items" | "frameOnly" | "settings" | "catalog">,
) {
  return [...scope.items, ...(scope.frameOnly ?? [])].flatMap(({ connection, item }) => {
    const excluded = isFieldExcluded(
      scope.settings,
      scope.catalog,
      connection.id,
      item.id,
      "login.username",
    );
    return excluded ||
      !item.fields.some((field) => field.id === "login.username" && field.empty !== true)
      ? []
      : [
          {
            connection,
            itemId: item.id,
            fieldId: "login.username",
            source: "username" as const,
          },
        ];
  });
}

/**
 * The usernames to hide in a page sent to the service. `undefined`, so the page is not
 * sent, when a connection of a vault that is not local did not answer: it may answer the
 * read again, and an account it holds would show in the page.
 */
export function hiddenReads(
  rt: Runtime,
  scope: Parameters<typeof usernameReads>[1] & Pick<GenerationScope, "unavailable">,
) {
  return rt.usernames && scope.unavailable ? undefined : usernameReads(rt, scope);
}

/**
 * After the usernames of `scope`'s items could not be read, so that `live`'s page was not
 * sent: has the document offer its page again when the vault or the settings changed since
 * the items were matched, so that it is matched anew. Once for each document, since a
 * connection that answers only every second time looks like a change each time.
 */
export async function announceIfChanged(
  rt: Runtime,
  live: LiveDocument,
  scope: Pick<GenerationScope, "settings" | "catalog">,
): Promise<void> {
  if (live.matchedAgain) return;
  const now = await rt.settings.handle({ version: 1, type: "settings.get" }).catch(() => undefined);
  if (!now?.ok || rt.documents.get(frameKey(live.document)) !== live) return;
  const before = new Map(scope.catalog.connections.map((entry) => [entry.id, entry.snapshotId]));
  // A connection that does not answer has no snapshot, and may have none for long.
  const changed =
    canonicalJson(now.snapshot.settings) !== canonicalJson(scope.settings) ||
    now.catalog.connections.some(
      ({ id, snapshotId }) => snapshotId !== undefined && snapshotId !== before.get(id),
    );
  if (!changed) return;
  live.matchedAgain = true;
  await announceAgain(live);
}

/**
 * What a judged page hides ({@link hiddenReads}): the usernames of the items that match it
 * now, with their scope; none where nothing matches.
 */
export async function judgedReads(
  rt: Runtime,
  live: LiveDocument,
): Promise<
  { scope: GenerationScope | undefined; reads: ReturnType<typeof usernameReads> } | undefined
> {
  let unavailable = false;
  const scope = await generationSlotsFor(rt, live, (reason) => {
    unavailable = reason === "vault-unavailable";
  }).catch(() => undefined);
  if (!scope) return rt.usernames && unavailable ? undefined : { scope, reads: [] };
  const reads = hiddenReads(rt, scope);
  return reads && { scope, reads };
}

/**
 * The custom-field slots with the shapes their fields share (ADR 0027): only for Text
 * fields and Linked fields that read the username or a Text field, never for Hidden
 * fields or the password, and within a bound on the values read per request.
 */
export async function customSlots(rt: Runtime, pageOrigin: string, scope: GenerationScope) {
  let budget = MAX_CUSTOM_SHAPE_READS;
  const slots: SemanticSlot[] = [];
  for (const offer of scope.offers) {
    const reads = offer.members.flatMap(({ connectionId, itemId, fieldId, source }) => {
      const connection = scope.items.find(
        (entry) => entry.connection.id === connectionId,
      )?.connection;
      return connection && source ? [{ connection, itemId, fieldId, source }] : [];
    });
    let shape: ValueShape | undefined;
    if (
      scope.complete &&
      offer.shapeable &&
      reads.length === offer.members.length &&
      reads.length <= budget
    ) {
      budget -= reads.length;
      // eslint-disable-next-line no-await-in-loop
      shape = await sharedShape(rt, pageOrigin, scope, reads);
    }
    slots.push(shape ? { ...offer.slot, valueShape: shape } : offer.slot);
  }
  return slots;
}

/**
 * Whether a pause of the page's site keeps it from being sent (ADR 0062): the person's own
 * request, **Log in now** or **Fill**, sends a paused site's page too.
 */
export const sendingPaused = async (rt: Runtime, live: LiveDocument): Promise<boolean> =>
  !manualPending(rt, live) && !confirmPickFor(rt, live) && (await pauseOf(rt, live)) !== undefined;

/**
 * Whether a pause of the page's site started while the page was made ready to send for
 * generation (ADR 0062): it is then not sent, and the document is asked to announce
 * again, so it is refused as paused, unless the page is a login's own (`repair`).
 */
export async function pausedMeanwhile(
  rt: Runtime,
  live: LiveDocument,
  page?: "entry" | "other" | "repair",
): Promise<boolean> {
  if (!(await sendingPaused(rt, live))) return false;
  skipGeneration(rt, live, "paused", page);
  if (page === "repair") return true;
  void browser.tabs
    .sendMessage(
      live.document.tabId,
      { version: 1, type: "login.reconnect" },
      { frameId: live.document.frameId, documentId: live.document.documentId },
    )
    .catch(() => undefined);
  return true;
}

/**
 * The login account's slots for the judge (owner 2026-10-23: the same information goes to
 * every model call unless there is a sound reason), built as a generation request's are
 * but from the login's own item only: the built-in fields it can fill, one slot per
 * custom field it allows by name, the username's shape and the Text fields' shapes (ADR
 * 0010, ADR 0027). Never a value, an item name or a binding. `offers` names each custom
 * slot's field. None while the item cannot be read or may not be used. On the `passkey`
 * route, which reads no vault value (ADR 0027), the slots carry no shapes (`route`).
 * `known` gives the username's shape, from the read that hid the username in the page.
 */
export async function judgeSlots(
  rt: Runtime,
  pageOrigin: string,
  login: Pick<LoginAccount, "connectionId" | "itemId">,
  route: LoginRoute | undefined,
  known: { usernameShape: ValueShape | undefined },
): Promise<{ slots: SemanticSlot[]; offers: CustomFieldOffer[] }> {
  const none = { slots: [], offers: [] };
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  if (!snapshot?.ok) return none;
  const policy = snapshot.snapshot.settings;
  const connection = snapshot.catalog.connections.find((entry) => entry.id === login.connectionId);
  const item = connection?.items.find((entry) => entry.id === login.itemId);
  const eligibility =
    connection && item
      ? getItemEligibility(policy, snapshot.catalog, connection.id, item.id)
      : undefined;
  if (!connection || !item || !eligibility?.eligible) return none;
  const scope: GenerationScope = {
    slots: generationSlots
      .filter(({ fieldId }) =>
        offersGenerationField(
          policy,
          snapshot.catalog,
          { connectionId: connection.id, item },
          fieldId,
        ),
      )
      .map(({ slot }) => slot),
    offers: customFieldOffers([
      { connectionId: connection.id, item, allowedFieldIds: eligibility.fieldIds },
    ]),
    items: [{ connection, item }],
    settings: policy,
    catalog: snapshot.catalog,
    complete: true,
  };
  const plain = () => scope.offers.map((offer) => offer.slot);
  if (route === "passkey") return { slots: [...scope.slots, ...plain()], offers: scope.offers };
  const shape = known.usernameShape;
  const custom = await customSlots(rt, pageOrigin, scope).catch(plain);
  return {
    slots: [
      ...scope.slots.map((slot) =>
        slot.id === "username" && shape ? { ...slot, valueShape: shape } : slot,
      ),
      ...custom,
    ],
    offers: scope.offers,
  };
}
