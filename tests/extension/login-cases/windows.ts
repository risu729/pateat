import type { Worker } from "@playwright/test";
import type { LoginCaseContext } from "./context";

/**
 * A site whose form opens its signed-in page in a new window, which Chrome's pop-up blocker
 * stops after Pateat's own press (ADR 0009 amendment of 2026-12-26, #2210).
 */
export function registerWindows({
  test,
  expect,
  withLoginExtension,
  startLoginFixture,
  configure,
  clicks,
  logs,
}: Pick<
  LoginCaseContext,
  "test" | "expect" | "withLoginExtension" | "startLoginFixture" | "configure" | "clicks" | "logs"
>): void {
  const windowLines = async (worker: Worker) =>
    (await logs(worker, "login.windows")).map(({ outcome, reason }) => ({ outcome, reason }));

  /** When the alarm fires that ends what a press was allowed, if it is set. */
  const alarmAt = (worker: Worker) =>
    worker.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { alarms: { get(name: string): Promise<{ scheduledTime: number } | undefined> } };
      };
      return (await chrome.alarms.get("pateat.login-windows"))?.scheduledTime;
    });

  test("a site's window stays blocked at login without the permission (ADR 0009)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(
        async (context, worker, id) => {
          const options = await context.newPage();
          await configure(options, id, fixture.origin);
          await expect(
            options.getByRole("button", { name: "Allow windows during login" }),
          ).toBeEnabled();
          const page = await context.newPage();
          await page.goto(`${fixture.origin}/single?window=later`);
          // Read from the worker alone: Playwright runs a page's script as the person's action,
          // which lets the window open, also through a message it sends to the worker.
          await expect
            .poll(async () => (await logs(worker, "login.attempt")).map(({ outcome }) => outcome))
            .toContain("unknown-submit");
          expect(await clicks(page)).toBe(1);
          expect(context.pages().some((open) => open.url().endsWith("/board"))).toBe(false);
          expect(await windowLines(worker)).toEqual([]);
        },
        { popupBlocker: true },
      );
    } finally {
      await fixture.close();
    }
  });

  test("a site's window opens at login with the permission, and only then (ADR 0009)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(
        async (context, worker, id) => {
          const options = await context.newPage();
          await configure(options, id, fixture.origin);
          await options.getByRole("button", { name: "Allow windows during login" }).click();
          const stop = options.getByRole("button", { name: "Stop allowing windows" });
          await expect(stop).toBeEnabled();

          const page = await context.newPage();
          const opened = context.waitForEvent("page");
          await page.goto(`${fixture.origin}/single?window=later`);
          const board = await opened;
          await expect(board.locator("#authenticated")).toBeVisible();
          await expect
            .poll(() => windowLines(worker))
            .toEqual([
              { outcome: "allowed", reason: undefined },
              { outcome: "restored", reason: "login-ended" },
            ]);
          expect(await clicks(page)).toBe(1);
          expect(await alarmAt(worker)).toBeUndefined();
          // The person's setting is back, so the site opens nothing by itself.
          const other = await context.newPage();
          await other.goto(`${fixture.origin}/opens-alone`);
          await expect(other).toHaveTitle("blocked");

          await stop.click();
          await expect(
            options.getByRole("button", { name: "Allow windows during login" }),
          ).toBeEnabled();
          expect(
            await options.evaluate(() =>
              (
                globalThis as unknown as {
                  chrome: { permissions: { getAll(): Promise<{ permissions: string[] }> } };
                }
              ).chrome.permissions
                .getAll()
                .then(({ permissions }) => permissions),
            ),
          ).not.toContain("contentSettings");
        },
        { popupBlocker: true, grantedBefore: ["contentSettings"] },
      );
    } finally {
      await fixture.close();
    }
  });

  test("a window a background tab's login opens completes that login (ADR 0022)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(
        async (context, worker, id) => {
          const options = await context.newPage();
          await configure(options, id, fixture.origin);
          const page = await context.newPage();
          await options.bringToFront();
          const opened = context.waitForEvent("page");
          await page.goto(`${fixture.origin}/single?window=later`);
          const board = await opened;
          await expect(board.locator("#authenticated")).toBeVisible();
          // Chrome names the tab that was in front as the opener, not the login's.
          const openers = await worker.evaluate(async () => {
            type Tab = { id: number; url?: string; openerTabId?: number };
            const { chrome } = globalThis as unknown as {
              chrome: { tabs: { query(filter: object): Promise<Tab[]> } };
            };
            const tabs = await chrome.tabs.query({});
            const at = (path: string) => tabs.find(({ url }) => url?.includes(path));
            return { board: at("/board")?.openerTabId, front: at("options")?.id };
          });
          expect(openers.front).toBeDefined();
          expect(openers.board).toBe(openers.front);
          await expect
            .poll(async () =>
              (await logs(worker, "login.attempt")).map(({ outcome, reason }) => ({
                outcome,
                reason,
              })),
            )
            .toContainEqual({ outcome: "authenticated", reason: "opened-tab" });
          expect(await clicks(page)).toBe(1);
        },
        // Chrome's blocker is off, as Playwright starts it.
      );
    } finally {
      await fixture.close();
    }
  });

  test("a slow site's windows open after its login settled (ADR 0009)", async () => {
    const fixture = await startLoginFixture();
    try {
      await withLoginExtension(
        async (context, worker, id) => {
          const options = await context.newPage();
          await configure(options, id, fixture.origin);
          await options.getByRole("button", { name: "Allow windows during login" }).click();
          await expect(
            options.getByRole("button", { name: "Stop allowing windows" }),
          ).toBeEnabled();

          const page = await context.newPage();
          await page.goto(`${fixture.origin}/single?window=slow`);
          // The login settles without a result first, while the site still works on it.
          await expect
            .poll(async () => (await logs(worker, "login.attempt")).map(({ outcome }) => outcome))
            .toContain("unknown-submit");
          expect(await windowLines(worker)).toEqual([{ outcome: "allowed", reason: undefined }]);
          // Wakes the worker, if Chrome stops it, once the rule must end.
          const left = (await alarmAt(worker))! - Date.now();
          expect(left).toBeGreaterThan(0);
          expect(left).toBeLessThanOrEqual(30_000);

          const paths = () => context.pages().map((open) => new URL(open.url()).pathname);
          await expect.poll(paths, { timeout: 15_000 }).toContain("/news");
          await expect.poll(paths).toContain("/board");
          await expect
            .poll(() => windowLines(worker))
            .toEqual([
              { outcome: "allowed", reason: undefined },
              { outcome: "restored", reason: "login-ended" },
            ]);
        },
        { popupBlocker: true, grantedBefore: ["contentSettings"] },
      );
    } finally {
      await fixture.close();
    }
  });
}
