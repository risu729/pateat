import { completionPromptVersion } from "@pateat/inference";
import { builtInLoginSlots, type LoginRecipe } from "@pateat/contracts";
import { judgedInputs } from "@pateat/generation";
import { expect, it } from "vitest";
import type { PageJudgementContext, Device } from "./context";

// platform.claude.com (#2049, ADR 0029 amendment of 2026-12-24): the `sent` route's press
// submits the address alone and hides its form in the same document, so the person is never
// signed in there. The extension says so (`addressOnly`): a wrong `signed-in` keeps no marker
// and no verdict that would keep a later login's page from its `link` handler.
export function registerJudgementAddressOnlyCases({
  element,
  observation,
  complete,
  emailPage,
  route,
  owner,
  post,
  rows,
  judgeReply,
  dayStart,
  seed,
  head,
  state,
}: Pick<
  PageJudgementContext,
  | "element"
  | "observation"
  | "complete"
  | "emailPage"
  | "route"
  | "owner"
  | "post"
  | "rows"
  | "judgeReply"
  | "dayStart"
  | "seed"
  | "head"
  | "state"
>) {
  const sentPage = {
    ...observation("/login", [element("resend", "button", "Resend the link")]),
    headings: ["To continue, click the link sent to your email"],
  };
  const link = { decision: "challenge", link: true };
  const signedIn = { decision: "signed-in", marker: "resend" };
  /** An email-only start page's recipe with a `sent` route, at revision 1. */
  async function sentRecipe(device: Device) {
    state.replies.push(
      judgeReply({
        decision: "plan",
        pageKind: "sign-in",
        irreversible: "no",
        fields: [{ slot: "username", candidate: "email" }],
        action: { candidate: "continue", purpose: "advance" },
        sendButton: "continue",
      }),
    );
    const response = await post(device, "/v1/recipes/generate", {
      version: 1,
      observation: observation("/login", [
        element("email", "email", "Email"),
        element("continue", "button", "Continue with email"),
      ]),
      slots: [builtInLoginSlots.username],
      signedIn: false,
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { change: { recipeId: string } }).change.recipeId;
  }
  type Answer = { status: string; reason?: string; change?: { recipe: LoginRecipe } };
  /** The judge request of the page the press left, with `addressOnly` unless told otherwise. */
  const judge = async (
    device: Device,
    recipeId: string,
    flags: Record<string, unknown> = { addressOnly: true },
    page: typeof sentPage = sentPage,
  ) => {
    const response = await post(device, `/v1/recipes/${recipeId}/completion`, {
      version: 1,
      slots: [],
      revision: 1,
      route: "sent",
      observation: page,
      ...flags,
    });
    expect(response.status).toBe(200);
    return (await response.json()) as Answer;
  };
  const kept = (device: Device) =>
    rows(
      "SELECT verdict, inputs FROM page_judgements WHERE owner_id = ? ORDER BY prompt_version",
      device.ownerId,
    );
  const learnsLink = async (device: Device, recipeId: string) => {
    state.replies.push(judgeReply(link));
    const answer = await judge(device, recipeId);
    expect(answer.status).toBe("challenge");
    expect(route(answer.change!.recipe).handlers).toEqual([{ kind: "link", path: "/login" }]);
    expect(route(answer.change!.recipe)).not.toHaveProperty("completion");
  };

  it.each([
    ["signed-in", signedIn],
    ["rejected", { decision: "rejected" }],
    ["challenge", { decision: "error" }],
    ["optional", { decision: "optional" }],
    ["unclear", { decision: "unclear" }],
  ])(
    "keeps nothing of a wrong `%s` that would answer the next login, which learns the link page",
    async (status, answer) => {
      const device = await owner();
      const recipeId = await sentRecipe(device);
      for (let login = 0; login < 2; login++) {
        state.replies.push(judgeReply(answer));
        // oxlint-disable-next-line no-await-in-loop -- One login after the other.
        expect(await judge(device, recipeId)).toEqual({ version: 1, status });
        // oxlint-disable-next-line no-await-in-loop -- One login after the other.
        expect(await head(device, recipeId)).toBe(1);
        // oxlint-disable-next-line no-await-in-loop -- One login after the other.
        expect(await kept(device)).toEqual([{ verdict: "unclear", inputs: null }]);
      }
      await learnsLink(device, recipeId);
    },
  );

  it("keeps a sent code's handler of the page", async () => {
    const device = await owner();
    const recipeId = await sentRecipe(device);
    state.replies.push(
      judgeReply({
        decision: "challenge",
        code: { field: "code", submit: "verify", source: "email" },
      }),
    );
    const answer = await judge(
      device,
      recipeId,
      { addressOnly: true },
      {
        ...observation("/login", [
          element("code", "text", "Verification code"),
          element("verify", "button", "Verify"),
        ]),
        headings: ["We sent a code to your email"],
      },
    );
    expect(route(answer.change!.recipe).handlers).toMatchObject([
      { kind: "sent-code", path: "/login", channel: "email" },
    ]);
  });

  // Beem (#2384, ADR 0092 amendment of 2026-12-25): once the mailed link is opened elsewhere,
  // the page asks in place for a code, and never says that one was sent.
  it.each([
    ["learns", "link", "6-digit code", ["link", "sent-code"]],
    ["leaves", "link", "Code from your authenticator app", undefined],
    ["leaves", "no link", "6-digit code", undefined],
  ])("%s the code asked for after a page with %s, as %s", async (_, before, label, kinds) => {
    const device = await owner();
    const recipeId = await sentRecipe(device);
    const linked = before === "link";
    if (linked) await learnsLink(device, recipeId);
    state.replies.push(
      judgeReply({
        decision: "challenge",
        code: { field: "code", submit: "verify", source: "sms" },
      }),
    );
    const page = {
      ...observation("/login", [
        {
          ...element("code", "text", label),
          target: { by: "label" as const, value: "[number]" },
          placeholder: "[number]",
          maxLength: 6,
        },
        element("verify", "button", "Verify"),
      ]),
      headings: ["Verify your mobile"],
    };
    const answer = await judge(device, recipeId, { revision: linked ? 2 : 1 }, page);
    expect(answer.status).toBe("challenge");
    const handlers = answer.change && route(answer.change.recipe).handlers;
    expect(handlers?.map(({ kind }) => kind)).toEqual(kinds);
    if (kinds)
      expect(handlers?.at(-1)).toEqual({
        kind: "sent-code",
        path: "/login",
        field: { by: "label", value: "[number]" },
        target: { by: "id", value: "verify" },
        channel: "sms",
      });
  });

  it.each(["signed-in", "rejected", "unclear", "challenge"])(
    "is not answered by a `%s` kept for another page of the path, which keeps its row",
    async (verdict) => {
      const device = await owner();
      const recipeId = await sentRecipe(device);
      const inputs = await judgedInputs(sentPage);
      await seed(device, recipeId, 1, "/login", dayStart(), {
        promptVersion: await completionPromptVersion(),
        verdict,
        inputs,
      });
      state.replies.push(judgeReply(signedIn));
      expect(await judge(device, recipeId)).toEqual({ version: 1, status: "signed-in" });
      expect(await kept(device)).toEqual([
        { verdict, inputs },
        { verdict: "unclear", inputs: null },
      ]);
      await learnsLink(device, recipeId);
    },
  );

  it("answers the same page from its own `challenge`, and never another page of the path", async () => {
    const device = await owner();
    const recipeId = await sentRecipe(device);
    state.replies.push(judgeReply({ decision: "challenge" }));
    expect(await judge(device, recipeId)).toEqual({ version: 1, status: "challenge" });
    const calls = state.sent.length;
    expect(await judge(device, recipeId)).toMatchObject({ reason: "judged-challenge" });
    expect(state.sent).toHaveLength(calls);
    // Without the flag, as where the page took its form out: judged on its own.
    state.replies.push(judgeReply(signedIn));
    expect(await judge(device, recipeId, {})).toMatchObject({
      status: "signed-in",
      change: { revision: 2 },
    });
    expect(state.sent).toHaveLength(calls + 1);
  });

  it("puts an earlier `challenge` back when the page is undecided with other inputs", async () => {
    const device = await owner();
    const recipeId = await sentRecipe(device);
    state.replies.push(judgeReply({ decision: "challenge" }));
    await judge(device, recipeId);
    const before = await kept(device);
    state.replies.push(judgeReply(signedIn));
    expect(
      await judge(
        device,
        recipeId,
        { addressOnly: true },
        {
          ...observation("/login", [
            element("other", "email", "Another email address"),
            element("resend", "button", "Resend the link"),
          ]),
          headings: sentPage.headings,
        },
      ),
    ).toEqual({ version: 1, status: "signed-in" });
    expect(await kept(device)).toEqual(before);
  });

  it("keeps nothing with `rejudge` too, not even the link page, and logs both", async () => {
    const device = await owner();
    const recipeId = await sentRecipe(device);
    for (const [answer, status] of [
      [signedIn, "signed-in"],
      [link, "challenge"],
    ] as const) {
      state.replies.push(judgeReply(answer));
      // oxlint-disable-next-line no-await-in-loop -- One login after the other.
      expect(await judge(device, recipeId, { rejudge: true, addressOnly: true })).toEqual({
        version: 1,
        status,
      });
    }
    expect(await kept(device)).toEqual([]);
    expect(await head(device, recipeId)).toBe(1);
    expect(
      await rows(
        "SELECT COUNT(*) AS logged FROM inference_log WHERE owner_id = ? AND role = 'judge' AND json_extract(request, '$.rejudge') = 1 AND json_extract(request, '$.addressOnly') = 1",
        device.ownerId,
      ),
    ).toEqual([{ logged: 2 }]);
  });

  it("learns the link page of a password login that types the username alone (#2384)", async () => {
    const device = await owner();
    const checkPage = {
      ...observation("/login/check", [element("resend", "button", "Resend")]),
      headings: ["Check your email"],
    };
    const judged = async (recipeId: string) => {
      state.replies.push(judgeReply({ decision: "challenge", link: true }));
      const { body } = await complete(device, recipeId, 1, checkPage);
      return (body as { change?: { recipe: never } }).change;
    };
    const made = async (page: object, answer: object, slots: object[]) => {
      const result = { decision: "plan", pageKind: "sign-in", irreversible: "no", ...answer };
      state.replies.push({ text: JSON.stringify({ result }) });
      const body = { version: 1, observation: page, slots, signedIn: false };
      const response = await post(device, "/v1/recipes/generate", body);
      const { change } = (await response.json()) as {
        change: { recipeId: string; recipe: never };
      };
      return change;
    };
    const { username, password } = builtInLoginSlots;
    // As Beem's recipe: its one page types the address and only goes on.
    const address = await made(
      emailPage,
      {
        fields: [{ slot: "username", candidate: "email" }],
        action: { candidate: "next", purpose: "advance" },
      },
      [username],
    );
    expect(route(address.recipe).sent).toBeUndefined();
    const learned = route((await judged(address.recipeId))!.recipe);
    expect(learned.handlers).toEqual([{ kind: "link", path: "/login/check" }]);
    expect(learned.sent).toEqual({ path: "/login", target: { by: "id", value: "next" } });
    // A form that types the password too, beside a button that mails a link.
    const both = await made(
      observation("/both", [
        element("email", "email", "Email"),
        element("password", "password", "Password"),
        element("sign-in", "button", "Sign in"),
        element("mail-link", "button", "Email me a sign-in link"),
      ]),
      {
        fields: [
          { slot: "username", candidate: "email" },
          { slot: "password", candidate: "password" },
        ],
        action: { candidate: "sign-in", purpose: "submit" },
        sendButton: "mail-link",
      },
      [username, password],
    );
    expect(route(both.recipe).sent).toBeDefined();
    expect(await judged(both.recipeId)).toBeUndefined();
  });
}
