import { describe, expect, it } from "vitest";
import { completionInstructions, createCompletionJudge } from "./completion";
import { textModel, textResult } from "./testing/fake-models";

const judge = (result: Record<string, unknown>, observation: unknown) =>
  createCompletionJudge({
    model: textModel(async () => textResult(JSON.stringify({ result }))),
    limits: { timeoutMs: 1_000, maxInputBytes: 16_384 },
    maxOutputTokens: 512,
  })({ observation, loginPaths: ["/"] });

describe("a passkey button that the judgement leaves out (ADR 0027, #2707)", () => {
  // A synthetic page after the identifier, built like the real one: links to other services, a
  // mailed code, a passkey and a list of languages.
  const ways = {
    version: 1,
    origin: "https://jobs.example",
    path: "/",
    language: "en",
    complete: true,
    title: "Identity - University",
    headings: ["Hi, [email]!"],
    candidates: [
      { id: "other", role: "link", target: { by: "text", value: "Login with Google" } },
      {
        id: "mail",
        role: "button",
        target: { by: "text", value: "Login with emailed one-time code" },
      },
      {
        id: "key",
        role: "button",
        target: { by: "id", value: "PasskeyLogin" },
        label: "Login with Passkey",
      },
      {
        id: "language",
        role: "select",
        target: { by: "id", value: "cultureSelect" },
        label: "Language:",
      },
    ],
  };
  const answered = async (
    result: Record<string, unknown>,
    candidates: readonly unknown[] = ways.candidates,
  ) => {
    const outcome = await judge({ decision: "challenge", ...result }, { ...ways, candidates });
    return outcome.status === "ok" ? outcome.value : outcome;
  };
  const passkey = { by: "id", value: "PasskeyLogin" };
  // As the service's model answered on 2027-01-02.
  const mailAlone = {
    emailCodeButton: "mail",
    codeDestination: { button: "mail", channel: "email" },
  };

  it("takes the only button that signs in with one", async () => {
    expect(await answered(mailAlone)).toEqual({ decision: "challenge", passkey });
  });
  it("takes none where the answer names no other way", async () => {
    expect(await answered({})).toEqual({ decision: "challenge" });
  });
  it("takes none of several, and keeps the one that is named", async () => {
    const second = {
      id: "key-2",
      role: "button",
      target: { by: "text", value: "Use security key" },
    };
    const candidates = [...ways.candidates, second];
    expect(await answered(mailAlone, candidates)).toEqual({ decision: "challenge" });
    expect(await answered({ passkeyButton: "key-2" }, candidates)).toEqual({
      decision: "challenge",
      passkey: second.target,
    });
  });
  it.each(["password", "text"])("takes none beside a %s input", async (role) => {
    const field = { id: "field", role, target: { by: "id", value: "field" } };
    expect(await answered(mailAlone, [...ways.candidates, field])).toEqual({
      decision: "challenge",
    });
  });
  it("takes none on a page that waits for a mailed link", async () => {
    expect(await answered({ ...mailAlone, link: true })).not.toHaveProperty("passkey");
  });
  it("takes none where the page is judged as something else", async () => {
    expect(await judge({ decision: "rejected" }, ways)).toMatchObject({
      value: { decision: "rejected" },
    });
  });
  it("tells the model to name it beside the other ways", () => {
    expect(completionInstructions).toMatch(
      /A page that offers several ways names the button of each of them, and passkeyButton always when it shows one/u,
    );
  });
});
