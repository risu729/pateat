import { describe, expect, it } from "vitest";
import { asksToSendCode } from "./send-question";

// The text of the question a site asks before it sends a sign-in's one-time code, without
// the controls that answer it (ADR 0092 amendment of 2026-12-24). Synthetic addresses only.
const bank = "以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？";
describe("a question whether to send a one-time code", () => {
  it.each([
    bank,
    `確認 ${bank}`,
    `${bank} person1@example.com`,
    `${bank} p***1@example.com`,
    `${bank} p＊＊＊1@example.com`,
    `${bank} ※メールが届かない場合は、迷惑メール設定をご確認ください。`,
    `${bank} ※ワンタイムパスワードが届かない場合は、しばらくお待ちください。`,
    `${bank} ※メールを受信できない場合は、別のアドレスをお使いください。`,
    `${bank} ワンタイムパスワードは他人に教えないでください。`,
    `${bank} メールアドレスを変更する場合は「いいえ」を押してください。`,
    `${bank} 有効期限は送信から10分間です。`,
    "以下のメールアドレスにワンタイムパスワードをお送りします。 メールアドレス：person1@example.com よろしいですか？",
    "以下のメールアドレスに ワンタイムパスワードを お送りします。 よろしければ「はい」を押してください。",
    "ワンタイムパスワードを送信しますか?",
    "ワンタイムパスワードを送信してもよろしいですか？",
    "ご登録のメールアドレスに確認コードを送信します。\nよろしいでしょうか？",
    "選択された電話番号にSMSで認証コードを送信します。よろしいですか？ 090-****-1234",
    "We'll send a verification code to p***@transfer.example. Is that OK?",
    "We'll send a one-time code to your phone number ending in 1234. Continue?",
    "Do you want us to send a verification code to this email address?",
    "Send a one-time passcode to ***-***-1234? Message and data rates may apply.",
    "We'll send a verification code by text message. Never share it with anyone. Is this correct?",
  ])("is asked in %j", (text) => expect(asksToSendCode(text)).toBe(true));

  it.each([
    "",
    // Nothing asked, or not about a code.
    "ワンタイムパスワードをお送りします。",
    "メールマガジンをお送りします。よろしいですか？",
    "パスワードをメールでお送りします。よろしいですか？",
    "We'll send a verification code. Is this your phone?",
    // Sent already, or not sent.
    "ワンタイムパスワードを送信しました。",
    "ワンタイムパスワードを送信しました。よろしいですか？",
    "ワンタイムパスワードを送信できませんでした。再度送信しますか？",
    "ワンタイムパスワードは送信されませんでした。もう一度送信しますか？",
    "We couldn't send your verification code. Send it again?",
    "We can't send a verification code. Continue?",
    "We don't send a verification code. Is that OK?",
    // The opposite.
    "ワンタイムパスワードの送信を中止します。よろしいですか？",
    "ワンタイムパスワードの送信をスキップします。よろしいですか？",
    "ワンタイムパスワードの送信をキャンセルします。よろしいですか？",
    "ワンタイムパスワードを受け取らずに進みます。よろしいですか？",
    "ワンタイムパスワードを送信しません。よろしいですか？",
    "Skip sending the verification code?",
    "Continue without sending a verification code?",
    // Something else, alone or beside it.
    "ログアウトします。よろしいですか？",
    "ワンタイムパスワードの送付先を変更します。よろしいですか？",
    "ワンタイムパスワードを送信し、メールアドレスを削除します。よろしいですか？",
    "ワンタイムパスワードを送信し、メールアドレスを登録します。よろしいですか？",
    "ワンタイムパスワードを送信し、暗証番号をリセットします。よろしいですか？",
    "ワンタイムパスワードをお送りします。この端末を信頼できる端末として記憶します。よろしいですか？",
    "ワンタイムパスワードをお送りします。ログアウトしますか？",
    "ワンタイムパスワードをお送りします。規約に同意しますか？",
    `${bank} ※端末を登録する場合は「はい」を押してください。`,
    `${bank} ※振込を続ける場合は、確認画面をご覧ください。`,
    "振込を実行します。ワンタイムパスワードを送信しますか？",
    "taro@example.jpへの振込手続きです。 ワンタイムパスワードをお送りします。よろしいですか？",
    "We'll send a verification code. You agree to our Terms and marketing emails. Continue?",
    "We'll send a verification code. Do you want to sign out?",
    "If you do not receive the verification code, you agree to be called. Send it?",
    // The page itself, drawn again.
    "Where should we send your verification code?",
    "ワンタイムパスワード送付用メールアドレス選択",
  ])("is not asked in %j", (text) => expect(asksToSendCode(text)).toBe(false));

  it("reads a long text of repeated words at once", () => {
    const started = Date.now();
    expect(asksToSendCode(`${"メールアドレス".repeat(5000)}ん`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
