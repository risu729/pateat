import { afterEach, describe, expect, it } from "vitest";
import { splitCodeInputs, splitCodeOf, visible, watchCodeSubmission } from "./code-submission";

afterEach(() => {
  document.body.innerHTML = "";
});

const code = { by: "id", value: "code" } as const;
const verify = { by: "id", value: "verify" } as const;
/** Lets mutation observer callbacks and other microtasks run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * A code form with a fake clock, so a late poll, as in a background tab whose timers
 * Chrome throttles, is a clock step rather than a real wait. `react` runs on the code's
 * input event, as the page's own handler.
 */
function codePage(
  button: string,
  react: (form: HTMLFormElement) => void = () => undefined,
  outside = "",
) {
  document.body.innerHTML = `<form id="code-form"><input id="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6">${button}<p role="status" id="state"></p></form>${outside}`;
  const form = document.querySelector("form")!;
  const input = document.querySelector<HTMLInputElement>("#code")!;
  input.addEventListener("input", () => react(form));
  const clock = { now: 0 };
  const watch = watchCodeSubmission(input, code, verify, location.pathname, () => clock.now);
  const type = () => {
    input.value = "012345";
    watch.typed();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return { watch, clock, type, form };
}

describe("watchCodeSubmission (ADR 0027)", () => {
  it.each(["submit", "beforeunload", "pagehide", "navigate"])(
    "stops watching %s without stopping another watcher",
    (event) => {
      const { watch, type, form } = codePage('<button id="verify" type="button">Verify</button>');
      type();
      const active = watchCodeSubmission(
        document.querySelector<HTMLInputElement>("#code")!,
        code,
        verify,
        location.pathname,
        () => 0,
      );
      active.typed();
      expect(watch.submitted()).toBe(false);
      expect(active.submitted()).toBe(false);
      watch.stop();
      watch.stop();
      // A submit stopped during bubbling must still reach the active capture listener.
      form.addEventListener("submit", (submitted) => submitted.stopPropagation(), { once: true });
      const navigation = (window as unknown as { navigation: EventTarget }).navigation;
      const target = event === "submit" ? form : event === "navigate" ? navigation : window;
      target.dispatchEvent(new Event(event, { bubbles: true }));
      expect(watch.submitted()).toBe(false);
      expect(active.submitted()).toBe(true);
      active.stop();
    },
  );

  // OpenAI's code page (#1670) checks its field once it is left: its form library puts a hidden
  // button in the form, submits the form with it, cancels that and takes the button out again.
  const check = (
    form: HTMLFormElement,
    { novalidate = true, kept = false, hidden = true } = {},
  ) => {
    const button = document.createElement("button");
    button.formNoValidate = novalidate;
    button.hidden = hidden;
    form.append(button);
    form.requestSubmit(button);
    if (!kept) button.remove();
  };

  it("takes no check the page makes of its field for a submission (#1670)", async () => {
    const { watch, clock, type, form } = codePage('<button id="verify">Verify</button>');
    form.addEventListener("submit", (submitted) => submitted.preventDefault());
    type();
    check(form);
    expect(watch.submitted()).toBe(false);
    clock.now = 1_900;
    check(form);
    await settle();
    expect(watch.submitted()).toBe(false);
    // The page's own submission still counts, with its button or with none.
    form.requestSubmit();
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });

  it.each([
    ["that asks for validation", { novalidate: false }],
    ["that stays in the form", { kept: true }],
    ["that shows", { hidden: false }],
  ])("takes a submission with a button %s for the page's own", (_name, button) => {
    const { watch, type, form } = codePage('<button id="verify">Verify</button>');
    form.addEventListener("submit", (submitted) => submitted.preventDefault());
    type();
    check(form, button);
    expect(watch.submitted()).toBe(true);
    // It stays one, also once its button is gone.
    for (const other of form.querySelectorAll("button:not(#verify)")) other.remove();
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });

  it("takes a submission whose hidden button goes only later for the page's own", async () => {
    const { watch, type, form } = codePage('<button id="verify">Verify</button>');
    form.addEventListener("submit", (submitted) => submitted.preventDefault());
    type();
    check(form, { kept: true });
    await settle();
    form.querySelector("button:not(#verify)")!.remove();
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });

  it("takes a hidden button's submission the page let through for the page's own", () => {
    const { watch, type, form } = codePage('<button id="verify">Verify</button>');
    // Such a form outside a dialog sends nothing, so the test's document stays.
    form.method = "dialog";
    type();
    check(form);
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });

  it("counts a Verify button enabled in a microtask as enabled in time, however late the poll", async () => {
    const { watch, clock, type } = codePage(
      '<button id="verify" type="button" disabled>Verify</button>',
      () =>
        queueMicrotask(() => {
          document.querySelector<HTMLButtonElement>("#verify")!.disabled = false;
        }),
    );
    type();
    // The first check runs before the page's microtask.
    expect(watch.submitted()).toBe(false);
    await settle();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });

  it("keeps a Verify button the input handler enables at once clickable", async () => {
    const { watch, clock, type } = codePage(
      '<button id="verify" type="button" disabled>Verify</button>',
      () => {
        document.querySelector<HTMLButtonElement>("#verify")!.disabled = false;
      },
    );
    type();
    // The poll runs before the observer gets the change; the change is still read in order.
    expect(watch.submitted()).toBe(false);
    await settle();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });

  it("counts a button enabled at the first check after the code went in", () => {
    const { watch, clock, type } = codePage('<button id="verify" type="button">Verify</button>');
    type();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });

  it("reads a Verify button still disabled half a second later as the page checking the code", async () => {
    const kept = codePage('<button id="verify" type="button" disabled>Verify</button>');
    kept.type();
    expect(kept.watch.submitted()).toBe(false);
    kept.clock.now = 400;
    expect(kept.watch.submitted()).toBe(false);
    kept.clock.now = 501;
    expect(kept.watch.submitted()).toBe(true);
    kept.watch.stop();
    // Enabled only after that, as for another code once the page refused this one.
    const late = codePage('<button id="verify" type="button" disabled>Verify</button>');
    late.type();
    expect(late.watch.submitted()).toBe(false);
    late.clock.now = 900;
    document.querySelector<HTMLButtonElement>("#verify")!.disabled = false;
    await settle();
    late.clock.now = 1_000;
    expect(late.watch.submitted()).toBe(true);
    late.watch.stop();
  });

  it("takes neither a Verify button rendered again nor a status message for a submission", async () => {
    const { watch, clock, type } = codePage(
      '<button id="verify" type="button">Verify</button>',
      (form) => {
        const old = form.querySelector("#verify")!;
        old.replaceWith(old.cloneNode(true));
        form.querySelector("#state")!.textContent = "6 of 6 digits";
      },
    );
    type();
    await settle();
    clock.now = 2_000;
    expect(watch.submitted()).toBe(false);
    // A button disabled after it was enabled is the page's own submission.
    document.querySelector<HTMLButtonElement>("#verify")!.disabled = true;
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });

  it("catches an enable the page undoes at once to check the code itself", async () => {
    const button = () => document.querySelector<HTMLButtonElement>("#verify")!;
    // Within one task, before the observer runs, and across two tasks.
    const sameTask = codePage('<button id="verify" type="button" disabled>Verify</button>', () =>
      queueMicrotask(() => {
        button().disabled = false;
        button().disabled = true;
      }),
    );
    sameTask.type();
    await settle();
    expect(sameTask.watch.submitted()).toBe(true);
    sameTask.watch.stop();
    const twoTasks = codePage('<button id="verify" type="button" disabled>Verify</button>', () =>
      queueMicrotask(() => {
        button().disabled = false;
        setTimeout(() => {
          button().disabled = true;
        }, 5);
      }),
    );
    twoTasks.type();
    expect(twoTasks.watch.submitted()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // A poll that runs after the page enabled Verify again for another code.
    button().disabled = false;
    await settle();
    twoTasks.clock.now = 1_000;
    expect(twoTasks.watch.submitted()).toBe(true);
    twoTasks.watch.stop();
  });

  it("watches a Verify button outside its form", async () => {
    const { watch, clock, type } = codePage(
      "",
      () =>
        queueMicrotask(() => {
          document.querySelector<HTMLButtonElement>("#verify")!.disabled = false;
        }),
      '<button id="verify" type="button" form="code-form" disabled>Verify</button>',
    );
    type();
    expect(watch.submitted()).toBe(false);
    await settle();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });
});

describe("watchCodeSubmission on a split code (ADR 0027, owner decision 2026-10-12)", () => {
  /**
   * Six one-digit inputs typed as the executor does, the watch marked typed just before
   * the last digit's input event; `react` runs on every digit's input event.
   */
  function splitPage(button: string, react: (code: string) => void) {
    document.body.innerHTML = `<form>${[1, 2, 3, 4, 5, 6].map((digit) => `<input id="${digit === 1 ? "code" : `code-${digit}`}" inputmode="numeric" maxlength="1">`).join("")}${button}</form>`;
    const inputs = [...document.querySelectorAll("input")];
    for (const input of inputs)
      input.addEventListener("input", () => react(inputs.map((box) => box.value).join("")));
    const clock = { now: 0 };
    const watch = watchCodeSubmission(inputs[0]!, code, verify, location.pathname, () => clock.now);
    const type = async () => {
      for (const [index, input] of inputs.entries()) {
        input.value = "012345"[index]!;
        if (index === inputs.length - 1) watch.typed();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // The page's mutation records may be delivered between digits.
        // eslint-disable-next-line no-await-in-loop
        await settle();
      }
    };
    return { watch, clock, type };
  }

  it("does not read Verify disabled while the code is partial as a submission", async () => {
    const { watch, clock, type } = splitPage(
      '<button id="verify" type="button">Verify</button>',
      (typed) => {
        document.querySelector<HTMLButtonElement>("#verify")!.disabled = typed.length !== 6;
      },
    );
    await type();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });

  it("does not read a busy indicator shown while the code is partial as a submission", async () => {
    const { watch, clock, type } = splitPage(
      '<button id="verify" type="button">Verify</button>',
      (typed) => {
        if (typed.length === 2)
          document
            .querySelector("form")!
            .insertAdjacentHTML("beforeend", '<progress id="hint"></progress>');
      },
    );
    await type();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(false);
    watch.stop();
  });

  it("still reads Verify disabled by the last digit as a submission", async () => {
    const { watch, clock, type } = splitPage(
      '<button id="verify" type="button">Verify</button>',
      (typed) => {
        if (typed.length === 6)
          document.querySelector<HTMLButtonElement>("#verify")!.disabled = true;
      },
    );
    await type();
    clock.now = 1_000;
    expect(watch.submitted()).toBe(true);
    watch.stop();
  });
});

describe("splitCodeInputs (ADR 0027, owner decision 2026-10-12)", () => {
  const boxes = (count: number, attributes = 'inputmode="numeric" maxlength="1"') =>
    Array.from({ length: count }, (_, index) => `<input id="d${index + 1}" ${attributes}>`).join(
      "",
    );
  const first = () => document.querySelector<HTMLInputElement>("#d1")!;
  const usable = () => true;

  it("returns the one-digit inputs of the form in page order", () => {
    document.body.innerHTML = `<form><input id="name">${boxes(6)}<button>Verify</button></form>`;
    expect(splitCodeInputs(first(), 6, usable)?.map((input) => input.id)).toEqual([
      "d1",
      "d2",
      "d3",
      "d4",
      "d5",
      "d6",
    ]);
  });

  it("takes inputs outside any form together, and tel or one-time-code inputs", () => {
    document.body.innerHTML = `${boxes(3, 'type="tel" maxlength="1"')}${boxes(8, 'autocomplete="one-time-code" maxlength="1"').replace(/id="d/gu, 'id="e')}`;
    expect(splitCodeInputs(first(), 6, usable)).toBeUndefined();
    document.body.innerHTML = `${boxes(3, 'type="tel" maxlength="1"')}${boxes(3, 'autocomplete="one-time-code" maxlength="1"').replace(/id="d/gu, 'id="e')}`;
    expect(splitCodeInputs(first(), 6, usable)).toHaveLength(6);
    document.body.innerHTML = boxes(8, 'type="tel" maxlength="1"');
    expect(splitCodeInputs(first(), 8, usable)).toHaveLength(8);
  });

  it.each([
    ["a code of another length", boxes(6), 7],
    ["three inputs", boxes(3), 3],
    ["four inputs for a code of six", boxes(4), 6],
    ["nine inputs", boxes(9), 9],
    ["inputs that take two characters", boxes(6, 'inputmode="numeric" maxlength="2"'), 6],
    ["inputs the TOTP fill rule refuses", boxes(6, 'inputmode="decimal" maxlength="1"'), 6],
  ])("refuses %s", (_label, html, length) => {
    document.body.innerHTML = `<form>${html}</form>`;
    expect(splitCodeInputs(first(), length, usable)).toBeUndefined();
  });

  it.each([4, 5])("takes the %i inputs of a shorter sent code", (count) => {
    document.body.innerHTML = `<form>${boxes(count)}</form>`;
    expect(splitCodeInputs(first(), count, usable)).toHaveLength(count);
    expect(splitCodeOf(first(), usable)).toHaveLength(count);
  });

  it("refuses a first input that is not the first usable one", () => {
    document.body.innerHTML = `<form>${boxes(6)}</form>`;
    const second = document.querySelector<HTMLInputElement>("#d2")!;
    expect(splitCodeInputs(second, 6, usable)).toBeUndefined();
    expect(splitCodeInputs(first(), 6, (input) => input.id !== "d4")).toBeUndefined();
  });

  it("leaves out inputs of another form", () => {
    document.body.innerHTML = `<form>${boxes(6)}</form><form><input inputmode="numeric" maxlength="1"></form>`;
    expect(splitCodeInputs(first(), 6, usable)).toHaveLength(6);
  });
});

describe("splitCodeInputs without maxlength (ADR 0027 amendment of 2026-11-04)", () => {
  // Notion's code page in the owner's Chrome on 2026-11-04: six text inputs marked numeric
  // with no `maxlength`, only the first marked `one-time-code`.
  const notion = (
    first = 'autocomplete="one-time-code" aria-label="Enter verification code digit 1"',
    rest = (place: number) => `autocomplete="off" aria-label="Digit ${place}"`,
    count = 6,
  ) =>
    Array.from(
      { length: count },
      (_, index) =>
        `<input id="d${index + 1}" type="text" inputmode="numeric" ${index === 0 ? first : rest(index + 1)}>`,
    ).join("");
  const input = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
  const usable = () => true;

  it("takes every typed input of the form when the first is marked one-time-code", () => {
    document.body.innerHTML = `<form><input type="hidden" name="t">${notion()}<input type="checkbox"><button>Continue</button></form>`;
    const ids = ["d1", "d2", "d3", "d4", "d5", "d6"];
    expect(splitCodeInputs(input("d1"), 6, usable)?.map(({ id }) => id)).toEqual(ids);
    expect(splitCodeOf(input("d4"), usable)?.map(({ id }) => id)).toEqual(ids);
    // Tel and number inputs, and a digit that declares `maxlength` 1, count too.
    document.body.innerHTML = `<form>${notion(undefined, () => 'type="tel"')}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
    document.body.innerHTML = `<form>${notion(undefined, () => 'maxlength="1"', 8)}</form>`;
    expect(splitCodeInputs(input("d1"), 8, usable)).toHaveLength(8);
  });

  it("takes them when none is marked one-time-code, as on SNAR (ADR 0027 amendment of 2026-12-11)", () => {
    document.body.innerHTML = `<form>${notion('aria-label="認証コードの1桁目"', (place) => `aria-label="認証コードの${place}桁目"`)}</form>`;
    const ids = ["d1", "d2", "d3", "d4", "d5", "d6"];
    expect(splitCodeInputs(input("d1"), 6, usable)?.map(({ id }) => id)).toEqual(ids);
    expect(splitCodeOf(input("d4"), usable)?.map(({ id }) => id)).toEqual(ids);
    document.body.innerHTML = `<form>${notion('autocomplete="off"')}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
  });

  it.each([
    [
      "a digit not marked numeric",
      () =>
        `<form>${notion().replace('inputmode="numeric" autocomplete="off" aria-label="Digit 3"', 'aria-label="Digit 3"')}</form>`,
    ],
    [
      "a digit that takes two characters",
      () => `<form>${notion(undefined, () => 'maxlength="2"')}</form>`,
    ],
    [
      "a first input that limits its length",
      () => `<form>${notion('autocomplete="one-time-code" maxlength="6"')}</form>`,
    ],
    ["another field in the form", () => `<form><input id="email" type="email">${notion()}</form>`],
    ["five inputs", () => `<form>${notion(undefined, undefined, 5)}</form>`],
  ])("refuses %s", (_label, html) => {
    document.body.innerHTML = html();
    const count = document.querySelectorAll("input[inputmode]").length;
    expect(splitCodeInputs(input("d1"), count, usable)).toBeUndefined();
    expect(splitCodeOf(input("d2") ?? input("d1"), usable)).toBeUndefined();
  });

  it("takes inputs outside any form, unless another field outside any form shows", () => {
    document.body.innerHTML = `<div>${notion()}</div>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
    document.body.innerHTML = `<header><input id="q" type="text"></header><div>${notion()}</div>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toBeUndefined();
    // One the fill cannot use, as a hidden one, does not count.
    expect(splitCodeInputs(input("d1"), 6, (one) => one.id !== "q")).toHaveLength(6);
  });

  // ADR 0027 amendment of 2026-11-07: the inputs are read as the page's description shows
  // them, so the service never keeps a split code the fill would type whole into one box.
  it("reads the inputs as the page's description shows them", () => {
    // Epic Games' six inputs, each marked one-time-code.
    document.body.innerHTML = `<form>${notion(undefined, () => 'autocomplete="one-time-code"')}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
    // A token the description does not show, or a length past 1024.
    document.body.innerHTML = `<form>${notion('autocomplete="section-otp one-time-code" maxlength="2000"', () => 'autocomplete="section-otp off" maxlength="2000"')}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
    // A digit with a length of 0 takes no character, and the description leaves it out
    // (ADR 0027 amendment of 2026-11-22).
    document.body.innerHTML = `<form>${notion('autocomplete="one-time-code"', (place) => (place === 3 ? 'autocomplete="off" maxlength="0"' : 'autocomplete="off"'))}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toBeUndefined();
    expect(splitCodeOf(input("d1"), usable)).toBeUndefined();
    // A search or date input, which the description leaves out, takes no digit.
    document.body.innerHTML = `<form><input type="search"><input type="date">${notion()}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toHaveLength(6);
  });

  it("refuses a digit whose autocomplete names a phone number's, birth date's or card's part", () => {
    // Only tokens the page's description shows count, as the service sees no other (ADR 0027
    // amendment of 2026-11-07); a card's, as `cc-number`, are among them since the card
    // judgement (ADR 0035 amendment of 2026-12-11).
    for (const token of ["tel-local", "tel", "bday-day", "postal-code", "cc-number", "cc-csc"]) {
      document.body.innerHTML = `<form>${notion(undefined, (place) => (place === 3 ? `autocomplete="${token}"` : 'autocomplete="off"'))}</form>`;
      expect(splitCodeInputs(input("d1"), 6, usable), token).toBeUndefined();
    }
  });

  it("refuses one with an input the fill cannot use, or a code of another length", () => {
    document.body.innerHTML = `<form>${notion(undefined, undefined, 7)}</form>`;
    expect(splitCodeInputs(input("d1"), 6, usable)).toBeUndefined();
    document.body.innerHTML = `<form>${notion()}</form>`;
    expect(splitCodeInputs(input("d1"), 6, (one) => one.id !== "d4")).toBeUndefined();
    expect(splitCodeInputs(input("d2"), 6, usable)).toBeUndefined();
  });
});

describe("visible", () => {
  const control = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector<HTMLElement>("#c")!;
  };

  it("leaves out a control whose content `content-visibility` skips", () => {
    // A closed `<details>` skips its content with `content-visibility: hidden`, as
    // `hidden="until-found"` and the property set directly do; the control still has a box.
    for (const html of [
      '<details><summary>Account</summary><input id="c" type="password"></details>',
      '<details><summary>Account</summary><div><a id="c" href="/out">Sign out</a></div></details>',
      '<div hidden="until-found"><input id="c"></div>',
      '<div style="content-visibility: hidden"><button id="c">Sign in</button></div>',
      '<div style="content-visibility: hidden"><div><input id="c"></div></div>',
    ]) {
      const element = control(html);
      expect(element.checkVisibility(), html).toBe(false);
      expect(visible(element), html).toBe(false);
    }
  });

  it("keeps a control of an open `<details>`, a closed one's summary and `content-visibility: auto`", () => {
    for (const html of [
      '<details open><summary>Account</summary><input id="c" type="password"></details>',
      '<details><summary id="c">Account</summary><input type="password"></details>',
      '<details><summary><button id="c">Account</button></summary><p>Menu</p></details>',
      '<div style="content-visibility: hidden" id="c">Skipped content</div>',
      '<div style="content-visibility: auto"><input id="c"></div>',
      // Off-screen, the browser skips its rendering only until it scrolls into view.
      '<div style="height: 5000px"></div><div style="content-visibility: auto"><input id="c"></div>',
    ]) {
      expect(visible(control(html)), html).toBe(true);
    }
  });
});
