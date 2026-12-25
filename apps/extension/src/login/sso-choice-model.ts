import { newId } from "@pateat/contracts/ids";
import {
  ssoMappingKey,
  type LoginAccount,
  type LoginDocument,
  type SettingsResponse,
  type SettingsSnapshot,
} from "@pateat/contracts";
import type { SafeSsoMethod, SsoCandidate, SsoIdpChoice, SsoSourceRef } from "./sso-vault";
import type { SsoResponse } from "./sso-wire";
import { idpNames, labelBeginsOrigin, labelIsOrigin, type IdpNames } from "./sso-entry-label";

export type Saved = Extract<SettingsResponse, { ok: true }>;
/**
 * One vault item by its provider account, as synced settings name it (ADR 0023): the
 * same on every device, unlike the random per-device connection ID.
 */
export type SsoPortableAccount = {
  provider: string;
  server: string;
  userId: string;
  itemId: string;
};
type AccountRef = SsoIdpChoice["account"];
export type SsoChoiceInput = {
  /** The account is already chosen by the account chooser; methods never select an account. */
  document: LoginDocument;
  account: LoginAccount;
  /** Whether the tab is a private window, whose pausing the offer depends on. */
  incognito?: boolean;
  /**
   * The settings the coordinator chose the account and admitted the page under; a read of
   * the request's own that changes what it reads ends the request (`settings-changed`).
   */
  basis?: Saved;
  /**
   * The item's native routes. `handoff` (ADR 0085 amendment of 2026-11-28, #1847): the
   * page asks for an identifier alone, so a mapped URL-form method that finds no entry
   * there types the item's own Username and presses Continue instead of waiting. Never on
   * the popup's wire.
   */
  native: { passkey: boolean; password: boolean; handoff?: boolean };
  /**
   * Explicit choices remain per offer; they never change a site or IdP default. `sso` is
   * **Log in now**'s: only an SSO method the automatic order decides runs by itself, and
   * the explicit chooser stays open otherwise (ADR 0088 amendment of 2026-11-18).
   */
  automatic?: boolean | "sso";
  /**
   * What the page does not offer, which the automatic order leaves out (ADR 0085, amended
   * 2026-12-25): the SSO methods (`absent`) and the passkey whose button it does not show, as
   * read on the device, and the methods the service found no button for (`noEntry`). The
   * person can still choose any of them.
   */
  onPage?: {
    /** The methods whose button shows on a page that signs in; none on one not read in full. */
    seen: ReadonlySet<number>;
    absent: ReadonlySet<number>;
    /** The one method whose button may name no provider, on a page that names no method. */
    unnamed: ReadonlySet<number>;
    passkeyAbsent: boolean;
    noEntry: ReadonlySet<number>;
  };
  /**
   * Whether the request's scope reaches the IdP's origin: for `automatic: "sso"`, and for
   * an automatic hand-off (`native.handoff`), which never runs without it.
   */
  hopAllowed?: (origin: string) => Promise<boolean>;
  /** An IdP hop can use only that account's native routes; never another SSO hop. */
  asIdentityProvider?: boolean;
  /** URL-form entries come from a local observation, never from a guessed provider label. */
  entries?: { id: string; label: string }[];
  /**
   * The entries that are sign-in links beside the page's login form (ADR 0085, amended
   * 2026-12-25). One is pressed by itself only where its label signs in with the mapped IdP
   * (`signsInWithIdp`) and none of the page's other entries is one for it.
   */
  linkIds?: ReadonlySet<string>;
  /**
   * The visible labels of the page's other observed entries, never pressed, as a link or
   * an entry its inspection refused: one that names the mapped IdP keeps the label rule
   * from pressing any entry (ADR 0085, amended 2026-11-18).
   */
  otherLabels?: string[];
  entryCurrent?: (entryId: string) => Promise<boolean>;
  /** A fresh explicit HTTP destination of the entry matches this selected origin; never a label guess. */
  entryOrigin?: (entryId: string, selectedOrigin: string) => Promise<boolean>;
  /**
   * A broker page's entry (ADR 0085 amendment of 2026-11-18): an SSO layout the site's
   * recipe holds for this page names it, a flow pressed it there and reached
   * `selectedOrigin`, and a fresh inspection finds it going nowhere but the page's own
   * origin. Only with a saved mapping, and only when no entry's own destination names
   * the mapped origin.
   */
  entryLearned?: (entryId: string, selectedOrigin: string) => Promise<boolean>;
  /**
   * A broker page's first visit (ADR 0085 amendment of 2026-11-18, owner): the entry whose
   * visible label names the mapped IdP goes nowhere but the page's own origin on a fresh
   * inspection, and no flow learned it for another IdP. Asked only when neither an entry's
   * own destination nor a learned entry decides, and only for the one entry named.
   */
  entryLabeled?: (entryId: string, selectedOrigin: string) => Promise<boolean>;
  /**
   * The page is classified first (`verificationClassifies`), so an offer that finds no
   * entry for the IdP on it ends with `entry-absent` instead of waiting for the person.
   */
  classifies?: boolean;
  signal?: AbortSignal;
};
export type SsoResolvedChoice =
  /** `handoff`: the automatic order's hand-off of a URL-form method (`native.handoff`). */
  | { kind: "native"; route: "passkey" | "password"; handoff?: true }
  | { kind: "sso"; source: SsoSourceRef; selected: SsoIdpChoice; label?: string; entryId?: string };
/**
 * How a method offer ended. An offer that waited for the person and ended unanswered
 * names, in `waited`, why the automatic order left it to them (`entry-required`,
 * `mapping-required`, `method-unavailable`), so its log line says why nothing was pressed.
 */
export type SsoChoiceOutcome =
  | { ok: true; choiceId: string }
  | {
      ok: false;
      reason: string;
      waited?: string;
      /** Why the controller made the page no hand-off (`native.handoff`), as `idp-scope`. */
      handoff?: string;
    };
export type Candidate = {
  id: string;
  selected: SsoIdpChoice;
  itemLabel: string;
  connectionLabel: string;
};
export type Method = SafeSsoMethod & {
  source: SsoSourceRef;
  candidates: Candidate[];
  selectedId?: string;
  /** Why the method cannot run now; only an SSO route of it is held back. */
  reason?: string;
  field?: string;
  /** Whether the person's choices were listed, not only the saved mapping. */
  discovered?: boolean;
  /** Whether the settings hold a mapping of this method, usable here or not. */
  stored?: true;
  /**
   * The one IdP item that discovery found for a URL-form method, or for a bracket method's
   * label, used without a saved mapping (ADR 0085, amended 2026-11-18 and 2026-12-25);
   * never saved.
   */
  inferred?: true;
};
export type Offer = {
  id: string;
  input: SsoChoiceInput;
  saved: Saved;
  /** The site item's saved mappings the offer holds, as its own writes leave them. */
  mappings: string;
  /** The document's path when the offer was made; another path withdraws it. */
  path: string;
  field?: string;
  methods: Method[];
  reason?: string;
  /** Why the offer waits instead of handing off, for its log line. */
  handoff?: string;
  choosing: boolean;
  settled?: boolean;
  ready?: boolean;
  expiresAt: number;
  done: (outcome: SsoChoiceOutcome) => void;
  releaseAbort: () => void;
};

export const connectionFor = (saved: Saved, account: AccountRef) =>
  saved.catalog.connections.find((entry) => entry.id === account.connectionId);
/** The account's portable identity, while its connection is open on a known account. */
export function portable(saved: Saved, account: AccountRef): SsoPortableAccount | undefined {
  const connection = connectionFor(saved, account);
  return connection?.snapshotId && connection.userId
    ? {
        provider: connection.provider,
        server: connection.server,
        userId: connection.userId,
        itemId: account.itemId,
      }
    : undefined;
}
/** A comparable key of the account's portable identity. */
export function identity(saved: Saved, account: AccountRef): string | undefined {
  const value = portable(saved, account);
  return value
    ? JSON.stringify([value.provider, value.server, value.userId, value.itemId.toLowerCase()])
    : undefined;
}
/** The first open connection that holds a portable account's item, resolved at use. */
export function resolveAccount(saved: Saved, account: SsoPortableAccount): AccountRef | undefined {
  for (const connection of saved.catalog.connections) {
    if (
      connection.provider !== account.provider ||
      connection.server !== account.server ||
      connection.userId !== account.userId ||
      !connection.snapshotId
    )
      continue;
    const item = connection.items.find(
      (entry) => entry.id.toLowerCase() === account.itemId.toLowerCase(),
    );
    if (item) return { connectionId: connection.id, itemId: item.id };
  }
  return undefined;
}
/** Why the site's own account or origin cannot be its IdP; undefined when it can be. */
export function hopRefusal(offer: Offer, choice: SsoIdpChoice): string | undefined {
  const site = identity(offer.saved, offer.input.account);
  const idp = identity(offer.saved, choice.account);
  if (!site || !idp) return "vault-unavailable";
  return choice.origin === offer.input.account.origin || site === idp ? "unsafe-hop" : undefined;
}
export function candidate(saved: Saved, selected: SsoIdpChoice): Candidate {
  const connection = connectionFor(saved, selected.account);
  const label = connection?.label ?? "-";
  return {
    id: newId(),
    selected,
    itemLabel:
      connection?.items.find((item) => item.id === selected.account.itemId)?.label ?? label,
    connectionLabel: label,
  };
}
/** Discovered candidates, never the site's own account or origin. */
export function candidates(offer: Offer, found: SsoCandidate[]): Candidate[] {
  const site = identity(offer.saved, offer.input.account);
  return found.flatMap((entry) =>
    entry.origins
      .filter(
        (origin) =>
          origin !== offer.input.account.origin && identity(offer.saved, entry.account) !== site,
      )
      .map((origin) => candidate(offer.saved, { account: entry.account, origin })),
  );
}
type ShownOffer = NonNullable<Extract<SsoResponse, { ok: true }>["offer"]>;
/** What the popup sees: opaque candidate IDs and labels, no item ID or source reference. */
export function shown(offer: Offer): ShownOffer {
  const connection = connectionFor(offer.saved, offer.input.account);
  const { handoff: _handoff, ...native } = offer.input.native;
  return {
    id: offer.id,
    origin: offer.input.account.origin,
    accountLabel:
      connection?.items.find((item) => item.id === offer.input.account.itemId)?.label ??
      connection?.label ??
      "-",
    ...native,
    methods: offer.methods.map(
      ({ source: _source, discovered: _discovered, stored, candidates: list, ...method }) => ({
        ...method,
        candidates: list.map(({ selected, ...entry }) => ({ ...entry, origin: selected.origin })),
        ...(stored ? { mapped: true as const } : {}),
      }),
    ),
    entries: offer.input.entries ?? [],
    ...(offer.input.document.frameId === 0 ? {} : { frame: true as const }),
    ...(offer.reason ? { reason: offer.reason } : {}),
    ...(offer.field ? { field: offer.field } : {}),
    ...(offer.settled ? { blocked: true as const } : {}),
  };
}
/**
 * What discovery found that names a method's account by itself. For a URL form, every
 * item found holds the method's origin and has the site item's username (owner,
 * 2026-11-18 14:14 UTC, ADR 0085). For the bracket form, every one has the username in
 * the brackets' value, and only an origin that the whole label names counts, as
 * `[GitHub] …` names `https://github.com` (owner, 2026-12-25 03:53 UTC, #2052). An account
 * with another origin counts for none: it may sign in there, as Microsoft's does at
 * `login.live.com`. And only where the automatic order runs on a page that signs in and
 * shows the method's button, so no other page starts it or is sent to the service for it.
 * Where nothing on such a page names the method (`unnamed`), its username and label must
 * leave one item (`oneItem`).
 */
export function named({ input, saved }: Offer, method: Method) {
  if (method.form === "url") return method.candidates;
  const { label, candidates: all } = method;
  if (!label || input.automatic !== true) return [];
  if (input.onPage?.unnamed.has(method.method.number)) return oneItem(saved, label, all);
  if (!input.onPage?.seen.has(method.method.number)) return [];
  const fits = all.filter(({ selected }) =>
    labelIsOrigin(label, selected.origin, input.document.origin),
  );
  const accounts = new Set(fits.map(({ selected }) => identity(saved, selected.account)));
  return all.filter(({ selected }) => accounts.has(identity(saved, selected.account)));
}
/**
 * The account and origin of the one item a bracket method's username leaves (owner,
 * 2026-12-25 09:10 UTC, ADR 0085, #2351): of the items that hold it, the only one with an
 * origin whose registrable label the method's label begins, as `Microsoft` does of
 * `login.microsoftonline.com`; where the label begins none, the only item, at its one
 * origin. The origin only says where the button may lead: a page of any other one is filled
 * nothing.
 */
function oneItem(saved: Saved, label: string, all: readonly Candidate[]) {
  const begun = all.filter(({ selected }) => labelBeginsOrigin(label, selected.origin));
  if (begun.length) return itemsOf(saved, begun) === 1 ? begun : [];
  return all.length === 1 ? [...all] : [];
}
/** How many saved items the candidates are of. */
const itemsOf = (saved: Saved, all: readonly Candidate[]) =>
  new Set(all.map(({ selected }) => identity(saved, selected.account))).size;
/**
 * Why a method whose button may name no provider has no account to look for the button with:
 * the reason its search or its saved mapping gave, `invalid` for the one account found, or
 * how many items with its username and a usable origin were found when they did not leave
 * one (`items-2`).
 */
export function accountMiss(offer: Offer, method: Method): string {
  if (method.reason && method.reason !== "mapping-required") return method.reason;
  return named(offer, method).length === 1
    ? "invalid"
    : `items-${itemsOf(offer.saved, method.candidates)}`;
}
/** What names a method's mapped IdP, `selected`, on the offer's page (`idpNames`). */
export function mappedIdpNames(offer: Offer, selected: SsoIdpChoice): IdpNames {
  const item = connectionFor(offer.saved, selected.account)?.items.find(
    (entry) => entry.id === selected.account.itemId,
  );
  return idpNames({
    origin: selected.origin,
    pageOrigin: offer.input.document.origin,
    itemName: item?.label,
    uris: item?.allowedOrigins ?? [],
  });
}
/** The saved mappings of the site item `site`, in a stable form to compare. */
export function siteMappings(
  settings: SettingsSnapshot["settings"],
  site: SsoPortableAccount | undefined,
) {
  if (!site) return "";
  const own = ssoMappingKey({ ...site, method: 0 });
  return JSON.stringify(
    (settings.ssoMappings ?? [])
      .filter((entry) => ssoMappingKey({ ...entry, method: 0 }) === own)
      .toSorted((left, right) => left.method - right.method),
  );
}
