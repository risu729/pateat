import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { ContentSession } from "./content-session";
import {
  changedSincePress,
  quietSinceError,
  replacedPressed,
  watchResponses,
} from "./content-responses";

// What a page's own requests answered after a press (ADR 0034 amendment of 2026-12-25).
// The test server answers an unknown path under `/@fs/` with an HTTP error, and this module.
const session = () => ({}) as ContentSession;
const missing = () => `/@fs/synthetic-missing-${crypto.randomUUID()}`;
const present = () => `${new URL(import.meta.url).pathname}?synthetic=${crypto.randomUUID()}`;
let context: ContentSession | undefined;
afterEach(() => {
  context?.responses?.stop();
  context = undefined;
  document.body.innerHTML = "";
});
/** The page's request, and that the browser listed it, as the observer is then told too. */
async function ask(url: string) {
  const { status } = await fetch(url);
  await vi.waitFor(() =>
    expect(performance.getEntriesByName(new URL(url, location.href).href)).toHaveLength(1),
  );
  // Observers are told in a task of their own.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return status;
}

test("counts the quiet time from the last answer once one is an error", async () => {
  context = session();
  watchResponses(context, location.hostname, document.body);
  expect(await ask(present())).toBeLessThan(400);
  expect(quietSinceError(context)).toBeUndefined();
  expect(await ask(missing())).toBeGreaterThanOrEqual(400);
  const first = context.responses!.endedAt;
  expect(quietSinceError(context)).toBeGreaterThanOrEqual(0);
  // A later answer without an error starts the quiet time again.
  await ask(present());
  expect(context.responses!.endedAt).toBeGreaterThan(first);
  expect(quietSinceError(context)).toBeGreaterThanOrEqual(0);
});

test("ignores another site's answers, those before the press and those after it was let go", async () => {
  expect(await ask(missing())).toBeGreaterThanOrEqual(400);
  context = session();
  watchResponses(context, "elsewhere.example", document.body);
  await ask(missing());
  expect(quietSinceError(context)).toBeUndefined();
  watchResponses(context, location.hostname, document.body);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(quietSinceError(context)).toBeUndefined();
  context.responses!.stop();
  await ask(missing());
  expect(quietSinceError(context)).toBeUndefined();
});

test("keeps the status of an answer that says nothing of what was typed", () => {
  let told: PerformanceObserverCallback | undefined;
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(callback: PerformanceObserverCallback) {
        told = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    context = session();
    watchResponses(context, "login.example", document.body);
  } finally {
    vi.unstubAllGlobals();
  }
  const answer = (responseStatus: number, name = "https://api.login.example/auth") => {
    const at = performance.now();
    const entry = { initiatorType: "fetch", startTime: at, responseEnd: at, responseStatus, name };
    told!({ getEntries: () => [entry] } as never, {} as never);
    return context!.responses!.refused;
  };
  expect(answer(200)).toBeUndefined();
  // Some sites answer a wrong password so.
  expect(answer(401)).toBeUndefined();
  expect(answer(403)).toBeUndefined();
  expect(answer(429, "https://ads.example/log")).toBeUndefined();
  expect(answer(429)).toBe(429);
  expect(answer(200)).toBe(429);
  expect(answer(503)).toBe(503);
  // The person tried again, and the site read what they typed.
  expect(answer(401)).toBeUndefined();
});

const pressed = (html: string) => {
  document.body.innerHTML = html;
  context = session();
  watchResponses(context, location.hostname, document.body);
  return context;
};

test("takes the page as changed when it embeds one that is let ask for a passkey", () => {
  const plain = pressed('<iframe srcdoc="" allow="identity-credentials-get"></iframe>');
  expect(changedSincePress(plain, document)).toBe(false);
  const asking = pressed('<iframe srcdoc="" allow="publickey-credentials-get *"></iframe>');
  expect(changedSincePress(asking, document)).toBe(true);
  expect(changedSincePress(session(), document)).toBe(true);
});

test("takes the page as changed by a modal dialog that opened since the press only", () => {
  const dialog = (id: string) => `<div id="${id}" role="dialog" aria-modal="true">Sign in</div>`;
  const before = pressed(dialog("before"));
  expect(changedSincePress(before, document)).toBe(false);
  document.body.insertAdjacentHTML("beforeend", dialog("since"));
  expect(changedSincePress(before, document)).toBe(true);
});

test("takes the page as changed by the person's typing or click, not by a script's", async () => {
  const html = '<input aria-label="Name"><button type="button">Other</button>';
  const typed = pressed(html);
  const input = document.querySelector("input")!;
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  document.querySelector("button")!.click();
  expect(changedSincePress(typed, document)).toBe(false);
  await userEvent.type(input, "a");
  expect(changedSincePress(typed, document)).toBe(true);
  const clicked = pressed(html);
  expect(changedSincePress(clicked, document)).toBe(false);
  await userEvent.click(document.querySelector("button")!);
  expect(changedSincePress(clicked, document)).toBe(true);
});

test("tells that the page took the pressed button out, though one of its text is back", () => {
  expect(replacedPressed(session())).toBe(false);
  const button = "<button type='button'>Sign in with a passkey</button>";
  document.body.innerHTML = `<main>${button}</main>`;
  context = session();
  const own = document.querySelector("button")!;
  watchResponses(context, location.hostname, own);
  own.disabled = true;
  expect(replacedPressed(context)).toBe(false);
  document.querySelector("main")!.innerHTML = button;
  expect(replacedPressed(context)).toBe(true);
});

test("tells that the page took out the passwords shown at the press, though the button stays", () => {
  const password = "<input type='password' aria-label='Password'>";
  const view = (fields: string) => {
    document.body.innerHTML = `<main><div>${fields}</div><button type='button'>Passkey</button></main>`;
    context = session();
    watchResponses(context, location.hostname, document.querySelector("button")!);
    return { fields: document.querySelector("div")!, context };
  };
  const swapped = view(`<input aria-label='Name'>${password}`);
  // A page that only disables its form while it asks its server keeps the field.
  document.querySelector("button")!.disabled = true;
  document.querySelectorAll("input").forEach((input) => (input.disabled = true));
  expect(replacedPressed(swapped.context)).toBe(false);
  // So does one that draws its form anew meanwhile.
  swapped.fields.innerHTML = `<input aria-label='Name'>${password}`;
  expect(replacedPressed(swapped.context)).toBe(false);
  swapped.fields.innerHTML = "<input aria-label='Name'>";
  expect(replacedPressed(swapped.context)).toBe(true);
  // No password showed at the press, so none went.
  for (const fields of ["<input aria-label='Name'>", `<p hidden>${password}</p>`]) {
    const other = view(fields);
    other.fields.innerHTML = "";
    expect(replacedPressed(other.context)).toBe(false);
  }
});
