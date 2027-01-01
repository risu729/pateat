import type { AgentAccounts } from "../../vault/managed-accounts";
import {
  type SsoRecipeDocument,
  type SsoGenerationRequest,
  type SsoCompletionRequest,
  type LoginFieldTarget,
  type LoginAccount,
  type LoginBindingTemplate,
  type LoginObservation,
  type LayoutCandidate,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginRoute,
  type LoginStep,
  type LoginTarget,
  type EntryBlockReason,
  type EntryGenerationRequest,
  type LoginEntryRecipe,
  type LoginLogoutRecipe,
  type RecipeGenerationRequest,
  type SemanticSlot,
  type SettingsResponse,
  type SettingsChangeCause,
  type SettingsSnapshot,
  type VaultConnectionMetadata,
  type VaultItemMetadata,
  type VaultCatalog,
} from "@pateat/contracts";
import type { VaultSsoSource } from "../sso-vault";
import type { CodeWaits } from "../../service/code-waits";
import type { CodeNotices } from "../code-notices";
import type { ServiceTiming } from "../../service/transport";
import { type LoginBadge } from "../badge";
import { type LoginReadiness } from "../wire";
import { type LiveUriMatcher } from "../../vault/site-candidates";
import { type LoginPauses } from "../pause";
import { type RecipeRepairs } from "../repair";
import type { PageMoney } from "../page-money";
import type { PageReach } from "../page-reach";
import type { LoginSites } from "../sites";
import type { PasskeyItem } from "../../passkeys/runtime";
import { type LoginFieldSource, type PageUsernameSource } from "../vault";
import { type LogoutService } from "../switch";
import {
  type GenerationHold,
  type GenerationOutcome,
  type EntryGenerationOutcome,
  type PageSampleOutcome,
  type RecipeRepairClaim,
  type LoginReport,
} from "./report";

export type SettingsRuntime = {
  handle(value: unknown): Promise<SettingsResponse>;
  /** Trusted background mutation; saves an automatic account choice after confirmed `authenticated`. */
  update?(
    expectedRevision: number | undefined,
    cause: SettingsChangeCause,
    mutate: (snapshot: SettingsSnapshot) => SettingsSnapshot,
    authorize?: (
      snapshot: SettingsSnapshot,
      catalog: () => Promise<VaultCatalog>,
    ) => Promise<boolean>,
  ): Promise<SettingsSnapshot>;
};

export type LoginRecipeStart = {
  path: string;
  /** Every route's and variant's first step but those of `alone`. */
  steps: LoginStep[];
  /**
   * The first steps of the variants that type a password or code and no account identifier
   * (`fillsNoIdentifier`): none is a start while its form asks for one (ADR 0049 amendment
   * of 2026-12-25).
   */
  alone?: LoginStep[];
  /**
   * The passkey buttons a login of the sign-in form may press there instead (`passkeyInstead`,
   * ADR 0036 amendment of 2026-12-25).
   */
  orPasskey?: LoginReadiness["orPasskey"];
  list?: LoginTarget[];
  /** What the later steps a login may start at when no first step shows wait for (ADR 0049). */
  later?: LoginReadiness[];
  /**
   * What the `passkey` handlers a login may start at when no first or later step shows wait
   * for (ADR 0049 amendment of 2026-12-19).
   */
  handlers?: LoginReadiness[];
};

/**
 * Cached recipes. Account bindings come from synced settings (`settings.bindings`,
 * ADR 0013); neither carries values.
 */
export interface LoginRecipes {
  /** Capture before reading; the returned synchronous check fails on any intervening source mutation. */
  fence?(recipe: LoginRecipe): Promise<(() => boolean) | undefined>;
  /**
   * The recipe for a document, or an attempt's own recipe by ID after navigation: one
   * layout of it (ADR 0060), the one named or else the newest. A recipe starts on its start
   * path and on each path in its `starts` (ADR 0060 amendment of 2026-11-18): on such a
   * path, as on the attempt's recorded `start`, the layout is its projection there
   * (`projectionOn`); none when the recipe no longer starts on `start`.
   */
  recipe(
    origin: string,
    path: string,
    recipeId?: string,
    layout?: string,
    start?: string,
  ): Promise<LoginRecipe | undefined>;
  /**
   * Whether `path` is one of the other start paths (`starts`) of the recipe by ID, where a
   * login records it as `start` (ADR 0060 amendment of 2026-11-18); `undefined` when the
   * cache or the recipe cannot be read, which starts no login.
   */
  startAlias?(origin: string, recipeId: string, path: string): Promise<boolean | undefined>;
  /**
   * Every layout of the recipe that starts on the path, for a new login to choose from
   * (ADR 0060); none when no single recipe starts there.
   */
  layouts?(origin: string, path: string): Promise<LayoutCandidate<LoginRecipe>[]>;
  /**
   * Every layout of a recipe by ID, a chooser's branches for a chooser recipe: a sign-in
   * check reads all their signed-in markers (ADR 0060), and a login the layouts it may
   * switch to, on the recorded `start` it started on (ADR 0060 amendment of 2026-11-18).
   */
  layoutsOf?(origin: string, recipeId: string, start?: string): Promise<LoginRecipe[]>;
  /**
   * Whether the recipes, read without failure, no longer hold a layout of the recipe by ID
   * that runs: the recipe or its layout was withdrawn. False when they cannot be read, so a
   * resumed login whose lookup failed stays resumable (owner, 2026-10-23). A sync running
   * or being started by a lookup ends first, for at most a few seconds.
   */
  withdrawn?(origin: string, recipeId: string, layout?: string): Promise<boolean>;
  /** Separate declarative SSO documents, never projected as native steps. */
  sso?(origin: string, path: string, recipeId?: string): Promise<SsoRecipeDocument[]>;
  ssoFence?(recipe: SsoRecipeDocument): Promise<(() => boolean) | undefined>;
  /** Where every recipe for the origin starts; a document watches for its first steps. */
  starts(origin: string): Promise<LoginRecipeStart[]>;
  /**
   * Each layout of the origin's login recipes with a later step on the path a login may
   * start at (ADR 0049, ADR 0060).
   */
  later?(origin: string, path: string): Promise<LoginRecipe[]>;
  /**
   * Each layout of the origin's login recipes with a `passkey` handler on the path a login
   * may start at (ADR 0049 amendment of 2026-12-19).
   */
  handlers?(origin: string, path: string): Promise<LoginRecipe[]>;
  /**
   * The chooser recipe (ADR 0028) whose list shows on the path, or a chooser login's own
   * recipe by ID after navigation: one layout of it, the one named or else the newest.
   */
  chooser?(
    origin: string,
    path: string,
    recipeId?: string,
    layout?: string,
    /** As for `recipe`: a chooser login's recorded other start path. */
    start?: string,
  ): Promise<LoginChooserRecipe | undefined>;
  /** Every layout of the chooser whose list shows on the path (ADR 0060). */
  choosers?(origin: string, path: string): Promise<LayoutCandidate<LoginChooserRecipe>[]>;
  /** The origin's entry recipes (ADR 0031): a start path and the link pressed there. */
  entries(origin: string): Promise<LoginEntryRecipe[]>;
  /** The origin's logout recipes (ADR 0063), for an account switch. */
  logouts?(origin: string): Promise<LoginLogoutRecipe[]>;
  /**
   * Every route recipe of the origin whatever its page kind, and each chooser branch (ADR
   * 0028), which is `sign-in`. `recipe` and `starts` leave out one generated as `confirm`
   * or `unclear` (ADR 0035): its page is never logged in to and is not sent for generation
   * again. Their signed-in markers tell the generation request whether a page shows the
   * user signed in.
   */
  routes?(origin: string): Promise<LoginRecipe[]>;
}

export const noLoginRecipes: LoginRecipes = {
  recipe: async () => undefined,
  starts: async () => [],
  entries: async () => [],
};

/** The service's recipe generation routes (ADR 0016, ADR 0018). */
export interface LoginGeneration {
  /**
   * `true` when a page may be sent, else why not; with `base` and `branch`, as the first
   * page of that chooser branch (ADR 0028). A branch is the name `recipeBranch` gives a
   * layout and chooser branch (ADR 0060).
   */
  available(
    origin: string,
    path: string,
    base?: RecipeGenerationRequest["base"],
    branch?: string,
    /** An explicit first-page retry; an in-flight request still holds the page. */
    options?: { manual?: boolean },
  ): Promise<true | GenerationHold>;
  /**
   * Sends one page: a recipe's first page, or with `base` the page after the final
   * `advance` step of that revision, which continues it. A continuation pulls recipes only,
   * so the login it belongs to is not stopped by a settings write. `sent` is called just
   * before the request leaves the device, for the local log (ADR 0019).
   */
  generate(request: RecipeGenerationRequest, sent?: () => void): Promise<GenerationOutcome>;
  /**
   * Sends a page without a login form, without slots (ADR 0031); its answer names the
   * page's sign-in entry. Claimed and held as `generate` claims a first page.
   */
  generateEntry(
    request: EntryGenerationRequest,
    sent?: () => void,
  ): Promise<EntryGenerationOutcome>;
  judgeSso?(
    recipeId: string,
    request: SsoCompletionRequest,
  ): Promise<{
    signedIn: boolean;
    recipe?: SsoRecipeDocument;
    rejected?: true;
  }>;
  generateSso?(
    request: SsoGenerationRequest,
  ): Promise<
    { outcome: "recipe"; recipe: SsoRecipeDocument } | { outcome: "refused"; reason: string }
  >;
  /**
   * Which vault field each custom slot of a recipe generated from this device names, from
   * the request that produced it (ADR 0027); nothing for a recipe it did not generate.
   */
  slotFields(recipeId: string): Promise<LoginBindingTemplate | undefined>;
  /**
   * Sends a page no recipe check explained after an effect step, so the service can
   * learn a signed-in marker or a handler (ADR 0027). `recipe` is the newer
   * revision with a handler added, already in the recipe cache. `sent` is called just
   * before the request leaves the device.
   */
  judge(
    recipeId: string,
    revision: number,
    route: LoginRoute,
    observation: LoginObservation,
    sent?: () => void,
    /**
     * The layout the login ran (ADR 0060), and for a chooser login (ADR 0028) the branch
     * whose route is judged, as `recipeBranch` names them; none for a recipe without layouts.
     */
    branch?: string,
    /**
     * The description left out a disabled field that may not be a sign-in field: the
     * service keeps the model's abstention as `partial`, so a page of the path described
     * in full is judged again (ADR 0029).
     */
    partial?: true,
    /**
     * The page of a login's stop before its item's missing password, which still shows the
     * stop step's password field: the service keeps only a `passkey` handler from it (ADR
     * 0036, owner 2026-10-13 05:39 UTC).
     */
    stop?: true,
    /**
     * The login account's slots, built as for generation (owner 2026-10-23: the same
     * information goes to every model call unless there is a sound reason); `totp` goes
     * only with a page that shows a code field.
     */
    slots?: readonly SemanticSlot[],
    /**
     * The page still shows the route's sign-in form beside another form that may ask for a
     * detail (`showsBesideForm`): the service keeps only a `detail` handler from it (ADR
     * 0061).
     */
    beside?: true,
    /**
     * A page with no sign whose route input is hidden in a closed dialog, watched or not,
     * which a kept judgement or a marker would answer wrongly, as its path shows two
     * states; never one with a code field whose words say where its code comes from
     * (`judgedCodeSource`), nor one beside the sign-in form. The service judges it
     * afresh for this login only and keeps nothing of it, within the recipe's judgements of
     * the day (ADR 0029 amendment of 2026-12-10).
     */
    rejudge?: true,
    /**
     * The document of the `sent` route's press, which submitted the address alone and keeps
     * its form hidden: the service keeps only a `challenge` and its handlers from it (ADR
     * 0029 amendment of 2026-12-24), and nothing with `rejudge` too.
     */
    addressOnly?: true,
    /**
     * A code page that opened directly, with no step of a sign-in before it (ADR 0049
     * amendment of 2026-12-25): the judge is asked another question about it, and the service
     * keeps only a `sent-code` or `totp` handler from it. With none of the flags before.
     */
    direct?: true,
  ): Promise<{
    /**
     * `retry` for a temporary refusal before any model call, which gives the page back:
     * no paired service, a rejected device, an unreachable or busy service, the service's
     * own request limit, or a request that failed before the model. `unclear` covers
     * every other answer, including permanent refusals and failed model calls. `optional`
     * is a page after the sign-in that the person may put off (ADR 0065).
     */
    verdict: "signed-in" | "rejected" | "challenge" | "optional" | "unclear" | "retry";
    /** For `retry` and `unclear`: the refusal or failure code, for the local log. */
    reason?: string;
    /** A chooser login's is the whole chooser (ADR 0028); either is the judged layout. */
    recipe?: LoginRecipe | LoginChooserRecipe;
    /**
     * With `recipe`: the secret questions the judge paired with a slot sent, by the answer
     * input, for the owner to confirm in the popup (ADR 0061).
     */
    questions?: { field: LoginFieldTarget; slot: string; shown: string }[];
    /** How long the request took, when one was sent (ADR 0019). */
    timing?: ServiceTiming;
  }>;
  /**
   * Sends a repeat login's signed-in page, which the service logs for evaluation without a
   * model call (ADR 0029, owner 2026-10-18 08:05 UTC), when this device sent none of the
   * recipe and branch in the last 30 days and a service is paired. `describe` is called
   * only then; the sample is recorded on the device before it is sent. `sending` is called
   * after that, just before the request leaves the device: a reason it answers, such as a
   * site excluded meanwhile, stops the request and leaves the record. Absent, no page is
   * sampled.
   */
  samplePage?(
    sample: { recipeId: string; revision: number; route: LoginRoute; branch?: string },
    describe: () => Promise<
      { observation: LoginObservation; slots: readonly SemanticSlot[] } | { unsent: string }
    >,
    sending?: () => Promise<string | undefined>,
  ): Promise<PageSampleOutcome>;
  /**
   * Claims a repair of a generated recipe the chosen item cannot run (ADR 0058 A, amended by
   * ADR 0041), at most once per recipe ID and missing `route` in 3 days for this service
   * and device, recorded before the request leaves. Absent, no such repair is sent.
   */
  claimRepair?(recipeId: string, route: LoginRoute): Promise<RecipeRepairClaim>;
  /**
   * Pulls the service's recipes into the cache, so a repair is never asked for a recipe
   * another device has already changed (ADR 0041).
   */
  pullRecipes?(): Promise<void>;
}

export type LoginRuntimeOptions = {
  fields: LoginFieldSource;
  /**
   * Reads the usernames compared with one page together, for a vault that is not local.
   * Without it they are read one at a time through `fields`.
   */
  usernames?: PageUsernameSource;
  /**
   * Only in a managed browser, where each read of the vault takes seconds: the settings with
   * the vault metadata of the last read, or `undefined` to read it anew (ADR 0093). A login
   * uses it only to read its page and wait there, not for the checks after a step's intent. A
   * page after the login uses it for a check that repeats one just made with a new read, and
   * the admission of a document for what it only looks up (amendment of 2026-12-30). A read
   * that began before `since` does not count.
   */
  heldSettings?: (since?: number) => Promise<SettingsResponse | undefined>;
  /** Only in a managed browser: the agent that drives it and may name an account (ADR 0093). */
  agentAccounts?: AgentAccounts;
  /**
   * Waits on the paired service for a code sent to the person (ADR 0092); without them a
   * `sent-code` handler is never run and its page is the person's.
   */
  codeWaits?: Pick<
    CodeWaits,
    | "registerCodeWait"
    | "awaitCodeWait"
    | "ackCodeWait"
    | "removeCodeWait"
    | "removeLeftoverCodeWaits"
  >;
  /**
   * Whether the pages of a tab with a login may move money, which a passkey asked again after
   * the login needs to know (ADR 0035 amendment of 2026-12-30); without it none is answered.
   */
  pageMoney?: PageMoney;
  /**
   * How the page of a tab was reached, which pressing the button of a page that only confirms the
   * person needs to know (ADR 0035 amendments of 2026-12-31 and 2027-01-01); without it such a
   * page is only filled.
   */
  pageReach?: PageReach;
  /**
   * Codes that came for a wait and were not typed, which the popup says once (ADR 0092);
   * without them they are kept in `storage.session` under `CODE_NOTICES_KEY`.
   */
  codeNotices?: CodeNotices;
  /** Local method discovery and validated mapping choice; no SSO executor is enabled by it. */
  sso?: VaultSsoSource;
  /** Secret-free service/device/settings-profile identity for document-scoped binding repair. */
  bindingScope?: (snapshot: Pick<SettingsSnapshot, "revision" | "changes">) => Promise<string>;
  /** Exact already-open provider snapshot, checked synchronously at a repair's final mutation. */
  bindingSnapshotCurrent?: (connectionId: string, snapshotId: string) => boolean;
  sites?: LoginSites;
  recipes?: LoginRecipes;
  /** Live provider URI matching; without it only static `allowedOrigins` apply. */
  uris?: LiveUriMatcher;
  /** Recipe generation for pages without a recipe; needs `uris` for the vault match. */
  generation?: LoginGeneration;
  /**
   * Which generated recipes' start pages were sent for repair through `generation`
   * (ADR 0041); without it no recipe is repaired.
   */
  repairs?: RecipeRepairs;
  /**
   * The account item's passkey facts, read once when a login starts (ADR 0027). Without
   * it the item counts as holding no passkey, so a `passkey` handler is never run, and no
   * login takes the `sent` route, which needs the search to tell the item holds none
   * (`incomplete` unset, ADR 0092 delivery 8).
   */
  passkeys?: (
    account: LoginAccount,
  ) => Promise<{ passkey: boolean; discoverable: boolean; incomplete?: true }>;
  /**
   * The items holding a discoverable, usable passkey for the origin, by the criterion of
   * `passkeys`, from one vault search per RP ID (ADR 0034). Without it no popup choice
   * keeps a page's own conditional request waiting.
   */
  passkeyItems?: (origin: string) => Promise<readonly PasskeyItem[]>;
  /**
   * An account switch's logout (ADR 0063): the stored logout recipes and the logout role.
   * Without it the popup offers no switch.
   */
  logout?: LogoutService;
  /**
   * Whether the origin's hostname was just chosen "Always for this site" and its settings
   * write is still running (ADR 0007): the login treats it as listed already.
   */
  pendingBrowserSite?: (origin: string) => boolean;
  /** A passkey request is reading, choosing or signing in this exact document. */
  passkeyActive?: (documentId: string) => boolean;
  /**
   * The owner's blocks of entry recipe revisions whose press led nowhere (ADR 0031, amended
   * 2026-11-16): whether a revision is blocked, which rejects when that cannot be read, and
   * blocking one, which resolves to whether it was stored and sends it to a paired service.
   * Without them a block holds in this worker only.
   */
  entryBlocks?: {
    blocked(recipe: { id: string; revision: number }): Promise<boolean>;
    block(recipe: { id: string; revision: number }, reason: EntryBlockReason): Promise<boolean>;
  };
  /** Receives each attempt state change, refusal and generation result. */
  report?: (report: LoginReport) => void;
  /**
   * The toolbar badge (ADR 0038): the account choice a tab waits on, a tooltip, and a
   * spin while a model request for its page is in flight, from the request's `sent` until
   * it returns; and the tab's last login and model request it read from the reports, for
   * the popup's page section; a code the tab's login waits for (ADR 0092). Without one the
   * runtime writes `chrome.action` itself and keeps nothing across worker restarts.
   */
  badge?: Pick<LoginBadge, "choice" | "note" | "spin" | "status" | "asking"> &
    Partial<Pick<LoginBadge, "paused" | "codeWait" | "formShown" | "errorPage">>;
  /**
   * The paused sites (ADR 0062); without it they are kept in `storage.session` under
   * `LOGIN_PAUSES_KEY`.
   */
  pauses?: LoginPauses;
  /**
   * Told of each origin of a login that reached signed in, on any route, so a site's
   * passkey registration right after it can be refused (ADR 0007). Never changes the login.
   */
  signedIn?: (tabId: number, origin: string) => void;
  /**
   * Told of each origin of a login just before a step that may send the site a credential, as
   * the site may start a passkey registration before the login is known to be signed in
   * (ADR 0007 amendment of 2026-12-25). Never changes the login.
   */
  credentialSent?: (tabId: number, origin: string) => void;
  /**
   * Told of a login's ID and origins each time it may be signing in: just before a step that
   * may send a credential or a sign-in link opens, as the person submits what Pateat filled,
   * as the tab returns from an identity provider, as a passkey request is answered, also
   * outside a login (an ID of its own), and once it reached signed in. The service explains
   * the site's sign-in notice with it (ADR 0095). Never changes the login.
   */
  signingIn?: (login: string, origins: readonly string[]) => void;
  /**
   * Automatic vault sync (ADR 0025). Each page announcement starts a due check and
   * holds vault replacement off while it is handled; a page that may start a login
   * first waits briefly for a running check.
   */
  vault?: {
    refreshIfStale(): void;
    enter(waitForCheck: boolean): Promise<() => void>;
    /**
     * Asked when a page with a recipe found no matching vault item: a check limited to
     * once every ten seconds. Answers true when a check applied a new snapshot within
     * ten seconds, after which the refused document is asked to announce again.
     */
    checkAfterMiss?(): Promise<boolean>;
  };
  /**
   * Wakes the worker at `when`, epoch milliseconds, to end the logins whose wait for the
   * site ran out (ADR 0022, amended 2026-11-03): a `browser.alarms` alarm whose firing calls
   * the runtime's `siteWaitDue`, which outlives a stopped worker. Undefined clears it.
   */
  siteWait?: (when: number | undefined) => Promise<void> | void;
  /**
   * Wakes a stopped worker at `when`, epoch milliseconds, once the pop-ups a press was allowed
   * end (ADR 0009 amendment of 2026-12-26); the worker clears them as it starts. Undefined
   * clears it.
   */
  windowsEnd?: (when: number | undefined) => Promise<void> | void;
  /**
   * Whether a stored login waits for the site, so the worker stays up while the waits kept
   * in memory end it (ADR 0022). A watch's deadline needs only the `siteWait` alarm.
   * Called only when `siteWait` is given.
   */
  keepAwake?: (awake: boolean) => void;
  /**
   * Keeps the worker up until `work` settles, as for a model call: a signed-in login's
   * `login.route` warning waits out its second factor's window (ADR 0066, amended
   * 2026-11-18).
   */
  keepAlive?: (work: Promise<void>) => void;
  /**
   * Told once the runtime has handled a tab's top-frame announcement, which may count
   * the site's items for the toolbar badge (ADR 0021).
   */
  announced?: (tabId: number, url: string) => void;
  /**
   * Asks for the master password of a login's item that has Bitwarden's re-prompt, on a
   * site whose settings honour it, in Pateat's chooser window (ADR 0021; owner, 2026-10-23
   * 12:46 UTC). `verified` once the vault accepted it; `unavailable` when no window may
   * open, as for a tab in the background or in incognito. Without it such an item never
   * starts a login there.
   */
  askMasterPassword?: (input: {
    tabId: number;
    origin: string;
    account: LoginAccount;
    connection: VaultConnectionMetadata;
    item: VaultItemMetadata;
    signal: AbortSignal;
  }) => Promise<"verified" | "closed" | "unavailable">;
  /** The card judgement of the tabs' pages (ADR 0035 amendment of 2026-12-25). */
  cardPage?: {
    /**
     * Told once a login of the tab is confirmed, a confirmation fill of it ended, or its page
     * is known in a tab without a login: a card verification form it shows may be filled now.
     */
    ready(tabId: number): void;
    /**
     * Whether one of `fields` in a document is a card's security code, so a confirmation
     * fill puts no password there: one its card judgement names, waited for only when the
     * input's own texts hint at a code, which it counts as when no judgement comes.
     */
    holdsCode(
      document: { tabId: number; frameId: number; documentId: string },
      fields: readonly LoginFieldTarget[],
    ): Promise<boolean>;
  };
};
