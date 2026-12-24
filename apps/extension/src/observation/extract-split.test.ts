import { judgedCodeSource, totpCodeRefusal, type LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it } from "vitest";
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

  it.each([
    ["the first input has no name of its own", [box(1, 1), box(1, 2), box(3, 3), box(4, 4)]],
    ["there are too few for a code", [box(1, 1), box(3, 2), box(3, 3)]],
  ])("stays incomplete when %s", (_label, boxes) => {
    // Without its one-time-code token, which would name the first input alone.
    const result = describePage(boxes.join("").replace("one-time-code", "on"));
    expect(result.gap).toBe("unlocated-field");
    expect(result.observation.complete).toBe(false);
  });
});
