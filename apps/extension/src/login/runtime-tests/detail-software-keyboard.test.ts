import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, snapshotId, target, recipe, userId, sender, harness } =
  createRuntimeTestHarness(fake);

// A page that asks for a card's PIN after the password and takes it only from the keys it draws,
// submitting it at its last key, as a PIN pad does (ADR 0067 amendment of 2026-12-31).
const { completion: _unlearned, ...unlearned } = recipe;
const asking = parseLoginRecipe({
  ...unlearned,
  completion: [{ target: target("logout") }],
  handlers: [
    {
      kind: "detail",
      path: "/signin",
      fields: [{ detail: "pin", target: target("wanted") }],
      target: target("confirm"),
    },
  ],
});
type Operation = {
  attemptId: string;
  operationId: string;
  step: { kind: string; fields?: { slot: string }[]; target?: { value: string } };
};

afterEach(() => {
  for (const listener of fake.state.removed.splice(0)) listener(1);
});
beforeEach(() => {
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
  fake.state.tabUrls = {};
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.onExecute = undefined;
  fake.state.executeReply = undefined;
  fake.state.present = new Set(["password", "login"]);
  fake.state.unusable = new Set();
  fake.state.gone = new Set();
  fake.state.extracted = {};
});

const attempts = () => fake.state.storage["pateat.login-attempts.v5"];
const clicked = () =>
  fake.state.messages.flatMap((entry) => {
    if (entry.type !== "login.execute") return [];
    const { step } = (entry as unknown as { operation: Operation }).operation;
    return step.kind === "click" ? [step.target?.value] : [];
  });

it.each([
  ["answers that the page submitted it", false],
  ["is replaced by the next page", true],
])(
  "counts a PIN its page submits at the last key as submitted when the fill %s",
  async (_, gone) => {
    const h = harness(
      {
        detailLinks: [
          {
            origin,
            provider: "bitwarden",
            server: "cloud-us",
            userId,
            itemId,
            detail: "pin",
            source: { itemId, field: { custom: "PIN" } },
          },
        ],
      },
      {
        custom: [{ name: "PIN", kind: "hidden" }],
        passkeys: async () => ({ passkey: false, discoverable: false }),
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === `custom.${snapshotId}.0` ? "0194" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(asking);
    let filled = false;
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as Operation;
      if (operation.step.kind === "click") {
        fake.state.present = new Set(["wanted", "confirm"]);
        return;
      }
      if (operation.step.fields?.[0]?.slot !== "detail") return;
      const press = {
        version: 1,
        type: "login.keypad.press",
        token: "synthetic-token",
        attemptId: operation.attemptId,
        operationId: operation.operationId,
      };
      expect(await h.login.handle(press, sender())).toBe(true);
      fake.state.present = new Set(["logout"]);
      fake.state.observedPath = "/home";
      filled = true;
      if (gone) await new Promise(() => undefined);
      fake.state.executeReply = { ok: false, reason: "submitted", mutation: "possible" };
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(filled).toBe(true), { timeout: 5_000 });
    if (gone) expect(await h.hello({ documentId: "next-page" })).toEqual({ ok: true });
    await vi.waitFor(
      () => expect(attempts()).toMatchObject([{ state: "authenticated", submissions: 2 }]),
      { timeout: 10_000 },
    );
    // The handler's own button is never pressed after the page submitted the PIN itself.
    expect(clicked()).toEqual(["login"]);
  },
);
