import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { recordFillEdits, fillEditsReady, fillUntouched } from "../page/fill-edits";
import { observedPath } from "../observation/path";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installLoginContent } from "./content";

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
        removeListener: (listener: Listener) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.keypad.press") return true;
    return { ok: false, reason: "stale-document" };
  },
}));
let stop: (() => void) | undefined;
let uninstall: (() => void) | undefined;
let operation = 0;
const key = Symbol.for("pateat.fillEdits");
beforeEach(() => {
  operation = 0;
  sent.length = 0;
  listeners.length = 0;
});
afterEach(() => {
  uninstall?.();
  stop?.();
  uninstall = undefined;
  stop = undefined;
  delete (window as unknown as Record<symbol, unknown>)[key];
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function install(html: string, recording = true) {
  document.body.innerHTML = html;
  if (recording) {
    // Browser Mode has already loaded. Represent document_start only while installing
    // the actual recorder; every user edit below comes from Chromium's trusted typing.
    const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    stop = recordFillEdits(document, window);
    loading.mockRestore();
  }
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
}
async function fill(
  target: string,
  {
    stepIndex = 0,
    slot = "username",
    value = "fixture@example.com",
    secret = "",
    signInFill = true,
    step = undefined as Record<string, unknown> | undefined,
    extra = {} as Record<string, unknown>,
  } = {},
) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  let answer: unknown;
  operation += 1;
  const message = {
    version: 1,
    token,
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-fill",
      operationId: `operation-${operation}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-fill" },
      stepIndex,
      ...(signInFill ? { signInFill } : {}),
      step: step ?? {
        kind: "fill",
        effect: "prepare",
        path: observedPath(location.pathname),
        fields: [{ slot, target: { by: "id", value: target } }],
      },
    },
    values: step && step["kind"] !== "fill" ? [] : [{ slot, value, ...(secret ? { secret } : {}) }],
    ...extra,
  };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 5_000 });
  return answer;
}
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

test("trusted typing before fill protects both the edited field and its replacement", async () => {
  await install('<label>Username<input id="username" name="username" type="email"></label>');
  const trusted: boolean[] = [];
  input("username").addEventListener("input", (event) => trusted.push(event.isTrusted));
  await userEvent.type(input("username"), "person@example.com");
  expect(trusted.length).toBeGreaterThan(0);
  expect(trusted.every(Boolean)).toBe(true);
  expect(await fill("username")).toMatchObject({ ok: true });
  expect(input("username").value).toBe("person@example.com");
  document.body.innerHTML =
    '<label>Username<input id="replacement" name="username" type="email"></label>';
  expect(await fill("replacement", { stepIndex: 2 })).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "form-changed",
    mutation: "none",
  });
  expect(input("replacement").value).toBe("");
});

test.each([false, true])(
  "a page that takes the value only from its own keys gets it from them (ADR 0067), read-only: %s",
  async (readOnly) => {
    await install('<form><label>Username<input id="username" name="username"></label></form>');
    const pressed = takeKeysOnly([input("username")], { readOnly });
    expect(await fill("username", { value: "90714" })).toMatchObject({ ok: true });
    expect([input("username").value, pressed.join("")]).toEqual(["90714", "90714"]);
  },
);

test.each([
  ["its recipe names", { by: "id", value: "pad" }],
  ["it draws", undefined],
])("stops at the keys %s once the form would go elsewhere (ADR 0067)", async (_, keypad) => {
  await install('<main><form><label>PIN<input id="pin" type="password"></label></form></main>');
  const pressed = takeKeysOnly([input("pin")], {
    readOnly: true,
    after: ({ form }) => (form!.action = "https://other.example/x"),
  });
  document.querySelector("main > div")!.id = "pad";
  const step = {
    kind: "fill",
    effect: "prepare",
    path: observedPath(location.pathname),
    fields: [{ slot: "password", target: { by: "id", value: "pin" }, ...(keypad && { keypad }) }],
  };
  expect(
    await fill("pin", { slot: "password", value: "9071", secret: "password", step }),
  ).toMatchObject({ ok: false, reason: "cancelled", detail: "keypad-pressed" });
  // The digit so far does not stay where the person's own press would send it.
  expect([pressed, input("pin").value]).toEqual([["9"], ""]);
});

test.each([
  [true, { ok: true }],
  [undefined, { ok: false, detail: "keypad-pressed" }],
])(
  "a page that clears the PIN at its keypad's last key, allowed to go on: %s",
  async (goesOn, end) => {
    await install('<main><form><label>PIN<input id="pin" type="password"></label></form></main>');
    const pressed = takeKeysOnly([input("pin")], {
      readOnly: true,
      after: (field) => field.value.length === 4 && (field.value = ""),
    });
    document.querySelector("main > div")!.id = "pad";
    const step = {
      kind: "fill",
      effect: "prepare",
      path: observedPath(location.pathname),
      fields: [
        {
          slot: "password",
          target: { by: "id", value: "pin" },
          keypad: { by: "id", value: "pad" },
        },
      ],
    };
    const extra = goesOn ? { goesOn } : {};
    expect(
      await fill("pin", { slot: "password", value: "9071", secret: "password", step, extra }),
    ).toMatchObject(end);
    expect(pressed).toEqual([..."9071"]);
  },
);

test("a replacement with no shared name remains protected by its logical input kind", async () => {
  await install('<label>Username<input id="username" type="email"></label>');
  await userEvent.type(input("username"), "person@example.com");
  document.body.innerHTML = '<label>Username<input id="fresh" type="email"></label>';
  expect(await fill("fresh")).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "form-changed",
    mutation: "none",
  });
  expect(input("fresh").value).toBe("");
});

test("editing the username does not prevent a later password step from filling", async () => {
  await install(
    '<label>Username<input id="username" type="email" autocomplete="username"></label>',
  );
  await userEvent.type(input("username"), "person@example.com");
  document.body.innerHTML =
    '<label>Password<input id="password" type="password" autocomplete="current-password"></label>';
  expect(fillUntouched(window, input("password"))).toBe(true);
  expect(
    await fill("password", {
      stepIndex: 2,
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-only!");
});

test.each(["missing", "late"] as const)(
  "a %s document-start recording refuses all filling",
  async (recording) => {
    await install('<label>Username<input id="username" type="email"></label>', false);
    if (recording === "late") stop = recordFillEdits(document, window);
    expect(fillEditsReady(window)).toBe(false);
    expect(await fill("username")).toMatchObject({
      ok: false,
      reason: "cancelled",
      detail: "document-cancelled",
    });
    expect(input("username").value).toBe("");
  },
);

test("a lost fill acknowledgement and content reconnect never repeat the claimed field", async () => {
  await install('<label>Username<input id="username" type="email"></label>');
  let writes = 0;
  input("username").addEventListener("input", () => {
    writes += 1;
  });
  expect(await fill("username")).toMatchObject({ ok: true });
  expect(input("username").value).toBe("fixture@example.com");
  const initialWrites = writes;
  expect(initialWrites).toBeGreaterThan(0);
  // The page clears the input after the worker loses its acknowledgement. Reissuing
  // with a new operation ID must not treat this as an untouched slot to fill again.
  input("username").value = "";
  expect(await fill("username")).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "form-changed",
    mutation: "none",
  });
  expect(input("username").value).toBe("");
  expect(writes).toBe(initialWrites);
  uninstall?.();
  sent.length = 0;
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  expect(await fill("username")).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "form-changed",
    mutation: "none",
  });
  expect(input("username").value).toBe("");
  expect(writes).toBe(initialWrites);
});

test("a sign-in fill refuses a click, an effectful fill or a choice but checks the page", async () => {
  await install(
    '<form><label>Username<input id="username" type="email"></label>' +
      '<button id="next" type="button">Next</button></form>',
  );
  let clicks = 0;
  document.getElementById("next")!.addEventListener("click", () => {
    clicks += 1;
  });
  const path = observedPath(location.pathname);
  const refused = { ok: false, reason: "cancelled", detail: "not-authorized", mutation: "none" };
  expect(
    await fill("username", {
      step: { kind: "click", path, target: { by: "id", value: "next" }, purpose: "advance" },
    }),
  ).toMatchObject(refused);
  expect(
    await fill("username", {
      step: {
        kind: "fill",
        effect: "submit",
        event: "change",
        path,
        fields: [{ slot: "username", target: { by: "id", value: "username" } }],
      },
    }),
  ).toMatchObject(refused);
  expect(await fill("username", { extra: { choose: true } })).toMatchObject(refused);
  expect(await fill("username", { extra: { otherSwitch: true } })).toMatchObject(refused);
  // A step that only checks the page, as one before the person's Next, still answers.
  expect(
    await fill("username", {
      step: { kind: "assert", path, target: { by: "id", value: "next" }, present: true },
    }),
  ).toMatchObject({ ok: true });
  expect(clicks).toBe(0);
  expect(input("username").value).toBe("");
});

test("a sign-in fill keeps a password already in its input, as Bitwarden's page-load fill", async () => {
  await install(
    '<label>Password<input id="password" type="password" autocomplete="current-password"></label>',
  );
  input("password").value = "kept";
  const answer = await fill("password", {
    slot: "password",
    secret: "password",
    value: "Synthetic-only!",
  });
  expect(answer).toMatchObject({ ok: true });
  expect(input("password").value).toBe("kept");
});

test("typing in an editable region that is no field leaves the sign-in fields to fill", async () => {
  await install(
    '<div id="note" contenteditable="true">Note</div>' +
      '<label>Username<input id="username" type="email"></label>',
  );
  await userEvent.type(document.getElementById("note")!, " typed");
  expect(fillUntouched(window, input("username"))).toBe(true);
  expect(await fill("username")).toMatchObject({ ok: true });
  expect(input("username").value).toBe("fixture@example.com");
});

/** The document's reading of `ids` as inputs that hold what Pateat wrote (`filled`). */
function filledStates(...ids: string[]) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  let answer: unknown;
  for (const listener of listeners)
    listener(
      {
        version: 1,
        token,
        type: "login.observe",
        path: observedPath(location.pathname),
        targets: ids.map((value) => ({ by: "id", value })),
        require: ids.map(() => "filled"),
      },
      { id: "synthetic-extension" },
      (reply) => {
        answer = reply;
      },
    );
  return (answer as { targets: string[] }).targets;
}

test("an observation tells an input a login filled from one edited or hidden since (ADR 0041)", async () => {
  await install(
    '<label>Email<input id="username" type="email"></label>' +
      '<label>Search<input id="other" type="search" value="shown"></label>',
  );
  expect(filledStates("username", "other", "gone")).toEqual(["unusable", "unusable", "missing"]);
  expect(await fill("username")).toMatchObject({ ok: true });
  // The page's own events and an edit of another input are none of it.
  input("username").dispatchEvent(new Event("input", { bubbles: true }));
  await userEvent.type(input("other"), "x");
  expect(filledStates("username", "other")).toEqual(["unique", "unusable"]);
  input("username").hidden = true;
  expect(filledStates("username")).toEqual(["unusable"]);
  input("username").hidden = false;
  expect(filledStates("username")).toEqual(["unique"]);
  await userEvent.type(input("username"), "x");
  expect(filledStates("username")).toEqual(["unusable"]);
  // A login's fill over the edit makes the value Pateat's own again.
  expect(await fill("username", { signInFill: false })).toMatchObject({ ok: true });
  await userEvent.click(input("other"));
  expect(filledStates("username")).toEqual(["unique"]);
  expect(fillUntouched(window, input("username"))).toBe(false);
  await userEvent.type(input("username"), "x");
  expect(filledStates("username")).toEqual(["unusable"]);
  // Nor is an input the page put in its place.
  document.body.innerHTML = '<input id="username" type="email" value="fixture@example.com">';
  expect(filledStates("username")).toEqual(["unusable"]);
});

function fillChange(extra: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  let answer: unknown;
  for (const listener of listeners)
    listener(
      { version: 1, token, type: "login.fill.change", ...extra },
      { id: "synthetic-extension" },
      (reply) => {
        answer = reply;
      },
    );
  return () => answer;
}

test("a waiting sign-in fill answers once a learned handler shows, and after a change", async () => {
  await install('<label>Username<input id="username" type="email"></label>');
  const path = observedPath(location.pathname);
  const at = (...ids: string[]) => ids.map((value) => ({ by: "id", value }));
  const password = { path, require: "writable", targets: at("password") };
  const username = { path, require: "writable", targets: at("username") };
  const handler = { path, require: "present", targets: at("phone", "confirm") };
  const shown = fillChange({ timeoutMs: 10_000, readiness: password, handlers: [handler] });
  expect(shown()).toBeUndefined();
  document.body.insertAdjacentHTML(
    "beforeend",
    '<input id="phone"><button id="confirm" type="button">Confirm</button>',
  );
  await vi.waitFor(() => expect(shown()).toEqual({ ok: true }));
  // A step ready already is not reported again before the page changes: a quiet page
  // answers only at the bound.
  const quiet = fillChange({ timeoutMs: 200, readiness: username, changed: true });
  await vi.waitFor(() => expect(quiet()).toEqual({ ok: true, timedOut: true }));
  const changed = fillChange({ timeoutMs: 10_000, readiness: username, changed: true });
  document.body.insertAdjacentHTML("beforeend", "<p>Changed</p>");
  await vi.waitFor(() => expect(changed()).toEqual({ ok: true }));
});
