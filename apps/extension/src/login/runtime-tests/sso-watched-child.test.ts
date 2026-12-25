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

const { ssoAdmit, ssoVaultChanged } = await import("../runtime/sso/flow");
const { allowed } = await import("../runtime/plan-2");
const { settingsChanged } = await import("../runtime/messages");
const { change } = await import("../runtime/attempt");
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { idp, idpReadings, harness, idpChild, step, click, fill } = ssoReturnFixture(fake, io);

// An IdP login whose policy check checks its flow's full scope only at the end (ADR 0026,
// amendment of 2026-11-30, #1879) still plans nothing once its flow is gone.
describe("a watched IdP login whose flow a settings save ends", () => {
  it("is not planned natively after the flow ends during its policy check", async () => {
    const h = await harness();
    const form = h.page(idp, "idp-form", "/authsvc", "?PolicyId=synthetic");
    idpReadings.set("idp-form", { kind: "native" });
    const run = idpChild(h, form.live);
    expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
    step(run, [...fill("username"), ...click("next"), { type: "OBSERVED", result: "continue" }]);
    step(run, [
      ...fill("password"),
      ...click("submit"),
      { type: "OBSERVED", result: "unknown", document: form.live.document } as never,
    ]);
    await ssoVaultChanged(h.rt);
    expect(run.metadata.watch).toBeDefined();
    expect(await allowed(h.rt, run)).toBeDefined();
    // A save of something the flow depends on: the flow ends while the watched login's own
    // policy check, started by the same notice, is under way.
    const settings = vi.mocked(h.rt.settings.handle);
    const before = await settings.getMockImplementation()!({ version: 1, type: "settings.get" });
    if (!before.ok) throw new Error("No settings");
    const next = structuredClone(before);
    next.snapshot.revision += 1;
    next.snapshot.settings.pagePermissionDefaults = {
      "sign-in": "fill",
      confirm: "fill",
      "personal-details": "fill",
    };
    settings.mockImplementation(async () => structuredClone(next));
    const report = vi.mocked(h.rt.options.report!);
    report.mockClear();
    settingsChanged(h.rt, "saved");
    await vi.waitFor(() => expect(h.work.ended).toBe(true));
    await vi.waitFor(() => expect(report).toHaveBeenCalled());
    for (let turn = 0; turn < 50; turn += 1)
      // oxlint-disable-next-line no-await-in-loop -- lets the policy check finish
      await new Promise((resolve) => setTimeout(resolve, 1));
    expect(h.work.endReason).toBe("sso-settings-changed");
    // The login keeps its watch, with no plan of the IdP page's own account choice.
    expect(run.metadata).toMatchObject({ state: "reconciling", outcome: "unknown-submit" });
    expect(report.mock.calls.map(([entry]) => entry)).toEqual([
      expect.objectContaining({ type: "attempt", reason: "sso-settings-changed" }),
    ]);
  });

  it("ends at a failure the IdP shows, with its flow, and holds neither origin", async () => {
    const h = await harness();
    const form = h.page(idp, "idp-form", "/authsvc", "?PolicyId=synthetic");
    idpReadings.set("idp-form", { kind: "native" });
    const run = idpChild(h, form.live);
    expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
    step(run, [...fill("username"), ...click("next"), { type: "OBSERVED", result: "continue" }]);
    step(run, [...fill("password"), ...click("submit")]);
    await change(h.rt, run, {
      type: "OBSERVED",
      result: "failure",
      document: form.live.document,
    } as never);
    expect(run.metadata).toMatchObject({
      state: "blocked",
      outcome: "unknown-submit",
      failureShown: true,
    });
    expect(run.metadata.watch).toBeUndefined();
    expect(run.metadata.settled).toBeUndefined();
    await vi.waitFor(() => expect(h.work.ended).toBe(true));
  });
});
