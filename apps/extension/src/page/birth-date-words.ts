import { namesMoneyMove, saysRefused } from "./code-source";
import { changeWording, othersAccountWording, registerWording } from "./registration-page";

// What the texts of a page say that asks only for the birth date, to confirm it (ADR 0035
// amendment of 2026-12-31). Such a page must say what it is for: a sentence counts only when
// each of its words is one of a few that such a page uses, so that "Confirm your new date of
// birth" and 「生年月日を変更する」 ask for something else, whatever their other words are. What
// is not known is none of these. Words are added here per language, never for a site.

/** Words that name a birth date. */
export const birthDateWords =
  /\b(?:date\s+of\s+birth|birth\s?-?(?:date|day)|dob|d\.o\.b)\b|生年月日|誕生日/iu;

/**
 * What a sentence is: `ask`, for the birth date alone; `identity`, to confirm who the person
 * is; `name`, the birth date's name alone; `help` with how to write it; `reason`, that it is for
 * security or privacy; or `contact`, whom to ask for help.
 */
export type BirthDateSaying = "ask" | "identity" | "name" | "help" | "reason" | "contact";

const gi = (...sources: string[]) => new RegExp(sources.join("|"), "giu");
/** A button to press, whose name says nothing of what is asked. */
const press = gi(
  String.raw`\b(?:(?:and|then)\s+)*(?:click|press|tap|select|hit)(?:ing)?\s+(?:on\s+)?(?:the\s+)?["']?(?:submit|continue|next|confirm|verify|ok|enter|proceed)\b["']?(?:\s+button)?(?:\s+below)?`,
  "[「『]?(?:次へ|続行|確認|確定|送信)[」』]?(?:する)?\\s*ボタン(?:を)?(?:押し|クリックし)て?",
);
const birth = gi(birthDateWords.source);
const identity = gi(
  String.raw`\b(?:confirm|verify|check|validate|prove)(?:ing)?\s+(?:that\s+)?(?:your\s+identity|who\s+you\s+are|(?:that\s+)?it(?:'s|\s+is)\s+(?:really\s+)?you)\b`,
  String.raw`\b(?:identity|security|additional)\s+(?:verification|confirmation|check)\b|\bverification\s+(?:required|needed)\b|^verification$|\byour\s+identity\b`,
  "(?:ご|お)?本人\\s*(?:様|さま)?(?:で(?:ある)?こと)?(?:の|を)?\\s*(?:ご)?(?:確認|認証)",
);
const known = gi(
  String.raw`\b(?:as|you)\s+(?:gave|told)\s+(?:to\s+)?us\b|\b(?:(?:as|that|which)\s+)?(?:we\s+(?:have|hold)\s+)?(?:is\s+)?(?:on\s+file|(?:in|on|with|matches|match)\s+(?:our|your)\s+records|registered(?:\s+with\s+(?:us|your\s+account))?)\b`,
  "(?:ご)?登録(?:済みの?|の(?!方)|され(?:ている|た)|いただいている|している)",
);
/** Security and privacy. What a page asks for so is not: "Enter your personal information". */
const secure = gi(
  String.raw`\b(?:keep|protect|secur(?:e|(?=ing)))(?:s|ing)?\s+your\s+(?:(?:personal|medical|health)\s+)?(?:information|data|details|records?)\b`,
  String.raw`\b(?:security|secure(?:ly)?|safe(?:ty)?|(?:patient\s+)?(?:privacy|confidentiality)|protect(?:s|ing|ion)?)\b`,
  "セキュリティ(?:保護|対策|確保|強化|上)?|安全(?:の|を)?(?:確保|保護)|(?:個人情報|プライバシー)(?:の|を)?保護|不正(?:な)?(?:利用|アクセス|ログイン)(?:の)?(?:防止|対策)?",
);
const confirming = gi(
  String.raw`\b(?:confirm(?:s|ing|ation)?|verif(?:y|ies|ying|ication)|re-?enter(?:ing)?)\b`,
  "(?:ご)?(?:確認|照合|認証)(?:させていただ[きく]|いただ[きく]|する|し)?",
);
const entering = gi(
  String.raw`\b(?:enter(?:ing)?|type|typing|provid(?:e|ing)|give\s+us)\b`,
  "(?:ご|再)?入力(?:いただ[きく]|する|し)?",
);
/** What the person goes on to, which every page of an account leads to. */
const goingOn = gi(
  String.raw`\b(?:to\s+|you\s+can\s+)?(?:continue|proceed|continuing|(?:access(?:ing)?|view(?:ing)?)\s+(?:to\s+)?(?:your|the|this)\s+(?:online\s+)?(?:account|portal)|(?:log|sign)(?:ging|ning)?\s+in(?:\s+to\s+(?:your|the)\s+account)?)\b`,
  "続行|続ける|進む|次へ|次に",
);
const filler = gi(
  String.raw`\b(?:please|kindly|now|first|just|quickly|we|us|our|you|your|yourself|it|it's|is|are|this|that|the|a|an|and|to|for|of|in|on|with|by|as|so\s+(?:that\s+)?we\s+can|so|before|below|above|here|using|must|need(?:s|ed)?|required?|ask(?:s|ing)?|have|help(?:s|ing)?|keep(?:s|ing)?|extra|step|reasons?|purposes?|account|only|order)\b`,
  "(?:お)?客(?:様|さま)の|(?:ご)?本人(?:様|さま)?の|お願い(?:いた|致)?し?(?:ます)?|(?:くだ|下)さい|ください|ため|必要|以下|下記|します|ます|です|する|して|し|こと|[のをはがにでとてもへ]",
);
const month =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/** How a date is written, with an example, and that it is required; never that it is optional. */
const helping = gi(
  String.raw`\be\.?g\b|\b(?:for\s+)?example\b|\bex\b|\b\d+(?:st|nd|rd|th)?\b|\b${month}\b|\b(?:if|the|your|this|date|birth|is|are|was|you|will|would|should|must|need|to|please|enter|type|use|using|in|format(?:ted)?|as|like|with|and|a|an|of|born|numbers?|numeric|digits?|only|one|two|four|slashes|leading|zeros?|include|including|(?:days?|months?|years?)|d{1,2}|m{1,2}|y{2}|y{4}|required|mandatory|fields?|all|marked|indicates?)\b|(?:yyyy|dd|mm)+`,
  "例|半角|全角|数字|西暦|年|月|日|桁|形式|記入|入力|必須|項目|\\d+|ください|下さい|して|し|まで|[のをはがにでと]",
);

/** A person's age, as in "Are you 18?", "18+" and "18 years required", which is no help. */
const asksAge = /\bare\s+you\b|\byou(?:'re|\s+are)\s+\d|\b\d{1,3}\s*(?:\+|(?:years?|yrs?)\b)/iu;

export const straight = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[\u2018\u2019]/gu, "'")
    .replaceAll(/[\u201C\u201D]/gu, '"')
    .replaceAll(/\s+/gu, " ")
    .trim();
export const without = (text: string, ...words: RegExp[]) =>
  words.reduce((left, word) => left.replaceAll(word, " "), text);
const nothingIn = (text: string) => !/[\p{L}\p{N}]/u.test(text);
export const has = (words: RegExp, text: string) => text.search(words) !== -1;

/**
 * Words of anything else a page may want a birth date for: to end, change, share, sign, ask for
 * or take something, or to add, book or apply.
 */
const purposeWords = gi(
  String.raw`\b(?:delet(?:e|es|ing|ion)|eras(?:e|ing|ure)|remov(?:e|ing|al)|clos(?:e|ing|ure)|cancel\w*|deactivat\w*|terminat\w*|disabl(?:e|ing)|suspend\w*|unsubscrib\w*|(?:turn|switch)(?:ing)?\s+(?:\w+\s+)?o(?:ff|n)|opt(?:ing)?[\s-]+(?:out|in)|unlink\w*|(?:link|connect)(?:ing)?\s+(?:your|my|an?|another|the|to|with|accounts?)|merg(?:e|ing)|migrat\w*)\b`,
  String.raw`\b(?:consent\w*|authori[sz]\w*|releas(?:e|ing)|shar(?:e|ing)|sign(?:ing)?\s+(?:and|the|this|your|my|an?|here|below|documents?)|signatures?|e-?sign\w*|declar\w+|agree\w*|accept\w*|acknowledg\w*|proxy|on\s+behalf|nominat\w*)\b`,
  String.raw`\b(?:request\w*|prescri\w+|claim\w*|withdraw\w*|vot(?:e|ing)|enrol\w*|referrals?|export\w*|download\w*|receiv(?:e|ing)|win|won|winners?|prizes?|competitions?|rewards?|offers?|upgrad\w*|unlock\w*)\b`,
  String.raw`\b(?:corrections?|correct(?:ing)?\s+(?:your|my|the)|set(?:ting)?\s+(?:up|your|my|an?|the)|complet(?:e|ing)\s+(?:your|my|the)|new\s+(?:date|birth\w*|account|card|address|details))\b`,
  String.raw`\b(?:add(?:ing)?|book(?:ing)?|reserv(?:e|ation)|appointments?|check\s?in|appl(?:y|ying|ication)|(?<!\bin )orders?)\b`,
  "削除|退会|解約|閉鎖|停止|キャンセル|取り?消|無効|解除|連携|同意|承諾|委任|開示|提供|共有|署名|申請|請求|依頼|処方|予約|追加|応募|抽選|当選|プレゼント|特典|譲渡|受け?取|受領|再発行|設定|訂正",
);
/** Another person's birth date, as a child's or a passenger's. */
const othersWords =
  /\b(?:child(?:ren)?|kids?|sons?|daughters?|baby|spouse|partner|husband|wife|parents?|mother|father|guardians?|carers?|family member|dependa?nts?|relatives?|passengers?|travell?ers?|companions?|guests?|callers?|customer's|member's|patients?(?!\s+(?:portal|access|log ?in|sign ?in|account|area))|beneficiar(?:y|ies)|insured|employees?|students?|pupils?|applicants?|attendees?|participants?|someone(?: else)?|their|his|her)\b|お子|子ども|子供|こども|家族|同伴|同行|搭乗者|乗客|配偶者|患者|被保険者|受取人|保護者|代理|従業員|参加者/iu;

/** Whether a text names another purpose than confirming the person's own birth date. */
export function otherPurpose(raw: string): boolean {
  const text = without(straight(raw), known, /\bpatient\s+(?:privacy|confidentiality)\b/giu);
  return (
    [purposeWords, registerWording, changeWording, othersAccountWording].some((words) =>
      has(words, text),
    ) || namesMoneyMove(text)
  );
}
/** Whether a text speaks of another person's birth date. */
export const ofOthers = (raw: string): boolean =>
  has(othersWords, without(straight(raw), /\bpatient\s+(?:privacy|confidentiality)\b/giu));

/** What holds only in some case, as "If your date of birth is wrong, …". */
export const conditions =
  /\b(?:if|when|in case|should)\b[^,.;]*|[^。、]*(?:場合|ときは|時は)(?:は|に)?/giu;
/** Whether a sentence says that a value was refused, or that few attempts are left. */
export function saysError(raw: string): boolean {
  const text = without(straight(raw), conditions);
  return (
    birthDateSaying(raw) === undefined &&
    (saysRefused(text) ||
      /\block(?:ed|out)\b|\bvalid\s+(?:date|day|month|year|birth)|ロック/iu.test(text))
  );
}

const helpLine =
  /^(?:(?:need|having|any)\s+(?:(?:more|any)\s+)?(?:help|trouble|problems?|questions?)|can't\s+remember|お困り)/iu;
const contactWords =
  /\b(?:contact|call|phone|ring|e-?mail|get in touch|speak (?:to|with)|reach)\b|お?問い?合わ?せ|ご?連絡/iu;
/** What the person asks for there: to have what the site holds put right. */
const putRight =
  /\bto\s+(?:update|correct|change|amend|fix)\s+(?:it|this|them|your\s+(?:date\s+of\s+birth|details|records?))\b/giu;
function saysContact(text: string): boolean {
  // Not "Confirm your date of birth and email address", which asks for more than the date.
  const left = without(text, conditions);
  return (
    (contactWords.test(left) || helpLine.test(left)) &&
    ![birth, confirming, entering].some((words) => has(words, without(left, putRight))) &&
    !otherPurpose(without(text, putRight)) &&
    !ofOthers(text)
  );
}

/** What one sentence says, or undefined for anything else, which may be any purpose. */
export function birthDateSaying(raw: string): BirthDateSaying | undefined {
  const text = straight(raw);
  const said = without(text, press);
  if (nothingIn(text)) return "help";
  const named = has(birth, said);
  if (nothingIn(without(said, birth, /\byour\b/giu))) return "name";
  const plain = nothingIn(
    without(said, identity, known, secure, confirming, entering, goingOn, birth, filler),
  );
  if (plain && named && [identity, confirming, entering].some((words) => has(words, said)))
    return "ask";
  if (plain && has(identity, said)) return "identity";
  if (nothingIn(without(said, birth, helping))) return asksAge.test(said) ? undefined : "help";
  // "Protect your account" is something to do, not why the date is asked for.
  if (plain && has(secure, said) && !/^(?:keep|protect|secure)\b/iu.test(said.trim()))
    return "reason";
  return saysContact(text) && !saysRefused(without(text, conditions)) ? "contact" : undefined;
}

/**
 * Whether a sentence proves why the birth date is asked for: to confirm it, who the person is,
 * or that it is the one the site holds. "Enter your date of birth" alone does not, nor does a
 * reason, as "For your security", which stands on any page.
 */
export function provesConfirming(raw: string): boolean {
  const saying = birthDateSaying(raw);
  const said = without(straight(raw), press);
  return (
    saying === "identity" ||
    (saying === "ask" && [identity, confirming, known].some((words) => has(words, said)))
  );
}

/** The plain name of a site's part for the person, which says nothing of the page's task. */
export const accountArea = (raw: string): boolean =>
  /^(?:(?:my|your)\s+(?:online\s+)?account|(?:patient|member|customer|client)\s+portal|マイ(?:ページ|アカウント))$/iu.test(
    straight(raw),
  );

/** What the name of a part of the page says but that it is one: nothing for "Main content". */
export const withoutLayout = (raw: string): string => {
  const left = without(
    straight(raw),
    /\b(?:main|page|content|form|section|region|group|container)\b|メイン|コンテンツ|フォーム|本文/giu,
  ).trim();
  return nothingIn(left) ? "" : left;
};

/** A button's whole text that only leaves the page. "Close account" does more. */
export const onlyLeaves = (raw: string): boolean =>
  /^(?:cancel|close|back|キャンセル|戻る|閉じる)$/iu.test(straight(raw));

/** A button's whole text that only sends what the page asks for. */
export const onlySends = (raw: string): boolean => {
  const text = straight(raw);
  return (
    !nothingIn(text) &&
    nothingIn(
      without(
        text,
        birth,
        identity,
        /\b(?:submit|continue|next|confirm|verify|ok|okay|proceed|go|send|enter|check|log\s?in|sign\s?in|your|my|the|and|to)\b|次へ(?:進む)?|送信|確認|照合|認証|続行|続ける|進む|確定|する|[をの]/giu,
      ),
    )
  );
};

/** Whether each word of an input's `name` or `id` is a birth date's, a part's or no word at all. */
export const namesOnlyBirthDate = (name: string): boolean =>
  name
    .replaceAll(/([a-z])([A-Z])/gu, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .every(
      (word) =>
        word.length < 2 ||
        /^(?:dob|bday|birth|born|date|day|month|year|of|d|m|yy|mon|yr)+$/u.test(word) ||
        /^(?:seinengappi|tanjoubi|nengappi|nen|tsuki|hi|umare|form|input|field|fld|txt|text|tb|ddl|select|sel|ctl|control|main|content|body|placeholder|ph|model|vm|data|value|val|item|name|id|group|box|part|component|react|aria|radix|mui|user|account|my|your|verify|verification|validate|confirm|confirmation|identity|check|enter)$/u.test(
          word,
        ) ||
        /生年月日|誕生日|^[年月日]$/u.test(word),
    );
