import type { LocalSettings, VaultCatalog } from "@pateat/contracts";
import { vi } from "vitest";
import { catalog, detail, type DocumentAnswer, setup, SHOP, state, TAB } from "./card-fill-fixture";
import type { CardPickedBy } from "./card-fill-wire";
import type { CardTabState } from "./card-form-state";
import type { CardPicker } from "./card-pick";
import { createCardVerify, type CardAccount, type CardLogin } from "./card-verify";

// What the tests of a card verification form's worker part share: synthetic pages, vault
// labels and card values only. Each test file mocks `wxt/browser` before it imports this.

export const PAGE = `${SHOP}/verify`;

/** A page of a card issuer that asks for the two values alone, judged as a check. */
export function asks({
  purpose = "verification",
  documentId = "top-1",
  page = PAGE,
  ...overrides
}: Partial<CardTabState> & {
  purpose?: "verification" | "payment" | "unclear";
  documentId?: string;
  page?: string;
} = {}): CardTabState {
  return state({
    top: { documentId, page },
    verifies: true,
    complete: false,
    documents: [
      {
        document: "top",
        frameId: 0,
        documentId,
        origin: SHOP,
        path: new URL(page).pathname,
        signature: "verify",
        sends: 1,
        judgement: {
          outcome: "judged",
          source: "call",
          purpose,
          meaning: "00000000",
          details: [detail("exp", "card-expiry", { format: "mm/yy" }), detail("cvc", "card-code")],
        },
      },
    ],
    frames: [],
    ...overrides,
  });
}

export const DONE = `${SHOP}/done`;
/** The page after the form: judged, with no card input. */
export function done(documentId = "top-2", page = DONE): CardTabState {
  const after = asks({ documentId, page, verifies: false });
  after.documents = after.documents.map((entry) => ({
    ...entry,
    judgement: { outcome: "abstained", source: "call", reason: "no-card-form" } as never,
  }));
  return after;
}

/** {@link asks}, asking for the paying bank account's last four digits too. */
export function asksAccount(options: Parameters<typeof asks>[0] = {}): CardTabState {
  const next = asks(options);
  const judgement = next.documents[0]?.judgement;
  if (judgement?.outcome === "judged") judgement.details.push(detail("bank", "account-last-4"));
  return next;
}

/** The vault with a second card and a bank's item, whose account number is `custom.0`. */
export function withBank(options?: Parameters<typeof catalog>[0]): VaultCatalog {
  const vault = twoCards(options);
  vault.connections[0]!.items.push({
    id: "bank-1",
    label: "みどり銀行",
    allowedOrigins: ["https://bank.example"],
    groupIds: [],
    fields: [{ id: "custom.0", label: "口座番号", name: "口座番号", kind: "hidden" }],
  });
  return vault;
}

/** The vault with a second card. */
export function twoCards(options?: Parameters<typeof catalog>[0]): VaultCatalog {
  const vault = catalog(options);
  const [connection] = vault.connections;
  connection!.items.push({ ...connection!.items[0]!, id: "card-2", label: "Synthetic Amex" });
  return vault;
}

export const account = (itemId: string): CardAccount => ({
  loginId: `attempt-${itemId}`,
  owner: {
    origin: SHOP,
    provider: "dummy",
    server: "cloud-us",
    userId: "synthetic-account",
    itemId,
  },
  connectionId: "personal",
  label: `Login ${itemId}`,
});

/** What `card-pick.ts` keeps on the device, by login item: ends, tries and linked guesses. */
export const device = () => ({
  closed: new Set<string>(),
  tried: new Map<string, string[]>(),
  marked: new Map<string, { itemId: string; by: CardPickedBy }>(),
});

export function verifying(
  options: {
    state?: CardTabState;
    settings?: Partial<LocalSettings>;
    catalog?: VaultCatalog;
    answers?: Record<string, DocumentAnswer>;
    links?: Record<string, string>;
    /** The login the tab confirmed, by its item; none until one is. */
    login?: string | undefined;
    session?: { value: unknown };
    /** The card chosen where the person chose none, and what chooses it (`card-pick.ts`). */
    pick?: { itemId: string; by: CardPickedBy };
    /** What the device keeps of the guesses, over a worker restart or in another run. */
    device?: ReturnType<typeof device>;
  } & Pick<NonNullable<Parameters<typeof setup>[0]>, "texts" | "values"> = {},
) {
  const kept = new Map(Object.entries(options.links ?? {}));
  const tab = {
    state: (options.state ?? asks()) as CardTabState | undefined,
    login: "login" in options ? options.login : "login-1",
    free: true,
    /** A link is saved that names no card to use, as one of a removed item. */
    chosen: false,
    pick: options.pick,
  };
  /** Each as the real store does it, whose own tests are in `card-pick.test.ts`. */
  const { closed, tried, marked } = options.device ?? device();
  const pick = {
    choose: vi.fn<CardPicker["choose"]>(async (_tabId, _state, { owner, loginId }) =>
      tab.pick &&
      !closed.has(owner.itemId) &&
      (tab.pick.by !== "ai" ||
        (loginId !== undefined && (tried.get(owner.itemId)?.length ?? 0) < 2))
        ? { connectionId: "personal", ...tab.pick }
        : undefined,
    ),
    open: vi.fn<CardPicker["open"]>(async (owner) => !closed.has(owner.itemId)),
    take: vi.fn<CardPicker["take"]>(async (owner, itemId, by) => {
      if (by === "name" || by === "site-default") return !closed.has(owner.itemId);
      const before = tried.get(owner.itemId) ?? [];
      if (closed.has(owner.itemId) || before.length >= 2) return false;
      tried.set(owner.itemId, [...before, itemId]);
      return true;
    }),
    mark: vi.fn<CardPicker["mark"]>(async (owner, itemId, by) => {
      if (closed.has(owner.itemId)) return false;
      marked.set(owner.itemId, { itemId, by });
      return true;
    }),
    guessed: vi.fn<CardPicker["guessed"]>(async (owner, itemId) => {
      const mark = marked.get(owner.itemId);
      return mark?.itemId === itemId ? mark.by : undefined;
    }),
    linked: vi.fn<CardPicker["linked"]>(async (owner, itemId) => {
      closed.add(owner.itemId);
      if (itemId !== undefined && marked.get(owner.itemId)?.itemId !== itemId)
        marked.delete(owner.itemId);
      return true;
    }),
    close: vi.fn<CardPicker["close"]>(async (owner) => {
      closed.add(owner.itemId);
      marked.delete(owner.itemId);
      return true;
    }),
  };
  const ask = vi.fn(async (_tabId: number): Promise<unknown> => undefined);
  const login = {
    account: vi.fn<CardLogin["account"]>(async () => {
      if (tab.login === undefined) return undefined;
      const card = kept.get(tab.login);
      return {
        ...account(tab.login),
        ...(card ? { linked: { connectionId: "personal", itemId: card } } : {}),
        ...(card || tab.chosen ? { chosen: true as const } : {}),
      };
    }),
    free: vi.fn<CardLogin["free"]>(() => tab.free),
    link: vi.fn<CardLogin["link"]>(async (owner, itemId, guessed) => {
      if (guessed && kept.has(owner.itemId)) return "taken";
      kept.set(owner.itemId, itemId);
      return "saved";
    }),
    unlink: vi.fn<CardLogin["unlink"]>(async (owner, refused) => {
      if (refused && kept.get(owner.itemId) !== refused.itemId) return "unchanged";
      kept.delete(owner.itemId);
      return "saved";
    }),
  };
  const session = options.session ?? { value: undefined };
  const verify = createCardVerify({
    store: {
      getValue: async () => structuredClone(session.value),
      setValue: async (value) => void (session.value = structuredClone(value)),
    },
    login,
    state: async (_tabId, documentId) =>
      documentId === undefined || tab.state?.top.documentId === documentId ? tab.state : undefined,
    fill: (request, marker) => run.fill.fill(request, marker),
    report: (line) => run.lines.push(line),
    ...(options.pick ? { pick, ask } : {}),
  });
  const run = setup({
    state: tab.state!,
    url: `${tab.state!.top.page}?step=2`,
    catalog: options.catalog ?? twoCards(),
    settings: options.settings ?? {},
    ...(options.answers ? { answers: options.answers } : {}),
    verify: verify.hooks,
    login,
    ...(options.texts ? { texts: options.texts } : {}),
    ...(options.values ? { values: options.values } : {}),
  });
  const show = (next: CardTabState) => {
    tab.state = next;
    run.setState(next);
    run.navigate(next.top.page);
  };
  /** A filled document's word about its form. */
  const tell = (
    type:
      | "card.fill.submitted"
      | "card.fill.left"
      | "card.fill.edited"
      | "card.fill.refused"
      | "card.fill.changed",
    documentId = "top-1",
  ) =>
    verify.handle(
      {
        version: 1,
        type,
        fillId: (session.value as { fillId: string }[]).at(-1)!.fillId,
      },
      { tab: { id: TAB } as never, frameId: 0, documentId },
    );
  /** The tab moves to `page` in `documentId`, whose content script announces itself. */
  const visit = async (documentId: string, page: string) => {
    await verify.navigated(TAB, page);
    await verify.documentShown(TAB, documentId);
  };
  /** The tab loads another page, which shows `next` once judged. */
  const load = async (next: CardTabState) => {
    await visit(next.top.documentId!, next.top.page);
    show(next);
    await verify.fillLinkedCard(TAB);
  };
  const filled = () => run.sent.filter((entry) => entry.type === "card.fill.document");
  return {
    ...run,
    verify,
    login,
    kept,
    tab,
    session,
    pick,
    ask,
    closed,
    tried,
    marked,
    show,
    tell,
    visit,
    load,
    filled,
  };
}

export const personal = { connectionId: "personal", itemId: "card-1" };
