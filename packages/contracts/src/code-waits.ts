import * as v from "valibot";
import {
  codeEmailSenderSchema,
  codeKeywordSchema,
  codeSiteSchema,
  codeSmsSenderSchema,
  MAX_CODE_SOURCE_KEYWORDS,
} from "./settings/code-senders";

// A wait for a code or sign-in link sent to the person (ADR 0092): what a device sends
// to `POST /v1/code-waits` and what `GET /v1/code-waits/:id` answers.

/** Characters of a page title a wait keeps. */
export const MAX_CODE_WAIT_TITLE = 300;

/**
 * The code input's `maxlength`, or its number of one-character inputs, that a wait may
 * name: the code's characters, letters and digits alike (owner, 2026-12-11 10:50 UTC).
 */
export const codeWaitCodeLengthSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(4),
  v.maxValue(10),
);

/** A base64url coordinate of a P-256 point: 32 bytes. */
const coordinateSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/u));

/**
 * The public half of a P-256 ECDH key the extension makes for one wait. Chrome's export
 * adds `ext` and an empty `key_ops`; a private key (`d`) is refused.
 */
export const codeWaitPublicKeySchema = v.strictObject({
  kty: v.literal("EC"),
  crv: v.literal("P-256"),
  x: coordinateSchema,
  y: coordinateSchema,
  ext: v.optional(v.boolean()),
  key_ops: v.optional(v.pipe(v.array(v.string()), v.maxLength(4))),
});

/**
 * A page's registrable domain by the Public Suffix List with its private section, in
 * lowercase, such as `luma.com` or `foo.vercel.app`; never an IP address or `localhost`.
 */
export const codeWaitSiteSchema = codeSiteSchema;

/** Learned senders, and learned keywords, of each channel one wait may send. */
export const MAX_CODE_WAIT_SENDERS = 20;

/**
 * The site's learned senders and keywords (ADR 0092, Learned senders and keywords), from
 * the owner's synced `codeSenders`: authenticated mail domains fumi offered (the From
 * domain with an aligned DKIM signature) and SMS senders whose codes match without the
 * model check, and words that name the site in a mail's or SMS's sender, subject or text,
 * whose codes match without it too. Absent `keywords` is the same as none.
 */
export const codeWaitSendersSchema = v.strictObject({
  email: v.pipe(v.array(codeEmailSenderSchema), v.maxLength(MAX_CODE_WAIT_SENDERS)),
  sms: v.pipe(v.array(codeSmsSenderSchema), v.maxLength(MAX_CODE_WAIT_SENDERS)),
  keywords: v.optional(
    v.strictObject({
      email: v.pipe(v.array(codeKeywordSchema), v.maxLength(MAX_CODE_WAIT_SENDERS)),
      sms: v.pipe(v.array(codeKeywordSchema), v.maxLength(MAX_CODE_WAIT_SENDERS)),
    }),
  ),
  /**
   * Authenticated mail domains whose sign-in links the person chose to always open for the
   * site (ADR 0092 amendment of 2026-12-24), from the owner's synced `linkSenders`: they let
   * a link to the site itself through, never a code, and are no link host themselves.
   * Absent is the same as none.
   */
  links: v.optional(v.pipe(v.array(codeEmailSenderSchema), v.maxLength(MAX_CODE_WAIT_SENDERS))),
});

/**
 * The most time before its registration from which a wait takes a code (ADR 0092 amendment of
 * 2026-12-25, a code sent before its wait), in milliseconds.
 */
export const CODE_SENT_GRACE_MS = 30_000;

export const codeWaitChannelSchema = v.picklist(["email", "sms", "any"]);

/** Characters of a choice's name, and the fewest and most choices of a page (`choice`). */
export const MAX_CHOICE_NAME = 60;
export const MIN_CODE_CHOICES = 4;
export const MAX_CODE_CHOICES = 60;

/** A choice's name, and a word of a mail, as they are compared: width, spaces and case folded. */
export const choiceName = (text: string): string =>
  text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim().toLowerCase();

/**
 * The names of the pictures or checkboxes a page shows to choose a mailed one-time password
 * from (ADR 0092 amendment of 2026-12-31), in the page's order, each another one.
 */
export const codeChoicesSchema = v.pipe(
  v.array(
    v.pipe(
      v.string(),
      v.maxLength(MAX_CHOICE_NAME),
      v.check((name) => choiceName(name) !== ""),
    ),
  ),
  v.minLength(MIN_CODE_CHOICES),
  v.maxLength(MAX_CODE_CHOICES),
  v.check((names) => new Set(names.map(choiceName)).size === names.length),
);

/**
 * `code` and `link` wait for that kind of value only. `any` is the `sent` route's wait,
 * registered before the press that sends a mail when the recipe does not yet know whether
 * the next page asks for a code or says a link was sent (ADR 0092, delivery 8): the source
 * gives it its one code, its one link, or both, sealed together, and the page the login
 * reaches takes the one it asks for. `choice` waits for mail whose one-time password is
 * words, some of the names of the page's `choices` (amendment of 2026-12-31).
 */
export const codeWaitKindSchema = v.picklist(["code", "link", "any", "choice"]);

export const codeWaitRequestSchema = v.pipe(
  v.strictObject({
    site: codeWaitSiteSchema,
    title: v.pipe(v.string(), v.maxLength(MAX_CODE_WAIT_TITLE)),
    channel: codeWaitChannelSchema,
    kind: codeWaitKindSchema,
    codeLength: v.optional(codeWaitCodeLengthSchema),
    /** A `choice` wait's, and only its. */
    choices: v.optional(codeChoicesSchema),
    /**
     * How long ago the device requested the page that says its code was sent: a source received
     * since then fits, once it is offered. Absent, only one received after the registration.
     */
    sentWithinMs: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(CODE_SENT_GRACE_MS)),
    ),
    publicKey: codeWaitPublicKeySchema,
    /** Absent is the same as no learned senders. */
    senders: v.optional(codeWaitSendersSchema),
  }),
  v.check((wait) => wait.kind === "code" || wait.codeLength === undefined),
  v.check((wait) => (wait.kind === "choice") === (wait.choices !== undefined)),
  v.check((wait) => wait.kind !== "choice" || wait.channel === "email"),
);

/** `expires` is the service's time in milliseconds since the epoch. */
export const codeWaitCreatedSchema = v.strictObject({
  id: v.pipe(v.string(), v.uuid()),
  expires: v.pipe(v.number(), v.integer()),
});

/**
 * A code or link encrypted to the wait's key: ECDH with the ephemeral key `epk`, HKDF-SHA-256
 * (salt: the wait ID, info: `pateat code-wait v1`) to an AES-256-GCM key; `iv` and
 * `ciphertext` are base64url.
 */
export const sealedCodeWaitValueSchema = v.strictObject({
  epk: v.strictObject({
    kty: v.literal("EC"),
    crv: v.literal("P-256"),
    x: v.string(),
    y: v.string(),
  }),
  iv: v.string(),
  ciphertext: v.string(),
});

/** Where the sealed code or link came from, for the device to compare with the item. */
const codeWaitSourceFields = {
  /** The address or number the source was sent to: the mail's `To` header, or the line. */
  recipient: v.nullable(v.string()),
  /**
   * The mail's authenticated domain (the From domain fumi verified, which a learned email
   * sender is), or the sender the phone reported for an SMS, which is not authenticated.
   */
  sender: v.nullable(v.string()),
  channel: v.picklist(["email", "sms"]),
  /**
   * Which step of the service's check let the source through (ADR 0092, Matching):
   * `site` (mail of the site's own domain, an SMS that names it), `learned` (a learned
   * sender or keyword) or `model` (the model check). Only a code that came through `model`
   * teaches the extension its sender and keywords.
   */
  via: v.picklist(["site", "learned", "model"]),
  /**
   * With `model` only: the words of the masked sender, subject or text that the model said
   * name the site, checked by the service (ADR 0092, Learned senders and keywords).
   */
  keywords: v.optional(
    v.pipe(v.array(codeKeywordSchema), v.minLength(1), v.maxLength(MAX_CODE_SOURCE_KEYWORDS)),
  ),
};

/**
 * The link came from mail of a domain the person chose to always open for the site (`links`
 * of the wait's senders, ADR 0092 amendment of 2026-12-24), not by `via`'s step, which is
 * then the code's of an `any` wait, or `learned` for the link alone. The device opens it
 * only for the site itself, when its recipient is the item's username.
 */
const chosenSchema = v.optional(v.literal(true));

/**
 * What a sealed value holds once decrypted: the code or link and its source, so nothing of
 * the source is kept or answered in the clear.
 */
export const codeWaitPlainValueSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("code"), value: v.string(), ...codeWaitSourceFields }),
  v.strictObject({
    kind: v.literal("link"),
    url: v.string(),
    chosen: chosenSchema,
    ...codeWaitSourceFields,
  }),
  /**
   * An `any` wait's value: the source's one code and its one link, each `null` when the
   * source gives none, never both (ADR 0092, delivery 8).
   */
  v.pipe(
    v.strictObject({
      kind: v.literal("any"),
      value: v.nullable(v.string()),
      url: v.nullable(v.string()),
      chosen: chosenSchema,
      ...codeWaitSourceFields,
    }),
    v.check((any) => any.value !== null || any.url !== null, "An any value holds a code or link"),
  ),
  /** A `choice` wait's value: which of its `choices` the mail names, by their place there. */
  v.strictObject({
    kind: v.literal("choice"),
    chosen: v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_CODE_CHOICES - 1))),
      v.minLength(2),
      v.maxLength(MAX_CODE_CHOICES),
    ),
    ...codeWaitSourceFields,
  }),
]);

/**
 * What a sealed candidate holds once decrypted (ADR 0092 amendment of 2026-12-24): the one
 * link to the wait's site in mail of another authenticated domain, which the device opens
 * only when the person says so, or when the sign-in page's terms links name its domain as the
 * site's operator (amendment of 2026-12-25). Its `kind` is none of a value's, so neither is ever read as
 * the other.
 */
export const codeWaitCandidateSchema = v.strictObject({
  kind: v.literal("candidate"),
  url: v.string(),
  recipient: v.nullable(v.string()),
  /** The mail's authenticated domain, which the popup shows whole. */
  domain: codeEmailSenderSchema,
});

export const codeWaitStatusSchema = v.variant("status", [
  v.strictObject({
    status: v.literal("waiting"),
    /**
     * The wait's candidate when it changed since the `seen` number the device sent: `value`
     * is null once the service withdrew it. The wait goes on.
     */
    candidate: v.optional(
      v.strictObject({
        seq: v.pipe(v.number(), v.integer(), v.minValue(1)),
        value: v.nullable(sealedCodeWaitValueSchema),
      }),
    ),
  }),
  v.strictObject({ status: v.literal("ready"), value: sealedCodeWaitValueSchema }),
  v.strictObject({ status: v.literal("ambiguous") }),
  v.strictObject({ status: v.literal("spoiled") }),
  v.strictObject({ status: v.literal("expired") }),
]);

/**
 * The query of `GET /v1/code-waits/:id`: the number (`seq`) of the last candidate change the
 * device was given, absent before the first.
 */
export const codeWaitHoldQuerySchema = v.strictObject({
  seen: v.optional(
    v.pipe(v.string(), v.regex(/^\d{1,9}$/u), v.transform(Number), v.number(), v.integer()),
  ),
});

/**
 * The answer to `DELETE /v1/code-waits/:id`: whether the wait held a code or link the
 * service had given it (`ready`), which the device then never read, so it can tell the
 * person that one came.
 */
export const codeWaitRemovedSchema = v.strictObject({ given: v.boolean() });

export type CodeWaitRequest = v.InferOutput<typeof codeWaitRequestSchema>;
export type CodeWaitSenders = v.InferOutput<typeof codeWaitSendersSchema>;
export type CodeWaitPublicKey = v.InferOutput<typeof codeWaitPublicKeySchema>;
export type CodeWaitCreated = v.InferOutput<typeof codeWaitCreatedSchema>;
export type SealedCodeWaitValue = v.InferOutput<typeof sealedCodeWaitValueSchema>;
export type CodeWaitPlainValue = v.InferOutput<typeof codeWaitPlainValueSchema>;
export type CodeWaitCandidate = v.InferOutput<typeof codeWaitCandidateSchema>;
export type CodeWaitStatus = v.InferOutput<typeof codeWaitStatusSchema>;
export type CodeWaitRemoved = v.InferOutput<typeof codeWaitRemovedSchema>;
