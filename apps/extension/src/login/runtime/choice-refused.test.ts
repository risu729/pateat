import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginDocument } from "@pateat/contracts";
import { claimChoice, type ChoiceKey } from "./choice-claims";
import {
  choiceLoginRefused,
  choicePressMoved,
  choicesAgain,
  choiceRefusedMessage,
  type ChoicePressed,
} from "./choice-refused";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { LiveDocument, Sender } from "./types";

// What a tab shows after the choices of a mailed password were sent says whether the site took
// them (ADR 0092, third amendment of 2026-12-31).
vi.mock("wxt/utils/storage", () => ({
  storage: { getItem: async () => null, setItem: async () => undefined },
}));
const { createConfirmState } = await import("./confirm-state");

const origin = "https://login.example";
const key: ChoiceKey = { login: "login-1", during: true, account: "account-1", path: "/choose" };
const at = (documentId: string, path: string, site = origin) =>
  ({
    document: { tabId: 1, frameId: 0, documentId, origin: site } as LoginDocument,
    path,
    url: `${site}${path}`,
  }) as LiveDocument;
let rt: Runtime;
const state = () => rt.confirmFill.choices[0]!.state;
beforeEach(async () => {
  rt = {
    confirmFill: createConfirmState(),
    choicePresses: new Map<number, ChoicePressed>(),
    documents: new Map(),
    options: {},
  } as unknown as Runtime;
  await rt.confirmFill.loaded;
  const claim = (await claimChoice(rt, key))!;
  rt.choicePresses.set(1, { id: "press-1", claim, origin, documentId: "choose" });
});

describe("the pages after the choices were sent", () => {
  it("say that they were taken by the first one at another path", () => {
    choicePressMoved(rt, at("choose", "/choose"), false);
    choicePressMoved(rt, at("next", "/choose"), false);
    expect(state()).toBe("sent");
    choicePressMoved(rt, at("home", "/home"), false);
    expect(state()).toBe("passed");
    choicePressMoved(rt, at("other", "/other"), false);
    expect(rt.choicePresses.size).toBe(0);
  });

  it("say that they were refused where one leads back to choices", async () => {
    choicePressMoved(rt, at("error", "/error"), false);
    choicePressMoved(rt, at("again", "/choose"), false);
    expect(state()).toBe("passed");
    await choicesAgain(rt, at("again", "/choose"), key);
    expect(state()).toBe("refused");
  });

  it("say nothing by the choices of a later page or of another account", async () => {
    choicePressMoved(rt, at("home", "/home"), false);
    await choicesAgain(rt, at("home", "/home"), { ...key, account: "account-2" });
    choicePressMoved(rt, at("profile", "/profile"), false);
    await choicesAgain(rt, at("profile", "/profile"), { ...key, path: "/profile", during: false });
    expect(state()).toBe("passed");
    expect(rt.confirmFill.choices).toHaveLength(1);
  });

  it("say that they were refused where the first one asks to sign in", () => {
    choicePressMoved(rt, at("signin", "/signin"), true);
    expect(state()).toBe("refused");
  });

  it("do so also once that page is known to, but not the page of the press or a later one", () => {
    choicePressMoved(rt, at("choose", "/choose"), true);
    expect(state()).toBe("sent");
    choicePressMoved(rt, at("signin", "/signin"), false);
    choicePressMoved(rt, at("signin", "/signin"), true);
    expect(state()).toBe("refused");
  });

  it("may say that they were taken after an alert in place, never after an error", async () => {
    const live = { ...at("choose", "/choose"), token: "token-1" } as LiveDocument;
    rt.documents.set(frameKey(live.document), live);
    const told = { version: 1, type: "login.choice-code.refused", token: "token-1" };
    const from = { tab: { id: 1 }, frameId: 0, documentId: "choose" } as unknown as Sender;
    const pressed = { ...rt.choicePresses.get(1)! };
    await choiceRefusedMessage(rt, { ...told, pressId: "press-1", alert: true }, from);
    expect(state()).toBe("refused");
    choicePressMoved(rt, at("choose", "/choose"), false);
    expect(state()).toBe("refused");
    choicePressMoved(rt, at("home", "/home"), false);
    expect(state()).toBe("passed");

    // The page said it only after its alert.
    rt.choicePresses.set(1, pressed);
    await choiceRefusedMessage(rt, { ...told, pressId: "press-1", alert: true }, from);
    await choiceRefusedMessage(rt, { ...told, pressId: "press-1" }, from);
    choicePressMoved(rt, at("home", "/home"), false);
    expect(state()).toBe("refused");
    // Choices on that page bar its path too.
    await choicesAgain(rt, at("home", "/home"), { ...key, path: "/home" });
    expect(rt.confirmFill.choices.map(({ path, state: is }) => `${path} ${is}`)).toEqual([
      "/choose refused",
      "/home refused",
    ]);
  });

  it.each(["failure-shown", "signed-out"] as const)("may end the login by %s", (reason) => {
    choicePressMoved(rt, at("next", "/next"), false);
    choiceLoginRefused(rt, "login-2", at("next", "/next").document, reason);
    expect(state()).toBe("passed");
    choiceLoginRefused(rt, "login-1", at("next", "/next").document, reason);
    expect(state()).toBe("refused");
  });
});
