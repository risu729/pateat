# ADR 0029: Local sign-in state after an effect step, with the judge as a fallback

Status: accepted by the owner on 2026-10-12 (04:54 UTC). Delivery 1 (the local
check, logged only, as `login.state`) is implemented. The owner started delivery
2 (acting on it) on 2026-10-12 at 06:58 UTC; its outcome table is implemented
(completing on evidence first, the other rows on 2026-10-12 after 14:22 UTC),
and so are the header and navigation text for the judge, the list of learned
markers, and sendable pages with a token-like path or a field no locator names
(owner, 19:23 UTC). Amended on 2026-10-16 by
[ADR 0039](0039-redacted-token-path-segments.md) (owner, 14:10 UTC,
implemented): the `[id]` path rule below applies to every observed page, and a
handler may be learned on a path with `[id]`; see "Pages that could not be
sent". Amended on 2026-10-12 (13:08 UTC, owner's choice) by
[ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge): the
pages of a login watched after `challenge` or an unknown result; see the end of
the implementation notes. Amended on 2026-10-12 by the owner's choice at 20:23
UTC ("fill only"): a click that would run while S4 shows is left to the person,
after Q-move's login page showed a CAPTCHA before its submission; see S4 below.
Amended on 2026-10-12 by the owner's choice at 21:18 UTC ("AI judgement",
[ADR 0022](0022-login-attempts-per-tab-and-origin.md)): E2 is also read on a
page of another origin of the same site that a `password` login's tab moves to
right after the submission; see the end of the implementation notes. Amended
again on 2026-10-13 by the owner's choice at 01:59 UTC ("only after a code was
submitted", ADR 0022): the same applies to a move to another site within 30
seconds of a TOTP code, and, by the owner's choice at 03:13 UTC ("same
treatment"), of a passkey Pateat answered after the password. Amended on
2026-10-13 by the owner's choice at 05:17 UTC ("tell them apart by the link's
destination"): a marker may name a link by its path; see "Markers that name a
link by its path" below. Amended on 2026-10-12 by the owner's choice at 22:03
UTC ("leave out with care"): a disabled field that does not look like a sign-in
field is left out of a judged page, and such a page completes only on
`signed-in`, after Q-move's signed-in page was never judged; see "Disabled
fields" in the implementation notes. Amended on 2026-10-12 by the owner's choice
at 22:03 UTC ("when it shows an error"): a sign-in form that comes back as the
first new document after the submission is rejected when it marks a failure next
to it; see "Signs of a failure" below. Amends
[ADR 0018](0018-recipe-generation-route.md) (how success is decided after a
generated recipe's submission) and [ADR 0027](0027-per-account-login-routes.md)
(when a page is judged). Amended on 2026-10-13 by
[ADR 0036](0036-passkey-after-the-identifier.md): for a login that stops before
its item's missing password, E2 is no sign-in, also while watched and on a move,
and an undecided answer ends it `challenge`, watched (implemented). Amended on
2026-10-13 by [ADR 0021](0021-account-choice-outside-settings.md) (D, after the
owner's github.com report): the decision is unchanged, but such a form shown
again with its password input and no other sign (no S3, S4, S5 or E sign) stops
being watched once it is confirmed unknown; the tab asks for an account at once
(implemented).

Amended on 2026-10-14 (07:24 UTC, owner's decision in
[issue #546](https://github.com/risu729/pateat/issues/546)): an undecided page
still ends the login, but only a confirmed completion counts as success
(implemented); see the amendment below. This also amends ADR 0013, ADR 0021, ADR
0038 and ADR 0007.

Amended on 2026-11-07 after
[issue #1379](https://github.com/risu729/pateat/issues/1379) (the owner asked
for the login to go on after the person's CAPTCHA): a CAPTCHA the page shows
once a step ran holds the result for the person instead of settling it; see
[the amendment below](#amendment-a-captcha-after-the-step-2026-11-07).

Amended on 2026-10-18 (08:05 UTC, owner's decision): the signed-in page of a
login its marker completed is sent as a sample, once in 30 days per recipe and
branch; see [the amendment below](#amendment-signed-in-page-samples-2026-10-18)
(implemented, local tests only). This also amends
[ADR 0012](0012-inference-request-log.md) and
[ADR 0016](0016-recipe-generation-trigger.md).
Amended on 2026-10-23 by [ADR 0067](0067-software-keyboard-entry.md): a
read-only input the step typed on the page's software keyboard is a sign-in
input for F1 and F2, as is one the re-shown form holds beside a keypad, and an
empty read-only password input beside a keypad counts for S2. Amended again on
2026-11-17 by
[ADR 0067](0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value)
(an agent's choice, not confirmed by the owner): a judged page's description
leaves out a read-only field that holds a value, so it no longer keeps the page
from the judge as `unfillable-field`; only whether it is empty is read. A
signed-in page whose only field it is reads as complete, and a login form whose
only field it is is refused `no-candidates`. A read-only field marked
`current-password`, `new-password` or `one-time-code`, or beside its own
software keyboard, still counts as `unfillable-field`. Amended on 2026-11-21 by
the owner (implemented): in a new document after the login's own step, a sign-in
field or a marker's `absent` element that is only hidden does not count; see
[A sign-in form kept hidden after the submit](#amendment-a-sign-in-form-kept-hidden-after-the-submit-2026-11-21).

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (layouts accepted by
the owner on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests
only): a recipe holds up to three layouts, and E1 counts a signed-in marker of
any layout of the login's recipe, read as the login's own markers are; a page
where another layout's markers cannot be read gives no sign-in state.

Amended on 2026-10-23 by [ADR 0065](0065-optional-pages-after-a-sign-in.md)
(owner, 12:27 UTC): the judge may answer `optional` for a page after the sign-in
that the person may put off; once the password or a second factor was sent, with
no sign and no evidence, it completes the login as signed in, confirmed, and
learns no marker, otherwise it ends `challenge` (implemented, local tests only).

Amended on 2026-10-24 (agent change, not yet confirmed by the owner): the judge
is told which candidates are the recipe's own elements, a `signed-in` answer
whose marker only cannot be stored stays `signed-in`, and a page that still
shows the login's elements fails closed and keeps `challenge`; see
[the amendment below](#amendment-a-marker-that-is-one-of-the-recipes-own-elements-2026-10-24).

Amended on 2026-10-24 (owner, 22:45 UTC, option A of a decision card): the
`passkey` route reads the sign-in state as the `password` route does; see
[the amendment below](#amendment-the-passkey-route-reads-the-sign-in-state-2026-10-24).
This also amends [ADR 0027](0027-per-account-login-routes.md).

Amended on 2026-11-03 (owner, 11:15 UTC, option "read at once, and correct it if
wrong" of a decision card): a `signed-in` reading completes the login as soon as
the loaded document shows it, without the 3-second budget or a second reading a
second later, and the sign-in form showing again in that document within 30
seconds corrects the result to a failure; see
[the amendment below](#amendment-read-the-result-at-once-and-correct-it-2026-11-03).
This replaces "a confirmed result never changes" and also amends
[ADR 0027](0027-per-account-login-routes.md),
[ADR 0062](0062-log-in-again-after-a-logout.md) and
[ADR 0082](0082-waits-on-signals.md).

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; implemented): a login in a frame is read in its frame's
document, and the first new document of that frame after a password submission
counts as `reshown`.

Amended on 2026-11-08 (owner, 02:58 UTC: no rule split by sign-in method): an
undecided page completes either route only once the attempt's credential went
back; see
[the amendment below](#amendment-an-undecided-page-completes-only-after-the-credential-2026-11-08).

Amended on 2026-11-17 (owner, 13:57 UTC: Cloudflare's security key fell back to
the Bitwarden chooser, "fix it"): a passkey request of the document a login
completed in, within the correction's 30 seconds, is that login's second factor
and is answered with its item; see
[the amendment below](#amendment-a-second-factor-after-an-early-completion-2026-11-17).
This replaces one of the agent's choices of the 2026-11-03 amendment and narrows
the passkey re-verification of
[ADR 0035](0035-page-kinds-per-site.md#passkey-re-verification).

Amended on 2026-11-28 (owner, 06:14 UTC, "count it as a success under
conditions" on a decision card): a page with nothing to describe for the judge,
after the credential went back, in the step's own document and on its sign-in
path with the route's sign-in inputs gone from it, completes the login
unconfirmed; see
[the amendment below](#amendment-a-page-with-nothing-to-describe-completes-unconfirmed-2026-11-28).

Amended on 2026-12-09 (an agent's choice, a fix of the judge gate against this
ADR's own `judge` decision,
[#1674](https://github.com/risu729/pateat/issues/1674)): on a page with no sign,
a route's sign-in input that is only hidden in a closed dialog while another
modal dialog is open does not keep the page from the judge; see
[the amendment below](#amendment-a-modal-dialog-in-front-of-a-hidden-sign-in-form-2026-12-09).

Amended on 2026-12-10 (owner, "do not count a closed input frame", the two
consequences that amendment left to the owner, extended to unwatched logins
after a real-Chrome check the same day): on a page with no sign a route's
sign-in input only hidden in a closed dialog does not count, watched or not, and
such a page is judged afresh for that login with nothing kept; a page whose
modal dialog stands in front of such a dialog is read again in the same document
once that modal closes; see
[the amendment below](#amendment-a-closed-sign-in-dialog-2026-12-10).

Amended on 2026-12-11 (owner, 02:57 UTC, "compare the label's text too (B1)" on
a decision card): the digest of a judged page's inputs also holds each input's
label, so a kept `challenge` or `unclear` row answers only a description whose
inputs have the same labels; see
[the amendment below](#amendment-a-challenge-is-judged-again-for-other-labels-2026-12-11).

Amended on 2026-12-24 (owner, 14:17 and 14:18 UTC, options of two decision
cards; implemented): while a password login's result is unknown and only its
sign-in form shows, the popup says so and names the saved username and password;
see [the amendment below](#amendment-say-that-the-form-still-shows-2026-12-24).
This also amends [ADR 0038](0038-login-status-badge.md) (the popup's login
line).

Amended on 2026-12-24 (owner, 14:37 UTC,
[#2049](https://github.com/risu729/pateat/issues/2049)): in the document of the
`sent` route's press a route's sign-in input that is only hidden no longer
counts for the judge gate, and nothing completes the login on such a page, since
only the address was submitted, nor does the service keep a marker or a
`signed-in` verdict of it; see
[the amendment below](#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24).
This narrows the owner's rule of 2026-11-21 for that route only. Amended on
2026-12-25 by an agent's fix
([#2049](https://github.com/risu729/pateat/issues/2049)): a failure rejects no
`sent` login that submitted only the address, and the document of its press
waits for the person while its form still shows; see
[the amendment below](#amendment-a-failure-after-only-the-address-was-sent-2026-12-25).

Amended on 2026-12-25 (owner, 03:57 UTC, "change it" on a decision card;
implemented): a failure sign no longer ends a login. Wherever this ADR says that
a login ends `credential-rejected`, its result is now unknown, marked
`failureShown`, and it goes on being watched, also beside a CAPTCHA; see
[the amendment below](#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25).

Amended on 2026-12-25 (agent's choice,
[#2326](https://github.com/risu729/pateat/issues/2326), implemented): the
popup and the local log name the HTTP status of an error page the site answers
the submission with; see
[the amendment below](#amendment-the-status-of-an-http-error-page-2026-12-25).

Amended on 2026-12-25 by an agent's fix (asked for through the project's
coordinator): an input whose own label or placeholder names a one-time code is
no sign-in field, even where a sign-in field's locator names it; see
[the amendment below](#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator).

Amended on 2026-12-25 by an agent's fix
([#2423](https://github.com/risu729/pateat/issues/2423), implemented): on a page
without the login's sign-in form, an input that names itself a one-time code's
is a code input (S3); see
[the amendment below](#amendment-2026-12-25-an-input-that-names-itself-a-one-time-codes-is-s3).
The judge's `totp` answer for a page on another origin of the site is kept apart
from the handlers
([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site),
the same day).

Amended on 2026-12-26 (agent change, not confirmed by the owner;
[#2210](https://github.com/risu729/pateat/issues/2210), implemented): the popup
says that Chrome may have blocked a window when the sign-in form still shows
where Pateat's passkey went; see
[the amendment below](#amendment-a-window-chrome-may-have-blocked-2026-12-26).

Amended on 2026-12-30 (agent change, not confirmed by the owner;
[#2564](https://github.com/risu729/pateat/issues/2564), implemented): a watched
login is not completed by a signed-in marker that the same page showed before
the login began; see
[the amendment below](#amendment-a-marker-the-page-showed-before-the-login-2026-12-30).

Amended on 2026-12-30 (an agent's fix, details not confirmed by the owner;
[#2556](https://github.com/risu729/pateat/issues/2556), implemented): a picture
whose characters the login's own form asks for is a CAPTCHA (S4) too, and its
button is always the person's; see
[the amendment below](#amendment-the-characters-of-a-picture-2026-12-30).

Amended on 2026-12-30 (agent change, not confirmed by the owner;
[#2559](https://github.com/risu729/pateat/issues/2559), implemented): a page
that is only a robot check in place of the site's page is not read as the page
after a step; the login waits for the site's page. See
[the amendment below](#amendment-a-robot-check-in-place-of-the-page-2026-12-30).

Amended on 2026-12-30 (an agent's choice, not confirmed by the owner, for
[#2590](https://github.com/risu729/pateat/issues/2590); implemented): the status
of a refusal that the page's own sign-in request came back with is told like
that of an error page; see
[the last section](#amendment-a-sign-in-request-that-the-site-refuses-2026-12-30).

Date: 2026-10-12

## Context

After a step with an effect, the login runtime checks, in order: the recipe's
`completion` marker on its path, its `rejection` element, the plan's next step
(including an `advance` that continues on the same path), a held click while a
passkey prompt or chooser is open, and a learned handler (`totp`, `passkey`) on
the page. When none explains the page, it is sent to the sign-in judge (ADR
0018, ADR 0027), at most two pages per step, once per recipe revision, path and
judge prompt version, and 20 times per recipe a day. Until the judge says
`signed-in`, a generated recipe has no `completion`, and an unexplained page
leaves the attempt `unknown`, so the tab keeps holding the site.

Logins in the owner's Chrome on 2026-10-12 showed the limits of that:

- ポイントインカム: the judge answered `unclear` because the description held no
  account link (fixed in [#258](https://github.com/risu729/pateat/pull/258));
  its path is now judged and is never judged again for that revision.
- アパホテル: the page after the login was never sent because it could not be
  described completely (the reason is now logged,
  [#264](https://github.com/risu729/pateat/pull/264)).
- GitHub: the optional "Verify your two-factor authentication settings" page was
  judged `challenge`, though the person was signed in.

The owner proposed (2026-10-12 03:33 and 04:40 UTC) to ask whether
authentication is still going on, and whether the page shows a failure, rather
than whether the page proves a sign-in; to keep the judge as a fallback for
cost; and, when nothing can decide, to treat the login as complete. Reopening
the login URL to check for a redirect was rejected (03:35 UTC): it disturbs the
person using the site.

## Decision

The owner chose these on 2026-10-12 (proposal reviewed against the code by a
subagent, then answered 04:51 and 04:54 UTC):

- **Only the unexplained page changes.** The checks above, the passkey route
  (anything unproven ends `challenge`) and frames
  ([ADR 0017](0017-login-forms-in-frames.md)) keep their behaviour. The new
  check replaces the step that sends an unexplained page to the judge.

- **Signs that authentication goes on**, read from the top document, in any
  language:
  - S1: one of the recipe's sign-in fields is visible. Only an input of a kind
    Pateat fills counts as a field: on 2026-10-12 Wise's signed-in page gave the
    password field's React ID to an empty `div`, which was read as the field.
    Nor does an input marked `autocomplete="one-time-code"` (2026-11-08, agent
    fix, not an owner decision): JetBrains Account swaps its code input in, in
    place, with the `data-test` the email input had, so the email field's
    locator found it alone and the code page read as the sign-in form
    ([issue #1413](https://github.com/risu729/pateat/issues/1413)). Such a page
    now ends `challenge` for the person; the service still declines to judge it
    while a route fill target names its code input (`not-judgeable`), so no code
    handler is learned there for a recipe generated before a field was named by
    its `id` first (ADR 0071 amendment of 2026-11-08); one generated since
    learns a `totp` handler. The passkey route's button counts when visible, as
    before.
  - S2: a visible password field, except one with `autocomplete="new-password"`
    and the password fields of a form with two or more of them, as a password
    change or registration form has; such a form does not show a sign-in.
  - S3: a code field (`isCodeField`: `one-time-code`, or a group of one-digit
    boxes).
  - S4: a visible CAPTCHA widget, recognised by the reCAPTCHA, hCaptcha or
    Turnstile frame origin; invisible ones do not count. Since the amendment of
    2026-12-30 below also a picture whose characters the login's form asks for.
    Pateat does not solve
    CAPTCHAs ([plan](../plan.md)). When S4 shows in the document as a click step
    is about to run, and no token field of those services
    (`g-recaptcha-response`, `h-captcha-response`, `cf-turnstile-response`)
    holds a token yet, the form stays filled and the button is not pressed
    (owner, 20:23 UTC): the person solves the CAPTCHA and presses it (or Pateat
    presses it once when the CAPTCHA passed, amendments of 2026-12-19 and
    2026-12-24 below). The login then waits as for a held click
    ([ADR 0027](0027-per-account-login-routes.md)): while the button shows, the
    page is neither judged nor settled for up to ten minutes (`CAPTCHA_WAIT_MS`;
    two minutes before the amendment of 2026-12-19 below; with no bound while
    the CAPTCHA shows unsolved since the amendment of 2026-12-26 below), then
    the login ends `challenge`, watched as below; once the person's press
    moves the page on, it is read as after Pateat's own click. A rejection
    already shown is not taken as the person's. A chooser's click on its list
    is not held.
  - S5: the page requested a passkey after the submission, outside conditional
    mediation, in the top frame.

- **Signs of a failure**, only while S1 holds and the document is the one that
  was submitted: F1, a sign-in field gained `aria-invalid="true"`; F2, an
  element with `role="alert"` or `aria-live` shows new text. Text is compared
  inside the page only, as the fill check (`rejectsFill` in
  `apps/extension/src/page/fill-checks.ts`) does, and never leaves the device.
  - In the first new top document of the tab after Pateat's own password
    submission, announced within 30 seconds of it, that shows S1 again (the site
    answered with its sign-in page), there is nothing to compare with, so F1 is
    one of the recipe's sign-in fields shown with `aria-invalid="true"`, and F2
    is any text of such an element next to the sign-in form: inside it, named by
    one of its fields, or sharing a container with it that holds no page header,
    navigation, footer, dialog or other form (owner, 22:03 UTC: an error text).
    A site-wide banner does not count. Without F1 or F2 the page stays
    `unknown`, as before. A message that the session expired counts as F2 too
    (owner's acceptance). Such a page with a recognised CAPTCHA (S4: reCAPTCHA,
    hCaptcha, Turnstile) is never rejected: the site may be asking for the
    CAPTCHA rather than refusing the password. This holds also when the login is
    already watched after the submitted document's own reading; a later
    document, such as the person's own retry, and a page after an `advance` or a
    passkey step are never read this way. Evidence: on GitHub at 21:16:51 UTC
    the wrong account was chosen, Pateat filled and submitted it, and GitHub
    answered with its sign-in page as a new document; Pateat read failures only
    in the submitted document, so the login settled unknown and was watched for
    10 minutes instead of ending `credential-rejected` (no resubmission, no
    watch, other tabs held for 5 minutes).

- **Evidence of a sign-in**, any one of:
  - E1: a learned signed-in marker is visible on any path. `completion` becomes
    a list of up to four markers without a path; the judge's markers are added
    to it.
  - E2: the selected item's username is shown in the page header or navigation
    (`header`, `nav`, `role="banner"`, `role="navigation"`). The username is
    sent to the page's content script for the comparison only and cleared after
    it, as the other-account check does; neither it nor the page text leaves the
    device. The body is excluded because "we sent a link to x@y" or "account
    locked" pages show it too. The username must be a whole word; as ADR 0028
    names do, one with a Latin letter may touch a letter of another script, such
    as kana or kanji, at a Latin or digit edge (`taro_yさん`). An all-digit one,
    such as a member number, may touch kana or kanji only with 8 digits or more
    (`会員番号12345678さん`); a shorter one there (`会員番号12345さん`,
    `2026年10月`, `残り123件`) is no evidence, so the page goes to the judge
    (owner, 2026-10-23).
  - E3: the sign-in page's URL had a query value that is a same-origin URL or
    path (any parameter name, such as `return_to=/settings`), and the page after
    the submission is that URL. Values that are `/`, a sign-in path or the page
    the login started from do not count. The query is kept in the attempt on the
    device only.

- **Outcome**, once the document has finished loading and a short re-check shows
  the same state (so a "redirecting" page or a late second-factor page is not
  settled):

  | Page | Result |
  | --- | --- |
  | S1 with F1 or F2 | `credential-rejected`; in the first new document after the submission only without S4 |
  | S1 only, or in that new document with S4 | `unknown`, as today; never complete |
  | S2 to S5, no S1 | authentication goes on: the judge is asked so a handler can be learned, as today; undecided goes to the person (`challenge`) |
  | No S, any E | `authenticated`, without a model call |
  | No S, no E | the judge is asked once for the path; `signed-in` completes and adds its marker, `rejected` rejects; `unclear`, `already-judged` and the daily limits complete with a warn-level log; `retry` (busy, transport) asks again on the next page as today |

- **More page text for the judge.** The signed-in description gains the visible
  text of the header and navigation, up to 1,000 characters, as a new field,
  with email addresses and every number hidden as on the rest of that page
  (owner, 2026-10-12). The owner allowed this while Pateat is for their own use
  (04:51 UTC); what is sent is decided again before the public release (phase
  3).

- **Failure markers are not stored yet.** The judge returns no element for
  `rejected`, and error text is not among the observed candidates, so learning
  one needs other changes. If sites that fail silently back to their top page
  show up in the warn logs, this is proposed again.

- **Delivery 1 logs only.** The extension computes the result and logs it next
  to what happens today (the judge's verdict when it is asked), and nothing
  changes in behaviour. The owner reviews the logs from the daily-site passes,
  then delivery 2 switches the runtime to this order.

## Implementation notes

Delivery 1 (2026-10-12) reads the page once, when the attempt's result would
settle as unknown today (3 seconds after a submission, 10 after an advance;
after an answer to the page's own passkey request, not before 15 seconds pass
while the page is on its start path, or two minutes while it shows nothing to
describe there: [ADR 0034](0034-answer-page-passkey-requests.md)), just before
the judge is asked; the re-check comes with delivery 2. It writes one
`login.state` entry with the signs that show and the ADR's outcome
([architecture](../architecture.md)). A login in a frame is not read. The
sign-in page's URL for E3 is the URL of the document the attempt's first fill
ran in, compared with the document's current path, so a single-page site's route
change after the submission counts. It and S5's times are kept in the
background's memory, so a worker restart during the login leaves E3 and S5
unread; a login with no fill, as on the `passkey` route, has no E3. For S5 the
passkey bridge tells the login of each request of a top document that is not for
conditional mediation, whether Pateat answers it or leaves it to the browser;
one at or after the time the step was sent to the page counts; after a step that
asks for a passkey itself (the `passkey` route, or a `passkey` handler's click),
one that Pateat's answer followed does not count, since it is the step's own
(amendment of 2026-10-24 below). S2 counts only shown password inputs for the
two-or-more rule, and inputs outside any form as one form. F1 reads the step's
sign-in inputs (the ones it filled, or those of the form it clicked in); F2
reads alerts anywhere and status regions inside a sign-in input's form or named
by one, as the fill check does, skipping a region around a sign-in input and the
text of buttons inside a region.

A sign-in form shown again in a new document (owner, 2026-10-12 22:03 UTC): the
background keeps, with the attempt's last effect step, whether that step submits
(a `submit` fill or click, not an `advance`, not a passkey step) and the first
other top document of the tab announced after it within 30 seconds, the window
of a move to another origin of the site (`SITE_MOVE_MS`, ADR 0022). A document
announced later is never that answer, so a person's own retry minutes after a
login settled in place, as on a code page, never rejects it. When S1 holds in
that document after a submitting step, the background names the route's sign-in
elements in its `login.state` request. The content script reads F1 on those of
them that each name one shown writable input, and F2 on the alerts and status
regions inside one of their forms, named by one of them, or whose nearest common
container with a form (or the input outside any form) is not the body or the
root and holds no `header`, `nav`, `footer`, banner, navigation or
content-information landmark, dialog or other form, as GitHub's flash message
beside its sign-in form's body (refined on 2026-10-13, below). Any mark and any
text count. The entry is logged with `reshown`, and the decision is `rejected`
only without S4, then confirmed and acted on as every other row. This also
applies when the submitted document's own reading settled the login as unknown
first (a slow answer: a click's result settles 3 seconds after it), and when it
was watched after `challenge`: a confirmed rejection there ends the watched
login `credential-rejected`. The first new document alone counts, once per
submission. The step and that document are kept in the background's memory with
S5's time, so after a worker restart the form shown again is read as before and
stays unknown. A recipe's learned `rejection` element is checked before the
sign-in state, in any document, as before. While a login is watched, a new
document that shows the recipe's first step on its own path still releases it as
after a logout (ADR 0027) before it is read, so this applies where the site
answers on another path, as GitHub's `/session`. Which ordering GitHub's
21:16:51 UTC login took cannot be told from the code: within 3 seconds the new
document settled it and was the watch's own page, later the submitted document
did; both are covered now.

The neighbourhood of a form shown again, refined (2026-10-13): on GitHub at
03:53 UTC, on a build with [#436](https://github.com/risu729/pateat/pull/436), a
wrong password showed "Incorrect username or password." beside the form shown
again, but `login.state` logged `unknown` with `reshown` and neither F1 nor F2,
and the login ended `unknown-submit`. The message and the form share the sign-in
box, which, as recalled and not captured, also holds a passkey form and possibly
social sign-in forms of buttons and hidden inputs only, so the rule against
another form refused the box. Now another form keeps a container from counting
only when it holds a shown, enabled control to enter a value in or pick from
(any input but a button, check box or hidden one, read-only date pickers
included, a text area, a select or an editable region); a form of buttons,
hidden inputs or check boxes, as a passkey, social sign-in, language or sign-out
form, does not. A container that holds the page's main area (`main` or
`role="main"`) does not count either, so a single-page site's root wrapper
around a banner and the page is not taken for the form's box now that fewer
forms rule it out. The body, page chrome and the CAPTCHA rule are unchanged.
That GitHub's page now ends `credential-rejected` has not been checked on the
site.

Delivery 2, first part (2026-10-12): the owner chose, after reading the delivery
1 logs of アパホテル, to complete a login whose `login.state` decision is
`signed-in`. There, at 06:29:50 UTC, the learned marker showed (E1) but the
recipe's completion check did not pass (`recipe.judge not-sent marker-shown`),
so the attempt stayed unknown; when the sign-in form showed again after a
sign-out, the sign-out check of ADR 0021 did not apply to the unknown attempt
and Pateat signed in again. Now a `signed-in` reading is read again a second
later in the same document, and again a second apart while the document is still
loading, at most ten times; the login completes as `authenticated`, with no
model call, once such a reading is `signed-in` in a document that has finished
loading (`document.readyState` is `complete`). Otherwise the last reading is
logged and the page goes on as before (to the judge, or unknown). Only one
`login.state` entry is logged, from the last reading. It applies to a later page
of an attempt that already settled as unknown too. On the `passkey` route the
reading was only logged until 2026-10-24, when the owner had it read as on the
`password` route (amendment below). E1 does not count on the completion's own
path while one of the completion's `absent` elements is there, even hidden, as
the completion check counts it: a sign-in form that hides itself again after a
failure on that path is not a sign-in (in a new document after the login's own
step, only shown; amendment of 2026-11-21).

The other rows act since 2026-10-12, on the `password` route, and on the
`passkey` route since 2026-10-24 (amendment below), except that a failure there
rejects no credential but in a new document after Pateat's answer (amendment of
2026-11-08 below). Every decision but S1 alone is acted on only once a reading a
second later agrees in the fully loaded document, read again while it loads as
for evidence; otherwise the page is judged and settles as before. S1 with F1 or
F2 ends the login `credential-rejected` without a model call. A page with S2 to
S5 and no S1 is judged as before; when the judge does not decide, the login ends
`challenge`, and when the page is not sent it stays unknown. A page with no sign
and no evidence is judged, and the login completes when the judge cannot decide:
the model abstains (`unclear` with no reason), the path was judged before
(`already-judged`, `judged-signed-in`), or a limit applies (`judgement-limit`,
`daily-limit`, `monthly-limit`), and the page still shows no sign and no
evidence once the answer is back in the loaded document, unless its description
left out a disabled field (below). Its `recipe.judge` entry is then a warning
marked `completed`. A failed request, a conflict, a missing service or a page
that cannot be described or was not sent leaves the login unknown, as before.
The service keeps the model's verdict on the path's judgement row
(`page_judgements.verdict`, `unclear` when it abstained) and answers a later
request for that revision, origin and path `judged-signed-in` after `signed-in`
and `already-judged` after `unclear`; both complete the login here. After
`challenge` or `rejected` it answers `judged-challenge` or `judged-rejected`:
the login then ends `challenge`, or stays unknown after `judged-rejected`, since
an earlier rejection does not prove this one. A row with no verdict, after the
request failed (for ten minutes since the amendment of 2026-12-25) or while it
is still being judged (owner's requests run up to
five at a time since 2026-10-23,
[ADR 0018](0018-recipe-generation-route.md#five-calls-at-a-time)), answers
`judgement-unanswered`, and the login stays unknown. A watched login (below)
never completes on an undecided answer.

The header and navigation text (since 2026-10-12): the signed-in description
carries `headerText`, the visible text of each outermost `header`, `nav`, banner
and navigation landmark in document order, with email addresses, masked runs and
every number hidden as on the rest of that page, the account's own usernames
hidden as `[account]`, and cut at 1,000 characters. The judge's instructions
name it as untrusted page text. Login pages, lists of accounts and sign-in entry
pages never carry it.

The page behind an open modal dialog (2026-10-13): after a login on 2026-10-13
at 01:57 UTC, the signed-in page (`/`) showed a promotional modal. Its
description held only the title, the modal's heading and the modal's two
buttons, with no `headerText` and no marker, though the person saw the account's
name in the page header. The judge abstained (`insufficient-evidence`), so the
login completed with a warning and learned no marker. Modal libraries (Radix,
React Aria, Headless UI, MUI) mark everything beside the open dialog
`aria-hidden="true"` or `inert`, and the extractor's visibility check read that
as hidden; that this site's modal did so is inferred from the code, not read
from the page. Now, while the page has an open modal dialog (a shown element
with `aria-modal="true"` and the role `dialog` or `alertdialog`, or a `<dialog>`
opened with `showModal()`), the signed-in description and E2 do not let such an
attribute on an element beside the dialog, or beside one of its ancestors, hide
what it holds. The same attribute inside the page or inside the dialog still
hides, and the page behind must still render (`checkVisibility`). So E2 can now
settle `authenticated` behind an open modal without the judge, as on the same
page without one. The description then carries the page's header text, headings,
fields and possible markers besides the modal's own controls, which rank right
after the header's so the candidate limit never drops them. The other sign-in
signs, the fill checks and the executor are unchanged; S1 to S4 and E1's `shown`
requirement never read these attributes. Known risk: an element the site itself
hid at that level for another reason, such as a closed drawer beside the page's
root, is read too while a modal is open, so its links can become possible
markers and its text header text. A marker learned on such a page is read later
as every marker is: a text locator names no element while the modal is still
open, because text locators compare only shown text, so E1 does not hold there,
while an `id`, `name` or `data-testid` locator does. That matters little: the
judge's own `signed-in` completes the login that learned it, and later logins
see the page without the modal or once it is closed; a modal shown on every
visit sends the path to the judge again, which answers `judged-signed-in`.

The list of learned markers (since 2026-10-12): a recipe's `completion` is a
list of up to four markers, each a locator with up to four `absent` elements and
no path. After every effect step, in a watched login and in E1, a marker that
shows once, visible, on any path while each of its `absent` elements is missing,
even hidden, proves the sign-in, so the completion check and E1 read the same
markers. A page the judge answers `signed-in` for adds its marker after the
learned ones in the recipe's next revision, which a running login takes over;
when the recipe has four, or the judge names one it has, nothing changes and the
login completes. A marker is never an element the recipe's steps, passkey route
or handlers use on any path, nor its account switch or rejection (2026-10-23),
since it would then prove a sign-in on their pages. A marker learned on a step's
own path keeps that path's fill fields as `absent` elements, which must now be
missing on every path, so a site that keeps a hidden sign-in form on its
signed-in pages does not complete on that marker, except in a new document after
the login's own step (amendment of 2026-11-21). The recipes already stored when
this shipped keep working: on 2026-10-12 at 18:07 UTC the owner chose to rewrite
them once, so D1 migration 0013 turns each stored completion into a one-marker
list, and leaves out one whose locator another element of the recipe also uses.

Markers that name a link by its path (owner's choice "tell them apart by the
link's destination" on a decision card, 2026-10-13 05:17 UTC): on the signed-in
page's description, a link to the page's own origin is located by its path
(`{ "by": "href", "value": "/my" }`) before its text, when no other link of the
page goes there and the path holds only letters, `-`, `.`, `_`, `~` and `/`, so
it never carries a number, a numeric or random ID or a percent-encoded name, and
no segment may be a token. No segment, with or without what may be a file
extension, may fold (letters and numbers only, lower-cased) to the link's text,
or to a word or two neighbouring words of the page's header either, so a handle
or name the page shows, as in `/taro_y/likes` beside "@taro_y" or `/taro-y`
beside "Taro Y", falls back to the link's text. A generic header word blocks a
path too (`/account` beside "Account security"); such a word usually gives its
own link a text marker. A handle the page never shows can still pass; the judge
is told never to pick a path that names the person. A link with an empty or
fragment-only `href` (`#top`) and a script link have no path. Its query and
fragment are not compared. Like a text marker such as "マイページ", a path
marker is only as good as the judge's choice: a site that shows the same link to
`/my` signed out would match it there too, unless an `absent` element was
learned. The judge may name such a link as the marker, and the executor's E1 and
completion checks find it as the one link to that path. Only markers take it: a
recipe's steps, handlers, `absent` elements, rejection and account switch never
do, and a step's plan, an account list's controls, a sign-in entry and a judged
code page's button refuse a candidate located that way. Evidence: on ニコニコ at
04:57 UTC the page a TOTP login moved to, `www.nicovideo.jp/`, was signed in,
but the judge answered `unclear` and the login ended `left-origin`. The only
signed-in control the RC's probe found at 05:13 UTC was the header link to
`/my`, whose text is the person's nickname, which no marker may hold; its header
is plain `div`s, and it has no sign-out link. The judge's instructions now say
that a link by `href` is stored with its path, which must read the same for
every account, so the prompt version changed and pages judged before are judged
again.

Pages that could not be sent (owner, 2026-10-12 19:23 UTC): logins on
Cloudflare, Grafana Cloud and Wise really signed in on build `a8350f5`, and on
JP BANKカードWEB on `206f2a0` (an optional password change page), but every page
after the submission was logged `recipe.judge not-sent` (`unsupported-page` on
Cloudflare's `/<account ID>/home`, `unlocated-field` on the others), so each
login stayed unknown. The owner chose to make such pages sendable rather than
complete without the judge: the judged page's path carries `[id]` in place of
each segment that may hold a token (the rule that refuses such a path on a login
page), and a field that no locator can name is left out unless it may be a
sign-in field, as a read-only one is. A password field counts as one unless S2
would skip it (a new password, or a form with two or more password fields). A
page on a path with `[id]` never gets a handler, since the handler's path would
match no page; its signed-in markers have no path and are learned as on any
page. Pages that differ only in such a segment share one judgement row, and a
locator on a judged page never uses an attribute value that may be a token.
Since a sign-in field left out of the description could no longer be seen by the
service, a page where S1 holds, on any path, is not sent to the judge. Which
field was unlocated on each site is inferred; Cloudflare's reason is inferred
from its path. Amended on 2026-10-16 by
[ADR 0039](0039-redacted-token-path-segments.md): every observed page now
carries `[id]` the same way, a login page with such a path is no longer refused,
and since the extension compares a live page through the same redacted path, a
page on a path with `[id]` may get a handler.

Disabled fields (owner, 2026-10-12 22:03 UTC, "leave out with care"): on
2026-10-12 at 21:29 UTC, after the owner solved Q-move's CAPTCHA and signed in,
its history page had a disabled field that does not look like a sign-in field.
The page was logged `recipe.judge not-sent` `disabled-field`, never judged, and
the login recorded no completion; which field it was is inferred. The owner
chose to leave such a field out of the description and judge the page, but such
a page then completes only when the judge answers `signed-in`. `unclear` with no
reason, `already-judged` or a limit leaves the login unknown there, as a page
that was not sent would, since a code page whose code field stays disabled until
the code is sent could otherwise complete. `rejected` and `challenge` act as on
any page. A disabled field that may be a sign-in field, by the rule for
read-only ones (a password or email input, one with any autocomplete token the
description carries other than `off`, such as `username`, `one-time-code` or a
personal-data token such as `tel`, or a short numeric field), still keeps the
page from the judge (`unfillable-field`). The description itself is unchanged;
the request says that a field was left out (`partial`). The service keeps a
`signed-in`, `challenge` or `rejected` verdict for such a page as for any page,
but stores an abstention as `partial` rather than `unclear`: a later login whose
page leaves the field out again gets `already-judged`, which never completes it,
and a page of the path described in full is judged again, within the daily
limits, so that page cannot complete on the earlier abstention once the code
field is enabled. Each `recipe.judge` entry of such a page carries
`disabledLeftOut`, and an undecided answer that would otherwise have completed
the login is a warning marked `notCompleted` `disabled-left-out`. Not chosen:
leaving such fields out and letting an undecided answer complete (the code page
above), showing them to the judge marked disabled (a larger change of the
description and the judge's instructions, and pages judged again), and keeping
such pages from the judge.

Watched logins (owner, 2026-10-12 13:08 UTC,
[ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge)):
Evidence: on 三菱UFJ銀行 the app-approval QR page after the password shows none
of S1 to S5, so it falls in the "No S, no E" row, and the judge answered
`challenge`. The pages after such a `challenge`, and after a result settled as
unknown, are read for 10 minutes. A watched `challenge` login's page is judged
only in the "No S, no E" row, and there `unclear`, `already-judged` and the
limits never complete it, unlike the row above. A path the judge answered
`challenge` for in a recipe revision is never completed by a later request for
it (`judged-challenge`, above), so the second login on 三菱UFJ銀行 does not
complete on its QR page.

Moves to another origin of the site (owner, 2026-10-12 21:18 UTC,
[ADR 0022](0022-login-attempts-per-tab-and-origin.md)): on モッピー the page
after the password is on another host of the site, which ended the login
`left-origin` before these signs were read. When a top-level `password` login's
tab moves to another HTTPS origin of its registrable domain within 30 seconds of
its last effect step, the new top page is read for S2 to S5 and E2 only, with
the username sent as above, and the login completes when two readings a second
apart in the loaded document show E2 and none of those signs. S1, F1, F2 and E3
are not read there, and no `login.state` entry is logged. A page that shows none
of those signs but not E2 is checked for E1 with the markers learned on its
origin only, and otherwise judged once; `signed-in` completes the login and
learns a marker for that origin, and anything else, an undecided answer
included, ends it `left-origin` as before (ADR 0022). The same reading and
judgement apply to a move to an HTTPS origin of another site within 30 seconds
of a TOTP code the login submitted (owner, 2026-10-13 01:59 UTC) or of a passkey
Pateat answered after the password (03:13 UTC), never right after the password
step. The service keeps such a page's judgement row under its own origin, and
answers a later request for a row judged `signed-in` with `judged-signed-in`
instead of `already-judged`, which the "No S, no E" row above treats as before.

## Consequences

- Completing a login saves the account the person picked in this attempt as the
  site's default, releases the site to other tabs, and treats the sign-in page
  showing again as a sign-out. A false completion therefore lets other tabs
  repeat a failed login. The no-S-no-E row keeps the judge for exactly that
  case, and its undecided outcomes are logged as warnings so such sites can be
  found.
- A page after the sign-in that shows a password or short numeric field the
  rules count costs a judge call instead of completing.
- Sites that redirect to the page the person came from need no per-path marker.
- The judge is asked mostly on the first logins of a site; once a marker is
  learned it applies on every path.

## Alternatives

- Judge every unexplained page (today): pages the judge cannot decide stay
  `unknown`, and an optional prompt such as GitHub's 2FA check stops the login.
- Decide locally first and treat any page without a sign-in field as complete:
  no model calls, but a silent failure to the top page would complete.
- Compare with the page the person was on before the login: rejected, because a
  login that started on the top page cannot tell success from a failure that
  returns there.
- Reopen the login URL to see whether it redirects: rejected by the owner.

## Amendment: unconfirmed completion (2026-10-14)

The owner chose on 2026-10-14 at 07:24 UTC: "the login still ends as today, but
it is not counted as a success"
([issue #546](https://github.com/risu729/pateat/issues/546)). This replaces the
success consequences of the earlier no-S-no-E decision; the accepted text above
is retained as history.

The current outcome table replaces the no-S-no-E row with:

| Page | Result | Confirmed |
| --- | --- | --- |
| No S, no E; judge `signed-in` | `authenticated`, adding its marker | Yes |
| No S, no E; `unclear` with `judged-signed-in` | `authenticated`, after the existing re-reading and omission guards | Yes |
| No S, no E; `unclear` with no reason, `already-judged`, `judgement-limit`, `daily-limit` or `monthly-limit` | `authenticated`, with `unconfirmed: true`, after the same guards | No |
| No S, no E; `rejected`, `challenge`, other `unclear`, or `retry` | The existing rejection, challenge, unknown or retry outcome | No completion |

The other rows and the move and missing-password stop rules are unchanged. A
move still completes only on `signed-in` or `judged-signed-in`, both confirmed.

The first Consequences paragraph now applies as follows: every completion still
stops automation, releases the site to other tabs and treats the sign-in page
showing again as a logout. Only confirmed completion saves the pending account
choice ([ADR 0021](0021-account-choice-outside-settings.md)). An unconfirmed
completion drops that choice, shows the yellow unsettled badge and says in the
popup that the sign-in could not be confirmed
([ADR 0038](0038-login-status-badge.md)); it does not record "Pateat signed in
here" for registration refusal
([ADR 0007](0007-existing-passkey-assertions.md)). The warn-level `recipe.judge`
entry stays, and `login.attempt` carries `unconfirmed`. The attempt and popup
status retain that flag across a worker restart. Synthetic tests verify these
distinctions; no new real-account verification is claimed.

## Amendment: signed-in page samples (2026-10-18)

Context: E2 and the page text never left the device for a page that was not
judged, so the request log ([ADR 0012](0012-inference-request-log.md)) held only
pages the model found hard. An evaluation corpus also needs pages that are easy
for it.

The owner chose on a decision card on 2026-10-18 at 08:05 UTC, asked "Should the
pages of the second and later logins be sent and kept too?", the option "add it,
narrowed down", whose stated consequence was "Only once in 30 days per recipe
path, the page after the sign-in is extracted and sent. This amends ADR 0029."

What leaves the device, and how often:

- After a login whose recipe's signed-in marker completed it (the completion
  check after an effect step), the page it ended on is described exactly as for
  the judge: the same extractor and redaction, `headerText`, the account's
  usernames hidden as `[account]`
  ([ADR 0016](0016-recipe-generation-trigger.md#username-shape)), complete
  descriptions only, with the account's slots as the judge request carries them
  (owner, 2026-10-23: the same information goes to every model call unless there
  is a sound reason;
  [ADR 0061](0061-personal-details-during-a-login.md#the-judge-gets-the-accounts-slots)).
  The service logs them in the sample's request. A page the judge would not get
  (`username-shown`, `username-unread`, an incomplete description) is not sent.
  E2's username comparison itself still never leaves the device.
- At most once in 30 days (`PAGE_SAMPLE_INTERVAL_MS`) per service, device,
  recipe and chooser branch, recorded on the device before the request; the
  service keeps at most one per owner, recipe and branch in 30 days and answers
  a later one 204 without a row.
- It goes in the background after the login ended and never changes the login,
  its badge or its timing. The service logs it as a `judge` row with the outcome
  `sampled`, the request built as the judge's would be (the judge route answers
  such a page `not-judgeable` and never sends it), no model call and no cost.

The agent's choices, not confirmed by the owner: "per recipe path" is read as
per recipe and chooser branch; the route
`POST /v1/recipes/:recipeId/page-sample` (with `route`, as the judge is told it,
so the logged request has its login paths); the device key
`pateat.page-samples.v1`, capped at 200 entries; the `recipe.sample` log event;
and, to stay conservative, no sample for a login that sent a page to the judge
or for continuation, was watched or settled as unknown before, ended through E1
to E3 rather than the completion check, ran in a frame, filled only, stops at a
missing password (ADR 0036), ended on another origin, or whose page left out a
disabled field, nor for a site excluded since the login started (checked when
the page is described and again after the sample is recorded, just before it is
sent; a sample stopped then stays recorded), an unpaired device, or a page that
changed before it was described. The service refuses (400, no row) a page that
still shows one of the password route's fill fields, as the judge does, so a
sign-in page never holds off the recipe's next sample. The sampled rows do not
count toward the service's daily cap of 500 rows answered without a model call,
and that cap does not stop them: the 30-day rule already bounds them to one per
recipe and branch.

## Amendment: a marker that is one of the recipe's own elements (2026-10-24)

On 2026-10-24 at 01:37 UTC a Money Forward login on build `43a1ac4` ended
`challenge` though the judge answered `signed-in`: its marker was the signed-in
`/me` page's button with `id="submitto"`, the id the site also gives its sign-in
button, which the recipe's click step names. `addCompletion` refused it as
`step-target`, rightly, since that marker would read the sign-in page as signed
in, and the service answered that refusal on a recipe without a marker as
`invalid-output`, which the extension reads as a judge that could not decide. An
agent change, as a general rule (ADR 0033), not yet confirmed by the owner:

- The judge's request names the candidates whose locator one of the recipe's
  elements uses (`recipeElements`: its steps of every variant, its passkey
  button, handlers, account switch and rejection) as `stepElements`, and the
  instructions say the marker is never one of them, so the model names another
  one. This changes the judge's prompt version, so each page judged before is
  judged once more. The change was not measured on the judge's corpus.
- `addCompletion` checks the page before the marker: a page that still shows an
  element a step or handler uses on that path, a field any step fills, or the
  rejection is `login-page`, whatever the marker. The account switch is not
  checked there, since a signed-in page's account menu may read like it; as a
  marker it is still refused.
- A `signed-in` answer whose marker only cannot be stored is still `signed-in`,
  without a new revision. A `login-page` answer fails closed as
  `invalid-output`, also for a recipe that has a marker already, and the path
  keeps `challenge` instead of `signed-in`, so a later login of the revision
  ends `judged-challenge` there. The service logs the refusal's code
  (`Signed-in marker not learned`).
- A path kept `signed-in` without a marker is not judged again for that revision
  and prompt version: later logins get `judged-signed-in`, which completes a
  `password` login on a quiet page but never a watched login, a `passkey` login
  (until the amendment below) or a stop.

## Amendment: the passkey route reads the sign-in state (2026-10-24)

After the Money Forward login of 2026-10-24 (the amendment above), whose `/me`
page showed the person signed in on the `passkey` route but whose marker could
not be stored, every later login of that revision would have ended `challenge`:
the route's reading was only logged, and a page judged `signed-in` before
(`judged-signed-in`) never completed it. The record above gives no reason of its
own for that rule: it kept ADR 0027's settlement of the route, which is about
never falling back to typing the password. The owner chose on 2026-10-24 at
22:45 UTC (option A, "the same rule as the password"; options reviewed by a
subagent against the code and the ADRs):

- On the `passkey` route the reading is read again a second apart as on the
  `password` route, and a confirmed `signed-in` (E1 or E2; the route has no E3)
  completes the login as `authenticated` without a model call.
- An undecided judge answer completes the route's page under the `password`
  route's rule: `unclear` with no reason, `already-judged`, `judged-signed-in`
  or a limit, on a page with no sign and no evidence once the answer is back in
  the loaded document, never for a watched login or a stop. Every other result
  still ends `challenge`, as ADR 0027 says.
- S5 counts on this route too: after a step that asks for a passkey itself, a
  request of the top document that Pateat has not answered since (as the bridge
  reports both) is the site asking for a passkey still, so the page is
  `continuing` and never completes.
- The agent's choices, from a review of the change: an undecided answer
  completes the route only once Pateat's answer to the passkey request of its
  step went back, since a quiet page before it may be the sign-in page still. A
  confirmed `signed-in` reading completes a watched login on this route too, as
  on the `password` route. On the `password` route S5 is stricter after a
  `passkey` handler's click: it was never read after one, and now a request
  there that Pateat has not answered since makes the page `continuing`. The
  later steps of a handler after the route's own step (such as a TOTP code)
  carry no request, so a request after them counts as on the `password` route,
  and the undecided completion then still needs the answer to the route's own
  step.
- The agent's choices, not part of the card: a confirmed failure next to the
  sign-in fields (`rejected`) still rejects no credential on this route and goes
  on as before (changed 2026-11-08, below); an `optional` page (ADR 0065) still
  never completes it, as no password or code was sent.

## Amendment: read the result at once, and correct it (2026-11-03)

Context: after the owner ruled out fixed waits
([ADR 0082](0082-waits-on-signals.md), 2026-11-03 03:31 UTC), the waits of this
ADR were the largest left after a submission: a page that no marker, rejection
or next step explained was read for its sign-in state only once a 3-second
budget had run out (`reconcileBounded`), then again a second later
(`SIGN_IN_RECHECK_MS`) before the reading counted, and each new page of a
watched login was read only after `WATCH_SETTLE_MS` (3 s). A login whose page
showed the account's username in its header still took 4 to 4.5 s to complete.
The waits were there so that a page still redirecting, or about to ask for a
second factor, did not settle the login.

The owner was asked on a decision card at 03:47 UTC "Judging the sign-in result:
may Pateat drop the 3-second wait and read at once?" and chose at 11:15 UTC
"read at once, and correct it if wrong", whose stated consequence was "settle
the result at once, and correct it to a failure if the same page later goes back
to the sign-in screen; this changes 'a confirmed result never changes'". The
other options were to wait for a signal with a bound, or to keep the 3 s.

Decision:

- While a step's result is observed, every round of the observation that no
  marker, rejection, next step or handler explained reads the sign-in state
  once. A `signed-in` reading (E1 to E3) in a document that has finished loading
  completes the login as `authenticated` at once, on the `password` and
  `passkey` routes, and so does it on a watched login's new page (ADR 0027). A
  document still loading is read again in the next round, as the observation's
  poll reads its other checks.
- Every other reading still waits for the budget: a failure shown next to the
  sign-in fields in the document that submitted may be one from before the site
  answered, and a page with no sign is only judged, and only settles as unknown,
  once the budget ran out. The 3 s budget, and `WATCH_SETTLE_MS` for a watched
  login's new page, stay as the bound of those readings only.
- When the budget ran out, the reading counts at once when the document has
  loaded. A document still loading is read again once its `load` event fired,
  waited for in the content script as a signal and at most 10 seconds
  (`SIGN_IN_LOAD_WAIT_MS`), and then read afresh, instead of every second up to
  ten times. There is no second reading a second later any more.
- If the document a login completed in shows the recipe's first step again
  within 30 seconds of the completion (`RESULT_CORRECTION_MS`), the login did
  not sign in: its result is corrected, and the tab asks for an account as after
  a refused password (ADR 0021 D), without logging in again and never filling
  that document. Before, that was a logout and the page logged in again (ADR
  0062). The local log gets a `login.attempt` line marked `corrected`, `blocked`
  with `unknown-submit` and the reason `sign-in-shown`, as for a form shown
  again before the login settled, and the badge turns to unsettled.

The agent's choices, not part of the card:

- "The same page" is read as the same document. A new document of the tab that
  shows the sign-in form, as after a redirect, is still a logout, logged in
  again under ADR 0062's limit of two automatic logins per site in 10 minutes. A
  page whose script redirects to the sign-in form only after `load` has no
  signal before it; it was the one case the second reading a second later could
  catch.
- The 30 seconds are the bound of the correction, not a wait: nothing waits for
  them. After them, or in another document, the form showing again is a logout
  as before, so a person who signs out of a single-page site within 30 seconds
  of a Pateat sign-in gets the account question instead of a new login.
- The correction applies to every completion in that document, also one by a
  signed-in marker or the judge, which were never delayed. It does not apply
  while an account switch from the popup runs or waits for its login page (ADR
  0063), nor while the tab holds an account picked for another login; a pick of
  the login being corrected is corrected too. Since 2027-01-01 a
  `passkey` handler that shows there beside a signed-in marker corrects nothing
  ([ADR 0049](0049-start-at-a-later-step.md#amendment-2027-01-01-a-handler-beside-a-signed-in-marker)).
- What the completion already did stays: the login record sent to the service
  (ADR 0055) and the revision's first result code (ADR 0019) keep
  `authenticated`, since the service takes one record per report and has no way
  to change one, so the corrected line carries no times and sends nothing more;
  the completion still counts towards the relogin limit (ADR 0062); and an
  account choice, a detail link or a site pick the completion saved, and "Pateat
  signed in here" (ADR 0007), are not taken back.
- A page after an `advance`, whose next step may still be rendering under a
  header that already names the account (E2) or may be the next sign-in step
  (ADR 0018), a page that may still be exchanging Pateat's passkey answer (ADR
  0034, ADR 0036) and a login on its way to a stop are not read early; they are
  decided once the budget ran out, as before.
- A second factor that the same document asks for after the early completion, as
  a code field shown after a header that already named the account, is left to
  the person: the login has completed, so no handler runs there. Replaced for a
  passkey request on 2026-11-17; see
  [the amendment below](#amendment-a-second-factor-after-an-early-completion-2026-11-17).
- The correction needs the recipe's first step on its own path, as the login's
  start page showed it. A site that answers in the same document with a later
  step and an error, or with the form on another path, is not corrected; such a
  page is a logout as before.

## Amendment: ARIA widgets an attribute names (2026-11-04)

On Notion's signed-in workspace (`app.notion.com/p/risu729/[id]`, judge request
`01a1a699-7657-7032-b880-041dfe7e8b5c` at 12:47 UTC) the judge answered
`unclear`, and rightly: every candidate was a sidebar link named by one of the
person's own page titles, which no marker may hold. The sidebar's fixed items
were never candidates. The owner's Chrome read them at 12:55 UTC: Home, Chat and
Meetings are
`<div role="tab" tabindex="0" id="sidebar-tab-default-home" aria-label="Home">`
(and `…-chats`, `…-meetings`), whose IDs stayed the same after a reload and with
the sidebar collapsed, where the elements stay in the page and visible to
`checkVisibility()`; Library, Connections and "Customise sidebar" are
`<div role="button">` with only an `aria-label`. The description read neither:
it accepted no `role="tab"` element at all, and it locates a `role="button"`
element by its text only on a code page or for the authenticator app's choice.

The owner chose on a decision card at 13:01 UTC (option A) that a signed-in
page's description also offers a shown ARIA widget whose first role is `tab`,
`menuitem`, `menuitemcheckbox`, `menuitemradio`, `treeitem` or `link`
(`markerWidgets` in `apps/extension/src/observation/extract.ts`). It is no
`<a>`, native control or script button and is inside no `<a href>`, and it holds
no `<a>`, control or `role="button"` element, in its shadow tree either, since
such an element is described itself. It is offered only when an attribute names
it as a marker's would (`data-testid`, `data-test`, an `id` or `name`; never an
ID React generated, another load may change or shaped like a render counter,
such as `headlessui-tabs-tab-1`), never by its text, and is drafted as a `link`,
in document order among the page's links and buttons, so it ranks with them by
landmark and counts towards the 48 candidates. Notion's marker is then
`{ "by": "id", "value": "sidebar-tab-default-home" }`.

- The executor does not change: an attribute locator names any element, and a
  marker is read as `shown` once, hidden copies counted, as before.
- It is drafted as a link because the judge's instructions say a password,
  authenticator or passkey button is never a link: a method chooser's tab could
  otherwise be named as such a button, which the executor does not count as
  clickable.
- Only the signed-in page's description offers them; a login page's, an entry's
  and a logout page's descriptions are unchanged. A signed-in page that shows
  only such widgets is now described rather than `no-candidates`, so a watched
  page with them is judged.
- A widget's text is not used, as option B on the card would have, since a
  marker's text is looked up among buttons and links only (`findTargets` with
  `links`), the lookup an account switch and the logout controls share, where a
  menu's or toggle's text would stand in for a link.
- An ID is not checked against the header's words as a link's path is: Notion's
  header shows "Home" and "Customise sidebar", which would refuse
  `sidebar-tab-default-home`. An ID that names the person is left to the judge,
  as a text marker is.
- A generic ID a signed-out page shows too (`tab-overview`) would match there,
  the same weakness as a text marker such as "マイページ".

## Amendment: a challenge is judged again for other inputs (2026-11-06)

On Resend, the page after the password (`resend.com/auth/mfa`) was judged on
2026-11-04 at 10:18 UTC (request `01a1a610-c892-7193-90bd-9ebefad90794`, recipe
revision 2) from a description without its code field: the candidates were Home,
Continue, "Use a recovery code" and "Return to log in". The judge answered
`challenge` and named no code field, so no `totp` handler was kept, and the
path's row kept `challenge`. On 2026-11-06 at 21:06 UTC, in the owner's Chrome,
the same page was described with the field
(`{ "role": "text", "target": { "by": "autocomplete", "value": "one-time-code" } }`),
but the service answered `judged-challenge` from the kept row with no model call
(request `01a1b2af-3322-70a5-98da-4286813ec300`), so the login ended `challenge`
with the six code boxes empty. Nothing would have judged the page again before
the judge prompt or the recipe changed.

A page's judgement row now also keeps a digest of the inputs its description
showed: each fill-role field's and `select`'s role and locator, sorted
(`judgedInputs` in `packages/generation/src/generate/completion.ts`, column
`page_judgements.inputs`). A row kept `challenge` answers `judged-challenge`
only to a description with the same inputs; a description with other inputs, or
any description when the row has no digest (rows kept before this change), is
judged again, takes the day's slot as a `partial` row does, and keeps its own
verdict and digest. Other verdicts are unchanged. A page judged again this way
stays a challenge when no new verdict comes: an undecided model answers
`challenge` and keeps it for the new inputs, and a failed or refused request
puts `challenge` back with the earlier digest, so the next login of the new
inputs judges the page again. Without that the row would be left `unclear` or
without a verdict, which is never judged again for the revision.

- Only inputs count, not buttons, links or text: a page whose button text counts
  down, or a code page sent by email whose judgement keeps no handler by design,
  keeps its answer from one login to the next, so it costs no model call each
  time.
- An input whose locator changes on each load (an ID the extractor does not read
  as generated) gives a new digest each time, so such a page is judged on each
  login, within the recipe's 20 judgements a day.
- Not chosen: judging every `challenge` row again (a model call on each login
  that stops at a step the person takes), comparing the whole description (any
  changing text would do the same), and handing the attempt to a recipe of the
  code page itself, as a page that loads as its own document gets (the recipe of
  revision 2 would keep its stale row, and the handover is a larger change of
  the attempt).

## Amendment: a CAPTCHA after the step (2026-11-07)

On Epic Games (`www.epicgames.com/id/login`) on 2026-11-07, in the owner's
Chrome, the recipe filled the email (`#email`) and clicked Continue
(`#continue`, an `advance`). The site asks for its hCaptcha only once Continue
is pressed: the challenge frame, hidden until then (`visibility: hidden`, so S4
did not hold before the click), opened at 520 by 570 pixels over the email form
and Continue became disabled (seen again in a cloud Chromium on the same day).
The click had run, so nothing was held. The owner's local log shows the rest:
the login started at 12:14:57.937 UTC, and at 12:15:13.252, while the person was
still solving the challenge, the result's budget ran out and `login.state` read
`unknown` (`s1`, `s2` and `s4`, `reshownMiss` `not-submit`), so it settled as
unknown in that document (`login.attempt` `reconciling`, `unknown-submit`, cause
`sign-in-shown`). A login settled as unknown never reads its own document again,
so the password step Epic showed in the same document after the CAPTCHA was
never continued: the owner typed the password, and the login ended `challenge`
at `/id/login/mfa` at 12:21:59 UTC (`login_timings`, recipe
`gen-c60c77ad79bcdc0eb37e347b5f8e153f` revision 1, `personMs` 390541 of 426784).

Once a step's result would settle or be judged, Pateat now first reads the
page's sign-in state. Only a page that still shows the sign-in form (S1) with no
failure next to it (`unknown`) waits. While its top document shows a CAPTCHA
widget (S4) that the person has not solved, that is, no token field of its
service holds a token (`captchaUnsolved` in `login.state`'s answer), the result
is neither settled nor judged: the person solves it. The page is still read
every round as before, so a next step, a continuation's password form (ADR
0018), a rejection marker or a signed-in page that shows meanwhile goes on at
once. Once such a CAPTCHA showed while this result was read, a page that still
reads `unknown` after it closed waits too: the person may have closed the
challenge, or the site may want its button pressed again, and the person's press
is read as after Pateat's own step, as for a held click. A failure next to the
sign-in form (`rejected`) and a sign-in (`signed-in`) decide in the round that
reads them in the loaded document, with or without a CAPTCHA; on the `passkey`
route such a failure waits as `unknown` does, but in a new document after
Pateat's answer (amendment of 2026-11-08 below). A page that moved on otherwise,
as to a code page, gets the step's usual budget again for its answer, and a
reading that fails changes nothing about a running wait. Each wait lasts at most
ten minutes (`CAPTCHA_WAIT_MS`; two minutes, `HELD_CLICK_WAIT_MS`, before the
amendment of 2026-12-19 below) from when it began or changed between the two
kinds, but not while the CAPTCHA shows unsolved (amendment of 2026-12-26 below);
then the login ends `challenge` and is watched. The wait is the person's
time (`personMs`, ADR 0019), and its start is logged as `login.attempt` with the
cause `captcha-shown`. Pateat does not solve CAPTCHAs, press the button again,
or read the token. The wait is kept in memory only: a restarted worker that
reads the same document again starts a new wait there if the CAPTCHA is still
unsolved, logs `captcha-shown` again, and counts the gap of the restart as the
person's time, but it no longer knows a CAPTCHA closed there, so it settles a
form shown after one as before.

- Only the top document's frames count, as for S4; a login in a frame is not
  read.
- A page that shows the form with a CAPTCHA the person already solved (a token
  is there) reads as before, so a widget that stays shown after it passed holds
  nothing.
- A page without the sign-in form is read as before, CAPTCHA or not: a signed-in
  page with a widget in a form of its own is still judged.
- A failure next to the form beside an unsolved CAPTCHA, as a message asking for
  the CAPTCHA, still rejects the login in its own document, as before this
  amendment; only the sign-in form shown again in a new document with a CAPTCHA
  is never rejected.
- Not chosen: pressing the button again once the CAPTCHA passed (a second
  submission the recipe's budget does not cover, and on most sites the CAPTCHA's
  own callback goes on by itself); a longer fixed budget after every click (a
  fixed wait, ADR 0082); reading the watched login's own document again (it
  would undo the rule that a settled document is not read twice for every page,
  not only one with a CAPTCHA).

## Amendment: the inputs' digest reads them as the code rules do (2026-11-07)

Epic Games' and HCP Cloud's code pages were judged `challenge` on 2026-11-07 at
16:26 and 16:29 UTC, and the code rules of the time dropped the code the judge
named (ADR 0027 amendment of 2026-11-07). Their rows kept `challenge` with the
digest of their inputs, so once the rules took those inputs, a later login would
still have been answered `judged-challenge` with no model call and no handler.

The digest of a judged page's inputs (`judgedInputs`) now also holds, for each
input, whether the service reads it as a code input: of a split code
(`splitCodeInputs`), on its own (`isCodeField` or `judgedCodeInput`), or not. A
page whose inputs a change of those rules reads otherwise is judged again once,
as for other inputs; pages the change does not touch keep their answer. Every
row kept before this change holds a digest of the older form, so each page kept
`challenge` is judged again once, within the recipe's 20 judgements a day.

## Amendment: an undecided page completes only after the credential (2026-11-08)

Owner, 2026-11-08 at 02:58 UTC, "likewise, fix everything that is split by
sign-in method for no reason". The amendment of 2026-10-24 let an undecided
answer complete the `passkey` route only once Pateat's answer to its step's
passkey request went back, "since a quiet page before it may be the sign-in page
still". That reason holds on the `password` route too, where an undecided page
completed even after an identifier's Next alone. One rule now applies to both
routes, and to `optional` pages (ADR 0065): an undecided or optional answer
completes the login only once this attempt's credential went back, meaning a
password or TOTP code it submitted (as ADR 0065 already counted it) or Pateat's
answer to its step's passkey request. A path the judge found signed in before
(`judged-signed-in`) needs none, as at a stop (ADR 0036), since the site may
sign the person in after the identifier alone. Before the credential, such a
page settles as `unknown-submit`, as an undecided passkey page did.

## Amendment: a failure after Pateat's passkey answer rejects it (2026-11-08)

The owner was asked on a decision card at 03:45 UTC "When the site shows a
failure in a passkey login, should it be treated the same as a rejected
password?" and chose at 06:39 UTC "treat it the same", whose stated consequence
was "If a failure shows on the new page after Pateat answered with the passkey,
it is credential-rejected. Automatic login stops, and next time Pateat asks for
the account.". The only reason the `passkey` route rejected no credential was
that a failure beside the sign-in form may be older than the passkey answer;
that does not hold for a document that came after it.

On the `passkey` route, a failure now ends the login `credential-rejected`, as
on the `password` route, when it shows in a document other than the one Pateat's
answer to the step's passkey request went to and the one the step ran in, once
that answer went back in this attempt. This covers a confirmed `rejected`
reading (F1 or F2 with S1), the recipe's rejection element, a judge answer
`rejected` and the CAPTCHA wait's decision. A failure in the document the answer
went to, before any answer, or after an answer whose document the bridge did not
report, still ends `challenge` and is watched as before. A passkey answered by
the browser or a phone is not Pateat's answer and changes nothing.

The agent's choices, from a review of the change: a recipe that answers the
page's own request beside its password form (ADR 0034) rejects nothing on this
route as before, so its fallback to the password is never lost to a failure on
another path. A watched login's sign-in form shown again (`reshown`) is read
only after a password submission, never after a step that asked for a passkey,
so a watched `passkey` login still goes on watching such a page. "Another
document" is not checked to be newer than the answer: a document the browser
restores from its back-forward cache keeps its id, and a failure that showed in
it before the answer would now reject.

## Amendment: an undecided page is judged again for other inputs (2026-11-11)

On EPOS Net (`www.eposcard.co.jp`) on 2026-11-11, in the owner's Chrome, two
different pages showed on one path after the sign-in,
`/memberservice/pc/login/login_dispatch.do`: at 11:59 UTC a page asking for the
card's security code in a password input (`#input_pass`, `maxlength` 3; request
`01a1ca79-e6f7-7550-ab15-77d1d15dced2`), and at 12:53 UTC, after the browser's
cookies for the site were cleared, an image puzzle the person drags into place
(request `01a1caab-83a7-7145-b029-559c1e297ce4`). The puzzle's description held
no input and none of its text, so the model gave no answer and the path's row of
recipe `gen-6a05a91fa6e5134fb54971cee509bcab` revision 2 kept `unclear`. A kept
`unclear` answers every later description of the path `already-judged`, which
completes the login unconfirmed (amendment of 2026-10-14), so the security code
page, once it showed again in that revision, would have completed the login
unconfirmed with no model call and no `detail` handler, as the code page on
Resend did under a kept `challenge` (amendment of 2026-11-06).

A row kept `unclear` now answers `already-judged` only to a description with the
same inputs, as a `challenge` row does: a description with other inputs, or any
description when the row has no digest, is judged again, takes the day's slot,
and keeps its own verdict and digest. A request judging it again that fails or
is refused puts `unclear` back with the earlier digest, and so does a request
that throws, as when a database write during the call fails; an undecided model
keeps `unclear` for the new inputs, or `partial` on a description that left out
a disabled field.

- A signed-in page whose inputs change from one login to the next, as one whose
  search box's locator changes on each load, is judged on each such login,
  within the recipe's 20 judgements a day; one judged `signed-in` keeps its
  marker and is not judged again.
- Every `unclear` row kept before 2026-11-06 holds no digest, so each such path
  is judged again once.
- Not chosen: judging every `unclear` row again (a model call on each login of
  an undecided signed-in page) and comparing the whole description (any changing
  text would do the same).

## Amendment: a judgement for each code source of a path (2026-11-17)

On Luma (`luma.com`, issue #1655), one sign-in dialog on one path asks first for
the code the site emailed ("Enter Code", "Please enter the 6 digit code we sent
to …") and then for an authenticator app's code ("Two-Factor Authentication",
"Please enter the code generated by your authenticator app."), each in the same
input (`autocomplete="one-time-code"`, labelled "Verification code"). Both
descriptions have the same inputs, so the emailed code page's row, kept
`challenge` with no handler by design, answered the authenticator page
`judged-challenge` with no model call, and its `totp` handler could never be
learned. The owner chose on 2026-11-17 at 08:49 UTC that Pateat types the
authenticator app's code there ("option 1: enter the TOTP while watching"); this
is the part of that choice about kept judgements.

A page's judgement row is now also keyed by where its code comes from
(`judgedCodeSource` in `packages/contracts/src/authenticator-choice.ts`, column
`page_judgements.code_source`): `codeSourceOf` (ADR 0027 amendment of
2026-11-17) over the page's title and headings, the texts near its first code
field and that field's own label, placeholder and description, giving
`authenticator`, `sent`, or empty when they say neither or both, or the page has
no code field (`isCodeField`). A path's emailed code page and its authenticator
page each keep their own verdict and inputs' digest, so neither is judged again
on each login nor answers the other's. The device's own record (ADR 0040) keeps
the same key.

- Rows kept before this change have an empty code source (migration `0041`), so
  a code page whose texts name one is judged again once, within the recipe's 20
  judgements a day.
- The service reads the page's headings, as the observation carries them; the
  extension reads only the headings around the code field when it checks a
  `totp` handler's page. A page whose other headings name the other source gets
  an empty code source here, which only shares the row a page that says neither
  has.
- Not chosen: adding the code source to the inputs' digest only (the two pages
  would take the one row in turn, a model call on each login whose page has no
  handler, as an item without a TOTP leaves Luma's authenticator page), and
  comparing the whole description (any changing text would do the same).

## Amendment: a second factor after an early completion (2026-11-17)

Context: on `dash.cloudflare.com` at 13:55:29 UTC on 2026-11-17 (build f955756),
the owner's login submitted the password and Cloudflare showed `/two-factor` as
a new document, which asks for a security key. The recipe's signed-in marker was
already shown there, so the login completed `authenticated` at once (the
2026-11-03 amendment), with no `login.state` or `recipe.judge` line. The page's
security-key request came 0.6 s later and named its credentials, so it was read
as a re-verification after Pateat's login in the tab
([ADR 0035](0035-page-kinds-per-site.md#passkey-re-verification)) and handed to
Bitwarden (`passkey.request` `delegate`, reason `confirm-fill`). The same
happened at 13:56:37 UTC from Cloudflare's profile list (build 36a5362). The
owner asked at 13:57 UTC for it to be fixed: "I logged in on Cloudflare, but for
some reason it falls back to Bitwarden's passkey selection screen. Fix it".
[ADR 0027](0027-per-account-login-routes.md) already decided that a security key
asked for as the second factor signs in with no human action (owner, 2026-10-11
12:52 UTC).

Decision:

- A passkey request outside conditional mediation that names its credentials,
  from the same document a login of its tab and origin completed in, less than
  `RESULT_CORRECTION_MS` (30 seconds) after the completion, is that login's
  second factor, not a re-verification. It is answered with the login's item
  only, as during the login (ADR 0027): `loginAccount` names the item for it,
  `passkeyReverification` does not count it, and a login a popup pick started
  still counts as picked for it on a site set to fill only (`explicitlyPicked`,
  ADR 0035). The rule is `secondFactorAfterCompletion` in
  `apps/extension/src/login/runtime/passkey.ts`. Without a matching passkey in
  that item it is handed on as a running login's would be (`login-item-…`).
  Since 2026-12-30 it is also handed on from a page of that document that may
  move money, once something was pressed on another page after the login's last
  step
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)).
- The time of the completion is the stored record's last change, as for the
  correction; "the same document" is the record's document, as for the
  correction. A request of another document, or after the 30 seconds, is a
  re-verification as before.
- The login stays completed: its record, the login record sent to the service
  and the account choice are not changed, and nothing is judged again. Only who
  answers the request changes.

Not chosen (the agent's): withholding the early completion on a page that may
still ask for a second factor (that would need a wait for a request that may
never come, which [ADR 0082](0082-waits-on-signals.md) rules out), and turning
the login back to running (it would undo the account choice and the record
already sent).

## Amendment: a sign-in form kept hidden after the submit (2026-11-21)

Context: on My Digital Connect (`https://www2.cr.mufg.jp/newsplus/`, Real Chrome
on build c2e5468, 2026-11-21 19:45 UTC) the owner's login submitted its last
step and the site loaded a new document on the same path, signed in with its
ログアウト link. That document still keeps the sign-in inputs' copies
(`#webId2`, `#webPassword2` and the detail form's inputs) inside an element
shown with `display: none`. The judge gate counted a route's sign-in input even
hidden, so the page was not sent (`recipe.judge` `not-sent` `sign-in-shown`),
and the login ended `blocked` `unknown-submit` ten minutes later. A marker the
judge could learn there would not have helped either: its `absent` elements, the
route's fields on that path, also counted even hidden (`marker-shown`). The
account the owner chose with "Make it the default" was not saved, since a choice
is saved only once the login is `authenticated` (ADR 0013).

Decision (owner, 2026-11-21 20:02 UTC, "do not count it on a new page" on a
decision card):

- In a new document after the login's own effect step, one other than the step's
  in the step's frame, a route's sign-in input counts for the judge gate only
  when shown (`shown-input`), and a marker's `absent` element counts only when
  shown: one only hidden there is missing. This holds for the completion check
  after a step and for E1 in the sign-in state, the other layouts' markers
  included (ADR 0060) (`afterOwnStep` in
  `apps/extension/src/login/runtime/sign-in.ts`, `hiddenGone` in `markerProof`).
  The step may be any effect step: a submit, an `advance` or a passkey step.
- A page that goes to the judge only because its sign-in input is hidden
  completes the login only on the judge's own `signed-in`: an undecided or
  `optional` answer does not complete it (`recipe.judge` `notCompleted`
  `hidden-field`), since a site may answer a failed sign-in with a new document
  that keeps its form hidden too (agent's addition after review).
- In the step's own document nothing changes: a form that hides itself again
  after a failure there is still the sign-in page. Without the step in memory,
  as after a worker restart, and for E1 before a login's first step, hidden
  elements count as before.
- Watched logins, whose pages are the person's, and markers read at a login's
  start or on another origin after a move keep the earlier rule.

Not chosen (the agent's): counting hidden fields as before, which leaves such a
site `unknown-submit` at every login with no default saved; reading only the
elements inside a hidden handler form as gone, which would be a rule for one
site's layout (ADR 0033).

## Amendment: a hidden sign-in form beside a code input (2026-11-22)

Context: on Reddit (Real Chrome, 2026-11-22 09:20 UTC) Pateat pressed Log In and
the site, a single-page app, stayed on `/login/` in the same document: it hid
its sign-in form and asked for the authenticator app's six-digit code in its
place. The sign-in state read `continuing` (S3, no S1), which should send the
page to the judge to learn a `totp` handler, as the item has a TOTP. The judge
gate counted the route's sign-in inputs even hidden in the step's own document
(amendment of 2026-11-21), so the page was not sent (`recipe.judge` `not-sent`
`sign-in-shown`), and every login ended `blocked` `unknown-submit` ten minutes
later.

Decision (agent's, a fix of the gate against this ADR's own decision for
`continuing`):

- When the reading is `continuing` with a shown input for a one-time code (S3)
  and no CAPTCHA (S4), a route's sign-in input counts for the judge gate only
  when shown, in the step's own document too (`asksCode`, read in `learn` in
  `apps/extension/src/login/runtime/judge.ts`). This holds for watched logins
  too (`watchedCode`), which the amendment of 2026-11-21 otherwise keeps on the
  earlier rule.
- Every other reading keeps the earlier rule in the step's own document,
  including a page that hides its form and shows a CAPTCHA, which may answer a
  failure, and a password page after an `advance`, which still goes to the
  later-step repair of [ADR 0041](0041-repair-stale-recipes.md) section 4.
- A `continuing` page never completes the login on an undecided or `optional`
  answer, so such a page completes it only on the judge's own `signed-in`.

## Amendment: a page with nothing to describe completes unconfirmed (2026-11-28)

Context: UNSW Endeavour (`https://unsw.openacademies.com/Apps/Endeavour/`) is a
single-page app drawn in absolutely placed `<div>`s. With the click layer of
[ADR 0090](0090-click-layers-named-by-overlaid-text.md), its login (Real Chrome
on build 3770253, 2026-11-28 01:54 UTC) pressed "log on" and the site showed its
"Student record chooser" on the same path. That page has no link, no button and
no `role` element, only click layers named "exit", "×" and one row per student
record (name and term), so the judge gate found nothing to describe
(`recipe.judge` `not-sent` `no-candidates`, at 01:54:23, 01:55:23 and 01:56:11
UTC). The login settled as unknown and was watched; a reload showed the first
step again, so the watch was abandoned (`watch-abandoned`, 01:56:42 UTC) and the
tab stayed fill-only (`stopped-login`) until the person picked an account again.
A marker cannot help: the only layers whose text stays the same, "exit" and "×",
show on the sign-in page too.

Decision (owner, 2026-11-28 06:14 UTC, "count it as a success under conditions"
on a decision card: when the sign-in fields are gone after the submit and the
page has no candidate, the login ends as a success without confirmation):

- A page whose description for the judge has nothing in it (`no-candidates`)
  completes the login `authenticated` with `unconfirmed: true`, as an undecided
  page does (amendment of 2026-10-14), when all of these hold
  (`emptyPageCompletes` in `apps/extension/src/login/completion-policy.ts`, read
  in `learn` in `apps/extension/src/login/runtime/judge.ts`):
  - The sign-in state reads, confirmed, no sign (S1 to S5) and no evidence.
  - The attempt's credential went back, as for an undecided page (amendment of
    2026-11-08).
  - The login has no stop before a missing password
    ([ADR 0036](0036-passkey-after-the-identifier.md)), and it is not watched,
    except when its result settled as unknown in this same document (state
    `reconciling`, `settled`, the watch begun in this document): such a page is
    read again once the document says it shows something. When the page missed
    completing only for showing no click layers (`emptyMiss` `layers`), the
    document is asked (`layers` on `login.extract.watch`) to report also once it
    shows only click layers (`describesNothingYet` in
    `apps/extension/src/login/content-dom.ts`); a page that missed for another
    reason is not, so it is not read again for nothing. Any other watched login,
    as one at `challenge` or on a later page, is not completed this way.
  - The page leaves out no field, no radio button, select or text area, and
    nothing that makes its description incomplete (no `gap`, no
    `disabledLeftOut`, no `inputLeftOut`), shows no checkbox, and shows at least
    one click layer named by its overlaid text
    ([ADR 0090](0090-click-layers-named-by-overlaid-text.md), without the hit
    test). The signed-in extractor then marks its refusal `layersOnly`
    (`apps/extension/src/observation/extract-signed-in.ts`). This is positive
    evidence that the page has drawn its content: a bare loader or spinner shows
    no such layer, and a page that asks for a code with a disabled input, or for
    a choice by radio buttons, has a field or choice left out (agent's choice,
    from the code review).
  - The page is the top document the login's own effect step ran in
    (`inOwnStepDocument` in `apps/extension/src/login/runtime/sign-in.ts`), it
    is still on a path of the route's sign-in steps, and none of the route's
    sign-in inputs is found in it, read with every hidden copy counted, as the
    amendment of 2026-11-21 reads them (agent's choice, from the design and code
    reviews). Oracle's "Verify your identity" page described nothing while it
    was still loading, in the same document but on its own path, when the
    amendment of 2026-11-04 to [ADR 0027](0027-per-account-login-routes.md)
    added the re-read of such a page; it keeps that rule. A new document that
    describes nothing may also still be loading, and the correction below does
    not cover a login in a frame. A single-page app that removed its sign-in
    form and stayed on its path, as Endeavour, has moved past it. A hidden input
    whose recipe locator only sees shown elements, as one located by its label,
    cannot be counted.
  - A fresh reading of the sign-in state, taken at once, has loaded on the same
    path and still shows no sign of a sign-in going on.
- The log has `recipe.judge` `not-sent` `no-candidates` with `completed: true`.
  A page that did not complete says why in `emptyMiss`, the first condition that
  did not hold (`reading`, `watched`, `stop`, `unsent`, `document`, `path`,
  `layers`, `fields`, or `again` for the fresh reading). The unconfirmed
  completion keeps the amendment of 2026-10-14's consequences: no account choice
  is saved, the badge shows the unsettled state and no marker is learned.
- Any other page that describes nothing keeps the earlier rule: it is not sent,
  the document is asked to say once it shows something (ADR 0027 amendment of
  2026-11-04), and the login settles as unknown.

Follow-up (agent's, the same day): in Real Chrome on build 05e8c5c (07:44 UTC)
the page was read 4.7 seconds after "log on", before Endeavour drew its chooser
at 07:44:51, so it was not yet a page of click layers. The login settled as
unknown, and the document's report that the page shows something never came,
since the chooser describes nothing. The settled-unknown exception above and the
report of a page of click layers only were added for it, with `emptyMiss` to
tell the conditions apart in the log.

Consequences: on Endeavour a reload after such a completion reads as a logout
and logs in again, within the limit of
[ADR 0062](0062-log-in-again-after-a-logout.md). A single-page app that removes
its sign-in form and, while it answers, shows only click layers on the same path
is completed before its answer. Its answer may be a failure, or a second factor
the judge then never reads, so no `totp` handler is learned or typed there. The
correction of the amendment of 2026-11-03 catches the recipe's first step shown
again in that document within 30 seconds; a failure that shows only a later
step, as the password step of an identifier-first recipe, is not corrected.

Not chosen: reading the click layers of ADR 0090 as markers on the signed-in
page (the stable ones show on the sign-in page too), and leaving the result
unknown (every Endeavour login then ends unknown and the next one in the tab is
fill-only).

## Amendment: a modal dialog in front of a hidden sign-in form (2026-12-09)

Context: on ANA (`https://www.ana.co.jp/ja/jp/`, Real Chrome on build 9220065,
2026-12-09 21:53 UTC, [#1674](https://github.com/risu729/pateat/issues/1674))
Pateat pressed ログイン in the site's sign-in dialog. In the same document and
on the same path, the site closed that dialog, whose inputs (`#member_no`,
`#member_password`) stay in it hidden, and opened another modal dialog,
「会員ログインされる方へ」, that asks to confirm the sign-in with 中止する and
ログイン and a check box 「次回以降、この確認画面を表示しない」. The sign-in
state read no sign (`judge`), but the judge gate counted the route's sign-in
inputs even hidden in the step's own document (amendment of 2026-11-21), so the
page was not sent (`recipe.judge` `not-sent` `sign-in-shown`) and the result
settled as unknown (`unknown-submit`) with no cause on its line. The site's
public page and script, read on 2026-12-09, mark both dialogs `role="dialog"`;
its modal script sets `aria-modal="true"` on the dialog it opens and
`aria-hidden="true"` with `aria-modal="false"` on the others.

Decision (agent's, a fix of the gate against this ADR's own decision for
`judge`):

- When the sign-in state reads `judge` (no S1 to S5 and no evidence), a route's
  sign-in input counts for the judge gate unless it is not shown, its own
  nearest dialog container is closed, and an open modal dialog that does not
  hold it shows (`input-unless-modal`, `closedBehindModal` in
  `apps/extension/src/page/target-state.ts`, read in `learn` in
  `apps/extension/src/login/runtime/judge.ts`). Its dialog container is the
  nearest `<dialog>` or element with the role `dialog` or `alertdialog` around
  it in the flat tree, through slots and shadow roots (`dialogOf` in
  `apps/extension/src/page/text.ts`, and `flatContains` in
  `apps/extension/src/page/shadow.ts` for whether a modal holds it); it is
  closed when it is not shown or is marked `aria-modal="false"`. An open modal
  dialog is one the 2026-10-13 rule reads (`openModals`): a shown element with
  `aria-modal="true"` and the role `dialog` or `alertdialog`, or a `<dialog>`
  opened with `showModal()`. The page closed the dialog that asked for the
  sign-in and asks the person something else in front of it, so it goes to the
  judge. A form hidden outside a dialog is not exempt, as one a page hides after
  a failure while a consent dialog it opened before the submit stays open (from
  the code review). This holds in the step's own document and for watched
  logins, as the amendment of 2026-11-22 does for a code page.
- Such a page completes the login only on the judge's own `signed-in`, never on
  an undecided or `optional` answer (`notCompleted` `hidden-field`, amendment of
  2026-11-21); `optional` ends it `challenge`, and `rejected` ends it
  `credential-rejected`, as on any judged page. A page that asks to confirm the
  sign-in is a `challenge` ([ADR 0065](0065-optional-pages-after-a-sign-in.md)
  decision 1): the login is left to the person, watched
  ([ADR 0027](0027-per-account-login-routes.md)), and nothing is pressed.
- Every other reading keeps the earlier rule, and so does a page with a hidden
  form outside a closed dialog or with no other modal open: in the step's own
  document a form that hides itself again after a failure, or while the site
  answers, is still the sign-in page.
- A result that settles as unknown on a page the gate held back for a route's
  sign-in input it found there, even hidden, names `sign-in-shown` as its
  `cause`, as one that shows the input (S1) does (`unjudged` in
  `apps/extension/src/login/runtime/reconcile.ts`).

Not chosen (the agent's): reading a shown input behind such a modal as not shown
for S1 too, which would change the failure rules F1 and F2 on a page that shows
its failure in a modal in front of the form; a hit test at the input's center,
as a hidden input has no box; lifting the rule for any hidden input while any
modal dialog is open, the first version of this fix, which also sends a failure
page whose form hides outside a dialog; and counting no input inside a closed
dialog when no other modal is open, which would change the owner's rule of
2026-11-21 for watched logins.

Consequences: the person's own press of the confirmation's button does not
complete the login. ANA signs in in the same document, on the same path, without
a new document, and the watch reads only a new document, another route (ADR 0027
amendment of 2026-10-25), a page that described nothing (amendment of
2026-11-04) or a changed code field (amendment of 2026-11-17), so it does not
read that page again. A later page of the site keeps the closed sign-in dialog
with its inputs hidden, which a watched login still counts, so without E1 or E2
that page is not sent to the judge either. Both are left to the owner, who
decided them on 2026-12-10 (amendment below).

## Amendment: a closed sign-in dialog (2026-12-10)

Context: after the amendment of 2026-12-09, a login on ANA
([#1674](https://github.com/risu729/pateat/issues/1674)) ends `challenge` on the
site's confirmation of the sign-in and is watched
([ADR 0027](0027-per-account-login-routes.md)): the person goes on by hand. Its
two consequences kept that watch from ever completing once the person pressed
ログイン in the confirmation. The site signs in within the same document, on the
same path, so nothing read the page again; and a page that keeps the closed
sign-in dialog with its inputs hidden, in that document once the confirmation
closed or in a later one whose static HTML holds the dialog, has no other modal
open, so the hidden inputs still counted and the page was not sent to the judge
(`recipe.judge` `not-sent` `sign-in-shown`). The owner chose
"a closed input frame does not count" on 2026-12-10.
Its first version, merged in #1976, read the rule for watched logins only. A
real-Chrome check of that build the same day (at 04:00, a fresh tab, signed out)
showed the step's own page signed in, its sign-out button and member bar shown,
with no confirmation at all (the person may have chosen not to see it again):
`login.state` `judge`, then `recipe.judge` `not-sent` `sign-in-shown` and
`unknown-submit`. The document then held the sign-in dialog, the confirmation
and the two-step dialog (`#login-modal`, `#login-confirm-modal`,
`#two-step-verification`), all closed (`aria-hidden="true"`, not shown), with
the member number, password and login button hidden but not disabled in the
first; the login was not watched yet and no modal was open, so the rule of
2026-12-09 counted the inputs. What tells the two states apart is the page, not
the watch, so the rule below is read for every login. All of it is a general
page rule ([ADR 0033](0033-no-site-specific-features.md)); ANA is the example
that showed it.

Decision (owner; the parts marked as the agent's are its design within that
decision):

- On a page whose sign-in state reads `judge`, watched or not, a route's sign-in
  input counts for the judge gate unless it is not shown and its own nearest
  dialog container is closed, whether or not another modal dialog is open
  (`input-unless-closed-dialog`, `inClosedDialog` in
  `apps/extension/src/page/target-state.ts`, read in `learn` in
  `apps/extension/src/login/runtime/judge.ts`). The dialog container and when it
  is closed are as in the amendment of 2026-12-09 (`dialogOf`: not shown, or
  marked `aria-modal="false"`). This replaces that amendment's rule for the
  gate. Such a page completes the login only on the judge's own `signed-in`
  (`notCompleted` `hidden-field`, amendment of 2026-11-21), never on an
  undecided or `optional` answer, as a failure that closes its dialog may keep
  the form hidden in it; `challenge` leaves it to the person, watched, and
  `rejected` ends it `credential-rejected`. Nothing else changes: an input
  hidden outside every dialog still counts, as a failure page may hide its form;
  an input that shows always counts; in a new document after the login's own
  step only a shown one counts, as before (amendment of 2026-11-21); and the
  other readings keep theirs (`unknown` and `rejected` are never sent, and a
  `continuing` code page keeps the rule of 2026-11-22).
- Where a route's sign-in input is one element hidden in a closed dialog on such
  a page (`closedDialogField` in `learn`: the gate's own reading, or in a new
  document after the login's own step a reading with
  `input-unless-closed-dialog`) in the tab's top document, and an open modal
  dialog that does not hold it shows (a reading with `input-unless-modal`, the
  rule of 2026-12-09, which now serves only this), the page is asked, as a page
  that described nothing is (ADR 0027 amendment of 2026-11-04), to say once one
  of the modal dialogs open then closes: `login.extract.watch` with `modals`,
  answered by `login.document.described` (`watchDescribed` in `judge.ts`,
  `modalsStillOpen` in `apps/extension/src/login/content-dom.ts`). It is asked
  after the page was described and before the judge's answer, so a press of the
  person's while the judge reads the page is not missed, and it reports at once
  when no modal dialog is open by the time it is asked. It records the modal
  dialogs open when it is asked and waits for one of those to close: if the
  confirmation already closed by then and another, unrelated modal dialog is
  open, it waits for that one instead, which the person may never close, and the
  page is then read again only on a later document or route of the watch; that
  wait is still bounded by the watch's time as below. The document checks at
  each change of the page ([ADR 0082](0082-waits-on-signals.md)), never on a
  timer, for at most the watch's time left (10 minutes, `WATCH_MS`, less the
  time since the watch began, or all of it before one). Once the report comes
  while the login is watched, the page is read once more as the tab's next page,
  in the document the watch began in too, and judged as the watch's pages are; a
  report that comes while the page is judged is read once that reading ends with
  the login watched. One document is asked at most `DESCRIBED_WATCHES` (3) times
  in all, for nothing to describe and for a modal together. The asking and the
  report live in the service worker's memory, as for a page that described
  nothing: a worker restart forgets them, and the page is then read again only
  on a later document or route of the watch, which fails closed.
- (The agent's design.) Every page with `closedDialogField` goes to the judge
  with `rejudge`, watched or not, unless the words around its code field say
  where its code comes from (`judgedCodeSource` not empty, ADR 0027 amendments
  of 2026-11-17 and 2026-11-22), as a two-step dialog open in front of the
  closed sign-in dialog does (ANA's page holds `#two-step-verification`, whose
  plain text code input reads `judge`): such a code page keeps its rule, watched
  or not, since its judgement keeps the `totp` handler a login takes over, and
  the service keys a kept judgement by that code source, so it never answers the
  path's pages without a code field. A code field whose words name neither
  source, or both, has an empty code source, the key of the path's other pages,
  so it goes with `rejudge`. A page beside the sign-in form never has
  `closedDialogField`, since its route input shows. A page whose signed-in
  marker shows but does not prove the sign-in (more than one match, or an
  element its `absent` lists is there, as the marker check counts a hidden
  input) is no longer held back as `marker-shown` there, while such a code page
  whose marker shows still is. The flag depends on the page alone, so the login
  keeps no memory of the paths its judge found a challenge on, and a worker
  restart does not change it. A page whose route inputs are not hidden in a
  closed dialog (shown, hidden outside every dialog, or in several copies) or
  that is off the route's sign-in paths never carries it. Where the route's
  hidden inputs could not be read, one read unusable under the closed-dialog
  rule (the gate's reading, or in a new document after the login's own step one
  asked then), a passkey button aside, counts as in a closed dialog, so such a
  page is never judged and kept without the flag; that reading is also unusable
  for a disabled input or a target that is no input, which errs toward the
  strict path, judged afresh and completing only on `signed-in`.
- The service judges a request with `rejudge` afresh, for that login only
  (`judgeCompletion` in `packages/generation/src/generate/completion.ts`): the
  recipe's markers do not make it `not-judgeable` (the route's fill fields still
  do, and on a sign-in path its sign-in targets); no kept row answers it,
  whatever its verdict; the model is called; and nothing of it is kept: no
  `page_judgements` row is written or changed, no handler or marker is learned,
  and no recipe revision is written. A `signed-in` answer on a page that still
  shows the login's own elements is refused as `invalid-output`, as without the
  flag. A stop's page and a page beside the sign-in form, judged for a handler,
  ignore the flag.
- Nothing is kept because such a path shows two states: ANA's confirmation of
  the sign-in, a challenge, and its signed-in page, on the same path with the
  same inputs. A verdict kept from either would answer the other on a later
  login: a kept `challenge` would answer the signed-in page `judged-challenge`,
  and a kept `signed-in` would answer the next login's confirmation
  `judged-signed-in`, which ends an unwatched login `unknown` instead of
  `challenge`: the settled login is still watched and the modal watch reads the
  page again once the person presses, but that page, on the same path with the
  same inputs, is answered from the kept `signed-in` row as undecided, which
  never completes a page whose form a closed dialog hides. A marker learned
  there would list the path's sign-in inputs as `absent`, which the closed
  dialog keeps, so it would never prove the sign-in either.
- (How these requests are counted, in this bullet and the next, is replaced by
  the
  [ADR 0027 amendment of 2026-12-24](0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20):
  each request counts once, in a table of its own, and requests running at once
  no longer pass the limit together.) It is bounded with the recipe's 20
  judgements a UTC day
  (`JUDGEMENTS_PER_RECIPE_DAY`): the day's count is now the rows judged and kept
  (`judgementsSince`) and the pages judged afresh (`rejudgesSince`), read by
  every judge gate, the SSO judge's too (`judgementsToday` in
  `packages/generation/src/generate/policy.ts`). The kept rows could not count
  these, so the service reuses its request log, which already holds each such
  call with its request for a year: the recipe's `judge` rows of the day with a
  model and `rejudge` in their request (`inference_log`, read in
  `services/api/src/recipes/backend.ts`), with no new table or migration. A
  device without a pairing keeps no log, so it keeps the time of each request in
  its own generation record for a day, before its call (`rejudges` in
  `apps/extension/src/service/device-generation.ts`, `recordRejudge`). The
  service checks for room before it reads the page and again in the gate, in the
  owner's call slot; once the day's judgements are spent, by then or meanwhile,
  the request is answered as without the flag: `not-judgeable` for a marker
  shown, else from the kept row, else `judgement-limit`. A login judges at most
  2 pages after each effect step, counting the steps of the handlers it takes
  over (at most `MAX_ENTERED_HANDLERS`, 4), and 2 in its watch
  (`MAX_JUDGED_PAGES`), so a login with one submit step and no handler sends at
  most 4 such requests, an identifier step before it at most 2 more. One request
  may make more than one model call, as below; every call counts toward the
  recipe's 20 judgements of the day, which bounds them apart from the overruns
  the next bullet names.
- The service's count is of model calls, not requests, and is written once the
  call ended: a request whose refused call goes on to the owner's next
  configured model, or whose fast call goes on at the standard speed (ADR 0014),
  counts once for each, which only spends the day sooner; and requests that run
  at once, up to the owner's call slots (ADR 0018), can each find the same room
  and pass the bound together, as the kept rows' count can, whose row is written
  in `beforeSend` after the gate. The owner's deletion of the request log on the
  manage page (`DELETE /manage/api/request-log`) deletes those rows, so it
  resets the day's count of pages judged afresh; the kept rows' count and the
  owner's spend stops (ADR 0014) still apply.

Why `judge` only (the agent's choice within the owner's decision): both pages of
ANA's case read `judge`, since a hidden input is neither S1 (a shown sign-in
input) nor S2 (a shown password input), so the narrowest rule fixes both. A page
with S1 to S5 shows a sign of a sign-in going on that the closed dialog does not
explain away. An unwatched login's own step may have failed with its form hidden
in a dialog it closed; such a page completes nothing undecided, only on the
judge's own `signed-in`.

Not chosen (the agent's): reading the rule for watched logins only, with a
memory of the paths a login's judge found a challenge on deciding `rejudge`
(`challenged`), which the first version of this amendment did: the real-Chrome
check found the step's own signed-in page held at `sign-in-shown`, and a kept
verdict of that page would still answer a later login's confirmation; exempting
only a watched login's code page, as that version did, which sent an unwatched
login's code dialog in front of the closed sign-in dialog with `rejudge`, so its
`totp` handler was never learned; exempting only an authenticator app's code
page, which would judge a sent code's page afresh each time though its kept row,
keyed by `sent`, answers no other page of the path; removing
`input-unless-modal`, which still tells the modal watch whether a modal stands
in front, where a new reading of the open modals would repeat it; keeping the
verdict of a page judged afresh on the path's row, which made the next login's
confirmation `judged-signed-in`, as above; keying such a verdict apart, which
needs something that tells the two pages apart, and their inputs do not; a table
or column of its own for the day's count, which needs a migration and its own
purge where the request log already keeps each call with its flag (chosen on
2026-12-24, by the ADR 0027 amendment named above); leaving pages
judged afresh out of the day's count, which would let a recipe's logins call the
model without a daily bound; and letting the marker check pass a closed dialog's
hidden inputs as gone, which would complete the login on the marker alone,
without the judge's own `signed-in` the owner's decision requires. Also not
chosen: reading the page again at a set time after the challenge, which
[ADR 0082](0082-waits-on-signals.md) rules out; adding buttons or text to the
digest of a judged page's inputs, which would judge again a challenge page whose
labels change on each login, with a model call each time; a new message for the
modal watch beside `login.extract.watch`, which would repeat its bound, its
per-document count and its way back into the watch; and asking every judged page
in a closed dialog to watch its modals, which would read a page with no modal
open again for any change.

Consequences: a login on such a page completes on the judge's own `signed-in`,
on the step's own page as in the real-Chrome check or once the person's press
signs in, in the same document or a later one, though ANA's signed-in page keeps
the inputs of its confirmation's page (its flight search form) and a marker
learned before shows beside the closed dialog's hidden inputs. Each login on
such a path pays its judged pages' model calls, since nothing of them is kept:
the path's signed-in page teaches the recipe no marker, and a challenge there
teaches it no handler, so a passkey or password button on a page that keeps the
form hidden in a closed dialog is left to the person; a code page whose words
say where its code comes from keeps its rule, and the `totp` handler learned
there is taken over, watched or not. Once the recipe's judgements of the day are
spent, such a page is answered as without the flag, which completes nothing: the
login is left watched, or unsettled. An older service refuses a request with an
unknown field (its schema is strict) with a 400, which the extension reads as
`unclear` (`unexpected-response`), which completes nothing either: a build ahead
of the service only misses the fix, and the service deploys from `main` with it
([compatibility before 1.0](../development.md#compatibility-before-10)).

## Amendment: a challenge is judged again for other labels (2026-12-11)

Status: accepted by the owner on 2026-12-11 at 02:57 UTC, choosing "compare the
label's text too (B1)" on the card "Should a saved challenge judgement be judged
again when a field's label changes?", and implemented. Comparing only whether
each input has a label (B2) and deleting EPOS Net's rows by hand (B3) were the
other options.

Context: on EPOS Net's 本人様確認 page
([#1467](https://github.com/risu729/pateat/issues/1467)), the card security code
input had no label until
[ADR 0016's amendment of 2026-12-11](0016-recipe-generation-trigger.md#amendment-2026-12-11-a-field-named-only-by-its-table-cells-header)
read its table row's header (`セキュリティコード`). The path's row on
`/memberservice/pc/login/login_dispatch.do` was kept `challenge` on 2026-11-11
(judge prompt `03adab48c3cd`, still current on 2026-12-11) from the unlabelled
description. The digest held each input's role, locator and code reading only,
so the labelled description had the same digest and the kept row would have
answered `judged-challenge` with no model call, as Resend's did before
[the amendment of 2026-11-06](#amendment-a-challenge-is-judged-again-for-other-inputs-2026-11-06).

Decision: each input's entry in `judgedInputs`
(`packages/generation/src/generate/completion.ts`) is
`[role, target, code reading, label]`, the label as the description sends it
(already redacted and cut) with every run of digits written `#`, or `null`
without one. A kept `challenge` or `unclear` row answers only a description
whose inputs have the same labels; otherwise the page is judged again as for
other inputs.

- Digits are left out by an agent's choice, after review: a label read by layout
  can be the text before a code input, such as "Expires in 9:58", 「残り 2 回」
  or a sum to solve, and a login page's description redacts only runs of four or
  more digits. A row judged again the same day takes no further slot of the
  recipe's 20 judgements a day, so a label that changed on each load would have
  been judged on every login. (Since the
  [ADR 0027 amendment of 2026-12-24](0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)
  it does take one.)
- A label whose words change on each load is still judged again on each such
  login, and only the recipe's other paths' judgements bound it that day (since
  2026-12-24, the recipe's 20 bound it too).
- Every kept `challenge` and `unclear` row whose description had an input gets a
  new digest once, so each such path is judged again on its next login. A row
  whose description had none, as EPOS Net's puzzle page, keeps its digest.
- The extension's own judge without the service
  ([ADR 0040](0040-running-without-the-service.md)) runs the same code, so its
  rows change digest with the extension's release.
- The digest of an SSO return page (`judgedMarkers`) is unchanged.

## Amendment: a button disabled until a CAPTCHA is solved (2026-12-19)

On Zenn (`zenn.dev/enter`) on 2026-12-19, in the owner's Chrome on build
`80b079b6`, a mailed-code login started by itself in a background tab (ADR
0092). The recipe filled the email at 08:39:00 UTC, and its next step clicks
確認コードを送信, which Zenn keeps `disabled` until Cloudflare Turnstile (a
visible `challenges.cloudflare.com` frame, S4) passes. In a background tab
Turnstile did not finish, so the step's readiness wait missed `not-clickable`
three times (08:39:10.951, 08:39:21.023, 08:39:31.071, each
`structural-mismatch` `elements-timeout`) and the login ended `blocked`
`retry-limit` at 08:39:31.075, 31 seconds after it began. The owner opened the
tab at 08:41, Turnstile passed and the button became enabled at 08:41:08, the
owner pressed it at 08:42:04 and Zenn showed its code input at 08:42:05, but no
login was left to type the code. The popup said "The login did not succeed: the
steps kept failing, and the retry limit was reached." The owner (08:42:59 UTC):
"make it not give up by itself like this while it is waiting for the person",
that is, a login must not give itself up while it waits for the person.

Decision (the owner's ask; the details are an agent's):

- A click step whose button the page keeps disabled (`not-clickable`) while the
  top document shows a CAPTCHA the person has not solved (S4 with no token, the
  same `captchaUnsolved` reading as the amendment of 2026-11-07) is not a failed
  step. Once the step's readiness wait runs out, the click is sent as usual; the
  document finds the one target still disabled beside that CAPTCHA and answers
  `captcha`, as it already did for a pressable button under one, so the form
  stays filled and the click is held for the person (S4). Nothing is retried and
  Pateat never presses the button: the person's press, once the CAPTCHA passed,
  is read as Pateat's own click, and a sent-code step's code wait, registered
  before the click was sent (ADR 0092), takes the code.
- A held click left to the person under a CAPTCHA, and the wait for a result
  while a CAPTCHA shows (amendment of 2026-11-07), last up to ten minutes
  (`CAPTCHA_WAIT_MS` in `apps/extension/src/login/wire/constants.ts`) instead of
  two, the same as a code wait (`CODE_WAIT_MS`) and a watched login (ADR 0027):
  a person who comes back to a background tab some minutes later still finds the
  login waiting. Then the login ends `challenge` and is watched, as before.
  Other held clicks (a handler's or the passkey route's) keep their two minutes
  (`HELD_CLICK_WAIT_MS`), since 2027-01-02 a passkey button's only while the
  site may still take Pateat's answer
  ([ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-pressed-button-that-stays-after-the-answer-2027-01-02)).
  The site's own wait (`SITE_WAIT_MS`) is unchanged: these waits are the
  person's time, which it does not count.
- The wait is the person's time (`personMs`, ADR 0019), as any held click's is.
- A disabled button with no unsolved CAPTCHA beside it, a list's click (a
  chooser) and a fill step still fail and are retried as before (#1139). A
  button that a selector matches more than once is not held either, nor an
  element that is not clickable for another reason than `disabled` or
  `aria-disabled="true"`. A button left to the person this way is never pressed,
  even when the CAPTCHA passes while the click's checks run.
- Not chosen at first: pressing the button once the CAPTCHA passed (S4: the
  person presses it); the owner chose it later the same day, in the next
  amendment; a longer readiness wait for every disabled button (a fixed wait,
  ADR 0082); bringing the tab to the front to let the CAPTCHA run (the owner's
  decision of 2026-12-18 in ADR 0092 that a login runs in the background).
- A code wait is registered before the click is sent, so a person who takes
  almost all of the ten minutes to solve the CAPTCHA leaves the code wait only
  its rest; a code that comes after the code wait ended is not typed, and the
  login is watched as before.

## Amendment: a CAPTCHA that passes by itself (2026-12-19)

The owner's Chrome on build `4758de11`, 2026-12-19: a Zenn login started at
12:33:02 UTC in a tab that was not shown, and its send button was left to the
person beside an unsolved Turnstile at 12:33:14 (`captcha-shown`). Turnstile
passed by itself at 12:37:15 while the tab stayed hidden, and the button became
pressable, but nobody was at the tab: the button was disabled again at 12:42:05
(likely the token expiring) and the login ended `challenge` at 12:43:14, ten
minutes after its wait began. The owner (decision card, 13:08:33 UTC): Pateat
may press the button once the CAPTCHA passed by itself; and (13:08:59 UTC) "it
may press the button if it passes in the background, but I mean that if it does
not pass, it should wait for the person to step in instead of ending in an
error, and carry on after that".

Decision (the owner's choice; the details are an agent's):

- While a click is held for the person under a CAPTCHA (S4,
  `run.heldForCaptcha`), each round of the held wait reads the page and whether
  the tab is hidden (not its window's shown tab, or in a minimized window). A
  CAPTCHA passed by itself only when the wait's last unsolved reading was in a
  hidden tab and it reads passed (`login.state` reads no unsolved CAPTCHA: a
  token is there, or the widget went away) with the tab still hidden: one passed
  where the person can see the tab, as a checkbox they tick, is theirs to press,
  and so is one whose tab was hidden only after it passed (the amendment of
  2026-12-24 drops this hidden-tab reading). Then, once the
  click's target shows on the step's path as one pressable element
  (`clickable`), the login goes back to that click with `CAPTCHA_PASSED`, and
  its steps press it as any click: readiness, settings, the form's destination
  and the content's own checks run again, and a sent-code step's wait registered
  before the first click is kept.
- Once per login (`captchaPressed` in the attempt record). The click left to the
  person counts as submitted, as the person's press would have, so
  `CAPTCHA_PASSED` adds one submission to the login's budget (`maxSubmissions`,
  at most `MAX_ATTEMPT_SUBMISSIONS`) for Pateat's own press. The person's time
  ends there (ADR 0019).
- A CAPTCHA that comes back, or one that never passes, is left to the person as
  before: the login waits up to ten minutes for their press and goes on after
  it; one that comes back as Pateat presses starts a new wait of up to ten
  minutes. A second pass is never pressed by Pateat. A login the machine would
  not take back, as one whose budget is already at its cap, keeps waiting for
  the person.
- A CAPTCHA after the step (amendment of 2026-11-07) is not pressed again: there
  the click already ran.
- The exhaustive walks of the attempt's events send `CAPTCHA_PASSED` in one walk
  of its own (a fill, then a click), so the other walks keep their size.

## Amendment: a CAPTCHA the person solved (2026-12-24)

The owner's Chrome on release build `9e7bc41`, 2026-12-24: a Zenn login after a
sign-out pressed 「確認コードを送信」 at 03:52:50 UTC, and the button was left
to the person beside an unsolved Turnstile (`captcha-shown`). The owner ticked
the checkbox with the tab in front and it showed Success, but Pateat did not
press the button: the amendment of 2026-12-19 left a CAPTCHA passed in a shown
tab to the person. The code was sent only at 03:59:30, after the person had
waited. The owner (03:54:49 UTC): "on Zenn I ticked it, but the confirmation
code was not sent automatically", read with their words of 2026-12-19 ("I mean
that if it does not pass, it should wait for the person to step in instead of
ending in an error, and carry on after that"): the login should go on by itself
once the CAPTCHA passed, whoever passed it.

Decision (the owner's ask; the details are an agent's):

- A CAPTCHA passed counts the same whether it passed by itself or the person
  solved it, and whether the tab was hidden or shown: once the held wait read it
  unsolved and then reads it passed, and the click's target shows on the step's
  path as one pressable element, the login goes back to that click with
  `CAPTCHA_PASSED` as the amendment of 2026-12-19 describes. The hidden-tab
  reading is gone.
- Everything else of the amendment of 2026-12-19 holds: once per login
  (`captchaPressed`), one more submission in the budget, a CAPTCHA that comes
  back or never passes left to the person for up to ten minutes, and a login at
  its budget's cap left waiting.
- The person may press the button themselves as soon as they solved the
  CAPTCHA, now that the tab may be in front of them. Pateat does not press, for
  the rest of the wait, once the person pressed the form's submit button or
  pressed Enter in it in the login's document after the wait last read the
  CAPTCHA unsolved: the trusted step of the amendment of 2026-11-17 to ADR 0034,
  read only in the top document and only on a form holding a shown identifier
  or password input that is not empty. A press made while the CAPTCHA was still
  unsolved sent nothing the site took and does not count. The step is read
  before Pateat looks at the button and again just before the login goes back
  to the click. A press that hides the button, disables it, moves the page or
  resets the CAPTCHA ends or keeps the wait as before (ADR 0019). Not seen: a
  press in the short time between that last reading and Pateat's own click, a
  press of a control that is not the form's submit button, and one on a form
  without such an input.

## Amendment: say that the form still shows (2026-12-24)

On 2026-11-06 the vault held a wrong password for `id.obc.jp`
([#1319](https://github.com/risu729/pateat/issues/1319)). The site answered with
its sign-in form and an error Pateat does not recognise, as text without
`role="alert"`, `aria-live` or `aria-invalid`. The page stayed `unknown`, the
login was watched for ten minutes, and all that time the popup said only that
the result was not known.

Decision (the owner's choices on 2026-12-24, 14:17 and 14:18 UTC, from options
an agent compared; the details of when it shows are an agent's):

- Only what the person reads changes. When a login on the `password` route
  settles as `unknown-submit` on a page that shows a sign-in field (S1) and no
  other sign (none of F1, F2, S3, S4, S5 or E1 to E3; a numeric account field
  that looks like a code input is no S3 here), the popup says at once: "The
  login could not be confirmed: the sign-in form still showed after submitting.
  Check the username and password saved in the vault item." So does a completion
  corrected by the form showing again
  ([amendment of 2026-11-03](#amendment-read-the-result-at-once-and-correct-it-2026-11-03)).
  It stays where the tab asks for an account and after the watch ends, until a
  later page of the login reads otherwise, the login gets another result or
  another one starts (`formShown` in `apps/extension/src/login/badge.ts`).
- The login itself goes on as before: it is watched for ten minutes, so one that
  succeeds late still completes, or its tab asks at once when a new document
  shows only the form again. Ending it as `credential-rejected` on any new text
  beside the form was not chosen: "Signing in…" or a maintenance notice would
  end a login that is still going on, and stop the code step after it.
- A page that only keeps the form hidden is not described this way, though the
  log names the same cause (`sign-in-shown`). Nor is a passkey, an SSO or a
  sent-link login, which typed no saved password.
- When Pateat submits again does not change. The tab and the site's other tabs
  ask or wait as before ([ADR 0021](0021-account-choice-outside-settings.md) D,
  [ADR 0062](0062-log-in-again-after-a-logout.md)), and once the tab is closed
  or the watch ended, a new tab may submit the saved password again. Remembering
  a refused password on the device until its vault item changes was offered and
  not chosen.

## Amendment: a marker on a page that asks for a one-time code (2026-12-24)

Context: ゆうちょダイレクト
([#2256](https://github.com/risu729/pateat/issues/2256)). After the password it
asks where to send a one-time code (`/tp1web/pc/U990102SCR.do`, headed
「ワンタイムパスワード送付用メールアドレス選択」, with one radio button and
「次へ」) and then for the code (`U990202SCR.do`, heading
「ワンタイムパスワードの入力」, a text input of 6 characters). Both pages show
the 「ログアウト」 link of the signed-in pages, which the recipe on
`direct3.jp-bank.japanpost.jp` had learned as its signed-in marker. In the
owner's Chrome on 2026-12-24 at 14:08:01 UTC the login therefore ended
`authenticated` on the first page, without a judge request, and the code page
was never read. On `direct2`, whose recipe has no marker, the same page was
judged `challenge` and watched. Of the 136 stored recipes with a marker, this
was the only one found whose marker was among the elements of a page judged
`challenge` for it (51 have such a page in the request log).

Decision (the owner asked for ゆうちょ's login to be fixed; the details are an
agent's):

- A page asks for a one-time code when a shown `h1` to `h3` heading names one
  and asks to choose where or how it is sent, or asks to enter it while an input
  it may go in shows (`codeHeading`, `mayHoldCode` and `asksForCode` in
  `packages/contracts/src/code-step.ts`). The words are per language, never per
  site. A heading about another task, such as changing or setting up the
  destination, does not count, nor do "security code" and "confirmation code",
  which a card and an order have too. The page's title does not count: a
  single-page app may keep the code page's title once signed in. The input may
  be a plain text or masked one, which the amendment of 2026-11-22 to ADR 0027
  keeps out of S3 as it is a search box on many pages; here the heading narrows
  it.
- While a login runs, a signed-in marker shown on such a page proves nothing:
  the document answers it `unusable` (`signingIn` on `login.observe`). That
  covers the completion check after a step, E1 and a watched login's pages.
  Where no login runs, as at a page's start (ADR 0049) or for the `signedIn`
  hint (ADR 0035), markers are read as before.
- Such a page shows S3, so a page on another origin the tab moved to (ADR 0022)
  and an SSO return page (ADR 0085) that ask for a code are read as any page
  with a code input there. Without another sign it now reads `continuing`
  instead of `judge`, so an undecided answer leaves it to the person rather than
  completing the login unconfirmed.
- The service judges such a page though a marker of the recipe is on it, and
  keeps its verdict and handlers as usual (`observationAsksForCode` in
  `judgeCompletion`).
- The marker stays in the recipe: it is right on the signed-in pages, and a
  later login still completes there without a model call.

Not chosen:

- Removing the marker once the page is judged `challenge`: a running login takes
  over only a revision that extends its own (ADR 0027), and the judge would name
  the same link again on the next signed-in page.
- Refusing sign-out links as markers: they are the best evidence on most sites.
- Letting any S2 to S5 sign refuse a marker: a signed-in page may hold a short
  numeric input or a password form of its own.

Known limits:

- A signed-in landing page with such a heading and input, as one that asks to
  verify a phone number, no longer completes on its marker. A login not watched
  yet has it judged once, and later logins that land there end `challenge`,
  watched; a watched login does not judge a page with S3 and stays watched until
  another page completes it or its watch ends.
- A page that asks for the code only outside its headings, or in words not
  listed, is still taken as signed in when it shows a marker. So is a page that
  draws its sign-out link before its heading.

## Amendment: an email form hidden by the `sent` route's press (2026-12-24)

Context: on `platform.claude.com`
([#2049](https://github.com/risu729/pateat/issues/2049), the owner's Chrome,
2026-12-23 20:30 UTC) a login on the `sent` route
([ADR 0092](0092-codes-and-links-sent-to-the-person.md#the-sent-route)) typed
the address and pressed "Continue with email". The site keeps the URL and the
document, hides the container of its email form (`display: none` and `inert`,
with `#email` still inside) and shows "To continue, click the link sent to …".
The judge gate counts a route's sign-in input even hidden in the step's own
document (amendment of 2026-11-21), so the page was not sent (`recipe.judge`
`not-sent` `sign-in-shown`), its `link` handler was never learned, and the login
opened no link.

Decision (owner, 14:37 UTC, on a written proposal; the parts marked as the
agent's are its design within that decision):

- In the document of the `sent` route's own press, a route's sign-in input
  counts for the judge gate only when shown (`shown-input`); one that shows,
  disabled or not, still keeps the page the sign-in page. The document is the
  press's own only while no handler of the login ran, as one that types the sent
  code submits more than the address (`onSentPage` in
  `apps/extension/src/login/runtime/sent-route.ts`). It holds for a watched
  login too, and not once the press is forgotten, as after a worker restart
  (the agent's).
- Nothing completes the login on such a page, since only the address was
  submitted: not an undecided or `optional` answer, as on every page whose form
  is kept hidden, and not the judge's own `signed-in` either, which counts as
  undecided there (`addressOnly` in
  `apps/extension/src/login/completion-policy.ts`, logged as `recipe.judge`
  `notCompleted` `hidden-field`). The other answers keep their meaning:
  `challenge` leaves the page to the person or takes over the handler learned,
  and `rejected` ends the login.
- (The agent's.) The judge request says so with `addressOnly`, only for such a
  page (the route's sign-in input hidden, or not readable, in the press's own
  document) and only on the `sent` route, and `recipe.judge` logs the flag on
  the device. Without it the service kept a wrong `signed-in`: its marker then
  showed beside the hidden input on each later login, which held the page back
  as `marker-shown`, so the `link` handler was never learned. Of such a page the
  service (`judgeCompletion`) keeps:
  - a `challenge` with its handlers (`link`, `sent-code` and the others), as
    without the flag;
  - no marker, and of any other answer (`signed-in`, `rejected`, `optional` or
    an abstention) no verdict: the row is left `unclear` without inputs, or as
    the `challenge` it was, so that answer never stands for a later page and the
    next login's is judged again. The login still gets the answer.
- (The agent's.) The page's judgement has a row of its own (the judge's prompt
  version with `-address-only`), as a stop's page has. A verdict kept for
  another page of the path, such as a password login's or a page that took its
  form out, never answers it, whatever it is, nor does its own answer theirs.
  Only a `challenge` kept for such a page with the same inputs answers it
  (`judged-challenge`), which leaves the login to the person. Each login whose
  page stays undecided costs a judgement, within the recipe's 20 a UTC day. A
  request that failed leaves its row unanswered, as on every page (for ten
  minutes since the amendment of 2026-12-25).
- (The agent's.) A form hidden in a closed dialog on a page with no sign gets
  both `rejudge` and `addressOnly`, and `rejudge` decides: the page is judged
  afresh with nothing kept (amendment of 2026-12-10), so such a site's link page
  is not learned. Once the day's judgements are spent, it is answered as one
  with `addressOnly` alone.
- (The agent's.) A marker the recipe already has, learned on another page, that
  shows on such a page still keeps it from the judge (`marker-shown`).
- (The agent's.) In that document, on a sign-in path of the route, the username
  in the header or navigation (E2) is no evidence and is not read, whether the
  form is hidden or gone: such a page names the address to say where the link or
  code went. A login that stops before its missing password leaves it out for
  the same reason ([ADR 0036](0036-passkey-after-the-identifier.md)). A marker
  the recipe learned (E1) still counts, with its `absent` inputs counted even
  hidden there.

Unchanged: every other route, so a password form that hides itself in the step's
own document is still the sign-in page; a new document after the press
(amendment of 2026-11-21); and a page that took its form out instead of hiding
it, which went to the judge before and completes on the judge's own `signed-in`.
A login held on the page completes as before on a later page: a new document, or
the same document routed in place to a path that is no sign-in path of the
route, goes without the flag.

Compatibility: as
[before 1.0](../development.md#compatibility-before-10), an
extension and a service of different builds need not work together. A service
without the flag refuses the request whole (400, as with `rejudge`), so nothing
wrong is kept: the login gets `unclear` (`unexpected-response`), completes
nothing, and learns no link page until the service is updated. An extension
without the flag never sent such a page (`sign-in-shown`).

Not chosen (the agent's): reading the rule for every route, as a password form
that hides itself after a failure would then go to the judge, which the owner's
decision of 2026-11-21 keeps out; keeping a wrong `signed-in` as `unclear` with
the page's inputs, which would answer `already-judged` for the revision and
block the `link` handler as the marker did; letting `rejudge` keep the handlers
of a page with both flags, as a `link` handler has no element and would hold the
signed-in page that such a path also shows; and refusing `signed-in` on a page
that took the form out too, which would change pages the decision does not name.

## Amendment: a failure after only the address was sent (2026-12-25)

Context: on `platform.claude.com`
([#2049](https://github.com/risu729/pateat/issues/2049), the owner's Chrome,
2026-12-25 03:19 UTC, build
[12094190](https://github.com/risu729/pateat/commit/12094190)) a login on the
`sent` route ([ADR 0092](0092-codes-and-links-sent-to-the-person.md)) typed the
address and pressed "Continue with email". The site's own browser check failed:
the form stayed, with "Couldn't verify your browser. Try again." beside it. That
new alert is F2, so the login ended `credential-rejected`, although no
credential was sent. Its wait for the mail ended with it, and nothing would have
read the page after the person pressed the button again.

Decision (an agent's fix, not an owner decision):

- While a `sent` login submitted only the address (`addressSubmitted` in
  `apps/extension/src/login/runtime/sent-route.ts`: its press ran and no handler
  did), nothing rejects the login, in any document: not a failure beside the
  sign-in form, and a page the judge calls `rejected` ends it `challenge`, as on
  the `passkey` route. An address the site does not know reads the same: Pateat
  cannot tell the two apart without reading the message.
- In the document of the press, a page that still shows the form waits for the
  person once its result would settle, with a failure beside it or none, as a
  page does over a CAPTCHA (amendment of 2026-11-07): it is read every round, so
  the link's or the code's page that the person's own press brings goes on as
  after Pateat's, and the wait for the mail stays. A page with no failure waits
  too, since a slow check shows its failure only after the three seconds a
  submission's result has. Pateat does not press the button again.
- The wait lasts at most ten minutes (`CAPTCHA_WAIT_MS`) in all, also where a
  CAPTCHA beside the form asks again meanwhile, then the login ends `challenge`
  and is watched. A login the person starts in the tab from the popup, as with
  another account for an address the site does not know, replaces the waiting
  one and ends its wait for the mail. The wait counts as the person's time, and
  its start is logged as `login.attempt` with the cause `sign-in-shown`, not
  settled.
- In a new document, or once the press is forgotten, as after a worker restart,
  such a page settles as unknown and is watched, as one with no failure is.
- Once a handler of the login ran, as one that types the mailed code, a failure
  rejects the login as before.

Not chosen: reading the message to tell a failed browser check from an unknown
address (text in any language, ADR 0033); pressing the button again (each press
makes the site send a mail).

## Amendment: a failure sign no longer ends the login (2026-12-25)

The owner had to finish a login by hand after Pateat had stopped in the middle
of it, and wrote at 03:44 UTC (translated): "Even when a login fails, it may
basically do anything except press the sign-in button. And why do we need this
in the first place, when I am often in trouble because the login-failed verdict
is inaccurate?" At 03:57 UTC the owner answered "change it" to the decision card
"Drop the 'failed' verdict and use 'unknown' plus a mark that an error showed?",
whose stated consequence was that Pateat goes on helping with codes and mail for
10 minutes after an error too, and never presses sign-in by itself in any tab.

What the verdict was needed for is that Pateat does not submit a refused
password again, here or in another tab, and does not save the account or values
of such a login. None of that needs the login to end.

- **A mark, not a result.** A failure sign (the recipe's `rejection` element, S1
  with F1 or F2, the judge's `rejected`) and the sign-in form shown again in the
  first new document after the password with nothing else on it (`formAgain`)
  give the result `unknown-submit`, watched for 10 minutes, and the mark
  `failureShown`, which stays for the rest of the attempt. New logins never end
  `credential-rejected`; stored records and the service's history may still hold
  it.
- **Beside a CAPTCHA too.** A form shown again in a new document with a failure
  sign and a CAPTCHA is marked as well. It was left out on 2026-10-12, so that a
  request for the CAPTCHA was not taken for a refused password. The mark says
  nothing about the password. Without it such a login could end `challenge` and
  start once more by itself.
- **At once, when the sign is read:** the tab and the origin's other tabs that
  share its cookies ask for an account (`pateat.login-rejected-asks.v1`,
  [ADR 0021](0021-account-choice-outside-settings.md) D), and fill a page once
  without pressing; the page that showed the failure is never filled again; the
  popup preselects no account; and the links of the details the login typed are
  removed ([ADR 0061](0061-personal-details-during-a-login.md)), as are those of
  a later handler the site refuses. The login no longer holds the origin
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)), and it never starts
  again by itself.
- **While it is watched, it goes on helping:** a later page completes it, asks
  for its one authenticator code, or for the code or link the site sent. The
  document that showed the failure is read no further; the tab's next one is.
  After its last step a login may also enter another handler of its recipe that
  has not run yet for a page after the person's own press, such as a secret
  question, but no `passkey` handler: its button is another way to press
  sign-in. The plan's own steps never run again, also not after such a handler
  (`mayRunStep`), nor does a `password` handler after the password: the person
  presses sign-in. While such a page waits under a CAPTCHA, a login the person
  starts from the popup takes its place.
- **What the person then finishes saves nothing of the failed login:** no
  account choice, no repaired field choice, no detail links and no proof for
  verification pages ([ADR 0035](0035-page-kinds-per-site.md)), since the person
  may have used another account or value. It does not count toward the limit of
  [ADR 0062](0062-log-in-again-after-a-logout.md), and its tab keeps asking
  after a later logout, until it closes or a login is started there.
- **The popup and the icon** keep the failure badge
  ([ADR 0038](0038-login-status-badge.md)), but say that the site showed an
  error and that Pateat does not press sign-in again, not that the site did not
  accept the password. For the form shown again without an error the popup keeps
  its line of [2026-12-24](#amendment-say-that-the-form-still-shows-2026-12-24).
  The log and the service's record name the cause `failure-shown`.
- **Still ended at once:** a hand-off (#1847), which is never watched, and an
  identity provider's login of an SSO flow, which ends `blocked` and cancels its
  flow, since both origins would otherwise stay held.

Not changed: a failure sign on the `passkey` route outside a new document after
Pateat's answer, or after only an address was sent, rejects nothing and is a
`challenge` or a wait as before; the restart after a `challenge` or a code page
left without the mark, the login again after its tab left the origin before a
result was read (ADR 0062), the password after a refused passkey (ADR 0034), and
that a new tab opened after the failed one closed logs in again.

The agent's proposal of only calling the result unknown was dropped after an
independent review: another tab would have sent a wrong password again once the
10 minutes were over. The cost is at most two more judged pages for a login that
failed. Not checked on a real site yet.

## Amendment 2026-12-25: boxes of a code with letters are S3

S3 also reads 4 to 8 one-character text inputs that are every shown field of
their form, as Steam's five boxes for a mailed code with letters
([ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-25-a-sent-code-with-letters-one-box-per-character),
decided by an agent). Such a page read as neither signed in nor a sign-in step,
so an undecided judge's answer could complete the login on it. It no longer
does.

## Amendment: the status of an HTTP error page (2026-12-25)

Yodobashi answered the owner's sign-in with a page that only says "Access
Denied", at 02:54 and 03:54 UTC on 2026-12-25
([#2326](https://github.com/risu729/pateat/issues/2326)). The page shows no sign
and no evidence, and nothing to describe for the judge, so the login settled as
unknown and the popup said only that the result was not known yet. Neither the
popup nor the log told such a page from a slow one.

Decision (an agent's choice, not the owner's): the status is told, and changes
no result. (Since 2026-12-30 it does for a page of another origin that the
login's tab moved to:
[ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in).)

- **What is read.** The content script reports the HTTP status of its document's
  own load (`PerformanceNavigationTiming.responseStatus`, as
  [ADR 0041](0041-repair-stale-recipes.md) reads it) when it is 400 to 599, the
  document shows something and is still on the path it loaded with.
- **When it counts.** Only in the first new document of the login's frame within
  30 seconds of a submission (as `reshown` is), and only when it reads `judge`:
  no sign of a sign-in going on and no evidence of one.
- **What the person sees.** While the result is unknown, the popup says that the
  site answered the sign-in with an error page and names the status, as "HTTP
  403". A failure the site shows, a later page without an error, or a later
  result replaces it. An SSO flow's login at its IdP has no line in the popup,
  so only the log names the status there.
- **What is kept and sent.** `login.state` in the local log names the status
  (`errorStatus`), and the tab's page status keeps it for the popup. The service
  gets neither, and the judge's request does not name it.

Marking such a page as a failure shown (`failureShown`, the amendment above) was
built first and dropped after an independent review: some sites serve every page
of a single-page app with a 404, a bot check answers with an error before it
lets the browser through, and an SSO flow would have ended with its IdP's login.
The login on such a site therefore still runs again on a later visit.

Why a site refuses is not known here, and Pateat does nothing to pass a site's
bot protection. No rule names a site. A status that Chrome hides from the page,
as after a cross-origin redirect, is not told, nor is one after a worker
restart, which forgets the submission's step. Tested on synthetic pages, a real
403 answer in Chromium among them; not checked on a real site yet.

## Amendment 2026-12-25: a code input with a sign-in field's locator

**Problem.** Visit Japan Web shows its login form and the page for the
authenticator app's code on one path (`/main/`), and gives the first input of
both the same ID:

```html
<!-- /main/#/ , the recipe's username field -->
<input type="email" id="textbox01" />
<!-- /main/#/vjwplo010 , the code page -->
<input type="text" id="textbox01" inputmode="numeric" placeholder="認証コード" />
<input type="submit" value="認証" />
```

So S1 held on the code page, the login settled as unknown with the cause
`sign-in-shown`, and the page was never judged (seen on 2026-12-25 at 07:13
UTC). The service would have refused it too (`not-judgeable`), and then the
handler (`step-target`).

**Decision** (by an agent). An input that names itself a one-time code's is no
sign-in field, as one marked `autocomplete="one-time-code"` already was:

- It is a text, tel or number input without `autocomplete` (or with `off`) whose
  own label (`aria-labelledby`, `aria-label` or `label`) or placeholder names a
  one-time code, and neither names anything else: an address, a number, a user,
  a member, a customer, a company, an account, an ID, a login, a PIN, another
  password or sending (`namesCodeInput`).
  「認証コードを受け取るメールアドレス」, "Password or one-time code" and
  「認証番号」, which a bank also gives a member, do not count, nor does a text
  that only stands near the input.
- The extension (`codeMarked`) never counts it for S1 and never types the
  username or password into it. Found by the locator of a field the route fills,
  on a page that shows none of them as a sign-in's, it is S3, also while the
  page disables it, so an undecided judge's answer ends such a page as
  `challenge` and never completes the login.
- The service judges such a page (`codeInputByName`). One text that names the
  code is enough there, since a described label may be a text that only stands
  near the input, and the extension checked the input before it sent the page.
  It also judges a page with an input marked `one-time-code` now, as JetBrains
  Account's.
- A `totp` or `sent-code` handler may take such an input although a route's step
  fills an element with the same locator on that path, but only with a button
  that no step there uses (the recipe format checks this), and it is entered
  only while that input names itself a code's and the route's other fields on
  that path are gone. Otherwise the sign-in form itself would show as the code's
  page. A field that a step fills on another path alone stays refused
  (`step-target`), as a rejected login may show the sign-in form again there.

**Limits.** A code input whose words are not in the list, such as "Security
code", is still read as the sign-in field, and so is one that also names one of
the words above, such as "Verification code" with the placeholder "6-digit
number" or 「メールに届いた認証コード」. A sign-in form with a field of its
own for a code keeps S1 through its other fields.

Tested with synthetic pages shaped like the site's; not yet checked on it.

## Amendment 2026-12-25: an input that names itself a one-time code's is S3

**Problem.** Docker's login
([#2423](https://github.com/risu729/pateat/issues/2423), Lustret's managed
Chrome, 2026-12-25 13:44 to 13:46 UTC) submitted the password on
`https://login.docker.com`, and the tab moved to
`https://app.docker.com/auth/mfa`:

```html
<!-- heading "Two-Factor Authentication", text "Enter the authentication code
     to sign in." -->
<!-- its accessible name, however the page gives it: "Authentication Code" -->
<input type="text" name="code" />
<button disabled>Verify</button>
```

The login was recorded `authenticated` there with no code typed. No reading
found a sign: the input has no `autocomplete` or `maxlength`, and no heading
names a code. By the code, a move right after the password to a page without a
sign completes the login
([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-11-08-one-move-rule-for-every-sign-in-method));
which rule completed this one is not in its log.

**Decision** (by an agent). An input that names itself a one-time code's, as
the amendment above defines it (`codeMarked`), is S3 wherever it is shown and
can be typed in on a page without the login's own sign-in form (S1), not only
when the locator of a field the route fills finds it (`showsNamedCode` in
`apps/extension/src/page/sign-in-state.ts`). So a page that shows one is no
quiet page after a move, and an undecided judge's answer completes no login
there. Right after the password, such a page on the login's own site gets the
code of the login's item
([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site));
any other such move ends `left-origin`, and the code is the person's.

Beside the sign-in form it is no sign: a form that comes back after a refused
password may have a field of its own for a code, and it must still read as that
form, which keeps other tabs from submitting the password again.

The amendment of 2026-11-22 to
[ADR 0027](0027-per-account-login-routes.md) keeps other plain text inputs out
of S3, as a search box or a name field is one on many signed-in pages. That
stays: here the input's own label or placeholder names the code and nothing
else.

**Limits.**

- A signed-in page that shows such an input, as one that sets up an
  authenticator app, no longer completes a login by the page's signs alone:
  after a move the judge's `signed-in` does not complete it, an SSO return
  there is not taken as signed in even with a marker, and a watched login that
  cannot type a code there stays watched.
- An input whose name is only a text that stands near it is still no sign.
- A code page drawn only after two quiet readings, a second apart, still
  completes a login that moved there.

Tested with synthetic pages; not yet checked on Docker, whose log does not say
which rule completed the login.

## Amendment 2026-12-25: a page whose judgement failed is judged again

**Problem.** On `https://vercel.com/login`
([#2292](https://github.com/risu729/pateat/issues/2292), the owner's Chrome) the
judge request for the page that asks for the authenticator code timed out at
12:38 UTC on 2026-12-25. It left the page's row without a verdict, and such a
row answered `judgement-unanswered` for as long as the recipe kept its revision
and the judge its prompt. So the login at 14:46 UTC got that answer in 0.8
seconds with no model asked, learned no `totp` handler, and typed no code. The
row cannot be told from one that is being judged, which is why it answers at
all.

**Decision** (by an agent). A row without a verdict answers for ten minutes from
when its request took it (`judgementFailed`), longer than any request runs and
the time a page tried by the generator is left alone (`ATTEMPT_WINDOW_MS`,
[ADR 0018](0018-recipe-generation-route.md)). After that it counts as no row:
the next login's request takes it and asks the model. The same holds for the
page of an SSO return ([ADR 0026](0026-sign-in-through-identity-providers.md))
and for a device that asks the models itself. A page whose judgement fails each
time costs at most one more request per ten minutes, within the recipe's
judgements of the day; a page judged afresh (`rejudge`) or again for other
inputs has asked on each login before and still does.

What follows from it:

- Once the day's judgements or the spend limit are used up, such an old row no
  longer answers first, so the page is answered `judgement-limit` or its like,
  as a page never judged is, and a quiet page after a submitted credential then
  completes the login unconfirmed.
- Known limit: a Worker stopped between keeping a `challenge` and writing the
  handler it found leaves a page that is judged but has no handler, which still
  answers for the revision.

Not chosen: removing the row as the request fails. A Worker that is stopped
during the call removes nothing, and a page the model fails on would be sent
again on every reload.

## Amendment: a window Chrome may have blocked (2026-12-26)

Some sites open their signed-in screen in a new window after a passkey sign-in
([#2210](https://github.com/risu729/pateat/issues/2210)). Pateat's own press of
the page's passkey button carries no user activation, so Chrome's pop-up blocker
stops that window: the site takes the passkey, its sign-in form and passkey
button go on showing in the same document, and no tab opens. An extension gets
no event for a blocked window. The person fixes it for good by allowing pop-ups
for the site once, or by giving Pateat the optional `contentSettings`
permission, with which it allows them for a short time from its own press
([ADR 0009 amendment of 2026-12-26](0009-install-time-https-site-access.md#amendment-2026-12-26-windows-a-site-opens-at-login)).

Decision (agent change, not confirmed by the owner): the popup gives a hint,
which changes no result and no badge and asks for no permission itself. Nothing
about it is stored: each time the popup asks for the page's status, once a
second while it is open, the worker decides from that moment's state
(`apps/extension/src/login/runtime/blocked-window.ts`).

- **The login.** It took the `passkey` route, has not ended, and Pateat's answer
  to its step went to the document the login still runs in, at least
  `REQUEST_HOLD_MS` (15 seconds) ago, the time a site gets to take one where the
  page's own request was answered
  ([ADR 0034](0034-answer-page-passkey-requests.md)). An SSO flow's login at its
  IdP has no line.
- **No window.** Since that step the login's tab opened no tab, and no tab it
  had opened showed a new page, as a named window that is used again does.
  Chrome names no opener for a popup window, so any popup window opened since
  counts. The login's last step in memory keeps only that one was seen
  (`openedTab`).
- **The page.** It is read then, and only when the two points above hold. It
  shows an input of the sign-in form and neither a sign of another step (S3 to
  S5) nor a signed-in marker of the recipe (E1). The reading is its own
  (`showsForm`): the login's readings check its settings and vault again and end
  it when they changed, which opening the popup must not do. So it reads no
  vault, and looks neither for the username (E2) nor for the return URL (E3) or
  another layout's markers. A failure beside the form (F1,
  F2) does not matter: the site may show its own error about the window.
  The passkey button alone is no form. A modal dialog open without the form in
  it (`modal` in the answer to `login.state`) may ask for an approval on a
  phone, which no other sign shows. A page that is gone or does not answer
  within a second gives the status without the hint, and is not asked again
  until it answered.
- **What the popup says.** "The passkey was sent, but the sign-in form still
  shows. Chrome may have blocked a window the site tried to open: if the address
  bar shows a blocked pop-up icon, allow pop-ups for this site there and log in
  again." It takes the place of the line of a result not known yet, of a login
  that runs, as while the passkey button still holds it
  ([ADR 0027](0027-per-account-login-routes.md)), and of one that waits for the
  site's other step, as after that hold. Under the line of a failure shown, as
  after an answer to the page's own request, it stands as a second line.
- **The other way.** Below it, "Or let Pateat allow windows during its logins,
  in settings" opens that section of the settings page, while Pateat does not
  have the permission. The hint itself reads the same with it.

Not chosen: noting it as the result settles or during the hold. A stored reading
goes on showing after the page signed in in place, and reading the page during
the hold costs messages while nobody looks.

Known limits: a second step that leaves the form in view and shows none of these
signs, such as text beside the form that asks for an approval on a phone, gets
the hint too, which only says what may have happened. So does a passkey the site
rejected with an error beside its form, and a page used again in a popup window
that was open before the login, whose opener Chrome does not name. A worker that
restarted no longer knows where the passkey went, so it gives no hint; Chrome
may stop an idle one half a minute after the hold ended. Tested on synthetic
pages; not checked on a real site yet.

## Amendment: wait while the CAPTCHA shows unsolved (2026-12-26)

The owner's Chrome on build `2de132f1`, 2026-12-26: a Zenn login pressed
「確認コードを送信」 at 11:35 UTC and left the button to the person beside an
unsolved Turnstile. The owner ticked it 19 minutes later. The ten-minute bound
(`CAPTCHA_WAIT_MS`) had run out by then, so the login had ended `challenge` and
was watched, a watched login presses nothing, and the popup said the result was
not known. The owner (11:57 UTC): "Is it hard to just keep waiting in the
background?" and, on a decision card at 12:00 UTC, chose "wait as long as the
page is there": "Removes the 10-minute bound. While the same page shows the
check, it waits, and once it is solved it presses send once. While it waits, no
automatic login starts in the site's other tabs." Then (12:00 UTC): "Don't make
it keep reading for nothing."

Decision (the owner's choice; the details are an agent's):

- **No bound while unsolved.** A click held under a CAPTCHA (amendments of
  2026-12-19 and 2026-12-24) and a result that waits over one (amendment of
  2026-11-07) do not end while the login's document shows the CAPTCHA unsolved:
  a shown frame of a CAPTCHA service (S4) with no token in the service's token
  field, also one the site asks again after Pateat's own press. Once it passes,
  Pateat presses once as before. Once it no longer shows unsolved, the bounds
  apply as before: a held click's from the click but at least ten minutes from
  the last reading that had it unsolved, a result's from when its wait began or
  changed between its kinds, and on the page of the `sent` route's press the
  first bound stays, so a person who solved it late there is no longer waited
  for. Readings that fail keep the wait for ten minutes after the last one that
  read it unsolved, so a tab that went to a page without Pateat's content
  script, as a network error page, ends.
- **The page watches, the worker does not read.** While the CAPTCHA shows
  unsolved, the worker no longer reads the page every half second. It sends
  `login.state` with `captchaWithinMs` (`CAPTCHA_ROUND_MS`, one minute), and the
  content script answers with its usual reading only once the CAPTCHA passed or
  went, once anything else that reading answers changed, as a failure or a
  password input shown beside it, once the person pressed in the page (a trusted
  `click` or `keydown`, so a press made while the CAPTCHA was unsolved is read
  as such), or at the minute's end. It checks the CAPTCHA when the page signals
  a change or half a second passed without one, as every wait of the content
  script does ([ADR 0082](0082-waits-on-signals.md)), and the whole reading at
  most once a second of those; a page that answers at once is read by the worker
  no more often than every half second, as before. So a page left alone is read
  about once a minute, which also catches a signal the page did not give.
- **The worker stays up.** While the page waits, the worker makes no extension
  API call, which is what resets the 30-second idle timeout of Chrome's service
  worker, so `keepAwake` is told that a login waits (`captchaWaits`), as while
  one waits for the site
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)): one cheap API call
  every 20 seconds, no page read.
- **Unchanged.** The site's other tabs do not start a login while this one
  waits, as the owner's card says. A vault or settings change is handled as for
  any running login, and Pateat's own press is authorized again as any step is.
  Pateat still never solves or clicks the CAPTCHA itself: its frame is the
  service's, an untrusted click is not taken as the person's, and a trusted one
  needs the `debugger` permission and is what the service is there to stop.
- **The code's wait goes on too.** The service keeps the login's wait for a sent
  code ten minutes from its registration (`CODE_WAIT_MS`,
  [ADR 0092](0092-codes-and-links-sent-to-the-person.md)), and the wait of the
  `sent` route's press is registered before the press. On the owner's Chrome on
  `a996d77b`, 2026-12-26, Zenn's 「確認コードを送信」 waited from 13:27 UTC
  beside an unsolved Turnstile; the owner ticked it at about 13:59, Pateat
  pressed the button, and the code came at 13:59, but the wait had ended at
  13:37, so the service told fumi the mail was not Pateat's and nothing was
  typed. While the page waits for the person's CAPTCHA, a wait that brought
  nothing yet is registered anew once less than five minutes of it are left
  (`renewHeldWait`), more than a round of the page's wait, so a press just after
  the CAPTCHA passed leaves the code minutes to come, whoever presses; and a
  press finds a wait whose time on the service ran out registered anew instead
  of used again, unless its code or link came already.

Known limits: a tab left open on an unsolved CAPTCHA keeps the login, and the
worker, up for as long as it stays open. A worker that Chrome stops anyway loses
the wait as before. Tested on synthetic pages; not checked on Zenn yet.

## Amendment: back at the start after a robot check (2026-12-28)

[#2524](https://github.com/risu729/pateat/issues/2524), 2026-12-28, Cursor's
sign-in in Lustret on extension 0.7.0: Pateat typed the email and the password
and left the button to the person beside an unsolved Turnstile. The robot check
failed and the page was back at its sign-in, but nothing was typed again. The
login still waited for its result, so the site stayed held, and a second tab
that opened the sign-in page was refused twice (`site-held` at 03:02 UTC,
`origin-busy` at 03:03 UTC). The owner in the issue: "Returning to the login
screen after a failed CAPTCHA should trigger sign-in again, rather than leaving
the user to re-enter the email manually."

On such a page the sign-in options, the email step and the password step swap in
the same document, so no new page tells the worker that the login is over. A new
document did not help either: the login took it for the page after its submit.

Decision (what the owner asked for; the details are an agent's):

- **Which login.** One at a click that met a CAPTCHA the person had not solved,
  whether it still waits for them, Pateat pressed once it passed, or its result
  is unknown since. The login's record keeps that click's step (`captcha`), so a
  CAPTCHA of an earlier step does not count. It runs in the tab's page, saw no
  failure, and does not only fill. A login of an SSO flow is its flow's. The
  `sent` route is left out: the page after its press may show the address field
  again beside the word that the mail went out, and a start sends another mail.
- **What the start is.** The loaded page shows the fields of the recipe's first
  step and none of those the login filled last, as the email step without the
  password input. Where one step filled the whole form, only a new document
  tells. Or it shows no field of the login, and its stored sign-in entry on that
  path can be pressed ([ADR 0031](0031-sign-in-entry-pages.md)), as "Continue
  with email". That counts only for an entry that was not in the page at all
  beside the form, read once while the form showed, since a button in a page's
  header stays there, also where the form's dialog hides it.
- **Everything else wins.** A failure, a password or code input, evidence of a
  sign-in, a passkey request, a dialog in front, or a CAPTCHA without the first
  step's fields means the page is not the start. The next step and the
  signed-in markers are read as before in the meantime. The password form shown
  again in a new document stays a failure.
- **Five seconds** (`CAPTCHA_LEFT_MS`), and every reading in that time must show
  the start. A site may close its form a moment before it goes to the signed-in
  page, and no signal tells that apart from a form that was left, so it takes a
  time. Meanwhile nothing is pressed or settled. So the email step's button,
  which on Cursor's page is the same element as the password step's, is no
  longer pressed as the one the CAPTCHA held, also when an error beside it means
  that the login does not start again.
- **Once.** The login ends (`cancelled`, reason `captcha-left` in the log),
  which frees the site for other tabs, and the document announces itself as a
  new page. The tab then starts again by the rule for a login that ended at a
  challenge ([ADR 0027](0027-per-account-login-routes.md), amendment of
  2026-12-19): once, never after a failure shown, and not with an account the
  person picked. The one entry press per tab in 10 minutes and the form this
  document submitted do not count against that start. A second time the tab asks
  and presses nothing.
- **Later pages.** While the result stays unknown, the tab's next page is read
  the same way, so opening the sign-in page again starts the login again from
  its options. A page that announces the first step itself is only filled, as
  before: it may be the site's late refusal of the password.
- **A form that asks for the CAPTCHA again** is not the start. The login goes on
  waiting there, and the site's other tabs wait too, as the owner chose on
  2026-12-26.

Known limits: once the result settled as unknown, a return to the start in that
same document is not seen, as nothing reads it any more. A site that refuses the
password within those seconds by opening its first step in a new document,
without an error that Pateat recognizes, looks the same as one that dropped the
robot check: the password is then sent a second time, once. A person who goes
back to type another address has five seconds before the usual account is filled
again, as on any visit; the popup offers the other accounts. An entry on another
path than the form is not looked for.

Checked on Cursor's sign-in in Lustret on 2026-12-28 with 0.8.0. At the unsolved
Turnstile the page's "Go back" led to the email step in the same document. The
login ended, and the address and the password were filled again within 40
seconds. After a second "Go back" the tab filled nothing for a minute, and a new
tab of the site could start its own login.

## Amendment: a marker the page showed before the login (2026-12-30)

[#2564](https://github.com/risu729/pateat/issues/2564): a site can show its
sign-out link, which a recipe learned as its signed-in marker, to people who are
not signed in, as in a fixed menu. In the reported login a page showed such a
link before the login. The sign-in form still showed after the submission, so
the result was unknown and the login was watched. When the same page was opened
again, the marker completed the login, and an agent was told that nothing was
left to do although nobody was signed in.

A marker is still the best evidence on most sites, so it is not dropped. What
tells the two cases apart is what the page showed before the login.

Decision (an agent's; not confirmed by the owner):

- **What is remembered.** A page that shows a marker of its origin's recipes
  while nobody is known to be signed in to the site is remembered with that
  marker. Nobody is known to be when no login of the site is signed in or still
  undecided, no SSO flow for it runs, and the page is not the one right after a
  submitted sign-in form or an answered passkey. A page is its origin and path
  without the query. It counts for all tabs with the same cookies, so normal and
  incognito tabs are kept apart. The page is read once each time it announces
  itself and starts no login. Nothing waits for it.
- **What it changes.** On a remembered page, the same marker proves nothing for
  a watched login. That holds for a login whose result settled as unknown and
  for one stopped at a `challenge`, and also for the markers of the recipe's
  other layouts, and when the page opens in a tab that the login's tab opened
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)), as by a link to a new
  tab. Without other evidence the page reads `unknown` (`e1Seen` in
  `login.state`). The judge is not asked, since the page looks signed in to it
  too. The watch goes on, and the popup still says what the login's last other
  page showed. The agent of a managed browser is told it again, as the new page
  withdrew it: `sign-in-shown` or an error page's status once the page was read
  for about 3 seconds, `failure-shown` at once, as on any later page of such a
  login, or nothing ([ADR 0093](0093-recludat-managed-vault.md)).
- **After a CAPTCHA.** A watched login that met one and is
  [back at the start](#amendment-back-at-the-start-after-a-robot-check-2026-12-28)
  on a remembered page, with the sign-in entry beside the marker, ends there
  (`captcha-left`), but the tab does not start again, because the press of the
  entry is refused as `signed-in`.
- **What still completes the login.** The marker on another page, another marker
  on the same page, the username in the page's header (E2), and the return
  target (E3).
- **How long.** Thirty minutes after the page was last remembered
  (`SEEN_MARKER_MS`), compared when the page is read, without a timer. A watched
  login that reads the page does not extend it. A
  confirmed sign-in to the site forgets its pages, since a marker on them may be
  true from then on. So does a sign-out by the popup's account switch, as
  someone was signed in until then. The end of the incognito session forgets its
  pages. At most 64 pages are kept, in session storage
  (`pateat.login-seen-markers.v1`), because the service worker stops between the
  first visit and the login.
- A login that is not watched reads its markers as before, and so does a login
  in a frame.

Not chosen:

- Refusing every marker while a login is watched: most watched logins that the
  person finishes end on one.
- Counting only pages opened after a sign-in form showed: the reported login had
  one in between as well.
- Removing the marker from the recipe: it may be right on the site's other
  pages, and one visit does not show that it is wrong.
- Asking the judge about such a page: it would read the same sign-out link.
- Letting the marker count on a remembered page that the site itself leads the
  tab to from the login's page, as after a sign-in that went through. It needs a
  report of each page left (the Navigation API's `navigate` event) and the
  memory of where it led, which is much code for a rare case. It is also not
  reliable: a navigation that never arrives, or an agent's `location.assign`,
  counts as the site's.

Known limits:

- A watched login that truly succeeds and is led to a remembered page, as for a
  person who was signed in there without Pateat's knowledge before, stays
  unconfirmed for at most the watch time (`WATCH_MS`, 10 minutes), unless other
  evidence completes it. The popup then still says that the sign-in form showed
  and to check the username and password.
- A page can also be remembered although Pateat itself signed the person in,
  once the tab of that login closed and its record is gone. The limit above then
  holds for the next watched login.
- A page that was not opened in the 30 minutes before the login still completes
  it with a marker that it shows to everyone. So does a page whose marker
  rendered only after it was read, and one that is opened in the few seconds
  before the result settles as unknown.

## Amendment: the characters of a picture (2026-12-30)

[#2556](https://github.com/risu729/pateat/issues/2556): the sign-in form of
`gw.sega.jp/gateway/login/` has an ID, a password and, in a list item labelled
「画像認証」, a picture with a text input for the characters it shows. Pateat
filled the ID and the password and pressed the button with the characters still
missing, so the site refused the sign-in. S4 knew only the frames of the three
CAPTCHA services, and the recipe, which maps no slot to such an input, says
nothing about it.

Decision (the ask is the issue's; the details are the agent's choice, not
confirmed by the owner):

- **What counts.** Among the inputs of the form the login is at, a shown,
  writable text input with both a picture and words for it
  (`apps/extension/src/page/picture-check.ts`):
  - The picture is a shown `img`, `canvas`, `svg` or element with a background
    image and no text, at least 50 by 15 pixels and not in a button. It stands
    between the field before the input and the input, after the input where no
    other field follows beside it, or in the input's own label, list item, table
    row or fieldset. An `img` still loading without a size counts too, since the
    button may be pressed before it shows; one that failed to load counts where
    the input's own words ask for a picture's characters.
  - The words ask for a picture's characters (`asksForPicture`, the list the
    codes after a login already use, with "Kaptcha", 「画像に表示」,
    "verification image" and "security code shown"). They stand in the input's
    label, hint, `name` or `id`, or, for an input without a label or hint, in
    the text or the picture's `alt` beside it. Beside a label or hint that may
    be any code's (`allowsCode`, as 「セキュリティコード」), the text counts
    only where it names a picture, letters or characters, not "the code shown"
    or 「表示されている数字」, which a token shows too, and an `alt` only where
    it says CAPTCHA or 「画像認証」. Beside any other label, as 「部署」,
    neither counts.
- **What does not.** A search box, an input marked for a username, an email, a
  one-time code or a card, one whose page says that its code was sent or that an
  app makes it, a card's security code, and an input whose label or hint, or the
  text beside it where these do not ask for the characters themselves, speaks of
  a card or its back, a QR code or an authenticator app. Nor do words of what a
  phone, a token or another device shows, or a site's words on its texts and
  pictures alike, as the footer's 「画像・文字等の無断転載を禁じます」 ("Text
  and images may not be reproduced"): an optional code field in a form around
  the whole page would otherwise hold every sign-in there.
- **Which form.** For a press, the form of the button, when it is a submit
  button or this login filled something in the form. For a button outside every
  form, the forms of the inputs this login filled, or none where it filled
  nothing: a `button` without a type sends no form there. For the page's signs,
  the form with an input the login filled or submitted, or, in a document where
  it did neither, one with a password input; after a press outside every form
  only the inputs it filled say which. A picture in a comment or contact form is
  thus no S4.
- **Empty is unsolved.** While such an input is empty, a click, a press of Enter
  and a button the page keeps disabled are left to the person as under any other
  CAPTCHA, with the same report (`captcha-shown`) and the same waits. Enter is
  left to them also where the page marks the input `required`: its own
  validation would otherwise end the login. When the characters are already in
  at the press, Pateat presses as before.
- **The button stays the person's.** For a service's widget Pateat presses once
  the CAPTCHA passed (amendments of 2026-12-19 and 2026-12-24). A picture has no
  such sign: an input that holds one character may get four more. So once a
  held click's page showed a picture (`captchaPicture` in `login.state`'s
  answer), Pateat does not press for the rest of that wait, also when the
  picture goes. From the first character on, the wait has its bound of ten
  minutes (`CAPTCHA_WAIT_MS`) again.
- Pateat never reads, sends or solves the picture, and never types in its input.
- **Not chosen.** Counting the input's `maxlength` characters to press for the
  person (a site may take fewer); reading the picture's address for a word such
  as `captcha` (sites' own names, not words of the page); words or a picture
  alone, since a footer or a logo has either.

Known limits: a picture in another form or frame than the input, one not yet in
the page or a canvas without a size when the button is pressed, a picture of
digits whose input is labelled as any code's and whose text names no picture,
words in other languages than English and Japanese, a picture described only by
its address, and a fill that submits through the page's own event without a
press, which no CAPTCHA holds back. An input for the characters split into boxes
was not looked at. An optional code field beside a picture is still held where
the text beside it speaks of a picture's characters in a way not known here, as
"Text and image size"; the person can press the button then. Tested on synthetic
pages in Chromium, one built like SEGA's; not checked on the real site yet.

## Amendment: a robot check in place of the page (2026-12-30)

[#2559](https://github.com/risu729/pateat/issues/2559), 2026-12-29, OpenAI's
sign-in (`auth.openai.com`): after the password step the tab moved to
`/mfa-challenge/[id]`, where Cloudflare's managed challenge page answered first,
at the same URL, with no input. The judge was asked about that page and answered
`challenge` without naming a code, the `totp` handler was `not-shown`, and the
login stopped for the person. The check then passed by itself and the six-digit
code page loaded as a new document, but the login no longer typed anything. In
runs without the check the same recipe typed the code.

Such a page says nothing of the login: the site has not answered yet. A page of
the site with a CAPTCHA in it, which S4 was made for, is something else.

Decision (the agent's choice, not confirmed by the owner):

- **What counts.** The document holds the script of Cloudflare's challenge page:
  an inline script that sets `_cf_chl_opt`, or one from
  `/cdn-cgi/challenge-platform/…/orchestrate/`. It also shows no input to type
  in, select or text area. The page's title and words are not read, as they are
  translated. `/cdn-cgi/challenge-platform/` alone is not enough, as Cloudflare
  adds its JavaScript detections (`…/scripts/jsd/`) to ordinary pages, and a
  site's own Turnstile box has neither script. Cloudflare documents only the
  `cf-mitigated: challenge` response header
  ([detect a challenge page](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)).
  A content script cannot read it, and the extension would need the `webRequest`
  permission for it. The two scripts are not documented and may change; the page
  is then read as before this amendment.
- **S4.** The page counts as a CAPTCHA that is unsolved for as long as it shows,
  also once its check passed (`robotCheck` in the answer to `login.state`), so
  what already leaves such a page alone still does.
- **The result of a step.** The login neither settles nor judges there. It waits
  as over an unsolved CAPTCHA (amendment of 2026-12-26): the page tells when it
  changed, and once the step's usual wait ran out the login is logged and shown
  as `captcha-shown`, since the person may have to act. Pateat touches nothing
  in the page. The tab's next document is then read as the page after the step,
  by the next step, the handlers and the judge.
- **The site's answer.** The document that follows the check on the check's own
  origin and path, which the check loads again once it passed, is the first one
  after a submission, not the check itself, however long the check took, so a
  sign-in form shown there again is still a failure. One on another path is not,
  as the person may have opened it instead of the check.
- **The times of a move.** The time the check took does not count toward the 30
  seconds within which a page of another origin
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)) must come, while the
  tab's page is on the check's origin. On any other origin it counts, or a quiet
  page of any site that a person who gave up on the check opens would complete
  the login. The cost: a check of over 30 seconds that leads straight to another
  origin ends the login `left-origin`.
- **Another origin.** A check on the page a login's tab moved to does not end
  the login (`login.move` with `robot-check` and `kept`): the tab's next page is
  read instead. A page that holds the login for a passkey or for the
  authenticator app's code keeps it for as long as a check stands in for the
  page after it. The login's wait for the site, 150 seconds from the step, still
  bounds both.
- **A watched login** reads neither a code nor a sign-in there and stays watched
  for the page after it.
- **An RP page after an IdP**
  ([ADR 0026](0026-sign-in-through-identity-providers.md)) that is only a check
  waits (`rp-return:captcha`) instead of ending the flow.
- **Before a login.** Nothing starts on such a page, as it shows no sign-in, and
  the site's page announces itself. After Pateat pressed a sign-in entry
  ([ADR 0031](0031-sign-in-entry-pages.md)), a check that is still there when
  the press is decided no longer blocks the entry as `no-sign-in`. One that went
  away before it could be read settles nothing: the page after it is checked
  instead.

Alternatives: judging the page and going on with the login once the next page
comes, as after a stop, spends a model call and one of the step's judged pages
on a page that cannot tell anything, and shows the login as stopped meanwhile. A
fixed wait before judging is not a signal
([ADR 0082](0082-waits-on-signals.md)).

Known limits: only Cloudflare's page is known, and robot checks of other
services are read as before. A sign-in form on another path that the site sends
the tab to right after the check is not read as a failure. A check that never
passes keeps the login as an unsolved CAPTCHA does. A check inside a frame that
holds the login counts as the first document after the step. Tested on synthetic
pages; not checked on OpenAI yet.

## Amendment: a sign-in request that the site refuses (2026-12-30)

Status: chosen by an agent for
[#2590](https://github.com/risu729/pateat/issues/2590), not confirmed by the
owner; implemented.

**Problem.** In Lustret on 2026-12-30, UNIQLO's login page sent the sign-in with
a script. The site answered that request with HTTP 429, and the page kept its
form under a message that it should be tried again later. The login settled as
unknown, the agent of the managed browser was told `sign-in-shown`, and nothing
told a site that takes no attempt from a wrong password.

**Decision.** Pateat follows the answers to the page's own requests from the
press that sends the password on, as it does for a passkey button
([ADR 0034](0034-answer-page-passkey-requests.md)). It keeps the status of the
last one that says nothing of what was typed: 429, or 500 to 599. While the page
still shows the sign-in form alone, that status is told as that of
[an error page](#amendment-the-status-of-an-http-error-page-2026-12-25) is: by
the popup, by `login.state` in the local log (`errorStatus`), and to the agent
of a managed browser as `error-page:429`. It changes no result, and the service
does not get it.

- A request counts when a script of the page made it, after the press, to the
  page's registrable site. No URL is kept.
- 401 and 403 are not told. Some sites answer a wrong password so, and the
  caller would take the password for a good one. Such an answer that comes after
  a 429 or 5xx, as to a new try of the person's, takes its place.
- A failure that the page shows says more, so then it is told alone.

**Limits.** A request that has nothing to do with the sign-in, as one for
statistics, counts too when its server fails at that moment. A request to
another site that shares no status is not seen. Nor is one that is answered
after the login settled as unknown, some 3 seconds after the press, as a slow
504 may be. Pateat does nothing to pass a site's bot protection, so a sign-in
that a site refuses to a managed browser stays with the person. Tested on
synthetic pages only.

## Amendment: a code panel over the sign-in form (2026-12-31)

Status: chosen by an agent for
[#2334](https://github.com/risu729/pateat/issues/2334), not confirmed by the
owner; implemented.

**Problem.** Lenovo ID (`https://account.lenovo.com/jp/ja/account/login/`, the
owner's Chrome on build a0542af, 2026-12-31 12:32 UTC) took the password and
asked for a code on the same path, in the same document. The site's script and
styles, read the same day, show how: the password form stays rendered, and an
absolutely placed `<div>` with a white background is laid over it:

```html
<div class="signIn">
  <input type="password" id="inputField" autocomplete="new-password" />
  <button>ログイン</button>
  <div class="popupotp"><!-- position: absolute; inset 0; z-index: 999 -->
    <h2>認証コードの入力</h2>
    <input type="text" id="mfa-fields-code" name="code" />
    <label for="mfa-fields-code">認証コード</label>
    <button aria-disabled="true">提出する</button>
  </div>
</div>
```

The password input counted as shown (S1), so the page was read as the sign-in
page. The judge was never asked, no `totp` handler was learned, and the login
ended `unknown-submit` ten minutes later with the code's input empty.

**Decision.**

- A sign-in input under a panel that asks for a code does not count as shown
  (`behindCodePanel`, read for `shown-input` in
  `apps/extension/src/page/target-state.ts`). It is under one when what a click
  at its centre lands on lies in a part of the page that does not hold the
  input and shows a writable input for a one-time code: one that names itself a
  code's, is marked `one-time-code`, or is a short numeric field or a box of a
  split code whose label names no other value, as "ZIP code" does. A covered
  password input is no shown one for S2 either. The code's input must be one S3
  counts, so a page never loses the form without showing a code.
- So S1 is gone and S3 stands. The page is read as one that hides its form to
  ask for a code
  ([amendment of 2026-11-22](#amendment-a-hidden-sign-in-form-beside-a-code-input-2026-11-22)),
  goes to the judge, and completes the login only on the judge's own
  `signed-in`, as the covered input still counts as a hidden one.
- The page's description leaves the covered input out. The service refuses a
  page that shows a field the recipe fills.
- The first three buttons after a code's field, in the same form or like it in
  none, are described before the header's controls. Lenovo's header alone has
  more links than the 48 controls a description holds, and the button that
  submits the code would be left out.

A layer without such an input, as a loading layer over the form after the press,
changes nothing: the form under it may come back.

**Alternatives.** Counting any covered input as gone would take a loading layer
for a page without the form. Taking a code input beside the sign-in form for S3
would also take a refused password's form with a code field of its own
([amendment of 2026-12-25](#amendment-2026-12-25-an-input-that-names-itself-a-one-time-codes-is-s3)).

**Limits.** In these cases the page is read as before this change:

- the input's centre lies outside the viewport, where a hit test says nothing;
- another layer lies over the panel itself, as a spinner while the code is
  checked or a cookie banner;
- the panel lets clicks through (`pointer-events: none`) or is in a frame;
- the code's field is known only by its length and labelled with a word that may
  name another value, as "Passcode" or 「確認番号」 may;
- the code is split into boxes that take letters, and neither they nor the
  covered form are in a `<form>`.

Buttons under the panel are still described. Where more than three buttons
follow the code's field and the header fills the description, the one that
submits the code may still be left out.

The page does not say where its code comes from, so the item's TOTP is typed
(owner decision of 2026-10-13 in [ADR 0027](0027-per-account-login-routes.md)).
Where Lenovo mails the code, its script shows
「60秒後にコードを再送することができます」 at first, which reads as a sent code,
and no TOTP is typed. Once the count ends, or where the site did not start it,
only the button 「コードを再送する」 is left. A button's words are not read as a
code sent, since an authenticator app's page may offer to send one too, so an
item with a TOTP then has it typed into the mailed code's field: one wrong code.
Tested on synthetic pages with the site's structure; not yet checked on Lenovo
ID.

## Amendment: a page that only reports an error (2026-12-31)

EPOS Net answered a sign-in at 14:02 UTC with a page that only says
「通信エラーが発生しました」 ("a communication error occurred") and links back
to the sign-in page. The judge could answer only that the sign-in failed
(`rejected`), so the login was marked `failureShown`. The tab and the site's
other tabs then asked for an account, and on the site's usual sign-in page
Pateat filled the form and pressed nothing. The service also kept `rejected` for
the path, where the site shows its other sign-in pages too.

**Decision** (an agent's choice, not the owner's). The judge gets one more
answer, `error`: the page only reports an error of the site, the connection or
the session, such as a communication or system error, maintenance or a session
that timed out, and says nothing against the credentials or the account. A page
that says the sign-in failed without naming such an error stays `rejected`, and
so does one that names too many attempts, or a wrong password beside the error.

- **For the login it is a `challenge` without a handler.** Nothing was refused,
  so nothing is marked. The login ends for the person to go on from. When the
  tab shows a sign-in page again, it signs in once more by itself, and only once
  ([ADR 0027](0027-per-account-login-routes.md)): after a second error the tab
  asks. The answer itself never completes the login.
- **On another origin the login's tab moved to it stays `rejected`.** Such a
  page speaks against the sign-in
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in)).
  After a `challenge` there, the site's signed-out top page, shown next, would
  complete the login.
- **No verdict is kept of the page.** The path's row goes back to the
  `challenge` or the undecided verdict it held for other inputs, or stays
  undecided without the page's inputs, so the next page of the path is judged. A
  return from an identity provider is undecided, as before, and the next return
  is judged again also on the same day.
- **The response has no new status.** Every released extension knows
  `challenge`. One that does not know a status reads it as undecided, and an
  undecided page may complete the login. The request log keeps the model's own
  answer. The instructions changed, so pages judged before, EPOS Net's among
  them, are judged again.

**Alternatives.** Answering `unclear` would complete the login as signed in.
Leaving the result unknown (`unknown-submit`) refuses nothing either, but such a
tab only fills the form afterwards, which is what happened on EPOS Net. Matching
error words on the device would need a list for each language.

**Limits.**

- A site that hides a refused password behind such an error gets it once more in
  the same tab. The site's other tabs wait only as after any `challenge`, up to
  10 minutes, and then sign in as on any visit, while a `rejected` makes them
  ask for as long as the first tab stays open.
- An error page that is not judged is read as any such page: once the day's
  judgements or the spending limit are used up, or when the path is already kept
  as signed in or undecided for a page with the same inputs, it may complete the
  login.
- An error shown beside the sign-in form is still a failure sign (F2), as a
  session that expired is by the owner's acceptance above: it is read on the
  device, which does not tell the two apart.
- The model (`claude-opus-5-5`) answered all 14 synthetic pages it was measured
  on as expected: three errors, seven refusals and four other pages (owner
  approved the run, 2026-12-31). The change has not been checked on EPOS Net
  yet.
