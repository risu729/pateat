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

/**
 * Tells the worker how the pages this top document shows are reached (`createPageReach`), once
 * the answer to its announcement asks for it (`answered`), as in a tab where a login ran: that it
 * is shown, what kind of thing the person or their agent presses on it, that it sends a form, and
 * that it shows another path in place (ADR 0035 amendment of 2026-12-31). No text, link or address
 * is sent. Nothing listens in a tab without a login. Like the watch for money it goes on after the
 * document's login was cancelled.
 */
export function createPageReachWatch(top = window.top === window) {
  let listening: AbortController | undefined;
  let told: Promise<unknown> | undefined;
  let path = "";
  const stopped = new AbortController();

  const send = (
    what: { shown: ReturnType<typeof shownHow> } | { press: ReachPress } | { moved: boolean },
  ) =>
    sendMessage("login", {
      version: 1,
      type: "login.document.page-reach",
      path: pagePath(),
      ...("moved" in what ? { moved: what.moved ? "back" : "on" } : what),
    }).catch(() => undefined);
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
    told = send({ shown: how });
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
  // As for money, a document the browser shows again says so whether or not it was asked.
  if (top)
    addEventListener("pageshow", (event) => event.persisted && void start("back"), {
      signal: stopped.signal,
    });
  return {
    /** Takes the worker's answer to the document's announcement. */
    answered(asked: true | undefined): void {
      if (asked) void start();
    },
    /** Resolves once the worker knows that the document is shown, and says what is pressed. */
    told: () => start(),
    stop(): void {
      stopped.abort();
      listening?.abort();
    },
  };
}
