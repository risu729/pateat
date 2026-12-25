import type { LocalSettings, VaultCatalog } from "@pateat/contracts";
import { vi } from "vitest";
import { catalog, detail, type DocumentAnswer, setup, SHOP, state, TAB } from "./card-fill-fixture";
import type { CardTabState } from "./card-form-state";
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
  } = {},
) {
  const kept = new Map(Object.entries(options.links ?? {}));
  const tab = {
    state: (options.state ?? asks()) as CardTabState | undefined,
    login: "login" in options ? options.login : "login-1",
    free: true,
  };
  const login = {
    account: vi.fn<CardLogin["account"]>(async () => {
      if (tab.login === undefined) return undefined;
      const card = kept.get(tab.login);
      return {
        ...account(tab.login),
        ...(card ? { linked: { connectionId: "personal", itemId: card } } : {}),
      };
    }),
    free: vi.fn<CardLogin["free"]>(() => tab.free),
    link: vi.fn<CardLogin["link"]>(async (owner, itemId) => {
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
  });
  const run = setup({
    state: tab.state!,
    url: `${tab.state!.top.page}?step=2`,
    catalog: options.catalog ?? twoCards(),
    settings: options.settings ?? {},
    ...(options.answers ? { answers: options.answers } : {}),
    verify: verify.hooks,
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
  return { ...run, verify, login, kept, tab, session, show, tell, visit, load, filled };
}

export const personal = { connectionId: "personal", itemId: "card-1" };
