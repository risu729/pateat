// Kept apart from select-option.ts, which reads the DOM's prototypes as it loads, so that
// the background, which has no DOM, can load the page rules that use this.

/** The options a person could choose: enabled, shown, and not in a disabled group. */
export function choosableOptions(select: HTMLSelectElement): HTMLOptionElement[] {
  return [...select.options].filter((option) => {
    const group = option.parentElement;
    return !(
      option.disabled ||
      option.hidden ||
      (group instanceof HTMLOptGroupElement && group.disabled)
    );
  });
}
