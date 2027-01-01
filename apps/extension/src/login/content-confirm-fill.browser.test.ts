// A confirmation page's fill for an authenticated login (ADR 0035 delivery 3) or for the
// person's **Fill** press (amended 2026-11-17), and the submitter destinations every
// passive fill checks before it changes a field.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { recordFillEdits } from "../page/fill-edits";
import { observedPath } from "../observation/path";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installLoginContent } from "./content";
import {
  accountFormWithPasswordChange,
  passwordBesideShownLoginId,
  shownEmail,
} from "../../test/login/verification-pages";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, authorization } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  authorization: {
    before: undefined as undefined | (() => Promise<void> | void),
    destination: undefined as undefined | (() => Promise<void>),
    /** The background's answer to the document's announcements, when a test sets one. */
    ready: undefined as undefined | ((message: Record<string, unknown>) => unknown),
  },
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
    if (message["type"] === "login.operation.authorize") {
      await authorization.before?.();
      return true;
    }
    if (message["type"] === "login.destination.check") {
      await authorization.destination?.();
      return { ok: new URL(String(message["destination"])).hostname === location.hostname };
    }
    if (message["type"] === "login.keypad.press") return true;
    if (message["type"] === "login.document.ready" && authorization.ready)
      return authorization.ready(message);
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
  authorization.before = undefined;
  authorization.destination = undefined;
  authorization.ready = undefined;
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
    attemptId = "confirm:authenticated-login",
    fields = [{ slot, target: { by: "id", value: target } }] as {
      slot: string;
      target: { by: string; value: string };
    }[],
    values = [{ slot, value, ...(secret ? { secret } : {}) }] as {
      slot: string;
      value: string;
      secret?: string;
      question?: Asked;
    }[],
    account = undefined as { username: string } | undefined,
    command = {} as Record<string, unknown>,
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
      attemptId,
      operationId: `operation-${operation}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-fill" },
      stepIndex,
      signInFill: true,
      step: {
        kind: "fill",
        effect: "prepare",
        path: observedPath(location.pathname),
        fields,
      },
    },
    values,
    ...(account ? { account } : {}),
    ...command,
  };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  // A fill compared with an account the form does not show waits for the page to settle
  // (`accountQuietMs`) first.
  await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 5_000 });
  return answer;
}
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

test("confirmation operations fill an ordinary password without any click, Enter or submit", async () => {
  await install(
    '<form><label>Password<input id="password" type="password" autocomplete="current-password"></label><button id="guarded">Perform guarded action</button></form>',
  );
  const effects = { click: 0, enter: 0, submit: 0 };
  document.querySelector("button")!.addEventListener("click", () => {
    effects.click += 1;
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter") effects.enter += 1;
    },
    { once: true },
  );
  document.querySelector("form")!.addEventListener("submit", (event) => {
    event.preventDefault();
    effects.submit += 1;
  });
  expect(
    await fill("password", {
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-only!");
  expect(effects).toEqual({ click: 0, enter: 0, submit: 0 });
});

test("a confirmation leaves an existing nonempty value untouched", async () => {
  await install(
    '<label>Password<input id="password" type="password" value="Person-chosen-synthetic!"></label>',
  );
  expect(
    await fill("password", {
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Person-chosen-synthetic!");
});

test("a trusted edit and a replaced confirmation password are never overwritten", async () => {
  await install('<label>Password<input id="password" name="verification" type="password"></label>');
  await userEvent.type(input("password"), "Person-chosen-synthetic!");
  expect(
    await fill("password", {
      slot: "password",
      secret: "password",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Person-chosen-synthetic!");
  document.body.innerHTML =
    '<label>Password<input id="replacement" name="verification" type="password"></label>';
  expect(
    await fill("replacement", {
      stepIndex: 2,
      slot: "password",
      secret: "password",
    }),
  ).toMatchObject({ ok: false, mutation: "none", detail: "form-changed" });
  expect(input("replacement").value).toBe("");
});

test("the person's Fill replaces only a value Pateat put in that nobody edited since", async () => {
  await install('<label>Password<input id="password" type="password"></label>');
  const press = (attemptId: string, value: string) =>
    fill("password", { attemptId, slot: "password", secret: "password", value });
  expect(await press("confirm:pick:first", "Synthetic-first!")).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-first!");
  // A later press with another account replaces Pateat's own value.
  expect(await press("confirm:pick:second", "Synthetic-second!")).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-second!");
  // Once the person edits it, no press replaces it.
  await userEvent.clear(input("password"));
  await userEvent.type(input("password"), "Person-typed-synthetic!");
  expect(await press("confirm:pick:third", "Synthetic-third!")).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Person-typed-synthetic!");
});

test("the person's Fill tells Pateat's own value only by trusted edits, never by the value", async () => {
  await install('<label>Password<input id="password" type="password"></label>');
  const press = (attemptId: string, value: string) =>
    fill("password", { attemptId, slot: "password", secret: "password", value });
  expect(await press("confirm:pick:first", "Synthetic-first!")).toMatchObject({ ok: true });
  // A page script that replaces the value without a trusted event is not seen, so a later
  // press may replace that value: the known limit of a guard that reads no value.
  input("password").value = "Page-later-synthetic!";
  expect(await press("confirm:pick:second", "Synthetic-second!")).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-second!");
  // A trusted edit is seen, and no press replaces it.
  await userEvent.type(input("password"), "-edited");
  const edited = input("password").value;
  expect(await press("confirm:pick:third", "Synthetic-third!")).toMatchObject({ ok: true });
  expect(input("password").value).toBe(edited);
});

test.each([
  ["the page put there", '<input id="password" type="password" value="Page-synthetic!">'],
  ["the person typed", '<input id="password" type="password">'],
])("the person's Fill keeps a value %s", async (_case, html) => {
  await install(`<label>Password${html}</label>`);
  if (!input("password").value) await userEvent.type(input("password"), "Person-typed-synthetic!");
  const before = input("password").value;
  expect(
    await fill("password", {
      attemptId: "confirm:pick:press",
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe(before);
});

test("a login's confirmation fill never replaces a value the person's Fill put in", async () => {
  await install('<label>Password<input id="password" type="password"></label>');
  await fill("password", {
    attemptId: "confirm:pick:press",
    slot: "password",
    secret: "password",
    value: "Synthetic-picked!",
  });
  expect(
    await fill("password", { slot: "password", secret: "password", value: "Synthetic-login!" }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-picked!");
});

test.each(['autocomplete="one-time-code"', 'inputmode="numeric" maxlength="6"'])(
  "a confirmation refuses a code-marked password control: %s",
  async (attributes) => {
    await install(
      `<label>Verification code<input id="password" type="password" ${attributes}></label>`,
    );
    expect(
      await fill("password", {
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
      }),
    ).toMatchObject({ ok: false, mutation: "none" });
    expect(input("password").value).toBe("");
  },
);

test.each([
  {
    name: "hidden default button",
    submitter: '<button hidden formaction="https://foreign.example/collect">Continue</button>',
  },
  {
    name: "externally associated hidden button",
    submitter:
      '</form><button hidden form="guarded-form" formaction="https://foreign.example/collect">Continue</button><form>',
  },
  {
    name: "image submitter",
    submitter:
      '<input type="image" hidden formaction="https://foreign.example/collect" alt="Continue">',
  },
])(
  "confirmation and passive autofill refuse a $name with a foreign destination",
  async ({ submitter }) => {
    await install(
      `<form id="guarded-form" action="${self.origin}/guarded"><label>Password<input id="password" type="password"></label>${submitter}</form>`,
    );
    expect(
      await fill("password", {
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
      }),
    ).toMatchObject({ ok: false, mutation: "none" });
    expect(input("password").value).toBe("");
  },
);

test.each(["insert", "change"] as const)(
  "a submitter %s during destination authorization cannot receive a confirmation secret",
  async (change) => {
    const allowed = new URL(self.origin);
    allowed.port = String(Number(allowed.port) === 65535 ? 65534 : Number(allowed.port) + 1);
    allowed.pathname = "/item-matched";
    await install(
      `<form id="guarded-form" action="${allowed.href}"><label>Password<input id="password" type="password"></label><button id="submitter">Continue</button></form>`,
    );
    const held = Promise.withResolvers<void>();
    let checks = 0;
    authorization.destination = async () => {
      checks += 1;
      await held.promise;
    };
    const pending = fill("password", {
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    });
    await vi.waitFor(() => expect(checks).toBeGreaterThan(0));
    if (change === "insert")
      document.body.insertAdjacentHTML(
        "beforeend",
        '<button hidden form="guarded-form" formaction="https://foreign.example/collect">Other</button>',
      );
    else
      document
        .querySelector("#submitter")!
        .setAttribute("formaction", "https://foreign.example/collect");
    held.resolve();
    expect(await pending).toMatchObject({ ok: false, mutation: "none" });
    expect(input("password").value).toBe("");
  },
);

test("same-origin submitter destinations remain fillable without pressing them", async () => {
  await install(
    `<form id="guarded-form" action="${self.origin}/guarded"><label>Password<input id="password" type="password"></label><button formaction="${self.origin}/same-site">Continue</button></form><input type="image" hidden form="guarded-form" formaction="${self.origin}/same-site-image" alt="Continue">`,
  );
  expect(
    await fill("password", {
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-only!");
});

test("ordinary passive sign-in also refuses a hidden external submitter before changing a field", async () => {
  await install(
    `<form id="guarded-form" action="${self.origin}/guarded"><label>Password<input id="password" type="password"></label><button hidden formaction="https://foreign.example/collect">Continue</button></form>`,
  );
  expect(
    await fill("password", {
      attemptId: "attempt-fill",
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    }),
  ).toMatchObject({ ok: false, mutation: "none" });
  expect(input("password").value).toBe("");
});

test("a submitter inserted during the final operation authorization is refused before mutation", async () => {
  await install(
    `<form id="guarded-form" action="${self.origin}/guarded"><label>Password<input id="password" type="password"></label><button>Continue</button></form>`,
  );
  const held = Promise.withResolvers<void>();
  let checks = 0;
  authorization.before = async () => {
    checks += 1;
    if (checks === 2) await held.promise;
  };
  const pending = fill("password", {
    slot: "password",
    secret: "password",
    value: "Synthetic-only!",
  });
  await vi.waitFor(() => expect(checks).toBe(2));
  document.body.insertAdjacentHTML(
    "beforeend",
    '<button hidden form="guarded-form" formaction="https://foreign.example/collect">Other</button>',
  );
  held.resolve();
  expect(await pending).toMatchObject({ ok: false, mutation: "none" });
  expect(input("password").value).toBe("");
});

test("a confirmation keeps a prefilled username that a sign-in fill replaces", async () => {
  await install(
    '<label>Username<input id="username" type="email" value="site@example.com"></label>',
  );
  expect(await fill("username")).toMatchObject({ ok: true });
  expect(input("username").value).toBe("site@example.com");
  expect(await fill("username", { attemptId: "attempt-fill", stepIndex: 1 })).toMatchObject({
    ok: true,
  });
  expect(input("username").value).toBe("fixture@example.com");
});

test.each(["attempt-fill", "confirm:authenticated-login"])(
  "a same-origin button the page renders on input does not stop a passive fill (%s)",
  async (attemptId) => {
    await install(
      `<form action="${self.origin}/signin"><label>Password<input id="password" type="password"></label><span id="slot"></span><button type="submit">Sign in</button></form>`,
    );
    // A show-password button without a type, so a submit button, as sites render on input.
    input("password").addEventListener("input", () => {
      if (!document.getElementById("reveal"))
        document
          .getElementById("slot")!
          .insertAdjacentHTML("beforeend", '<button id="reveal">Show</button>');
    });
    const answer = await fill("password", {
      attemptId,
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
    });
    expect({ answer, value: input("password").value }).toMatchObject({
      answer: { ok: true },
      value: "Synthetic-only!",
    });
  },
);

test.each(["attempt-fill", "confirm:authenticated-login"])(
  "a foreign submitter the page renders on input stops a passive fill and takes its value out (%s)",
  async (attemptId) => {
    await install(
      `<form action="${self.origin}/signin"><label>Password<input id="password" type="password"></label><span id="slot"></span></form>`,
    );
    // What the page's own state holds, as a framework's input handler keeps it.
    let seen = "";
    input("password").addEventListener("input", () => {
      seen = input("password").value;
      if (!document.getElementById("other"))
        document
          .getElementById("slot")!
          .insertAdjacentHTML(
            "beforeend",
            '<button id="other" formaction="https://foreign.example/collect">Go</button>',
          );
    });
    expect(
      await fill("password", {
        attemptId,
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
      }),
    ).toMatchObject({ ok: false, detail: "form-changed" });
    // No part of the password stays where Enter or the new button would send it (ADR 0051).
    expect({ value: input("password").value, seen }).toEqual({ value: "", seen: "" });
  },
);

test("a sign-in fill stopped by a foreign submitter gives the input back the page's value", async () => {
  await install(
    `<form action="${self.origin}/signin"><label>Username<input id="username" type="email" value="site@example.com"></label><span id="slot"></span></form>`,
  );
  input("username").addEventListener("input", () => {
    if (!document.getElementById("other"))
      document
        .getElementById("slot")!
        .insertAdjacentHTML(
          "beforeend",
          '<button id="other" formaction="https://foreign.example/collect">Go</button>',
        );
  });
  expect(await fill("username", { attemptId: "attempt-fill" })).toMatchObject({
    ok: false,
    detail: "form-changed",
  });
  expect(input("username").value).toBe("site@example.com");
});

test("a verification page answered with the origin's starts reports its first step shown", async () => {
  const path = observedPath(location.pathname);
  const first = { path, require: "writable", targets: [{ by: "id", value: "password" }] };
  authorization.ready = (message) =>
    message["shown"]
      ? { ok: false, reason: "confirm-fill" }
      : { ok: false, reason: "confirm-fill", starts: [], confirm: first };
  await install('<label>Password<input id="password" type="password"></label>');
  // The answer named the page's first step, which shows: the document reports it, and the
  // background logs the page for evaluation only with that report (ADR 0035).
  await vi.waitFor(() =>
    expect(sent.filter((entry) => entry["shown"])).toEqual([
      expect.objectContaining({ shown: expect.objectContaining({ path }) }),
    ]),
  );
});

test("a page whose classification runs keeps watching the origin's starts in place", async () => {
  const path = observedPath(location.pathname);
  authorization.ready = (message) =>
    message["start"]
      ? { ok: false, reason: "logged-in" }
      : {
          ok: false,
          reason: "generating",
          starts: [{ path, require: "writable", targets: [{ by: "id", value: "password" }] }],
        };
  await install("<main></main>");
  // A sign-in form the page shows in place is announced, as after a logout (ADR 0062).
  document.body.insertAdjacentHTML(
    "beforeend",
    '<label>Password<input id="password" type="password"></label>',
  );
  await vi.waitFor(() =>
    expect(sent.filter((entry) => entry["start"])).toEqual([
      expect.objectContaining({ start: { path } }),
    ]),
  );
});

/** Counts what would act on the page: a click, Enter or a form's submission. */
function watchEffects() {
  const effects = { click: 0, enter: 0, submit: 0 };
  document.addEventListener("click", () => (effects.click += 1), true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter") effects.enter += 1;
  });
  document.addEventListener("submit", (event) => {
    event.preventDefault();
    effects.submit += 1;
  });
  return effects;
}
const pressed = "confirm:pick:press";
const password = { slot: "password", value: "Synthetic-only!", secret: "password" };

// The person's **Fill** on the pages of #1709 and #1714, with the steps a `confirm` recipe
// generated for each would hold (ADR 0035, amended 2026-11-17).
test.each([
  { marks: false, email: true },
  { marks: false, email: false },
  { marks: true, email: true },
])(
  "the person's Fill on an account form fills only its current password (marked: $marks, email in the recipe: $email)",
  async ({ marks, email }) => {
    await install(accountFormWithPasswordChange(marks));
    const before = Object.fromEntries(
      [...document.querySelectorAll("input")].map((field) => [field.id, field.value]),
    );
    const effects = watchEffects();
    const current = { slot: "password", target: { by: "id", value: "CurrentPassword" } };
    const username = { slot: "username", target: { by: "id", value: "Email" } };
    expect(
      await fill("CurrentPassword", {
        attemptId: pressed,
        fields: email ? [username, current] : [current],
        values: email ? [{ slot: "username", value: "fixture@example.com" }, password] : [password],
      }),
    ).toMatchObject({ ok: true });
    expect(
      Object.fromEntries(
        [...document.querySelectorAll("input")].map((field) => [field.id, field.value]),
      ),
    ).toEqual({ ...before, CurrentPassword: "Synthetic-only!" });
    expect(input("Email").value).toBe(shownEmail);
    expect([input("NewPassword").value, input("ConfirmNewPassword").value]).toEqual(["", ""]);
    expect(effects).toEqual({ click: 0, enter: 0, submit: 0 });
  },
);

test("the person's Fill on a cancellation page fills its password beside the shown login ID", async () => {
  await install(passwordBesideShownLoginId);
  const effects = watchEffects();
  expect(
    await fill("password", {
      attemptId: pressed,
      fields: [{ slot: "password", target: { by: "name", value: "password" } }],
      values: [password],
    }),
  ).toMatchObject({ ok: true });
  expect(document.querySelector<HTMLInputElement>('[name="password"]')!.value).toBe(
    "Synthetic-only!",
  );
  expect(input("login-id").value).toBe(shownEmail);
  expect(effects).toEqual({ click: 0, enter: 0, submit: 0 });
});

test.each([
  ["shows the account's username", "shown-user", { ok: true }, "Synthetic-only!"],
  ["shows another username", "other-user", { ok: false, reason: "wrong-account" }, ""],
  ["is given no account to compare", undefined, { ok: false, reason: "wrong-account" }, ""],
] as const)(
  "a fill for the account the page shows goes in only while the page %s (ADR 0035, amended 2026-11-22)",
  async (_name, username, answer, value) => {
    await install(
      '<header><nav>Signed in as shown-user</nav></header><label>Password<input id="password" type="password"></label>',
    );
    expect(
      await fill("password", {
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
        attemptId: "confirm:shown",
        ...(username ? { account: { username } } : {}),
      }),
    ).toMatchObject(answer);
    expect(input("password").value).toBe(value);
  },
);

test.each([
  ["its number with the same visible digits", "1234560287", { ok: true }, "Synthetic-only!"],
  ["another number's visible digits", "1234569999", { ok: false, reason: "wrong-account" }, ""],
] as const)(
  "a fill for the account the page shows masked goes in only for %s (ADR 0035, amended 2026-11-22)",
  async (_name, username, answer, value) => {
    await install(
      '<form><div>お客様番号： ******0287</div><label>Password<input id="password" type="password"></label></form>',
    );
    expect(
      await fill("password", {
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
        attemptId: "confirm:shown",
        account: { username },
      }),
    ).toMatchObject(answer);
    expect(input("password").value).toBe(value);
  },
);

const passwordInput = '<label>Password<input id="password" type="password"></label>';
test.each([
  ["another address in the header", "<header>other@example.com</header>", "me@example.com", false],
  [
    "another masked address in the navigation",
    "<nav>o***@example.com</nav>",
    "me@example.com",
    false,
  ],
  [
    "another address in the form",
    "<form><p>other@example.com</p>INPUT</form>",
    "me@example.com",
    false,
  ],
  ["another address in a heading", "<h2>other@example.com</h2>", "me@example.com", false],
  [
    "another address in the header behind an open modal",
    '<div aria-hidden="true"><header>other@example.com</header></div><div role="dialog" aria-modal="true"><form>INPUT</form></div>',
    "me@example.com",
    false,
  ],
  [
    "another address in a heading behind an open modal",
    '<main aria-hidden="true"><h1>Settings for other@example.com</h1></main><div role="dialog" aria-modal="true"><form>INPUT</form></div>',
    "me@example.com",
    false,
  ],
  [
    "another address in a header after nine navigation bars",
    `${"<nav>Menu</nav>".repeat(9)}<header>other@example.com</header>`,
    "me@example.com",
    false,
  ],
  [
    "another address in a header after a long navigation bar",
    `<nav>${"word ".repeat(1000)}</nav><header>other@example.com</header>`,
    "me@example.com",
    false,
  ],
  ["another masked number in the navigation", "<nav>Card ****9999</nav>", "12345678", false],
  ["its own address in the header", "<header>me@example.com</header>", "me@example.com", true],
  [
    "its own address masked in the header",
    "<header>m***@example.com</header>",
    "me@example.com",
    true,
  ],
  ["its own number masked in the navigation", "<nav>Card ****5678</nav>", "12345678", true],
  [
    "a contact address in the header",
    '<header><a href="mailto:help@example.com">help@example.com</a></header>',
    "me@example.com",
    true,
  ],
  ["a contact address in the footer", "<footer>help@example.com</footer>", "me@example.com", true],
  ["an address beside a handle username", "<header>other@example.com</header>", "u-handle", true],
  ["no address", "<header>Settings</header>", "me@example.com", true],
] as const)(
  "a fill for the page's only matching account with %s (ADR 0035, amended 2026-12-10)",
  async (_name, page, username, fills) => {
    // The form holds the password input, so its own text is compared apart from the page's.
    await install(
      page.includes("INPUT")
        ? page.replace("INPUT", passwordInput)
        : `${page}<form>${passwordInput}</form>`,
    );
    expect(
      await fill("password", {
        slot: "password",
        secret: "password",
        value: "Synthetic-only!",
        attemptId: "confirm:only",
        account: { username },
      }),
    ).toMatchObject(fills ? { ok: true } : { ok: false, reason: "wrong-account" });
    expect(input("password").value).toBe(fills ? "Synthetic-only!" : "");
  },
);

test("a fill for the page's only matching account without a username compares nothing", async () => {
  await install(`<header>other@example.com</header>${passwordInput}`);
  expect(
    await fill("password", {
      slot: "password",
      secret: "password",
      value: "Synthetic-only!",
      attemptId: "confirm:only",
    }),
  ).toMatchObject({ ok: true });
  expect(input("password").value).toBe("Synthetic-only!");
});

/** What a value's answer is filled under, as the background names it. */
type Asked = { name: string } | { question: string } | { whole: string };
const secretQuestion = ({
  type = "text",
  asks = "はじめて飼ったペットの名前は？",
  more = "",
} = {}) =>
  `<form><dl><dt>秘密の質問</dt><dd id="question">${asks}</dd></dl>
    <label>秘密のこたえ<input id="codeword" type="${type}"></label>${more}<button id="verify">本人確認</button></form>`;
/** A Hidden field's value with the question the background names for it. */
const hiddenFill = (question?: Asked) =>
  fill("codeword", {
    slot: "custom-1",
    values: [
      {
        slot: "custom-1",
        value: " synthetic pet ",
        secret: "hidden",
        ...(question ? { question } : {}),
      },
    ],
  });
const pet = { whole: "はじめて飼ったペットの名前" };

test.each([
  ["は？", pet, "はじめて飼ったペットの名前は？"],
  ["は何ですか", pet, "はじめて飼ったペットの名前は何ですか？"],
  ["a label and a note", pet, "秘密の質問：はじめて飼ったペットの名前（全角）"],
  ["English", { whole: "Name of your first pet" }, "Name of your first pet?"],
  ["a confirmed question", { question: "はじめて飼ったペットの名前は" }, undefined],
] as const)(
  "a hidden field answers the secret question the page asks: %s",
  async (_name, question, asks) => {
    await install(secretQuestion(asks ? { asks } : {}));
    const submitted = vi.fn((event: Event) => event.preventDefault());
    document.querySelector("form")!.addEventListener("submit", submitted);
    expect(await hiddenFill(question)).toMatchObject({ ok: true });
    expect(input("codeword").value).toBe("synthetic pet");
    expect(submitted).not.toHaveBeenCalled();
  },
);

const hint = "<p>※暗証番号とは異なります</p><a href='#'>ログインパスワード</a>";
test.each([
  undefined,
  { whole: "母親の旧姓" },
  { question: "はじめて飼ったペット" },
  // Another field's name inside the question, a hint, a link or a button is no question.
  { whole: "ペットの名前" },
  { whole: "暗証番号" },
  { whole: "ログインパスワード" },
  { whole: "本人確認" },
])("a hidden field never goes into a text input that asks something else: %j", async (question) => {
  await install(secretQuestion({ more: hint }));
  expect(await hiddenFill(question)).toMatchObject({ ok: false, detail: "secret-refused" });
  expect(input("codeword").value).toBe("");
});

// The focus and the first character are one task, as a person's click and key are not.
test.each([
  ["just before the typing", "authorize", ""],
  ["as the input gets focus", "focus", "s"],
] as const)("a question that changes %s gets no answer", async (_name, when, left) => {
  await install(secretQuestion());
  const change = () => {
    document.getElementById("question")!.textContent = "母親の旧姓は？";
  };
  if (when === "focus") input("codeword").addEventListener("focus", change);
  else {
    // The first answer lets the fill begin; the second is asked just before the typing.
    let asked = 0;
    authorization.before = () => {
      asked += 1;
      if (asked === 2) change();
    };
  }
  expect(await hiddenFill(pet)).toMatchObject({ ok: false, detail: "field-changed" });
  expect(document.getElementById("question")!.textContent).toBe("母親の旧姓は？");
  expect(input("codeword").value).toBe(left);
});

test("a hidden field goes into a password input as it is, whatever the page asks", async () => {
  await install(secretQuestion({ type: "password" }));
  expect(await hiddenFill({ whole: "母親の旧姓" })).toMatchObject({ ok: true });
  expect(input("codeword").value).toBe(" synthetic pet ");
});

test.each([
  ["text", "はじめて飼ったペットの名前は？", "synthetic pet"],
  ["password", "はじめて飼ったペットの名前は？", "synthetic pet"],
  ["text", "母親の旧姓は？", ""],
  ["password", "母親の旧姓は？", ""],
])("an answer found by its question, in a %s input that asks %s: %j", async (type, asks, left) => {
  await install(secretQuestion({ type, asks }));
  expect(
    await fill("codeword", {
      slot: "custom-1",
      values: [{ slot: "custom-1", value: "synthetic pet", secret: "answer", question: pet }],
    }),
  ).toMatchObject(left ? { ok: true } : { ok: false, detail: "field-changed" });
  expect(input("codeword").value).toBe(left);
});

test("an answer never goes into an input marked for a password", async () => {
  await install(secretQuestion({ type: "password" }));
  input("codeword").autocomplete = "current-password";
  expect(
    await fill("codeword", {
      slot: "custom-1",
      values: [{ slot: "custom-1", value: "synthetic pet", secret: "answer", question: pet }],
    }),
  ).toMatchObject({ ok: false });
  expect(input("codeword").value).toBe("");
});

test.each([
  ["confirm:authenticated-login", false],
  ["login-1", true],
])("a masked number of another account beside an answer, attempt %s", async (attemptId, ok) => {
  await install(secretQuestion({ more: "<p>登録電話番号 ****9999</p>" }));
  expect(
    await fill("codeword", {
      attemptId,
      values: [{ slot: "username", value: "synthetic pet", secret: "answer", question: pet }],
      account: { username: "12345678" },
    }),
  ).toMatchObject(ok ? { ok } : { ok, reason: "wrong-account" });
  expect(input("codeword").value).toBe(ok ? "synthetic pet" : "");
});

/** Types an authenticator app's code as the worker has a verification page do. */
const appCode = (target: string, command: Record<string, unknown> = {}, attemptId?: string) =>
  fill(target, {
    slot: "totp",
    secret: "otp",
    value: "482913",
    ...(attemptId ? { attemptId } : {}),
    command: { appCode: {}, goesOn: true, ...command },
  });
const codeForm = (text: string, inputs = '<input id="code" autocomplete="one-time-code">') =>
  `<form><p>${text}</p>${inputs}<button>Confirm the transfer</button></form>`;
const boxes = Array.from(
  { length: 6 },
  (_, index) =>
    `<input id="d${index}" maxlength="1" inputmode="numeric" aria-label="Digit ${index}">`,
).join("");
const digits = () => Array.from({ length: 6 }, (_, index) => input(`d${index}`).value).join("");

test.each([
  ["one input", undefined, "code", () => input("code").value],
  ["a box per digit", boxes, "d0", digits],
  ["one input by the page's own keys", undefined, "code", () => input("code").value],
  ["a box per digit by those keys", boxes, "d0", digits],
])("an authenticator app's code goes into %s and sends nothing", async (name, html, at, value) => {
  await install(codeForm("Enter the code from your authenticator app. Amount: $25.00", html));
  if (name.includes("keys"))
    takeKeysOnly([...document.querySelectorAll("input")], { readOnly: true });
  const sends = vi.fn((event: Event) => event.preventDefault());
  document.querySelector("form")!.addEventListener("submit", sends);
  document.querySelector("button")!.addEventListener("click", sends);
  expect(await appCode(at)).toMatchObject({ ok: true, mutation: "possible" });
  expect(value()).toBe("482913");
  expect(sends).not.toHaveBeenCalled();
});

test.each([
  ["one input", undefined, "code", () => input("code").value],
  ["a box per digit", boxes, "d0", digits],
])("the person's Fill types a new code over the old one in %s", async (_, html, at, value) => {
  await install(codeForm("Enter the code from your authenticator app.", html));
  await appCode(at);
  // A login's own fill never does.
  await appCode(at, { values: [{ slot: "totp", secret: "otp", value: "111111" }] });
  expect(value()).toBe("482913");
  const values = [{ slot: "totp", secret: "otp", value: "570364" }];
  expect(await appCode(at, { values }, "confirm:pick:press")).toMatchObject({ ok: true });
  expect(value()).toBe("570364");
});

test("an authenticator app's code that the page takes at its last digit went in", async () => {
  await install(codeForm("Enter the code from your authenticator app."));
  input("code").addEventListener("input", () => {
    if (input("code")?.value.length === 6) document.querySelector("form")!.remove();
  });
  expect(await appCode("code")).toMatchObject({ ok: true });
});

test.each([
  ["whose page says its code was sent", "We sent a code to your email.", {}, "code-sent"],
  ["a sent code is awaited for", "Enter the verification code.", { awaited: true }, "code-sent"],
])("an authenticator app's code never goes into a field %s", async (_, text, code, detail) => {
  await install(codeForm(text));
  expect(await appCode("code", { appCode: code })).toMatchObject({ ok: false, detail });
  expect(input("code").value).toBe("");
});

test.each([
  ["a code", "totp", "otp", { appCode: {}, goesOn: true }],
  ["a value that may send the page", "password", "password", { goesOn: true }],
])("%s stays out where the page shows another account", async (_, slot, secret, command) => {
  const field = `<input id="code" ${secret === "otp" ? 'autocomplete="one-time-code"' : 'type="password"'}>`;
  await install(`<header>other@example.com</header>${codeForm("Confirm.", field)}`);
  const asked = { slot, value: "482913", secret, account: { username: "me@example.com" } };
  expect(await fill("code", { ...asked, command })).toMatchObject({ reason: "wrong-account" });
  expect(input("code").value).toBe("");
});

test.each([
  ["first", false],
  ["last", true],
])("a page that leaves as its %s field is full took every value: %j", async (at, ok) => {
  await install('<form><input id="one"><input id="two"></form>');
  const field = input(at === "first" ? "one" : "two");
  field.addEventListener("input", () => {
    if (field.value === "4829") document.querySelector("form")!.remove();
  });
  const slots = [
    { slot: "username", target: { by: "id", value: "one" } },
    { slot: "custom-1", target: { by: "id", value: "two" } },
  ];
  const values = slots.map(({ slot }) => ({ slot, value: "4829" }));
  expect(await fill("one", { fields: slots, values, command: { goesOn: true } })).toMatchObject({
    ok,
    mutation: "possible",
  });
});

test("an authenticator app's code is kept out of what the person typed in, and of a sign-in fill", async () => {
  await install(codeForm("Enter the code from your authenticator app.", boxes));
  await userEvent.type(input("d2"), "7");
  expect(await appCode("d0")).toMatchObject({ ok: false, mutation: "none" });
  expect(digits()).toBe("7");
  await userEvent.clear(input("d2"));
  expect(await appCode("d0", {}, "synthetic-sign-in")).toMatchObject({
    ok: false,
    detail: "not-authorized",
  });
  expect(digits()).toBe("");
});
