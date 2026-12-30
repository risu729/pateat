import { completionPromptVersion } from "@pateat/inference";
import { builtInLoginSlots } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import { judgedInputs, JUDGEMENTS_PER_RECIPE_DAY } from "@pateat/generation";
import { countedJudgements, spendJudgements } from "../judgement-count";
import type { PageJudgementContext, Device } from "./context";

export function registerJudgementQuotaHandlerCases({
  element,
  observation,
  emailPage,
  passwordPage,
  homePage,
  bigPage,
  route,
  plan,
  owner,
  post,
  generate,
  complete,
  rows,
  logRows,
  twoPageRecipe,
  judgeReply,
  webauthnPage,
  dayStart,
  judgements,
  seed,
  head,
  state,
}: Pick<
  PageJudgementContext,
  | "element"
  | "observation"
  | "emailPage"
  | "passwordPage"
  | "homePage"
  | "bigPage"
  | "route"
  | "plan"
  | "owner"
  | "post"
  | "generate"
  | "complete"
  | "rows"
  | "logRows"
  | "twoPageRecipe"
  | "judgeReply"
  | "webauthnPage"
  | "dayStart"
  | "judgements"
  | "seed"
  | "head"
  | "state"
>) {
  it("judges a path again once the judge changed", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    // An earlier judge judged the page `challenge` and kept no handler, as for a code split
    // into one-digit inputs before those were learned.
    await seed(device, change.recipeId, 2, "/login/webauthn", dayStart(), {
      verdict: "challenge",
    });
    const calls = state.sent.length;
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "key" }));
    expect((await complete(device, change.recipeId, 2, webauthnPage)).body).toMatchObject({
      status: "challenge",
      change: { revision: 3 },
    });
    expect(state.sent).toHaveLength(calls + 1);
    // The earlier row keeps its verdict beside the new one.
    expect(
      await rows(
        "SELECT prompt_version, verdict FROM page_judgements WHERE owner_id = ? AND path = ? ORDER BY prompt_version",
        device.ownerId,
        "/login/webauthn",
      ),
    ).toEqual([
      { prompt_version: "", verdict: "challenge" },
      { prompt_version: await completionPromptVersion(), verdict: "challenge" },
    ]);
    // The current judge's own verdict on the same inputs still stops a repeat.
    await seed(device, change.recipeId, 3, "/home", dayStart(), {
      promptVersion: await completionPromptVersion(),
      verdict: "challenge",
      inputs: await judgedInputs(homePage),
    });
    expect((await complete(device, change.recipeId, 3)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-challenge",
    });
    expect(state.sent).toHaveLength(calls + 1);
  });

  it("gives an oversized page back without a verdict row or a judgement of the day", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const calls = state.sent.length;
    const big = bigPage();
    const refused = { version: 1, status: "failed", error: "input-too-large" };
    expect(await complete(device, change.recipeId, 2, big)).toEqual({ status: 200, body: refused });
    expect(state.sent).toHaveLength(calls);
    // Nothing reached the model, so the page gives the judgement back (ADR 0027): its
    // resend is refused locally again, not `judgement-unanswered`, and no row holds the
    // path without a verdict or counts toward the recipe's day.
    expect((await complete(device, change.recipeId, 2, big)).body).toEqual(refused);
    expect(state.sent).toHaveLength(calls);
    expect(await judgements(device)).toEqual([]);
    expect(await countedJudgements(device.ownerId, change.recipeId)).toBe(0);
  });

  it("judges a recipe only so many times a UTC day, whatever the path", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    // The day's first requests, so that only its last ones go through the model.
    await spendJudgements(device.ownerId, change.recipeId, JUDGEMENTS_PER_RECIPE_DAY - 4);
    const calls = state.sent.length;
    for (let index = 0; index < 4; index++) {
      state.replies.push(judgeReply({ decision: "rejected" }));
      expect(
        // oxlint-disable-next-line no-await-in-loop -- Each page is judged on its own.
        (await complete(device, change.recipeId, 2, { ...homePage, path: `/p${index}` })).body,
      ).toEqual({ version: 1, status: "rejected" });
    }
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judgement-limit",
    });
    expect(state.sent).toHaveLength(calls + 4);
  });

  it("counts only this owner's judgements of this recipe in the current UTC day", async () => {
    const device = await owner();
    const other = await owner();
    const change = await twoPageRecipe(device);
    await spendJudgements(
      device.ownerId,
      change.recipeId,
      JUDGEMENTS_PER_RECIPE_DAY - 1,
      dayStart(),
    );
    await spendJudgements(
      device.ownerId,
      change.recipeId,
      JUDGEMENTS_PER_RECIPE_DAY,
      dayStart() - 1,
    );
    await spendJudgements(device.ownerId, "gen-other", JUDGEMENTS_PER_RECIPE_DAY, dayStart());
    // Two owners' recipes of one page have one ID.
    await spendJudgements(other.ownerId, change.recipeId, JUDGEMENTS_PER_RECIPE_DAY, dayStart());
    state.replies.push(judgeReply({ decision: "rejected" }));
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "rejected",
    });
    // That was today's last; the next page waits for the next UTC day.
    expect(
      (await complete(device, change.recipeId, 2, { ...homePage, path: "/welcome" })).body,
    ).toMatchObject({ reason: "judgement-limit" });
    // Yesterday's counts went with that one; the others stay.
    expect(await countedJudgements(device.ownerId, change.recipeId)).toBe(
      JUDGEMENTS_PER_RECIPE_DAY,
    );
    expect(await countedJudgements(device.ownerId, "gen-other")).toBe(JUDGEMENTS_PER_RECIPE_DAY);
    expect(await countedJudgements(other.ownerId, change.recipeId)).toBe(JUDGEMENTS_PER_RECIPE_DAY);
  });

  it("purges older revisions' and judges' judgements once their day is over", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const promptVersion = await completionPromptVersion();
    await seed(device, change.recipeId, 1, "/old", dayStart() - 1);
    await seed(device, change.recipeId, 1, "/recent", dayStart());
    await seed(device, change.recipeId, 2, "/current", dayStart() - 1, { promptVersion });
    await seed(device, change.recipeId, 2, "/earlier-judge", dayStart() - 1);
    await seed(device, "gen-other", 1, "/other", dayStart() - 1);
    state.replies.push(judgeReply({ decision: "rejected" }));
    await complete(device, change.recipeId, 2);
    expect(await judgements(device)).toEqual([
      { recipe_id: change.recipeId, revision: 1, path: "/recent" },
      { recipe_id: change.recipeId, revision: 2, path: "/current" },
      { recipe_id: change.recipeId, revision: 2, path: "/home" },
      { recipe_id: "gen-other", revision: 1, path: "/other" },
    ]);
  });

  it("adds a passkey handler for a challenge naming a security-key button", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "key" }));
    const judged = await complete(device, change.recipeId, 2, webauthnPage);
    expect(judged).toMatchObject({
      status: 200,
      body: {
        version: 1,
        status: "challenge",
        change: {
          recipeId: change.recipeId,
          revision: 3,
          state: "active",
          recipe: {
            revision: 3,
            steps: route(change.recipe).steps,
            handlers: [
              { kind: "passkey", path: "/login/webauthn", target: { by: "id", value: "key" } },
            ],
          },
        },
      },
    });
    expect(await head(device, change.recipeId)).toBe(3);
    expect(
      await rows(
        "SELECT created_by_device_id FROM recipe_revisions WHERE owner_id = ? AND recipe_id = ? AND revision = 3",
        device.ownerId,
        change.recipeId,
      ),
    ).toEqual([{ created_by_device_id: device.deviceId }]);
    // Later judgements tell the model the handler's path is part of the login.
    state.replies.push(judgeReply({ decision: "unclear" }));
    await complete(device, change.recipeId, 3);
    expect(JSON.stringify(state.sent.at(-1)!.body)).toContain(
      String.raw`\"loginPaths\":[\"/login\",\"/password\",\"/login/webauthn\"]`,
    );
    // The handler's revision is on its judgement's row; the undecided page wrote none.
    expect(
      (await logRows(device.ownerId, "judge")).map(({ base_revision, revision, answer }) => ({
        base_revision,
        revision,
        answer,
      })),
    ).toEqual([
      { base_revision: 2, revision: 3, answer: { decision: "challenge", passkeyButton: "key" } },
      { base_revision: 3, revision: null, answer: { decision: "unclear" } },
    ]);
  });

  it("answers a plain challenge for a registration button or a duplicate handler", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const register = observation("/login/webauthn", [
      element("add", "button", "Add a passkey"),
      element("key", "button", "Use security key"),
    ]);
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "add" }));
    expect((await complete(device, change.recipeId, 2, register)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    expect(await head(device, change.recipeId)).toBe(2);
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "key" }));
    const added = await complete(device, change.recipeId, 2, { ...webauthnPage, path: "/mfa" });
    expect(added.body).toMatchObject({ status: "challenge", change: { revision: 3 } });
    // Another button on a path that already has a passkey handler adds nothing.
    const again = observation("/mfa", [element("other", "button", "Use your passkey")]);
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "other" }));
    expect((await complete(device, change.recipeId, 3, again)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    expect(await head(device, change.recipeId)).toBe(3);
  });

  describe("an optional page after the sign-in (ADR 0065)", () => {
    const checkupPage = observation("/checkup", [
      element("verify", "button", "Verify now"),
      element("remind-later", "button", "Remind me later"),
      element("logout", "button", "Sign out"),
    ]);

    it("answers optional, learns nothing and judges the path again on a later login", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply({ decision: "optional" }));
      expect((await complete(device, change.recipeId, 2, checkupPage)).body).toEqual({
        version: 1,
        status: "optional",
      });
      // No marker from a page whose elements may never show on the usual signed-in page.
      expect(await head(device, change.recipeId)).toBe(2);
      const verdicts = () =>
        rows(
          "SELECT verdict FROM page_judgements WHERE owner_id = ? AND path = '/checkup'",
          device.ownerId,
        );
      expect(await verdicts()).toEqual([{ verdict: "optional" }]);
      // The judge was told what such a page is.
      expect(JSON.stringify(state.sent.at(-1)!.body)).toContain("is optional, not a challenge");
      // The same path later shows the password form again, as a single-page sign-in does:
      // the earlier answer is not reused, and the new one replaces it.
      const calls = state.sent.length;
      state.replies.push(judgeReply({ decision: "challenge" }));
      expect((await complete(device, change.recipeId, 2, checkupPage)).body).toEqual({
        version: 1,
        status: "challenge",
      });
      expect(state.sent).toHaveLength(calls + 1);
      expect(await verdicts()).toEqual([{ verdict: "challenge" }]);
    });

    it("stores an optional answer as partial when a disabled field was left out", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply({ decision: "optional" }));
      const body = await complete(device, change.recipeId, 2, checkupPage, true);
      expect(body.body).toEqual({ version: 1, status: "optional" });
      expect(
        await rows(
          "SELECT verdict FROM page_judgements WHERE owner_id = ? AND path = '/checkup'",
          device.ownerId,
        ),
      ).toEqual([{ verdict: "partial" }]);
    });

    it("answers a challenge for an optional answer on a page with a code field", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const withCode = observation("/checkup", [
        element("verify", "button", "Verify now"),
        { ...element("otp", "text", "Code"), autocomplete: "one-time-code" },
      ]);
      state.replies.push(judgeReply({ decision: "optional" }));
      expect((await complete(device, change.recipeId, 2, withCode)).body).toEqual({
        version: 1,
        status: "challenge",
      });
    });
  });

  describe("a page that asks how to confirm the sign-in (ADR 0048)", () => {
    // The page after the identifier's Next: no inputs, a choice of how to verify.
    const choicePage = (label = "Password") =>
      observation("/login", [
        element("choose-password", "button", label),
        element("mobile", "button", "Mobile"),
        element("cancel", "link", "Cancel"),
      ]);
    const passwordHandler = {
      kind: "password",
      path: "/login",
      target: { by: "id", value: "choose-password" },
    };
    async function identifierRecipe(device: Device) {
      state.replies.push({ text: plan([["email", "email"]], "next", "advance") });
      const first = await generate(device, emailPage);
      if (first.status !== "recipe") throw new Error(first.status);
      return first.change;
    }

    it("adds a password handler, which a continuation of the route keeps", async () => {
      const device = await owner();
      const info = vi.spyOn(console, "info");
      const change = await identifierRecipe(device);
      state.replies.push(judgeReply({ decision: "challenge", passwordButton: "choose-password" }));
      const judged = await complete(device, change.recipeId, 1, choicePage());
      expect(judged.body).toMatchObject({
        status: "challenge",
        change: {
          revision: 2,
          recipe: { steps: route(change.recipe).steps, handlers: [passwordHandler] },
        },
      });
      expect(info).toHaveBeenCalledWith("Judged page handlers", {
        recipeId: change.recipeId,
        handlers: [{ kind: "password", kept: true }],
      });
      // The judge was told what such a page and its button are.
      expect(JSON.stringify(state.sent.at(-1)!.body)).toContain("passwordButton is the button");
      // The password page after the press continues the route; the handler stays.
      state.replies.push({ text: plan([["password", "password"]], "sign-in", "submit") });
      const continued = await generate(device, passwordPage, {
        recipeId: change.recipeId,
        revision: 2,
      });
      if (continued.status !== "recipe") throw new Error(continued.status);
      expect(continued.change.revision).toBe(3);
      expect(route(continued.change.recipe)).toMatchObject({
        steps: [
          { kind: "fill", path: "/login" },
          { kind: "click", path: "/login", purpose: "advance" },
          { kind: "fill", path: "/password" },
          { kind: "click", path: "/password", purpose: "submit" },
        ],
        handlers: [passwordHandler],
      });
      info.mockRestore();
    });

    it("answers a plain challenge for a button that does not name the password", async () => {
      const device = await owner();
      const change = await identifierRecipe(device);
      const info = vi.spyOn(console, "info");
      state.replies.push(judgeReply({ decision: "challenge", passwordButton: "choose-password" }));
      expect(
        (await complete(device, change.recipeId, 1, choicePage("Forgot password?"))).body,
      ).toEqual({ version: 1, status: "challenge" });
      expect(info).toHaveBeenCalledWith("Judged page handlers", {
        recipeId: change.recipeId,
        handlers: [{ kind: "password", kept: false, reason: "not-password" }],
      });
      expect(await head(device, change.recipeId)).toBe(1);
      info.mockRestore();
    });

    it("never learns one for a recipe that already types the password", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const info = vi.spyOn(console, "info");
      const later = observation("/verify", [element("choose-password", "button", "Password")]);
      state.replies.push(judgeReply({ decision: "challenge", passwordButton: "choose-password" }));
      expect((await complete(device, change.recipeId, 2, later)).body).toEqual({
        version: 1,
        status: "challenge",
      });
      expect(info).toHaveBeenCalledWith("Judged page handlers", {
        recipeId: change.recipeId,
        handlers: [{ kind: "password", kept: false, reason: "password-filled" }],
      });
      expect(await head(device, change.recipeId)).toBe(2);
      info.mockRestore();
    });
  });

  it("adds a totp handler for an authenticator app code, beside a passkey handler in one revision", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const code = {
      ...element("app-code", "text", "Authentication code"),
      autocomplete: "one-time-code" as const,
      inputMode: "numeric" as const,
      maxLength: 6,
    };
    const verify = element("verify", "button", "Verify");
    const mfa = observation("/login/mfa", [
      code,
      verify,
      element("key", "button", "Use security key"),
    ]);
    const answer = (source: string, passkeyButton?: string) =>
      judgeReply({
        decision: "challenge",
        ...(passkeyButton ? { passkeyButton } : {}),
        code: { field: "app-code", submit: "verify", source },
      });
    state.replies.push(answer("authenticator-app", "key"));
    expect((await complete(device, change.recipeId, 2, mfa)).body).toMatchObject({
      status: "challenge",
      change: {
        revision: 3,
        recipe: {
          revision: 3,
          steps: route(change.recipe).steps,
          handlers: [
            { kind: "passkey", path: "/login/mfa", target: { by: "id", value: "key" } },
            {
              kind: "totp",
              path: "/login/mfa",
              field: { by: "id", value: "app-code" },
              target: { by: "id", value: "verify" },
            },
          ],
        },
      },
    });
    expect(await head(device, change.recipeId)).toBe(3);
    // A code sent by SMS or email adds nothing.
    for (const [path, source] of [
      ["/login/sms", "sms"],
      ["/login/email", "email"],
    ] as const) {
      state.replies.push(answer(source));
      expect(
        // oxlint-disable-next-line no-await-in-loop -- Each page is judged on its own.
        (await complete(device, change.recipeId, 3, observation(path, [code, verify]))).body,
      ).toEqual({ version: 1, status: "challenge" });
    }
    expect(await head(device, change.recipeId)).toBe(3);
    // A code whose source the page does not say adds a totp handler (owner, 2026-10-13).
    state.replies.push(answer("unknown"));
    expect(
      (await complete(device, change.recipeId, 3, observation("/login/code", [code, verify]))).body,
    ).toMatchObject({
      status: "challenge",
      change: {
        revision: 4,
        recipe: {
          handlers: [
            { kind: "passkey", path: "/login/mfa" },
            { kind: "totp", path: "/login/mfa" },
            {
              kind: "totp",
              path: "/login/code",
              field: { by: "id", value: "app-code" },
              target: { by: "id", value: "verify" },
            },
          ],
        },
      },
    });
    expect(await head(device, change.recipeId)).toBe(4);
  });

  it("does not learn a completion on a page that shows a totp handler's code field", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const code = {
      ...element("app-code", "text", "Authentication code"),
      inputMode: "numeric" as const,
      maxLength: 6,
    };
    state.replies.push(
      judgeReply({
        decision: "challenge",
        code: { field: "app-code", submit: "verify", source: "authenticator-app" },
      }),
    );
    const mfa = observation("/login/mfa", [code, element("verify", "button", "Verify")]);
    expect((await complete(device, change.recipeId, 2, mfa)).body).toMatchObject({
      change: { revision: 3 },
    });
    // The code page again, with a link the model takes for a signed-in marker.
    state.replies.push(judgeReply({ decision: "signed-in", marker: "help" }));
    expect(
      (
        await complete(
          device,
          change.recipeId,
          3,
          observation("/login/mfa", [code, element("help", "link", "Help")]),
        )
      ).body,
    ).toEqual({ version: 1, status: "failed", error: "invalid-output" });
    expect(await head(device, change.recipeId)).toBe(3);
  });

  describe("totp handlers, probed independently", () => {
    const appCode = {
      ...element("app-code", "text", "Authentication code"),
      autocomplete: "one-time-code" as const,
      inputMode: "numeric" as const,
      maxLength: 6,
    };
    const verify = element("verify", "button", "Verify");
    const code = (source: string) => ({ field: "app-code", submit: "verify", source });

    it("keeps the code when the named passkey button fails its checks, and the reverse", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      // A registration button stores no passkey handler; the code still lands.
      const register = observation("/login/mfa", [
        appCode,
        verify,
        element("add", "button", "Add a passkey"),
      ]);
      state.replies.push(
        judgeReply({
          decision: "challenge",
          passkeyButton: "add",
          code: code("authenticator-app"),
        }),
      );
      const first = await complete(device, change.recipeId, 2, register);
      expect(first.body).toMatchObject({
        status: "challenge",
        change: {
          revision: 3,
          recipe: {
            handlers: [
              {
                kind: "totp",
                path: "/login/mfa",
                field: { by: "id", value: "app-code" },
                target: { by: "id", value: "verify" },
              },
            ],
          },
        },
      });
      // A field the TOTP fill rule refuses stores no totp handler; the passkey button lands.
      const plain = observation("/login/key", [
        { ...element("plain", "text", "Code"), inputMode: "tel" as const },
        verify,
        element("key", "button", "Use security key"),
      ]);
      state.replies.push(
        judgeReply({
          decision: "challenge",
          passkeyButton: "key",
          code: { field: "plain", submit: "verify", source: "authenticator-app" },
        }),
      );
      const second = await complete(device, change.recipeId, 3, plain);
      expect(second.body).toMatchObject({ change: { revision: 4 } });
      if (!("change" in second.body) || !second.body.change) throw new Error("no change");
      expect(route(second.body.change.recipe).handlers?.map((handler) => handler.kind)).toEqual([
        "totp",
        "passkey",
      ]);
    });

    it("stores a code step in the sign-in form that reuses the route's button", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const sameForm = observation("/password", [appCode, element("sign-in", "button", "Sign in")]);
      state.replies.push(
        judgeReply({
          decision: "challenge",
          code: { field: "app-code", submit: "sign-in", source: "authenticator-app" },
        }),
      );
      expect((await complete(device, change.recipeId, 2, sameForm)).body).toMatchObject({
        change: {
          revision: 3,
          recipe: {
            steps: route(change.recipe).steps,
            handlers: [
              {
                kind: "totp",
                path: "/password",
                field: { by: "id", value: "app-code" },
                target: { by: "id", value: "sign-in" },
              },
            ],
          },
        },
      });
    });

    it("stores a sent-code handler for an emailed code on a page that says it was sent", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const emailed = {
        ...observation("/login/verify", [appCode, verify]),
        headings: ["We sent a code to your email"],
      };
      state.replies.push(judgeReply({ decision: "challenge", code: code("email") }));
      expect((await complete(device, change.recipeId, 2, emailed)).body).toMatchObject({
        status: "challenge",
        change: {
          revision: 3,
          recipe: {
            handlers: [
              {
                kind: "sent-code",
                path: "/login/verify",
                field: { by: "id", value: "app-code" },
                target: { by: "id", value: "verify" },
                channel: "email",
              },
            ],
          },
        },
      });
      // Kept under the judgement's `sent` code source (ADR 0029 amendment of 2026-11-17).
      const kept = await rows(
        "SELECT code_source, verdict FROM page_judgements WHERE owner_id = ? AND path = ?",
        device.ownerId,
        "/login/verify",
      );
      expect(kept).toEqual([{ code_source: "sent", verdict: "challenge" }]);
    });

    // ゆうちょダイレクト (#2256, ADR 0092 amendment of 2026-12-24): the page after the choice
    // asks for the code and does not say it was sent.
    it.each(["email", "unknown"])(
      "learns where a code goes, then takes the next page's code as sent, from a source judged %s",
      async (source) => {
        const device = await owner();
        const change = await twoPageRecipe(device);
        const codePage = {
          ...observation("/login/verify", [appCode, verify]),
          headings: ["Enter your one-time password"],
        };
        const asks = {
          ...observation("/login/address", [element("go", "link", "Next")]),
          headings: ["Choose the email address to send your one-time password to"],
        };
        const destination = { codeDestination: { button: "go", channel: "email" } };
        state.replies.push(judgeReply({ decision: "challenge", ...destination }));
        const first = await complete(device, change.recipeId, 2, asks);
        expect(first.body).toMatchObject({
          status: "challenge",
          change: {
            revision: 3,
            recipe: {
              handlers: [
                {
                  kind: "code-destination",
                  path: "/login/address",
                  target: { by: "id", value: "go" },
                  channel: "email",
                },
              ],
            },
          },
        });
        state.replies.push(judgeReply({ decision: "challenge", code: code(source) }));
        const second = await complete(device, change.recipeId, 3, codePage);
        if (!("change" in second.body) || !second.body.change) throw new Error("no change");
        expect(route(second.body.change.recipe).handlers?.map((handler) => handler.kind)).toEqual([
          "code-destination",
          "sent-code",
          // Whether an app or the mail gives a code of an unknown source is told at the login.
          ...(source === "unknown" ? ["totp"] : []),
        ]);
      },
    );

    // SmartEX (#2343, ADR 0092 amendment of 2026-12-25): the page takes the code and sends it
    // only once its own button is pressed, so its words say no code was sent yet.
    it("learns both handlers of a page whose own button sends its code, or neither", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const ok = { ...element("ok", "button", "OK"), transparent: true as const };
      const send = element("send", "button", "Send SMS");
      const judged = async (path: string, ...more: ReturnType<typeof element>[]) => {
        const answer = { ...code("sms"), submit: "ok" };
        const codeDestination = { button: "send", channel: "sms" };
        state.replies.push(judgeReply({ decision: "challenge", code: answer, codeDestination }));
        const { body } = await complete(device, change.recipeId, 2, {
          ...observation(path, [appCode, send, ok, ...more]),
          title: "Log in",
          headings: ["Enter your one-time password"],
        });
        return "change" in body && body.change
          ? route(body.change.recipe).handlers?.map(({ kind }) => kind)
          : undefined;
      };
      // Resending means one was sent, but nothing says so: the code is left to the person.
      const again = element("again", "button", "Resend code");
      expect(await judged("/login/again", again)).toBeUndefined();
      expect(await judged("/login/verify")).toEqual(["sent-code", "code-destination"]);
    });

    it("keeps a TOTP and a sent-code handler on one path and input, as Luma shows", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply({ decision: "challenge", code: code("email") }));
      await complete(device, change.recipeId, 2, {
        ...observation("/login/verify", [appCode, verify]),
        headings: ["We sent a code to your email"],
      });
      state.replies.push(judgeReply({ decision: "challenge", code: code("authenticator-app") }));
      const second = await complete(device, change.recipeId, 3, {
        ...observation("/login/verify", [appCode, verify]),
        headings: ["Enter the code from your authenticator app"],
      });
      if (!("change" in second.body) || !second.body.change) throw new Error("no change");
      expect(route(second.body.change.recipe).handlers?.map((handler) => handler.kind)).toEqual([
        "sent-code",
        "totp",
      ]);
    });

    it("keeps no TOTP handler on a page that says the code was sent", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const info = vi.spyOn(console, "info");
      state.replies.push(judgeReply({ decision: "challenge", code: code("authenticator-app") }));
      const judged = await complete(device, change.recipeId, 2, {
        ...observation("/login/verify", [appCode, verify]),
        nearCode: ["We sent a code to your email"],
      });
      expect(judged.body).toEqual({ version: 1, status: "challenge" });
      expect(info).toHaveBeenCalledWith("Judged page handlers", {
        recipeId: change.recipeId,
        handlers: [{ kind: "totp", kept: false, reason: "words-sent" }],
      });
      expect(await head(device, change.recipeId)).toBe(2);
      info.mockRestore();
    });

    it("logs the kept handler's locators only, and refuses a page carrying values", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply({ decision: "challenge", code: code("authenticator-app") }));
      await complete(device, change.recipeId, 2, observation("/login/mfa", [appCode, verify]));
      state.replies.push(judgeReply({ decision: "challenge", code: code("sms") }));
      await complete(device, change.recipeId, 3, observation("/login/sms", [appCode, verify]));
      const logged = await rows(
        "SELECT request, result FROM inference_log WHERE owner_id = ? AND role = 'judge' ORDER BY created_at",
        device.ownerId,
      );
      expect(logged.map((row) => JSON.parse(String(row.result)))).toEqual([
        {
          decision: "challenge",
          totp: { field: { by: "id", value: "app-code" }, target: { by: "id", value: "verify" } },
        },
        // A code sent by SMS is a sent code (ADR 0092); this page's words do not say so,
        // so no handler was kept for it.
        {
          decision: "challenge",
          sentCode: {
            field: { by: "id", value: "app-code" },
            target: { by: "id", value: "verify" },
            channel: "sms",
          },
        },
      ]);
      expect(await head(device, change.recipeId)).toBe(3);
      // A synthetic code typed into the page never reaches the service or its log.
      const calls = state.sent.length;
      const withValue = await post(device, `/v1/recipes/${change.recipeId}/completion`, {
        version: 1,
        slots: [],
        revision: 3,
        route: "password",
        observation: observation("/login/other", [
          { ...appCode, value: "012345" } as never,
          verify,
        ]),
      });
      expect(withValue.status).toBe(400);
      expect(state.sent).toHaveLength(calls);
      const all = await rows(
        "SELECT request, result FROM inference_log WHERE owner_id = ?",
        device.ownerId,
      );
      expect(JSON.stringify(all)).not.toContain("012345");
    });

    it("learns an email-only page's send button and a link page after the sent route's press (ADR 0092)", async () => {
      const device = await owner();
      const start = observation("/login", [
        element("email", "email", "Email"),
        element("continue", "button", "Continue with email"),
      ]);
      state.replies.push({
        text: JSON.stringify({
          result: {
            decision: "plan",
            pageKind: "sign-in",
            irreversible: "no",
            fields: [{ slot: "username", candidate: "email" }],
            action: { candidate: "continue", purpose: "advance" },
            sendButton: "continue",
          },
        }),
      });
      const generated = await post(device, "/v1/recipes/generate", {
        version: 1,
        observation: start,
        slots: [builtInLoginSlots.username],
        signedIn: false,
      });
      expect(generated.status).toBe(200);
      const first = (await generated.json()) as {
        status: string;
        change: { recipeId: string; recipe: never };
      };
      expect(route(first.change.recipe).sent).toEqual({
        path: "/login",
        target: { by: "id", value: "continue" },
      });
      const sentPage = {
        ...observation("/login/check", [element("resend", "button", "Resend")]),
        headings: ["Check your email"],
      };
      const judged = async (named: "sent" | "password", revision: number) => {
        state.replies.push(judgeReply({ decision: "challenge", link: true }));
        const response = await post(device, `/v1/recipes/${first.change.recipeId}/completion`, {
          version: 1,
          slots: [],
          revision,
          route: named,
          observation: { ...sentPage, path: named === "sent" ? "/login/check" : "/login/other" },
        });
        return (await response.json()) as { status: string; change?: { recipe: never } };
      };
      // An item with a password runs the same two steps on the `password` route, so its page
      // that says a link was sent keeps the link page too (amendment of 2026-12-25).
      expect(route((await judged("password", 1)).change!.recipe).handlers).toEqual([
        { kind: "link", path: "/login/other" },
      ]);
      const answer = await judged("sent", 2);
      expect(answer.status).toBe("challenge");
      expect(route(answer.change!.recipe).handlers).toEqual([
        { kind: "link", path: "/login/other" },
        { kind: "link", path: "/login/check" },
      ]);
      const logged = await rows(
        "SELECT result FROM inference_log WHERE owner_id = ? AND role = 'judge' ORDER BY created_at",
        device.ownerId,
      );
      expect(logged.map((row) => JSON.parse(String(row.result)))).toEqual([
        { decision: "challenge", link: true },
        { decision: "challenge", link: true },
      ]);
      // A page that also takes a code the opened link shows keeps the link page alone (ADR
      // 0092 amendment of 2026-12-24); the source is only in the request log.
      const shown = { field: "code", submit: "verify", source: "opened-link" };
      state.replies.push(judgeReply({ decision: "challenge", link: true, code: shown }));
      const both = await post(device, `/v1/recipes/${first.change.recipeId}/completion`, {
        version: 1,
        slots: [],
        revision: 3,
        route: "sent",
        observation: observation("/login/link-or-code", [
          element("code", "text", "Verification code"),
          element("verify", "button", "Verify email address"),
        ]),
      });
      const linkOrCode = (await both.json()) as { status: string; change: { recipe: never } };
      expect(linkOrCode.status).toBe("challenge");
      expect(route(linkOrCode.change.recipe).handlers).toEqual([
        { kind: "link", path: "/login/other" },
        { kind: "link", path: "/login/check" },
        { kind: "link", path: "/login/link-or-code" },
      ]);
      expect(JSON.stringify(linkOrCode.change.recipe)).not.toContain("opened-link");
      // A page that asks how to confirm the sign-in, and the one that sends the code (ADR 0092
      // amendments of 2026-12-25 and 2026-12-30): each keeps its button, on any route.
      const asked = async (named: "sent" | "password", revision: number, reply: object) => {
        state.replies.push(judgeReply({ decision: "challenge", ...reply }));
        const mails = "emailCodeButton" in reply;
        const response = await post(device, `/v1/recipes/${first.change.recipeId}/completion`, {
          version: 1,
          slots: [],
          revision,
          route: named,
          observation: {
            ...observation(mails ? `/login/method-${named}` : "/login/send", [
              element("go", "button", mails ? "Verify by email" : "Send code"),
              element("other", "button", mails ? "Verify by phone" : "Back"),
            ]),
            headings: ["Verify your identity"],
            nearButtons: ["We'll send a verification code to your email address"],
          },
        });
        const { change } = (await response.json()) as { change?: { recipe: never } };
        return change && route(change.recipe).handlers?.at(-1);
      };
      for (const [at, named] of (["password", "sent"] as const).entries())
        // oxlint-disable-next-line no-await-in-loop -- each is added to the recipe before it
        expect(await asked(named, 4 + at, { emailCodeButton: "go" })).toEqual({
          kind: "email-code",
          path: `/login/method-${named}`,
          target: { by: "id", value: "go" },
        });
      // The choice may itself send the code: the page after it is that code's, though its words
      // name no source. Beside it stays the app's, for a login that made no choice.
      const typed = async (named: "sent" | "password", revision: number) => {
        const asks = { field: "code", submit: "verify", source: "unknown" };
        state.replies.push(judgeReply({ decision: "challenge", code: asks }));
        const response = await post(device, `/v1/recipes/${first.change.recipeId}/completion`, {
          version: 1,
          slots: [],
          revision,
          route: named,
          observation: observation(`/login/code-${named}`, [
            element("code", "text", "Verification code"),
            element("verify", "button", "Verify"),
          ]),
        });
        const { change } = (await response.json()) as { change: { recipe: never } };
        return route(change.recipe).handlers!.filter(({ path }) => path === `/login/code-${named}`);
      };
      const mailed = expect.objectContaining({ kind: "sent-code", channel: "email" });
      expect(await typed("password", 6)).toContainEqual(mailed);
      expect(await typed("sent", 7)).toContainEqual(mailed);
      const destination = { codeDestination: { button: "go", channel: "email" } };
      expect(await asked("sent", 8, destination)).toMatchObject({
        kind: "code-destination",
        path: "/login/send",
        channel: "email",
      });
    });
  });
}
