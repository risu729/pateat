# ADR 0010: Inference field hints and local fill checks

Status: accepted by the owner on 2026-10-10. The hint contract, the shape
derivation and the local value check are implemented in `packages/contracts`.
The executor runs both checks. Automatic generation sends the username's shape
when every matching item agrees
([ADR 0016](0016-recipe-generation-trigger.md#username-shape)). Amended on
2026-10-11 by [ADR 0027](0027-per-account-login-routes.md) (implemented):
generation offers custom fields by `fieldName`, with `fieldPosition` (position
and count) for a name several of the item's custom fields share, and Text shapes
when every matching item agrees; Hidden fields are offered as a `hidden` slot
kind, which never carries a shape. Amended on 2026-10-23 by
[ADR 0067](0067-software-keyboard-entry.md): an empty read-only field beside the
page's software keyboard is described as a fill candidate with the keypad's
locator, and its value must have exactly one key per character before anything
is typed. Amended on 2026-10-23 by the owner's rule that every model call gets
the same information unless there is a sound reason: the judge request carries
the login item's slots with these hints too
([ADR 0061](0061-personal-details-during-a-login.md#the-judge-gets-the-accounts-slots)).

Amended on 2026-11-07 with fixed fill-rejection diagnostics (implementation
detail; see below). Amended the same day for cleared filled inputs and for the
owner's 03:45 UTC separator-insertion decision, implemented below. Amended on
2026-11-08 for rewrites of the same length (owner's decision, below). Amended on
2026-12-09 for a form the page sets up once it has loaded (an agent's fix of
[issue 1962](https://github.com/risu729/pateat/issues/1962), below). Amended on
2026-12-24 for a password the page encodes as its field is left (owner's
decision, implemented below). Amended on 2026-12-30 for a button that is enabled
only while the filled input has focus (an agent's fix of
[issue 2554](https://github.com/risu729/pateat/issues/2554), below). Amended on
2027-01-02 for an input the page focused itself (an agent's fix of
[issue 2709](https://github.com/risu729/pateat/issues/2709), below).

Date: 2026-10-10

## Context

[ADR 0003](0003-service-and-ai.md) keeps vault values out of inference. With
slot meanings alone, a model cannot tell apart pages whose fields differ mainly
by length, such as an unlabeled bank login asking for a 3-digit branch number
and a 7-digit account number. Bitwarden custom fields carry user-chosen names,
and Text fields are shown in clear in the Bitwarden UI, unlike Hidden fields.
Some sites also reject a value only through script after it is entered.

## Decision

A semantic slot may carry two optional hints:

- `fieldName`: the user's name for a vault field that the item policy allows for
  filling, of any field type including Hidden. Names follow the observed-text
  bounds (1-120 characters, no control, format or line separator characters).
  Users are assumed not to store credentials in field names; this is not
  enforced.
- `valueShape`: the UTF-16 length, the character classes present (ASCII digit,
  ASCII letter, ASCII symbol, fullwidth ASCII variant, whitespace, other) in a
  fixed canonical order, and whether the value is a valid email address. It
  never carries characters, their positions or their order. `valueShapeOf`
  accepts only `{ source: "username" | "text", value }`: the login username or a
  Bitwarden Text custom field, with a Linked field resolved to its source first.
  Hidden fields, passwords and TOTP never get a shape, and the contract rejects
  a shape on secret and one-time-code slots as a second guard.

Example slot as sent:

```json
{
  "id": "branch-number",
  "kind": "identifier",
  "description": "bank branch number",
  "fieldName": "支店番号",
  "valueShape": { "length": 3, "classes": ["ascii-digit"], "email": false }
}
```

Observations also carry `maxLength`, `minLength` and `inputMode` that the
extractor reads from DOM attributes; the model never derives them. The extractor
omits a length outside 1-1024 and omits both when `minlength` exceeds
`maxlength`. `pattern` is excluded because evaluating a page-supplied expression
locally could hang the caller.

Two local checks gate a fill; neither sends anything to inference:

1. Before filling, `checkPlanValues` compares each mapped value with the
   observed element: present and non-empty, within `maxLength`/`minLength`
   (ignored on `number` inputs, as browsers do), and a valid email or number for
   those input types. A mismatch stops the attempt as a `value-mismatch`
   abstention.
2. After filling and before the click, the executor waits briefly for the page's
   own handlers and stops without clicking when a filled element fails
   `checkValidity()`, has `aria-invalid="true"`, or a new `role="alert"` or live
   region message appears. Error text can echo the value, so it stays local and
   is never sent for repair. No page script is analyzed.

Implementation choices in the executor, made on 2026-10-11 without a new owner
decision:

- Check 1 reads the real input's `type`, `maxlength` and `minlength` when the
  fill step runs, so it also covers recipes not generated from an observation. A
  mismatch fills nothing and ends the attempt as `value-mismatch` without a
  retry, since the same values would fail again.
- Check 2 runs after a fill that prepares a click, waiting 500 ms from the last
  field (since 2026-10-13 each field is focused, typed and blurred in turn; see
  [background execution](../architecture.md#background-execution)). It reads
  `validity.valid`, which fires no `invalid` event for the page to react to.
  `aria-invalid="true"` counts only when the fill turned it on, and a custom
  validity message only when it is new, so a mark left by an earlier failed
  sign-in that no script clears does not stop the fill. When a filled input was
  replaced or removed, for example by a page that signs in by itself, nothing is
  clicked and the attempt observes the page as after any uncertain fill.
- `role="alert"` and `aria-live="assertive"` regions count anywhere on the page.
  `role="status"` and `aria-live="polite"` regions count only inside the filled
  form or when a filled input names them in `aria-describedby` or
  `aria-errormessage`, since pages also use them for timers and search
  suggestions. A region that contains a filled input, and `log`, `marquee` and
  `timer` regions, are not read. A message counts as new only when its text
  differs from every message shown before the fill.
- A rejection ends the attempt as `fill-rejected` without a retry or the click.
  A fill that submits through its own input event gets only check 1.

## Consequences

Visible identifier values are no longer fully opaque to the provider: their
length and character classes are disclosed for every inference request that
includes them. A 4-digit identifier reveals its length, which is accepted
because Text fields are already treated as non-secret. Secrets disclose nothing
beyond their slot kind and, when allowed, their field name.

The checks catch swapped mappings and values the page rejects, but cannot detect
a wrong mapping between two inputs with identical constraints and no page
reaction.

## Alternatives

- Values never leave, with no shape: safest, but loses the main signal on
  unlabeled numeric pages. The local check alone can stop a wrong fill but
  cannot help choose.
- Shapes for every field, including Hidden and passwords: rejected; length
  narrows a secret, and Hidden marks the user's intent to conceal.
- Sending page `pattern` and evaluating it locally: rejected for the hang risk
  above.
- Analyzing page scripts for validation rules: rejected as heavy and brittle;
  the post-fill observation covers script validation generically.

## Amendment 2026-11-07: fixed causes for a rejected fill

The diagnostics work in
[issue 1326](https://github.com/risu729/pateat/issues/1326) exposes which
existing check rejected the fill. This is an implementation choice within the
requested logging scope, not a new rule for accepting page rewrites. A typed
refusal reports `typed-refused`; constraint validation reports `input-` followed
by its fixed flag name (`value-missing`, `pattern-mismatch`, `type-mismatch`,
`too-long`, `too-short`, `range-underflow`, `range-overflow`, `step-mismatch`,
`bad-input`, or `custom-error`). New ARIA marks, alert text and relevant status
text report `aria-invalid`, `alert-shown` and `status-shown`. Enter's form check
reports `form-invalid`, and its attempt ends `structural-mismatch`. The first
rejecting input/check wins; existing feedback baselines and unchanged custom
validity messages are treated as before.

For a field-specific rejection, `fieldIndex` is its zero-based position in the
recipe fill step, including position zero for any digit of a split code. It is a
bounded count, not a DOM identifier, slot name or label. The execution result,
attempt report, local log and existing service problem-line allowlist carry it.
Outcome and timing records carry the fixed cause only; their schema and database
need no additional column. A keypad that already received a key retains its
existing `keypad-pressed` cause so the person is still told to reload before
another attempt; a field-specific rejection there keeps its `fieldIndex`.

The page's text, messages, labels and values stay in the content script. The
checks still stop the same fills, add no waits, and do not claim to verify any
real site's behavior. The inserted-separator exception came later, in the
amendment below.

## Amendment 2026-11-07: a cleared filled input changes the form

The structural fix proposed in
[issue 1326](https://github.com/risu729/pateat/issues/1326) assumes that a
filled input the page emptied while it is still writable means the form needs
repair, as the existing pre-click check already treats it. This is a general
form rule; it does not claim that the issue's example site clears fields.

After a preparing fill's existing form-replacement check and before its
rejection checks, any filled input of the step that the page emptied while it is
still writable ends the step as `structural-mismatch` with `form-changed`,
whatever rejection the step's other inputs show. This permits the existing
repair path rather than permanently rejecting the value because the emptied
input is required, newly ARIA-invalid, or has new required-field feedback.
Hidden, disabled and read-only inputs do not trigger this rule. Code submission
watches keep their own rejection checks and submission priority. No wait is
added.

## Amendment 2026-11-07: values formatted with inserted separators

The owner accepted the rule in
[issue 1326, part 4](https://github.com/risu729/pateat/issues/1326#issuecomment-6701829301)
on 2026-11-07 at 03:45 UTC: "spaces and hyphens only". A held value changed only
by inserting ASCII spaces (U+0020) and hyphen-minus (U+002D) is kept when
removing only those insertions leaves exactly the typed value. Every original
character, including an original space or hyphen, must remain in order. The held
value, including the insertions, must fit `maxlength`. Other inserted
characters, including `/`, `.` and `(`, get no exception.

An agent's implementation choices (2026-11-07, after review): an insertion must
sit between two typed characters, because a separator before the first or after
the last groups nothing and a leading hyphen can change the value; and a number
input takes no insertion, since a hyphen there only changes the number (`1e5` to
`1e-5`). The rule covers every typed field, password and code fields included,
as the owner's rule names no field kind; a one-character value, such as a digit
of a split code, has nothing between to take an insertion. Characters are
compared as whole code points, so no insertion can split a surrogate pair.

This applies to the settled check after the last character, including a
cancelled key the page wrote itself, and again after `change` and blur. Match
raw characters before any width folding so an inserted fullwidth space or hyphen
cannot become an allowed ASCII insertion. No site-specific rule or wait is
added.

The existing 2026-10-18 02:07 UTC owner decision keeps width-only rewrites: fold
only U+3000 and U+FF01 through U+FFEF as Unicode NFKC does, then compose, so
`１－２－３` matches `1-2-3` and `ｶﾞ` matches `ガ`. This is an independent
equality check; combining width changes with inserted separators is outside the
new exact-insertion exception. It also requires the held value to fit
`maxlength`.

Same-length rewrites keep their own rule, which the amendment of 2026-11-08
below defines. The new exception does not make deletions, reordering or other
punctuation acceptable when they change the value's length. A field emptied on
`change`/blur still reaches the separate form-change checks above.

Consumer audit: `inputValueMismatch` and the per-character `between` checks
compare the planned value with the input's declared type and lengths, not with
the held value. The checks before a click read whether filled controls are empty
or writable and the page's native validity and feedback.
`formAccounts`/`showsOtherAccount` read rendered identifiers and hidden,
read-only or disabled account inputs, never the writable input's typed value.
Sign-in state reads sign-in controls and compares the username with rendered
header/navigation text, not the filled field. Their account-identity rules
remain unchanged; separator insertion is local to typing.
`siteValueChoice`/`sameAccountValue` compare only page-owned values recorded
before Pateat starts acting; recording stops before it types. Code-submission
checks read emptiness, not equality with a typed value.

## Amendment 2026-11-08: same-length rewrites only change case, width or mask

The owner chose option A on
[issue 1368](https://github.com/risu729/pateat/issues/1368) on 2026-11-08 at
06:57 UTC: a held value of the typed value's code-point length is kept only when
the character at each position differs from the typed one only in case or
between full-width and half-width, or was replaced by a mask symbol. Any other
substitution or reordering, such as `1234` into `1235` or `1243`, refuses the
value. Until then any same-length value was kept when no key was cancelled.

An agent's implementation choices (2026-11-08): each held character is
width-folded as above and then compared with the folded typed character in lower
case, so a page may change both, as `a` into `Ａ`; letters that only share an
upper-case form, as `ı` and `i`, stay different. The mask symbols are `*`, `＊`,
`∗`, `•`, `●`, `○`, `◦`, `·`, `∙`, `・` and `･`; a typed character may become
any of them, and a value may be masked only in part, as `••34`. After a
cancelled key, the check after typing still keeps only the width and separator
exceptions, since the page wrote the character itself; the check after `change`
and blur applies this rule as for any rewrite. A rewrite neither fold covers,
such as hiragana into katakana or `-` into `ー`, is now refused. The check runs
after the last character and again after `change` and blur, together with the
`maxlength` limit and the separator exception above. No site-specific rule or
wait is added. The amendment of 2026-12-24 below makes one exception for a
login's password inputs.

## Amendment 2026-12-09: a form set up once the page loaded

[Issue 1962](https://github.com/risu729/pateat/issues/1962): on 2026-12-09 at
13:08 UTC in the owner's Chrome, a bank's identifier page (a Temenos Connect
sign-in) got its username from a preparing fill before the document had loaded.
The page's own script checks `document.readyState` every 100 ms and, once it is
`complete`, writes the value of its remember-me cookie into the field: empty
without the cookie. The fill's check after its handlers ran found the filled
input empty and still writable and ended the step `structural-mismatch` with
`form-changed`, as the amendment of 2026-11-07 says. Because Pateat had typed
into the page, the failure reported a possible change, so the attempt reconciled
for 150 seconds, settled as unknown and was watched for 10 minutes, during which
the site's other tabs were refused `origin-busy`
([ADR 0022](0022-login-attempts-per-tab-and-origin.md)). The recipe was right,
so a repair could not help.

Decision (an agent's, applying the existing retry rule): the fill's baseline
records whether the document was still loading when the fill began. When the
check finds a filled input emptied and still writable, and the document was
loading then and has loaded since, the step still ends `structural-mismatch`
with `form-changed`, but reports no change on the page (`mutation: "none"`),
unless a key of the page's software keyboard was pressed
([ADR 0067](0067-software-keyboard-entry.md)) or the fill is a sign-in fill the
person may have pressed Enter in, whose retry would type nothing
([ADR 0035](0035-page-kinds-per-site.md)). A preparing fill presses no button
and no Enter, and stayed in one document and path; its key, `input`, `change`
and blur events could reach the page's handlers, but a page that empties its
fields as it finishes loading is taken as setting its form up, not as answering
a submission. The attempt becomes `retryable` and fills the step again at once,
within its retry budget (owner decision, 2026-10-12), now that the page has set
its form up. The retry begins in a loaded document, so a page that empties the
field again is handled as before and reconciles; a budget already spent ends
`retry-limit`, which holds no other tab. An input the page emptied in a document
that had already loaded when the fill began is handled as before.

The rule names no site ([ADR 0033](0033-no-site-specific-features.md)) and adds
no wait: `load` is a signal the fill reads, not one it waits for. A page whose
script runs its reset after the fill's check has passed, as one that sets its
form up more than half a second after the values went in, is still caught only
by the check before the click, which reconciles as before.

## Amendment 2026-12-24: a password the page encodes as its field is left

[Issue 1325](https://github.com/risu729/pateat/issues/1325): a bank's sign-in
page replaces each character of its security number and password, both in
password inputs, by another one when focus leaves the field, from a table that
differs on each load, and the bank's server turns them back. A person's typing
is replaced in the same way. Since the amendment of 2026-11-08
([PR 1420](https://github.com/risu729/pateat/pull/1420)) the fill refused both
fields as `typed-refused`.

On 2026-12-24 at 14:37 UTC the owner was asked, for that site, "May a password
be sent that the page replaces with other characters when its field is left?"
and chose "Allow it only in password fields" (translated from Japanese), over
leaving the sign-in to the person and over keeping every rewrite of the same
length again.

The rule: a held value of the typed value's code-point length is kept, whatever
its characters, only when all of these hold.

- A login's fill types a whole password or a Bitwarden Hidden field's value into
  an input that is of type `password` when the typing begins and when it is
  checked.
- The page cancelled no key of the value.
- The input held exactly the typed value at its first `blur` after its last
  character went in, whether the page moved focus on or Pateat did.
- The held value fits `maxlength`.

Still refused: every other substitution in a username, a one-time code, one
digit of a split code, a secret's chosen characters
([ADR 0091](0091-chosen-characters-of-a-secret.md)), a personal detail, a card's
value, a text input, a value entered on a page's software keyboard
([ADR 0067](0067-software-keyboard-entry.md)) and a confirmation page's fill
([ADR 0035](0035-page-kinds-per-site.md)); and in a login's password input a
rewrite on `input`, `keyup` or `change` before the input is left, one of another
length, and one after a cancelled key. The case, width, mask and separator
exceptions above are unchanged.

The remaining risk, which the owner accepted: once a password input was left,
Pateat cannot tell an encoding from a page's error. A page that corrupts the
value then, such as `1234` into `1235`, has it submitted, as it would a person's
typing. A site may lock an account after several wrong passwords. How a rejected
password keeps other tabs of the site from signing in is unchanged
([ADR 0022](0022-login-attempts-per-tab-and-origin.md)).

An agent's implementation choices (2026-12-24):

- The caller asks for the rule (`mayEncodeOnLeave` of `typeValue`), so no other
  fill gets it by default. A sign-in fill on page load, which submits nothing,
  asks for it too.
- The value is read in a capture listener on the window, before the page's own
  `blur` and `focusout` handlers, for Chrome's events and for those Pateat sends
  while the page does not have focus. The input's shadow root is listened to as
  well: a move of focus within it never reaches the window, and an event from a
  closed root names only its host there. A page that rewrites the value in a
  window capture listener of its own, or, for a closed root, in a capture
  listener outside it, runs first and is refused. A `blur` event a page's script
  sends to an input that keeps focus does not count. The listeners are removed
  however the typing ends.
- The page may leave the input in its last `keyup`, so the check before `change`
  and the one after `blur` both take an encoded value. One that changed again
  between them, as when the page encodes it once more on `change`, is refused,
  even when it changed back to the typed value. An emptied field is left to the
  form-change checks as before.
- A page that left the input itself while it held the typed value and replaces
  it only later, in a timer or on the `change` that Pateat sends, is taken: the
  input was left first.
- A field that already holds the typed value is otherwise left untouched (owner
  decision, 2026-10-18). With this rule it gets focus and, after the page's
  pause, blur, with no key, `input` or `change`, so that a value the browser
  restored is encoded. When focus made the page clear or change the value, or
  leaving the field made it empty it, the value is typed as usual.

Consumer audit: after the typing nothing compares a filled input's value with
the planned one. The fill's and the click's form checks read emptiness and the
page's own validity, so an encoded value that breaks the page's own `pattern` is
still rejected. A step filled again finds an encoded value unlike the planned
one, clears it and types again. A sign-in fill keeps any password already in its
input. A destination change puts back the value from before the fill, and
`fillWrote` reads events, not values. A refusal is still logged as
`typed-refused` alone, and an encoded value that is kept is not logged. The rule
names no site ([ADR 0033](0033-no-site-specific-features.md)). A field that
already holds its value gets the page's existing pause twice, as the typing's
own checks do.

## Amendment 2026-12-30: a button enabled only while the input has focus

[Issue 2554](https://github.com/risu729/pateat/issues/2554): after a fill of
Apple Account's sign-in page, its "Continue" button stayed disabled and the
login ended with the button never pressed. The page's script waits 50 ms after a
change of the account input and then acts only if the input still has focus. The
fill leaves the input about 25 ms after its last character. Measured on that
page with a synthetic address: without a blur the button was enabled; with one 0
or 30 ms after the last character it was still disabled 9 s later, also when the
input only got focus again; with one after 100, 300 or 700 ms it was enabled.
Typing again with the focus kept enabled it.

The rule, for every site
([ADR 0033](0033-no-site-specific-features.md)): when the wait for a click step
finds its one button shown but disabled (`:disabled`, or `aria-disabled` on a
control that is no native button) after a fill in the same document, the content
script focuses the last input that fill typed into, deletes its last character
and types it again with the events of any typed character, and keeps the focus
there. A native button with `aria-disabled` alone counts as clickable, as
before, and gets no typing. The wait goes on as before and ends at the page's
change that enables the button
([ADR 0082](0082-waits-on-signals.md)). After 1.5 s
with the button still disabled, the input is left with a `change`, unless the
page shows a sign of a submission by then, and a blur, and the wait runs on to
its own bound of 10 s.

It happens once per fill, and only while the input holds exactly the value the
fill gave it and no other element has focus. Another input that has focus is one
the person may use. So is that input itself, unless the page alone can have
focused it ([amendment of
2027-01-02](#amendment-2027-01-02-an-input-the-page-focused-itself)). It never
happens for a secret, a one-time code, whole or split, an identifier as long as
its input's `maxlength` or split over several inputs, a personal detail, a value
pressed on a page's keypad, a value the page rewrote, a sign-in fill on page
load, a confirmation page's fill or a
press of Enter ([ADR 0064](0064-enter-in-a-form-without-a-button.md)). Nor does
it happen while the page shows a sign, since the typing began, that it submits
the value by itself: those the watch of a code reads without its button
([ADR 0027](0027-per-account-login-routes.md)), which are a submit event
of the form, a navigation, and a busy form or a new busy indicator in it.

The typing stops when, after one of its pauses, the login was cancelled, the
path or the input's form changed, the input is gone or no longer writable, the
page shows such a sign, or the person pressed a key or the pointer. When the
last character is deleted by then, it is put back, with one `input` event, only
if the input is still in its form on the same path, holds the rest of the value
alone and the page shows no sign of a submission. An input the page emptied or
took to another path gets nothing. After 1.5 s the input is left only if it
still holds the typed value and the person did nothing meanwhile.

These choices are the agent's, not confirmed by the owner:

- The fill still leaves each input as before, instead of keeping the focus in
  the last one until its button is enabled. The fill does not know the next
  step's button, its own check after 500 ms reads errors a page shows only once
  an input is left, and a password the page encodes then (amendment of
  2026-12-24) must be encoded before that check. Pages whose button is enabled
  by then, on input or on blur, see no difference.
- Secrets and values that fill their `maxlength` are left out. A page that
  submits by itself once its value is complete, and keeps its button disabled
  meanwhile, looks the same as one that waits for the focus, and would be sent
  the password twice. The cost is that a password page with a handler such as
  Apple's stays unfixed. An identifier may still be sent twice by a page that
  submits it with a script alone and shows nothing but the disabled button.
- The last character is deleted first. An `input` event without a changed value
  is ignored by a framework that tracks the value, such as React. A page that
  empties the input on focus, or keeps the deletion or the character out, gets
  the whole value put back with one `input` event, after the page's pause.
- The 1.5 s bound. A page that asks its server about the value once the input is
  left, and is still waiting for the answer when the click's wait begins, may
  drop that check at the retyped character and start one only at the next
  `change` or blur. With the focus kept for the whole wait its button would
  never be enabled; now it is enabled up to 1.5 s later than before. The bound
  is longer than the second by which Chrome delays the timers of a hidden page.
- The second `change`. Without it a page that checks at `change` alone would
  keep its button disabled, where it was enabled before this amendment. The cost
  is that a page that sends the identifier at `change`, and shows nothing of it
  but the disabled button, gets it twice.
- The identifier is kept in the content script from just before it is typed
  until the click's wait ends, the next fill or click begins, or the login ends,
  is cancelled or is left to the person. A fill that fails keeps nothing, and a
  secret is never kept.

Checked with synthetic pages in Chromium; not yet on Apple's page with this
change.

## Amendment 2027-01-02: an input the page focused itself

[Issue 2709](https://github.com/risu729/pateat/issues/2709): Apple Account's
sign-in showed "Failed to verify your identity. Try again." after the fill, its
"Continue" button stayed disabled, and the login ended `retry-limit`. The page
shows that error when its own passkey request, which it makes as its account
input takes focus, gets an answer it cannot use, whatever was typed. With each
new error it focuses the account input, and the button is disabled while the
error shows. Typing in the focused input takes the error away. The rule of
2026-12-30 typed nothing there, because it took an input with focus for one the
person uses. What answered the passkey request in the owner's Chrome is not
known; Pateat's bridge does not run in frames.

Now the last character is also typed again in an input that has focus, if the
document got no trusted `keydown`, `keyup`, `beforeinput`, `input` or
`pointerdown` since the fill began to type in it: without one the page moved the
focus there. An input that had focus and already held the value before the fill
is left alone, because the fill does not touch it, even where the page gave it
that focus, as after an earlier login in the same document. In an unfocused
window, where Chrome sends the page no `focus` for its own move, the input is
left and focused again first. In a focused one it is not, because Apple's page
may ask for a passkey at each `focus`. All other conditions stay, and it still
happens once per fill, so a page that shows such an error after that, for the
first time or again, and before the button is pressed keeps the button disabled.

These choices are the agent's, not confirmed by the owner. A person who takes
the input without any of these events, as with some assistive technology, has
its last character typed again once, and loses the focus 1.5 s later if the
button is still disabled.

Checked on Apple's page in Chromium with a synthetic address and a passkey
request answered with nothing, without pressing "Continue": with the input
focused by the page in a focused window, the button stayed disabled before this
change and was enabled in under 0.1 s after it, also when each of the page's
later passkey requests was answered so too.
