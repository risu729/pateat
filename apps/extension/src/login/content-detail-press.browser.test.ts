import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installLoginContent } from "./content";

// The press of the page's button after the popup's fill of a detail, during a login (ADR 0061
// amendment of 2027-01-01), in a real Chromium document. Synthetic values only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, authorize } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  authorize: vi.fn<(stage: unknown) => unknown>(),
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
    return message["type"] === "login.detail.authorize"
      ? authorize(message["stage"])
      : { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
/** How often the page's button was pressed, and its form submitted. */
let presses = 0;
let submits = 0;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  presses = 0;
  submits = 0;
  authorize.mockReset().mockReturnValue(true);
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const target = (value: string) => ({ by: "id" as const, value });
const input = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
const code = '<input id="code" type="password" maxlength="3">';

async function open(fields = code, button = '<button id="next">Next</button>', formed = true) {
  const controls = `${fields}${button}`;
  document.body.innerHTML = `<main><h1>Verify</h1>${
    formed ? `<form action="/verify">${controls}</form>` : controls
  }</main>`;
  input("next").addEventListener("click", () => (presses += 1));
  document.querySelector("form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submits += 1;
  });
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}
/** The page's answer to the popup's fill of `#code`, pressed after it. */
async function fill(others: string[] = [], changes: Record<string, unknown> = {}) {
  const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener(
      {
        version: 1,
        type: "login.detail.fill",
        fillId: "90000000-0000-4000-8000-000000000001",
        expiresAt: Date.now() + 10_000,
        origin: location.origin,
        submit: target("next"),
        token,
        path: location.pathname,
        fields: [{ target: target("code"), value: "907", secret: "card-code" }],
        press: { others: others.map(target) },
        ...changes,
      },
      { id: "synthetic-extension" },
      (value) => (answer.value = value),
    );
  for (let wait = 0; answer.value === undefined && wait < 300; wait += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(50);
  return answer.value;
}
const stages = () =>
  sent.flatMap((message) =>
    message["type"] === "login.detail.authorize" ? [message["stage"]] : [],
  );

describe("the press after the popup's fill during a login (ADR 0061)", () => {
  it("presses the button once, after asking again", async () => {
    await open();
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect([input("code").value, presses, submits]).toEqual(["907", 1, 1]);
    expect(stages()).toEqual(["type", "press"]);
  });

  it("does so on a page that takes the code from its own keys", async () => {
    await open();
    const pressed = takeKeysOnly([input("code")]);
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect([input("code").value, pressed, presses, submits]).toEqual([
      "907",
      ["9", "0", "7"],
      1,
      1,
    ]);
  });

  it("waits for a button that the page enables once the value is in", async () => {
    await open(code, '<button id="next" disabled>Next</button>');
    input("code").addEventListener("input", () =>
      setTimeout(() => {
        (input("next") as unknown as HTMLButtonElement).disabled = input("code").value.length < 3;
      }, 300),
    );
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect(submits).toBe(1);
  });

  it("leaves a button that stays disabled", async () => {
    await open(code, '<button id="next" disabled>Next</button>');
    expect(await fill()).toEqual({ ok: true, left: "button-disabled" });
    expect([input("code").value, submits]).toEqual(["907", 0]);
  });

  it("presses a button outside every form", async () => {
    await open(code, '<button id="next">Next</button>', false);
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect(presses).toBe(1);
  });

  it.each([false, true])(
    "does not press as well when the page sends its form itself, its inputs disabled then: %s",
    async (disables) => {
      await open();
      input("code").addEventListener("input", () => {
        if (input("code").value.length === 3) document.querySelector("form")!.requestSubmit();
      });
      if (disables)
        document
          .querySelector("form")!
          .addEventListener("submit", () => (input("code").disabled = true));
      expect(await fill()).toEqual({ ok: true, pressed: true });
      expect([presses, submits]).toEqual([0, 1]);
    },
  );

  it("does not press as well when a form in a shadow tree is sent by its page", async () => {
    await open();
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    document.body.replaceChildren(host);
    root.innerHTML = `<form>${code}<button id="next">Next</button></form>`;
    const [form, field] = [root.querySelector("form")!, root.querySelector("input")!];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submits += 1;
    });
    field.addEventListener("input", () => field.value.length === 3 && form.requestSubmit());
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect(submits).toBe(1);
  });

  it("still presses when the page only reads its form at each character", async () => {
    await open();
    input("code").addEventListener("input", () => new FormData(document.querySelector("form")!));
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect([presses, submits]).toEqual([1, 1]);
  });

  const soon = (act: () => void) => queueMicrotask(() => queueMicrotask(act));
  it.each<[string, boolean, (act: () => void) => void, (act: () => void) => void]>([
    ["enabled before the code was typed", false, (act) => act(), soon],
    ["enabled for a moment", true, (act) => act(), soon],
    ["enabled and disabled at once", true, (act) => act(), (act) => act()],
    ["enabled and disabled at once, later", true, (act) => setTimeout(act, 200), (act) => act()],
    ["enabled for a moment, later", true, (act) => setTimeout(act, 200), soon],
  ])(
    "never presses a button that the page disabled while it sends the code, %s",
    async (_when, starts, enabling, disabling) => {
      await open(code, `<button id="next"${starts ? " disabled" : ""}>Next</button>`);
      const button = input("next") as unknown as HTMLButtonElement;
      input("code").addEventListener("input", () => {
        if (input("code").value.length < 3) return;
        enabling(() => {
          button.disabled = false;
          // Its own request goes out, and the site's refusal enables the button again.
          disabling(() => (button.disabled = true));
          setTimeout(() => (button.disabled = false), 400);
        });
      });
      expect(await fill()).toEqual({ ok: true, left: "button-disabled" });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(presses).toBe(0);
    },
  );

  it("does not press as well when the page is already being left", async () => {
    await open();
    input("code").addEventListener("input", () => {
      if (input("code").value.length === 3) dispatchEvent(new Event("beforeunload"));
    });
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect(presses).toBe(0);
  });

  it("presses a button that the page disabled only while the code was incomplete", async () => {
    await open();
    input("code").addEventListener("input", () => {
      (input("next") as unknown as HTMLButtonElement).disabled = input("code").value.length < 3;
    });
    expect(await fill()).toEqual({ ok: true, pressed: true });
    expect(presses).toBe(1);
  });

  it("waits for another detail whose select still shows its placeholder", async () => {
    await open(
      `${code}<select id="month"><option value="0">Month</option><option value="1">1</option></select>`,
    );
    expect(await fill(["month"])).toEqual({ ok: true, left: "asks-more" });
    document.querySelector("select")!.value = "1";
    input("code").value = "";
    expect(await fill(["month"])).toEqual({ ok: true, pressed: true });
  });

  it("leaves the button while the page waits for another of its details", async () => {
    await open(`${code}<input id="expiry" maxlength="5">`);
    expect(await fill(["expiry"])).toEqual({ ok: true, left: "asks-more" });
    expect(presses).toBe(0);
    input("expiry").value = "04/31";
    input("code").value = "";
    expect(await fill(["expiry"])).toEqual({ ok: true, pressed: true });
    expect(presses).toBe(1);
  });

  it.each([
    ["the one a radio button that is not checked would choose", '<input id="birth">'],
    ["a hidden one", '<input id="birth" style="display:none">'],
  ])("presses when the page's other detail is %s", async (_what, birth) => {
    const radio = (id: string) => `<input type="radio" name="way" id="${id}">`;
    await open(`${radio("by-birth")}${birth}${radio("by-code")}${code}`);
    expect(await fill(["birth"])).toEqual({ ok: true, pressed: true });
    expect([input("by-code").checked, presses]).toEqual([true, 1]);
  });

  it.each([
    [
      "form-changed",
      "the page empties the value right before the press",
      () =>
        authorize.mockImplementation((stage) => {
          if (stage === "press") input("code").value = "";
          return true;
        }),
    ],
    [
      "form-changed",
      "the page shows a new password input",
      () =>
        authorize.mockImplementation((stage) => {
          if (stage === "press")
            document
              .querySelector("form")!
              .insertAdjacentHTML("afterbegin", '<input id="more" type="password">');
          return true;
        }),
    ],
    [
      "page-changed",
      "the form would go elsewhere",
      () =>
        authorize.mockImplementation((stage) => {
          if (stage === "press")
            document.querySelector("form")!.action = "https://attacker.example/collect";
          return true;
        }),
    ],
    [
      "value-refused",
      "the page marks the value as wrong",
      () =>
        input("code").addEventListener("input", () =>
          input("code").setAttribute("aria-invalid", "true"),
        ),
    ],
  ])("leaves the button (%s) when %s", async (left, _what, change) => {
    await open();
    change();
    expect(await fill()).toEqual({ ok: true, left });
    expect(presses).toBe(0);
  });

  it("leaves the button to the person who still solves a CAPTCHA", async () => {
    await open(
      `${code}<iframe src="about:blank" title="reCAPTCHA" style="width:304px;height:78px"></iframe>`,
    );
    const frame = document.querySelector("iframe")!;
    frame.getAttribute = (name: string) =>
      name === "src"
        ? "https://www.google.com/recaptcha/api2/anchor?k=synthetic"
        : Element.prototype.getAttribute.call(frame, name);
    Object.defineProperty(frame, "src", {
      value: "https://www.google.com/recaptcha/api2/anchor?k=synthetic",
    });
    expect(await fill()).toEqual({ ok: true, left: "captcha" });
    expect(presses).toBe(0);
  });

  it("presses nothing that the background does not allow, and fills alone when not asked to", async () => {
    await open();
    authorize.mockImplementation((stage) => stage === "type");
    expect(await fill()).toEqual({ ok: true, left: "not-allowed" });
    input("code").value = "";
    expect(await fill([], { press: undefined })).toEqual({ ok: true });
    expect([input("code").value, presses]).toEqual(["907", 0]);
  });
});
