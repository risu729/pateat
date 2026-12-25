import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, startsOf, uriMatch, harness } = createRuntimeTestHarness(fake);

// A page after the account's username whose only field is marked `new-password`, as Lenovo
// ID's, which changes in place on one path (#2334, ADR 0018 amendment of 2026-12-25).

const words = { title: "Sign in", heading: "Password", field: "Password", button: "Log in" };
const mark = { signInPage: words };
const fill = (slot: string, field: string, change: object = {}) => ({
  kind: "fill" as const,
  path: "/signin",
  fields: [{ slot, target: target(field) }],
  ...change,
});
const click = (button: string, purpose: "advance" | "submit", change: object = {}) => ({
  kind: "click" as const,
  path: "/signin",
  target: target(button),
  purpose,
  ...change,
});
const recipeOf = (revision: number, slots: string[], steps: unknown[]) =>
  parseLoginRecipe({
    version: 1,
    id: "gen-synthetic-new-password",
    revision,
    origin,
    pageKind: "sign-in",
    slots,
    steps,
    maxSubmissions: 2,
  });
const first = [fill("username", "email"), click("next", "advance")];
const emailFirst = recipeOf(1, ["username"], first);
const marked = recipeOf(
  2,
  ["username", "password"],
  [...first, fill("password", "password", mark), click("login", "submit", mark)],
);
const page = (path: string, title: string, candidates: unknown[]) => ({
  ok: true,
  observation: { version: 1, origin, path, language: "en", title, complete: true, candidates },
});
const passwordPage = (button = "Log in") =>
  page("/signin", "Sign in", [
    {
      id: "c1",
      role: "password",
      target: target("password"),
      label: "Password",
      autocomplete: "new-password",
      signInPage: words,
    },
    { id: "c2", role: "button", target: target("login"), label: button },
  ]);
const homePage = page("/home", "Home", [
  { id: "c1", role: "button", target: target("logout"), label: "Sign out" },
]);
const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };

const uris = vi.fn<LiveUriMatcher>(async (_connection, url) => ({
  ok: true as const,
  data: uriMatch({ targetOrigin: new URL(url).origin }),
}));
const reports: LoginReport[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  reports.length = 0;
  Object.assign(fake.state, {
    storage: {},
    session: {},
    badges: {},
    reconnects: [],
    onReconnect: undefined,
    messages: [],
    granted: true,
    pageUrl: "https://login.example/signin",
    onExecute: undefined,
    tabUrls: {},
    incognito: new Set(),
    observed: ["unique", "missing"],
    observedPath: "/signin",
    present: new Set(["email", "next"]),
    unusable: new Set(),
    signIn: {},
    awaited: { ok: true },
    awaitReply: undefined,
    onAwait: undefined,
    executeReply: undefined,
    gone: new Set(),
    extracted: {},
    signs: undefined,
  });
});
afterEach(() => {
  vi.useRealTimers();
  fake.state.signIn = false;
  fake.state.awaitReply = undefined;
  fake.state.executeReply = undefined;
  for (const listener of fake.state.removed.splice(0)) listener(1);
});

type Sent = { step: { kind: string; signInPage?: typeof words } & Record<string, unknown> };
const operations = () =>
  fake.state.messages
    .filter((entry) => entry.type === "login.execute")
    .map((entry) => (entry as unknown as { operation: Sent }).operation.step);
const nameOf = (step: Sent["step"]) =>
  `${step.kind}:${
    (step["target"] as { value: string } | undefined)?.value ??
    (step["fields"] as { target: { value: string } }[])[0]!.target.value
  }`;
const executed = () => operations().map(nameOf);
const status = () =>
  (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
async function until(check: () => boolean, maxMs = 200_000) {
  for (let spent = 0; !check(); spent += 100) {
    if (spent > maxMs) throw new Error(`Not reached: ${JSON.stringify(status())}`);
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  }
}
const ended = () =>
  status()?.["settled"] === true ||
  ["blocked", "authenticated", "watching"].includes(String(status()?.["state"]));

function start(recipe: LoginRecipe, generate: LoginGeneration["generate"]) {
  const service = {
    available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
    generate: vi.fn<LoginGeneration["generate"]>(generate),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async (_id, _revision, _route, { path }) =>
      path === "/home"
        ? { verdict: "signed-in", target: target("logout") }
        : { verdict: "unclear" },
    ),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
  };
  const h = harness(
    { siteDefaults: [], bindings: [] },
    {
      allowedOrigins: [],
      uris,
      username: true,
      custom: [],
      generation: service,
      report: (value: LoginReport) => reports.push(value),
    },
  );
  h.recipes.recipe.mockResolvedValue(recipe);
  h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
  return { h, service };
}
/** The site: Next shows the password page in place, and its button signs in. */
function site({ newPassword = true, signsIn = true } = {}) {
  fake.state.onExecute = async (message) => {
    const name = nameOf((message["operation"] as Sent).step);
    if (name === "click:next") {
      fake.state.present = new Set(["password", "login"]);
      fake.state.signIn = newPassword ? { newPassword: true } : {};
      fake.state.extracted = { login: passwordPage(), "signed-in": passwordPage() };
    }
    if (name === "click:login" && signsIn) {
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.signIn = {};
      fake.state.extracted = { "signed-in": homePage };
    }
  };
}
const answering = (next: () => { h: ReturnType<typeof harness> }) =>
  (async () => {
    next().h.recipes.recipe.mockResolvedValue(marked);
    return { outcome: "recipe" as const, recipe: marked };
  }) satisfies LoginGeneration["generate"];

describe("the page after the username whose only field is marked new-password (#2334)", () => {
  it("is sent to the service and signed in on, each step sent with its mark", async () => {
    site();
    const run: ReturnType<typeof start> = start(
      emailFirst,
      answering(() => run),
    );
    expect(await run.h.hello()).toEqual({ ok: true });
    await until(() => status()?.["state"] === "authenticated");
    expect(executed()).toEqual(["fill:email", "click:next", "fill:password", "click:login"]);
    expect(run.service.generate).toHaveBeenCalledTimes(1);
    expect(run.service.generate.mock.calls[0]![0]).toMatchObject({
      base: { recipeId: emailFirst.id, revision: 1 },
      observation: passwordPage().observation,
      slots: [{ id: "password" }],
    });
    // The page is read again by the same rule while each step waits and as it runs.
    expect(operations().map((step) => step.signInPage)).toEqual([
      undefined,
      undefined,
      words,
      words,
    ]);
    expect(
      fake.state.messages
        .filter((entry) => entry.type === "login.await")
        .map(
          (entry) => (entry as unknown as { readiness: { signInPage?: typeof words } }).readiness,
        )
        .map(({ signInPage }) => signInPage),
    ).toEqual([undefined, undefined, words, words]);
    // No keyboard the page draws is pressed for it.
    expect(
      fake.state.messages.filter((entry) => entry.type === "login.execute" && "pressKeys" in entry),
    ).toHaveLength(1);
  });

  it("is not sent when its words are not those of a sign-in page", async () => {
    site({ newPassword: false });
    const run = start(emailFirst, async () => ({ outcome: "abstained", reason: "ambiguous" }));
    await run.h.hello();
    await until(ended);
    expect(run.service.generate).not.toHaveBeenCalled();
    expect(executed()).toEqual(["fill:email", "click:next"]);
    expect(status()?.["state"]).not.toBe("authenticated");
  });

  it("is not sent when the login typed another value than the username before it", async () => {
    site();
    const other = recipeOf(1, ["username"], [...first, click("more", "advance")]);
    fake.state.present = new Set(["email", "next", "more"]);
    const act = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await act(message, tabId);
      if (nameOf((message["operation"] as Sent).step) === "click:next")
        fake.state.present = new Set(["more"]);
      else fake.state.present = new Set(["password", "login"]);
    };
    const run = start(other, async () => ({ outcome: "abstained", reason: "ambiguous" }));
    await run.h.hello();
    await until(ended);
    expect(run.service.generate).not.toHaveBeenCalled();
    expect(executed()).not.toContain("fill:password");
  });
});

describe("a stored step of such a page", () => {
  const never: LoginGeneration["generate"] = async () => {
    throw new Error("No request expected");
  };
  it("signs in again without a request", async () => {
    site();
    const run = start(marked, never);
    await run.h.hello();
    await until(() => status()?.["state"] === "authenticated");
    expect(run.service.generate).not.toHaveBeenCalled();
    expect(executed()).toEqual(["fill:email", "click:next", "fill:password", "click:login"]);
  });

  it("types nothing on a page that creates an account, and is no page to repair", async () => {
    site();
    fake.state.awaitReply = (readiness) =>
      "signInPage" in readiness ? { ok: false, reason: "timeout", miss: "not-sign-in" } : undefined;
    const run = start(marked, never);
    await run.h.hello();
    await until(ended);
    expect(executed()).toEqual(["fill:email", "click:next"]);
    expect(run.service.generate).not.toHaveBeenCalled();
    expect(status()?.["state"]).toBe("blocked");
    expect(reports).toContainEqual(
      expect.objectContaining({
        type: "attempt",
        state: "retryable",
        cause: "elements-timeout",
        reason: "not-sign-in",
      }),
    );
  });

  it("presses nothing once the fill found other words", async () => {
    site();
    const act = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await act(message, tabId);
      fake.state.executeReply =
        nameOf((message["operation"] as Sent).step) === "fill:password"
          ? {
              ok: false,
              reason: "structural-mismatch",
              detail: "not-sign-in",
              mutation: "none",
            }
          : undefined;
    };
    const run = start(marked, never);
    await run.h.hello();
    await until(ended);
    expect(executed()).not.toContain("click:login");
    expect(status()?.["state"]).toBe("blocked");
  });

  it("ends without a second password after the site refused the first", async () => {
    site({ signsIn: false });
    const act = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await act(message, tabId);
      if (nameOf((message["operation"] as Sent).step) === "click:login")
        fake.state.signs = { ...quiet, alert: true };
    };
    const run = start(marked, never);
    await run.h.hello();
    await until(ended);
    expect(executed()).toEqual(["fill:email", "click:next", "fill:password", "click:login"]);
    expect(status()?.["state"]).not.toBe("authenticated");
    expect(status()).toMatchObject({ failureShown: true, stepIndex: 3 });
  });

  it.each([
    ["types nothing by a stored step", marked],
    ["sends no page", emailFirst],
  ])("%s in a frame of the tab's page", async (_name, recipe) => {
    site();
    const top = "https://portal.example/account";
    fake.state.tabUrls = { 1: top };
    const run = start(recipe, never);
    expect(
      await run.h.hello({ frameId: 3, documentId: "frame-one", tab: { id: 1, url: top } }),
    ).toEqual({ ok: true });
    await until(ended);
    expect(executed()).toEqual(["fill:email", "click:next"]);
    expect(run.service.generate).not.toHaveBeenCalled();
    const refused = reports.filter((entry) => "cause" in entry && entry.cause === "not-sign-in");
    expect(refused.length > 0).toBe(recipe === marked);
  });
});
