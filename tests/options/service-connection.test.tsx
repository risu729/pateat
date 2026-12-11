import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { SettingsClient } from "../../apps/extension/src/options/client";
import type { ServiceClient } from "../../apps/extension/src/options/service-client";
import {
  ServiceConnection,
  SYNC_POLL_MS,
} from "../../apps/extension/src/options/service-connection";
import type {
  LocalSettings,
  ServiceErrorCode,
  ServiceResponse,
  ServiceState,
} from "../../packages/contracts/src/index";

// Synthetic service state only; no request leaves the page.

const ORIGIN = "https://pateat.example.com";
const connected: ServiceState = {
  kind: "connected",
  origin: ORIGIN,
  label: "Work laptop",
  deviceId: "6f1d3c1e-5d0b-4a52-9d55-3d7a8f0e2b41",
};
const ok = (state: ServiceState, revoked?: boolean): ServiceResponse => ({
  ok: true,
  state,
  ...(revoked === undefined ? {} : { revoked }),
});
const failed = (error: ServiceErrorCode): ServiceResponse => ({
  ok: false,
  error,
  state: { kind: "disconnected" },
});

function mockClient(initial: ServiceState = { kind: "disconnected" }) {
  return {
    get: vi.fn<ServiceClient["get"]>().mockResolvedValue(ok(initial)),
    requestSiteAccess: vi.fn<ServiceClient["requestSiteAccess"]>().mockResolvedValue(true),
    forget: vi.fn<ServiceClient["forget"]>().mockResolvedValue(ok({ kind: "disconnected" })),
    pair: vi.fn<ServiceClient["pair"]>().mockResolvedValue(ok(connected)),
    disconnect: vi
      .fn<ServiceClient["disconnect"]>()
      .mockResolvedValue(ok({ kind: "disconnected" }, true)),
    openSignIn: vi.fn<ServiceClient["openSignIn"]>().mockResolvedValue(undefined),
    deleteRecipes: vi.fn<ServiceClient["deleteRecipes"]>(),
  };
}

async function submitPair(origin = ORIGIN) {
  await page.getByLabelText("Service address", { exact: true }).fill(origin);
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
}

afterEach(async () => {
  // Real timers first, so a failing cleanup cannot leave fake ones to later tests.
  vi.useRealTimers();
  await cleanup();
  vi.restoreAllMocks();
});

test("pairs in one click with an exact HTTPS address and shows no code", async () => {
  const client = mockClient();
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  const address = page.getByLabelText("Service address", { exact: true });
  for (const input of ["http://pateat.example.com", "https://pateat.example.com/api"]) {
    // oxlint-disable-next-line no-await-in-loop -- one form, filled in turn
    await address.fill(input);
    // oxlint-disable-next-line no-await-in-loop -- one form, filled in turn
    await page.getByRole("button", { name: "Pair this device", exact: true }).click();
    // oxlint-disable-next-line no-await-in-loop -- one form, filled in turn
    await expect.element(page.getByRole("alert").getByText(/Enter an HTTPS address/)).toBeVisible();
  }
  expect(client.pair).not.toHaveBeenCalled();

  await address.fill(`${ORIGIN}/`);
  await page.getByLabelText("Device name", { exact: true }).fill("  Work laptop  ");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  expect(client.requestSiteAccess).toHaveBeenCalledWith(ORIGIN);
  expect(client.pair).toHaveBeenCalledExactlyOnceWith(ORIGIN, "Work laptop", undefined);
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
  await expect.element(page.getByText("pateat.example.com", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Named Work laptop on the service", { exact: true }))
    .toBeVisible();
  expect(client.openSignIn).not.toHaveBeenCalled();
  // No typed-code flow remains.
  expect(document.body.textContent).not.toMatch(/code|approval/i);
  await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
});

test("validates the device name with the shared label rules", async () => {
  const client = mockClient();
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByLabelText("Service address", { exact: true }).fill(ORIGIN);
  const name = page.getByLabelText("Device name", { exact: true });
  await name.fill("   ");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect.element(page.getByRole("alert").getByText("Enter a device name.")).toBeVisible();
  // A zero-width space alone shows as an empty name.
  await name.fill("\u200b");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect.element(page.getByRole("alert").getByText("Enter a device name.")).toBeVisible();
  await name.fill("Tab\tname");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect
    .element(page.getByRole("alert").getByText(/without control characters, line breaks/))
    .toBeVisible();
  expect(client.requestSiteAccess).not.toHaveBeenCalled();
  expect(client.pair).not.toHaveBeenCalled();
});

test("marks only the field whose value is invalid", async () => {
  const client = mockClient();
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  const address = page.getByLabelText("Service address", { exact: true });
  const name = page.getByLabelText("Device name", { exact: true });
  const pair = page.getByRole("button", { name: "Pair this device", exact: true });
  // The error is linked before focus moves, so the field is announced with it.
  const linked: (string | null)[] = [];
  name.element().addEventListener("focus", (event) => {
    linked.push((event.target as HTMLElement).getAttribute("aria-describedby"));
  });
  await address.fill(ORIGIN);
  await name.fill("   ");
  await pair.click();
  await expect.poll(() => linked.at(-1)).toBe("sync-service-label-error");
  await expect.element(name).toHaveAttribute("aria-invalid", "true");
  await expect.element(name).toHaveAccessibleDescription("Enter a device name.");
  await expect.element(name).toHaveFocus();
  await expect.element(address).not.toHaveAttribute("aria-invalid");
  await expect.element(address).not.toHaveAttribute("aria-describedby");

  await address.fill("http://pateat.example.com");
  await name.fill("Chrome");
  await pair.click();
  await expect.element(address).toHaveAttribute("aria-invalid", "true");
  await expect.element(address).toHaveAccessibleDescription(/Enter an HTTPS address/);
  await expect.element(address).toHaveFocus();
  await expect.element(name).not.toHaveAttribute("aria-invalid");
  await expect.element(name).not.toHaveAttribute("aria-describedby");
  expect(client.pair).not.toHaveBeenCalled();
});

test("does not pair when site access is declined", async () => {
  const client = mockClient();
  client.requestSiteAccess.mockResolvedValue(false);
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/site access when Chrome asks/)).toBeVisible();
  expect(client.pair).not.toHaveBeenCalled();
  expect(client.openSignIn).not.toHaveBeenCalled();
});

test("opens the sign-in page once and pairs on Try again", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect
    .element(
      page.getByText(`Sign in to ${ORIGIN} in the new tab, then come back here.`, { exact: false }),
    )
    .toBeVisible();
  await expect.element(page.getByText(/ask its operator/)).toBeVisible();
  expect(client.openSignIn).toHaveBeenCalledExactlyOnceWith(ORIGIN);

  await page.getByRole("button", { name: "Try again", exact: true }).click();
  expect(client.pair).toHaveBeenCalledTimes(2);
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", undefined);
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
  expect(client.openSignIn).toHaveBeenCalledOnce();
});

test("opens no second tab automatically while sign-in is still needed", async () => {
  const client = mockClient();
  client.pair.mockResolvedValue(failed("sign-in-needed"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/in the new tab/)).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.element(page.getByText(/open the sign-in page, then come back here/)).toBeVisible();
  expect(client.pair).toHaveBeenCalledTimes(2);
  expect(client.openSignIn).toHaveBeenCalledOnce();

  await page.getByRole("button", { name: "Open sign-in page", exact: true }).click();
  expect(client.openSignIn).toHaveBeenCalledTimes(2);
  expect(client.openSignIn).toHaveBeenLastCalledWith(ORIGIN);
  expect(client.pair).toHaveBeenCalledTimes(2);
});

test("retries once when the page is shown or focused again", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  let pairs = 0;
  client.pair.mockImplementation(async () => {
    pairs += 1;
    return ok(connected);
  });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/in the new tab/)).toBeVisible();
  expect(client.pair).toHaveBeenCalledOnce();
  // Returning fires both events; only one retry follows.
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(pairs).toBe(1);
  expect(client.pair).toHaveBeenCalledTimes(2);
});

test("drops the pending retry when the address or device name changes", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/in the new tab/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await page.getByLabelText("Service address", { exact: true }).fill("https://other.example.com");
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Open sign-in page", exact: true }))
    .not.toBeInTheDocument();
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledOnce();

  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  expect(client.pair).toHaveBeenLastCalledWith("https://other.example.com", "Chrome", undefined);
  await page.getByLabelText("Device name", { exact: true }).fill("Work laptop");
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledTimes(2);
});

test("keeps no retry and opens no tab for an address edited while pairing runs", async () => {
  const client = mockClient();
  let answer: (response: ServiceResponse) => void = () => undefined;
  client.pair.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.poll(() => client.pair.mock.calls.length).toBe(1);
  await page.getByLabelText("Service address", { exact: true }).fill("https://other.example.com");
  answer(failed("sign-in-needed"));
  await expect
    .element(page.getByRole("button", { name: "Pair this device", exact: true }))
    .toBeEnabled();
  expect(client.openSignIn).not.toHaveBeenCalled();
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledOnce();
});

test("keeps no retry for an address edited while the sign-in page opens", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  let opened: () => void = () => undefined;
  client.openSignIn.mockReturnValueOnce(
    new Promise((resolve) => {
      opened = () => resolve(undefined);
    }),
  );
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.poll(() => client.openSignIn.mock.calls.length).toBe(1);
  await page.getByLabelText("Service address", { exact: true }).fill("https://other.example.com");
  opened();
  await expect
    .element(page.getByRole("button", { name: "Pair this device", exact: true }))
    .toBeEnabled();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledOnce();
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
});

test("keeps no retry and opens no tab for a name edited while site access is asked", async () => {
  const client = mockClient();
  let allow: (granted: boolean) => void = () => undefined;
  client.requestSiteAccess.mockReturnValueOnce(
    new Promise((resolve) => {
      allow = resolve;
    }),
  );
  client.pair.mockResolvedValueOnce(failed("sign-in-needed"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.poll(() => client.requestSiteAccess.mock.calls.length).toBe(1);
  await page.getByLabelText("Device name", { exact: true }).fill("Work laptop");
  allow(true);
  await expect.poll(() => client.pair.mock.calls.length).toBe(1);
  await expect
    .element(page.getByRole("button", { name: "Pair this device", exact: true }))
    .toBeEnabled();
  expect(client.openSignIn).not.toHaveBeenCalled();
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledOnce();
});

test("keeps no Try again for a name edited while Try again asks for site access", async () => {
  const client = mockClient();
  client.pair.mockResolvedValue(failed("unreachable"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/could not be reached/)).toBeVisible();
  let allow: (granted: boolean) => void = () => undefined;
  client.requestSiteAccess.mockReturnValueOnce(
    new Promise((resolve) => {
      allow = resolve;
    }),
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => client.requestSiteAccess.mock.calls.length).toBe(2);
  await page.getByLabelText("Device name", { exact: true }).fill("Work laptop");
  allow(true);
  await expect.poll(() => client.pair.mock.calls.length).toBe(2);
  await expect
    .element(page.getByRole("button", { name: "Pair this device", exact: true }))
    .toBeEnabled();
  await expect
    .element(page.getByRole("button", { name: "Try again", exact: true }))
    .not.toBeInTheDocument();
});

test("removes the return listeners on unmount while other page listeners stay active", async () => {
  const client = mockClient();
  client.pair.mockResolvedValue(failed("sign-in-needed"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/in the new tab/)).toBeVisible();
  expect(client.pair).toHaveBeenCalledOnce();
  const controller = new AbortController();
  const shown = vi.fn();
  const focused = vi.fn();
  document.addEventListener("visibilitychange", shown, { signal: controller.signal });
  window.addEventListener("focus", focused, { signal: controller.signal });
  try {
    await cleanup();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shown).toHaveBeenCalledOnce();
    expect(focused).toHaveBeenCalledOnce();
    expect(client.pair).toHaveBeenCalledOnce();
    expect(client.openSignIn).toHaveBeenCalledOnce();
  } finally {
    controller.abort();
  }
});

test("does not retry on focus before a sign-in page was opened", async () => {
  const client = mockClient();
  client.pair.mockResolvedValue(failed("unreachable"));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(/could not be reached/)).toBeVisible();
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(client.pair).toHaveBeenCalledOnce();
});

test.each([
  ["sign-in-rejected", /did not accept your sign-in/],
  ["extension-not-allowed", /does not accept this build of Pateat.*PAIRING_EXTENSION_IDS/],
  ["pairing-unavailable", /Pairing is not configured on this service/],
  ["access-keys-unavailable", /could not check your sign-in/],
  ["unreachable", /could not be reached/],
  ["rate-limited", /slow down/],
  ["unexpected-response", /unexpected answer/],
] as const)("explains %s and offers Try again", async (error, text) => {
  const client = mockClient();
  client.pair.mockResolvedValue(failed(error));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await submitPair();
  await expect.element(page.getByText(text)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Open sign-in page" }))
    .not.toBeInTheDocument();
  expect(client.openSignIn).not.toHaveBeenCalled();
});

test("keeps the way out while forgetting fails", async () => {
  const client = mockClient();
  client.get.mockResolvedValue({ ok: false, error: "storage-corrupt" });
  client.forget.mockResolvedValue({ ok: false, error: "storage-unavailable" });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByRole("button", { name: "Forget saved connection", exact: true }).click();
  await expect.element(page.getByText(/could not read or save/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Forget saved connection", exact: true }))
    .toBeVisible();
});

test("drops the way out once the saved connection is readable again", async () => {
  const client = mockClient();
  client.get.mockResolvedValue({ ok: false, error: "storage-corrupt" });
  client.forget.mockResolvedValue({ ok: false, error: "wrong-state", state: connected });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByRole("button", { name: "Forget saved connection", exact: true }).click();
  await expect.element(page.getByText(/^Named .* on the service$/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Forget saved connection" }))
    .not.toBeInTheDocument();
});

test("forgets an unreadable saved connection", async () => {
  const client = mockClient();
  client.get.mockResolvedValue({ ok: false, error: "storage-corrupt" });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByRole("button", { name: "Forget saved connection", exact: true }).click();
  expect(client.forget).toHaveBeenCalledOnce();
  await expect
    .element(page.getByText("Saved connection forgotten.", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByLabelText("Service address", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Forget saved connection" }))
    .not.toBeInTheDocument();
});

test("shows when recipes last synced and when the service rejects the device", async () => {
  const synced = mockClient({ ...connected, syncedAt: Date.UTC(2026, 9, 10, 6, 0) });
  await render(<ServiceConnection client={synced} pollMs={60_000} />);
  await expect.element(page.getByText(/^Recipes and settings synced /)).toBeVisible();
  await cleanup();

  await render(<ServiceConnection client={mockClient(connected)} pollMs={60_000} />);
  await expect
    .element(page.getByText("Recipes and settings not synced yet", { exact: true }))
    .toBeVisible();
  await cleanup();

  await render(
    <ServiceConnection client={mockClient({ ...connected, rejected: true })} pollMs={60_000} />,
  );
  await expect.element(page.getByText(/no longer accepts this device/)).toBeVisible();
  await cleanup();

  await render(
    <ServiceConnection client={mockClient({ ...connected, cacheFull: true })} pollMs={60_000} />,
  );
  await expect.element(page.getByText(/no longer fit/)).toBeVisible();
});

test("composition limit explains retained local edits and clears on a reload after complete sync", async () => {
  const client = mockClient({ ...connected, settingsLimited: true });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await expect
    .element(page.getByText(/changes from your other devices are not applied here either/))
    .toBeVisible();
  await expect
    .element(page.getByText(/Your recipes or settings no longer fit/))
    .not.toBeInTheDocument();
  await cleanup();
  client.get.mockResolvedValue(ok({ ...connected, syncedAt: Date.UTC(2026, 9, 10, 6, 0) }));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await expect.element(page.getByText(/^Recipes and settings synced /)).toBeVisible();
  await expect.element(page.getByText(/Your changes stay on this device/)).not.toBeInTheDocument();
});

test("shows the first sync finishing without a reload", async () => {
  // The page's own poll runs on a fake clock, advanced instead of waited out.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const client = mockClient(connected);
  await render(<ServiceConnection client={client} />);
  await expect
    .element(page.getByText("Recipes and settings not synced yet", { exact: true }))
    .toBeVisible();
  client.get.mockResolvedValue(ok({ ...connected, syncedAt: Date.UTC(2026, 9, 10, 6, 0) }));
  await vi.advanceTimersByTimeAsync(SYNC_POLL_MS);
  await expect.element(page.getByText(/^Recipes and settings synced /)).toBeVisible();
  const calls = client.get.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5 * SYNC_POLL_MS);
  expect(client.get).toHaveBeenCalledTimes(calls);
});

test("tells the owner when the service could not confirm a disconnect", async () => {
  const client = mockClient(connected);
  client.disconnect.mockResolvedValue(ok({ kind: "disconnected" }, false));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByRole("button", { name: "Disconnect this device", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect and delete recipes", exact: true }).click();
  expect(client.disconnect).toHaveBeenCalledExactlyOnceWith(false);
  await expect
    .element(
      page.getByText(
        "Disconnected on this device, but the service could not confirm it. Revoke this device from https://pateat.example.com/manage in a browser that can open it.",
        { exact: true },
      ),
    )
    .toBeVisible();
  expect(client.pair).not.toHaveBeenCalled();
});

test("asks whether to keep the synced recipes before disconnecting (ADR 0040)", async () => {
  const client = mockClient(connected);
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  const disconnect = page.getByRole("button", { name: "Disconnect this device", exact: true });
  await disconnect.click();
  await expect
    .element(page.getByRole("group", { name: "Keep the synced recipes on this device?" }))
    .toBeVisible();
  await expect.element(disconnect).toBeDisabled();
  // Back leaves the device paired.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect
    .element(page.getByRole("group", { name: "Keep the synced recipes on this device?" }))
    .not.toBeInTheDocument();
  expect(client.disconnect).not.toHaveBeenCalled();

  client.disconnect.mockResolvedValue(ok({ kind: "disconnected", keptRecipes: 3 }, true));
  await disconnect.click();
  await page.getByRole("button", { name: "Disconnect and keep recipes", exact: true }).click();
  expect(client.disconnect).toHaveBeenCalledExactlyOnceWith(true);
  await expect
    .element(
      page.getByText(
        "3 recipes kept on this device. Logins use them without a service, and a service paired later receives them once.",
        { exact: true },
      ),
    )
    .toBeVisible();
});

test("says when the recipes could not be kept, and the device stays paired", async () => {
  const client = mockClient(connected);
  client.disconnect.mockResolvedValue({ ok: false, error: "recipes-not-kept", state: connected });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await page.getByRole("button", { name: "Disconnect this device", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect and keep recipes", exact: true }).click();
  await expect
    .element(
      page.getByText(
        "The recipes could not be kept on this device, so it is still paired. Disconnect and delete them, or try again.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Disconnect this device", exact: true }))
    .toBeEnabled();
});

test("deletes the recipes kept on this device", async () => {
  const client = mockClient({ kind: "disconnected", keptRecipes: 1 });
  client.deleteRecipes.mockResolvedValue(ok({ kind: "disconnected" }));
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await expect
    .element(
      page.getByText(
        "1 recipe kept on this device. Logins use it without a service, and a service paired later receives it once.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Delete recipes on this device", exact: true }).click();
  expect(client.deleteRecipes).toHaveBeenCalledOnce();
  await expect
    .element(page.getByText("The recipes kept on this device were deleted.", { exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Delete recipes on this device", exact: true }))
    .not.toBeInTheDocument();
});

test("offers to delete kept recipes it cannot read", async () => {
  const client = mockClient({ kind: "disconnected", keptRecipes: -1 });
  await render(<ServiceConnection client={client} pollMs={60_000} />);
  await expect
    .element(
      page.getByText(
        "The recipes kept on this device cannot be read. Delete them to start again.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Delete recipes on this device", exact: true }))
    .toBeEnabled();
});

const LOCAL_PROFILE = "00000000-0000-4000-8000-000000000010";
const AGENT_PROFILE = "00000000-0000-4000-8000-000000000011";
const profileRequired: ServiceResponse = {
  ok: false,
  error: "profile-required",
  profiles: [
    { id: LOCAL_PROFILE, name: "Local browser" },
    { id: AGENT_PROFILE, name: "Agent browser" },
  ],
};
/** Local settings holding two site exclusions and one saved account. */
function localSettings(excludedSites = 2, siteDefaults = 1, allowed: Partial<LocalSettings> = {}) {
  const settings = {
    ...allowed,
    connections: [],
    excludedSites: Array.from({ length: excludedSites }, (_, index) => ({
      hostname: `site-${index}.example`,
      includeSubdomains: false,
    })),
    repromptSites: [],
    siteDefaults: Array.from({ length: siteDefaults }, () => ({})),
    bindings: [],
  };
  return {
    getSettings: vi.fn(async () => ({ ok: true, snapshot: { version: 1, revision: 1, settings } })),
  } as unknown as SettingsClient;
}

test("asks which profile to use before pairing an owner's further device", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection client={client} pollMs={60_000} settingsClient={localSettings(0, 0)} />,
  );
  await submitPair();
  await expect
    .element(page.getByRole("group", { name: "Settings profile", exact: true }))
    .toBeVisible();
  const pairButton = page.getByRole("button", { name: "Pair this device", exact: true });
  // Coming back from another tab retries nothing: the choice is the user's.
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(client.pair).toHaveBeenCalledOnce();
  await pairButton.click();
  await expect
    .element(
      page.getByRole("alert").getByText("Choose a profile for this device.", { exact: true }),
    )
    .toBeVisible();
  // The missing choice is marked like the other fields: described and focused.
  await expect
    .element(page.getByRole("group", { name: "Settings profile", exact: true }))
    .toHaveAccessibleDescription(
      "A profile holds site exclusions, allowed sites, page behavior, sites that ask for the master password, saved accounts and default cards. Devices that share one share them; account bindings are shared by every profile. Choose a profile for this device.",
    );
  await expect
    .element(page.getByRole("radio", { name: "Local browser", exact: true }))
    .toHaveFocus();
  expect(client.pair).toHaveBeenCalledOnce();
  // Without site settings on this device there is nothing to replace, so no warning.
  await page.getByRole("radio", { name: "Agent browser", exact: true }).click();
  await pairButton.click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: AGENT_PROFILE });
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
  expect(client.openSignIn).not.toHaveBeenCalled();
});

test("warns before an existing profile replaces this device's site settings", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection client={client} pollMs={60_000} settingsClient={localSettings()} />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  const warning = page.getByRole("group", {
    name: "Replace this device's site settings with Local browser's?",
    exact: true,
  });
  await expect
    .element(warning)
    .toHaveAccessibleDescription(
      "This device's site exclusions (2), allowed sites (0), sites that ask for the master password (0) and saved accounts (1) are removed and Local browser's are used instead. Account bindings are kept. To keep them, create a new profile from this device instead.",
    );
  expect(client.pair).toHaveBeenCalledOnce();
  await warning.getByRole("button", { name: "Back", exact: true }).click();
  await expect.element(warning).not.toBeInTheDocument();
  // The warning was for the device name it showed; editing it closes the warning.
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect.element(warning).toBeVisible();
  await page.getByLabelText("Device name", { exact: true }).fill("Chrome ");
  await expect.element(warning).not.toBeInTheDocument();
  await page.getByLabelText("Device name", { exact: true }).fill("Chrome");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await warning.getByRole("button", { name: "Pair and replace", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: LOCAL_PROFILE });
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
});

// Allowed sites alone are worth a warning, and so is the switch with an empty list.
test.each([
  { allowedSites: [{ hostname: "bank.example", includeSubdomains: false }] },
  { allowedSites: [], allowedSitesEnabled: true },
])("warns before an existing profile replaces this device's allowed sites %o", async (allowed) => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection
      client={client}
      pollMs={60_000}
      settingsClient={localSettings(0, 0, allowed)}
    />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect
    .element(
      page.getByRole("group", {
        name: "Replace this device's site settings with Local browser's?",
        exact: true,
      }),
    )
    .toHaveAccessibleDescription(
      `This device's site exclusions (0), allowed sites (${allowed.allowedSites.length}), sites that ask for the master password (0) and saved accounts (0) are removed and Local browser's are used instead. Account bindings are kept. To keep them, create a new profile from this device instead.`,
    );
  expect(client.pair).toHaveBeenCalledOnce();
});

test("creates a new profile from the warning, named after the device by default", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired).mockResolvedValueOnce({
    ...profileRequired,
    error: "profile-name-taken",
  });
  await render(
    <ServiceConnection client={client} pollMs={60_000} settingsClient={localSettings()} />,
  );
  await page.getByLabelText("Device name", { exact: true }).fill("Agent browser");
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await page.getByRole("button", { name: "Create a new profile instead", exact: true }).click();
  await expect
    .element(page.getByRole("radio", { name: "New profile with this device's site settings" }))
    .toBeChecked();
  const name = page.getByLabelText("New profile name", { exact: true });
  await expect.element(name).toHaveValue("Agent browser");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Agent browser", {
    newProfile: "Agent browser",
  });
  await expect
    .element(
      page.getByText(
        "Another profile already has that name. Choose that profile or another name.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await name.fill("Agent browser 2");
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Agent browser", {
    newProfile: "Agent browser 2",
  });
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
});

const bankRule = {
  hostname: "bank.example",
  includeSubdomains: false,
  permissions: { "sign-in": "fill" as const },
};
test.each<[Partial<LocalSettings>, string]>([
  [
    { pagePermissionDefaults: { "sign-in": "fill", confirm: "fill", "personal-details": "fill" } },
    "Your page behavior defaults are replaced too.",
  ],
  [
    { pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" } },
    "Your page behavior defaults are replaced too.",
  ],
  [
    { pagePermissionDefaults: { "sign-in": "auto", confirm: "fill", "personal-details": "off" } },
    "Your page behavior defaults are replaced too.",
  ],
  [{ sitePagePermissions: [bankRule] }, "Your 1 page behavior site rule is replaced too."],
  [
    { sitePagePermissions: [bankRule, { ...bankRule, hostname: "mail.example" }] },
    "Your 2 page behavior site rules are replaced too.",
  ],
  [
    {
      pagePermissionDefaults: { "sign-in": "fill", confirm: "fill", "personal-details": "fill" },
      sitePagePermissions: [bankRule],
    },
    "Your page behavior defaults and 1 site rule are replaced too.",
  ],
])("warns when only page behavior would be replaced %o", async (policy, sentence) => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection
      client={client}
      pollMs={60_000}
      settingsClient={localSettings(0, 0, policy)}
    />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  const warning = page.getByRole("group", {
    name: "Replace this device's site settings with Local browser's?",
    exact: true,
  });
  await expect.element(warning).toBeVisible();
  await expect
    .element(warning)
    .toHaveAccessibleDescription(
      `This device's site exclusions (0), allowed sites (0), sites that ask for the master password (0) and saved accounts (0) are removed and Local browser's are used instead. Account bindings are kept. ${sentence} To keep them, create a new profile from this device instead.`,
    );
  expect(client.pair).toHaveBeenCalledOnce();
  await warning.getByRole("button", { name: "Pair and replace", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: LOCAL_PROFILE });
});

const cardRef = {
  provider: "dummy",
  server: "cloud-us" as const,
  userId: "synthetic-account",
  itemId: "visa",
};
const cardSites = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ site: `shop-${index}.example`, ...cardRef }));
// Default cards are profile settings too (ADR 0035): pairing replaces them.
test.each<[Partial<LocalSettings>, string]>([
  [{ cardDefault: cardRef }, "Your default card for all sites is replaced too."],
  [{ cardSiteDefaults: cardSites(1) }, "Your default card for 1 site is replaced too."],
  [{ cardSiteDefaults: cardSites(3) }, "Your default cards for 3 sites are replaced too."],
  [
    { cardDefault: cardRef, cardSiteDefaults: cardSites(1) },
    "Your default card for all sites and your default card for 1 site are replaced too.",
  ],
  [
    { cardDefault: cardRef, cardSiteDefaults: cardSites(2) },
    "Your default card for all sites and your default cards for 2 sites are replaced too.",
  ],
])("warns when only default cards would be replaced %o", async (cards, sentence) => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection
      client={client}
      pollMs={60_000}
      settingsClient={localSettings(0, 0, cards)}
    />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  const warning = page.getByRole("group", {
    name: "Replace this device's site settings with Local browser's?",
    exact: true,
  });
  await expect
    .element(warning)
    .toHaveAccessibleDescription(
      `This device's site exclusions (0), allowed sites (0), sites that ask for the master password (0) and saved accounts (0) are removed and Local browser's are used instead. Account bindings are kept. ${sentence} To keep them, create a new profile from this device instead.`,
    );
  expect(client.pair).toHaveBeenCalledOnce();
  await warning.getByRole("button", { name: "Pair and replace", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: LOCAL_PROFILE });
});

// Settings that cannot be read may hold any of these, so the warning names them uncounted.
test("warns without counts when this device's settings cannot be read", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  const settingsClient = {
    getSettings: vi.fn(async () => ({ ok: false, error: "storage-unavailable" })),
  } as unknown as SettingsClient;
  await render(
    <ServiceConnection client={client} pollMs={60_000} settingsClient={settingsClient} />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  const warning = page.getByRole("group", {
    name: "Replace this device's site settings with Local browser's?",
    exact: true,
  });
  await expect
    .element(warning)
    .toHaveAccessibleDescription(
      "This device's site exclusions, allowed sites, page behavior, sites that ask for the master password and saved accounts are removed and Local browser's are used instead. Account bindings are kept. Your default cards are replaced too. To keep them, create a new profile from this device instead.",
    );
  expect(settingsClient.getSettings).toHaveBeenCalledOnce();
  expect(client.pair).toHaveBeenCalledOnce();
  await warning.getByRole("button", { name: "Pair and replace", exact: true }).click();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: LOCAL_PROFILE });
});

test("explicit normal page defaults and an empty rule list do not warn on pairing", async () => {
  const client = mockClient();
  client.pair.mockResolvedValueOnce(profileRequired);
  await render(
    <ServiceConnection
      client={client}
      pollMs={60_000}
      settingsClient={localSettings(0, 0, {
        pagePermissionDefaults: { "sign-in": "auto", confirm: "fill", "personal-details": "fill" },
        sitePagePermissions: [],
      })}
    />,
  );
  await submitPair();
  await page.getByRole("radio", { name: "Local browser", exact: true }).click();
  await page.getByRole("button", { name: "Pair this device", exact: true }).click();
  await expect.element(page.getByText("This device is paired.", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Pair and replace", exact: true }))
    .not.toBeInTheDocument();
  expect(client.pair).toHaveBeenLastCalledWith(ORIGIN, "Chrome", { profileId: LOCAL_PROFILE });
});
