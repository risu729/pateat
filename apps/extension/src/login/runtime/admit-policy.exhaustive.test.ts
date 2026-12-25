import {
  attemptMetadataSchema,
  loginAttemptStateSchema,
  loginOutcomeSchema,
  parseAttemptMetadata,
  type LoginAttemptMetadata,
  type LoginOutcome,
} from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { heldByOtherFrame, leftSite, repeatsAnnouncement, startsTimeAgain } from "./admit-policy";

// Four decisions of a page's admission that read only facts, over every combination of them:
// whether a login ran on a site the tab left (ADR 0022), whether the tab's login in another
// frame keeps a document from its own (ADR 0017, 0022, 0086), whether an announcement repeats
// an earlier one (ADR 0017, 0022, 0026, 0027, 0062, 0078), and whether a document's time for
// its next login starts again (ADR 0019). The states, outcomes and watches of a login come
// from its record's schema, so a new one is walked by itself. What is left out is named where
// its cases are built.

const flags = [false, true];

/** Every combination of the values listed for each key, so a new fact must be listed too. */
function combinations<T extends object>(values: { [K in keyof T]-?: readonly T[K][] }): T[] {
  let made: Partial<T>[] = [{}];
  for (const key of Object.keys(values) as (keyof T)[])
    made = made.flatMap((facts) => values[key].map((value) => ({ ...facts, [key]: value })));
  return made as T[];
}

/** The first five of `these` that break `rule`, for a readable failure. */
const broken = <T>(these: readonly T[], rule: (c: T) => boolean) =>
  these.filter((c) => !rule(c)).slice(0, 5);

/** A reason for or against something: what it says, and the cases where it holds. */
type Reason<T> = readonly [says: string, holds: (c: T) => boolean];
/** The reasons that never decide a case alone, which the walk could not tell from no rule. */
const idle = <T>(these: readonly T[], reasons: readonly Reason<T>[]) => {
  const deciding = new Set(
    these.flatMap((c) => {
      const holding = reasons.filter(([, holds]) => holds(c));
      return holding.length === 1 ? holding : [];
    }),
  );
  return reasons.filter((reason) => !deciding.has(reason)).map(([says]) => says);
};

/** A record the schema takes in any state, before what a case sets. */
const recordOf = (origin: string, frameId: number) => ({
  version: 1,
  id: "attempt",
  recipeId: "recipe",
  recipeRevision: 1,
  policyRevision: 1,
  account: { origin, connectionId: "connection", itemId: "item" },
  route: "password",
  variant: 0,
  facts: { password: true, totp: false, passkey: false, discoverablePasskey: false },
  handlers: [],
  document: { origin, tabId: 1, frameId, documentId: "current" },
  state: "ready",
  stepIndex: 0,
  stepCount: 1,
  submissions: 0,
  maxSubmissions: 1,
  retries: 0,
  maxRetries: 2,
  // The states of a step in flight need its operation.
  operationId: "operation",
  operationKind: "click",
  operationEffect: "submit",
  usedOperationIds: ["operation"],
  timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
});

// Two origins of one site, and one of another.
const origins = ["https://www.bank.example", "https://login.bank.example", "https://shop.example"];
const frameIds = [0, 1, 2];
/**
 * Every login a tab may hold, with the origin of the page it belongs to (ADR 0022): its own
 * for one in the tab's page, and the page around it for one in a frame, whose form may be of
 * any origin. A record that does not name that page belongs to no known one.
 */
const logins = frameIds.flatMap((frameId) =>
  origins.flatMap((origin) =>
    (frameId === 0 ? [origin] : [undefined, ...origins]).map((page) => ({
      page,
      record: parseAttemptMetadata({
        ...recordOf(origin, frameId),
        ...(frameId !== 0 && page ? { pageOrigin: page } : {}),
      }),
    })),
  ),
);

describe("whether a login ran on a site the tab left", () => {
  const cases = logins.flatMap(({ page, record }) =>
    origins.map((shown) => ({ page, record, shown, left: leftSite(record, shown) })),
  );

  it("walks every case", () => {
    expect(cases).toHaveLength((3 + 2 * 3 * 4) * 3);
  });

  it("left the page of every login that belongs to another origin's (ADR 0022)", () => {
    expect(
      broken(cases, ({ page, shown, left }) => left || page === undefined || page === shown),
    ).toEqual([]);
  });

  it("never left the page the login belongs to, whatever the origin of its frame", () => {
    expect(broken(cases, ({ page, shown, left }) => !left || page !== shown)).toEqual([]);
  });

  it("never says so of a frame's login whose page is not recorded", () => {
    expect(broken(cases, ({ page, left }) => !left || page !== undefined)).toEqual([]);
  });
});

describe("whether the tab's login in another frame keeps a document from its own", () => {
  type Page = Parameters<typeof heldByOtherFrame>[1];
  const pages = combinations<Page>({
    frameId: frameIds,
    siteOrigin: origins,
    newPage: flags,
    frameMoved: flags,
  });
  const cases = [undefined, ...logins].flatMap((login) =>
    pages.map((page) => ({ login, page, held: heldByOtherFrame(login?.record, page) })),
  );
  type Case = (typeof cases)[number];

  const never: Reason<Case>[] = [
    ["while the tab has no login", ({ login }) => login === undefined],
    [
      "in the frame the login runs in",
      ({ login, page }) => login?.record.document.frameId === page.frameId,
    ],
    [
      "by a login of a site the tab left (ADR 0022)",
      ({ login, page }) => login?.page !== undefined && login.page !== page.siteOrigin,
    ],
    ["when the document is the tab's new page (ADR 0017)", ({ page }) => page.newPage],
    [
      "when the page is read for the result of a frame that went away (ADR 0086)",
      ({ page }) => page.frameMoved,
    ],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(cases).toHaveLength((1 + logins.length) * 3 * 3 * 2 * 2);
    expect(idle(cases, never)).toEqual([]);
  });

  it.each(never)("never holds a document %s", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || !c.held)).toEqual([]);
  });

  it("holds every other one, as a tab runs one login at a time (ADR 0017)", () => {
    expect(broken(cases, (c) => c.held || never.some(([, holds]) => holds(c)))).toEqual([]);
  });
});

describe("whether an announcement repeats an earlier one", () => {
  type Announcement = Omit<Parameters<typeof repeatsAnnouncement>[0], "documentId">;
  type Login = Pick<LoginAttemptMetadata, "state" | "outcome" | "watch">;
  type Watch = NonNullable<Login["watch"]>;

  const { watch } = attemptMetadataSchema.pipe[0].entries;
  const { pages } = watch.wrapped.entries;
  const watches = combinations<Watch>({
    since: [0],
    /** The watch began in this document or in an earlier one. */
    documentId: ["current", "earlier"],
    pages: [0, 1, 2, 3].filter((judged) => v.is(pages, judged)),
    path: [undefined, "/login"],
    code: [undefined, "0123456789abcdef"],
    last: [undefined, true],
  });
  /** Whether the schema takes a login of this kind, whether or not its result settled. */
  const allowed = (login: Login) =>
    [undefined, true].some((settled) =>
      v.is(attemptMetadataSchema, {
        ...recordOf(origins[0]!, 0),
        ...login,
        ...(settled ? { settled } : {}),
      }),
    );
  const carried = loginAttemptStateSchema.options.flatMap((state) =>
    [undefined, ...loginOutcomeSchema.options]
      // A login that signed in says so in both, and any other in neither.
      .filter((outcome) => (outcome === "authenticated") === (state === "authenticated"))
      .flatMap((outcome): Login[] => {
        const login = { state, ...(outcome ? { outcome } : {}) };
        return [
          ...(allowed(login) ? [login] : []),
          ...(allowed({ ...login, watch: watches[0] })
            ? watches.map((each) => ({ ...login, watch: each }))
            : []),
        ];
      }),
  );
  const announcements = combinations<Announcement>({
    top: flags,
    otherToken: flags,
    refreshingSso: flags,
    switchedInPlace: flags,
    showsStart: flags,
  });
  const all = [undefined, ...carried].flatMap((login) =>
    announcements.map((page) => ({
      login,
      ...page,
      repeats: repeatsAnnouncement({ ...page, documentId: "current" }, login),
    })),
  );
  type Case = (typeof all)[number];

  /**
   * How a login that ended with each outcome ended. Only one with a result, or whose tab left
   * the site, is over for its page (ADR 0022, 0062); a stopped one stays with it.
   */
  const ending: Record<LoginOutcome, "finished" | "switched" | "stopped"> = {
    authenticated: "finished",
    "wrong-account": "finished",
    "left-origin": "finished",
    interrupted: "finished",
    "account-switched": "switched",
    challenge: "stopped",
    "unknown-submit": "stopped",
    // Only old records name it (ADR 0029 amendment of 2026-12-25).
    "credential-rejected": "stopped",
    "structural-mismatch": "stopped",
    timeout: "stopped",
    "retry-limit": "stopped",
    "submission-limit": "stopped",
    "policy-changed": "stopped",
    cancelled: "stopped",
    "value-mismatch": "stopped",
    "fill-rejected": "stopped",
    "account-not-listed": "stopped",
    "challenge-abandoned": "stopped",
    "watch-abandoned": "stopped",
  };
  const endedAs = ({ login }: Case) =>
    login?.outcome && ["authenticated", "blocked"].includes(login.state)
      ? ending[login.outcome]
      : undefined;
  const switched = (c: Case) => c.switchedInPlace && endedAs(c) === "switched";
  const startsOver = ({ login, showsStart }: Case) =>
    showsStart && login?.watch?.documentId === "earlier";

  const own = all.filter(({ otherToken }) => !otherToken);

  const never: Reason<Case>[] = [
    ["of a document that carries no login", ({ login }) => login === undefined],
    ["that the tab's SSO flow asked for (ADR 0026)", ({ refreshingSso }) => refreshingSso],
    [
      "of the tab's page once its login finished (ADR 0062)",
      (c) => c.top && endedAs(c) === "finished",
    ],
    [
      "marked as switched after its login switched accounts in the page or a frame (ADR 0078)",
      switched,
    ],
    ["of a watched login's first step in a later document (ADR 0027, 0086)", startsOver],
  ];

  it("walks every case, and each rule decides one alone", () => {
    // One state signed in, seven never watched, one always and one either way, each of the
    // last nine with no outcome or any but `authenticated`.
    const outcomes = loginOutcomeSchema.options.length;
    expect(watches).toHaveLength(2 * 3 * 2 * 2 * 2);
    expect(carried).toHaveLength(1 + (7 + watches.length + 1 + watches.length) * outcomes);
    expect(all).toHaveLength((1 + carried.length) * 2 ** 5);
    expect(idle(own, never)).toEqual([]);
  });

  it("always repeats from another content script of the document", () => {
    expect(broken(all, ({ otherToken, repeats }) => !otherToken || repeats)).toEqual([]);
  });

  it.each(never)("never repeats when it is one %s", (_, holds) => {
    expect(broken(own, (c) => !holds(c) || !c.repeats)).toEqual([]);
  });

  it("repeats in every other case, as the login goes on in its document (ADR 0022)", () => {
    expect(broken(own, (c) => c.repeats || never.some(([, holds]) => holds(c)))).toEqual([]);
  });
});

describe("whether the document's time for its next login starts again", () => {
  type Old = NonNullable<Parameters<typeof startsTimeAgain>[0]>;
  type Page = Parameters<typeof startsTimeAgain>[1];
  const paths = ["/", "/login", "/login/", "/login/password"];
  const olds = combinations<Old>({
    // The reasons are free text; only two of them say that the vault had no item to read.
    reason: [
      undefined,
      "vault-unavailable",
      "item-missing",
      "item-unreadable",
      "account-asked",
      "form-not-ready",
      "paused",
    ],
    path: paths,
    loginStarted: [undefined, true],
  });
  const pages = combinations<Page>({ path: paths, showsSignIn: flags, choosing: flags });
  const cases = [undefined, ...olds].flatMap((old) =>
    pages.map((page) => ({ old, page, again: startsTimeAgain(old, page) })),
  );
  type Case = (typeof cases)[number];

  const starts: Reason<Case>[] = [
    ["on a new document", ({ old }) => old === undefined],
    [
      "on a page that waited for a vault it could not read",
      ({ old }) => old?.reason === "vault-unavailable",
    ],
    [
      "on a page whose saved account's item was not in the vault, or not readable",
      ({ old }) => old?.reason === "item-missing" || old?.reason === "item-unreadable",
    ],
    [
      "on another path the document moved to in place",
      ({ old, page }) => old !== undefined && old.path !== page.path,
    ],
    [
      "when it shows a sign-in again after a login it started, with no account to choose",
      ({ old, page }) => old?.loginStarted === true && page.showsSignIn && !page.choosing,
    ],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(cases).toHaveLength((1 + 7 * paths.length * 2) * paths.length * 2 * 2);
    expect(idle(cases, starts)).toEqual([]);
  });

  it.each(starts)("starts again %s (ADR 0019)", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || c.again)).toEqual([]);
  });

  it("goes on in every other case, so the work before a form is ready counts (ADR 0019)", () => {
    expect(broken(cases, (c) => !c.again || starts.some(([, holds]) => holds(c)))).toEqual([]);
  });
});
