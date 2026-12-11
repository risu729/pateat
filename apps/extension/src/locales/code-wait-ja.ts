import type { codeWaitEn } from "./code-wait-en";

export const codeWaitJa = {
  "Pateat: waiting for the code sent by email, until {{time}}. Click to stop waiting.":
    "Pateat：メールで届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the code sent by SMS, until {{time}}. Click to stop waiting.":
    "Pateat：SMS で届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the code sent by email or SMS, until {{time}}. Click to stop waiting.":
    "Pateat：メールか SMS で届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  popupCodeWaitEmail_one: "メールで届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitEmail_other: "メールで届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitSms_one: "SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitSms_other: "SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitAny_one: "メールか SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitAny_other: "メールか SMS で届くコードを待っています（残り {{count}} 分）",
  "Stop waiting": "待つのをやめる",
  "Pateat no longer waits for a code on this page.":
    "このページでは、Pateat はもうコードを待っていません。",
  "Pateat could not stop waiting. Try again.":
    "Pateat は待つのをやめられませんでした。もう一度お試しください。",
  "A code arrived by email but Pateat did not type it: {{why}}.":
    "メールでコードが届きましたが、Pateat は入力しませんでした：{{why}}。",
  "A code arrived by SMS but Pateat did not type it: {{why}}.":
    "SMS でコードが届きましたが、Pateat は入力しませんでした：{{why}}。",
  "A code arrived by email or SMS but Pateat did not type it: {{why}}.":
    "メールか SMS でコードが届きましたが、Pateat は入力しませんでした：{{why}}。",
  "it was sent to another address than this account's":
    "このアカウントとは別の宛先に送られていました",
  "it could not be read as a code for this login": "このログインのコードとして読み取れませんでした",
  "more than one code arrived for this login": "このログインに複数のコードが届きました",
  "it matched more than one login waiting for a code":
    "コードを待っている複数のログインに当てはまりました",
  "you typed in the code field": "コードの入力欄に入力がありました",
  "the page no longer asked for a code sent to you":
    "ページが、送られてきたコードを求めなくなっていました",
  "the page changed before Pateat could type it": "Pateat が入力する前にページが変わりました",
  "you stopped waiting for it": "「待つのをやめる」ボタンが押されました",
  "the login ended before Pateat could type it, as when its tab was closed":
    "Pateat が入力する前にログインが終わりました（タブを閉じた場合など）",
} satisfies Record<keyof typeof codeWaitEn, string>;
