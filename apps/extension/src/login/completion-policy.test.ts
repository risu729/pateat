import type { LoginRoute } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import {
  emptyPageCompletes,
  judgedCompletionResult,
  settleCompletion,
  undecidedCandidate,
} from "./completion-policy";
import type { SignInDecision } from "./sign-in-state";

const candidate = {
  verdict: "unclear",
  reading: { decision: "judge", confirmed: true },
  watched: false,
  sent: true,
} as const;

describe("undecidedCandidate", () => {
  it.each([
    [undefined, true],
    ["already-judged", true],
    ["judged-signed-in", true],
    ["judgement-limit", true],
    ["daily-limit", true],
    ["monthly-limit", true],
    ["judged-challenge", false],
    ["judged-rejected", false],
    ["judgement-unanswered", false],
    ["busy", false],
    ["failed", false],
    ["timeout", false],
    ["unreachable", false],
    ["not-connected", false],
    ["device-rejected", false],
    ["invalid-output", false],
    ["conflict", false],
    ["unpaired", false],
    ["unsupported-page", false],
    ["page-limit", false],
    ["unknown-reason", false],
  ])("ADR 0029: reason %s gives completes=%s", (reason, completes) => {
    expect(undecidedCandidate({ ...candidate, reason })).toEqual({
      completes,
      stopHeld: false,
    });
  });

  it.each([
    { watched: true },
    { reading: undefined },
    { reading: { decision: "judge" as const, confirmed: false } },
    { reading: { decision: "continuing" as const, confirmed: true } },
    { reading: { decision: "unknown" as const, confirmed: true } },
    { reading: { decision: "rejected" as const, confirmed: true } },
    { reading: { decision: "signed-in" as const, confirmed: true } },
    { verdict: "retry" as const },
    { verdict: "signed-in" as const },
    { verdict: "rejected" as const },
    { verdict: "challenge" as const },
  ])("does not complete an ineligible page: %j", (change) => {
    expect(undecidedCandidate({ ...candidate, ...change })).toEqual({
      completes: false,
      stopHeld: false,
    });
  });

  it.each([
    undefined,
    "already-judged",
    "judged-signed-in",
    "judgement-limit",
    "daily-limit",
    "monthly-limit",
  ])("never completes a watched page for reason %s", (reason) => {
    expect(undecidedCandidate({ ...candidate, reason, watched: true })).toEqual({
      completes: false,
      stopHeld: false,
    });
    // Before the credential went back (a password or code, or Pateat's passkey answer, on
    // any route: owner, 2026-11-08), only a path judged signed in before completes.
    expect(undecidedCandidate({ ...candidate, reason, sent: false })).toEqual({
      completes: reason === "judged-signed-in",
      stopHeld: false,
    });
    expect(
      judgedCompletionResult({
        verdict: "unclear",
        reason,
        reading: candidate.reading,
        completes: true,
        stopHeld: false,
        route: "passkey",
      }),
    ).toEqual({ result: "authenticated", confirmed: reason === "judged-signed-in" });
  });

  it.each([
    [undefined, false, true],
    ["already-judged", false, true],
    ["judged-signed-in", true, false],
    ["judged-challenge", false, true],
  ])("ADR 0036: a password stop with reason %s", (reason, completes, stopHeld) => {
    expect(undecidedCandidate({ ...candidate, stopAt: 0, reason })).toEqual({
      completes,
      stopHeld,
    });
  });

  it.each(["signed-in", "rejected", "challenge", "retry"] as const)(
    "does not hold a decided or retry verdict %s at a password stop",
    (verdict) => {
      expect(undecidedCandidate({ ...candidate, verdict, stopAt: 0 })).toEqual({
        completes: false,
        stopHeld: false,
      });
    },
  );
});

describe("an optional page after the sign-in (ADR 0065)", () => {
  const optional = { ...candidate, verdict: "optional", route: "password" } as const;
  const outcome = (
    change: Partial<Parameters<typeof undecidedCandidate>[0] & { route: LoginRoute }>,
    again: { decision: SignInDecision; loaded: boolean; path: string } = {
      decision: "judge",
      loaded: true,
      path: "/checkup",
    },
  ) => {
    const input = { ...optional, ...change };
    const { completes, stopHeld } = undecidedCandidate(input);
    const settled = settleCompletion({ completes, stopHeld, again, path: "/checkup" });
    return judgedCompletionResult({ ...input, completes: settled.completes, stopHeld });
  };

  it("completes confirmed once the credential was sent, watched or not", () => {
    for (const change of [{}, { watched: true }])
      expect(outcome(change)).toEqual({ result: "authenticated", confirmed: true });
  });

  it("completes on the passkey route as on the password route, once its answer went back", () => {
    expect(outcome({ route: "passkey" })).toEqual({ result: "authenticated", confirmed: true });
  });

  it("fails closed when a radio button, select or text area was left out", () => {
    expect(undecidedCandidate({ ...optional, inputLeftOut: true }).completes).toBe(false);
    expect(outcome({ inputLeftOut: true })).toEqual({ result: "challenge", confirmed: false });
  });

  it("checks the path only when asked, as for an optional page", () => {
    const undecided = undecidedCandidate(candidate);
    expect(undecided.completes).toBe(true);
    // An undecided page may route on while it is judged (ADR 0029).
    expect(
      settleCompletion({
        ...undecided,
        again: { decision: "judge", loaded: true, path: "/home" },
      }).completes,
    ).toBe(true);
  });

  it("is not known to be signed in before the credential was sent", () => {
    expect(undecidedCandidate({ ...optional, sent: false }).completes).toBe(false);
    expect(outcome({ sent: false })).toEqual({ result: "unknown", confirmed: false });
    expect(outcome({ sent: false, route: "passkey" }).result).toBe("unknown");
  });

  it("holds a login that stops before its missing password, which goes on to its stop", () => {
    expect(undecidedCandidate({ ...optional, stopAt: 0 })).toEqual({
      completes: false,
      stopHeld: true,
    });
    expect(outcome({ stopAt: 0 })).toEqual({ result: "challenge", confirmed: false });
  });

  it("fails closed as a challenge on a page with a sign", () => {
    for (const reading of [
      undefined,
      { decision: "judge" as const, confirmed: false },
      { decision: "continuing" as const, confirmed: true },
      { decision: "unknown" as const, confirmed: true },
      { decision: "rejected" as const, confirmed: true },
      { decision: "signed-in" as const, confirmed: true },
    ])
      expect(outcome({ reading })).toEqual({ result: "challenge", confirmed: false });
  });

  it("fails closed when the fresh reading shows a sign, another path or a field left out", () => {
    expect(outcome({}, { decision: "continuing", loaded: true, path: "/checkup" }).result).toBe(
      "challenge",
    );
    expect(outcome({}, { decision: "judge", loaded: false, path: "/checkup" }).result).toBe(
      "challenge",
    );
    expect(outcome({}, { decision: "judge", loaded: true, path: "/verify" }).result).toBe(
      "challenge",
    );
    const { completes, stopHeld } = undecidedCandidate(optional);
    expect(
      settleCompletion({
        completes,
        stopHeld,
        again: { decision: "judge", loaded: true, path: "/checkup" },
        disabledLeftOut: true,
      }).completes,
    ).toBe(false);
  });
});

describe("settleCompletion", () => {
  it.each([
    [undefined, false],
    [{ decision: "judge", loaded: false }, false],
    [{ decision: "signed-in", loaded: false }, false],
    [{ decision: "judge", loaded: true }, true],
    [{ decision: "signed-in", loaded: true }, true],
    [{ decision: "unknown", loaded: true }, false],
    [{ decision: "continuing", loaded: true }, false],
    [{ decision: "rejected", loaded: true }, false],
  ] as const)("requires a quiet loaded re-reading: %j", (again, completes) => {
    expect(settleCompletion({ completes: true, stopHeld: false, again })).toEqual({
      completes,
      notCompleted: undefined,
    });
  });

  it.each([
    [true, false, true, false, "disabled-left-out"],
    [true, false, false, true, undefined],
    [false, false, true, false, undefined],
    [false, true, false, false, "password-empty"],
    [false, true, true, false, "password-empty"],
  ] as const)(
    "settles candidate=%s stopHeld=%s disabledLeftOut=%s",
    (candidateCompletes, stopHeld, disabledLeftOut, completes, notCompleted) => {
      expect(
        settleCompletion({
          completes: candidateCompletes,
          stopHeld,
          disabledLeftOut,
          again: { decision: "judge", loaded: true },
        }),
      ).toEqual({ completes, notCompleted });
    },
  );

  it("does not report a disabled omission when the re-reading prevents completion", () => {
    expect(
      settleCompletion({
        completes: true,
        stopHeld: false,
        disabledLeftOut: true,
        again: { decision: "continuing", loaded: true },
      }),
    ).toEqual({ completes: false, notCompleted: undefined });
  });
});

describe("judgedCompletionResult", () => {
  const result = {
    verdict: "unclear",
    completes: false,
    stopHeld: false,
    route: "password",
  } as const;

  it.each([
    [{ verdict: "signed-in" }, "authenticated", true],
    [{ completes: true }, "authenticated", false],
    [{ completes: true, reason: "already-judged" }, "authenticated", false],
    [{ completes: true, reason: "judgement-limit" }, "authenticated", false],
    [{ completes: true, reason: "daily-limit" }, "authenticated", false],
    [{ completes: true, reason: "monthly-limit" }, "authenticated", false],
    [{ completes: true, reason: "judged-signed-in" }, "authenticated", true],
    [{ verdict: "rejected" }, "credential-rejected"],
    [{ verdict: "challenge" }, "challenge"],
    [{ reason: "judged-challenge" }, "challenge"],
    [{ reading: { decision: "continuing", confirmed: true } }, "challenge"],
    [{ reading: { decision: "continuing", confirmed: false } }, "unknown"],
    [{ verdict: "retry", reading: { decision: "continuing", confirmed: true } }, "unknown"],
    [{ stopHeld: true }, "challenge"],
    [{}, "unknown"],
    [{ route: "passkey" }, "unknown"],
    [{ route: "passkey", verdict: "rejected" }, "challenge"],
    [{ route: "passkey", verdict: "rejected", rejects: true }, "credential-rejected"],
    [{ route: "passkey", rejects: true }, "unknown"],
    [{ route: "passkey", verdict: "signed-in" }, "authenticated", true],
    [{ stopAt: 0 }, "challenge"],
    [{ stopAt: 0, verdict: "rejected" }, "credential-rejected"],
    [{ stopAt: 0, verdict: "signed-in" }, "authenticated", true],
  ] as const)(
    "selects ADR 0029's outcome: %j → %s (confirmed=%s)",
    (change, expected, confirmed = false) => {
      expect(judgedCompletionResult({ ...result, ...change })).toEqual({
        result: expected,
        confirmed,
      });
    },
  );
});

describe("the page whose `sent` press hid its form (ADR 0029 amendment of 2026-12-24)", () => {
  const judged = {
    reading: candidate.reading,
    completes: false,
    stopHeld: false,
    route: "sent",
    addressOnly: true,
  } as const;

  it("completes nothing, not even on the judge's signed-in, and leaves the rest as it was", () => {
    const signedIn = { ...judged, verdict: "signed-in" } as const;
    expect(judgedCompletionResult(signedIn)).toEqual({ result: "unknown", confirmed: false });
    expect(judgedCompletionResult({ ...signedIn, addressOnly: false })).toEqual({
      result: "authenticated",
      confirmed: true,
    });
    // A page with a sign of another sign-in step is the person's, as an undecided one is.
    expect(
      judgedCompletionResult({ ...signedIn, reading: { decision: "continuing", confirmed: true } }),
    ).toEqual({ result: "challenge", confirmed: false });
    for (const [verdict, result] of [
      ["challenge", "challenge"],
      ["rejected", "credential-rejected"],
      ["unclear", "unknown"],
    ] as const)
      for (const addressOnly of [true, false])
        expect(judgedCompletionResult({ ...judged, verdict, addressOnly })).toEqual({
          result,
          confirmed: false,
        });
    // While only the address was submitted, a page judged rejected refuses no credential.
    expect(judgedCompletionResult({ ...judged, verdict: "rejected", rejects: false })).toEqual({
      result: "challenge",
      confirmed: false,
    });
  });

  it("does not complete on a path judged signed in before", () => {
    expect(
      judgedCompletionResult({
        ...judged,
        verdict: "unclear",
        reason: "judged-signed-in",
        completes: true,
      }),
    ).toEqual({ result: "unknown", confirmed: false });
  });
});

describe("a stop that holds the completion", () => {
  it("names the missing password, but not for a login past its passkey button (ADR 0060)", () => {
    const held = { completes: false, stopHeld: true } as const;
    expect(settleCompletion(held)).toEqual({ completes: false, notCompleted: "password-empty" });
    // Its item may hold a password: the stop is the passkey's, and still holds it.
    expect(settleCompletion({ ...held, passkeyButton: true })).toEqual({
      completes: false,
      notCompleted: undefined,
    });
    expect(
      settleCompletion({
        completes: true,
        stopHeld: true,
        passkeyButton: true,
        again: { decision: "judge", loaded: true },
      }).completes,
    ).toBe(false);
  });
});

// ADR 0029 amendment of 2026-11-28: a page with nothing to describe for the judge.
describe("emptyPageCompletes", () => {
  const empty = {
    reading: { decision: "judge", confirmed: true },
    watched: false,
    sent: true,
    ownDocument: true,
    signInPath: true,
    layersOnly: true,
    fieldsGone: true,
  } as const;

  it("completes a quiet page of click layers in the step's document on its sign-in path", () => {
    expect(emptyPageCompletes(empty)).toBe(true);
  });

  it.each([
    { reading: undefined },
    { reading: { decision: "judge" as const, confirmed: false } },
    { reading: { decision: "signed-in" as const, confirmed: true } },
    { reading: { decision: "continuing" as const, confirmed: true } },
    { reading: { decision: "unknown" as const, confirmed: true } },
    { reading: { decision: "rejected" as const, confirmed: true } },
    { watched: true },
    { stopAt: 0 },
    { stopAt: 1 },
    { sent: false },
    { ownDocument: false },
    { signInPath: false },
    { layersOnly: false },
    { fieldsGone: false },
  ])("does not complete when one condition fails: %j", (change) => {
    expect(emptyPageCompletes({ ...empty, ...change })).toBe(false);
  });
});
