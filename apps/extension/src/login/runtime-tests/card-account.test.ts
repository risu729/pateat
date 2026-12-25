import { describe, expect, it, vi } from "vitest";
import type { DetailLink, LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const {
  harness,
  origin,
  itemId,
  otherItemId,
  connectionId,
  userId,
  uriMatch,
  sessionKey,
  stored,
  confirmations,
  uris,
  authenticated,
  configure,
  announce,
  settled,
  popup,
  recipe,
  liveDefault,
  liveItemPolicy,
} = confirmationFixture(fake);
type H = ReturnType<typeof harness>;

// ADR 0035 amendment of 2026-12-25: whose login a card verification form belongs to, and
// the card kept for it (`runtime/card-account.ts`). Synthetic logins and items only.

const cardId = "80000000-0000-4000-8000-0000000000c1";
const otherCardId = "80000000-0000-4000-8000-0000000000c2";
const extraItems = [cardId, otherCardId].map((id) => ({
  id,
  custom: [],
  note: true as const,
  builtin: [
    { id: "card.number", label: "Number", kind: "hidden" as const },
    { id: "card.expMonth", label: "Month", kind: "text" as const },
    { id: "card.expYear", label: "Year", kind: "text" as const },
    { id: "card.code", label: "Code", kind: "hidden" as const },
  ],
}));
const links = (card: string, login = itemId, at = origin): DetailLink[] =>
  (
    [
      ["card-expiry", "card.expMonth"],
      ["card-code", "card.code"],
    ] as const
  ).map(([detail, field]) => ({
    origin: at,
    provider: "bitwarden",
    server: "cloud-us",
    userId,
    itemId: login,
    detail,
    source: { itemId: card, field },
  }));
/** The person's **Log in now** on the sign-in page the tab shows. */
async function startByPress(h: H) {
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  await h.hello({ documentId: "sign-in-again" }, false);
  const offered = (await h.login.handle(
    { version: 1, type: "login.manual.get", tabId: 1 },
    popup,
  )) as { targets: { document: unknown; scope: string }[] };
  const [offer] = offered.targets;
  // The page answers the start's request with its first step ready, as its script does.
  fake.state.onReconnect = () => h.hello({ documentId: "sign-in-again" });
  await h.login.handle(
    {
      version: 1,
      type: "login.manual.start",
      requestId: "synthetic-press",
      document: offer!.document,
      scope: offer!.scope,
      connectionId,
      itemId,
    },
    popup,
  );
}
let page = "";
/** The tab shows the card verification form of `url`. */
const show = (url: string) => (page = url);
const account = (h: H, tabId = 1) => h.login.card.account(tabId, page);

describe("the confirmed login of a card verification form", () => {
  it("is the tab's login of the page's origin, with the one card both links name", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    expect(await account(h)).toMatchObject({
      owner: { origin, itemId, userId },
      connectionId,
      label: "Synthetic item",
    });
    expect(await account(h)).not.toHaveProperty("linked");
    expect(await account(h)).not.toHaveProperty("chosen");
    h.settings.settings.detailLinks = links(cardId);
    expect(await account(h)).toMatchObject({
      linked: { connectionId, itemId: cardId },
      chosen: true,
    });
    // Two links that name two cards name none, and still were chosen.
    h.settings.settings.detailLinks = [links(cardId)[0]!, links(otherCardId)[1]!];
    expect((await account(h))?.linked).toBeUndefined();
    expect(await account(h)).toMatchObject({ chosen: true });
    // So was one link alone.
    h.settings.settings.detailLinks = [links(cardId)[1]!];
    expect(await account(h)).toMatchObject({ chosen: true });
    // Another tab has no login.
    expect(await account(h, 2)).toBeUndefined();
  });

  it("counts links kept by a login's own detail fill, of this login's item only", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId, otherItemId);
    expect((await account(h))?.linked).toBeUndefined();
    expect(await account(h)).not.toHaveProperty("chosen");
  });

  it("is the domain's only login on a sibling host whose page its item matches", async () => {
    const { h } = await authenticated({ extraItems });
    const sibling = "https://card.login.example";
    show(`${sibling}/check`);
    expect(await account(h)).toMatchObject({ owner: { origin: sibling, itemId } });
    // Another site has none.
    show("https://shop.example/check");
    expect(await account(h)).toBeUndefined();
  });

  it("is none on a sibling host that the login's item does not match", async () => {
    const { h } = await authenticated({
      extraItems,
      uris: async (_connection, url) => ({
        ok: true,
        data: uriMatch({
          targetOrigin: new URL(url).origin,
          ...(url.startsWith(origin) ? {} : { candidates: [] }),
        }),
      }),
    });
    show("https://card.login.example/check");
    expect(await account(h)).toBeUndefined();
  });

  /** The tab's login, and another of `at` with the other item, both confirmed. */
  async function twoLogins(at: string) {
    await authenticated({ extraItems });
    const [record] = stored();
    const other = structuredClone(record!);
    other.id = crypto.randomUUID();
    other.account = { ...other.account, itemId: otherItemId, origin: at };
    other.document = { ...other.document, origin: at };
    fake.state.storage["pateat.login-attempts.v5"] = [record, other];
    const session = fake.state.session[sessionKey] as { proofs: Record<string, unknown>[] };
    session.proofs.push({
      ...session.proofs[0]!,
      id: other.id,
      origin: at,
      itemId: otherItemId,
    });
    fake.state.openTabs = [1];
    const both = uriMatch().candidates[0]!;
    return harness(
      { detailLinks: [...links(cardId), ...links(otherCardId, otherItemId, at)] },
      {
        extraItems,
        uris: async (_connection, url) => ({
          ok: true,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: [both, { ...both, itemId: otherItemId }],
          }),
        }),
      },
    );
  }

  it("keeps two logins of one issuer's hosts apart, each with its own card", async () => {
    const second = "https://second.login.example";
    const h = await twoLogins(second);
    show(`${origin}/card-check`);
    expect((await account(h))?.linked?.itemId).toBe(cardId);
    show(`${second}/card-check`);
    expect((await account(h))?.linked?.itemId).toBe(otherCardId);
    // A third host of the domain could be either's.
    show("https://card.login.example/check");
    expect(await account(h)).toBeUndefined();
  });

  it("is none for a login that is not confirmed", async () => {
    await authenticated({ extraItems });
    stored()[0]!.unconfirmed = true;
    fake.state.openTabs = [1];
    const h = harness({}, { uris, extraItems });
    show(`${origin}/card-check`);
    expect(await account(h)).toBeUndefined();
  });
});

describe("the card kept for a login", () => {
  it("is written as two links, replaced by another, and removed", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    const phone: DetailLink = {
      ...links(cardId)[0]!,
      detail: "phone-last-4",
      source: { itemId: otherItemId, field: "identity.phone" },
    };
    h.settings.settings.detailLinks = [phone];
    const { owner } = (await account(h))!;
    expect(await h.login.card.link(owner, cardId)).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([phone, ...links(cardId)]);
    expect(await h.login.card.link(owner, otherCardId)).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([phone, ...links(otherCardId)]);
    expect(await h.login.card.unlink(owner)).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([phone]);
  });

  it("goes at once when the site refused it, unless the person chose another", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    const { owner } = (await account(h))!;
    // The site refused a card the links no longer name.
    expect(await h.login.card.unlink(owner, { itemId: otherCardId })).toBe("unchanged");
    expect((await account(h))?.linked?.itemId).toBe(cardId);
    h.store.update.mockRejectedValueOnce(new Error("synthetic"));
    await h.login.card.unlink(owner, { itemId: cardId });
    // No page uses it, also before the removal is written, which counts as chosen.
    expect((await account(h))?.linked).toBeUndefined();
    expect(await account(h)).toMatchObject({ chosen: true });
    expect(await h.login.card.unlink(owner, { itemId: cardId })).toBe("saved");
    expect(h.settings.settings.detailLinks ?? []).toEqual([]);
    expect(h.store.update.mock.calls.at(-1)?.[1]).toBe("detail-refused");
    // The person's new choice of the same card counts again.
    expect(await h.login.card.link(owner, cardId)).toBe("saved");
    expect((await account(h))?.linked?.itemId).toBe(cardId);
  });
});

describe("a write of the kept card beside other work", () => {
  /** The settings' own write, with `before` run once right before it, as another write is. */
  function writesFirst(h: H, before: () => void) {
    const update = h.store.update.getMockImplementation()!;
    h.store.update.mockImplementationOnce(async (...args) => {
      before();
      return update(...args);
    });
  }
  /** A settings sync that brings `detailLinks` from another device. */
  const syncs = (h: H, detailLinks: DetailLink[]) => () => {
    h.settings.settings.detailLinks = detailLinks;
    h.settings.revision += 1;
  };

  it("waits for no login that runs in another tab: the choice is not saved, a refusal is", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    const { owner } = (await account(h))!;
    // Another tab's login submitted and waits for its page.
    const held = Promise.withResolvers<void>();
    fake.state.onExecute = () => held.promise;
    fake.state.tabUrls[2] = `https://other.example/signin`;
    const other = `https://other.example`;
    h.recipes.recipe.mockResolvedValue({ ...recipe, origin: other });
    h.settings.settings.siteDefaults.push(liveDefault({ origin: other }));
    void h.hello({
      tab: { id: 2, incognito: false },
      documentId: "other-document",
      origin: other,
      url: `${other}/signin`,
    });
    await vi.waitFor(async () => expect(await h.login.active()).toBe(true));
    await vi.waitFor(async () => expect(await h.login.card.link(owner, otherCardId)).toBe("busy"));
    expect(h.settings.settings.detailLinks).toEqual(links(cardId));
    // A refused card goes at once whatever runs.
    expect(await h.login.card.unlink(owner, { itemId: cardId })).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([]);
    held.resolve();
    await settled(h);
  });

  it("never writes a choice over settings a sync brought meanwhile", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    const { owner } = (await account(h))!;
    const synced = links(otherCardId, otherItemId);
    writesFirst(h, syncs(h, synced));
    expect(await h.login.card.link(owner, cardId)).toBe("failed");
    expect(h.settings.settings.detailLinks).toEqual(synced);
    // The next choice is written beside it.
    expect(await h.login.card.link(owner, cardId)).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([...synced, ...links(cardId)]);
  });

  it("writes a guessed card only while the login has no card link", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    const { owner } = (await account(h))!;
    // Another login's links are none of this one's.
    const others = links(otherCardId, otherItemId);
    h.settings.settings.detailLinks = others;
    expect(await h.login.card.link(owner, cardId, true)).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual([...others, ...links(cardId)]);
    // One link is enough, of any card, also one a sync brought after the guess's checks.
    for (const chosen of [links(otherCardId), [links(cardId)[1]!]]) {
      h.settings.settings.detailLinks = chosen;
      // oxlint-disable-next-line no-await-in-loop -- one state after another
      expect(await h.login.card.link(owner, cardId, true)).toBe("taken");
      expect(h.settings.settings.detailLinks).toEqual(chosen);
    }
    h.settings.settings.detailLinks = [];
    writesFirst(h, syncs(h, links(otherCardId)));
    expect(await h.login.card.link(owner, cardId, true)).not.toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual(links(otherCardId));
  });

  it("writes no guess while a refused card's removal is still owed", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    const { owner } = (await account(h))!;
    h.store.update.mockRejectedValueOnce(new Error("synthetic"));
    expect(await h.login.card.unlink(owner, { itemId: cardId })).toBe("failed");
    h.settings.settings.detailLinks = [];
    expect(await h.login.card.link(owner, otherCardId, true)).toBe("taken");
    expect(await h.login.card.link(owner, otherCardId)).toBe("saved");
  });

  it("removes a refused card from the settings a sync brought meanwhile, and nothing else", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    const { owner } = (await account(h))!;
    const synced = links(otherCardId, otherItemId);
    writesFirst(h, syncs(h, [...links(cardId), ...synced]));
    expect(await h.login.card.unlink(owner, { itemId: cardId })).toBe("saved");
    expect(h.settings.settings.detailLinks).toEqual(synced);
  });
});

describe("a kept card the device may not use", () => {
  it.each(["card.expYear", "card.code"])("is none once its %s is excluded", async (field) => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    h.settings.settings.itemPolicies = [liveItemPolicy(cardId, { excludedFields: [field] })];
    expect((await account(h))?.linked).toBeUndefined();
  });

  it("is still the kept card with its number excluded, which is never read here", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    h.settings.settings.itemPolicies = [
      liveItemPolicy(cardId, { excludedFields: ["card.number"] }),
    ];
    expect((await account(h))?.linked?.itemId).toBe(cardId);
  });

  it("is none once the item is excluded from Pateat", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    h.settings.settings.detailLinks = links(cardId);
    h.settings.settings.itemPolicies = [liveItemPolicy(cardId, { excluded: true })];
    expect((await account(h))?.linked).toBeUndefined();
  });
});

describe("the tab's other work and a card verification form", () => {
  const pages = (holds = false) => ({
    ready: vi.fn<(tabId: number) => void>(),
    holdsCode: vi.fn(async () => holds),
  });

  it("tells once a login is confirmed, and holds the tab while a confirmation fill runs", async () => {
    const judged = pages();
    const { h } = await authenticated({ extraItems, cardPage: judged });
    expect(judged.ready).toHaveBeenCalledWith(1);
    judged.ready.mockClear();
    configure(h);
    show(`${origin}/confirm`);
    const held = Promise.withResolvers<boolean>();
    judged.holdsCode.mockReturnValueOnce(held.promise);
    await announce(h);
    await vi.waitFor(() => expect(judged.holdsCode).toHaveBeenCalledOnce());
    const found = (await account(h))!;
    expect(h.login.card.free(1, "confirmation-document", found)).toBe(false);
    expect(judged.ready).not.toHaveBeenCalled();
    held.resolve(false);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    await vi.waitFor(() => expect(judged.ready).toHaveBeenCalledWith(1));
    expect(h.login.card.free(1, "confirmation-document", found)).toBe(true);
  });

  it("gives way to a login that runs in the tab, until it ended", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    const found = (await account(h))!;
    expect(h.login.card.free(1, "card-document", found)).toBe(true);
    // The site asks to log in again in the tab, and Pateat does.
    const held = Promise.withResolvers<void>();
    fake.state.onExecute = () => held.promise;
    fake.state.present = new Set(["password", "login"]);
    h.recipes.recipe.mockResolvedValue(recipe);
    await startByPress(h);
    await vi.waitFor(async () => expect(await h.login.active()).toBe(true));
    expect(h.login.card.free(1, "card-document", found)).toBe(false);
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click")
        fake.state.present = new Set(["authenticated"]);
    };
    held.resolve();
    await settled(h);
    show(`${origin}/card-check`);
    const again = (await account(h))!;
    expect(h.login.card.free(1, "card-document", again)).toBe(true);
  });

  it("gives way to a press in the popup from its first check on", async () => {
    const { h } = await authenticated({ extraItems });
    show(`${origin}/card-check`);
    const found = (await account(h))!;
    const held = Promise.withResolvers<void>();
    const read = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      await held.promise;
      return read();
    });
    const pressed = h.login.handle(
      {
        version: 1,
        type: "login.switch.start",
        tabId: 1,
        connectionId,
        itemId: otherItemId,
        makeDefault: false,
      },
      popup,
    );
    // The account switch only began to check whether it may run.
    expect(h.login.card.free(1, "card-document", found)).toBe(false);
    held.resolve();
    expect(await pressed).toMatchObject({ ok: false });
    expect(h.login.card.free(1, "card-document", found)).toBe(true);
  });

  it("keeps the password out of an input the card judgement names a security code", async () => {
    const judged = pages(true);
    const { h } = await authenticated({ cardPage: judged });
    configure(h);
    await announce(h);
    await vi.waitFor(() => expect(judged.holdsCode).toHaveBeenCalled());
    await settled(h);
    expect(judged.holdsCode).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 1, frameId: 0, documentId: "confirmation-document" }),
      [{ by: "id", value: "password" }],
    );
    expect(h.fields).not.toHaveBeenCalled();
    expect(confirmations()).toEqual([]);
  });
});
