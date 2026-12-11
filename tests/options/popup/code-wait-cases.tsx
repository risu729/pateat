import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { PopupPageContext } from "./context";

// The page section while the tab's login waits for a code sent to the person, and once a
// code came that was not typed (ADR 0092, delivery 7). Synthetic statuses only; no code
// ever reaches the popup.
export function registerPopupCodeWaitCases({
  store,
  mount,
  POLL_MS,
  fakePolls,
  onPage,
  lineText,
  pageLines,
}: PopupPageContext) {
  test("the page section says what the login waits for, and Stop waiting stops it", async () => {
    const { client } = store();
    const expires = Date.now() + 9 * 60_000 + 30_000;
    const choices = onPage({
      recipe: "page",
      login: { state: "executing" },
      codeWait: { channel: "email", expires },
    });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    await expect
      .poll(() => lineText("code-wait"))
      .toBe("Waiting for the code sent by email — 10 minutes left");
    // In place of "Logging in…".
    expect(pageLines()).toEqual([
      ["popup-page-recipe", "This site has a recipe for this page."],
      ["popup-page-code-wait", "Waiting for the code sent by email — 10 minutes left"],
    ]);
    choices.stopCodeWait.mockImplementation(async () => {
      choices.status.mockResolvedValue({
        ok: true,
        origin: "https://bank.example",
        recipe: "page",
        login: { state: "watching", outcome: "challenge" },
      });
      return { ok: true };
    });
    await page.getByRole("button", { name: "Stop waiting" }).click();
    expect(choices.stopCodeWait).toHaveBeenCalledExactlyOnceWith(7);
    // The status is read again at once, not at the next poll.
    await expect
      .poll(() => lineText("login"))
      .toBe("Waiting for you to finish the site's other step, such as a code.");
    expect(document.querySelector("#popup-page-code-wait")).toBeNull();
    expect(document.querySelector("#popup-stop-code-wait")).toBeNull();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(choices.stopCodeWait).toHaveBeenCalledOnce();
  });

  test("the minutes left move on with the clock while the status stays the same", async () => {
    const { client } = store();
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
      shouldAdvanceTime: true,
    });
    const choices = onPage({
      recipe: "page",
      login: { state: "executing" },
      codeWait: { channel: "sms", expires: Date.now() + 2 * 60_000 - 1000 },
    });
    await mount(client, "https://bank.example/verify", choices);
    await expect
      .poll(() => lineText("code-wait"))
      .toBe("Waiting for the code sent by SMS — 2 minutes left");
    await vi.advanceTimersByTimeAsync(60_000);
    await expect
      .poll(() => lineText("code-wait"))
      .toBe("Waiting for the code sent by SMS — 1 minute left");
  });

  test("a code that came and was not typed is said once and stays while the popup is open", async () => {
    const { client } = store();
    const choices = onPage({
      recipe: "page",
      login: { state: "watching", outcome: "challenge" },
      codeNotice: { channel: "email", reason: "recipient-differs" },
    });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    const said =
      "A code arrived by email but Pateat did not type it: it was sent to another address than this account's.";
    await expect.poll(() => lineText("code-notice")).toBe(said);
    // The worker gives it to one read only; the next has none.
    choices.status.mockResolvedValue({
      ok: true,
      origin: "https://bank.example",
      recipe: "page",
      login: { state: "watching", outcome: "challenge" },
    });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(choices.status.mock.calls.length).toBeGreaterThan(1);
    expect(lineText("code-notice")).toBe(said);
    expect(document.querySelector("#popup-stop-code-wait")).toBeNull();
  });
}
