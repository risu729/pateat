// Chrome's pop-up setting as measured for ADR 0009's amendment of 2026-12-26: an extension's
// rules lie over the person's own, a private window inherits the regular ones, `clear` drops all
// of a scope's rules at once, and removing the permission keeps them.
import type { createBrowserFake } from "./browser-fake";

type Scope = "regular" | "incognito_session_only";

export function createWindowSettings(fake: ReturnType<typeof createBrowserFake>) {
  const rules = { regular: new Set<string>(), incognito_session_only: new Set<string>() };
  const state = {
    permitted: true,
    /** The person's setting by origin; `everywhere` is Chrome's default for all sites. */
    person: {} as Record<string, "allow" | "block">,
    everywhere: "block" as "allow" | "block",
    /** Every change Chrome was asked for, in order, with the presses the test adds. */
    calls: [] as string[],
    /** Makes a call fail while it returns true, before anything changed. */
    fails: undefined as undefined | ((call: string) => boolean),
    /** Runs before a call answers. */
    during: undefined as undefined | ((call: string) => Promise<void> | void),
  };
  async function called(call: string) {
    state.calls.push(call);
    await state.during?.(call);
    if (!state.permitted) throw new Error("'contentSettings' permission is missing");
    if (state.fails?.(call)) throw new Error("synthetic refusal");
  }
  const name = (scope: Scope) => (scope === "regular" ? "" : " incognito");
  const originOf = (pattern: string) => pattern.replace(/\/\*$/u, "");
  const popups = {
    get: async ({ primaryUrl, incognito }: { primaryUrl: string; incognito?: boolean }) => {
      if (!state.permitted) throw new Error("'contentSettings' permission is missing");
      const { origin } = new URL(primaryUrl);
      const allowed =
        rules.regular.has(origin) || (incognito && rules.incognito_session_only.has(origin));
      return { setting: allowed ? "allow" : (state.person[origin] ?? state.everywhere) };
    },
    set: async (rule: { primaryPattern: string; setting: string; scope: Scope }) => {
      await called(`${rule.setting} ${originOf(rule.primaryPattern)}${name(rule.scope)}`);
      rules[rule.scope].add(originOf(rule.primaryPattern));
    },
    clear: async ({ scope }: { scope: Scope }) => {
      await called(`clear${name(scope)}`);
      rules[scope].clear();
    },
  };
  /** Resets everything; `offered` is false for a build without the permission. */
  function reset(offered = true) {
    Object.assign(state, {
      permitted: true,
      person: {},
      everywhere: "block",
      calls: [],
      fails: undefined,
      during: undefined,
    });
    rules.regular.clear();
    rules.incognito_session_only.clear();
    Object.assign(fake.browser, {
      contentSettings: offered ? { popups } : undefined,
      permissions: {
        contains: async (asked: { permissions?: string[] }) =>
          asked.permissions?.includes("contentSettings") ? state.permitted : fake.state.granted,
        remove: async () => {
          state.calls.push("remove");
          state.permitted = false;
          return true;
        },
      },
    });
  }
  return {
    state,
    reset,
    /** The origins Chrome allows now because of Pateat. */
    allowed: (scope: Scope = "regular") => [...rules[scope]],
    /** A rule a stopped worker left. */
    leave: (origin: string, scope: Scope = "regular") => rules[scope].add(origin),
  };
}
