// Value-free document-start guard for profile/site autofill (ADR 0035).
// The isolated world's state survives worker restarts and content reconnects. Identity
// aliases protect a replacement input too; an ambiguous identity sacrifices autofill.
import { shadowRootOf, shadowRoots } from "./shadow";

const key = Symbol.for("pateat.fillEdits");
type State = {
  active: boolean;
  touched: WeakSet<Element>;
  /** Inputs edited since Pateat last wrote into them, if it ever did. */
  edited: WeakSet<Element>;
  identities: Set<string>;
  opaque: boolean;
  filled: Set<string>;
  /** Inputs Pateat itself wrote a value into in this document, never the value. */
  wrote: WeakSet<Element>;
};
type Holder = { [key]?: State };
const aliases = (input: Element): string[] => {
  const kind = `${input.localName}:${input instanceof HTMLInputElement ? input.type : input.localName}`;
  const names = ["id", "name", "autocomplete"].flatMap((name) => {
    const value = input.getAttribute(name);
    return value ? [`${kind}:${name}:${value}`] : [];
  });
  return [kind, ...names];
};
/** Installed at document_start; never reads a value, label, selection or typed key. */
export function recordFillEdits(document: Document, window: Window): () => void {
  const holder = window as unknown as Holder;
  if (holder[key])
    return () => {
      holder[key]!.active = false;
    };
  const state: State = {
    active: document.readyState === "loading",
    touched: new WeakSet(),
    edited: new WeakSet(),
    identities: new Set(),
    opaque: false,
    filled: new Set(),
    wrote: new WeakSet(),
  };
  holder[key] = state;
  const roots = new Set<ShadowRoot>();
  const typed = (event: Event) => {
    if (!event.isTrusted) return;
    const path = event.composedPath();
    const input = path.find(
      (node): node is Element =>
        node instanceof Element && ["input", "select", "textarea"].includes(node.localName),
    );
    if (!input) {
      // A closed shadow root conceals the target from a listener outside it; the root's
      // own listener sees it. One not listened to yet leaves no later field provably
      // untouched. An edit of no field, as of an editable region, touches none.
      const [origin] = path;
      const root = origin instanceof Element ? shadowRootOf(origin) : null;
      if (root && !roots.has(root)) state.opaque = true;
      return;
    }
    state.touched.add(input);
    state.edited.add(input);
    for (const identity of aliases(input)) state.identities.add(identity);
    if (state.identities.size > 1024) state.opaque = true;
  };
  const events = ["beforeinput", "input", "change", "paste", "drop", "compositionstart"];
  const attach = () => {
    for (const root of shadowRoots(document))
      if (!roots.has(root)) {
        roots.add(root);
        for (const event of events) root.addEventListener(event, typed, true);
      }
  };
  attach();
  const observer = new MutationObserver(attach);
  observer.observe(document, { childList: true, subtree: true });
  window.addEventListener("focusin", attach, true);
  for (const event of events) window.addEventListener(event, typed, true);
  return () => {
    state.active = false;
    observer.disconnect();
    window.removeEventListener("focusin", attach, true);
    for (const root of roots)
      for (const event of events) root.removeEventListener(event, typed, true);
    for (const event of events) window.removeEventListener(event, typed, true);
  };
}
export function fillEditsReady(window: Window): boolean {
  return (window as unknown as Holder)[key]?.active === true;
}

export function fillUntouched(window: Window, input: Element): boolean {
  const state = (window as unknown as Holder)[key];
  return Boolean(
    state?.active &&
    !state.opaque &&
    !state.touched.has(input) &&
    !aliases(input).some((identity) => state.identities.has(identity)),
  );
}

/** Claim before mutation; a stale acknowledgement never causes a second write. */
export function claimFill(
  window: Window,
  input: Element,
  attempt: string,
  step: number,
  slot: string,
): boolean {
  const state = (window as unknown as Holder)[key];
  if (
    !state?.active ||
    state.opaque ||
    state.touched.has(input) ||
    aliases(input).some((identity) => state.identities.has(identity))
  )
    return false;
  const identity = JSON.stringify([attempt, step, slot]);
  if (state.filled.has(identity)) return false;
  if (state.filled.size >= 1024) return false;
  state.filled.add(identity);
  return true;
}

/** Records that Pateat is about to write a value into `input`, as any of its fills does. */
export function noteFillWrite(window: Window, input: Element): void {
  const state = (window as unknown as Holder)[key];
  state?.wrote.add(input);
  state?.edited.delete(input);
}

/**
 * Whether Pateat wrote into `input` and no trusted input event shows that the person, or
 * another extension, edited it since. Unlike for `fillUntouched`, an edit from before the
 * write, which replaced it, does not count. It reads no value: a value a page script set
 * without an event is not seen, so it counts as Pateat's own.
 */
export function fillWrote(window: Window, input: Element): boolean {
  const state = (window as unknown as Holder)[key];
  return Boolean(
    state?.active && !state.opaque && state.wrote.has(input) && !state.edited.has(input),
  );
}
