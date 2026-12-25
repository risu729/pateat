/**
 * Hears each change of a field's value while on, in the document and in the shadow trees
 * found (`root`): a script or the browser that fills in the account changes no element, which
 * is all a page's observer reports. It reads no value and has no end of its own.
 */
export function createValueWatch(changed: () => void) {
  let listening: AbortController | undefined;
  let heard = new WeakSet<ShadowRoot>();
  const listen = (target: Document | ShadowRoot, { signal }: AbortController) => {
    for (const event of ["input", "change"])
      target.addEventListener(event, changed, { capture: true, signal });
  };
  return {
    set(on: boolean): void {
      if (on === (listening !== undefined)) return;
      listening?.abort();
      listening = on ? new AbortController() : undefined;
      heard = new WeakSet();
      if (listening) listen(document, listening);
    },
    /** An event that is not composed, as `change`, is heard only inside its shadow tree. */
    root(root: ShadowRoot): void {
      if (!listening || heard.has(root)) return;
      heard.add(root);
      listen(root, listening);
    },
  };
}
