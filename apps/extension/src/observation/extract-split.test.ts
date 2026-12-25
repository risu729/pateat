import { judgedCodeSource, totpCodeRefusal, type LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { letterCodeBox, letterCodePage } from "../page/__fixtures__/letter-code-page";
import { extractLoginObservation, extractSignedInObservation } from "./extract";

// An identifier split over several inputs on a login page's description (ADR 0089): each
// box stays a candidate of its own and carries its place in the group. Synthetic page,
// shaped like a bank's first login page that asks for a customer number in three boxes.
const customerNumberPage = `<form name="submitData">
  <div class="m_top_10">以下の欄に、お客さま番号を入力してください。</div>
  <div class="w80 boxCenter">
    <p class="mt10"><input type="text" name="okyakusamaBangou1" id="focus1" maxlength="4" placeholder="半角数字4桁">
      - <input type="text" name="okyakusamaBangou2" id="focus2" maxlength="4" placeholder="半角数字4桁">
      - <input type="text" name="okyakusamaBangou3" id="focus3_off" maxlength="5" placeholder="半角数字5桁"></p>
    <p class="mt10"><label><input type="checkbox" name="okyakusamaBangouHozonFlag">お客さま番号を保存する</label></p>
  </div>
  <button type="submit" name="U010103">ログインパスワードを入力してログイン</button>
  <button type="submit" name="U010107">アプリでログイン</button>
</form>`;

afterEach(() => {
  document.body.innerHTML = "";
});

const observe = (html: string): LoginObservation => {
  document.body.innerHTML = html;
  const result = extractLoginObservation();
  if (!result.ok) throw new Error(`no observation: ${result.reason}`);
  return result.observation;
};

describe("a split identifier on a login page", () => {
  it("marks each box with its group and place, and labels the first by the sentence above", () => {
    const observation = observe(customerNumberPage);
    expect(observation.complete).toBe(true);
    const fields = observation.candidates.filter((candidate) => candidate.role === "text");
    expect(fields).toEqual([
      {
        id: "c1",
        role: "text",
        target: { by: "id", value: "focus1" },
        label: "以下の欄に、お客さま番号を入力してください。",
        placeholder: "半角数字4桁",
        maxLength: 4,
        split: { group: "s1", part: 1, of: 3 },
        group: "f1",
      },
      {
        id: "c2",
        role: "text",
        target: { by: "id", value: "focus2" },
        placeholder: "半角数字4桁",
        maxLength: 4,
        split: { group: "s1", part: 2, of: 3 },
        group: "f1",
      },
      {
        id: "c3",
        role: "text",
        target: { by: "id", value: "focus3_off" },
        placeholder: "半角数字5桁",
        maxLength: 5,
        split: { group: "s1", part: 3, of: 3 },
        group: "f1",
      },
    ]);
    expect(observation.candidates.filter((candidate) => candidate.role === "button")).toEqual([
      expect.objectContaining({ target: { by: "name", value: "U010103" } }),
      expect.objectContaining({ target: { by: "name", value: "U010107" } }),
    ]);
  });

  it("marks no one-digit code boxes, no lone input and no boxes of another value", () => {
    const code = observe(
      `<form><p>認証コード</p>${Array.from(
        { length: 6 },
        (_, at) => `<input type="tel" name="otp${at + 1}" maxlength="1">`,
      ).join("")}<button>Verify</button></form>`,
    );
    expect(code.candidates.some((candidate) => candidate.split !== undefined)).toBe(false);
    const lone = observe(`<form><input name="no1" maxlength="4"><button>Next</button></form>`);
    expect(lone.candidates.some((candidate) => candidate.split !== undefined)).toBe(false);
    // Boxes that name no identifier, as a phone number's or a postal code's, stay unmarked.
    for (const [words, stem] of [
      ["電話番号", "tel"],
      ["郵便番号", "zip"],
      ["前半と後半", "no"],
    ])
      expect(
        observe(
          `<form><p>${words}</p><div><input type="tel" name="${stem}1" maxlength="3"><input type="tel" name="${stem}2" maxlength="4"></div><button>Next</button></form>`,
        ).candidates.some((candidate) => candidate.split !== undefined),
      ).toBe(false);
  });

  it("keeps a part's own label and leaves the signed-in page's description unmarked", () => {
    const own = observe(
      `<form><label>会員番号（前半）<input name="no1" maxlength="4"></label><label>会員番号（後半）<input name="no2" maxlength="4"></label><button>Next</button></form>`,
    );
    expect(
      own.candidates.slice(0, 2).map((candidate) => [candidate.label, candidate.split]),
    ).toEqual([
      ["会員番号（前半）", { group: "s1", part: 1, of: 2 }],
      ["会員番号（後半）", { group: "s1", part: 2, of: 2 }],
    ]);
    document.body.innerHTML = customerNumberPage;
    const signedIn = extractSignedInObservation(document);
    expect(
      signedIn.ok && signedIn.observation.candidates.some((candidate) => candidate.split),
    ).toBe(false);
  });
});

describe("a sent code's one-digit inputs that share an ID (ADR 0027 amendment of 2026-12-24)", () => {
  // APA Hotel's SMS code page as read in the owner's Chrome on 2026-12-24 (#2062), without
  // its values: four inputs of one name, the last two with one ID.
  const box = (id: number, place: number) =>
    `<input type="text" id="login-smsno-${id}" name="auth_code" pattern="[0-9]*" maxlength="1" inputmode="numeric" autocomplete="${place === 1 ? "one-time-code" : "on"}" tabindex="${place}" required>`;
  const page = (boxes: string) =>
    `<form id="js-siteSearchForm"><input type="text" name="sitesearch" id="js-siteSearch" placeholder="質問を入力してください"></form><h1>二段階認証</h1><h2>SMS認証</h2><form><p>SMSで届いたコードを入力してください。</p><div class="fi-input sms">${boxes}</div><div class="form-submit"><input type="submit" value="認証" name="" tabindex="5"></div></form>`;
  const describePage = (boxes: string) => {
    document.body.innerHTML = page(boxes);
    const result = extractSignedInObservation(document);
    if (!result.ok) throw new Error(result.reason);
    return result;
  };
  const inForm = ({ observation }: ReturnType<typeof describePage>) =>
    observation.candidates.filter((candidate) => candidate.group === "f2");

  it("describes those it can name and counts all four on the first", () => {
    const result = describePage([box(1, 1), box(2, 2), box(3, 3), box(3, 4)].join(""));
    expect(result.gap).toBeUndefined();
    expect(result.observation.complete).toBe(true);
    const [first, second, button, ...rest] = inForm(result);
    expect(first).toMatchObject({
      target: { by: "autocomplete", value: "one-time-code" },
      digits: 4,
    });
    expect(second).toMatchObject({ target: { by: "id", value: "login-smsno-2" }, maxLength: 1 });
    expect(second).not.toHaveProperty("digits");
    expect(button).toMatchObject({ role: "button", target: { by: "text", value: "認証" } });
    expect(rest).toEqual([]);
    expect(judgedCodeSource(result.observation)).toBe("sent");
    expect(totpCodeRefusal(result.observation, first!, button, { sent: true })).toBeUndefined();
  });

  it("leaves out of the count an input the description never shows, as a trap for bots", () => {
    const trap = `<input name="auth_code" maxlength="1" inputmode="numeric" aria-hidden="true">`;
    const four = [box(1, 1), box(2, 2), box(3, 3), box(3, 4)].join("");
    expect(inForm(describePage(four + trap))[0]).toMatchObject({ digits: 4 });
    const three = describePage([box(1, 1), box(2, 2), box(3, 3)].join("") + trap);
    expect(three.observation.candidates.some(({ digits }) => digits !== undefined)).toBe(false);
  });

  it("counts none when each input has a name of its own", () => {
    const result = describePage([1, 2, 3, 4].map((place) => box(place, place)).join(""));
    expect(result.observation.complete).toBe(true);
    expect(inForm(result)).toHaveLength(5);
    expect(result.observation.candidates.some(({ digits }) => digits !== undefined)).toBe(false);
  });

  it("locates the first input by the boxes when it has no name of its own", () => {
    // Without its one-time-code token, which would name the first input alone.
    const boxes = [box(1, 1), box(1, 2), box(3, 3), box(4, 4)].join("");
    const result = describePage(boxes.replace("one-time-code", "on"));
    expect(result.observation.complete).toBe(true);
    const [first, button, ...rest] = inForm(result);
    expect(first).toMatchObject({ target: { by: "code-boxes", value: "4" }, digits: 4 });
    expect(button).toMatchObject({ role: "button" });
    expect(rest).toEqual([]);
  });

  it("stays incomplete when there are too few for a code", () => {
    const boxes = [box(1, 1), box(3, 2), box(3, 3)].join("");
    const result = describePage(boxes.replace("one-time-code", "on"));
    expect(result.gap).toBe("unlocated-field");
    expect(result.observation.complete).toBe(false);
  });
});

describe("a sent code's boxes that may hold letters (ADR 0027 amendment of 2026-12-25)", () => {
  const describeHtml = (html: string) => {
    document.body.innerHTML = html;
    const result = extractSignedInObservation(document);
    if (!result.ok) throw new Error(result.reason);
    return result;
  };
  const fields = ({ observation }: ReturnType<typeof describeHtml>) =>
    observation.candidates.filter(({ role }) => role === "text");

  it("describes Steam's five unnamed boxes as one code field of five", () => {
    const { observation, gap } = describeHtml(letterCodePage());
    expect(gap).toBeUndefined();
    expect(observation.complete).toBe(true);
    const code = observation.candidates.filter(({ group }) => group === "f2");
    expect(code).toEqual([
      expect.objectContaining({
        role: "text",
        target: { by: "code-boxes", value: "5" },
        maxLength: 1,
        digits: 5,
      }),
      expect.objectContaining({ role: "link" }),
    ]);
    expect(observation.nearCode).toContain(
      "Enter the code from your email address at: example.test",
    );
    expect(judgedCodeSource(observation)).toBe("sent");
    const [first] = code;
    expect(totpCodeRefusal(observation, first!, undefined, { sent: true })).toBeUndefined();
    expect(totpCodeRefusal(observation, first!, undefined)).toBe("code-too-short");
  });

  it("names the first box by its own locator when it has one, the others left out", () => {
    const named = Array.from({ length: 6 }, (_, at) =>
      letterCodeBox.replace("<input", `<input id="box-${at + 1}"`),
    ).join("");
    const result = describeHtml(letterCodePage(named));
    expect(fields(result).slice(1)).toEqual([
      expect.objectContaining({ target: { by: "id", value: "box-1" }, digits: 6 }),
    ]);
  });

  it("stays incomplete when two such codes show, as neither is named alone", () => {
    const boxes = `<form>${letterCodeBox.repeat(5)}</form>`;
    const result = describeHtml(`${boxes}${boxes}<a href="/help">Help</a>`);
    expect(result.gap).toBe("unlocated-field");
  });

  it.each([
    ["every box, empty", () => true, ""],
    // As while the page checks the code, when each box holds its character.
    ["every box, filled", () => true, "Q"],
    ["the earlier boxes", (at: number) => at < 2, ""],
    ["the later boxes", (at: number) => at > 0, ""],
  ])("stays incomplete while the page locks %s", (_label, isLocked, value) => {
    for (const lock of ["readonly", "disabled"]) {
      const boxes = Array.from({ length: 5 }, (_, at) =>
        (isLocked(at) ? letterCodeBox.replace("<input", `<input ${lock}`) : letterCodeBox).replace(
          'value=""',
          `value="${value}"`,
        ),
      );
      const { gap, observation } = describeHtml(letterCodePage(boxes.join("")));
      expect(gap).toBe("unfillable-field");
      expect(observation.complete).toBe(false);
    }
  });

  it("leaves unnamed number inputs, whose length it never shows, unlocated", () => {
    const boxes = `<input type="number" maxlength="1">`.repeat(6);
    const { gap } = describeHtml(`<form>${boxes}<button>Verify</button></form>`);
    expect(gap).toBe("unlocated-field");
  });

  it("reads a page of 81 such inputs once, not once for each", () => {
    const styles = (count: number) => {
      const read = vi.spyOn(window, "getComputedStyle");
      describeHtml(`${letterCodeBox.repeat(count)}<a href="/help">Help</a>`);
      const calls = read.mock.calls.length;
      read.mockRestore();
      return calls;
    };
    const small = styles(27);
    // Three times the inputs may cost a square of that, never a cube.
    expect(styles(81)).toBeLessThan(small * 12);
  });

  it("gives a login page's description no such locator", () => {
    document.body.innerHTML = letterCodePage();
    expect(JSON.stringify(extractLoginObservation())).not.toContain("code-boxes");
  });

  it("describes boxes of a form that asks for something else too as no code", () => {
    const named = Array.from({ length: 5 }, (_, at) =>
      letterCodeBox.replace("<input", `<input id="cell-${at + 1}"`),
    ).join("");
    const result = describeHtml(`<form>${named}<input id="city"></form>`);
    expect(fields(result).map(({ target, digits }) => [target.value, digits])).toEqual([
      ...[1, 2, 3, 4, 5].map((at) => [`cell-${at}`, undefined]),
      ["city", undefined],
    ]);
    expect(judgedCodeSource(result.observation)).toBe("");
  });
});
