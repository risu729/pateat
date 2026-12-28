// The manifest of Pateat's second fumi owner, `pateat-login-notice` (ADR 0095), published by
// `FumiLoginNotice.manifest()` under the rules of the first one (`../fumi/manifest.ts`):
// every change raises `version`.

/** The plugin ID fumi's adoption and every owner request name. */
export const LOGIN_NOTICE_PLUGIN_ID = "pateat-login-notice";

/**
 * What a sign-in notice's subject holds, in the letter case fumi compares: a word of signing
 * in and one of a notice, in English or in Japanese. The match has no regular expression and
 * no lower-casing, and at most 128 nodes, which these fill, so a few forms
 * `isSignInNotice` knows, as "You've signed in", are not offered and notify. It is
 * narrow because fumi tells the person of a matching mail whose text it cannot offer, as one
 * over 16 KiB, whatever its other rules say.
 */
const SUBJECT_WORDS = [
  [
    ["ign-", "ign in", "ign In", "igned ", "ogin", "og in", "og In", "ogged ", "ccess from"],
    [
      "ew ",
      "lert",
      "otif",
      "otice",
      "ctivity",
      "etected",
      "id you",
      "eview",
      "You ",
      "nrecogni",
      "nknown",
      "ifferent",
    ],
  ],
  [
    ["ログイン", "サインイン"],
    ["知", "検出", "アラート", "ました", "新", "別の", "異なる", "不明", "未登録"],
  ],
] as const;

const anyOf = (words: readonly string[]) =>
  `(${words.map((word) => `subject.contains("${word}")`).join(" || ")})`;

/**
 * The manifest. Its match reads only `subject`, so fumi never offers it an SMS, and the
 * offer's fields are what the decision reads: the subject, the mail's verified domain and
 * the text, which may name the host that was signed in to.
 */
export const loginNoticeManifest = {
  schemaVersion: 1,
  pluginId: LOGIN_NOTICE_PLUGIN_ID,
  version: "1",
  protocol: "fumi-offer-v1",
  mode: "exclusive",
  inputFields: ["subject"],
  offerInputFields: ["subject", "text", "authenticatedDomain"],
  capabilities: ["offer"],
  match: SUBJECT_WORDS.map((groups) => groups.map(anyOf).join(" && ")).join(" || "),
} as const;

/** The manifest's published bytes. */
export const loginNoticeManifestJson = JSON.stringify(loginNoticeManifest);
