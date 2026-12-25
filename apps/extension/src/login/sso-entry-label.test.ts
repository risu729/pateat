import { describe, expect, it } from "vitest";
import {
  idpNames,
  labeledEntry,
  labelIsOrigin,
  labelNamesIdp,
  labelWords,
  signInOffer,
  signInPage,
  signsInWithIdp,
} from "./sso-entry-label";

// The four buttons of `flow.idp.hashicorp.com/login` (#1687), as the page shows them.
const broker = [
  { id: "sign-in-ibmid", label: "Sign in with IBMid" },
  { id: "sign-in-github", label: "Sign in with GitHub" },
  { id: "sign-in-sso", label: "Sign in with SSO" },
  { id: "submit-button", label: "Continue" },
];
const pageOrigin = "https://flow.idp.hashicorp.com";
const names = (origin: string, itemName?: string, uris?: string[]) =>
  idpNames({ origin, pageOrigin, itemName, ...(uris ? { uris } : {}) });

describe("a broker page's entry that names the mapped IdP", () => {
  it("picks IBMid by the IdP item's name, though the origin's label is `ibm`", () => {
    expect(labeledEntry(broker, names("https://login.ibm.com", "IBMid"))?.id).toBe("sign-in-ibmid");
  });

  it("picks IBMid by the origin's label alone, as the first word of `IBMid`", () => {
    expect(labeledEntry(broker, names("https://login.ibm.com", "Work login"))?.id).toBe(
      "sign-in-ibmid",
    );
  });

  it("picks GitHub by the origin's registrable label", () => {
    expect(labeledEntry(broker, names("https://github.com"))?.id).toBe("sign-in-github");
  });

  it("picks Google for accounts.google.com", () => {
    const entries = [
      { id: "google", label: "Continue with Google" },
      { id: "email", label: "Continue with email" },
    ];
    expect(labeledEntry(entries, names("https://accounts.google.com"))?.id).toBe("google");
  });

  it("picks Microsoft for login.microsoftonline.com by the item's name", () => {
    const entries = [
      { id: "microsoft", label: "Sign in with Microsoft" },
      { id: "google", label: "Sign in with Google" },
    ];
    expect(labeledEntry(entries, names("https://login.microsoftonline.com", "Microsoft"))?.id).toBe(
      "microsoft",
    );
  });

  // Probes of an independent review: a word that begins a longer registrable label, or a
  // whole word that names a device sign-in, names another thing than the IdP.
  it.each([
    ["Sign in with Microsoft", "https://login.microsoftonline.com"],
    ["Microsoft account", "https://login.microsoftonline.com"],
    ["Sign in with Amazon", "https://synthetic.amazoncognito.com"],
    ["Windows Hello", "https://login.windows.net"],
    ["Sign in with a passkey", "https://passkey.example"],
  ])("never presses %s for %s by the origin alone", (label, origin) => {
    const entries = [
      { id: "probe", label },
      { id: "email", label: "Continue with email" },
    ];
    expect(labeledEntry(entries, names(origin))).toBeUndefined();
  });

  it("never takes a one- or two-letter name by itself", () => {
    const entries = [
      { id: "x", label: "Sign in with X" },
      { id: "email", label: "Continue with email" },
    ];
    expect(labeledEntry(entries, names("https://x.com", "X"))).toBeUndefined();
    expect(labeledEntry(entries, names("https://idp.example", "HP"))).toBeUndefined();
  });

  it("picks nothing when a link or an uninspected entry names the IdP too", () => {
    expect(
      labeledEntry(broker, names("https://login.ibm.com", "IBMid"), ["About IBMid"]),
    ).toBeUndefined();
    expect(
      labeledEntry(broker, names("https://login.ibm.com", "IBMid"), ["Create an account"]),
    ).toMatchObject({ id: "sign-in-ibmid" });
  });

  it("leaves the page's own site out of the IdP item's name", () => {
    const entries = [
      { id: "own", label: "Sign in with HashiCorp" },
      { id: "ibmid", label: "Sign in with IBMid" },
    ];
    // The item's name is the page's own site alone, so it names nothing; `ibm` names IBMid.
    expect(labeledEntry(entries, names("https://login.ibm.com", "HashiCorp"))?.id).toBe("ibmid");
  });

  it("picks by the IdP item's own URIs", () => {
    const entries = [
      { id: "okta", label: "Log in with Okta" },
      { id: "sso", label: "Use SSO" },
    ];
    expect(
      labeledEntry(entries, names("https://idp.example", "Team", ["https://acme.okta.com"]))?.id,
    ).toBe("okta");
  });

  it("matches case-insensitively and after NFKC, on whole words", () => {
    expect(labelWords("Ｓｉｇｎ ｉｎ with ＧｉｔＨｕｂ")).toEqual(["sign", "in", "with", "github"]);
    expect(labelNamesIdp("SIGN IN WITH GITHUB", names("https://github.com"))).toBe(true);
    // A word that merely contains the name is not it.
    expect(labelNamesIdp("Sign in with NotGitHubAtAll", names("https://github.com"))).toBe(false);
  });

  it.each([
    ["Sign in with SSO", "SSO"],
    ["Continue", "Continue"],
  ])("never picks %s, whatever the IdP item is called", (label, itemName) => {
    for (const origin of ["https://login.ibm.com", "https://github.com", "https://sso.example"])
      expect(labelNamesIdp(label, names(origin, itemName))).toBe(false);
  });

  it("picks nothing when no entry names the IdP", () => {
    expect(labeledEntry(broker, names("https://accounts.google.com", "Google"))).toBeUndefined();
  });

  it("picks nothing when two entries name the IdP", () => {
    const entries = [
      { id: "one", label: "Sign in with GitHub" },
      { id: "two", label: "GitHub Enterprise" },
    ];
    expect(labeledEntry(entries, names("https://github.com"))).toBeUndefined();
  });

  it("picks nothing when another entry matches by a prefix", () => {
    const entries = [
      { id: "ibmid", label: "Sign in with IBMid" },
      { id: "ibmcloud", label: "Sign in with IBMcloud" },
    ];
    expect(labeledEntry(entries, names("https://login.ibm.com"))).toBeUndefined();
  });

  it("leaves out a label of the page's own site", () => {
    const entries = [{ id: "own", label: "Sign in with HashiCorp" }];
    expect(labeledEntry(entries, names("https://auth.hashicorp.com"))).toBeUndefined();
  });

  it("does not take a short or generic word as a prefix", () => {
    // `login` begins `loginradius`, but it names a way to sign in, and `git` is too short.
    expect(labelNamesIdp("Login with email", names("https://accounts.loginradius.com"))).toBe(
      false,
    );
    expect(labelNamesIdp("Use git", names("https://github.com"))).toBe(false);
  });

  describe("where Japanese meets Latin letters without a space (#2262)", () => {
    const jre = idpNames({
      origin: "https://id.jreast.co.jp",
      pageOrigin: "https://www.jrepoint.jp",
      itemName: "JRE ID",
    });
    it("picks 「JRE IDでログイン」 for the IdP item called JRE ID", () => {
      const entries = [
        { id: "jre", label: "JRE IDでログイン" },
        { id: "own", label: "ログイン" },
      ];
      expect(labeledEntry(entries, jre)?.id).toBe("jre");
      expect(labelNamesIdp("ＪＲＥ ＩＤでログイン", jre)).toBe(true);
    });
    it("reads an IdP item's own name so too", () => {
      const google = names("https://idp.example", "Googleアカウント");
      expect(labelNamesIdp("Googleアカウントでログイン", google)).toBe(true);
      expect(labelNamesIdp("Googleでログイン", google)).toBe(true);
      expect(labelNamesIdp("LINEアカウントでログイン", google)).toBe(false);
    });
    it.each([
      "JRE POINTでログイン",
      "IDでログイン",
      "JRE ID以外でログイン",
      "JRE IDをお持ちでない方はログイン",
      "JRE IDへ切替前の方のログイン",
      "JRE IDをお忘れの方",
      "JRE IDの新規登録",
      "JRE IDへの切替はこちら",
      "JRE IDマイページにログイン",
    ])("does not take %s for it", (label) => {
      expect(labelNamesIdp(label, jre)).toBe(false);
      // Such a label beside the entry keeps nothing from it.
      const entries = [{ label }, { label: "JRE IDでログイン" }];
      expect(labeledEntry(entries, jre)).toBe(entries[1]);
    });
    it("keeps what it read before", () => {
      const google = names("https://accounts.google.com", "Google");
      for (const label of ["パスワードなしで Google でログイン", "Googleでログイン（簡単）"])
        expect(labelNamesIdp(label, google)).toBe(true);
    });
    it.each([
      ["Googleでログイン", true],
      ["Googleアカウントでログイン", true],
      ["Google ログイン", true],
      ["Googleマップにログイン", false],
      ["Google以外でログイン", false],
      ["Webメールにログイン", false],
      ["WebメールにGoogleでログイン", false],
      ["旧Googleでログイン", false],
    ])("reads whether %s signs in with it: %j", (label, expected) => {
      expect(signsInWithIdp(label, names("https://accounts.google.com", "Google"))).toBe(expected);
    });
    it("names nothing by words for signing in alone", () => {
      for (const itemName of ["SSOログイン", "IDアカウント"])
        expect(labelNamesIdp("SSOでログイン", names("https://idp.example", itemName))).toBe(false);
    });
    it.each(["JRE IDのパスキーでログイン", "JRE ID 生体認証でログイン"])(
      "never presses the device sign-in %s",
      (label) => {
        expect(labeledEntry([{ label }], jre)).toBeUndefined();
      },
    );
  });
});

describe("signInOffer", () => {
  const google = names("https://accounts.google.com", "Google", []);
  it.each([
    ["Continue with Google", "Google"],
    ["Sign in with Google", "Google"],
    ["Sign in with Google (opens in new window)", "Google"],
    ["Mit Google anmelden", "Google"],
    ["Se connecter avec Google", "Google"],
    ["使用 Google 登录", "Google"],
    ["Googleでログイン", "Google"],
    ["Google で続ける", "Google"],
    ["btnGoogleLogin", "Google"],
    ["Continue with GitHub", "GitHub"],
    ["Continue with Google Play Games", "Google Play Games"],
    ["Continue with Epic Games Store", "Epic Games Store"],
    ["btnGitHubLogin", "GitHub"],
    ["Sign up or sign in with Google", "Google"],
    ["Sign in with X", "X"],
    ["LINEでログイン", "LINE"],
    ["ヤフーでログイン", "ヤフー"],
  ])("%j offers %s", (text, label) => {
    expect(signInOffer(text, label, undefined)).toBe("offers");
  });
  it.each([
    ["Google", "Google"],
    ["btn-google-icon", "Google"],
    ["Google logo", "Google"],
    ["Enter with Steam", "Steam"],
    ["Continue with Google. By continuing you agree to the Terms", "Google"],
    ["Googleでログイン（利用規約に同意）", "Google"],
    ["ヤフー", "ヤフー"],
  ])("%j only names %s", (text, label) => {
    expect(signInOffer(text, label, undefined)).toBe("names");
  });
  it.each([
    ["Get it on Google Play", "Google"],
    ["Google Privacy Policy", "Google"],
    ["Sign up with Google", "Google"],
    ["Googleで新規登録", "Google"],
    ["X", "X"],
    ["online", "LINE"],
    ["Online login", "LINE"],
    ["Sign in with Apple", "Google"],
    ["Log in", "Google"],
    ["ヤフーの規約", "ヤフー"],
  ])("%j says nothing of %s", (text, label) => {
    expect(signInOffer(text, label, undefined)).toBeUndefined();
  });
  it("knows the provider by its mapped account's names", () => {
    expect(signInOffer("Continue with Google", "Work", google)).toBe("offers");
    expect(signInOffer("Continue with Steam", "Work", google)).toBeUndefined();
  });
});

describe("labelIsOrigin", () => {
  const page = "https://site.example.test";
  it.each([
    ["GitHub", "https://github.com"],
    ["ＧｉｔＨｕｂ", "https://github.com"],
    ["Google", "https://accounts.google.com"],
    ["Money Forward", "https://id.moneyforward.com"],
  ])("takes %s for %s", (label, origin) => {
    expect(labelIsOrigin(label, origin, page)).toBe(true);
  });
  it.each([
    ["a part of the domain's name", "Steam", "https://store.steampowered.com", page],
    ["more words than the name", "GitHub Enterprise", "https://github.com", page],
    ["another provider", "GitHub", "https://gitlab.com", page],
    ["an unencrypted page", "GitHub", "http://github.com", page],
    ["another port", "GitHub", "https://github.com:8443", page],
    ["a page anyone may publish", "GitHub", "https://someone.github.io", page],
    ["a short name", "X", "https://x.com", page],
    ["a generic word", "SSO", "https://sso.com", page],
    ["the page's own site", "GitHub", "https://github.com", "https://gist.github.com"],
    ["a host without a domain", "localhost", "https://localhost", page],
  ])("does not take %s", (_name, label, origin, site) => {
    expect(labelIsOrigin(label, origin, site)).toBe(false);
  });
});

describe("signInPage", () => {
  it.each([
    [["ログイン", "GitHub", "Google"]],
    [["Continue with GitHub"]],
    [["Log in", "Sign up", "GitHub"]],
  ])("is one that signs in: %s", (texts) => expect(signInPage(texts)).toBe(true));
  it.each([
    [["GitHub"]],
    [["GitHub連携"]],
    [["ログイン設定", "GitHub連携を解除"]],
    [["Continue", "Disconnect GitHub"]],
    [["Continue", "Import from GitHub"]],
    [["ログイン履歴", "GitHub", "ログアウト"]],
    [["Sign in with GitHub", "Sign out"]],
  ])("is not one: %s", (texts) => expect(signInPage(texts)).toBe(false));
});
