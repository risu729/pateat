import type { cardEn } from "./card-en";

/** The popup's card section and its Fill (ADR 0035 amendment of 2026-12-11). */
export const cardJa = {
  "Card details": "カード情報",
  "Card number": "カード番号",
  "Expiry date": "有効期限",
  "Security code": "セキュリティコード",
  "Name on card": "カード名義",
  "Card brand": "カードブランド",
  "Bank account's last 4 digits": "口座番号の下 4 桁",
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
  "Pateat filled {{card}}: {{destinations}}": "Pateat が {{card}} を入力しました：{{destinations}}",
  cardDestinationSeparator: "／",
  "Check the card details, then submit the form yourself.":
    "カード情報を確認してから、フォームを送信してください。",
  "Pateat did not fill a card.": "Pateat はカードを入力しませんでした。",
  "Pateat is still filling a card in this tab. Press the shortcut again once it is done.":
    "Pateat はこのタブでまだカードを入力しています。終わってからもう一度ショートカットを押してください。",
  "Pateat could not open its popup. Click Pateat's icon to choose a card.":
    "Pateat のポップアップを開けませんでした。Pateat のアイコンをクリックしてカードを選んでください。",
  cardMarkSeparator: "・",
  "Default for this site": "このサイトの既定",
  "Default for all sites": "すべてのサイトの既定",
  "Use as default for this site": "このサイトの既定にする",
  "Stop using as default for this site": "このサイトの既定をやめる",
  "Use as default for all sites": "すべてのサイトの既定にする",
  "Stop using as default for all sites": "すべてのサイトの既定をやめる",
  "{{name}} is now the default card for all sites.":
    "{{name}} をすべてのサイトの既定のカードにしました。",
  "No card is the default for all sites now.": "すべてのサイトの既定のカードをなくしました。",
  "{{name}} is now the default card for {{site}}.":
    "{{name}} を {{site}} の既定のカードにしました。",
  "{{site}} no longer has a default card.": "{{site}} の既定のカードをなくしました。",
  "The default card may not have been saved. Reopen this popup to see it.":
    "既定のカードが保存されていない可能性があります。このポップアップを開き直して確認してください。",
  "The page changed, so the default card was not saved. Try again.":
    "ページが変わったため、既定のカードを保存しませんでした。もう一度お試しください。",
  "Too many sites have a default card. Remove some in the settings, then try again.":
    "既定のカードがあるサイトが多すぎます。設定でいくつか削除してから、もう一度お試しください。",
  "The default card could not be saved. Reopen this popup and try again.":
    "既定のカードを保存できませんでした。このポップアップを開き直して、もう一度お試しください。",
  "The page shows the last digits of another card than this site's default. Choose the card to fill.":
    "ページに表示されている下 4 桁は、このサイトの既定とは別のカードのものです。入力するカードを選んでください。",
  Cards: "カード",
  "A card that Pateat cannot use on this device": "この端末で Pateat が使えないカード",
  "On a payment page the popup chooses the only card, else the site's default card, else the card whose last digits the page shows, else the default card for all sites. The keyboard shortcut fills the same card, or else the card last used on this device. Applies on all your devices.":
    "支払いページでは、ポップアップはカードが 1 枚だけならそのカード、なければサイトの既定のカード、なければページに表示されている下 4 桁のカード、なければすべてのサイトの既定のカードを選びます。キーボードショートカットは同じカードを、なければこの端末で最後に使ったカードを入力します。すべての端末に適用されます。",
  "Default card for all sites": "すべてのサイトの既定のカード",
  None: "なし",
  "{{name}} ({{account}})": "{{name}}（{{account}}）",
  "Default cards of sites ({{count}} of {{max}})":
    "サイトごとの既定のカード（{{count}} / {{max}}）",
  "Remove the default card of {{site}}": "{{site}} の既定のカードを削除",
  'No site has a default card. Choose one with "Use as default for this site" in the popup on a payment page.':
    "既定のカードがあるサイトはありません。支払いページでポップアップの「このサイトの既定にする」から選んでください。",
  "This page asks for your card's expiry date and security code.":
    "このページは、カードの有効期限とセキュリティコードを求めています。",
  "Next time, Pateat fills these two by itself for {{login}}. It never fills the card number or presses the button.":
    "次からは、{{login}} でこの 2 つを Pateat が自動で入力します。カード番号の入力やボタンの操作はしません。",
  "Filled from {{card}}": "{{card}} から入力しました",
  "Filled from {{card}}, your default for this site. To use another card here, choose it and press Fill.":
    "このサイトの既定の {{card}} から入力しました。別のカードにするには、選んで「入力」を押してください。",
  "Filled from {{card}}, chosen because its name matches this login. To use another card here, choose it and press Fill.":
    "名前がこのログインと一致する {{card}} から入力しました。別のカードにするには、選んで「入力」を押してください。",
  "Filled from {{card}}, chosen by AI from your cards' names. To use another card here, choose it and press Fill.":
    "カードの名前から AI が選んだ {{card}} から入力しました。別のカードにするには、選んで「入力」を押してください。",
  "Stop filling automatically": "自動入力をやめる",
  "Stop choosing this card": "このカードを選んでおくのをやめる",
  "The site asked again. Check the card in your vault, then fill.":
    "サイトがもう一度入力を求めました。保管庫のカードを確認してから入力してください。",
  "Filled the expiry date and the security code. Check them, then press the page's button yourself.":
    "有効期限とセキュリティコードを入力しました。確認してから、ページのボタンを自分で押してください。",
  "{{filled}} {{why}}": "{{filled}}{{why}}",
  "Pateat will ask you to choose the card here again.":
    "次からは、ここで使うカードをもう一度選びます。",
  "The page changed, so nothing was changed. Reopen this popup and try again.":
    "ページが変わったため、何も変更しませんでした。このポップアップを開き直して、もう一度お試しください。",
  "Pateat could not save this. It may still fill the card here. Try again.":
    "保存できませんでした。ここで引き続き自動入力することがあります。もう一度お試しください。",
  "Pateat will ask again next time: it does not know which login this page belongs to.":
    "このページがどのログインのものか分からないため、次回もカードを選びます。",
  "Pateat will ask again next time: this card is in another vault account than the login.":
    "カードとログインの保管庫アカウントが違うため、次回もカードを選びます。",
  "Pateat will ask again next time: this page may take a payment.":
    "支払いのページかもしれないため、次回もカードを選びます。",
  "Pateat will ask again next time: your choice could not be saved now.":
    "選んだカードを保存できなかったため、次回もカードを選びます。",
  "Pateat keeps {{card}} for next time: this card is in another vault account than the login.":
    "選んだカードはログインと保管庫アカウントが違うため、次回も {{card}} を使います。",
  "Pateat keeps {{card}} for next time: this page may take a payment.":
    "支払いのページかもしれないため、次回も {{card}} を使います。",
  "Pateat keeps {{card}} for next time: your choice could not be saved now.":
    "選んだカードを保存できなかったため、次回も {{card}} を使います。",
  "This card item has no expiry date or no security code Pateat can use.":
    "このカードには、Pateat が使える有効期限またはセキュリティコードがありません。",
  "The page also asks for your bank account's last 4 digits. Pateat cannot take them from your vault, so enter them yourself.":
    "口座番号の下 4 桁も求められています。保管庫からは入力できないため、自分で入力してください。",
  "Bank account's last 4 digits from {{item}}": "口座番号の下 4 桁は「{{item}}」から",
  "Next time, Pateat fills the expiry date and security code by itself for {{login}}, and the bank account's digits if your vault holds them. It never fills the card number or presses the button.":
    "次からは、{{login}} で有効期限とセキュリティコードを Pateat が自動で入力します。口座番号の下 4 桁も、保管庫にあれば入力します。カード番号の入力やボタンの操作はしません。",
  "Filled the expiry date, the security code and the bank account's last 4 digits from {{item}}. Check them, then press the page's button yourself.":
    "有効期限、セキュリティコードと、「{{item}}」の口座番号の下 4 桁を入力しました。確認してから、ページのボタンを自分で押してください。",
} satisfies Record<keyof typeof cardEn, string>;
