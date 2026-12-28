// The content script's click of an account switch's logout control (ADR 0063).
import type * as v from "valibot";
import { visible } from "../page/code-submission";
import { findLogoutTargets, safeLogoutControl, shownLayers } from "../page/logout-controls";
import { pageChange } from "../page/page-change";
import { pressElement } from "../page/script-url-click";
import type { commandSchema, logoutClickResultSchema } from "./wire";

type LogoutClick = Extract<v.InferOutput<typeof commandSchema>, { type: "login.logout.click" }>;

export async function clickLogout(
  command: LogoutClick,
  cancelled: () => boolean,
  stop: AbortSignal,
): Promise<v.InferOutput<typeof logoutClickResultSchema>> {
  // An account switch's click (ADR 0063): waits for the control to show, as a menu's
  // item does once the menu opens, then presses it as the executor presses a button.
  const url = location.href;
  const until = Date.now() + command.timeoutMs;
  const find = () =>
    findLogoutTargets(document, command.target).filter(
      (element): element is HTMLElement => element instanceof HTMLElement && visible(element),
    );
  let found = find();
  for (;;) {
    if (cancelled() || found.length > 0 || Date.now() >= until) break;
    // eslint-disable-next-line no-await-in-loop
    await pageChange(document, until, stop);
    found = find();
  }
  if (cancelled()) return { ok: false, reason: "cancelled" };
  if (location.href !== url) return { ok: false, reason: "page-changed" };
  if (found.length !== 1) return { ok: false, reason: found.length ? "ambiguous" : "missing" };
  const control = found[0]!;
  // A control that logs out everywhere or ends the account is never pressed, whoever
  // named it: a stored recipe, the model or the control's words (ADR 0063).
  if (!safeLogoutControl(control, command.purpose)) return { ok: false, reason: "unsafe" };
  const before = shownLayers(document);
  const pressed = await pressElement(control, () => !cancelled() && location.href === url);
  if (pressed === "missed")
    return { ok: false, reason: cancelled() ? "cancelled" : "page-changed" };
  if (command.watchMs === undefined) return { ok: true };
  // How the page reacts to a control found by its words (ADR 0063): a page that
  // navigates away ends this script, which the worker reads as navigated.
  const watchUntil = Date.now() + command.watchMs;
  for (;;) {
    if (cancelled()) return { ok: false, reason: "cancelled" };
    if (location.href !== url) return { ok: true, reacted: "navigated" };
    if (shownLayers(document) > before) return { ok: true, reacted: "dialog" };
    if (!control.isConnected || !visible(control)) return { ok: true, reacted: "changed" };
    if (Date.now() >= watchUntil) return { ok: true, reacted: "none" };
    // eslint-disable-next-line no-await-in-loop
    await pageChange(document, watchUntil, stop);
  }
}
