import { codeWords } from "./code-step";

// Whether a question a page asks is only whether to send a one-time code (ADR 0092 amendment
// of 2026-12-24). Every word of it must be one of those below: what a question may ask besides
// has no end, so a list of refused words would always miss one. A language is added here,
// never a site.

/** That the code is sent, now: never a past, a negation, a stop or a skip. */
const sends = [
  String.raw`(?:送信|送付|お送り)(?:を)?(?:し|いたし|致し|させていただき)ます`,
  String.raw`(?:送信|送付)を(?:行い|おこない)ます`,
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
  String.raw`\b(?:one|time|verification|authentication|security|sign|log|login|codes?|passcode|password|pin|otp|digits?)\b`,
  String.raw`\b(?:e|e?mail|address|(?:mobile|cell|tele)?phone|mobile|number|text|message|sms|below|following|selected|registered|ending)\b`,
  // A number, or the masked part of one.
  String.raw`\d+|\bx+\b`,
];
const known = new RegExp(`(${sends.join("|")})|(${agrees.join("|")})|${named.join("|")}`, "giu");

/** An email address, masked or not, whatever words it is made of. */
const addressPattern = /[\w.*•●…%+-]{1,64}@[\w.*•●…-]{1,255}/gu;
/** A word of its own that only heads the question. */
const headingPattern =
  /(?<=^|\s)(?:ご?確認|送信確認|お知らせ|confirm|confirmation|notice)(?=\s|$)/giu;

/** What a note may be about: the code or the message that brings it. */
const codeNoun = "(?:ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)コード|認証番号)";
const noteNoun = `(?:${codeNoun}(?:の)?(?:メール)?|(?:電子)?メール|sms|ショートメッセージ)`;
const remedy =
  "(?:しばらく(?:お待ち|経ってから)|迷惑メール(?:フォルダー?|設定)?|受信(?:拒否)?設定|設定|フォルダー?|別の(?:メール)?アドレス|(?:等|など)?[をもに]|ご?確認(?:し|のうえ)?|お使い|(?:もう一度|再度)?お試し|(?:最初から)?(?:お)?やり直し|いいえを(?:押し|選択し|クリックし)|(?:コールセンター|お客(?:さま|様)センター|ヘルプデスク)(?:まで|へ)|お問い?合わせ|て)";
const enCode =
  "(?:it|(?:the|this|your|a) (?:(?:one-time|verification|security) )?(?:code|passcode|email|message|text))";
/**
 * Notes beside the question that say nothing of what agreeing does, each matched whole: what
 * to do when no code comes or the address is another, how long it takes and lasts, not to
 * share it, what a message costs.
 */
const notes = [
  `${noteNoun}[がを](?:届かない|届いていない|受信できない|受け取れない)(?:場合|とき)(?:に)?は${remedy}{1,8}(?:ください|下さい)`,
  `(?:メール)?アドレス[がを](?:変更する|異なる|違う)場合は(?:いいえ|キャンセル|戻る)を(?:押し|選択し|クリックし)て(?:ください|下さい)`,
  `${noteNoun}(?:は|を)?(?:絶対に|決して)?(?:他人|第三者|他の人)(?:に|へ)(?:は)?(?:絶対に|決して)?(?:教え|伝え|知らせ)ないで(?:ください|下さい)`,
  `(?:${noteNoun}が)?(?:届く|到着する?)までに?(?:お?時間|数分)(?:ほど|程度)?(?:が)?かかる(?:場合|こと)が(?:あり|ござい)ます`,
  `(?:${codeNoun}の)?有効期限は(?:(?:送信|発行|受信)(?:後|から)?)?\\d+(?:分|時間)(?:間)?です`,
  `(?:please )?(?:do not|don't|never) share ${enCode} with (?:anyone|others)(?: else)?`,
  `if you (?:do not|don't) (?:receive|get|see) ${enCode} (?:please )?(?:check your (?:spam|junk)(?: or (?:spam|junk))?(?: folder)?|wait a (?:moment|few minutes)|try again)`,
  `(?:standard )?(?:message|msg|text)(?: and |&| & )data rates may apply`,
  `${enCode} (?:will )?expires? in \\d+ minutes?`,
];
const notePattern = new RegExp(`^(?:${notes.join("|")})$`, "iu");

/** `text` in one line, without the spaces that only end a line or a part of Japanese text. */
const joined = (text: string) =>
  text
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/(?<=[^ -~]) | (?=[^ -~])/gu, "")
    .trim();
const isNote = (text: string) => notePattern.test(joined(text.replaceAll(/[、,「」『』"]/gu, "")));

/**
 * Whether a question's text, without the controls that answer it, asks whether to send a
 * one-time code and nothing else, as
 * 「以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？」 does (ADR 0092
 * amendment of 2026-12-24): one of its sentences says that a one-time code is sent, one asks,
 * each that asks asks only that or whether it is all right, and every sentence is made of the
 * words above, or is a note. Any other text is the person's to answer. A line break parts a
 * note from the text around it, and may otherwise fall inside a sentence.
 */
export function asksToSendCode(text: string): boolean {
  let asked = false;
  let sent = false;
  const folded = text.normalize("NFKC").replaceAll("\u2019", "'").replaceAll(addressPattern, " ");
  const question = [...folded.matchAll(/([^。.?!※\n]*)([。.?!※\n]|$)/gu)]
    .map(([part, words, end]) => (end !== "?" && isNote(words!) ? "。" : part))
    .join("");
  for (const [, words, end] of question.matchAll(/([^。.?!※]+)([。.?!※]|$)/gu)) {
    const sentence = words!.replaceAll(headingPattern, " ");
    const found = { sends: false, agrees: false };
    const rest = joined(sentence)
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

/** That a code will be sent once the page's button is pressed: never one already sent. */
const willSend = [
  ...sends.slice(0, 3),
  String.raw`(?:送信|送付)され(?:ます|る)`,
  "送られます",
  String.raw`\b(?:will|ll) (?:be sent|send|text|e ?mail)\b`,
  String.raw`\b(?:be|are) going to send\b`,
  String.raw`\bto (?:send|receive|get)\b|^\s*(?:send|get)\b`,
];
const statement = new RegExp(`(${willSend.join("|")})|が|${named.join("|")}`, "giu");
/** An address, masked or not, or the mark a page's description puts for one or a number. */
const shownAddress =
  /[\w.*•●○◯%+-]{1,64}@[\w.*•●○◯-]{0,254}[\w*•●○◯-]|\[(?:email|masked|number)\]/gu;
/** Digits and masking marks in a row, with what parts a phone number; {@link phonesIn} reads it. */
const digitRun =
  /(?<![A-Za-z0-9@.])[+(]?[\d*•●○◯#xX][\d*•●○◯#xX(). ‐−–-]{0,60}\d(?![A-Za-z0-9*@])/gu;
const digitsOf = (run: string) => run.replaceAll(/[^\d*•●○◯#xX]/gu, "");
/** The parts of a run of more than 15 digits: several numbers on one line, or a card's. */
const parted = (run: string) =>
  digitsOf(run).length <= 15
    ? [run]
    : run
        .split(/ +(?=[+(])/u)
        .flatMap((part) => (digitsOf(part).length <= 15 ? [part] : part.split(/ +/u)));
/**
 * The phone numbers of a run: 7 to 15 digits or marks, or fewer with a mark and two digits at
 * the end, as `•••34`. None for a longer one, as a member's or a card's number is, nor for the
 * free number of a help desk.
 */
const phonesIn = (run: string): string[] =>
  parted(run).filter((part) => {
    const digits = digitsOf(part);
    return (
      digits.length <= 15 &&
      (digits.length >= 7 || /\D\d{2,}$/u.test(digits)) &&
      !/^(?:0120|0800|0570)\d/u.test(digits)
    );
  });
const ending =
  /\bend(?:ing|s) (?:in|with) \d{2,4}\b|(?:下|末尾)\s*\d\s*桁\s*(?:が|は|:)?\s*\d{2,4}|末尾\s*(?:が|は|:)?\s*\d{2,4}(?!\s*桁)/giu;
const destination =
  /メール|アドレス|電話番号|携帯|ショートメッセージ|\b(?:e ?mail|address|phone|mobile|number|sms)\b/iu;

/**
 * The addresses and phone numbers a page's text shows, each once, masked or not. An `@` that
 * is part of none stands for one more, as where two addresses touch.
 */
export function destinationsIn(text: string): Set<string> {
  const folded = text.normalize("NFKC");
  const found = [
    ...[shownAddress, ending].flatMap((pattern) => folded.match(pattern) ?? []),
    ...(folded.match(digitRun) ?? []).flatMap(phonesIn),
  ].map((shown) =>
    shown
      .toLowerCase()
      .replace(/^\.+(?=\w)/u, "")
      .replaceAll(/\s+/gu, " ")
      .trim(),
  );
  const rest = folded.replaceAll(shownAddress, " ");
  return new Set(rest.includes("@") ? [...found, "@"] : found);
}

/**
 * Whether one sentence of `text` says that a one-time code will be sent to an address or a
 * number and nothing else, as 「以下のメールアドレスに認証コードが送信されます」 and "We'll send a
 * verification code to your email" do (ADR 0092 amendment of 2026-12-25). Every word of it is
 * one of those above, as for a question: a code already sent, a call, a change or a condition
 * has a word that is none.
 */
export function saysWhereCodeGoes(text: string): boolean {
  const folded = text.normalize("NFKC").replaceAll("\u2019", "'");
  // The stops inside an address end no sentence.
  const marked = folded
    .replaceAll(shownAddress, " \u0000 ")
    .replaceAll(digitRun, (run) => (phonesIn(run).length > 0 ? " \u0000 " : run))
    .replaceAll(ending, " \u0000 ");
  return marked.split(/[。.?!※]/u).some((sentence) => {
    const plain = sentence.replaceAll("\u0000", " ");
    let sent = false;
    const rest = joined(plain)
      .replaceAll(/[^\p{L}\p{N}\s]+/gu, (mark) => (/^[-']/u.test(mark) ? " " : ""))
      .replaceAll(statement, (_, send?: string) => {
        if (send) sent = true;
        return " ";
      })
      .trim();
    return (
      rest === "" &&
      sent &&
      codeWords.test(plain.replaceAll(/[^\p{L}\p{N}]+/gu, " ")) &&
      (plain !== sentence || destination.test(plain))
    );
  });
}
