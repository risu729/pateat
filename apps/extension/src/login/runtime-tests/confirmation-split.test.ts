// A confirmation page's fill (ADR 0035 delivery 3) of an identifier split over several
// inputs (ADR 0089): a value its boxes cannot take never reaches the page. Synthetic recipe
// and values.
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const { recipe, target, confirmations, authenticated, configure, announce, settled } =
  confirmationFixture(fake);

const split = parseLoginRecipe({
  ...recipe,
  id: "synthetic-confirm-split",
  pageKind: "confirm",
  slots: ["username"],
  steps: [
    {
      kind: "fill",
      path: "/confirm",
      fields: [{ slot: "username", target: target("password"), split: [4, 4, 5] }],
    },
    { kind: "click", path: "/confirm", target: target("login"), purpose: "submit" },
  ],
});

// Capital letters past F, as a stored id (hex) or time (digits) can contain any digits.
const parts = ["QXRT", "KWZM", "PJHNV"];

describe("a confirmation fill of a split identifier", () => {
  it.each([
    ["sends an identifier the boxes take", parts.join("-"), 1],
    ["never sends one they cannot take", `${parts.join("-")}Y`, 0],
  ] as const)("%s", async (_name, username, sent) => {
    const { h } = await authenticated({ username: true });
    configure(h, split);
    h.fields.mockImplementation(async (read) =>
      read.fieldId === "login.username" ? username : "synthetic-secret",
    );
    expect(await announce(h)).toMatchObject({ reason: "confirm-fill" });
    await settled(h);
    expect(confirmations()).toHaveLength(sent);
    if (sent)
      expect(confirmations()[0]).toMatchObject({
        operation: { step: { fields: [{ slot: "username", split: [4, 4, 5] }] } },
      });
    // No part of the value is ever logged.
    const stored = JSON.stringify(fake.state.storage).toUpperCase();
    for (const part of parts) expect(stored).not.toContain(part);
  });
});
