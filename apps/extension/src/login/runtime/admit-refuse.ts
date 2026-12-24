import { cancelSso } from "./sso/flow";
import { endHandoffChoice } from "./sso-state";
import { fenceHandoff } from "./sso/handoff";
import { sameLoginDocument } from "@pateat/contracts";
import { publish } from "./attempt";
import type { Readiness } from "./types";
import { note } from "./generation";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";

/** Refuses the document: ends what waited for its login, logs why and tells the document. */
export async function refuseDocument(
  rt: Runtime,
  ctx: AdmitContext,
  reason: string,
  detail?: string,
  unrelated?: boolean,
  candidates?: number,
): Promise<Readiness> {
  const ssoParent = rt.sso.flows.get(ctx.document.tabId);
  const passing = [
    "recipe-not-found",
    "form-not-ready",
    "tab-busy",
    "generation-in-progress",
    "sso-in-progress",
  ].includes(reason);
  if (ssoParent && ctx.document.origin === ssoParent.selected.origin && !passing)
    cancelSso(rt, ctx.document.tabId, "sso-idp-admission-stopped");
  // A refused hand-off ends for good, as an SSO flow does (#1847). One the page's recipe
  // refused, as `sso-identifier:fills-other`, fences the page, so its next announcement
  // waits for the person's entry choice instead of resolving the hand-off again; a pause,
  // which ends, does not.
  const native = rt.sso.native.get(ctx.document.tabId);
  if (native && sameLoginDocument(native.document, ctx.document) && !passing) {
    if (
      native.handoff &&
      native.attemptId === undefined &&
      !ctx.manual &&
      detail?.startsWith("sso-identifier:") &&
      detail !== "sso-identifier:paused"
    )
      fenceHandoff(
        rt,
        ctx.document.tabId,
        ctx.document.origin,
        ctx.live.path,
        `${reason}:${detail}`,
      );
    endHandoffChoice(rt.sso, ctx.document.tabId);
  }
  note(rt, ctx.document, ctx.live.url, reason, detail, unrelated, candidates);
  ctx.live.state = "denied";
  ctx.live.reason = reason;
  if (detail === undefined) delete ctx.live.refusal;
  else ctx.live.refusal = detail;
  await publish(rt, ctx.live);
  return { ok: false, reason };
}
