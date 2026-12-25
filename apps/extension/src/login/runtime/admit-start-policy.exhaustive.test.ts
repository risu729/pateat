import { describe, expect, it } from "vitest";
import { askReasonSchema, type AskReason } from "../choice-wire";
import {
  awaitsPageRequest,
  fillsWhileAsking,
  laterStart,
  repairKept,
  type RepairFacts,
  type StartFacts,
  type UnfitRoute,
} from "./admit-start-policy";

// The decisions of a login's start that read only facts, over every combination of them:
// whether a page is filled while the tab asks for an account (ADR 0021 D, 0062, 0063), what
// keeps the page of a recipe the item cannot run from repair (ADR 0058 A, 0041, 0086, 0092),
// whether that page waits for its own passkey request (ADR 0034), and where a login starts
// whose page shows a later step (ADR 0049, 0036). The reasons to ask come from the schema, so
// a new one is walked by itself. Two combinations the caller never makes are left out, each
// noted where its cases are built.

const flags = [false, true];
const asks = [undefined, ...askReasonSchema.options];

/** Every combination of the values listed for each key, so a new fact must be listed too. */
function combinations<T extends object>(values: { [K in keyof T]: readonly T[K][] }): T[] {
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

const startFacts = {
  resumed: flags,
  switched: flags,
  ask: asks,
  paused: flags,
  top: flags,
} satisfies { [K in keyof StartFacts]: readonly StartFacts[K][] };

describe("whether a page is filled while the tab asks for an account", () => {
  type Case = Pick<StartFacts, "resumed" | "switched" | "ask"> &
    Parameters<typeof fillsWhileAsking>[1];
  /** Whether a tab that asks for this reason fills its page (ADR 0062 B). */
  const filling: Record<AskReason, boolean> = {
    rejected: true,
    "rejected-elsewhere": true,
    "stopped-login": true,
    "password-refused": true,
    "relogin-limit": false,
    "one-time-pick": false,
  };
  const cases = combinations<Case>({
    resumed: flags,
    switched: flags,
    ask: asks,
    everyTime: flags,
    rejected: flags,
    onPath: flags,
  })
    // A tab asks for a one-time pick only on a site that asks every time.
    .filter(({ ask, everyTime }) => ask !== "one-time-pick" || everyTime)
    .map((c) => ({ ...c, fills: fillsWhileAsking(c, c) }));

  const never: Against<Case>[] = [
    ["while the tab does not ask, as a login starts there", ({ ask }) => ask === undefined],
    [
      "when it asks for the relogin limit or a one-time pick (ADR 0062 C, 0063)",
      ({ ask, everyTime }) => everyTime || (ask !== undefined && !filling[ask]),
    ],
    ["where the tab's own login goes on", ({ resumed }) => resumed],
    ["after an account switch, whose login the page belongs to", ({ switched }) => switched],
    ["on a page the site rejected a login on, on any path", ({ rejected }) => rejected],
    ["a second time on one path of the page", ({ onPath }) => onPath],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(cases).toHaveLength(asks.length * 2 ** 5 - 2 ** 4);
    expect(idle(cases, never)).toEqual([]);
  });

  it.each(never)("never fills %s", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || !c.fills)).toEqual([]);
  });

  it("fills once on each path after a rejected or stopped login, of this tab or another", () => {
    expect(broken(cases, (c) => c.fills || never.some(([, holds]) => holds(c)))).toEqual([]);
  });
});

describe("what keeps a recipe the item cannot run from repair", () => {
  type Case = RepairFacts & { unfit: UnfitRoute };
  const cases = combinations<Case>({
    unfit: Object.keys({ passkey: true, password: true, sent: true } satisfies Record<
      UnfitRoute,
      true
    >) as UnfitRoute[],
    ...startFacts,
    chooser: flags,
    shownOther: flags,
    deferred: flags,
    later: flags,
    probe: flags,
    generated: flags,
    repairs: flags,
    inUse: flags,
  })
    // Only a login of the tab's own page may lack the `sent` route (ADR 0092, delivery 8).
    .filter(({ unfit, top }) => unfit !== "sent" || top)
    .map((facts) => ({ facts, kept: repairKept(facts.unfit, facts) }));
  type Result = (typeof cases)[number];

  // The names in the order they are looked for. A login that lacks the `sent` route logs the
  // first one that holds as `sent-not-taken:repair-<name>` (ADR 0092).
  const keeping: (readonly [name: string, says: string, holds: (c: Case) => boolean])[] = [
    ["resumed", "of a login that goes on (ADR 0058 A)", (c) => c.resumed],
    ["switched", "after an account switch (ADR 0058 A)", (c) => c.switched],
    ["tab-asks", "while the tab asks, for any reason (ADR 0058 A)", (c) => c.ask !== undefined],
    ["chooser", "that lists accounts (ADR 0058 A)", (c) => c.chooser],
    ["shown-other", "of a list that shows its other branch's form (ADR 0028)", (c) => c.shownOther],
    ["deferred", "whose list is still to be read (ADR 0036)", (c) => c.deferred],
    ["later-start", "that shows a later step alone (ADR 0058 A)", (c) => c.later],
    ["paused", "of a paused site (ADR 0062 D)", (c) => c.paused],
    ["frame", "in a frame, for a passkey (ADR 0086)", (c) => c.unfit === "passkey" && !c.top],
    ["probe", "of the probe build", (c) => c.probe],
    ["not-generated", "whose recipe was not generated (ADR 0058 A)", (c) => !c.generated],
    ["no-repairs", "while the service takes no repair", (c) => !c.repairs],
    ["recipe-in-use", "while a login of the recipe runs in a tab (ADR 0058 A)", (c) => c.inUse],
  ];
  const holdsAt = new Map(keeping.map(([name, , holds]) => [name, holds]));

  it("walks every case, and each condition decides one alone", () => {
    expect(cases).toHaveLength(5 * asks.length * 2 ** 11);
    const reasons = keeping.map(([name, , holds]): Against<Result> => [
      name,
      ({ facts }) => holds(facts),
    ]);
    expect(idle(cases, reasons)).toEqual([]);
  });

  it.each(keeping)("%s: never sends a page %s", (_name, _says, holds) => {
    expect(broken(cases, ({ facts, kept }) => !holds(facts) || kept !== undefined)).toEqual([]);
  });

  it("sends every other page, also a frame's for its password (ADR 0086)", () => {
    // What keeps a page is named only where it holds, so a page nothing keeps is sent.
    expect(
      broken(cases, ({ facts, kept }) => kept === undefined || holdsAt.get(kept)?.(facts) === true),
    ).toEqual([]);
  });

  it("names the first of the conditions that hold", () => {
    const names = [...holdsAt.keys()];
    expect(
      broken(
        cases,
        ({ facts, kept }) =>
          kept === undefined ||
          !names.slice(0, names.indexOf(kept)).some((name) => holdsAt.get(name)!(facts)),
      ),
    ).toEqual([]);
  });
});

describe("whether a page waits for its own passkey request", () => {
  type Case = StartFacts & { unfit: UnfitRoute | undefined; pending: boolean; answers: boolean };
  const cases = combinations<Case>({
    unfit: [undefined, "passkey", "password", "sent"],
    ...startFacts,
    pending: flags,
    answers: flags,
  }).map((c) => ({ ...c, waits: awaitsPageRequest(c.unfit, c, c) }));

  const never: Against<Case>[] = [
    [
      "unless the recipe lacks the route for the item's passkey",
      ({ unfit }) => unfit !== "passkey",
    ],
    ["for a request that came already", ({ pending }) => pending],
    ["where the tab's own login goes on", ({ resumed }) => resumed],
    ["after an account switch", ({ switched }) => switched],
    ["while the tab asks, for any reason", ({ ask }) => ask !== undefined],
    ["on a paused site, which hands the request on (ADR 0062 D)", ({ paused }) => paused],
    ["in a frame", ({ top }) => !top],
    ["where the recipe has a passkey button to press instead", ({ answers }) => !answers],
  ];

  it("walks every case, and each rule decides one alone", () => {
    expect(cases).toHaveLength(4 * asks.length * 2 ** 6);
    expect(idle(cases, never)).toEqual([]);
  });

  it.each(never)("never waits %s", (_, holds) => {
    expect(broken(cases, (c) => !holds(c) || !c.waits)).toEqual([]);
  });

  it("waits on every other page, whose request may still come (ADR 0034)", () => {
    expect(broken(cases, (c) => c.waits || never.some(([, holds]) => holds(c)))).toEqual([]);
  });
});

describe("where a login starts whose page shows a later step", () => {
  // Two variants of three steps, each step hidden, shown whole or with its password alone.
  const shown = ["hidden", "whole", "alone"] as const;
  const layouts = shown.flatMap((a) => shown.flatMap((b) => shown.map((c) => [a, b, c])));
  const stops = [undefined, 0, 1, 2, 3];
  const cases = layouts.flatMap((first) =>
    layouts.flatMap((second) => {
      const page = [first, second].map((steps) =>
        steps.flatMap((how, step) => (how === "hidden" ? [] : [{ step, alone: how === "alone" }])),
      );
      const later = {
        // A variant that shows no step has no entry.
        variants: new Map(
          page.flatMap((steps, variant) =>
            steps.length ? [[variant, steps.map(({ step }) => step)] as const] : [],
          ),
        ),
        partial: new Set(
          page.flatMap((steps, variant) =>
            steps.filter(({ alone }) => alone).map(({ step }) => `${variant}:${step}`),
          ),
        ),
      };
      return [undefined, 0, 1].flatMap((variant) =>
        stops.map((stopAt) => ({
          page,
          variant,
          stopAt,
          /** The steps that show of the account's variant, in order. */
          steps: variant === undefined ? [] : page[variant]!,
          start: laterStart(later, { variant, stopAt }),
        })),
      );
    }),
  );
  type Case = (typeof cases)[number];
  const missed = ({ start }: Case) => ("miss" in start ? start.miss : undefined);
  /** The cases that start a login and break `rule`, which is given the step it starts at. */
  const startsBroken = (rule: (at: number, c: Case) => boolean) =>
    broken(cases, (c) => "miss" in c.start || rule(c.start.startAt, c));

  it("walks every case and reaches every answer", () => {
    expect(cases).toHaveLength(27 * 27 * 3 * stops.length);
    expect(
      new Set(cases.map((c) => missed(c) ?? ("partial" in c.start && c.start.partial))),
    ).toEqual(new Set(["later-variant", "password-empty:later-start", false, true]));
  });

  it("starts only at the first step that shows of the account's variant (ADR 0049)", () => {
    expect(startsBroken((at, { steps }) => steps[0]?.step === at)).toEqual([]);
  });

  it("never starts at or past the step it must stop before (ADR 0036)", () => {
    expect(startsBroken((at, { stopAt }) => stopAt === undefined || at < stopAt)).toEqual([]);
  });

  it("starts with the password alone exactly where the step shows only so (ADR 0049)", () => {
    expect(
      broken(cases, ({ start, steps }) => "miss" in start || start.partial === steps[0]?.alone),
    ).toEqual([]);
  });

  it("finds no variant exactly where the account's shows no step, or it has none", () => {
    expect(broken(cases, (c) => (missed(c) === "later-variant") === !c.steps.length)).toEqual([]);
  });

  it("misses the password only where every step that shows is one it stops before", () => {
    // Later steps that show come after the first, so the first one tells for all.
    expect(
      broken(
        cases,
        (c) =>
          missed(c) !== "password-empty:later-start" ||
          (c.stopAt !== undefined && c.steps.every(({ step }) => step >= c.stopAt!)),
      ),
    ).toEqual([]);
  });
});
