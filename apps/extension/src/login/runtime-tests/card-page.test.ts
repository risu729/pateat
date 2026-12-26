import type { LocalSettings, LoginFieldTarget, LoginOperation } from "@pateat/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceTransport } from "../../service/transport";
import type { CardFillLine } from "../card-deliver";
import type { CardFillResponse, CardSectionResponse } from "../card-fill-wire";
import { createBrowserEvent } from "./browser-event";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const { createCardFormsRuntime } = await import("../card-forms-runtime");
const {
  harness,
  origin,
  itemId,
  connectionId,
  sessionKey,
  popup,
  stored,
  confirmations,
  uris,
  target,
  configure,
  announce,
  settled,
} = confirmationFixture(fake);

// ADR 0035 amendment of 2026-12-25, with the worker's two runtimes wired to each other as
// the background wires them: the logins (`createLoginRuntime`) and the card forms
// (`createCardFormsRuntime`). Only the page, the vault's values and the service's
// judgements are synthetic. The background's own lines are `cardPage` and `login.card`.

const TAB = 1;
const cardId = "80000000-0000-4000-8000-0000000000c1";
const extraItems = [
  {
    id: cardId,
    custom: [],
    note: true as const,
    builtin: ["card.number", "card.expMonth", "card.expYear", "card.code"].map((id) => ({
      id,
      label: id,
      kind: "text" as const,
    })),
  },
];
const CARD: Record<string, string> = {
  "card.number": "4111111111111111",
  "card.expMonth": "4",
  "card.expYear": "2031",
  "card.code": "123",
};
const twoValues = {
  ok: true,
  values: [
    { kind: "text", value: "04/31" },
    { kind: "text", value: "123" },
  ],
};

/**
 * The page the tab shows: its document, its security code input's ID, whether that input's
 * own texts hint at a code, its heading, and whether it shows the form at all.
 */
const FORM = { code: "cvc", hinted: true, heading: "Confirm it is you", form: true };
let shown = { documentId: "none", ...FORM };
/** What the worker told the page's documents about cards, and gave them. */
let told: { type: string; documentId: string; fillId?: string; granted?: unknown }[] = [];
/** The worker as it runs now; a restart replaces it. */
let cards: ReturnType<typeof createCardFormsRuntime>;

const from = (documentId = shown.documentId) =>
  ({
    id: "synthetic-extension",
    tab: { id: TAB, url: fake.state.pageUrl, incognito: false },
    frameId: 0,
    documentId,
    origin,
    url: fake.state.pageUrl,
  }) as never;

/** The page's content script, for the messages about cards. */
async function cardDocument(message: Record<string, unknown>, documentId: string) {
  if (documentId !== shown.documentId) throw new Error("Receiving end does not exist.");
  const entry: (typeof told)[number] = {
    type: message["type"] as string,
    documentId,
    ...(message["fillId"] ? { fillId: message["fillId"] as string } : {}),
  };
  told.push(entry);
  if (entry.type === "card.describe")
    return {
      ok: true,
      document: "top",
      observation: {
        version: 1,
        origin,
        path: new URL(fake.state.pageUrl).pathname,
        language: "en",
        headings: [shown.heading],
        complete: true,
        candidates: ["exp", shown.code].map((id, at) => ({
          id: `c${at + 1}`,
          role: "text",
          target: target(id),
        })),
      },
    };
  if (entry.type === "card.ask") {
    const page = { version: 1, type: "card.page", hint: shown.form, asked: true };
    void cards.handle(page, from(documentId));
    return true;
  }
  if (entry.type === "card.code") {
    const values = (key: string) =>
      (message[key] as LoginFieldTarget[]).map((field) => JSON.stringify(field));
    return {
      ok: true,
      same: values("fields").some((field) => values("codes").includes(field)),
      hinted: shown.hinted && values("fields").includes(JSON.stringify(target(shown.code))),
    };
  }
  if (entry.type !== "card.fill.document") return { ok: true };
  entry.granted = await cards.handle(
    {
      version: 1,
      type: "card.fill.authorize",
      fillId: entry.fillId,
      destinations: [],
      lengths: [5, 4],
    },
    from(documentId),
  );
  return (entry.granted as { ok: boolean }).ok
    ? { ok: true }
    : { ok: false, reason: "not-authorized" };
}

const judgement = {
  kind: "result" as const,
  ms: 1,
  result: {
    version: 1 as const,
    status: "judged" as const,
    purpose: "verification" as const,
    details: [
      { candidate: "c1", field: "card-expiry" as const, format: "mm/yy" as const },
      { candidate: "c2", field: "card-code" as const },
    ],
  },
};

/** Starts a worker: its login runtime and its card forms, each told of the other. */
function worker(settings: Partial<LocalSettings> = {}) {
  // The listeners of the worker before it went with it.
  fake.browser.tabs.onUpdated.clear();
  const h = harness(settings, {
    uris,
    extraItems,
    cardPage: {
      ready: (tabId) => own.ready(tabId),
      holdsCode: (document, fields) => own.holdsCode(document, fields),
    },
  });
  const reads: string[] = [];
  const lines: CardFillLine[] = [];
  const judge = vi.fn<ServiceTransport["judgeCardForm"]>(async () => judgement as never);
  const choose = vi.fn<ServiceTransport["judgeCardChoice"]>(async () => ({
    kind: "result",
    ms: 1,
    result: { version: 1, status: "abstained", reason: "no-match" },
  }));
  const own = createCardFormsRuntime({
    settings: h.store as never,
    settingsSaved: () => undefined,
    pause: h.login.pauseOf,
    service: {
      connection: async () =>
        ({ origin: "https://service.example.test", credential: "synthetic" }) as never,
    },
    judgeCardForm: judge,
    judgeCardChoice: choose,
    report: () => undefined,
    fields: async ({ fieldId }) => {
      reads.push(fieldId);
      return CARD[fieldId];
    },
    askMasterPassword: async () => "unavailable",
    reportFill: (line) => lines.push(line),
    login: h.login.card,
    badge: { card: () => undefined },
    openVaults: async () => new Set(),
  });
  cards = own;
  return { h, reads, lines, judge, choose };
}
type Worker = ReturnType<typeof worker>;

/** The tab loads `documentId` at `path`, and its content script reports the card inputs. */
async function load(documentId: string, path = "/card-check") {
  fake.emitUpdated(TAB, { status: "loading", url: `${origin}${path}` });
  fake.state.pageUrl = `${origin}${path}`;
  fake.state.observedPath = path;
  shown = { ...shown, documentId };
  // A page may load more than once in Chrome's words; each document announces itself once.
  fake.emitUpdated(TAB, { status: "loading" });
  fake.emitUpdated(TAB, { status: "complete" });
  cards.documentShown(from());
  if (shown.form) await cards.handle({ version: 1, type: "card.page", hint: true }, from());
}
/** The tab counts as one no card was filled in yet, as a new one is, its fills moved to another; its login stands. */
const freshTab = () => cards.tabReplaced(TAB + 1, TAB);
const ensure = async () =>
  (
    (await cards.handle(
      { version: 1, type: "card.ensure", tabId: TAB },
      popup as never,
    )) as CardSectionResponse
  ).section;
const press = () =>
  cards.handle(
    {
      version: 1,
      type: "card.fill",
      tabId: TAB,
      documentId: shown.documentId,
      connectionId,
      itemId: cardId,
    },
    popup as never,
  ) as Promise<CardFillResponse>;
const fills = () => told.filter((entry) => entry.type === "card.fill.document");
const submit = () =>
  cards.handle({ version: 1, type: "card.fill.submitted", fillId: fills().at(-1)!.fillId }, from());
const links = (run: Worker) =>
  (run.h.settings.settings.detailLinks ?? []).map((link) => [
    link.origin,
    link.itemId,
    link.detail,
    link.source.itemId,
  ]);
const linked = [
  [origin, itemId, "card-expiry", cardId],
  [origin, itemId, "card-code", cardId],
];

/** Logs in to the site in the tab, with `during` run right after the login's submission. */
async function signIn({ h }: Worker, during?: () => Promise<void>) {
  fake.state.onExecute = async (message) => {
    if ((message["operation"] as LoginOperation).step.kind !== "click") return;
    await during?.();
    fake.state.present = new Set(["authenticated"]);
  };
  expect(await h.hello()).toEqual({ ok: true });
  await vi.waitFor(() => expect(stored()[0]).toMatchObject({ state: "authenticated" }));
  await settled(h);
  await vi.waitFor(() =>
    expect(fake.state.session[sessionKey]).toMatchObject({
      proofs: [expect.objectContaining({ itemId })],
    }),
  );
  fake.state.onExecute = undefined;
}

/** The tab shows the site's sign-in page again and logs in anew, as {@link signIn} does. */
async function signInAgain(run: Worker, during?: () => Promise<void>) {
  const { h } = run;
  shown.form = false;
  await load("sign-in-again", "/signin");
  fake.state.present = new Set(["password", "login"]);
  fake.state.onExecute = async (message) => {
    if ((message["operation"] as LoginOperation).step.kind !== "click") return;
    await during?.();
    fake.state.present = new Set(["authenticated"]);
  };
  expect(await h.hello({ documentId: "sign-in-again" })).toEqual({ ok: true });
  await vi.waitFor(() => expect(stored()[0]).toMatchObject({ state: "authenticated" }));
  await settled(h);
  fake.state.onExecute = undefined;
  shown.form = true;
}
/** The two saved links, as an earlier login's choice left them. */
const chosen = (): Partial<LocalSettings> => ({
  detailLinks: (
    [
      ["card-expiry", "card.expMonth"],
      ["card-code", "card.code"],
    ] as const
  ).map(([detail, field]) => ({
    origin,
    provider: "bitwarden" as const,
    server: "cloud-us" as const,
    userId: "70000000-0000-4000-8000-000000000001",
    itemId,
    detail,
    source: { itemId: cardId, field },
  })),
});

const event = () => createBrowserEvent<never[]>();
const send = fake.browser.tabs.sendMessage;
beforeEach(() => {
  shown = { documentId: "none", ...FORM };
  told = [];
  Object.assign(fake.browser, {
    alarms: { create: async () => undefined, clear: async () => true, onAlarm: event() },
    commands: { onCommand: event() },
  });
  vi.spyOn(fake.browser.tabs, "sendMessage").mockImplementation(async (tabId, message, options) =>
    String(message["type"]).startsWith("card.")
      ? cardDocument(message, options?.documentId ?? shown.documentId)
      : send(tabId, message, options),
  );
});
afterEach(() => {
  fake.state.tabUrls = {};
});

describe("a card verification form after a login, in the worker", () => {
  it("is filled by the card chosen once, until the site refuses it", async () => {
    const run = worker();
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    // No card is chosen yet, so opening the page fills nothing.
    expect(await ensure()).toMatchObject({
      ready: true,
      verify: { login: "Synthetic item" },
      destinations: [{ host: "login.example", details: ["card-expiry", "card-code"] }],
    });
    expect(fills()).toEqual([]);
    await expect(press()).resolves.toMatchObject({ ok: true, remembered: "saved" });
    expect(fills()).toMatchObject([{ documentId: "check-1", granted: twoValues }]);
    expect(links(run)).toEqual(linked);

    // In this tab a later form, as after a reload, is left to the person's Fill.
    await load("check-again");
    expect(await ensure()).toMatchObject({ ready: true, verify: { linked: true } });
    expect(links(run)).toEqual(linked);
    expect(fills()).toHaveLength(1);

    // In another the two values go in by themselves, with no further judgement.
    freshTab();
    await load("check-2");
    await vi.waitFor(() => expect(fills()).toHaveLength(2));
    await vi.waitFor(() =>
      expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto" }),
    );
    expect(fills()[1]).toMatchObject({ documentId: "check-2", granted: twoValues });
    expect(await ensure()).toMatchObject({
      preselect: { itemId: cardId, by: "linked" },
      verify: { linked: true, filled: true },
    });
    expect(run.judge).toHaveBeenCalledOnce();

    // The person submits them and the site asks again.
    await submit();
    await load("check-3");
    await vi.waitFor(() => expect(links(run)).toEqual([]));
    expect(run.h.store.update.mock.calls.at(-1)?.[1]).toBe("detail-refused");
    expect(await ensure()).toMatchObject({ verify: { login: "Synthetic item", refused: true } });
    expect(fills()).toHaveLength(2);
    // The vault was never asked for the number, and no line holds a value or a name.
    expect(new Set(run.reads)).toEqual(new Set(["card.expMonth", "card.expYear", "card.code"]));
    expect(JSON.stringify(run.lines)).not.toMatch(/4111|04\/31|"123"|Synthetic|80000000/u);
  });

  it("is filled once the login is confirmed, when it was judged before", async () => {
    const run = worker(chosen());
    // The login's own document moves on to the check before any marker confirms the login.
    await signIn(run, async () => {
      await load("document-a");
      await vi.waitFor(async () =>
        expect(
          await cards.handle({ version: 1, type: "card.state", tabId: TAB }, popup as never),
        ).toMatchObject({ section: { ready: true } }),
      );
      expect(fills()).toEqual([]);
    });
    await vi.waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()).toMatchObject([{ documentId: "document-a", granted: twoValues }]);
    expect(run.judge).toHaveBeenCalledOnce();
  });

  it("is filled again in the same tab after a new login, once", async () => {
    const run = worker();
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    await expect(press()).resolves.toMatchObject({ ok: true, remembered: "saved" });
    await signInAgain(run);
    await load("check-2");
    await vi.waitFor(() => expect(fills()).toHaveLength(2));
    expect(fills()[1]).toMatchObject({ documentId: "check-2", granted: twoValues });
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    await load("check-3");
    expect(await ensure()).toMatchObject({ ready: true, verify: { linked: true } });
    expect(fills()).toHaveLength(2);
  });

  it("is filled again by the site's default card, when judged before the new login's end", async () => {
    const run = worker({
      cardSiteDefaults: [
        {
          site: "login.example",
          provider: "bitwarden",
          server: "cloud-us",
          userId: "70000000-0000-4000-8000-000000000001",
          itemId: cardId,
        },
      ],
    });
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() =>
      expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", by: "site-default" }),
    );
    await submit();
    shown.form = false;
    await load("done", "/done");
    await vi.waitFor(() => expect(links(run)).toEqual(linked));
    await signInAgain(run, async () => {
      shown.form = true;
      await load("sign-in-again");
      expect(await ensure()).toMatchObject({ ready: true });
      expect(fills()).toHaveLength(1);
    });
    await vi.waitFor(() => expect(fills()).toHaveLength(2));
    expect(fills()[1]).toMatchObject({ documentId: "sign-in-again", granted: twoValues });
    expect(run.lines.map(({ outcome }) => outcome)).not.toContain("refused");
    expect(links(run)).toEqual(linked);
  });

  it("learns of a refusal when the worker stopped between the fill and the submission", async () => {
    const first = worker(chosen());
    await signIn(first);
    await load("check-1");
    await vi.waitFor(() => expect(first.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    fake.state.openTabs = [TAB];

    const next = worker(chosen());
    // The page's own document is not filled a second time by the new worker.
    await cards.handle({ version: 1, type: "card.page", hint: true }, from());
    expect(await ensure()).toMatchObject({ verify: { linked: true, filled: true } });
    expect(fills()).toHaveLength(1);
    await submit();
    await load("check-2");
    await vi.waitFor(() => expect(links(next)).toEqual([]));
    expect(fills()).toHaveLength(1);
  });

  it("never gets the account's password in its masked code from a confirm recipe", async () => {
    const run = worker(chosen());
    await signIn(run);
    run.h.fields.mockClear();
    // One page: a cached `confirm` recipe fills the input `password` with the login item's
    // password, and the card judgement names that input as the security code. The
    // confirmation starts while the judgement still runs.
    configure(run.h);
    shown.code = "password";
    const held = Promise.withResolvers<typeof judgement>();
    run.judge.mockImplementation(async () => (await held.promise) as never);
    await load("confirmation-document", "/confirm");
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    await announce(run.h);
    expect(await run.h.login.active()).toBe(true);
    held.resolve(judgement);
    await settled(run.h);
    expect(confirmations()).toEqual([]);
    expect(run.h.fields).not.toHaveBeenCalled();
    // Then the card's two values go in, once.
    await vi.waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()).toMatchObject([{ documentId: "confirmation-document", granted: twoValues }]);
  });

  it.each([
    ["the judgement gives nothing", { kind: "unavailable", reason: "network" }],
    ["the page is not judged as a card form", "blocked"],
  ])("keeps the password out of an input that hints at a code when %s", async (_name, answer) => {
    const run = worker(
      answer === "blocked"
        ? {
            sitePagePermissions: [
              {
                hostname: "login.example",
                includeSubdomains: false,
                permissions: { "personal-details": "off" },
              },
            ],
          }
        : {},
    );
    await signIn(run);
    run.h.fields.mockClear();
    configure(run.h);
    shown.code = "password";
    run.judge.mockImplementation(async () => answer as never);
    await load("confirmation-document", "/confirm");
    await announce(run.h);
    await settled(run.h);
    expect(confirmations()).toEqual([]);
    expect(run.h.fields).not.toHaveBeenCalled();
  });

  it("does not hold up the password of an ordinary verification page while it is judged", async () => {
    const run = worker(chosen());
    await signIn(run);
    configure(run.h);
    // The popup has the page judged, and that call never ends here.
    Object.assign(shown, { code: "password", hinted: false });
    run.judge.mockImplementation(() => new Promise(() => undefined));
    await load("confirmation-document", "/confirm");
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    await announce(run.h);
    await settled(run.h);
    expect(confirmations()).toHaveLength(1);
  });

  it("judges the page again before it fills one whose headings changed", async () => {
    const run = worker(chosen());
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(fills()).toHaveLength(1));
    freshTab();
    // The same path and inputs, now a shop's step in the model's reading.
    shown.heading = "Review and place it";
    run.judge.mockImplementation(
      async () => ({ ...judgement, result: { ...judgement.result, purpose: "payment" } }) as never,
    );
    await load("check-2");
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledTimes(2));
    await ensure();
    expect(fills()).toHaveLength(1);
  });

  it("leaves the check to the person when it comes back after a page between", async () => {
    const run = worker(chosen());
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    await submit();
    fake.emitUpdated(TAB, { status: "loading", url: `${origin}/processing` });
    fake.state.pageUrl = `${origin}/processing`;
    cards.documentShown(from("processing"));
    await load("check-2");
    expect(await ensure()).toMatchObject({ ready: true, verify: { linked: true } });
    expect(links(run)).toEqual(linked);
    expect(fills()).toHaveLength(1);
  });

  const chooses = (run: Worker) =>
    run.choose.mockResolvedValue({
      kind: "result",
      result: { version: 1, status: "chosen", card: "c1" },
      timing: { roundTripMs: 1 },
    });

  it("is filled by the card the AI chose, which is kept once the site took it", async () => {
    const run = worker();
    chooses(run);
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() =>
      expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto", by: "ai" }),
    );
    expect(fills()).toMatchObject([{ documentId: "check-1", granted: twoValues }]);
    expect(run.choose).toHaveBeenCalledExactlyOnceWith(
      "https://service.example.test",
      "synthetic",
      expect.objectContaining({ origin, login: "Synthetic item", cards: [expect.anything()] }),
    );
    expect(await ensure()).toMatchObject({
      preselect: { itemId: cardId, by: "linked" },
      verify: { linked: true, filled: true, picked: "ai" },
    });
    expect(links(run)).toEqual([]);
    await submit();
    shown.form = false;
    await load("done", "/done");
    await vi.waitFor(() => expect(links(run)).toEqual(linked));
    expect(fills()).toHaveLength(1);
    expect(JSON.stringify(run.lines)).not.toMatch(/4111|04\/31|"123"|Synthetic|80000000/u);
  });

  it("forgets the AI's card when the form comes back after a page between, over a restart", async () => {
    const run = worker();
    chooses(run);
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    await submit();
    shown.form = false;
    await load("processing", "/processing");
    await vi.waitFor(() => expect(links(run)).toEqual(linked));
    // A later visit in another tab, with a new worker, still says what chose the card.
    fake.state.openTabs = [TAB];
    const next = worker(chosen());
    freshTab();
    shown.form = true;
    await load("check-2");
    await vi.waitFor(() => expect(fills()).toHaveLength(2));
    expect(await ensure()).toMatchObject({ verify: { linked: true, filled: true, picked: "ai" } });
    await submit();
    shown.form = false;
    await load("error", "/error");
    shown.form = true;
    await load("check-3");
    await vi.waitFor(() => expect(links(next)).toEqual([]));
    freshTab();
    await load("check-4");
    expect(await ensure()).toMatchObject({ ready: true, verify: { login: "Synthetic item" } });
    expect(fills()).toHaveLength(2);
    expect(next.choose).not.toHaveBeenCalled();
  });

  it("gets the AI's card twice at most while no submission is seen", async () => {
    const run = worker();
    chooses(run);
    await signIn(run);
    for (const [at, expected] of [1, 2, 2, 2].entries()) {
      freshTab();
      /* oxlint-disable no-await-in-loop -- one tab after another */
      await load(`check-${at}`);
      await vi.waitFor(() => expect(fills()).toHaveLength(expected));
      expect(await ensure()).toMatchObject({ ready: true });
      /* oxlint-enable no-await-in-loop */
    }
    expect(fills()).toHaveLength(2);
    expect(links(run)).toEqual([]);
  });

  it("is left to the person for good once the site refused the card the AI chose", async () => {
    const run = worker();
    chooses(run);
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    await submit();
    await load("check-2");
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "refused" }));
    expect(links(run)).toEqual([]);
    // Neither another tab nor the next worker chooses one again.
    freshTab();
    await load("check-3");
    expect(await ensure()).toMatchObject({ ready: true, verify: { login: "Synthetic item" } });
    fake.state.openTabs = [TAB];
    const next = worker();
    chooses(next);
    freshTab();
    await load("check-4");
    expect(await ensure()).toMatchObject({ ready: true, verify: { login: "Synthetic item" } });
    expect(fills()).toHaveLength(1);
    expect(next.choose).not.toHaveBeenCalled();
    await expect(press()).resolves.toMatchObject({ ok: true, remembered: "saved" });
    expect(links(next)).toEqual(linked);
  });

  it("stops at once when the person stops it in the popup", async () => {
    const run = worker(chosen());
    await signIn(run);
    await load("check-1");
    await vi.waitFor(() => expect(run.lines.at(-1)).toMatchObject({ outcome: "filled" }));
    await expect(
      cards.handle(
        { version: 1, type: "card.unlink", tabId: TAB, documentId: "check-1" },
        popup as never,
      ),
    ).resolves.toEqual({ ok: true });
    expect(links(run)).toEqual([]);
    await load("check-2");
    // The popup's own look ends after the page's, and still shows a page to fill.
    const section = await ensure();
    expect(section).toMatchObject({ ready: true, verify: { login: "Synthetic item" } });
    expect(section?.verify?.linked).toBeUndefined();
    expect(fills()).toHaveLength(1);
  });
});
