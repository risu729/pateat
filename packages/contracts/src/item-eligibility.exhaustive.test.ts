import { describe, expect, it } from "vitest";
import {
  createDefaultSettings,
  getItemEligibility,
  isFieldExcluded,
  type AccountPolicy,
  type CustomFieldReview,
  type ExcludedField,
  type ItemPolicy,
  type LocalSettings,
  type VaultCatalog,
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
const flags = [false, true];
const evidence = (digit: string) => `bitwarden-v1:sha256:${digit.repeat(64)}`;

// The item's fields: two built in, two custom ones of one name and one of another.
const fieldIds = ["login.username", "login.password", custom(0), custom(1), custom(2)];
const fields = fieldIds.map((id, index) => ({
  id,
  label: id,
  name: ([null, null, "PIN", "PIN", "Branch"] as const)[index]!,
  kind: "text" as const,
}));

/** Each kind of exclusion, with the field it names in the item above, if it still names one. */
const references: { value: ExcludedField; names?: string; lost?: true }[] = [
  { value: "login.password", names: "login.password" },
  // A built-in field the item lacks excludes nothing and blocks nothing.
  { value: "login.totp" },
  { value: { custom: "PIN", position: 2, count: 2 }, names: custom(1) },
  { value: { custom: "Branch" }, names: custom(2) },
  // The count changed, the name is ambiguous without a position, or the name is gone.
  { value: { custom: "PIN", position: 1, count: 1 }, lost: true },
  { value: { custom: "PIN" }, lost: true },
  { value: { custom: "Gone", position: 1, count: 1 }, lost: true },
];
type Exclusions = typeof references;
const allFields: Exclusions = [
  ...["login.username", "login.password"].map((id) => ({ value: id, names: id })),
  { value: { custom: "PIN", position: 1, count: 2 }, names: custom(0) },
  { value: { custom: "PIN", position: 2, count: 2 }, names: custom(1) },
  { value: { custom: "Branch", position: 1, count: 1 }, names: custom(2) },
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

type Live = {
  pending: boolean;
  connection: (typeof connections)[number];
  otherServer: (typeof otherServers)[number];
  item: boolean;
};
type Case = Live & {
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
const cases: Case[] = [
  ...accountPolicies.flatMap((policy) =>
    itemPolicies.flatMap((itemPolicy) =>
      reviews.flatMap((review) =>
        flags.map((own) => ({ ...settled, policy, itemPolicy, review, evidence: own })),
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
  return {
    ...defaults,
    accountPolicies: [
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
      ...(o.review ? [reviewEntry(account.server, o.review.matches, reviewedAt[o.review.at])] : []),
      ...(o.otherServer === "review" ? [reviewEntry(elsewhere.server, true, reviewedAt.same)] : []),
    ],
  };
}

const catalogOf = (o: Case): VaultCatalog => ({
  ...(o.pending ? { settingsSyncPending: true as const } : {}),
  connections:
    o.connection === "missing"
      ? []
      : [
          {
            id: "vault",
            label: "Vault",
            provider: account.provider,
            server: account.server,
            ...(o.connection === "named"
              ? { userId: account.userId }
              : { lockedUserId: account.userId }),
            snapshotId,
            groups: [{ id: "folder-1", label: "Banking", kind: "folder" }],
            items: o.item
              ? [
                  {
                    id: "item-1",
                    label: "Example Bank",
                    allowedOrigins: ["https://bank.example"],
                    groupIds: ["folder-1"],
                    ...(o.evidence
                      ? { evidence: evidence("a"), revisionDate: reviewedAt.same }
                      : {}),
                    fields,
                  },
                ]
              : [],
          },
        ],
});

/** Why ADR 0023 lets the device use nothing of the item, or undefined when it may use it. */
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
  const exclusions = o.itemPolicy?.exclusions ?? [];
  const guarded =
    o.review !== undefined || exclusions.some((entry) => typeof entry.value !== "string");
  if (
    guarded &&
    !(o.review?.matches && o.evidence && !exclusions.some((entry) => entry.lost === true))
  )
    return "review-required";
  return exclusions === allFields ? "fields-excluded" : undefined;
}

const results = cases.map((o) => {
  const settings = settingsOf(o);
  const catalog = catalogOf(o);
  return { o, settings, catalog, result: getItemEligibility(settings, catalog, "vault", "item-1") };
});
type Result = (typeof results)[number];
const broken = (rule: (entry: Result) => boolean) =>
  results
    .filter((entry) => !rule(entry))
    .slice(0, 5)
    .map(({ o, result }) => ({ o, result }));

describe("the vault items a device may use, over every synced policy (ADR 0023)", () => {
  it("walks every case, both ways", () => {
    expect(results.length).toBeGreaterThan(15_000);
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

  it("calls a field of a usable item excluded exactly when it is not given", () => {
    expect(
      broken(({ settings, catalog, result }) => {
        if (!result.eligible) return true;
        return fieldIds.every(
          (id) =>
            isFieldExcluded(settings, catalog, "vault", "item-1", id) !==
            result.fieldIds.includes(id),
        );
      }),
    ).toEqual([]);
  });
});
