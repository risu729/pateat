import * as v from "valibot";
import {
  attemptPlan,
  codeSenderSchema,
  learnCodeSender,
  loginStepEffect,
  MAX_SETTINGS_DOCUMENT_BYTES,
  settingsDocumentBytes,
  type LoginOperation,
  type LoginRecipe,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import {
  CODE_WAIT_CLOCK_SLACK_MS,
  learnedCodeWaitSenders,
  recipientFits,
  type CodeWaitHandle,
  type CodeWaitResult,
} from "../../service/code-waits";
import { exportedSettings } from "../../service/settings-sync";
import { loginUsernameFieldId } from "../vault";
import { SENT_CODE_WATCH_MAX_MS, titleReplySchema } from "../wire";
import { change, current, report, send } from "./attempt";
import { terminal } from "./attempt-state";
import type { LoginReport } from "./report";
import type { Authorized, Execution } from "./types";
import type { Runtime } from "./state";

// A login's wait for a code sent to the person by email or SMS (ADR 0092, delivery 6): it
// is registered just before the click that leads to a `sent-code` handler's page, or on
// that page when the login reaches it without one; the handler's fill waits for the code,
// checks the address it was sent to against the item's username, and types it. Nothing of
// the code, its sender, its recipient or the page's title is logged.

/** One login's wait, in memory only (`Runtime.sentCodes`). */
export type SentCodeWait = {
  handle: CodeWaitHandle;
  /** Ends the held request: the login ended, or the person typed into the code input. */
  controller: AbortController;
  registeredAt: number;
  /** The wait's answer once asked; a code it brought is read again on a retried fill. */
  result?: Promise<CodeWaitResult>;
  /** The person typed into the code input during the wait. */
  typed?: true;
  /** A code of the wait was opened, so its end acknowledges it rather than removes it. */
  opened?: true;
  /** The code went to the page. */
  delivered?: true;
  /** The wait ended on the service; the entry stays for what the login's end learns. */
  ended?: true;
  /** The sender a code that matched through the model check teaches once the login completes. */
  learn?: { site: string; channel: "email" | "sms"; sender: string };
};

type CodeWaitReport = Extract<LoginReport, { type: "code-wait" }>;

function reportWait(
  rt: Runtime,
  run: Execution,
  outcome: CodeWaitReport["outcome"],
  detail: Omit<Partial<CodeWaitReport>, "type" | "outcome"> = {},
) {
  report(rt, run.live.document, {
    type: "code-wait",
    tabId: run.live.document.tabId,
    origin: run.live.document.origin,
    recipeId: run.recipe.id,
    recipeRevision: run.recipe.revision,
    outcome,
    ...detail,
  });
}

/**
 * The channel a login's wait asks for: the one every `sent-code` handler of the recipe
 * names, else `any`; undefined for a recipe without one.
 */
export function sentCodeChannel(recipe: LoginRecipe): "email" | "sms" | "any" | undefined {
  const channels = new Set(
    (recipe.handlers ?? []).flatMap((handler) =>
      handler.kind === "sent-code" ? [handler.channel] : [],
    ),
  );
  if (!channels.size) return undefined;
  return channels.size === 1 ? [...channels][0] : "any";
}

/**
 * Whether the plan step at `index` is the click that leads to a `sent-code` handler's page
 * (ADR 0092, "When it is registered"): the route's last step that submits, as a password
 * page's submit, in a login that may enter the handler after it. A fill-only login, a
 * sign-in fill and a hand-off never reach it.
 */
export function leadsToSentCode(run: Execution, index: number): boolean {
  if (
    sentCodeChannel(run.recipe) === undefined ||
    run.metadata.fillOnly === true ||
    run.metadata.signInFill === true ||
    run.metadata.ssoHandoff === true
  )
    return false;
  const plan = attemptPlan(run.recipe, run.metadata) ?? [];
  const submits = (entry: (typeof plan)[number] | undefined) =>
    entry !== undefined && entry.handler === undefined && loginStepEffect(entry.step) === "submit";
  return submits(plan[index]) && !plan.slice(index + 1).some(submits);
}

/**
 * The login's wait, registered now when it has none: with the page's title, the recipe's
 * site and channel and the site's learned senders from the synced settings (ADR 0092).
 * Undefined, after a log line, when no wait can be registered: no code waits, no paired
 * service, no registrable site, or a refusal.
 */
export async function registerSentCode(
  rt: Runtime,
  run: Execution,
): Promise<SentCodeWait | undefined> {
  const known = rt.sentCodes.get(run.metadata.id);
  if (known && !known.ended) return known;
  const channel = sentCodeChannel(run.recipe);
  if (!rt.codeWaits || channel === undefined) return undefined;
  const titled = v.safeParse(
    titleReplySchema,
    await send(rt, run.live, { type: "login.title" }).catch(() => undefined),
  );
  const settings = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const site = registrableSite(run.recipe.origin);
  const registration = await rt.codeWaits.registerCodeWait({
    origin: run.recipe.origin,
    title: titled.success ? titled.output.title : "",
    channel,
    kind: "code",
    ...(site && settings?.ok
      ? { senders: learnedCodeWaitSenders(settings.snapshot.settings.codeSenders, site) }
      : {}),
  });
  if (registration.kind !== "registered") {
    reportWait(rt, run, registration.kind === "failed" ? "failed" : "unavailable", {
      channel,
      reason:
        registration.kind === "rejected"
          ? "rejected"
          : registration.kind === "failed"
            ? registration.error
            : registration.reason,
    });
    return undefined;
  }
  // A login that ended meanwhile never uses it.
  if (!current(rt, run) || terminal(run.metadata)) {
    void rt.codeWaits.removeCodeWait(registration.handle);
    return undefined;
  }
  const wait: SentCodeWait = {
    handle: registration.handle,
    controller: new AbortController(),
    registeredAt: Date.now(),
  };
  rt.sentCodes.set(run.metadata.id, wait);
  reportWait(rt, run, "registered", { channel });
  return wait;
}

/**
 * The code for a `sent-code` handler's fill (ADR 0092): the document watches the code
 * input for the person's typing, and the login holds the wait's request until the code
 * comes, the wait ends or the person types (`sentCodeTyped`). A code sent to another
 * address than the item's username is not typed. Undefined when there is none to type, the
 * attempt then ended `challenge` and its page left to the person, or no longer current.
 */
export async function sentCodeValue(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  authorized: Authorized,
): Promise<string | undefined> {
  const wait = rt.sentCodes.get(run.metadata.id);
  const step = operation.step;
  const field = step.kind === "fill" ? step.fields[0] : undefined;
  const leave = async (reason: string) => {
    await change(
      rt,
      run,
      {
        type: "VALUE_REJECTED",
        operationId: operation.operationId,
        document: run.live.document,
        stage: "before-fill",
        challenge: true,
      },
      undefined,
      undefined,
      undefined,
      reason,
    );
    return undefined;
  };
  // A restarted worker holds no wait, nor its key: the code is the person's.
  if (!wait || wait.ended || !rt.codeWaits || !field) {
    reportWait(rt, run, "ended", { reason: "lost" });
    return leave("code-wait-lost");
  }
  if (!wait.result) {
    const left = wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS - Date.now();
    const watched = await send(rt, run.live, {
      type: "login.sent-code.watch",
      path: step.path,
      target: field.target,
      timeoutMs: Math.max(0, Math.min(Math.ceil(left), SENT_CODE_WATCH_MAX_MS)),
    });
    if (!current(rt, run)) return undefined;
    if ((watched as { ok?: unknown } | undefined)?.ok !== true) return leave("code-field-gone");
    wait.result = rt.codeWaits.awaitCodeWait(wait.handle, { signal: wait.controller.signal });
  }
  const result = await wait.result;
  if (!current(rt, run) || terminal(run.metadata)) return undefined;
  const waitedMs = Math.max(0, Date.now() - wait.registeredAt);
  if (wait.typed) {
    reportWait(rt, run, "typed", { waitedMs });
    return leave("code-typed");
  }
  if ("status" in result) {
    const reason = result.status === "failed" ? result.error : result.status;
    reportWait(rt, run, "ended", { reason, waitedMs });
    return leave(`code-wait-${reason}`);
  }
  wait.opened = true;
  if (result.kind !== "code") {
    reportWait(rt, run, "ended", { reason: "unreadable", waitedMs });
    return leave("code-wait-unreadable");
  }
  // The address the code went to is compared on the device only (owner, 2026-12-11 04:53
  // UTC); one that cannot be compared, as an SMS's number, is the one-wait rule's.
  const fieldId = loginUsernameFieldId(authorized.connection, run.metadata.account.itemId);
  let username: string | undefined;
  if (fieldId)
    username = await rt
      .fields({
        account: run.metadata.account,
        connection: authorized.connection,
        fieldId,
      })
      .catch(() => undefined);
  if (!current(rt, run)) return undefined;
  const fits = username ? recipientFits(result.recipient, username) : "unknown";
  username = "";
  if (fits === "differs") {
    reportWait(rt, run, "recipient-differs", { via: result.via, waitedMs });
    return leave("recipient-differs");
  }
  const site = registrableSite(run.recipe.origin);
  if (result.via === "model" && result.sender && site)
    wait.learn = { site, channel: result.channel, sender: result.sender };
  reportWait(rt, run, "arrived", {
    channel: result.channel,
    via: result.via,
    reason: `recipient-${fits}`,
    waitedMs,
  });
  wait.delivered = true;
  return result.value;
}

/**
 * The person typed into the code input while the login waited (ADR 0092): the wait is
 * stopped, and the login, once its fill reads why, removes it and leaves the input to them.
 * A wait that already brought its code is not stopped.
 */
export function sentCodeTyped(rt: Runtime, run: Execution): void {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait || wait.ended || wait.delivered || wait.typed) return;
  wait.typed = true;
  wait.controller.abort();
}

/**
 * Ends the login's wait on the service once the login is over or left to the person:
 * acknowledged when a code of it was opened, else removed. A completed login that typed a
 * code which matched through the model check learns its sender first (ADR 0092, Learned
 * senders). The entry goes once the login has ended for good.
 */
export async function settleSentCode(rt: Runtime, run: Execution): Promise<void> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait) return;
  if (!wait.ended) {
    wait.ended = true;
    wait.controller.abort();
    const end = wait.opened ? rt.codeWaits?.ackCodeWait : rt.codeWaits?.removeCodeWait;
    void end?.(wait.handle);
  }
  if (run.metadata.state === "authenticated" && !run.metadata.unconfirmed && wait.learn) {
    const learn = wait.learn;
    delete wait.learn;
    await learnSender(rt, run, learn);
  }
  if (terminal(run.metadata)) rt.sentCodes.delete(run.metadata.id);
}

/** Drops a closed tab's wait: it is removed on the service, as nothing types its code. */
export function forgetSentCode(rt: Runtime, attemptId: string): void {
  const wait = rt.sentCodes.get(attemptId);
  rt.sentCodes.delete(attemptId);
  if (!wait || wait.ended) return;
  wait.controller.abort();
  const end = wait.opened ? rt.codeWaits?.ackCodeWait : rt.codeWaits?.removeCodeWait;
  void end?.(wait.handle);
}

/**
 * Adds the sender to the owner's synced `codeSenders` (ADR 0092), saved at once and
 * uploaded like an SSO mapping (ADR 0085), so its later codes for the site match without a
 * model call. A sender the list refuses, or one that would push the settings document over
 * its cap, is not learned; the log says why, never the sender.
 */
async function learnSender(
  rt: Runtime,
  run: Execution,
  learn: NonNullable<SentCodeWait["learn"]>,
): Promise<void> {
  const entry = v.safeParse(codeSenderSchema, {
    ...learn,
    sender: learn.channel === "email" ? learn.sender.toLowerCase() : learn.sender.trim(),
    learnedAt: new Date().toISOString(),
  });
  if (!entry.success) {
    reportWait(rt, run, "not-learned", { channel: learn.channel, reason: "sender-invalid" });
    return;
  }
  if (!rt.settings.update) {
    reportWait(rt, run, "not-learned", { channel: learn.channel, reason: "no-settings" });
    return;
  }
  let refused: string | undefined;
  try {
    await rt.settings.update(undefined, "code-sender", (snapshot) => {
      const codeSenders = learnCodeSender(snapshot.settings.codeSenders ?? [], entry.output);
      const settings = { ...snapshot.settings, codeSenders };
      if (settingsDocumentBytes(exportedSettings(settings)) > MAX_SETTINGS_DOCUMENT_BYTES) {
        refused = "settings-limit";
        throw new Error(refused);
      }
      return { ...snapshot, settings };
    });
  } catch {
    reportWait(rt, run, "not-learned", {
      channel: learn.channel,
      reason: refused ?? "save-failed",
    });
    return;
  }
  reportWait(rt, run, "learned", { channel: learn.channel, via: "model" });
}
