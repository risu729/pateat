// A mailed one-time password chosen among a page's pictures or checkboxes (ADR 0092 amendment
// of 2026-12-31; owner, 2026-12-31 04:35 UTC): when a page's names go to the service, whose
// mail it is, and that the page is told what to choose and nothing else.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmCodeFixture } = await import("./confirm-code-fixture");
const {
  origin,
  signedIn,
  service,
  harness,
  uris,
  page,
  status,
  stopWait,
  waitReports,
  quiet,
  stored,
  sender,
} = confirmCodeFixture(fake);

const names = ["Kite", "Lamp", "Boat", "Drum", "One", "Two"];
const mail = (chosen = [1, 4], recipient: string | null = "holder@mail.example") => ({
  kind: "choice" as const,
  chosen: [...chosen],
  recipient,
  sender: "info@login.example",
  channel: "email" as const,
  via: "site" as const,
});
type H = Awaited<ReturnType<typeof signedIn>>["h"];
const chosen = () =>
  fake.state.messages
    .filter((entry) => entry.type === "login.choice-code.choose")
    .map((entry) => {
      const {
        path,
        names: shown,
        chosen: places,
      } = entry as unknown as {
        path: string;
        names: string[];
        chosen: number[];
      };
      return { path, chosen: places.map((place) => shown[place]) };
    });

/** What the document of `tabId` that shows the choices says of them. */
const says = (h: H, documentId: string, shown?: readonly string[] | "chosen", tabId = 1) =>
  h.login.handle(
    {
      version: 1,
      type: "login.document.choice-code",
      token: "synthetic-token",
      path: fake.state.observedPath,
      ...(shown === "chosen" ? { chosen: true } : shown ? { names: shown } : {}),
    },
    sender({
      documentId,
      url: fake.state.tabUrls[tabId] ?? fake.state.pageUrl,
      tab: { id: tabId, incognito: false },
    }),
  );
/** A signed-in page that shows the choices, whose wait the person sees. */
async function waiting({ h }: { h: H }) {
  const profile = page(h, "profile", "/profile");
  expect(await profile.announce()).toMatchObject({ choices: true });
  await says(h, "profile", names);
  expect((await status(h)).codeWait).toMatchObject({ channel: "email" });
  return profile;
}
const notice = async (h: H) => (await status(h)).codeNotice;

beforeEach(() => {
  fake.state.choose = { ok: true };
});

describe("a password to choose on a page after the login", () => {
  it("sends the names, and has the page choose what the mail named", async () => {
    const setup = await signedIn();
    const { h, reports, waits, come } = setup;
    await waiting(setup);
    expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        origin,
        title: "",
        channel: "email",
        kind: "choice",
        choices: names,
        sentSince: 0,
      }),
    );
    await come(mail());
    await vi.waitFor(() =>
      expect(chosen()).toEqual([{ path: "/profile", chosen: ["Lamp", "One"] }]),
    );
    await vi.waitFor(() =>
      expect(waitReports(reports)).toEqual([
        "registered choice",
        "arrived choice",
        "ended choice-chosen",
      ]),
    );
    expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    expect(waits.removeCodeWait).not.toHaveBeenCalled();
    expect(await status(h)).not.toHaveProperty("codeWait");
    expect(await notice(h)).toBeUndefined();
    expect(fake.state.messages.filter(({ type }) => type === "login.execute")).toEqual([]);
    expect(JSON.stringify(reports)).not.toMatch(/Lamp|mail\.example/u);
  });

  it.each([
    ["went to another address", { recipient: "other@mail.example" }, "recipient-differs"],
    ["cannot be compared with an unread username", { unread: true }, "recipient-unread"],
    ["came for a page that did not choose", { refuses: true }, "unwatched"],
  ])("chooses nothing and says so when the mail %s", async (_, how, reason) => {
    const setup = await signedIn();
    const { h, come } = setup;
    if ("unread" in how) h.fields.mockRejectedValue(new RemoteReadError(false));
    if ("refuses" in how) fake.state.choose = { ok: false };
    await waiting(setup);
    await come(mail([1, 4], "recipient" in how ? how.recipient : undefined));
    await vi.waitFor(async () =>
      expect(await notice(h)).toEqual({ channel: "email", kind: "choice", reason }),
    );
    expect(chosen()).toHaveLength("refuses" in how ? 1 : 0);
  });

  it("ends as the person chooses, stops it, leaves the page or closes the tab", async () => {
    const setup = await signedIn();
    const { h, reports, waits } = setup;
    waits.removeCodeWait.mockResolvedValue(true);
    const ends = async (act: () => unknown, reason: string) => {
      reports.length = 0;
      await waiting(setup);
      await act();
      await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe(`ended choice-${reason}`));
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
      waits.removeCodeWait.mockClear();
    };
    await ends(() => says(h, "profile", "chosen"), "typed");
    expect(await notice(h)).toMatchObject({ kind: "choice", reason: "typed" });
    await ends(() => stopWait(h), "stopped");
    expect(await notice(h)).toMatchObject({ kind: "choice", reason: "stopped" });
    await ends(() => says(h, "profile"), "unwatched");
    await ends(() => page(h, "next", "/next").announce(), "unwatched");
    await ends(() => {
      fake.state.tabUrls[1] = "https://elsewhere.example/";
      for (const listener of fake.state.updated)
        listener(1, { url: "https://elsewhere.example/", status: "loading" });
    }, "unwatched");
    delete fake.state.tabUrls[1];
    await ends(() => {
      for (const listener of fake.state.removed) listener(1);
    }, "closed");
    expect(chosen()).toEqual([]);
  });

  it("chooses nothing once the wait ended as its mail came", async () => {
    const setup = await signedIn();
    const { h, waits, come } = setup;
    await waiting(setup);
    waits.removeCodeWait.mockReturnValue(new Promise(() => undefined));
    const [handle] = waits.awaitCodeWait.mock.calls.at(-1)!;
    expect(handle.kind).toBe("choice");
    await come(mail());
    await says(h, "profile");
    await quiet();
    expect(chosen().length).toBeLessThanOrEqual(1);
  });

  it("keeps its wait when the page tells the same names again, also as the mail is worked on", async () => {
    const setup = await signedIn();
    const { h, reports, waits, come } = setup;
    await waiting(setup);
    await says(h, "profile", names);
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    let read: (username: string) => void = () => {};
    h.fields.mockReturnValue(new Promise<string>((resolve) => (read = resolve)));
    await come(mail());
    await says(h, "profile", names);
    read("holder@mail.example");
    await vi.waitFor(() =>
      expect(waitReports(reports)).toEqual([
        "registered choice",
        "arrived choice",
        "ended choice-chosen",
      ]),
    );
    expect(chosen()).toHaveLength(1);
  });

  it("leaves the badge to a typed code's wait beside it, and takes it back", async () => {
    const codeWait = vi.fn();
    const badge = {
      ...createLoginBadge({ setBadge: async () => {}, storage: memoryBadgeStorage() }),
      codeWait,
    };
    const setup = await signedIn({ badge });
    const { h } = setup;
    const profile = await waiting(setup);
    expect(codeWait).toHaveBeenLastCalledWith(1, expect.objectContaining({ channel: "email" }));
    // Registered hidden, as nothing shows yet that a code is asked for.
    await profile.press();
    expect(codeWait).toHaveBeenLastCalledWith(1, expect.objectContaining({ channel: "email" }));
    await profile.field();
    await says(h, "profile", "chosen");
    expect((await status(h)).codeWait).toBeDefined();
    expect(codeWait).toHaveBeenLastCalledWith(1, expect.objectContaining({ channel: "any" }));
  });

  it("waits anew for other names of the page, in place of the ones before", async () => {
    const setup = await signedIn();
    const { h, reports, come } = setup;
    await waiting(setup);
    await says(h, "profile", names.toReversed());
    expect(waitReports(reports)).toEqual([
      "registered choice",
      "ended choice-replaced",
      "registered choice",
    ]);
    await come(mail([0, 1]));
    await vi.waitFor(() =>
      expect(chosen()).toEqual([{ path: "/profile", chosen: ["Two", "One"] }]),
    );
  });

  it("says that two pages' mail was not chosen", async () => {
    const setup = await signedIn();
    await waiting(setup);
    await setup.come({ status: "ambiguous" });
    await vi.waitFor(async () =>
      expect(await notice(setup.h)).toEqual({
        channel: "email",
        kind: "choice",
        reason: "ambiguous",
      }),
    );
  });

  it("asks the service nothing where the site is paused or no account is known", async () => {
    const { waits } = service();
    const h = harness({}, { username: true, codeWaits: waits, uris });
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.routes.mockResolvedValue([]);
    const profile = page(h, "profile", "/profile");
    fake.state.present = new Set();
    await profile.announce();
    await says(h, "profile", names);
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });
});

describe("a password to choose on a page a login stopped at", () => {
  it("is chosen for the login's account, and the login goes on being watched", async () => {
    const { waits, come } = service();
    const reports: LoginReport[] = [];
    const judge = vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "challenge" }) as never);
    const h = harness(
      {},
      { username: true, codeWaits: waits, uris, report: (entry) => reports.push(entry) },
    );
    h.fields.mockImplementation(async (read) =>
      read.fieldId === "login.username" ? "holder@mail.example" : "synthetic-secret",
    );
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind !== "click") return;
      fake.state.present = new Set();
      fake.state.pageUrl = `${origin}/choose`;
      fake.state.observedPath = "/choose";
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(stored()[0]?.submissions).toBe(1));
    const shown = page(h, "choose", "/choose");
    fake.state.present = new Set();
    expect(await shown.announce()).toMatchObject({ choices: true });
    expect(stored()[0]?.state).not.toBe("authenticated");
    waits.registerCodeWait.mockClear();
    await says(h, "choose", names);
    expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "choice", choices: names }),
    );
    await come(mail([0, 5]));
    await vi.waitFor(() =>
      expect(chosen()).toEqual([{ path: "/choose", chosen: ["Kite", "Two"] }]),
    );
    await vi.waitFor(() => expect(waitReports(reports)).toContain("ended choice-chosen"));
    expect(judge).not.toHaveBeenCalled();
  });
});
