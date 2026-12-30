import * as v from "valibot";
import { attemptPlan, type LoginHandler, type LoginTarget } from "@pateat/contracts";
import { emailUsername } from "../../page/account-list";
import { loginUsernameFieldId, RemoteReadError } from "../vault";
import { destinationOptionSchema } from "../wire/results";
import { current, send } from "./attempt";
import { readField } from "./field-read";
import { allowed } from "./plan-2";
import type { observe } from "./reconcile";
import { choseDestination } from "./sent-code";
import {
  destinationWait,
  freshDestinationWait,
  mailWait,
  registerSentCode,
} from "./sent-code-register";
import type { Execution } from "./types";
import type { Runtime } from "./state";

// The option a page that asks where to send a code has Pateat choose (ADR 0092 amendment of
// 2026-12-30), and the wait for the code the handler's press then brings.

type Observed = NonNullable<Awaited<ReturnType<typeof observe>>>;

/**
 * Whether the login, before its step `at`, pressed the button of the `sent` route, which has
 * the site send a code anyway: a button that takes it by mail then needs no choice of its own
 * (`email-code-choice`, ADR 0092 amendments of 2026-12-25 and 2026-12-30).
 */
export const pressedSentRoute = (run: Execution, at: number): boolean =>
  run.metadata.route === "sent" &&
  (attemptPlan(run.recipe, run.metadata) ?? []).some(
    ({ handler, step }, index) => index < at && handler === undefined && step.kind === "click",
  );

/**
 * The item's username when it is an email address, nothing when it is none, or `unread` when
 * a remote vault did not give it, as the mail may then go to another address.
 */
async function addressOf(rt: Runtime, run: Execution): Promise<{ username?: string } | "unread"> {
  const authorized = await allowed(rt, run);
  if (!authorized || !current(rt, run)) return "unread";
  const { account } = run.metadata;
  const { connection } = authorized;
  const fieldId = loginUsernameFieldId(connection, account.itemId);
  if (fieldId === undefined) return {};
  try {
    const username = await readField(rt, run, { account, connection, fieldId });
    return username && emailUsername(username) ? { username } : {};
  } catch (error) {
    return error instanceof RemoteReadError ? "unread" : {};
  }
}

/**
 * Asks the page which way the option goes that an observed `code-destination` or `email-code`
 * handler, not entered yet, would choose. Where the page has a choice, one whose address cannot
 * be the item's username is the person's to choose, like one of several: `observed` then says so
 * (`code-recipient`). The code would not be typed either (`recipientFits`). So is one that has the code come by a text message or
 * a call after a mail was chosen (`codeBy`). Undefined for no such handler, or for an option that
 * does not say.
 */
export async function readDestinationOption(
  rt: Runtime,
  run: Execution,
  entries: readonly { handler: LoginHandler; index: number; targets: readonly unknown[] }[],
  observed: Observed,
  { pressedSent }: { pressedSent: boolean },
): Promise<"email" | "sms" | undefined> {
  let at = 0;
  for (const { handler, index, targets } of entries) {
    const offset = at;
    at += targets.length;
    if (
      (handler.kind !== "code-destination" && handler.kind !== "email-code") ||
      observed.targets[offset] !== "unique" ||
      choseDestination(run) ||
      run.metadata.handlers.some((entered) => entered.index === index)
    )
      continue;
    const mails = handler.kind === "email-code";
    run.comparesDestination = false;
    const option: Awaited<ReturnType<typeof askOption>> =
      // Nothing is chosen between on this page.
      !mails && handler.field
        ? {}
        : // oxlint-disable-next-line no-await-in-loop -- a page has one such handler
          await askOption(rt, run, observed.path, handler.target, {
            ...(mails ? { emailCodeChoice: true } : {}),
            ...(mails && !pressedSent ? { emailCodeStrict: true } : {}),
          });
    if (!current(rt, run)) return undefined;
    // A login that chose a mail on the page before has no other page send its code elsewhere.
    const elsewhere = (channel: "email" | "sms") =>
      run.metadata.codeBy !== undefined && channel !== run.metadata.codeBy;
    if (
      typeof option === "object" &&
      !elsewhere(option.channel ?? (mails ? "email" : handler.channel))
    )
      return option.channel;
    observed.targets[offset] = "unusable";
    if (observed.checks)
      observed.checks[offset] = typeof option === "object" ? "code-destinations" : option;
  }
  return undefined;
}

/**
 * The page's answer, or why the option is not chosen. The username is read only for a page that
 * compares it, also while it shows no address: one it draws later is compared at the press.
 */
async function askOption(
  rt: Runtime,
  run: Execution,
  path: string,
  target: LoginTarget,
  mails: { emailCodeChoice?: true; emailCodeStrict?: true },
): Promise<{ channel?: "email" | "sms" | undefined } | "code-destinations" | "code-recipient"> {
  const ask = async (address: { username?: string } = {}) => {
    const sending = send(rt, run.live, {
      type: "login.destination.option",
      path,
      target,
      ...mails,
      ...address,
    }).catch(() => undefined);
    delete address.username;
    const parsed = v.safeParse(destinationOptionSchema, await sending);
    return parsed.success && parsed.output.ok ? parsed.output : undefined;
  };
  let option = await ask();
  run.comparesDestination = option?.recipient === "uncompared";
  if (run.comparesDestination && current(rt, run)) {
    const address = await addressOf(rt, run);
    if (address === "unread") return "code-recipient" as const;
    if (address.username !== undefined && current(rt, run)) option = await ask(address);
  }
  // The page changed since it was observed.
  if (!option) return "code-destinations" as const;
  return option.recipient === "differs" ? ("code-recipient" as const) : option;
}

/**
 * Whether the press of the handler has the code come by mail, as the page itself shows: its
 * button names a mail, or the option it chooses is an address. What the judge read alone is no
 * such choice, nor is the button of a page that takes the code itself.
 */
export const choosesMail = (handler: LoginHandler, chosen: "email" | "sms" | undefined): boolean =>
  handler.kind === "email-code" ||
  (handler.kind === "code-destination" && !handler.field && chosen === "email");

/**
 * Whether the login has the wait that a handler for a sent code needs (ADR 0092): one
 * registered before the click that led here, or now, on the login's first such page, once the
 * judge named it. Without one the code is the person's, and so is the choice of where it goes:
 * Pateat makes the site send no code it could not type (amendment of 2026-12-24). A page that
 * shows its input beside the button gets a new wait, so an earlier code is never typed there
 * (of 2026-12-25). `chosen` is the channel of the option the page now offers, which may be
 * another than the judge read (of 2026-12-30); where that is a mail, the wait is for one alone.
 */
export async function hasHandlerWait(
  rt: Runtime,
  run: Execution,
  handler: LoginHandler,
  chosen: "email" | "sms" | undefined,
): Promise<boolean> {
  if (handler.kind === "sent-code") return (await registerSentCode(rt, run)) !== undefined;
  if (choosesMail(handler, chosen)) return mailWait(rt, run);
  if (handler.kind !== "code-destination") return true;
  const { channel, field } = handler;
  return field
    ? freshDestinationWait(rt, run, channel)
    : destinationWait(rt, run, channel, chosen === channel ? undefined : chosen);
}
