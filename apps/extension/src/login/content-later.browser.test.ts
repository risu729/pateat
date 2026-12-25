import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLoginContent } from "./content";
import { LOGIN_STEP_WAIT_MS } from "./wire";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, replies } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  replies: [] as ((message: Record<string, unknown>) => unknown)[],
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
// The background answers each announcement with the next queued reply.
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.detail.authorize") return true;
    return (replies.shift() ?? (() => ({ ok: false, reason: "stale-document" })))(message);
  },
}));

const start = location.pathname;
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  replies.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", start);
});

const starts = [
  { path: "/signin", require: "writable", targets: [{ by: "name", value: "email" }] },
  {
    path: "/signin/password",
    require: "writable",
    targets: [{ by: "name", value: "password" }],
    later: true,
  },
];
const refused = () => ({ ok: false, reason: "form-not-ready", starts });
const emailPage = `<main><form><label>Email <input type="email" name="email"></label>
  <button type="submit">Continue with email</button></form></main>`;
const passwordPage = `<main><form><label>Email <input type="text" name="email" readonly
  value="me@example.com"></label><label>Password <input type="password" name="password"
  autocomplete="current-password"></label><button type="submit">Sign in</button></form></main>`;
/** The announcements that reported a ready step, by path. */
const announced = () =>
  sent.flatMap((message) =>
    message["start"] ? [(message["start"] as { path: string }).path] : [],
  );

describe("a single-page sign-in that shows its next step in place (ADR 0049)", () => {
  it("announces the later step once the same document moves to its path", async () => {
    history.replaceState(null, "", "/signin");
    document.body.innerHTML = emailPage;
    // The first announcement learns the starts; the email step's login then runs and ends,
    // as a login stopped there does, and the page announces again with no start.
    replies.push(refused, () => ({ ok: true }), refused);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(announced()).toEqual(["/signin"]);
    const token = sent[0]!["token"];
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.status", token, state: "blocked", stepIndex: 1 },
        { id: "synthetic-extension" },
        () => undefined,
      );
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(3);
    // The person presses the button; the app renders the password step in one change.
    history.pushState(null, "", "/signin/password");
    document.body.innerHTML = passwordPage;
    await vi.advanceTimersByTimeAsync(300);
    expect(announced()).toEqual(["/signin", "/signin/password"]);
  });

  it("does not announce the same step again while it stays on its path", async () => {
    history.replaceState(null, "", "/signin/password");
    document.body.innerHTML = passwordPage;
    // The first announcement learns the starts; a watched login's reply to the step's
    // announcement keeps the page watching with the step announced.
    replies.push(refused, () => ({ ok: true, starts }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(announced()).toEqual(["/signin/password"]);
    document.querySelector("label")!.append(" ");
    await vi.advanceTimersByTimeAsync(300);
    expect(announced()).toEqual(["/signin/password"]);
  });
});

describe("a one-page form shown with its password input alone (ADR 0049)", () => {
  const partialStarts = [
    {
      path: "/remembered",
      require: "writable",
      targets: [{ by: "name", value: "password" }],
      later: true,
      absent: [{ by: "name", value: "identifier" }],
    },
  ];
  const password = `<label>Password <input type="password" name="password"
    autocomplete="current-password"></label>`;
  /** The paths announced as ready on a page with `form` inside its form and `outside` after it. */
  async function announcedOn(form: string, outside = "") {
    history.replaceState(null, "", "/remembered");
    document.body.innerHTML = `<main><h1>Welcome back</h1><form>${form}
      <button type="submit">Log in</button></form>${outside}</main>`;
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: partialStarts }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300);
    return announced();
  }

  it("announces the password input alone, beside the account the site shows", async () => {
    expect(await announcedOn(`<p>me@example.com</p>${password}`)).toEqual(["/remembered"]);
  });

  it("does not announce it while the input the step drops shows writable", async () => {
    expect(
      await announcedOn(password, `<input type="text" name="identifier" aria-label="Email">`),
    ).toEqual([]);
  });

  it("does not announce it while another text input shares the password's form", async () => {
    expect(
      await announcedOn(`<input type="text" name="login" aria-label="Email">${password}`),
    ).toEqual([]);
    // After the step wait, the page reports for the log which check refused it.
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS);
    const report = sent.find((message) => message["shown"]);
    expect(report?.["shown"]).toMatchObject({
      path: "/remembered",
      later: { steps: 1, partial: 1, miss: "form-input" },
    });
  });

  it("announces it beside a hidden or read-only input the step drops", async () => {
    expect(
      await announcedOn(`<input type="hidden" name="identifier" value="me@example.com">
        <input type="text" name="identifier" readonly value="me@example.com">${password}`),
    ).toEqual(["/remembered"]);
  });

  it("announces a password input outside any form beside a page's search box", async () => {
    history.replaceState(null, "", "/remembered");
    document.body.innerHTML = `<header><input type="search" aria-label="Search">
      <input type="text" name="q" aria-label="Search courses"></header>
      <main><p>me@example.com</p>${password}<button>Log in</button></main>`;
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: partialStarts }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300);
    expect(announced()).toEqual(["/remembered"]);
  });

  it("does not announce it on a form marked for a new password", async () => {
    expect(
      await announcedOn(`<input type="password" name="password" autocomplete="new-password"
        aria-label="Password">`),
    ).toEqual([]);
    uninstall?.();
    sent.length = 0;
    expect(
      await announcedOn(`${password}<input type="password" name="confirm"
        autocomplete="new-password" aria-label="Confirm password">`),
    ).toEqual([]);
    // Without a form, a new-password input elsewhere outside a form stops it too.
    uninstall?.();
    sent.length = 0;
    history.replaceState(null, "", "/remembered");
    document.body.innerHTML = `<main>${password}<input type="password" name="confirm"
      autocomplete="new-password" aria-label="Confirm password"></main>`;
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: partialStarts }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300);
    expect(announced()).toEqual([]);
  });
});

describe("a secret question's answer under the question the owner confirmed (ADR 0061)", () => {
  const questionPage = `<main><form><p>秘密の質問：母親の旧姓は？</p>
    <input type="text" id="answer"><button id="question-next" type="submit">次へ</button></form></main>`;
  const target = { by: "id", value: "answer" };
  /** Sends `message` with the document's token and returns the content script's answer. */
  async function command(message: Record<string, unknown>) {
    const token = sent[0]!["token"];
    const reply: { answer?: unknown } = {};
    const respond = (value: unknown) => {
      reply.answer = value;
    };
    for (const listener of listeners)
      listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, respond);
    // Typing paces its keystrokes, so the fill answers after some fake time.
    for (let spent = 0; spent < 20_000; spent += 100) {
      if ("answer" in reply) break;
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
    return reply.answer;
  }
  async function install() {
    history.replaceState(null, "", "/question");
    document.body.innerHTML = questionPage;
    replies.push(refused);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
  }
  const answer = () => (document.getElementById("answer") as HTMLInputElement).value;

  it("finds the field whose confirmed question the page shows as a whole question", async () => {
    await install();
    expect(
      await command({
        type: "login.detail.question",
        path: "/question",
        target,
        names: [{ name: "好きな食べ物は" }, { question: "母親の旧姓は" }],
      }),
    ).toEqual({ ok: true, index: 1 });
    // A question worded otherwise is not the stored one, nor is the label before it.
    expect(
      await command({
        type: "login.detail.question",
        path: "/question",
        target,
        names: [{ question: "母の旧姓は" }, { question: "秘密の質問" }],
      }),
    ).toEqual({ ok: true });
  });

  it("fills the answer while the page still shows the confirmed question, and never otherwise", async () => {
    await install();
    const fill = (question: { name: string } | { question: string }) =>
      command({
        type: "login.detail.fill",
        fillId: "90000000-0000-4000-8000-000000000001",
        expiresAt: Date.now() + 60_000,
        origin: location.origin,
        submit: { by: "id", value: "question-next" },
        path: "/question",
        fields: [{ target, value: "synthetic answer", secret: "answer", question }],
      });
    expect(await fill({ question: "母の旧姓は" })).toEqual({ ok: false });
    // A part of the question is not the question.
    expect(await fill({ question: "母親の旧姓" })).toEqual({ ok: false });
    expect(answer()).toBe("");
    expect(await fill({ question: "母親の旧姓は" })).toEqual({ ok: true });
    expect(answer()).toBe("synthetic answer");
  });
});

describe("a document carrying a login that routes in place (ADR 0027)", () => {
  const status = (token: unknown, state: string, outcome?: string) => {
    for (const listener of listeners)
      listener(
        {
          version: 1,
          type: "login.status",
          token,
          state,
          stepIndex: 1,
          ...(outcome ? { outcome } : {}),
        },
        { id: "synthetic-extension" },
        () => undefined,
      );
  };
  const moves = () => sent.filter((message) => message["type"] === "login.document.moved");

  it("reports each move to another path while its login has not ended, as Duolingo's /learn", async () => {
    history.replaceState(null, "", "/");
    document.body.innerHTML = "<main><p>Welcome</p></main>";
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    // No login yet: a route is the page's own business.
    history.pushState(null, "", "/courses");
    await vi.advanceTimersByTimeAsync(100);
    expect(moves()).toEqual([]);
    const token = sent[0]!["token"];
    status(token, "reconciling", "unknown-submit");
    history.pushState(null, "", "/learn");
    await vi.advanceTimersByTimeAsync(100);
    expect(moves()).toEqual([{ version: 1, type: "login.document.moved", token }]);
    // A query or fragment change keeps the path.
    history.pushState(null, "", "/learn?tab=home#top");
    await vi.advanceTimersByTimeAsync(100);
    expect(moves()).toHaveLength(1);
    status(token, "authenticated");
    history.pushState(null, "", "/profile");
    await vi.advanceTimersByTimeAsync(100);
    expect(moves()).toHaveLength(1);
  });
});

describe("a chooser's path that shows a sign-in form instead of its list (ADR 0041 section 6)", () => {
  it("reports what the list's buttons missed, for its repair as a form (#1248)", async () => {
    const verify = { by: "text", value: "Verify" };
    history.replaceState(null, "", "/signin");
    document.body.innerHTML = `<main><form><label>User Name <input type="text" name="user"
      autocomplete="username"></label><label>Password <input type="password" name="password"
      autocomplete="current-password"></label><button type="submit">Sign In</button></form></main>`;
    const list = [{ path: "/signin", require: "clickable", targets: [verify], accounts: true }];
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: list }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300 + LOGIN_STEP_WAIT_MS);
    const report = sent.find((message) => message["shown"]);
    expect(report?.["shown"]).toMatchObject({ path: "/signin", miss: { missing: [verify] } });
    expect(report?.["shown"]).not.toHaveProperty("accounts");
  });
});

describe("a start page that shows a remembered account's card (ADR 0028, 2026-12-24)", () => {
  const card = (more = "") => `<main><section><h2>Log into Muse</h2><span>Taro Yamada</span>
    <button>Log in</button><button>Use another account</button></section>${more}</main>`;
  // The report that only controls show (`opens`) is `content-opens.browser.test.ts`'s.
  const shownHere = () =>
    sent.flatMap((message) => {
      const shown = message["shown"] as Record<string, unknown> | undefined;
      return shown && !shown["opens"] ? [shown] : [];
    });
  const report = async (html: string, watched: unknown[] = starts) => {
    history.replaceState(null, "", "/signin");
    document.body.innerHTML = html;
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: watched }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS - 100);
    expect(shownHere()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    return shownHere();
  };

  it("reports its names once, after the step wait", async () => {
    const reports = await report(card());
    expect(reports).toMatchObject([
      { path: "/signin", accounts: true, miss: { missing: [{ by: "name", value: "email" }] } },
    ]);
    expect((reports[0] as { names: string[] }).names).toContain("Taro Yamada");
    document.querySelector("main")!.append(document.createElement("p"));
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS * 2);
    expect(sent.filter((message) => message["shown"])).toHaveLength(1);
  });

  it.each([
    ["without a control for another account", card().replace("Use another account", "Help")],
    ["with one that adds an account", card().replace("Use another", "Add another")],
    ["beside an account's input", card('<input type="email" name="user">')],
  ])("reports no name %s", async (_, html) => {
    const reports = await report(html);
    expect(reports.filter((shown) => (shown as { names?: string[] }).names)).toEqual([]);
  });

  it.each([
    ["a list stored for a card it reported", card(), ["/signin"]],
    ["no list that already showed when its login ended", undefined, []],
  ])("the document a login ended in starts %s", async (_, html, started) => {
    const list = [
      {
        path: "/signin",
        require: "clickable",
        targets: [{ by: "text", value: "Use another account" }],
        accounts: true,
      },
    ];
    history.replaceState(null, "", "/signin");
    document.body.innerHTML = html ? "<main><h1>Your studio</h1></main>" : card();
    replies.push(() => ({ ok: true }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const command = (message: Record<string, unknown>) => {
      for (const listener of listeners)
        listener({ version: 1, ...message }, { id: "synthetic-extension" }, () => undefined);
    };
    const loggedIn = (watched: unknown[]) => () => ({
      ok: false,
      reason: "logged-in",
      starts: watched,
    });
    replies.push(loggedIn(html ? starts : list));
    command({
      type: "login.status",
      token: sent[0]!["token"],
      state: "authenticated",
      stepIndex: 1,
    });
    await vi.advanceTimersByTimeAsync(200);
    if (html) {
      // Signed out in place: the card is reported, and stored as a list meanwhile.
      document.body.innerHTML = html;
      await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS + 1_000);
      expect(sent.filter((message) => message["shown"])).toHaveLength(1);
      replies.push(loggedIn(list));
      command({ type: "login.reconnect" });
    }
    await vi.advanceTimersByTimeAsync(1_000);
    expect(announced().slice(0, 1)).toEqual(started);
  });

  it.each([
    ["a card", card()],
    ["a form the recipe does not know", '<form><input type="password" name="pin"></form>'],
  ])(
    "does not log in again on what a login left showing after %s was reported",
    async (_, html) => {
      expect(await report(html)).toHaveLength(1);
      const status = (state: string) => {
        for (const listener of listeners)
          listener(
            { version: 1, type: "login.status", token: sent[0]!["token"], state, stepIndex: 0 },
            { id: "synthetic-extension" },
            () => undefined,
          );
      };
      // The form shows late, its login runs, and it still shows once the login ended.
      replies.push(() => ({ ok: true }));
      document.body.innerHTML = '<form><input name="email"><button>Next</button></form>';
      await vi.advanceTimersByTimeAsync(1_000);
      expect(announced()).toEqual(["/signin"]);
      status("executing");
      replies.push(() => ({ ok: false, reason: "logged-in", starts }));
      status("authenticated");
      await vi.advanceTimersByTimeAsync(1_000);
      document.body.append(document.createElement("p"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(announced()).toEqual(["/signin"]);
    },
  );

  it.each([
    ["a remembered account's card", card(), true],
    ["a form the recipe does not know", '<form><input type="password" name="pin"></form>', false],
  ])("reports %s again after Log in now", async (_, html, named) => {
    expect(await report(html)).toHaveLength(1);
    const reconnect = async (fresh: boolean) => {
      replies.push(() => ({ ok: false, reason: "form-not-ready", starts }));
      for (const listener of listeners)
        listener(
          { version: 1, type: "login.reconnect", ...(fresh ? { fresh } : {}) },
          { id: "synthetic-extension" },
          () => undefined,
        );
      await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS + 1_000);
      return shownHere();
    };
    expect(await reconnect(false)).toHaveLength(1);
    const reports = await reconnect(true);
    expect(reports).toHaveLength(2);
    expect("names" in (reports[1] as object)).toBe(named);
  });

  it("reports nothing where no first step is watched on the path", async () => {
    expect(await report(card(), [{ ...starts[0], path: "/login" }])).toEqual([]);
  });
});

describe("a start page whose first step's target names another kind of element (ADR 0041)", () => {
  const ember = { by: "id", value: "ember9" };
  const shown = async (html: string, clicked = false) => {
    history.replaceState(null, "", "/login");
    document.body.innerHTML = html;
    const watched = [
      { path: "/login", require: "writable", targets: [ember] },
      ...(clicked ? [{ path: "/login", require: "clickable", targets: [ember] }] : []),
    ];
    replies.push(() => ({ ok: false, reason: "form-not-ready", starts: watched }));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300 + LOGIN_STEP_WAIT_MS);
    return sent.find((message) => message["shown"])?.["shown"];
  };

  it("reports a link where the recipe filled an input as missed, so it is repaired (#1847)", async () => {
    // Ember's per-load ID moved from the input to a link on another load.
    expect(
      await shown(`<main><form><label>Email or Username <input type="text" name="login-id"></label>
        <button type="button">Continue</button></form><a id="ember9" href="/signup">Create an
        account</a></main>`),
    ).toMatchObject({ path: "/login", miss: { missing: [ember] } });
  });

  it("does not report an input that is only read-only yet, as on a slow page", async () => {
    expect(
      await shown(`<main><form><label>Email or Username <input type="text" name="login-id"></label>
        <input type="text" id="ember9" readonly><button type="button">Continue</button></form>
        </main>`),
    ).toMatchObject({ path: "/login", miss: { missing: [] } });
  });

  it("does not report it where another layout's step clicks it, as a slow page's button", async () => {
    expect(
      await shown(
        `<main><form><label>Email or Username <input type="text" name="login-id"></label>
        <button type="button" id="ember9" disabled>Continue</button></form></main>`,
        true,
      ),
    ).toMatchObject({ path: "/login", miss: { missing: [] } });
  });
});
