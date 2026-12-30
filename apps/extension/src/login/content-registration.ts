// The content script's side of a page that registers an account (ADR 0018 amendment of
// 2026-12-30): it tells the worker the page's two password inputs, with the page's sign-in
// input or once they show later, also on a page the model is not asked about again yet.
import type * as v from "valibot";
import { readingPage } from "../page/shadow";
import { saysCodeSent } from "../page/code-page";
import {
  registrationInputs,
  registrationPage,
  registrationTargets,
  signsInBeside,
} from "../page/registration-page";
import { lookOnChange, pagePath } from "./content-dom";
import { untouched } from "./sign-in-fill-page";
import type { readySchema } from "./wire";

/** Answers to an announcement that decide nothing: the document asks again, or did meanwhile. */
export const unsettledAnswers: ReadonlySet<string> = new Set([
  "stale-document",
  "closed-tab",
  "runtime-unavailable",
]);
/** What a described sign-in page says beside its description, read here only as facts. */
export function signInPageFacts(document: Document): { codeSent?: true; registrationPage?: true } {
  return {
    // The description carries no text near its code field, so whether the page says the code
    // was sent is read here (ADR 0027 amendment of 2026-12-24).
    ...(saysCodeSent(document) ? { codeSent: true as const } : {}),
    ...(registrationPage(document) ? { registrationPage: true as const } : {}),
  };
}

export function createRegistration(
  page: {
    readonly cancelled: () => boolean;
    /** A sign-in form was submitted here. */
    readonly submitted: () => boolean;
    /** No window for a sign-in input is open. */
    readonly free: () => boolean;
    /** Announces the page's sign-in input. */
    readonly announce: () => void;
  },
  { top = window.top === window }: { top?: boolean | undefined } = {},
) {
  // The paths whose inputs the worker was told.
  const told = new Set<string>();
  let watching: ReturnType<typeof lookOnChange> | undefined;
  /**
   * The page's inputs, still empty and never edited, while the worker was not told them. A page
   * that also signs in beside them is offered for a recipe instead.
   */
  function find() {
    if (!top || told.has(pagePath())) return undefined;
    const inputs = readingPage(() => {
      const found = registrationInputs(document);
      return found && !signsInBeside(document, found) ? found : undefined;
    });
    return inputs && untouched(window, inputs) ? registrationTargets(inputs) : undefined;
  }
  function stop(): void {
    watching?.stop();
    watching = undefined;
  }
  function look(): void {
    if (page.cancelled() || page.submitted()) stop();
    else if (page.free() && find()) page.announce();
  }
  return {
    stop,
    /** The page counts as a new one, as once a default was chosen for the tab. */
    forget: () => told.clear(),
    /** What an announcement says of the page's sign-in input. */
    signIn(shows: boolean | "identifier" | "passkey") {
      if (!shows) return {};
      const path = pagePath();
      const registration = shows === true ? find() : undefined;
      if (registration) told.add(path);
      return {
        signIn: {
          path,
          ...(shows === "identifier" ? { identifier: true as const } : {}),
          ...(shows === "passkey" ? { passkey: true as const } : {}),
          ...(registration ? { registration } : {}),
        },
      };
    },
    /** Goes on watching, or stops, after the worker's answer to an announcement on `path`. */
    answered(
      { reason, registration, generate }: v.InferOutput<typeof readySchema>,
      path: string | undefined,
    ): void {
      if (reason !== undefined && unsettledAnswers.has(reason)) {
        if (path !== undefined) told.delete(path);
        return;
      }
      if (!top || page.cancelled() || page.submitted()) return stop();
      // A page that may be sent is watched for its first sign-in input already.
      if (generate && !registration) return;
      // Only a page with a matching vault item is sent. Any other is looked at once.
      if (!registration && reason !== "generating") {
        stop();
        if (reason === "recipe-not-found") queueMicrotask(look);
        return;
      }
      watching ??= lookOnChange(document, look);
      watching.later();
    },
  };
}
