import {
  asksForCodeDestination,
  codeWords,
  goesOnToCode,
  otherPurposeWords,
  otherTaskWords,
} from "./code-step";
import { codeSentStatement } from "./authenticator-choice";
import { saysWhereCodeGoes } from "./send-question";
import type { LoginObservation, ObservedCandidate } from "./observation";

// The pages of a sign-in without a password that ask how to confirm it, and that send the
// code by email once a button is pressed (ADR 0092 amendment of 2026-12-25, "a choice of
// method and a button that sends"). Read by the service, which learns the button, and by the
// extension, before it presses it. A language is added here, never a site.

/** A text with each run of punctuation and spacing as one space. */
export const spaced = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const jaMail = "(?:e ?|電子)?メール";
const jaCode = "(?:ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)?コード|認証番号)";
const jaGet = "(?:受け?取る|受信|送信|送付|送る)(?:する)?";
const enMail = "(?:an? |my |your )?e ?mail";
const enCode =
  "(?:an? |the |my )?(?:(?:(?:one time|verification|security|login|sign in) )?(?:code|passcode)|one time password)";
/** A button's whole text that takes a mailed code as the way to confirm the sign-in. */
const emailChoice = new RegExp(
  `^(?:${[
    // Without で the mail or its address may itself be what is confirmed.
    `${jaMail}(?:アドレス)?(?:で|による)(?:本人)?(?:認証|確認)(?:を)?(?:する)?`,
    `${jaMail}認証(?:する)?`,
    `${jaMail}(?:アドレス)?(?:で|に|へ)(?:${jaCode}を)?${jaGet}`,
    `${jaCode}を${jaMail}(?:アドレス)?(?:で|に|へ)${jaGet}`,
    `(?:verify|confirm|authenticate)(?: (?:it s you|(?:my |your )?identity))? (?:by|via|with|using) ${enMail}(?: (?:verification )?code)?`,
    `(?:use )?${enMail} (?:verification(?: code)?|code)`,
    `send ${enMail} code`,
    `e ?mail (?:me )?${enCode}`,
    `(?:get|send|receive)(?: me)? ${enCode} (?:by|via|to|with) ${enMail}(?: address)?`,
  ].join("|")})$`,
  "iu",
);

/**
 * Whether a button's whole text takes a code sent by email as the way to confirm the sign-in,
 * as 「Eメールで認証する」, "Verify by email" and "Email me a code" do. Never one that names
 * another way, a link, an address to confirm, add or change, or only the mail.
 */
export const namesEmailCode = (text: string): boolean => emailChoice.test(spaced(text));

/** What a button that sends a code calls it. */
const sentThing = /コード|番号|パスワード|\b(?:codes?|passwords?|passcodes?)\b/iu;
/**
 * Whether a button's whole text says that pressing it sends a one-time code, as
 * 「認証コードを送信する」 and "Send code" do; 「次へ」 and 「送信」 alone do not.
 */
export const sendsCode = (text: string): boolean =>
  goesOnToCode(text) && sentThing.test(spaced(text));
/**
 * Words of a task with the account other than signing in, beside those of a payment, an order
 * or a change, wherever a page says them.
 */
const accountTaskWords =
  /再設定|リセット|忘れ|再発行|会員登録|新規登録|登録(?:の)?(?:ため|用|に必要|お?手続)|(?:口座|アカウント)(?:の)?開設|アカウント(?:の)?(?:作成|登録|削除)|(?:アドレス|番号|端末|デバイス|認証|メール)(?:の|を)?(?:追加|削除|登録(?!され|済|した|いただ|の(?:電話|携帯|メール|アドレス)))|\b(?:reset\w*|forgot\w*|recover(?:y|ing)?|sign(?:ing)? up|register|registration|(?:create|creating|activate|open) (?:an? |your |my )?(?:new )?account|refunds?|send money)\b/iu;
/** Words that make a title, a heading or a short line name such a task. */
const headlineTaskWords =
  /追加|削除|有効(?!期限|期間|時間)|無効|連携|入会|照会|復旧|解除|分からない|わからない|開設|チャージ|交換|手続|登録(?!済|され|した|いただ|の(?:電話|携帯|e ?メール|メール|アドレス))|\b(?:new|edit|unlock|restore|join|trouble|can t|cannot|create|activate|activation|add|adding|delete|deleting|deletion|remove|removing|close|closing|enroll?|enrollment|turn (?:on|off)|link|unlink)\b/iu;
/** The longest line that may stand for a heading a page draws without a heading element. */
const headlineLength = 40;
const namesOtherTask = (text: string) => {
  const folded = spaced(text);
  return otherTaskWords.test(folded) || headlineTaskWords.test(folded);
};
/** What a page that confirms a sign-in calls itself, and the words such a name is made of. */
const confirms =
  /本人(?:さま|様)?(?:認証|確認)|段階認証|要素認証|認証方法|(?:認証|確認|検証)コード|認証番号|ワンタイム(?: ?(?:パスワード|パスコード|コード))?|ログイン|サインイン|\b(?:verify|verification|authenticate|authentication|confirm|identity|code|passcode|one time password|sign in|log in|login)\b/iu;
const headlineWords = new RegExp(
  [
    confirms.source,
    "[2二]|追加認証|認証|確認|送付|送信|送り|受け?取り?|入力|選択|選ぶ|選んで|方法|画面|ページ|先|手段|が?必要(?:です)?|必須|(?:し|を行っ)て(?:ください|下さい)|ください|下さい|する|します|ます|e ?メール(?:アドレス)?|メール(?:アドレス)?|どちら|どこ|ですか|[のをにへはがとで]",
    "\\b(?:one time|password|security|two|2|step|factor|it s|it|s|you|your|yourself|we|us|to|the|a|an|this|that|is|are|for|by|with|and|do|want|need|how|where|which|get|receive|send|choose|select|pick|enter|type|below|option|options|way|method|e ?mail|address|check|continue|let)\\b",
  ].join("|"),
  "giu",
);
/** The number of a step at the start of a heading or line, as "STEP1" is. */
const stepNumber = /^(?:step|手順|ステップ) ?\d{1,2}(?!\d)/iu;
/** Whether a title's part, a heading or a short line only names the confirmation of a sign-in. */
const namesSignIn = (text: string) => {
  const folded = spaced(text).replace(stepNumber, "");
  return confirms.test(folded) && folded.replaceAll(headlineWords, "").trim() === "";
};
/** Whether a heading only numbers a step, or says with it that a message is sent. */
const numbersStep = (text: string) => {
  const folded = spaced(text);
  return (
    stepNumber.test(folded) &&
    folded
      .replace(stepNumber, "")
      .replaceAll(/sms|ショートメッセージ/giu, "")
      .replaceAll(headlineWords, "")
      .trim() === ""
  );
};
/** That a code was sent, also in the words `codeSentStatement` does not count. */
const alreadySent =
  /(?:送信|送付|発送)(?:を)?(?:済|いたしました|致しました|しました|されました|完了|ずみ)|送りました|(?:お届け|配信)(?:いた)?しました|送られました|\b(?:on its way|on the way|(?:has|have|was|were) (?:been )?(?:just )?sent|(?:we|ve|have|already|just) sent|code (?:re)?sent|in your inbox)\b/iu;
/** That a code is told in a call. */
const byCall =
  /音声|架電|発信|電話(?:で|いた|致|します|を差し上げ|にて|を(?:お?掛け|お?かけ)|が(?:かか|掛か))|\b(?:calls?|calling|voice|automated|will ring|phone you|by (?:tele)?phone|via (?:tele)?phone)\b/iu;
/** Whether a text says that a code was sent already, as 「送信しました」 and never 「送信します」. */
export const saysSent = (text: string): boolean =>
  codeSentStatement(text) !== undefined || alreadySent.test(spaced(text));

/** What a page says besides its buttons: its title, its headings and the texts near them. */
export type PageTexts = {
  title?: string | undefined;
  headings?: readonly string[] | undefined;
  near: readonly string[];
};
const allTexts = ({ title, headings, near }: PageTexts) => [
  ...(title === undefined ? [] : [title]),
  ...(headings ?? []),
  ...near,
];
/**
 * Whether a page only confirms a sign-in. None of its texts names a payment, an order or
 * another task with the account, or says that a code was sent; nor does its title, a heading
 * or a short line without a full stop name any other task. One of these must name the
 * confirmation ({@link namesSignIn}), and every heading nothing else: what a page may ask
 * besides has no end, so refused words alone would always miss one.
 */
export const confirmsSignIn = (texts: PageTexts) => {
  const headings = texts.headings ?? [];
  const short = texts.near.filter(
    (text) => text.length <= headlineLength && !/[。.!?！？]/u.test(text),
  );
  const title = texts.title === undefined ? [] : [texts.title];
  return (
    !allTexts(texts).some((text) => {
      const folded = spaced(text);
      return otherPurposeWords.test(folded) || accountTaskWords.test(folded) || saysSent(text);
    }) &&
    ![...title, ...headings, ...short].some(namesOtherTask) &&
    headings.every((heading) => namesSignIn(heading) || numbersStep(heading)) &&
    [...title.flatMap((text) => text.split(/[|｜:：/•·–—]| - /u)), ...headings, ...short].some(
      namesSignIn,
    )
  );
};

/** Whether a page says that a call tells the code. */
export const saysCall = (texts: PageTexts): boolean =>
  allTexts(texts).some((text) => byCall.test(spaced(text)));

/** Whether a page's texts let its {@link namesEmailCode} button be pressed: they name a one-time code. */
export const offersEmailCode = (texts: PageTexts): boolean =>
  confirmsSignIn(texts) && allTexts(texts).some((text) => codeWords.test(spaced(text)));

/**
 * Whether a page's texts let its {@link sendsCode} button be pressed, also without a heading
 * that asks where the code goes: one of them says where it goes ({@link saysWhereCodeGoes}),
 * and none that a call tells it.
 */
export const offersToSendCode = (texts: PageTexts): boolean =>
  confirmsSignIn(texts) && allTexts(texts).some(saysWhereCodeGoes) && !saysCall(texts);

type JudgedPage = Pick<LoginObservation, "candidates" | "headings" | "title" | "nearButtons">;
/** A described page's texts, for the checks above. */
export const pageTextsOf = (page: Omit<JudgedPage, "candidates">): PageTexts => ({
  title: page.title,
  headings: page.headings,
  near: page.nearButtons ?? [],
});
/** Whether a described page takes a value itself, so it is no page that only sends a code. */
export const takesValue = (page: Pick<LoginObservation, "candidates">): boolean =>
  page.candidates.some((candidate) =>
    ["text", "tel", "number", "password", "email", "select"].includes(candidate.role),
  );

/** A described button's texts: its label and its text locator, whichever it has. */
export const buttonTexts = (button: ObservedCandidate): string[] =>
  [button.label, button.target.by === "text" ? button.target.value : undefined].filter(
    (text) => text !== undefined,
  );

/**
 * Whether the judged page's button does not take a mailed code as the way to confirm the
 * sign-in: checked before the service learns an `email-code` handler. The page takes no value
 * itself, and no second button names the mail too.
 */
export function emailCodeRefusal(page: JudgedPage, button: ObservedCandidate): boolean {
  const names = (candidate: ObservedCandidate) => {
    const texts = buttonTexts(candidate);
    return texts.length > 0 && texts.every(namesEmailCode);
  };
  return (
    button.role !== "button" ||
    button.overlaid === true ||
    !names(button) ||
    page.candidates.some((candidate) => candidate !== button && names(candidate)) ||
    takesValue(page) ||
    !offersEmailCode({
      ...pageTextsOf(page),
      near: [...(page.nearButtons ?? []), ...buttonTexts(button)],
    })
  );
}

/**
 * Whether the page does not ask where to send a sign-in's one-time code, or its button or
 * link does not only go on (ADR 0092 amendment of 2026-12-24): checked on the judged page
 * before the service learns a `code-destination` handler. The button's label and its text
 * locator, whichever it has, must both go on ({@link goesOnToCode}), and the page must take
 * no code itself. A page whose headings do not ask it still counts when its texts say where the
 * code goes and the button says that it sends one (amendment of 2026-12-25).
 */
export function codeDestinationRefusal(page: JudgedPage, button: ObservedCandidate): boolean {
  if ((button.role !== "button" && button.role !== "link") || button.overlaid) return true;
  const texts = buttonTexts(button);
  const asks = asksForCodeDestination(page.headings ?? [], page.title) && texts.every(goesOnToCode);
  const sends = texts.every(sendsCode) && offersToSendCode(pageTextsOf(page));
  return texts.length === 0 || !(asks || sends) || takesValue(page);
}
