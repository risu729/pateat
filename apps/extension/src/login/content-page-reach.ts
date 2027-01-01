import { pressKind } from "../page/pressed";
import { isButton } from "../page/text";
import { sendMessage } from "../messaging/protocol";
import { pagePath } from "./content-dom";
import type { ReachPress } from "./page-reach";

/** How the browser came to show this document. */
function shownHow(): "navigate" | "reload" | "back" {
  const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return entry?.type === "reload" ? "reload" : entry?.type === "back_forward" ? "back" : "navigate";
}

type Shown = { shown: ReturnType<typeof shownHow>; followed?: true };

/**
 * Tells the worker how the pages this top document shows are reached (`createPageReach`), once
 * the worker asks for it (`answered`), at once (`login.pages.watch`) or in its answer to the
 * document's announcement, as in a tab where a login ran or on a page that an item of the vault
 * matches (amendment of 2027-01-01): that it is shown, what kind of thing the person or their
 * agent presses on it, that it sends a form, and
 * that it shows another path in place (ADR 0035 amendment of 2026-12-31). No text, link or address
 * is sent. Nothing listens on any other page. Like the watch for money it goes on after the
 * document's login was cancelled.
 */
export function createPageReachWatch(top = window.top === window) {
  let listening: AbortController | undefined;
  let told: Promise<unknown> | undefined;
  /** The worker asked for it, so it keeps what is told. */
  let asked = false;
  /** Its latest answer asked for it, also before the browser showed the document again. */
  let followed = false;
  let path = "";
  const stopped = new AbortController();

  const send = (what: Shown | { press: ReachPress } | { moved: boolean }) =>
    sendMessage("login", {
      version: 1,
      type: "login.document.page-reach",
      path: pagePath(),
      ...("moved" in what ? { moved: what.moved ? "back" : "on" } : what),
    }).catch(() => undefined);
  const shown = (how: Shown["shown"]): Shown => ({
    shown: how,
    ...(followed ? { followed: true as const } : {}),
  });
  function press(kind: ReachPress | undefined): void {
    if (kind) void send({ press: kind });
  }
  /** Enter may send what is typed without a form, as a search box does, or press a control. */
  function keyed(event: KeyboardEvent): void {
    const [on] = event.composedPath();
    if (!event.isTrusted || event.isComposing || !(on instanceof HTMLElement)) return;
    const types =
      on.isContentEditable ||
      on instanceof HTMLTextAreaElement ||
      on instanceof HTMLSelectElement ||
      (on instanceof HTMLInputElement && !isButton(on));
    if (event.key === "Enter" && types) {
      if (on instanceof HTMLInputElement || on.isContentEditable) press("form");
    } else if (
      (event.key === "Enter" || event.key === " ") &&
      !types &&
      // Space only scrolls on a link.
      !(event.key === " " && on.closest("a[href], area[href]")) &&
      on !== document.body &&
      on !== document.documentElement
    )
      press(pressKind(event));
  }
  function moved(back: boolean): void {
    if (pagePath() === path) return;
    path = pagePath();
    void send({ moved: back });
  }
  function start(how = shownHow()): Promise<unknown> {
    if (!top || stopped.signal.aborted) return Promise.resolve();
    if (told && how !== "back") return told;
    path = pagePath();
    told = send(shown(how));
    if (listening) return told;
    listening = new AbortController();
    const { signal } = listening;
    const options = { signal, capture: true, passive: true };
    addEventListener("click", (event) => event.isTrusted && press(pressKind(event)), options);
    // Also one a script sends: it is a form all the same.
    addEventListener("submit", () => press("form"), options);
    addEventListener("keydown", keyed, options);
    // A list may lead to another page as its choice changes, which no click tells of.
    addEventListener(
      "change",
      (event) => {
        const [field] = event.composedPath();
        if (event.isTrusted && field instanceof HTMLSelectElement) press("other");
      },
      options,
    );
    // What is pressed in a frame is not heard here: only that the frame took the focus.
    addEventListener(
      "blur",
      ({ target }) => {
        if (target === window && document.activeElement instanceof HTMLIFrameElement)
          press("other");
      },
      { signal },
    );
    addEventListener("popstate", () => moved(true), { signal });
    (globalThis as unknown as { navigation?: EventTarget }).navigation?.addEventListener(
      "currententrychange",
      (event) =>
        moved((event as Event & { navigationType?: string | null }).navigationType === "traverse"),
      { signal },
    );
    return told;
  }
  // As for money, a document the browser shows again says so whether or not it was asked. The
  // worker forgets one it did not ask, unless the tab has a login by now.
  if (top)
    addEventListener(
      "pageshow",
      (event) => {
        if (!event.persisted) return;
        asked = false;
        void start("back");
      },
      { signal: stopped.signal },
    );
  return {
    /** Takes whether the worker asks for it. */
    answered(asks: true | undefined): void {
      followed = asks === true;
      if (!asks || asked) return;
      asked = true;
      // What was told before the worker asked may have been of no page that it kept.
      if (told && !stopped.signal.aborted) told = send(shown(shownHow()));
      else void start();
    },
    /** Resolves once the worker knows that the document is shown, and says what is pressed. */
    told: () => start(),
    stop(): void {
      stopped.abort();
      listening?.abort();
    },
  };
}
