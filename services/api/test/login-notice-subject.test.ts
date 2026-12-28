import { describe, expect, it } from "vitest";
import {
  LOGIN_NOTICE_PLUGIN_ID,
  loginNoticeManifest,
  loginNoticeManifestJson,
} from "../src/login-notices/manifest";
import { isSignInNotice } from "../src/login-notices/subject";
import { FumiLoginNotice, sha256 } from "./fumi-harness";

// The subjects of sign-in notices and the manifest fumi pins (ADR 0095): synthetic subjects
// of an invented site only.

const NOTICES = [
  "New sign-in to your Example account",
  "New sign-in to Example",
  "[Example Account] New sign-in",
  "New sign in to Example",
  "Your Example account: Access from new web or mobile device",
  "[Alert] New login from a different IP address",
  "New login alert",
  "New login to Example",
  "New login to your Example Account",
  "New sign-in detected on your Example account",
  "A new device logged into your account",
  "New Device Logged In From Chrome",
  "Sign-in notification from Example ID",
  "Login from a new device detected on Example",
  "myExample sign in activity from a new device",
  "ExampleAccount new browser login [Example]",
  "Did you just sign in to Example?",
  "Did you just log in near Exampleville on a new device?",
  "[Example] Please review this sign in",
  "Example account sign in from a new device",
  "Unrecognized device signed in to your account",
  "ログインのお知らせ",
  "【Example ID】ログインのお知らせ",
  "Exampleアカウントへの新しいログイン",
  "【Example】ログイン通知",
  "新しい端末からのログインがありました",
  "サインインのお知らせ",
  "新しいデバイスでログインしました",
  "未登録の端末からのログインを検知しました",
];

const OTHERS = [
  "Your sign-in code is 482913",
  "Sign in to Example with this link",
  "Verify your new device to sign in",
  "Your recent login attempt on Example",
  "Failed login from a new device",
  "Blocked sign-in from a new device",
  "Reset your password",
  "You registered a passkey",
  "A sign-in method was added to your account",
  "Security alert",
  "Unusual Login Activity",
  "Example: Login Confirmation",
  "Update your sign-in method",
  "Introducing the new sign-in experience",
  "Your new login details",
  "Weekly newsletter",
  "Someone tried to log in from a new device",
  "We rejected a new login",
  "New login unsuccessful",
  "New login: we stopped it",
  "New login request from Chrome",
  "Sign-in request from a new device",
  "New sign-in request",
  "No new sign-in detected",
  "New login system for your account",
  "New sign-in policy",
  "New login rules",
  "New unauthorized login detected",
  "New unauthorised login detected",
  "New fraudulent login detected",
  "New malicious sign-in detected",
  "New login declined",
  "New login was cancelled",
  "New sign-in: we couldn\u2019t let it through",
  "New login didn't succeed",
  "New login detected: your account may be compromised",
  "New unfamiliar login",
  "New login error",
  "New sign-in problem",
  "New sign-in issue on your account",
  "New sign-in restricted",
  "New login disallowed",
  "New login forbidden",
  "New login terminated",
  "New sign-in revoked",
  "New sign-in timed out",
  "New sign-in challenged",
  "New sign-in pending",
  "Invalid login from a new device",
  "Incorrect login from a new device",
  "Incomplete login from a new device",
  "Too many login errors from a new device",
  "Critical security alert: new sign-in",
  "New unexpected login",
  "New anomalous login",
  "New login flagged",
  "Action needed: new sign-in",
  "New login URL",
  "New login token",
  "New login timed-out",
  "New login email address",
  "New login emails",
  "Your new login ID",
  "Your new login information",
  "A new way to sign in to Example",
  "",
  "ログインに失敗しました",
  "ログイン認証コードのお知らせ",
  "ログインパスワード変更のお知らせ",
  "ログイン画面リニューアルのお知らせ",
  "ログイン不具合のお知らせ",
  "新しいログインのご案内",
  "【重要】ログイン仕様のお知らせ",
  "新しいサインイン体験のご案内",
  "二段階ログイン導入のお知らせ",
  "ログイン連携のお知らせ",
  "ログイン方法変更のお知らせ",
  "ログインを拒否しました",
  "新しい端末からのログインを阻止しました",
  "新しい端末からのログインを防ぎました",
  "疑わしいログインを検知しました",
  "第三者によるログインを検知しました",
  "見覚えのないログインがありました",
  "ログインを保留しました",
  "ログインできませんでした",
  "ログインに関する重要な警告のお知らせ",
  "ログインエラーのお知らせ",
  "ログイン回数超過のお知らせ",
  "ログイン規制のお知らせ",
  "ログインを却下しました",
  "ログインを取り消しました",
  "ログインがキャンセルされました",
  "ログインを禁止しました",
  "ログインに問題がありました",
  "新しい端末からログインしようとしました",
  "通常と異なる環境からのログインを検知しました",
  "普段と違うログインを検知しました",
  "いつもと異なるログインがありました",
  "覚えのないログインがありました",
  "なりすましログインを検知しました",
  "他人によるログインを検知しました",
  "悪意のあるログインを検知しました",
  "ログインURLのお知らせ",
  "ログインIDのお知らせ",
  "ログイン情報のお知らせ",
  "ログイン用 IDのお知らせ",
  "ログイン URLのお知らせ",
  "ログイン用メールアドレスのお知らせ",
  "ログイン用Eメールアドレスのお知らせ",
  "新しい端末でのログインに成功していません",
  "ログイン不成功のお知らせ",
  "ログインアカウントのお知らせ",
  "ログインして新しいお知らせを見る",
  "ログインが必要なお知らせ",
];

/** Whether fumi's `match` offers a mail with this subject. */
function offered(subject: string) {
  const values = loginNoticeManifest.match.replaceAll(
    /subject\.contains\("([^"\\]+)"\)/gu,
    (_, word: string) => (subject.includes(word) ? "T" : "F"),
  );
  // Each parenthesis holds one alternative of words; then `&&` before `||`.
  const groups = values.replaceAll(/\(([TF](?: \|\| [TF])*)\)/gu, (_, any: string) =>
    any.includes("T") ? "T" : "F",
  );
  if (!/^[TF](?: (?:&&|\|\|) [TF])*$/u.test(groups)) throw new Error(`Unknown match ${values}`);
  return groups.split(" || ").some((all) => !all.includes("F"));
}

describe("isSignInNotice", () => {
  it.each(NOTICES)("takes %s, which the manifest's match offers", (subject) => {
    expect(isSignInNotice(subject)).toBe(true);
    expect(offered(subject)).toBe(true);
  });

  it.each(OTHERS)("leaves %s to the person", (subject) => {
    expect(isSignInNotice(subject)).toBe(false);
  });

  it("reads typographic hyphens, wide letters and runs of spaces as plain ones", () => {
    expect(isSignInNotice("New sign‑in to Example")).toBe(true);
    expect(isSignInNotice("Ｎｅｗ　ｌｏｇｉｎ to Example")).toBe(true);
    expect(isSignInNotice("New  sign-in\n to Example")).toBe(true);
    expect(isSignInNotice("You\u2019ve signed in to Example")).toBe(true);
  });
});

describe("the login notice manifest", () => {
  // fumi tells the person of a matching mail whose text is too long to offer.
  it.each([
    "SPRING DESIGN SALE",
    "The dog in the window",
    "Campaign in full swing",
    "Log in to see your statement",
    "ログインで500ポイント",
    "ログインボーナス実施中",
  ])("does not offer %s", (subject) => {
    expect(offered(subject)).toBe(false);
  });

  it("asks only for the subject to match, and for what the decision reads", () => {
    expect(loginNoticeManifest).toEqual({
      schemaVersion: 1,
      pluginId: LOGIN_NOTICE_PLUGIN_ID,
      version: "1",
      protocol: "fumi-offer-v1",
      mode: "exclusive",
      inputFields: ["subject"],
      offerInputFields: ["subject", "text", "authenticatedDomain"],
      capabilities: ["offer"],
      match: expect.any(String),
    });
    expect(LOGIN_NOTICE_PLUGIN_ID).toBe("pateat-login-notice");
    expect(offered("Weekly newsletter")).toBe(false);
  });

  it("is within fumi's bounds", () => {
    const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
    expect(bytes(loginNoticeManifest.match)).toBeLessThanOrEqual(2048);
    expect(bytes(loginNoticeManifestJson)).toBeLessThanOrEqual(8 * 1024);
    // Three nodes for each `contains` and one for each operator between them.
    const words = loginNoticeManifest.match.split("contains").length - 1;
    expect(4 * words - 1).toBeLessThanOrEqual(128);
  });

  it("is what FumiLoginNotice publishes, with its SHA-256", async () => {
    const publication = await FumiLoginNotice.manifest();
    expect(JSON.parse(publication.json)).toEqual(loginNoticeManifest);
    expect(publication.sha256).toBe(await sha256(publication.json));
  });

  it("gives every published manifest its own version", async () => {
    // As for `FumiOffer`'s manifest (fumi-offer.test.ts): when the manifest changes, add the
    // next integer with its SHA-256; never edit an entry, since fumi may have pinned it.
    const published: Record<string, string> = {
      "1": "21361ca29adb24fa5dfc9c7b3af8b066019b373e247db12e34b740fed5b35b09",
    };
    expect(loginNoticeManifest.version).toMatch(/^[1-9]\d*$/u);
    expect(Object.keys(published).at(-1)).toBe(loginNoticeManifest.version);
    expect((await FumiLoginNotice.manifest()).sha256).toBe(published[loginNoticeManifest.version]);
  });
});
