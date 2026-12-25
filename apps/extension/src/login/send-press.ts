import { sendsCodeHere } from "@pateat/contracts";
import { control, controlTexts } from "../page/code-destination";

/**
 * The person's own press of a button that has the tab's top document send a sign-in's code
 * (ADR 0092 amendment of 2026-12-25), as 「SMS送信」: a trusted click, which a key press on the
 * button makes too, on a control every text of which says that. A script's click, Pateat's own
 * included, is none. Only the fact is reported.
 */
export function watchSendPresses(
  document: Document,
  report: () => void,
  { top = window.top === window }: { top?: boolean } = {},
): () => void {
  if (!top) return () => undefined;
  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    const pressed = event
      .composedPath()
      .find((target): target is HTMLElement => target instanceof Element && control(target));
    const texts = pressed ? controlTexts(pressed) : [];
    if (texts.length > 0 && texts.every(sendsCodeHere)) report();
  };
  document.addEventListener("click", onClick, { capture: true });
  return () => document.removeEventListener("click", onClick, { capture: true });
}
