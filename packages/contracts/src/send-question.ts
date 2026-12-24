import { codeWords, otherPurposeWords } from "./code-step";

// Whether a question a page asks is only whether to send a one-time code (ADR 0092 amendment
// of 2026-12-24). Every word of it must be one of those below: what a question may ask besides
// has no end, so a list of refused words would always miss one. A language is added here,
// never a site.

/** That the code is sent, now: never a past, a negation, a stop or a skip. */
const sends = [
  String.raw`(?:送信|送付|お送り)(?:を)?(?:し|いたし|致し|させていただき)ます`,
  String.raw`(?:送信|送付)を(?:行い|おこない|開始し)ます`,
  "お?送ります",
  String.raw`(?:送信|送付|お送り)して(?:も)?(?=よろしい)`,
  String.raw`\b(?:send|sending)\b`,
];
/** Whether that is all right, and nothing about what. */
const agrees = [
  String.raw`(?:(?:これ|この内容|以上|上記)で)?よろしい(?:です|でしょう)か`,
  String.raw`(?:よろしければ|よろしい場合は|問題なければ)(?:はい|ok|送信)(?:ボタン)?を(?:押し|クリックし|選択し)て(?:ください|下さい)`,
  String.raw`\bis (?:this|that) (?:ok|okay|correct|right)\b`,
  String.raw`\b(?:ok|okay|continue|proceed)\b`,
];
/** What is sent, where to and what for. A longer word comes before one it starts with. */
const named = [
  "ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)コード|認証番号",
  "本人(?:さま|様)?確認|ログイン|サインイン|のため|ための|に必要な|用",
  "お客(?:さま|様)|以下|下記|上記|こちら|この|次|選択|指定|ご?登録(?:済み)?|記載",
  "され(?:ている|た)|している|いただいた|いただいている",
  "(?:送信|送付|送り|宛)先|(?:e|電子)?メール(?:アドレス)?|アドレス",
  "(?:携帯)?電話(?:番号)?|携帯(?:番号)?|ショートメッセージ|桁",
  "宛て?|あて|にて|[のにへをでは]",
  String.raw`\b(?:we|you|us|your|it|the|an?|this|that|to|at|by|via|in|on|for|of|is|are|will|ll|re|going|do|want|would|like|should|shall|now)\b`,
  String.raw`\b(?:one|time|single|use|verification|authentication|security|sign|log|login|codes?|passcode|password|pin|otp|digits?)\b`,
  String.raw`\b(?:e|e?mail|address|(?:mobile|cell|tele)?phone|mobile|number|text|message|sms|below|following|selected|registered|ending)\b`,
  // A number, or the masked part of one.
  String.raw`\d+|\bx+\b`,
];
const known = new RegExp(`(${sends.join("|")})|(${agrees.join("|")})|${named.join("|")}`, "giu");

/** An email address, masked or not, whatever words it is made of. */
const addressPattern = /[\w.*•●…%+-]+@[\w.*•●…-]+/gu;
/** A word of its own that only heads the question. */
const headingPattern =
  /(?<=^|\s)(?:ご?確認|送信確認|お知らせ|confirm|confirmation|notice)(?=\s|$)/giu;

/**
 * Notes beside the question that ask the person for nothing it would answer: what to do when
 * no code comes, not to share it, how long it lasts, what a message costs.
 */
const notePattern =
  /(?:ください|下さい|(?:場合|こと)が(?:あり|ござい)ます)$|^有効期限は.*\d+(?:分|時間)(?:間)?です$|^(?:please )?(?:do not|don't|never) share\b|^if you (?:do not|don't|did not|didn't|have not|haven't) (?:receive|get|see)\b|\brates may apply$|^(?:it|(?:the|this|your) code) (?:will )?expires? in \d+ minutes?$/iu;
/** Words by which a note says what agreeing would mean. */
const agreeingWords =
  /はい|同意|承諾|了承|承認|許可|\b(?:ok|okay|yes|agree\w*|accept\w*|continu\w*)\b/iu;
/** A note about another purpose is harmless only when it is about declining. */
const decliningWords = /いいえ|キャンセル|\b(?:no|cancel)\b/iu;
const isNote = (sentence: string) =>
  notePattern.test(sentence) &&
  !agreeingWords.test(sentence) &&
  (!otherPurposeWords.test(sentence) || decliningWords.test(sentence));

/**
 * Whether a question's text, without the controls that answer it, asks whether to send a
 * one-time code and nothing else, as
 * 「以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？」 does (ADR 0092
 * amendment of 2026-12-24): one of its sentences says that a one-time code is sent, one asks,
 * each that asks asks only that or whether it is all right, and every sentence is made of the
 * words above, or is a note. Any other text is the person's to answer.
 */
export function asksToSendCode(text: string): boolean {
  let asked = false;
  let sent = false;
  const sentences = text
    .normalize("NFKC")
    .replaceAll("'", "'")
    .replaceAll(addressPattern, " ")
    .matchAll(/([^。.?!※]+)([。.?!※]|$)/gu);
  for (const [, words, end] of sentences) {
    const sentence = words!.replaceAll(headingPattern, " ").replaceAll(/\s+/gu, " ").trim();
    if (end !== "?" && isNote(sentence)) continue;
    const found = { sends: false, agrees: false };
    const rest = sentence
      // Japanese puts no space between words, so one is only where a line or a part ends.
      .replaceAll(/(?<=[^ -~]) | (?=[^ -~])/gu, "")
      .replaceAll(/[^\p{L}\p{N}\s]+/gu, (mark) => (/^[-']/u.test(mark) ? " " : ""))
      .replaceAll(known, (_, send?: string, agree?: string) => {
        if (send) found.sends = true;
        if (agree) found.agrees = true;
        return " ";
      })
      .trim();
    // 「送信しますか」 asks with its last letter.
    const asks = end === "?" || found.agrees || rest === "か";
    if (rest !== "" && !(rest === "か" && found.sends)) return false;
    if (asks && !found.sends && !found.agrees) return false;
    asked ||= asks;
    sent ||= found.sends && codeWords.test(sentence.replaceAll(/[^\p{L}\p{N}]+/gu, " "));
  }
  return asked && sent;
}
