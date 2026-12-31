import type * as v from "valibot";
import { fillShowsOther } from "../page/accounts";
import { fillBaseline, rejectsFill } from "../page/fill-checks";
import { fillWrote } from "../page/fill-edits";
import {
  identityContent,
  identityHindrance,
  identityPage,
  type IdentityPage,
} from "../page/identity-page";
import { settled } from "../page/quiet";
import { pressElement } from "../page/script-url-click";
import { disabledControl } from "../page/target-state";
import { sendMessage } from "../messaging/protocol";
import { otherOrigins, pressable, pressDestinations } from "./content-press-ready";
import { loadOrLimit, lookOnChange, matches, offerQuietMs, pagePath } from "./content-dom";
import type { commandSchema, identityLookResultSchema, identityPressResultSchema } from "./wire";

// A page after the login that only confirms who the person is, by a password or a secret answer
// (ADR 0035 amendment of 2026-12-31): the document says whether it shows one before the value is
// typed as on any verification page, and presses its one button afterwards, once the page still
// reads the same and the worker agrees.

type Context = { token: string; readonly cancelled: boolean };
type Command = v.InferOutput<typeof commandSchema>;
type Look = Extract<Command, { type: "login.identity.look" }>;
type Press = Extract<Command, { type: "login.identity.press" }>;
type LookResult = v.InferOutput<typeof identityLookResultSchema>;
type PressResult = v.InferOutput<typeof identityPressResultSchema>;
type Refusal = Extract<PressResult, { ok: false }>["reason"];

/** How long a page that still loads may take to say what it is. */
const loadLimitMs = 3000;
/** How long an error after the press is waited for, on a page that stays. */
const errorLimitMs = 15_000;

/** The page sent its form before Pateat pressed anything. */
const submitted: PressResult = { ok: true, itself: true };

export function createIdentityPage(context: Context) {
  /** The page that was found, until another is looked for. */
  let found:
    | {
        look: Look;
        page: IdentityPage;
        destinations: string;
        baseline: ReturnType<typeof fillBaseline>;
        /** What the field held when the page sent or read its form, never told. */
        sent: () => { form: boolean; read: string | undefined };
        listening: AbortController;
      }
    | undefined;
  const stopped = new AbortController();

  function forget(): void {
    found?.listening.abort();
    found = undefined;
  }

  /** Hears whether the page sends `form` by itself, as `fillBirthDate` does. */
  function hear({ form, input }: IdentityPage, signal: AbortSignal) {
    let sent = false;
    let read: string | undefined;
    for (const type of ["submit", "formdata"])
      document.addEventListener(
        type,
        ({ target }) => {
          if (form === null || target !== form) return;
          if (type === "submit") sent = true;
          // A script that sends the form tells only of the data it makes. Whether the whole
          // value was in by then shows once the worker names it.
          else read = input.value;
        },
        { capture: true, signal },
      );
    return () => ({ form: sent, read });
  }

  async function look(command: Look): Promise<LookResult> {
    forget();
    const read = (): IdentityPage | Extract<LookResult, { ok: false }>["reason"] => {
      if (context.cancelled || command.origin !== self.origin || pagePath() !== command.path)
        return "page-changed";
      const [input, ...more] = matches(command.target);
      return input instanceof HTMLInputElement && !more.length
        ? identityPage(input, command.value)
        : "field-missing";
    };
    let page = read();
    if (typeof page === "string" && document.readyState !== "complete") {
      await loadOrLimit(stopped.signal, loadLimitMs);
      page = read();
    }
    if (typeof page === "string") return { ok: false, reason: page };
    const destinations = pressDestinations([page.input], page.button);
    if (destinations.some((entry) => entry.kind === "refused"))
      return { ok: false, reason: "destination" };
    const listening = new AbortController();
    found = {
      look: command,
      page,
      destinations: JSON.stringify(destinations),
      baseline: fillBaseline([page.input]),
      sent: hear(page, listening.signal),
      listening,
    };
    return { ok: true };
  }

  /** After the press, tells of an error that the same page shows in place, once. */
  function watchError({ look: { pressId, path }, page }: NonNullable<typeof found>): void {
    const { input, form } = page;
    const watch = lookOnChange(document, () => {
      const left = !input.isConnected || pagePath() !== path;
      const content = left ? undefined : identityContent(input);
      if (
        !left &&
        !(content && identityHindrance(content, form ?? content.root, [input]) === "error")
      )
        return;
      watch.stop();
      if (!left)
        void sendMessage("login", {
          version: 1,
          type: "login.identity.refused",
          token: context.token,
          pressId,
        }).catch(() => undefined);
    });
    const limit = AbortSignal.any([stopped.signal, AbortSignal.timeout(errorLimitMs)]);
    limit.addEventListener("abort", () => watch.stop(), { once: true });
  }

  /**
   * Presses the page's one button. The page, its words too, must be the one that was found, with
   * the value in its field that Pateat typed and nobody edited. One that sends its form itself
   * is not pressed. Neither the value nor the username leaves this function.
   */
  async function press(command: Press): Promise<PressResult> {
    const refused = (reason: Refusal): PressResult => ({ ok: false, reason });
    const { value, expiresAt } = command;
    const username = command.account?.username;
    command.value = "";
    if (command.account) command.account.username = "";
    const work = found;
    if (work?.look.pressId !== command.pressId) return refused("page-changed");
    const { page, look: asked, baseline, sent } = work;
    const { input, button, form } = page;
    const itself = () => {
      const { form: submits, read } = sent();
      return submits || read === value;
    };
    /** Why the page may not be pressed as it is now. */
    const miss = (): Refusal | undefined => {
      if (
        context.cancelled ||
        stopped.signal.aborted ||
        pagePath() !== asked.path ||
        Date.now() >= expiresAt ||
        !input.isConnected
      )
        return "page-changed";
      if (!fillWrote(window, input)) return "edited";
      if (input.value !== value || rejectsFill([input], baseline)) return "value-refused";
      const now = identityPage(input, asked.value, value);
      if (typeof now === "string") return now;
      if (
        now.button !== button ||
        now.form !== form ||
        JSON.stringify(pressDestinations([input], button)) !== work.destinations
      )
        return "page-changed";
      if (
        username !== undefined &&
        fillShowsOther(document, { form, inputs: [input], username, masked: true })
      )
        return "other-account";
      return undefined;
    };
    try {
      // What the page still adds, as a heading or an error, comes before the press.
      await settled(document, offerQuietMs, Math.min(expiresAt, Date.now() + 2 * offerQuietMs));
      if (itself()) return submitted;
      const before = miss();
      if (before) return refused(before);
      const usable = await pressable(button, expiresAt);
      if (itself()) return submitted;
      if (!usable) return refused("button-disabled");
      const allowed = await sendMessage("login", {
        version: 1,
        type: "login.identity.authorize",
        token: context.token,
        pressId: command.pressId,
        destinations: otherOrigins(pressDestinations([input], button)),
      }).catch(() => undefined);
      if (itself()) return submitted;
      if (allowed !== true) return refused("not-allowed");
      const after = miss();
      if (after) return refused(after);
      const pressed = await pressElement(
        button,
        () => !itself() && miss() === undefined && !disabledControl(button),
      );
      if (pressed !== "clicked") return itself() ? submitted : refused("not-pressed");
      watchError(work);
      return { ok: true };
    } finally {
      forget();
    }
  }
  return {
    look,
    press,
    stop(): void {
      stopped.abort();
      forget();
    },
  };
}
