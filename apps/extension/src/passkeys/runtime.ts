import {
  INITIAL_PASSKEY_POLICY,
  type PasskeyPolicy,
  admitGetRequest,
  describeInvalidRequest,
  resolveRpId,
} from "@risu729/recludat-provider/webauthn";
import { CHOICE_ONLY_CAUSES, type SettingsChangeCause } from "@pateat/contracts";
import * as v from "valibot";

import { needsRelatedOrigins } from "./related-origins";
import { type PasskeyCandidate } from "./select";
import { RUNTIME_TIMEOUT_MS, runtimeMessageSchema, type RuntimeResult } from "./wire";

import { createPasskeyAnswer, PagePermissionRefusal } from "./runtime-answer";
import {
  type Sender,
  type PasskeySource,
  type After,
  type PasskeyStopCause,
  type ReportDetail,
  type ConditionalDecision,
  mediationOf,
  MAX_OPERATIONS,
  MAX_DOCUMENT_OPERATIONS,
  senderOrigin,
  ListedSite,
  abortable,
  type PasskeyRuntimeOptions,
  type Operation,
  type PageRead,
} from "./runtime-shared";
export {
  type Sender,
  type PasskeyItem,
  type PasskeyPageRequest,
  type PasskeySource,
  type PasskeyChoice,
  type PasskeyChooser,
  chooserWaitMs,
  type PasskeyRequestReport,
  type PasskeyStopCause,
  type ConditionalDecision,
  senderOrigin,
  abortable,
} from "./runtime-shared";
/**
 * Background coordinator for bridged `get()` requests. Every outcome but an assertion delegates,
 * except a chooser window left unanswered until the request's wait ran out, which fails, and a
 * conditional request withheld after a login of its page signed in (ADR 0034). A request of a
 * hostname whose requests go to the browser is handed on, and nothing is signed, chosen or
 * waited for by a login before the list is known (ADR 0007). In a managed browser, whose own
 * dialog nobody answers, a request that would be handed on is refused instead, unless it is
 * conditional (`refuseUnanswered`, ADR 0093).
 */
export function createPasskeyRuntime<TCandidate extends PasskeyCandidate>(
  source: PasskeySource<TCandidate>,
  options: PasskeyRuntimeOptions<TCandidate>,
) {
  const operations = new Map<string, Operation>();
  // Includes the final reply after `get` removes its operation. A manual handoff must
  // not slip between signing and returning the assertion to the content script. A
  // conditional request parked for its document's login is not counted while it waits:
  // that login is what answers it (ADR 0034).
  const answering = new Map<string, number>();
  /**
   * Requests still reading the device's policy, before they become operations: a page's
   * cancel that arrives meanwhile is kept here, so it is not lost.
   */
  const reading = new Map<string, { documentId: string; cancelled: boolean; related?: true }>();
  /**
   * The settings changed: requests not yet before the person stop. A save of only a choice
   * (`CHOICE_ONLY_CAUSES`), as the chooser's own "Always for this site", stops none.
   */
  const settingsChanged = (cause?: SettingsChangeCause) => {
    if (cause !== undefined && CHOICE_ONLY_CAUSES.has(cause)) return;
    for (const [id, operation] of operations) {
      // A person deciding is not interrupted; their choice is checked against the new settings.
      // A conditional request waiting for a login is not either: the login follows the
      // settings, and its answer is looked up under them (ADR 0034).
      if (operation.asked || operation.parked) continue;
      operation.cancelledBy ??= "settings-changed";
      operation.controller.abort();
      operations.delete(id);
    }
  };

  /**
   * At most one RP list is read for a document at a time, and at most
   * `MAX_DOCUMENT_OPERATIONS` across documents (ADR 0084), so a page cannot keep the worker
   * fetching.
   */
  const relatedReadAllowed = (documentId: string) => {
    const related = [...reading.values()].filter((entry) => entry.related);
    return (
      related.length < MAX_DOCUMENT_OPERATIONS &&
      !related.some((entry) => entry.documentId === documentId)
    );
  };
  /**
   * Whether a request naming `rpId`, an RP ID of another site, may be answered as one of
   * that RP ID (ADR 0084): only a request that admission refuses for that RP ID alone, on a
   * page whose passkeys are not left to the browser, while the vault holds a passkey with
   * that RP ID, and then only when the RP's list names the page. The page therefore never
   * picks a host to fetch from that the vault does not already name.
   */
  const relatedRpIdFor = async (
    origin: string,
    rpId: string,
    message: { request: unknown; userActivation: boolean },
    policy: PasskeyPolicy,
  ) => {
    const plain = admitGetRequest({
      origin,
      request: message.request,
      userActivation: message.userActivation,
      policy,
      conditional: options.conditional !== undefined,
    });
    if (plain.kind !== "delegate" || plain.reason !== "rp-id-mismatch") return false;
    try {
      if (options.browserSite && (await options.browserSite(origin))) return false;
      // Never aborted: the vault source does not cancel host queries.
      const held = await source.candidates(origin, rpId, new AbortController().signal);
      if (!held?.candidates.some((candidate) => candidate.rpId === rpId)) return false;
      return await options.relatedOrigins!.allows(origin, rpId);
    } catch {
      return false;
    }
  };

  async function get(
    message: {
      operationId: string;
      request: unknown;
      userActivation: boolean;
      focused: boolean;
      path?: string | undefined;
      account?: string | undefined;
      page?: PageRead | undefined;
    },
    origin: string,
    sent: {
      documentId: string;
      tabId: number;
      incognito: boolean;
      active: boolean;
      url: string;
    },
    detail: ReportDetail,
    after: After<TCandidate>,
  ): Promise<RuntimeResult> {
    const { documentId } = sent;
    let context: typeof sent & { reverification?: true } = sent;
    const { path } = message;
    if (operations.has(message.operationId) || reading.has(message.operationId))
      return { kind: "delegate", reason: "busy" };
    // Read before the limits below, so no wait falls between counting and adding.
    const pending: { documentId: string; cancelled: boolean; related?: true } = {
      documentId,
      cancelled: false,
    };
    reading.set(message.operationId, pending);
    let policy: PasskeyPolicy;
    let relatedRpId: string | undefined;
    let admission: ReturnType<typeof admitGetRequest>;
    let permissionRefusal: string | undefined;
    try {
      policy = (await options.policy?.(origin)) ?? INITIAL_PASSKEY_POLICY;
      const requested = (message.request as { rpId?: unknown } | null)?.rpId;
      if (
        options.relatedOrigins &&
        typeof requested === "string" &&
        needsRelatedOrigins(origin, requested) &&
        relatedReadAllowed(documentId)
      ) {
        pending.related = true;
        relatedRpId = (await relatedRpIdFor(origin, requested, message, policy))
          ? requested
          : undefined;
      }
      admission = admitGetRequest({
        origin,
        request: message.request,
        userActivation: message.userActivation,
        policy,
        conditional: options.conditional !== undefined,
        ...(relatedRpId === undefined ? {} : { relatedRpId }),
      });
      // Permission reads have the same pending identity/cancellation lifetime as the
      // presence policy. Capacity is checked only after every asynchronous read, with
      // no await between that check and registering the operation.
      if (admission.kind !== "delegate") {
        const request = admission.request;
        // A re-verification after Pateat's login in the tab, a `confirm` page (ADR 0035). A
        // conditional request belongs to a sign-in field and is left to its login (ADR 0034).
        permissionRefusal = await Promise.try(async () => {
          if (
            request.conditional !== true &&
            request.allowCredentialIds.length > 0 &&
            (await options.reverification?.(sent.tabId, origin, documentId).catch(() => {
              detail.cause = "account-lookup";
              throw new Error("reverification-unknown");
            }))
          ) {
            context = { ...sent, reverification: true };
            detail.reverification = true;
          }
          return options.pagePermission?.({
            ...context,
            origin,
            conditional: request.conditional === true,
            userActivation: message.userActivation,
            allowCredentials: request.allowCredentialIds.length > 0,
          });
        }).catch(() => (detail.cause ? "assertion-failed" : "settings-unavailable"));
      }
    } finally {
      reading.delete(message.operationId);
    }
    if (pending.cancelled) {
      detail.cause = "page-cancelled";
      return { kind: "cancelled" };
    }
    const documentOperations = [...operations.values()].filter(
      (operation) => operation.documentId === documentId,
    ).length;
    if (
      operations.has(message.operationId) ||
      operations.size >= MAX_OPERATIONS ||
      documentOperations >= MAX_DOCUMENT_OPERATIONS
    )
      return { kind: "delegate", reason: "busy" };
    if (admission.kind === "delegate") {
      if (admission.reason === "invalid-request") {
        const invalid = describeInvalidRequest(message.request);
        if (invalid) {
          detail.invalid = invalid.member;
          if (invalid.length !== undefined) detail.invalidLength = invalid.length;
        }
      }
      return admission;
    }
    if (permissionRefusal) return { kind: "delegate", reason: permissionRefusal };
    detail.rpId = admission.request.rpId;
    detail.allowCredentials = admission.request.allowCredentialIds.length;
    const conditional = admission.request.conditional === true;
    const immediate = admission.request.immediate === true;
    // Chrome rejects Immediate UI in incognito, so Pateat does not answer there (ADR 0052).
    if (immediate && context.incognito) return { kind: "delegate", reason: "immediate-incognito" };
    const controller = new AbortController();
    const operation: Operation = {
      documentId,
      controller,
      asked: false,
      choosing: false,
      parked: false,
    };
    operations.set(message.operationId, operation);
    const received = Date.now();
    const expire = () =>
      controller.abort(new DOMException("Passkey bridge timed out", "TimeoutError"));
    const budget = () => options.timeoutMs?.() ?? RUNTIME_TIMEOUT_MS;
    // A conditional request gets its budget once a login answers it (ADR 0034).
    let timer = conditional ? undefined : setTimeout(expire, budget());
    // The step running when something threw, for the report.
    let step: PasskeyStopCause = "account-lookup";
    // "Always for this site": Pateat answers nothing there, not even through a login. Read
    // alongside the lookups, so the deadline runs as without it; a failed read hands on.
    const listed = options.browserSite
      ? Promise.try(() => options.browserSite!(origin))
      : Promise.resolve(false);
    // Awaited by `unlisted`; a rejection is never left unhandled.
    listed.catch(() => undefined);
    /**
     * Throws ListedSite on a listed hostname; called before anything answers the request.
     * Asks again at each call, so a hostname chosen "Always" while the request waited, as a
     * parked conditional one does, holds for it too.
     */
    const unlisted = async (signal: AbortSignal) => {
      const current = step;
      step = "browser-site-lookup";
      if (await abortable(listed, signal)) throw new ListedSite();
      if (
        options.browserSite &&
        (await abortable(
          Promise.try(() => options.browserSite!(origin)),
          signal,
        ))
      )
        throw new ListedSite();
      step = current;
    };
    // Vault replacement waits while the vault is read for this request, never while a
    // conditional request waits for a login (ADR 0025, ADR 0034).
    let leave: (() => void) | undefined;
    const hold = async (signal: AbortSignal) => {
      const entering = Promise.resolve(options.hold?.());
      try {
        leave = await abortable(entering, signal);
      } catch (error) {
        void entering.then((late) => late?.());
        throw error;
      }
    };
    const answer = createPasskeyAnswer({
      source,
      options,
      request: admission.request,
      origin,
      context,
      message,
      operation,
      detail,
      after,
      received,
      unlisted,
      setStep: (next) => {
        step = next;
      },
      resetTimer: (remaining) => {
        clearTimeout(timer);
        timer = setTimeout(expire, remaining());
      },
    });
    // Told whether the answer of a login's conditional request went back (ADR 0034).
    let answered: ((signed: boolean) => void) | undefined;
    // A conditional request waits for the login of its page, if one starts or runs, which
    // answers it with its own item, hands it on or withholds it (ADR 0034).
    const waitForLogin = async (signal: AbortSignal): Promise<RuntimeResult> => {
      await unlisted(signal);
      step = "login-wait";
      operation.parked = true;
      const decision = await abortable(
        Promise.try(() =>
          options.conditional!({
            tabId: context.tabId,
            origin,
            documentId,
            signal,
            incognito: context.incognito,
            ...(path === undefined ? {} : { path }),
            ...(admission.request.allowCredentialIds.length > 0 ? { namesCredentials: true } : {}),
          }),
        ),
        signal,
      );
      operation.parked = false;
      if (decision.kind === "delegate") {
        if (decision.named) detail.namedCredential = true;
        return { kind: "delegate", reason: decision.reason };
      }
      if (decision.kind === "withhold") return { kind: "withheld" };
      if (decision.kind === "named") return answerNamed(decision, signal);
      answered = decision.answered;
      step = "passkey-lookup";
      await hold(signal);
      timer = setTimeout(expire, budget());
      let result: RuntimeResult;
      try {
        result = await answer(decision.item, signal);
      } catch (error) {
        if (signal.aborted || error instanceof ListedSite) throw error;
        detail.cause = step;
        result = { kind: "delegate", reason: "assertion-failed" };
      }
      // The page's path is read again before the assertion leaves: a request whose page
      // moved in place while it was signed is handed on, never answered (ADR 0034
      // amendment of 2026-11-17).
      if (
        result.kind === "assertion" &&
        decision.stillOnPath &&
        !(await abortable(
          Promise.try(decision.stillOnPath).catch(() => false),
          signal,
        ))
      ) {
        answered(false);
        answered = undefined;
        return { kind: "delegate", reason: "page-moved" };
      }
      const signed = result.kind === "assertion";
      answered(signed);
      answered = undefined;
      if (signed || signal.aborted) return result;
      // The login takes its password route instead; the request waits for that login
      // again, which never answers it twice.
      detail.answerFailed = result.kind === "delegate" ? result.reason : result.kind;
      clearTimeout(timer);
      timer = undefined;
      leave?.();
      leave = undefined;
      return waitForLogin(signal);
    };
    /**
     * A conditional request that names its credentials, with no login of its page and no
     * recipe on its path (ADR 0034 amendment of 2026-11-17): answered with the one vault
     * passkey it names, unless it is a re-verification after Pateat's login or its
     * own passkey sign-in in the tab, which goes to the browser or Bitwarden as a click's
     * does (ADR 0035). The page's path is read again before the assertion leaves, as for a
     * login's answer.
     */
    const answerNamed = async (
      decision: Extract<ConditionalDecision, { kind: "named" }>,
      signal: AbortSignal,
    ): Promise<RuntimeResult> => {
      detail.namedCredential = true;
      step = "account-lookup";
      if (
        options.reverification &&
        (await abortable(
          options.reverification(context.tabId, origin, context.documentId, true),
          signal,
        ))
      )
        return { kind: "delegate", reason: "confirm-fill" };
      step = "passkey-lookup";
      await hold(signal);
      timer = setTimeout(expire, budget());
      const result = await answer(undefined, signal, false, true);
      if (
        result.kind === "assertion" &&
        decision.stillOnPath &&
        !(await abortable(
          Promise.try(decision.stillOnPath).catch(() => false),
          signal,
        ))
      )
        return { kind: "delegate", reason: "page-moved" };
      return result;
    };
    /**
     * A re-verification: answering it completes the verification as a press would, so it is
     * answered only right after a press on its page, with the item of the tab's login and never
     * where money may move; the page and the login are read again once it signed. Any other
     * goes to the browser or Bitwarden (ADR 0035 amendment of 2026-12-30).
     */
    const answerReverification = async (signal: AbortSignal): Promise<RuntimeResult> => {
      if (!options.decideReverification) return { kind: "delegate", reason: "confirm-fill" };
      const { userActivation, page } = message;
      const decision = await abortable(
        options.decideReverification({ ...context, origin, userActivation, page }),
        signal,
      );
      if ("reason" in decision) return { kind: "delegate", reason: decision.reason };
      await hold(signal);
      const result = await answer(decision.item, signal, false, true);
      if (
        result.kind === "assertion" &&
        !(await abortable(
          Promise.try(decision.still).catch(() => false),
          signal,
        ))
      )
        return { kind: "delegate", reason: "page-moved" };
      return result;
    };
    /** Finds the answer: a re-verification, a login's wait, or the vault's passkeys. */
    const lookUp = async (signal: AbortSignal): Promise<RuntimeResult> => {
      step = conditional ? "login-wait" : "account-lookup";
      if (context.reverification) return await answerReverification(signal);
      if (conditional) return await waitForLogin(signal);
      await hold(signal);
      // A failed lookup fails closed: the catch below delegates.
      const login = await abortable(
        Promise.try(() => options.loginAccount?.(context.tabId, origin, context.documentId)),
        signal,
      );
      const { page } = message;
      if (
        login &&
        page &&
        options.leftLogin &&
        (await abortable(
          options.leftLogin(context.tabId, origin, context.documentId, page),
          signal,
        ))
      )
        return { kind: "delegate", reason: "confirm-money" };
      if (login) return await answer(login, signal);
      const moved = await movedItem(signal);
      return await answer(moved, signal, moved !== undefined);
    };
    /**
     * The item of a running login that moved to this page from another origin of its site,
     * or from an origin that may use the request's RP ID (ADR 0036 amendment of
     * 2026-11-17, ADR 0084). The RP's list is read only for an RP ID the login's item holds
     * a passkey for, so the page never picks a host to fetch from.
     */
    const movedItem = async (signal: AbortSignal) => {
      if (!options.movedLogin) return undefined;
      const moved = await abortable(
        Promise.try(() => options.movedLogin!(context.tabId, origin, context.documentId)),
        signal,
      );
      if (!moved) return undefined;
      const item = { connectionId: moved.connectionId, itemId: moved.itemId };
      const { rpId } = admission.request;
      if (!moved.sameSite && !resolveRpId(moved.origin, rpId).ok) {
        const held = await abortable(source.candidates(origin, rpId, signal, item), signal);
        const holds = held?.candidates.some((candidate) => candidate.rpId === rpId) === true;
        // Unknown is not "none": the site default must not answer for this login.
        if (!holds && !held?.complete) throw new Error("passkey-unavailable");
        if (
          !holds ||
          !options.relatedOrigins ||
          !(await abortable(options.relatedOrigins.allows(moved.origin, rpId), signal))
        )
          return undefined;
      }
      detail.movedLogin = true;
      return item;
    };
    try {
      const signal = controller.signal;
      const result = await lookUp(signal);
      // Whatever the lookup decided, a listed hostname's request is handed on as such.
      await unlisted(signal);
      return result;
    } catch (error) {
      answered?.(false);
      if (error instanceof PagePermissionRefusal) return { kind: "delegate", reason: error.reason };
      if (error instanceof ListedSite) return { kind: "delegate", reason: "browser-site" };
      // A lookup that failed on a listed hostname is handed on as such too.
      if (
        !controller.signal.aborted &&
        (await abortable(listed, controller.signal).catch(() => false))
      )
        return { kind: "delegate", reason: "browser-site" };
      const reason = controller.signal.reason as unknown;
      const timedOut = reason instanceof DOMException && reason.name === "TimeoutError";
      if (operation.choosing && controller.signal.aborted) {
        detail.chooser = timedOut ? "timeout" : "cancelled";
        // The person did not choose in time. As with the browser's own prompt, the request
        // fails instead of opening another prompt (ADR 0021).
        if (timedOut) return { kind: "not-allowed" };
      }
      if (timedOut) return { kind: "delegate", reason: "timeout" };
      if (controller.signal.aborted) {
        if (operation.cancelledBy) detail.cause = operation.cancelledBy;
        return { kind: "cancelled" };
      }
      detail.cause = step;
      return { kind: "delegate", reason: "assertion-failed" };
    } finally {
      clearTimeout(timer);
      leave?.();
      operations.delete(message.operationId);
    }
  }

  return {
    /** Local coordination only; a manual login must not overlap a page's passkey request. */
    active(documentId: string): boolean {
      let waiting = 0;
      for (const operation of operations.values())
        if (operation.documentId === documentId && operation.parked) waiting += 1;
      return (answering.get(documentId) ?? 0) > waiting;
    },
    /**
     * Settings changed, so in-flight operations no longer follow them and are cancelled. One
     * that opened the chooser window is left to its person; the passkey chosen there is looked
     * up again under the settings current then.
     */
    settingsChanged,
    async handle(message: unknown, sender: Sender): Promise<RuntimeResult | { ok: boolean }> {
      const parsed = v.safeParse(runtimeMessageSchema, message);
      const origin = senderOrigin(sender, options.extensionId);
      if (!parsed.success || !origin) return { kind: "delegate", reason: "invalid-sender" };
      const command = parsed.output;
      if (command.type === "passkey.cancel") {
        const operation = operations.get(command.operationId);
        const early = reading.get(command.operationId);
        if (!operation && early && early.documentId === sender.documentId) {
          early.cancelled = true;
          return { ok: true };
        }
        if (!operation || operation.documentId !== sender.documentId) return { ok: false };
        operation.cancelledBy ??= "page-cancelled";
        operation.controller.abort();
        return { ok: true };
      }
      const conditional =
        command.type === "passkey.get" &&
        typeof command.request === "object" &&
        command.request !== null &&
        "mediation" in command.request &&
        command.request.mediation === "conditional";
      try {
        // senderOrigin() accepted only a sender with a tab.
        options.asked?.(sender.tab!.id!, origin, !conditional, sender.documentId);
      } catch {
        // Never changes the answer.
      }
      if (command.type === "passkey.asked") return { ok: true };
      const documentId = sender.documentId!;
      answering.set(documentId, (answering.get(documentId) ?? 0) + 1);
      try {
        const { request } = command;
        // Read as the request comes in, for the report only; the answer never waits for it.
        const loginAtEntry = Promise.try(() =>
          options.loginAccount?.(sender.tab!.id!, origin, documentId),
        ).catch(() => undefined);
        if (!conditional)
          try {
            options.requested?.(sender.tab!.id!, origin);
          } catch {
            // Never changes the answer.
          }
        const detail: ReportDetail = {};
        const after: After<TCandidate> = {};
        const found = await get(
          command,
          origin,
          {
            documentId: sender.documentId!,
            tabId: sender.tab!.id!,
            incognito: sender.tab?.incognito === true,
            url: sender.url!,
            // A prerendered or cached document never gets a window.
            active: sender.documentLifecycle === "active",
          },
          detail,
          after,
        );
        const reason = found.kind === "delegate" ? found.reason : undefined;
        // One the page itself cancelled waits for nothing more.
        const result: RuntimeResult =
          options.refuseUnanswered &&
          !conditional &&
          (reason !== undefined ||
            (found.kind === "cancelled" && detail.cause !== "page-cancelled"))
            ? { kind: "not-allowed" }
            : found;
        if (result.kind === "assertion" && detail.rpId !== undefined && after.signed)
          try {
            options.answered?.(sender.tab!.id!, origin, detail.rpId, after.signed, {
              ...(after.silent ? { silent: true } : {}),
              incognito: sender.tab?.incognito === true,
              // senderOrigin() accepted only a top document with an ID.
              documentId: sender.documentId!,
            });
          } catch {
            // Never changes the answer.
          }
        const remembered = after.remember;
        const mediation = mediationOf(request);
        if (mediation) detail.mediation = mediation;
        if (typeof request === "object" && request !== null && "uiMode" in request)
          if (request.uiMode === "immediate") detail.uiMode = "immediate";
        if (remembered && options.remember) {
          const remember = options.remember;
          // After the reply is on its way: saving settings cancels pending passkey requests.
          setTimeout(() => void remember(origin, remembered).catch(() => undefined), 0);
        }
        if (after.browserSite && options.addBrowserSite) {
          const add = options.addBrowserSite;
          setTimeout(() => void add(origin).catch(() => undefined), 0);
        }
        const report = (login?: unknown) => {
          try {
            options.report?.({
              ...detail,
              // senderOrigin() accepted only a sender with a tab.
              tabId: sender.tab!.id!,
              origin,
              outcome: result.kind,
              ...(reason === undefined ? {} : { reason }),
              ...(login ? { duringLogin: true } : {}),
            });
          } catch {
            // A report must never change the answer.
          }
        };
        // A request that is not answered is reported once the login read as it came in is
        // known, after the reply is on its way.
        if (reason !== undefined) void loginAtEntry.then(report);
        else report();
        return result;
      } finally {
        const remaining = (answering.get(documentId) ?? 1) - 1;
        if (remaining > 0) answering.set(documentId, remaining);
        else answering.delete(documentId);
        try {
          options.finished?.();
        } catch {
          // Never changes the answer.
        }
      }
    },
  };
}
