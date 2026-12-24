import { isDeepStrictEqual } from "node:util";
import { loginStepSchema } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { executionResultSchema } from "../wire";
import {
  leftToPerson,
  replyOutcome,
  type RepliedStep,
  type ReplyOutcome,
  type StepReply,
} from "./step-reply-policy";

// What a page's answer to one login step means, over every answer the reply schema allows
// and every step a login runs, asked the way `applyReply` asks it. The rules are those of
// ADR 0010, 0027, 0029, 0049, 0061, 0067 and 0092 and of the reply schema's comment. The
// reasons, step kinds and effects come from the schemas, so a new one is walked by itself,
// and a new reason fails the walk until a rule says what it means.

const flags = [false, true];
const { reason: reasonSchema, mutation: mutationSchema } = executionResultSchema.entries;
const reasons = [undefined, ...reasonSchema.wrapped.options];

const replies: (StepReply | undefined)[] = [
  // No answer to this operation, as when the document went away.
  undefined,
  ...flags.flatMap((ok) =>
    reasons.flatMap((reason) =>
      mutationSchema.options.flatMap((mutation) =>
        ([undefined, "threw"] as const).flatMap((detail) =>
          flags.map((switchable) => ({
            ok,
            operationId: "operation",
            documentId: "document",
            mutation,
            ...(reason ? { reason } : {}),
            ...(detail ? { detail } : {}),
            ...(switchable ? { switchable: true as const } : {}),
          })),
        ),
      ),
    ),
  ),
];

/** Where a step can stand in a code's entry, or in one on a page's keypad. */
const standings = ({ kind, effect }: Pick<RepliedStep, "kind" | "effect">) => {
  const none = { code: undefined, selfSubmit: undefined };
  if (kind !== "fill" && kind !== "click") return [none];
  return [
    none,
    { code: kind, selfSubmit: kind },
    // Only a preparing fill presses a keypad's keys (ADR 0067).
    ...(kind === "click" || effect === "prepare" ? [{ code: undefined, selfSubmit: kind }] : []),
  ];
};
const steps: RepliedStep[] = loginStepSchema.options.flatMap(({ entries }) => {
  const kind = entries.kind.literal;
  const effects = "effect" in entries ? entries.effect.wrapped.options : [undefined];
  return effects.flatMap((effect) =>
    standings({ kind, effect }).map((standing) => ({
      kind,
      ...(effect ? { effect } : {}),
      ...standing,
    })),
  );
});

/** Whether the handling of each of these two outcomes takes the answer. */
type Takes = Record<"sent-code-refused" | "code-submitted", boolean>;
const handlings: Takes[] = flags.flatMap((sentCode) =>
  flags.map((submitted) => ({ "sent-code-refused": sentCode, "code-submitted": submitted })),
);

/** Every outcome given for one answer, in order, asked as `applyReply` does. */
function asked(reply: StepReply | undefined, step: RepliedStep, takes: Takes): ReplyOutcome[] {
  const given = [replyOutcome(reply, step)];
  for (const kind of ["sent-code-refused", "code-submitted"] as const)
    if (given.at(-1)!.kind === kind && !takes[kind]) given.push(replyOutcome(reply, step, kind));
  return given;
}

const all = replies.flatMap((reply) =>
  steps.flatMap((step) =>
    handlings.map((takes) => {
      const given = asked(reply, step, takes);
      return { reply, step, takes, given, outcome: given.at(-1)! };
    }),
  ),
);
type Case = (typeof all)[number];

/** The cases that break `rule`, at most five, for a readable failure. */
const broken = (rule: (c: Case) => boolean) => all.filter((c) => !rule(c)).slice(0, 5);

const refused = ({ reply }: Case) => reply?.ok === false;
const fills = ({ step }: Case) => step.kind === "fill";
const prepares = (c: Case) => fills(c) && c.step.effect === "prepare";
/** A code whose last character is its submission, with no button to click (ADR 0027). */
const submitsCode = ({ step }: Case) => step.effect === "submit" && step.code === "fill";
const unchanged = ({ reply }: Case) => reply?.mutation === "none";
/** The document would not type a sent code, and the login ended with that (ADR 0092). */
const endedBySentCode = (c: Case) => refused(c) && fills(c) && c.takes["sent-code-refused"];
/** A failed step with one of these reasons that no sent code's refusal ended. */
const stopped = (c: Case, ...these: StepReply["reason"][]) =>
  refused(c) && !endedBySentCode(c) && these.includes(c.reply!.reason);
/** The page showed that it took the code, or a keypad's value, without the click. */
const pageSubmitted = (c: Case) =>
  prepares(c) &&
  !unchanged(c) &&
  (stopped(c, "submitted")
    ? c.step.selfSubmit === "fill"
    : stopped(c, "structural-mismatch") && c.step.code === "fill");
const taken = (c: Case) => pageSubmitted(c) && c.takes["code-submitted"];

/** A failure recorded as the page told it. */
const failure = ({ reply }: Case, told: Partial<ReplyOutcome> = {}) =>
  ({
    kind: "failed",
    reason: "structural-mismatch",
    mutation: reply!.mutation,
    stop: reply!.detail,
    ...told,
  }) as ReplyOutcome;

const rules: { says: string; when: (c: Case) => boolean; gives: (c: Case) => ReplyOutcome }[] = [
  {
    says: "takes no answer as a failure that may have changed the page",
    when: ({ reply }) => !reply,
    gives: () => ({
      kind: "failed",
      reason: "structural-mismatch",
      mutation: "possible",
      stop: "no-answer",
    }),
  },
  {
    says: "counts a click that ran as a submission",
    when: ({ reply, step }) => reply?.ok === true && step.kind === "click",
    gives: () => ({ kind: "submitted" }),
  },
  {
    says: "counts a fill that went in as a submission unless it only prepares a click",
    when: (c) => c.reply?.ok === true && fills(c) && !prepares(c),
    gives: () => ({ kind: "submitted" }),
  },
  {
    says: "goes on after a preparing fill, a wait or an assert",
    when: (c) => c.reply?.ok === true && (prepares(c) || ["wait", "assert"].includes(c.step.kind)),
    gives: () => ({ kind: "next-step" }),
  },
  {
    says: "ends with the sent code the document would not type (ADR 0092)",
    when: endedBySentCode,
    gives: ({ reply }) => ({ kind: "sent-code-refused", reply: reply! }),
  },
  {
    says: "ends at another account before anything was typed, with its switch (ADR 0049)",
    when: (c) => stopped(c, "wrong-account") && unchanged(c),
    gives: ({ reply }) => ({ kind: "wrong-account", switchable: "switchable" in reply! }),
  },
  {
    says: "ends at a value that does not fit its input, with nothing filled (ADR 0010, 0061)",
    when: (c) => stopped(c, "value-mismatch") && fills(c) && unchanged(c),
    gives: ({ reply }) => ({ kind: "value-rejected", stage: "before-fill", reply: reply! }),
  },
  {
    says: "ends at a preparing fill the page rejected (ADR 0010, 0067)",
    when: (c) => stopped(c, "fill-rejected") && prepares(c),
    gives: ({ reply }) => ({ kind: "value-rejected", stage: "after-fill", reply: reply! }),
  },
  {
    says: "ends at a code typed as its own submission that never went in whole (ADR 0027)",
    when: (c) => stopped(c, "fill-rejected") && submitsCode(c),
    gives: ({ reply }) => ({ kind: "value-rejected", stage: "code-refused", reply: reply! }),
  },
  {
    says: "counts a code or a keypad's value the page submitted by itself (ADR 0027, 0067)",
    when: taken,
    gives: () => ({ kind: "code-submitted" }),
  },
  {
    says: "leaves a click under a CAPTCHA to the person (ADR 0029, S4)",
    when: (c) => stopped(c, "captcha") && c.step.kind === "click",
    gives: () => ({ kind: "left-to-person" }),
  },
  {
    says: "ends a cancelled step with why",
    when: (c) => stopped(c, "cancelled"),
    gives: ({ reply }) => ({ kind: "cancelled", stop: reply!.detail }),
  },
  {
    says: "fails a step whose time ran out as a timeout",
    when: (c) => stopped(c, "timeout"),
    gives: (c) => failure(c, { reason: "timeout" }),
  },
  {
    says: "says that the page submitted where that is not taken as the click",
    when: (c) => stopped(c, "submitted") && !taken(c),
    gives: (c) => failure(c, { stop: "page-submitted" }),
  },
  {
    says: "fails a step whose page is not as recorded, or that gave no reason",
    when: (c) => stopped(c, "structural-mismatch", undefined) && !taken(c),
    gives: (c) => failure(c),
  },
  {
    says: "fails on another account or a value that does not fit once the page may have changed",
    when: (c) => stopped(c, "wrong-account", "value-mismatch") && !unchanged(c),
    gives: (c) => failure(c),
  },
  {
    // Enter's form check fails its click with `fill-rejected` (ADR 0010).
    says: "fails on a refused value outside a fill, and on a CAPTCHA outside a click",
    when: (c) =>
      (stopped(c, "value-mismatch", "fill-rejected") && !fills(c)) ||
      (stopped(c, "captcha") && c.step.kind !== "click"),
    gives: (c) => failure(c),
  },
  {
    says: "fails on a rejection after a fill that already had its effect (ADR 0010)",
    when: (c) => stopped(c, "fill-rejected") && fills(c) && !prepares(c) && !submitsCode(c),
    gives: (c) => failure(c),
  },
];

describe("what a page's answer to a step means, over every answer and step", () => {
  it("walks every case, each under a rule, and reaches every outcome", () => {
    expect(all.length).toBeGreaterThan(5000);
    expect(broken((c) => rules.some(({ when }) => when(c)))).toEqual([]);
    expect(rules.filter(({ when }) => !all.some(when))).toEqual([]);
    const kinds: Record<ReplyOutcome["kind"], true> = {
      "sent-code-refused": true,
      "wrong-account": true,
      "value-rejected": true,
      "code-submitted": true,
      "left-to-person": true,
      cancelled: true,
      failed: true,
      "next-step": true,
      submitted: true,
    };
    expect(new Set(all.map(({ outcome }) => outcome.kind))).toEqual(new Set(Object.keys(kinds)));
  });

  it.each(rules.map((rule) => [rule.says, rule] as const))("%s", (_, { when, gives }) => {
    expect(broken((c) => !when(c) || isDeepStrictEqual(c.outcome, gives(c)))).toEqual([]);
  });

  it("never records a page that may have changed as unchanged, nor the other way round", () => {
    // `before-fill` and a wrong account say that nothing was filled or clicked.
    const saysUnchanged = (outcome: ReplyOutcome) =>
      outcome.kind === "wrong-account" ||
      (outcome.kind === "value-rejected" && outcome.stage === "before-fill") ||
      (outcome.kind === "failed" && outcome.mutation === "none");
    expect(
      broken(({ reply, given }) => reply?.mutation === "none" || !given.some(saysUnchanged)),
    ).toEqual([]);
    expect(
      broken((c) => !unchanged(c) || c.outcome.kind !== "failed" || saysUnchanged(c.outcome)),
    ).toEqual([]);
  });

  it("goes on only after a step that ran, and never fails one", () => {
    const ran = ["next-step", "submitted"];
    expect(broken(({ reply, outcome }) => ran.includes(outcome.kind) === !!reply?.ok)).toEqual([]);
  });

  it("asks about a sent code first, at every fill that failed and nowhere else", () => {
    expect(
      broken((c) => (c.given[0]!.kind === "sent-code-refused") === (refused(c) && fills(c))),
    ).toEqual([]);
  });

  it("asks whether the page submitted by itself only where it may have", () => {
    expect(
      broken((c) => c.given.some(({ kind }) => kind === "code-submitted") === pageSubmitted(c)),
    ).toEqual([]);
  });

  it("never gives a declined outcome again", () => {
    expect(
      broken(({ given }) => new Set(given.map(({ kind }) => kind)).size === given.length),
    ).toEqual([]);
  });

  it("tells a click left to the person the same alone as in the outcome", () => {
    expect(
      broken(
        ({ reply, step, outcome }) =>
          leftToPerson(reply, step) === (outcome.kind === "left-to-person"),
      ),
    ).toEqual([]);
  });
});
