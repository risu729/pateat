// The identity provider's own login inside a running SSO flow, which the person's one-time
// login does not replace: the flow goes on with its result (ADR 0026, ADR 0088).
import { describe, expect, it, vi } from "vitest";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { manualOffer } = await import("../runtime/manual");
const { recordKey } = await import("../runtime/steps");
const { idp, harness, idpChild } = ssoReturnFixture(fake, io);

describe("Log in now while an SSO flow waits at the identity provider", () => {
  it.each([
    ["is watched after a challenge", { state: "watching", outcome: "challenge" }],
    ["settled as unknown", { state: "reconciling", outcome: "unknown-submit", settled: true }],
  ] as const)("is refused while the provider's login %s", async (_label, ended) => {
    const h = await harness();
    // Its request ended once the flow began.
    h.rt.manualStarts.delete(7);
    const { live } = h.page(idp, "idp-approve", "/approve");
    const run = idpChild(h, live);
    run.metadata = {
      ...run.metadata,
      ...ended,
      watch: { since: Date.now(), documentId: "idp-approve", pages: 0 },
    };
    h.rt.persisted.set(recordKey(7, idp), run.metadata);
    expect(await manualOffer(h.rt, 7)).toMatchObject({ targets: [], reason: "login-running" });
    expect(h.work.ended).toBe(false);
    expect(h.rt.attempts.get(7)).toBe(run);

    // Once the flow is over, its login is one like any other: only its account is looked up.
    h.work.ended = true;
    expect(await manualOffer(h.rt, 7)).not.toMatchObject({ reason: "login-running" });
  });
});
