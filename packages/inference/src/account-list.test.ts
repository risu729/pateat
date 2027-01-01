import { describe, expect, it } from "vitest";
import { createRecipeGenerator, listPasskeyInstruction } from "./generation";
import { textModel, textResult } from "./testing/fake-models";

const limits = { timeoutMs: 1_000, maxInputBytes: 16_384 };
function generatorReturning(text: string) {
  const model = textModel(async () => textResult(text));
  return { model, generate: createRecipeGenerator({ model, limits, maxOutputTokens: 512 }) };
}

describe("the passkey button of a list of accounts (ADR 0028, ADR 0079)", () => {
  const list = {
    version: 1,
    origin: "https://dash.example.test",
    path: "/login",
    language: "en",
    complete: true,
    candidates: [
      { id: "c1", role: "button", target: { by: "text", value: "Use another account" } },
      { id: "c2", role: "button", target: { by: "text", value: "Continue" } },
    ],
    accounts: ["[email]"],
  };
  const answer = (controls: Record<string, string>) =>
    JSON.stringify({ result: { decision: "account-list", ...controls } });

  it("asks for a passkey button only on a list that shows one (#2664)", async () => {
    const sent = async (button: object) => {
      const { model, generate } = generatorReturning(answer({ continue: "c2" }));
      const outcome = await generate({
        observation: { ...list, candidates: [...list.candidates, { id: "c4", ...button }] },
        slots: [],
      });
      expect(outcome).toMatchObject({ status: "ok", value: { continue: { candidate: "c2" } } });
      const { prompt, responseFormat } = model.doGenerateCalls[0]!;
      const system = prompt.find((message) => message.role === "system")!.content;
      const format = JSON.stringify(responseFormat);
      return {
        asked: system.includes(listPasskeyInstruction),
        // The form plan's own field stays in both formats.
        fields: format.split('"passkeyButton"').length - 1,
      };
    };
    const button = (value: string) => ({ role: "button", target: { by: "text", value } });
    expect(await sent(button("Sign in with a passkey"))).toEqual({ asked: true, fields: 2 });
    for (const other of [
      button("Other ways to sign in"),
      button("Add a passkey"),
      button("Use a passkey for [email]"),
      { role: "link", target: { by: "text", value: "About passkeys" } },
    ])
      // oxlint-disable-next-line no-await-in-loop
      expect(await sent(other)).toEqual({ asked: false, fields: 1 });
  });

  it("refuses a passkey button named on a list that shows none", async () => {
    const { generate } = generatorReturning(answer({ continue: "c2", passkeyButton: "c1" }));
    expect(await generate({ observation: list, slots: [] })).toMatchObject({
      status: "failed",
      error: "invalid-output",
    });
  });
});
