import {
  cardFormResultSchema,
  cardVerificationForm,
  type CardFrame,
  type LoginObservation,
  type ObservedCandidate,
} from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { cardFormInstructions, createCardFormJudge } from "./card-form";
import { textModel, textResult } from "./testing/fake-models";

// ADR 0035 amendment of 2026-12-11: synthetic payment pages, judged for their card inputs
// and, on a top page, its frames' roles. No model is called.

const limits = { timeoutMs: 1_000, maxInputBytes: 32_768 };
const input = (
  id: string,
  role: ObservedCandidate["role"],
  extra: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id, role, target: { by: "id", value: id }, group: "pay", ...extra });
const paymentPage: LoginObservation = {
  version: 1,
  origin: "https://shop.example.test",
  path: "/checkout",
  language: "en",
  title: "Checkout",
  headings: ["Payment"],
  complete: true,
  candidates: [
    input("c1", "text", { label: "Card number", maxLength: 4 }),
    input("c2", "text", { label: "Card number", maxLength: 4 }),
    input("c3", "text", { label: "Card number", maxLength: 4 }),
    input("c4", "text", { label: "Card number", maxLength: 4 }),
    input("c5", "text", { label: "Expiry", placeholder: "MM/YY", maxLength: 5 }),
    input("c6", "password", { label: "Security code" }),
    input("c7", "text", { label: "Name on card" }),
    input("c8", "select", { label: "Card type" }),
    input("c9", "select", { label: "Month" }),
    input("c10", "select", { label: "Year" }),
    input("c11", "email", { label: "Email", autocomplete: "email", group: "account" }),
    input("c12", "button", { label: "Pay", target: { by: "text", value: "Pay" } }),
    input("c13", "tel", { label: "Card number", maxLength: 19 }),
  ],
};
const frame: CardFrame = {
  id: "frame:1",
  origin: "https://js.payments.example",
  title: "Secure card payment input frame",
  box: { x: 40, y: 300, width: 400, height: 60 },
  headings: ["Payment"],
};
const frameTop: LoginObservation = {
  ...paymentPage,
  candidates: [paymentPage.candidates[10]!, paymentPage.candidates[11]!],
};
const answer = (result: unknown) => JSON.stringify({ result });
const cardForm = (details: unknown[], frames?: unknown[]) =>
  answer({ decision: "card-form", purpose: "payment", details, ...(frames ? { frames } : {}) });
const whole = [
  { candidate: "c13", field: "card-number" },
  { candidate: "c5", field: "card-expiry", format: "mm/yy" },
  { candidate: "c6", field: "card-code" },
];

function judge(text: string) {
  const model = textModel(async () => textResult(text));
  return { model, judge: createCardFormJudge({ model, limits, maxOutputTokens: 512 }) };
}
const top = (observation: LoginObservation = paymentPage, frames?: CardFrame[]) => ({
  document: "top",
  observation,
  ...(frames ? { frames } : {}),
});

describe("card judgement (ADR 0035 amendment of 2026-12-11)", () => {
  it("returns the card inputs the model names, after sending the page without values", async () => {
    const { model, judge: run } = judge(
      cardForm([
        ...whole,
        { candidate: "c7", field: "card-name" },
        { candidate: "c8", field: "card-brand" },
      ]),
    );
    expect(await run(top())).toMatchObject({
      status: "ok",
      calls: 1,
      value: {
        details: [
          { candidate: "c13", field: "card-number" },
          { candidate: "c5", field: "card-expiry", format: "mm/yy" },
          { candidate: "c6", field: "card-code" },
          { candidate: "c7", field: "card-name" },
          { candidate: "c8", field: "card-brand" },
        ],
      },
    });
    const call = model.doGenerateCalls[0]!;
    const system = call.prompt.filter((message) => message.role === "system");
    expect(system.map((message) => message.content)).toEqual([cardFormInstructions]);
    const user = call.prompt.find((message) => message.role === "user")!;
    const text = user.content.find((part) => part.type === "text");
    expect(JSON.parse(text?.type === "text" ? text.text : "")).toEqual({
      task: "judge-card-form",
      document: "top",
      observation: paymentPage,
    });
  });

  it("says what the form asks for the card for, and refuses an answer that does not", async () => {
    const details = [
      { candidate: "c5", field: "card-expiry", format: "mm/yy" },
      { candidate: "c6", field: "card-code" },
    ];
    for (const purpose of ["verification", "payment", "unclear"])
      expect(
        // oxlint-disable-next-line no-await-in-loop -- one answer after another
        await judge(answer({ decision: "card-form", purpose, details })).judge(top()),
      ).toMatchObject({ status: "ok", value: { purpose, details } });
    expect(await judge(answer({ decision: "card-form", details })).judge(top())).toMatchObject({
      status: "failed",
      error: "invalid-output",
    });
    // The instructions admit an issuer's own check, and still leave a bank account out.
    expect(cardFormInstructions).toContain("a form of the card's issuer that checks who");
    expect(cardFormInstructions).toMatch(/never a sign-in, .*bank account or search input/u);
  });

  describe("a check of the card that asks for its bank account's last four digits (ADR 0035 amendment of 2026-12-25)", () => {
    const account = (extra: Partial<ObservedCandidate> = {}) => ({
      ...paymentPage,
      title: "Register your membership",
      candidates: [
        ...paymentPage.candidates,
        input("c14", "text", { label: "口座番号下[number]桁", maxLength: 4, ...extra }),
        input("c15", "text", { label: "口座番号下[number]桁", maxLength: 4 }),
      ],
    });
    const digits = { candidate: "c14", field: "account-last-4" };
    const checked = [whole[1], whole[2]];
    const run = (purpose: string, details: unknown[], extra?: Partial<ObservedCandidate>) =>
      judge(answer({ decision: "card-form", purpose, details })).judge(top(account(extra)));

    it("names their input beside the expiry date or the code", async () => {
      const answers = [
        [...checked, digits],
        [whole[1], digits],
        [whole[2], digits],
      ];
      const judged = await Promise.all(answers.map((details) => run("verification", details)));
      expect(judged).toMatchObject(
        answers.map((details) => ({ status: "ok", value: { details } })),
      );
      const [first] = judged;
      if (first?.status !== "ok") throw new Error(first?.status);
      expect(v.is(cardFormResultSchema, { version: 1, status: "judged", ...first.value })).toBe(
        true,
      );
      expect(cardFormInstructions).toContain("name it account-last-4");
    });

    it("names it after the others, wherever the answer had it", async () => {
      expect(await run("verification", [digits, ...checked])).toMatchObject({
        status: "ok",
        value: { details: [...checked, digits] },
      });
    });

    it("leaves it out of a payment form's answer, and of one without those two", async () => {
      const left = [
        ["payment", checked],
        ["unclear", checked],
        ["verification", [whole[0], ...checked]],
        ["verification", [{ candidate: "c7", field: "card-name" }]],
      ] as const;
      const judged = await Promise.all(
        left.map(([purpose, details]) => run(purpose, [...details, digits])),
      );
      expect(judged.map((entry) => entry.status === "ok" && entry.value.details)).toEqual(
        left.map(([, details]) => details),
      );
      expect(judged.map((entry) => entry.status === "ok" && entry.value.accountDropped)).toEqual(
        left.map(() => "not-asked"),
      );
      // Alone, nothing is left of the answer.
      expect(await run("verification", [digits])).toMatchObject({
        status: "abstained",
        reason: "no-card-form",
      });
    });

    it.each([
      ["a longer input, which may take the whole number", {}, { maxLength: 8 }, "not-input"],
      ["a password input", {}, { role: "password" }, "not-input"],
      ["a part", { part: "1" }, {}, "part"],
      ["a format", { format: "mm" }, {}, "format"],
      ["an input the page names another", {}, { autocomplete: "cc-csc" }, "autocomplete"],
      ["no input of the page", { candidate: "c99" }, {}, "unknown-candidate"],
      ["the code's own input", { candidate: "c6" }, {}, "duplicate-candidate"],
      ["an input of another form", {}, { group: "form:9" }, "several-forms"],
    ] as const)(
      "drops it alone, and says why for the log, for %s",
      async (_name, entry, extra, accountDropped) => {
        const bad = { ...digits, ...entry };
        const judged = await Promise.all(
          [
            [...checked, bad],
            [bad, ...checked],
          ].map((details) => run("verification", details, extra)),
        );
        for (const outcome of judged)
          expect(outcome).toMatchObject({
            status: "ok",
            value: { purpose: "verification", details: checked, accountDropped },
          });
      },
    );

    it("drops both of two inputs for them", async () => {
      const outcome = await run("verification", [
        ...checked,
        digits,
        { ...digits, candidate: "c15" },
      ]);
      expect(outcome).toMatchObject({
        status: "ok",
        value: { details: checked, accountDropped: "duplicate-field" },
      });
    });

    it("still refuses the whole answer for a fault of the others", async () => {
      expect(
        await run("verification", [whole[1], { ...whole[2], candidate: "c99" }, digits]),
      ).toMatchObject({ status: "failed", detail: "unknown-candidate" });
    });
  });

  it("takes a card brand's radio group for the brand only", async () => {
    // Oracle's "Card Type" with Visa, Mastercard, Amex and JCB radio buttons, synthetic.
    const brands = input("c14", "radio-group", {
      label: "Card Type",
      target: { by: "name", value: "cardType" },
    });
    const page = { ...paymentPage, candidates: [...paymentPage.candidates, brands] };
    const { judge: run } = judge(cardForm([...whole, { candidate: "c14", field: "card-brand" }]));
    expect(await run(top(page))).toMatchObject({
      status: "ok",
      value: { purpose: "payment", details: [...whole, { candidate: "c14", field: "card-brand" }] },
    });
    const refused = await Promise.all(
      ["card-number", "card-code", "card-name"].map((field) =>
        judge(cardForm([{ candidate: "c14", field }])).judge(top(page)),
      ),
    );
    expect(refused).toMatchObject(
      Array.from({ length: 3 }, () => ({
        status: "failed",
        error: "invalid-output",
        detail: "not-input",
      })),
    );
    // The model is told what a radio group is.
    expect(cardFormInstructions).toContain("radio-group");
  });

  it("makes a split number and an expiry in two selects one value each", async () => {
    const { judge: run } = judge(
      cardForm([
        { candidate: "c1", field: "card-number", part: "1" },
        { candidate: "c2", field: "card-number", part: "2" },
        { candidate: "c3", field: "card-number", part: "3" },
        { candidate: "c4", field: "card-number", part: "4" },
        { candidate: "c9", field: "card-expiry", part: "month" },
        { candidate: "c10", field: "card-expiry", part: "year" },
      ]),
    );
    expect(await run(top())).toMatchObject({
      status: "ok",
      value: {
        details: [
          { candidate: "c1", field: "card-number", part: 1 },
          { candidate: "c2", field: "card-number", part: 2 },
          { candidate: "c3", field: "card-number", part: 3 },
          { candidate: "c4", field: "card-number", part: 4 },
          { candidate: "c9", field: "card-expiry", part: "month", format: "mm" },
          // A select's year named without a format is matched by its four digits.
          { candidate: "c10", field: "card-expiry", part: "year", format: "yyyy" },
        ],
      },
    });
  });

  it("keeps a select's year written with two digits as the model named it", async () => {
    // The device matches the year select's options by four digits or two whatever the
    // format says (ADR 0061), so the answer is kept as given rather than made `yyyy`.
    const { judge: run } = judge(
      cardForm([
        whole[0],
        { candidate: "c9", field: "card-expiry", part: "month", format: "mm" },
        { candidate: "c10", field: "card-expiry", part: "year", format: "yy" },
        whole[2],
      ]),
    );
    const judged = await run(top());
    expect(judged).toMatchObject({
      status: "ok",
      value: {
        details: [
          whole[0],
          { candidate: "c9", field: "card-expiry", part: "month", format: "mm" },
          { candidate: "c10", field: "card-expiry", part: "year", format: "yy" },
          whole[2],
        ],
      },
    });
    // The answer the service sends passes the result contract.
    if (judged.status !== "ok") throw new Error(judged.status);
    expect(v.is(cardFormResultSchema, { version: 1, status: "judged", ...judged.value })).toBe(
      true,
    );
  });

  it("names the frames of a top page whose card inputs are all in frames", async () => {
    const { model, judge: run } = judge(
      cardForm([], [{ frame: "frame:1", role: "payment-provider" }]),
    );
    expect(await run(top(frameTop, [frame]))).toMatchObject({
      status: "ok",
      value: { details: [], frames: [{ frame: "frame:1", role: "payment-provider" }] },
    });
    const user = model.doGenerateCalls[0]!.prompt.find((message) => message.role === "user")!;
    const text = user.content.find((part) => part.type === "text");
    expect(JSON.parse(text?.type === "text" ? text.text : "")).toMatchObject({ frames: [frame] });
  });

  it("shows the model a frame nested in a frame of the page's site (amendment of 2026-12-18)", async () => {
    const site = { ...frame, origin: "https://checkout.example.test" };
    const nested: CardFrame = { ...frame, id: "frame:2", parent: "frame:1" };
    const { model, judge: run } = judge(
      cardForm([], [{ frame: "frame:2", role: "payment-provider" }]),
    );
    expect(await run(top(frameTop, [site, nested]))).toMatchObject({
      status: "ok",
      value: { frames: [{ frame: "frame:2", role: "payment-provider" }] },
    });
    const user = model.doGenerateCalls[0]!.prompt.find((message) => message.role === "user")!;
    const text = user.content.find((part) => part.type === "text");
    expect(JSON.parse(text?.type === "text" ? text.text : "")).toMatchObject({
      frames: [site, nested],
    });
    expect(cardFormInstructions).toContain(
      "A frame with a parent is nested inside that listed frame",
    );
  });

  it("abstains when the model does, or names nothing", async () => {
    expect(
      await judge(answer({ decision: "abstain", reason: "no-card-form" })).judge(top()),
    ).toMatchObject({ status: "abstained", reason: "no-card-form" });
    expect(await judge(cardForm([])).judge(top())).toMatchObject({
      status: "abstained",
      reason: "no-card-form",
    });
  });

  it.each([
    ["an unknown candidate", [{ candidate: "c99", field: "card-number" }], "unknown-candidate"],
    [
      "one input twice",
      [...whole, { candidate: "c7", field: "card-name" }, { candidate: "c7", field: "card-name" }],
      "duplicate-candidate",
    ],
    ["an email input", [{ candidate: "c11", field: "card-number" }], "not-input"],
    ["a brand in a text input", [...whole, { candidate: "c7", field: "card-brand" }], "not-input"],
    [
      "an expiry without a format",
      [whole[0], { candidate: "c5", field: "card-expiry" }, whole[2]],
      "format",
    ],
    [
      "a part of a detail never split",
      [...whole, { candidate: "c7", field: "card-name", part: "1" }],
      "part",
    ],
    [
      "a number named whole and split",
      [...whole, { candidate: "c2", field: "card-number", part: "1" }],
      "duplicate-field",
    ],
    [
      "a split number of one part",
      [{ candidate: "c1", field: "card-number", part: "1" }, whole[1], whole[2]],
      "parts",
    ],
    [
      "an expiry month named twice",
      [
        { candidate: "c9", field: "card-expiry", part: "month" },
        { candidate: "c10", field: "card-expiry", part: "month" },
      ],
      "parts",
    ],
    [
      "a lone expiry month in a whole date's input",
      [{ candidate: "c5", field: "card-expiry", part: "month" }],
      "parts",
    ],
    [
      "a lone expiry year named by format in a whole date's input",
      [{ candidate: "c5", field: "card-expiry", format: "yy" }],
      "parts",
    ],
    [
      "an expiry named whole and as its month",
      [whole[1], { candidate: "c9", field: "card-expiry", part: "month" }],
      "duplicate-field",
    ],
  ])("refuses %s", async (_name, details, reason) => {
    expect(await judge(cardForm(details)).judge(top())).toMatchObject({
      status: "failed",
      error: "invalid-output",
      detail: reason,
    });
  });

  describe("a holder name in two inputs (ADR 0035 amendment of 2026-12-27)", () => {
    const run = (
      family: Partial<ObservedCandidate>,
      given: Partial<ObservedCandidate>,
      { details = whole as unknown[], purpose = "payment", frames = undefined as unknown } = {},
    ) =>
      judge(
        answer({
          decision: "card-form",
          purpose,
          details: [
            ...details,
            { candidate: "c14", field: "card-name" },
            { candidate: "c15", field: "card-name" },
          ],
          ...(frames ? { frames } : {}),
        }),
      ).judge(
        top(
          {
            ...paymentPage,
            candidates: [
              ...paymentPage.candidates,
              input("c14", "text", family),
              input("c15", "text", given),
            ],
          },
          frames ? [frame] : undefined,
        ),
      );
    const names = (format?: string, parts = ["family", "given"]) =>
      parts.map((part, at) => ({
        candidate: `c${14 + at}`,
        field: "card-name",
        part,
        ...(format && { format }),
      }));
    const byId = (value: string) => ({ by: "id" as const, value });

    it.each<[string, Partial<ObservedCandidate>, Partial<ObservedCandidate>, string | undefined]>([
      [
        "Yahoo! Shopping's kana",
        {
          label: "姓",
          placeholder: "セイ",
          autocomplete: "off",
          target: byId("card-holder-kana-last-name"),
        },
        {
          label: "名",
          placeholder: "メイ",
          autocomplete: "off",
          target: byId("card-holder-kana-first-name"),
        },
        "kana",
      ],
      [
        "JAL's Latin letters under kana labels",
        { label: "セイ", placeholder: "例：OOZORA", autocomplete: "cc-family-name" },
        { label: "メイ", placeholder: "例：TABITO", autocomplete: "cc-given-name" },
        undefined,
      ],
      ["English labels", { label: "Last name" }, { label: "First name" }, undefined],
      ["kana labels alone", { label: "セイ" }, { label: "メイ" }, "kana"],
      [
        "half-width kana",
        { label: "名義 セイ（半角カナ）" },
        { label: "名義 メイ（半角カナ）" },
        "half-kana",
      ],
      ["hiragana", { label: "せい" }, { label: "めい" }, "hiragana"],
      [
        "kanji by example",
        { label: "姓", placeholder: "山田" },
        { label: "名", placeholder: "太郎" },
        "kanji",
      ],
      [
        "the ids alone",
        { label: "カード名義", target: byId("holderLastNameKana") },
        { label: "カード名義", target: byId("holderFirstNameKana") },
        "kana",
      ],
    ])("names each half and its script: %s", async (_name, family, given, format) => {
      expect(await run(family, given)).toMatchObject({
        status: "ok",
        value: { details: [...whole, ...names(format)] },
      });
      expect(await run(given, family)).toMatchObject({
        status: "ok",
        value: { details: [...whole, ...names(format, ["given", "family"])] },
      });
    });

    it("keeps the name on a top page whose frames hold the rest", async () => {
      const frames = [{ frame: "frame:1", role: "payment-provider" }];
      expect(await run({ label: "姓" }, { label: "名" }, { details: [], frames })).toMatchObject({
        status: "ok",
        value: { details: names(), frames },
      });
    });

    it("keeps the name of a check of the card, so it is no card verification form", async () => {
      const checked = whole.slice(1);
      const judged = await run(
        { label: "姓" },
        { label: "名" },
        { details: checked, purpose: "verification" },
      );
      expect(judged).toMatchObject({ status: "ok", value: { details: [...checked, ...names()] } });
      expect(
        judged.status === "ok" &&
          cardVerificationForm([{ document: "top", details: judged.value.details }]),
      ).toBe(false);
    });

    it.each<[string, Partial<ObservedCandidate>, Partial<ObservedCandidate>]>([
      ["inputs that do not say which half", { label: "カード名義" }, { label: "カード名義人" }],
      ["two of one half", { label: "姓" }, { label: "姓（カナ）" }],
      ["one that names both", { label: "姓名" }, { label: "名" }],
      [
        "an input of a billing address",
        { label: "姓", autocomplete: "family-name" },
        { label: "名" },
      ],
      ["an input that is no text input", { label: "姓" }, { label: "名", role: "tel" }],
    ])("leaves the name out for %s", async (_name, family, given) => {
      expect(await run(family, given)).toMatchObject({ status: "ok", value: { details: whole } });
    });
  });

  it.each<[string, Partial<ObservedCandidate>, string | undefined]>([
    ["カード名義", {}, undefined],
    ["カードの名義人", { placeholder: "カードの名義人" }, undefined],
    ["カードの名義 - 必須", { placeholder: "氏名" }, undefined],
    ["カード名義 （半角ローマ字）", {}, undefined],
    ["カード名義（カナまたはローマ字）", {}, undefined],
    ["カード名義", { placeholder: "TARO YAMADA" }, undefined],
    ["Name on card", {}, undefined],
    ["カード名義（カナ）", {}, "kana"],
    ["カード名義", { placeholder: "ヤマダ タロウ" }, "kana"],
    ["カード名義", { placeholder: "ﾔﾏﾀﾞ ﾀﾛｳ" }, "half-kana"],
    ["カード名義（ふりがな）", {}, "hiragana"],
    ["カード名義（漢字）", {}, "kanji"],
  ])("reads the script of one name input from %s %j", async (label, more, format) => {
    const page = {
      ...paymentPage,
      candidates: [...paymentPage.candidates, input("c14", "text", { label, ...more })],
    };
    const named = { candidate: "c14", field: "card-name" };
    expect(await judge(cardForm([...whole, named])).judge(top(page))).toEqual(
      expect.objectContaining({
        status: "ok",
        value: expect.objectContaining({
          details: [...whole, format ? { ...named, format } : named],
        }),
      }),
    );
  });

  describe("a holder name in inputs that do not tell its halves (ADR 0035 amendment of 2026-12-27)", () => {
    const splitName = {
      ...paymentPage,
      candidates: [
        ...paymentPage.candidates,
        input("c14", "text", { label: "カード名義", autocomplete: "family-name" }),
        input("c15", "text", { label: "カード名義" }),
        input("c16", "text", { label: "名", group: "address" }),
      ],
    };
    const family = { candidate: "c14", field: "card-name" };
    const given = { candidate: "c15", field: "card-name" };
    const run = (details: unknown[], purpose = "payment", frames?: unknown[]) =>
      judge(answer({ decision: "card-form", purpose, details, ...(frames && { frames }) })).judge(
        top(splitName, frames && [frame]),
      );

    it.each([
      ["named alike", [...whole, family, given]],
      ["named first", [family, given, ...whole]],
      ["named as parts", [...whole, { ...family, part: "1" }, { ...given, part: "2" }]],
    ])("leaves the name out and keeps the rest of the card, %s", async (_name, details) => {
      expect(await run(details)).toMatchObject({ status: "ok", value: { details: whole } });
    });

    it.each([
      ["an unknown input", [family, { ...given, candidate: "c99" }], "unknown-candidate"],
      ["one input twice", [family, given, given], "duplicate-candidate"],
      ["another detail's input", [family, { ...given, candidate: "c6" }], "duplicate-candidate"],
      ["another form's input", [family, { ...given, candidate: "c16" }], "several-forms"],
    ])("still refuses the whole answer for %s", async (_name, names, detail) => {
      expect(await run([...whole, ...names])).toMatchObject({
        status: "failed",
        error: "invalid-output",
        detail,
      });
    });

    // Without the names, an expiry date and a code alone would be a card verification form,
    // which is filled without a press.
    it.each([
      ["a check of the card", [whole[1], whole[2], family, given], "verification", undefined],
      ["the name alone", [family, given], "payment", undefined],
      [
        "the name on a top page whose frames hold the rest",
        [family, given],
        "payment",
        [{ frame: "frame:1", role: "payment-provider" }],
      ],
    ])("still refuses %s, which has no card number", async (_name, details, purpose, frames) => {
      expect(await run(details, purpose, frames)).toMatchObject({
        status: "failed",
        error: "invalid-output",
        detail: "duplicate-field",
      });
    });

    it("leaves a bank account's digits out beside a card number, as with one name", async () => {
      const digits = { candidate: "c7", field: "account-last-4" };
      expect(await run([...whole, family, given, digits], "verification")).toMatchObject({
        status: "ok",
        value: { details: whole, accountDropped: "not-asked" },
      });
    });
  });

  it("takes any card detail alone, as a payment service's frame holding only one", async () => {
    // Stripe Elements shows the number, expiry date and code each in its own frame.
    const alone = [[whole[0]], [whole[1]], [whole[2]], [whole[1], whole[2]]];
    const judged = await Promise.all(
      alone.map((details) =>
        judge(cardForm(details)).judge({ document: "frame", observation: paymentPage }),
      ),
    );
    expect(judged).toMatchObject(alone.map((details) => ({ status: "ok", value: { details } })));
    // A top page's own holder name, beside the frames that hold the rest.
    const { judge: run } = judge(
      cardForm(
        [{ candidate: "c7", field: "card-name" }],
        [{ frame: "frame:1", role: "payment-provider" }],
      ),
    );
    expect(await run(top(paymentPage, [frame]))).toMatchObject({
      status: "ok",
      value: {
        details: [{ candidate: "c7", field: "card-name" }],
        frames: [{ frame: "frame:1", role: "payment-provider" }],
      },
    });
  });

  it("takes an expiry month or year alone, the rest being in another frame", async () => {
    // A payment service may put the number, the expiry month and the expiry year each in
    // a frame of its own, as Rakuten's card form does with its month and year selects.
    const alone = [
      [{ candidate: "c9", field: "card-expiry", part: "month" }],
      [{ candidate: "c10", field: "card-expiry", part: "year" }],
      // A lone select named as a whole expiry date with a part's format is that part.
      [{ candidate: "c9", field: "card-expiry", format: "mm" }],
      [{ candidate: "c10", field: "card-expiry", format: "yyyy" }],
    ];
    const judged = await Promise.all(
      alone.map((details) =>
        judge(cardForm(details)).judge({ document: "frame", observation: paymentPage }),
      ),
    );
    expect(judged).toMatchObject([
      { status: "ok", value: { details: [{ candidate: "c9", part: "month", format: "mm" }] } },
      { status: "ok", value: { details: [{ candidate: "c10", part: "year", format: "yyyy" }] } },
      { status: "ok", value: { details: [{ candidate: "c9", part: "month", format: "mm" }] } },
      { status: "ok", value: { details: [{ candidate: "c10", part: "year", format: "yyyy" }] } },
    ]);
    for (const outcome of judged) {
      if (outcome.status !== "ok") throw new Error(outcome.status);
      expect(v.is(cardFormResultSchema, { version: 1, status: "judged", ...outcome.value })).toBe(
        true,
      );
    }
    expect(cardFormInstructions).toContain("only the expiry month or only the year");
  });

  it("takes Rakuten's month and year inputs, each alone in a frame", async () => {
    // Seen on 2026-12-20: static-content.payment.global.rakuten.com puts the month and
    // the year each in a frame's text input with no maxlength, marked by its own
    // autocomplete token and an `MM` or `YY` placeholder; the model named no format.
    const frameOf = (candidate: ObservedCandidate): LoginObservation => ({
      ...paymentPage,
      origin: "https://static-content.payment.global.rakuten.com",
      candidates: [candidate],
    });
    const month = input("c1", "text", {
      placeholder: "MM",
      autocomplete: "cc-exp-month",
      inputMode: "numeric",
    });
    const year = input("c1", "text", {
      placeholder: "YY",
      autocomplete: "cc-exp-year",
      inputMode: "numeric",
    });
    const judged = await Promise.all(
      (
        [
          [month, "month"],
          [year, "year"],
        ] as const
      ).map(([candidate, part]) =>
        judge(cardForm([{ candidate: "c1", field: "card-expiry", part }])).judge({
          document: "frame",
          observation: frameOf(candidate),
        }),
      ),
    );
    expect(judged).toMatchObject([
      { status: "ok", value: { details: [{ candidate: "c1", part: "month", format: "mm" }] } },
      { status: "ok", value: { details: [{ candidate: "c1", part: "year", format: "yy" }] } },
    ]);
    // A whole date's input, by its maxlength or placeholder, never takes a lone part,
    // and a format named against the part's placeholder is refused.
    const refused = [
      [{ ...month, placeholder: "MM/YY", maxLength: 5 }, { part: "month" }, "parts"],
      [{ ...month, maxLength: 7 }, { part: "month" }, "parts"],
      [{ ...year, placeholder: "MM / YY" }, { part: "year", format: "yy" }, "parts"],
      [{ ...month, placeholder: "YY" }, { part: "month" }, "parts"],
      [year, { part: "year", format: "yyyy" }, "format"],
      [{ ...year, placeholder: "YYYY" }, { part: "year", format: "yy" }, "format"],
    ] as const;
    const refusals = await Promise.all(
      refused.map(([candidate, named]) =>
        judge(cardForm([{ candidate: "c1", field: "card-expiry", ...named }])).judge({
          document: "frame",
          observation: frameOf(candidate),
        }),
      ),
    );
    expect(refusals).toMatchObject(
      refused.map(([, , reason]) => ({
        status: "failed",
        error: "invalid-output",
        detail: reason,
      })),
    );
    // A placeholder's format wins over a long maxlength, and `M` names a month without a
    // leading zero.
    const formats = await Promise.all(
      (
        [
          [{ ...year, maxLength: 4 }, "year"],
          [{ ...month, placeholder: "M" }, "month"],
        ] as const
      ).map(([candidate, part]) =>
        judge(cardForm([{ candidate: "c1", field: "card-expiry", part }])).judge({
          document: "frame",
          observation: frameOf(candidate),
        }),
      ),
    );
    expect(formats).toMatchObject([
      { status: "ok", value: { details: [{ format: "yy" }] } },
      { status: "ok", value: { details: [{ format: "m" }] } },
    ]);
    // Neither the token nor the placeholder: a lone part needs a control holding only it.
    const bare = input("c1", "text", { label: "Expiry" });
    expect(
      await judge(cardForm([{ candidate: "c1", field: "card-expiry", part: "month" }])).judge({
        document: "frame",
        observation: frameOf(bare),
      }),
    ).toMatchObject({ status: "failed", error: "invalid-output", detail: "parts" });
  });

  it("judges a top page with frames and no inputs of its own", async () => {
    const bare = { ...paymentPage, candidates: [] };
    const { model, judge: run } = judge(
      cardForm([], [{ frame: "frame:1", role: "payment-provider" }]),
    );
    expect(await run(top(bare, [frame]))).toMatchObject({
      status: "ok",
      value: { details: [], frames: [{ frame: "frame:1", role: "payment-provider" }] },
    });
    // Without frames, a page with no inputs is no request; a frame's document always has some.
    expect(await run(top(bare))).toMatchObject({ status: "failed", error: "invalid-request" });
    expect(await run({ document: "frame", observation: bare })).toMatchObject({
      status: "failed",
      error: "invalid-request",
    });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it.each([
    ["the number's input marked as the code's", "c13", "cc-csc", "card-number"],
    ["the code's input marked as the number's", "c6", "cc-number", "card-code"],
    ["the name's input marked as a postal code", "c7", "postal-code", "card-name"],
    ["the name's input marked as the code's", "c7", "cc-csc", "card-name"],
    ["the number's input marked as a person's name", "c13", "name", "card-number"],
    ["the number's input marked as a phone number", "c13", "tel", "card-number"],
    ["the number's input marked as a birthday", "c13", "bday", "card-number"],
    ["the expiry's input marked as its month", "c5", "cc-exp-month", "card-expiry"],
  ] as const)("refuses %s", async (_name, id, autocomplete, field) => {
    const page: LoginObservation = {
      ...paymentPage,
      candidates: paymentPage.candidates.map((candidate) =>
        candidate.id === id ? { ...candidate, autocomplete } : candidate,
      ),
    };
    const details = [...whole, { candidate: "c7", field: "card-name" }].filter(
      (entry) => entry.field === field || entry.candidate !== id,
    );
    expect(await judge(cardForm(details)).judge(top(page))).toMatchObject({
      status: "failed",
      error: "invalid-output",
      detail: "autocomplete",
    });
  });

  it.each(["username", "email", "current-password", "new-password", "one-time-code"] as const)(
    "refuses a card input marked as a sign-in field (%s)",
    async (autocomplete) => {
      const page: LoginObservation = {
        ...paymentPage,
        candidates: paymentPage.candidates.map((candidate) =>
          candidate.id === "c13" ? { ...candidate, autocomplete } : candidate,
        ),
      };
      expect(await judge(cardForm(whole)).judge(top(page))).toMatchObject({
        status: "failed",
        detail: "sign-in-field",
      });
    },
  );

  it("takes card inputs marked as their own detail, or not at all", async () => {
    const marks: Record<string, ObservedCandidate["autocomplete"]> = {
      c1: "cc-number",
      c2: "cc-number",
      c3: "off",
      c4: "cc-number",
      c6: "cc-csc",
      c7: "cc-name",
      c8: "cc-type",
      c9: "cc-exp-month",
      c10: "cc-exp-year",
    };
    const page: LoginObservation = {
      ...paymentPage,
      candidates: paymentPage.candidates.map((candidate) =>
        marks[candidate.id] ? { ...candidate, autocomplete: marks[candidate.id] } : candidate,
      ),
    };
    const details = [
      ...["c1", "c2", "c3", "c4"].map((candidate, index) => ({
        candidate,
        field: "card-number",
        part: String(index + 1),
      })),
      { candidate: "c9", field: "card-expiry", part: "month", format: "mm" },
      { candidate: "c10", field: "card-expiry", part: "year", format: "yyyy" },
      { candidate: "c6", field: "card-code" },
      { candidate: "c7", field: "card-name" },
      { candidate: "c8", field: "card-brand" },
    ];
    expect(await judge(cardForm(details)).judge(top(page))).toMatchObject({ status: "ok" });
    // A whole expiry date's input is marked as the whole date.
    const dated = {
      ...paymentPage,
      candidates: paymentPage.candidates.map((candidate) =>
        candidate.id === "c5" ? { ...candidate, autocomplete: "cc-exp" as const } : candidate,
      ),
    };
    expect(await judge(cardForm(whole)).judge(top(dated))).toMatchObject({ status: "ok" });
  });

  it.each(["name", "cc-given-name", "cc-family-name"] as const)(
    "takes a holder name's input marked as a person's name (%s), as checkouts mark it",
    async (autocomplete) => {
      const page: LoginObservation = {
        ...paymentPage,
        candidates: paymentPage.candidates.map((candidate) =>
          candidate.id === "c7" ? { ...candidate, autocomplete } : candidate,
        ),
      };
      const details = [...whole, { candidate: "c7", field: "card-name" }];
      expect(await judge(cardForm(details)).judge(top(page))).toMatchObject({ status: "ok" });
    },
  );

  it("refuses a frame of another site named the page's own", async () => {
    const sameSite = { ...frame, id: "frame:2", origin: "https://pay.shop.example.test" };
    const blank = { ...frame, id: "frame:3", origin: undefined };
    const frames = [frame, sameSite, blank];
    const named = (role: string) =>
      cardForm(
        [],
        [
          { frame: "frame:1", role },
          { frame: "frame:2", role: "same-site" },
          { frame: "frame:3", role: "same-site" },
        ],
      );
    expect(await judge(named("same-site")).judge(top(frameTop, frames))).toMatchObject({
      status: "failed",
      error: "invalid-output",
      detail: "frame-site",
    });
    const roles = ["payment-provider", "unrelated", "unclear"];
    expect(
      await Promise.all(roles.map((role) => judge(named(role)).judge(top(frameTop, frames)))),
    ).toMatchObject(roles.map(() => ({ status: "ok" })));
  });

  it("refuses inputs that are not one form", async () => {
    const page: LoginObservation = {
      ...paymentPage,
      candidates: paymentPage.candidates.map((candidate) =>
        candidate.id === "c6" ? { ...candidate, group: "other" } : candidate,
      ),
    };
    expect(await judge(cardForm(whole)).judge(top(page))).toMatchObject({
      status: "failed",
      detail: "several-forms",
    });
  });

  it("refuses frames the request does not hold, and frames named by a frame's document", async () => {
    const unknown = cardForm([], [{ frame: "frame:2", role: "same-site" }]);
    expect(await judge(unknown).judge(top(frameTop, [frame]))).toMatchObject({
      status: "failed",
      detail: "unknown-frame",
      output: { frames: [{ frame: "?", role: "same-site" }] },
      answer: { frames: [{ frame: "?", role: "same-site" }] },
    });
    const twice = cardForm(
      [],
      [
        { frame: "frame:1", role: "same-site" },
        { frame: "frame:1", role: "unrelated" },
      ],
    );
    expect(await judge(twice).judge(top(frameTop, [frame]))).toMatchObject({
      detail: "duplicate-frame",
    });
    const fromFrame = cardForm(whole, [{ frame: "frame:1", role: "same-site" }]);
    expect(
      await judge(fromFrame).judge({ document: "frame", observation: paymentPage }),
    ).toMatchObject({ status: "failed", detail: "unknown-frame" });
  });

  it("refuses a request whose texts show a number or whose frame document lists frames", async () => {
    const { model, judge: run } = judge(cardForm(whole));
    const numbered = { ...paymentPage, headings: ["Order 1234"] };
    expect(await run(top(numbered))).toMatchObject({ status: "failed", error: "invalid-request" });
    const titled = { ...frame, title: "Card ending 4242" };
    expect(await run(top(frameTop, [titled]))).toMatchObject({ error: "invalid-request" });
    expect(
      await run({ document: "frame", observation: paymentPage, frames: [frame] }),
    ).toMatchObject({ error: "invalid-request" });
    expect(await run(top({ ...paymentPage, complete: false }))).toMatchObject({
      error: "incomplete-observation",
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});
