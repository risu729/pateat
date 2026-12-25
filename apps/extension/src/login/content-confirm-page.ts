import { showsAmount } from "../page/amount";
import { closestAcross, formOf } from "../page/shadow";
import { sendMessage } from "../messaging/protocol";
import { frameUrl, matches, pagePath, ready } from "./content-dom";
import type { LoginReadiness } from "./wire";

/**
 * The page of this document Pateat does not fill (ADR 0035). A recipe generated as
 * `confirm` or `unclear` starts on its path, so the page only watches: its first step is
 * reported with `shown` as soon as it shows, and the person's own submission of its form
 * once per path.
 */
export function createConfirmPage(session: {
  token: string;
  cancelled(): boolean;
  navigation: EventTarget | undefined;
  /** The paths already reported with `shown`, which the session's own reports share. */
  shown: Set<string>;
  /** Announces the document again on its new path. */
  announce(): Promise<unknown>;
}) {
  const { token, navigation, shown } = session;
  let confirmPage: LoginReadiness | undefined;
  const personSubmits = new Set<string>();
  /**
   * Reports, for the log only, the first step of a page Pateat does not fill as soon as it
   * shows, once per path (ADR 0035). Returns whether it reported it now.
   */
  function noteConfirm(): boolean {
    const path = pagePath();
    if (!confirmPage || session.cancelled() || shown.has(path) || !ready(confirmPage)) return false;
    shown.add(path);
    void sendMessage("login", {
      version: 1,
      type: "login.document.ready",
      token,
      ...frameUrl(),
      shown: shownReport(path),
    }).catch(() => undefined);
    return true;
  }
  /**
   * Follows the path of a page Pateat does not fill (ADR 0035), `followed`, from `at`, the
   * path last seen. Left in place, the page announces its new path, so the worker logs the
   * visit as left with that page next; back on it, the page announces again, and the
   * worker's answer names its first step, which with the person's submit is reported again
   * as a new visit.
   */
  let followed: string | undefined;
  let at: string | undefined;
  const confirmPathChanged = () => {
    const path = pagePath();
    if (!followed || session.cancelled() || path === at) return;
    const leaving = at === followed;
    at = path;
    if (leaving) {
      shown.delete(followed);
      personSubmits.delete(followed);
    }
    if (leaving || path === followed) void session.announce().catch(() => undefined);
  };
  function followConfirmPath(path: string | undefined): void {
    removeEventListener("popstate", confirmPathChanged);
    navigation?.removeEventListener("currententrychange", confirmPathChanged);
    followed = path;
    at = pagePath();
    if (!path) return;
    addEventListener("popstate", confirmPathChanged);
    navigation?.addEventListener("currententrychange", confirmPathChanged);
  }
  /** Takes the worker's answer to the document announced on `announcedPath`. */
  function answered(confirm: LoginReadiness | undefined, announcedPath: string | undefined): void {
    // A page Pateat does not fill stays one until an answer on another path (ADR 0035).
    if (confirm) confirmPage = confirm;
    else if (confirmPage?.path !== announcedPath) confirmPage = undefined;
    // Its path stays followed after the page moves on, for a return in place.
    if (session.cancelled()) followConfirmPath(undefined);
    else if (confirmPage && followed !== confirmPage.path) followConfirmPath(confirmPage.path);
  }
  /**
   * A `shown` report of `path`: on a page Pateat does not fill, with whether an amount shows
   * in the form of its first step, never the amount; nothing when that step is in no form
   * (ADR 0035).
   */
  function shownReport(path: string): { path: string; amount?: boolean } {
    const forms = confirmForms();
    return forms.length ? { path, amount: forms.some((form) => showsAmount(form)) } : { path };
  }
  /** The forms that hold the first step's elements of a page Pateat does not fill (ADR 0035). */
  function confirmForms(): HTMLFormElement[] {
    if (!confirmPage || pagePath() !== confirmPage.path) return [];
    const forms = confirmPage.targets
      .flatMap((target) => matches(target))
      .flatMap((element) => {
        // `formOf` also follows a control's `form` attribute and a component's host.
        const form =
          element instanceof HTMLInputElement || element instanceof HTMLButtonElement
            ? formOf(element)
            : (closestAcross(element, "form") as HTMLFormElement | null);
        return form ? [form] : [];
      });
    return [...new Set(forms)];
  }
  /**
   * The person submitted the form of a page Pateat does not fill: only the fact, once per
   * path, before the page leaves (ADR 0035).
   */
  function noteSubmit(event: Event, form: HTMLFormElement): void {
    const path = pagePath();
    if (
      event.isTrusted &&
      !session.cancelled() &&
      !personSubmits.has(path) &&
      confirmForms().includes(form)
    ) {
      personSubmits.add(path);
      void sendMessage("login", {
        version: 1,
        type: "login.document.person-submitted",
        token,
      }).catch(() => undefined);
    }
  }
  return {
    /** Whether the page's first step is still to be reported. */
    waiting: () => confirmPage !== undefined && !shown.has(confirmPage.path),
    noteConfirm,
    followConfirmPath,
    answered,
    shownReport,
    noteSubmit,
  };
}
