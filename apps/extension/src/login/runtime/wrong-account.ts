import * as v from "valibot";
import type { LoginOperation } from "@pateat/contracts";
import { change, current, endFillOnly, send, withdrawSwitch } from "./attempt";
import type { Execution } from "./types";
import type { Runtime } from "./state";

/**
 * A step the document refused because the page shows another account, with nothing filled
 * or clicked: the login ends `wrong-account` and, when the page's account switch can be
 * clicked (`switchable`) and the login may click it, clicks it once (owner decision,
 * 2026-10-11). A fill-only login ends and asks.
 */
export async function wrongAccount(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  switchable: boolean,
): Promise<void> {
  const switched =
    switchable &&
    !run.metadata.accountSwitched &&
    !run.metadata.fillOnly &&
    !run.metadata.signInFill;
  await change(rt, run, {
    type: "WRONG_ACCOUNT",
    operationId: operation.operationId,
    document: run.live.document,
    ...(switched ? { switched: true } : {}),
  });
  // The page shows another account: a fill-only login ends and asks.
  if (run.metadata.signInFill) return;
  if (run.metadata.fillOnly) {
    await endFillOnly(rt, run);
    return;
  }
  // The switch is recorded before the click, so the page it leads to starts a new
  // attempt instead of resuming this one (owner decision, 2026-10-11).
  if (run.metadata.outcome === "account-switched") {
    const clicked =
      current(rt, run) &&
      v.safeParse(
        v.object({ ok: v.literal(true) }),
        await send(rt, run.live, {
          type: "login.switch",
          operationId: operation.operationId,
        }).catch(() => undefined),
      ).success;
    // Without the click the attempt ends as `wrong-account` and keeps its tab.
    if (!clicked) await withdrawSwitch(rt, run);
  }
}
