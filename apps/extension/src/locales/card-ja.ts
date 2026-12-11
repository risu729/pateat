import type { cardEn } from "./card-en";

/** The popup's card section and its Fill (ADR 0035 amendment of 2026-12-11). */
export const cardJa = {
  "Card details": "カード情報",
  "Card number": "カード番号",
  "Expiry date": "有効期限",
  "Security code": "セキュリティコード",
  "Name on card": "カード名義",
  "Card brand": "カードブランド",
  cardDetailSeparator: "・",
  "{{details}} → {{host}}": "{{details}} → {{host}}",
  "Punycode: {{host}}": "Punycode 表記：{{host}}",
  "Where Pateat fills": "Pateat が入力する先",
  "Card to fill": "入力するカード",
  "{{account}} · asks for the master password": "{{account}}・入力時にマスターパスワードが必要",
  "Filled the card details. Check them, then submit the form yourself.":
    "カード情報を入力しました。内容を確認してから、フォームを送信してください。",
  "The vault holds no account for this site.": "このサイトのアカウントは保管庫にありません。",
  "Checking this page's card form…": "このページのカードフォームを確認しています…",
  "The vault has no card item Pateat can use.":
    "Pateat が使えるカードのアイテムが保管庫にありません。",
  "The vault that holds your cards is locked. Unlock it in the settings.":
    "カードを保管している保管庫がロックされています。設定でロックを解除してください。",
  "Pateat's AI is not set up, so Pateat cannot check this card form.":
    "Pateat の AI が設定されていないため、このカードフォームを確認できません。",
  "Pateat's AI could not check this card form now. Reopen this popup later.":
    "Pateat の AI がこのカードフォームを確認できませんでした。しばらくしてからこのポップアップを開き直してください。",
  "The card form checks for today or this month are used up.":
    "今日または今月のカードフォームの確認回数の上限に達しました。",
  "Pateat is paused on this site, so it does not check its card form.":
    "このサイトでは Pateat が一時停止中のため、カードフォームを確認しません。",
  "Pateat is off in this private window, so it does not check card forms.":
    "このプライベートウィンドウでは Pateat がオフのため、カードフォームを確認しません。",
  "Other personal-detail forms are off for {{host}}, so Pateat does not fill cards there.":
    "{{host}} では「ログイン以外の個人情報フォーム」がオフのため、カードを入力しません。",
  "Other personal-detail forms are off for this site, so Pateat does not fill cards here.":
    "このサイトでは「ログイン以外の個人情報フォーム」がオフのため、カードを入力しません。",
  "Pateat could not read this page's inputs.": "このページの入力欄を読み取れませんでした。",
  "Pateat found no complete card form on this page.":
    "このページには必要な項目がそろったカードフォームが見つかりませんでした。",
  "Pateat does not fill the frame from {{host}} on this page.":
    "このページにある {{host}} のフレームには入力しません。",
  "Pateat does not fill a frame on this page that has no address of its own.":
    "このページにある、独自のアドレスを持たないフレームには入力しません。",
  "{{host}} is excluded or not among the allowed sites, so Pateat fills no card on this page.":
    "{{host}} は除外されているか許可したサイトに含まれていないため、このページではカードを入力しません。",
  "A part of this page is on a site that is excluded or not among the allowed sites, so Pateat fills no card here.":
    "このページの一部が、除外されているか許可したサイトに含まれていないサイトにあるため、ここではカードを入力しません。",
  "The page changed, so nothing was filled. Press Fill again.":
    "ページが変わりました。何も入力していません。もう一度「入力」を押してください。",
  "This page shows no card form Pateat can fill now.":
    "このページには、今 Pateat が入力できるカードフォームがありません。",
  "Pateat is still filling a card in this tab. Press Fill again once it is done.":
    "このタブではカードを入力中です。終わってからもう一度「入力」を押してください。",
  "Pateat is paused on this site, so nothing was filled.":
    "このサイトでは Pateat が一時停止中のため、何も入力していません。",
  "Pateat cannot use this card item. Choose another one.":
    "このカードのアイテムは使えません。ほかのカードを選んでください。",
  "Pateat cannot read this card now. Unlock the vault and try again.":
    "今はこのカードを読み取れません。保管庫のロックを解除してから、もう一度試してください。",
  "This card item holds no card number Pateat can use.":
    "このカードのアイテムには、Pateat が使えるカード番号がありません。",
  "Nothing was filled: an input was hidden, covered or did not take the card, the form changed, or it would send the card to another site.":
    "何も入力していません。入力欄が隠れていたか覆われていたかカード情報を受け付けなかったか、フォームが変わったか、フォームがカード情報をほかのサイトへ送る可能性があります。",
  "The form changed after the fill, so Pateat took the card details back out.":
    "入力後にフォームが変わったため、入力したカード情報を消去しました。",
} satisfies Record<keyof typeof cardEn, string>;
