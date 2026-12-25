import type { LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { extractLoginObservation, extractSignedInObservation } from "./extract";
import { pathShowsUsername, withoutUsernames } from "./usernames";

// Synthetic usernames only.
const observation = (change: Partial<LoginObservation> = {}): LoginObservation => ({
  version: 1,
  origin: "https://login.example",
  path: "/signin",
  language: "en",
  complete: true,
  candidates: [
    { id: "c1", role: "password", target: { by: "id", value: "password" }, label: "Password" },
    { id: "c2", role: "button", target: { by: "text", value: "Log in" }, label: "Log in" },
  ],
  ...change,
});
const hidden = (value: LoginObservation, usernames: readonly string[]) => {
  const result = withoutUsernames(value, usernames);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.observation;
};
const headings = (texts: string[], usernames: readonly string[]) =>
  hidden(observation({ headings: texts }), usernames).headings;

describe("withoutUsernames", () => {
  afterEach(() => {
    document.title = "";
    document.body.innerHTML = "";
  });

  it("hides a username as a whole text or inside a longer one, ignoring case and width", () => {
    expect(
      headings(
        [
          "taro.yamada",
          "Welcome back, TARO.YAMADA",
          "Signed in as @Taro.Yamada.",
          "ようこそ ｔａｒｏ．ｙａｍａｄａ さん",
          "ようこそtaro.yamadaさん",
        ],
        ["Taro.Yamada"],
      ),
    ).toEqual([
      "[account]",
      "Welcome back, [account]",
      "Signed in as [account].",
      "ようこそ [account] さん",
      "ようこそ[account]さん",
    ]);
  });

  it("covers the title, headings, account texts and every candidate text", () => {
    const result = hidden(
      observation({
        title: "taro - Example",
        headings: ["Hello taro"],
        headerText: "Home Signed in as taro Settings",
        accounts: ["taro Last used"],
        candidates: [
          {
            id: "c1",
            role: "password",
            target: { by: "id", value: "password" },
            label: "Password for taro",
            placeholder: "taro's password",
            description: "Enter the password of taro",
          },
          {
            id: "c2",
            role: "button",
            target: { by: "id", value: "login" },
            label: "Log in as taro",
          },
        ],
      }),
      ["taro"],
    );
    expect(result).toEqual(
      observation({
        title: "[account] - Example",
        headings: ["Hello [account]"],
        headerText: "Home Signed in as [account] Settings",
        accounts: ["[account] Last used"],
        candidates: [
          {
            id: "c1",
            role: "password",
            target: { by: "id", value: "password" },
            label: "Password for [account]",
            placeholder: "[account]'s password",
            description: "Enter the password of [account]",
          },
          {
            id: "c2",
            role: "button",
            target: { by: "id", value: "login" },
            label: "Log in as [account]",
          },
        ],
      }),
    );
    expect(JSON.stringify(result).toLowerCase()).not.toContain("taro");
  });

  it("covers the texts near a code field (ADR 0027)", () => {
    const code = {
      id: "c3",
      role: "text",
      target: { by: "id", value: "otp" },
      autocomplete: "one-time-code",
    } as const;
    const result = hidden(
      observation({
        candidates: [...observation().candidates, code],
        nearCode: ["Code for taro from your authenticator app", "Not taro?"],
      }),
      ["taro"],
    );
    expect(result.nearCode).toEqual([
      "Code for [account] from your authenticator app",
      "Not [account]?",
    ]);
  });

  it("covers the texts near the buttons (ADR 0027)", () => {
    const result = hidden(
      observation({
        nearButtons: ["Verify with the security key of TARO", "Not taro?", "Use another key"],
      }),
      ["taro"],
    );
    expect(result.nearButtons).toEqual([
      "Verify with the security key of [account]",
      "Not [account]?",
      "Use another key",
    ]);
    expect(JSON.stringify(result).toLowerCase()).not.toContain("taro");
  });

  it("drops the texts near the buttons when every button showed a username (ADR 0027)", () => {
    const page = observation({
      candidates: [
        { id: "c1", role: "link", target: { by: "id", value: "help" }, label: "Help" },
        { id: "c2", role: "button", target: { by: "text", value: "taro" }, label: "taro" },
        { id: "c3", role: "link", target: { by: "id", value: "other" }, label: "Other method" },
      ],
      nearButtons: ["Touch your security key to continue.", "Signed in as taro"],
    });
    const result = withoutUsernames(page, ["taro"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.observation).not.toHaveProperty("nearButtons");
    expect(result.observation.candidates.map((candidate) => candidate.id)).toEqual(["c1", "c3"]);
    expect(JSON.stringify(result).toLowerCase()).not.toContain("taro");
    // With a button left, they stay, hidden.
    const kept = hidden(
      observation({
        candidates: [
          ...page.candidates,
          { id: "c4", role: "button", target: { by: "id", value: "verify" }, label: "Verify" },
        ],
        nearButtons: page.nearButtons!,
      }),
      ["taro"],
    );
    expect(kept.nearButtons).toEqual([
      "Touch your security key to continue.",
      "Signed in as [account]",
    ]);
  });

  it("never finds a name inside a longer Latin word", () => {
    expect(
      headings(["Use another account", "Annual report", "Sign in with ann", "ANN"], ["ann"]),
    ).toEqual(["Use another account", "Annual report", "Sign in with [account]", "[account]"]);
    expect(headings(["taro1", "xtaro", "taro_x", "taro-x"], ["taro"])).toEqual([
      "taro1",
      "xtaro",
      "[account]_x",
      "[account]-x",
    ]);
  });

  it("looks for no username shorter than three characters", () => {
    expect(headings(["Sign in with an app", "an", "太郎さん"], ["an", "太郎", " ab "])).toEqual([
      "Sign in with an app",
      "an",
      "太郎さん",
    ]);
    const short = observation({
      path: "/an",
      candidates: [
        ...observation().candidates,
        { id: "c3", role: "button", target: { by: "text", value: "an" }, label: "an" },
      ],
    });
    expect(withoutUsernames(short, ["an"])).toEqual({ ok: true, observation: short });
    // The minimum counts after a leading `@`.
    expect(headings(["Hi ab", "Hi abc"], ["@ab"])).toEqual(["Hi ab", "Hi abc"]);
    expect(headings(["Hi ab", "Hi abc"], ["@abc"])).toEqual(["Hi ab", "Hi [account]"]);
  });

  it("hides the longest of overlapping usernames whole", () => {
    expect(headings(["taro.yamada and taro"], ["taro", "taro.yamada"])).toEqual([
      "[account] and [account]",
    ]);
  });

  it("finds a username in the form the page's own redaction left it in", () => {
    // A run of four or more digits is already `[number]` on a login page.
    expect(headings(["Welcome taro[number]"], ["taro1234"])).toEqual(["Welcome [account]"]);
    // A signed-in page shows every number as `[number]`.
    expect(headings(["Welcome taro[number]"], ["taro12"])).toEqual(["Welcome [account]"]);
    // An email username is already `[email]` and placeholders alone are not looked for, so
    // other addresses and numbers keep their own placeholders.
    expect(
      headings(["Signed in as [email]", "[number] points"], ["taro@example.com", "12345678"]),
    ).toEqual(["Signed in as [email]", "[number] points"]);
  });

  it("hides the start of a name at the end of a text cut at its length limit", () => {
    const cut = `${"x ".repeat(55)}Hi taro.ya`;
    expect(cut).toHaveLength(120);
    const [text] = headings([cut], ["taro.yamada"])!;
    expect(text!.startsWith(`${"x ".repeat(55)}Hi [acc`)).toBe(true);
    expect(text!.length).toBeLessThanOrEqual(120);
    expect(text).not.toContain("ta");
    // A shorter text was not cut, so its end is left as it is.
    expect(headings(["Hi taro.ya"], ["taro.yamada"])).toEqual(["Hi taro.ya"]);
  });

  it("hides a name cut at the end of a signed-in page's header text, at its own limit", () => {
    const header = (text: string) =>
      hidden(observation({ headerText: text }), ["taro.yamada"]).headerText;
    const cut = `${"x ".repeat(495)}Hi taro.ya`;
    expect(cut).toHaveLength(1000);
    const text = header(cut)!;
    expect(text.startsWith(`${"x ".repeat(495)}Hi [acc`)).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).not.toContain("ta");
    // The same end in a shorter header was not cut.
    expect(header(`${"x ".repeat(100)}Hi taro.ya`)).toBe(`${"x ".repeat(100)}Hi taro.ya`);
    // Numbers are hidden before the one cut, so the cut name stays at the end.
    document.body.innerHTML = `<header>${"<span>Points 1,234,567</span> ".repeat(61)}
      <span>abcdefghijkl</span><span>Hi taro.yamada</span></header><button id="logout" type="button">Sign out</button>`;
    const extracted = extractSignedInObservation();
    if (!extracted.ok) throw new Error(extracted.reason);
    expect(extracted.observation.headerText).toHaveLength(1000);
    const shown = hidden(extracted.observation, ["taro.yamada"]).headerText!;
    expect(shown).not.toMatch(/ta$|tar$|taro/u);
    // Whatever the page's text before the name, the read text's own end inside the name
    // never survives the hiding of the numbers before it.
    for (let filler = 0; filler <= 40; filler++) {
      document.body.innerHTML = `<header>${"<span>Points 1,234,567</span> ".repeat(57)}
        <span>${"x".repeat(filler)}</span><span>Hi taro.yamada</span></header>
        <button id="logout" type="button">Sign out</button>`;
      const page = extractSignedInObservation();
      if (!page.ok) throw new Error(page.reason);
      const sent = hidden(page.observation, ["taro.yamada"]).headerText!;
      expect(sent, String(filler)).not.toMatch(/taro/u);
      expect(sent, String(filler)).not.toMatch(/\bt[a-z.]*$/u);
    }
    const long = `${"a ".repeat(498)}taro.yamada`;
    expect(header(long)!.length).toBeLessThanOrEqual(1000);
  });

  it("hides a name cut at the end of a signed-in page's title, headings and labels", () => {
    // Numbers are hidden before the one cut at 120 characters, so a cut name stays at the
    // end of the text, however the page's text before it reads.
    for (let filler = 0; filler <= 40; filler++) {
      const text = `${"Points 1,234,567 ".repeat(5)}${"x".repeat(filler)} Hi taro.yamada`;
      document.title = text;
      document.body.innerHTML = `<h1>${text}</h1>
        <button id="menu" type="button" aria-label="${text}">Menu</button>
        <form><input id="note" type="text" aria-label="${text}" placeholder="${text}"
          aria-describedby="note-hint"><span id="note-hint">Hint ${text}</span></form>`;
      const page = extractSignedInObservation();
      if (!page.ok) throw new Error(page.reason);
      const sent = hidden(page.observation, ["taro.yamada"]);
      const texts = [
        sent.title,
        ...(sent.headings ?? []),
        ...sent.candidates.flatMap(({ label, placeholder, description }) => [
          label,
          placeholder,
          description,
        ]),
      ];
      expect(texts.filter(Boolean), String(filler)).toHaveLength(6);
      for (const shown of texts) {
        if (shown === undefined) continue;
        expect(shown.length, String(filler)).toBeLessThanOrEqual(120);
        expect(shown, String(filler)).not.toMatch(/taro/u);
        expect(shown, String(filler)).not.toMatch(/\bt[a-z.]*$/u);
      }
    }
    // A long attribute is read whole, so joined numbers before the name cannot shorten it.
    document.title = "";
    document.body.innerHTML = `<button id="menu" type="button"
      aria-label="${"1,".repeat(235)} Hi taro.yamada">Menu</button>`;
    const page = extractSignedInObservation();
    if (!page.ok) throw new Error(page.reason);
    const [button] = hidden(page.observation, ["taro.yamada"]).candidates;
    expect(button!.label).toBe("[number], Hi [account]");
  });

  it("keeps hidden texts within the observed-text limit", () => {
    const long = `${"a ".repeat(58)}abc`;
    expect(long).toHaveLength(119);
    const [text] = headings([long], ["abc"])!;
    expect(text!.length).toBeLessThanOrEqual(120);
    expect(text!.startsWith("a a ")).toBe(true);
  });

  it.each([
    ["a text locator", { by: "text", value: "Not Taro?" }],
    ["an id", { by: "id", value: "switch-taro" }],
    ["a name", { by: "name", value: "taro" }],
    ["a test ID", { by: "test-id", value: "TARO-menu" }],
  ] as const)("leaves out a control whose locator holds a username as %s", (_label, target) => {
    const result = hidden(
      observation({
        // The login form's own controls, and a button outside it.
        candidates: [
          ...observation().candidates.map((candidate) => ({ ...candidate, group: "f1" })),
          { id: "c3", role: "button", target, label: "Not you?" },
          { id: "c4", role: "link", target: { by: "id", value: "help" }, label: "Help for taro" },
        ],
      }),
      ["taro"],
    );
    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["c1", "c2", "c4"]);
    expect(JSON.stringify(result).toLowerCase()).not.toContain("taro");
  });

  it("refuses a page whose field locator or path holds a username", () => {
    const field = observation({
      candidates: [
        { id: "c1", role: "email", target: { by: "name", value: "login-taro" } },
        ...observation().candidates.slice(1),
      ],
    });
    expect(withoutUsernames(field, ["taro"])).toEqual({ ok: false, reason: "username-shown" });
    expect(withoutUsernames(observation({ path: "/users/taro/login" }), ["taro"])).toEqual({
      ok: false,
      reason: "username-shown",
    });
    expect(
      withoutUsernames(observation({ path: "/u/%E5%B1%B1%E7%94%B0%E5%A4%AA%E9%83%8E" }), [
        "山田太郎",
      ]),
    ).toEqual({ ok: false, reason: "username-shown" });
    // Only a segment that holds the username as a word of its own counts.
    for (const path of ["/login", "/taroko/signin", "/signin"])
      expect(withoutUsernames(observation({ path }), ["taro"]).ok).toBe(true);
    // An `autocomplete` token is the page's field kind, never a username.
    expect(
      withoutUsernames(
        observation({
          candidates: [
            { id: "c1", role: "text", target: { by: "autocomplete", value: "username" } },
            ...observation().candidates.slice(1),
          ],
        }),
        ["username"],
      ).ok,
    ).toBe(true);
  });

  it("refuses a page whose sign-in words hold a username, as they are stored as read", () => {
    const words = { heading: "Password", button: "Log in" };
    const page = (signInPage: object) =>
      observation({
        candidates: [
          {
            id: "c1",
            role: "password",
            target: { by: "id", value: "secret" },
            autocomplete: "new-password",
            signInPage: { ...words, ...signInPage },
          },
          ...observation().candidates.slice(1),
        ],
      });
    expect(withoutUsernames(page({}), ["taro"]).ok).toBe(true);
    for (const said of [{ heading: "Welcome, taro" }, { title: "taro - Log in" }])
      expect(withoutUsernames(page(said), ["taro"])).toEqual({
        ok: false,
        reason: "username-shown",
      });
  });

  it("reads the raw path for a username that the sent path carries as [id] (ADR 0039)", () => {
    const username = "member0123456789abcdef";
    const page = observation({ path: "/u/[id]/login" });
    expect(withoutUsernames(page, [username], `/u/${username}/login`)).toEqual({
      ok: false,
      reason: "username-shown",
    });
    // Another tenant's ID in the same segment names no account.
    expect(withoutUsernames(page, [username], "/u/0123456789abcdef0123/login").ok).toBe(true);
    // The sent path is still read too.
    expect(
      withoutUsernames(observation({ path: "/users/taro/login" }), ["taro"], "/elsewhere"),
    ).toEqual({ ok: false, reason: "username-shown" });
  });

  it("refuses a page whose dropped button or link may belong to a field's form", () => {
    const grouped = (role: "button" | "link", group?: string) =>
      observation({
        candidates: [
          {
            id: "c1",
            role: "password",
            target: { by: "id", value: "password" },
            ...(group ? { group } : {}),
          },
          {
            id: "c2",
            role,
            target: { by: "text", value: "Log in as taro" },
            ...(group ? { group } : {}),
          },
        ],
      });
    // A submit in the field's form, or a button beside a field outside every form.
    expect(withoutUsernames(grouped("button", "f1"), ["taro"]).ok).toBe(false);
    expect(withoutUsernames(grouped("link", "f1"), ["taro"]).ok).toBe(false);
    expect(withoutUsernames(grouped("button"), ["taro"]).ok).toBe(false);
    // A link outside every form is left out.
    const link = withoutUsernames(grouped("link"), ["taro"]);
    expect(link.ok && link.observation.candidates.map((candidate) => candidate.id)).toEqual(["c1"]);
  });

  it("leaves out a script button outside every form that names a username, while another stays (#2215)", () => {
    const chip = { id: "c1", role: "button", target: { by: "text", value: "Taro" } } as const;
    const field = { id: "c2", role: "password", target: { by: "id", value: "password" } } as const;
    const signIn = { id: "c3", role: "button", target: { by: "text", value: "Log in" } } as const;
    const left = (candidates: LoginObservation["candidates"], aside: string[]) => {
      const result = withoutUsernames(observation({ candidates }), ["taro"], undefined, aside);
      return result.ok ? result.observation.candidates.map(({ id }) => id) : result.reason;
    };
    expect(left([chip, field, signIn], ["c1", "c3"])).toEqual(["c2", "c3"]);
    // Not one the extractor does not name, nor the only button, which may be the submit.
    expect(left([chip, field, signIn], ["c3"])).toBe("username-shown");
    expect(left([chip, field], ["c1"])).toBe("username-shown");
    expect(left([chip, field, { ...signIn, group: "f1" }], ["c1"])).toBe("username-shown");
  });

  it("leaves out a button whose accessible-name locator holds a username (ADR 0048 amendment of 2026-10-19)", () => {
    const named = observation({
      candidates: [
        { id: "c1", role: "button", target: { by: "text", value: "Cancel" }, label: "Cancel" },
        {
          id: "c2",
          role: "button",
          target: { by: "accessible-name", value: "Password for taro" },
          label: "Password for taro",
        },
      ],
    });
    const kept = withoutUsernames(named, ["taro"]);
    expect(kept.ok && kept.observation.candidates.map((candidate) => candidate.id)).toEqual(["c1"]);
  });

  // A click layer is pressed only while its overlaid text equals the label (ADR 0090), so a
  // label hidden as `[account]` could never be matched again.
  it("leaves out a click layer whose overlaid text shows a username, never relabelling it", () => {
    const layer = (id: string, label: string) => ({
      id,
      role: "button" as const,
      target: { by: "id" as const, value: `${id}:areaElement` },
      label,
      overlaid: true as const,
    });
    const page = observation({
      candidates: [
        { id: "c1", role: "password", target: { by: "id", value: "password" }, label: "Password" },
        layer("274", "log on"),
        layer("259", "Not taro?"),
        layer("326", "TARO"),
      ],
    });
    const kept = hidden(page, ["taro"]);
    expect(kept.candidates.map((candidate) => candidate.id)).toEqual(["c1", "274"]);
    expect(kept.candidates[1]).toEqual(layer("274", "log on"));
    expect(JSON.stringify(kept)).not.toContain("[account]");
    expect(JSON.stringify(kept).toLowerCase()).not.toContain("taro");
    // The same text on a button that is no layer is hidden in place, as before.
    const { overlaid: _, ...plain } = layer("259", "Not taro?");
    expect(hidden(observation({ candidates: [plain] }), ["taro"]).candidates).toEqual([
      { ...plain, label: "Not [account]?" },
    ]);
  });

  it("refuses a page left with nothing to describe", () => {
    const only = observation({
      candidates: [{ id: "c1", role: "button", target: { by: "text", value: "Continue as taro" } }],
    });
    expect(withoutUsernames(only, ["taro"])).toEqual({ ok: false, reason: "username-shown" });
  });

  it("returns the observation unchanged without a username to hide", () => {
    const value = observation({ headings: ["Hello taro"] });
    expect(withoutUsernames(value, [])).toEqual({ ok: true, observation: value });
    expect(withoutUsernames(value, ["", "   "])).toEqual({ ok: true, observation: value });
    expect(withoutUsernames(value, ["hanako"])).toEqual({ ok: true, observation: value });
  });

  it("hides a username in a login page and a signed-in page as the extractor reads them", () => {
    document.title = "Sign in - taro2024";
    document.body.innerHTML = `
      <h1>Welcome back, taro2024</h1>
      <form>
        <label for="pw">Password for taro2024</label><input id="pw" type="password">
        <button>Log in</button>
      </form>`;
    const login = extractLoginObservation();
    if (!login.ok) throw new Error(login.reason);
    const shownLogin = hidden(login.observation, ["taro2024"]);
    expect(shownLogin.title).toBe("Sign in - [account]");
    expect(shownLogin.headings).toEqual(["Welcome back, [account]"]);
    expect(shownLogin.candidates[0]!.label).toBe("Password for [account]");

    document.title = "Home";
    document.body.innerHTML = `
      <header><h2>taro12 さん</h2><button id="menu">Menu of TARO12</button></header>
      <main><a href="/settings">Settings</a></main>`;
    const signedIn = extractSignedInObservation();
    if (!signedIn.ok) throw new Error(signedIn.reason);
    const shownSignedIn = hidden(signedIn.observation, ["taro12"]);
    expect(shownSignedIn.headings).toEqual(["[account] さん"]);
    expect(shownSignedIn.candidates.map((candidate) => candidate.label)).toEqual([
      "Menu of [account]",
      "Settings",
    ]);
  });
});

describe("a field named by its place in the sign-in form (ADR 0037)", () => {
  it("refuses a page whose texts in the locator show the username, not one for its own word", () => {
    const shown = (text: string, button = "Log in") =>
      observation({
        candidates: [
          {
            id: "c1",
            role: "password",
            target: { by: "password-form-field", value: "password", button, text },
          },
          { id: "c2", role: "button", target: { by: "id", value: "go" }, label: "Log in" },
        ],
      });
    const page = shown("Your secret");
    expect(hidden(page, ["password"]).candidates).toEqual(page.candidates);
    for (const other of [shown("Password of risu729"), shown("Password", "Log in as risu729")])
      expect(withoutUsernames(other, ["risu729"])).toEqual({ ok: false, reason: "username-shown" });
  });

  it("names it by the value holding a hash where the page shows the username", () => {
    const described = (name: string) => {
      document.body.innerHTML = `<h1>Hi taroyama</h1><form><input id="user">
        <input name="${name}" type="password"><button id="go">Log in</button></form>`;
      const login = extractLoginObservation();
      document.body.innerHTML = "";
      if (!login.ok) throw new Error(login.reason);
      return (usernames: string[]) =>
        withoutUsernames(login.observation, usernames, undefined, login.aside);
    };
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const page = described(`fxb.${uuid}.Value`);
    const password = (usernames: string[]) => {
      const result = page(usernames);
      return result.ok && result.observation.candidates[1]!.target;
    };
    expect(password(["taroyama"])).toEqual({ by: "name", value: `fxb.${uuid}.Value` });
    expect(password(["hanako"])).toEqual({
      by: "password-form-field",
      value: "password",
      button: "Log in",
      text: "Hi taroyama",
    });
    // Refused when that value shows it too.
    expect(described(`taroyama.${uuid}`)(["taroyama"])).toEqual({
      ok: false,
      reason: "username-shown",
    });
  });
});

describe("pathShowsUsername (ADR 0028, owner 2026-10-12 19:45 UTC)", () => {
  it("finds a username in a path segment, as withoutUsernames refuses it", () => {
    expect(pathShowsUsername("/risu729/pateat/pull/1", ["risu729"])).toBe(true);
    expect(pathShowsUsername("/@Taro.Yamada/posts", ["taro.yamada"])).toBe(true);
    expect(pathShowsUsername("/users/taro%40example.com", ["taro@example.com"])).toBe(true);
    // A username holding a format character, such as the ZWNJ of a Persian name.
    expect(
      pathShowsUsername("/u/%D8%B9%D9%84%DB%8C%E2%80%8C%D8%B1%D8%B6%D8%A7", ["علی\u200Cرضا"]),
    ).toBe(true);
    expect(pathShowsUsername("/u/علی\u200Cرضا", ["علی\u200Cرضا"])).toBe(true);
    expect(withoutUsernames(observation({ path: "/risu729/pateat" }), ["risu729"])).toEqual({
      ok: false,
      reason: "username-shown",
    });
  });

  it("finds no username inside a longer word, nor one too short to look for", () => {
    expect(pathShowsUsername("/annual/report", ["ann"])).toBe(false);
    expect(pathShowsUsername("/ab/settings", ["ab"])).toBe(false);
    expect(pathShowsUsername("/signin", ["risu729"])).toBe(false);
    expect(pathShowsUsername("/risu729", [])).toBe(false);
  });
});
