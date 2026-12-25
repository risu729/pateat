// An SSO flow through IBMid in the owner's Chrome on 2026-11-21 (build `c2e54686`): after the
// IdP's own login submitted its password, the IdP's risk check
// (`/risk/v3.0/authz/pages/compute`), a page that posts itself on at once, was refused
// `sso-username-unavailable` at 19:26:54 and ended the flow, so its method chooser and TOTP
// page were never read. The tab had moved on to the chooser while the risk page's admission
// read the account's username from the vault.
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
const { ssoAdmit } = await import("../runtime/sso/flow");
const { allowed } = await import("../runtime/plan-2");
const { dropSsoMappings } = await import("../runtime/sso-scope");
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { rp, idp, delivery, idpReadings, identities, harness, idpChild, step, click, fill } =
  ssoReturnFixture(fake, io);

/** The IdP's own login, its password submitted on its sign-in form. */
async function submitted() {
  const h = await harness();
  const form = h.page(idp, "idp-form", "/authsvc", "?PolicyId=password");
  idpReadings.set("idp-form", { kind: "native" });
  const run = idpChild(h, form.live);
  expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
  step(run, [
    ...fill("username"),
    ...click("next"),
    { type: "OBSERVED", result: "continue" },
    ...fill("password"),
    ...click("submit"),
  ]);
  expect(run.metadata.state).toBe("awaiting-result");
  /** The tab's next IdP page, admitted with the IdP's own login. */
  const next = async (documentId: string, path: string, reading: Record<string, unknown>) => {
    idpReadings.set(documentId, reading);
    const shown = h.page(idp, documentId, path, "?PolicyId=" + documentId);
    expect(await ssoAdmit(h.rt, shown.ctx)).toBeUndefined();
    expect(shown.ctx.refuse).not.toHaveBeenCalled();
    run.live = shown.live;
    step(run, [{ type: "NAVIGATED", document: shown.live.document }]);
    expect(await allowed(h.rt, run)).toBeDefined();
    return shown;
  };
  return { h, run, next };
}

describe("an IdP page that posts itself on while it is read", () => {
  for (const moment of ["username", "reading"] as const)
    it(
      "ends nothing, and the method chooser and TOTP page after it are read (tab left at its " +
        moment +
        ")",
      async () => {
        const { h, run, next } = await submitted();
        // The risk check, which posts itself on to the method chooser while it is read.
        idpReadings.set("idp-risk", { kind: "unknown", controls: false });
        const risk = h.page(idp, "idp-risk", "/risk/v3.0/authz/pages/compute", "?txn=1");
        const chooserUrl = idp + "/mfa?PolicyId=macotp";
        const leave = () => {
          fake.state.tabUrls[7] = chooserUrl;
        };
        if (moment === "username")
          vi.mocked(h.rt.fields).mockImplementationOnce(async () => {
            leave();
            return "Synthetic value";
          });
        else {
          const reading = idpReadings.get("idp-risk")!;
          idpReadings.set("idp-risk", {
            get kind() {
              leave();
              return reading["kind"];
            },
            controls: false,
          });
        }
        expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
        expect(risk.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
        expect(h.work.ended).toBe(false);
        expect(h.report).not.toHaveBeenCalledWith(
          expect.objectContaining({ reason: "sso-username-unavailable" }),
        );
        // The method chooser, whose authenticator method the login's own handler presses.
        const chooser = await next("idp-methods", "/mfa", { kind: "unknown", controls: true });
        step(run, [
          { type: "HANDLER", handler: 0, steps: 1, effects: 1, document: chooser.live.document },
          ...click("method"),
        ]);
        // The TOTP page, whose code the login's other handler fills and submits.
        const code = await next("idp-code", "/mfa", { kind: "unknown", controls: true });
        step(run, [
          { type: "HANDLER", handler: 1, steps: 2, effects: 1, document: code.live.document },
          ...fill("code"),
          ...click("verify"),
        ]);
        expect(run.metadata.state).toBe("awaiting-result");
        // The RP's signed-in page completes the flow.
        identities.set("rp-home", "match");
        const home = h.page(rp, "rp-home", "/home");
        expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
        expect(h.work.parent).toMatchObject({ state: "authenticated" });
      },
    );
  it("reads the flow's mapping once while it admits an IdP page", async () => {
    const { h } = await submitted();
    const validate = vi.mocked(h.rt.options.sso!.validate);
    dropSsoMappings(h.rt);
    validate.mockClear();
    idpReadings.set("idp-risk", { kind: "unknown", controls: false });
    const risk = h.page(idp, "idp-risk", "/risk/v3.0/authz/pages/compute", "?txn=1");
    expect(await ssoAdmit(h.rt, risk.ctx)).toBeUndefined();
    expect(validate).toHaveBeenCalledTimes(1);
  });
});

/** Makes the IdP item ask for the master password on the IdP, answered by `answer`. */
async function reprompting(
  h: Awaited<ReturnType<typeof submitted>>["h"],
  answer: () => Promise<"verified" | "closed" | "unavailable">,
) {
  const settings = vi.mocked(h.rt.settings.handle);
  const before = await settings.getMockImplementation()!({ version: 1, type: "settings.get" });
  if (!before.ok) throw new Error("The synthetic settings are unavailable");
  const asked = structuredClone(before);
  asked.snapshot.settings.repromptSites = [
    { hostname: new URL(idp).hostname, includeSubdomains: false },
  ];
  asked.catalog.connections = asked.catalog.connections.map((connection) =>
    connection.id === "idp-vault"
      ? { ...connection, items: connection.items.map((item) => ({ ...item, reprompt: true })) }
      : connection,
  );
  settings.mockImplementation(async () => structuredClone(asked));
  h.work.saved = structuredClone(asked);
  const ask = vi.fn(answer);
  h.rt.options.askMasterPassword = ask;
  return ask;
}
/** The IdP's risk page, admitted where the tab stays on it unless the test moves it. */
async function riskPage() {
  const { h } = await submitted();
  idpReadings.set("idp-risk", { kind: "unknown", controls: false });
  const risk = h.page(idp, "idp-risk", "/risk/v3.0/authz/pages/compute", "?txn=1");
  return { h, risk };
}

describe("an IdP page the tab is still on when its admission fails", () => {
  it("ends the flow when the IdP username cannot be read", async () => {
    const { h, risk } = await riskPage();
    vi.mocked(h.rt.fields).mockResolvedValue(undefined as never);
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({
      ok: false,
      reason: "sso-username-unavailable",
    });
    expect(risk.ctx.refuse).toHaveBeenCalledWith("sso-username-unavailable");
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-username-unavailable" });
  });
  it("ends the flow when the master password's window is closed", async () => {
    const { h, risk } = await riskPage();
    const ask = await reprompting(h, async () => "closed");
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-reprompt-required" });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(risk.ctx.refuse).toHaveBeenCalledWith("sso-reprompt-required");
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-reprompt-required" });
  });
  it("ends the flow when the page cannot be read", async () => {
    const { h, risk } = await riskPage();
    idpReadings.delete("idp-risk");
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-idp-unreadable" });
    expect(risk.ctx.refuse).toHaveBeenCalledWith("sso-idp-unreadable");
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-cancelled" });
  });
});

describe("an IdP page the tab left while it was admitted", () => {
  it("ends the flow when the person closed the master password's window", async () => {
    const { h, risk } = await riskPage();
    // The page posts itself on while the window is open, and the person closes it.
    await reprompting(h, async () => {
      fake.state.tabUrls[7] = idp + "/mfa?PolicyId=macotp";
      return "closed";
    });
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-reprompt-required" });
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-reprompt-required" });
  });
  it("ends the flow at a second failure of the same document, whose URL keeps changing", async () => {
    const { h, risk } = await riskPage();
    let moves = 0;
    vi.mocked(h.rt.fields).mockImplementation(async () => {
      fake.state.tabUrls[7] = idp + "/risk/v3.0/authz/pages/compute?txn=" + (2 + moves++);
      return undefined as never;
    });
    // The first failure, after the URL changed, waits for the page to announce again.
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(risk.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
    expect(h.work.ended).toBe(false);
    // The same document announces at its new URL, and fails again as its URL changes.
    const again = h.page(idp, "idp-risk", "/risk/v3.0/authz/pages/compute", "?txn=2");
    expect(await ssoAdmit(h.rt, again.ctx)).toEqual({
      ok: false,
      reason: "sso-username-unavailable",
    });
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-username-unavailable" });
  });
});

describe("an IdP page that changes while it is read before the IdP's own login began", () => {
  const native = { kind: "native" };
  it("is read by its newer announcement, and an older one's failure does not count", async () => {
    const h = await harness();
    // An IdP's single-page app routes twice while its first reading waits for its form.
    const readings: ((value: unknown) => void)[] = [];
    idpReadings.set("idp-app", {
      then: (resolve: (value: unknown) => void) => void readings.push(resolve),
    });
    const announce = (path: string, search: string) => {
      const page = h.page(idp, "idp-app", path, search);
      return { page, answer: ssoAdmit(h.rt, page.ctx) };
    };
    const first = announce("/start", "");
    await vi.waitFor(() => expect(readings).toHaveLength(1));
    const second = announce("/login", "");
    await vi.waitFor(() => expect(readings).toHaveLength(2));
    // The first reading ends; its page is the one the second announcement reads.
    readings[0]!(native);
    expect(await first.answer).toEqual({ ok: false, reason: "stale-document" });
    expect(h.work.ended).toBe(false);
    // The URL's query changes in place under the second, which asks the page once more.
    fake.state.tabUrls[7] = idp + "/login?step=1";
    readings[1]!(native);
    expect(await second.answer).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(second.page.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
    expect(h.work.ended).toBe(false);
    const third = announce("/login", "?step=1");
    await vi.waitFor(() => expect(readings).toHaveLength(3));
    readings[2]!(native);
    expect(await third.answer).toBeUndefined();
    expect(h.work.ended).toBe(false);
  });
  it("leaves the flow to the next document when it reloads its own URL, once per document", async () => {
    const h = await harness();
    const unloads = {
      then: (_resolve: unknown, reject: (error: Error) => void) =>
        reject(new Error("The message port closed before a response was received.")),
    };
    idpReadings.set("idp-check", unloads);
    const check = h.page(idp, "idp-check", "/login", "");
    expect(await ssoAdmit(h.rt, check.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(h.work.ended).toBe(false);
    idpReadings.set("idp-form", native);
    const form = h.page(idp, "idp-form", "/login", "");
    expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
    // A document that stays and never answers still ends the flow at its second failure.
    const again = h.page(idp, "idp-check", "/login", "");
    expect(await ssoAdmit(h.rt, again.ctx)).toEqual({ ok: false, reason: "sso-idp-unreadable" });
    expect(h.work.ended).toBe(true);
  });
});

describe("a page the tab replaced while it was admitted", () => {
  it.each([
    ["an IdP page", idp, "/stay", "idp:left"],
    ["an RP page after the IdP", rp, "/home", "rp-return:left"],
  ])(
    "ends nothing when %s announces late, with the next page's URL, as that page announces",
    async (_page, origin, path, detail) => {
      const h = await harness();
      h.work.phase = origin === idp ? "at-idp" : "returning-rp";
      const before = h.work.live;
      // The tab already shows the next page, whose URL the late announcement is taken with.
      const late = h.page(origin, "late", path);
      const get = fake.browser.tabs.get;
      let next: ReturnType<typeof h.page> | undefined;
      vi.spyOn(fake.browser.tabs, "get").mockImplementation(async (id: number) => {
        next ??= h.page(origin, "next", path);
        return get(id);
      });
      const answer = await ssoAdmit(h.rt, late.ctx);
      vi.mocked(fake.browser.tabs.get).mockRestore();
      expect(answer).toEqual({ ok: false, reason: "sso-in-progress" });
      expect(late.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", detail);
      expect(h.work.ended).toBe(false);
      expect(h.work.live).toBe(before);
      // The next page is read as if the late one had never announced.
      if (origin === idp) {
        idpReadings.set("next", { kind: "native" });
        expect(await ssoAdmit(h.rt, next!.ctx)).toBeUndefined();
        expect(h.work.live).toBe(next!.live);
      } else {
        identities.set("next", "match");
        expect(await ssoAdmit(h.rt, next!.ctx)).toEqual({ ok: false, reason: "sso-completed" });
      }
    },
  );
  it("ends nothing when an IdP page that already failed once is replaced as it is read", async () => {
    const { h, risk } = await riskPage();
    const compute = "/risk/v3.0/authz/pages/compute";
    vi.mocked(h.rt.fields).mockImplementation(async () => {
      fake.state.tabUrls[7] = idp + compute + "?txn=2";
      return undefined as never;
    });
    // Its one failure that may wait for a page that only changes its own URL.
    expect(await ssoAdmit(h.rt, risk.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    const again = h.page(idp, "idp-risk", compute, "?txn=2");
    let next: ReturnType<typeof h.page> | undefined;
    vi.mocked(h.rt.fields).mockImplementation(async () => {
      next = h.page(idp, "idp-next", compute, "?txn=2");
      return undefined as never;
    });
    expect(await ssoAdmit(h.rt, again.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(again.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
    expect(next).toBeDefined();
    expect(h.work.ended).toBe(false);
  });
  it.each([
    ["ends nothing when the next page announced", true],
    ["ends the flow when the tab is still on the page", false],
  ])("a finite step that could not be pressed %s", async (_name, replaced) => {
    const h = await harness();
    h.work.phase = "at-idp";
    idpReadings.set("idp-stay", { kind: "continue", target: { by: "id", value: "stay" } });
    const stay = h.page(idp, "idp-stay", "/stay");
    const send = delivery.getMockImplementation()!;
    let prepared = 0;
    delivery.mockImplementation(async (tabId, message, options) => {
      if (message["type"] !== "login.sso.prepare") return send(tabId, message, options);
      prepared++;
      if (replaced) h.page(idp, "idp-next", "/stay");
      return undefined;
    });
    expect(await ssoAdmit(h.rt, stay.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(prepared).toBe(1);
    expect(h.work.ended).toBe(!replaced);
    if (replaced) expect(stay.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
    else expect(h.work.endReason).toBe("sso-idp-stopped");
  });
  it("keeps no step in flight when the next page announced before its press", async () => {
    const h = await harness();
    h.work.phase = "at-idp";
    const before = h.work.live;
    idpReadings.set("idp-stay", { kind: "continue", target: { by: "id", value: "stay" } });
    const stay = h.page(idp, "idp-stay", "/stay");
    const send = delivery.getMockImplementation()!;
    const stages: unknown[] = [];
    delivery.mockImplementation(async (tabId, message, options) => {
      if (message["type"] === "login.sso.prepare")
        return { ok: true, url: stay.live.url, destinations: [], handle: "prepared-step" };
      if (message["type"] !== "login.sso.commit") return send(tabId, message, options);
      stages.push(h.work.operation?.stage);
      h.page(idp, "idp-next", "/stay");
      return undefined;
    });
    expect(await ssoAdmit(h.rt, stay.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(stages).toEqual(["intent"]);
    expect(stay.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "idp:left");
    expect(h.work.ended).toBe(false);
    // An unspent step would keep the person's **Log in now** out (`ssoWaiting`).
    expect(h.work.operation).toBeUndefined();
    expect(h.work.live).toBe(before);
  });
  it("leaves an RP page that announces again while it is checked to that announcement", async () => {
    const h = await harness();
    h.work.phase = "returning-rp";
    const first = h.page(rp, "rp-home", "/home");
    const get = fake.browser.tabs.get;
    let again: ReturnType<typeof h.page> | undefined;
    vi.spyOn(fake.browser.tabs, "get").mockImplementation(async (id: number) => {
      again ??= h.page(rp, "rp-home", "/home");
      return get(id);
    });
    const answer = await ssoAdmit(h.rt, first.ctx);
    vi.mocked(fake.browser.tabs.get).mockRestore();
    expect(answer).toEqual({ ok: false, reason: "stale-document" });
    expect(h.work.ended).toBe(false);
    identities.set("rp-home", "match");
    expect(await ssoAdmit(h.rt, again!.ctx)).toEqual({ ok: false, reason: "sso-completed" });
  });
});
