// A page that only says the session timed out and offers one way back into the site, as
// Mobile Suica's 「画面を操作することなく20分が経過しました」 with 「会員メニュートップへ」 (ADR 0031
// amendment of 2026-12-28). Read by its words on the device; nothing of it is sent.
import { entryRefusal, renderedControlText } from "./entry";
import { queryAll, readingPage } from "./shadow";
import { visible } from "./targets";
import {
  collapseText,
  isScriptButton,
  isScriptLink,
  opensHere,
  renderedText,
  scriptControls,
  widthFolded,
} from "./text";

/** A notice is short; a longer page only mentions a timeout, as a help page does. */
const NOTICE_LIMIT = 600;
/** How much is read before spaces are collapsed, since a page's source may be indented. */
const READ_LIMIT = 6000;

/** What a person could use on the page, a frame's contents included. */
const controls =
  "a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, iframe, frame, object, embed, video, audio, [onclick], [contenteditable], [role=button], [role=link], [role=menuitem], [role=tab], [role=textbox]";

/** Whether every one of `words` occurs in `text`. */
const says = (text: string, ...words: readonly RegExp[]) => words.every((word) => word.test(text));

/** A sentence on what happens when time runs out, or on a server that did not answer. */
const GENERAL =
  /場合|ときは|時は|まもなく|間もなく|もうすぐ|\b(?:if|when|will|would|may|can|soon|about to|not|never|before|unless|until)\b/iu;
/** Something ran out, as a fact. */
const RAN_OUT =
  /(?:切れ|過ぎ|失効し)(?:まし|てい|てお|た(?:ため|ので))|無効(?:です|にな|となり)|タイムアウト(?:しまし|してい|した(?:ため|ので)|にな|とな|です|エラー)/u;
/** Nothing was done, but not that something can no longer be used. */
const IDLE = /(?:操作|アクセス|利用|入力).{0,12}?(?:なかった|なく(?!な)|せず|されず|われず)/u;
const TIME = /一定時間|長時間|しばらく|所定の時間|[0-9] ?分|[0-9] ?時間/u;
const TIME_PASSED = /(?:経過し|過ぎ)(?:まし|た)/u;
const SIGNED_OUT = /ログアウト|サインアウト|ログオフ/u;

/**
 * Whether a sentence says, as a fact, that a session is over because time ran out: the
 * session timed out or expired, or time passed without anything being done. That a session
 * ended is not enough, since a deliberate logout ends it too.
 */
function saysTimedOut(sentence: string): boolean {
  if (says(sentence, GENERAL)) return false;
  return (
    says(sentence, /セッション/u, RAN_OUT) ||
    (says(sentence, /タイムアウト(?:しまし|した(?:ため|ので)|にな|とな|です|エラー)/u) &&
      !says(sentence, /通信|接続|サーバ|リクエスト|ゲートウェイ|コード|リンク|URL/iu)) ||
    (says(sentence, IDLE, TIME) &&
      (says(sentence, TIME_PASSED) || says(sentence, SIGNED_OUT, /しまし|されまし/u))) ||
    says(sentence, /一定時間|長時間/u, TIME_PASSED, SIGNED_OUT) ||
    says(
      sentence,
      /\bsession (?:has |is |was )?(?:been )?(?:expired|timed[ -]?out)\b|^session time[ -]?out(?: error)?$/iu,
    ) ||
    says(
      sentence,
      /\binactiv(?:e|ity)\b/iu,
      /\b(?:were|was|been)\b/iu,
      /\b(?:signed|logged|timed)[ -]?(?:out|off)\b/iu,
    )
  );
}

/** Whether a sentence says that the person signed out, or that signing out succeeded. */
const saysSignedOut = (sentence: string) =>
  !says(sentence, GENERAL) &&
  ((says(sentence, SIGNED_OUT, /しまし|されまし|完了/u) &&
    !says(sentence, /ため|ので|により|経過|切れ|タイムアウト/u)) ||
    says(
      sentence,
      /\bsuccessfully\b|\byou (?:have )?(?:signed|logged)\b|\byou\W?ve (?:signed|logged)\b/iu,
      /\b(?:signed|logged)[ -]?(?:out|off)\b/iu,
    ));

/** Whether a control's own text leads back into the site or to its sign-in, and nowhere else. */
const leadsBack = (label: string) =>
  says(
    label,
    /(?:^|[^クプ])トップ|ホーム|戻る|もどる|ログイン|サインイン|ログオン|\b(?:log|sign)[ -]?(?:back )?(?:in|on)\b|\bhome\b|\b(?:top|main|start) page\b|\b(?:back|return) to\b/iu,
  ) &&
  !says(
    label,
    /前の|ログアウト|サインアウト|ログオフ|登録|新規|退会|解約|購入|注文|支払|カート|削除|\b(?:log|sign)[ -]?(?:out|off|up)\b|\b(?:register|previous|checkout|cart|order|pay|payment|buy|delete)\b/iu,
  );

/** A link that opens another tab leads nowhere from this page, as a company's logo does. */
const opensElsewhere = (element: Element) =>
  element instanceof HTMLAnchorElement &&
  !element.hasAttribute("onclick") &&
  !isScriptLink(element) &&
  !opensHere(element);

/**
 * The page's sentences: by line, and with its lines joined, since a `<br>` may break a
 * sentence anywhere. Nothing for a page that says more than a notice does.
 */
function sentences(document: Document): string[] | undefined {
  const raw = renderedText(document.body, READ_LIMIT, { separator: "\n" });
  if (!raw || raw.length > READ_LIMIT) return undefined;
  const lines = raw.split("\n").map((line) => widthFolded(collapseText(line)));
  const text = lines.filter(Boolean).join(" ");
  if (text.length > NOTICE_LIMIT) return undefined;
  return [...lines, text]
    .flatMap((part) => part.split(/[。.!?]/u))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * The one control of a page that says its session timed out, when it leads back into the site
 * by its text and may be pressed as a sign-in entry may (`entryRefusal`): never one that
 * submits a form. A page that shows anything else to use, other than links that open
 * another tab, has none, and neither has one that says the person signed out.
 */
export function timeoutReturn(document: Document): HTMLElement | undefined {
  return readingPage(() => {
    // Most pages end here, before any text is read.
    let only: HTMLElement | undefined;
    for (const element of queryAll(document, `${controls}, a, ${scriptControls}`)) {
      if (!(element instanceof HTMLElement)) continue;
      if (!element.matches(controls) && !isScriptButton(element)) continue;
      // An image map's area has no box of its own.
      const shows = element instanceof HTMLAreaElement || visible(element);
      if (!shows || opensElsewhere(element)) continue;
      if (only) return undefined;
      only = element;
    }
    if (!only || entryRefusal(only) !== undefined) return undefined;
    const label = renderedControlText(only);
    if (!label || !leadsBack(widthFolded(label))) return undefined;
    const said = sentences(document);
    return said?.some(saysTimedOut) && !said.some(saysSignedOut) ? only : undefined;
  });
}
