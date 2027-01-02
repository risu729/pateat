import { userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// Pages whose button stays disabled after a fill until the value is typed while its input keeps
// the focus (#2554, ADR 0010 amendment of 2026-12-30), as a login's fill and the wait of its
// next click see them. Synthetic pages and values.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    return { ok: false, reason: "stale-document" };
  },
}));

const cleanups: (() => void)[] = [];
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const id = (value: string) => ({ by: "id" as const, value });
const input = (name: string) => document.getElementById(name) as HTMLInputElement;
const button = () => document.getElementById("next") as HTMLButtonElement;
const address = "fixture@example.com";
const form = `<form><input id="account" type="text"><input id="other" type="text">
  <button id="next" type="button" disabled>Continue</button></form>`;

async function install(html = form) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}

/** The values each `input` event of `field` showed. */
function typedInto(field: HTMLInputElement): string[] {
  const values: string[] = [];
  field.addEventListener("input", () => values.push(field.value));
  return values;
}

/** The page's window is not focused, so Chrome sends it no focus event (see `page/focus.ts`). */
function unfocusedWindow() {
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const swallow = (event: Event) => {
    if (event.isTrusted) event.stopImmediatePropagation();
  };
  for (const type of ["focus", "focusin", "blur", "focusout"]) {
    addEventListener(type, swallow, true);
    cleanups.push(() => removeEventListener(type, swallow, true));
  }
}
/** The page's tab is in the background: it renders no frame, and its window is not focused. */
function hiddenTab() {
  unfocusedWindow();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  cleanups.push(() => Reflect.deleteProperty(document, "hidden"));
}

/**
 * Enables the button `delay` ms after the last change, when no blur came since the input took
 * focus.
 */
function enablesWhileFocused(
  field = input("account"),
  delay = 50,
  enable = () => {
    button().disabled = field.value === "";
  },
) {
  let focused = false;
  let check: ReturnType<typeof setTimeout> | undefined;
  field.addEventListener("focus", () => (focused = true));
  field.addEventListener("blur", () => (focused = false));
  field.addEventListener("input", () => {
    clearTimeout(check);
    check = setTimeout(() => {
      if (focused) enable();
    }, delay);
  });
}

let operations = 0;
function begin(message: Record<string, unknown>): { value?: unknown } {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  return answer;
}
async function answered(answer: { value?: unknown }): Promise<unknown> {
  // Short steps: typing takes a real task a character, during which the clock must not jump.
  for (let tick = 0; tick < 3_000 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(5);
  return answer.value;
}
const send = (message: Record<string, unknown>) => answered(begin(message));
function execute(
  step: Record<string, unknown>,
  values: Record<string, unknown>[] = [],
  extra = {},
) {
  operations += 1;
  return send({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-retype",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-retype" },
      stepIndex: 0,
      step: { path: observedPath(location.pathname), ...step },
    },
    values,
    ...extra,
  });
}
const fill = (name = "account", value = address, secret?: string, extra = {}) =>
  execute(
    { kind: "fill", effect: "prepare", fields: [{ slot: name, target: id(name) }] },
    [{ slot: name, value, ...(secret ? { secret } : {}) }],
    extra,
  );
const waitForButton = (timeoutMs = 10_000) => ({
  type: "login.await",
  readiness: {
    path: observedPath(location.pathname),
    require: "clickable",
    targets: [id("next")],
  },
  timeoutMs,
});
const awaitButton = (timeoutMs?: number) => send(waitForButton(timeoutMs));
const timedOut = { ok: false, reason: "timeout", miss: "not-clickable" };

describe("a button the page enables only while the filled input has focus", () => {
  it("is enabled by typing the last character again, and pressed", async () => {
    await install();
    enablesWhileFocused();
    const values = typedInto(input("account"));
    const clicked = vi.fn<() => void>();
    button().addEventListener("click", clicked);
    expect(await fill()).toMatchObject({ ok: true });
    expect(button().disabled).toBe(true);
    values.length = 0;
    const from = Date.now();
    expect(await awaitButton()).toEqual({ ok: true });
    expect(Date.now() - from).toBeLessThan(500);
    expect(values).toEqual([address.slice(0, -1), address]);
    expect(document.activeElement).toBe(input("account"));
    expect(await execute({ kind: "click", target: id("next"), purpose: "submit" })).toMatchObject({
      ok: true,
    });
    expect(clicked).toHaveBeenCalledOnce();
    expect(input("account").value).toBe(address);
  });

  it.each([
    ["an unfocused window", unfocusedWindow, 50],
    // Chrome runs a hidden page's timers once a second.
    ["a hidden tab", hiddenTab, 1_000],
  ])("is enabled in %s", async (_name, setUp, delay) => {
    await install();
    setUp();
    enablesWhileFocused(input("account"), delay);
    const events: string[] = [];
    expect(await fill()).toMatchObject({ ok: true });
    for (const type of ["focus", "input", "change", "blur"])
      input("account").addEventListener(type, () => events.push(type));
    expect(button().disabled).toBe(true);
    expect(await awaitButton()).toEqual({ ok: true });
    expect(events).toEqual(["focus", "input", "input"]);
    expect(input("account").value).toBe(address);
  });

  it("gets the input left with its events in an unfocused window", async () => {
    await install();
    unfocusedWindow();
    expect(await fill()).toMatchObject({ ok: true });
    const events: string[] = [];
    for (const type of ["change", "blur"])
      input("account").addEventListener(type, () => {
        events.push(type);
        if (type === "blur") button().disabled = false;
      });
    expect(await awaitButton()).toEqual({ ok: true });
    expect(events).toEqual(["change", "blur"]);
  });

  it("gets the check a page makes on change alone again", async () => {
    await install();
    let check: ReturnType<typeof setTimeout> | undefined;
    // Its answer, a second after the change, is dropped once the value changes again.
    input("account").addEventListener("input", () => {
      clearTimeout(check);
      button().disabled = true;
    });
    input("account").addEventListener("change", () => {
      clearTimeout(check);
      check = setTimeout(() => (button().disabled = false), 1_000);
    });
    expect(await fill()).toMatchObject({ ok: true });
    expect(button().disabled).toBe(true);
    expect(await awaitButton()).toEqual({ ok: true });
    expect(input("account").value).toBe(address);
  });

  it("is enabled in an open dialog whose own box has the focus", async () => {
    await install(`<dialog id="box" tabindex="-1">${form}</dialog>`);
    const box = document.querySelector("dialog")!;
    box.showModal();
    enablesWhileFocused();
    expect(await fill()).toMatchObject({ ok: true });
    // As a dialog that keeps the focus inside itself does once an input is left.
    box.focus();
    expect(await awaitButton()).toEqual({ ok: true });
    expect(input("account").value).toBe(address);
  });

  it("is enabled when it is no native button and aria-disabled", async () => {
    await install(`<form><input id="account" type="text">
      <div id="next" role="button" tabindex="0" aria-disabled="true">Continue</div></form>`);
    enablesWhileFocused(input("account"), 50, () => button().removeAttribute("aria-disabled"));
    expect(await fill()).toMatchObject({ ok: true });
    expect(button().hasAttribute("aria-disabled")).toBe(true);
    expect(await awaitButton()).toEqual({ ok: true });
  });

  it.each([
    // Apple Account's sign-in asks for a passkey again at each `focus`, which can fail again.
    ["a focused window, which gets no second focus", () => undefined, []],
    ["an unfocused window, which got no focus yet", unfocusedWindow, ["blur", "focus"]],
  ])("is enabled after the page focused the input itself in %s", async (_name, setUp, moves) => {
    await install();
    setUp();
    enablesWhileFocused();
    expect(await fill()).toMatchObject({ ok: true });
    expect(button().disabled).toBe(true);
    input("account").focus();
    const events: string[] = [];
    for (const type of ["focus", "blur"])
      input("account").addEventListener(type, () => events.push(type));
    const values = typedInto(input("account"));
    expect(await awaitButton()).toEqual({ ok: true });
    expect(events).toEqual(moves);
    expect(values).toEqual([address.slice(0, -1), address]);
    expect(document.activeElement).toBe(input("account"));
  });

  it("gets one more typing a fill, in the last input alone", async () => {
    await install();
    const first = typedInto(input("account"));
    const last = typedInto(input("other"));
    expect(
      await execute(
        {
          kind: "fill",
          effect: "prepare",
          fields: ["account", "other"].map((name) => ({ slot: name, target: id(name) })),
        },
        ["account", "other"].map((slot) => ({ slot, value: address })),
      ),
    ).toMatchObject({ ok: true });
    first.length = last.length = 0;
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(first).toEqual([]);
    expect(last).toEqual([address.slice(0, -1), address]);
    // The focus it kept is given up again.
    expect(document.activeElement).toBe(document.body);
    expect(await fill("other", `${address}.test`)).toMatchObject({ ok: true });
    last.length = 0;
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(last).toEqual([`${address}.tes`, `${address}.test`]);
  });
});

describe("a button the page enables only once the filled input is left", () => {
  it("is enabled by the fill, with nothing typed again", async () => {
    await install();
    input("account").addEventListener("input", () => (button().disabled = true));
    input("account").addEventListener("blur", () => (button().disabled = false));
    expect(await fill()).toMatchObject({ ok: true });
    const values = typedInto(input("account"));
    expect(await awaitButton()).toEqual({ ok: true });
    expect(values).toEqual([]);
  });

  it("is enabled when the page checks for a while on blur", async () => {
    await install();
    let check: ReturnType<typeof setTimeout> | undefined;
    input("account").addEventListener("input", () => {
      clearTimeout(check);
      button().disabled = true;
    });
    input("account").addEventListener("blur", () => {
      check = setTimeout(() => (button().disabled = false), 1_000);
    });
    expect(await fill()).toMatchObject({ ok: true });
    expect(button().disabled).toBe(true);
    expect(await awaitButton()).toEqual({ ok: true });
    expect(input("account").value).toBe(address);
  });
});

describe("typing the last character again", () => {
  it.each([
    ["the page changed the value", () => (input("account").value = "other@example.com")],
    ["the person is in another input", () => input("other").focus()],
    ["the person clicked into the input itself", () => userEvent.click(input("account"))],
    [
      "the person came to the input itself by a key",
      async () => {
        input("other").focus();
        await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      },
    ],
    ["the input is disabled", () => (input("account").disabled = true)],
    ["the button is gone", () => button().remove()],
  ])("is left out when %s", async (_name, change) => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    await change();
    const values = typedInto(input("account"));
    const active = document.activeElement;
    expect(await awaitButton(1_000)).toMatchObject({ ok: false, reason: "timeout" });
    expect(values).toEqual([]);
    expect(document.activeElement).toBe(active);
  });

  it("is left out when the person came from another frame, which got the key's start", async () => {
    // Before the content script's listeners, as that frame's keydown never reaches this one.
    const swallow = (event: Event) => event.stopImmediatePropagation();
    addEventListener("keydown", swallow, true);
    cleanups.push(() => removeEventListener("keydown", swallow, true));
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    input("account").focus();
    await userEvent.keyboard("{Shift}");
    const values = typedInto(input("account"));
    expect(await awaitButton(1_000)).toMatchObject({ ok: false, reason: "timeout" });
    expect(values).toEqual([]);
  });

  it("is left out when the input had focus and the value before the fill", async () => {
    await install();
    input("account").value = address;
    input("account").focus();
    expect(await fill()).toMatchObject({ ok: true });
    const values = typedInto(input("account"));
    expect(await awaitButton(1_000)).toMatchObject({ ok: false, reason: "timeout" });
    expect(values).toEqual([]);
    expect(document.activeElement).toBe(input("account"));
  });

  it.each([
    [
      "writes another value at the deletion",
      (field: HTMLInputElement) => {
        if (field.value === address.slice(0, -1)) field.value = "other@example.com";
      },
      address,
    ],
    [
      "completes the value itself at the deletion",
      (field: HTMLInputElement) => {
        if (field.value === address.slice(0, -1)) field.value = address;
      },
      address,
    ],
    [
      "writes the same value in capitals each time",
      (field: HTMLInputElement) => (field.value = field.value.toUpperCase()),
      address.toUpperCase(),
    ],
  ])("ends in a page that %s", async (_name, rewrite, held) => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    input("account").addEventListener("input", () => rewrite(input("account")));
    const values = typedInto(input("account"));
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(input("account").value).toBe(held);
    // Never a fight with the page: the deletion, the character and one more write at most.
    expect(values.length).toBeLessThanOrEqual(3);
  });

  it("is left out for a value the page grouped as it was typed", async () => {
    await install();
    const group = () => {
      const digits = input("account").value.replaceAll(" ", "");
      input("account").value = digits.replaceAll(/(.{4})(?=.)/gu, "$1 ");
    };
    input("account").addEventListener("input", group);
    expect(await fill("account", "12345678")).toMatchObject({ ok: true });
    expect(input("account").value).toBe("1234 5678");
    const values = typedInto(input("account"));
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(values).toEqual([]);
  });

  it.each([
    ["watched for its own submission", { code: { submit: id("next") } }],
    ["filled as any other value", {}],
  ])("is left out for a code %s", async (_name, extra) => {
    await install(`<form><input id="totp" type="text" autocomplete="one-time-code">
      <button id="next" type="button">Continue</button></form>`);
    expect(await fill("totp", "123456", "otp", extra)).toMatchObject({ ok: true });
    // A button disabled while the code goes in counts as its submission, so only from here on.
    button().disabled = true;
    expect(input("totp").value).toBe("123456");
    const code = typedInto(input("totp"));
    expect(await awaitButton(1_000)).toEqual(timedOut);
    expect(code).toEqual([]);
  });

  it("is left out for an identifier split over several inputs", async () => {
    await install(`<form><input id="no1" name="no1" type="text" maxlength="4">
      <input id="no2" name="no2" type="text" maxlength="4">
      <button id="next" type="button" disabled>Continue</button></form>`);
    expect(
      await execute(
        {
          kind: "fill",
          effect: "prepare",
          fields: [{ slot: "username", target: id("no1"), split: [4, 4] }],
        },
        [{ slot: "username", value: "12345678" }],
      ),
    ).toMatchObject({ ok: true });
    expect([input("no1").value, input("no2").value]).toEqual(["1234", "5678"]);
    const parts = [typedInto(input("no1")), typedInto(input("no2"))];
    expect(await awaitButton(1_000)).toEqual(timedOut);
    expect(parts).toEqual([[], []]);
  });
});

describe("a page that submits the value by itself once it is complete", () => {
  /** Submits at `complete` and keeps the button disabled for 3 s; the submissions so far. */
  function submitsItself(field: HTMLInputElement, complete: (value: string) => boolean) {
    const submissions: string[] = [];
    field.form!.addEventListener("submit", (event) => {
      event.preventDefault();
      submissions.push(field.value);
      button().disabled = true;
      setTimeout(() => (button().disabled = false), 3_000);
    });
    field.addEventListener("input", () => {
      if (complete(field.value)) field.form!.requestSubmit();
    });
    return submissions;
  }

  it.each([
    ["a password", 'type="password" maxlength="8"', "Synth-12", "password"],
    ["a password without a maxlength", 'type="password"', "Synth-12", "password"],
    ["an identifier as long as its maxlength", 'type="text" maxlength="8"', "12345678", undefined],
    ["an identifier without a maxlength", 'type="text"', "12345678", undefined],
  ])("gets %s once", async (_name, attributes, value, secret) => {
    await install(`<form><input id="account" ${attributes}>
      <button id="next" type="button">Continue</button></form>`);
    const submissions = submitsItself(input("account"), (typed) => typed.length === 8);
    const typed = typedInto(input("account"));
    expect(await fill("account", value, secret)).toMatchObject({ ok: true });
    expect(submissions).toEqual([value]);
    typed.length = 0;
    expect(await awaitButton()).toEqual({ ok: true });
    expect(submissions).toEqual([value]);
    expect(typed).toEqual([]);
  });

  it.each([
    ["a password", 'type="password"', "password"],
    ["an identifier as long as its maxlength", 'type="text" maxlength="8"', undefined],
  ])("gets %s once when only its button says so", async (_name, attributes, secret) => {
    await install(`<form><input id="account" ${attributes}>
      <button id="next" type="button" disabled>Continue</button></form>`);
    expect(await fill("account", "12345678", secret)).toMatchObject({ ok: true });
    const typed = typedInto(input("account"));
    expect(await awaitButton(3_000)).toEqual(timedOut);
    expect(typed).toEqual([]);
  });

  it("gets an identifier once while the form shows that it is busy", async () => {
    await install();
    input("account").addEventListener("change", () => {
      const busy = document.createElement("progress");
      input("account").form!.append(busy);
      setTimeout(() => {
        button().disabled = false;
        busy.remove();
      }, 3_000);
    });
    expect(await fill()).toMatchObject({ ok: true });
    const typed = typedInto(input("account"));
    expect(await awaitButton()).toEqual({ ok: true });
    expect(typed).toEqual([]);
  });
});

describe("a submission the page showed and refused", () => {
  it("gets the identifier once, also when the busy indicator is gone", async () => {
    await install();
    let sends = 0;
    input("account").addEventListener("change", () => {
      sends += 1;
      const busy = document.createElement("progress");
      input("account").form!.append(busy);
      setTimeout(() => busy.remove(), 2_000);
    });
    expect(await fill()).toMatchObject({ ok: true });
    const typed = typedInto(input("account"));
    expect(await awaitButton(5_000)).toEqual(timedOut);
    expect(typed).toEqual([]);
    expect(sends).toBe(1);
  });
});

describe("what ends the typing again", () => {
  it("leaves the focus alone once the login was cancelled", async () => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    const answer = begin(waitForButton(4_000));
    await vi.advanceTimersByTimeAsync(700);
    expect(document.activeElement).toBe(input("account"));
    begin({ type: "login.cancel" });
    await answered(answer);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(document.activeElement).toBe(input("account"));
  });

  it("writes nothing into an input reused on another path during the typing", async () => {
    await install();
    const from = location.href;
    cleanups.push(() => history.replaceState(null, "", from));
    expect(await fill()).toMatchObject({ ok: true });
    const typed = typedInto(input("account"));
    input("account").addEventListener(
      "input",
      () => {
        history.replaceState(null, "", "/synthetic-next");
        input("account").value = "";
      },
      { once: true },
    );
    expect(await awaitButton(3_000)).toMatchObject({ ok: false, miss: "path" });
    expect(input("account").value).toBe("");
    expect(typed).toEqual([address.slice(0, -1)]);
  });

  it("leaves the whole value when the login is cancelled during the typing", async () => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    input("account").addEventListener("input", () => void begin({ type: "login.cancel" }), {
      once: true,
    });
    expect(await awaitButton()).toEqual({ ok: false, reason: "cancelled" });
    expect(input("account").value).toBe(address);
  });

  it.each([
    ["types", () => userEvent.keyboard("x"), `${address}x`],
    ["clicks into it", () => userEvent.click(input("account")), address],
  ])("leaves the focus to the person who %s meanwhile", async (_name, act, held) => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    const answer = begin(waitForButton(4_000));
    for (let tick = 0; tick < 140; tick += 1)
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(5);
    expect(document.activeElement).toBe(input("account"));
    expect(input("account").value).toBe(address);
    await act();
    expect(await answered(answer)).toEqual(timedOut);
    expect(document.activeElement).toBe(input("account"));
    expect(input("account").value).toBe(held);
  });

  it.each([
    ["its attempt is cancelled", { type: "login.native.cancel", attemptId: "attempt-retype" }],
    ["the login ends", { type: "login.status", state: "blocked", stepIndex: 0 }],
    ["the login is left to the person", { type: "login.status", state: "watching", stepIndex: 0 }],
  ])("is nothing typed at all once %s", async (_name, message) => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    expect(await send(message)).toMatchObject({ ok: true });
    const typed = typedInto(input("account"));
    expect(await awaitButton(1_000)).toEqual(timedOut);
    expect(typed).toEqual([]);
  });

  it("is nothing typed at all after a click the page refused", async () => {
    await install();
    expect(await fill()).toMatchObject({ ok: true });
    expect(await execute({ kind: "click", target: id("next"), purpose: "submit" })).toMatchObject({
      ok: false,
    });
    const typed = typedInto(input("account"));
    expect(await awaitButton(1_000)).toEqual(timedOut);
    expect(typed).toEqual([]);
  });
});
