import { browser } from "wxt/browser";

// The optional Chrome permission to let a site open windows during Pateat's login (ADR 0009
// amendment of 2026-12-26). The settings page asks for it, the popup offers the way there and
// the worker uses it.

/** The settings page's section, which the popup's link opens. */
export const LOGIN_WINDOWS_SECTION = "login-windows";

const PERMISSION = { permissions: ["contentSettings" as const] };

/** Asks the worker to clear its rules and give the permission back. */
export const WITHDRAW_WINDOWS = "login.windows.withdraw";

export const windowsPermitted = (): Promise<boolean> => browser.permissions.contains(PERMISSION);

/** Chrome asks the person, so this runs in a click's handler before anything is awaited. */
export const requestWindowsPermission = (): Promise<boolean> =>
  browser.permissions.request(PERMISSION);

/** Only the worker calls it, once its rules are cleared: Chrome would keep them. */
export const removeWindowsPermission = (): Promise<boolean> =>
  browser.permissions.remove(PERMISSION);
