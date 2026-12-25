// The words that name the answer to a secret question, as an input's label or name does.
// The device recognizes a verification by them (ADR 0035), and the service's plan check
// takes them for an input a Hidden field may answer (ADR 0061).

/** `text` as lowercase words, a camel-case name split at its capitals. */
export function descriptionWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Words that name the answer to a secret question (ADR 0035), matched as the identifier
 * words are (`secretAnswer` splits into words): a word of `secretWords` and one of
 * `answerWords` in the same text, so a survey's or contact form's "answer" alone does not
 * count. Japanese phrases match anywhere.
 */
const secretWords: ReadonlySet<string> = new Set(["secret", "security", "memorable", "challenge"]);
const answerWords: ReadonlySet<string> = new Set(["answer", "question", "word", "phrase"]);
/**
 * The Japanese phrases, read on kana-folded text (`kanaFolded`): the secret question or its
 * answer (`秘密の質問`, `秘密のこたえ`, `ひみつの答え`, `秘密の言葉`), a question's answer
 * (`質問の回答`, `質問への答え`, `しつもんのこたえ`) and the passphrase (`合言葉`, `合い言葉`,
 * `あいことば`), each in kanji or kana.
 */
const answerPhrase =
  /(?:秘密|ひみつ)の(?:質問|しつもん|答|こたえ|回答|解答|かいとう|言葉|ことば)|(?:質問|しつもん)(?:へ)?の(?:答|こたえ|回答|かいとう)|合い?言葉|あいことば/u;
/**
 * `text` folded for the Japanese phrases: NFKC, so half-width katakana is full-width, then
 * katakana as hiragana, so `秘密のコタエ` and `秘密のこたえ` read alike.
 */
function kanaFolded(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u30A1-\u30F6]/gu, (kana) => String.fromCodePoint(kana.codePointAt(0)! - 0x60));
}
/** Whether `text` names the answer to a secret question, by its words or a Japanese phrase. */
export function namesSecretAnswer(text: string): boolean {
  const found = descriptionWords(text);
  if (found.some((word) => secretWords.has(word)) && found.some((word) => answerWords.has(word)))
    return true;
  return answerPhrase.test(kanaFolded(text));
}
