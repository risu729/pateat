import { describe, expect, it } from "vitest";
import {
  createPageReach,
  PAGE_REACH_KEY,
  type PageReach,
  type Reach,
  type ReachPress,
} from "./page-reach";

// How a page was reached, for each way the page before it was reached and each thing that happens
// on it, against the sentences of ADR 0035's amendment of 2026-12-31 ("How it was reached"), and
// what the record keeps. The tables are written from those, not from the code.
const tab = 1;
function store(kept: { value?: unknown; fails?: boolean } = {}) {
  return createPageReach({
    getValue: async () => structuredClone(kept.value) ?? null,
    setValue: async (value: unknown) => {
      if (kept.fails) throw new Error("synthetic storage failure");
      kept.value = structuredClone(value);
    },
  } as Parameters<typeof createPageReach>[0]);
}
const at = (name: string) => ({ documentId: `document-${name}`, path: `/${name}` });
type How = "navigate" | "reload" | "back";
async function show(reach: PageReach, name: string, how: How = "navigate", on = tab) {
  await reach.announced(on, at(name));
  await reach.shown(on, at(name), how);
}
async function loginOn(reach: PageReach, name = "login", on = tab) {
  await reach.loginActed(on, at(name));
  await reach.pressed(on, at(name), "form", true);
}
const reaches = ["link", "acted", "ending", "unknown"] as const satisfies readonly Reach[];
const presses = [
  "link",
  "onward",
  "ending",
  "button",
  "form",
  "other",
] as const satisfies readonly ReachPress[];
/** What to press on the login's page to have the next one reached so. */
const toReach = { link: "link", acted: "button", ending: "ending", unknown: "other" } as const;
/** A tab that shows `page`, reached so after a login. */
async function reached(how: Reach, kept?: Parameters<typeof store>[0]) {
  const reach = store(kept);
  await show(reach, "login");
  await loginOn(reach);
  await show(reach, "home");
  await reach.pressed(tab, at("home"), toReach[how]);
  await show(reach, "page");
  expect(await reach.of(tab, at("page"))).toBe(how);
  return reach;
}
const after = async (reach: PageReach, to = "next", how: How = "navigate") => {
  await show(reach, to, how);
  return reach.of(tab, at(to));
};

describe("each way a page was reached and each thing pressed on it", () => {
  // [reached, pressed] to [this page from then on, the next page].
  const table: Record<Reach, Record<ReachPress | "nothing", [Reach, Reach]>> = {
    link: {
      nothing: ["link", "link"],
      link: ["link", "link"],
      onward: ["link", "link"],
      ending: ["ending", "ending"],
      button: ["acted", "acted"],
      form: ["acted", "acted"],
      other: ["link", "unknown"],
    },
    // An address typed after it passes on what came before, as a link that only leads on does.
    acted: {
      nothing: ["acted", "acted"],
      link: ["acted", "link"],
      onward: ["acted", "acted"],
      ending: ["ending", "ending"],
      button: ["acted", "acted"],
      form: ["acted", "acted"],
      other: ["acted", "unknown"],
    },
    ending: {
      nothing: ["ending", "ending"],
      link: ["ending", "link"],
      onward: ["ending", "ending"],
      ending: ["ending", "ending"],
      button: ["ending", "ending"],
      form: ["ending", "ending"],
      other: ["ending", "ending"],
    },
    unknown: {
      nothing: ["unknown", "unknown"],
      link: ["unknown", "link"],
      onward: ["unknown", "unknown"],
      ending: ["ending", "ending"],
      button: ["acted", "acted"],
      form: ["acted", "acted"],
      other: ["unknown", "unknown"],
    },
  };
  for (const how of reaches)
    it.each([...presses, "nothing"] as const)(
      `a page reached by ${how}, then %s`,
      async (press) => {
        const [here, next] = table[how][press];
        const reach = await reached(how);
        if (press !== "nothing") await reach.pressed(tab, at("page"), press);
        expect(await reach.of(tab, at("page"))).toBe(here);
        const to = await after(reach);
        // Whether an end or a button led there matters only to a login in between, below.
        if (next === "acted") expect(["acted", "ending"]).toContain(to);
        else expect(to).toBe(next);
      },
    );

  it("never reads two presses of which one acts, with no link after it, as a link", async () => {
    const wrong: string[] = [];
    for (const how of reaches)
      for (const first of presses)
        for (const second of presses) {
          /* eslint-disable no-await-in-loop -- each walk is a tab of its own */
          const reach = await reached(how);
          await reach.pressed(tab, at("page"), first);
          await reach.pressed(tab, at("page"), second);
          const to = await after(reach);
          /* eslint-enable no-await-in-loop */
          const fits =
            second === "link" ||
            (second === "onward" && (first === "link" || (first === "onward" && how === "link")));
          if ((to === "link") !== fits) wrong.push(`${how}, ${first}, ${second}: ${to}`);
        }
    expect(wrong).toEqual([]);
  });
});

describe("a login in between", () => {
  /** Another login on the page the tab shows, and the page after it. */
  async function again(reach: PageReach) {
    await loginOn(reach, "again");
    return after(reach);
  }
  it.each([
    ["link", "link"],
    ["onward", "link"],
    ["button", "link"],
    ["form", "link"],
    ["ending", "ending"],
  ] as const)("after %s leads on by %s", async (press, next) => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), press);
    await show(reach, "again");
    expect(await again(reach)).toBe(next);
  });
  // "A login in between does not reset that": 退会 pressed, its page's own button, the login that
  // the site asks for again, and the page that confirms the person before it ends.
  it.each(["button", "form", "other"] as const)(
    "does not reset a link of an end whose page was left by %s",
    async (press) => {
      const reach = await reached("ending");
      await reach.pressed(tab, at("page"), press);
      await show(reach, "again");
      expect(await again(reach)).toBe("ending");
    },
  );
  it("does not reset an end pressed in place, then a button of what it showed", async () => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), "ending");
    await reach.pressed(tab, at("page"), "button");
    await show(reach, "again");
    expect(await again(reach)).toBe("ending");
  });
  it("resets it once a plain link was followed", async () => {
    const reach = await reached("ending");
    await reach.pressed(tab, at("page"), "link");
    await show(reach, "again");
    expect(await again(reach)).toBe("link");
  });
  it("counts another form of its page than the login's own, after it", async () => {
    const reach = store();
    await show(reach, "login");
    await loginOn(reach);
    await reach.pressed(tab, at("login"), "form", false);
    expect(await after(reach)).toBe("acted");
  });
  it("counts a form sent during it on a page where it did no step", async () => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), "form", true);
    expect(await after(reach)).toBe("acted");
  });
});

describe("what is not known", () => {
  it.each(reaches)("is a page shown by Back, after one reached by %s", async (how) => {
    const reach = await reached(how);
    await reach.pressed(tab, at("page"), "link");
    expect(await after(reach, "home", "back")).toBe("unknown");
    expect(await after(reach)).toBe("unknown");
  });
  it("is a page after one that said nothing, until a link is followed", async () => {
    const reach = await reached("link");
    await reach.announced(tab, at("silent"));
    expect(await reach.of(tab, at("silent"))).toBe("unknown");
    expect(await after(reach)).toBe("unknown");
    await reach.pressed(tab, at("next"), "link");
    expect(await after(reach, "later")).toBe("link");
  });
  it("is the tab's first page, another document, another path and another tab", async () => {
    const first = store();
    expect(await after(first)).toBe("unknown");
    const reach = await reached("link");
    expect(await reach.of(tab, { ...at("page"), documentId: "document-other" })).toBe("unknown");
    expect(await reach.of(tab, { ...at("page"), path: "/other" })).toBe("unknown");
    expect(await reach.of(2, at("page"))).toBe("unknown");
  });
  it.each(presses)("is a page once the one before it tells late of %s", async (press) => {
    const reach = await reached("link");
    await reach.pressed(tab, at("home"), press);
    expect(await reach.of(tab, at("page"))).toBe("unknown");
  });
});

describe("the same document and the same page again", () => {
  it.each(reaches)("a reload shows the page reached by %s as it was", async (how) => {
    const reach = await reached(how);
    const again = { ...at("page"), documentId: "document-reloaded" };
    await reach.pressed(tab, at("page"), "other");
    await reach.announced(tab, again);
    await reach.shown(tab, again, "reload");
    expect(await reach.of(tab, again)).toBe(how);
  });
  it.each([
    ["link", "link"],
    ["onward", "link"],
    ["button", "acted"],
    ["form", "acted"],
    ["ending", "ending"],
    ["other", "unknown"],
  ] as const)("another path in place after %s is reached by %s", async (press, next) => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), press);
    const moved = { ...at("page"), path: "/moved" };
    await reach.moved(tab, moved, false);
    expect(await reach.of(tab, moved)).toBe(next);
  });
  it.each(presses)("another path in place through Back is not known after %s", async (press) => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), press);
    const moved = { ...at("page"), path: "/moved" };
    await reach.moved(tab, moved, true);
    expect(await reach.of(tab, moved)).toBe("unknown");
  });
  it("counts a button that Pateat pressed as any other", async () => {
    const reach = await reached("link");
    await reach.acted(tab);
    expect(await reach.of(tab, at("page"))).toBe("acted");
    expect(await after(reach)).toBe("acted");
  });
  it("keeps a page announced twice as it is", async () => {
    const reach = await reached("link");
    await reach.pressed(tab, at("page"), "button");
    await show(reach, "page");
    expect(await reach.of(tab, at("page"))).toBe("acted");
  });
});

describe("a tab without a login", () => {
  const near = { near: true };
  /** Shows a page of a site that an item matches. */
  async function apart(reach: PageReach, name: string, how = near, of = tab) {
    await reach.announced(of, at(name), how);
    await reach.began(of, at(name));
    await reach.shown(of, at(name), "navigate", true);
  }
  it("begins with a page that is not known, and follows a link from it", async () => {
    const reach = store();
    await reach.announced(tab, at("home"), near);
    await reach.shown(tab, at("home"), "navigate", true);
    await reach.pressed(tab, at("home"), "link");
    // No record began, as the page may be none to follow.
    await apart(reach, "first");
    expect(await reach.of(tab, at("first"))).toBe("unknown");
    await reach.pressed(tab, at("first"), "link");
    await apart(reach, "page");
    expect(await reach.of(tab, at("page"))).toBe("link");
  });
  it.each(presses)("reads %s as a tab with a login does", async (press) => {
    const reach = store();
    await apart(reach, "home");
    await reach.pressed(tab, at("home"), "link");
    await apart(reach, "page");
    await reach.pressed(tab, at("page"), press);
    await apart(reach, "next");
    const other = await reached("link");
    await other.pressed(tab, at("page"), press);
    expect(await reach.of(tab, at("next"))).toBe(await after(other));
  });
  it("does not know what a page of another site led to", async () => {
    const reach = store();
    await apart(reach, "mail");
    await reach.pressed(tab, at("mail"), "link");
    await apart(reach, "page", { near: false });
    expect(await reach.of(tab, at("page"))).toBe("unknown");
  });
  it("forgets a page that is none to follow, but none that said something", async () => {
    const kept: { value?: unknown } = {};
    const reach = store(kept);
    await apart(reach, "home");
    await reach.ended(tab, "document-home");
    expect(kept.value).toHaveLength(1);
    await reach.announced(tab, at("news"), { near: false });
    // Another document's answer comes late.
    await reach.ended(tab, "document-home");
    expect(kept.value).toHaveLength(1);
    await reach.ended(tab, "document-news");
    expect(kept.value).toEqual([]);
  });
  it("gives a page after a login nothing of a page beside it", async () => {
    const reach = await reached("link");
    await apart(reach, "beside", { near: false });
    await reach.pressed(tab, at("beside"), "link");
    expect(await after(reach)).toBe("unknown");
  });
  it("starts anew once Pateat logs in there, but for a link to an end", async () => {
    for (const [press, how] of [
      ["button", "link"],
      ["ending", "ending"],
    ] as const) {
      /* eslint-disable no-await-in-loop -- one after another */
      const reach = store();
      await apart(reach, "home");
      await reach.pressed(tab, at("home"), press);
      await apart(reach, "login");
      await reach.loginActed(tab, at("login"));
      expect(await after(reach)).toBe(how);
      /* eslint-enable no-await-in-loop */
    }
  });
  it("never takes the place of a tab with a login", async () => {
    const reach = await reached("link");
    // eslint-disable-next-line no-await-in-loop -- in this order
    for (let other = 100; other < 200; other += 1) await apart(reach, "page", near, other);
    expect(await reach.of(tab, at("page"))).toBe("link");
  });
});

describe("the record", () => {
  it("is the session's, and holds a document's ID, its path and these states alone", async () => {
    expect(PAGE_REACH_KEY).toBe("session:pateat.page-reach.v1");
    const kept: { value?: unknown } = {};
    const reach = await reached("ending", kept);
    await reach.pressed(tab, at("page"), "link");
    expect(kept.value).toEqual([
      {
        tabId: tab,
        page: {
          documentId: "document-page",
          path: "/page",
          reach: "ending",
          next: "link",
          before: "ending",
          read: true,
        },
      },
    ]);
  });
  it.each(reaches)("gives a restarted worker the page reached by %s", async (how) => {
    const kept: { value?: unknown } = {};
    await reached(how, kept);
    expect(await store(kept).of(tab, at("page"))).toBe(how);
  });
  it.each([["text"], [{}], [[{ tabId: 1, page: { reach: "link" } }]], [undefined]])(
    "that reads as %j is none",
    async (value) => {
      const reach = store({ value });
      expect(await reach.of(tab, at("page"))).toBe("unknown");
      await show(reach, "login");
      await loginOn(reach);
      expect(await after(reach)).toBe("link");
    },
  );
  it("forgets a page it cannot write, also for a restarted worker", async () => {
    const kept: { value?: unknown; fails?: boolean } = {};
    const reach = await reached("link", kept);
    kept.fails = true;
    await reach.pressed(tab, at("page"), "button");
    expect(await reach.of(tab, at("page"))).toBe("unknown");
    kept.fails = false;
    expect(await after(reach)).toBe("unknown");
  });
  it("keeps each tab for itself, moves a replaced one, and drops the oldest", async () => {
    const reach = await reached("link");
    await show(reach, "page", "navigate", 2);
    expect(await reach.of(2, at("page"))).toBe("unknown");
    expect(await reach.of(tab, at("page"))).toBe("link");
    await reach.replaced(3, tab);
    expect(await reach.of(3, at("page"))).toBe("link");
    expect(await reach.of(tab, at("page"))).toBe("unknown");
    await reach.removed(3);
    expect(await reach.of(3, at("page"))).toBe("unknown");
    const many = await reached("link");
    // eslint-disable-next-line no-await-in-loop -- in this order
    for (let other = 100; other < 164; other += 1) await show(many, "page", "navigate", other);
    expect(await many.of(tab, at("page"))).toBe("unknown");
  });
});
