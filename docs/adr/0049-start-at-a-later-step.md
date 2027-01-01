# ADR 0049: A login may start at a later step its page shows

Status: accepted by the owner on 2026-10-18 at 01:40 UTC. On 2026-10-16 at 08:32
UTC the owner asked "recipes should be able to start from a page in the middle
too; after a logout, signing in again can start from any page". Shown plan A
below with its press rule as a choice, the owner answered "the same as a first
step". Implemented (local tests and a synthetic end-to-end test; not yet checked
on a real site). Amends
[ADR 0013](0013-service-held-recipes-and-settings.md#recipe-lookup) (an attempt
starts only at a recipe's first step),
[ADR 0016](0016-recipe-generation-trigger.md#pages-where-no-recipe-starts) (a
page where a later step shows is not sent),
[ADR 0021](0021-account-choice-outside-settings.md#d-after-a-logout-choose-again-detection-l1)
D (a later step counts as the first step does, and its known gap for sites that
show only a password step after a logout),
[ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge) (a later
step releases a watched login) and
[ADR 0028](0028-account-chooser-login-pages.md) (its branches never start
mid-way).

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md)
(accepted and implemented): a later step shown after a login in the tab starts
an ordinary login, as the first step does, instead of asking. Amended on
2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (accepted by the owner on
2026-10-23 at 11:41 UTC; implemented on a branch, local tests only): a later
step is looked for in every layout of the origin's recipes, and among the
layouts of the recipe that owns it the login takes the one whose later step
shows most, whose plan passes for the account, of the page's language, then the
newest. Any layout's signed-in marker keeps a later step from starting.

Amended on 2026-10-24 (owner, 10:48 UTC, decision card "A: start with the
password field alone", implemented):
[a fill step that fills the password with an account identifier may start with its password alone](#amendment-2026-10-24-a-one-page-form-with-its-password-alone),
which the Consequences listed as not fixed. Amended on 2026-11-03 (owner, 11:14
UTC, decision card "check right before the submit click"):
[a password-only fill no longer waits for the page to settle; the shown account is compared just before the next click](#amendment-2026-11-03-the-shown-account-checked-at-the-click).
Amended on 2026-11-17 by
[ADR 0067](0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value)
(an agent's choice after [#1676](https://github.com/risu729/pateat/issues/1676),
not confirmed by the owner): on a step that fills a masked secret (a password,
Hidden field, PIN, card number or card code), a digits-only username is also
compared with the number in a shown read-only input marked
`autocomplete="username"` of the form (of the document, for a fill outside any
form), as a member number shown again above the password, without spaces,
hyphens or leading zeros on either side, so a form for another member ends
`wrong-account`. Amended on 2026-12-19 (owner, 16:00 UTC, decision card "A:
start from the passkey branch", implemented; local tests only):
[a page that shows only a recipe's `passkey` handler starts a login there](#amendment-2026-12-19-a-start-at-a-passkey-handler),
which rule 1 below did not allow, since a handler's press is a `click`. Amended
on 2026-12-20 (owner, 20:27 UTC, decision card "D: remember it as a passkey
branch"):
[a recipe's start page that shows only a passkey button learns it as such a handler](#amendment-2026-12-20-a-passkey-handler-learned-from-the-start-page),
also when only the page's heading names the passkey. Amended on 2026-12-24
(owner, 14:59 UTC, decision card "fill in and submit both", implemented; local
tests only):
[a page that shows only a recipe's `sent-code` or `totp` handler starts a login there](#amendment-2026-12-24-a-start-at-a-code-handler),
which rule 6 of the 2026-12-19 amendment did not allow. Amended on 2026-12-25
(an agent's choice after [#2261](https://github.com/risu729/pateat/issues/2261),
not confirmed by the owner; local tests only):
[a start page that shows only a passkey sign-in is reported for that repair](#amendment-2026-12-25-a-passkey-page-that-shows-the-account-in-a-read-only-field),
also with the account already set in a read-only field. Amended on 2026-12-25
(an agent's change, not confirmed by the owner;
[#2342](https://github.com/risu729/pateat/issues/2342); local tests only):
[no login starts by typing a password alone on a form that also asks for an identifier](#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input),
at a first step as at a later one. Amended on 2026-12-25 (an agent's choice, not
confirmed by the owner; local tests only): on a page whose words or amount keep
a login from starting at a code handler, a code sent to the person is typed by
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)
instead, which presses nothing. Amended on 2026-12-25 (an agent's choice, not
confirmed by the owner; local tests only) by
[ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site):
a login that types its code on another origin of the site holds the site's code
pages as rule 6 of the 2026-12-24 amendment does, and a first step that types an
authenticator app's code alone is held too. Amended on 2026-12-25 (an agent's
choice within the owner's decision of 2026-12-24, not confirmed by the owner;
[#2063](https://github.com/risu729/pateat/issues/2063); local tests only):
[a code page the recipe does not know yet is learned when it opens](#amendment-2026-12-25-a-code-page-learned-when-it-opens),
and the login starts there at once. Amended on 2026-12-26 (an agent's choice,
not confirmed by the owner;
[#2063](https://github.com/risu729/pateat/issues/2063),
[#2261](https://github.com/risu729/pateat/issues/2261); local tests only):
[a passkey page is learned also when its button is the one the recipe's own form presses](#amendment-2026-12-26-a-passkey-page-whose-button-the-form-also-has).
Amended on 2026-12-26 (an agent's choice, not confirmed by the owner;
[#1670](https://github.com/risu729/pateat/issues/1670); local tests only):
[a code page is learned on an origin with several recipes too](#amendment-2026-12-26-a-code-page-on-an-origin-with-several-recipes),
for the one that types the account alone. Amended on 2027-01-01 (an agent's
choice within the owner's decision of 2026-12-24, not confirmed by the owner;
[#2665](https://github.com/risu729/pateat/issues/2665); local tests only):
[a login whose first step types the code alone](#amendment-2027-01-01-a-first-step-that-types-the-code-alone)
keeps the rules of a start at a code handler.

Amended on 2027-01-01 (an agent's choice, not confirmed by the owner;
implemented, local tests only):
[a handler that shows beside a signed-in marker is no logout](#amendment-2027-01-01-a-handler-beside-a-signed-in-marker).

Date: 2026-10-18

## Context

Until this ADR an attempt started only when a recipe's first step was ready on
the page (ADR 0013). A site that remembers the account, or one whose session
expired, often shows its password page alone, for example the third step of this
recipe:

```json
[
  { "kind": "fill", "path": "/signin/id", "fields": [{ "slot": "username", "target": { "by": "autocomplete", "value": "username" } }] },
  { "kind": "click", "path": "/signin/id", "target": { "by": "text", "value": "Next" }, "purpose": "advance" },
  { "kind": "fill", "path": "/signin/pwd", "fields": [{ "slot": "password", "target": { "by": "autocomplete", "value": "current-password" } }] },
  { "kind": "click", "path": "/signin/pwd", "target": { "by": "text", "value": "Sign in" }, "purpose": "submit" }
]
```

On main [`5c57d42`](https://github.com/risu729/pateat/commit/5c57d42) such a
page did one of these:

- on another path in a tab where Pateat had not logged in, it was sent for
  generation, which made a second recipe starting at `/signin/pwd` (one
  generation's cost);
- on another path after this tab's login, or on the recipe's own start path,
  nothing ran, logged as `login.refused` `not-started` with `logged-in` or
  `first-step-missing`.

So signing in again after a logout did nothing, as ADR 0021 D listed among its
known gaps. Cloudflare's "Sign in with another profile" form on the list's path
was one case; [#625](https://github.com/risu729/pateat/pull/625) fixed it only
for a list of accounts (ADR 0028).

## Decision

A new login may start at a later `fill` step of a recipe's `password` variant
when the page shows that step and none of the origin's recipes' first steps. The
stored recipe, the service and the AI prompts are unchanged.

1. **Steps a login may start at.** A `fill` step after the first, of any
   `password` variant (ADR 0027), on the page's path, that fills a field other
   than a one-time code, and is ready as a first step is: each target is one
   writable input. A `click`, `wait` or `assert` step never starts a login,
   except the press of a `passkey` handler under the
   [amendment of 2026-12-19](#amendment-2026-12-19-a-start-at-a-passkey-handler).
   The step is not ready while the page also shows a visible, writable username
   or email input it does not fill (a `type="email"` input, or one whose
   `autocomplete` names a username or an email), since such a page asks for an
   account too, as Cloudflare's other-profile form with its email and password
   inputs. The branches of a chooser recipe (ADR 0028) never start mid-way:
   which branch runs depends on what was pressed on the list; the `other-shown`
   start of [#625](https://github.com/risu729/pateat/pull/625) stays as it was.
2. **Order.** A recipe's first step ready on the page wins, also over another
   recipe's later step, so a recipe generated for `/signin/pwd` before this ADR
   still starts there. Otherwise the recipe whose later step shows starts at the
   earliest such step of the variant chosen for the account. When later steps of
   two recipes show, nothing starts, as for two first steps.
3. **Route.** The route and variant are chosen from the item as for a first
   step, among that variant's steps. The start page's passkey button (ADR 0027),
   which is on the first page, is not offered when it does not show: an item
   with a passkey and a password starts at the later step with its password. On
   a recipe without a passkey button, a passkey request the page itself makes
   (ADR 0034) is still answered for an item that also holds a password: the
   answer waits on the later step's page, and a fallback to the `password` route
   returns to that step. An item with a passkey and no password (unless the
   button shows, below), an item whose variant has no showing later step, or one
   that would stop before it (ADR 0036), does not start.
4. **Pressing.** The same as a login that starts at its first step: if another
   account shows on the page, the login ends `wrong-account` (and presses the
   recipe's `accountSwitch` if it has one); otherwise it fills to the end and
   presses. This keeps the 2026-10-12 07:41 UTC constraint of ADR 0021 D, that
   the person is not left to press the site's button unless Pateat knows of a
   login in this tab.
5. **Logout and watch (ADR 0021 D, ADR 0027).** A later step that may start a
   login counts as the first step does after a login in the tab: it is a logout
   and the tab fills without pressing and asks (the fill-only login starts at
   that later step), ends a watched login as its first step does (ADR 0027), and
   asks again after a login stopped after its submission (`stopped-login`).
6. **Generation (ADR 0016).** A page that shows a later step that may start a
   login is not sent for generation; the existing recipe logs in. A page that
   matches no step is handled as before, and recipes already generated for such
   pages stay.
7. **Frames and log.** Frames follow ADR 0017 as for a first step. `login.start`
   logs `startStep`, the index of the step the login started at, for a later
   start.

Details added in implementation, not confirmed by the owner:

- On a page that shows the start page's passkey button beside a later step, as a
  page that shows the button at each stage, the button does not count as a first
  step that holds the later start back. The account is planned with the button
  as on the first page: one whose route is the button (ADR 0027) presses it, and
  any other starts at the later step. The button alone still starts the
  `passkey` route.
- A visible writable username or email input blocks a later start even when it
  already holds a value (the proposal said an empty one), since its value may
  name another account.
- No later start happens while one of the recipe's signed-in markers proves a
  sign-in on the page as ADR 0029 reads it (visible once, with its `absent`
  elements missing), as a single-page app does when it asks for the password
  again before a sensitive action; the page announces again up to its limit and
  is logged as `login.refused` `stale-document` (`gave-up` once it stops).
- The content script watches at most 32 steps, first steps before later ones.
- A single-page app may show the later step in place, in the document of the
  first step (2026-10-21, [#831](https://github.com/risu729/pateat/issues/831):
  Cursor's sign-in page moves from its email step to `/password` without loading
  a new document). The page announces a step that becomes ready on another path
  of the document as a new appearance, and after a logout the first step's
  fill-only login no longer keeps that document from being filled: a document is
  filled once on each path (ADR 0021 D), so the fill-only login starts at the
  later step there, as it would in a new document. The popup's "This page"
  section counts the path of a later step as a recipe on the page. As in a new
  document, a value the person types into the later step before the fill arrives
  may be replaced; the guard of [ADR 0035](0035-page-kinds-per-site.md)'s
  fill-only pages is not implemented.
- A refused later start is logged as `login.refused` `no-route` with
  `later-variant` (the chosen variant shows no later step) or
  `password-empty:later-start` (the login would stop before it). Such a refusal
  can come after the popup offered the account, since the variant is known only
  once the account is.

## Consequences

- Signing in again after a logout or an expired session works on a site whose
  next sign-in shows only the password page, with the recipe it already has and
  no generation cost.
- A site that shows a username the person cannot compare (such as `taro99`, not
  an email or a numeric ID) and remembered another account receives the default
  account's password once; the failed login then makes the tab ask, as ADR 0021
  D describes.
- A re-authentication form ("enter your password to continue") on the same path
  as the recipe's password step starts a login in a tab without one and counts
  as a logout in a tab with one. ADR 0021 D already listed this for forms shaped
  like a first step; a password-only step makes it likelier, above all in a
  single-page app whose whole app lives on one path.
  [ADR 0035](0035-page-kinds-per-site.md) does not prevent it, since such a page
  uses the existing `sign-in` recipe and is never sent to be judged `confirm`.
  Accepted with the recommendation. The signed-in marker check above stops a new
  login on such a page once the recipe has a marker that proves a sign-in there;
  a recipe without one, a marker learned with the password input among its
  `absent` elements (as on a site that signs in on its own path, the single-path
  app above), a prompt that hides the marker, and the logout in a tab with a
  login (which fills without pressing) are not covered.
- Not fixed: a recipe whose one `fill` step fills both the username and the
  password, on a page that later shows only the password input (the step is only
  partly ready), and a page no step of any recipe matches. The first is fixed by
  the
  [amendment of 2026-10-24](#amendment-2026-10-24-a-one-page-form-with-its-password-alone).

## Alternatives

- **B. Generate a separate recipe for each mid-flow page.** Send such pages for
  generation even when a recipe starts on the path. Two recipes would start on
  one path, changing ADR 0016's one recipe per start path and the
  `recipe-ambiguous` rule, every page state would cost a generation, and recipes
  of one site could drift apart. The press and re-authentication questions stay
  the same.
- **C. Fix each site as it shows up**, as
  [#625](https://github.com/risu729/pateat/pull/625) did for a list. That leans
  towards site-specific work, which
  [ADR 0033](0033-no-site-specific-features.md) rules out.
- **Press only when the page's account matches.** The other choice on the
  owner's card. On sites that show no comparable account it fills without
  pressing in a tab without a login, against the 07:41 UTC constraint.

## Amendment 2026-10-24: a one-page form with its password alone

Status: accepted by the owner on 2026-10-24 (10:48 UTC, decision card "A: start
with the password field alone"), over generating a layout for that page (B) or
no change (C).

Real Chrome on 2026-10-24 (10:32 UTC): Duolingo's recipe `gen-d0ad348b…`,
generated for its sign-in form on `/`, fills the email and the password in one
`fill` step. After a logout the same path shows "Welcome Back!" with the
remembered address and the password input alone. Nothing started
(`login.refused` `not-started` `first-step-missing`), and the repair of ADR 0041
abstained (`insufficient-evidence`).

Decision: a `password` variant's `fill` step that fills a password together with
an account identifier (the username, or another slot such as a branch and
account number), whether it is the variant's first step or a later one, may also
start a login with its password fields alone (`laterStartSteps`'s `partial`). It
starts under the rules above: only when none of the origin's recipes' first
steps is ready, while the page shows no other visible writable username or email
input and no signed-in marker, and the same step shown whole goes first. Since
the step's identifier input is not there to show the form is a sign-in for one
account, three more checks keep it from starting on another form: none of the
targets it drops (`absent` in its readiness, TOTP ones included) shows writable,
no other visible writable text input shares the password input's form, and
neither the password input nor another input of its form (of the page outside
forms, for a password input without one) is marked `new-password`, as on a
sign-up or password change form. The login fills only the password on that step
(`startPartial` on the attempt, `startStep` 0 for a first step), and as a fill
that writes a secret but not the username, it is checked against the account the
page shows first, so a page showing another account ends `wrong-account` as
before. That check also reads an unmasked address the form keeps in a hidden or
read-only identifier input, as the form would submit it with the password; an
input the person can type into is never read. `login.start` logs `startPartial`.

## Amendment 2026-11-03: the shown account checked at the click

Status: accepted by the owner on 2026-11-03 (11:14 UTC, decision card
"Password-only screen: may the check of the shown account move from before the
page settles to the submit click?", option "check right before the submit
click"), over checking once the account shows (B) or keeping the wait (C).
Implemented; local tests only.

Context: before a fill that writes a secret but not the username, while the page
showed no identifier to compare with, the content script waited for the
document's `load` and 1 second without a DOM change, at most 5 seconds
(`accountQuietMs`, `accountWaitMs`), because Duolingo shows its remembered
account after its password field (2026-10-23). A page with ads or animations
never goes quiet, so it paid the whole 5 seconds. The owner forbade fixed waits
on 2026-11-03 ([ADR 0082](0082-waits-on-signals.md)), after the production
logins without a model took 11.3 seconds at the median.

Decision: such a fill whose effect is `prepare`, followed on its path by a
click, fills at once and leaves the comparison to that click or Enter
(`accountAtPress`, sent by the background). The press first waits, while the
page still shows no comparable identifier and has not loaded, for `load`, at
most 5 seconds and until 2 seconds before the operation expires, and then runs
its own checks (the form's destination, the form still holding its values); the
comparison runs last, with no wait before the press. On another account the
content script clears the inputs the fill typed into, presses nothing, and the
attempt ends `wrong-account`, or clicks the recipe's switch or the page's own
control as before ([ADR 0078](0078-the-pages-own-account-switch.md)); the
attempt's state machine now takes a wrong account from that click as from a
fill. An advance on a page that still shows no identifier leaves the comparison
to the next press; a submit uses it up. A page that shows an identifier when the
fill starts is compared then, as before. A fill-only login (ADR 0021 D), a fill
on a software keyboard (ADR 0067), a code fill (ADR 0027) and a fill that may
submit by itself, whose page may submit without the click, still wait for the
page to settle before they fill. The username stays in the content script and is
cleared after the comparison or when the document is cancelled.

Consequences: a password-only page fills without the 1 to 5 second wait. A page
that shows its account only after the press is no longer caught: the password
was typed into the form, but nothing is pressed only when the account shows by
the press. The password is also sent unchecked when something other than
Pateat's press submits it before that press: the person pressing Sign in while
the press waits, or a page that submits or replaces its form by itself after the
fill, where the login observes instead of clicking. An attempt that ends before
its press leaves the typed password in the form.

## Amendment 2026-12-19: a start at a passkey handler

Status: accepted by the owner on 2026-12-19 (16:00 UTC, decision card "When only
the passkey verification screen shows, should Pateat press Verify by itself and
log in?", option "A: start from the passkey branch"). Implemented; local tests
only, not checked on the real site.

Context: Oracle Cloud's sign-in page (2026-12-19) showed a remembered account's
"FIDO Authenticator Verification" on the recipe's start path: the account's name
and address, a Verify button and a link to other methods, and no input. The
recipe's first step fills the username and password there, and its `passkey`
handler (ADR 0027) presses Verify on the same path. No step of the recipe
showed, so the page logged `login.refused` `not-started` `first-step-missing`
and the person had to press Verify.
[ADR 0026](0026-sign-in-through-identity-providers.md) had proposed a start at a
handler and left it to the owner.

Decision: a page that shows a recipe's `passkey` handler's element, and none of
the origin's recipes' first or later steps, starts a new login at that handler.
It presses the handler's button and answers the page's passkey request with the
login's item's own passkey, as a handler entered after an effect step does
([ADR 0029 amendment of 2026-10-24](0029-local-sign-in-state.md)). It starts
only when all of these hold:

1. The page is on the handler's path, in the tab's top document on the recipe's
   origin (never a frame).
2. The tab holds no login record of the origin: a watched or stopped login is
   never ended or released by such a page. After a finished login the page
   counts as the first step showing again, as a logout
   ([ADR 0062](0062-log-in-again-after-a-logout.md) A), so the relogin guard
   (two logins in ten minutes, ADR 0062 C) applies as to any login.
3. The page shows no visible writable input to type in (any input but a
   checkbox, radio, range, color, file, button or hidden one, password and code
   inputs included, or a text area), so a form that asks for an account or a
   code never starts this way, and no signed-in marker of the origin's recipes.
4. The handlers of one recipe alone show; among its layouts whose handler shows,
   the first whose plan passes for the account is taken, as among a later step's
   layouts ([ADR 0060](0060-recipe-layouts.md)). The same mailed or texted
   code's of several recipes count as one
   ([amended 2026-12-26](#amendment-2026-12-26-a-code-page-on-an-origin-with-several-recipes)).
5. The account is planned as for any new login, on the `password` route, without
   the first page's passkey button, which is not there (as for a later start):
   the login's item must hold a passkey for the page (`passkey` among its
   facts). The variant's steps never run, so the item needs none of their
   values: an item with a passkey and no password
   ([ADR 0036](0036-passkey-after-the-identifier.md)) starts too, and so does
   one with a discoverable passkey on a recipe that also has a first-page
   passkey button. A fill-only login and another route do not start.
6. Only `passkey` handlers start a login: never `totp`, `sent-code`,
   `authenticator` or any other kind, whose codes or approvals need a step
   before them. (`totp` and `sent-code` do since the
   [amendment of 2026-12-24](#amendment-2026-12-24-a-start-at-a-code-handler).)

Pressing is the same as a first step's (rule 4 above, the owner's "the same as
the first step" of 2026-10-18): just before the press the content script
compares the item's username with the account the page shows, ignoring case
(`pressShowsOther`). It reads the account beside the button: the rendered text
of the button's nearest ancestor that shows an email address or masked ID, read
up to the nearest form, fieldset, section, article, dialog, group or region and
never as far as the page's `main` or body, without the page's header,
navigation, contacts (`mailto:` links, `<address>`), footer, outputs, editable
text or live regions and never an input's value; and the page's header,
navigation and first eight headings, as the shown-account check of every fill
does. A support address elsewhere on the page ("Write to <help@example.com>") is
not read. As the owner was told on the card ("if another account is shown, it
stops with wrong-account without pressing"), another account shown ends the
login `wrong-account` with nothing pressed: no switch is sent with this press,
neither the recipe's nor the page's own
([ADR 0078](0078-the-pages-own-account-switch.md)). No account shown, or the
item's own, presses. The passkey answer is limited to the login's item as for
any handler (ADR 0034's `allowCredentials` filter). No model is called. The
login completes, fails and is logged as any login.

The attempt's plan is the variant's steps, never run, followed by the handler's
press: the login's `startStep` is the handler's first step, its `handlers` holds
that handler from that step, and its `startHandler` names the handler's index in
the recipe. `login.start` logs `startHandler` with that `startStep`. A page that
shows the handler but does not start logs `login.refused` `not-started` with
`handler-recorded`, `handler-frame`, `handler-chooser`, `handler-missing`,
`handler-ambiguous`, `handler-unread` (the origin's recipes could not be read)
or `handler-signed-in`; one whose plan does not fit logs `no-route` with
`handler-start:no-passkey` (the item holds no passkey for the page),
`handler-start:fill-only` (the login would only fill) or `handler-start:route`
(the plan took another route, or would stop). The content script announces such
a page as `start` with `handler: true` only while no first or later step of the
origin is ready, and a handler's readiness misses with `text-input` while a
writable text input shows. A ready handler does not hold back the offers of a
page without inputs (ADR 0028, ADR 0031, ADR 0053), so a page whose start is
refused is offered as before.

Consequences:

- A remembered account's passkey page signs in without the person's press, with
  the recipe the site already has and no generation cost.
- An account shown only by its name beside the button, with an address elsewhere
  in the same block (up to the nearest form, section or dialog, or the page's
  `main`), is taken for that address: the login ends `wrong-account` without
  pressing, the safe side. A page that keeps its button directly in `main` or
  the body is compared on its header, navigation and headings only.
- Known limit: when the item's username is an email address and the page shows
  another address of the same account, the start ends `wrong-account` with
  nothing pressed. It fails safe and repeats at most once per page load, never
  in a loop, and the person can press the button themselves.
- A page that shows its account only as a picture or not at all is pressed for
  the default account, as a first step's page is.
- A recipe without a `passkey` handler for the page's button still does not
  start; a handler is learned only from a judged result page, which is a paid
  call.

## Amendment 2026-12-20: a passkey handler learned from the start page

Status: accepted by the owner on 2026-12-20 (20:27 UTC, decision card "How
should Pateat learn the Continue button on Rakuten's passkey screen?", option
"D: remember it as a passkey branch"), after a proposal reviewed by a subagent
(`designs/passkey-heading-button-proposal-ja.md` in the project files).
Implemented; local tests only, not checked on the real site. Amends
[ADR 0041](0041-repair-stale-recipes.md) (a new kind of start-page repair) and
[ADR 0053](0053-passkey-only-generation.md) (a button named by the page's
heading).

Context: Rakuten's `https://login.account.rakuten.com/session/upgrade`
(2026-12-20, the owner's Chrome) showed a remembered account's passkey page on
the start path of recipe `gen-59ed3558a7ae48afae359fd59839dc96`, whose only
layout re-enters the password there (`#password_current`, `#cta011`) and has no
handler: the heading `Continue with "Passkey"`, the account's address as text,
and the buttons "Continue", "Sign in with a different account" and "Language",
with no input. The login logged `login.refused` `not-started`
`first-step-missing`, and the stale start page went for repair as a list of
accounts (ADR 0041 section 6). The model abstained (`no-login-form`, request log
`01a29480-3b6f-7070-b74f-77656762b670`, 17:29:21 UTC; the same on 2026-12-19 at
16:20 UTC), by the list line that a page showing one account only for another
sign-in factor is no list ([ADR 0028](0028-account-chooser-login-pages.md)). Had
it named "Continue" as the list's passkey button, the service would have dropped
it, since only a button whose own words name a passkey was one (`namesPasskey`).
The person pressed Continue, and Pateat answered the passkey request.

Decision: such a page teaches the recipe a `passkey` handler for its button, and
the next visit starts there by the 2026-12-19 amendment above: only for an item
that holds a passkey for the page, after the shown-account check, pressing
nothing for another account.

1. **Which page.** The start path of a generated recipe that is not
   passkey-only, whose start page misses its first steps as a stale page (ADR
   0041), shows no fillable field, and shows either a button whose own words
   name a passkey (ADR 0053) or, when none does, a step button under a heading
   that names a passkey sign-in, while a matching item holds a discoverable
   passkey for the page (as only such an item starts at the handler). Beside a
   list of accounts only the heading's step button counts, as the one account
   shown there is the one the passkey signs in to; a button whose own words name
   a passkey beside a list stays the list's passkey route
   ([ADR 0079](0079-passkey-button-beside-an-account-list.md)). Such a page is
   sent before its list. A page that already shows all of one of the recipe's
   handlers on its path is not sent, and neither are the pages ADR 0041 already
   skips (a signed-in marker, the page after a sign-in, an error status).
2. **A heading that names a passkey.** One of the page's first eight `h1` to
   `h3` headings outside its header, navigation and footer names a passkey or
   security key by ADR 0053's words, and none that does reads as a registration
   (the words of `registersPasskey`), an offer to switch to one ("faster", "next
   time", "passwordless", "次回", "今後") or a failed one ("couldn't", "failed",
   "失敗"). Then a button outside the header, navigation and footer is one when
   its label, and its text when it is located by text, read only as a step word:
   "Continue", "Next", "Verify", "Sign in", "Log in", "Proceed", "OK", "Submit",
   "Confirm", "Go", "Start", "続ける", "続行", "次へ", "進む", "確認", "認証",
   "ログイン", "サインイン", "開始", "はい" (`headingPasskeyButton`). So "Sign
   in with a different account", "Use password instead" and "Language" never
   are, and a button located without a label needs one.
3. **What is sent.** The page goes as a passkey-only request (ADR 0053) with
   `repair` naming the recipe revision, once per document and revision and
   within ADR 0041's daily repair, with only those buttons as candidates. The
   passkey-only instructions gain one sentence: a button whose own text only
   goes on, such as Continue or Verify, is that button when a heading says the
   page goes on with a passkey or security key. The service checks the answered
   button by rule 2 again against the headings sent, beside ADR 0053's checks.
4. **What is written.** Only an answer of a `sign-in` page whose submission is
   not irreversible writes: a confirmation before an action never starts a login
   ([ADR 0035](0035-page-kinds-per-site.md)). The button becomes a `passkey`
   handler on the page's path in every layout of the recipe that starts on that
   path and is not passkey-only, unless the layout already has a `passkey`
   handler on the path (kept, with what a judgement learned there), already
   names the button anywhere (a step, a button, a handler or a marker; since the
   [amendment of 2026-12-26](#amendment-2026-12-26-a-passkey-page-whose-button-the-form-also-has)
   not as the click that sends a form's fields) or holds the most handlers (16),
   as the judge adds none there. Nothing else changes, no layout is added, and
   the revision goes up by one. Provenance is the call's, as `handler:<index>`
   of each layout ([ADR 0060](0060-recipe-layouts.md#generation-provenance)). An
   answer that adds nothing writes nothing and still spends the day's repair, as
   any repair that reached the model. A passkey-only request without `repair`
   still needs a button whose own words name a passkey.
5. **Checked on the device too.** Before sending, the extension checks the
   chosen buttons by rule 2 against the headings it will send (which, unlike its
   own read, include the header's and navigation's), so a page the service would
   refuse is not sent.

Agent's choices, not confirmed by the owner separately:

- A start page that shows a button whose own words name a passkey (no heading
  needed) is sent the same way, as it is the same kind of page.
- The step and offer words in rule 2 are the agent's lists, kept narrow; a page
  outside them keeps today's behaviour.
- The request log keeps the page as a repair (`recipe_page` `first`), and the
  device logs it as `recipe.generate` `page: repair`.

Consequences:

- Rakuten's page signs in at its next visit without the person's press, after
  one paid call (about $0.02) that is not repeated while the handler shows.
- The list line of ADR 0028, the generation role's prompt, form plans
  (`passkeyButtonOf`) and the judge's `passkey` options are unchanged, so
  Oracle's page and every page without such a heading behave as before.
- A first visit without a recipe still learns nothing from such a page; only
  ADR 0053's own button words qualify a page without a recipe.

## Amendment 2026-12-24: a start at a code handler

Status: accepted by the owner on 2026-12-24 (14:59 UTC (23:59 JST), decision
card "When JAL's emailed code page or muse.ai's authenticator app code page
opens directly, with no sign-in step, may Pateat fill in the code and submit
it?", option "Fill in and submit both"), after a design reviewed by a subagent.
The card said that it stops on a page that confirms an amount or shows another
account, and that on a site where it failed no such login starts by itself for
10 minutes. Implemented; local tests only, not checked on a real site. Replaces
rule 6 of the
[amendment of 2026-12-19](#amendment-2026-12-19-a-start-at-a-passkey-handler).

Context: a site may open its code page with no step of the login before it. JAL
opens its emailed code page (`https://jallogin.jal.co.jp/contents/login`) in a
new tab from a link that a signed-in member presses, and has mailed the code
when the page shows ([#2063](https://github.com/risu729/pateat/issues/2063)).
Meta's authenticator app code page for muse.ai showed after a sign-in Pateat did
not finish ([#2048](https://github.com/risu729/pateat/issues/2048)). JAL's
recipe has a `sent-code` handler for the page, but a handler was entered only
after an effect step, so no login started, no wait was registered and the code
stayed the person's.

Decision: a page that shows a recipe's `sent-code` or `totp` handler, and none
of the origin's recipes' first or later steps, starts a new login at that
handler. It fills the code and presses the handler's button, or fills alone
where the handler has none, as when the handler is entered after a step
([ADR 0027](0027-per-account-login-routes.md),
[ADR 0092](0092-codes-and-links-sent-to-the-person.md)). Rules 1, 2, 4 and 5 of
the 2026-12-19 amendment hold, with these differences:

1. **What the page shows.** The code field takes a code, and it and every input
   of a code split into one input per digit are empty. The page's own words say
   where the code comes from: sent to the person for `sent-code`, an
   authenticator app for `totp` (`codeFieldSource`); a page that does not say
   starts nothing. A sentence far from the field or beside other elements in one
   parent does not count
   ([ADR 0027 amendments of 2026-12-25](0027-per-account-login-routes.md#amendment-2026-12-25-a-sentence-far-from-the-codes-field)).
   The handler's button shows, enabled or not. No other text
   input shows, a search box included.
2. **Pages that ask for more than a sign-in.** The page shows no amount anywhere
   (`pageShowsAmount`: a digit beside a currency's sign, code or name, or soon
   after a word for an amount, in its text or in a shown control's value; a code
   that is an English word too, as `TRY`, `ALL` or `TOP`, counts only before a
   number with decimals or groups of digits), not only in the code's form, since
   a payment's amount may stand above the form that takes its code. Nor do its
   title, headings, the texts at the code field or the button say that the code
   approves something other than a sign-in (`codeApprovesOther`: words of a
   transfer, payment, order, application, withdrawal, incoming payment, refund,
   direct debit or sale, or of a changed, deleted or closed account; _since
   2026-12-25 also words that open, register, link or authorize something,
   export data, confirm a booking or set up an authenticator,
   [below](#what-else-a-code-may-do)_). Nor does a login start on a path a
   `confirm` recipe starts on ([ADR 0035](0035-page-kinds-per-site.md)). Points
   1 and 2 are read again just before the code goes in, and the page's other
   text inputs, words and amounts once more before the button is pressed
   (`codeStart`), since a mailed code may come minutes after the start; the code
   then stays the person's.
3. **Steps that use the code's input.** A first or later step that names the
   handler's own field or button does not count as shown: the page says that the
   input takes a code, unless its only text input names an account, as on an
   email-first page that says it will send a code. JAL's page has one layout
   with a `totp` step on the mailed code's input, which was refused `no-totp`
   there.
4. **Signed-in markers.** They keep a `totp` handler from starting, as a
   `passkey` one, but not a `sent-code` one, since a site may ask a signed-in
   member for a mailed code. Nor does a marker alone end such a login
   `authenticated`: only the sign-in state of its settled page does
   ([ADR 0029](0029-local-sign-in-state.md)), never at once, in which the code
   field the login started at, shown on whatever path, counts as a code page
   still asking. So a refused code whose page asks again with that field within
   the step's wait ends no login `authenticated`; one that asks later may, which
   rule 6 keeps from being answered again.
5. **The account.** It is the one a new login would use, never a choice among
   several. For `totp` the item must make a code. For `sent-code` a paired
   service must be there to bring it. Before the code goes in, the item's
   username is compared with the account shown in the code's form, the page's
   first headings and its header and navigation; another account ends the login
   `wrong-account` with nothing typed and no switch pressed. The address the
   code was mailed to is compared as well, as for any sent code (ADR 0092).
6. **After a start.** For 10 minutes from the start of such a login no other
   starts by itself at a code page of the registrable site, in any tab of the
   same normal or incognito session; a login that ended or left its page to the
   person starts the 10 minutes again. That holds for one that signed in too,
   stricter than the card said: a site that asks a signed-in member for a code
   looks signed in all the while, so a refused code could be read as a sign-in
   and be submitted again. One that ended while it still waited for its first
   code, as after a reload, submitted nothing and holds nothing, unless the
   person had started it while the site was held: the page starts again once
   (ADR 0092 amendment of 2026-12-24). The hold is read again as the login
   starts, so of two tabs opened together one starts. The hold outlives a
   stopped worker. A login the person asks for in the popup is not held, and
   neither is one that starts at a first step or a `passkey` handler. _Since
   2026-12-25 a first step that types an authenticator app's code alone is held,
   unless the login first presses an account of the page's list, and a login
   that types its code on another origin of the site holds the site for 10
   minutes from then
   ([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site))._
7. **After a finished login.** In the tab of a finished login a code page counts
   as a logout only when that login ended `authenticated`, confirmed, in another
   document; after a rejected or unconfirmed one the page is the person's.
8. **The wait.** For `sent-code` the wait is registered just before the login's
   first step.

Points 1, 3, 4, 7 and 8, the whole-page reading and the words in 2, the header
in 5 and what starts and ends the hold in 6 are the agent's choices, not
confirmed by the owner separately.

The announcement and a handler's readiness carry the handler's kind (`handler:
"sent-code"`). A page that shows such a handler but does not start logs
`login.refused` `not-started` with `handler-held` or `handler-confirm` besides
the codes of the 2026-12-19 amendment, and `no-route` with
`handler-start:no-totp` or `handler-start:no-code-waits`. A readiness misses
with `code` for rule 1's field and words and `approval` and `amount` for rule 2.
A fill or press that rule 2 stops answers `code-page`, a `totp` fill whose page
no longer names an authenticator app `code-unnamed`; the fill leaves the page to
the person as `challenge`, the press ends the login.

Consequences:

- JAL's emailed code and an authenticator code on a page opened directly are
  filled and submitted without the person, once the recipe has the handler. No
  model is called by the start.
- Known limit: a mail that reaches the service before the wait exists is not
  taken, as fumi offers a mail once. JAL's came 29 seconds after its page showed
  in the one case logged. _In a second case it came within 5 seconds; since
  2026-12-25 a mail received before the wait but offered after it is taken
  ([ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-code-sent-before-its-wait))._
- Known limit: a digits-only username is not compared on a code page, whose
  masked numbers are mostly the phone the code went to, so such an account is
  the site's default or only match.
- An amount or such a word shown for another reason, as an advertisement, keeps
  the login from starting; the person types the code then.
- Known limit: words in no list of rule 2, in a language other than English and
  Japanese, in an image or in a frame do not stop a start, so a site that uses
  its sign-in's code page for something else without saying so there gets the
  code.
- Known limit: a refused code whose page asks again with another field, beside a
  signed-in marker, ends the login `authenticated` where no heading asks for the
  code ([ADR 0029](0029-local-sign-in-state.md)).
- Known limit: a login the person starts in the popup on another origin of the
  site takes over the hold, so the end of the login before it renews nothing.
- A code page a single-page app shows in the document a login just ended in does
  not start one.
- Since 2026-12-25 a mailed or texted code of a page after the login is typed
  without a login
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)).
  A path with a `sent-code` handler at which a login may start stays this
  decision's, also in a tab Pateat logged in, except where rule 2 refuses the
  page: there that rule types the code and presses nothing, since 2026-12-31
  also on a page that may move money
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)).

## Amendment 2026-12-25: a passkey page that shows the account in a read-only field

Status: an agent's choice after
[#2261](https://github.com/risu729/pateat/issues/2261), not confirmed by the
owner. Implemented; local tests only, not checked on the real site. Amends the
[amendment of 2026-12-20](#amendment-2026-12-20-a-passkey-handler-learned-from-the-start-page)
and rule 5 of the
[amendment of 2026-12-19](#amendment-2026-12-19-a-start-at-a-passkey-handler).

Context: JAL Pay's login takes the member number, then opens
`https://jallogin.jal.co.jp/contents/login` (2026-12-25, the owner's Chrome). It
shows the `h1` "パスキーで会員ログイン", the number in
`<input id="LB_input-jmbnumber" type="text" autocomplete="username" readonly>`,
the button "ログイン" in that form and "パスワードでログイン" outside it. That
path is the start path of recipe `gen-1cfd7f923712997d2ee9858dabd10e36`, and the
item holds a passkey for the site, yet nothing happened and nothing was logged:

- a document reported a start page without a ready first step only when it asked
  for a sign-in or listed accounts, and this page has no input to type in;
- the report would have read as `unusable`, since the recipe's number field was
  found, only read-only;
- the page's reading for its passkey button gave up on the read-only field.

Rakuten's page was reported only because it showed the account's address, which
reads as a list.

Decision:

1. **What is reported.** On a path where a recipe's first step is watched, a
   page that neither asks for a sign-in nor lists accounts, and whose reading
   for the 2026-12-20 repair finds its button, is reported after the step wait
   with `passkey`. Never beside a field to type in, as no login starts at a
   handler there, nor on the path of a sign-in form submitted in the same
   document or on the one it shows next. It is reported once per path beside the
   one report of a form, so a form that takes its place is still reported, after
   its own wait. To keep the reading cheap, the page's texts, labels or input
   buttons must name a passkey first.
2. **What is left out.** That reading leaves out a read-only field that only
   shows a value, as a login page's does
   ([ADR 0067](0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value)),
   and a first step that fills such a field counts as missed on such a page. An
   empty read-only field, a writable one or a password still refuses the page.
   The first page of a site without a recipe
   ([ADR 0053](0053-passkey-only-generation.md)) is read as before.
3. **Only for its button.** Such a report sends the page for its passkey button
   or not at all. `recipe.repair` `skipped` says why not: `no-passkey` without a
   matching item that holds a discoverable passkey, `handler` with a handler of
   the recipe showing there, `frame` outside the tab's own page and
   `passkey-only` for such a recipe; and as for an account shown by name
   ([ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-12-24-a-remembered-accounts-card-in-place-of-a-stored-form)),
   `paused` and `signed-in-elsewhere`, since a signed-in page may show a passkey
   button too. It never goes as a form or for a chooser recipe. **Log in now**
   follows the same rules except the last two, and ends at once
   (`not-a-login-page`) where the page is not sent.
4. **The account there.** Before the press of a login that started at a
   `passkey` handler, the account in a shown read-only field of the button's own
   form, or of no form for a button outside one, is compared too: an address,
   masked or not, or for a digits-only username the number in
   a field marked `autocomplete="username"`, as a fill of a password compares it
   ([#1676](https://github.com/risu729/pateat/issues/1676)). Another account
   presses nothing and ends `wrong-account`. The value never leaves the page.

Consequences:

- JAL's page is learned after one paid call (about $0.02), and the login starts
  there at once and on each later visit.
- The handler was not added to the layout that already presses "ログイン" as a
  step (the number's own page), by rule 4 of the 2026-12-20 amendment, until the
  [amendment of 2026-12-26](#amendment-2026-12-26-a-passkey-page-whose-button-the-form-also-has).
- Known limit: a repair for the button that adds nothing holds the recipe for
  the day (ADR 0041), so a changed form shown there after it is repaired the
  next day.
- The learned button may read the same as the login button of the site's
  password page on that path. A handler starts no login while the page shows a
  field to type in, so it is not pressed there.

## Amendment 2026-12-25: a password alone beside an empty identifier input

Status: an agent's change, not confirmed by the owner;
[#2342](https://github.com/risu729/pateat/issues/2342). Implemented; local tests
only, not checked on the real site. Extends rule 1 and the
[amendment of 2026-10-24](#amendment-2026-10-24-a-one-page-form-with-its-password-alone)
to first steps, and what counts as a stale start page
([ADR 0041](0041-repair-stale-recipes.md)).

Context: all of JAL's sign-in pages share `/contents/login`, and its recipe held
three layouts ([ADR 0060](0060-recipe-layouts.md)): a code page that reuses the
password input's ID, a page that asks for the member number, and one that
remembered the member and asked for the password alone. On 2026-12-25 the
ordinary signed-out page showed the number
(`<input id="LB_input-jmbnumber-1" autocomplete="username">`) and the password
in one form. The third layout started there, since a first step was ready once
its own targets were and the layouts are ranked by them too. It typed the
password, pressed "ログイン", and the site's "the number or the password is
missing" was recorded as `credential-rejected`. The checks that keep a password
from starting alone (rule 1, `absent`, `form-input`) covered later steps only.
Nor was the page repaired: a layout had started, and once refused its found
password input would have read as `unusable`, a slow page.

Decision:

1. **Which steps.** A `fill` step a login would start at, first or later, whole
   or with its password alone, when that login types only passwords or one-time
   codes from there to its end (`fillsNoIdentifier`, readiness `alone`). A code
   counts too, or JAL's code layout would have started next, with a code in the
   password input. The checks a later step already had stay as they are.
2. **What asks for an identifier.** Only visible, writable text inputs before
   the step's first input count, in its form or, for one in no form, among the
   inputs outside forms that share its nearest section, landmark or dialog, so a
   header's newsletter field does not; never a search box or a field with a word
   of a coupon, order, postal or newsletter field. The form asks when one is an
   email input or its `autocomplete` names a username or an email. Without one
   of those it asks when one text input is left, besides a CAPTCHA's, an
   optional one, one for a shop or a branch, a device's name and a second
   factor's, that has no other autofill field name and whose words name an
   identifier, as a page that asks for an identifier alone is read
   ([ADR 0016](0016-recipe-generation-trigger.md)). The word for signing in
   alone names none here: "ログインID" does, "ログイン履歴に表示" does not. Two
   unmarked inputs decide nothing, so such a form starts as before.
3. **What does not.** An account shown as text or in a read-only or disabled
   input, and an identifier input that holds a value the site or the browser put
   there. Unlike rule 1's check of a later step, a filled input does not block a
   first one, as such logins work today. A value the person types still counts
   as asked, or the login would start in the middle of their typing. So does the
   value of an input that took the place of the one they typed in, one with its
   ID or its name on the same path, as when the page renders its form anew
   meanwhile, and any value in a document whose edits were not recorded from its
   start or not told apart by field. Focus decides nothing: a page may put it on
   the account it filled in itself.
4. **Where it holds.** For the page's announcement, in the tab's page and in
   frames; for the choice among layouts, where a refused step no longer counts
   as shown; for a chooser's branch shown without a click; after a passkey
   button that led to no request; and once more for the login's own wait at the
   step it started at, as when the page changed since or a resumed login has
   typed nothing yet. That wait ends `elements-timeout` with `identifier`, never
   `credential-rejected`, and the login is then `blocked` `retry-limit` at once,
   with no second wait, and the page goes for repair as in 6 while that status
   stays. A `passkey` route's button counts as missing there though it shows,
   since the login took another route or pressed it in vain. Nothing is sent
   after a step of the person's own in the document since the login ran there
   (`person-step`), as the site may be about to take the page away, nor under a
   CAPTCHA they have not solved (`captcha`), as for a page sent while its login
   runs ([ADR 0041](0041-repair-stale-recipes.md)). A login on a list of
   accounts that ends so on the form of its `other` branch sends nothing either
   (`chooser`): that form is part of the list, and the repair of a start page
   adds no branch to one. `recipe.repair` logs each as `skipped`. A login under
   way past that step waits as before, and so does the fill of a verification
   page ([ADR 0035](0035-page-kinds-per-site.md)), which presses nothing.
5. **Beside another route's first step.** A page is announced once any route's
   first step shows, as a passkey button beside such a password. So once the
   account's plan takes the password route, that route's own first step is
   checked too. Refused, the login goes to the next layout whose plan passes and
   whose own first step shows, also one that fits the page less by its elements.
   When none is left, nothing starts: the answer marks the first steps the
   account cannot take as `barred`, which the page then neither announces nor
   reports as found, so it is read as in 6 after the step wait. When instead the
   account's plan is refused in a layout whose own first step shows, as for an
   item without a field it types, that refusal stands: the page is not stale.
   Only a `password` variant's first step counts for that. A layout that shows
   its passkey button alone, for an item that can take neither the button nor
   the layout's fields, leaves the page to the other layouts in the same way.
6. **Repair.** A first step refused so counts as missing: the page's report
   carries `identifier` with what it missed, and it is stale unless another
   first step was found. The repair adds a layout that types both, in place of
   the least recently used of three. That layout starts on this page, and the
   password-only one still starts on its own page.
   `login.refused` `first-step-missing` carries `startMiss` `identifier`.
7. **An account filled in late.** While such a step is watched, `input` and
   `change` events check the page again as a change of its elements does, for as
   long as the document watches its first steps, also after the step wait
   ([ADR 0082](0082-waits-on-signals.md)).
8. **A passkey button to press instead.** Such a login may press a passkey
   button before it types anything
   ([ADR 0036 amendment of 2026-12-25](0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25)),
   so the page is announced beside the empty identifier too once such a button
   shows (readiness `orPasskey`): one of the recipe's `passkey` handlers there
   that can be pressed, or, for a layout without one, a button whose words name
   a passkey, which the login learns first. It starts only when no layout's own
   first step shows, in the tab's page, for an item with a password and a
   discoverable passkey; for any other the page is watched on without the button
   (5). The layout's own `passkey` route needs none of this: its button is a
   first step of its own. After the look for the button the step waits again for
   a form that asks for no identifier, so the password is never typed beside an
   empty one. When the press leads to no passkey request, as
   [ADR 0034](0034-answer-page-passkey-requests.md#amendment-a-button-that-leads-to-no-request-2026-12-25)
   reads that, the login ends watched as `challenge`, with `elements-timeout`
   and `identifier`, and the page goes for repair, for a handler's button as for
   the route's.

Consequences:

- JAL's form costs one paid repair and signs in from then on. Until it is
  repaired nothing is typed there.
- A form shown again after a logout on which only such a layout matches no
  longer counts as that layout's first step until the repair.
- A value a script sets without an event changes nothing the page can watch, so
  a page that shows no other change starts at the end of the step wait (10
  seconds), or, set later, at the page's next change.
- Known limit: an identifier input that appears only after the page announced
  its start fails that login at the end of its step wait, with nothing typed.
  The repaired layout starts at the next page load, not in the same document.
- Known limit: a page that shows the next step of a form under the same path,
  with the number the person typed kept in a writable input of the same ID or
  name, reads as still being typed in, and starts nothing.
- Known limit: a page beside whose identifier a passkey button shows that the
  service does not take for a sign-in is judged once per login, within the
  judge's limits, before it goes for repair.
- Known limit: a site that shows an empty, writable identifier input it does not
  need above the password of a remembered account no longer starts, and is sent
  for repair, whose layout types the identifier too.
- Known limit: an identifier input that no words or `autocomplete` name, that
  stands beside another unmarked one, or that shares neither a form nor a
  section with the password, is not recognised.

Alternatives: any other text input in the form blocks, as `form-input` does for
a later step (stops forms with a CAPTCHA or an optional field that start today);
only ranking the layouts differently (the page has no better layout before the
repair); not recording a rejection where no identifier was typed (the password
would still be sent).

## Amendment 2026-12-25: a code page learned when it opens

Status: an agent's choice within the owner's decision of 2026-12-24 (14:59 UTC)
that Pateat fills in and submits the code of a page that opens directly; not
confirmed by the owner. Implemented; local tests with synthetic pages only, not
checked on a real site.

Context: the
[amendment of 2026-12-24](#amendment-2026-12-24-a-start-at-a-code-handler)
starts a login only at a handler the recipe already has. On 2026-12-25 JAL's
recipe had been learned afresh a few hours before, with the member number's page
alone ([#2063](https://github.com/risu729/pateat/issues/2063)). A signed-in
member's press at 19:16:01 UTC showed the mailed code's page by 19:16:04, fumi
received the mail at 19:16:05.7, and Pateat only logged `login.refused`
`not-started` with `first-step-missing`. A handler was learned only while a
login ran, and none can run there without the handler, so the page would have
stayed the person's on every visit.

Decision: a page that a login would start at if its `sent-code` or `totp`
handler were known is sent to the judge, with a question of its own. The service
stores the handler, the document announces itself again, and the login starts by
rules 1 to 8 of the 2026-12-24 amendment, with its refusals and its 10 minutes
unchanged.

1. **Which page.** The top document shows one empty code field, and rules 1 and
   2 of that amendment hold for it apart from the handler's button, which nobody
   knows yet. So nothing is asked where the page shows an amount, words of
   something other than a sign-in, or another text input. The device reads this
   before anything is sent (`codeStartKind`), and refuses the purposes under
   "What else a code may do" below.
2. **Which recipe.** The one login recipe with a step on the page's path, or
   else the origin's only one. With several, or with a `confirm` or `unclear`
   recipe on the path, nothing is asked: the handler could go to the wrong one
   ([amended 2026-12-26](#amendment-2026-12-26-a-code-page-on-an-origin-with-several-recipes)).
3. **When not.** Nothing is asked when no login could start: the site is held or
   at its limit of logins, asks which account to use every time, or shows a step
   a login starts at; no single item is the one a new login would use, or it
   makes no code for `totp`; no paired service is there for `sent-code`; a login
   of the origin is on record in the tab; or, for `totp`, the page shows a
   signed-in marker of any of the origin's recipes or those cannot be read, as
   the start itself would be refused (`signedInMiss`). Nor where the page's
   words say that its code does something else than sign in
   ([below](#what-else-a-code-may-do)). A page whose code
   [the rule for a page after a login](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)
   takes stays that rule's, which fills the code and presses nothing: that is
   the owner's later decision, and such a page is known to come after a login.
4. **How often.** Once per document and path, for one tab of a site at a time
   for a mailed code. The request goes through the existing judge route, with
   its models, limits and request log. Its question and its kept judgements are
   its own ([below](#the-question-to-the-judge)), so a page judged before in
   this way costs nothing. The page is described as a login's code page is, with
   the username hidden; when the username cannot be read, nothing is sent.
5. **The mailed code's wait** is registered as soon as the page shows, before
   the judge is asked, and the login that starts takes it over
   ([ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-code-sent-before-its-wait)).
6. **The person comes first.** When they type into the field, leave the page or
   pause the site before the answer, no login starts. The page is not sent for
   recipe generation while it is being learned.
7. **When it does not work.** The judge says no, fails or names a handler that
   the page does not show; the recipes cannot be read again; the start is
   refused. The wait then ends and the page is the person's. The worker asks the
   document to answer `login.reconnect` only once it asks for no start any more
   (`settle`): right after its announcement when it finds nothing to start at,
   else once the start was answered or the document gave up asking again. A wait
   that no login took over by then ends as `not-started`. No timer is involved.

`login.document.code-field` says with `start` which kind of handler a login
could start at. The log has `recipe.judge` with `codePage` and `login.code-wait`
with `confirm-start`.

**An input nobody can see.** JAL's form has a second text input of 1 by 1 pixel
without ID, name or label, right after the code's. Rule 1's "other text input",
the rules of ADR 0035's amendment and the judge's description already left it
out by the existing notion of a present control (`presence`). Only the search
for the sentence beside the field did not (`otherEntryField`), so it stopped
there and the page did not read as one that sent its code. It uses the same
notion now.

For the times above: the page shows by 19:16:04, and its wait is registered
right after the document announced itself. The mail of 19:16:05.7 comes to that
wait, or, if the service was slower, is still taken when fumi offers it after
the registration. The judge's answer takes a few seconds, and the code waits
encrypted meanwhile. Then the login starts, types the code and presses 「送信」.

Consequences:

- The first visit to such a page costs one judgement, and the code goes in on
  that visit. Later visits start at once, without the judge.
- Known limit: a page whose sentence about the mail stands far from the field or
  beside other elements in one parent does not say enough for rule 1, so nothing
  is asked.
- Known limit: the purposes are read in English and Japanese. In another
  language, or in words not listed, the judge alone tells them apart. Its new
  instructions were not run against a model: no paid call was made.
- Known limit: a site whose title or heading always names such a purpose, as a
  registration or booking service whose brand is such a word, gets no start at a
  code page, also where one started before.
- Known limit: an origin with several login recipes, none of them on the page's
  path, learns nothing here
  ([amended 2026-12-26](#amendment-2026-12-26-a-code-page-on-an-origin-with-several-recipes)).
- Known limit: a worker that stops while the judge reads loses the wait. The
  document then reports its field again, and a code given to the first wait is
  the person's.
- Known limit: of two tabs of a site opened together, only the first learns a
  mailed code's page.

Alternatives: learning the page only after the person typed the code (the first
visit stays manual, and nothing says that the code was accepted); starting a
login before the handler is known and judging within it (a login with no step to
run, whose failure would hold the site for 10 minutes); typing the code without
the judge and pressing the form's only button (the device would then choose what
to press by itself, which no login does); appending the question to the judge's
usual instructions, as a stop's page does (they would still say that Pateat just
took a step of a sign-in).

### What else a code may do

A page that signs a person up, registers a phone, links an account, authorizes a
device, exports data, confirms a booking or sets up an authenticator asks for a
code just as a sign-in does. Before this amendment only a login's own steps, or
a handler learned in one, led to a start, so such pages were rare. Here a page
is met with nothing before it, so the device refuses these purposes before
anything is registered or asked. It extends the words of the 2026-12-24
amendment, in English and Japanese (`codeApprovesOther`).

- They are read from the title, the first-level headings, the headings of the
  field's part of the page, the text at the field and the code's button. Links
  are not read. A button beside the field counts only when it is the only one:
  **Create an account** or **Change email** beside **Verify** says nothing of
  the code, unless its words move money. The start itself reads the handler's
  own button.
- Words of opening an account do not count in a text that also names a sign-in,
  as "Log in or sign up", nor in "Don't have an account?". 登録済み, 「ご登録の
  メールアドレス」 and "your registered phone number" describe and do not count.
- "Register this device", "Set up a passkey", "Allow access", 「LINE連携」 and a
  bare "Register" count in a title, a heading or the button only, as text at the
  field may offer to remember the device or say what the sign-in opens.
- The same words now also keep a login from a **known** code handler, and from
  the code of a page that the person's own steps or the password led to on
  another origin (`codePageMiss`): their code would open or link something too.
  For a page after a login
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login))
  they only say that the page is no login's; its code is still filled in there
  and never submitted.

### The question to the judge

The judge's usual instructions say that Pateat just took a step of a sign-in and
that a challenge that asks for a code always names it. Neither holds here, and
the answer leads to a code being submitted without the person. So the request
says `direct`, and the judge gets instructions and a response format of their
own (`packages/inference/src/completion-direct.ts`):

- It is told that no step came before the page and that Pateat will submit the
  code. It answers `challenge`, with the code's field, button and source, only
  for a code that finishes signing in to an existing account, or that proves who
  the signed-in owner is so that they can view the account. Every other purpose,
  the ones above and payments, transfers and changes of settings by name, and
  every doubt is `unclear`.
- The format holds no other answer: no signed-in marker, rejection, passkey or
  password button. The service keeps the `sent-code` or `totp` handler, by the
  checks of any judged code, and nothing else.
- The question has its own prompt version, under which its judgements are kept.
  A judgement of an ordinary login's page never answers it, nor the reverse.
- The models are the owner's choices for the judge, in their order, each with
  the same question. Clef answers no judge request.
- Only a page on the recipe's own origin is judged so, on the `password` route
  and never for a branch of a list.

## Amendment 2026-12-26: a passkey page whose button the form also has

Status: an agent's choice after
[#2063](https://github.com/risu729/pateat/issues/2063) and
[#2261](https://github.com/risu729/pateat/issues/2261), not confirmed by the
owner. Implemented; local tests only, not checked on the real site. Amends rule
4 of the
[amendment of 2026-12-20](#amendment-2026-12-20-a-passkey-handler-learned-from-the-start-page).

Context: on 2026-12-26 at 09:01 UTC (the owner's Chrome) JAL showed its passkey
page at `https://jallogin.jal.co.jp/contents/login` again. The page went for
repair and the model named "ログイン" as its passkey button, but the service
wrote nothing. The recipe had been learned again after a revocation, and its
only layout fills the member number on that path and presses "ログイン" to send
it. Rule 4 gives no handler to a layout that names the button. On 2026-12-25 the
page was learned only because the recipe had a second layout without that
button. So the page could never be learned, and one paid call a day was spent on
it.

Rule 4 has a reason: a handler was entered once its button showed, and that
button also shows on the form's own page. A login that had just sent the number
would have taken the page, while the site still answered, for the passkey's, and
pressed the button a second time. The check of a bare step button beside a field
([ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25),
rule 8) came later and does not close this: a form that locks its field while it
sends it shows no field to type in either.

Decision:

1. **What is written.** A layout that names the button only as the click that
   sends the fields a step typed on the same page takes the handler too, when
   the answered button is a step button under a heading that names the passkey
   (rule 2 of the 2026-12-20 amendment). A click without such a field, or one
   whose fields are all entered on the page's software keyboard and so may be
   read-only, still keeps the handler out, and so does the button in any other
   place: another handler, a marker, the account switch or the `passkey` route.
2. **Which page it is.** A `passkey` handler whose button a step of its layout
   clicks on the same path (`pressesStepButton`) counts as shown only while the
   page reads as the one it was learned on (`passkey-heading-button`): a heading
   names the passkey sign-in, the button is one of its enabled step buttons, and
   the page has no field but a read-only one that shows a value. This holds at a
   start, before a step of a running login, on the page after its click, and
   once more in the task that presses the button. The form's page fails it
   whether its field is empty, filled, locked or not drawn yet, as its heading
   names no passkey. One whose heading does fails it too while its field shows,
   unless that is read-only with a value. Every other handler is read as before.
3. **A running login.** After the number's click the login does not hold that
   button, as it holds a handler's, so the passkey page in the same document
   enters the handler and its button is pressed once. The number's page shown
   again after that press is the person's (`challenge`), as for any handler
   whose page shows again.
4. **Beside other rules.** A repair counts such a handler as the page's own only
   where it shows by rule 2. A `totp` or `sent-code` handler may still be
   learned with the same button on that path, since its page has a field. The
   judge adds no `passkey` handler with a step's button, as before: the next
   start on the page learns it.

Not chosen: a layout of its own for the passkey page. Its only step would be the
same button, so it would match the form's page too, and it would take one of the
recipe's three places.

**The day's repair.** The repair that wrote nothing on 2026-12-26 holds the
recipe until the next UTC day in two places, each per recipe and device and
whatever the revision: on the device (`pateat.recipe-repairs.v1`) and in the
service (`recipe_repairs`, [ADR 0041](0041-repair-stale-recipes.md)). A new
release ends neither, so a recipe held that day learns the page from 00:00 UTC
of the next one. This stays: to end the hold with its reason, both would have to
record which rules refused the answer, with a D1 migration and a number to raise
by hand with each such change, for less than a day.

Consequences:

- JAL's page is learned after one more paid call (about $0.02), and the login
  starts there at once and on each later visit.
- An extension older than this amendment reads the recipe, whose format did not
  change, but does not check the heading: it could press the button once more on
  a form that locks its field while it sends it.
- Known limit: a form's own page whose heading names the passkey too, as an
  offer, and that locks its field with the value in it while it sends it reads
  as the passkey's, so its button is pressed once more.
- Known limit: a code page whose button is the same one too, on the same path
  right after the passkey's press, is the person's: the login still reads that
  button as the passkey's. A code page with a button of its own is typed as on
  any other page.
- Known limit: a page that changes its heading, so that it no longer names a
  passkey, is the person's again, as it is not learned either.

## Amendment 2026-12-26: a code page on an origin with several recipes

An agent's choice, not confirmed by the owner.

Context: `auth.openai.com` holds three recipes: a list of accounts, the address
page and the password page. After the code of `chatgpt.com`'s own dialog the
site moved the tab to `https://auth.openai.com/email-verification` on 2026-12-26
at 10:28 UTC and mailed a second code
([#1670](https://github.com/risu729/pateat/issues/1670)). No recipe has a step
on that path, so by rule 2 of
[a code page learned when it opens](#amendment-2026-12-25-a-code-page-learned-when-it-opens)
nothing was learned, no wait stood and the code was the person's, as it would
have been on every visit.

Decision: where several login recipes would do and none has a step on the page's
path, the page is learned for the only one that types the account alone, nothing
but the username in all of its layouts and variants. What such a site asks for
after the address is what the recipe does not say, and a mailed code is one of
its answers. With none or several such recipes nothing is asked, as before. A
list's branches still do not count.

A login of another recipe, as the password page's, may reach the same code page
and learn it for its own recipe, since a running login uses its own handlers
only. Two recipes' handlers on a page started neither login. A handler of a
mailed or texted code that is the same in every part in each of them (since
[2026-12-27](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-27-a-code-pages-channel-is-not-fixed)
whatever its channel) now starts
one, with the first recipe whose plan passes for the account, as among one
recipe's layouts. Handlers that differ, and those of a passkey or an
authenticator app, still start nothing.

Which account the login uses is
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-12-26-the-account-of-the-login-that-moved-the-tab)'s
question. All other rules of the two amendments on code pages hold, and the
mailed code's wait still stands before the judge is asked.

Known limit: such a page may also offer a passkey, as OpenAI's "Continue with
passkey". A login that starts at a code page types the code and does not look
for that button, which was so before.

Tested with synthetic pages only; not yet checked on OpenAI.

## Amendment 2027-01-01: a first step that types the code alone

A code page that opens with no step of the login before it may be stored as a
layout of its own, whose first step types the authenticator app's code. It is
the same page to the person as one a `totp` handler stands for, but a login that
started there kept none of the rules of the
[amendment of 2026-12-24](#amendment-2026-12-24-a-start-at-a-code-handler): it
could not start while another login held the site's code pages, yet held nothing
itself. So a refused code was sent again in each new tab. And it typed the code
on a page that had come to approve a transfer. Since
[#2665](https://github.com/risu729/pateat/issues/2665) such layouts are also
learned beside a list of accounts
([ADR 0041](0041-repair-stale-recipes.md#6-chooser-and-sign-in-entry-recipes)).

A login that starts at such a step, in the recipe's form or a list's branch
shown alone, now:

- **Holds the site** for 10 minutes from its start and again from its end, as
  rule 6 says. A login the person asks for in the popup is still not held, and
  one whose page took nothing of the code holds nothing, since no code was
  refused: the page is read only as the code goes in, after the start.
- **Reads the page again** just before the code goes in and before its button is
  pressed (`codeStart` `step-totp`): nothing is typed or pressed where the page
  says that the code approves something other than a sign-in, shows an amount in
  the code's form, the headings or the words at the field (rule 2), or says that
  it sent the code to the person (`code-sent`). The code is then left to the
  person, and a refused press ends the login as failed (amendment of
  2026-12-24). Nor is a code typed into an input that holds something, or where
  the page's header or navigation shows another account, which ends the login
  with no switch pressed (rule 5).

Three parts of rules 1 and 2 do not hold here, since the layout was learned from
the page and logins already start at such steps: a page that names no source for
the code still gets it, another text input, such as a search box, does not stop
it, and neither does an amount elsewhere on the page, such as an advert's.

Known limits: a page that asks for something else without the words of rule 2 or
an amount at the code gets the code, as before. A signed-in marker still ends
such a login `authenticated`, unlike rule 4.

Tested with synthetic pages only.

## Amendment 2027-01-01: a handler beside a signed-in marker

Status: an agent's choice, not confirmed by the owner, for
[#2635](https://github.com/risu729/pateat/issues/2635); implemented, tested with
synthetic pages only.

**Problem.** A `passkey` handler shown after a finished login counted as a
logout: the tab's login was forgotten, and a new one was to start at the
handler. None started when the page also showed a signed-in marker of the
origin's recipes, so the page was left alone, and the tab no longer counted as
signed in. At Qantas the page that asks a signed-in person for their passkey has
both: the button "VERIFY", which the recipe learned during a login, and the link
"Back to My Profile", which it learned as its signed-in marker. So the page was
never read as one that only confirms the person
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey)),
which the login's record is needed for.

**Decision.** A `passkey` or `totp` handler that shows beside a signed-in marker
of the origin's recipes, or while these cannot be read, is no logout: no login
would start there, so the tab's finished login is kept, and the page is one
after the login. A `sent-code` handler still counts, as it starts a login beside
such a marker too. Without a marker nothing changes.

This also holds in the document the login completed in, within the 30 seconds in
which
[ADR 0029](0029-local-sign-in-state.md#amendment-read-the-result-at-once-and-correct-it-2026-11-03)
corrects a completion: a login by the passkey may end on such a page. Corrected,
the tab would have asked for an account, with nothing to fill. The cost is a
login by another value that such a marker ended too early, on a page that asks
for the passkey as its second factor in place: it stays `authenticated`.

**Consequence.** A site that leaves such a marker on the page after a real
logout keeps the tab's login until its first step shows, or another page shows
the handler without the marker. Until then Pateat presses no sign-in entry of
the site there. Before, no login started on such a page either.
