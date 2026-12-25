import type { LoginObservation } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import type { CardFormOutcome } from "../service/card-form";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { PAY, page, setup, SHOP, TAB } = await import("./card-forms-fixture");
const { MAX_SENDS_PER_DOCUMENT } = await import("./card-forms");

// ADR 0035 amendment of 2026-12-25: which judged pages show a card verification form, as
// the worker keeps it for the tab. Synthetic pages and judgements.

type Judged = Extract<CardFormOutcome, { outcome: "judged" }>;
const fields: Record<string, Judged["details"][number]["field"]> = {
  cardnumber: "card-number",
  exp: "card-expiry",
  cvc: "card-code",
  holder: "card-name",
};
/** Judges each input by its ID, and each frame as `role`. */
const judge =
  (purpose: Judged["purpose"], role: "payment-provider" | "unclear" | "unrelated" = "unrelated") =>
  (request: unknown): CardFormOutcome => {
    const { observation, frames } = request as {
      observation: LoginObservation;
      frames?: { id: string }[];
    };
    return {
      outcome: "judged",
      purpose,
      details: observation.candidates.flatMap((candidate) => {
        const field = "value" in candidate.target ? fields[candidate.target.value] : undefined;
        return field ? [{ candidate: candidate.id, field }] : [];
      }),
      ...(frames ? { frames: frames.map((frame) => ({ frame: frame.id, role })) } : {}),
    };
  };

describe("the tab's card state of a card verification form", () => {
  it.each(["verification", "payment", "unclear"] as const)(
    "keeps one the AI called %s, and tells once the look ended",
    async (purpose) => {
      const judged = vi.fn();
      const test = setup({ judge: judge(purpose), judged });
      test.page(page({ url: `${SHOP}/verify`, inputs: ["exp", "cvc"], frames: [] }));
      await test.hint();
      expect(await test.state()).toMatchObject({
        verifies: true,
        complete: false,
        documents: [{ judgement: { purpose } }],
      });
      expect(judged).toHaveBeenCalledWith(TAB);
    },
  );

  it.each([
    ["the code alone, as a shop's page of a saved card", ["cvc"]],
    ["the expiry date alone", ["exp"]],
    ["the name on the card too", ["holder", "exp", "cvc"]],
    ["a whole card", ["cardnumber", "exp", "cvc"]],
  ])("reads none in %s", async (_name, inputs) => {
    const test = setup({ judge: judge("verification") });
    test.page(page({ inputs, frames: [] }));
    await test.hint();
    expect(await test.state()).toMatchObject({ verifies: false });
  });

  it("ends once a card number's input is added, and costs one call for each page", async () => {
    const test = setup({ judge: judge("verification") });
    const shown = { url: `${SHOP}/verify`, frames: [] };
    test.page(page({ ...shown, inputs: ["exp", "cvc"] }));
    await test.hint();
    await test.hint();
    expect(await test.state()).toMatchObject({ verifies: true });
    expect(test.judge).toHaveBeenCalledTimes(1);
    test.page(page({ ...shown, inputs: ["cardnumber", "exp", "cvc"] }));
    await test.hint();
    expect(await test.state()).toMatchObject({ verifies: false });
    expect(test.judge).toHaveBeenCalledTimes(2);
  });

  it("reads no purpose of a page whose heading changed before the page is judged again", async () => {
    let purpose: Judged["purpose"] = "verification";
    const test = setup({ judge: (request) => judge(purpose)(request) });
    const shown = { url: `${SHOP}/verify`, inputs: ["exp", "cvc"], frames: [] };
    const purposes = async () =>
      (await test.state())?.documents.map(({ judgement }) =>
        judgement.outcome === "judged" ? judgement.purpose : judgement.outcome,
      );
    test.page(page({ ...shown, heading: "Confirm it is you" }));
    await test.hint();
    expect(await purposes()).toEqual(["verification"]);
    // The same document, path and inputs, as a single-page site's next step shows them.
    purpose = "payment";
    test.page(page({ ...shown, heading: "Review it" }));
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
    expect(await purposes()).toEqual(["payment"]);
    // Once the document had its calls, a purpose read of another page is not kept either.
    purpose = "verification";
    for (const heading of ["Confirm it is you", "Confirm your card", "Another step"]) {
      test.page(page({ ...shown, heading }));
      // oxlint-disable-next-line no-await-in-loop -- one heading after another
      await test.hint();
    }
    expect(test.judge).toHaveBeenCalledTimes(MAX_SENDS_PER_DOCUMENT);
    expect(await purposes()).toEqual(["unclear"]);
    expect(await test.state()).toMatchObject({ verifies: true });
  });

  it("tells once a look at a document ended, or its bound passed", async () => {
    const test = setup({ judge: judge("verification") });
    test.page(page({ url: `${SHOP}/verify`, inputs: ["exp", "cvc"], frames: [] }));
    const at = { tabId: TAB, frameId: 0, documentId: "top-1" };
    const bound = new AbortController();
    const settled = vi.fn();
    const first = test.forms.judged(at, bound.signal).then(settled);
    await test.settle();
    // No look ran yet: the next one is waited for.
    expect(settled).not.toHaveBeenCalled();
    await test.hint();
    await first;
    expect((await test.state())?.documents).toHaveLength(1);
    // A document that no look comes to is waited for up to the bound only.
    const none = test.forms.judged({ ...at, documentId: "other" }, bound.signal);
    bound.abort();
    await none;
    await test.forms.judged(at, new AbortController().signal);
  });

  it("reads none in the two values split between the page and its frame, or in a frame", async () => {
    for (const [top, inner] of [
      [["exp"], ["cvc"]],
      [["holder"], ["exp", "cvc"]],
    ] as const) {
      const test = setup({ judge: judge("verification", "payment-provider") });
      test.page(
        page({
          inputs: [...top],
          frames: [
            { frameId: 3, documentId: "pay-1", origin: PAY, name: "card", inputs: [...inner] },
          ],
        }),
      );
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await test.hint();
      // oxlint-disable-next-line no-await-in-loop
      expect(await test.state()).toMatchObject({ verifies: false });
    }
  });

  it.each(["payment-provider", "unclear"] as const)(
    "reads none beside a frame called %s",
    async (role) => {
      const test = setup({ judge: judge("verification", role) });
      test.page(
        page({
          inputs: ["exp", "cvc"],
          frames: [
            { frameId: 3, documentId: "pay-1", origin: PAY, name: "card", inputs: ["cardnumber"] },
          ],
        }),
      );
      await test.hint();
      expect(await test.state()).toMatchObject({ verifies: false });
    },
  );
});
