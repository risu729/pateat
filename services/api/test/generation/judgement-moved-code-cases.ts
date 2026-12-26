import type { ObservedCandidate } from "@pateat/contracts";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Device, PageJudgementContext } from "./context";

// The authenticator app's code on a page of another origin of the recipe's site (ADR 0022
// amendment of 2026-12-25), in the shape of Docker's (#2423): a plain text input whose label
// alone says what it takes. Synthetic pages only.
export function registerJudgementMovedCodeCases({
  element,
  observation,
  complete,
  twoPageRecipe,
  route,
  owner,
  rows,
  judgeReply,
  head,
  state,
}: Pick<
  PageJudgementContext,
  | "element"
  | "observation"
  | "complete"
  | "twoPageRecipe"
  | "route"
  | "owner"
  | "rows"
  | "judgeReply"
  | "head"
  | "state"
>) {
  describe("a code page of another origin", () => {
    const app = "https://app.example.test";
    const page = (candidates: ObservedCandidate[], origin = app) => ({
      ...observation("/auth/mfa", candidates, origin),
      headings: ["Two-Factor Authentication"],
    });
    const field = element("code", "text", "Authentication Code");
    const verify = element("verify", "button", "Verify");
    const mfa = page([field, verify, element("other", "button", "Try another way to sign in")]);
    const named = (source = "authenticator-app") =>
      judgeReply({ decision: "challenge", code: { field: "code", submit: "verify", source } });
    const movedCodes = [
      {
        origin: app,
        path: "/auth/mfa",
        field: { by: "id", value: "code" },
        target: { by: "id", value: "verify" },
      },
    ];
    const units = (device: Device) =>
      rows(
        "SELECT unit, origin, revision FROM recipe_unit_sources WHERE owner_id = ? AND origin = 'judged'",
        device.ownerId,
      );

    it.each(["authenticator-app", "unknown"])(
      "keeps the input and button it names with the page's origin (source %s)",
      async (source) => {
        const device = await owner();
        const change = await twoPageRecipe(device);
        state.replies.push(named(source));
        const { body } = await complete(device, change.recipeId, 2, mfa);
        expect(body).toMatchObject({
          status: "challenge",
          change: { revision: 3, recipe: { steps: route(change.recipe).steps, movedCodes } },
        });
        // Not among the handlers, which run on the recipe's own origin.
        expect((body as { change: { recipe: object } }).change.recipe).not.toHaveProperty(
          "handlers",
        );
        expect(await units(device)).toEqual([
          { unit: "moved-code:0", origin: "judged", revision: 3 },
        ]);
      },
    );

    it("names a page that changed anew at its place, in the next revision", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(named());
      await complete(device, change.recipeId, 2, mfa);
      // The site names its input anew; a login of the kept revision finds the old one gone.
      state.replies.push(
        judgeReply({
          decision: "challenge",
          code: { field: "otp", submit: "verify", source: "authenticator-app" },
        }),
      );
      const { body } = await complete(
        device,
        change.recipeId,
        3,
        page([element("otp", "text", "Authentication Code"), verify]),
      );
      expect(body).toMatchObject({
        status: "challenge",
        change: {
          revision: 4,
          recipe: { movedCodes: [{ ...movedCodes[0], field: { by: "id", value: "otp" } }] },
        },
      });
      expect(await units(device)).toEqual([
        { unit: "moved-code:0", origin: "judged", revision: 4 },
      ]);
    });

    it("names the button of a page kept without one once it shows one", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(
        judgeReply({
          decision: "challenge",
          code: { field: "code", source: "authenticator-app" },
        }),
      );
      const { target: _target, ...buttonless } = movedCodes[0]!;
      expect((await complete(device, change.recipeId, 2, page([field]))).body).toMatchObject({
        change: { revision: 3, recipe: { movedCodes: [buttonless] } },
      });
      state.replies.push(named());
      expect((await complete(device, change.recipeId, 3, mfa)).body).toMatchObject({
        change: { revision: 4, recipe: { movedCodes } },
      });
    });

    it("keeps the page as it is while it shows what the recipe names", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(named());
      await complete(device, change.recipeId, 2, mfa);
      state.replies.push(named());
      expect((await complete(device, change.recipeId, 3, mfa)).body).toEqual({
        version: 1,
        status: "challenge",
      });
      expect(await head(device, change.recipeId)).toBe(3);
    });

    it.each(["sms", "email"])("keeps nothing for a code sent by %s", async (source) => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(named(source));
      expect((await complete(device, change.recipeId, 2, mfa)).body).toEqual({
        version: 1,
        status: "challenge",
      });
      expect(await head(device, change.recipeId)).toBe(2);
    });

    it("keeps nothing for a page of another site", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(named());
      expect(
        (
          await complete(
            device,
            change.recipeId,
            2,
            page([field, verify], "https://app.elsewhere.test"),
          )
        ).body,
      ).toEqual({ version: 1, status: "challenge" });
      expect(await head(device, change.recipeId)).toBe(2);
    });

    it("judges the page once more where a judge before such pages answered challenge", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply({ decision: "challenge" }));
      expect((await complete(device, change.recipeId, 2, mfa)).body).toEqual({
        version: 1,
        status: "challenge",
      });
      // As kept before: under the usual judge's version, which then held no such page.
      await env.DB.prepare(
        "UPDATE page_judgements SET prompt_version = replace(prompt_version, '-moved', '') WHERE owner_id = ?",
      )
        .bind(device.ownerId)
        .run();
      state.replies.push(named());
      expect((await complete(device, change.recipeId, 2, mfa)).body).toMatchObject({
        status: "challenge",
        change: { revision: 3, recipe: { movedCodes } },
      });
    });
  });
}
