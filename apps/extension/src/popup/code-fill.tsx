import type { TFunction } from "i18next";
import { TextCursorInput } from "lucide-react";
import type { CodeFillShown } from "../login/code-wait-wire";
import { Button } from "../options/button";

/**
 * The popup's button for the code of a page after the login that may move money (ADR 0035
 * amendment of 2026-12-25): Pateat types the code there only once it is pressed, and never
 * sends it. The page section's line above says so.
 */
export function CodeFillAction({
  t,
  fill,
  busy,
  onFill,
}: {
  t: TFunction;
  fill: CodeFillShown;
  busy: boolean;
  onFill: (fill: CodeFillShown) => void;
}) {
  return (
    <Button
      id="popup-fill-code"
      type="button"
      className="w-full gap-2"
      aria-describedby="popup-page-code-fill"
      disabled={busy}
      focusableWhenDisabled={busy}
      onClick={() => onFill(fill)}
    >
      <TextCursorInput size={16} strokeWidth={2} aria-hidden="true" />
      {t("Fill the code")}
    </Button>
  );
}
