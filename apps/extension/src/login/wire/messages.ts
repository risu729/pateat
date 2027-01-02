import * as v from "valibot";
import {
  characterPositionsSchema,
  codeChoicesSchema,
  loginFieldTargetSchema,
  loginTargetSchema,
  START_HANDLER_KINDS,
} from "@pateat/contracts";
import { entryMisses, otherMisses } from "../../page/account-list";
import { pressKinds } from "../../page/identity-signs";
import { moneySignsSchema } from "../../page/money-signs";
import { id, path } from "./primitives";
import { loginReadinessSchema, shownLaterSchema, startMissSchema } from "./readiness";

/**
 * Why a page offered for generation sent nothing by the end of the step wait: it showed no
 * list of accounts, sign-in entry or identifier input when its offer wait ended (ADR 0057)
 * and no sign-in input since (`no-list`), it is the page right after a sign-in: a submitted
 * password or `one-time-code` form, or a passkey Pateat answered (`after-sign-in`), a sign-in input showed only at the end of the wait
 * (`sign-in-shown`), or it shows a `type="text"` input named as a secret answer, which
 * looks like a verification but is never sent (`text-answer`, ADR 0035).
 */
export const unofferedReasons = [
  "no-list",
  "after-sign-in",
  "sign-in-shown",
  "text-answer",
] as const;

/** The short texts of a page that may name an account, compared in the background (ADR 0028). */
const accountNamesSchema = v.pipe(
  v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(64))),
  v.maxLength(32),
);

export const helloSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.ready"),
  token: id,
  /**
   * A frame's current URL: the browser names only the one it loaded with, and a page that
   * routes in place shows its form at another. The tab's page sends none, since its tab
   * says it. It stays inside the extension (ADR 0086 amendment of 2026-12-25).
   */
  url: v.optional(v.string()),
  /**
   * The first step's elements are ready on this path; a new attempt may start. `handler`,
   * its kind, when only a recipe's handler a login may start at is (ADR 0049 amendments of
   * 2026-12-19 and 2026-12-24).
   */
  start: v.optional(v.strictObject({ path, handler: v.optional(v.picklist(START_HANDLER_KINDS)) })),
  /**
   * The document changed in place after Pateat clicked an account switch in it, and is
   * announced as a new page (ADR 0078).
   */
  switched: v.optional(v.literal(true)),
  /**
   * A visible password, username or one-time-code input shows on this path, so a page
   * without a recipe may be sent for generation (ADR 0016); `identifier` when the page,
   * after the offer wait (ADR 0057), asks for an account identifier alone instead, or
   * `passkey` when it shows a button that signs in with a passkey and no identifier input
   * (ADR 0053). A passkey page also carries the `list` and `entry` it would otherwise be
   * announced with, used when no matching item holds a discoverable passkey.
   * `registration` names the two empty password inputs of a page that registers an account
   * (ADR 0018 amendment of 2026-12-30), which the saved password may go into.
   */
  signIn: v.optional(
    v.pipe(
      v.strictObject({
        path,
        identifier: v.optional(v.literal(true)),
        passkey: v.optional(v.literal(true)),
        registration: v.optional(v.strictTuple([loginFieldTargetSchema, loginFieldTargetSchema])),
      }),
      v.check(
        (signIn) => !(signIn.identifier && signIn.passkey),
        "A page asks for an identifier or shows a passkey button, not both",
      ),
    ),
  ),
  /**
   * Such an input shows on this path but no first step is ready; sent once per path, for
   * the log of a login that did not start. On a page the worker named a verification
   * Pateat does not fill (`confirm` in its answer), it is sent as soon as that page's first
   * step shows, with `amount`: whether an amount (`¥`, `円` or `$` with digits) shows in the
   * form of that step's elements, never the amount, and absent when they are in no form
   * (ADR 0035). On a path where a first step is watched, the page may instead ask for an
   * identifier alone (ADR 0016), and `miss` says what the first steps there missed, for a
   * stale recipe's repair (ADR 0041). There, `accounts` says the page lists accounts by
   * email instead (ADR 0028), as a start page that became a list of accounts; with
   * `names`, that it lists none by email but shows these short texts, which may name one,
   * beside a control to sign in with another account (ADR 0028 amendment of 2026-12-24).
   * `passkey` says it shows only a passkey sign-in, with no field to fill (ADR 0049
   * amendment of 2026-12-25). `opens` says, before any of that and by itself, that the page
   * shows no field at all but controls, one of which may open the form (ADR 0031 amendment
   * of 2026-12-25), and whether one is a passkey sign-in's.
   */
  shown: v.optional(
    v.strictObject({
      path,
      amount: v.optional(v.boolean()),
      miss: v.optional(startMissSchema),
      /** The later steps on this path, for the log (`ShownLater`, ADR 0049). */
      later: v.optional(shownLaterSchema),
      accounts: v.optional(v.literal(true)),
      names: v.optional(accountNamesSchema),
      passkey: v.optional(v.literal(true)),
      opens: v.optional(v.strictObject({ passkey: v.optional(v.literal(true)) })),
    }),
  ),
  /**
   * After the offer wait (ADR 0057), this path shows no sign-in input but lists accounts (ADR
   * 0028): an entry or a text beside at most three buttons with an email, masked or not.
   * Without one, `names` are the short texts that may name an account by a username that
   * is not an email, for the background to compare with the matching items' usernames.
   * `other` says that the page also shows a control to sign in with another account, so
   * the list is sent even when no text names an item, or, for a list by email, when no
   * matching item's username is an email. Without one, `otherMiss` says why words for another
   * account showed but no such control counts, and `missed` why a text with an email
   * address is not an entry, both for the log only.
   */
  list: v.optional(
    v.strictObject({
      path,
      names: v.optional(accountNamesSchema),
      other: v.optional(v.literal(true)),
      otherMiss: v.optional(v.picklist(otherMisses)),
      missed: v.optional(v.picklist(entryMisses)),
    }),
  ),
  /**
   * No sign-in input and no ready first step showed on this path within the offer wait
   * (ADR 0057), so the page may be sent as a site's sign-in entry (ADR 0031).
   */
  entry: v.optional(v.strictObject({ path })),
  /**
   * The page was offered for generation, but nothing was sent by the end of the step wait:
   * why, for the log only (ADR 0019).
   */
  unoffered: v.optional(v.strictObject({ path, why: v.picklist(unofferedReasons) })),
});
/**
 * A form with a password input or a `one-time-code` input was submitted in this document
 * by anyone, Pateat or the person: the tab's next page of the origin is never sent as a list of accounts (ADR 0028)
 * or as a sign-in entry (ADR 0031).
 */
export const submittedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.submitted"),
  token: id,
});
/**
 * The path of this document changed in place (history.pushState or replaceState, or a back
 * or forward move) while the last status the worker sent it names no ended login: for a
 * login watched in it after its submission, a single-page site's route is the tab's next
 * page (ADR 0027 amendment of 2026-10-25). No URL is sent; the worker asks the document.
 */
export const movedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.moved"),
  token: id,
});
/**
 * The page a `login.extract.watch` waits for shows something to describe (ADR 0027
 * amendment of 2026-11-04), or, as asked, only click layers (ADR 0029 amendment of
 * 2026-11-28). Nothing of the page is sent; the worker reads it as it reads a new page.
 */
export const describedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.described"),
  token: id,
});
/**
 * The code field of the document a `login.code.watch` watches changed: another code page,
 * or none (ADR 0027 amendment of 2026-11-17). Nothing of the page is sent; the worker
 * reads it as it reads a new page.
 */
export const codeChangedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.code-changed"),
  token: id,
  /** The code field's digest that differed, the baseline of the document's next ask. */
  digest: v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/u)),
});
/**
 * The person typed into the code input a `login.sent-code.watch` watches (ADR 0092): the
 * login's wait is removed and the input left to them. Nothing of the input is sent.
 */
export const codeTypedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.code-typed"),
  token: id,
});
/**
 * The person pressed a button of the tab's top document that may lead to a page asking for a
 * code sent to them, after the login (ADR 0035 amendment of 2026-12-25): one whose text names
 * a code and sending it, also before the worker answered the document's announcement, or, with
 * `known`, the first one of a page that may lead to a code page (`codes`). The press itself is
 * the person's: Pateat neither holds nor repeats it, and nothing of the button is sent.
 */
export const codePressSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.code-press"),
  token: id,
  path,
  known: v.optional(v.literal(true)),
});
/**
 * The tab's top document shows a code's empty field, or, without `field`, shows none any more
 * (ADR 0035 amendment of 2026-12-25). It carries the field's locator, a split code's length,
 * and flags alone: that the page's words say the code was sent
 * (`sent`), that it may move money or its words name something else than a sign-in or an
 * amount (`other`), as a login that starts there refuses them (ADR 0049), and
 * the path where the person last pressed a button in this document (`from`). `start` is the
 * kind of handler a login could start at there, were it known (ADR 0049 amendment of
 * 2026-12-25); a field whose code an authenticator app makes is said only with `totp`, or with
 * `reset` on a page that resets a password (ADR 0035 amendment of 2027-01-02). With
 * `settled`, said once per path and never beside a field, the person pressed something on the
 * page, which shows no code's field.
 */
export const codeFieldSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.code-field"),
  token: id,
  path,
  settled: v.optional(v.literal(true)),
  field: v.optional(
    v.strictObject({
      target: loginFieldTargetSchema,
      length: v.optional(v.pipe(v.number(), v.integer(), v.minValue(4), v.maxValue(8))),
      sent: v.optional(v.literal(true)),
      other: v.optional(v.literal(true)),
      reset: v.optional(v.literal(true)),
      from: v.optional(path),
      start: v.optional(v.picklist(["sent-code", "totp"])),
    }),
  ),
});
export type CodeFieldMessage = v.InferOutput<typeof codeFieldSchema>;
/**
 * The tab's top document shows the pictures or checkboxes that a mailed one-time password is
 * chosen from, by their names (`pageChoices`, ADR 0092 amendment of 2026-12-31), or, without
 * `names`, shows them no more or, by `chosen`, has something chosen by the person by now. `last`
 * comes right before Pateat clicks the last of the named ones, where it is to press the button
 * after it: a page that goes from then on sent them itself.
 */
export const choiceCodeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.choice-code"),
  token: id,
  path,
  names: v.optional(codeChoicesSchema),
  chosen: v.optional(v.literal(true)),
  last: v.optional(v.literal(true)),
});
/**
 * Asks, right before the button beside the chosen pictures or checkboxes is pressed, whether
 * `login.choice-code.choose` may still do so and may send its form to `destinations`, the ones off
 * the document's origin (ADR 0092, third amendment of 2026-12-31).
 */
export const choiceAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.choice-code.authorize"),
  token: id,
  pressId: id,
  destinations: v.pipe(v.array(v.pipe(v.string(), v.maxLength(8192))), v.maxLength(32)),
});
/**
 * The page refused the choices in place after its button was pressed: it says so or takes them
 * back, or only shows an `alert` that tells of neither progress nor success.
 */
export const choiceRefusedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.choice-code.refused"),
  token: id,
  pressId: id,
  alert: v.optional(v.literal(true)),
});
/**
 * The person pressed the button that has this top document's page send a sign-in's code
 * (`watchSendPresses`, ADR 0092 amendment of 2026-12-25). Nothing of the page is sent.
 */
export const codeAskedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.code-asked"),
  token: id,
});
/**
 * What a document answers to `login.title`: its title, cut to a wait's 300 characters, and, in
 * the tab's top document while the person pressed nothing in it, how long ago in milliseconds it
 * was requested (`age`): the site sent the code its page speaks of since then (ADR 0092
 * amendment of 2026-12-25).
 */
export const titleReplySchema = v.strictObject({
  ok: v.literal(true),
  title: v.pipe(v.string(), v.maxLength(300)),
  age: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});
/**
 * What a document answers to `login.responses`: no `quietMs` without an error, and whether
 * the page changed since the press or may ask for a passkey unseen (`changedSincePress`), or
 * took the pressed button, or the password inputs beside it, out (`replacedPressed`).
 */
export const responsesReplySchema = v.strictObject({
  ok: v.literal(true),
  quietMs: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  changed: v.optional(v.literal(true)),
  replaced: v.optional(v.literal(true)),
});
/** What a document answers to `login.code.watch`: its code field's digest now. */
export const codeWatchReplySchema = v.strictObject({
  ok: v.literal(true),
  digest: v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/u)),
});
/**
 * The person submitted the form of a page the worker named a verification Pateat does not
 * fill (ADR 0035): a trusted `submit` event of the form that holds the page's first step,
 * reported before the page leaves. No button text or value is sent.
 */
export const personSubmittedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.person-submitted"),
  token: id,
});
/**
 * The person's own sign-in step in the tab's top document (ADR 0034 amendment of
 * 2026-11-17): a form with an identifier or a password input sent by a trusted submit,
 * Enter or click under transient activation, on `path`. No value or form detail is sent.
 */
export const personStepSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.person-step"),
  token: id,
  path,
});
/**
 * The answer to a hello. `starts` lists the first steps of the origin's recipes; the
 * document announces again with `start` once one of them is ready on the current path. A
 * refused hello carries them, and so does an accepted one of a watched login (ADR 0027).
 */
export const readySchema = v.strictObject({
  ok: v.boolean(),
  reason: v.optional(v.string()),
  starts: v.optional(v.pipe(v.array(loginReadinessSchema), v.maxLength(32))),
  /** The page may be sent for generation; announce again with `signIn` once it applies. */
  generate: v.optional(v.literal(true)),
  /**
   * With `generate`: the page's URL names a page of its site to return to, so it may be sent as a
   * sign-in entry; announce again with `entry` when no sign-in input showed (ADR 0031).
   */
  entry: v.optional(v.literal(true)),
  /**
   * A recipe generated as `confirm` or `unclear` starts on this path, so Pateat only watches
   * (ADR 0035): its first step, whose showing the document reports with `shown`, and whose
   * form's trusted submission it reports with `login.document.person-submitted`.
   */
  confirm: v.optional(loginReadinessSchema),
  /**
   * A vault item matches this page, which no recipe starts on: the document goes on looking for
   * the password inputs of a registration (ADR 0018 amendment of 2026-12-30).
   */
  registration: v.optional(v.literal(true)),
  /**
   * Pateat may type a code sent to the person here, after the login (ADR 0035 amendment of
   * 2026-12-25): the document says when it shows the code's field, and when the person
   * presses a button that sends a code, or a first one that may lead to one: any but one that
   * goes back, as this page led to a code page before (`leads`), or, on a verification page,
   * the one that sends its form on, which holds the fields its recipes fill and the button
   * they press (`sends`).
   */
  codes: v.optional(
    v.strictObject({
      leads: v.optional(v.literal(true)),
      sends: v.optional(v.pipe(v.array(loginTargetSchema), v.minLength(1), v.maxLength(20))),
    }),
  ),
  /**
   * Pateat may choose a mailed one-time password here, during or after the login: the document
   * says when it shows what to choose from (`choiceCodeSchema`).
   */
  choices: v.optional(v.literal(true)),
  /**
   * A login ran in this tab, so the document says what each page it shows says of money
   * (`pageMoneySchema`, ADR 0035 amendment of 2026-12-30).
   */
  pageMoney: v.optional(v.literal(true)),
  /**
   * It also says how the page was reached (`pageReachSchema`, amendment of 2026-12-31): after
   * such a login, or, since 2027-01-01, where an item of the vault matches the page.
   */
  pageReach: v.optional(v.literal(true)),
});
/**
 * What the page a top document shows on `path` says of money: whether it shows or asks for an
 * amount, and digests of what in its title, headings and buttons names a transfer, an order or
 * the like (ADR 0035 amendment of 2026-12-30). `pressed` once something was pressed on it,
 * `back` when the browser shows the document again. No text or amount is sent.
 */
export const pageMoneySchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.page-money"),
  path,
  signs: moneySignsSchema,
  pressed: v.optional(v.literal(true)),
  back: v.optional(v.literal(true)),
});
/**
 * How the page a top document shows on `path` was reached (ADR 0035 amendment of 2026-12-31): how
 * the browser came to show the document, that it shows another path in place, or what kind of
 * thing was pressed on it. No text, link or address is sent.
 */
const reachMessage = { version: v.literal(1), type: v.literal("login.document.page-reach"), path };
export const pageReachSchema = v.union([
  v.strictObject({
    ...reachMessage,
    shown: v.picklist(["navigate", "reload", "back"]),
    /** The worker asked this document for it before, as on a page that an item matches. */
    followed: v.optional(v.literal(true)),
  }),
  v.strictObject({ ...reachMessage, moved: v.picklist(["on", "back"]) }),
  v.strictObject({ ...reachMessage, press: v.picklist([...pressKinds, "form"]) }),
]);
/**
 * The top document shows, on `path`, a page that asks only for the birth date (ADR 0035
 * amendment of 2026-12-31): `empty`, to confirm it, so that Pateat may fill it; `refused`, with
 * an error; or `asked`, in any other way, as with the values back in its inputs. No text or
 * field of it is sent. The answer is false when a page that is `empty` was not filled for a
 * reason that may pass.
 */
export const birthDateShownSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.birth-date"),
  token: id,
  path,
  shows: v.picklist(["empty", "asked", "refused"]),
});
export const reconnectSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.reconnect"),
  /**
   * The document announces as a new page, so its login starts now, and a sign-in form it
   * shows may be offered for generation once more, also one shown after its window to be
   * sent closed. After the person chose the site's default account for this tab in the
   * popup (ADR 0021, amended 2026-11-04), and where the background needs the page matched
   * anew (`announceAgain`).
   */
  fresh: v.optional(v.literal(true)),
  /**
   * With `fresh`: the login of this document ended back at its start and starts again (ADR
   * 0029 amendment of 2026-12-28), so the form it submitted here no longer keeps the page
   * from being read as one before a sign-in.
   */
  startOver: v.optional(v.literal(true)),
  /**
   * The document answers only once it asks for no start any more, nor is about to ask again:
   * the worker's wait for a login on the page then belongs to one, or ends (ADR 0049 amendment
   * of 2026-12-25).
   */
  settle: v.optional(v.literal(true)),
});
/**
 * Asks a frame, by its frame ID alone, whether a document still shows there, answered from
 * the start of every document (`login-start`), also one whose login content script has not
 * run yet: the frame of a login that no answer comes from went away with its page (ADR
 * 0086).
 */
export const framePresentSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.frame.present"),
});
export const authorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.operation.authorize"),
  token: id,
  attemptId: id,
  operationId: id,
});
/**
 * Tells the background, just before the first key press of a fill on a page's software
 * keyboard, that keys are pressed from now on (ADR 0067). The background answers `true`
 * while the operation is still the attempt's own and still authorized, and only then is a
 * key pressed; only then may a document that replaces the page count as the page's own
 * submission of the fill.
 */
export const keypadPressSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.keypad.press"),
  token: id,
  attemptId: id,
  operationId: id,
});
/**
 * Asks whether a step's form may submit to `destination`, an HTTP(S) URL off the document's
 * origin (ADR 0051). The background answers with {@link destinationAnswerSchema}.
 */
export const destinationCheckSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.destination.check"),
  token: id,
  attemptId: id,
  operationId: id,
  destination: v.pipe(v.string(), v.maxLength(8192)),
});

/**
 * Asks for the characters of a fill field's secret at the positions the page names now
 * (ADR 0091), once per field and operation. The background answers with
 * `charactersAnswerSchema` only while the operation is the attempt's own, still
 * authorized and holds that field, and only within the bounds of `chosenCharacters`; the
 * whole value never reaches the page.
 */
export const charactersRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.characters"),
  token: id,
  attemptId: id,
  operationId: id,
  slot: id,
  positions: characterPositionsSchema,
});

/**
 * Authorizes a pending popup detail fill and its destinations, never a login step: right before
 * it types (`type`), and right before it presses the page's button (`press`), when the background
 * keeps the chosen link too.
 */
export const detailAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.detail.authorize"),
  token: id,
  fillId: id,
  stage: v.picklist(["type", "press"]),
  destinations: v.pipe(v.array(v.pipe(v.string(), v.maxLength(8192))), v.maxLength(32)),
});
/**
 * Asks, right before the birth date is typed (`type`) and again right before the page's one
 * button is pressed (`press`), whether `login.birth-date.fill` may still do so, and may send its
 * form to `destinations`, the ones off the document's origin (ADR 0035 amendment of 2026-12-31).
 */
export const birthDateAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.birth-date.authorize"),
  token: id,
  fillId: id,
  stage: v.picklist(["type", "press"]),
  destinations: v.pipe(v.array(v.pipe(v.string(), v.maxLength(8192))), v.maxLength(32)),
});
/**
 * Asks, right before the one button of a page that only confirms the person is pressed, whether
 * `login.identity.press` may still do so and may send its form to `destinations`, the ones off
 * the document's origin (ADR 0035 amendment of 2026-12-31).
 */
export const identityAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.identity.authorize"),
  token: id,
  pressId: id,
  destinations: v.pipe(v.array(v.pipe(v.string(), v.maxLength(8192))), v.maxLength(32)),
});
/** The page shows an error in place after its button was pressed: it refused the value. */
export const identityRefusedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.identity.refused"),
  token: id,
  pressId: id,
});
/**
 * The top document shows, on `path`, a page that only confirms who the person is by their passkey
 * once its one button is pressed, and asks whether it may press it (ADR 0035 amendment of
 * 2026-12-31 on passkey pages). `signs` are what the page says of money (`moneySigns`). No text
 * of it is sent. The answer is true when it may, once, and false when a reason that may pass
 * keeps it from that.
 */
export const passkeyPageSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.document.passkey-page"),
  token: id,
  path,
  signs: moneySignsSchema,
});
