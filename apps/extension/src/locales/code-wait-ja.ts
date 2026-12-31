import type { codeWaitEn } from "./code-wait-en";

export const codeWaitJa = {
  "Pateat: waiting for the code sent by email, until {{time}}. Click to stop waiting.":
    "Pateat：メールで届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the code sent by SMS, until {{time}}. Click to stop waiting.":
    "Pateat：SMS で届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the code sent by email or SMS, until {{time}}. Click to stop waiting.":
    "Pateat：メールか SMS で届くコードを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the sign-in link sent by email, until {{time}}. Click to stop waiting.":
    "Pateat：メールで届くログイン用リンクを {{time}} まで待っています。クリックすると待つのをやめられます。",
  "Pateat: waiting for the code or sign-in link sent to you, until {{time}}. Click to stop waiting.":
    "Pateat：届くコードかログイン用リンクを {{time}} まで待っています。クリックすると待つのをやめられます。",
  popupCodeWaitEmail_one: "メールで届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitEmail_other: "メールで届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitSms_one: "SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitSms_other: "SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitAny_one: "メールか SMS で届くコードを待っています（残り {{count}} 分）",
  popupCodeWaitAny_other: "メールか SMS で届くコードを待っています（残り {{count}} 分）",
  popupLinkWait_one: "メールで届くログイン用リンクを待っています（残り {{count}} 分）",
  popupLinkWait_other: "メールで届くログイン用リンクを待っています（残り {{count}} 分）",
  popupCodeOrLinkWait_one: "届くコードかログイン用リンクを待っています（残り {{count}} 分）",
  popupCodeOrLinkWait_other: "届くコードかログイン用リンクを待っています（残り {{count}} 分）",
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
  "Pateat could not read this account's address to compare":
    "宛先と比べるこのアカウントのアドレスを読み取れませんでした",
  "it could not be read as a code for this page": "このページのコードとして読み取れませんでした",
  "more than one code arrived while Pateat waited": "待っている間に複数のコードが届きました",
  "it matched more than one page waiting for a code":
    "コードを待っている複数のページに当てはまりました",
  "you typed in the code field": "コードの入力欄に入力がありました",
  "An email named what to choose here but Pateat did not choose it: {{why}}.":
    "ここで選ぶものがメールで届きましたが、Pateat は選びませんでした：{{why}}。",
  "you chose on the page": "ページですでに選ばれていました",
  "the page changed before Pateat could choose them": "Pateat が選ぶ前にページが変わりました",
  "its tab was closed before Pateat could choose them": "Pateat が選ぶ前にタブが閉じられました",
  "Pateat had stopped waiting before it could choose them":
    "Pateat が選ぶ前に、待つのを終えていました",
  "the page no longer asked for a code sent to you":
    "ページが、送られてきたコードを求めなくなっていました",
  "the page changed before Pateat could type it": "Pateat が入力する前にページが変わりました",
  "it has letters but the page's code field takes digits only":
    "英字を含むコードですが、ページのコード欄は数字しか受け付けません",
  "its page asked for more than a sign-in code":
    "ページに金額や別の入力欄など、ログイン以外の内容が表示されていました",
  "you stopped waiting for it": "「待つのをやめる」ボタンが押されました",
  "its tab was closed before Pateat could type it": "Pateat が入力する前にタブが閉じられました",
  "Pateat had already left the code's page to you":
    "Pateat はコードのページの入力をすでに手動に任せていました",
  "Pateat had stopped waiting before it could type it":
    "Pateat が入力する前に、待つのを終えていました",
  "A sign-in link arrived by email but Pateat did not open it: {{why}}.":
    "メールでログイン用リンクが届きましたが、Pateat は開きませんでした：{{why}}。",
  "it could not be read as a sign-in link for this site":
    "このサイトのログイン用リンクとして読み取れませんでした",
  "more than one code or link arrived for this login":
    "このログインに複数のコードやリンクが届きました",
  "it matched more than one login waiting for a code or link":
    "コードやリンクを待っている複数のログインに当てはまりました",
  "the page changed before Pateat could open it": "Pateat が開く前にページが変わりました",
  "its tab was closed before Pateat could open it": "Pateat が開く前にタブが閉じられました",
  "Pateat had already left the page to you": "Pateat はこのページをすでに手動に任せていました",
  "the login had ended before Pateat could open it":
    "Pateat が開く前に、このログインは終わっていました",
  "Pateat: a sign-in link for {{host}} arrived from {{sender}}. Click to choose whether to open it.":
    "Pateat：{{sender}} から {{host}} のログイン用リンクが届きました。クリックすると、開くかどうかを選べます。",
  "A sign-in link for {{host}} arrived from {{sender}}. Pateat opens it only if you say so.":
    "{{sender}} から {{host}} のログイン用リンクが届きました。ボタンを押すまで Pateat は開きません。",
  "Open the sign-in link": "ログイン用リンクを開く",
  "Always open from this sender": "この差出人からのリンクはいつも開く",
  "With Always open, Pateat opens sign-in links for {{site}} from {{sender}} without asking, on all your devices. It opens a link from anyone who can send mail from this domain. You can undo this in Settings.":
    "「いつも開く」を選ぶと、{{sender}} から届く {{site}} のログイン用リンクを、すべての端末で確認なしに開きます。このドメインからメールを送れる人なら、誰のリンクでも開きます。設定で取り消せます。",
  "Opening the sign-in link…": "ログイン用リンクを開いています…",
  "Pateat opened the sign-in link.": "ログイン用リンクを開きました。",
  "Pateat opened the sign-in link and will open those from {{sender}} without asking.":
    "ログイン用リンクを開きました。次からは、{{sender}} から届くものを確認なしに開きます。",
  "Pateat opened the sign-in link but could not save your choice. It will ask again next time.":
    "ログイン用リンクは開きましたが、「いつも開く」は保存できませんでした。次もまた確認します。",
  "This sign-in link can no longer be opened here. Pateat opened nothing.":
    "このログイン用リンクは、もうここでは開けません。何も開きませんでした。",
  "Pateat could not say whether the sign-in link opened. Check the page.":
    "ログイン用リンクを開けたかどうか確認できませんでした。ページを確かめてください。",
  "Pateat could not tell whether it was sent to this account's address":
    "このアカウントのアドレスに送られたものか確認できませんでした",
  "its sender is no longer one whose links always open":
    "その差出人は「いつも開く」から外されていました",
  "its page may move money and you did not press Fill the code":
    "ページで送金や注文が行われる可能性があり、「コードを入力」が押されませんでした",
  "This page may move money. Pateat fills in the code only if you press Fill the code.":
    "このページでは送金や注文が行われる可能性があります。「コードを入力」を押したときだけ Pateat がコードを入力します。",
  "The code arrived. This page may move money, so Pateat fills it in only if you press Fill the code.":
    "コードが届きました。このページでは送金や注文が行われる可能性があるため、「コードを入力」を押したときだけ Pateat が入力します。",
  "Fill the code": "コードを入力",
  "Filling in the code…": "コードを入力しています…",
  "Pateat filled in the code. Check the page, then send it yourself.":
    "コードを入力しました。ページの内容を確かめてから、ご自身で送信してください。",
  "Pateat will fill in the code here once it arrives.": "コードが届いたら、ここに入力します。",
  "Pateat could not fill in the code. Check the page.":
    "コードを入力できませんでした。ページを確かめてください。",
  "Pateat: a code arrived for a page that may move money. Click to choose whether to fill it in.":
    "Pateat：送金や注文が行われる可能性のあるページのコードが届きました。クリックすると、入力するかどうかを選べます。",
} satisfies Record<keyof typeof codeWaitEn, string>;
