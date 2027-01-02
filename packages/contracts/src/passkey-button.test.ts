import { describe, expect, it } from "vitest";
import {
  headingNamesPasskey,
  headingPasskeyButton,
  namesPasskey,
  registersPasskey,
  signsInWithPasskey,
  solePasskeyButton,
} from "./passkey-button";

const labelled = (label: string, value = "login") => ({
  label,
  target: { by: "id" as const, value },
});

describe("device unlock words of a passkey button (ADR 0053, owner 2026-10-19)", () => {
  it.each([
    "生体認証でログイン",
    "指紋認証でログイン",
    "指紋でログイン",
    "顔認証でログイン",
    "顔 認証でサインイン",
    "Face IDでログイン",
    "Sign in with Face ID",
    "Use Touch ID",
    "Sign in with Windows Hello",
    "Biometric sign-in",
    "Use biometrics",
    "Log in with your fingerprint",
    "Sign in with face recognition",
  ])("names a passkey: %s", (label) => {
    expect(namesPasskey(labelled(label))).toBe(true);
    expect(registersPasskey(labelled(label))).toBe(false);
  });

  it.each([
    [undefined, "faceIdLogin"],
    [undefined, "touch-id-button"],
    [undefined, "windows_hello"],
    [undefined, "biometricLogin"],
  ] as const)("reads them in a locator: %s %s", (label, value) => {
    expect(namesPasskey({ label, target: { by: "id", value } })).toBe(true);
  });

  it.each([
    "Continue with Facebook",
    "Sign in with Facebook",
    "Switch to the new interface",
    "Your face here",
    "Touch here to continue",
    "Hello",
    "Windows",
    "顔写真をアップロード",
  ])("never matches inside or beside another word: %s", (label) => {
    expect(namesPasskey(labelled(label))).toBe(false);
  });

  it.each([
    "Touch ID を登録",
    "Touch IDを登録",
    "Set up Windows Hello",
    "Add a fingerprint",
    "Enable Face ID",
    "Turn on biometrics",
    "指紋認証を設定する",
    "顔認証を有効にする",
    "生体認証を追加",
  ])("still refuses a registration button: %s", (label) => {
    expect(namesPasskey(labelled(label))).toBe(true);
    expect(registersPasskey(labelled(label))).toBe(true);
  });
});

describe("buttons inside shadow hosts (ADR 0070)", () => {
  it("refuses a button inside a host that registers a passkey", () => {
    const inside = (host: string) => ({
      label: undefined,
      target: { by: "id" as const, value: "button", within: [{ by: "id" as const, value: host }] },
    });
    // A host that registers refuses its buttons; one that names a passkey makes none of
    // them a passkey button, as it may hold "Cancel" too.
    expect(registersPasskey(inside("register-passkey"))).toBe(true);
    expect(registersPasskey(inside("passkey-login"))).toBe(false);
    expect(namesPasskey(inside("passkey-login"))).toBe(false);
  });
});

describe("recovery links beside a passkey button (Logi ID, 2026-11-07, #1375)", () => {
  it.each([
    "パスキーを忘れた場合",
    "パスキーを紛失した場合",
    "パスキーを使用できない場合",
    "パスキーが使えない場合",
    "パスキーでお困りの方",
    "セキュリティキーをリセット",
    "Forgot your passkey?",
    "Forgotten passkey",
    "Lost your security key?",
    "Can't use your passkey?",
    "Cannot use a passkey",
    "Unable to use your passkey?",
    "Trouble with your passkey?",
    "Reset passkey",
    "Passkey recovery",
    "Recover your passkey",
    "Forget this passkey",
    "Can\u2019t use your passkey?",
    "Cant use passkey",
    "Can not use a passkey",
    "Don't have your passkey?",
    "Passkey not working?",
    "Need help with your passkey?",
    "Troubleshoot passkey",
    "Learn more about passkeys",
    "What is a passkey?",
    "パスキーを復旧",
    "パスキーが使えません",
    "パスキーをご利用できません",
    "パスキーをお持ちでない方",
    "パスキーをなくした場合",
    "パスキーとは",
    "パスキーについて詳しく",
  ])("refuses a link that recovers a passkey: %s", (label) => {
    expect(namesPasskey(labelled(label))).toBe(true);
    expect(registersPasskey(labelled(label))).toBe(true);
  });

  it.each([
    "🔑 パスキーを使用してログイン",
    "パスキーでログイン",
    "Sign in with a passkey",
    "Use your security key",
  ])("keeps the sign-in button: %s", (label) => {
    expect(registersPasskey(labelled(label))).toBe(false);
  });

  it.each([
    ["forgotPasskey", true],
    ["lost-passkey", true],
    ["resetPasskey", true],
    ["cantUsePasskey", true],
    ["CANT_USE_PASSKEY", true],
    ["btn-passkey-help", true],
    ["passkeyLoginCanTouch", false],
    ["passkeyLogin", false],
  ] as const)("reads them in a locator: %s", (value, refused) => {
    expect(registersPasskey({ label: undefined, target: { by: "id", value } })).toBe(refused);
  });
});

describe("a passkey named by the page's heading (ADR 0049 amendment of 2026-12-20)", () => {
  const text = (value: string) => ({ label: value, target: { by: "text" as const, value } });

  it.each([
    ['Continue with "Passkey"'],
    ["Verify with your security key"],
    ["パスキーでログイン"],
    ["FIDO Authenticator Verification"],
  ])("names a passkey sign-in: %s", (heading) => {
    expect(headingNamesPasskey(["Welcome", heading])).toBe(true);
  });

  it.each([
    ["Sign in faster with a passkey"],
    ["Use a passkey next time?"],
    ["Go passwordless with a passkey"],
    ["Create a passkey"],
    ["Couldn't verify your passkey"],
    ["次回からパスキーでログイン"],
    ["パスキーの認証に失敗しました"],
    ["パスキーを登録"],
    ["Passkey created"],
    ["Passkey not supported on this device"],
    ["Introducing passkeys"],
  ])("refuses an offer, a registration or a failure: %s", (heading) => {
    expect(headingNamesPasskey([heading, 'Continue with "Passkey"'])).toBe(false);
  });

  it("needs a heading that names a passkey", () => {
    expect(headingNamesPasskey(["Sign in"])).toBe(false);
    expect(headingNamesPasskey(undefined)).toBe(false);
  });

  it.each(["Continue", "Next", "Verify", "Sign in", "続ける", "次へ", "ログイン"])(
    "takes a step button: %s",
    (label) => {
      expect(headingPasskeyButton(text(label), ['Continue with "Passkey"'])).toBe(true);
    },
  );

  it.each([
    "Sign in with a different account",
    "Language",
    "Use password instead",
    "Continue with Google",
    "Cancel",
    "Not now",
  ])("refuses another button: %s", (label) => {
    expect(headingPasskeyButton(text(label), ['Continue with "Passkey"'])).toBe(false);
  });

  it("refuses a step button without such a heading, or one located without a label", () => {
    expect(headingPasskeyButton(text("Continue"), ["Sign in"])).toBe(false);
    expect(
      headingPasskeyButton({ label: undefined, target: { by: "id", value: "continue" } }, [
        'Continue with "Passkey"',
      ]),
    ).toBe(false);
  });
});

describe("the only passkey button of a page (ADR 0027 amendment of 2027-01-02)", () => {
  const as = (label: string, role: "button" | "link" = "button") => ({ role, ...labelled(label) });
  const passkey = as("Login with Passkey");
  const others = [as("Login with emailed one-time code"), as("Login with Google", "link")];

  it("is the one that signs in, beside other ways and one that makes a passkey", () => {
    expect(solePasskeyButton({ candidates: [...others, passkey, as("Create passkey")] })).toBe(
      passkey,
    );
  });
  it("is none where no button or several sign in with one", () => {
    expect(solePasskeyButton({ candidates: others })).toBeUndefined();
    expect(solePasskeyButton({ candidates: [as("Login with Passkey", "link")] })).toBeUndefined();
    expect(solePasskeyButton({ candidates: [passkey, as("Use security key")] })).toBeUndefined();
  });
  it("is none that is covered or drawn as an image alone", () => {
    expect(solePasskeyButton({ candidates: [{ ...passkey, overlaid: true }] })).toBeUndefined();
    expect(solePasskeyButton({ candidates: [{ ...passkey, transparent: true }] })).toBeUndefined();
  });
  it.each([
    "Login with Passkey",
    "Sign in with a passkey",
    "Use your passkey",
    "Continue with security key",
    "Passkey",
    "パスキーでログイン",
    "パスキーを使用する",
  ])("takes %j", (label) => {
    const button = as(label);
    expect(solePasskeyButton({ candidates: [button] })).toBe(button);
  });
  it.each([
    "Continue without a passkey",
    "Skip passkey",
    "Try passkey again",
    "Activate passkey",
    "Save a passkey",
    "Not now, passkey later",
    "パスキー以外でログイン",
    "パスキーを使わない",
    "パスキーを使わずにログイン",
  ])("takes none whose words say anything else: %j", (label) => {
    expect(solePasskeyButton({ candidates: [as(label)] })).toBeUndefined();
  });
  it("takes none that only its locator names", () => {
    const button = { role: "button" as const, target: { by: "id" as const, value: "passkey" } };
    expect(solePasskeyButton({ candidates: [button] })).toBeUndefined();
    expect(solePasskeyButton({ candidates: [{ ...button, label: "Go" }] })).toBeUndefined();
  });
  it("takes one on a site whose own name has such a word", () => {
    const title = "Identity - University of New South Wales";
    expect(solePasskeyButton({ candidates: [passkey], title, headings: [title] })).toBe(passkey);
  });
  it.each(["Create a passkey", "Couldn't verify your passkey", "Sign in faster with a passkey"])(
    "takes none on a page that says %j",
    (text) => {
      expect(solePasskeyButton({ candidates: [passkey], headings: [text] })).toBeUndefined();
      expect(solePasskeyButton({ candidates: [passkey], title: text })).toBeUndefined();
      expect(solePasskeyButton({ candidates: [passkey], headings: ["Hi!"] })).toBe(passkey);
    },
  );
});

describe("a passkey button pressed before the password (ADR 0036, owner 2026-12-25)", () => {
  const button = { role: "button" as const, ...labelled("パスキーでサインイン", "btnPasskey") };

  it.each(["パスキーでサインイン", "Windows Security Bitwarden", "Use security key"])(
    "takes a button that names one: %s",
    (label) => {
      expect(signsInWithPasskey({ ...button, ...labelled(label) })).toBe(true);
    },
  );

  it.each([
    "Sign up with a passkey",
    "Join with a passkey",
    "Remove passkey",
    "Delete this passkey",
    "パスキーで新規に始める",
    "パスキーを削除",
    "パスキーのメリット",
  ])("refuses one that signs up, removes or explains one: %s", (label) => {
    expect(signsInWithPasskey({ ...button, ...labelled(label) })).toBe(false);
  });

  it.each(["Sign in or sign up with a passkey", "パスキーで新規・ログイン"])(
    "takes one that also signs up: %s",
    (label) => {
      expect(signsInWithPasskey({ ...button, ...labelled(label) })).toBe(true);
    },
  );

  it("refuses a registration, another button, a link and one under an overlay", () => {
    expect(signsInWithPasskey({ ...button, label: "パスキーを登録" })).toBe(false);
    expect(signsInWithPasskey({ ...button, ...labelled("Authenticator App Bitwarden") })).toBe(
      false,
    );
    expect(signsInWithPasskey({ ...button, ...labelled("Windows sign-in") })).toBe(false);
    expect(signsInWithPasskey({ ...button, role: "link" })).toBe(false);
    expect(signsInWithPasskey({ ...button, overlaid: true })).toBe(false);
  });
});
