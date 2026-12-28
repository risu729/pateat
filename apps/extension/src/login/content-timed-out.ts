// The content script's answers about a page that only says its session timed out (ADR 0031
// amendment of 2026-12-28).
import type * as v from "valibot";
import { entryHref } from "../page/entry";
import { settled } from "../page/quiet";
import { pressElement } from "../page/script-url-click";
import { timeoutReturn } from "../page/timeout-notice";
import { offerQuietMs } from "./content-dom";
import type { commandSchema, timedOutLookResultSchema, timedOutPressResultSchema } from "./wire";

type Command = v.InferOutput<typeof commandSchema>;
type Look = Extract<Command, { type: "login.timed-out.look" }>;
type Press = Extract<Command, { type: "login.timed-out.press" }>;

/** Reads the page once it loaded and its DOM was quiet for the offer's time (ADR 0057). */
export async function lookTimedOut(
  { timeoutMs }: Look,
  cancelled: () => boolean,
): Promise<v.InferOutput<typeof timedOutLookResultSchema>> {
  const until = Date.now() + timeoutMs;
  await settled(document, offerQuietMs, until);
  // A page that never became quiet may still show more to use.
  if (cancelled() || Date.now() >= until) return { ok: false };
  const control = timeoutReturn(document);
  if (!control) return { ok: true, shows: false };
  const href = entryHref(control);
  return { ok: true, shows: true, url: location.href, ...(href === undefined ? {} : { href }) };
}

/** Presses the control the worker checked, only while the page still is that notice. */
export async function pressTimedOut(
  { url, href }: Press,
  cancelled: () => boolean,
): Promise<v.InferOutput<typeof timedOutPressResultSchema>> {
  const same = () => !cancelled() && location.href === url;
  const control = same() ? timeoutReturn(document) : undefined;
  if (!control || entryHref(control) !== href) return { ok: false };
  // Once `pointerdown` was sent it counts as pressed, whatever the page did after it.
  return { ok: (await pressElement(control, same)) !== "missed" };
}
