import { describe, expect, it } from "vitest";
import { createPageReach, type PageReach, type ReachPress } from "./page-reach";

// How the page a tab shows was reached (ADR 0035 amendment of 2026-12-31). Synthetic paths only.
const tab = 1;
function store(kept: { value?: unknown } = {}) {
  return createPageReach({
    getValue: async () => kept.value ?? null,
    setValue: async (value: unknown) => {
      kept.value = value;
    },
  } as Parameters<typeof createPageReach>[0]);
}
const at = (name: string) => ({ documentId: `document-${name}`, path: `/${name}` });
/** Shows a page that says what is pressed on it. */
async function show(
  reach: PageReach,
  name: string,
  how: "navigate" | "reload" | "back" = "navigate",
) {
  await reach.announced(tab, at(name));
  await reach.shown(tab, at(name), how);
}
/** A login on its page, and the page it leads to. */
async function loggedIn(kept?: { value?: unknown }) {
  const reach = store(kept);
  await show(reach, "login");
  await reach.loginActed(tab, at("login"));
  await reach.pressed(tab, at("login"), "form", true);
  await show(reach, "home");
  return reach;
}
const next = async (
  reach: PageReach,
  from: string,
  press: ReachPress | undefined,
  to = "confirm",
) => {
  if (press) await reach.pressed(tab, at(from), press);
  await show(reach, to);
  return reach.of(tab, at(to));
};

describe("createPageReach", () => {
  it("counts the login's own form as no other form", async () => {
    const reach = await loggedIn();
    expect(await reach.of(tab, at("home"))).toBe("link");
  });

  it.each([
    ["link", "link"],
    [undefined, "link"],
    ["onward", "link"],
    ["button", "acted"],
    ["form", "acted"],
    ["ending", "ending"],
    ["other", "unknown"],
  ] as const)("after %s the next page is reached by %s", async (press, reached) => {
    expect(await next(await loggedIn(), "home", press)).toBe(reached);
  });

  it.each([
    ["another login", undefined, "acted"],
    ["a link that only goes on", "onward", "acted"],
    ["a link", "link", "link"],
  ] as const)(
    "after a passkey page was pressed, %s leads there by %s: %s",
    async (_, press, reached) => {
      const reach = await loggedIn();
      expect(await next(reach, "home", "link")).toBe("link");
      await reach.acted(tab, "/confirm");
      expect(await reach.of(tab, at("confirm"))).toBe("acted");
      // The person goes back, the site asks for the login once more, and then leads on.
      await show(reach, "home", "back");
      await show(reach, "login");
      await reach.loginActed(tab, at("login"));
      expect(await next(reach, "login", press, "start")).toBe("link");
      expect(await next(reach, "start", undefined)).toBe(reached);
    },
  );

  it("starts anew with the next link, but not with one that only goes on", async () => {
    const reach = await loggedIn();
    expect(await next(reach, "home", "form", "survey")).toBe("acted");
    expect(await next(reach, "survey", "onward")).toBe("acted");
    expect(await next(reach, "confirm", "link", "account")).toBe("link");
  });

  it.each([
    ["button", "link"],
    ["ending", "ending"],
  ] as const)("after %s another login leads on by %s", async (press, reached) => {
    const reach = await loggedIn();
    await next(reach, "home", press, "login");
    await reach.loginActed(tab, at("login"));
    expect(await next(reach, "login", undefined, "home")).toBe(reached);
  });

  it("counts a link or button of an end that shows the question in place", async () => {
    const reach = await loggedIn();
    await reach.pressed(tab, at("home"), "ending");
    expect(await reach.of(tab, at("home"))).toBe("ending");
  });

  it("does not know a page reached from one that said nothing, or by Back", async () => {
    const reach = await loggedIn();
    await reach.announced(tab, at("silent"));
    expect(await next(reach, "silent", undefined)).toBe("unknown");
    await show(reach, "home", "back");
    expect(await reach.of(tab, at("home"))).toBe("unknown");
  });

  it("follows a page that shows another path in place", async () => {
    const reach = await loggedIn();
    const moved = { documentId: "document-home", path: "/confirm" };
    await reach.pressed(tab, moved, "button");
    await reach.moved(tab, moved, false);
    expect(await reach.of(tab, moved)).toBe("acted");
    await reach.pressed(tab, moved, "link");
    await reach.moved(tab, at("home"), false);
    expect(await reach.of(tab, at("home"))).toBe("link");
  });

  it("reads a reloaded page as the one before it was reached", async () => {
    const reach = await loggedIn();
    expect(await next(reach, "home", "button")).toBe("acted");
    await reach.announced(tab, { ...at("confirm"), documentId: "document-again" });
    await reach.shown(tab, { ...at("confirm"), documentId: "document-again" }, "reload");
    expect(await reach.of(tab, { ...at("confirm"), documentId: "document-again" })).toBe("acted");
  });

  it("survives a restarted worker and forgets a closed tab", async () => {
    const kept: { value?: unknown } = {};
    await loggedIn(kept);
    const again = store(kept);
    expect(await again.of(tab, at("home"))).toBe("link");
    await again.removed(tab);
    expect(await again.of(tab, at("home"))).toBe("unknown");
    expect(kept.value).toEqual([]);
  });
});
