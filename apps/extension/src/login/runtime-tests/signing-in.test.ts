import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveUriMatcher } from "../../vault/site-candidates";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, sender, harness, uriMatch } = createRuntimeTestHarness(fake);

// `signingIn` tells the service of a sign-in as it is made, so that the site's notice of it
// can be closed (ADR 0095): the notice usually arrives before the login is known to end.
describe("a password login's sign-in reports (ADR 0095)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.tabUrls = {};
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
  });
  const states = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.map(
      (attempt) => attempt.state,
    );
  type SigningIn = (login: string, origins: readonly string[]) => void;
  const loginId = () => (fake.state.storage["pateat.login-attempts.v5"] as { id: string }[])[0]!.id;

  it("tells before the submit, not at the fill, and again once signed in", async () => {
    const signingIn = vi.fn<SigningIn>();
    const during: [string, number][] = [];
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string } };
      during.push([step.kind, signingIn.mock.calls.length]);
    };
    const h = harness({}, { signingIn });
    expect(await h.hello(sender())).toEqual({ ok: true });
    await vi.waitFor(() => expect(states()).toEqual(["authenticated"]));
    expect(during).toEqual([
      ["fill", 0],
      ["click", 1],
    ]);
    expect(signingIn.mock.calls).toEqual([
      [loginId(), [origin]],
      [loginId(), [origin]],
    ]);
  });

  it("tells of a frame's own origin first and then its page's", async () => {
    const top = "https://portal.example/account";
    fake.state.tabUrls[1] = top;
    const uris = vi.fn<LiveUriMatcher>(async (_connection, url) => ({
      ok: true,
      data: uriMatch({ targetOrigin: new URL(url).origin }),
    }));
    const signingIn = vi.fn<SigningIn>();
    const h = harness({}, { allowedOrigins: [], uris, signingIn });
    const frame = { frameId: 3, documentId: "frame-document", tab: { id: 1, url: top } };
    expect(await h.hello(sender(frame))).toEqual({ ok: true });
    await vi.waitFor(() => expect(states()).toEqual(["authenticated"]));
    const both = [origin, "https://portal.example"];
    expect(signingIn.mock.calls).toEqual([
      [loginId(), both],
      [loginId(), both],
    ]);
  });

  it("tells of a passkey answered during the login under the login's own ID", async () => {
    const signingIn = vi.fn<SigningIn>();
    const h = harness({}, { signingIn });
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string } };
      if (step.kind !== "fill") return;
      h.login.passkeyAnswered(1, "https://accounts.login.example", "login.example", undefined, {
        incognito: false,
        documentId: "synthetic-document",
      });
    };
    expect(await h.hello(sender())).toEqual({ ok: true });
    await vi.waitFor(() => expect(states()).toEqual(["authenticated"]));
    expect(signingIn.mock.calls).toEqual([
      [loginId(), ["https://accounts.login.example"]],
      [loginId(), [origin]],
      [loginId(), [origin]],
    ]);
  });

  it("signs in and tells `signedIn` all the same when it throws", async () => {
    const signedIn = vi.fn<(tabId: number, origin: string) => void>();
    const h = harness(
      {},
      {
        signedIn,
        signingIn: () => {
          throw new Error("synthetic");
        },
      },
    );
    expect(await h.hello(sender())).toEqual({ ok: true });
    await vi.waitFor(() => expect(states()).toEqual(["authenticated"]));
    expect(signedIn.mock.calls).toEqual([[1, origin]]);
  });
});
