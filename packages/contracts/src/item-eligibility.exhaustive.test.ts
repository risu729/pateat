import { describe, expect, it } from "vitest";
import {
  createDefaultSettings,
  customFieldReviewState,
  getItemEligibility,
  isFieldExcluded,
  type AccountPolicy,
  type CustomFieldReview,
  type ExcludedField,
  type ItemPolicy,
  type LocalSettings,
  type VaultCatalog,
  type VaultItemMetadata,
} from "./settings";

// Which vault item a device may use, and which of its fields, over every combination of the
// synced policy and the live vault, checked against ADR 0023. The rules are written here from
// the ADR; the table tests in vault-policy.test.ts check single cases. Synthetic data only.

const snapshotId = "11111111-1111-4111-8111-111111111111";
const custom = (index: number) => `custom.${snapshotId}.${index}`;
const account = {
  provider: "bitwarden",
  server: "https://vault.example",
  userId: "00000000-0000-4000-8000-000000000001",
};
const elsewhere = { ...account, server: "cloud-us" };
// Accounts that share all but one part of the key with it.
const strangers = [
  { ...account, userId: "00000000-0000-4000-8000-000000000002" },
  { ...account, provider: "other" },
];
const flags = [false, true];
const evidence = (digit: string) => `bitwarden-v1:sha256:${digit.repeat(64)}`;

// The item's fields: two built in, two custom ones of one name listed out of their vault
// order, an unnamed one and one of another name.
const fields = (
  [
    ["login.username", null],
    ["login.password", null],
    [custom(10), "PIN"],
    [custom(2), "PIN"],
    [custom(3), null],
    [custom(4), "Branch"],
  ] as const
).map(([id, name]) => ({ id, label: id, name, kind: "text" as const }));
const fieldIds: string[] = fields.map((field) => field.id);

/** Each kind of exclusion, with the field it names in the item above, if it still names one. */
const references: { value: ExcludedField; names?: string; lost?: true }[] = [
  { value: "login.password", names: "login.password" },
  // A built-in field the item lacks excludes nothing and blocks nothing.
  { value: "login.totp" },
  { value: { custom: "PIN", position: 2, count: 2 }, names: custom(10) },
  { value: { custom: null, position: 1, count: 1 }, names: custom(3) },
  { value: { custom: "Branch" }, names: custom(4) },
  // The count changed, the name is ambiguous without a position, or the name is gone.
  { value: { custom: "PIN", position: 1, count: 1 }, lost: true },
  { value: { custom: "PIN" }, lost: true },
  { value: { custom: "Gone", position: 1, count: 1 }, lost: true },
];
type Exclusions = typeof references;
const allFields: Exclusions = [
  ...["login.username", "login.password"].map((id) => ({ value: id, names: id })),
  { value: { custom: "PIN", position: 1, count: 2 }, names: custom(2) },
  { value: { custom: "PIN", position: 2, count: 2 }, names: custom(10) },
  { value: { custom: null }, names: custom(3) },
  { value: { custom: "Branch", position: 1, count: 1 }, names: custom(4) },
];
const everyExclusions: Exclusions[] = [
  [],
  ...references.map((one) => [one]),
  ...references.flatMap((one, index) => references.slice(index + 1).map((two) => [one, two])),
  allFields,
];

// What the item's entries say. No entry, or one with every selection, exclusion and set of
// field exclusions; no review record, or one whose evidence matches the item's or not, made
// before, at or after the item's revision; an item with and without evidence of its own.
const itemPolicies = [
  undefined,
  ...flags.flatMap((selected) =>
    flags.flatMap((excluded) =>
      everyExclusions.map((exclusions) => ({ selected, excluded, exclusions })),
    ),
  ),
];
const reviews = [
  undefined,
  ...flags.flatMap((matches) =>
    (["older", "same", "newer"] as const).map((at) => ({ matches, at })),
  ),
];
const reviewedAt = {
  older: "2026-10-11T07:10:03.1234566Z",
  same: "2026-10-11T07:10:03.1234567Z",
  newer: "2026-10-11T07:10:03.1234568Z",
};

// What the account's entries say, and where the connection stands.
const selections = [
  { mode: "all" },
  { mode: "selected", groups: [] },
  { mode: "selected", groups: [{ id: "folder-1", name: "Banking" }] },
  { mode: "selected", groups: [{ id: "folder-2", name: "Shops" }] },
] satisfies AccountPolicy["selection"][];
const accountPolicies = [
  undefined,
  ...flags.flatMap((enabled) => selections.map((selection) => ({ enabled, selection }))),
];
const connections = ["named", "unnamed", "missing"] as const;
const otherServers = ["none", "account", "item", "review"] as const;
/** What the entries of other items and accounts say, listed first: they must change nothing. */
const others = ["none", "allow", "refuse"] as const;

type Live = {
  pending: boolean;
  connection: (typeof connections)[number];
  otherServer: (typeof otherServers)[number];
  item: boolean;
};
type Case = Live & {
  others: (typeof others)[number];
  policy: (typeof accountPolicies)[number];
  itemPolicy: (typeof itemPolicies)[number];
  review: (typeof reviews)[number];
  evidence: boolean;
};

const settled: Live = { pending: false, connection: "named", otherServer: "none", item: true };
const everyLive: Live[] = flags.flatMap((pending) =>
  connections.flatMap((connection) =>
    otherServers.flatMap((otherServer) =>
      flags.map((item) => ({ pending, connection, otherServer, item })),
    ),
  ),
);
// Every item entry meets every account policy on a settled device; every other standing of the
// device meets every account policy with an item's entry of each kind.
const own: Omit<Case, "others">[] = [
  ...accountPolicies.flatMap((policy) =>
    itemPolicies.flatMap((itemPolicy) =>
      reviews.flatMap((review) =>
        flags.map((known) => ({ ...settled, policy, itemPolicy, review, evidence: known })),
      ),
    ),
  ),
  ...everyLive.flatMap((live) =>
    accountPolicies.flatMap((policy) =>
      [
        undefined,
        ...flags.map((excluded) => ({ selected: true, excluded, exclusions: allFields })),
      ].flatMap((itemPolicy) =>
        [undefined, { matches: true, at: "same" as const }].map((review) => ({
          ...live,
          policy,
          itemPolicy,
          review,
          evidence: true,
        })),
      ),
    ),
  ),
];

const cases: Case[] = others.flatMap((other) => own.map((o) => ({ ...o, others: other })));

const defaults = createDefaultSettings({ connections: [] });
function settingsOf(o: Case): LocalSettings {
  const itemEntry = (server: string, excludedFields: ExcludedField[]): ItemPolicy => ({
    ...account,
    server,
    itemId: "item-1",
    itemName: "Example Bank",
    selected: o.itemPolicy?.selected ?? false,
    excluded: o.itemPolicy?.excluded ?? false,
    excludedFields,
  });
  const reviewEntry = (server: string, matches: boolean, at: string): CustomFieldReview => ({
    ...account,
    server,
    itemId: "item-1",
    evidence: evidence(matches ? "a" : "b"),
    revisionDate: at,
  });
  const allow = o.others === "allow";
  const nearby = o.others === "none" ? [] : strangers;
  // Another item of this account, and this item's ID in another account.
  const nearbyItems =
    o.others === "none"
      ? []
      : [
          { ...account, itemId: "item-0" },
          ...strangers.map((stranger) => ({ ...stranger, itemId: "item-1" })),
        ];
  return {
    ...defaults,
    accountPolicies: [
      ...nearby.map((stranger) => ({
        ...stranger,
        accountName: "Other",
        enabled: allow,
        selection: allow ? { mode: "all" as const } : { mode: "selected" as const, groups: [] },
      })),
      ...(o.policy ? [{ ...account, accountName: "Vault", ...o.policy }] : []),
      ...(o.otherServer === "account"
        ? [
            {
              ...elsewhere,
              accountName: "Vault",
              enabled: true,
              selection: { mode: "all" as const },
            },
          ]
        : []),
    ],
    itemPolicies: [
      ...nearbyItems.map((key) => ({
        ...key,
        itemName: "Other",
        selected: allow,
        excluded: !allow,
        excludedFields: allow ? [] : fieldIds.slice(0, 2),
      })),
      ...(o.itemPolicy
        ? [
            itemEntry(
              account.server,
              o.itemPolicy.exclusions.map((entry) => entry.value),
            ),
          ]
        : []),
      ...(o.otherServer === "item" ? [itemEntry(elsewhere.server, [])] : []),
    ],
    customFieldReviews: [
      ...nearbyItems.map((key) => ({
        ...key,
        evidence: evidence(allow ? "a" : "b"),
        revisionDate: reviewedAt.same,
      })),
      ...(o.review ? [reviewEntry(account.server, o.review.matches, reviewedAt[o.review.at])] : []),
      ...(o.otherServer === "review" ? [reviewEntry(elsewhere.server, true, reviewedAt.same)] : []),
    ],
  };
}

function catalogOf(o: Case): VaultCatalog {
  const vault = (id: string, key: Partial<typeof account>, items: VaultItemMetadata[]) => ({
    id,
    label: id,
    provider: account.provider,
    server: account.server,
    ...key,
    snapshotId,
    groups: [{ id: "folder-1", label: "Banking", kind: "folder" as const }],
    items,
  });
  const entry = (id: string): VaultItemMetadata => ({
    id,
    label: id,
    allowedOrigins: ["https://bank.example"],
    groupIds: ["folder-1"],
    ...(o.evidence ? { evidence: evidence("a"), revisionDate: reviewedAt.same } : {}),
    fields,
  });
  // Another item, and another account's vault with the same item ID, come first.
  const other = o.others === "none" ? [] : [{ ...entry("item-0"), fields: fields.slice(0, 1) }];
  const named =
    o.connection === "named" ? { userId: account.userId } : { lockedUserId: account.userId };
  return {
    ...(o.pending ? { settingsSyncPending: true as const } : {}),
    connections: [
      ...(o.others === "none"
        ? []
        : [vault("other", strangers[0]!, [{ ...entry("item-1"), fields: fields.slice(0, 1) }])]),
      ...(o.connection === "missing"
        ? []
        : [vault("vault", named, [...other, ...(o.item ? [entry("item-1")] : [])])]),
    ],
  };
}

/** Where the item stands on the review of its custom fields (ADR 0023). */
function reviewOf(o: Case): ReturnType<typeof customFieldReviewState> {
  const exclusions = o.itemPolicy?.exclusions ?? [];
  if (!o.review && exclusions.every((entry) => typeof entry.value === "string")) return "none";
  if (o.review?.matches && o.evidence)
    return exclusions.some((entry) => entry.lost) ? "review-required" : "reviewed";
  // Only a device whose copy is strictly older than the record waits for a vault sync.
  return o.evidence && o.review?.at === "newer" ? "vault-stale" : "review-required";
}

/**
 * Why ADR 0023 lets the device use nothing of the item, or undefined when it may use it. The
 * ADR gives the reasons, not which is told when several hold; that order is the one kept here.
 */
function refusal(o: Case): string | undefined {
  if (o.pending) return "vault-unavailable";
  if (o.connection === "missing") return "connection-missing";
  if (o.connection === "unnamed") return "vault-unavailable";
  if (o.otherServer !== "none") return "account-ambiguous";
  if (!o.policy?.enabled) return "connection-disabled";
  if (!o.item) return "item-missing";
  if (o.itemPolicy?.excluded) return "item-excluded";
  const inGroup =
    o.policy.selection.mode === "selected" &&
    o.policy.selection.groups.some((group) => group.id === "folder-1");
  if (o.policy.selection.mode === "selected" && !inGroup && !o.itemPolicy?.selected)
    return "item-not-selected";
  if (!["none", "reviewed"].includes(reviewOf(o))) return "review-required";
  const { exclusions } = o.itemPolicy ?? {};
  return exclusions === allFields ? "fields-excluded" : undefined;
}

const results = cases.map((o) => {
  const settings = settingsOf(o);
  const catalog = catalogOf(o);
  return { o, settings, catalog, result: getItemEligibility(settings, catalog, "vault", "item-1") };
});
type Result = (typeof results)[number];
const broken = (rule: (entry: Result) => boolean, these = results) =>
  these
    .filter((entry) => !rule(entry))
    .slice(0, 5)
    .map(({ o, result }) => ({ o, result }));

describe("the vault items a device may use, over every synced policy (ADR 0023)", () => {
  it("walks every case, both ways", () => {
    expect(results.length).toBeGreaterThan(50_000);
    const reasons = new Set(
      results.map(({ result }) => (result.eligible ? "eligible" : result.reason)),
    );
    expect([...reasons].toSorted()).toEqual([
      "account-ambiguous",
      "connection-disabled",
      "connection-missing",
      "eligible",
      "fields-excluded",
      "item-excluded",
      "item-missing",
      "item-not-selected",
      "review-required",
      "vault-unavailable",
    ]);
  });

  it("uses an item exactly when the policy allows it, and says why not", () => {
    expect(
      broken(({ o, result }) => (result.eligible ? undefined : result.reason) === refusal(o)),
    ).toEqual([]);
  });

  it("tells a vault that needs a sync from an item that needs a review", () => {
    expect(
      broken(
        ({ o, settings, catalog }) => {
          const item = catalog.connections
            .find((entry) => entry.id === "vault")
            ?.items.find((entry) => entry.id === "item-1");
          return !item || customFieldReviewState(settings, account, item) === reviewOf(o);
        },
        // It is given nothing of the account's policy, so one of them is enough.
        results.filter(({ o }) => o.policy === undefined),
      ),
    ).toEqual([]);
  });

  it("gives every field but the excluded ones", () => {
    expect(
      broken(({ o, result }) => {
        if (!result.eligible) return true;
        const named = new Set(o.itemPolicy?.exclusions.map((entry) => entry.names));
        const allowed = fieldIds.filter((id) => !named.has(id));
        return (
          result.fieldIds.length === allowed.length &&
          result.fieldIds.every((id, index) => id === allowed[index])
        );
      }),
    ).toEqual([]);
  });

  it("tells which fields the exclusions name, whether or not the item may be used", () => {
    expect(
      broken(
        ({ o, settings, catalog }) => {
          // Without its account or the item, nothing is known to be excluded.
          const known = o.connection === "named" && o.otherServer === "none" && o.item;
          const named = new Set(known ? o.itemPolicy?.exclusions.map((entry) => entry.names) : []);
          return fieldIds.every(
            (id) => isFieldExcluded(settings, catalog, "vault", "item-1", id) === named.has(id),
          );
        },
        // A review says nothing of which fields are excluded, so items without one are enough.
        results.filter(({ o }) => !o.review && o.evidence),
      ),
    ).toEqual([]);
  });
});
