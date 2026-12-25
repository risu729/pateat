import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { createDefaultSettings } from "../../../packages/contracts/src/index";
import type { PopupPageContext } from "./context";

// The page section while the tab's login waits for a code sent to the person, and once a
// code came that was not typed (ADR 0092, delivery 7). Synthetic statuses only; no code
// ever reaches the popup.
export function registerPopupCodeWaitCases({
  saved,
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
  test("with the page section hidden, the wait and its Stop still show (ADR 0092)", async () => {
    const hidden = { ...createDefaultSettings(), popupPageSection: false };
    const { client } = store(saved(0, hidden));
    const choices = onPage({ recipe: "page", login: { state: "executing" } });
    const expires = Date.now() + 4 * 60_000 + 30_000;
    choices.pauseState.mockResolvedValue({ ok: true, codeWait: { channel: "any", expires } });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    await expect
      .poll(() => lineText("code-wait"))
      .toBe("Waiting for the code sent by email or SMS — 5 minutes left");
    // Only the wait: the page's status is never asked for.
    expect(pageLines()).toEqual([
      ["popup-page-code-wait", "Waiting for the code sent by email or SMS — 5 minutes left"],
    ]);
    expect(choices.status).not.toHaveBeenCalled();
    expect(page.getByRole("link", { name: "Open the detailed log" }).query()).toBeNull();
    choices.stopCodeWait.mockImplementation(async () => {
      choices.pauseState.mockResolvedValue({ ok: true });
      return { ok: true };
    });
    await page.getByRole("button", { name: "Stop waiting" }).click();
    expect(choices.stopCodeWait).toHaveBeenCalledExactlyOnceWith(7);
    // The pause state is read again at once, and the wait is gone with its section.
    await expect.poll(() => document.querySelector("#popup-stop-code-wait")).toBeNull();
    expect(document.querySelector("#popup-page-code-wait")).toBeNull();
    expect(page.getByRole("heading", { name: "This page" }).query()).toBeNull();
  });

  // A link from another domain (ADR 0092 amendment of 2026-12-24).
  const offer = {
    id: "0197f0c4-5c1e-7a52-9d3b-000000000001",
    host: "app.bank.example",
    site: "bank.example",
    sender: "mail.sender.example",
  };
  const asks = () => ({
    recipe: "page" as const,
    login: { state: "watching", outcome: "challenge" },
    codeWait: {
      channel: "email" as const,
      kind: "link" as const,
      expires: Date.now() + 9 * 60_000,
      offer,
    },
  });
  /** The status once the press was answered: the offer is gone. */
  const answered = {
    ok: true,
    origin: "https://bank.example",
    recipe: "page",
    login: { state: "watching", outcome: "challenge" },
  } as const;
  const openButton = () => page.getByRole("button", { name: "Open the sign-in link" });
  const alwaysButton = () => page.getByRole("button", { name: "Always open from this sender" });
  const message = () => document.querySelector("#popup-message")?.textContent;

  test("a sign-in link from another domain is asked about by its whole domain, and opens at the press", async () => {
    const { client } = store();
    const choices = onPage(asks());
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    const line =
      "A sign-in link for app.bank.example arrived from mail.sender.example. Pateat opens it only if you say so.";
    await expect.poll(() => lineText("link-offer")).toBe(line);
    // In place of the waiting line; both buttons are described by it, and by what Always does.
    expect(document.querySelector("#popup-page-code-wait")).toBeNull();
    await expect.element(openButton()).toHaveAccessibleDescription(line);
    await expect
      .element(alwaysButton())
      .toHaveAccessibleDescription(
        `${line} With Always open, Pateat opens sign-in links for bank.example from mail.sender.example without asking, on all your devices. It opens a link from anyone who can send mail from this domain. You can undo this in Settings.`,
      );
    await expect.element(page.getByRole("button", { name: "Stop waiting" })).toBeVisible();
    expect(choices.openLinkOffer).not.toHaveBeenCalled();
    const opened = Promise.withResolvers<{ ok: true }>();
    choices.openLinkOffer.mockImplementation(async () => {
      const response = await opened.promise;
      choices.status.mockResolvedValue(answered);
      return response;
    });
    await openButton().click();
    // While it opens, the pressed button keeps focus and no button takes another press.
    await expect.element(openButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(openButton()).toHaveFocus();
    await alwaysButton().click({ force: true });
    opened.resolve({ ok: true });
    await expect.poll(message).toBe("Pateat opened the sign-in link.");
    expect(choices.openLinkOffer).toHaveBeenCalledExactlyOnceWith({
      tabId: 7,
      offer: offer.id,
      site: "bank.example",
      sender: "mail.sender.example",
      always: false,
    });
    await expect.poll(() => document.querySelector("#popup-open-link-offer")).toBeNull();
    // The result removed the pressed button, so focus moved to the result line.
    await expect.poll(() => document.activeElement?.id).toBe("popup-message");
  });

  test.for([
    [
      "saved",
      { ok: true, saved: true },
      "Pateat opened the sign-in link and will open those from mail.sender.example without asking.",
    ],
    [
      "not saved",
      { ok: true, saved: false },
      "Pateat opened the sign-in link but could not save your choice. It will ask again next time.",
    ],
    [
      "too late",
      { ok: false, reason: "no-offer" },
      "This sign-in link can no longer be opened here. Pateat opened nothing.",
    ],
  ] as const)("Always open from this sender says what it did: %s", async ([, response, said]) => {
    const { client } = store();
    const choices = onPage(asks());
    choices.openLinkOffer.mockImplementation(async () => {
      choices.status.mockResolvedValue(answered);
      return response;
    });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    await alwaysButton().click();
    await expect.poll(message).toBe(said);
    expect(choices.openLinkOffer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ always: true, sender: "mail.sender.example" }),
    );
  });

  // Owner, 2026-12-25 12:08 UTC: a page that reads as a transfer or an order waits for the
  // popup's Fill (ADR 0035).
  test("a code of a page that may move money is filled in at the press", async () => {
    const { client } = store();
    const fill = { id: "0197f0c4-5c1e-7a52-9d3b-000000000002" };
    const codeWait = { channel: "any" as const, expires: Date.now() + 9 * 60_000 };
    const choices = onPage({ recipe: "none", codeWait: { ...codeWait, fill } });
    fakePolls();
    await mount(client, "https://bank.example/transfer", choices);
    await expect
      .poll(() => lineText("code-fill"))
      .toBe("This page may move money. Pateat fills in the code only if you press Fill the code.");
    expect(lineText("code-wait")).toContain("Waiting for the code sent by email or SMS");
    const button = () => page.getByRole("button", { name: "Fill the code" });
    const stop = page.getByRole("button", { name: "Stop waiting" });
    // Below Stop, so that it never comes where a press on Stop is under way.
    expect(
      stop.element().compareDocumentPosition(button().element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    choices.status.mockResolvedValue({
      ok: true,
      origin: "https://bank.example",
      recipe: "none",
      codeWait: { ...codeWait, fill: { ...fill, arrived: true } },
    });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await expect.poll(() => lineText("code-fill")).toContain("The code arrived.");
    expect(document.querySelector("#popup-page-code-wait")).toBeNull();
    choices.fillCode.mockImplementation(async () => {
      choices.status.mockResolvedValue({
        ok: true,
        origin: "https://bank.example",
        recipe: "none",
      });
      return { ok: true, state: "filled" };
    });
    await button().click();
    await expect
      .poll(message)
      .toBe("Pateat filled in the code. Check the page, then send it yourself.");
    expect(choices.fillCode).toHaveBeenCalledExactlyOnceWith({ tabId: 7, id: fill.id });
    await expect.poll(() => document.querySelector("#popup-fill-code")).toBeNull();
  });

  test("an offer that comes while the popup is open never puts a button to open it where Stop was", async () => {
    const { client } = store();
    const status = asks();
    const { offer: _later, ...plain } = status.codeWait;
    const choices = onPage({ ...status, codeWait: plain });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    const stop = () => page.getByRole("button", { name: "Stop waiting" });
    await expect.element(stop()).toBeVisible();
    const element = stop().element() as HTMLElement;
    element.focus();
    const before = element.getBoundingClientRect();
    choices.status.mockResolvedValue({ ...answered, codeWait: status.codeWait });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await expect.element(openButton()).toBeVisible();
    // Stop is the same button, still focused, and both others are below where it was.
    expect(stop().element()).toBe(element);
    expect(document.activeElement).toBe(element);
    for (const button of [openButton(), alwaysButton()])
      expect(button.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(before.bottom);
    expect(choices.openLinkOffer).not.toHaveBeenCalled();
  });

  test("an offer withdrawn while the popup is open goes with its buttons", async () => {
    const { client } = store();
    const choices = onPage(asks());
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    await expect.element(openButton()).toBeVisible();
    choices.status.mockResolvedValue({
      ...answered,
      codeWait: { channel: "email", kind: "link", expires: Date.now() + 9 * 60_000 },
    });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await expect.poll(() => document.querySelector("#popup-open-link-offer")).toBeNull();
    expect(document.querySelector("#popup-always-open-link-offer")).toBeNull();
    expect(lineText("code-wait")).toContain("Waiting for the sign-in link sent by email");
    expect(choices.openLinkOffer).not.toHaveBeenCalled();
  });

  test("with the page section hidden, the link is still asked about", async () => {
    const hidden = { ...createDefaultSettings(), popupPageSection: false };
    const { client } = store(saved(0, hidden));
    const { codeWait } = asks();
    const choices = onPage({ recipe: "page", login: { state: "watching" } });
    choices.pauseState.mockResolvedValue({ ok: true, codeWait });
    fakePolls();
    await mount(client, "https://bank.example/verify", choices);
    await expect.element(openButton()).toBeVisible();
    expect(lineText("link-offer")).toContain("mail.sender.example");
  });
}
