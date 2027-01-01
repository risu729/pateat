import { toJsonSchema } from "@valibot/to-json-schema";
import { describe, expect, it } from "vitest";
import {
  cardChoiceAnswerSchema,
  cardChoiceInstructions,
  cardChoicePromptVersion,
} from "./card-choice";
import { cardFormAnswerSchema, cardFormInstructions, cardFormPromptVersion } from "./card-form";
import {
  completionBesideInstructions,
  completionBesidePromptVersion,
  completionInstructions,
  completionPromptVersion,
  completionStopInstructions,
  completionStopPromptVersion,
  judgedPageSchema,
} from "./completion";
import {
  completionDirectInstructions,
  completionDirectPromptVersion,
  directPageSchema,
} from "./completion-direct";
import {
  accountListGenerationInstructions,
  accountListGenerationPromptVersion,
  entryGenerationInstructions,
  entryGenerationPromptVersion,
  generatedPlanSchema,
  generationInstructions,
  generationPromptVersion,
  listPlanSchema,
  passkeyListGenerationInstructions,
  passkeyListGenerationPromptVersion,
} from "./generation";
import { promptVersion, promptVersionOf } from "./outcome";

describe("prompt versions", () => {
  const schema = JSON.stringify(toJsonSchema(generatedPlanSchema));

  it("hashes the instructions and the response format into 12 hex digits", async () => {
    const version = await promptVersion(generationInstructions, schema);
    expect(version).toMatch(/^[0-9a-f]{12}$/u);
    expect(await generationPromptVersion()).toBe(version);
    expect(await completionPromptVersion()).toBe(
      await promptVersion(completionInstructions, JSON.stringify(toJsonSchema(judgedPageSchema))),
    );
    expect(await completionPromptVersion()).not.toBe(version);
    // A page at a login's stop before a password (ADR 0036) is judged under its own version.
    expect(await completionStopPromptVersion()).toBe(
      await promptVersion(
        completionStopInstructions,
        JSON.stringify(toJsonSchema(judgedPageSchema)),
      ),
    );
    expect(await completionStopPromptVersion()).not.toBe(await completionPromptVersion());
    // So is a page beside the sign-in form (ADR 0061).
    expect(await completionBesidePromptVersion()).toBe(
      await promptVersion(
        completionBesideInstructions,
        JSON.stringify(toJsonSchema(judgedPageSchema)),
      ),
    );
    expect(await completionBesidePromptVersion()).not.toBe(await completionPromptVersion());
    expect(await completionBesidePromptVersion()).not.toBe(await completionStopPromptVersion());
    // So is a code page that opened directly (ADR 0049), with a format of its own.
    const direct = await completionDirectPromptVersion();
    expect(direct).toBe(
      await promptVersion(
        completionDirectInstructions,
        JSON.stringify(toJsonSchema(directPageSchema)),
      ),
    );
    expect([
      await completionPromptVersion(),
      await completionStopPromptVersion(),
      await completionBesidePromptVersion(),
    ]).not.toContain(direct);
    // An entry request (ADR 0031) sends other instructions with the same response format.
    expect(await entryGenerationPromptVersion()).toBe(
      await promptVersion(entryGenerationInstructions, schema),
    );
    expect(await entryGenerationPromptVersion()).not.toBe(version);
    // A request for a list of accounts (ADR 0028) has both of its own.
    expect(await accountListGenerationPromptVersion()).toBe(
      await promptVersion(
        accountListGenerationInstructions,
        JSON.stringify(toJsonSchema(listPlanSchema)),
      ),
    );
    // One that shows a passkey button is asked about it too, in the shared format.
    expect(await passkeyListGenerationPromptVersion()).toBe(
      await promptVersion(passkeyListGenerationInstructions, schema),
    );
    expect([version, await accountListGenerationPromptVersion()]).not.toContain(
      await passkeyListGenerationPromptVersion(),
    );
    // A payment page's card judgement (ADR 0035 amendment of 2026-12-11) has its own.
    expect(await cardFormPromptVersion()).toBe(
      await promptVersion(cardFormInstructions, JSON.stringify(toJsonSchema(cardFormAnswerSchema))),
    );
    expect(await cardFormPromptVersion()).not.toBe(await completionPromptVersion());
    // So does the choice of a card by the items' names (second card amendment of 2026-12-25).
    expect(await cardChoicePromptVersion()).toBe(
      await promptVersion(
        cardChoiceInstructions,
        JSON.stringify(toJsonSchema(cardChoiceAnswerSchema)),
      ),
    );
    expect(await cardChoicePromptVersion()).not.toBe(await cardFormPromptVersion());
  });

  it("changes when the instruction text or the response format changes", async () => {
    const version = await promptVersion(generationInstructions, schema);
    expect(await promptVersion(`${generationInstructions} `, schema)).not.toBe(version);
    expect(
      await promptVersion(generationInstructions.replace("Pateat", "pateat"), schema),
    ).not.toBe(version);
    expect(await promptVersion(generationInstructions, schema.replace("64", "65"))).not.toBe(
      version,
    );
    // The newline keeps the two parts apart.
    expect(await promptVersion("ab", "c")).not.toBe(await promptVersion("a", "bc"));
  });

  it("computes a role's version once", async () => {
    const version = promptVersionOf("instructions", "{}");
    const first = version();
    expect(version()).toBe(first);
    expect(await first).toBe(await promptVersion("instructions", "{}"));
  });
});
