import type { LoginObservation, LoginStep, ObservedCandidate } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { addHandler, appendPageSteps } from "./assemble";
import { createCompletionJudge } from "./completion";
import { textModel, textResult } from "./testing/fake-models";

// The page that asks where to send a one-time code, and the code page after it, as
// ゆうちょダイレクト's are described (ADR 0092 amendment of 2026-12-24, issue #2256).
// Synthetic origin; no address or number is described.
const origin = "https://bank.example";
const text = (value: string) => ({ by: "text", value }) as const;
const control = (
  id: string,
  role: "button" | "link",
  label: string,
  more: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id, role, target: text(label), label, ...more });
const page = (change: Partial<LoginObservation> = {}): LoginObservation => ({
  version: 1,
  origin,
  path: "/direct/U102.do",
  language: "ja",
  title: "ダイレクト",
  headings: ["ワンタイムパスワード送付用メールアドレス選択"],
  complete: true,
  candidates: [
    control("c1", "button", "ヘルプ"),
    control("c4", "link", "ログアウト"),
    control("c5", "link", "次へ"),
  ],
  ...change,
});
const judge = (observation: LoginObservation, result: Record<string, unknown>) =>
  createCompletionJudge({
    model: textModel(async () => textResult(JSON.stringify({ result }))),
    limits: { timeoutMs: 1_000, maxInputBytes: 16_384 },
    maxOutputTokens: 512,
  })({ observation, loginPaths: ["/direct/U101.do"] });
const named = (button = "c5", channel = "email") => ({
  decision: "challenge",
  codeDestination: { button, channel },
});

describe("a page that asks where to send a one-time code", () => {
  it("names the link that goes on and the channel", async () => {
    expect(await judge(page(), named())).toMatchObject({
      status: "ok",
      value: { decision: "challenge", codeDestination: { target: text("次へ"), channel: "email" } },
      answer: { decision: "challenge", codeDestination: { button: "c5", channel: "email" } },
    });
  });

  // An address beside a phone, and a button that issues the code (amendment of 2026-12-30).
  const issuing = (change: Partial<LoginObservation> = {}) =>
    page({
      title: "ワンタイムパスワード認証",
      headings: ["ワンタイムパスワード送付先の選択"],
      nearButtons: ["Eメールアドレス [email]", "携帯電話番号 [number]"],
      candidates: [control("c1", "button", "戻る"), control("c5", "button", "発行する")],
      ...change,
    });
  it("names a button that issues the code to an address or a phone", async () => {
    expect(await judge(issuing(), named())).toMatchObject({
      status: "ok",
      value: {
        decision: "challenge",
        codeDestination: { target: text("発行する"), channel: "email" },
      },
    });
  });

  // Built like the page of Microsoft Entra that chooses how to verify (#2708).
  it("names a button that alone says where it sends the code", async () => {
    const target = { by: "test-id", value: "Email" } as const;
    const picker = page({
      path: "/[id]/login",
      language: "en",
      title: "Verify your identity",
      headings: [],
      candidates: [
        control("c1", "button", "Email code to [email]", { target }),
        control("c2", "button", "Cancel"),
      ],
    });
    expect(await judge(picker, named("c1"))).toMatchObject({
      status: "ok",
      value: { decision: "challenge", codeDestination: { target, channel: "email" } },
    });
    expect(await judge(picker, named("c2"))).toMatchObject({
      status: "ok",
      value: { decision: "challenge" },
    });
  });

  it.each<[string, LoginObservation, string]>([
    ["a button that issues a card", issuing({ headings: ["カードの発行"] }), "c5"],
    [
      "a button beside a certificate to issue",
      issuing({ nearButtons: ["証明書を発行します"] }),
      "c5",
    ],
    ["another button", page(), "c4"],
    ["an element that is not there", page(), "c9"],
    ["a page that changes the address", page({ headings: ["送付先メールアドレスの変更"] }), "c5"],
    ["a payment", page({ title: "お支払いの確認" }), "c5"],
    [
      "a page with a field",
      page({
        candidates: [
          control("c5", "link", "次へ"),
          { id: "c6", role: "text", target: { by: "id", value: "mail" }, label: "メール" },
        ],
      }),
      "c5",
    ],
    [
      "a click layer",
      page({
        candidates: [
          control("c5", "button", "次へ", { target: { by: "id", value: "go" }, overlaid: true }),
        ],
      }),
      "c5",
    ],
  ])("adds nothing for %s", async (_, observation, button) => {
    expect(await judge(observation, named(button))).toEqual(
      expect.objectContaining({ status: "ok", value: { decision: "challenge" } }),
    );
  });

  it("keeps the emailed code of the page after it, whose button is another 次へ", async () => {
    const codePage = page({
      path: "/direct/U202.do",
      headings: ["ワンタイムパスワードの入力", "端末情報の登録"],
      candidates: [
        {
          id: "c5",
          role: "text",
          target: { by: "id", value: "form01" },
          label: "ワンタイムパスワード",
          maxLength: 6,
          group: "f1",
        },
        control("c10", "button", "戻る", { group: "f1" }),
        control("c11", "button", "次へ", { group: "f1" }),
      ],
    });
    expect(
      await judge(codePage, {
        decision: "challenge",
        code: { field: "c5", submit: "c11", source: "email" },
      }),
    ).toMatchObject({
      status: "ok",
      value: {
        decision: "challenge",
        sentCode: { field: { by: "id", value: "form01" }, target: text("次へ"), channel: "email" },
      },
    });
  });
});

describe("the code-destination handler of a judged page", () => {
  const id = (value: string) => ({ by: "id", value }) as const;
  const steps: LoginStep[] = [
    {
      kind: "fill",
      path: "/direct/U101.do",
      effect: "prepare",
      fields: [{ slot: "pw", target: id("pw") }],
    },
    { kind: "click", path: "/direct/U101.do", target: text("ログイン"), purpose: "submit" },
  ];
  const built = appendPageSteps(undefined, { pageKind: "sign-in", id: "gen-1", origin, steps });
  if (!built.ok) throw new Error(built.reason);
  const { recipe } = built;
  const handler = { kind: "code-destination", target: text("次へ"), channel: "email" } as const;

  it("is added for a link that goes on, once per path", () => {
    const added = addHandler(recipe, page(), handler);
    if (!added.ok) throw new Error(added.reason);
    expect(added.recipe.handlers).toEqual([{ ...handler, path: "/direct/U102.do" }]);
    expect(addHandler(added.recipe, page(), handler)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("is added for a button that issues the code, where nothing else is issued", () => {
    const issue = { ...handler, target: text("発行する") } as const;
    const issuing = page({
      headings: ["ワンタイムパスワード送付先の選択"],
      candidates: [control("c5", "button", "発行する")],
    });
    const added = addHandler(recipe, issuing, issue);
    if (!added.ok) throw new Error(added.reason);
    expect(added.recipe.handlers).toEqual([{ ...issue, path: "/direct/U102.do" }]);
    expect(addHandler(recipe, { ...issuing, title: "領収書の発行" }, issue)).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
  });

  it("is refused where the page or its button does something else", () => {
    expect(addHandler(recipe, page({ headings: ["お知らせ"] }), handler)).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
    expect(addHandler(recipe, page(), { ...handler, target: text("ログアウト") })).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
    expect(addHandler(recipe, page(), { ...handler, target: text("送信") })).toEqual({
      ok: false,
      reason: "not-on-page",
    });
    // No other handler's button may be a link.
    expect(
      addHandler(recipe, page(), { kind: "authenticator", target: text("ログアウト") }),
    ).toEqual({ ok: false, reason: "not-on-page" });
  });
});

// V Point's two pages after its number, as the judge's requests of 2026-12-25 describe them
// (ADR 0092 amendment of 2026-12-25), on a synthetic origin.
describe("the pages of a sign-in that send a code by email", () => {
  const id = (value: string) => ({ by: "id", value }) as const;
  const start = (steps: LoginStep[]) => {
    const built = appendPageSteps(undefined, { pageKind: "sign-in", id: "gen-2", origin, steps });
    if (!built.ok) throw new Error(built.reason);
    return built.recipe;
  };
  const number = start([
    {
      kind: "fill",
      path: "/number",
      effect: "prepare",
      fields: [{ slot: "username", target: id("number") }],
    },
    { kind: "click", path: "/number", target: id("next"), purpose: "advance" },
  ]);
  const { headings: _headings, ...plain } = page();
  const method: LoginObservation = {
    ...plain,
    path: "/method",
    title: "認証方法選択",
    nearButtons: ["本人認証", "登録されているメールアドレスに 認証コードが送信されます"],
    candidates: [
      control("c1", "button", "Eメールで認証する"),
      control("c2", "button", "電話で認証する"),
      control("c3", "button", "戻る"),
    ],
  };
  const send: LoginObservation = {
    ...plain,
    path: "/send",
    title: "確認コード送付",
    nearButtons: ["本人認証", "会員番号", "以下のメールアドレスに認証コードが送信されます"],
    candidates: [control("c1", "button", "認証コードを送信する"), control("c2", "button", "戻る")],
  };
  const mail = { kind: "email-code", target: text("Eメールで認証する") } as const;

  it("names the button that takes a mailed code, and no other", async () => {
    expect(await judge(method, { decision: "challenge", emailCodeButton: "c1" })).toMatchObject({
      status: "ok",
      value: { decision: "challenge", emailCode: mail.target },
      answer: { decision: "challenge", emailCodeButton: "c1" },
    });
    expect(await judge(method, { decision: "challenge", emailCodeButton: "c2" })).toMatchObject({
      status: "ok",
      value: { decision: "challenge" },
      answer: { decision: "challenge", emailCodeButton: "c2" },
    });
    expect(
      await judge(method, { decision: "challenge", emailCodeButton: "c2" }),
    ).not.toHaveProperty("value.emailCode");
  });

  it("names the button that sends the code on a page without a heading", async () => {
    expect(await judge(send, named("c1"))).toMatchObject({
      value: { codeDestination: { target: text("認証コードを送信する"), channel: "email" } },
    });
    expect(await judge(method, named("c1"))).not.toHaveProperty("value.codeDestination");
  });

  it("adds a handler for each to a recipe that only types the username", () => {
    const first = addHandler(number, method, mail);
    if (!first.ok) throw new Error(first.reason);
    const second = addHandler(first.recipe, send, {
      kind: "code-destination",
      target: text("認証コードを送信する"),
      channel: "email",
    });
    if (!second.ok) throw new Error(second.reason);
    expect(second.recipe.handlers).toEqual([
      { ...mail, path: "/method" },
      {
        kind: "code-destination",
        path: "/send",
        target: text("認証コードを送信する"),
        channel: "email",
      },
    ]);
    expect(addHandler(number, method, { ...mail, target: text("電話で認証する") })).toEqual({
      ok: false,
      reason: "not-email-code",
    });
  });

  // The page may follow a password too (amendment of 2026-12-30).
  it("adds the choice of a mailed code to a recipe that signs in with a password", () => {
    const password = start([
      {
        kind: "fill",
        path: "/number",
        effect: "prepare",
        fields: [
          { slot: "username", target: id("number") },
          { slot: "password", target: id("password") },
        ],
      },
      { kind: "click", path: "/number", target: id("next"), purpose: "submit" },
    ]);
    expect(addHandler(password, method, mail)).toMatchObject({
      ok: true,
      recipe: { handlers: [{ ...mail, path: "/method" }] },
    });
  });
});

// SmartEX's page after the password (ADR 0092 amendment of 2026-12-25, issue #2343): it takes
// the code itself, and 「SMS送信」 has it sent.
describe("a page whose own button sends the code its input takes", () => {
  const own = (change: Partial<LoginObservation> = {}) =>
    page({
      path: "/RSV_P/ClientService",
      title: "ワンタイムパスワード入力",
      headings: ["ワンタイムパスワード入力"],
      nearCode: [
        "STEP1で受信したワンタイムパスワードを入力後、「OK 次へ」ボタンを押してください。",
      ],
      candidates: [
        control("c1", "button", "SMS送信", { target: { by: "name", value: "b3" }, group: "f1" }),
        {
          id: "c2",
          role: "tel",
          target: { by: "name", value: "tx01" },
          label: "ワンタイムパスワード *必須",
          maxLength: 6,
          inputMode: "numeric",
          group: "f1",
        },
        control("c3", "button", "OK 次へ", {
          target: { by: "name", value: "b1" },
          transparent: true,
          group: "f1",
        }),
      ],
      ...change,
    });
  const answer = (code: object = {}, destination: object = {}) => ({
    decision: "challenge",
    code: { field: "c2", submit: "c3", source: "sms", ...code },
    codeDestination: { button: "c1", channel: "sms", ...destination },
  });
  const byName = (value: string) => ({ by: "name", value }) as const;
  const sentCode = { field: byName("tx01"), target: byName("b1"), channel: "sms" } as const;
  const codeDestination = { target: byName("b3"), channel: "sms" } as const;

  it("names both, the button that submits the code though it is transparent", async () => {
    expect(await judge(own(), answer())).toMatchObject({
      status: "ok",
      value: { decision: "challenge", sentCode, codeDestination },
    });
  });

  it.each<[string, LoginObservation, object]>([
    ["another channel than the code's", own(), answer({}, { channel: "email" })],
    ["a code without the button that submits it", own(), answer({ submit: undefined })],
    ["the code's own submit button", own(), answer({ submit: "c1" })],
    ["a page that says it sent the code", own({ nearCode: ["SMSを送信しました。"] }), answer()],
    [
      "a second field",
      own({
        candidates: [
          ...own().candidates,
          { id: "c4", role: "tel", target: byName("tel"), label: "電話番号" },
        ],
      }),
      answer(),
    ],
  ])("names no button that sends the code with %s", async (_, observation, result) => {
    const judged = await judge(observation, result as Record<string, unknown>);
    expect(judged).toMatchObject({ status: "ok" });
    expect((judged as { value: object }).value).not.toHaveProperty("codeDestination");
  });

  it("names it on a page for the use of the site its title names, and no other", async () => {
    const using = (title: string) =>
      own({ title, nearCode: ["マイ予約をご利用いただくには、認証コードの入力が必要です。"] });
    const withName = await judge(using("ワンタイムパスワード入力｜マイ予約"), answer());
    expect(withName).toMatchObject({ status: "ok", value: { codeDestination } });
    const other = await judge(using("ワンタイムパスワード入力"), answer());
    expect((other as { value: object }).value).not.toHaveProperty("codeDestination");
  });

  it("is added beside the code's own handler, never without it", () => {
    const built = appendPageSteps(undefined, {
      pageKind: "sign-in",
      id: "gen-2",
      origin,
      steps: [
        {
          kind: "fill",
          path: "/RSV_P/ClientService",
          effect: "prepare",
          fields: [{ slot: "pw", target: byName("pw") }],
        },
        { kind: "click", path: "/RSV_P/ClientService", target: byName("b2"), purpose: "submit" },
      ],
    });
    if (!built.ok) throw new Error(built.reason);
    const typed = { kind: "sent-code", ...sentCode } as const;
    const sends = { kind: "code-destination", ...codeDestination, field: sentCode.field } as const;
    expect(addHandler(built.recipe, own(), sends)).toMatchObject({ ok: false });
    const first = addHandler(built.recipe, own(), typed);
    if (!first.ok) throw new Error(first.reason);
    const second = addHandler(first.recipe, own(), sends);
    if (!second.ok) throw new Error(second.reason);
    expect(second.recipe.handlers).toEqual(
      expect.arrayContaining([
        { ...typed, path: "/RSV_P/ClientService" },
        { ...sends, path: "/RSV_P/ClientService" },
      ]),
    );
    expect(addHandler(first.recipe, own({ nearCode: ["SMSを送信しました。"] }), sends)).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
  });
});
