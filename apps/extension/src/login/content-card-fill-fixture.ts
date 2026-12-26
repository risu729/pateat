import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { observedPath } from "../observation/path";
import type { FrameArea } from "../page/frame-covered";
import type { CardDocumentResult, CardFillInput } from "./card-fill-wire";
import type { installCardFillContent } from "./content-card-fill";

// Synthetic pages for a document's side of the popup's card Fill (ADR 0035 amendment of
// 2026-12-11), in Chromium. Each frame is a blob document of the test's own server, told
// by `place` which https origin it stands for; a fake worker answers its values as the
// real one makes them (`documentValues`) and refuses destinations as it does
// (`destinationAllowed`). For a frame that sends where its inputs lie, as one the browser
// could not confirm visible, the frame elements around it up to the test page read them as
// the documents around a frame do (`frameChainShown`), before its values are given and
// once it answers. The card is a well-known test number. A test that imports this
// mocks `wxt/browser` with {@link browserMock} and `../messaging/protocol` with
// {@link protocolMock} first, importing this module inside each factory, so the content
// script it then imports sends and listens here.

type Listener = (
  message: unknown,
  sender: { id: string; tab?: object },
  respond: (value: unknown) => void,
) => boolean | undefined;

/** What the documents sent the worker, in order. */
export const sent: Record<string, unknown>[] = [];
export const listeners: Listener[] = [];
/** Each fill's inputs, its document's origin and window, by `fillId`, as the worker knows them. */
export const fills = new Map<string, { inputs: CardFillInput[]; origin: string; view: Window }>();

/**
 * The word of the documents around the frame of `view` for its inputs at `area`, up to the
 * test page, as the worker gathers it (`frameVouched`): whether its frame elements show
 * them, or the check and document that refused them.
 */
async function aroundFrame(view: Window, area: FrameArea) {
  const { frameChainShown } = await import("./content-card-form");
  return view.frameElement
    ? frameChainShown(view.frameElement, window, area)
    : ({ ok: false, check: "frame-hidden", around: "top" } as const);
}

export const TOP = "https://shop.example.test";
const CARD = {
  "card.number": "4111 1111 1111 1111",
  "card.expMonth": "4",
  "card.expYear": "2031",
  "card.code": "123",
  "card.cardholderName": "TARO YAMADA",
  "card.brand": "Visa",
  // Read from another item, as the worker holds it (`ACCOUNT_LAST_4`).
  "account.last4": "6543",
};

export const browserMock = {
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: (listener: Listener) => listeners.splice(listeners.indexOf(listener), 1),
      },
    },
    tabs: {},
  },
};

export const protocolMock = {
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] !== "card.fill.authorize") return { ok: true };
    const { destinationAllowed, documentValues } = await import("./card-deliver");
    const fill = fills.get(message["fillId"] as string);
    if (!fill) return { ok: false };
    const destinations = message["destinations"] as string[];
    if (destinations.some((url) => !destinationAllowed(url, fill.origin, TOP)))
      return { ok: false };
    const area = message["area"] as FrameArea | undefined;
    if (area && !(await aroundFrame(fill.view, area)).ok) return { ok: false };
    const values = documentValues(fill.inputs, message["lengths"] as number[], CARD);
    return values ? { ok: true, values } : { ok: false };
  },
};

/**
 * In the extension each frame runs its own content script, whose `instanceof` checks see
 * the frame's own constructors. Here one script reads every frame, so each interface
 * the page helpers check also takes an instance of a same-origin frame's own constructor.
 */
const realmChecked = [
  "Node",
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "HTMLOptionElement",
  "HTMLButtonElement",
  "HTMLAnchorElement",
  "HTMLTextAreaElement",
  "HTMLFormElement",
  "HTMLLabelElement",
  "Document",
  "DocumentFragment",
  "ShadowRoot",
] as const;

/** Cleanups of the documents installed, which a test may run early to install afresh. */
export const cleanups: (() => void)[] = [];
const urls: string[] = [];

/**
 * The suite's pages: each interface takes a frame's instances, and each test starts on an
 * empty page with nothing sent. Returns `install`, which installs `installer` (the
 * content script's `installCardFillContent`) in a document.
 */
export function cardFillPages(installer: typeof installCardFillContent) {
  beforeAll(() => {
    for (const name of realmChecked) {
      const own = (globalThis as unknown as Record<string, abstract new () => unknown>)[name]!;
      Object.defineProperty(own, Symbol.hasInstance, {
        configurable: true,
        value: (value: unknown) => {
          if (Function.prototype[Symbol.hasInstance].call(own, value)) return true;
          if (typeof value !== "object" || value === null) return false;
          const node = value as { ownerDocument?: Document | null; defaultView?: Window | null };
          const view = node.ownerDocument?.defaultView ?? node.defaultView ?? null;
          const theirs =
            view && view !== window
              ? (view as unknown as Record<string, unknown>)[name]
              : undefined;
          return (
            typeof theirs === "function" &&
            Function.prototype[Symbol.hasInstance].call(theirs, value)
          );
        },
      });
    }
  });
  afterAll(() => {
    for (const name of realmChecked)
      Reflect.deleteProperty(
        (globalThis as unknown as Record<string, object>)[name]!,
        Symbol.hasInstance,
      );
  });
  beforeEach(() => {
    sent.length = 0;
    fills.clear();
  });
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    listeners.length = 0;
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("style");
    window.scrollTo(0, 0);
  });

  /** A document with the content script, standing for `origin`: its listener answers it. */
  return function install(view: Window, origin: string, pathname = "/checkout") {
    const at = listeners.length;
    cleanups.push(
      installer(view, {
        top: window,
        place: () => ({ protocol: "https:", origin, pathname }),
      }),
    );
    const listener = listeners[at]!;
    const tell = (message: unknown) =>
      new Promise<unknown>((resolve) => {
        if (!listener(message, { id: "synthetic-extension" }, resolve)) return;
      });
    return {
      view,
      /**
       * The worker's command to fill `inputs` here, answered once the document did: a
       * payment form's, or a card verification form's with who asks for it.
       */
      async fill(inputs: CardFillInput[], mode?: "person" | "auto") {
        const fillId = crypto.randomUUID();
        fills.set(fillId, { inputs, origin, view });
        let result = (await tell({
          version: 1,
          type: "card.fill.document",
          fillId,
          origin,
          path: observedPath(pathname),
          expiresAt: Date.now() + 15_000,
          ...(mode ? { form: "verification", mode } : { form: "payment" }),
          inputs,
        })) as CardDocumentResult;
        // Read once more once filled, its values taken back when no longer shown.
        if (result.ok && result.area) {
          const around = await aroundFrame(view, result.area);
          if (!around.ok) {
            await tell({ version: 1, type: "card.fill.clear", fillId });
            result = {
              ok: false,
              reason: "input-hidden",
              cause: { stage: "frame", check: around.check, around: around.around },
            };
          }
        }
        return { fillId, result };
      },
      clear: (fillId: string) => tell({ version: 1, type: "card.fill.clear", fillId }),
      /** The shortcut's question: does this document still watch the fill's values? */
      watching: (fillId: string) => tell({ version: 1, type: "card.fill.watching", fillId }),
      hints: (target: CardFillInput["target"]) => tell({ version: 1, type: "card.hints", target }),
    };
  };
}

/** A blob document of the test's origin holding `html`, for a frame's `src`. */
export function blob(html: string): string {
  const url = URL.createObjectURL(
    new Blob([`<!doctype html><meta charset="utf-8"><body style="margin:0">${html}</body>`], {
      type: "text/html",
    }),
  );
  urls.push(url);
  return url;
}

/** A frame in `parent` (in `into`, its body unless given) showing `src`, loaded. */
export async function frame(
  parent: Document,
  src: string,
  style = "width: 380px; height: 260px",
  into: Element = parent.body,
) {
  // oxlint-disable-next-line react/iframe-missing-sandbox -- a frame of the page, as a shop's
  const element = parent.createElement("iframe");
  element.style.cssText = `border: 0; display: block; ${style}`;
  const loaded = new Promise((resolve) =>
    element.addEventListener("load", resolve, { once: true }),
  );
  element.src = src;
  into.append(element);
  await loaded;
  return element;
}

export const byId = (value: string) => ({ by: "id" as const, value });
export const value = (view: Window, id: string) =>
  (view.document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value;
export const typed = (view: Window, id: string) =>
  view.document.getElementById(id) as HTMLInputElement;

export const MONTHS = Array.from(
  { length: 12 },
  (_, at) => `<option value="${String(at + 1).padStart(2, "0")}">${at + 1}</option>`,
).join("");
export const YEARS = Array.from(
  { length: 11 },
  (_, at) => `<option value="${2026 + at}">${2026 + at}</option>`,
).join("");
