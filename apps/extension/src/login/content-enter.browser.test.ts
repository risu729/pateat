import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import {
  MAIN_WORLD_CLICK,
  MAIN_WORLD_SUBMIT,
  installMainWorldClicks,
} from "../page/script-url-click";
import { installLoginContent } from "./content";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, onDestination } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  onDestination: { run: undefined as (() => void) | undefined },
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
    if (message["type"] === "login.destination.check") {
      onDestination.run?.();
      return { ok: true };
    }
    return message["type"] === "login.operation.authorize"
      ? true
      : { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
let operations = 0;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  operations = 0;
  onDestination.run = undefined;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const target = { by: "id" as const, value: "password" };
async function execute(kind: "fill" | "click", more: Record<string, unknown> = {}) {
  const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
  const path = observedPath(location.pathname);
  const operationId = `operation-enter-${++operations}`;
  const message = {
    version: 1,
    type: "login.execute",
    token,
    operation: {
      version: 1,
      attemptId: "attempt-enter",
      operationId,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-enter" },
      stepIndex: kind === "fill" ? 0 : 1,
      step:
        kind === "fill"
          ? { kind, effect: "prepare", path, fields: [{ slot: "password", target }] }
          : { kind, path, target, purpose: "submit", press: "enter" },
    },
    values: kind === "fill" ? [{ slot: "password", value: "synthetic-secret" }] : [],
    ...more,
  };
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (value) => (answer.value = value));
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  expect(answer.value).toMatchObject({ operationId, documentId: "document-enter" });
  return answer.value;
}

async function formWith(
  names: string[],
  { invalid = false, noValidate = false, action = "" } = {},
) {
  document.body.innerHTML = `<form ${noValidate ? "novalidate" : ""} ${action ? `action="${action}"` : ""}>
    <input id="password" type="password" required>
    ${names.map((name) => `<input type="hidden" name="${name}" value="synthetic">`).join("")}
  </form>`;
  const form = document.querySelector("form")!;
  const submitted = vi.fn((event: SubmitEvent) => event.preventDefault());
  form.addEventListener("submit", submitted);
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
  expect(await execute("fill")).toMatchObject({ ok: true, mutation: "possible" });
  const input = document.querySelector<HTMLInputElement>("#password")!;
  expect(input.value).toBe("synthetic-secret");
  if (invalid) input.pattern = "different";
  return { form, submitted };
}

describe("Enter submission with form properties shadowed by named controls", () => {
  it.each(["checkValidity", "requestSubmit", "noValidate", "contains", "isConnected"])(
    "submits a valid filled form with a hidden control named %s",
    async (name) => {
      const { form, submitted } = await formWith([name]);
      expect(Reflect.get(form, name)).toBeInstanceOf(HTMLInputElement);
      expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
      expect(submitted).toHaveBeenCalledOnce();
    },
  );

  it("follows the answers to the page's requests from then on (ADR 0029 amendment of 2026-12-30)", async () => {
    const observe = vi.spyOn(PerformanceObserver.prototype, "observe");
    const { submitted } = await formWith([]);
    expect(await execute("click", { responses: "login.example" })).toMatchObject({ ok: true });
    expect(submitted).toHaveBeenCalledOnce();
    expect(observe).toHaveBeenCalledWith({ type: "resource" });
    observe.mockRestore();
  });

  it("refuses an invalid form even when a hidden noValidate control is present", async () => {
    const { form, submitted } = await formWith(["noValidate", "checkValidity"], { invalid: true });
    expect(form.hasAttribute("novalidate")).toBe(false);
    expect(Reflect.get(form, "noValidate")).toBeInstanceOf(HTMLInputElement);
    expect(await execute("click")).toMatchObject({
      ok: false,
      reason: "fill-rejected",
      detail: "form-invalid",
      mutation: "none",
    });
    expect(submitted).not.toHaveBeenCalled();
  });

  it("honors the actual novalidate attribute despite every shadowing name", async () => {
    const { form, submitted } = await formWith(["checkValidity", "requestSubmit", "noValidate"], {
      invalid: true,
      noValidate: true,
    });
    expect(HTMLFormElement.prototype.checkValidity.call(form)).toBe(false);
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
  });

  it("honors formnovalidate on the default button that appears after filling", async () => {
    const { form, submitted } = await formWith(["checkValidity", "noValidate"], { invalid: true });
    form.insertAdjacentHTML("beforeend", '<button type="submit" formnovalidate>Sign in</button>');
    expect(HTMLFormElement.prototype.checkValidity.call(form)).toBe(false);
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
  });

  it("submits through a default button added after filling despite a control named contains", async () => {
    const { form, submitted } = await formWith(["contains", "isConnected"]);
    form.insertAdjacentHTML("beforeend", '<button type="submit">Sign in</button>');
    expect(Reflect.get(form, "contains")).toBeInstanceOf(HTMLInputElement);
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
  });

  it("refuses a form removed while its destination is checked despite a control named isConnected", async () => {
    const { form, submitted } = await formWith(["isConnected"], {
      action: "https://elsewhere.example/sign-in",
    });
    onDestination.run = () => form.remove();
    expect(await execute("click")).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "form-changed",
      mutation: "none",
    });
    expect(Reflect.get(form, "isConnected")).toBeInstanceOf(HTMLInputElement);
    expect(submitted).not.toHaveBeenCalled();
  });
});

describe("Enter submission of a form whose action is a `javascript:` URL", () => {
  // Chrome runs the URL under the policy of the world that submits, which for the content
  // script's isolated world refuses it, so the page's main world submits instead. Its
  // listener keeps the calls it found at install, so spies installed afterwards count only
  // the isolated world's.
  it.each([
    ["the form's default button", MAIN_WORLD_CLICK, true],
    ["requestSubmit()", MAIN_WORLD_SUBMIT, false],
  ] as const)("submits through %s from the main world", async (_, type, button) => {
    const removeMainWorld = installMainWorldClicks();
    const { form, submitted } = await formWith([], { action: " JavaScript:void(0);" });
    if (button) form.insertAdjacentHTML("beforeend", '<button type="submit">Sign in</button>');
    const click = vi.spyOn(EventTarget.prototype, "dispatchEvent");
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit");
    const events: Event[] = [];
    const record = (event: Event) => events.push(event);
    addEventListener(type, record, true);
    let isolated: number[] = [];
    try {
      expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
      isolated = [
        click.mock.calls.filter(([event]) => event.type === "click").length,
        requestSubmit.mock.calls.length,
      ];
    } finally {
      removeEventListener(type, record, true);
      removeMainWorld();
      click.mockRestore();
      requestSubmit.mockRestore();
    }
    expect(submitted).toHaveBeenCalledOnce();
    expect(events.map((event) => event.defaultPrevented)).toEqual([true]);
    expect(isolated).toEqual([0, 0]);
  });
});

describe("Enter in a form whose submit button the page draws over (SmartEX, #2039)", () => {
  const button = () => document.querySelector<HTMLInputElement>("#go")!;
  let readyState: DocumentReadyState;
  beforeEach(() => {
    readyState = "complete";
    vi.spyOn(document, "readyState", "get").mockImplementation(() => readyState);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const show = async (style = "") => {
    document.body.innerHTML = `<form><input id="password" type="password">
      <input id="go" type="submit" value="Sign in" style="${style}"></form>`;
    const submitted = vi.fn((event: SubmitEvent) => event.preventDefault());
    document.querySelector("form")!.addEventListener("submit", submitted);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    return submitted;
  };
  const missing = {
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
    mutation: "none",
  };

  it("presses a button that is transparent when the fill begins", async () => {
    const submitted = await show("opacity: 0");
    expect(await execute("fill")).toMatchObject({ ok: true });
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
    expect(submitted.mock.calls[0]![0].submitter).toBe(button());
  });

  it.each(["interactive", "complete"] as const)(
    "presses one that turns transparent after the fill only when the page was still loading: %s",
    async (state) => {
      const submitted = await show();
      readyState = state;
      expect(await execute("fill")).toMatchObject({ ok: true });
      button().style.opacity = "0";
      readyState = "complete";
      expect(await execute("click")).toMatchObject(
        state === "interactive" ? { ok: true, mutation: "possible" } : missing,
      );
      expect(submitted).toHaveBeenCalledTimes(state === "interactive" ? 1 : 0);
    },
  );

  it("never presses one that still shows, though the page was loading as the fill began", async () => {
    const submitted = await show();
    readyState = "interactive";
    expect(await execute("fill")).toMatchObject({ ok: true });
    readyState = "complete";
    expect(await execute("click")).toMatchObject(missing);
    expect(submitted).not.toHaveBeenCalled();
  });

  it("presses it again after a second fill in the loaded page", async () => {
    const submitted = await show();
    readyState = "interactive";
    expect(await execute("fill")).toMatchObject({ ok: true });
    button().style.opacity = "0";
    readyState = "complete";
    expect(await execute("click")).toMatchObject({ ok: true });
    // The page refused the password in place and emptied the field.
    document.querySelector<HTMLInputElement>("#password")!.value = "";
    expect(await execute("fill")).toMatchObject({ ok: true });
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledTimes(2);
  });

  it.each(["interactive", "complete"] as const)(
    "never presses one the page reveals after the fill, as a sign-up button: %s",
    async (state) => {
      const submitted = await show("opacity: 0");
      readyState = state;
      expect(await execute("fill")).toMatchObject({ ok: true });
      button().style.opacity = "1";
      readyState = "complete";
      expect(await execute("click")).toMatchObject(missing);
      expect(submitted).not.toHaveBeenCalled();
    },
  );

  it("never presses one the page keeps inert until the fields are filled", async () => {
    const submitted = await show();
    button().inert = true;
    expect(await execute("fill")).toMatchObject({ ok: true });
    button().inert = false;
    button().style.opacity = "0";
    expect(await execute("click")).toMatchObject(missing);
    expect(submitted).not.toHaveBeenCalled();
  });

  it("presses nothing when the page changes its path while it loads", async () => {
    const submitted = await show("opacity: 0");
    readyState = "interactive";
    expect(await execute("fill")).toMatchObject({ ok: true });
    const answer = execute("click");
    await vi.advanceTimersByTimeAsync(500);
    const path = location.href;
    history.replaceState(null, "", "/elsewhere");
    try {
      dispatchEvent(new Event("load"));
      expect(await answer).toMatchObject({
        ok: false,
        reason: "cancelled",
        detail: "page-changed",
      });
      expect(submitted).not.toHaveBeenCalled();
    } finally {
      history.replaceState(null, "", path);
    }
  });

  it("presses once the page has loaded, or after five seconds without it", async () => {
    for (const loads of [true, false]) {
      // eslint-disable-next-line no-await-in-loop
      const submitted = await show("opacity: 0");
      readyState = "interactive";
      // eslint-disable-next-line no-await-in-loop
      expect(await execute("fill")).toMatchObject({ ok: true });
      const answer = execute("click");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(1_000);
      expect(submitted).not.toHaveBeenCalled();
      if (loads) {
        readyState = "complete";
        dispatchEvent(new Event("load"));
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(0);
        expect(submitted).toHaveBeenCalledOnce();
      }
      // eslint-disable-next-line no-await-in-loop
      expect(await answer).toMatchObject({ ok: true, mutation: "possible" });
      expect(submitted).toHaveBeenCalledOnce();
      uninstall?.();
      uninstall = undefined;
      listeners.length = 0;
      sent.length = 0;
    }
  });
});
