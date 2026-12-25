import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SsoCandidate } from "./sso-vault";
import {
  evidence,
  idpOrigin,
  otherItem,
  selected,
  snapshotId,
  ssoHarness,
  type SsoHarness,
} from "./sso-choice-fixture";

// A URL-form method without a saved mapping (ADR 0085 amendment of 2026-11-18, owner:
// SSO starts automatically on the login page): where discovery finds exactly one IdP item,
// whose own concrete URIs hold the method's origin and whose username is the site item's,
// that item is used for this sign-in, unsaved. Discovery itself compares the usernames
// and reads only concrete URIs (`sso-vault.ts`, `crypto/sso.ts`).
const fixtures: SsoHarness[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => {
  for (const h of fixtures.splice(0)) h.controller.invalidateAll();
  vi.useRealTimers();
});
const automatic = { automatic: true, native: { passkey: false, password: true } };
// The one entry whose own destination is the IdP origin, pressed by the exact rule.
const pressable = {
  ...automatic,
  entries: [{ id: "provider", label: "Continue" }],
  entryCurrent: async () => true,
  entryOrigin: async (_id: string, origin: string) => origin === idpOrigin,
};
const other = { account: { connectionId: "other", itemId: otherItem }, snapshotId };
function setup(form: "url" | "bracket" = "url") {
  const h = ssoHarness([
    { method: { number: 1 }, automatic: true, form, ...(form === "url" ? {} : { label: "P" }) },
  ]);
  fixtures.push(h);
  const found = (candidates: SsoCandidate[]) =>
    h.source.candidates.mockResolvedValue({
      ok: true,
      data: { sourceEvidence: evidence, policyRevision: h.saved.snapshot.revision, candidates },
    });
  return { h, found };
}
const pendingOf = async (pending: { result: Promise<unknown> }) => {
  let answer: unknown;
  void pending.result.then((value) => {
    answer = value;
    return undefined;
  });
  await Promise.resolve();
  return answer;
};

describe("a URL-form method's only IdP item", () => {
  it("is used by itself, validated as a saved mapping is, and never saved", async () => {
    const { h } = setup();
    const pending = await h.request(pressable);
    const answer = await pending.result;
    if (!answer.ok) throw new Error(answer.reason);
    expect(h.source.validate).toHaveBeenCalledWith(
      expect.objectContaining({ method: { number: 1 } }),
      selected,
      undefined,
    );
    expect(await h.controller.consume(answer.choiceId)).toMatchObject({
      ok: true,
      selection: { kind: "sso", selected, entryId: "provider" },
    });
    expect(h.updateSettings).not.toHaveBeenCalled();
    expect(h.saved.snapshot.settings.ssoMappings ?? []).toEqual([]);
  });

  it("is decided again on the next offer, as after a vault change adds a second item", async () => {
    const { h, found } = setup();
    expect((await (await h.request(pressable)).result).ok).toBe(true);
    found([
      { account: selected.account, snapshotId, origins: [idpOrigin] },
      { ...other, origins: [idpOrigin] },
    ]);
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
  });

  it.each([
    [
      "two IdP items hold the origin",
      [
        { account: selected.account, snapshotId, origins: [idpOrigin] },
        { ...other, origins: [idpOrigin] },
      ],
    ],
    // Discovery leaves out an item whose username is not the site item's.
    ["no item has the site item's username", []],
  ])("leaves the mapping to the person when %s", async (_, candidates) => {
    const { h, found } = setup();
    found(candidates);
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    expect(await pendingOf(pending)).toBeUndefined();
    const shown = await h.offer();
    expect(shown).toMatchObject({ reason: "mapping-required" });
    // The popup's explicit mapping chooser lists them, none chosen.
    expect(shown.methods[0]).not.toHaveProperty("selectedId");
    expect(shown.methods[0]!.candidates).toHaveLength(candidates.length);
    expect(h.source.validate).not.toHaveBeenCalled();
  });

  it("keeps discovery's refusal, as for an item that holds the origin only by a Regex rule", async () => {
    const { h } = setup();
    h.source.candidates.mockResolvedValue({ ok: false, reason: "uri-unavailable" });
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "uri-unavailable" });
    expect(h.source.validate).not.toHaveBeenCalled();
  });

  it("is not used when its validation refuses", async () => {
    const { h } = setup();
    h.source.validate.mockResolvedValue({ ok: false, reason: "field-unreadable" });
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
  });

  it("is not used for a bracket-form method whose label does not name its origin", async () => {
    const { h } = setup("bracket");
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
    expect(h.source.validate).not.toHaveBeenCalled();
  });

  it("is never used over a saved mapping that no longer qualifies", async () => {
    const { h, found } = setup();
    await h.request();
    expect(await h.choose()).toEqual({ ok: true });
    // The saved IdP item is refused; discovery now finds another one alone.
    h.source.validate.mockResolvedValueOnce({ ok: false, reason: "item-inactive" });
    found([{ ...other, origins: [idpOrigin] }]);
    const pending = await h.request(pressable);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "item-inactive" });
    expect(h.source.validate).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ account: other.account }),
      undefined,
    );
  });

  it("is not used when its account is not in the vault catalog", async () => {
    const { h, found } = setup();
    found([
      { account: { connectionId: "gone", itemId: otherItem }, snapshotId, origins: [idpOrigin] },
    ]);
    const pending = await h.request(pressable);
    expect(pending.waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
    expect(h.source.validate).not.toHaveBeenCalled();
  });

  it("is not used once the offer is withdrawn while it is validated", async () => {
    const { h } = setup();
    h.source.validate.mockImplementation(async () => {
      h.controller.invalidateAll();
      return { ok: true, data: { sourceEvidence: evidence, policyRevision: 7, candidates: [] } };
    });
    const pending = await h.request(pressable);
    expect(await pending.result).toMatchObject({ ok: false });
    const after = await h.controller.get(7);
    expect(after.ok && after.offer).toBeFalsy();
  });

  it("tells the popup it is inferred, and has no mapping to remove", async () => {
    const { h } = setup();
    // No entry is decided, so the offer waits for the person, with the IdP inferred.
    const pending = await h.request(automatic);
    expect(pending.waiting).toBe(true);
    const shown = await h.offer();
    expect(shown.methods[0]).toMatchObject({ inferred: true, selectedId: expect.any(String) });
    expect(shown.methods[0]).not.toHaveProperty("mapped");
    expect(
      await h.controller.choose({
        tabId: 7,
        offerId: shown.id,
        selection: { kind: "unmap", method: { number: 1 } },
      }),
    ).toEqual({ ok: false, reason: "mapping-not-saved" });
    expect(h.updateSettings).not.toHaveBeenCalled();
    expect((await h.offer()).methods[0]).toMatchObject({ inferred: true });
  });

  it("is saved only when the person maps it in the chooser", async () => {
    const { h } = setup();
    await h.request();
    expect(await h.choose()).toEqual({ ok: true });
    expect(h.updateSettings).toHaveBeenCalledTimes(1);
  });
});

// A bracket-form method without a saved mapping (ADR 0085 amendment of 2026-12-25, owner,
// #2052): `SSO` = `[GitHub] …`. Discovery gives the items with that username.
describe("a bracket-form method's account", () => {
  const github = "https://github.com";
  const onPage = (seen: number[], unnamed: number[] = []) => ({
    seen: new Set(seen),
    absent: new Set(unnamed),
    unnamed: new Set(unnamed),
    noEntry: new Set<number>(),
    passkeyAbsent: true,
  });
  const shown = { ...automatic, onPage: onPage([1]) };
  function bracket(label = "GitHub") {
    const h = ssoHarness([{ method: { number: 1 }, automatic: true, form: "bracket", label }]);
    fixtures.push(h);
    const found = (...lists: { account: SsoCandidate["account"]; origins: string[] }[]) =>
      h.source.candidates.mockResolvedValue({
        ok: true,
        data: {
          sourceEvidence: evidence,
          policyRevision: h.saved.snapshot.revision,
          candidates: lists.map((entry) => ({ ...entry, snapshotId })),
        },
      });
    return { h, found };
  }
  const waits = async (h: SsoHarness, extra: Parameters<SsoHarness["request"]>[0] = shown) => {
    expect((await h.request(extra)).waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
    expect((await h.offer()).methods[0]).not.toHaveProperty("selectedId");
    expect(h.source.validate).not.toHaveBeenCalled();
  };

  it("is the only saved one at the origin the label names, and is never saved", async () => {
    const { h, found } = bracket();
    // The same username at another provider names nothing here.
    found(
      { account: selected.account, origins: [github] },
      { account: other.account, origins: ["https://gitlab.com"] },
    );
    const answer = await (await h.request(shown)).result;
    if (!answer.ok) throw new Error(answer.reason);
    const idp = { account: selected.account, origin: github };
    expect(h.source.validate).toHaveBeenCalledWith(expect.anything(), idp, undefined);
    expect(await h.controller.consume(answer.choiceId)).toMatchObject({
      ok: true,
      selection: { kind: "sso", selected: idp, label: "GitHub" },
    });
    expect(h.updateSettings).not.toHaveBeenCalled();
  });
  it.each([
    ["two items hold it", [selected.account, other.account], [github]],
    ["one item holds two such origins", [selected.account], [github, "https://gist.github.com"]],
    // It may sign in there, as Microsoft's does at `login.live.com`.
    ["the item holds another origin", [selected.account], [github, "https://login.live.com"]],
    ["no item holds one", [selected.account], ["https://gitlab.com"]],
    ["no item has the username", [], []],
  ])("is left to the person when %s", async (_, accounts, origins) => {
    const { h, found } = bracket();
    found(...accounts.map((account) => ({ account, origins })));
    await waits(h);
  });
  it.each([
    ["the page does not show its button", { ...automatic, onPage: onPage([]) }],
    ["the page was not read", automatic],
    ["the person asked for the login", { ...shown, automatic: "sso" as const }],
  ])("is left to the person when %s", async (_, extra) => {
    const { h, found } = bracket();
    found({ account: selected.account, origins: [github] });
    await h.request(extra);
    expect((await h.offer()).methods[0]).toMatchObject({ reason: "mapping-required" });
    expect(h.source.validate).not.toHaveBeenCalled();
  });
  it("is not one that another method uses, whose own mapping still signs in", async () => {
    const h = ssoHarness(
      ["GitHub", "Example"].map((label, index) => ({
        method: { number: index + 1 },
        automatic: index === 0,
        form: "bracket" as const,
        label,
      })),
    );
    fixtures.push(h);
    // `SSO 2` is mapped to the account that alone fits `SSO`'s label.
    await h.request();
    expect(await h.choose("mapping", 2)).toEqual({ ok: true });
    h.candidateLists.set(1, [
      { account: { connectionId: "other", itemId: otherItem }, snapshotId, origins: [github] },
    ]);
    h.source.validate.mockClear();
    expect((await h.request({ ...automatic, onPage: onPage([1, 2]) })).waiting).toBe(true);
    expect((await h.offer()).methods).toMatchObject([
      { reason: "mapping-required" },
      { mapped: true },
    ]);
    expect((await h.offer()).methods[0]).not.toHaveProperty("inferred");
    // Where the page shows only `SSO 2`'s button, it signs in as mapped.
    const page = { ...onPage([1, 2]), noEntry: new Set([1]) };
    expect((await (await h.request({ ...automatic, onPage: page })).result).ok).toBe(true);
  });
  it("is not used when its validation refuses", async () => {
    const { h, found } = bracket();
    found({ account: selected.account, origins: [github] });
    h.source.validate.mockResolvedValue({ ok: false, reason: "field-unreadable" });
    expect((await h.request(shown)).waiting).toBe(true);
    expect(await h.offer()).toMatchObject({ reason: "mapping-required" });
  });
  // UNSW's housing portal (#2351): `SSO` = `[Microsoft] …`, and a "Student Login" button.
  describe("on a page that names no provider", () => {
    const page = { ...automatic, onPage: onPage([], [1]) };
    const entra = "https://login.microsoftonline.com";
    it.each([
      ["its one origin", [entra], entra],
      ["one the label does not begin", ["https://login.live.com"], "https://login.live.com"],
      ["the one the label begins", ["https://portal.example.test", entra], entra],
    ])("is the only item with the username, at %s", async (_, origins, origin) => {
      const { h, found } = bracket("Microsoft");
      found({ account: selected.account, origins });
      const answer = await (await h.request(page)).result;
      if (!answer.ok) throw new Error(answer.reason);
      expect(await h.controller.consume(answer.choiceId)).toMatchObject({
        ok: true,
        selection: { kind: "sso", selected: { account: selected.account, origin } },
      });
      expect(h.updateSettings).not.toHaveBeenCalled();
    });
    it("is the one of several items with the username that the label begins", async () => {
      const { h, found } = bracket("Microsoft");
      found(
        { account: other.account, origins: ["https://moodle.example.test"] },
        { account: selected.account, origins: [entra] },
      );
      const answer = await (await h.request(page)).result;
      if (!answer.ok) throw new Error(answer.reason);
      const consumed = await h.controller.consume(answer.choiceId);
      expect(consumed).toMatchObject({
        ok: true,
        selection: { kind: "sso", selected: { account: selected.account, origin: entra } },
      });
      expect(consumed).not.toHaveProperty("ssoMiss");
    });
    const both = [selected.account, other.account];
    it.each([
      ["the label begins two items", both, [entra], "items-2"],
      ["it begins none of two items", both, ["https://a.test"], "items-2"],
      [
        "it begins two origins",
        [selected.account],
        [entra, "https://www.microsoft.com"],
        "items-1",
      ],
      [
        "it begins none of several",
        [selected.account],
        ["https://a.test", "https://b.test"],
        "items-1",
      ],
      ["no item has it", [], [], "items-0"],
    ])("is none when %s, and the password follows", async (_, accounts, origins, ssoMiss) => {
      const { h, found } = bracket("Microsoft");
      found(...accounts.map((account) => ({ account, origins })));
      const answer = await (await h.request(page)).result;
      if (!answer.ok) throw new Error(answer.reason);
      expect(await h.controller.consume(answer.choiceId)).toMatchObject({
        selection: { kind: "native", route: "password" },
        ssoMiss,
      });
    });
    it("is none when the label begins only the shared host of one item", async () => {
      const { h, found } = bracket("GitHub");
      found(
        { account: other.account, origins: ["https://someone.github.io"] },
        { account: selected.account, origins: ["https://moodle.example.test"] },
      );
      const answer = await (await h.request(page)).result;
      if (!answer.ok) throw new Error(answer.reason);
      expect(await h.controller.consume(answer.choiceId)).toMatchObject({
        selection: { kind: "native", route: "password" },
        ssoMiss: "items-2",
      });
    });
    it("says why the search or the check of the account refused", async () => {
      const { h, found } = bracket("Microsoft");
      const miss = async () => {
        const answer = await (await h.request(page)).result;
        if (!answer.ok) throw new Error(answer.reason);
        const consumed = await h.controller.consume(answer.choiceId);
        return consumed.ok ? consumed.ssoMiss : undefined;
      };
      h.source.candidates.mockResolvedValue({ ok: false, reason: "uri-unavailable" });
      expect(await miss()).toBe("uri-unavailable");
      found({ account: selected.account, origins: [entra] });
      h.source.validate.mockResolvedValue({ ok: false, reason: "field-unreadable" });
      expect(await miss()).toBe("invalid");
    });
  });
});
