import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  choiceBarred,
  choiceWaitExpires,
  choiceWaitMoved,
  claimChoice,
  endChoiceWait,
  noteChoiceWait,
  settleChoice,
  type ChoiceKey,
} from "./choice-claims";
import type { ChoiceClaim } from "./confirm-state";
import type { Runtime } from "./state";

// The button beside a mailed password's choices is pressed once during a login and once after it,
// and no more in the browser session where the site refused the choices (ADR 0092, third
// amendment of 2026-12-31).
const stored = vi.hoisted(() => ({ value: null as unknown, fails: false }));
vi.mock("wxt/utils/storage", () => ({
  storage: {
    getItem: async () => stored.value,
    setItem: async (_key: string, value: unknown) => {
      if (stored.fails) throw new Error("synthetic storage failure");
      stored.value = structuredClone(value);
    },
  },
}));
const { createConfirmState, MAX_CHOICE_CLAIMS } = await import("./confirm-state");

const key: ChoiceKey = { login: "login-1", during: true, account: "account-1", path: "/choose" };
async function runtime() {
  const confirmFill = createConfirmState();
  await confirmFill.loaded;
  return { confirmFill } as unknown as Runtime;
}
beforeEach(() => {
  stored.value = null;
  stored.fails = false;
});

describe("a claimed press", () => {
  it.each<[string, Partial<ChoiceKey>, string | undefined]>([
    ["the same page", {}, "pressed-before"],
    ["another page during the login", { path: "/choose/again" }, "pressed-before"],
    ["the same page after the login", { during: false }, "pressed-before"],
    ["another page after the login", { during: false, path: "/profile" }, undefined],
    ["the page in another login", { login: "login-2" }, "sent-before"],
    ["another page in another login", { login: "login-2", path: "/profile" }, undefined],
    ["the page of another account", { login: "login-2", account: "account-2" }, undefined],
  ])("bars %s: %#", async (_name, other, barred) => {
    const rt = await runtime();
    expect(await claimChoice(rt, key)).toMatchObject({ state: "sent" });
    expect(choiceBarred(rt, { ...key, ...other })).toBe(barred);
    expect(await claimChoice(rt, { ...key, ...other })).toEqual(
      barred ? undefined : { ...key, ...other, state: "sent" },
    );
  });

  it.each<[ChoiceClaim["state"], string | undefined]>([
    ["passed", undefined],
    ["unsent", undefined],
    ["refused", "refused-before"],
  ])("that %s bars a later login's page, also of a restarted worker", async (state, barred) => {
    const rt = await runtime();
    await settleChoice(rt, (await claimChoice(rt, key))!, state);
    for (const known of [rt, await runtime()]) {
      expect(choiceBarred(known, { ...key, login: "login-2" })).toBe(barred);
      expect(choiceBarred(known, key)).toBe(barred ?? "pressed-before");
    }
  });

  it("is refused where it cannot be kept", async () => {
    const rt = await runtime();
    stored.fails = true;
    expect(await claimChoice(rt, key)).toBeUndefined();
    stored.fails = false;
    // Nothing more is claimed in a session whose record failed.
    expect(await claimChoice(rt, { ...key, path: "/other", login: "login-2" })).toBeUndefined();
  });

  it("of an old login goes for a new one, but none that was refused", async () => {
    const rt = await runtime();
    for (let count = 0; count < MAX_CHOICE_CLAIMS; count++) {
      const path = `/choose/${count}`;
      // eslint-disable-next-line no-await-in-loop
      const claim = await claimChoice(rt, { ...key, path, login: `login-${count}` });
      // eslint-disable-next-line no-await-in-loop
      await settleChoice(rt, claim!, count === 1 ? "passed" : "refused");
    }
    expect(await claimChoice(rt, { ...key, login: "login-new" })).toBeDefined();
    expect(rt.confirmFill.choices).toHaveLength(MAX_CHOICE_CLAIMS);
    expect(choiceBarred(rt, { ...key, path: "/choose/0", login: "login-new-2" })).toBe(
      "refused-before",
    );
    expect(await claimChoice(rt, { ...key, path: "/more", login: "login-more" })).toBeUndefined();
  });
});

describe("a wait for the mail", () => {
  const page = (documentId: string, tabId = 1) => ({ tabId, documentId });
  const late = async (rt: Runtime, documentId: string, login = "login-1") =>
    (await noteChoiceWait(rt, login, page(documentId))).late;
  afterEach(() => void vi.useRealTimers());

  it("is late after another page of the login that ended without its own", async () => {
    const rt = await runtime();
    const first = await noteChoiceWait(rt, "login-1", page("page-1"));
    expect(first.late).toBe(false);
    await endChoiceWait(rt, first.entry, "without");
    const restarted = await runtime();
    expect(await late(rt, "page-2")).toBe(true);
    expect(await late(restarted, "page-2")).toBe(true);
    expect(await late(restarted, "page-3", "login-2")).toBe(false);
  });

  it("is not once the first got its mail", async () => {
    const rt = await runtime();
    const { entry } = await noteChoiceWait(rt, "login-1", page("page-1"));
    await endChoiceWait(rt, entry, "arrived");
    expect(await late(rt, "page-2")).toBe(false);
  });

  it("goes on in the same page for a restarted worker, and is late in another", async () => {
    await noteChoiceWait(await runtime(), "login-1", page("page-1"));
    expect(await late(await runtime(), "page-1")).toBe(false);
    expect(await late(await runtime(), "page-2")).toBe(true);
  });

  it("is not late once the mail of the first can no longer arrive", async () => {
    vi.useFakeTimers();
    const rt = await runtime();
    const { entry } = await noteChoiceWait(rt, "login-1", page("page-1"));
    await choiceWaitExpires(rt, entry, Date.now() + 5 * 60_000);
    await endChoiceWait(rt, entry, "without");
    vi.advanceTimersByTime(5.5 * 60_000);
    expect(await late(await runtime(), "page-2")).toBe(true);
    const other = await runtime();
    vi.advanceTimersByTime(60_000);
    other.confirmFill.waited = other.confirmFill.waited.filter(
      ({ documentId }) => documentId === "page-1",
    );
    expect(await late(other, "page-3")).toBe(false);
  });

  it("that the person ended by hand counts for the next page alone", async () => {
    const rt = await runtime();
    const { entry } = await noteChoiceWait(rt, "login-1", page("page-1"));
    await endChoiceWait(rt, entry, "by-hand");
    choiceWaitMoved(rt, page("page-1"));
    choiceWaitMoved(rt, page("elsewhere", 2));
    choiceWaitMoved(rt, page("page-2"));
    expect(await late(await runtime(), "page-2")).toBe(true);

    const other = await runtime();
    other.confirmFill.waited = [{ ...entry }];
    choiceWaitMoved(other, page("page-2"));
    choiceWaitMoved(other, page("page-3"));
    expect(await late(other, "page-3")).toBe(false);
  });
});
