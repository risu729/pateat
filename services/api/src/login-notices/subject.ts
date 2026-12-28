// Whether a mail's subject says that someone signed in (ADR 0095), in English or Japanese
// and in general words only: no rule names a site. A subject these do not know, or in
// another language, is no sign-in notice, so its mail reaches the person as before.

const SIGN_IN = String.raw`(?:sign(?:ed)?[- ]?in(?:to)?|log(?:ged)?[- ]?in(?:to)?)`;
const NEW = String.raw`(?:new|unknown|unrecogni[sz]ed|different)`;

/** Phrases of a notice that a sign-in took place. */
const NOTICES: readonly RegExp[] = [
  // "New sign-in to …", "New browser login", "New login alert".
  new RegExp(String.raw`\bnew (?:\w+ ){0,2}${SIGN_IN}\b`, "u"),
  // "A new device logged into …", "New Device Logged In From Chrome".
  new RegExp(
    String.raw`\b${NEW} (?:\w+ ){0,3}(?:signed|logged)[- ]?in(?:to)?\b|\b${NEW} (?:device|browser|location)\b.*\b${SIGN_IN}\b`,
    "u",
  ),
  // "… sign in from a new device", "Access from new web or mobile device".
  new RegExp(String.raw`\b${SIGN_IN}\b.* (?:from|on|with|using) (?:an? )?${NEW}\b`, "u"),
  new RegExp(String.raw`\baccess from (?:an? )?${NEW}\b`, "u"),
  // "Sign-in notification from …", "Login alert", "… sign in activity".
  new RegExp(String.raw`\b${SIGN_IN} (?:notification|notice|alert|activity|detected)\b`, "u"),
  // "Did you just sign in to …?", "Please review this sign in".
  new RegExp(String.raw`\bdid you (?:just |recently )?${SIGN_IN}\b`, "u"),
  new RegExp(String.raw`\breview (?:this|your|a) (?:\w+ )?${SIGN_IN}\b`, "u"),
  // "You signed in to …", "You've logged in".
  /\byou(?:'ve| have)? (?:just )?(?:signed|logged)[- ]?in(?:to)?\b/u,
  // 「ログインのお知らせ」, 「ログイン通知」, 「新しい端末からのサインイン」.
  /(?:ログイン|サインイン).{0,12}(?:通知|お知らせ|知らせ|検出|検知|アラート|がありました|しました|されました)/u,
  /(?:新しい|新規|別の|異なる|不明な|未登録の).{0,20}(?:ログイン|サインイン)/u,
];

/**
 * Words of a mail that asks the person for something, or tells of a sign-in that did not
 * pass, that the site itself doubts, or of a change to the account. One of them is enough to
 * leave the mail to the person.
 */
const OTHERS: readonly RegExp[] = [
  // A code, a link or another credential.
  /\b(?:codes?|pin|otp|links?|passwords?|passcodes?|passkeys?|credentials|details|methods?|settings?)\b/u,
  /\b(?:verif\w*|confirm\w*|approv\w*|authentic\w*|(?:un)?authori[sz]\w*|requests?|requested|required)\b/u,
  // A sign-in that did not pass.
  /\b(?:attempt(?:s|ed)?|tr(?:y|ied|ying)|fail\w*|den(?:y|ied)|declin\w*|reject\w*|refus\w*|block\w*|prevent\w*|stopped|cancel\w*|interrupt\w*|ignored|held|hold|unsuccessful|unable|cannot|no|not|\w+n't)\b/u,
  // A sign-in the site doubts, or an account in trouble.
  /\b(?:unusual|unfamiliar|abnormal|suspicious|suspected|fraud\w*|malicious|illegal|threat\w*|risk\w*|compromis\w*|breach\w*|hack\w*|urgent|warning|suspend\w*|disabl\w*|lock(?:ed)?|expir\w*)\b/u,
  // A change or an announcement.
  /\b(?:reset\w*|chang\w*|updat\w*|add(?:ed)?|remov\w*|enabl\w*|page|experience|features?|options?|how to|introducing|system|polic(?:y|ies)|rules?)\b/u,
  /コード|番号|ワンタイム|パスワード|パスキー|リンク|認証|確認|承認|許可|申請|設定|方法/u,
  /失敗|試行|試み|拒否|拒絶|阻止|防(?:ぎ|い|止)|遮断|保留|中止|中断|ブロック|制限|無効|期限|でき(?:な|ませ)|せんでした/u,
  /不正|不審|疑(?:い|わ)|怪し|異常|第三者|見覚え|心当たり|身に覚え|乗っ取り|警告|注意|危険|緊急|ロック|停止|凍結/u,
  /再設定|変更|更新|追加|(?<!未)登録|削除|障害|不具合|メンテナンス|画面|ページ|サービス|機能|仕様|案内|導入|連携|体験|段階|リニューアル|キャンペーン|ポイント|ボーナス|終了|開始/u,
];

/** Whether `subject` is a notice that a sign-in took place. */
export function isSignInNotice(subject: string): boolean {
  const text = subject
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[\u2018\u2019\u02BC]/gu, "'")
    .replaceAll(/[‐‑‒–—―−]/gu, "-")
    .replaceAll(/\s+/gu, " ");
  return (
    NOTICES.some((pattern) => pattern.test(text)) && !OTHERS.some((pattern) => pattern.test(text))
  );
}
