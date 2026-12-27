import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  cardFormComplete,
  accountDigitsAsked,
  cardVerificationForm,
  cardFormRequestSchema,
  cardFormResultFits,
  cardFormResultSchema,
  cardFrameFillable,
  cardFrameFillRoles,
  cardFrameRoleFits,
  cardFrameRoleSchema,
  type CardDetail,
  type CardFormRequest,
  type CardFrame,
  type CardFrameRole,
  type JudgedCardDocument,
} from "./card-form";
import { observedAutocompleteTokens } from "./login/autocomplete-tokens";
import { detailFieldSchema } from "./login/details";
import { loginHandlerSchema } from "./login/route-schema";
import {
  detailFieldRefusal,
  detailInputRefusal,
  loginObservationSchema,
  observedCandidateSchema,
  type ObservedCandidate,
} from "./observation";
import { createDefaultSettings, detailLinkSchema, localSettingsSchema } from "./settings";

// ADR 0035 amendment of 2026-12-11: the card judgement's request and answer, synthetic.

const input = (id: string, role: ObservedCandidate["role"], label?: string): ObservedCandidate => ({
  id,
  role,
  target: { by: "id", value: id },
  group: "pay",
  ...(label ? { label } : {}),
});
const frame: CardFrame = {
  id: "frame:1",
  origin: "https://js.payments.example",
  title: "Secure card payment input frame",
  name: "__privateFrame[number]",
  box: { x: -10, y: 300, width: 400, height: 60 },
  headings: ["Payment"],
  nearText: ["Pay with card"],
};
const request: CardFormRequest = {
  version: 1,
  document: "top",
  observation: {
    version: 1,
    origin: "https://shop.example.test",
    path: "/checkout",
    language: "en",
    title: "Checkout",
    complete: true,
    candidates: [input("c1", "text", "Name on card"), input("c2", "button", "Pay [number] JPY")],
  },
  frames: [frame],
};

describe("the card judgement's request (ADR 0035 amendment of 2026-12-11)", () => {
  it("takes a top document with its frames, and a frame's document without any", () => {
    expect(v.is(cardFormRequestSchema, request)).toBe(true);
    const { frames: _frames, ...withoutFrames } = request;
    expect(v.is(cardFormRequestSchema, { ...withoutFrames, document: "frame" })).toBe(true);
    expect(v.is(cardFormRequestSchema, { ...request, document: "frame" })).toBe(false);
  });

  it("takes a top document with frames and no inputs, and nothing else without inputs", () => {
    const bare = { ...request.observation, candidates: [] };
    // A page whose card inputs are all in frames, as Stripe Elements shows them.
    expect(v.is(cardFormRequestSchema, { ...request, observation: bare })).toBe(true);
    const { frames: _frames, ...withoutFrames } = request;
    expect(v.is(cardFormRequestSchema, { ...withoutFrames, observation: bare })).toBe(false);
    expect(
      v.is(cardFormRequestSchema, { ...withoutFrames, document: "frame", observation: bare }),
    ).toBe(false);
    // A login page's description still needs candidates or an account list.
    expect(v.is(loginObservationSchema, bare)).toBe(false);
    expect(v.is(loginObservationSchema, request.observation)).toBe(true);
  });

  it("refuses any number left in its texts, the frames' included", () => {
    const shown = (change: (copy: CardFormRequest) => void) => {
      const copy = structuredClone(request);
      change(copy);
      return v.is(cardFormRequestSchema, copy);
    };
    expect(shown((copy) => (copy.observation.title = "Order 1234"))).toBe(false);
    expect(shown((copy) => (copy.observation.headings = ["Step ２ of 3"]))).toBe(false);
    expect(shown((copy) => (copy.observation.candidates[0]!.placeholder = "4242 4242"))).toBe(
      false,
    );
    expect(shown((copy) => (copy.frames![0]!.name = "frame1"))).toBe(false);
    expect(shown((copy) => (copy.frames![0]!.nearText = ["Total ½"]))).toBe(false);
    // An attribute locator and the box are no text.
    expect(shown((copy) => (copy.observation.candidates[0]!.target.value = "cc-1"))).toBe(true);
  });

  it.each([
    ["a button's text", 1, { by: "text", value: "Pay ¥3,000" }],
    ["a field's visible name", 0, { by: "label", value: "Card ending 4242" }],
    ["a control's accessible name", 1, { by: "accessible-name", value: "Pay 30 USD" }],
    ["a button's text in the sign-in form", 1, { by: "password-form-text", value: "Pay ３ EUR" }],
  ] as const)("refuses a number in %s", (_name, index, target) => {
    const copy = structuredClone(request);
    copy.observation.candidates[index]!.target = target;
    expect(v.is(cardFormRequestSchema, copy)).toBe(false);
    copy.observation.candidates[index]!.target = { ...target, value: "Pay [number] JPY" };
    expect(v.is(cardFormRequestSchema, copy)).toBe(true);
  });

  const field = request.observation.candidates[0]!;
  const parts = (count: number, extra: (part: number) => Partial<ObservedCandidate>) =>
    Array.from({ length: count }, (_entry, index) => ({
      ...field,
      id: `p${index + 1}`,
      target: { by: "id" as const, value: `p${index + 1}` },
      ...extra(index + 1),
    }));
  it.each([
    [
      "a split identifier's parts",
      parts(2, (part) => ({ maxLength: 4, split: { group: "id", part, of: 2 } })),
    ],
    [
      "a secret's chosen characters",
      parts(3, (member) => ({
        role: "password",
        maxLength: 1,
        characters: { group: "pw", member, of: 3 },
      })),
    ],
    ["a software keypad", [{ ...field, keypad: { by: "id", value: "keys" } }]],
    [
      "a split code's count",
      [{ ...field, autocomplete: "one-time-code", maxLength: 1, digits: 4 }],
    ],
    ["a click layer", [{ ...field, role: "button", label: "Pay", overlaid: true }]],
  ] as const)("refuses a login page's own description of inputs: %s", (_name, inputs) => {
    const observation = {
      ...request.observation,
      candidates: [...inputs, request.observation.candidates[1]!],
    };
    // A login page's description takes them.
    expect(v.is(loginObservationSchema, observation)).toBe(true);
    expect(v.is(cardFormRequestSchema, { ...request, observation })).toBe(false);
  });

  it("describes a card input's autofill field name", () => {
    for (const token of ["cc-number", "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc"])
      expect(observedAutocompleteTokens).toContain(token);
    const copy = structuredClone(request);
    copy.observation.candidates[0]!.autocomplete = "cc-name";
    expect(v.is(cardFormRequestSchema, copy)).toBe(true);
  });

  it("refuses a signed-in page's texts, duplicate frames and an unknown frame ID", () => {
    expect(
      v.is(cardFormRequestSchema, {
        ...request,
        observation: { ...request.observation, headerText: "Account" },
      }),
    ).toBe(false);
    expect(v.is(cardFormRequestSchema, { ...request, frames: [frame, frame] })).toBe(false);
    expect(v.is(cardFormRequestSchema, { ...request, frames: [{ ...frame, id: "f1" }] })).toBe(
      false,
    );
  });

  it("takes a frame nested in a frame listed before it (ADR 0035 amendment of 2026-12-18)", () => {
    const site = { ...frame, origin: "https://checkout.example.test" };
    const nested = { ...frame, id: "frame:2", parent: "frame:1" };
    expect(v.is(cardFormRequestSchema, { ...request, frames: [site, nested] })).toBe(true);
    // Its parent is listed after it, not at all, or is itself.
    expect(v.is(cardFormRequestSchema, { ...request, frames: [nested, site] })).toBe(false);
    expect(
      v.is(cardFormRequestSchema, { ...request, frames: [site, { ...nested, parent: "frame:3" }] }),
    ).toBe(false);
    expect(
      v.is(cardFormRequestSchema, { ...request, frames: [{ ...site, parent: "frame:1" }] }),
    ).toBe(false);
  });
});

describe("the card judgement's answer", () => {
  it("names inputs, frames or both, and never nothing", () => {
    const judged = (details: unknown[], frames?: unknown[]) =>
      v.is(cardFormResultSchema, {
        version: 1,
        status: "judged",
        purpose: "payment",
        details,
        ...(frames ? { frames } : {}),
      });
    expect(
      judged([
        { candidate: "c1", field: "card-number", part: 1 },
        { candidate: "c2", field: "card-expiry", part: "month", format: "mm" },
      ]),
    ).toBe(true);
    expect(judged([], [{ frame: "frame:1", role: "payment-provider" }])).toBe(true);
    expect(judged([])).toBe(false);
    expect(judged([{ candidate: "c1", field: "pin" }])).toBe(false);
    // Every judgement says what the form asks for the card for.
    const details = [{ candidate: "c1", field: "card-code" }];
    for (const purpose of ["verification", "payment", "unclear"])
      expect(
        v.is(cardFormResultSchema, { version: 1, status: "judged", purpose, details }),
        purpose,
      ).toBe(true);
    expect(v.is(cardFormResultSchema, { version: 1, status: "judged", details })).toBe(false);
    expect(
      v.is(cardFormResultSchema, {
        version: 1,
        status: "failed",
        error: "timeout",
        rejection: { check: "json" },
      }),
    ).toBe(false);
  });
});

describe("the card judgement's answer, against its request", () => {
  const judged = (details: unknown[], frames?: unknown[]) =>
    v.is(cardFormResultSchema, {
      version: 1,
      status: "judged",
      purpose: "payment",
      details,
      ...(frames ? { frames } : {}),
    });

  it("ties a format to a card's expiry date and its parts", () => {
    expect(judged([{ candidate: "c1", field: "card-expiry", format: "mm/yy" }])).toBe(true);
    expect(judged([{ candidate: "c1", field: "card-expiry", part: "year", format: "yy" }])).toBe(
      true,
    );
    expect(judged([{ candidate: "c1", field: "card-expiry", part: "month", format: "m" }])).toBe(
      true,
    );
    // An expiry date always has a format; nothing else has one.
    expect(judged([{ candidate: "c1", field: "card-expiry" }])).toBe(false);
    expect(judged([{ candidate: "c1", field: "card-number", format: "mm/yy" }])).toBe(false);
    expect(judged([{ candidate: "c1", field: "card-code", format: "yyyy" }])).toBe(false);
    // A part's format is its own, and a whole date's is the date's.
    expect(judged([{ candidate: "c1", field: "card-expiry", part: "year", format: "mm" }])).toBe(
      false,
    );
    expect(judged([{ candidate: "c1", field: "card-expiry", part: "month", format: "mmyy" }])).toBe(
      false,
    );
    expect(judged([{ candidate: "c1", field: "card-expiry", format: "yy" }])).toBe(false);
    expect(judged([{ candidate: "c1", field: "card-expiry", part: "day", format: "dd" }])).toBe(
      false,
    );
    // Only a card number has digit groups, with no format; only an expiry date months.
    expect(judged([{ candidate: "c1", field: "card-number", part: 1 }])).toBe(true);
    expect(judged([{ candidate: "c1", field: "card-number", part: 1, format: "yy" }])).toBe(false);
    // A holder name's half and script are its own (amendment of 2026-12-27).
    for (const name of [
      { part: "family", format: "kana" },
      { part: "given" },
      { format: "half-kana" },
    ])
      expect(judged([{ candidate: "c1", field: "card-name", ...name }])).toBe(true);
    for (const other of [
      { field: "card-name", part: "month" },
      { field: "card-name", part: 1 },
      { field: "card-name", format: "mm" },
      { field: "card-code", format: "kana" },
      { field: "card-number", part: "family" },
      { field: "card-expiry", part: "given", format: "mm" },
      { field: "card-expiry", format: "kana" },
    ])
      expect(judged([{ candidate: "c1", ...other }])).toBe(false);
    expect(judged([{ candidate: "c1", field: "card-code", part: 1 }])).toBe(false);
    expect(judged([{ candidate: "c1", field: "card-number", part: "month", format: "mm" }])).toBe(
      false,
    );
  });

  it("fits only the request's own inputs and frames, and frames only for a top document", () => {
    const named = { details: [{ candidate: "c1", field: "card-name" as const }] };
    const framed = {
      details: [],
      frames: [{ frame: "frame:1", role: "payment-provider" as const }],
    };
    expect(cardFormResultFits(request, named)).toBe(true);
    expect(cardFormResultFits(request, framed)).toBe(true);
    expect(cardFormResultFits(request, { ...named, ...framed, details: named.details })).toBe(true);
    expect(
      cardFormResultFits(request, { details: [{ candidate: "c9", field: "card-name" }] }),
    ).toBe(false);
    expect(
      cardFormResultFits(request, {
        details: [
          { candidate: "c1", field: "card-name" },
          { candidate: "c1", field: "card-number" },
        ],
      }),
    ).toBe(false);
    expect(
      cardFormResultFits(request, { details: [], frames: [{ frame: "frame:2", role: "unclear" }] }),
    ).toBe(false);
    expect(
      cardFormResultFits(request, {
        details: [],
        frames: [
          { frame: "frame:1", role: "unclear" },
          { frame: "frame:1", role: "unrelated" },
        ],
      }),
    ).toBe(false);
    const { frames: _frames, ...withoutFrames } = request;
    const inFrame = { ...withoutFrames, document: "frame" as const };
    expect(cardFormResultFits(inFrame, named)).toBe(true);
    expect(cardFormResultFits(inFrame, framed)).toBe(false);
  });

  it("fits a frame named the page's own only when it is of the page's site", () => {
    const own = { ...frame, id: "frame:2", origin: "https://pay.shop.example.test" };
    const page = { ...request, frames: [frame, own] };
    const named = (id: string) => ({
      details: [],
      frames: [{ frame: id, role: "same-site" as const }],
    });
    expect(cardFormResultFits(page, named("frame:2"))).toBe(true);
    expect(cardFormResultFits(page, named("frame:1"))).toBe(false);
    expect(
      cardFormResultFits(page, { details: [], frames: [{ frame: "frame:1", role: "unclear" }] }),
    ).toBe(true);
  });

  it("calls a frame of another site never the page's own", () => {
    const page = "https://shop.example.test";
    expect(cardFrameRoleFits(page, { origin: "https://pay.shop.example.test" }, "same-site")).toBe(
      true,
    );
    expect(cardFrameRoleFits(page, { origin: "https://js.payments.example" }, "same-site")).toBe(
      false,
    );
    for (const role of ["payment-provider", "unrelated", "unclear"] as const)
      expect(cardFrameRoleFits(page, { origin: "https://js.payments.example" }, role)).toBe(true);
    // Each name under a private suffix is its own site.
    expect(
      cardFrameRoleFits(
        "https://shop.github.io",
        { origin: "https://payments.github.io" },
        "same-site",
      ),
    ).toBe(false);
    // A frame without an origin, as `about:blank`, is judged from the top page only.
    expect(cardFrameRoleFits(page, {}, "same-site")).toBe(true);
    // A host with no registrable domain is its own site only at the page's own origin.
    for (const origin of ["http://127.0.0.1:8080", "http://localhost:3000", "https://[::1]"]) {
      expect(cardFrameRoleFits(origin, { origin }, "same-site")).toBe(true);
      expect(
        cardFrameRoleFits(origin, { origin: "https://js.payments.example" }, "same-site"),
      ).toBe(false);
    }
    expect(
      cardFrameRoleFits("http://127.0.0.1:8080", { origin: "http://127.0.0.2:8080" }, "same-site"),
    ).toBe(false);
  });
});

describe("a card's holder name and brand outside a payment form", () => {
  it("are in no sign-in recipe's detail handler", () => {
    const handler = (detail: string) => ({
      kind: "detail",
      path: "/verify",
      fields: [{ detail, target: { by: "id", value: "answer" } }],
      target: { by: "id", value: "next" },
    });
    expect(v.is(loginHandlerSchema, handler("member-id"))).toBe(true);
    for (const detail of ["card-name", "card-brand", "account-last-4"]) {
      expect(v.is(loginHandlerSchema, handler(detail))).toBe(false);
      expect(v.is(detailFieldSchema, { detail, target: { by: "id", value: "n" } })).toBe(false);
    }
  });

  it("are in no synced detail link", () => {
    const link = {
      origin: "https://shop.example.test",
      provider: "bitwarden",
      server: "cloud-us",
      userId: "synthetic-user",
      itemId: "login",
      detail: "card-number",
      source: { itemId: "card", field: "card.number" },
    };
    const settings = (detail: string) => ({
      ...createDefaultSettings(),
      detailLinks: [{ ...link, detail }],
    });
    expect(v.is(detailLinkSchema, link)).toBe(true);
    expect(v.is(localSettingsSchema, settings("card-number"))).toBe(true);
    for (const detail of ["card-name", "card-brand", "account-last-4"]) {
      expect(v.is(detailLinkSchema, { ...link, detail })).toBe(false);
      expect(v.is(localSettingsSchema, settings(detail))).toBe(false);
    }
  });
});

describe("a card brand's radio group (ADR 0035 amendment of 2026-12-11)", () => {
  const brands: ObservedCandidate = {
    id: "c2",
    role: "radio-group",
    label: "Card Type",
    target: { by: "name", value: "cardType" },
    group: "pay",
  };
  const withBrands = {
    ...request,
    observation: { ...request.observation, candidates: [input("c1", "text"), brands] },
  };

  it("is described on a payment page only, by its radio buttons' name alone", () => {
    expect(v.is(cardFormRequestSchema, withBrands)).toBe(true);
    // A login page's description never holds one: no step or handler sets it.
    expect(v.is(loginObservationSchema, withBrands.observation)).toBe(false);
    const described = (candidate: ObservedCandidate) =>
      v.is(cardFormRequestSchema, {
        ...withBrands,
        observation: { ...withBrands.observation, candidates: [candidate] },
      });
    expect(described(brands)).toBe(true);
    expect(described({ ...brands, target: { by: "id", value: "cardType" } })).toBe(false);
    expect(
      described({
        ...brands,
        target: { by: "name", value: "cardType", within: [{ by: "id", value: "host" }] },
      }),
    ).toBe(false);
    expect(described({ ...brands, autocomplete: "cc-type" })).toBe(false);
    expect(described({ ...brands, maxLength: 4 })).toBe(false);
    // The candidate's own rule refuses what a text input's description holds.
    expect(v.is(observedCandidateSchema, brands)).toBe(true);
    for (const extra of [
      { autocomplete: "cc-type" },
      { placeholder: "Choose" },
      { maxLength: 4 },
      { minLength: 1 },
      { split: { group: "brand", part: 1, of: 2 } },
    ] as const)
      expect(v.is(observedCandidateSchema, { ...brands, ...extra }), JSON.stringify(extra)).toBe(
        false,
      );
  });
});

describe("a card's holder name and brand inputs", () => {
  const button = input("b", "button");
  it("go only where a payment form's card judgement names them", () => {
    expect(detailFieldRefusal({ detail: "card-name" }, input("n", "text"))).toBeUndefined();
    expect(detailFieldRefusal({ detail: "card-name" }, input("n", "tel"))).toBe("not-input");
    expect(detailFieldRefusal({ detail: "card-brand" }, input("s", "select"))).toBeUndefined();
    expect(detailFieldRefusal({ detail: "card-brand" }, input("t", "text"))).toBe("not-input");
    // A card brand's radio buttons, as "Card Type" with Visa, Mastercard and JCB.
    const brands: ObservedCandidate = {
      id: "r",
      role: "radio-group",
      target: { by: "name", value: "cardType" },
    };
    expect(detailFieldRefusal({ detail: "card-brand" }, brands)).toBeUndefined();
    for (const detail of ["card-number", "card-expiry", "card-code", "card-name"] as const)
      expect(detailFieldRefusal({ detail }, brands)).toBe("not-input");
    expect(detailFieldRefusal({ detail: "card-expiry", part: "month" }, brands)).toBe("not-input");
    // No sign-in page's detail handler takes them.
    expect(detailInputRefusal({ detail: "card-name" }, input("n", "text"), button)).toBe(
      "not-input",
    );
    expect(detailInputRefusal({ detail: "card-brand" }, input("s", "select"), button)).toBe(
      "not-input",
    );
  });
});

describe("whether a payment page's documents make one card form", () => {
  const top = (...fields: CardDetail[]): JudgedCardDocument => ({
    document: "top",
    details: fields.map((field) => ({ field })),
  });
  const inFrame = (
    role: CardFrameRole | undefined,
    ...fields: CardDetail[]
  ): JudgedCardDocument => ({
    document: "frame",
    role,
    details: fields.map((field) => ({ field })),
  });

  it("fills only a frame of the page's own site or its payment service", () => {
    expect(cardFrameFillable("same-site")).toBe(true);
    expect(cardFrameFillable("payment-provider")).toBe(true);
    expect(cardFrameFillable("unrelated")).toBe(false);
    expect(cardFrameFillable("unclear")).toBe(false);
    expect(cardFrameFillable(undefined)).toBe(false);
  });

  it("joins a card split over the top page and its payment service's frames", () => {
    // Stripe Elements: the number, expiry date and code each in its own frame.
    expect(
      cardFormComplete([
        top("card-name"),
        inFrame("payment-provider", "card-number"),
        inFrame("payment-provider", "card-expiry"),
        inFrame("payment-provider", "card-code"),
      ]),
    ).toBe(true);
    expect(cardFormComplete([top("card-number", "card-code")])).toBe(true);
    expect(cardFormComplete([top(), inFrame("same-site", "card-number", "card-expiry")])).toBe(
      true,
    );
    // A split value is one detail of its document.
    expect(
      cardFormComplete([
        {
          document: "top",
          details: [
            { field: "card-number", part: 1 },
            { field: "card-number", part: 2 },
            { field: "card-expiry", part: "month", format: "mm" },
            { field: "card-expiry", part: "year", format: "yyyy" },
          ],
        },
      ]),
    ).toBe(true);
  });

  it("needs a number with an expiry date or code", () => {
    expect(cardFormComplete([])).toBe(false);
    expect(cardFormComplete([top("card-number", "card-name")])).toBe(false);
    expect(cardFormComplete([top(), inFrame("payment-provider", "card-expiry", "card-code")])).toBe(
      false,
    );
  });

  it("counts nothing of a frame that is not filled", () => {
    for (const role of ["unrelated", "unclear", undefined] as const)
      expect(
        cardFormComplete([inFrame("payment-provider", "card-number"), inFrame(role, "card-code")]),
      ).toBe(false);
  });

  it("refuses a detail named in two documents, which are two forms", () => {
    expect(
      cardFormComplete([
        top("card-number", "card-code"),
        inFrame("payment-provider", "card-number", "card-code"),
      ]),
    ).toBe(false);
    expect(
      cardFormComplete([
        inFrame("payment-provider", "card-number"),
        inFrame("payment-provider", "card-expiry"),
        inFrame("payment-provider", "card-expiry"),
      ]),
    ).toBe(false);
    // An unrelated frame's own card inputs do not make the page's two forms.
    expect(
      cardFormComplete([top("card-number", "card-code"), inFrame("unrelated", "card-number")]),
    ).toBe(true);
  });

  const month = { field: "card-expiry", part: "month", format: "mm" } as const;
  const year = { field: "card-expiry", part: "year", format: "yyyy" } as const;
  const parts = (...details: JudgedCardDocument["details"]): JudgedCardDocument => ({
    document: "frame",
    role: "same-site",
    details,
  });

  it("joins an expiry date's month and year in frames of their own", () => {
    // Rakuten's card form: the number, the month select and the year select each in a
    // frame of the page's site, the holder name in the top page.
    expect(
      cardFormComplete([
        top("card-name"),
        inFrame("same-site", "card-number"),
        parts(month),
        parts(year),
      ]),
    ).toBe(true);
    // A month alone names no expiry date, and the number alone makes no card.
    expect(
      cardFormComplete([top("card-name"), inFrame("same-site", "card-number"), parts(month)]),
    ).toBe(false);
    expect(cardFormComplete([inFrame("same-site", "card-number", "card-code"), parts(month)])).toBe(
      true,
    );
  });

  it("refuses an expiry date's part in two documents, or a date named whole and in parts", () => {
    const number = inFrame("same-site", "card-number");
    expect(cardFormComplete([number, parts(month), parts(month)])).toBe(false);
    expect(cardFormComplete([number, parts(month), parts(month), parts(year)])).toBe(false);
    expect(cardFormComplete([number, parts(month, year), parts(year)])).toBe(false);
    expect(cardFormComplete([number, parts(month), inFrame("same-site", "card-expiry")])).toBe(
      false,
    );
    // A number's digit groups are never shared out over documents.
    expect(
      cardFormComplete([
        parts({ field: "card-number", part: 1 }),
        parts({ field: "card-number", part: 2 }),
        parts(month, year),
      ]),
    ).toBe(false);
  });
});

describe("a card verification form (ADR 0035 amendment of 2026-12-25)", () => {
  type Named = JudgedCardDocument["details"][number];
  const top = (...details: Named[]): JudgedCardDocument => ({ document: "top", details });
  const inFrame = (role: CardFrameRole | undefined, ...details: Named[]): JudgedCardDocument => ({
    document: "frame",
    role,
    details,
  });
  const whole: Named = { field: "card-expiry", format: "mm/yy" };
  const month: Named = { field: "card-expiry", part: "month", format: "mm" };
  const year: Named = { field: "card-expiry", part: "year", format: "yy" };
  const code: Named = { field: "card-code" };

  it("is one whole expiry date and one security code of the top page", () => {
    expect(cardVerificationForm([top(whole, code)])).toBe(true);
    expect(cardVerificationForm([top(code, whole)])).toBe(true);
    expect(cardVerificationForm([top(month, year, code)])).toBe(true);
    // It is no complete payment form, and a payment form is no verification.
    expect(cardFormComplete([top(whole, code)])).toBe(false);
  });

  it("is none without both, or with a part missing or named twice", () => {
    // A shop's step that asks for a saved card's code alone never qualifies.
    expect(cardVerificationForm([top(code)])).toBe(false);
    expect(cardVerificationForm([top(whole)])).toBe(false);
    expect(cardVerificationForm([top(month, code)])).toBe(false);
    expect(cardVerificationForm([top(month, month, code)])).toBe(false);
    expect(cardVerificationForm([top(month, year, year, code)])).toBe(false);
    expect(cardVerificationForm([top(whole, whole, code)])).toBe(false);
    expect(cardVerificationForm([top(whole, code, code)])).toBe(false);
    expect(cardVerificationForm([top()])).toBe(false);
    expect(cardVerificationForm([])).toBe(false);
  });

  it("is none when any other card detail is asked for", () => {
    const others: Named[] = [
      { field: "card-number" },
      { field: "card-number", part: 1 },
      { field: "card-name" },
      { field: "card-brand" },
    ];
    for (const other of others)
      expect(cardVerificationForm([top(whole, code, other)]), other.field).toBe(false);
  });

  it("may ask once for the paying bank account's last four digits", () => {
    const account: Named = { field: "account-last-4" };
    expect(cardVerificationForm([top(whole, code, account)])).toBe(true);
    expect(cardVerificationForm([top(account, month, year, code)])).toBe(true);
    expect(cardVerificationForm([top(whole, code, account, account)])).toBe(false);
    // They stand for neither the expiry date nor the code.
    expect(cardVerificationForm([top(whole, account)])).toBe(false);
    expect(cardVerificationForm([top(code, account)])).toBe(false);
    expect(cardVerificationForm([top(account)])).toBe(false);
    // Nor do they make a payment form whole, or keep one from being so.
    expect(cardFormComplete([top(whole, code, account)])).toBe(false);
    expect(cardFormComplete([top({ field: "card-number" }, account)])).toBe(false);
  });

  it("is none beside a payment service's or an unclear frame, or a frame's own card input", () => {
    expect(cardVerificationForm([top(whole, code), inFrame("payment-provider")])).toBe(false);
    expect(cardVerificationForm([top(whole, code), inFrame("unclear")])).toBe(false);
    expect(cardVerificationForm([top(whole, code), inFrame("same-site", code)])).toBe(false);
    expect(cardVerificationForm([top(whole), inFrame("same-site", code)])).toBe(false);
    expect(cardVerificationForm([inFrame("same-site", whole, code)])).toBe(false);
    expect(
      cardVerificationForm([top(whole, code), inFrame("unrelated"), inFrame("same-site")]),
    ).toBe(true);
  });
});

describe("the paying bank account's last four digits (ADR 0035 amendment of 2026-12-25)", () => {
  const purposes = ["verification", "payment", "unclear"] as const;
  const cardDetails = [
    "card-number",
    "card-expiry",
    "card-code",
    "card-name",
    "card-brand",
  ] as const satisfies readonly CardDetail[];
  /** Every set of a card's own details, the empty one first. */
  const sets = Array.from({ length: 2 ** cardDetails.length }, (_entry, bits) =>
    cardDetails.filter((_field, index) => bits & (2 ** index)),
  );

  it("are asked for only beside a checked card's expiry date or code, and nothing else", () => {
    for (const purpose of purposes)
      for (const fields of sets) {
        const asked =
          purpose === "verification" &&
          ["card-expiry", "card-code", "card-expiry card-code"].includes(fields.join(" "));
        const details = [...fields, "account-last-4" as const].map((field, index) => ({
          candidate: `c${index + 1}`,
          field,
          ...(field === "card-expiry" ? { format: "mm/yy" } : {}),
        }));
        const name = `${purpose}: ${fields.join(" ")}`;
        expect(accountDigitsAsked(purpose, details), name).toBe(asked);
        const result = { version: 1, status: "judged", purpose, details };
        expect(v.is(cardFormResultSchema, result), name).toBe(asked);
        // Without them, the answer's shape is as it was.
        const others = { ...result, details: details.slice(0, -1) };
        expect(v.is(cardFormResultSchema, others), name).toBe(fields.length > 0);
      }
  });

  it("go into one plain input that takes four characters", () => {
    const refusal = (field: ObservedCandidate, extra: { part?: number } = {}) =>
      detailFieldRefusal({ detail: "account-last-4", ...extra }, field);
    for (const role of ["text", "tel", "number"] as const) {
      expect(refusal(input("a", role)), role).toBeUndefined();
      expect(refusal({ ...input("a", role), maxLength: 4 }), role).toBeUndefined();
      for (const maxLength of [1, 3, 5, 8])
        expect(refusal({ ...input("a", role), maxLength }), role).toBe("not-input");
      expect(refusal({ ...input("a", role), maxLength: 4 }, { part: 1 }), role).toBeDefined();
    }
    for (const role of ["password", "email", "select", "button", "radio-group"] as const)
      expect(refusal(input("a", role)), role).toBe("not-input");
    // No sign-in page's detail handler takes them.
    expect(
      detailInputRefusal({ detail: "account-last-4" }, input("a", "text"), input("b", "button")),
    ).toBe("not-input");
  });
});

describe("the role a nested frame is filled by (ADR 0035 amendment of 2026-12-11)", () => {
  const page = "https://cloud.shop.example";
  const fillable = (roles: Map<string, CardFrameRole | undefined>) =>
    [...roles].filter(([, role]) => cardFrameFillable(role)).map(([id]) => id);

  it("fills a frame of the page's site inside a frame of the page's origin, whatever the judgement", () => {
    // As Oracle Cloud: `shop.oracle.com`'s card frame inside a frame of `cloud.oracle.com`.
    const frames = [
      { id: "frame:1", origin: page },
      { id: "frame:2", origin: "https://pay.shop.example", parent: "frame:1" },
    ];
    for (const judged of [[], [{ frame: "frame:2", role: "unclear" as const }]]) {
      const roles = cardFrameFillRoles(page, frames, judged);
      expect(roles).toEqual(
        new Map([
          ["frame:1", "same-site"],
          ["frame:2", "same-site"],
        ]),
      );
    }
    // A frame at the page's own origin on a host with no registrable domain.
    expect(
      cardFrameFillRoles("http://localhost:8080", [
        { id: "frame:1", origin: "http://localhost:8080" },
      ]),
    ).toEqual(new Map([["frame:1", "same-site"]]));
  });

  it("fills a payment service's frame the judgement named, directly in the page or inside its own site's frame", () => {
    // As Stripe Elements: the number's frame right in the top page.
    const stripe = { id: "frame:1", origin: "https://js.payments.example" };
    expect(
      fillable(
        cardFrameFillRoles(page, [stripe], [{ frame: "frame:1", role: "payment-provider" }]),
      ),
    ).toEqual(["frame:1"]);
    // The same frame inside a frame of the page's origin, which the top page described.
    const nested = [
      { id: "frame:1", origin: page },
      { ...stripe, id: "frame:2", parent: "frame:1" },
    ];
    expect(
      cardFrameFillRoles(page, nested, [{ frame: "frame:2", role: "payment-provider" }]),
    ).toEqual(
      new Map([
        ["frame:1", "same-site"],
        ["frame:2", "payment-provider"],
      ]),
    );
    for (const role of ["unrelated", "unclear", undefined] as const)
      expect(
        fillable(cardFrameFillRoles(page, nested, role ? [{ frame: "frame:2", role }] : [])),
      ).toEqual(["frame:1"]);
  });

  it("judges a payment service's frame inside an advertisement by the advertisement", () => {
    const frames = [
      { id: "frame:1", origin: "https://ads.example" },
      { id: "frame:2", origin: "https://js.payments.example", parent: "frame:1" },
      { id: "frame:3", origin: page, parent: "frame:2" },
    ];
    for (const role of ["unrelated", "unclear"] as const) {
      const roles = cardFrameFillRoles(page, frames, [
        { frame: "frame:1", role },
        { frame: "frame:2", role: "payment-provider" },
      ]);
      expect(roles).toEqual(
        new Map([
          ["frame:1", role],
          ["frame:2", role],
          ["frame:3", role],
        ]),
      );
      expect(fillable(roles)).toEqual([]);
    }
    expect(
      fillable(cardFrameFillRoles(page, frames, [{ frame: "frame:2", role: "payment-provider" }])),
    ).toEqual([]);
    // A payment service's frame around another payment service's decides for both.
    expect(
      fillable(cardFrameFillRoles(page, frames, [{ frame: "frame:1", role: "payment-provider" }])),
    ).toEqual(["frame:1", "frame:2", "frame:3"]);
  });

  it("fills no frame without an origin, nor anything inside it, whatever the judgement", () => {
    // A sandboxed frame's opaque origin, or one that is no HTTP(S) origin, inside a frame of
    // the page's origin or right in the page, with a payment service's frame inside it.
    for (const origin of [undefined, "null", "ftp://files.example", "data:text/html,"]) {
      const frames = [
        { id: "frame:1", origin: page },
        { id: "frame:2", ...(origin === undefined ? {} : { origin }), parent: "frame:1" },
        { id: "frame:3", origin: "https://js.payments.example", parent: "frame:2" },
        { id: "frame:4", ...(origin === undefined ? {} : { origin }) },
      ];
      for (const role of cardFrameRoleSchema.options) {
        const judged = ["frame:2", "frame:3", "frame:4"].map((id) => ({ frame: id, role }));
        expect(cardFrameFillRoles(page, frames, judged), `${origin} ${role}`).toEqual(
          new Map([
            ["frame:1", "same-site"],
            ["frame:2", undefined],
            ["frame:3", undefined],
            ["frame:4", undefined],
          ]),
        );
      }
    }
  });

  it("calls an http frame of the page's registrable domain on an https page no frame of the page's site", () => {
    const http = { id: "frame:1", origin: "http://pay.shop.example" };
    expect(cardFrameFillRoles(page, [http], [{ frame: "frame:1", role: "same-site" }])).toEqual(
      new Map([["frame:1", undefined]]),
    );
    expect(cardFrameFillRoles(page, [http])).toEqual(new Map([["frame:1", undefined]]));
    // An `https:` frame of the same site is the page's own.
    expect(
      cardFrameFillRoles(page, [{ id: "frame:1", origin: "https://pay.shop.example" }]),
    ).toEqual(new Map([["frame:1", "same-site"]]));
    // On an `http:` page, a frame of its site on `https:`, a stricter scheme, is the page's
    // own too, as one on `http:` is; a frame of another site still is not.
    expect(
      cardFrameFillRoles("http://shop.example", [
        { id: "frame:1", origin: "https://pay.shop.example" },
        { id: "frame:2", origin: "http://pay.shop.example" },
        { id: "frame:3", origin: "https://pay.other.example" },
      ]),
    ).toEqual(
      new Map([
        ["frame:1", "same-site"],
        ["frame:2", "same-site"],
        ["frame:3", undefined],
      ]),
    );
  });

  it("fills no frame whose chain breaks", () => {
    expect(
      cardFrameFillRoles(page, [
        { id: "frame:2", origin: page, parent: "frame:9" },
        { id: "frame:3", origin: page, parent: "frame:4" },
        { id: "frame:4", origin: page, parent: "frame:3" },
      ]),
    ).toEqual(
      new Map([
        ["frame:2", undefined],
        ["frame:3", undefined],
        ["frame:4", undefined],
      ]),
    );
  });

  it("makes a card of a nested payment frame only when its outermost frame of another site is filled", () => {
    const frames = [
      { id: "frame:1", origin: "https://ads.example" },
      { id: "frame:2", origin: "https://js.payments.example", parent: "frame:1" },
    ];
    const roles = cardFrameFillRoles(page, frames, [
      { frame: "frame:1", role: "unrelated" },
      { frame: "frame:2", role: "payment-provider" },
    ]);
    expect(
      cardFormComplete([
        { document: "top", details: [] },
        {
          document: "frame",
          role: roles.get("frame:2"),
          details: [{ field: "card-number" }, { field: "card-code" }],
        },
      ]),
    ).toBe(false);
  });
});
