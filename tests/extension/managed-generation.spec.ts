import { expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoginRecipeDocument } from "../../packages/contracts/src/index";
import { launch, publishSettings, site, startHost } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// The analysis of a new site in the managed build (ADR 0093), with a local stand-in for Claude.

type Prompt = {
  task?: string;
  observation: { headings: string[]; candidates: { id: string; target: { value: string } }[] };
};

/** Answers for the two pages below, and keeps what the service sent. */
function syntheticClaude() {
  const prompts: Prompt[] = [];
  function answer(path: string, payload: string): unknown {
    if (path === "/v1/oauth/token")
      return { access_token: "synthetic-access-token", token_type: "Bearer", expires_in: 600 };
    const { messages } = JSON.parse(payload) as {
      messages: { content: string | { text?: string }[] }[];
    };
    const prompt = messages
      .flatMap(({ content }) =>
        typeof content === "string" ? [content] : content.map(({ text = "" }) => text),
      )
      .filter((text) => text.startsWith("{"))
      .map((text) => JSON.parse(text) as Prompt)
      .find(({ task }) => task !== undefined);
    if (!prompt) throw new Error("No synthetic prompt found");
    prompts.push(prompt);
    const named = (value: string) =>
      prompt.observation.candidates.find(({ target }) => target.value === value)!.id;
    const result =
      prompt.task === "generate"
        ? {
            decision: "plan",
            pageKind: "sign-in",
            irreversible: "no",
            fields: [
              { slot: "username", candidate: named("account") },
              { slot: "password", candidate: named("password") },
            ],
            action: { candidate: named("login"), purpose: "submit" },
          }
        : { decision: "signed-in", marker: named("sign-out") };
    return {
      id: "msg_synthetic",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [{ type: "text", text: JSON.stringify({ result }) }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
  }
  return { answer, prompts };
}

test("the managed build has a new site analysed without naming the account", async () => {
  const claude = syntheticClaude();
  const service = await startSyncService({ claude: claude.answer });
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-generation-"));
  let context: BrowserContext | undefined;
  try {
    await publishSettings(service);
    context = await launch(profile, host.port);
    const submitted: string[] = [];
    await context.route(`${site}/**`, (route) => {
      const posted = route.request().method() === "POST";
      if (posted) submitted.push(route.request().postData() ?? "");
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><title>Synthetic</title>${
          posted
            ? '<h1>Hello synthetic user</h1><button id="sign-out">Sign out</button>'
            : `<h1>Not synthetic user?</h1>
              <form method="post" action="/home">
                <label>Username<input id="account" name="account" autocomplete="username"></label>
                <label>Password<input id="password" name="password" type="password"></label>
                <button id="login">Sign in</button>
              </form>`
        }</html>`,
      });
    });
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    await expect(page.locator("#sign-out")).toBeVisible({ timeout: 15_000 });
    expect(submitted).toEqual(["account=synthetic+user&password=synthetic+password"]);
    // The signed-in page is judged too, and its marker learned into the stored recipe.
    await expect
      .poll(
        async () => {
          const response = await service.request("/v1/recipes");
          const { changes } = (await response.json()) as {
            changes: { recipe?: LoginRecipeDocument }[];
          };
          return changes.flatMap(({ recipe }) => recipe?.layouts.map((each) => each.completion));
        },
        { timeout: 15_000 },
      )
      .toMatchObject([[{ target: { by: "id", value: "sign-out" } }]]);
    expect(claude.prompts.map(({ task }) => task)).toEqual(["generate", "judge-sign-in"]);
    // The username is hidden from both pages, not only left out of them.
    expect(claude.prompts.map(({ observation }) => observation.headings)).toEqual([
      ["Not [account]?"],
      ["Hello [account]"],
    ]);
    expect(JSON.stringify(claude.prompts)).not.toContain("synthetic user");
    expect(JSON.stringify(claude.prompts)).not.toContain("synthetic password");
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});
