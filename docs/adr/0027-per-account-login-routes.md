# ADR 0027: Login routes and second-factor pages chosen per account

Status: accepted by the owner on 2026-10-11 (13:47 UTC). Deliveries 1
(custom-field names and Text shapes in generation) and 2 (handlers with the
`passkey` handler) are implemented, and so are delivery 3: part A (`password`
route variants and start detection over them) and part B (the start page's
`passkey` route), and delivery 4 (the `totp` handler), whose deferred part, a
code made from a custom field, is implemented by the amendment of 2026-10-23
(owner, 2026-10-23: a Text or Hidden field shaped like a TOTP key is flagged and
becomes the `totp` field, never a raw slot)
([A TOTP code from a custom field](#amendment-2026-10-23-a-totp-code-from-a-custom-field));
delivery 5 (the `sso` route) is not implemented end to end; local discovery and
separate declarative entry generation are implemented in the
[2026-11-12 amendment](#amendment-2026-11-12-sso-entry-contracts-and-generation).
Its item fact, route order, custom-field offers and model input are amended on
2026-11-07 by
[ADR 0085](0085-one-item-for-native-and-sso-login.md)
([amendment](#amendment-2026-11-07-one-item-for-password-and-sso)). How the 20
judgements a recipe has a UTC day are counted is amended on 2026-12-24
([amendment](#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)).
That the model never gets an item's name has one exception since 2026-12-25
(owner, 17:46 UTC,
[amendment](#amendment-2026-12-25-item-names-sent-to-choose-a-card)).
Amends
[ADR 0007](0007-existing-passkey-assertions.md) and
[ADR 0021](0021-account-choice-outside-settings.md) (which item answers a
passkey request during a login), [ADR 0010](0010-inference-field-hints.md) and
[ADR 0016](0016-recipe-generation-trigger.md) (custom-field names and Text
shapes in automatic generation),
[ADR 0013](0013-service-held-recipes-and-settings.md) (bindings per route),
[ADR 0018](0018-recipe-generation-route.md) (when a page is judged and the
judge's limits) and [ADR 0026](0026-sign-in-through-identity-providers.md) (SSO
as a route). Each part lands in its own PR (see [Delivery](#delivery)); the ADR
0010 and ADR 0016 status notes land with the custom-field part. When a page
after a step is judged is amended by [ADR 0029](0029-local-sign-in-state.md),
whose first part of delivery 2 (completing on confirmed evidence of a sign-in,
on the `password` route) is implemented. Amended on 2026-10-12 by the owner
(13:08 UTC): a top-level `password` login that ends `challenge` or settles as
unknown is watched for 10 minutes
([Watching after a challenge](#watching-after-a-challenge)); implemented.
Amended on 2026-10-12 by [ADR 0034](0034-answer-page-passkey-requests.md): a
recipe without a passkey button gets a `passkey` route that answers the start
page's own conditional request, chosen or switched to when the page asked, and
that route falls back to the recorded `password` variant when the site does not
sign in (implemented). Amended on 2026-10-12 by the owner (decision card
answered "fill" at 19:21 UTC): a `totp` handler also takes a code split into one
input per digit ("Split code inputs" in
[Implementation choices](#implementation-choices)); implemented. Amended on
2026-10-12 by the owner (decision card answered option A at 22:04 UTC): the
judged page also carries up to three short texts near its code field, so the
judge can read where the code comes from when the page says so outside the code
form ("Text near the code field" in
[Implementation choices](#implementation-choices)); implemented. The rule that
only a code the page says comes from an authenticator app is learned was
unchanged then (changed on 2026-10-13, below). Amended on 2026-10-13 by
[ADR 0036](0036-passkey-after-the-identifier.md): an item without a password but
with a passkey takes the `password` route up to the step that fills the
password, answers its page's passkey request there, and otherwise ends
`challenge`, watched (implemented). Amended on 2026-10-13 by owner decision
(03:30 UTC card, 04:01 UTC go-ahead): a code page that says nothing about where
the code comes from (the judge's `source` is `unknown`: no authenticator app, no
SMS, email, phone, call or address it was sent to, and no other source such as a
recovery code, card or hardware token) adds a `totp` handler under the same
field and button checks, so the item's TOTP is typed once; a wrong code ends the
login without a second code, and a code the page says was sent to the person or
comes from another source still adds nothing ("Learning a `totp` handler" in
[Implementation choices](#implementation-choices)); implemented. On 2026-10-13
(build `fdf57ef`) Resend's code page was dropped with
`totpDropped=source-unknown`, and on ニコニコ's two-step page nothing near the
code field says where the code comes from. Amended on 2026-10-13 by
[ADR 0021](0021-account-choice-outside-settings.md) (D): a login that settles
unknown on the sign-in form shown again, with its password input and no other
sign, stops being watched once that reading is confirmed; the tab asks for an
account at once (implemented). Amended on 2026-10-13 by the owner (05:39 UTC)
through ADR 0036 rule 6: at the stop of a login of an item without a password
but with a passkey, a "sign in with a passkey" button beside the route's
password field is pressed when the item has a passkey (implemented). How it is
done is an agent's extension, not confirmed by the owner separately: the stop's
page may be judged once with `stop: true`, the service keeps only a `passkey`
handler from it, and a `password` login never enters a `passkey` handler on a
path where its plan still has a route step to run that fills the password or
while a fill field of the route shows. Amended on 2026-10-18 by
[ADR 0048](0048-password-method-button.md) (owner, 01:38 UTC, option B): the
judge may also name a button that goes on to the password on a page that asks
how to confirm the sign-in, stored as a third handler kind, `password`, entered
only by a `password` login that has not filled its password, before other
handlers shown with it, and only when its text names a password choice
(implemented). Amended on 2026-10-23 by
[ADR 0067](0067-software-keyboard-entry.md): a route step's fill on a page's
software keyboard, followed on its path by its submit click, is taken as
submitted by the page as a code is: while the fill runs, when the page moves to
another path or takes the field out of the document after a key press; when a
new document replaces it after the page told the background of its first key
press, while the fill runs or once it went in and before the click is prepared,
but not after a stop the fill answered; and after the fill and before the click,
when the page moved to another path or shows a signed-in marker or the rejection
without the button.

Amended on 2026-10-18 by [ADR 0049](0049-start-at-a-later-step.md) (owner, 01:40
UTC, implemented): a later step a login may start at releases a watched login as
its first step does, and the start page's `passkey` button is not offered to a
login that starts at a later step.

Amended on 2026-10-18 by the owner (decision card "Should custom-field slot
names come from the names of the page's fields instead of the LLM?", answer "go
ahead", 08:58:31 UTC): a custom-field slot is named from the page's text for its
field, not by the model
([slot names from the page](#amendment-2026-10-18-slot-names-from-the-page)),
which replaces the model's names in
[Custom fields in generation](#custom-fields-in-generation), "Generic IDs" and
the alternatives' slot names under "Generation" in
[Implementation choices](#implementation-choices); implemented.

Amended on 2026-10-19 by the owner (decision card on keeping slot names when a
recipe is generated again, answer "A: use the previous names", 01:22 UTC): a
custom field that the owner's saved bindings of the recipe already name keeps
that name on any generated page
([slot names from the bindings](#amendment-2026-10-19-slot-names-from-the-bindings)),
which amends [ADR 0018](0018-recipe-generation-route.md) (the service reads the
bindings while generating) and [ADR 0012](0012-inference-request-log.md) (a
logged result may hold a name the page does not show); implemented.

Amended on 2026-10-19 by the owner through
[ADR 0053](0053-passkey-only-generation.md)
([passkey-only start pages and wider passkey words](#amendment-2026-10-19-passkey-only-start-pages-and-wider-passkey-words)):
a start page that shows only a passkey button is generated, as a recipe with
only the `passkey` route (recipe shape by decision card at 20:31 UTC; SSO-only
start pages still are not), and the words that name a passkey button also take
device unlock words such as Face ID, Touch ID, Windows Hello and 指紋認証 (20:29
UTC, "broad is fine"); implemented.

Amended on 2026-10-19 by the owner (22:48 UTC, "yeah sounds good. go ahead"):
the slots a saved binding does not name are filled as for an item without one,
after the variants were tried with the binding as it is, and the binding is
widened by them after `authenticated`; the same rule applies at login start, at
a continuation's takeover and at each step, and a refused takeover logs why
([saved bindings that lack a slot](#amendment-2026-10-19-saved-bindings-that-lack-a-slot)),
which amends [ADR 0013](0013-service-held-recipes-and-settings.md) (bindings are
widened) and [ADR 0018](0018-recipe-generation-route.md) (the takeover);
implemented. Amended on 2026-10-23 by
[ADR 0065](0065-optional-pages-after-a-sign-in.md) (owner, 12:27 UTC): a watched
login's page judged `optional`, with no sign and no evidence, completes it as
`signed-in` does once the password or a second factor was sent (implemented,
local tests only). Amended on 2026-11-03 by the
[ADR 0029 amendment of 2026-11-03](0029-local-sign-in-state.md#amendment-read-the-result-at-once-and-correct-it-2026-11-03)
(owner, 11:15 UTC): each new page of a watched login completes on a signed-in
marker or a `signed-in` reading of its loaded document as soon as it shows them;
only the other readings, and the judge, still wait for `WATCH_SETTLE_MS` (3 s).

Amended on 2026-11-07 by
[ADR 0019](0019-local-diagnostics-and-logs.md#amendment-a-watched-result-has-one-final-problem-line-2026-11-07):
the persistent alarm ends expired watches and their provisional result is info
until a final failure. Earlier references below to a watched line being warn are
historical.

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; implemented): a `password` login in a frame is watched too.

Amended on 2026-11-08 (owner, 04:53 UTC; implemented): a handler whose click the
document still holds and that shows again there holds the page as its button
does
([A held handler shown again](#amendment-2026-11-08-a-held-handler-shown-again)).

Amended on 2026-11-08 (agent, for the owner's issue #1409; implemented): the
judge's code field may also be a text input with no `inputmode` or
`inputmode="text"`
([A code input without inputmode](#amendment-2026-11-08-a-code-input-without-inputmode)).

Amended on 2026-11-08 (agent, for the owner's issue #1413; implemented): a
username or password never goes into an input marked `one-time-code`
([No account in a code input](#amendment-2026-11-08-no-account-in-a-code-input)).

Amended on 2026-11-17 (owner, decision card answered option 1 at 08:49 UTC;
implemented): a code field's page is read as an authenticator app's code, a sent
code or neither by its words, a `totp` handler is never entered on a page that
says its code was sent, and a watched login types the item's TOTP once into a
page that names an authenticator app, also one its document swaps in place
([Where a code comes from](#amendment-2026-11-17-where-a-code-comes-from)).

Amended on 2026-11-18 (owner, decision card answered at 02:16 UTC; implemented,
not merged): after the passkey button's click, the login goes on with a layout
of the recipe that asks for the account first when that layout shows; the route
is still chosen as rule 1 says
([A passkey button before the account](#amendment-2026-11-18-a-passkey-button-before-the-account)).

Amended on 2026-11-21 (agent, for the owner's My Digital Connect login;
implemented): a handler that already ran counts as shown again only while its
page shows, or while the sign-in page shows again, so a signed-in page that
keeps the handler's form hidden is read for its result
([A handler's form kept hidden](#amendment-2026-11-21-a-handlers-form-kept-hidden)).

Amended on 2026-11-21 (agent, for the owner's issue
[#1750](https://github.com/risu729/pateat/issues/1750); implemented): the
judge's code field may also be a plain text input whose `maxlength` is 6 to 10
([A plain code input with a maxlength](#amendment-2026-11-21-a-plain-code-input-with-a-maxlength)).

Amended on 2026-11-22 (owner's request at 20:49 UTC on 2026-11-21 to fix the
gaps that amendment left; implemented): a watched login types the item's TOTP
into a page whose only code input is such a plain text input, and "app
authentication" names an authenticator app
([A watched page with a plain code input](#amendment-2026-11-22-a-watched-page-with-a-plain-code-input)).

Amended on 2026-11-22 (owner's request at 20:49 UTC on 2026-11-21; implemented):
an input with a `maxlength` of 0 is a field that cannot be filled, not one
without a limit
([An input with a maxlength of 0](#amendment-2026-11-22-an-input-with-a-maxlength-of-0)).

Related on 2026-11-21: [ADR 0089](0089-identifiers-split-over-several-inputs.md)
fills an identifier split over several inputs by its own rule, apart from the
split code inputs here
([below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Related on 2026-12-09: [ADR 0091](0091-chosen-characters-of-a-secret.md) (owner,
16:25 UTC, implemented) fills a few characters of a secret at positions the page
names, one per input or select, by its own rule. An input of such a group is
never a code input, here or in the split code inputs' rule.

Amended on 2026-12-11 by [ADR 0092](0092-codes-and-links-sent-to-the-person.md)
(owner): a code page whose code was sent by email or SMS gives a `sent-code`
handler, which types the code fumi offered for that login (implemented as ADR
0092's delivery 6: the handler kinds are now `passkey`, `password`,
`authenticator`, `totp`, `sent-code` and `detail`), and an item with neither a
password nor a passkey gets a `sent` route, tried last (not implemented).

Amended on 2026-12-11 (owner, option A of a decision card at 06:13 UTC;
implemented): on the `passkey` route, a passkey button that shows but cannot be
pressed gets the account identifier first, typed with the recipe's leading
`password` route fills, and is then pressed once it can be
([A passkey button that waits for the identifier](#amendment-2026-12-11-a-passkey-button-that-waits-for-the-identifier)).

Amended on 2026-12-30 (an agent's choice, not confirmed by the owner;
implemented): that login does so too after a press that only opened the view
with such a button
([A passkey button that only opens the view asking for the identifier](#amendment-2026-12-30-a-passkey-button-that-only-opens-the-view-asking-for-the-identifier)).

Amended on 2026-12-19 by
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-19-a-start-at-a-passkey-handler)
(owner, 16:00 UTC, decision card "A: start from the passkey branch";
implemented, local tests only): a handler is no longer entered only after an
effect step or during the watch. A page that shows a recipe's `passkey`
handler's element and none of the origin's recipes' first or later steps starts
a new login with that handler entered at its start: the attempt's plan is the
variant's steps, never run, followed by the handler's press, and its `handlers`
holds the handler from that step. Such a login never switches route, as any
login with a handler entered. Since 2026-12-24
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler))
a `totp` or `sent-code` handler starts one too; `authenticator`, `password` and
`detail` handlers are still entered only after an effect step.

Amended on 2026-12-24 (agent, for the owner's issue
[#2062](https://github.com/risu729/pateat/issues/2062);
[below](#amendment-2026-12-24-a-sent-code-of-four-or-five-inputs-some-without-a-name)):
a sent code may be split over 4 or 5 inputs, and a split code's inputs that no
locator names alone no longer keep the page from the judge.

Amended on 2026-12-24 (agent, for the owner's issue
[#2063](https://github.com/risu729/pateat/issues/2063);
[below](#amendment-2026-12-24-no-authenticator-code-for-a-sent-code)): a page
that says its code was sent to the person offers no `totp` slot and keeps no
`totp` handler.

Amended on 2026-12-24 by
[ADR 0018](0018-recipe-generation-route.md#amendment-2026-12-24-ten-times-the-daily-limits)
(owner, 23:28 UTC; implemented): a recipe is judged at most 200 times a UTC day,
not 20, and the service stops at $50 a day, not $5.

Amended on 2026-12-25 (chosen by an agent, see
[the amendment below](#amendment-2026-12-25-an-apps-code-after-a-sent-one-in-the-same-input)):
a page that asks for an authenticator app's code in the input that took the sent
code is the next page, not the sent code's shown again.

Amended on 2026-12-25 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)
(owner, 03:57 UTC, implemented): a failure or a `rejected` judgement no longer
ends a watched login. It is marked `failureShown` and stays watched.

Amended on 2026-12-25 by
[ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25)
(owner, 03:43 UTC; implemented): a `password` login whose item holds a passkey
presses the page's passkey button, a `passkey` handler known or learned there,
before it types the password or a code, and a page that shows that button again
after its press gets no other method. Since 2026-12-30 so does one of an item
without a password, before it types the identifier
([ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-identifier-2026-12-30)).

Amended on 2026-12-25 (chosen by an agent, see
[below](#amendment-2026-12-25-a-sentence-far-from-the-codes-field)): a sentence
that states that a code was sent is read, and sent to the judge, from farther
away than the six parents of the code's field.

Amended on 2026-12-25 by
[ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site)
(owner, 14:29 UTC; implemented): right after the password, a page on another
origin of the site that asks for the authenticator app's code gets it, kept in
the recipe's `movedCodes` and not as a `totp` handler, which stays bound to the
recipe's own origin.

Amended on 2026-12-26 (chosen by an agent, see
[below](#amendment-2026-12-26-a-tel-input-longer-than-a-code)): the judge's code
field may also be a tel input whose `maxlength` is over 10.

Amended on 2026-12-30 by the
[ADR 0029 amendment of 2026-12-30](0029-local-sign-in-state.md#amendment-a-marker-the-page-showed-before-the-login-2026-12-30)
(agent change, not confirmed by the owner; implemented): a signed-in marker that
a page showed before the login began does not complete a watched login there.

Amended on 2027-01-02 (chosen by an agent, see
[below](#amendment-2027-01-02-a-passkey-button-the-judge-leaves-out)): a page
that offers several ways to confirm the sign-in gets its passkey button learned
also where the judge names only another way.

Date: 2026-10-11

## Context

A generated recipe is shared by every account on its origin and start path. Only
the binding (slot to vault field) is per account. Its steps are one line, and
its `completion` is learned from the first account whose post-login page is
judged
([ADR 0018](0018-recipe-generation-route.md)).

On 2026-10-11 (12:49 UTC) a generated recipe for `https://www.npmjs.com/login`
filled the owner's username and password and clicked "Sign In". npm then showed
its security-key page, `/login/webauthn`. That page was judged a challenge, so
no completion was stored, the account choice was not saved, and the owner
clicked "Use security key" by hand. Every later login would judge the same page
again. The owner decided at 12:52 UTC that this click must be automated too.

One linear step appended to the recipe (approved at 13:06 UTC as "option B")
fails once accounts differ, as the owner pointed out at 13:21 to 13:23 UTC. For
npm accounts A (security key), B (no second factor) and C (authenticator app):

- If B logs in first, A's step is never added.
- If C logs in first, C's page uses up the revision's only judgement, and B
  never teaches the completion.

Accounts on one site also differ from the first page on: one has a passkey and
signs in with "Sign in with a passkey", another types a password, another signs
in through Google ([ADR 0026](0026-sign-in-through-identity-providers.md)). Some
forms identify the account in different ways: SMBC asks for either a branch
number (3 digits) and an account number (up to 7 digits), or a contract number
(10 and 5 digits), plus the login password. A recipe must therefore branch, and
the branch must be chosen from the selected vault item.

## Decision

### Branches of fixed kinds

Recipes carry branches of a fixed set of kinds, each with a fixed requirement,
so the service can check every branch. Free-form conditions are rejected: a
model cannot learn them from one page and nothing could check them.

- **Routes** are the ways a start page offers to sign in. One is chosen from the
  item's facts when the login starts:
  - `password`: today's fill-and-submit steps.
  - `passkey`: click the start page's passkey sign-in button. It requires a
    discoverable passkey for the site; a key registered only as a second factor
    does not count.
  - `sso`: click one IdP's entry, as decided in ADR 0026.
- **Variants** of a `password` route, one per identifier set the page offers
  (SMBC's branch and account numbers, or its contract number). Each variant
  names its slots. The executor uses the variant whose slots the item's binding
  can fill.
- **Handlers** are branches on the page that appears after any effect step,
  chosen by what the page shows and run only when the item has the needed fact:
  - `passkey`: click "Use security key" or the like. It requires any usable
    passkey for the site.
  - `totp`: fill the TOTP code into the code field and click its submit button.
    It requires a TOTP secret.

A page that asks for a passkey by itself (`navigator.credentials.get` without
`mediation`, or with `optional` or, since an amendment of ADR 0007 on
2026-10-12, `required`) needs no branch: the bridge already answers it.

### The item's facts

The facts are read locally once, when the login starts, and recorded in the
attempt, so a service worker restart or a vault sync cannot change the route
during a login. They are never sent to the service or a model.

| Fact | How it is known |
| --- | --- |
| `password` | a new value-free catalog flag: the item's password is non-empty and not excluded ([ADR 0023](0023-synced-vault-policy.md)) |
| `totp` | a new catalog flag: the item has a TOTP secret and the field is not excluded |
| `passkey`, `discoverable passkey` | one `findVaultPasskeys` search per RP ID the origin may use; an incomplete search counts as not known |
| `sso` | the item's `SSO` field under ADR 0026's rules; an excluded field means no SSO, a duplicate or unreadable one stops the login |

Today the catalog lists `login.password` and `login.totp-code` for every login
item, whether or not they hold a value; the two flags fix that (owner, 13:42
UTC).

### Executor

1. **One route is chosen at start**, in this order (owner, 13:40 UTC: passkey
   before SSO), and recorded:
   1. `passkey`, if the recipe has that route and the item has a discoverable
      passkey; its button's click may go on with a layout that asks for the
      account first
      ([amendment of 2026-11-18](#amendment-2026-11-18-a-passkey-button-before-the-account)),
      and a button that waits for the account identifier gets it typed first
      ([amendment of 2026-12-11](#amendment-2026-12-11-a-passkey-button-that-waits-for-the-identifier));
   2. `sso`, if the item has it. An SSO item never uses `password` (ADR 0026);
   3. `password`, if the item has a password and its binding fills one variant.

   If none fits, the login stops with `no-route`. A login on the `passkey` route
   that reaches no signed-in page ends `challenge`; it never falls back to
   typing the password. Three exceptions are in
   [ADR 0034](0034-answer-page-passkey-requests.md): the `passkey` route that
   answers the page's own request on a recipe without a passkey button, a press
   of the button that led to no passkey request at all
   ([amendment of 2026-12-25](0034-answer-page-passkey-requests.md#amendment-a-button-that-leads-to-no-request-2026-12-25)),
   and a page that shows no passkey button
   ([amendment of 2026-12-30](0034-answer-page-passkey-requests.md#amendment-a-page-that-shows-no-passkey-button-2026-12-30)).

2. **The start is detected** by watching the first element of every route,
   without reading the vault, as today for one first step.

3. **After each effect step** the executor checks, in order: the completion, the
   rejection, the route's next step, then a handler whose path matches and whose
   first element is present.
   - Each handler runs at most once per login, so a wrong TOTP code is never
     retried into a lockout. A click on the code's button that failed without
     changing the page is not retried either, since a late click could submit an
     expired code: the login ends `retry-limit` (2026-10-12). The same holds for
     a route step's click after it fills only the `totp` slot, and since
     2026-12-26 also when that step fills the password with it.
   - If the item lacks the handler's fact, the login ends `challenge`.
   - After a click (a handler's or the `passkey` route's), the page is not
     judged while the clicked button is still there. This waits out a slow
     WebAuthn exchange or a chooser the person is answering.

4. **Passkeys during a login.** For a passkey request from the tab and origin of
   a login that has not ended, the bridge uses that login's own vault item
   instead of the site default or the ADR 0021 chooser. That includes pages that
   ask by themselves, such as a passkey prompt after the username. Frames on
   another origin and ended records do not count. A request this item cannot
   answer is passed to the browser or Bitwarden as today, so Pateat never signs
   in as another account.

5. **Bindings** cover the recorded route's slots, not every recipe slot.
   `resolveBindingFields`, `resolveLoginPlan` and `allowed()` change from
   "exactly `recipe.slots`" to that, so the `passkey` and `sso` routes need no
   password field. The `totp` handler reads the item's built-in TOTP field
   unless the binding names another field.

### Custom fields in generation

To produce variants, generation needs the names the owner gave the vault fields,
as ADR 0013 and ADR 0010 already decided. The owner chose at 13:48 UTC to
implement this now rather than later.

- Before each generation request, the extension offers one slot per custom field
  that a matching item allows for automatic fill (not excluded, not waiting for
  review, a Text, Hidden or Linked field), with its `fieldName` and position for
  duplicate names.
- A Text field, or a Linked field that reads the username or a Text field, also
  carries its `valueShape`. As approved for the username, the shape is sent only
  when every matching item with that field name gives the same shape; several
  items send the union of their field names.
- The model names each slot it uses with a generic ID such as `branch-number`
  and maps it to a field name. The recipe stores the generic IDs only; the
  mapping becomes the binding
  ([ADR 0013](0013-service-held-recipes-and-settings.md)), so the shared recipe
  never carries the owner's field names.
- `totp` is offered for the start page only when the page shows a code-like
  field (`autocomplete="one-time-code"` or a short numeric input), so the slots
  never tell the model whether an account has TOTP (owner, 13:42 UTC). Since
  2026-12-24 it is not offered where the page says the code was sent
  ([below](#amendment-2026-12-24-no-authenticator-code-for-a-sent-code)).
  `password` is offered only when a matching item has a non-empty password.
- The model may also name the start page's passkey sign-in button and SSO
  entries.
- The judge request carries the login item's slots, built the same way, so it
  can name `detail` inputs (owner, 2026-10-23: every model call gets the same
  information unless there is a sound reason;
  [ADR 0061](0061-personal-details-during-a-login.md#the-judge-gets-the-accounts-slots)).
  A judged handler still names only detail kinds and targets, never a field
  name.

### Learning

These rules work from any account, in any order.

- **When a page is judged:** after an effect step, if none of the checks in
  executor step 3 matched. That includes a recipe that already has a completion,
  and an `advance` whose next step never appeared.
- **Checked on the service:** the request names the login's route, and the
  service checks that the stored recipe has it. It then checks the judged page
  against the stored recipe, not against the request: the page shows none of
  that route's fill fields and not the completion marker. The path is not
  excluded, so a code form that stays on `/login` can still get a handler.
- **Verdicts:**
  - `signed-in` stores the completion, if there is none.
  - `challenge` naming a security-key or passkey sign-in button adds a `passkey`
    handler. A button that registers or adds a passkey ("Add a passkey", "Set
    up") is refused, and so is a page that shows the completion marker. On a
    page that asks only to verify with a security key, passkey or FIDO
    authenticator, even with a link to other methods, the button that starts
    that check counts whatever its label says, unless it registers one. Oracle
    Cloud's "FIDO Authenticator Verification" page starts its WebAuthn call only
    from a button labelled "Verify". On 2026-10-13 at 02:57 UTC (build
    `fdf57ef`), the judge answered a plain `challenge` for it, and the login was
    left watching. After the owner pressed "Verify", Pateat answered with the
    item's passkey. The judge's instructions now say so, and the prompt version
    changed with them. A recheck at 03:56 UTC still got a plain `challenge`: the
    page's description named only the title "Cloud Sign In", two redacted
    headings and the "Verify" button, since its "FIDO Authenticator
    Verification" heading is an `h4` and its sentence a `span`. The page now
    carries the text near its buttons (below).
  - `challenge` naming a code field and its submit button adds a `totp` handler.
    The field must pass the TOTP fill rule of ADR 0013, and the judge must not
    say the code was sent to the person (SMS, email, a call) or comes from
    another source such as a recovery code: a page that names an authenticator
    app counts, and so, since 2026-10-13 (owner decision), does one that says
    nothing about where it comes from.
  - Anything else stores nothing.
- **Limits:** each recipe revision and page path is judged at most once per
  judge prompt version (its instructions and output schema, not the local checks
  that keep a handler); at most 20 judgements per recipe per day (UTC), whatever
  the path (owner, 13:45 UTC; counted as the
  [amendment of 2026-12-24](#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)
  says); and the existing $5 a day and $100 a month.
  Judging again after the judge changes was added on 2026-10-12, after Resend's
  code page, judged `challenge`, kept answering `judged-challenge` on the same
  revision and never got its `totp` handler. (That note first said Resend splits
  its code into one-digit inputs; a real-Chrome check the same day showed one
  input, `autocomplete="one-time-code"`, numeric, six characters.)
- **First login:** when a judgement adds a handler, the running login takes the
  new revision and runs the handler on the page it is on, if the item has the
  fact. Its step and submission budget grows by the handler's steps. A login
  accepts a newer revision only when its routes and route steps are unchanged
  and it only adds handlers or a completion; any other revision still makes a
  resumed login answer `recipe-not-found`.
- **First login after an advance** (owner, 04:11 UTC 2026-10-12): a running
  login also takes over a revision that appends route steps continuing its final
  `advance` step, the continuation of
  [ADR 0018](0018-recipe-generation-route.md#continuing-after-an-advance), which
  is used immediately; only for that case.

### What the model receives

- The page: structure and redacted labels, never values (`LoginObservation`).
  The judge's page also carries the texts near its code field (`nearCode`,
  below).
- Slot meanings for the built-in fields.
- Custom-field names allowed for automatic fill, with positions, and the shapes
  above.
- Never: values, item names, item or account IDs, and the facts (password, TOTP,
  passkey or SSO present). One question that is no part of a login holds item
  names since 2026-12-25
  ([amendment](#amendment-2026-12-25-item-names-sent-to-choose-a-card)).

### Implementation choices

Implementation choices that follow from these decisions, made on 2026-10-11
without a new owner decision:

- **Which page is judged.** After an effect step, the pages judged are the first
  ones that reach the settle point without the route's fill fields on a route
  path and without the completion marker, at most 2 counted pages per effect
  step. A page counts once the extension holds its complete description, before
  the request, and stays counted whatever the answer, except after a temporary
  refusal before any model call: a busy service, the service's own request limit
  (its 429), an unreachable service, no paired service, a rejected device, or a
  request that failed before the model (`incomplete-observation`,
  `invalid-request`, `input-too-large`). Those give the page back. Permanent
  refusals (`already-judged`, `not-judgeable`, `recipe-conflict`,
  `recipe-revoked`, `judgement-limit`, the spend limits, credential and token
  errors, and any other `unavailable` reason) count, and so do the provider's
  rate limit, a timeout and an unexpected answer, since they may follow a model
  call. A login whose result settled as unknown therefore makes at most 2
  counted requests per effect step, plus retries after temporary refusals, each
  of which needs the tab to reach a new page that settles. A page that is not
  sent, because its description is incomplete, failed or belongs to another
  path, does not count. The count is stored in the attempt before the request,
  so a worker restart during a request cannot send that step's pages without
  bound. A handler's click is a new effect step.
- **Settled logins and the bridge.** A login whose result settled as unknown no
  longer counts as running for the passkey bridge (executor step 4) until it
  moves on. A stored record that has neither ended nor settled keeps scoping its
  tab and origin to the same item, also after a worker restart, until it ends,
  settles or its tab closes, even if no document of the tab resumes it.
- **Settled logins and policy writes.** A similar rule decides which logins keep
  off the writes that would stop them: the settings sync's local write, the
  vault replacement (ADR 0025), and saving another tab's account choice or a
  passkey site default. Unlike the bridge, a login whose result settled as
  unknown counts again while the extension checks or judges one of its pages, so
  a judgement that adds a handler is not cut off. Its record can stay until the
  tab closes (a top-level `password` login's until its watch ends, below); if it
  counted, the settings sync's two-minute wait would run out once and never
  restart, so every later login would be stopped by the next settings write, and
  the vault's two-minute deferral would likewise force its replacement into
  later logins. A policy write while a login is settled stops it as
  `POLICY_CHANGED`, and its later pages are no longer judged.
- **Recipe refresh after a judgement.** A judgement that changes the recipe
  pulls recipes only. A full sync could apply a settings change from the
  service, which stops every running login as a policy change, including the one
  the judged page belongs to. Settings follow at the next full sync.
- **Custom-field offers.** A custom field is offered when its item allows it
  (not excluded, not waiting for review), it is a Text, Hidden or Linked field
  with a non-blank name of at most 120 characters without control characters,
  and, for a Linked field, the field it reads is allowed too; a Linked field
  that reads the password is offered only when the password holds a value.
  Offers are united over the matching items by reference (name, plus position
  and count among the item's custom fields of that name), each under an opaque
  request ID (`custom-1`, …). Text fields and Linked fields that read the
  username are `identifier` slots, Hidden fields a new `hidden` kind that plan
  validation accepts only where ADR 0013's Hidden rule fills (a password input,
  or a `tel` or `inputmode=numeric` text input whose `maxlength` is 1 to 10; a
  number input is refused because observations omit its lengths), and Linked
  fields that read the password `secret` slots. A reference whose fields differ
  in kind across items takes the strictest kind (`secret`, then `hidden`) and
  gets no shape.
- **Bounds.** At most 16 custom-field offers per request, Text fields first,
  then Linked fields that read the username, Hidden fields and Linked fields
  that read the password, each in scope and field order, so a request stays
  within 20 slots; a reference whose fields differ in kind is ranked by the kind
  it is sent as. At most 32 custom-field values are read for shapes per request,
  and an offer past that bound is sent without one. When an enabled connection
  could not answer or an item's URI rules could not be evaluated, the names that
  are known are still offered, but no shape is sent, as for the username.
- **Generic IDs.** A generic ID is one to four lowercase ASCII words of at least
  two letters joined by hyphens, at most 40 characters, not `username`,
  `password` or `totp`, and equal to no requested slot ID or other name in the
  plan. Digits and other scripts never fit, so an account number or a Japanese
  field name cannot become one. An ID that equals an English field name in slug
  form (`Branch number`, `branch-number`) is accepted. The decision role and the
  benchmark heuristic name no custom slot, so they abstain or fail on pages that
  need one.
- **Mapping before the first authenticated login.** The service answers the call
  that wrote the recipe with `customSlots` (generic ID and offered request ID).
  The extension turns it into field references from the slots it sent and keeps
  them in `chrome.storage.local` per service origin, device ID and recipe ID (at
  most 200 recipes, the oldest dropped), written before the page is told to
  start the recipe. A continuation's answer names only its own page's slots, so
  its mapping is added to the map this device holds for the recipe it continues,
  keeping the slots that recipe still has; an answer that starts a recipe
  replaces the map. When the stored maps cannot be read, nothing is written, so
  no other recipe's map is dropped, and the next use reads them again; stored
  maps that do not parse count as none. A login with no saved binding for its
  item builds one from another item's saved binding of the same recipe and
  origin, then from that map: built-in slots read the item's built-in fields,
  other slots take the template's reference, and the first template whose
  references all resolve on the item wins. It is saved after `authenticated`
  like an automatic choice. Until one login authenticates somewhere, other
  devices cannot fill the custom slots. (Since 2026-10-19 the slots a saved
  binding lacks are filled the same way, and the binding is widened after
  `authenticated`:
  [saved bindings that lack a slot](#amendment-2026-10-19-saved-bindings-that-lack-a-slot).)
- **Lost response.** A device that never receives the answer (a worker restart
  during the request) or that gets a recipe another request stored has no map;
  the recipe cannot fill its custom slots on that device until a binding is
  saved by a login on another device or written by the owner. (Since 2026-12-30
  such a device takes, on a verification page, a field with the slot's own name:
  [a slot named as a vault field](#amendment-2026-12-30-a-slot-named-as-a-vault-field).)
- **Item lacking the field.** An item with neither template resolving stops
  before any fill with `field-missing`, `field-count-changed`, `field-ambiguous`
  or, when no template covers every slot, `binding-not-found`; a field excluded
  later stops with `binding-field-excluded`. The binding review of
  [ADR 0023](0023-synced-vault-policy.md#binding-review) is later work.
- **Variant shape.** A recipe's top-level `slots` and `steps` are its first
  `password` variant; an optional `alternatives` list adds one to three more,
  each with its own `slots` and `steps`. The shape is additive, so recipes with
  one variant, the D1 table and the recipe cache keep their form. `recipeSlots`
  is the union of every variant's slots (the service's slot checks and the
  generation answer's `customSlots` use it); `routeSlots` names the slots of the
  chosen variant only. A newer revision keeps a login only when its alternatives
  are unchanged, like its other route steps.
- **Variant validity.** Each variant is checked as a recipe is: known slots, the
  effect budget and the fallback-click rule. A recipe with alternatives also
  needs every variant to fill exactly its own slots, to start on the first
  variant's start path and to end in a `submit` step; no variant's slot set may
  equal or contain another's; a fill target (by path and locator) is filled as
  one slot in every variant, and no two variants fill the same targets; the
  union stays within 20 slots; the completion target on its path and the
  rejection may not be any variant's step target, nor the account switch any
  variant's click target; and the observation bound counts every variant's
  targets.
- **Choosing a variant.** A new login reads the item's facts once and takes the
  first variant, in recipe order, whose binding resolves, whose fields are all
  allowed and whose bound password or TOTP fields hold values; the `password`
  route also needs the item's `password` fact. The binding source is decided as
  for one variant: a saved binding for the item is the only source, so a saved
  binding that does not hold a variant's slots skips that variant and is never
  bypassed by a template; otherwise the automatic binding for built-in slots,
  then the templates, with the generated slot map read at most once per plan
  resolution (each later step's authorization resolves its plan again). (Amended
  2026-10-19: the saved binding's entries are still used as they are and every
  variant is tried with it as it is first, but when none fits, the slots it
  lacks are filled as for an item without one and the variants are tried again:
  [saved bindings that lack a slot](#amendment-2026-10-19-saved-bindings-that-lack-a-slot).)
  The attempt records the variant (attempt store `pateat.login-attempts.v3`
  then, `pateat.login-attempts.v4` since the watch below; a previous store is
  left unread), and a running or resumed login checks only that variant's
  binding: the binding check ignores the fields of other variants.
- **Bindings with other slots.** A binding resolves for a set of slots when it
  holds an entry for each of them; entries for other slots are ignored. This
  also applies to a recipe with one variant, so a saved binding that still names
  a slot the recipe no longer has (`username`, `password` and a stale slot)
  resolves for that recipe.
- **Refusals.** A recipe with one variant refuses with that variant's own reason
  (`binding-not-found`, `field-missing`, `no-route` and the like), as before. A
  recipe with several refuses `no-route` when none fits, and the diagnostics log
  records the first variant's reason as the refusal's `detail`. `login.attempt`
  records the route and variant. The facts are never logged.
- **Judging.** The judge request does not name the variant. The extension does
  not send a page that shows a fill field of any variant on a path of the route,
  and the service answers `not-judgeable` for a page that shows one on any path.
  The login paths the judge receives are every variant's step paths and the
  handlers' paths. Amended by
  [ADR 0061](0061-personal-details-during-a-login.md#judging-a-page-beside-the-sign-in-form)
  (owner, 2026-10-23 12:25 UTC): a page that also shows a detail form beside the
  sign-in form is judged, and the service keeps only a `detail` handler from it.
- **Start detection.** A document watches the first step of every variant of
  each recipe for its origin. A start path is left out only when several recipes
  start there; several variants of one recipe on it are watched together, and
  any of them being ready starts the login.
- **Generation.** The model may name up to 3 `alternatives` for a start page,
  each a set of fields and the action that submits it. They must use the same
  slot names as the main plan for the same slot meaning, fill each element under
  one slot name only, differ from it and from each other in both slots and
  elements, and submit; an alternative that only advances is refused, so a
  variant is always one page. An answer that fills one element as different
  slots in different sets fails as invalid output (`inconsistent-candidate`)
  rather than being stored as two variants, so an ambiguous mapping is never
  hedged. More than 3 alternatives fail the response format, and plan validation
  also refuses them (`too-many-variants`). On a continuation (a request with
  `base`) or a chooser branch's page, plan validation drops the answer's valid
  alternatives (`startPage` false), so they name no slot; an answer whose
  alternatives fail validation still fails the call. The prompt does not mention
  continuations. A recipe with alternatives is never continued. A generation
  answer maps the custom slots of every variant, up to 16.
- **Passkey route shape.** A recipe's `passkey` route is an optional
  `passkey: { path, target }`, additive like `alternatives`: one `submit` click
  on the start page's passkey sign-in button, with no slots. Its path must be
  the start path, and its target may not be a step target of any `password`
  variant on that path, a handler target on that path, the completion target on
  its path, the rejection or the account switch; the observation bound counts
  it, and a newer revision keeps a login only when the route is unchanged. Start
  detection watches the button first, then the first step of every variant; the
  button alone being ready starts the login, and a login that chose the route
  but whose button never shows ends `structural-mismatch` after the usual step
  wait.
- **Choosing the passkey route.** The route is chosen only when the recipe has
  it and the item's facts include a discoverable passkey; a passkey registered
  only as a second factor leaves the `password` variants to decide as before.
  The route fills nothing, so it needs no binding, its password variants'
  bindings are not resolved for it, and a variant that does not fit the item
  never refuses such a login; the refusal reasons when the route is not chosen
  are unchanged. The attempt records `passkey` and no variant, a running or
  resumed login checks only the item and the account scope, and after
  `authenticated` only the site default (for an automatic choice) is saved: no
  binding is stored or synced for the route.
- **Held click.** The hold for a handler's click also covers the `passkey`
  route's click: while the button still shows in the document that clicked it,
  whatever path a same-document URL change (`pushState`) has moved that document
  to, the page is neither judged nor settled for up to two minutes, then the
  login ends `challenge`. A button the page only hid no longer shows, as in an
  app that moved on in the same document and kept its old view there, hidden; a
  page that hides the button while it waits, behind a spinner, ends the hold as
  one that removes it does. A button that shows disabled or busy, as
  "Verifying", still holds. (Since 2027-01-02 the hold of a passkey button ends
  15 seconds after Pateat's answer once the button can be pressed again,
  [ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-pressed-button-that-stays-after-the-answer-2027-01-02).)
  This applies to a handler's click too. A new
  document of the tab that shows the button again on its path, as after a reload
  back to the start page, ends `challenge` at once; the button is never clicked
  again or judged. A click left to the person because a CAPTCHA shows is held
  the same way while its button shows in that document
  ([ADR 0029](0029-local-sign-in-state.md), S4); a new document, or the same one
  after a worker restart, is read as after Pateat's own click. The hold lives in
  the service worker's memory, so a worker restart during the hold treats the
  same document as a new one and ends `challenge`; a click whose delivery failed
  while the button still shows also ends `challenge`. Both fail closed.
- **Settlement on the passkey route** (amended 2026-11-08, see the last
  section). Every result on the route other than `authenticated` ends
  `challenge`: the rejection marker, a final `unknown`, a judgement of
  `rejected`, `unclear` or `challenge` without a handler, and a page that could
  not be judged. Since 2026-10-24 (owner,
  [ADR 0029 amendment](0029-local-sign-in-state.md#amendment-the-passkey-route-reads-the-sign-in-state-2026-10-24)),
  a confirmed signed-in reading and an undecided judgement that completes a
  `password` login complete this route's login as `authenticated` too. A page
  after the click is still checked for handlers, so a handler the recipe has (or
  the judge adds) runs as on the `password` route, and the route never changes
  during the login.
- **Judging the passkey route.** The judge request names the `passkey` route.
  The route starts beside the password form, so a page that still shows that
  form is the sign-in page on this route too: the service answers
  `not-judgeable` for a page that shows a fill field of any `password` variant,
  on any path, as on the `password` route, and for a page on the route's path or
  any `password` route path that still shows the passkey button. The login paths
  it receives are the route's path and every `password` route path. The
  extension likewise sends no page that shows the button or a fill field of any
  variant on those paths. A start page that renders its password form again
  after the click is therefore never judged, so it cannot spend the start path's
  one judgement for the revision or add a handler there. The service answers
  `recipe-conflict` for a recipe without the route, and a judged `completion` or
  handler may not reuse the route's button.
- **What the route name tells.** Since only an item with a discoverable passkey
  takes the `passkey` route, the route name in the judge request, the
  `login.attempt` report and the attempt record implies that the login's item
  holds a discoverable passkey for the site. This follows from the accepted rule
  that the judge request names the login's route; the item's facts themselves
  are still never sent or logged.
- **Generating the passkey route.** On a start page, the generation role may
  name a `passkeyButton` beside its plan. It is kept only when it is a candidate
  with the button role (not a link or another role) whose label or `id`, `name`,
  test ID or text locator names a passkey or security key, case-insensitively
  (passkey, pass key, security key, each also plural, WebAuthn, FIDO, or
  パスキー, セキュリティキー, セキュリティーキー, 生体認証;
  [widened 2026-10-19](#amendment-2026-10-19-passkey-only-start-pages-and-wider-passkey-words)),
  that is not named like a registration or a setting (add, register, create, set
  up, new, enrol, manage, enable, turn on, or 登録, 追加, 作成, 設定, 有効,
  管理, the words the `passkey` handler check refuses too), and not any set's
  field or action or the account switch, by candidate or by locator. Latin words
  match whole words: of a label or text locator as written, and of an `id`,
  `name` or test ID locator split at camelCase, hyphens and underscores, so
  `passkeyLoginButtonAD` names a passkey but a label "MyFido" or "Fidor" does
  not; Japanese words match anywhere, except that セキュリティキー followed by
  more katakana is another word, so セキュリティキーボード ("security keyboard")
  names no security key, and that 設定済み ("already set up") and 有効な
  ("valid") describe the passkey of a sign-in button, as in
  "設定済みのパスキーでログイン", and are not registration words. A label that
  turns on or manages a passkey, such as "パスキーを設定" or "Manage passkeys",
  is therefore never a sign-in button or a `passkey` handler. The wording check
  keeps a mislabelled "Sign in with Google" or SSO button from becoming a
  passkey click outside ADR 0026; it is a shared helper the judge's `passkey`
  handler check does not use yet. A button that fails these checks is dropped
  silently and does not fail the answer. On a continuation plan validation drops
  it. The service stores it as the recipe's `passkey` route on the first page,
  and the request log records the kept button. The corpus case `ja-myjcb`
  expects its passkey sign-in button, and the evaluation reports passkey buttons
  as a separate count (expected, correct, missed, wrong) that does not change a
  case's result.
- **Synthetic passkey fact.** The probe build's configure message takes an
  optional `passkey` (`discoverable` or `second-factor`) that stands in for the
  vault search for the synthetic item, since the probe vault holds no passkey;
  no key is created or used.
- **`totp` handler shape.** A `totp` handler is
  `{ kind: "totp", path, field, target }`: the code input (an attribute locator,
  never a text one; since 2026-10-13 also its visible name,
  [ADR 0037](0037-fields-by-visible-name.md)) and the button that submits it,
  which may not be the same element. Its steps are one `prepare` fill of the
  `totp` slot into the field, then one `submit` click on the button. A recipe
  keeps one handler per kind and path, and both elements count wherever a
  handler target counts: the account switch, the completion and the `passkey`
  route may not reuse either. Its field is never an element a route step uses on
  its path, but for a code's input that has a sign-in field's locator
  ([ADR 0029 amendment of 2026-12-25](0029-local-sign-in-state.md#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator)).
- **Learning a `totp` handler.** The judge answers a code page with an optional
  `code` (`field`, `submit`, `source`: `authenticator-app`, `sms`, `email`,
  `other` or `unknown`); it says `sms` or `email` when the page says the code
  was sent to the person or names where it went (a phone, call, message or
  address), `authenticator-app` when the page names an authenticator app,
  `other` when it names another source such as a recovery code, card or hardware
  token, and `unknown` only when it says nothing about where the code comes
  from. The judge keeps the answer only when the source is `authenticator-app`
  or, since 2026-10-13 (owner decision, above), `unknown`, the field is a
  fill-role candidate with an attribute locator (or a visible name, ADR 0037)
  that the TOTP fill rule of ADR 0013 accepts and whose `maxlength`, when set,
  is at least 6, no other such input is in its form, or the field is the first
  input of a split code (below), and the button is a button of the same form;
  any other code answer is dropped silently, so the page ends `challenge` and
  stores nothing. The service checks the field and button again with the same
  rule (`not-code-field`), then against the stored recipe: the field may be no
  field a route fills, no route step target on the path (but for a code's input
  that has a sign-in field's locator,
  [ADR 0029 amendment of 2026-12-25](0029-local-sign-in-state.md#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator))
  and no other handler's element there, and the button no route fill field, the
  `passkey` route's button, the switch, rejection, completion or another
  handler's element. The button may be the `password` route's submit button on
  that path, as on a page that asks for the code in the sign-in form after the
  password. A page that offers both a security key and an authenticator code
  gets both handlers in the same next revision. The service logs which handler
  kinds it kept or dropped and why, without elements or values. A judged
  completion is refused on a page of a `totp` handler's path that shows its code
  field, as on the sign-in page, and generation maps a one-time-code slot only
  to an input the TOTP fill rule accepts.
- **Text near the code field** (owner decision, 2026-10-12 22:04 UTC). On
  Resend's code page the sentence that asks for the authenticator app's code is
  a plain `span` outside the form, tied to no input, so the judge saw no source
  and answered `unknown`. The page shown after an effect step therefore carries
  `nearCode`: up to three texts near its first input that the TOTP fill rule of
  ADR 0013 accepts by itself (`autocomplete="one-time-code"`, or a numeric or
  `tel` input with `maxlength` 1 to 10, as `isCodeField` reads an observed
  field; a split code's first input). They come from the field's first six
  parents, never the body or above, and stop below the first parent that holds
  another shown field to type in (an enabled, writable text input, text area or
  editable text; not a checkbox, radio, button, select or hidden input, another
  one-character input of a split code, or one hidden from assistive technology
  or out of the tab order, as a form's trap for bots is), so they stay with the
  code's own part of the page. Each is the rendered text of one shown element
  without child elements, nearest parent first and then in page order, sent in
  page order. Live regions (`role="alert"`, `aria-live` and the like), the
  element the field's `aria-errormessage` names, editable text
  (`contenteditable`, the `textbox`, `searchbox`, `combobox` and `spinbutton`
  roles), `output` boxes, controls, labels, links, buttons, `h1` to `h3`
  headings, and `code`, `pre`, `kbd` and `samp`, and everything inside them, are
  left out, since error text and such boxes can echo a typed value (ADR 0010),
  code-like text may show a setup key or recovery code, and the rest is already
  described; such an element anywhere above the field, as a page wrapped in a
  live region, leaves out every text, and a field marked `aria-invalid="true"`
  gets none. Each text is redacted as the rest of that page (email addresses,
  masked runs and every number hidden, the account's own usernames as
  `[account]`) and then cut at 120 characters. A text that repeats another, the
  title, a heading or the field's label, placeholder or description, or that has
  fewer than two letters beside its placeholders, such as a timer or one typed
  character in a box of its own, is dropped and does not count toward the three,
  and so is one that looks like a key or recovery code, or whose parent, up to
  the parent being read, shows one, as a key printed one group per element does.
  A text looks like one when, read before redaction, without invisible format
  characters and without email addresses, it has a word of ten or more letters
  and digits holding both; two or more groups of four or five letters and digits
  joined by hyphens, holding a letter and a digit, or three or more holding a
  letter; two words side by side of four to eight letters and digits that each
  mix both; four or more words in a row of four letters and digits of which two
  or more mix both; or three or more words in a row of four or five capitals and
  digits of which two or more hold a letter. An element with child elements
  gives no text of its own, so a sentence with an inline element inside, such as
  `<strong>`, `<br>` or an icon, gives only that element's words or nothing
  (until the amendment of 2026-11-11, which reads such a sentence whole). The
  judge's instructions name `nearCode` as untrusted page text. Login pages,
  lists of accounts and sign-in entry pages never carry it, so recipe generation
  never sees it. A misread or deceptive text can at worst store a `totp` handler
  that fills the current TOTP code into that site's checked field on every login
  until the recipe is revoked; the code never leaves the site and the field
  checks still apply. The added text (at most 360 characters) is in the request
  log for a year (ADR 0012); as with the header text of ADR 0029, it is allowed
  while Pateat is for the owner's own use and decided again before the public
  release (phase 3). The judge's prompt version changed with it, so judged pages
  are judged again once.
- **Text near the buttons** (owner decision, 2026-10-13 04:22 UTC). On Oracle
  Cloud's FIDO page, the judge's description named no sign of a security key
  (above), so the page shown after an effect step that has no code field carries
  `nearButtons` instead of `nearCode`. These are up to three texts near its
  button candidates, read and redacted as the texts near a code field are. They
  are read around every button at once, one parent further out at a time,
  nearest first. An open modal dialog that holds one of the buttons, or else the
  page's first shown main landmark (`main` or `role="main"`), bounds them: only
  the buttons inside it count and no text outside it is read, so a help or
  account widget beside it does not take the three texts. Buttons and texts in
  the header and navigation, which the header text already carries, never count,
  and a text that repeats a button's label is dropped. A live region still
  leaves out its text, as it does near a code field, with one exception: on the
  05:41 UTC recheck no text was sent, because Oracle Cloud wraps each sign-in
  step, with its text and its Verify button, in an `aria-live="polite"` region.
  A polite live region with no role of its own that holds one of those buttons,
  either the bounding modal or main itself or a region inside it, is read, since
  it holds the step's own text. It is read whatever it announces, so a polite
  error or message list that holds a button inside the main is read too. Every
  other live region is still left out: one that holds none of the buttons, an
  alert, status, log, marquee or timer even when it holds a button such as a
  dismiss button, an assertive one, and one around the modal or main, such as a
  page wrapped whole. On `8b60ff2` (06:48 UTC), with the recipe revoked so the
  page was judged again, the judge named Verify and Pateat pressed it and
  answered with the passkey. When every button is left out because its locator
  shows a username, the texts go with it. The judge's instructions name
  `nearButtons` as untrusted page text. Unlike `nearCode`, this text comes from
  most judged signed-in pages, such as a dashboard: numbers, email addresses and
  the account's usernames are hidden and key-like text is left out, but other
  text near a button, such as a real name or a password without digits shown on
  the page, can be sent. As with `nearCode`, a misread or deceptive text can at
  worst store a `passkey` handler that clicks a button of that path once per
  login, only for an item that holds a passkey, until the recipe is revoked; the
  handler checks of `addHandler` still apply. The added text, at most 360
  characters, stays in the request log for a year under the same terms as
  `nearCode`. The judge's prompt version changed with it.
- **Entering handlers.** A handler that has not run is entered when all its
  elements are unique and usable on its path: a `totp` handler's field a shown
  writable input, and its button, like a `passkey` handler's, a shown one,
  enabled or not, since many code pages keep Verify disabled until the code is
  typed; the click step still waits for the button to be enabled. A code input
  rendered hidden with the sign-in form therefore never stands for a code page.
  A `totp` handler whose button is also a route step's click target on that path
  is entered only while none of the route's fill fields there shows, since the
  page is still the sign-in page while one does. A handler that already ran
  counts as shown again when its elements show, even disabled or busy (for a
  `detail` handler, its inputs merely present and its button shown), so its page
  never goes to the judge instead; elements only kept hidden count only on a
  page that shows a fill field of the route writable, the sign-in page again
  ([amendment of 2026-11-21](#amendment-2026-11-21-a-handlers-form-kept-hidden)).
  When several shown handlers qualify, a `passkey` handler goes first, as the
  routes put the passkey first and it types nothing. A handler is passed over
  when it already ran (`shown-again`), the item lacks its fact (`missing-fact`),
  or, for a `totp` handler, the login already types a TOTP code (`code-used`);
  when every shown handler is passed over, the login ends `challenge` and the
  first one's reason is logged. A new document that shows a `passkey` handler
  that already ran beside a `totp` handler the item can use therefore entered
  the `totp` handler until 2026-12-25; it now ends the login `challenge`
  ([ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25)).
- **One code per login.** A login types at most one TOTP code: a `totp` handler
  is never entered by a login whose route fills a `totp` slot or that entered a
  `totp` handler, so a wrong code is never followed by another, which ADR 0013
  and the lockout rule above ask for.
- **Which TOTP field.** A `totp` handler reads the item's built-in TOTP field,
  which the account must allow, and the `totp` fact must be set. A saved binding
  that names another field for `totp` ends the login `challenge`
  (`missing-fact`) instead of reading that field: Pateat cannot make a code from
  a custom field yet, and typing its raw value could put a TOTP seed into the
  page. Reading a custom field the binding names is deferred until it can. The
  field is added to the plan for that login only; the binding saved after
  `authenticated` still covers the route's slots. A field excluded or removed
  after the handler was entered stops the login as a policy change.
- **Code fill rule.** A `totp` handler's fill always uses the TOTP fill rule
  (`autocomplete=one-time-code` or a short numeric input), whatever field it
  reads. A new status message in the code's form during the fill, such as a
  digit counter, "Looks good" or "Verifying…", never refuses the code; a new
  alert or an invalid mark on the field still does (`fill-rejected`).
- **A page that submits the code itself.** Some code inputs submit once the last
  digit is in. The handler's click then counts as done (`AUTO_SUBMITTED`, one
  submission) and the page is held and settled as after a click: while the
  button still shows in that document, as on a form rendered again as
  "Verifying", it is neither judged nor settled for up to two minutes. The code
  is never filled again or followed by a click. The code fill watches the page
  for 2 seconds once the code is in, with listeners installed before it is
  typed, and the login treats the code as submitted on any of: a `submit` event
  of the field's form (but for a page's own check of the field, amendment of
  2026-12-26 below); `beforeunload`, `pagehide` or a Navigation API `navigate`
  event; a change of path; the field or its form disabled, read-only, inert,
  busy, removed or replaced; the field cleared; the button gone, hidden, busy,
  disabled after it was enabled, or still disabled half a second after the code
  went in, since a page that keeps Verify disabled with the code typed is
  checking it itself and may enable Verify again only for another code (the
  button's states are taken from the page's DOM changes, with the state before
  each change, not from polling, so a background tab whose timers Chrome
  throttles reads the same, and a disable that follows an enable lasting only a
  few milliseconds, as on a page that disables Verify while it checks the code,
  is caught too; a button outside the form is watched too); or a new visible
  busy indicator (`aria-busy`, `progressbar`, `progress`) in the form. A button
  the page renders again at the same locator, still shown, enabled and not busy,
  is not a sign, nor is a status message on its own, since ordinary pages count
  digits or confirm the format in live regions. It also does so when, before the
  click, the page has left the path or shows the completion or the rejection
  without the button shown, and when a new document of the tab resumes a login
  whose code fill went in, or may have, and whose click has not run. The button
  is clicked, once, only when it was enabled within half a second of the code
  going in, stayed enabled and idle since, and nothing else showed a submission.
  A route step that fills only the `totp` slot and is followed by a click on the
  same path is handled the same way, with its click taking the handler click's
  place; this was added on 2026-10-12, after Resend's code page, opened on its
  own as a pending sign-in's second factor, signed in on the last digit while
  the login retried the gone button until `retry-limit`.
- **Synthetic TOTP fact.** The probe build's configure message takes an optional
  `totp: true`, which gives the synthetic dummy item a `totp` field with the
  fixed code `012345` and sets its `totp` fact; no TOTP secret or real code is
  used.
- **Split code inputs.** A code page with one input per digit gets a `totp`
  handler too (owner decision, 2026-10-12 19:21 UTC). A split code is 6 to 8
  inputs of one form (or of no form) that the TOTP fill rule accepts, each with
  `maxlength` 1 and an attribute locator, with no other code input in that form.
  The handler's field is the first of them in page order, whichever one the
  judge names; the prompt asks for the first. The service checks the same rule,
  and refuses the handler when any of the inputs is an element a route step uses
  on its path (`step-target`, with the exception above). When the code's length
  equals the number of the form's shown, writable inputs with `maxlength` 1 that
  the TOTP fill rule accepts, that field first, the code goes in one digit per
  input, in order, each with its own `input` and `change` event, and the code
  counts as typed with its last digit. Each input is checked again just before
  its digit, since the page may change it after an earlier one; an input that no
  longer takes a digit under the fill rule stops the fill without a click
  (`field-changed`). What the page does to the button or the form's busy
  indicators before the last digit, such as disabling Verify while the code is
  partial, is not a sign of a submission. The submission watch and the single
  click then work as for one input, and the alert and invalid-mark check covers
  every digit's input. When the number does not match, the fill is refused as
  before (`value-mismatch`). Not covered: inputs disabled until the previous
  digit is in, which are refused (`value-mismatch`), inputs without `maxlength`
  1 or without a numeric, `tel` or `one-time-code` hint and a code split across
  forms, which end `challenge` as before, and a page that reads the digits only
  from key events or a paste, which does not see the code.
- **Known limitation: a wrong code on the same document.** A code page that
  shows the form again in the same document after a wrong code keeps the clicked
  button, so the login holds for two minutes before it ends `challenge`, as the
  held-click limitation below describes; so does one that submitted the code
  itself. A new document that shows the code page again ends `challenge` at
  once.
- **Known limitation: a silent submission.** A code page that submits the code
  itself with a background request and shows none of the signs above for 2
  seconds is clicked as well, and so gets the code twice. That includes a page
  that only writes "Verifying…" into a status region while its field and button
  stay as they were.
- **Known limitation: a Verify button enabled late.** A page that enables a
  disabled Verify button only on `keyup` or `blur`, which the fill does not
  send, or more than half a second after the code goes in, reads as checking the
  code itself: the login holds the page for two minutes and ends `challenge`
  without a click. This fails closed.
- **Known limitation: a same-form code page that keeps the password input.** A
  form that asks for the code after the password and still shows the password
  input is a sign-in page to the service (`not-judgeable`) and to the extension,
  so its `totp` handler is never learned or entered; such a login ends as an
  unknown result.
- **Known limitation.** Variants come only from identifier sets the start page
  shows at once in one observation. A set behind a tab or a link, as SMBC's
  contract-number tab appears to be, is not observed and so not generated; such
  a site gets the variant the page shows first.
- **Known limitation: the ready variant is not the chosen one.** The document
  reports only that a first step on the start path is ready, not which variant's
  or route's. When another variant's first elements are ready but those of the
  variant chosen for the item never appear, the login waits the usual step wait
  and ends `structural-mismatch` before any fill; before variants, the document
  kept watching. The passkey button alone also starts a login, so an item
  without a discoverable passkey on a page whose password form is behind a
  toggle takes the `password` route and ends `structural-mismatch` the same way.
  This fails closed.
- **Known limitation: a page that keeps the clicked button.** While no
  completion has been learned, any page the clicking document shows after a held
  click, on any path a same-document URL change leads to, that keeps the clicked
  button in its DOM, hidden or not, is never judged: the login holds for two
  minutes and ends `challenge`. This applies to the `passkey` route's click and
  to a handler's click alike, so a site that signs in without leaving the
  document and keeps the button never learns a completion from such a login. A
  completion learned another way, such as on the `password` route, still
  applies, since it is checked before the hold.
  Since 2026-12-27 a handler's page that moved on to another path in place is no
  longer held
  ([amendment](#amendment-2026-12-27-the-next-page-in-the-same-document)).

### Watching after a challenge

Evidence (2026-10-12, the owner's Chrome, build 30dd6d7): on 三菱UFJ銀行 Pateat
filled and submitted the password, and the site showed its app-approval QR page
(`LG_0001_PC10`). The judge answered `challenge`, so the login ended there. The
owner approved in the app, the site signed in (`LG_0002_PC01`), and no later
page was checked, so the login never completed: the account was not saved as the
default, the site stayed held for other tabs for 5 minutes, and the sign-in form
showing again after the site's logout was not taken as a logout (ADR 0021 D
counts only finished logins). After the first QR code expired, Pateat did
nothing more until the old tab was closed. On a later login the QR page is not
judged again (`already-judged`), so the login only settles as unknown, with the
same result.

The owner chose on 2026-10-12 (13:08 UTC, option 1 of the proposal, reviewed
against the code by a subagent):

- **Which logins** (amended 2026-11-08: every route, see the last section). A
  login on the `password` route in the tab's top document whose result stops at
  `challenge`, for any reason (the judge, a handler page shown again, a held
  click that never cleared), or settles as unknown. The `passkey` route and
  logins in a frame keep ending at once.
- **Watching.** For 10 minutes from that moment, each new page of the same tab
  and origin is checked. A `challenge` login waits in its own state, `watching`,
  where pages are read only, never filled or clicked. A login whose result
  settled as unknown keeps what it did before: its recipe's next step, a handler
  or a continuation showing on a later page still runs, since its result was
  never known to stop there; the watch adds only the judged pages, the release
  and the 10-minute limit below.
- **Completing.** The login completes on the recipe's completion, on evidence of
  a sign-in confirmed as in [ADR 0029](0029-local-sign-in-state.md) (E1 to E3),
  or when the judge answers `signed-in` for a page with no sign of a sign-in
  going on (no S1 to S5). At most 2 pages are judged during the watch, counted
  apart from the effect step's own 2. `rejected` ends the login
  `credential-rejected`. `unclear`, `already-judged`, a daily limit or a spent
  budget never completes it: it stays watched, and the judge's entry is a
  warning. Completing releases the site to other tabs, saves an automatic
  account choice, and starts the logout detection of ADR 0021 D.
- **Releasing.** While the login is watched, the recipe's first step showing in
  a new page of the tab (not the one the watch began in), as after an expired
  code or approval, releases the record as a logout does: the tab asks for an
  account and, with one account to use, fills without pressing anything, and the
  site's other tabs ask until a pick in the toolbar popup. Unlike #292, nothing
  is submitted again, so an expired QR code never sends another approval request
  by itself. The same release happens when the first step shows in a new page of
  another tab of the site, where the person may start over after closing the
  expired page (the owner's request after the check above, 2026-10-12 13:49
  UTC): that tab asks and fills only, instead of being refused `origin-busy`
  until the watched tab's hold ends. Only a page Pateat first saw after the
  watch began counts, so a sign-in page left open from before does not release
  it (after a worker restart every page counts as new). The release comes before
  that tab's own checks, so if that tab is then refused for another reason, the
  watch is still over and the site's tabs ask (replaced on 2026-10-13, below).
  Another tab's page without the first step stays refused while the hold lasts.
- **After the watch.** The next page of the tab ends the login where it stopped
  (`blocked` with `challenge`, or `unknown-submit` for a settled one) without
  changing the record's last change time, so it holds the site only until 5
  minutes after that time, and the rules for a login stopped after a submission
  apply (ADR 0021 D, 07:41 UTC amendment), also to a page the watch already
  followed, other than the one it began in. A tab that still showed that first
  page when the watch ran out is watched once more on its next page (amended
  2026-12-25,
  [a page left only after the watch ran out](#amendment-2026-12-25-a-page-left-only-after-the-watch-ran-out)).

Implementation: the attempt contract has the `watching` state, the `WATCH_ENDED`
event and a `watch` on the record (its start, the document it began in and its
judged pages), kept by `transitionLoginAttempt`; the record schema refuses a
watch on any other login. A watched page of the tab gets the origin's first
steps with its accepted hello, so the content script watches for them as after a
finished login. The watch's own document is not read again. A restart keeps the
watch; leaving the origin ends it `left-origin` (until 2026-10-13, below). Newer
settings end it `policy-changed` only when they no longer allow its account on
the page: a watched login only reads, so it takes over a newer settings revision
that still plans its account (`POLICY_REVISED`), as when another site's account
choice is saved, and that keeps the record's last change time. On 2026-10-12
Cloudflare's saved default bumped the revision during LinkedIn's watch, which
then ended `policy-changed` with its account still chosen. A watched login does
not count as a login in progress for policy writes or the passkey bridge, as a
settled one. Logs: `login.attempt` with state `watching` (warn), `recipe.judge`
with `watched`, warn for its undecided answers and `page-limit`, and
`login.logout` with `watched` for a release.

Amended 2026-10-13 by the owner (04:30 UTC, decision card asking whether a
sign-in page shown again after a confirmation page timed out also makes the
site's other tabs only fill; answer "this tab only"), replacing
the release above: a watched login never signed in, so the first step showing
again is no logout ([ADR 0021 D](0021-account-choice-outside-settings.md)).
Evidence: Oracle Cloud's challenge page timed out back to its sign-in page
(2026-10-13 03:59 UTC), and Sony Bank's login settled as unknown saw its sign-in
page again (04:16 UTC), which was released as a logout, so the site's other tabs
only filled. Now the login ends (`WATCH_ENDED` with `abandoned`): `blocked` with
`challenge-abandoned` when it stopped at `challenge`, else `watch-abandoned`,
logged by `login.attempt` with no value. Its record is forgotten, so it no
longer holds the site. Only the watched login's tab asks and fills without
pressing anything, as after a login that stopped after a submission (ADR 0021 D,
`stopped-login`); the site's other tabs and new tabs log in as before, and may
show the challenge again. `login.logout` and its `watched` mark are no longer
logged for a watch.

An agent extended the owner's answer on the same grounds (the login never signed
in), and the owner has not confirmed these points separately:

- A login whose result settled as unknown is treated like one stopped at
  `challenge` and ends `watch-abandoned`.
- When the first step shows in a new page of another tab first, that tab logs
  in, and the watched tab asks if its own first step shows again.
- A watched login whose tab leaves the origin without a confirmed sign-in ends
  where it stopped (`blocked` with `challenge` or `unknown-submit`), as at the
  end of the watch, instead of `left-origin`, so its first step showing again in
  the tab later is no logout either. Before this, a timeout that went through
  another origin was still released as a logout. A login that did sign in but
  reached another origin more than 30 seconds after its last step, as after a
  push approval on a single sign-on site, cannot be shown signed in and now ends
  this way too, as when its watch runs out.

Known gap: any tab's first step, a fill-only tab's included, ends another tab's
watch, so if the person then approves in that other tab, the login is not
recorded as signed in there. Keeping such a tab waiting instead would refuse a
person who starts over in a new tab while an old logout is still recorded
elsewhere.

Amended 2026-10-23 by the owner (13:24 UTC, "going on in two tabs at once is
wasteful, let's stop that"), replacing the second point above and closing the
known gap. Evidence: on Instagram (Real Chrome, 13:09 UTC) a login waited for
its WhatsApp code in one tab, the sign-in page opened in a new tab 28 seconds
later logged in again, and two codes were sent. Now only the watched login's own
tab ends its watch. Until the watch ends (10 minutes) or its tab closes, the
login holds the site against the site's other tabs, as ADR 0022's hold does,
past that hold's 5 minutes: they are refused `origin-busy` and fill nothing. So
a person who starts over in a new tab after an expired code or approval, as on
三菱UFJ銀行, closes the old tab or waits; the tooltip and popup say "wait up to
10 minutes". The owner added at 13:24 UTC "don't block needlessly when it is
known that nothing is shared, as in incognito": no tab holds back, or asks
because of, a tab that Chrome reports in an incognito window when it is not, or
the other way around, since the two keep separate cookies. A tab whose window
Chrome has not reported yet counts as sharing.

## Consequences

- npm in any order: B's login teaches the completion; A's login adds the
  security-key handler and clicks it in the same login; C's login adds a TOTP
  handler unless npm's page says the code was sent to the person or comes from
  another source. Later logins of all three make no Claude call.
- `https://my.jcb.co.jp/Login` shows both a password form and a passkey sign-in
  button (`#passkeyLoginButtonAD`, observed since #206), so its first generation
  can name both routes.
- The signed-in or challenge page of each new account path now reaches the
  service and Anthropic, within the limits above, not only once per new recipe.
  The request log keeps them for a year
  ([ADR 0012](0012-inference-request-log.md)).
- Custom-field names, and the Text shapes all matching items agree on, now reach
  the service and Anthropic with each generation request, and the request log
  keeps them; since 2026-10-23 the login item's also go with each judge request.
- A site that asks for a security key as its second factor signs in with no
  human action; that factor then comes down to "Pateat is unlocked and holds the
  passkey", which the owner accepted on 2026-10-11 (12:52 UTC).

Not handled:

- SMS and email codes, and codes from other sources such as recovery codes. They
  end `challenge`. A code page shared by SMS, email and TOTP on one path that
  says nothing about where the code comes from gets the item's TOTP once
  (2026-10-13, above); a wrong code then ends `challenge`.
- Completion pages whose path differs per account; only the first learned one
  matches.
- An item whose fields fit no variant of the stored recipe; it stops with
  `no-route`. Adding a variant to an existing recipe is later work.
- A start page that asks for username, password and a code in one form, for an
  account without TOTP, when the recipe was generated with an account that has
  it.
- Paths that carry user IDs: handlers and judged paths are stored per path, so
  such a site may get several handlers, within the daily limit.
- Recipes generated before this design gain handlers and completions, but not
  routes. A route needs regeneration: revoking the recipe in the web UI has its
  start page generated again on the next visit (ADR 0018, owner decision of
  2026-10-12).
- A passkey stored in another vault item than the login item.
- A 2FA page path shared by several methods. A page is judged once per recipe
  revision, path and judge prompt version, so the first account judged there
  decides what is learned: if a TOTP account is judged first, the security-key
  handler on that path is not learned until a new revision or judge prompt
  version.
- Start pages without a password input (passkey-only or SSO-only) are never
  generated (ADR 0016 condition 3); that is left to the SSO work.
  ([Amended 2026-10-19](#amendment-2026-10-19-passkey-only-start-pages-and-wider-passkey-words).)
- Passkey requests the bridge already passes on: `silent` or `immediate`
  mediation (`conditional` is answered through a login since ADR 0034,
  `required` since an amendment of ADR 0007), external-only transports, a
  nonzero counter, an incomplete vault, timeout.

## Alternatives

- One linear second-factor step appended to the recipe ("option B", approved at
  13:06 UTC and set aside at 13:21 UTC): breaks as soon as accounts differ, as
  above.
- Free-form branch conditions written by the model: cannot be learned from one
  page or checked by the service.
- A recipe per account: recipes could not be shared, and every account would pay
  for its own generation.
- SSO before passkey: rejected by the owner at 13:40 UTC.
- Telling the model whether the account has TOTP: rejected by the owner at 13:42
  UTC; the page decides whether `totp` is offered.
- At most 3 judgements per recipe per day: too low for the owner (13:43 UTC),
  who chose 20.

## Delivery

Each part is its own PR with an independent review, and a real-Chrome check on
npmjs.com or MyJCB where it applies:

1. Custom-field names and Text shapes in generation, with generic slot IDs and
   the bindings they produce, after the username shape
   ([#213](https://github.com/risu729/pateat/pull/213)).
2. Handlers with the `passkey` handler: item facts and the catalog flags, route
   and handler state in the attempt, the judging rules and limits, the
   first-login takeover, the bridge using the login's item, and no `totp` slot
   for start pages without a code field.
3. Start-page routes: `password` with variants and `passkey`, and start
   detection for several routes.
4. The `totp` handler.
5. The `sso` route, implementing ADR 0026.

## Amendment 2026-10-18: slot names from the page

The owner asked at 07:29 UTC whether the slot names could come from the page's
fields instead of the model, and at 07:54 UTC asked for no limit on words or
length, for Japanese names to stay Japanese, and for names that say which field
they are, not `field-one`. The proposal that followed was reviewed by an
independent subagent against the code and accepted at 08:58:31 UTC ("go ahead").

- **The model maps, the service names.** The generation answer has no `name`; it
  maps request slots to candidates only. Plan validation (`customSlotNames`, run
  in `validateGeneratedSets` over the identifier sets the recipe keeps: every
  set on a start page, the first alone on any other) names each custom-field
  slot from its element's text, the first that gives a name: the label (which
  already holds the `<label>`, `aria-label`, the text before the field up to
  three levels up, the `title` and the header of its table cell, ADR 0016's
  amendment of 2026-12-11), the placeholder, the `aria-describedby` description,
  then the `id`, `name` or test ID locator value. A field with none is `欄 N`,
  or `field N` on an English page, N counting the page's fill fields without a
  name from the top.
- **Skipped text.** Text holding a redaction mark (`[number]`, `[email]`,
  `[masked]`, `[account]`) or a number anywhere, even past the 60-character cut,
  is skipped, as the label locator skips it (ADR 0037), so a value a later page
  shows back never becomes a name.
- **Form.** Text is taken in NFKC without default-ignorable (invisible)
  characters, with whitespace collapsed to single spaces and trimmed; a trailing
  copy of the placeholder or description is dropped from the label
  (`店番 半角数字3桁` → `店番`), and a label left empty falls to the next
  source. Case and language are kept, and a name has at most 60 characters. The
  recipe slot ID schema takes 1 to 60 NFKC characters without control, format or
  default-ignorable characters, words apart by single spaces; built-in slot
  names stay as they are, and login identifiers stay ASCII.
- **Equal names.** Names are compared without case. One equal to `username`,
  `password`, `totp`, a request slot ID or an earlier name of the page takes a
  number after a space (`店番 2`, `店番 3`), in page order rather than the
  answer's, so an unchanged page always gives the same names. A slot that fills
  different elements in different sets takes the name of its element in the
  first set that fills it. A continuation page's name equal to a slot of the
  recipe it continues still fails `recipe-invalid` and is not numbered: a form
  shown again after an error would otherwise become a next page that fills the
  same field again (ADR 0018).
- **Other roles.** The finite-choice decision role and the benchmark heuristic
  name custom slots the same way, so they answer on pages that need one. The
  request log's refused plans no longer carry names to reduce to `name-N` (ADR
  0012).

The agent's choices, not confirmed by the owner: a `mixed`-language page gets
`欄 N`; a trailing copy is kept when it would split a Latin word or number
(`word` in `Keyword`); format characters are refused as in observed text, and
default-ignorable ones are also refused and stripped from page text; the
continuation's comparison ignores case; a role that checks one set names it
alone; a page after the start page names its slots from the first set alone,
since its alternatives are dropped and a name such as `番号 2` must not be
stored without the `番号` it was numbered apart from; and an accepted plan's
logged `result` keeps the names it got.

Consequences: a recipe now stores more page text than the label locator does,
such as "Enter your Security number" or a display name a label shows (ADR 0037),
and the review before recipes are shared covers slot names too (ADR 0013). A
name follows the page's wording, so a recipe generated again after a wording
change may rename a slot, and a saved binding then no longer covers the recipe
(`binding-slots-mismatch`) until it is removed in `/manage`. (Since 2026-10-19
the renamed slot is filled when a template names it, and refuses so only
otherwise:
[saved bindings that lack a slot](#amendment-2026-10-19-saved-bindings-that-lack-a-slot).)
A name in another script that looks like a built-in one (Cyrillic `раssword`)
passes the check; it only reads confusingly. The names the five active
production recipes already have stay valid.

## Amendment 2026-10-19: slot names from the bindings

At 00:58 UTC the owner asked that a recipe generated again be tied to the names
it already has ("why not link it to the existing names when the recipe is made
again?"). Revoking a recipe in `/manage` leaves only its tombstone, and the
recipe generated again has the same ID, so its saved bindings still apply; but a
page whose wording changed gives new names, and those bindings then fail
`binding-slots-mismatch`. The proposal (A: the service reuses the bound names;
B: the extension renames the bindings) was reviewed by an independent subagent
against the code, and the owner chose A at 01:22 UTC ("A: use the previous
names").

- **Bindings read.** For every generated page with a custom-field offer (a
  recipe's first page, new or generated again, a continuation and a chooser
  branch's page), the service reads the owner's saved bindings of the same
  origin and recipe ID, every account's (`recipeBindingSlots`), and takes only
  each entry's slot name and field reference, never the item or a value. The
  prompt is unchanged, and no model takes part.
- **Matching** (`carriedSlotNames`). A request slot with a `fieldName` matches
  an entry whose field is `{ custom }` with that name and, for a duplicate name,
  the same `position` and `count`; `username`, `password` and `totp` entries
  never match. A field the bindings give different names, as two accounts may,
  carries none.
- **Naming** (`customSlotNames`). A carried name counts only when it passes
  `customSlotIdSchema` and, without case, equals no built-in slot and no request
  slot ID; otherwise the slot is named from the page as before. Such names are
  reserved before any page text, so a field whose text gives the same name is
  numbered apart (`店番 2`), and a filled slot takes its carried name. The
  recipe never copies the vault field name; a carried name is whatever the
  binding already had.
- **Continuations.** A carried name equal to a slot of the recipe being
  continued fails `recipe-invalid`, as a page name does, so a form shown again
  stays refused.

The agent's choices, not confirmed by the owner:

- The carried names of every offer of the request are reserved, also of offers
  the page does not fill, so an unbound field of the first page cannot take the
  name a later page carries and then make that page fail `recipe-invalid`. The
  cost: offers are the union of every matching account's fields, so an unbound
  field the page fills whose text equals another offer's bound name is numbered
  apart (`店番 2`), and a binding that matched that field only because its page
  text was unchanged no longer does; that account then gets
  `binding-slots-mismatch`. The service cannot tell this case from the
  cross-page one, since it does not know which field filled a base slot. A
  recipe may then also store `店番 2` without any `店番`, when the reserving
  offer never appears on a later page. That departs from why the 2026-10-18
  amendment names a later page's slots from its first set alone (no `番号 2`
  stored without its `番号`, as a dropped alternative would leave); this is
  accepted as cosmetic.
- Two slots of one page that would carry the same name, without case, both take
  their page names instead; the name stays reserved. When two different fields
  are bound to the same name by different accounts and only one is filled, it
  carries the name; if the other is filled on a later page, that page fails
  `recipe-invalid` where the page's text alone would have named it.
- Names are compared exactly across bindings, so `Branch` and `branch` disagree
  and nothing is carried.
- On a continuation, the names the page's text alone would give are also checked
  against the recipe's slots, so a page refused before is refused when its field
  carries another name.
- The bindings are read once, before the model call; a stored settings document
  that fails its schema fails the request as an internal error, as the settings
  route does.
- The request log does not mark which names were carried.

Consequences: a name now follows the bindings as well as the page, so an
unchanged page gives the same names only while the bindings are unchanged; a
name the model gave before 2026-10-18 (`branch-number`) or an earlier page's
wording stays while a binding uses it. Since the request names no item, the name
may come from another account's binding of the same owner and recipe. It does
not help when the account's vault field is named otherwise, when the start path
(and so the recipe ID) changed, or for a field no binding names yet; there the
2026-10-18 consequence (`binding-slots-mismatch` until the binding is removed)
still holds, and since the
[2026-10-19 amendment](#amendment-2026-10-19-saved-bindings-that-lack-a-slot) it
holds only when no template names the new slot either. Recipe repair, once
built, can use the same matching.

## Amendment 2026-10-19: saved bindings that lack a slot

On 2026-10-19 at 12:50 UTC, in the owner's Chrome on build `cfce11f`, UniSuper's
login pressed "Select" for the password
([ADR 0048](0048-password-method-button.md)), and the service returned the
continuation that fills the password and presses Verify. The login did not take
it over and settled `unknown`. The item's saved binding of the recipe, saved on
2026-10-17 at 01:34 UTC after revision 1, which filled only the username, and a
login wrongly judged `authenticated` (fixed since
[#571](https://github.com/risu729/pateat/pull/571)), named only `username`. The
rule above ("a saved binding for the item is the only source") made the takeover
refuse `binding-slots-mismatch`, every later login of the item would refuse the
same way until the binding was removed in `/manage`, and the log named no reason
(`recipe.generate` `takenOver: false` only). The proposal was reviewed by an
independent subagent against the code. The owner approved a revised proposal,
which replaced its option A (fill built-in slots only), at 22:48 UTC on
2026-10-19 ("yeah sounds good. go ahead"):

- **Saved entries.** The entries a saved binding names are used as they are.
- **Gaps.** The slots of the route that the saved binding does not name are
  filled the same way as for an item with no saved binding: `username`,
  `password` and `totp` from the item's built-in fields, and custom slots from
  the templates (the recipe's other saved bindings of the origin, then the
  generated slot map), with the same name-match rules and the same
  `field-missing` and `field-ambiguous` refusals (`fillLoginBinding` in
  `packages/contracts`). (Since 2026-12-30 a verification page's slots that none
  of these names take a field of their own name:
  [a slot named as a vault field](#amendment-2026-12-30-a-slot-named-as-a-vault-field).)
- **Variants.** In a recipe with several `password` variants, the variants are
  first tried with the saved binding as it is; only when none fits are the gaps
  filled, again in recipe order. An item whose binding fits its second variant
  keeps that variant, even when the first could be filled.
- **Widening.** After an `authenticated` login, the filled slots are written
  into the saved binding (`saveLoginChoice` replaces a binding with one that
  starts with each of its entries in their order and adds slots after them), so
  the binding is widened.
- **Everywhere a plan is built.** The same rule applies at login start, to the
  continuation's takeover (`continueWith`, ADR 0018) and to each step's
  authorization, which plans the recorded route again.
- **Logged refusals.** A takeover the login refuses is logged with why, as a
  value-free code: `recipe.generate` gains `notTakenOver` beside
  `takenOver: false` (in the [local log](../architecture.md#local-log)), such as
  the plan's `binding-slots-mismatch` or `field-missing`.

An agent's details, not confirmed by the owner:

- A built-in field the saved binding already names directly under another slot
  (as `{ "slot": "Web password", "field": "password" }`) never fills a missing
  built-in slot, so the same value is not typed into a second field; that slot
  stays unfilled and the plan refuses as before. Only direct references are
  compared: a custom field linked to that built-in field is not detected.
- Existing entries are never overwritten, also when a template names another
  field for the same slot.
- A gap that no template names stays unfilled and refuses
  `binding-slots-mismatch`, as a saved binding that lacks a slot did before, not
  `binding-not-found`. A widened binding over the binding schema's 20 slots
  refuses the same way.
- A variant fits as it is when it passes every check of "Choosing a variant"
  without a gap filled (fields allowed, bound password or TOTP fields holding
  values, the stop of an item without a password). The second round runs only
  when the first refused some variant `binding-slots-mismatch`, and its result,
  with its refusals, is the plan's.
- The widened binding keeps the saved one's display names (`itemName`,
  `accountName`) and its place in the list; the site default is written only as
  before. As before, nothing is saved when a list is full, and a login that does
  not authenticate widens nothing. A fill-only login after a logout and a pick
  made for one login only fill gaps for that login and save nothing.
- The generated slot map is read at most once per plan resolution; with the two
  rounds and each step's authorization it may be read several times per login.
- `notTakenOver` is logged on the `recipe.generate` entry of the document that
  asked for the continuation. A revision taken from the recipe cache, or an
  answer a later document waited for, still logs no `recipe.generate` entry, so
  its refusal is not logged there. The codes are `left` (the login ended or
  moved meanwhile), `route-missing` (a chooser's answer without the login's
  branch), `route-not-password`, `recipe-changed`, `not-continued` (the revision
  does not continue the one the login ran), `settings-unavailable`,
  `settings-revision` (the settings changed since the login was authorized), the
  plan's own refusal, `account-changed`, `stop:<miss>` (a login stopping before
  its item's missing password that the continuation cannot stop in, with the
  miss of [ADR 0036](0036-passkey-after-the-identifier.md)), `not-ready`,
  `budget-exceeded` (more steps or effects than one page may add) and
  `not-recorded` (the takeover was not recorded).

Consequences: a binding saved before a recipe grew no longer blocks the item:
UniSuper's binding is widened by the next login that signs in. A binding written
by the owner gains entries too, which `/manage` shows; nothing tells the owner
when that happens. The gap filling reaches the same fields an item without a
saved binding already reaches, and the exclusions, the item's facts and the TOTP
rules apply to the filled binding as to any. A slot renamed when a recipe is
generated again
([slot names from the page](#amendment-2026-10-18-slot-names-from-the-page)) is
filled when a template names its new name, as this device's generated slot map
does after the generation; without one it still refuses
`binding-slots-mismatch`, and the stale entry stays in the binding. A gap filled
from a sibling binding or the generated map is a guess by field name, checked
only by resolution and the login's outcome, as for an item without a saved
binding.

## Amendment 2026-10-19: passkey-only start pages and wider passkey words

**Passkey-only start pages** (owner, 2026-10-19; recipe shape 20:31 UTC;
[ADR 0053](0053-passkey-only-generation.md)). A start page that shows no input,
only a button naming a passkey or security key, is generated when a URI-matching
item holds a discoverable passkey for the site. Its recipe has
`passkeyOnly: true`, no slots, one click step on that button that submits,
`maxSubmissions: 1`, and the same button as its `passkey` route; it has no
`password` route, so only an item with a discoverable passkey takes it, and a
password-only item gets `no-route`. This replaces, for such pages, the limit
under [Consequences](#consequences) that they are never generated. SSO-only
start pages are still not generated.

**Wider passkey button words** (owner, 2026-10-19 20:29 UTC: keep 生体認証 and
widen the list, "broad is fine"). The words that name a passkey
(`passkeyWording` in `packages/contracts/src/passkey-button.ts`) also take the
device unlock a passkey uses: Face ID, Touch ID, Windows Hello, biometric,
biometrics, fingerprint, fingerprints and face recognition, as whole Latin words
like the others (so "Facebook" or "interface" never match), and 指紋 (also
指紋認証) and 顔認証 anywhere. The registration words, with their 設定済み and
有効な exceptions, are unchanged, so "Touch ID を登録" or "Set up Windows Hello"
is still refused. The list is shared, so this widens the generated `passkey`
route's button check and the passkey-only start page of
[ADR 0053](0053-passkey-only-generation.md) alike; the judge's `passkey` handler
check still uses only the registration words.

## Amendment 2026-10-23: a TOTP code from a custom field

An agent proposed this on 2026-10-17 in
[PR #653](https://github.com/risu729/pateat/pull/653) and asked the owner four
questions there. The owner decided on 2026-10-23 (option A of the open-PR
triage). Q1 (Text and Hidden fields) and Q2 (every `totp` slot asks for a code)
are accepted as implemented. Q3 (how the field is chosen) and Q4 (a key offered
to generation as a raw slot) are answered together: the crypto Worker flags a
Text or Hidden custom field whose value is shaped like a TOTP key in the
value-free catalog, and generation and the default binding map such a field to
`totp` and never offer it as a raw slot. This delivers the part of delivery 4
that "Which TOTP field" in [Implementation choices](#implementation-choices)
deferred until Pateat can make a code from a custom field, which the owner moved
to phase 4 on 2026-10-12 (14:26 UTC). The accepted text above is unchanged;
where it says such a binding ends `challenge`, this section applies instead.

- **Key shape** (`isTotpSeed` in `packages/bitwarden/src/totp.ts`). Since
  [#939](https://github.com/risu729/pateat/pull/939), `generateLocalTotp` reads
  a key as the official SDK does and makes a code from almost any string, so
  "the generator takes it" cannot tell a key from a word. The test is stricter.
  After surrounding whitespace is trimmed, a value of at most 8,192 characters
  is a key when it is one of:
  - an `otpauth://totp/` or `otpauth://hotp/` URI, in any case, that parses as a
    URL and whose last `secret` parameter holds at least one Base32 character
    and nothing but Base32 characters, spaces and trailing `=`;
  - `steam://`, in any case, followed by at least 16 Base32 characters and
    optional trailing `=`;
  - a bare key: Base32 letters and the digits 2 to 7, the letters all upper case
    or all lower case, with at least one letter and at least one digit;
    unbroken, or in groups of four separated by single spaces, the last group
    perhaps shorter; up to six `=` of padding at the end; and at least 16 Base32
    characters (80 bits).

  So words and passphrases (`correcthorsebatterystaple`, `nottinghamforest`,
  `this goes very fast`), sentences, PINs, digits alone and short codes are not
  keys. The digit is a tradeoff: without it such words were flagged, which
  blocked their value and made the `totp` handler submit a wrong code. With it,
  a random bare key that happens to have no digit 2 to 7 is not flagged: 3.6% of
  16-character keys and 0.13% of 32-character ones. Such a key still makes codes
  from the built-in TOTP field or as an `otpauth://` URI, and a custom field
  holding it bare is filled by name as text, as before. The exact rule is the
  agent's, not confirmed by the owner.

- **The catalog flag.** When the Worker lists an item's fields, a Text or Hidden
  custom field whose value has the key shape gets `totpSeed: true` in the field
  metadata and the settings catalog. It is a flag only: neither the value nor
  its format is carried.

- **Never as text.** Generation never offers such a field as a custom-field slot
  (`customFieldOffers`). A binding that binds a slot other than `totp` to it, as
  a binding saved earlier may, is refused when the login resolves its binding,
  before any step runs (`totp-field-mismatch`, `totpFieldMismatch` in
  `packages/contracts`), and a template that would bind one is skipped for the
  next template. So is a binding of the `totp` slot to a custom field without
  the flag, which holds no key to make a code from. Behind that, the Worker
  refuses to return a flagged field's value as text (`unsupported-field`).

- **The default `totp` field** (`totpFieldReference` in `packages/contracts`).
  Wherever no saved entry names a field for `totp` (the automatic binding, a
  binding built from templates and the gaps of a saved binding), the `totp` slot
  reads the built-in TOTP field when it holds a value (the catalog does not flag
  it `empty`). Otherwise it reads the item's one named flagged custom field, by
  its reference. With no flagged field, or with several, it reads the built-in
  field as before. Generation still offers only the built-in `totp` slot, so a
  code field generated for any matching item is filled from the flagged field of
  an item that keeps its key there. After `authenticated`, the saved or widened
  binding records the reference like any other.

- **The code from a custom field.** The `totp` handler, and any fill of the
  `totp` slot bound to a custom field, makes the code from that field in the
  crypto Worker. The generator gets the trimmed value; the field's raw value
  never leaves the Worker. A value without the key shape is refused
  (`invalid-totp`) and an empty field is refused (`field-missing`). The login
  then stops as a policy change (`field-unavailable`) without typing anything
  into the page.

- **Which custom fields** (Q1, owner 2026-10-23). Only a flagged Text or Hidden
  custom field holds a key. A `totp` binding that names a Boolean or Linked
  custom field, an unflagged Text or Hidden field, or the item's username or
  password still ends `challenge` (`missing-fact`) without reading it. So does a
  reference that resolves to no field or to several. The item's built-in TOTP
  field is never read instead.

- **The `totp` fact.** When the `totp` field is a custom field, from the saved
  binding or by default, the fact recorded when the login starts says whether
  the account allows that field (not excluded). The built-in TOTP field does not
  count then, nor does it for a binding whose `totp` reference is refused as
  above.

- **Every `totp` fill asks for a code** (Q2, owner 2026-10-23). A fill of the
  `totp` slot always asks the Worker for a code and fills it under the TOTP fill
  rule. That holds for a route step's fill as well as a handler's, so a binding
  that names a custom field for a start page's code field types a code made from
  it, never the field's value. A route step whose `totp` slot is bound to a
  field that cannot hold a key (a Boolean or Linked custom field, the username
  or the password) stops as a policy change (`field-unavailable`) instead of
  typing that value. A fill of any other slot is unchanged, apart from the
  refusal above.

- "One code per login", "Code fill rule" and the rest of "Which TOTP field"
  still hold: the field is added to the plan for that login only, and a field
  excluded or removed after the handler was entered stops the login as a policy
  change.

Consequences: the catalog now carries one bit derived from a custom field's
value. A field whose value changes into or out of the key shape changes how it
fills after the next sync. An ordinary Text value that happens to have the key
shape, such as a long reference code of capital letters and the digits 2 to 7,
is no longer filled as text, and an item's only such field becomes its TOTP
field. This differs from the official clients, which fill custom fields by name
as they are and make codes only from the login TOTP
([differences](../bitwarden-differences.md#totp-keys-in-custom-fields)). Not
verified against a real Bitwarden vault or a real site: the change is covered by
synthetic tests only, and a login in the owner's Chrome with an item that keeps
its key in a custom field is still to be done.

## Amendment 2026-10-23: code pages without a button

**Problem** ([#916](https://github.com/risu729/pateat/issues/916), follow-up to
[#850](https://github.com/risu729/pateat/issues/850)). On a Slack Enterprise
workspace, the page after the password shows "Enter your authentication code" in
six one-digit inputs. With build `658f10b`, which locates those inputs
([#862](https://github.com/risu729/pateat/pull/862)), the page was judged at
10:44 UTC on 2026-10-23 and the judge answered `unclear`, so no `totp` handler
was learned and the login ended as a challenge. The request log's metadata shows
the verdict; the page description itself was not read for this amendment. The
judge had to name the button that submits the code, and the page appears to show
none: Slack's code inputs submit the code once its last digit is in. This is a
general page shape, not a Slack feature
([ADR 0033](0033-no-site-specific-features.md)).

**Decision** (agent, 2026-10-23, built ahead of the owner's review as the owner
allowed on 2026-10-23 05:28 UTC):

- The judge's `code.submit` is optional. The judge leaves it out only when no
  button on the page submits the code, as on a page that submits it once its
  last digit is in. This changes the judge's prompt version, so such pages are
  judged again.
- A `totp` handler's `target` is optional: `{ kind: "totp", path, field }` has
  no button. The judge and the service keep such a handler only when the field
  passes the same code rule as before (a code input of at least 6 characters
  alone in its form, or the first input of a split code) and the field's form
  shows no button (the judge logs `submit-unnamed`, the service answers
  `not-code-field`). A field outside any form may have buttons elsewhere on the
  page, as a page's header or footer does. The service checks the field against
  the recipe as before.
- Its one step is a fill of the `totp` slot into the field with
  `effect: "submit"` and `event: "input"`: the code is typed as a person types
  it, one digit per input for a split code, and its last character is the
  submission. Nothing is clicked and no Enter is pressed. The step counts as one
  submission. The extension enters the handler when its field shows writable.
- Once the last character went in, the page has the code: a page that then
  disables, clears or removes the input, replaces it or leaves the path is taken
  as submitting it, never as a failed fill. A page that kept a character out of
  an input it still shows as it was never had the whole code: the login ends
  `fill-rejected` (`VALUE_REJECTED` with the stage `code-refused`), as a refused
  code before a click does. Otherwise the page is settled as after a handler's
  click: while the code field still shows in that document, it is neither judged
  nor settled for up to two minutes, then the login ends `challenge`. A new
  document of the tab is settled as usual. The code is never typed again.

**Consequences.** A code page that shows no button and waits for Enter, or for a
button that appears only later, gets the code typed and then waits for the
person, who presses Enter or the button; the login ends `challenge` after two
minutes if the page still shows the code field. A judge that misses a real
button outside the field's form, as on a page whose code input and Verify button
are in no form, gives the same result; no local check catches that case, since
such pages often show other buttons too. A route step after a buttonless handler
never runs: an effectful fill ends the recipe's steps, as it does on a route.
The Slack fix still depends on the item's TOTP seed being one the local TOTP
reader accepts ([#939](https://github.com/risu729/pateat/pull/939)) and needs a
check in the owner's Chrome.

## Amendment 2026-10-25: routes of a single-page site

**Problem.** On Duolingo's "Welcome Back!" page in the owner's Chrome
(2026-10-25, 00:57 UTC, recipe `gen-d0ad348b` revision 6), the login typed the
password and pressed SIGN IN, and the site signed in. Five seconds after the
click the sign-in form still showed in the same document (`login.state` with
`s1`, decision `unknown`, `reshownMiss` `same-document`), so the judge was not
asked (`sign-in-shown`) and the result settled as unknown. The single-page site
then showed `/learn` in that document, signed in, but nothing was read there: a
watched login read only new documents of the tab, and the document its watch
began in was never read again. `/learn` first showed in the log when that
document announced again to a restarted worker (00:58:02 UTC), with no new
document, and the login stayed `reconciling` with `unknown-submit`. A full form
on the same site ended `authenticated`, as its marker showed while the click's
result was read.

**Decision** (an agent's reading of "each new page of the same tab and origin is
checked" above; the owner has not confirmed it separately). A route of the
watch's own document to another path in place (`history.pushState` or
`replaceState`, or a back or forward move) counts as the tab's next page:

- The watch keeps the path its document showed when the login was last read
  there (`watch.path`, from the last observation of that document), so the rule
  holds across a worker restart. A path longer than 2048 characters is not kept,
  and such a watch reads no route.
- The login content script reports a change of its path (`login.document.moved`,
  with no URL) while the last status the worker sent it names no ended login.
  The worker asks that document for its path when it carries the tab's login,
  and ignores the move otherwise. A change of the query or fragment alone is no
  move.
- When the watch's own top document shows another path than `watch.path`, as it
  says after a move or as its URL shows when it announces again to a restarted
  worker, and the watch still lasts, the worker records the new path first and
  then reads the page once: as any new page of a settled login (its next step, a
  handler, the markers, the sign-in state and the judge, ADR 0029), or of a
  `watching` one (its markers, the sign-in state and the judge, reading only). A
  move that comes while the login is being read is read once that reading ends
  with the login watched and on another path than the one read. Judged routes
  count toward the watch's 2 pages.
- That document on the path it was read on is still not read again, so a
  restarted worker still runs no check there (2026-10-17, above). The recipe's
  first step showing in a route of that document does not end the watch, as
  before.

**Consequences.** A single-page site that signs in after a slow answer, or after
an approval the person gives, now completes the watched login on its next route.
Not covered: a site that shows the signed-in page without changing its path,
until a new document or route comes (reading on every change of the page was not
chosen, since a page left to the person changes often and each reading may ask
the judge), and a route in place of a later document of the tab than the one the
watch began in.

## Amendment 2026-11-04: a judged page that described nothing yet

**Problem.** On 2026-11-04 in the owner's Chrome, Oracle Cloud's login (recipe
revision 5) filled the password and clicked submit at 11:26:37 UTC. At 11:26:45
the page after the click, Oracle's "Verify your identity" FIDO page, was still
loading in the same document and on its final path: its description had no
field, button or link (`recipe.judge` `not-sent`, reason `no-candidates`), so
nothing was sent and the result settled as unknown. The page then filled in, but
no new document or route came, so the watched login never read it again; the tab
sat until 11:34:06, when the person moved on (`login.move` `no-factor`,
`login.attempt` `blocked` `unknown-submit`). In a fresh tab the judge read the
same page filled in, answered `challenge` with a passkey handler, and the
sign-in completed.

**Decision** (an agent, 2026-11-04, extending the amendment of 2026-10-25 above;
built as the owner allowed on 2026-10-23 05:28 UTC, under the owner's rule of
ADR 0082 that a wait waits on a signal):

- When a judged page of a top-level `password` login describes nothing
  (`no-candidates`), the worker asks that document to say once it shows
  something (`login.extract.watch`, for what is left of the watch's 10 minutes).
  The document reads its page at once and again at each change of it
  (`pageChange`, ADR 0082), at most once per 100 ms as the page watch does, and
  reports `login.document.described`, with nothing of the page, the first time a
  page after the sign-in would describe something there. A later watch replaces
  it, and a cancelled login ends it.
- The worker takes that report only from the document it asked, with that
  document's token, and only once per asking; one document is asked at most 3
  times, so a page that keeps turning empty again is not read again without end.
  The asking and the report are kept in memory, so a restarted worker forgets
  them. While the login is watched (settled as unknown, or `watching`), in the
  document its watch began in or a later one of the tab, the page is then read
  once as the tab's next page, as a route is: its next step, a handler, the
  markers, the sign-in state and the judge for a settled login, reading only for
  a `watching` one. A report that comes while the login is being read is read
  once that reading ends with the login watched. In the watch's own document the
  path read is recorded, as for a route, so a route reported with the same page
  is not read again, and a page described since the asking makes its report
  moot. The document stops watching once the login ended there.
- A page that described nothing still does not count toward the judged pages,
  and a page read this way counts as any judged page. Nothing is read on a
  timer, and a page that never shows anything is never read again, as before.

**Consequences.** A page still loading when the judge reads it, as a FIDO or
approval page that renders after its document loads, is now judged once it
renders, so the learned handler or the sign-in completes the watched login.
Still not covered: a restarted worker, and a page that showed something when
judged and changed later in the same document and path (the consequence of the
amendment of 2026-10-25 above).

## Amendment 2026-11-04: split code inputs without maxlength

**Problem** ([#1152](https://github.com/risu729/pateat/issues/1152)). On
2026-11-04 at 10:02 UTC, in the owner's Chrome on build `e0ad149f`, Notion's
login reached its code page after the authenticator choice of
[ADR 0081](0081-authenticator-method-button.md) and its learned `totp` handler.
The page shows six `<input type="text" inputmode="numeric">` without
`maxlength`; the first is marked `autocomplete="one-time-code"` and named "Enter
verification code digit 1", the others `autocomplete="off"` and named "Digit 2"
to "Digit 6". Only the first passes the TOTP fill rule, so the page read as one
code input, the handler's field. The whole code was typed into it, the page kept
one character per input and moved the focus on, only the first two inputs ended
up holding a digit, and the fill ended `fill-rejected`.

**Decision** (an agent, 2026-11-04, extending the owner's decision of 2026-10-12
19:21 UTC on split code inputs; built as the owner allowed on 2026-10-23 05:28
UTC):

- A split code is also the inputs of one form (or of no form) that take typed
  text, every shown, writable one of them, when there are as many as the code
  has characters, 6 to 8, the first is marked `autocomplete="one-time-code"` and
  declares no `maxlength`, and each is a text input with `inputmode="numeric"`,
  or a `tel` or `number` input, that declares no `maxlength` or 1 and whose
  `autocomplete` names nothing but `off` or `one-time-code`. Inputs that take no
  typed text (hidden inputs, checkboxes, radio buttons, buttons and the like)
  may sit beside them; any other shown, writable text input in the same form, or
  outside any form when they have none, such as an email or search input,
  refuses it.
- The login decides once, from the first input, which shape it fills, and types
  the code one digit per input as for a split code with `maxlength` 1, checking
  each input again just before its digit by its own shape. Only as one of these
  inputs does an input without the TOTP fill rule's hints take a code's digit.
- The handler, the judge and the service are unchanged: the first input passes
  the code rule on its own, so the handler names it, and the login finds the
  others from it. The page description still leaves the other inputs out, as
  they are no sign-in fields on their own, but no longer counts them as other
  fields, so the texts near the code are read past their row, as for a split
  code with `maxlength` 1.

### Its button

On 2026-11-04 at 10:50 UTC, on main `07973e3`, the six digits went in one per
input, but the login never pressed "Continue": the recipe's `totp` handler had
no button, so the code was typed as the submission and the page waited. The
page's "Continue" and "Try another method" are, like its method buttons (ADR
0081), `<div role="button">` widgets outside any form, which a judged page did
not describe, so the judge saw no button that submits the code; and since the
code input has no form, the service's check that a buttonless code field's form
shows no button had nothing to check.

- On a judged page that shows an input the TOTP fill rule accepts, every
  `role="button"` element is located by its text under the rules of a login page
  (no native button, script link, link or other such element with that text, no
  number), so the judge may name it as the code's button. A handler's lookup
  finds such an element by its text; a signed-in marker's lookup never does.
- So the service refuses a signed-in marker that is a button named by its text
  on a page that shows a code input as `isCodeField` reads it
  (`sign-in-choice`); the page keeps `challenge` and the request fails closed,
  as for `login-page`. The service cannot tell a widget from a native button or
  a script link, so those are refused there too, as on a signed-in page that
  shows a short numeric input such as a postal code. A link or attribute marker
  there is kept as before. The extension counts a page as showing a code input
  by the same rule: a number input, whose length the description leaves out,
  counts only with `autocomplete="one-time-code"`.
- A code form that submits by itself and holds such a widget, such as "Resend
  code", now shows a button, so a buttonless handler is refused there
  (`submit-unnamed`), as with a native button.

## Amendment 2026-11-07: one item for password and SSO

Accepted by the owner on 2026-11-07 (12:51 UTC) with
[ADR 0085](0085-one-item-for-native-and-sso-login.md); not implemented, except
the custom-field bullet, implemented by ADR 0085's amendment of the same day. It
changes this ADR's text as follows; the accepted text above is kept.

- [The item's facts](#the-items-facts): the `sso` fact comes from the item's
  `SSO`, `SSO 2`, … fields in either form of ADR 0085. An excluded field turns
  its method off; a malformed or duplicate one stops the login.
- [Executor](#executor), step 1: the automatic `sso` route is the item's
  unsuffixed `SSO` method; `SSO 2` and later are explicit choices (since
  2026-12-25, they follow in order when the page lacks the ones before,
  [ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-the-next-method-when-the-page-lacks-one)).
  "An SSO item
  never uses `password`" becomes ADR 0085's rules per route: an item with
  bracket-valued fields keeps its own `password` route as an explicit choice.
- [Custom fields in generation](#custom-fields-in-generation): a custom field
  named `SSO` or `SSO <number>`, and a Linked field that reads one, is never
  offered, read for a shape or bound to a slot.
- [What the model receives](#what-the-model-receives): the SSO label, such as
  `GitHub`, is the one exception to "never the facts": it may be sent through
  the service to find the site's button for that IdP when a recipe is generated.
  The IdP username and the mapping to an IdP item are never sent.

## Amendment 2026-11-07: recovery links are no passkey button

Chosen by an agent, not asked, for
[#1375](https://github.com/risu729/pateat/issues/1375). On Logi ID's page for a
device that signed in with a passkey before, "パスキーを忘れた場合" ("forgot
your passkey") sits under the sign-in button "🔑 パスキーを使用してログイン". It
names a passkey, so it passed the passkey button check, and a passkey-only
recipe or a `passkey` route could press it instead of the sign-in button.

- The registration words (`registration` in
  `packages/contracts/src/passkey-button.ts`) also take the words of a link that
  helps when a passkey is lost or does not work, or that explains passkeys:
  forgot, forgotten, forget, lost, reset, recover, recovery, trouble,
  troubleshoot, help, can't (also cant), can not, cannot, unable, don't have,
  not working, learn more and what is or are as whole Latin words, and 忘れ,
  紛失, なくし, 無くし, リセット, 復旧, できない, できません, 使えない,
  使えません, お持ちでない, お困り, とは, について and 詳しく anywhere. So
  "Forgot your passkey?", "Don't have your passkey?", "Learn more about
  passkeys", "パスキーを忘れた場合" and "パスキーをお持ちでない方" are refused
  as passkey buttons everywhere the registration words apply: the extension's
  passkey buttons of a passkey-only start page
  ([ADR 0053](0053-passkey-only-generation.md)) and beside an account list
  ([ADR 0079](0079-passkey-button-beside-an-account-list.md)), which then never
  reach the service; the generated `passkey` route and the service's checks of
  those pages; the judge's `passkey` handler check and the passkey choices it is
  offered.
- A button outside a password form whose words read so is never that form's
  action either (`besideForm`), as before for a passkey or registration button:
  a "Reset" or "Help" button after the form is no sign-in button.
- A sign-in button whose text happens to hold one of these words, such as
  "Forgot password? Sign in with a passkey", is refused too; no real page with
  one is known.
- The generation instructions are unchanged: on a passkey-only page or beside a
  list such a link no longer reaches the model, and elsewhere a `passkeyButton`
  naming one is dropped silently, as a registration button is.

## Amendment 2026-11-07: code inputs the judge names without maxlength

Chosen by an agent, not asked, for the owner's report of 2026-11-07 16:30 UTC
that the authenticator code was not filled on HCP Cloud and Epic Games. In both
logins, in the owner's Chrome on build `8364867e`, the judge named the code
field and its button with source `authenticator-app`, and the service dropped
the code, so no `totp` handler was kept and the login stopped at the code page
for the person:

- Epic Games, `www.epicgames.com/id/login/mfa` (16:26:39 UTC, request
  `01a1b6d5-6134-75fe-be85-2845594c3fba`): six
  `<input type="text" inputmode="numeric" autocomplete="one-time-code">` named
  `code-input-0` to `code-input-5`, none with a `maxlength`, and the button
  `#continue`. Each passed `isCodeField` by its `autocomplete`, but the split
  code rule needed `maxlength` 1, so they read as several code fields
  (`totpDropped: "several-code-fields"`). The extension's split rule of the
  amendment of 2026-11-04 already took them: Notion's inputs passed only because
  just the first was marked.
- HCP Cloud, `auth.hashicorp.com/u/mfa-otp-challenge` (16:29:50 UTC, request
  `01a1b6d8-4b3b-735f-9fd9-3a0abce73fb6`): one
  `<input type="text" id="code" inputmode="numeric" autocomplete="off">`
  labelled "Enter your one-time code", with no `maxlength`, so neither
  `isCodeField` nor the extension's TOTP fill rule took it
  (`totpDropped: "not-code-field"`).

Decision:

- The service's split code (`splitCodeInputs` in
  `packages/contracts/src/observation/code-fields.ts`) also takes the
  extension's shape of 2026-11-04: every fill-role input of the form, 6 to 8,
  none located by its text, the first marked `one-time-code` without a
  `maxlength`, each a text input with `inputmode="numeric"`, or a `tel` or
  `number` input, without a `maxlength` or with 1, and with no `autocomplete`
  but `off` or `one-time-code`. The handler names the first; the login types one
  digit per input as before.
- The service sees the inputs only as the page's description shows them, so the
  extension's split rule now reads them the same way: a `maxlength` of 0 or past
  1024, or any on a number input, counts as none; an input's `autocomplete` is
  read as the description reads it, so `section-otp one-time-code` is marked and
  a token it never shows, such as `transaction-amount`, is no refusal (a card's,
  as `cc-number`, until the description showed them for the card judgement, ADR
  0035 amendment of 2026-12-11); and only the inputs the description shows as
  fill fields (text, email, tel, number and password) are counted, so a search
  or date input in the form, or outside any form beside inputs outside any form,
  no longer refuses the split and takes no digit. An email or other text input
  still refuses it. The shape the digits keep is the one-digit shape only when
  every input declares `maxlength` 1 and passes the TOTP fill rule.
- Nor does the login count an input the description leaves out as not shown,
  such as a honeypot or an SMS autofill field hidden from assistive technology,
  moved off the screen, transparent or tiny: such an input takes no digit. A
  code is never typed whole into the first of inputs that would split it once
  the form's other inputs are left out, or that split a code of another length,
  as an item's code for a site that asks for another number of digits: the fill
  ends `value-mismatch` and the login goes to the person.
- A text input with `inputmode="numeric"`, no `maxlength` (or 0 or one past
  1024, which the description leaves out) and no `autocomplete` but `off`
  (`judgedCodeInput`) may be a `totp` handler's code field when the judge names
  it, under the other checks of `totpCodeRefusal`; another such input or code
  input in its form refuses it (`several-code-fields`). The extension's TOTP
  fill rule (`acceptsSecret` for `otp`) takes the same input, reading
  `autocomplete` as the description does: a token it does not describe, such as
  `transaction-amount`, counts as none (`cc-csc` did until ADR 0035's amendment
  of 2026-12-11). A `tel` input without a `maxlength` still does not, as a phone
  number's field is one (until ADR 0092's amendment of 2026-12-18, which takes
  it too), nor a number input.
- Only the judge's code takes such an input on the service. `isCodeField` is
  unchanged, so such an input does not make a page a code page anywhere else:
  the service never plans a recipe's own `totp` slot into it, and it counts for
  neither the sign-in state's S3, nor locating role buttons by text (ADR 0027
  amendment of 2026-11-04), nor the signed-in marker checks. A numeric input
  with no limit is also a quantity, postal code or member number on many pages;
  there the judge's answer is what names it a code. The extension's fill rule
  cannot tell which step a code comes from, so it would also type a recipe
  step's code there; no recipe the service plans has one.
- The two pages' rows kept `challenge` with their inputs' digest; ADR 0029's
  amendment of 2026-11-07 judges them again.

## Amendment 2026-11-08: every route is watched

Owner's request on 2026-11-08 at 02:58 UTC: "likewise, fix everything that is
split by sign-in method for no reason" (after one move rule for every sign-in
method, ADR 0022). Nothing in this ADR gave a reason to watch only the
`password` route, and a login that stops before its item's missing password (ADR
0036), which ends with a passkey, was already watched.

- **Which logins** now reads: a login in the tab's top document or in a frame
  (ADR 0086) whose result stops at `challenge`, for any reason, or settles as
  unknown, on any route. The `passkey` route is watched as the `password` route
  is: later pages of its tab are read for its result for 10 minutes, it
  completes on the same evidence and judgements, saves its site default and
  starts the logout detection of ADR 0021 D, and its first step showing again in
  a new page releases it as described above.
- **Settlement on the passkey route** now reads: a page that proves nothing
  settles as it does on the `password` route, so a final `unknown`, an `unclear`
  judgement, a refusal and no judgement at all settle as unknown and are
  watched; `challenge` stays `challenge`, watched. A rejection (the rejection
  marker or a judgement of `rejected`) still ends `challenge`, since nothing
  this route typed was rejected; that and whether such a rejection should end
  `credential-rejected` are left to the owner. The route still never falls back
  to typing the password, nor does a login that answered the page's own request
  (ADR 0034) once it settled and is watched; the held click's two-minute limit
  and a new document that shows the button again still end `challenge`, now
  watched. A watched passkey login whose sign-in form shows again with a failure
  stays watched, rather than ending `credential-rejected` or asking again.
- `optional` still never completes this route
  ([ADR 0065](0065-optional-pages-after-a-sign-in.md) rule 3); it settles as
  unknown here, watched.

## Amendment 2026-11-08: a held handler shown again

On VRChat (2026-11-08 04:48 UTC, Real Chrome on 936f8d36) Pateat typed the code
and pressed Verify, and the site signed in 0.65 s after a `login.handler` line
with outcome `shown-again`, which went to the service as a problem line (ADR
0066). The click's own check read the button as gone, since it said
"Verifying...", and the handler's check right after it read the code page drawn
again with "Verify" on the way to the signed-in page. The
[Held click](#implementation-choices) rule holds the page while that button
still shows in the document that clicked it, but the handler's check, a separate
reading, took the same button as a wrong code. The owner asked for it to be
fixed (2026-11-08 04:53 UTC).

- **Entering handlers** now also reads: the handler whose click this document
  holds, shown again in that document before the login settled, holds the page
  as its button does under **Held click**, rather than ending the login
  `challenge` with `shown-again`, and a `detail` handler's link is kept (ADR
  0061). Its result is read again in the next round; a page that stays, as after
  a wrong code in the same document, ends `challenge` once the click's
  two-minute hold ends, and nothing is typed again. A new document that shows
  the handler again, a settled login, and a login at a stop (ADR 0036) still end
  `challenge` with `shown-again` at once (what counts as shown again:
  [amendment of 2026-11-21](#amendment-2026-11-21-a-handlers-form-kept-hidden)).
  A revision the judge sent that finds the held handler shown again is not taken
  over into the handler: the judge's answer settles the page.

## Amendment 2026-11-08: a code input without inputmode

Chosen by an agent, not asked, for the owner's report of 2026-11-08 ([issue
#1409](https://github.com/risu729/pateat/issues/1409)) that the authenticator
code was not filled on Supabase. On `supabase.com/dashboard/sign-in-mfa`
(2026-11-08 03:28 UTC, build `6515d9d2`, request
`01a1b932-dd2e-734c-992d-9b5ebb2cf450`), under the headings "Two-factor
authentication" and "Enter the authentication code from your two-factor
authentication app", the page shows one
`<input type="text" id="code" autocomplete="off" placeholder="XXXXXX">` with no
`inputmode` and no `maxlength`, and the buttons Cancel and Verify in its form.
The judge named it as the code field with Verify and source `authenticator-app`;
the service dropped the code (`totpDropped: "not-code-field"`), since
`judgedCodeInput` of the amendment of 2026-11-07 asked for
`inputmode="numeric"`. The person typed the code.

Decision:

- `judgedCodeInput` (`packages/contracts/src/observation/code-fields.ts`) also
  takes a text input whose description shows no `inputmode` or `text`, under the
  same other rules: no `maxlength` shown, no `autocomplete` but `off`.
  `inputmode` values that name another kind of value (`tel`, `email`, `url`,
  `search`, `decimal`) or no keyboard (`none`) still refuse it. The extension's
  TOTP fill rule (`acceptsSecret` for `otp`, its `unlimitedTextInput`) takes the
  same input, reading `inputmode` as the description does: a value it does not
  describe counts as none.
- Nothing else of the amendment of 2026-11-07 changes: such an input is a code
  field only when the judge names it on a page it judges `challenge`, and
  `isCodeField` is unchanged, so it makes no page a code page and the service
  plans no recipe step's code into it. The extension's fill rule still cannot
  tell which step a code comes from, so it would also type a recipe step's code
  there; no recipe the service plans has one.
- Another text input of its form that the rule takes refuses it
  (`several-code-fields`), so a form that also asks for a name or a username in
  an unmarked text input without a `maxlength` never gets the code; an input
  marked with an `autocomplete` token or a `maxlength` does not count, and the
  judge must still name the code field. Inputs outside any form count as one
  form here, so a code input outside any form beside an unmarked search box
  outside any form is refused too, and the person types the code, which also
  holds for the `inputmode="numeric"` input of the amendment of 2026-11-07 now.
- The `inputmode="numeric"` of the amendment of 2026-11-07 was the only sign of
  a code that the description shows on such an input; the judge reads the page's
  headings and labels, as for a personal detail (ADR 0061), which already goes
  into a plain text input the judge names, and a TOTP code is no more secret
  than those.
- Changing `judgedCodeInput` changes the digest of a judged page's inputs (ADR
  0029 amendment of 2026-11-07) for every page with such an input, so its row
  kept `challenge` is judged again once; Supabase's row is one.

## Amendment 2026-11-08: no account in a code input

Chosen by an agent, not asked, from the follow-up to the owner's report of
2026-11-08 ([issue #1413](https://github.com/risu729/pateat/issues/1413)).
JetBrains Account (`account.jetbrains.com/login`) swaps its email form for its
code form in place on the same path, and every input carries
`data-test="input__inner"`: its recipe names the email input by that attribute,
which on the code view finds the code input
`<input id="code" name="code" autocomplete="one-time-code" data-test="input__inner">`
alone. A login started on that view, as after the person opens the page again,
would count the recipe's first step ready and type the email address into the
code input.

Decision:

- A fill of the `username` or `password` slot never goes into an input marked
  `autocomplete="one-time-code"`. A fill step's wait (`loginReadiness`, whose
  `signIn` lists those fields' targets) never counts such a target on one as
  ready, and a wait that runs out says so (`code-input`); the fill itself
  refuses one (`structural-mismatch`, `target-missing`), whatever its locator
  finds.
- On JetBrains' code view no first step is then ready, so no login starts there;
  the page logs `not-started` with `first-step-missing`, and since every target
  is found the recipe is not sent for repair. The code input is left to the
  person or a `totp` handler, as on any code page.
- Other values keep their own rules (`acceptsSecret`): a code, a Hidden field
  such as a PIN in a short numeric input, or a personal detail, which already
  refuses an input whose `autocomplete` marks a sign-in or code field. A page
  may mark a PIN input `one-time-code`, and refusing every other value there
  would stop such a recipe without any sign that it should be generated again.

## Amendment 2026-11-11: a sentence with inline elements is read whole

On EPOS Net on 2026-11-11 at 12:53 UTC, in the owner's Chrome, the page after
the password was an image puzzle (`/memberservice/pc/login/login_dispatch.do`,
request `01a1caab-83a7-7145-b029-559c1e297ce4`). Its sentence
「セキュリティ強化のため、画像認証を実施中です。ピースを動かして…」 gave no text
near the page's one button. The site's public login page writes its notes as a
`<p>` with a `<br>` inside, and such an element has a child element; a
reproduction of that shape gave no text, and the same sentence without the
`<br>` gave it (the puzzle page itself is not public, so its markup is not
confirmed). The judge saw only the title, the heading and a ログイン button,
gave no answer, and the login completed unconfirmed.

An element whose child elements are all inline text now gives its whole rendered
text, near a code field and near the buttons alike (`textBlock` in
`apps/extension/src/observation/extract.ts`). Inline text is `br`, `wbr`, `b`,
`strong`, `i`, `em`, `u`, `s`, `small`, `span`, `font`, `mark`, `sub`, `sup`,
`abbr`, `bdi`, `bdo`, `cite`, `del`, `ins`, `dfn`, `q`, `ruby` and its `rb`,
`rt` and `rp`, and an `img`; the element holds at most 20 of them. A child
element with a `role`, a live region (`aria-live`), editable text, a shadow
root, or one that is or holds the field's error message keeps its parent from
being such a sentence. A line break reads as a space, and hidden parts are left
out. Once the sentence is sent, or left out as a key, its inline parts give no
text of their own; a sentence not shown, or whose text is dropped (as one that
repeats a heading), leaves its parts to be read alone as before. The text is
kept, redacted, cut and dropped as any other near text: the key check reads the
whole sentence, so a sentence that shows a key in a `<b>` is left out whole.

- An element that also holds a link, a button, a control, `code`, `kbd`, a live
  region, an element with a role or any element not listed is no such sentence
  and reads as before: only its parts without child elements give text, so a
  link's or a control's label, or a live region's text, never joins the
  sentence.
- More text may now leave the device per page: whole sentences instead of their
  fragments, still at most three texts of 120 characters (360 in all), under the
  terms above.
- Not chosen: reading every element's text with its descendants (a region's
  whole text would crowd out the sentence nearest the field and could carry a
  link's or control's label), and a list of sentence elements such as `p` (sites
  draw sentences in `div` and `span` as often).

## Amendment 2026-11-12: SSO entry contracts and generation

Implementation detail chosen by an agent. SSO entry layouts are a separate
declarative sibling of a stored recipe, as described in the
[ADR 0026 amendment](0026-sign-in-through-identity-providers.md#amendment-2026-11-12-declarative-sso-entry-generation).
They are deliberately absent from `LoginRoute`, `routeSteps`, native method
selection and ordinary execution until the mapping and same-tab coordinator are
wired. A stored SSO entry cannot run as a password or passkey step. A mixed
document refuses a target that is also used by a native executable route on the
same path.

The dedicated SSO generation mode handles SSO-only and mixed pages without
password slots, preserves native siblings and uses only labels scoped to the
chosen RP account and method. Missing or ambiguous requested entries abstain
rather than selecting another method. This implements the contract/generation
portion of delivery 5; the popup, coordinator, IdP behavior and full synthetic
integration remain required before the accepted route order and no-fallback
policy are enabled.

## Amendment 2026-11-17: where a code comes from

Owner decision of 2026-11-17 (decision card answered option 1 at 08:49 UTC, for
[#1655](https://github.com/risu729/pateat/issues/1655)). On Luma the sign-in
dialog goes, on one path and in one document, from the email to "Enter Code" (a
code emailed to the person: "Please enter the 6 digit code we sent to …",
"Resend code in 58s") and then to "Two-Factor Authentication" ("Please enter the
code generated by your authenticator app."). Both pages show the same input
(`autocomplete="one-time-code"`, `aria-label="Verification code"`, an id from
React's `useId`), captured from luma.com in cloud Chromium on 2026-11-17. A
`totp` handler is entered by its path and its field's locator, so one learned on
the second page would be entered right after Pateat's own Continue click on the
first and type the TOTP into the emailed code's box; any site that asks for an
emailed or texted code and an authenticator app's code on one path could do the
same. The judge also keeps one judged-page row per path, so the second page can
be answered by the first page's row.

The decision has three parts, each its own PR:

1. Where a code comes from, by the page's words, and no `totp` handler on a page
   that says its code was sent (implemented, below).
2. The service's judged-page rows split by that class, so the two pages of one
   path are judged apart (implemented:
   [ADR 0029 amendment](0029-local-sign-in-state.md#amendment-a-judgement-for-each-code-source-of-a-path-2026-11-17)).
3. Filling the authenticator app's code that shows during a watch, once
   (implemented, [part 3](#part-3-the-authenticator-apps-code-during-a-watch)
   below).

### Part 1: the words, and the `totp` handler refused

`codeSourceOf` (`packages/contracts/src/authenticator-choice.ts`, beside
`namesAuthenticatorChoice` of [ADR 0081](0081-authenticator-method-button.md)
and shared by the service and the extension) reads texts around a code field as
`authenticator`, `sent` or neither. Its words are per language, as ADR 0081's
are: a language is added, never a site.

- `authenticator`: ADR 0081's words (`authentication app`, `auth app`, `TOTP`,
  認証アプリ, 認証システム), 認証用アプリ, and `authenticator` with `app`,
  `code`, アプリ or コード in the same text, or right after one of `generated`,
  `created`, `shown`, `displayed` or `from`, then optionally one of `by`, `in`
  or `on`, then optionally one of `your`, `the`, `a` or `an`
  (`generated by your authenticator`, `from the authenticator`).
- `sent` needs a verb that says a code was sent or delivered, never a noun or a
  button's name alone. In English, as whole words with no letter or digit of any
  script beside them: `sent`, `resent`, `delivered`, `emailed`, `e-mailed`,
  `mailed`, `texted` and `text message`; and `send`, `sending` or `resend`
  followed, past at most three of `a`, `an`, `the`, `new`, `another`, `me`,
  `you`, `us`, `it`, `your`, `one` or `this`, by `code`, `again`, `in`, `link`,
  `email`, `e-mail`, `SMS`, `text`, `message`, `verification`, `OTP`, `PIN` or
  `one-time` ("Resend code in 58s", "We'll send you a code"). In Japanese,
  anywhere: 送信 or 送付 followed by しま, した, され, させ or 済 (送信しました,
  送信された, 送信済み; not the request 送信してください), 送り, 送ら or 送っ
  not after 見 (お送りしました, 送られた; 見送り is none), 再送, 届い, 届き,
  届く and ショートメッセージ. Read after width folding.
- A bare "Send" or "Resend" (a button, or the email service in "Log in to
  Resend"), a bare 送信 (a 「送信」 button), "email", "e-mail", "mail", "inbox",
  "SMS", メール (an address's label, as 「ログイン中のメールアドレス」),
  "phone", "mobile", "device", "code", "app", "message" and a bare "text" stay
  neutral, as in ADR 0081. An email address, and the observation's `[email]`,
  `[masked]` and `[number]`, are no word, so the account's address shown above a
  code says nothing.
- Texts that name both, or neither, read as neither.

The content script reads, for a code field (`codeFieldSource` in
`apps/extension/src/page/code-source.ts`): the texts the judged page carries
near a code field (`nearCodeTexts`, each kept whatever its length), the text the
field's `aria-describedby` names without the links, buttons, controls, headings,
live regions and code-like text inside it (`nearCodeDescription`, the elements
near texts leave out, so "Send code by SMS instead" in a description gives
nothing), and the headings of the field's own part of the page
(`nearCodeHeadings`): its nearest parent, within six and below the body, that
shows a heading and holds no other field to type in. Inside an open modal dialog
that parent may be as far as the dialog itself, never past it, under the same
bound, so the dialog's title over another form is not read. Only the class
leaves that function; the texts are never sent or logged.

A `totp` handler not yet entered needs its code field to meet the new target
requirement `totp-code`: a writable input, as before, whose page does not read
as `sent`. A refused one is a handler miss: its `why` reads `code-sent` for the
field (`code-sent.ok` with its button shown), and the login goes on as on a page
with no handler. A page that reads as neither is entered as before. Route steps
that fill the `totp` slot are not checked, and the `authenticator` handler's
button (ADR 0081) is not either.

- Luma's emailed code's page reads `sent` (its description and its resend
  timer), and its authenticator app's page reads `authenticator`, so a handler
  learned on the second is no longer entered on the first.
- A page that names the authenticator app and also offers to send a code reads
  as neither and is still entered: a refusal costs only a code the person types,
  but the words cannot tell which code such a page's field takes.
- A page whose words say a code was sent in a language without word lists, or in
  words outside them, is still entered, as before this amendment: "Enter the
  code from your email", "Check your inbox for a sign-in code" and
  「メールに記載された確認コードを入力してください」 read as neither, since a
  bare email, inbox or メール also names the account's address. A plain-text
  offer of another way with no link or button role, as
  `<span tabindex="0">Send a code by SMS instead</span>`, still reads `sent` on
  a page that names no authenticator app, so its handler is not entered there.
- Not chosen: refusing on the judge's answer alone (the judged page's row is per
  path, part 2) or on the field's attributes (the two inputs are alike).

### Part 3: the authenticator app's code during a watch

This changes the decision of 2026-10-12 that a watched login only reads its
pages ([Watching after a challenge](#watching-after-a-challenge)), for one
handler. A watched login, in the tab's page on the recipe's own origin, that
does not only fill, whose item has a TOTP and that has typed and means to type
no code (`attemptUsesCode`), types the item's TOTP once into a page that asks
for an authenticator app's code (`watchedCode` in
`apps/extension/src/login/runtime/watched-code.ts`):

- **The page is read.** The watch reads a new document of the tab and a route
  its document takes, as before. It now also reads a code page its own document
  swaps in place, as Luma's dialog does: the document is asked
  (`login.code.watch`) to say once when its first shown code field changes, by a
  digest of that field's code source and the headings of its part of the page
  (`codePageDigest`, never a text or a value), or when no code field shows any
  more. The document checks at each change of the page (ADR
  0082) for the rest of the watch. The first digest is kept with the watch
  (`watch.code`), so a page swapped while the worker restarted is still
  reported; each change it reports is read once as the tab's next page,
  and the digest it reported replaces the kept one, so a page shown while
  that one is read or judged is reported in turn. A change the worker
  restarted while reading is not read again. One worker asks a document at
  most four times (`CODE_WATCHES`); a restarted one may ask four times
  more. A report that comes once the login left the watch, as while its
  `totp` handler runs, is dropped. A page that no longer shows a code
  field is read as any watched page is, so a sign-in the person's own code
  finished in place is seen too.
- **A page that asks for another sign-in step** (`continuing`, ADR 0029) on the
  recipe's path gets a `totp` handler the recipe has there, not entered yet,
  entered as after a step. Its code field must meet the new requirement
  `watched-totp-code`: writable, empty, and on a page whose words name an
  authenticator app (`codeSourceOf` is `authenticator`). So a page the person is
  typing a code into, the emailed code's page and a page that says neither are
  left to the person; a miss is logged at once as in any watch (`code-typed`,
  `code-sent` or `code-unnamed`).
- **With no such handler**, the page is sent to the judge only when its
  description's code source (`judgedCodeSource`, now in contracts and shared
  with the service) is `authenticator`; otherwise it is logged `not-sent` with
  `code-unnamed`. It counts toward the watch's two judged pages as before. A
  `challenge` answer whose revision adds a `totp` handler on the page's path is
  taken over and the handler entered, as after a step; a revision that adds only
  another handler is not taken over, so the watched login keeps its recipe.
- **The state machine** takes `HANDLER` in `watching`
  (`canEnterHandlerWatched`): the watch ends, the handler's steps follow the
  plan's last step run (or go in at a stop, which moves past them, as at a
  stop), and the login is `ready`. The runtime enters only a `totp` handler
  there (and, since 2027-01-01, a `detail` handler whose master password the
  vault just took,
  [ADR 0061](0061-personal-details-during-a-login.md#amendment-2027-01-01-a-login-goes-on-after-its-own-master-password-question)).
  Its result is read as any handler's: a sign-in completes it, and a page
  that asks again is watched again, with a new watch, and the code is never
  typed twice (the handler is entered once per login, and `attemptUsesCode`
  refuses a second code).
- Luma's first login: the stop page (the emailed code) is judged at the stop as
  before and keeps no handler; the authenticator app's page, swapped in place
  after the person's code, is judged once more (its own row, part 2), and its
  `totp` handler is learned and entered. The next login enters the handler
  without a judge call once the person typed the emailed code, as long as the
  recipe's path is the same; Luma's paths are per event page, so another event
  page learns it again.
- Not chosen: filling the code on the first page that shows a code field during
  the watch (the emailed code's page shows the same input), reading the watch's
  own document again on a timer (ADR 0082), and leaving the code to the person
  (option 2 of the proposal).

## Amendment 2026-11-17: a passkey button beside an identifier form

The owner, 2026-11-17 (08:50 UTC, on
[Luma's sign-in (#1655)](https://github.com/risu729/pateat/issues/1655)): a
login of an item with a passkey on Luma should take the `passkey` route, not the
`password` route up to its stop. Luma's sign-in card has a form with an email
input (`autocomplete="webauthn"`) and "Continue with Email", and after the form,
outside it, "Sign in with Google" and "Sign in with Passkey". The description of
the start page sent for generation held the form's three controls only
(inference log of 2026-11-16 23:20 UTC), so the recipe had no `passkey` route
and the item, which holds a passkey and no password, took the `password` route
to its stop (ADR 0036). The page's own conditional passkey request came before
the recipe existed, so it was left to the browser (`no-recipe`) and could not
choose the route either (ADR 0034).

- **Decision (agent change, implementing the owner's ask):** the buttons outside
  every form that the description keeps beside a login form (`besideDepth`,
  never making the description incomplete) are kept beside a login form with an
  account field and a submit button of its own too, not only beside one with a
  password field. An account field is an input of `type="email"`, or one whose
  `autocomplete` names `username`, `email` or `webauthn` (`accountField`). A
  search form has none of these, so it still has no such neighbours. A form
  without a submit button of its own may be submitted by a script button after
  it, which the plan would refuse as an action of another group, so it still has
  none. At most four are kept beside each form (the innermost area holding a
  button), no longer four on the whole page, so buttons around a second form
  never drop a password form's passkey button. The generation role then sees the
  passkey button and may name it as the `passkeyButton`, under the rules above,
  and a login of an item with a discoverable passkey takes the `passkey` route.
- A recipe generated before this keeps no `passkey` route. On a later visit the
  page's own conditional request, held once a recipe exists, chooses the
  `passkey` route when it comes before the login starts (ADR 0034); a recipe
  generated again for the page has the route.
- Not chosen: holding a conditional request while no recipe exists, which would
  keep the browser's own passkey autofill from the page whenever Pateat has no
  recipe yet.

## Amendment 2026-11-18: a passkey button before the account

The owner, 2026-11-18 (02:07 UTC, on Qantas's sign-in,
[#1675](https://github.com/risu729/pateat/issues/1675)): Pateat should have used
the item's passkey instead of the password route. The owner chose option
"go ahead (with the current recipe)" at 02:16 UTC. As recorded in
[ADR 0060's amendment of 2026-11-18](0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account):

- **Route choice (unchanged):** rule 1 of the [executor](#executor) still needs
  a discoverable passkey, as the owner's item at 01:56 UTC had.
- **After the click (owner; details are the agent's choice there):** once the
  button is gone and the start page of a layout that asks for the account first
  shows on its path, the login goes on with that layout's identifier and
  Continue, stops just past them and answers the page's passkey request with its
  item. It never falls back to typing the password, as this ADR says of the
  `passkey` route.

## Amendment 2026-11-21: a handler's form kept hidden

On My Digital Connect (2026-11-21 11:26 UTC, Real Chrome on
[249401f](https://github.com/risu729/pateat/commit/249401f)) the owner's login
filled the phone number's last four digits in the `detail` handler's lightbox
form and pressed its button. The form posted to a new document on the same path,
signed in with its ログアウト link, but that document still held the lightbox
form: its ID and password copies, both radio buttons, the birth date and phone
inputs and the button, all inside an element shown with `display: none`. The
handler's check took those hidden elements for its page shown again
(`login.handler` `shown-again`), dropped the phone number link as refused
(`detail-forgotten`) and ended the login `challenge`.

Before this amendment, a handler that already ran counted as shown again when
its elements were merely present, hidden included, so that a page drawn again in
a state the entering check would refuse, as a code field disabled after a wrong
code, still went to the person rather than the judge. Hidden elements are not
that page: a site that keeps its handler's form in every page's markup would
never complete. The agent changed it, without asking the owner, as the fix of
the reported login:

- A handler that already ran counts as shown again when its elements show as the
  entering check needs them, disabled or busy included: a `detail` handler's
  inputs present, as a choice page may disable all but one (ADR 0061), and its
  button shown; every other handler's elements shown. The held handler, in the
  document that holds its click
  ([amendment of 2026-11-08](#amendment-2026-11-08-a-held-handler-shown-again)),
  still needs every element shown.
- It also counts as shown again, as before, when its elements are merely present
  on a page that shows a fill field of the route on that path writable: the
  sign-in page again. A site that refuses a `detail` value by loading the
  sign-in page with the handler's form closed in its markup still ends the login
  `challenge` and drops the link (ADR 0061, "Refused values"), so the refused
  value is never filled again (review of
  [#1755](https://github.com/risu729/pateat/pull/1755)). A handler whose
  elements, read twice beside the route's fill fields, would not fit an
  observation's 24 elements keeps the earlier rule: present at all.
- Any other page where one element the handler needs shown is hidden goes on as
  any page after the step: its marker, its sign-in state and the judge decide
  it. Nothing is entered twice there, since a handler that ran is refused
  `shown-again` whenever it is read as shown.
- Not chosen: ignoring a handler shown again only in a new document. A wrong
  value answered with the same form in a new document must still end the login
  there, and the form's visibility tells the two apart without a rule about
  documents.
- Not chosen: keeping hidden elements counted until the page reads signed in.
  That needs the sign-in state read before every handler check, and the route's
  fields already tell the sign-in page apart.

## Amendment 2026-11-21: a plain code input with a maxlength

Chosen by an agent, not asked, for the owner's report of 2026-11-21 ([issue
#1750](https://github.com/risu729/pateat/issues/1750)) that the authenticator
code was not filled on ImmiAccount. After the password,
`online.immi.gov.au/lusc/login` (2026-11-21 10:27 UTC, request
`01a1fda5-b741-7016-b6d9-a27b6b31c8dd`) showed, under the headings "Authenticate
ImmiAccount" and "App authentication", one text input `#authenticationCode`
labelled "Authentication code" with `maxlength="6"` and no `inputmode` or
`autocomplete`, and the buttons Submit, Cancel and "reset your account
authentication" in its form. The judge named it as the code field with Submit
and source `authenticator-app`; the service dropped the code
(`totpDropped: "not-code-field"`): `isCodeField` takes a `maxlength` only on a
numeric, `tel` or `number` input, and `judgedCodeInput` of the amendments of
2026-11-07 and 2026-11-08 took a plain text input only without one. The person
typed the code.

Decision:

- `judgedCodeInput` (`packages/contracts/src/observation/code-fields.ts`) also
  takes such a text input whose described `maxlength` is 6 to 10, under the same
  other rules: no `inputmode` but `text` or `numeric`, no `autocomplete` but
  `off`. 6 is the shortest code `totpCodeRefusal` keeps (`code-too-short`) and
  10 the longest `maxlength` of a short numeric code input (`isCodeField`); a
  plain text input limited to fewer characters takes no code, and one limited to
  more, such as a name or a username field's 64, is limited past a code. The
  extension's TOTP fill rule (`acceptsSecret` for `otp`, its `judgedTextInput`,
  renamed from `unlimitedTextInput`) takes the same input, and the fill still
  checks that the `maxlength` holds the code, so an item's 8-digit code is
  refused in a field of 6.
- A plain text input without a `maxlength` already took the judge's code, and
  one whose `maxlength` fits a code is no less likely to be the code field; the
  judge's answer, from the page's headings and labels, is what names either a
  code field. Nothing else of the amendments of 2026-11-07 and 2026-11-08
  changes: `isCodeField` is unchanged, so such an input makes no page a code
  page, and the service plans no recipe step's code into it.
- Another text input of its form that the rule takes now includes one limited to
  6 to 10 characters, so a form that also asks for a short name or member number
  in such an input refuses the code (`several-code-fields`) and the person types
  it. Inputs outside any form count as one form here too, so a code input
  outside any form beside a postal code input with `maxlength="7"` outside any
  form is refused as well.
- A watched login still left this page to the person until the
  [amendment of 2026-11-22](#amendment-2026-11-22-a-watched-page-with-a-plain-code-input).
- Changing `judgedCodeInput` changes the digest of a judged page's inputs (ADR
  0029 amendment of 2026-11-07) for every page with such an input, so a row kept
  `challenge` is judged again once. ImmiAccount's code page kept no row of its
  own: the signed-in page on the same path moved its recipe to revision 2, and
  rows are kept per revision, so its next code page is judged again and its
  recipe gets the `totp` handler.

## Amendment 2026-11-21: an identifier split over several inputs

A note, not a change to this ADR's rules.
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (owner, 2026-11-21
19:00 UTC) types one identifier, such as a customer number, into 2 to 6 inputs
named with the numbers 1, 2, 3… and a `maxlength` of 2 to 8 each. The owner
asked for it to be kept apart from the code split into one input per digit here
("treat it as something separate from TOTP with one digit per box, for the
judgement and so on"): neither rule reads the other's detection, an input of one
character is never such a part, and only the typing is shared. A part marked in
a page's description is never a code input (`isCodeField`), whatever its type or
`inputmode`.

## Amendment 2026-11-22: a watched page with a plain code input

Owner's request of 2026-11-21 at 20:49 UTC ("fix that kind of thing properly"),
after the amendment of 2026-11-21 noted that a watched login still left
ImmiAccount's code page to the person. A login watches its pages once its result
stops at `challenge` or settles as unknown
([Watching after a challenge](#watching-after-a-challenge)), as at a stop before
a password its item lacks or when a page after the step was not judged. Such a
login types the item's TOTP only into a page that asks for another sign-in step
(`continuing`) and whose words name an authenticator app (amendment of
2026-11-17, part 3). ImmiAccount's page missed every part of that, though a
login that Pateat started and judged right after its step fills it since
2026-11-21:

- Its only code input,
  `<input type="text" id="authenticationCode" maxlength="6">`, is no code input
  for the sign-in state (S3, `shownCodeInputs`, as `isCodeField`), so the page
  reads `judge`, not `continuing`, and `watchedCode` never ran there.
- `judgedCodeSource`, which gates a watched code page's judge and keys the
  service's judged-page rows, read only an input `isCodeField` takes, so the
  page had no code source.
- Its words, the heading "App authentication" and the label "Authentication
  code", named no authenticator app: `codeSourceOf` reads `authentication app`
  in that order.

Decision:

- `codeSourceOf` (`packages/contracts/src/authenticator-choice.ts`) also reads
  `app authentication` and `app-based authentication`, as whole words, as an
  authenticator app. "Authentication code" stays neutral.
  `namesAuthenticatorChoice` (ADR 0081) does not change, so a button "App
  authentication" is still not pressed as an authenticator choice.
- `judgedCodeSource` reads, when no input `isCodeField` takes shows, the page's
  only input that `judgedCodeInput` takes; with several such inputs, as a page
  with a search box and a name field, the page has no code field and stays
  empty. A page whose only such input is a search box gets a source from its
  title and headings too, so a page's kept row of a judgement may be keyed by a
  source it was not keyed by before, which judges it again once, and pages of
  one path whose headings differ, as an inbox and its sent folder, are judged
  apart. Such a page's `nearCode` stays empty, as the description collects it
  only beside an input `isCodeField` takes, so a page that names the app only in
  a paragraph near a plain code input reads no source here.
- A watched page that reads `judge` (no sign of a sign-in going on) gets a
  `totp` handler the recipe has on its path and has not run entered as a
  `continuing` page does (`watchedCode`, with `watched-totp-code`: the field
  empty and writable on a page whose words name an authenticator app), once one
  of those handlers' code fields is there at all; a signed-in page on the same
  path, as ImmiAccount's `/lusc/login`, is judged without a handler miss in the
  log. With no such handler it is judged as any such page, and when its
  description's code source is `authenticator` and the login may type its item's
  TOTP (`watchesCode`: the tab's page on the recipe's origin, not only filling,
  the item has a TOTP, no code typed or planned), a revision that adds a `totp`
  handler on its path is taken over and the handler entered, as for a
  `continuing` page. A page whose words do not name an authenticator app is
  judged as before and nothing learned there is taken over.
- Not chosen: counting a plain text input in the sign-in state (S3). Such an
  input is also a search box or a name field on many signed-in pages; S3 would
  keep those pages from completing on evidence. The judge's answer, with the
  page's words, is what names it a code field.
  _Since 2026-12-25 one whose own label or placeholder names a one-time code is
  S3 ([ADR 0029](0029-local-sign-in-state.md))._
- A code page that the document swaps in place without a new document is
  reported by the document's code watch (`login.code.watch`) only for a code
  field `isCodeField` takes, so such a swap with only a plain text code input is
  read only when the page is read again for another reason.

## Amendment 2026-11-22: an input with a maxlength of 0

Found by the review of [#1763](https://github.com/risu729/pateat/pull/1763) and
fixed at the owner's request of 2026-11-21 at 20:49 UTC. The page's description
left out a `maxlength` of 0 (`constraints` in
`apps/extension/src/observation/extract-candidates.ts` shows 1 to 1024), so the
service read such an input as one without a limit and could name it for a
personal detail or the judge's code. The fill checks the input's own `maxlength`
(`inputValueMismatch`, `typeValue`), so every value was refused there, and the
extension's code rules (`judgedTextInput`, `noDescribedLimit`) read 0 as no
limit too. In Chromium (checked 2026-11-21 in cloud Chromium) an
`<input maxlength="0">` takes no character from keyboard typing nor from
`execCommand("insertText")`; only a script setting `value` writes one.

Decision:

- The description reads a fill input with a `maxlength` of 0 as a field that
  cannot be filled (`unfillable-field`), as it reads a read-only one: no
  candidate, and its form is flawed, which keeps a signed-in page that may be a
  sign-in from completing as before. It is not left out as a read-only field
  that only shows a value the page put there (`shownValue`, `filled` after an
  `advance` step). A number input's `maxlength`, which the browser ignores,
  still counts as none.
- The extension's rules read it the same way: `judgedTextInput` takes no such
  input, a split code (`splitCodeInputs`, `describedField`) neither counts it as
  a digit input nor reads its `maxlength` as none, and the sign-in state's signs
  (`writableInput`) count it as neither a code input (S3) nor a password input.
  A `maxlength` past 1024 still counts as none, as the description shows none.
  This replaces "a `maxlength` of 0 or past 1024 counts as none" in the
  amendments of 2026-11-07 and 2026-11-21 for 0.
- `acceptsSecret` still takes a `one-time-code` input or a detail's text input
  with a `maxlength` of 0; no recipe names one, as its form is flawed, and the
  fill's length check refuses the value if one did.

## Amendment 2026-12-11: a passkey button that waits for the identifier

On JRE ID's sign-in (`/idcs/contents/login`, a single-page site with two views
on the same path), the passkey view has an account input
(`<input type="text" name="id" autocomplete="username">`), a button
"パスキーでログインする" that keeps its `disabled` attribute until that input
holds text, and a button "パスワードでログインする" that goes on to the password
view. With an account typed, the passkey button calls
`navigator.credentials.get` (RP ID `id.jreast.co.jp`, one allowed credential,
modal mediation). The password view has a small enabled
"パスキーでログインする", inputs `name=id` and `name=password`, and a disabled
"ログインする". The stored recipe has one layout: a `prepare` fill of the
`username` slot into `name=id`, then an `advance` click on
"パスワードでログインする", both on the start path; its `passkey` button is
"パスキーでログインする" on that path, its completion "ログアウト", and its
`maxSubmissions` 1.

In the owner's log of 2026-12-11 the login took the `passkey` route (one click
on the recipe's button, `routeSteps`) and ended `retry-limit` with `unsubmitted`
after 32,880 ms: the click waited three times for a button it could press (the
step wait of 10 s, then two retries; the readiness miss was `not-clickable`),
and nothing typed the account. The
[amendment of 2026-11-18](#amendment-2026-11-18-a-passkey-button-before-the-account)
does not apply: it handles a button whose click leads to another layout that
asks for the account, while this button needs the account before its click, on
one layout.

Decision (owner, option A of a decision card, 2026-12-11 06:13 UTC; the details
below the first point are the agent's choice):

- **Identifier first.** On the `passkey` route, when the recipe's passkey button
  shows on the page but cannot be pressed (its readiness check finds the one
  element and reads `not-clickable`, as for a `disabled` button; never
  `missing`, several matches or a `hidden` attribute), Pateat first types the
  account identifier with the recipe's leading `password` route steps, then
  waits for the button until it can be pressed, bounded by the usual step wait
  (ADR 0082), presses it once, and the page's passkey request is answered with
  the login's item, as on any `passkey` login. The value is the item's own
  identifier, read as the `password` route reads it.
- **Which steps.** The leading `fill` steps of the recipe's own steps (variant 0
  of the `password` route) on the button's path that only prepare (no effect, no
  software keyboard, no chosen characters) and fill neither the `password` nor a
  TOTP code (`identifierFirstSteps`; since 2027-01-01 also a first step that
  fills those beside the identifier, without them,
  [amendment](#amendment-2027-01-01-an-identifier-that-its-step-fills-beside-the-password)).
  None on a recipe with alternatives or a passkey-only one. The account's plan
  on that variant must hold for the login's
  own account (connection and item), and its binding must read none of the
  item's password, a TOTP code or a concealed custom field into the slots those
  steps fill (`readsSecret`, scoped to those slots). That check is made again by
  the policy check before every step (`allowed`), since a recipe revised
  meanwhile, a vault resync that changes a field's kind or a worker that
  restarted could change it, and each of those fills' fields is checked again
  before its value is read (the `password` or `totp` slot, or a field that is
  the item's password, a TOTP code or a concealed field). Either ends the login
  as a policy refusal (`POLICY_CHANGED`, cause `plan`, reason
  `identifier-secret`) without typing. The policy check also runs before the
  click and the passkey answer, so such a change after the identifier was typed
  refuses the press too. A field counts as a secret as the fill itself classes
  it (`loginSecretKind`), and also by the binding's slot name.
- **When.** In state `ready` at the route's only step, with nothing in flight,
  nothing submitted, no handler entered, no stop, no later start, no chooser,
  not a fill-only or sign-in fill login, not settled, and in the tab's page (not
  a frame). The button is observed once before its wait, so a button already
  shown disabled costs no step wait (since 2027-01-01 it does when the fill
  leaves out a password); one that only shows disabled when its wait
  runs out (`not-clickable`) is observed again then and gets the identifier if
  it still cannot be pressed; one that became pressable by then gets nothing
  typed, its wait fails as any step's does, and the step's retry presses it. An
  enabled button is pressed without typing anything, and every other login waits
  for the button as before.
- **Record.** The attempt event `IDENTIFIER_FIRST` names the number of those
  steps. The login stays on the `passkey` route: its plan is those fills, then
  the button's click (`identifierFirst` in the attempt, `attemptPlan`), and its
  binding is the `password` variant 0's (`attemptFillRoute`). The fills prepare,
  so they spend no submission; the click is the route's one submission, as
  before. A login that goes back to the `password` route drops the mark and runs
  that route's own steps.
- **After the press.** Unchanged: a button that still shows, disabled or not, is
  held as the `passkey` route's click is (rule 3), never pressed twice, and the
  route never falls back to typing the password. Since 2026-12-30 another button
  in its place is pressed after the identifier
  ([amendment](#amendment-2026-12-30-a-passkey-button-that-only-opens-the-view-asking-for-the-identifier)).
- **With the button's layout.** The two combine: when the press leads to another
  layout that asks for the account first, the
  [amendment of 2026-11-18](#amendment-2026-11-18-a-passkey-button-before-the-account)
  switches to it as on any `passkey` login. Its checks take the button's click
  where it now is, after the identifier's fills (step `identifierFirst` of
  `identifierFirst + 1`), and `IDENTIFIER_LAYOUT` drops the mark, so the layout
  runs its own steps with its own binding, which reads no secret at all. The
  identifier may be typed twice, once on each page, and nothing more is
  submitted than either rule alone allows: the fills spend no submission, and
  the layout's budget holds the click's (an agent's choice).
- **Log.** The attempt line of the change names it
  `routeChange: identifier-first`, with the route still `passkey`; the login
  record's `used` stays `passkey` once the page's request is answered.

This is a general page rule ([ADR 0033](0033-no-site-specific-features.md)); no
site is named in the code.

Not chosen: switching to the `password` route with a stop just past the
identifier and the button's click, as the amendment of 2026-11-18 does after its
layout's Continue (the implementation first suggested; an agent's choice, not
confirmed by the owner). Staying on the `passkey` route keeps that route's
handling of its click (held while its button shows, its rejection rule, no
fallback to the password) and its one submission, with no stop to keep a second
for the answer.

## Amendment 2026-12-11: codes and links sent to the person

[ADR 0092](0092-codes-and-links-sent-to-the-person.md) adds a `sent-code`
handler beside `totp` (delivery 6) and a fourth route, `sent`, tried last:
passkey, SSO, password, `sent` (delivery 8). An item takes `sent` only when it
holds a username and neither a password nor any passkey, and only in a new login
(in any tab, ADR 0092 amendment of 2026-12-18). The route types the `username`
that the `password` route's first variant types on the start page, then presses
the recipe's `sent` button, which makes the site send a code or a sign-in link.
Its next page is a `sent-code` page or a `link` page, which has no element and
which only a `sent` login reads, or since 2026-12-25 one whose `password` route
types the username alone. The `link` fact is no item fact: the link comes
from the login's wait, as a sent code does.

## Amendment 2026-12-11: split code inputs without one-time-code

**Problem.** On 2026-12-11 at 15:40 UTC, in the owner's Chrome on build
`eaee36bb`, SNAR's second step
(`moneyforward-recruit.snar.jp/tfaMailLogin.aspx`,
"登録されているメールアドレスに送信された認証コードを入力してください") showed
six `<input type="text" inputmode="numeric">` `txtCode1` to `txtCode6`, named
認証コードの1桁目 to 6桁目, without `maxlength` or `autocomplete`. The judge
named the first as the code, sent by email, but the service refused the
`sent-code` handler with `several-code-fields`: a split code without `maxlength`
needed its first input marked `autocomplete="one-time-code"` (amendment of
2026-11-04), so the six read as six separate code inputs. A `totp` handler on
the same page would have been refused the same way. The person typed the code.

**Decision** (owner, 2026-12-11 15:48 UTC: treat it as the TOTP rule does, with
no separate rule for sent codes):

- The split code of the amendment of 2026-11-04 no longer needs its first input
  marked `one-time-code`: every fill-role input of one form (or of no form), 6
  to 8, the first without a `maxlength`, each a text input with
  `inputmode="numeric"`, or a `tel` or `number` input, that declares no
  `maxlength` or 1 and whose `autocomplete` names nothing but `off` or
  `one-time-code`. Any other shown, writable text input in the form still
  refuses it, and so does a part of a phone number, birth date, postal code or
  card marked by its `autocomplete`.
- The handler's field, the first input, must still pass the code rule on its
  own: marked `one-time-code`, or, unmarked, the shape the judge may name
  (`judgedCodeInput`: a text input with no `inputmode` or `text` or `numeric`,
  no `maxlength` or 6 to 10, no `autocomplete` but `off`), as SNAR's is. Six
  unmarked `tel` or `number` inputs are still refused (`not-code-field`),
  although the page description reads them as a split.
- The page digest of judged inputs (ADR 0029) now reads such inputs as one split
  code rather than a code input, so a page kept before, as SNAR's `challenge`
  row, is judged again once.
- It is one rule for every code a handler types (`totp` and `sent-code`): the
  service's `splitCodeInputs` and the extension's `splitCodeInputs`, which reads
  the inputs as the page's description shows them, change together.
- The words that say where the code comes from (`codeSourceOf`, amendment of
  2026-11-17) are read around the first input of such a split code too, as
  around a single code field: the page description sends the texts near it
  (`nearCode`), and the service reads the judged page's code source from them
  (`firstCodeField`). On 2026-12-11 at 17:22 UTC, on
  `hrbrain-recruit.snar.jp/tfaMailLogin.aspx` on build `89ae74a6`, the split was
  taken but the handler was still refused with `words-unsent`: the description
  found no code field there, so it sent no `nearCode`, and the service read no
  code source.

## Amendment 2026-12-19: a login that ended at a challenge starts again

On 2026-12-19 in the owner's Chrome (build `4758de11`), a Zenn mailed-code login
ended `challenge` after its watch ran out (12:53:14 UTC). When the sign-in page
was opened again in that tab, nothing was filled and no login started (13:09:38
to 13:11:22 UTC, `login.refused` `no-route` `password-empty:no-passkey`): the
tab asked, as the release rule above says, and a `sent` login has nothing to
fill without pressing its button. A new tab started at once. The owner chose
(decision card, 15:36:41 UTC) that a login that ended at a challenge starts
again when its sign-in page is opened again in the same tab.

Decision (the owner's choice; the details are an agent's):

- A login of the tab's page that ended at a challenge (`challenge`, after its
  watch ran out or it left the site, or `challenge-abandoned`, when its first
  step showed in a new page while it was watched) no longer makes the tab ask.
  The tab's next page that shows the recipe's first step logs in as a new tab
  would, pressing its buttons, and a `sent` login sends a new mail. Until that
  page shows, the tab keeps watching for it, as before.
- Once: the new login records `restarted`. If it ends at a challenge too, the
  tab asks and only fills, as before this amendment, so a site that goes back to
  its sign-in page by itself after a challenge, as Oracle Cloud did on
  2026-10-13, never sends a request or a mail again and again. The tab's mark
  that its next login is that restart is kept with the tab's asks in session
  storage (`session:pateat.login-restarts.v1`), stored before the ended login is
  let go, so a page replaced before the restart starts, or a restarted worker,
  does not lose it. The tab's next login of the origin takes the mark.
- A login with an account the person picked in the popup, or switched to, still
  makes the tab ask: a new start would take the site's usual account instead.
- A login watched after a result read as unknown (`watch-abandoned`), one that
  stopped after a submission for another reason, a rejected one, a fill-only
  login and a login in a frame still make the tab ask, as before.

## Amendment 2026-12-24: every judge request counts toward the day's 20

The day's count was the number of the recipe's `page_judgements` rows taken that
day, plus the request log's `rejudge` calls. A page judged again overwrites its
row, so ten requests for one `optional` page counted as one, and a site whose
pages are often `optional`, `partial` or `challenge` could send far more than 20
requests a day ([issue #1460](https://github.com/risu729/pateat/issues/1460)).
Requests that ran at once each found the same room and passed the limit
together. For a device's own key, which makes its model calls before the service
writes anything, nothing bounded how many it was handed.

The owner decided (decision card, 2026-12-24 14:16 UTC) to fix the count now, in
a change of its own. The limit stays 20 a recipe a UTC day. The details are an
agent's:

- **One row per request.** `judgement_requests` holds the owner, the recipe and
  the time of each request sent to the judge, whatever its verdict and whichever
  row that verdict overwrites. A device without a pairing keeps the same entries
  as `judgementRequests` in `pateat.device-generation.v1`. Earlier days' entries
  go when the next one is written.
- **Checked and written in one step** (`reserveJudgement`), just before the
  request's first model call. Of the requests that pass the gate together at 19,
  one is sent and the others answer `judgement-limit`, so a day never holds more
  than 20.
- **A request counts once**, however many model calls it makes: another model
  after a refusal, or the standard speed after a fast call. It stays counted
  when its call fails, and when another request took the page's row meanwhile. A
  request the role refuses before sending (`input-too-large`), or one answered
  from a kept row, counts nothing.
- **A paired device's own key**
  ([ADR 0040](0040-running-without-the-service.md)) is counted before it is
  handed the request's first call (`beforeDeviceCall`). Its later passes carry
  the responses it already paid for, so they are neither counted again nor
  refused for the limit. The service cannot see whether the device makes the
  call, so a request it was handed counts even when the device's own spend limit
  then stops it.
- **Return pages and stops count too**, as before: the SSO judge
  ([ADR 0026](0026-sign-in-through-identity-providers.md)), a stop's page and a
  page judged afresh with `rejudge`
  ([ADR 0029](0029-local-sign-in-state.md#amendment-a-closed-sign-in-dialog-2026-12-10))
  draw from the same 20. Once they are spent, a request with `rejudge` is still
  answered as without the flag.
- **Deleting the request log keeps the count.** It used to give back the day's
  `rejudge` calls. The rows hold no page data, only the recipe's ID and a time,
  and go with the next day's first request. A device without a pairing keeps its
  count with its record of generated recipes, so deleting its kept recipes, or
  keeping the synced ones on unpairing, still clears it
  ([ADR 0040](0040-running-without-the-service.md)).

A site that shows many pages which are judged again now reaches 20 sooner. For
the rest of that UTC day its undecided pages answer `judgement-limit`, which
completes a login unconfirmed or leaves the page to the person, as
[ADR 0029](0029-local-sign-in-state.md) says; kept verdicts and learned markers
still answer without a judgement. The day of the deployment starts from zero,
since the old rows cannot say how many requests they stand for.

Not chosen: a counter on each `page_judgements` row, since rows of older
revisions are deleted, a `rejudge` keeps none, and each row's day would need its
own reset; counting the request log's rows, which are one per model call, are
written after the call, and are the owner's to delete.

## Amendment 2026-12-24: a sent code of four or five inputs, some without a name

**Problem.** APA Hotel's SMS code page
([#2062](https://github.com/risu729/pateat/issues/2062)) asks for four digits in
four inputs. In the owner's Chrome each login since 2026-12-15 ended there (five
of five, `recipe.judge` `not-sent`, `unlocated-field`), so the page never
reached the judge and no `sent-code` handler was learned. The page as read there
on 2026-12-24 at about 14:18 UTC, without its values:

```html
<input id="login-smsno-1" name="auth_code" maxlength="1" inputmode="numeric" autocomplete="one-time-code">
<input id="login-smsno-2" name="auth_code" maxlength="1" inputmode="numeric" autocomplete="on">
<input id="login-smsno-3" name="auth_code" maxlength="1" inputmode="numeric" autocomplete="on">
<input id="login-smsno-3" name="auth_code" maxlength="1" inputmode="numeric" autocomplete="on">
```

The last two share an ID, so no locator names either alone, and a split code had
to have 6 to 8 inputs.

**Decision** (by an agent):

- A judged page's description leaves out the inputs of a split code that nothing
  names alone, when the code's first input has a locator. That input then says
  how many inputs the code has (`digits`: 4 on APA), and the page counts as
  complete. The recipe names only the first input anyway, and the fill finds the
  others by their place in the form.
- A split code whose inputs each have `maxlength` 1 may have 4 to 8 inputs
  (`SPLIT_CODE_LENGTH`). With 4 or 5 it is only ever a `sent-code` handler's: an
  authenticator app's code has at least 6 digits, so a `totp` handler is still
  refused there (`code-too-short`).
- Unchanged: inputs without `maxlength` are a split code only from 6 on, since a
  form of four numeric inputs may ask for a date or a phone number; and one
  input of 4 or 5 characters is no code field, as it may ask for the last digits
  of a phone number.
- A name that numbers an input's place in a split code
  ([ADR 0037](0037-fields-by-visible-name.md#amendment-2026-10-22-places-of-a-split-code))
  may now do so among 4 or 5 such inputs too, on a login page as well.
- A detail split over one-digit inputs, such as a PIN, is not kept from a page
  whose description leaves some of them out (`parts`).
- The code goes in only when it has as many characters as the inputs, as before.

## Amendment 2026-12-24: no authenticator code for a sent code

**Problem.** JAL's page for the code it mails
([#2063](https://github.com/risu729/pateat/issues/2063)) is in JAL's recipe as a
`totp` step on the mailed code's input too. A generation request offered the
item's authenticator code for every page with a code field, and the judge's
`totp` answer was kept without reading the page's words, although the page says
that the code was sent. The executor refuses a `totp` handler there, but not a
fill step.

**Decision** (by an agent):

- A page whose own words say that its code was sent to the person offers no
  one-time-code slot. The description of a sign-in page carries no text near the
  code, so its content script answers only that the words say so (`codeSent`:
  one of the inputs that look like a code's reads `sent` by `codeFieldSource`,
  and none `authenticator`).
- A description that carries the texts near the code is read by `slotsForPage`
  itself, at its first code field. Its title and headings alone do not say so,
  as they cover the whole page, a newsletter's "Get news sent to your inbox"
  too.
- The judge's `totp` answer on such a page is dropped and logged (`words-sent`),
  as its `sent-code` answer is on a page without such words (`words-unsent`).
- Unchanged: a page whose words name both sources, or neither, offers the slot
  and keeps the handler. Recipes stored before keep their steps and handlers.
- Known limit: an authenticator app's page that names no app but offers another
  way in plain text, as "Can't use your app? We can send you a code by SMS.",
  reads as sent. A `totp` handler was already refused there; now such a page is
  offered no authenticator code either, and the person types it.

## Amendment 2026-12-25: a sent code with letters, one box per character

**Problem.** Steam mails a code of five characters, letters included
([#2320](https://github.com/risu729/pateat/issues/2320)). After the password the
page at `/login/` changes in place, in the same document, into five boxes that
nothing names. As read in the owner's Chrome, without its values:

```html
<div>You have an email authenticator protecting this account.</div>
<form>
  <input maxlength="1" autocomplete="none" role="button" type="text" value="">
  <!-- four more, the same -->
</form>
<div>Enter the code from your email address at: <span>…</span></div>
```

The form has no button; the site's search box is in another form. The boxes were
no code input, since they are not numeric, and had no locator. So the page was
judged without them, answered `unclear`, and no handler was learned.

**Decision** (by an agent):

- **The boxes.** 4 to 8 shown text inputs with `maxlength` 1, in one form or
  outside every form, are a code's boxes when nothing else is asked there: no
  other field a person can type in, and in a form no list or text area
  (`page/code-boxes.ts`). A box the page locks stays one of them, as it may lock
  them while it checks the code; the sign-in state counts the unlocked ones, and
  a description with a locked one is incomplete (`unfillable-field`), so no
  undecided answer completes a login there. Each has no `inputmode` or
  `text`, and no `autocomplete` token the description names except
  `one-time-code`. Numeric one-character boxes may be among them. Chosen
  characters of a password
  ([ADR 0091](0091-chosen-characters-of-a-secret.md)) are never such boxes.
  One input of this shape alone still says nothing, as it may ask for a middle
  initial.
- **They count as a code input** wherever the extension reads one: the
  sign-in state (S3), the code page checks, the watch for typing, the texts near
  the code, and the fill of a `totp` or `sent-code` handler. Letters go in as
  sent, without a change of case. With 4 or 5 boxes only a sent code does.
- **The description** always gives the first box the count (`digits`) and leaves
  the others out, so the service reads a code field there.
- **The locator.** `{ "by": "code-boxes", "value": "5" }` names the first input
  of the page's only code split into that many one-character inputs. It is the
  last choice for a judged page's first box; two such codes of one length are
  ambiguous. Numeric boxes that nothing names lastingly get it too, and
  inputs without a length by the
  [amendment below](#amendment-2026-12-25-a-code-in-number-inputs-whose-ids-change).
  The recipe contract allows it only for the code field of a `totp` or
  `sent-code` handler.
- **The words.** A request to enter the code from an email, an inbox or an SMS
  reads as `sent` when no text names an app or a phone, since a page for an
  app's code often offers the mail as another way. A sentence with a word such
  as "never" or "not", as "Never enter a code from an email", is no request. "An
  email authenticator" names no authenticator app, except as "an email
  authenticator app".

The fill is the one for
[a page without a button](#amendment-2026-10-23-code-pages-without-a-button):
the page submits the code once its last character is in. A page kept as
`unclear` is judged again, since its description now shows another input. The
judge's instructions did not change. As the service must know the locator first,
it is deployed before the extension
([ADR 0072](0072-field-name-in-the-sign-in-form.md)).

**Known limits.** Boxes that are enabled one at a time, as each earlier one is
filled, keep a login from completing, but no code is typed into them. A word
game of 4 to 8 such boxes on a signed-in page reads as a code step, so a login
that lands there does not complete by itself, and so do 4 to 8 text boxes for
chosen characters of a password, which get no sent code unless the page says one
was sent. A form that shows a further field once the last box fills no longer
matches the locator, so its button is left to the person. Boxes outside every
form beside another field outside every form are no code. The page was rebuilt
from its markup for the tests: a login on Steam, and the judge's answer for its
page, are still to be checked.

Not chosen: a locator by class name, which Steam's build generates, or by
position on the page, which changes with the page; reading any one-character
text input as a code's; and a rule for Steam alone
([ADR 0033](0033-no-site-specific-features.md)).

## Amendment 2026-12-25: a code in number inputs whose IDs change

**Problem.** Tigerair Taiwan's page for an authenticator app's code
([#2335](https://github.com/risu729/pateat/issues/2335)) asks for it in six
inputs in one form with the button 「確認」. As read in the owner's Chrome,
without its values:

```html
<input type="number" pattern="\d*" tabindex="0" id="f_<random UUID>" />
```

The ID is new on each render, nothing else names the inputs, and they declare no
`maxlength`. So the description left them out, the judge answered `challenge`
without a code, and no `totp` handler was learned. The amendment of 2026-12-11
also refused such a split of `tel` or `number` inputs (`not-code-field`).

**Decision** (by an agent):

- The `code-boxes` locator also names the first input of a code split into 6 to
  8 digit inputs whose first shows no `maxlength`, by the unchanged rule for
  them
  ([amendment of 2026-12-11](#amendment-2026-12-11-split-code-inputs-without-one-time-code)):
  they are every shown fill field of their form. The first input then carries
  the count (`digits`) with no `maxLength`, from 6 on only.
- A description names them so only when they look like a code's: all are empty,
  and each after the first has no visible name or one that names a code or a
  digit, as "Digit 2" does and "Rent" or "Item 2" does not. The lookup of a
  stored locator does not ask this, so a message the page adds to a label moves
  nothing. Six empty and unnamed amounts are still described as a code, which
  the judge tells apart.
- A judged page's description names a split code so rather than by an ID that
  another load may change. Inputs that something lasting names, such as a cart's
  `quantity-1`, stay separate candidates as before.
- A `number` input with neither a length nor `one-time-code` takes a code only
  through this locator: the fill puts one digit in each, and types nothing
  (`value-mismatch`) while the page locks one of them, never the whole code into
  the first.
- The first input is a code field for the rest of the description too, so a
  `role="button"` 「確認」 is listed.
- The sign-in state (S3) does not count these inputs, since six number inputs
  are also a form of amounts. The judge's answer names them as a code. So a page
  that swaps to such a code within one document is not reported as a change of
  the code page.

The page's words do not say where the code comes from, which the judge answers
as `unknown`, and a `totp` handler is learned for that as before. The service
deploys before the extension, since the earlier contract refuses `digits` with
no `maxLength`.

## Amendment 2026-12-25: a sentence far from the code's field

**Problem.** Two sites say that they mailed the code in a sentence that Pateat
did not read, so it took no page of theirs as one of a sent code.

- クロネコメンバーズ' `/auth/email_otp`
  ([#2327](https://github.com/risu729/pateat/issues/2327)):
  「ご登録のメールアドレスにワンタイムパスワードを記載したメールを送信しています。」
  stands over the form, seven parents above the input, and three texts nearer to
  it filled `nearCode`. 送信しています was no sent word either. The judge named
  the mailed code, and the service dropped the handler (`words-unsent`).
- 国立国会図書館サーチ's `/login/code`
  ([#2344](https://github.com/risu729/pateat/issues/2344)): the input is a plain
  text input labelled 「認証コード」, beside which the description carries no
  near text. So the judge answered `unknown`, a `totp` handler was learned, and
  every later login stopped there because the item has no TOTP. The page says
  「ご登録のメールアドレスに認証コードを送信しました。」 above its form, about
  eight parents above the input (seen on 2026-12-25).

**Decision** (by an agent):

- When none of the near texts, the headings and the field's label, placeholder
  and description names a source, neither an authenticator app nor a sent code,
  the first sentence before the field that states that a code was sent is read
  too, nearest parent first, at most 12 parents up (`codeSentStatement`). A page
  whose title, first 20,000 shown characters or textless buttons name an app
  that a code may come from keeps its reading (`namesCodeApp`): an authenticator
  app, Authy, a two-factor app, or words such as "the code from your app" and
  「アプリに表示されたコード」. A bare "app", as in a footer, is none. The other
  bounds of the near texts hold: no parent with another field to type in, no
  live region, link or key, and the same 2,000 elements. Headers and navigation
  give none.
- It is read after the sentence beside other elements in the same parent (the
  amendment below), so only where that gives none either. As with that one, a
  login that starts at a code page
  ([ADR 0049](0049-start-at-a-later-step.md)) does not read it: the words that
  say what the code approves may stand between, in a text left out.
- The sentence must name the code and say that the site sent it, as done, or ask
  to enter the code that was sent. An offer, a condition, a question, a denial
  ("We can send you a code", 「コードが届かない場合」) or one that names an app
  is none, since an authenticator app's page often has such help.
- The extension reads it for the code's source (`codeFieldSource`) beside all
  the near texts. The judge's page carries it in `nearCode`: that sentence
  alone, redacted, in place of the farthest of three. There are still at most
  three. A sentence over 100 characters gives its clauses up to that point.
- Beside the page's only input that the judge alone may name (`judgedCodeInput`)
  `nearCode` carries that sentence, or a near text that says so in other words
  and names the code, and nothing else, as the input may be a search box.
- With several such inputs, the only one whose label or placeholder names a
  one-time code counts as that input, as 「認証コード」 beside a header's search
  box does.
- 送信いたしました counts as a sent word. 送信しています and 送信しております do
  only in a sentence that names the code, as a page also says
  「入力された情報はSSLで暗号化して送信しています。」.
- A QR code, an activation code, an account's PIN, a coupon and the like
  (`otherCodes`) are no such code.
- The words are a list, so a page that names its app in others can still be read
  as `sent`; it then goes to the judge and no authenticator's code is typed.

A `totp` handler learned on such a page before is no longer entered there. The
page is judged again, as its kept judgement is keyed by the code's source, and a
`sent-code` handler is learned beside it.

**Limits.** クロネコメンバーズ keeps 「送信する」 disabled until one chooses
whether to register the browser; Pateat declines since the
[ADR 0092 amendment of the same day](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-choice-to-register-this-browser).
国立国会図書館サーチ asks once more in a dialog when 「次回から省略する」 or the
like is not ticked. Pateat leaves the box and presses 「ログイン」 there since
[another ADR 0092 amendment of that day](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-dialog-that-asks-whether-to-stay-signed-in).

Tested with synthetic pages shaped like the two sites; not yet checked on them.
The service deploys before the extension, since the earlier contract refuses
`nearCode` beside such a plain input.

## Amendment 2026-12-25: a sentence beside other elements in the same parent

**Problem.** AirAsia MOVE's page for the code it mails
([#2337](https://github.com/risu729/pateat/issues/2337)) writes the sentence
that says so as a text node beside the title's element. As read in the owner's
Chrome, without its values:

```html
<div>
  <div>
    <button type="button" aria-label="Back"></button>
    <p>Verify your email address</p>
  </div>
  To continue, please enter the OTP we've sent you at t***@example.com
</div>
<form>
  <!-- six inputs with maxlength 1, which nothing names -->
</form>
<div>
  <p>Didn't get your OTP?</p>
  <p>Request a new OTP in 58 seconds</p>
</div>
```

The texts near a code field are those of elements that hold no other element, or
only inline ones, so this sentence was not among them. The judge answered
`challenge` with an emailed code, which it read in the header text, but the
service dropped the `sent-code` handler (`words-unsent`), and the extension
would not have entered it either.

**Decision** (by an agent):

- An element that also holds other elements gives a text it holds directly, when
  that text states that the code was sent (`statesCodeSent`): "we've sent",
  "enter the code sent to", 「送信しました」. The first such text met from the
  field outwards counts, and it takes the place of the last of three.
- Only on a page that otherwise says nothing of the code's source: not the texts
  read before, the title, the headings, or the field's label, placeholder and
  description, and no text around the field, outside links and controls, names
  an authenticator app. So a page that names an app, or already says that the
  code was sent, reads as before.
- A login that starts at a code page
  ([ADR 0049](0049-start-at-a-later-step.md)) does not read such a text. The
  words that say its code approves a transfer may stand in a text left out, so
  such a page starts nothing, as before.
- An offer or a condition states nothing, as "We can send a code to your email
  instead" or "Get a code sent by SMS", which often stand beside a link. Nor
  does such a text name an authenticator app: a tip to set one up looks the
  same.
- A text is one run of text nodes with no element between them. It gives nothing
  when it touches an inline element without a space between, since its last word
  may go on there and the redaction would miss a part of an address or a
  username.
- Nothing is read where the text does not show, as in a closed `<details>`, or
  from an element that shows a key or more than 2,000 characters.
- The elements around the field count too, for a sentence that stands beside the
  input.
- The rest is unchanged: at most three texts, from the same area, with the same
  elements left out and the same redaction. The texts near a page's buttons and
  its frames are read as before.

The extension reads the page's words the same way when it enters a handler. So
on a page whose other words name no source, a `totp` handler is refused beside
such a sentence too.

## Amendment 2026-12-25: an app's code after a sent one, in the same input

**Problem.** After Vercel took the mailed code
([#2292](https://github.com/risu729/pateat/issues/2292)), the page asked for an
authenticator app's code, "Verify Your Identity", on the same path and in an
input with the same `name`. The mailed code's `sent-code` handler has no button,
so its input is what the login's submission is held on. That input still showed,
so for two minutes the login read the page as one still taking the mailed code,
then left it to the person. The page was never judged, and no `totp` handler was
learned.

**Decision** (by an agent). A page is no longer a `sent-code` handler's page
once its words name an authenticator app, the handler's input is empty again,
and nothing says that a code was refused (`next-app-code`,
`sentCodeLeftForApp`):

- The submission's hold ends there, so the page is judged, or its known handler
  entered, as any page after a step.
- The handler is not counted as shown again, so a `totp` handler on the same
  path and input is entered, once per login as before.
- A page that refuses the sent code stays that handler's, also when it offers to
  take an app's code instead, so a wrong code is not followed by another one. An
  input marked invalid says so, or any text of the page, also behind an open
  dialog (`codeRefused`, a list of words, and a page of more than 20,000
  characters counts too). Such a page is held and then left to the person. So is
  an app's page that only advises what to do when a code does not work.
- Once a page refused the sent code, this login types no app's code on that
  path, also when the message closes by itself (`codeRefusedAt`).
- The same holds in a new document of the path: after a sent code was typed
  there, a `totp` handler needs a page that names the app and refuses nothing.

**Limits.** An app's page on the same path that shows the sent code's button
beside another input is still held for two minutes, then left to the person
(since 2026-12-27 only while the sent code's input still shows or words that
look like a refusal were seen,
[amendment](#amendment-2026-12-27-another-codes-input-at-the-same-address)). A
refusal in words the list lacks, or one that shows only after the page already
named the app, is not seen.

A login still types one app's code at most, and one sent code. What it types is
unchanged for a page whose words name no app.

Tested with synthetic pages shaped like Vercel's; not yet checked on the site.

## Amendment 2026-12-25: a passkey button away from the login form

LAPRAS shows each way to sign in as a part of the page of its own: a heading
「パスキー認証」 with 「パスキーでログイン」, the providers, and the form with
the email address and password. The button is four levels above the form's own
area, so the description left it out, the recipe held no passkey button, and an
item with a passkey signed in with its password
([#2346](https://github.com/risu729/pateat/issues/2346), real Chrome,
2026-12-25). The owner's rule is that a registered passkey comes first
(2026-12-25, 03:34 UTC); how the button is found is an agent's choice:

- On a page that asks for a password, or for an account with a submit button of
  its own, a button that says it signs in with a passkey (`signsInWithPasskey`)
  is described wherever the page shows it outside its header and navigation. A
  form without fields may hold it, more than four other buttons may stand beside
  it, and it may be a `role="button"` element. Its own words must name a passkey
  and none of its registration, removal or help; words of a sign-up count as
  registration unless the same text also signs in. A link is still none.
- It is left out in another form with fields, and in or behind another modal
  dialog than the sign-in's. It is also left out when nothing locates it alone,
  which makes the description incomplete only among the fields of a sign-in
  without a form, as any button there does.
- Such a button between a form and the submit button just after that form
  (`besideForm`) is no other button of that row, so the plan may still press
  the submit button.
- A recipe generated before this has no passkey button. A passkey that was
  picked for the login then has the recipe made again, at most once in 3 days on
  a device
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-picked-passkey-starts-its-login)).
  Until then the item signs in as before.

## Amendment 2026-12-25: a page left only after the watch ran out

KrisFlyer answered a submitted password with a page of its own, "Access Blocked"
with a robot check, before its code page
([#2372](https://github.com/risu729/pateat/issues/2372), real Chrome, 13:19 UTC
on 2026-12-25). Pateat never solves or avoids such a check; the person does. The
login was watched for 10 minutes and then ended `unknown-submit`, so when the
person solves the check later, the code page after it gets nothing. The owner
chose (decision card, 13:37:48 UTC) that the login goes on when the same tab
moves on to its next page within an hour, without sending the password again.

**Decision** (the owner's choice; the details are an agent's):

- When a watch runs out while the tab still shows the document the watch began
  in, the ended record keeps when that watch began and the pages it sent to be
  judged (`lapsedWatch`), and then the tab's first other top document (`next`),
  of any site.
- That next document, when it is one of the site, then watches the login once
  more, for 10 minutes from that page (`renewWatch`): a `challenge` login in
  `watching`, one settled as unknown in `reconciling`, each with the rules it
  had. So a code page is filled as in the first watch, and the password is not
  sent again. The 2 judged pages count over both watches.
- It does so only within an hour of the first watch's start, in the tab's own
  page, for a login that submitted something, and not when the page shows the
  recipe's first step (the tab then asks or starts again as before), the site is
  paused, another account is picked or switched to, another tab's login holds
  the site, the recipe was withdrawn, or the login saw a failure.
- Once: the second watch is marked `last`, also when its page was refused, as
  for a locked vault. A login whose tab had already gone on in the first watch,
  to another document or to another path in place, gets no second one. Nor does
  a page after the next one, or one after a page of another site. So a tab left
  browsing after a sign-in Pateat did not recognize is not read, or offered
  codes, for an hour. A login that enters a code page's handler from a watch has
  gone on itself, and a watch after that step counts as its first.
- While it is watched again, the site's other tabs wait for it, as in the first
  watch. Between the two watches nothing is held beyond the rule above.

No site is recognized for this; it holds for any page that stops a login.

**Limits.** A check that reloads its page before it is solved counts as gone on,
so only the 10 minutes apply there. So does a check the site replaces in place,
without a new document, after the watch ran out, or one it shows on another
site. The login sends two records of its end (ADR 0055): one when the first
watch ran out, and one at its real end, whose total time includes the wait
between them and which lacks the sign-in method and the time parts the first one
took. The recipe revision's first result (ADR 0019) stays the first end's. A
destination the person chose for a sent code is forgotten when the first watch
ends, so they choose it again.

Logs: `login.attempt` with the reason `watch-renewed` when the second watch
starts. Tested with synthetic pages; not yet checked on KrisFlyer.

## Amendment 2026-12-25: a number input as the judged code field

**Problem.** Qiita asks for the authenticator app's code in
`<input type="number" name="otp_code" id="otp_code" pattern="\d*">`
([#2422](https://github.com/risu729/pateat/issues/2422)). The judge named the
`totp` handler and the service dropped it (`not-code-field`): `isCodeField`
needs a `maxlength` of 1 to 10, which HTML ignores on a number input and the
page's description leaves out, and `judgedCodeInput` took text and tel inputs
only.

**Decision** (by an agent). `judgedCodeInput` also takes a number input whose
`autocomplete` names nothing but `off`. As for a text or tel input
without `maxlength`, only the judge's naming makes it a code field: a page that
shows one is no code page, as it may ask for a quantity or a year. The
extension's fill rule (`acceptsSecret`) takes the same inputs. It holds for a
`totp` and a `sent-code` handler.

- A code that starts with 0 keeps its zeros: a number input's value is the text
  typed.
- Beside a text or tel input that only the judge may name, a number input now
  counts as another one (`soleJudgedInput`, `several-code-fields`), also where
  both stand outside any form.
- On a page after the login
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login))
  no judge names the field: a number input whose own label or placeholder names
  a one-time code takes a sent code there, as a text input does.
- Changing `judgedCodeInput` changes the digest of a judged page's inputs, so a
  page dropped before is judged again.

Tested with synthetic pages; not yet checked on Qiita.

## Amendment 2026-12-25: item names sent to choose a card

Decided by the owner (2026-12-25 17:46 UTC, "Let the AI choose too when no name
matches"). [What the model receives](#what-the-model-receives) still holds for
every request that generates or judges a recipe. One other request, which
chooses the card for a card verification form, holds the names of the login item
and of the account's card items, with long numbers and email addresses hidden:
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai).

## Amendment 2026-12-26: newer settings stop a login only when they change it

**Problem.** On 2026-12-26 in the owner's Chrome (build `47ddbf7e`), a Zenn
login filled the address at 09:16:37 UTC and then waited for the person over a
Cloudflare Turnstile checkbox
([ADR 0029](0029-local-sign-in-state.md) S4). While it waited,
the vault changed: another session had written custom fields into six other
items between 09:04 and 09:14 UTC. Every vault sync saves the settings (cause
`vault-sync` or `automatic-vault-sync`), and any save that wrote more than a
choice stopped every running login that was not watched (`policy-changed`,
cause `settings-saved` or `settings-synced`). So when the person ticked the
checkbox, the login had already stopped, the popup said "The login stopped: the
settings or the vault changed during the login", and the button was never
pressed. Pateat's own vault writes now make such syncs frequent.

**Decision** (owner, in the real Chrome thread, 09:21:49 UTC (18:21 JST)): "The
vault is expected to change often, so don't stop every time it does. If
possible, ignore settings changes that have nothing to do with the login too."
The rule this ADR gave a watched login on 2026-10-12 now holds for every login.
A newer settings revision stops a running login only when it no longer allows
the login's account on its page. The settings are checked again when they are
saved or synced, and at every step as before. The login takes the newer revision
over (`POLICY_REVISED`) when the plan, made again against the new settings and
vault, still picks the same connection and item for the login's route. The step
in flight goes on under that revision. It stops (`policy-changed`) when:

- the plan refuses or picks another account (cause `plan`, as when the vault or
  the item is turned off or the item's URI no longer matches);
- the page now only fills, or the other way (cause `settings-revision`,
  [ADR 0035](0035-page-kinds-per-site.md));
- the settings cannot be read (`settings-unavailable`);
- a new exclusion rule, allowed-sites list or private-window setting pauses its
  page (cause `paused`, as a pause from the popup does,
  [ADR 0062](0062-log-in-again-after-a-logout.md)).

The other checks inside a login that re-plan against the current settings work
the same way, so they no longer refuse only because the revision is newer. These
are a layout switch, a disabled button's layout, a generated continuation and a
passkey login that types its identifier first. A revision of only choices
(`CHOICE_ONLY_CAUSES`) still leaves the login's revision as it was. A value
already read still belongs to the vault snapshot that authorized it: a sync
between that read and its delivery withdraws it (`vault-replaced`), as before
(changed on 2026-12-29, see the
[amendment](#amendment-2026-12-29-a-vault-that-changes-during-a-step)).
The causes `settings-saved` and `settings-synced` are no longer logged for new
logins.

## Amendment 2026-12-26: a page that checks its code field with a submit event

**Problem.** On 2026-12-26 in the owner's Chrome (build `a996d77b`), a ChatGPT
login went on to `auth.openai.com/email-verification`, whose second mailed code
Pateat typed ([issue 1670](https://github.com/risu729/pateat/issues/1670)). Then
nothing was pressed: four minutes later the field still held the code,
"Continue" was enabled, and the page had sent no request for it. The page's
public script uses a form library that checks a field once it is left. For that
the library puts a hidden button with `formnovalidate` into the form, calls
`requestSubmit` with it, cancels the `submit` event and takes the button out
again. The code's watch counted that event as the page submitting the code
itself, so the login held the page and left "Continue" alone.

**Decision** (by an agent, not confirmed by the owner). A `submit` event of the
field's form is no sign of a submission when all of these hold:

- its submitter does not show and has `formnovalidate`;
- the page cancelled the event;
- the submitter is out of the document once the page's code that sent the event
  is done.

Every other `submit` event stays a sign, one without a submitter or with the
code's own button included, and so do all the other signs. The button is
therefore still pressed only after the two seconds in which nothing else showed
a submission. The rule names no site and no library.

**Limitation.** A page that sends the code in the background from such an event,
and shows no other sign for two seconds, now gets its button pressed as well.
This widens the limitation "a silent submission" above, since such an event was
a sign until now.

## Amendment 2026-12-26: a tel input longer than a code

**Problem** ([#2486](https://github.com/risu729/pateat/issues/2486)). Amazon's
"Two-Step Verification" page takes the authenticator app's code in
`<input type="tel" maxlength="20" autocomplete="off">`, labelled "Enter code:".
The judge named it the code field with its button both times it was asked, and
the service dropped the handler (`totpDropped: "not-code-field"`): a tel input
was a code field with a `maxlength` of 1 to 10, and one the judge may name only
without any
([ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-18-a-mailed-codes-tel-input-with-no-id-name-or-label)).
The judge also answered `unknown` for where the code comes from, since the
page's sentence about the authenticator app is described only beside a code
field.

**Decision** (by an agent, not confirmed by the owner). A `maxlength` over 10
says no more about a tel input than none does, so both are treated alike:

- `judgedCodeInput` on the service and `judgedTelInput` in the extension's fill
  rule for `otp` take a tel input without a `maxlength` or with one over 10,
  whose `autocomplete` names nothing the description shows but `off`. As before,
  only the judge's answer makes it a code field, and `isCodeField` is unchanged.
- A page's only such input is its first code field (`firstCodeField`), so the
  texts near it are described, and they say where the code comes from.
- Beside another input the judge may name, a tel input over 10 is the phone
  number's, as `<input type="tel" maxlength="11">` beside
  `<input type="text" maxlength="6">` for an SMS code: it is not the first code
  field, and it does not make the other one of several code fields. Only a plain
  text input of another form whose label speaks of no code, as a site's search
  box, does not count here.
- `mayHoldCode` takes one under a heading that asks for a code, so such a page
  is not signed in.

Two things stay as they were. A text input with a `maxlength` over 10 is still
none, as it is as often a name or a search. And on a signed-in page, a tel input
with a `maxlength` over 10 that nothing locates, or that is disabled, does not
leave the description incomplete, as it is as often a phone number's.

A page with a phone number's field of 11 or more characters and no
`autocomplete` token now has the texts near that field described, as one without
a `maxlength` already had.

Checked with local tests, one of them in Chromium with a page built like
Amazon's; not yet on the real site.

## Amendment 2026-12-27: the next page in the same document

**Problem** ([#1670](https://github.com/risu729/pateat/issues/1670)). ChatGPT's
login mails a code, takes it on `/email-verification`, and then shows
`/mfa-challenge/[id]`, "Check your authenticator app", in the same document.
Both pages have an input named `code` and a button "Continue", which is how the
mailed code's handler names its button. The hold of that handler's click reads
the button on any path, so the login took the new page for the old one still
checking its code. For two minutes it did nothing, and then it left the page to
the person. The page was never judged, though the site's password recipe already
had a `totp` handler for it.

**Owner's request** (2026-12-27 at 11:59 UTC): "It stopped at the TOTP. Make it
cope properly when a new page comes up, too?"

**Decision** (how, by an agent, not confirmed by the owner). A handler's click
is no longer held once its document shows the next page at another path than the
handler's (`movedInPlace` in
`apps/extension/src/login/runtime/moved-in-place.ts`). The page is then read as
any page after a step: a known handler of it is entered, and otherwise it is
judged once the step's usual wait ran out without a result. Which page is the
next one depends on what the handler's press sent:

- After a press that sent what the handler typed, none of the inputs this login
  filled for it holds a value any more: each is gone, not shown, or shown and
  empty. The page must not say that a code was refused, nor have said so at that
  path before, as a message that closes by itself.
- After a press that only chose a way to get a code (`authenticator`,
  `email-code`, and `code-destination` where its page takes no code itself), the
  page asks for a code.

Where that next page shows in place of a sent code's, a `totp` handler of it is
entered only while its own input is empty and the page
neither says that a code was sent nor says, or said, that one was refused
(`next-code`). It need not name the app, as it must on the sent code's own path
and, as before, in a watched login or one whose code's destination was chosen.
A next page without the handler's button was never held, and is read as before.

`codeRefused` no longer counts a sentence such as "Don't ask again on this
device" or "Unable to use your app?" as a refusal.

What is still held as before, for two minutes, or ten under a CAPTCHA:

- a page that only changed its address while it checks the code, which keeps
  what was typed or disables the input;
- a page on the handler's own path, but for an app's code after a sent one and
  [another code's input](#amendment-2026-12-27-another-codes-input-at-the-same-address).
  Two addresses that differ only in a part read as `[id]` are the same path;
- the page of a passkey's button, a `passkey` handler's or the `passkey`
  route's, on any path, since the person may still answer the request;
- the page after a `password` handler's press, until it asks for the password,
  and one whose own code input stands beside the button that sends the code;
- a page after a press left to the person under a CAPTCHA.

The popup said "The page changed or is not ready. Reload it" on such a page,
since the address the document announced itself with was no longer the tab's. It
now says that another login is running for as long as one is (`startRefusal`). A
reload would have ended that login.

**Limits.**

- A site that changes the address and also empties, hides or removes the input
  while it still checks the code is read too early when that takes longer than
  the step's usual wait. The judge then sees that loading page, and the login
  may end there although the site signs in a moment later.
- A refusal is seen only beside an empty input of either handler, and only in
  words `codeRefused` knows. Harmless words it takes for one leave the page to
  the person.

Tested with synthetic pages shaped like ChatGPT's, one of them in Chromium; not
yet checked on the site.

## Amendment 2026-12-27: a code page drawn after the result settled

**Problem** ([#1670](https://github.com/risu729/pateat/issues/1670)). After the
stop on ChatGPT the owner asked that Pateat cope when a new page comes up (the
[amendment above](#amendment-2026-12-27-the-next-page-in-the-same-document)). A
review of the code for other ways a sign-in page in the middle of a login stays
unread found one more, not seen on a site yet. A site that takes longer than
three seconds to answer the sign-in press leaves its form on the page. The login
then settles as unknown, and reads only the tab's next document or route. A code
page the site drew after that, in the same document and at the same address, was
never read, not even with a known handler.

**Decision** (by an agent, not confirmed by the owner). The document a login
settled as unknown in is asked to report a change of its code field, as a
watched one is (`login.code.watch`,
[part 3](#part-3-the-authenticator-apps-code-during-a-watch)), and the changed
page is read once as the tab's next page (`drawnLate` in
`apps/extension/src/login/runtime/attempt-state.ts`):

- Only a `totp` or `sent-code` handler is entered there, known or learned from
  the judge. A `totp` one needs an empty input on a page that says neither that
  a code was sent nor that one was refused (`next-code`). Nothing else beside
  the code is pressed: no passkey button and no button that sends a code.
- Only after the plan's last step, one that submitted, so none is left to run in
  the document, where the person may have gone on by hand.
- Not once the site showed a failure, whose document is read no further
  ([ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)).
- A sent code's wait reaches back as one of a login that starts at a code page
  does ([ADR 0092](0092-codes-and-links-sent-to-the-person.md)): at most 30
  seconds, and not past a press of the person's in the document.

**Limits.** A code page drawn while the settling page is still read or judged is
taken as the page the later ones are compared with, and is not reported. A code
that came before the page's own wait began may not come again: the login's
earlier wait took it, or it was already offered to nobody.

**Not done: a sent code after the person's own step.** A login that stopped at a
step of the person's, as an approval on their phone, still types a code the site
sent only when the person chose its address or followed a mailed link. For ten
minutes such a login would otherwise answer any page of the site that says it
sent a code, also one that approves a transfer or a change of the account, and
its wait would mostly begin after the mail came. No record shows a login that
needed it.

Tested with synthetic pages; not yet seen on a real site.

## Amendment 2026-12-27: another code's input at the same address

**Problem** ([#1670](https://github.com/risu729/pateat/issues/1670)). The
amendment on
[the next page](#amendment-2026-12-27-the-next-page-in-the-same-document) kept
holding a page at the handler's own path. A site that takes one code and then
draws the next code's page at the same address, with another input and the same
button, was so still taken for the old page: nothing happened for two minutes,
and the page was then left to the person unjudged. Found in the code; no record
shows such a site.

**Decision** (by an agent, not confirmed by the owner). `movedInPlace` also
releases the click at the handler's own path when all of this holds:

- the press sent what the handler typed, and every input it filled is gone or no
  longer shown (one that shows, empty or not, keeps the page the handler's);
- the page shows an input for a code, and every such input is empty
  (`nextCode`, which `login.state` answers when asked);
- the page does not say that a code was refused, nor was it seen to earlier at
  that path. The sign for that is `heldRefused`, or `codeRefusedAt`.

Words of that kind seen here, as a "Try again" that always stands on the page,
only keep it held (`heldRefused`). They do not stop the app's code in the same
input, or in another, once the words are gone, and the button for another
([amendment of 2026-12-25](#amendment-2026-12-25-an-apps-code-after-a-sent-one-in-the-same-input)).

The page is then entered with a known handler, or judged. After a sent code an
app's code still goes only to a page there that names an authenticator app
(`next-app-code`). A recipe has one handler of a kind per path, so a refused
code's input drawn again under another name gets no second code by itself.

**Limits.** A second page of the same kind at the same address, as two mailed
codes in a row, is judged but left to the person. A `detail` handler's page is
released only once its inputs are gone, not while the page only hides them. A
page that shows a code's input before the site has answered the first one is
read too early, as at another path. A refusal shown only while the input still
holds the code or is disabled, or while no input for a code shows, is not seen.
When the site then draws another input that names an authenticator app, the
app's code is typed there.

Tested with synthetic pages; not yet seen on a real site.

## Amendment 2026-12-29: a vault that changes during a step

**Problem.** On 2026-12-29 at 06:30 UTC another session changed one item of the
vault while a login to Slack ran in Lustret. The item was not the login's. The
login had filled its form and was about to press the button. It stopped with
`vault-replaced`, because the vault had changed between the two checks around
that press. The owner had said on 2026-12-26 that a changing vault should not
stop a login. That decision left this case as it was. A managed vault takes
several seconds for each check, so a change falls between two checks often.

**Decision** (by an agent, within the owner's decision of 2026-12-26, not
confirmed by the owner). A check already refuses a login whose account the new
vault no longer allows. When the account still holds and only the vault is
newer:

- a fill drops the values it read and is tried again, as one whose time passed.
  No value of the old vault goes to the page. The same holds when the read
  itself fails and the check after it finds a newer vault. Its tries are
  limited as before, so a vault that always changes ends the login. The log
  names each as `operation-invalid` with the reason `vault-replaced`;
- a mailed or texted code comes once, so its fill gets no second try. The vault
  is checked again when the code comes, which can be minutes after the step's
  own check, and the address the code went to is compared with that vault. A
  change after that still stops the login, as `recipient-unread`,
  `field-unavailable` or `vault-replaced` by the read that met it, and the popup
  says that a code came;
- a click that needs nothing of the vault goes on;
- a click that is compared with the account the page shows, on a list of
  accounts or at a passkey's start, still stops (`vault-replaced`), also when
  the vault gave no username to compare. A click has no second try, since a
  press that may have happened is never repeated.

**Cost.** One more check when a mailed or texted code comes. A value that the
vault refuses takes one more check before the login stops.

## Amendment 2026-12-30: a slot named as a vault field

**Problem.** On 2026-12-30 at 03:31 UTC, in Lustret on build `5c400f6`, SBI
Securities asked for the trading password on its verification page after the
login. The recipe's slot is `取引パスワード :`, the page's label, and the item
has a hidden custom field `取引パスワード`. The fill still stopped
(`confirm-fill-stopped`,
[#2562](https://github.com/risu729/pateat/issues/2562)). The log that the
service keeps does not say where, but the vault was not asked for a value. The
map from a slot to a vault field is held only by the device that generated the
recipe, until a login that authenticated saves a binding. A fill of a
verification page saves none. So another device fills such a page only after the
person once chose its field in the popup, and a browser in Lustret starts
without the map each time.

**Decision** (by an agent for #2562, not confirmed by the owner). On a
verification page, a slot that is not `username`, `password` or `totp` and that
no saved binding and no slot map of this device names takes the item's custom
field of the same name (`sameNameTemplate` in
`packages/contracts/src/recipes.ts`).

- Names are compared in NFKC, without letter case, invisible characters and the
  punctuation, symbols and spaces at both ends. Nothing else is left out, so
  `新しい取引パスワード` is another name.
- Exactly one custom field of the item and one slot must have the name. With
  two, or none, the slot stays without a field and the plan refuses as before.
- A slot name with a number is never compared. The service takes no label with a
  number, but adds one to an equal or missing name
  ([slot names from the page](#amendment-2026-10-18-slot-names-from-the-page)):
  the slot `Password 2` is not the vault field `Password 2`.
- A slot that a binding or the map names keeps that answer. When its field is
  gone or its count changed, the plan refuses as before and does not guess.
  One source still has to name every such slot of the page, so a page with one
  slot from the map and one to guess is refused too.
- A field already given to one slot of the page goes into no other.
- A sign-in recipe is left as it was. A login submits what it fills and saves
  the binding, and an earlier variant would win by its names alone over one that
  signs in today.
- Every other rule stays: the item must match the page and be the account of the
  login or of the page, an excluded field, a field reserved for SSO and a TOTP
  key are not filled, and Pateat does not press the button of a verification
  page.

**Alternative.** The map itself could sync with the settings, which hold the
names of vault fields in bindings already. It would carry the choice the model
made, also where the names differ. It needs a new synced record, and a recipe
stored before gets its map only when the device that made it connects again. It
stays open as a next step.

**Limits.** A page whose label differs from the field's name, as a slot
`transPwd` of a page without a label, still needs the map or a choice in the
popup. (Since 2026-12-31 not the answer to a secret question:
[a slot whose field is named as the question](#amendment-2026-12-31-a-slot-whose-field-is-named-as-the-question).)
And two devices can differ: one whose map names another field than the
one with the label's name keeps its own.

## Amendment 2026-12-30: a passkey button that only opens the view asking for the identifier

Status: chosen by an agent for
[#2583](https://github.com/risu729/pateat/issues/2583), not confirmed by the
owner; implemented.

**Problem.** On 2026-12-30 at 04:53 and 05:04 UTC, in Lustret on builds 0.9.3
and 0.9.4, a `passkey` login at JRE ID pressed the page's passkey button, and
nothing followed for two minutes, until it ended `challenge`. Read on the public
page in a new browser profile, without an account, the site shows its password
view first there, not the passkey view that the owner's Chrome gets:

```html
<!-- /idcs/contents/login, password view -->
<input name="id"> <input name="password" type="password">
<button disabled>ログインする</button>
<button>パスキーでログインする</button>
<!-- after a press of パスキーでログインする: the same document and path -->
<input name="id" autocomplete="username">
<button disabled>パスキーでログインする</button>
<button>パスワードでログインする</button>
```

The press makes no passkey request. It swaps the view in place, and the button
of the same text there waits for the identifier, as in the
[amendment of 2026-12-11](#amendment-2026-12-11-a-passkey-button-that-waits-for-the-identifier).
Pateat took it for the button it had pressed, still shown, which it never
presses twice.

**Decision.** Such a login types the identifier with the steps of that
amendment, then presses the button there, once more in all
(`typeIdentifierAfterPress`). All of this must hold while the pressed button is
held:

- the page, still the same document, made no passkey request since the press,
  and the person did nothing there;
- the page took the pressed button's element out (`replacedPressed`), so what
  shows now is another button. A button that a site only disables while it asks
  its server for the options is the same element. Since 2027-01-01 a page that
  took out the passwords instead counts too, and the identifier's fields must
  show
  ([amendment](#amendment-2027-01-01-an-identifier-that-its-step-fills-beside-the-password));
- the recipe's button shows at its path and reads `not-clickable`;
- no modal dialog opened, and no frame that may ask for a passkey shows;
- the checks of the 2026-12-11 amendment on the recipe's steps, the account's
  plan and secrets hold.

The attempt event is `IDENTIFIER_FIRST` with `pressed`. The first press stays
spent, and the login's submission budget grows by the second. As the login then
types its identifier first, this happens once. No password is typed. A passkey
request that still comes, before the button is pressed again, stops the login
(`challenge`, watched), so nothing more is pressed or typed while the site
handles the answer; nor does the password follow it later, as in
[ADR 0034's amendment of 2026-12-25](0034-answer-page-passkey-requests.md). One
that Pateat answers while it waits for the button counts as the button's press
instead, and the login goes on. A worker that restarted after the press knows
neither the press nor the page's requests, and leaves the page to the person, as
before.

**Limits.** A site that draws its button anew, disabled, while it waits for its
server, gets the identifier typed, and its button pressed again if it can be
pressed. A view whose button can be pressed at once is held, as before.

## Amendment 2026-12-30: settings that change during a vault read

**Problem.** A browser test failed on December 26 and again on December 30
([PR 2611](https://github.com/risu729/pateat/pull/2611)): the login page opened,
and no login ever started. The settings had been saved within 0.15 seconds of
the page opening. Pateat was reading the item's username just then, to hide it
from the page sent for a recipe. Every value read while the settings change was
refused, whatever the change was, so the page was skipped as `username-unread`
and never tried again. Repeated in Chromium with a save of an unrelated setting
in the first 0.2 seconds, 4 of 20 logins failed. A fill whose value was read at
that moment ended its login as `field-unavailable`. Every vault sync saves the
settings too, so this can happen on any device. The owner had said on 2026-12-26
that an unrelated settings change should not stop a login.

**Decision** (by an agent, within the owner's decision of 2026-12-26, not
confirmed by the owner).

- A field or a username read while the settings changed is dropped, as before,
  and read anew under the new settings. So it is given only when they still
  allow it. Each new read needs another change. In a managed browser
  ([ADR 0093](0093-recludat-managed-vault.md)) all of them share the 15 seconds
  of one read.
- A page that was not sent because a username could not be read is asked, once
  for each document, to offer itself again when the settings or the vault
  changed since its items were matched. It is then matched anew. This covers an
  item or an account that was turned off, and a vault that a sync replaced. It
  holds for every page sent for a recipe of its own. A repair, a confirmation
  page and a request from the popup are not repeated.

A passkey request is left as it was. It holds the settings in which its passkey
was found, and a change of them during the signature still ends it. The judge of
a page after a step reads its usernames anew after a settings change, but not
after the vault was replaced.

## Amendment 2026-12-31: a slot whose field is named as the question

**Problem.** On 2026-12-31 the page of moppy that asks for a secret answer after
the login was filled in the owner's Chrome (build `a0542af`) and not in Lustret
(build `b980aa4`)
([#2558](https://github.com/risu729/pateat/issues/2558)). The recipe's slot is
`秘密のこたえ`, the label of the input, which is much the same on every site.
The item's hidden field is named after the question, as the owner decided on
2026-12-30 for such answers
([ADR 0061](0061-personal-details-during-a-login.md#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)).
The Chrome that generated the recipe holds the map from the one to the other. A
browser in Lustret does not, and the names differ, so the
[rule of 2026-12-30](#amendment-2026-12-30-a-slot-named-as-a-vault-field) did
not help.

**Decision** (by an agent, applying the owner's decision of 2026-12-30 to the
pages after a login; not confirmed by the owner). When a step of a verification
page has no field for its one slot that is not `username`, `password` or `totp`,
Pateat waits for the input and asks the page which of the login item's fields is
the question shown beside it (`findAnswer` in
`apps/extension/src/login/runtime/confirm-answer.ts`).

- The comparison is the one of a login that stops at a secret question: a field
  the person linked to this very question first, then the one field that has the
  whole question as its name. With two such fields, or none, nothing is filled.
  A field linked without a question is compared by its whole name too, so a name
  such as 「秘密の質問」 answers nothing here.
- A saved binding of the recipe or a slot map of this device that names the slot
  keeps its answer, also when its field is gone. A field that has the slot's own
  name also goes first.
- Only a field of the item the page is filled for is taken.
- The value goes to the page as the answer to that question, so it goes only
  into a text or password input not marked for a sign-in value, and the page
  checks the question again just before it is typed. A Hidden field that a
  binding or the map names still goes into a password input whatever the page
  asks.
- The wait is the one of any fill, up to 10 seconds, and happens only where the
  item has a field that could answer. An input that never shows ends the fill as
  `not-ready`.
- Nothing is saved, so the page is asked again next time. A field excluded in
  the settings is not taken, and Pateat still does not press the button.

**Limits.** A page with two or more such slots, or one whose field has another
name than the slot and the question, still needs the map or a choice in the
popup. An answer the site refused here is not remembered, so the next page is
filled with it again.

## Amendment 2026-12-31: a label that belongs to no control

**Problem.** United's code page
([#2336](https://github.com/risu729/pateat/issues/2336)) says where its code
went, and Pateat still took the page as an authenticator app's. The page's
script (read on 2026-12-31) builds this over the six digit inputs, here without
its class names and other parts:

```html
<div role="alert">Enter the verification code sent to … via text.</div>
<div>
  <label><span>Enter the verification code sent to … via text.</span></label>
</div>
<fieldset>
  <label><span>Enter code</span></label>
  <!-- six inputs without a maxlength, named by aria-label -->
</fieldset>
```

The first is a live region, which may echo a typed value. The second is a
`<label>`, and every label was left out of the near texts because the page's
description carries it as its control's label. This one has no `for` and holds
no control, so nothing carried the sentence. The judge answered `unknown`, a
`totp` handler was learned, and each login since ended `missing-fact`. The
amendment "a sentence far from the code's field" changed nothing here, since it
leaves out the same elements.

**Decision** (by an agent). The sentence that the amendment "a sentence far from
the code's field" looks for is read from a `<label>` too, when the label has no
`for`, holds no form control and stands right beside no radio button or
checkbox. All of that amendment's bounds hold: the sentence states that a code
was sent, stands before the field, and counts only where nothing nearer names a
source and the page names no app that a code may come from. A login that starts
at a code page does not read it.

Any other text of such a label stays out, as before. Pages also write the text
of a radio button beside it in one, such as "Send code by SMS" beside "Use my
app", and that would name the wrong source or take the place of a sentence that
names the right one. A label with a `for`, also one that names no element, or
around a control stays out, and so does every live region.

How the site masks the phone number in that sentence is not known. A text that
looks like a key or a recovery code is never read, and `XXXXXX1234` or
`XXXX-1234` looked like one. A number whose digits but the last two to four are
x's, also after a country code, no longer does. It is redacted like any other
number.

As with the earlier amendments, the kept `totp` handler is no longer entered on
such a page. The page is judged again, and a `sent-code` handler is learned
beside it.

**Limits.** Tested with a synthetic page built from the site's script, not yet
on the site.

## Amendment 2027-01-01: an identifier that its step fills beside the password

Status: chosen by an agent for
[#2364](https://github.com/risu729/pateat/issues/2364), not confirmed by the
owner; implemented.

**Problem.** On 2027-01-01 at 11:45 UTC, in the owner's Chrome on build
`34138f43`, Saison Asset Management's sign-in page got its first recipe, and no
field was filled. The site has two views on `/signIn`:

- the password view, described for the recipe: 部店, 口座番号,
  ログインパスワード, 「ログイン」 (disabled until typed) and an enabled
  「パスキーでログイン」;
- the passkey view, seen after the login stood still: 部店, 口座番号, a
  disabled 「パスキーでログイン」 and 「パスワードでログイン」, which goes back.

That is what the
[amendment of 2026-12-30](#amendment-2026-12-30-a-passkey-button-that-only-opens-the-view-asking-for-the-identifier)
describes: the login pressed the first view's button, which only opened the
second. But this recipe fills all three fields in one step, as most recipes of a
form with a password do, and `identifierFirstSteps` counted only steps without a
password. So it counted none, and the login waited with its button held. The
local log could not be read, so the press itself is concluded from the two
views.

**Decision.** When the recipe's first step is a `prepare` fill on the button's
path that fills the `password` or a TOTP code beside the identifier, it counts
too, without those fields, and nothing after it does (`identifierFirstFills`).
The attempt's plan holds the reduced step, so no operation names the password's
field and the vault is not asked for it. What stays in the step must be plain
fields: with a software keyboard or chosen characters among them the step does
not count. Every check of the two earlier amendments stays, among them that a
field whose value is a secret ends it.

The pressed button may also be the very element that the next view shows
disabled, as a script that redraws only what differs leaves it. So the page
counts as having opened another view, too, when it took out every password input
that showed at the press and shows none now (`replacedPressed`). Whether
Saison's page reuses its button was not read. After the press, the identifier is
typed only while all fields of that fill show and can be typed in: a site that
puts a loading text in place of its form, or only disables it, keeps its press
held as before.

Such a recipe's page can sign in without the button, and its button may show
disabled only while the page loads. So before the button is pressed, nothing is
typed on the first look at it, only once its wait ran out with the button still
disabled.

**Limits.** An item whose binding gives one of the step's other fields a secret,
as a hidden branch number, is left as before. The limit of 2026-12-30 now
reaches these recipes too: a site that draws its button anew, disabled, while it
asks its server, with the identifier's fields still there, gets the identifier
typed and its button pressed a second time once it can be. Tested on a synthetic
page with the same two views but only one identifier field, and with a branch
field in the contracts' tests.

**Seen on the site.** In the owner's Chrome on build `7bf2fd61` on 2027-01-01,
opened from `https://app.saison-am.co.jp/`, where the site's own login links
lead, the login signed in with the passkey in 8.1 seconds (12:57 UTC). Three
minutes before, with `/signIn` opened directly, both fields were typed and the
site then said that the login had expired and had to start again from its top
page.

## Amendment 2027-01-02: a passkey button the judge leaves out

Implemented. Tested with synthetic pages only.

After the identifier, UNSW's PageUp sign-in offers Google, LinkedIn, "Login with
emailed one-time code" and, below them, "Login with Passkey"
([issue 2707](https://github.com/risu729/pateat/issues/2707)). On 2027-01-02
(15:21 UTC) the judge answered `challenge` and named the button of the mailed
code only. The checks refused that button, so nothing of the page was learned,
and the login stopped there although its item holds a passkey.

- **The judge is told** to name the button of each way a page offers, and the
  passkey's always. The new instructions have a new prompt version, so pages
  judged before are judged again.
- **The service also looks itself.** With the new instructions the model still
  left the button out in 1 of 12 runs. So when a `challenge` names the button of
  a mailed code, a password or an authenticator app but no `passkeyButton`, the
  page's only button that signs in with a passkey is taken for it
  (`solePasskeyButton`). Its words alone decide here, so its whole text must say
  that and nothing else: "Login with Passkey", 「パスキーでログイン」. "Continue
  without a passkey" and "Try passkey again" are not taken.
- None is taken where several such buttons show, beside any field to fill but a
  search, on a page that says a link was sent, or under a title or heading that
  creates or offers a passkey or says that one failed. There the judge's answer
  alone counts, as before.

An item without a passkey does not enter the handler. On this page it goes on
with another way that the judgement holds, or stops as before. On a later page
of the same path that shows the button again, a login for such an item stops
(`missing-fact`), as it does for any passkey button that the judge names. The
mailed code's button of this page is still refused: its label is in no list and
the page's heading does not name a sign-in.
