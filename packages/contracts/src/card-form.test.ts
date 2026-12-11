import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  cardFormComplete,
  cardFormRequestSchema,
  cardFormResultSchema,
  cardFrameFillable,
  type CardDetail,
  type CardFormRequest,
  type CardFrame,
  type CardFrameRole,
  type JudgedCardDocument,
} from "./card-form";
import {
  detailFieldRefusal,
  detailInputRefusal,
  loginObservationSchema,
  type ObservedCandidate,
} from "./observation";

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
    // Locators and the box are no text.
    expect(shown((copy) => (copy.observation.candidates[0]!.target.value = "cc-1"))).toBe(true);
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
});

describe("the card judgement's answer", () => {
  it("names inputs, frames or both, and never nothing", () => {
    const judged = (details: unknown[], frames?: unknown[]) =>
      v.is(cardFormResultSchema, {
        version: 1,
        status: "judged",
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

describe("a card's holder name and brand inputs", () => {
  const button = input("b", "button");
  it("go only where a payment form's card judgement names them", () => {
    expect(detailFieldRefusal({ detail: "card-name" }, input("n", "text"))).toBeUndefined();
    expect(detailFieldRefusal({ detail: "card-name" }, input("n", "tel"))).toBe("not-input");
    expect(detailFieldRefusal({ detail: "card-brand" }, input("s", "select"))).toBeUndefined();
    expect(detailFieldRefusal({ detail: "card-brand" }, input("t", "text"))).toBe("not-input");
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
          details: [{ field: "card-number" }, { field: "card-number" }, { field: "card-expiry" }],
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
});
