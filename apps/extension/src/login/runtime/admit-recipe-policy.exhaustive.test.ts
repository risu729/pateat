import {
  attemptMetadataSchema,
  parseLoginRecipe,
  type LoginAttemptMetadata,
  type LoginHandler,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import type * as Contracts from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import { otherMisses } from "../../page/account-list";
import { heldBackSignedIn, runningRevision, sendsPage } from "./admit-recipe-policy";

// Three decisions of a page's admission that read only facts, over every combination of them:
// which revision of its recipe a resumed login goes on with (ADR 0018, 0027, 0035), whether a
// page offered for generation is held back because its site is signed in (ADR 0016, 0028,
// 0088), and whether a sign-in form or list of accounts is sent (ADR 0028, 0053, 0079). The
// values of a login's record and the reasons a list gives come from their schemas, so a new
// one is walked by itself. What the callers never ask is left out or named where its cases
// are built.

// The real comparisons, each made once for two recipes: they write both as JSON, which is slow
// for every record in turn.
vi.mock("@pateat/contracts", async (original) => {
  const real = await original<typeof Contracts>();
  type Compares = typeof Contracts.continuesRecipe;
  const once = (compares: Compares): Compares => {
    const known = new Map<LoginRecipe, { from: LoginRecipe; last: boolean; is: boolean }[]>();
    return (from, to, { replacesLast: last = false } = {}) => {
      const made = known.get(to) ?? [];
      const found = made.find((each) => each.from === from && each.last === last);
      if (found) return found.is;
      const is = compares(from, to, { replacesLast: last });
      known.set(to, [...made, { from, last, is }]);
      return is;
    };
  };
  return {
    ...real,
    extendsRecipe: once(real.extendsRecipe),
    continuesRecipe: once(real.continuesRecipe),
  };
});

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

/** A reason against something: what it says, and the cases where it holds. */
type Against<T> = readonly [says: string, holds: (c: T) => boolean];
/** The reasons that never decide a case alone, which the walk could not tell from no rule. */
const idle = <T>(these: readonly T[], reasons: readonly Against<T>[]) => {
  const deciding = new Set(
    these.flatMap((c) => {
      const holding = reasons.filter(([, holds]) => holds(c));
      return holding.length === 1 ? holding : [];
    }),
  );
  return reasons.filter((reason) => !deciding.has(reason)).map(([says]) => says);
};

describe("which revision of its recipe a resumed login goes on with", () => {
  type Previous = Parameters<typeof runningRevision>[0];
  type Continuation = NonNullable<LoginAttemptMetadata["continuation"]>;

  const target = (value: string) => ({ by: "id" as const, value });
  const fill = (slot: string, path = "/login"): LoginStep => ({
    kind: "fill",
    effect: "prepare",
    path,
    fields: [{ slot, target: target(slot) }],
  });
  const click = (button: string, purpose: "advance" | "submit", path = "/login"): LoginStep => ({
    kind: "click",
    path,
    target: target(button),
    purpose,
  });
  const code: LoginHandler = { kind: "totp", path: "/code", field: target("code") };
  const passkey: LoginHandler = { kind: "passkey", path: "/key", target: target("key") };
  const signedIn = { completion: [{ target: target("welcome") }] };

  const email = fill("username");
  const next = click("next", "advance");
  const password = fill("password");
  const both = ["username", "password"];
  /** A page that asks for the email alone, whose last step is an advance (ADR 0018). */
  const emailFirst = parseLoginRecipe({
    version: 1,
    id: "recipe",
    revision: 3,
    origin: "https://login.example.com",
    layout: "1",
    pageKind: "sign-in",
    slots: ["username"],
    steps: [email, next],
    handlers: [code],
    maxSubmissions: 1,
  });
  /** One whose last step submits the whole form. */
  const wholeForm = parseLoginRecipe({
    ...emailFirst,
    slots: both,
    steps: [email, password, click("next", "submit")],
  });
  /** The password on the page after the click, and on the same page in the click's place. */
  const after = {
    slots: both,
    steps: [email, next, fill("password", "/password"), click("go", "submit", "/password")],
    maxSubmissions: 2,
  };
  const instead = { slots: both, steps: [email, password, click("next", "submit")] };

  /**
   * What the newer revision is to the one the login runs: it only adds handlers or markers
   * (ADR 0027), goes on after the last step, takes the place of the last click (ADR 0018), or
   * is any other. Said here by hand, so the contracts' own comparison is checked too.
   */
  type Relation = "older" | "adds" | "goes-on" | "replaces" | "other";
  type Change = readonly [says: string, is: Relation, change: Partial<LoginRecipe>];
  const changes: readonly (readonly [held: LoginRecipe, changes: readonly Change[]])[] = [
    [
      emailFirst,
      [
        ["an older one", "older", { revision: 2 }],
        ["an older one without the handler", "older", { revision: 2, handlers: undefined }],
        ["an older one of other steps", "older", { revision: 2, ...instead }],
        ["one that changes another layout only", "adds", {}],
        ["one more handler", "adds", { handlers: [code, passkey] }],
        ["a signed-in marker", "adds", signedIn],
        ["a handler and a marker", "adds", { handlers: [code, passkey], ...signedIn }],
        ["no handler any more", "other", { handlers: undefined }],
        ["another handler in place of its own", "other", { handlers: [passkey] }],
        ["another first step", "other", { steps: [fill("username", "/start"), next] }],
        ["another button", "other", { steps: [email, click("continue", "advance")] }],
        [
          "another layout and one more handler",
          "other",
          { layout: "2", handlers: [code, passkey] },
        ],
        ["the next page", "goes-on", after],
        [
          "the next page, a handler and a marker",
          "goes-on",
          { ...after, ...signedIn, handlers: [code, passkey] },
        ],
        ["the next page of another layout", "other", { ...after, layout: "2" }],
        ["the next page without the handler", "other", { ...after, handlers: undefined }],
        [
          "the next page after another first step",
          "other",
          { ...after, steps: [fill("username", "/start"), ...after.steps.slice(1)] },
        ],
        [
          "a next page that asks for the email again",
          "other",
          {
            steps: [email, next, fill("username", "/again"), click("go", "submit", "/again")],
            maxSubmissions: 2,
          },
        ],
        ["the password in place of the last click", "replaces", instead],
        [
          "the password in place of the last click, and a handler",
          "replaces",
          { ...instead, handlers: [code, passkey] },
        ],
        ["that of another layout", "other", { ...instead, layout: "2" }],
        [
          "the password and another button in place of the click",
          "other",
          { ...instead, steps: [email, password, click("go", "submit")] },
        ],
      ],
    ],
    [
      wholeForm,
      [
        ["an older one", "older", { revision: 2 }],
        ["one more handler", "adds", { handlers: [code, passkey] }],
        ["another button", "other", { steps: [email, password, click("go", "submit")] }],
        // Only an advance has a next page of the same sign-in (ADR 0018).
        [
          "a page after the submission",
          "other",
          {
            slots: [...both, "pin"],
            steps: [...wholeForm.steps, fill("pin", "/pin"), click("go", "submit", "/pin")],
            maxSubmissions: 2,
          },
        ],
      ],
    ],
  ];
  const revisions = changes.flatMap(([held, made]) =>
    made.map(([says, is, change]) => ({
      says,
      is,
      held,
      next: parseLoginRecipe({ ...held, revision: 4, ...change }),
    })),
  );

  const { operationEffect, signInFill, continuation } = attemptMetadataSchema.entries;
  /** The first step, one before the last, the last one, and past it. */
  const standings = [
    { stepIndex: 0, stepCount: 1 },
    { stepIndex: 0, stepCount: 2 },
    { stepIndex: 1, stepCount: 2 },
    { stepIndex: 2, stepCount: 2 },
  ];
  /** Every shape the schema allows, a step it names being the login's or another. */
  const continuations: (Continuation | undefined)[] = [
    undefined,
    ...continuation.wrapped.options.flatMap(({ entries }): Continuation[] => {
      if ("operationId" in entries) return [{ operationId: "operation" }];
      const key = "before" in entries ? "before" : "after";
      return [0, 1, 2].map((step) => ({ [key]: step }) as Continuation);
    }),
  ];
  const records = standings.flatMap((standing) =>
    combinations<Omit<Previous, "stepIndex" | "stepCount">>({
      operationEffect: [undefined, ...operationEffect.wrapped.options],
      operationId: [undefined, "operation"],
      signInFill: [undefined, signInFill.wrapped.literal],
      continuation: continuations,
    }).map((record): Previous => ({ ...standing, ...record })),
  );
  // The caller asks only where the two revisions differ.
  const cases = revisions.flatMap(({ says, is, held, next: to }) =>
    records.flatMap((record) =>
      flags.map((holds) => ({
        says,
        is,
        record,
        /** This worker still holds the login's own recipe, as it does until a restart. */
        holds,
        runs: runningRevision(record, holds ? held : undefined, to),
      })),
    ),
  );
  type Case = (typeof cases)[number];

  const atLast = ({ record }: Case) => record.stepIndex === record.stepCount - 1;
  /** The step the login stands at is the one its request names under this key. */
  const names = ({ record }: Case, key: "before" | "after") =>
    record.continuation !== undefined &&
    key in record.continuation &&
    Object.values(record.continuation)[0] === record.stepIndex;
  const advanced = ({ record }: Case) => record.operationEffect === "advance";
  const fillWaits = (c: Case) => c.record.signInFill === true && names(c, "after");

  /** When a login ends although the revision goes on from its own (ADR 0018). */
  const ends: Record<"goes-on" | "replaces", readonly Against<Case>[]> = {
    "goes-on": [
      ["after a restart, with none to compare", ({ holds }) => !holds],
      ["before or past its last step", (c) => !atLast(c)],
      [
        "unless its advance ran or a sign-in fill waits for the next page (ADR 0035)",
        (c) => !advanced(c) && !fillWaits(c),
      ],
    ],
    replaces: [
      ["after a restart, with none to compare", ({ holds }) => !holds],
      ["before or past its last step", (c) => !atLast(c)],
      ["with an operation in flight", ({ record }) => record.operationId !== undefined],
      ["unless its request for that click is recorded", (c) => !names(c, "before")],
    ],
  };
  const of = (relation: Relation) => cases.filter(({ is }) => is === relation);

  it("walks every case and reaches every answer", () => {
    expect(cases).toHaveLength(26 * standings.length * 4 * 2 * 2 * 8 * 2);
    const reached = new Set(cases.map(({ is, runs }) => `${is}: ${runs}`));
    expect([...reached].toSorted()).toEqual([
      "adds: next",
      "adds: none",
      "goes-on: none",
      "goes-on: recorded",
      "older: none",
      "older: recorded",
      "other: none",
      "replaces: none",
      "replaces: recorded",
    ]);
  });

  it("ends after a restart, which leaves nothing to compare (ADR 0018, 0027)", () => {
    expect(broken(cases, ({ holds, runs }) => holds || runs === "none")).toEqual([]);
  });

  it("keeps its own revision, at any step, while the cache holds an older one (ADR 0018)", () => {
    expect(broken(of("older"), ({ holds, runs }) => !holds || runs === "recorded")).toEqual([]);
  });

  it("takes a revision at once, at any step, exactly where it only adds (ADR 0027)", () => {
    expect(
      broken(cases, ({ is, holds, runs }) => (runs === "next") === (holds && is === "adds")),
    ).toEqual([]);
  });

  it("ends where a newer revision changes anything else (ADR 0027)", () => {
    expect(broken(of("other"), ({ runs }) => runs === "none")).toEqual([]);
  });

  describe.each(["goes-on", "replaces"] as const)("where the revision %s", (is) => {
    it.each(ends[is])("ends %s", (_, holds) => {
      expect(broken(of(is), (c) => !holds(c) || c.runs === "none")).toEqual([]);
    });

    it("else keeps its own until the page is checked, and each rule decides one alone", () => {
      expect(idle(of(is), ends[is])).toEqual([]);
      expect(
        broken(of(is), (c) => c.runs === "recorded" || ends[is].some(([, holds]) => holds(c))),
      ).toEqual([]);
    });
  });
});

type List = NonNullable<Parameters<typeof sendsPage>[1]>;
/**
 * Every list a page may announce: by email, without names, or by the short texts shown. A page
 * never says both that it has a control for another account and why it has none, but no rule
 * needs that.
 */
const lists = combinations<List>({
  names: [undefined, [], ["taro", "hana"]],
  other: [undefined, true],
  otherMiss: [undefined, ...otherMisses],
});

describe("whether a page is held back because its site is signed in", () => {
  type Page = Parameters<typeof heldBackSignedIn>[0];
  const cases = combinations<Page>({
    list: [undefined, ...lists],
    identifier: flags,
    entry: flags,
    manual: flags,
    asking: flags,
    afterSignIn: flags,
    elsewhere: flags,
  })
    // A page that asks for an identifier alone is announced without a list (ADR 0016).
    .filter(({ list, identifier }) => !list || !identifier)
    .map((page) => ({ ...page, held: heldBackSignedIn(page) }));
  type Case = (typeof cases)[number];

  const never: Against<Case>[] = [
    ["that the person asked to log in on (ADR 0088)", ({ manual }) => manual],
    [
      "of a site with no recent sign-in",
      ({ afterSignIn, elsewhere }) => !afterSignIn && !elsewhere,
    ],
    [
      "for another tab's sign-in, but a list (ADR 0028)",
      ({ list, afterSignIn }) => !afterSignIn && !list,
    ],
    [
      "for another tab's sign-in while the tab asks for an account (ADR 0028)",
      ({ asking, afterSignIn }) => !afterSignIn && asking,
    ],
    // `entryOfferRefusal` answers for such a page.
    [
      "that only offers an entry, which is checked where it is pressed",
      ({ list, identifier }) => !list && !identifier,
    ],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(cases).toHaveLength((2 + 3 * 2 * (1 + otherMisses.length)) * 2 ** 5);
    expect(idle(cases, never)).toEqual([]);
  });

  it.each(never)("never holds a page %s", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || c.held === undefined)).toEqual([]);
  });

  it("holds every other list and page that asks for an identifier alone (ADR 0016, 0028)", () => {
    expect(
      broken(cases, (c) => c.held !== undefined || never.some(([, holds]) => holds(c))),
    ).toEqual([]);
  });

  it("names the tab's own sign-in before another tab's", () => {
    expect(
      broken(
        cases,
        ({ held, afterSignIn }) =>
          !held?.log || held.log === (afterSignIn ? "after-sign-in" : "signed-in-elsewhere"),
      ),
    ).toEqual([]);
  });

  it("leaves only a list by short texts with nothing else to press out of the log", () => {
    // Most pages show a short text beside a button, so those alone say nothing (ADR 0028).
    const plain = ({ list, entry }: Case) => !!list?.names && !list.other && !entry;
    expect(broken(cases, (c) => !c.held || (c.held.log === undefined) === plain(c))).toEqual([]);
  });
});

describe("whether a sign-in form or list of accounts is sent", () => {
  type Listed = NonNullable<Parameters<typeof sendsPage>[2]>;
  const scope = { items: "matching" };
  // The vault's usernames are read only for a list with matching items, so `listed` is there
  // exactly then. A list by email hands over no text to name, but no rule needs that.
  const read = combinations<Listed>({
    names: [[], ["taro"], ["taro", "hana"]],
    inPath: flags,
    email: flags,
  });
  const cases = [undefined, scope].flatMap((matching) =>
    [undefined, ...lists].flatMap((list) =>
      (matching && list ? read : [undefined]).map((listed) => ({
        matching,
        list,
        listed,
        sends: sendsPage(matching, list, listed),
      })),
    ),
  );
  type Case = (typeof cases)[number];

  const byNames = ({ list }: Case) => list?.names !== undefined;
  const byEmail = ({ list }: Case) => list !== undefined && list.names === undefined;
  const inPath = ({ listed }: Case) => listed?.inPath === true;
  /** A shown text of a list by names is a matching item's username. */
  const named = (c: Case) => byNames(c) && !!c.listed?.names.length;
  const noOther = ({ list }: Case) => !list?.other;

  const never: Against<Case>[] = [
    ["without a matching item", ({ matching }) => !matching],
    ["that lists accounts on a path that holds a username (ADR 0028)", inPath],
    [
      "whose texts name no item's username, without a control for another account (ADR 0028)",
      (c) => byNames(c) && !named(c) && noOther(c),
    ],
    [
      "that lists emails where no item's username is one, without such a control (ADR 0028)",
      (c) => byEmail(c) && c.listed?.email === false && noOther(c),
    ],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(lists).toHaveLength(3 * 2 * (1 + otherMisses.length));
    expect(cases).toHaveLength(2 + lists.length + lists.length * 3 * 2 * 2);
    expect(idle(cases, never)).toEqual([]);
  });

  it.each(never)("never sends a page %s", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || !c.sends.scope)).toEqual([]);
  });

  it("sends every other page, for the matching items", () => {
    expect(
      broken(cases, (c) => c.sends.scope === scope || never.some(([, holds]) => holds(c))),
    ).toEqual([]);
  });

  it("hides the texts that name an item, or all of them where none does (ADR 0028)", () => {
    const hidden = (c: Case) => {
      if (!c.list) return undefined;
      if (byEmail(c)) return [];
      return named(c) ? c.listed!.names : c.list.names;
    };
    for (const c of cases) if (c.sends.scope) expect(c.sends.names).toEqual(hidden(c));
  });

  it("says why a list with matching items is not sent, and only then (ADR 0028)", () => {
    const why = (c: Case) => {
      if (!c.matching) return undefined;
      if (inPath(c)) return "username-in-path";
      // A control for another account that does not count says so for a list by names.
      return byEmail(c) ? "no-email-username" : (c.list!.otherMiss ?? "no-name-match");
    };
    expect(broken(cases, (c) => c.sends.scope !== undefined || c.sends.miss === why(c))).toEqual(
      [],
    );
  });

  // A list with a text that names an item is sent as a list, unless its path holds a username.
  const noButton: Against<Case>[] = [
    ["beside anything but a list by names", (c) => !byNames(c)],
    ["on a path that holds a username", inPath],
    ["beside a control for another account", (c) => !noOther(c)],
  ];
  it("offers the passkey button alone only for a list that names nobody (ADR 0053, 0079)", () => {
    const left = cases.filter(({ sends }) => !sends.scope);
    expect(idle(left, noButton)).toEqual([]);
    const offered = ({ sends }: Case) => !sends.scope && sends.button;
    expect(broken(left, (c) => offered(c) !== noButton.some(([, holds]) => holds(c)))).toEqual([]);
  });

  it("leaves the entry to a list by names, whose texts may be no list (ADR 0028, 0031)", () => {
    // Neither a list by email nor one on a path that holds a username is sent as an entry.
    expect(
      broken(cases, (c) => !!c.sends.scope || c.sends.entry === (byNames(c) && !inPath(c))),
    ).toEqual([]);
  });
});
