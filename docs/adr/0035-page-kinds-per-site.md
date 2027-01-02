# ADR 0035: Page kinds, and how far Pateat goes on each, per site and profile

Status: accepted by the owner on 2026-10-12: the request at 15:54 UTC
("classify, and let profiles hold permissions", "per site"), then 21:11 to 21:30
UTC in the design thread (`sign-in` can be limited to filling, login-time values
belong to `sign-in`, re-verification is not split by kind for now, Pateat never
presses on it (since 2026-12-31 it does where a page
[only confirms the person](#amendment-2026-12-31-a-page-that-only-confirms-the-person)),
logs for evaluation, and the answers to the proposal's seven
questions). The proposal was reviewed against the code by subagents before each
round. Deliveries 1 to 3 are implemented
([delivery 1](#implementation-of-delivery-1),
[delivery 2](#implementation-of-delivery-2),
[delivery 3](#implementation-of-delivery-3)); personal-data autofill in delivery
4 is not. Its card part, decided in the
[amendment of 2026-12-11](#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far),
is built: the judgement of card inputs, the device's descriptions of a payment
page, when the worker sends a page, what it keeps and each tab's state, the
popup's card section with its **Fill**, default cards and the keyboard shortcut.
The
[amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)
lets the document of a frame of the page's site describe the frames it shows, as
the card frame of [#1300](https://github.com/risu729/pateat/issues/1300) inside
a frame of `shop.oracle.com`; it is built. The
[amendment of 2026-12-19](#amendment-2026-12-19-frames-when-the-browser-cannot-confirm-visibility)
has the documents around a card frame read it with Pateat's own checks when the
browser cannot confirm the frame visible, as in the owner's Chrome; it is built.
Their check in a real Chrome on the page of
[#1300](https://github.com/risu729/pateat/issues/1300) is pending. The
[amendment of 2026-12-25](#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)
has the card chosen once for a login fill the expiry date and security code a
card issuer asks for after the login, by itself; it is built, with synthetic
tests only. Where the person chose none,
[a later amendment of that day](#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai)
has the card chosen by its item's name, or by the AI from the names; it is
built, with synthetic tests only.
[A further one](#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from)
adds the last four digits of the bank account the card is paid from, built and
tested the same way.
[The amendment of 2026-12-26](#amendment-2026-12-26-the-kept-card-in-a-tab-where-no-login-ran)
fills the kept card also in a tab where no login ran, when the page tells whose
session it is.
Deliveries 2 and 3 conservatively leave code
inputs and software keyboards to the person (software keyboards until
2026-12-31,
[ADR 0067](0067-software-keyboard-entry.md#read-only-inputs));
[another amendment of 2026-12-25](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)
has Pateat type a mailed or texted code after the login, and
[one of 2026-12-31](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)
an authenticator app's code too. Delivery 3's session
scope and conservative input limits are recorded below. Amends
[ADR 0012](0012-inference-request-log.md) (retention of evaluation rows) and
[ADR 0024](0024-settings-profiles.md) (two more profile parts). Amended on
2026-10-18 by
[ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-rows-for-a-real-page-corpus)
([below](#amendment-2026-10-18-request-log-rows)): the request log's recipe ID
and revision are implemented ahead of delivery 1, and every row is kept one
year; and by
[ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation)
([below](#amendment-2026-10-18-login-results-on-the-service)): the first login
result of each revision reaches the service.

Amended on 2026-11-08 by
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-11-08-the-page-after-any-sign-in)
(owner, 02:58 UTC: no rule split by sign-in method): "the page after a submitted
password form" below also means the page after a submitted `one-time-code` form
or a passkey Pateat answered.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md) (owner,
implemented): `excludedSites` pauses automatic login until the rule is removed.
It still stops observation, generation and filling by Pateat itself, but a popup
pick logs in and the person's own passkey request is answered through the
chooser; no setting keeps a site's pages from the vault any more. Amended on
2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (layouts accepted by the owner
on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests only):
`pageKind` moved from the recipe to each of its layouts, every layout of a
recipe has the same kind, and a layout generated with another kind replaces the
recipe's layouts (the last two not confirmed by the owner). A chooser branch
stays `sign-in`.

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; delivery 3): frames are sent for generation, so a frame is no
longer counted as a page that looks like a verification but is not sent
(`frame`).

Amended on 2026-11-11 by [ADR 0088](0088-popup-manual-login.md) for the explicit
one-time popup login.

Amended on 2026-11-17 by the owner (13:15 UTC,
[below](#amendment-2026-11-17-fill-from-the-popup)): automatic filling of a
verification page stays limited to the tab's own confirmed login, and the popup
gains **Fill**, which fills such a page once with an account the person picks
and presses nothing. Implemented on a branch, synthetic tests only. Amended on
2026-11-17 by the agent
([below](#amendment-2026-11-17-fill-after-a-worker-restart)): the popup's offer
gets a top verification page that a restarted worker does not know to announce
again, with a bounded wait, so **Fill** shows there.

Amended on 2026-11-17 by
[ADR 0067](0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value)
(an agent's choice after [#1676](https://github.com/risu729/pateat/issues/1676),
not confirmed by the owner): a page's description leaves out a read-only field
that shows a value, unless it is marked for a secret or has a software keyboard
beside it. A login form whose only field is such a value is refused
`no-candidates`, so no page kind is generated for it, and a signed-in page whose
only field it is is complete and goes to the judge.

Amended on 2026-11-19 by the owner (01:37 UTC,
[below](#amendment-2026-11-19-forms-that-save-changes-with-the-current-password)):
a signed-in form that saves its changes only with the current password, beside
new and confirmation password fields, is a `confirm` page whose **Fill** fills
the current password alone. Implemented; one real page was filled on 2026-12-31.

Amended on 2026-11-21 by the owner (19:00 UTC,
[below](#amendment-2026-11-21-signed-in-after-the-tabs-own-login)): the
automatic generation of a page in a tab whose own login finished `authenticated`
sends `signedIn` true, whatever the page's header shows; a **Fill** press keeps
E1 and E2. Implemented on a branch, synthetic tests only.

Amended on 2026-11-22 by the owner (15:07 UTC,
[below](#amendment-2026-11-22-a-custom-field-in-a-verifications-password-input)):
a `confirm` or `unclear` plan fills a custom vault field into a password input
only where the input's own text names the field or the input is shaped for a
PIN; elsewhere it fills the account's password when it can.

Amended again on 2026-11-22 by the owner (15:07 UTC,
[below](#amendment-2026-11-22-the-field-fill-uses-chosen-in-the-popup)): the
popup's **Fill** lets the person choose the vault field it puts into the page,
and saves the choice as that account's binding of the page's recipe.

Amended a third time on 2026-11-22 by the owner (15:07 UTC,
[below](#amendment-2026-11-22-a-verification-that-shows-one-accounts-username)):
in a tab without Pateat's login, a verification page that shows the username of
exactly one of its matching accounts is filled with that account automatically,
pressing nothing.

Amended on 2026-12-10 by the owner (05:43 UTC,
[below](#amendment-2026-12-10-a-verification-with-one-matching-account)): such a
page is also filled automatically, pressing nothing, when only one account
matches it at all, unless the page shows an email address or masked number of
another account. Implemented on a branch, synthetic tests only; not yet checked
on Reddit.

Amended on 2026-12-25 by the owner (12:08 UTC,
[below](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)): a
code sent by email or SMS that a page asks for after the login is typed in
automatically and nothing is pressed; on a page that reads as a transfer or an
order it waited for the popup's **Fill the code** until the
[amendment of 2026-12-31](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press).
Implemented; local tests only.
Amended the same day (an agent's choice, not confirmed by the owner,
[below](#amendment-2026-12-25-a-code-page-no-login-came-before)): a code page
that this rule does not take, as no login came before it, may be learned so that
a login starts there.

Amended on 2026-12-30 by
[ADR 0018](0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)
(owner, 06:10 UTC): the fill of a verification page also puts the saved password
into both password inputs of a page that registers an account, pressing nothing.

Amended on 2026-12-30 by the owner (06:04 UTC,
[below](#amendment-2026-12-30-a-passkey-asked-again-after-the-login)): a passkey
that a site asks for again after the login is answered right after a press on
the page, with the item that logged in, but not on a transfer or order page nor
on the page after one. Implemented; one real site was answered on 2026-12-30
(13:20 UTC) with version 0.11.1.

Amended on 2026-12-31 by the owner (04:35 UTC,
[below](#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date)): a page
after the login that asks for nothing but the birth date, to confirm it, is
filled and also submitted, once per login. It is the one page of this kind on
which Pateat presses a button. Implemented; one real site was passed on
2026-12-31 (08:10 UTC) with version 0.13.0.

Amended on 2026-12-31 by the owner (13:16 UTC,
[below](#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey)):
a page after the login that only confirms the person by their passkey gets its
one button pressed, and the passkey it then asks for is answered. Implemented;
it works on the page of the issue since 0.16.2, in Lustret and in the owner's
Chrome (2027-01-01, 13:52 and 14:00 UTC). In an earlier run in Lustret the page
opened before the login had ended, so the login itself pressed the button
([ADR 0036](0036-passkey-after-the-identifier.md#amendment-handlers-after-the-answer-at-the-stop-2027-01-01)).
Before that, in the owner's Chrome, the page opened after the login and was not
pressed, on 2027-01-01 at 09:53 UTC with version 0.15.1 and at 11:48 UTC with
0.16.0: the login's recipe knew the page's button, so the page was taken for a
logout
([ADR 0049](0049-start-at-a-later-step.md#amendment-2027-01-01-a-handler-beside-a-signed-in-marker)).
Nor was it at 12:56 UTC with 0.16.1: its help icon is named "Question Mark",
which was read as another way to confirm the person, by a question.

Amended again on 2026-12-31 by the owner (13:13 UTC,
[below](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)):
on a page after the login every value but a card's is filled without asking,
also where money may move: a mailed or texted code, the code of an authenticator
app and a field whose typing may send the page. Implemented; synthetic tests
only.

Amended on 2027-01-01 (an agent's reading of the owner's decision of 2026-12-31
13:13 UTC,
[below](#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)):
a page that only confirms the person by a password or a secret answer is pressed
also in a tab where Pateat did not log in. Implemented; synthetic tests only.

Amended on 2027-01-02 (an agent's choice, not confirmed by the owner,
[below](#amendment-2027-01-02-the-code-of-an-app-on-a-page-that-resets-a-password)):
a page that resets a password gets the code of the item's authenticator app,
with no login in the tab and nothing pressed. Implemented; synthetic tests only.

Amended again on 2027-01-02 (an agent's choice, not confirmed by the owner,
[below](#amendment-2027-01-02-money-on-the-page-before-one-that-asks-for-the-passkey)):
the button of a page that only confirms the person by their passkey is pressed,
and the passkey answered, also where the page before it names a transfer, an
order or the like, when a link there was followed. Implemented; synthetic tests
only.

Date: 2026-10-12

## Context

Pateat has no rule for prompts a site shows while the person is already signed
in, such as ポイントインカム's secret question before
`/my/my_profile_change.php` opens, GitHub's "Confirm access" before a settings
change, or a bank's transaction password before a transfer. It reacts to some of
them as to a login (recorded in the
[plan](../plan.md#phase-4-issues-and-work-as-needed) on 2026-10-12): it signs a
passkey request that names its credentials, logs in on a form shaped like a
recipe's first step in a tab without a login of the origin, and sends a password
page on a path without a recipe for generation, whose recipe then fills and
submits it at once.

The button on such a page often both confirms and performs the action: pressing
"振込実行" next to the transaction password sends the money. A wrong press
cannot be undone. The owner also wants to use Pateat as plain autofill on some
browsers or sites, with the person pressing every button, and to choose all of
this per site and per settings profile.

## Decision

### Kinds of page

A page that asks for something Pateat could fill has one of three kinds:

| `pageKind`         | Pages                                                                                                                                                                                                                     | Values                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `sign-in`          | A login and the pages that continue it: second factors, account lists, sign-in entries, values asked during the login such as エポスNet's card security code or a birth date, and a sign-in again after a session expired | `auto`: fill and press, as today. `fill`: fill only |
| `confirm`          | A verification asked while signed in, before an action: a secret question, a password asked again, a transaction password                                                                                                 | `fill`: fill only¹. `off`: nothing                  |
| `personal-details` | Personal data in a form other than a login, such as a registration, address or profile form                                                                                                                               | `fill`: fill only. `off`: nothing                   |

¹ Since 2026-12-31 a page that only confirms the person is also pressed, once
per login
([amendment](#amendment-2026-12-31-a-page-that-only-confirms-the-person)), since
2027-01-01 also without a login of Pateat's
([amendment](#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)),
and so is one that has the pictures of a mailed password chosen
([amendment](#amendment-2026-12-31-a-mailed-password-that-is-chosen)).

- Pateat never presses a button on a `confirm` page (owner, 21:21 UTC). The
  [amendment of 2026-12-31](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
  excepts pages that only confirm the person, and replaces the condition below
  with rules on the page's words.
  Splitting `confirm` into actions that cannot be undone (transfers, orders,
  account deletion, a changed email address or password, turning off two-step
  verification) and the rest, and pressing on the rest, is proposed again only
  after the evaluation below shows that the kinds can be told apart (owner,
  21:13 UTC: whether the AI can tell them apart is doubtful).
- Filling `personal-details` is not built; it is the personal-data autofill item
  under [Research](../plan.md#research). Only the kind and its setting are
  decided here; which pages count and what is filled are decided with that
  feature.
- A page that asks for nothing, such as GitHub's "Verify your two-factor
  authentication settings", has no kind here.

### Classifying a page

No site list is kept ([ADR 0033](0033-no-site-specific-features.md)).

- Recipe generation answers the kind in the same model call: the `plan` decision
  gains `pageKind`, `sign-in`, `confirm` or `unclear`, judged from the page's
  structure (a session-expired sign-in form is `sign-in`; "enter your password
  before this action" is `confirm`). The service stores it on the recipe, so a
  later visit decides without a call. `unclear` is handled as `confirm` (owner,
  21:29 UTC).
- The extension adds `signedIn` to the generation request as a hint: true when
  the recipe's learned signed-in marker or the username of a URI-matching item
  shows in the header or navigation, read as
  [ADR 0029](0029-local-sign-in-state.md)'s E1 and E2. The page text and
  username stay on the device; the flag reaches the service, the model and the
  request log. Since
  [2026-11-21](#amendment-2026-11-21-signed-in-after-the-tabs-own-login) it is
  also true for a page generated automatically in a tab that holds its own
  `authenticated` login.
- Entry recipes ([ADR 0031](0031-sign-in-entry-pages.md)) and chooser recipes
  ([ADR 0028](0028-account-chooser-login-pages.md)) are always `sign-in`. A
  continuation ([ADR 0018](0018-recipe-generation-route.md)) keeps the first
  page's kind.
- A page set to `off` is still sent for generation, so its kind is stored once;
  a site whose pages must not be sent at all is excluded (`excludedSites`), as
  today.
- A `confirm` recipe never starts a login, never counts as a logout (ADR 0021 D)
  and is never filled by the fill after a logout.
- When recipes are shared later, a shared recipe's kind is not trusted; the
  receiving side classifies again
  ([ADR 0013](0013-service-held-recipes-and-settings.md)).
- Recipes stored before this change are generated again rather than marked
  `sign-in`, because one may already be a `confirm` page.

Known limits: a secret-question input of `type="text"` does not meet
[ADR 0016](0016-recipe-generation-trigger.md)'s trigger, frames are not sent
(most 3-D Secure pages), a tab with Pateat's own login of the origin sends
nothing unless that login was confirmed (since
[delivery 3](#implementation-of-delivery-3), such a tab sends a page once per
document and path), and a re-verification on the login page's own URL keeps its
`sign-in` recipe.

### Passkey re-verification

Since the
[amendment of 2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login),
such a request is answered right after a press on its page. The rules below say
which requests these are, and still hold for one without a press. A request of
the login itself is no longer answered on a page that may move money, once
something was pressed on a page after the login's last step.

A passkey request that names its credentials, from a tab whose Pateat login of
the origin finished with no logout detected since, is `confirm` (owner, 21:29
UTC). Under `off` it is handed to the browser or Bitwarden. Under `fill` it is
handed on too: an answer completes the verification as a press would, and Pateat
never presses on a `confirm` page (derived from that rule, not asked separately;
both changed since, by the amendments of
[2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login) and
[2026-12-31](#amendment-2026-12-31-a-page-that-only-confirms-the-person)). The
same request after a login made in another tab or before a browser restart
cannot be told apart and is answered as today. A request of the document the
login completed in, within 30 seconds of the completion, is the login's second
factor instead and is answered with its item
([ADR 0029, amended 2026-11-17](0029-local-sign-in-state.md#amendment-a-second-factor-after-an-early-completion-2026-11-17)).

### Fill only (`sign-in` set to `fill`)

Pateat works as autofill: it fills each page of a login and presses nothing. It
builds on the fill after a logout (ADR 0021 D), which fills the first page's
leading fields once, with these differences:

- Every page of the login is filled, including the password page after the
  person pressed "Next". This needs a new way to accept that the page or the
  person moved the login on, since an advance is confirmed today only by
  Pateat's own click. A single-page site that moves on in place is filled once
  per step; a value the person changed is never overwritten.
- No click of any kind: sign-in, next, an account list entry, a sign-in entry, a
  passkey button, a code's submit button, an account switch. When another
  account is shown, the fill stops.
- Fields the recipe marks as advancing or submitting are left empty, as in ADR
  0021 D.
- The account is the saved default or the only URI match. With several, the
  person picks in the popup, and that pick logs in with presses as today (owner,
  21:29 UTC).
- An item is filled on its password route even when it has a passkey; a
  passkey-only item is not filled. A passkey request is answered only when it
  follows a user activation; one issued on load or for conditional mediation
  ([ADR 0034](0034-answer-page-passkey-requests.md)) is handed on, since
  answering it signs in.
- No judge call and no logout detection. Handlers are not learned in this mode,
  since they are learned when a page is judged; learned ones are used.
- A page after the person's press with no recipe is sent for generation as a
  continuation, as under `auto` (owner, 21:29 UTC).

### Settings

The profile parts of the settings document (ADR 0024) gain two entries; the
service stays the source of truth and the extension caches them:

```json
"pagePermissionDefaults": { "sign-in": "auto", "confirm": "fill", "personal-details": "fill" },
"sitePagePermissions": [
  { "hostname": "pointi.jp", "includeSubdomains": false, "permissions": { "confirm": "off" } },
  { "hostname": "smbc.co.jp", "includeSubdomains": true, "permissions": { "sign-in": "fill" } }
]
```

- The defaults are `sign-in` `auto`, `confirm` `fill` and `personal-details`
  `fill` (owner, 21:29 UTC). The settings document omits
  `pagePermissionDefaults` while it holds these defaults; a present object
  always holds all three keys.
- A site row overrides only the kinds it names. Rows match the page's hostname
  like `excludedSites`: one row per hostname, at most 1,000, and when several
  match, the longest hostname wins for each kind. A row for a site does not
  cover its identity provider's pages, such as `accounts.google.com`.
- `excludedSites` stays: it stops observation, generation and filling, while
  `sign-in` `fill` still fills.
- The toolbar popup edits the current site's row (without subdomains, as it adds
  exclusions), and the settings page edits the defaults and all rows.

The decision is taken when a recipe is selected for a new login (before logout
detection and the fill after a logout), on each page of a fill-only login, on
account list pages and their branches, on a popup pick, when a stopped login
asks again, when a continuation is used, when a passkey request is answered or a
passkey route chosen, and, once built, when personal details would be filled.

### Logs and evaluation

Local log entries ([ADR 0019](0019-local-diagnostics-and-logs.md)), with no
values or page text:

- `recipe.generate` adds the answered `pageKind` and the `signedIn` sent.
- `login.start` adds `sign-in-fill` and which setting decided (`site` or
  `default`) to `fillOnly`; each fill-only page ends `login.attempt`
  `fill-only`, with `sign-in-fill` instead of `login.refused` `logged-out`.
- `login.refused` gains `page-off` (origin, recipe ID, kind, `site` or
  `default`), and `not-started` with detail `confirm-unsupported` while filling
  `confirm` pages is not built.
- `passkey.request` names `confirm-off`, `confirm-fill` or `sign-in-fill` when
  it hands a request on.

For the evaluation that decides whether `confirm` can be split (owner, 21:22
UTC):

- The model also answers `irreversible` (`yes`, `no` or `unclear`) for every
  page. It is kept in the service's request log only, never on the recipe, and
  changes nothing.
- The request log gains the recipe ID and revision, so its rows can be joined
  with the local log.
- On `page-off` and `confirm-unsupported` pages, the local log adds the recipe
  ID and revision, the kind, whether an amount (`¥`, `円`, `$` with digits)
  shows inside the form (`amount`, never the amount), E1 and E2, the previous
  path, and whether the person submitted the form themselves (`personSubmitted`,
  from a trusted `submit` event the content script reports to the worker before
  the page leaves; no button text or value). For a `confirm` page sent with
  `signedIn` false, it also records whether the tab's next page shows E1, which
  would suggest a sign-in page.
- Pages that look like re-verification but are not sent (a `type="text"` answer,
  a frame) are counted by reason.
- Rows whose kind is `confirm` or `unclear`, or that were sent with `signedIn`
  true, are kept past ADR 0012's 90 days until they are labelled, for at most
  one year, and the delete-all action still removes them (owner, 21:30 UTC). A
  thread labels them from the logged observation and the owner checks the
  doubtful ones; labelled pages join the real-page corpus under ADR 0012's
  review.

## Delivery

1. Right after phase 1 (owner, 21:29 UTC): `pageKind` and `irreversible` in
   generation, `pageKind` on recipes, `confirm` recipes neither run nor count as
   logouts, passkey re-verification handed on as above, the evaluation logs and
   retention, and regeneration of existing recipes.
2. The settings entries, the popup and settings page, and fill-only `sign-in`.
3. Filling `confirm` pages: run in a tab whose login finished, use that login's
   account (not the site default or a pick), and never take the page as a
   logout.
4. `personal-details`, with the personal-data autofill feature.

## Amendment 2026-10-18: request log rows

By the owner's decision of 2026-10-18 at 06:08 UTC
([ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-rows-for-a-real-page-corpus)),
the request log's recipe ID and revision landed ahead of delivery 1, so rows can
already be joined with the local log by `recipe` and `recipeRevision`. Every row
is now kept one year, which covers this ADR's year for rows of `confirm` or
`unclear` pages and rows sent with `signedIn` true; delivery 1 needs no
retention rule of its own. `pageKind` and `irreversible` get their columns when
they are built.

## Amendment 2026-10-18: login results on the service

By the same decision ("send",
[ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation)),
the outcome, cause and step of each recipe revision's first login reach the
service's `login_outcomes` table. For those codes the corpus joins request log
rows with that table by recipe, branch and revision instead of with the local
log, which keeps them 14 days. The local log fields this ADR adds for `page-off`
and `confirm-unsupported` pages (the kind, `amount`, E1 and E2, the previous
path, `personSubmitted`) still stay on the device.

## Implementation of delivery 1

Implemented on 2026-10-23 (phase exception, as the owner allowed for the open
PRs), with these readings of the text:

- `signedIn` is sent exactly with a recipe's first page that lists no accounts
  (a form or a passkey-only page), the only pages whose kind is stored; the
  service refuses it on any other request. E1 reads the signed-in markers of
  every route recipe of the origin, `confirm` ones and chooser branches
  included; E2 looks for at most eight matching items' usernames.
- The plan answers `pageKind` and `irreversible` in the generation and
  passkey-only instructions; an entry or a list of accounts answers neither. The
  request log keeps them in `page_kind` and `irreversible`, and the hint in
  `signed_in`
  ([migration 0026](../../services/api/migrations/0026_inference_log_page_kinds.sql)).
- A recipe stored without `pageKind` fails the recipe contract, so the service
  reads it as revoked and generates its page again as the next revision; devices
  drop it on sync.
- A page on whose path a `confirm` or `unclear` recipe starts is not sent again,
  not logged in to and only watches, logging `login.refused` `not-started` with
  `confirm-unsupported` and that recipe's ID, revision and kind, also when the
  page announces a start read before its recipe was generated again. The popup
  names it and points to revoking the recipe in the web UI. Such a recipe never
  runs, so never reports use, and is never revoked as unused
  ([ADR 0058](0058-automatic-recipe-removal.md)), like an entry recipe.
- "A Pateat login of the origin finished" is read as the tab's record for the
  origin being `authenticated` and not fill-only. A logout detected since
  forgets that record; a control that logs out clicked on the RP ID's site in
  the tab also counts as one. A conditional request is left to ADR 0034, since
  it belongs to a sign-in field. The request is handed on as `confirm-fill`, the
  default setting for `confirm` pages; since 2026-12-30 only
  [without a press](#amendment-2026-12-30-a-passkey-asked-again-after-the-login).
- The benchmark report counts the kind each plan answered (`pageKinds`); every
  corpus page was a sign-in page until the
  [amendment of 2026-11-19](#amendment-2026-11-19-forms-that-save-changes-with-the-current-password)
  added two `confirm` ones.

The evaluation fields of `confirm-unsupported` pages and the counts of pages not
sent followed the same day, all local, with these readings:

- The content script reports a page's `shown` as soon as the first step of its
  `confirm` or `unclear` recipe shows, which the worker names in its answer,
  instead of after the 10-second step wait; an origin with only such recipes
  otherwise never reported it. Once reported, the page stops watching its DOM
  and follows only its path. A move off the path in place is announced, so the
  worker logs the visit as left and reads the new path as the next page; a
  return to the path in place reports the step and the person's submit again, a
  new visit.
- `amount`: whether the rendered text of the forms that hold that step's
  elements shows `¥`, `円` or `$` (full-width forms too) beside a digit; never a
  control's value. It is absent when those elements are in no form.
- E1 and E2 are read as the `signedIn` hint reads them, as `e1` and `e2`, but up
  to five times a second apart until either shows or the page goes, since a
  header can render after the form; both come from the last reading. Both are
  absent when the page went before its first reading, and `e2` when no vault
  item matches or a username cannot be read.
- The previous path (`previousUrl`, sanitized like `url`) is the tab's previous
  top page of the same origin, or the same document before an in-place path
  change. A page of another origin, or one Pateat did not admit in between (an
  excluded site, no site access), leaves it out; a page where no content script
  runs, such as a browser error page, is not seen. A document restored from the
  back-forward cache after a page not admitted keeps the previous path of its
  first load.
- `personSubmitted` counts a trusted `submit` of a form that holds the step's
  elements, sent once per visit in `login.document.person-submitted`. A page
  script's `requestSubmit()` is trusted too, so it counts. It is logged in a
  follow-up entry, `login.confirm-left`, when the tab's next top page arrives, a
  page Pateat does not admit loads, or the tab closes; a discarded tab that
  loads again is not a leave. The worker keeps the visit in memory only, so a
  worker restart drops that entry.
- "Sent with `signedIn` false" would need the hint the page's generation request
  carried, which the device keeps only in the 14-day log, possibly on another
  device. It is read as the inputs of that hint on this visit: E1 read and
  false, and E2 not true (false, or absent with a locked vault, no match or no
  reading). Then `login.confirm-left` adds `nextE1`: whether the next page shows
  a signed-in marker of the origin's recipes, read up to five times a second
  apart. It is absent when the next page went before its first reading, was not
  admitted, or the tab closed. `confirm` covers `unclear` here.
- Counted pages are those that would otherwise be sent, a vault item matching:
  `text-answer` when a page offered for generation ends its offer window with a
  visible writable `type="text"` input whose name or label pairs a secret word
  (`secret`, `security`, `memorable`, `challenge`) with an answer word
  (`answer`, `question`, `word`, `phrase`), or holds a phrase such as `合言葉`,
  `秘密の質問` or `質問の答え`, or one of their kanji or kana spellings
  (`秘密のこたえ`, as moppy labels its answer,
  [#1376](https://github.com/risu729/pateat/issues/1376)), and no sign-in reason
  holds; short texts beside its button are then not read as a list of accounts,
  and the page is not offered as a site's sign-in entry
  ([ADR 0031](0031-sign-in-entry-pages.md)) even when its URL names the page it
  guards. The case the count exists for, a person who signed in earlier, is
  counted. On the tab's next document after a password submit the page is part
  of that sign-in and logs `nothing-offered` `after-sign-in`. After Pateat's own
  confirmed login of the origin in the tab, the page is sent once per document
  and path ([delivery 3](#implementation-of-delivery-3)), so it is not counted;
  after an unconfirmed or fill-only login it is not offered, so not counted
  either. Until ADR 0086 sent frames (2026-11-07), `frame` counted when a frame
  whose page would be sent now showed a sign-in input or such an answer at one
  of five readings within the step wait. Each logs `recipe.generate` `skipped`
  with that reason at info, and the bug report counts them over 24 hours, like
  passkey delegations.

## Consequences

- A browser or site can use Pateat as autofill only.
- Once delivery 1 lands, pages generated as `confirm` are no longer filled and
  submitted as logins, and passkey re-verification after Pateat's login in the
  tab is no longer answered (until the
  [amendment of 2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login)).
  A re-verification form shaped like a `sign-in`
  recipe's first step is still taken as a login or a logout, as in ADR 0021's
  known gaps.
- Every generated page costs a slightly longer answer; a page set to `off` still
  costs one generation (about $0.007).
- A session-expired sign-in misclassified as `confirm` or `unclear` is only
  filled, and the person presses the button.

## Alternatives

- Split `confirm` now into account changes, payments and others: rejected for
  now, since the AI's accuracy is unknown (owner, 21:13 UTC).
- Press on `confirm` pages for non-irreversible actions, or only right after the
  person's own click: deferred until the evaluation (owner, 21:21 UTC).
- Leave `sign-in` out of the settings and use `excludedSites` to stop logins:
  rejected, since autofill-only use needs filling without pressing (owner, 21:11
  UTC).
- Count login-time card codes and birth dates as `personal-details`: rejected;
  they are part of the login (owner, 21:12 UTC).

## Implementation of delivery 2

Implemented in November 2026 after the owner asked to continue the plan and
roadmap (2026-11-11 UTC: "do the rest too, looking at the plan? roadmap"). The
accepted per-profile and per-site design above is unchanged. These are
implementation choices within it, not additional owner decisions:

- The settings document omits default page permissions and an empty override
  list, following ADR 0024's later default-absence rule. A present defaults
  object still requires all three kinds. Profile copying, switching,
  revision-checked editing, three-way sync and file transfer preserve these
  profile fields. Concurrent defaults merge per kind and site rules per
  hostname, using the service's choice on a conflict.
- The extension settings page and remote-profile editor expose defaults and
  every site rule. The popup edits its canonical hostname only. If that
  hostname's existing row includes subdomains, the popup shows its scope and
  opens Settings instead of silently narrowing that row. Replacing device
  settings with an existing profile warns when page behavior is its only
  nondefault policy.
- Automatic sign-in filling has its own persisted mode, separate from the
  one-time fill after a logout in ADR 0021. It uses the default or sole eligible
  item on its password route; an explicit, still-valid popup account choice
  keeps normal login behavior. A passkey-only item has no password route to
  fill.
- Filling never manufactures a click or submission event. It waits for a new
  document, path or a newly available next field of the recipe before
  continuing. A missing continuation uses ordinary generation with the existing
  limits and page-kind checks. It does not judge the result, learn handlers,
  detect a logout or save an account default or successful binding merely
  because fields were filled.
- The content script records edited field identities from trusted input events
  from document start, without reading or storing typed values. It also fences
  filled steps before mutation. Edited or ambiguous replacement fields and a
  document whose edit history is unavailable are left to the person. Normal
  account, vault, field, destination, tab, frame and document checks still apply
  on every page.
- Every button, effectful fill and software keyboard remains untouched (since
  2026-12-31, a software keyboard's keys are pressed,
  [ADR 0067](0067-software-keyboard-entry.md#amendment-2026-12-31-any-value-in-any-input-whose-page-cancels-every-key)).
  Code
  inputs remain empty even for a learned TOTP handler: the present schema cannot
  prove that entering its final digit will not submit, even when a button is
  also named. Safe ordinary fields from learned handlers can still be filled.
  This is a conservative limit of delivery 2, not a claim that TOTP autofill in
  this mode is complete.
- Conditional passkeys and requests without user activation are delegated in
  this mode, independently of the profile's presence flag. Requests deliberately
  initiated by the person keep the existing selection and verification rules.
  The setting is checked again before answering.
- After review, a passive attempt ends once its last safe field is filled and
  nothing it could still fill can follow, and it waits for the next step's
  readiness at page changes rather than polling. A frame takes `sign-in: fill`
  from its own or its tab's site rule; an unnameable hostname takes the profile
  default. A prefilled password is kept, as Bitwarden's page-load autofill fills
  only empty fields.
- `confirm: off` reports `page-off`; `confirm: fill` remains unsupported for
  filling. The UI says this explicitly. Both left passkey re-verification after
  Pateat's own login to the browser, until the
  [amendment of 2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login).
  Personal-detail choices are stored for delivery 4; they do not enable filling
  arbitrary non-login forms.

Verification here is synthetic. It does not close real-site, installed-Chrome or
provider-account acceptance gates in the roadmap.

The implementation and synthetic verification are split across the
[settings foundation](https://github.com/risu729/pateat/pull/1504),
[login execution](https://github.com/risu729/pateat/pull/1506) and
[extension controls](https://github.com/risu729/pateat/pull/1505).

## Amendment 2026-11-11: explicit one-time login

[ADR 0088](0088-popup-manual-login.md) implements the owner's request for a
popup action that tries a login stopped by automatic conditions.

The explicit **Log in now** action can ask the normal start-page repair path to
evaluate a cached `confirm` or `unclear` recipe again. It does not execute that
recipe as a login, change its kind locally or bypass model-output validation.
Automatic handling of these page kinds is unchanged.

With delivery 2, the action can replace a passive sign-in only at its read-only
wait, with no field, generation or passkey operation in flight, or once it ended
(`fillDone` or an expired watch). As an explicit pick, it starts a separate
normal login for the selected account while the site or profile `fill` setting
stays in place. A cached confirmation set to `off` may be re-evaluated through
the same repair path, but is never executed or relabelled by the click itself.
The handoff and its stale-operation fences are described in ADR 0088's
interaction section.

## Implementation of delivery 3

Implemented in November 2026. Independent synthetic verification and PR review
remain acceptance gates; no installed-Chrome, real-account or paid-model
operation is claimed here. The following are implementation details of the
accepted same-tab, authenticated-account and never-press rules, not new owner
decisions:

- Confirmation filling uses only the exact account of the tab's confirmed
  `authenticated` login for the document's origin. A blocked, unconfirmed,
  watched or fill-only record is insufficient, and so is a sign-in **Fill only**
  login or a passive autofill: neither ever enables verification autofill.
  Defaults, popup picks and another tab's login do not select an account for
  automatic filling; the popup's **Fill** is the person's own one-time choice
  ([amended 2026-11-17](#amendment-2026-11-17-fill-from-the-popup)). The
  original authenticated record remains unchanged.
- Session evidence of that authentication is written after its durable login
  record. It survives a worker restart and is absent after a browser restart or
  extension reload. Restoring a local attempt by tab ID alone does not authorize
  confirmation filling. A failed write of that evidence never fails the login
  itself: the login publishes its result and goes on, and confirmation filling
  refuses until the extension's worker restarts and reads the store again; the
  login whose evidence was not written never enables it. A released record (ADR
  0062) drops its evidence, and a tab Chrome replaces (`tabs.onReplaced`)
  carries it over with the record it moves.
- A separate bounded session ledger claims a document/path/recipe/step before
  vault reads and delivery. Unknown delivery or acknowledgement never replays
  that claim. The document-start recorder also protects edited or replaced
  inputs. Existing nonempty values are left alone.
- `confirm` and `unclear` use `confirm: fill/off`. Only the current path's
  ordinary preparing fill is executable; codes, code-marked controls, software
  keyboards, effectful inputs and clicks remain with the person, except that a
  code sent to the person is typed by the rule of the
  [amendment of 2026-12-25](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login),
  which no recipe takes part in, and that since 2026-12-31 the one button of a
  page that
  [only confirms the person](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
  is pressed once, and
  [an authenticator app's code and effectful inputs](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)
  are filled too. Confirmation filling neither judges, learns handlers, detects
  a logout, starts a login nor saves an account or binding. Passkey
  re-verification was still delegated in both modes; since the
  [amendment of 2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login)
  `fill` answers it right after a press.
- A missing recipe can be generated before the authenticated record's normal
  `logged-in` return, with slots restricted to that account and the usual
  redaction, inference and retry limits. A recognised text-answer page can be
  offered in this authenticated context too. Setting filling to `off` still
  permits classification once; a pause or withheld site access stops observation
  and generation. A durable generation claim permits only one automatic
  classification attempt for that authenticated document and path, including
  failed or unknown requests and worker restart. A returned `confirm` or
  `unclear` recipe can still fill; a `sign-in` result does not replace the
  authenticated record, start another login or start a classification loop. An
  explicit manual login retains its separate scope. A returned recipe re-admits
  the current document rather than executing a stale result directly. Until
  2026-11-18 this classification never ran outside tests: the content script
  announces its sign-in input only after an answer that offers the page
  (`generate`), and the authenticated record's `logged-in` answer did not, so a
  verification page on a path without a recipe in the tab of its confirmed
  login, as WILLER's membership cancellation page
  ([#1714](https://github.com/risu729/pateat/issues/1714)), was never classified
  and never offered **Fill**. That answer now offers the page, once per document
  and path (an agent's fix of the recorded behavior, `offersConfirmGeneration`).
  So such a page is now filled by itself, without a press, when it comes back
  `confirm` or `unclear` and `confirm` is `fill` for it, which is the default:
  the automatic fill of this delivery, with the confirmed login's account,
  pressing nothing but the button of a page that
  [only confirms the person](#amendment-2026-12-31-a-page-that-only-confirms-the-person).
  Where `confirm` is `off`, the page is still classified once and nothing fills
  it, and the popup offers no **Fill** there. No SSO offer acts on the page
  while it waits for its classification (`confirmClassifies`).
- Every delivery rechecks the original authentication, exact document and
  top-page identity, site access, pause/private-window policy, account and field
  eligibility, URI matching, master-password requirements, settings/profile
  scope, recipe mutation fence and the already-open vault snapshot. Unavailable
  authority refuses the fill. A check whose fence fails is made again from the
  start, at most twice, once the running sync ended (2026-12-24, an agent's
  detail): a sync writes the cache and the pairing record even when it brings
  nothing new, and the login's own saved account starts one, so the fill of a
  page opened just then stopped although the recipe was unchanged. A frame also
  needs that account to match its current top page. A single-page site's route
  to a verification is authorized by the document, token and operation, as for a
  login: the browser keeps a document's load URL as its sender URL.
- In-flight confirmation work holds off manual login, account switching and
  vault replacement. Changed policy cancels it. Repeat announcements of the same
  document retain its operation identity; navigation cancels that work. A cancel
  stops only the worker's side: the document asks again before it changes a
  field, and its content script keeps reading the page. These guards do not
  grant permission to press a verification button or perform its guarded action.
- The master password window of a re-prompt item does not hold the tab while it
  is open: the work ends, so the tab's other frames, **Log in now** and an
  account switch go on. Once the vault accepts the password for the same vault
  account while the document, still on the same path, and the authenticated
  login are the tab's, the document announces again and that announcement fills
  with the answer, once, on that path with the same recipe, within the step wait
  (`LOGIN_STEP_WAIT_MS`). Any other announcement of the document drops the
  answer, so a later visit of a verification asks again. A window already open
  for the document and answered for another vault account, as its login's or a
  personal detail's, is followed by one for this account. A window the vault or
  browser could not show stops this fill only; the document's next announcement
  asks again. A window the person closed leaves the page to them: no
  announcement of that document on that path opens it again until the document
  moves to another path, also when the page comes back from the back/forward
  cache while the worker still runs. The worker remembers such closed windows
  for the latest 16 pages a tab left (`DECLINED_KEPT`), dropping the oldest
  first, and forgets them with the tab.
- A passive fill (a sign-in **Fill only** or a confirmation fill) whose form
  gains a refused destination or one that needs the background's word while it
  types stops with `form-changed`, and its inputs the person has not edited get
  back the values they had before it, so no part of a value stays where Enter or
  a click could send it there (ADR 0051).
- A verification page's answer carries the origin's first steps, as the
  authenticated record's `logged-in` answer does, so the page keeps watching for
  a sign-in form in place (ADR 0062) and reports its first step shown.
- Existing value-free evaluation fields remain. `login.refused` with
  `not-started` names `confirm-fill` when checking the page and how the fill
  ended: `confirm-filled` when it changed a field, `confirm-fill-kept` when it
  kept every value it found, `confirm-fill-stopped` when filling cannot
  continue, each once per visit and with the page's fields, logged when the page
  reports its first step shown. From 2026-11-21
  ([#1761](https://github.com/risu729/pateat/issues/1761)), a fill that ends
  before that logs its rows at its end, marked `unshown` and without the page's
  fields, and again with them once the page reports its step.
  `confirm-fill-stopped` names where the fill stopped (`stoppedAt`: `no-step`,
  `account`, `reprompt`, `plan`, `unreachable`, `not-ready`, `card-code` (an
  input the page's card judgement names a security code, from 2026-12-25),
  `claim`, `value`, `changed` or `delivery`, or `error`), and a fill that waits
  for its master password window or found its step claimed logs `confirm-fill`
  with `asked` or `claimed`; both are kept on the device like `accountSource`. A
  page with a `confirm` recipe on a paused site logs `confirm-fill-paused`, once
  per document and path. None claims an action succeeded. The two ends that went
  into the page were logged only from 2026-11-21 (an agent's fix after
  [#1761](https://github.com/risu729/pateat/issues/1761), where the service's
  log could not tell a fill the page then lost from one that never ran).
  `confirm-unsupported` remains for a page without an eligible confirmed
  context, and `page-off` for a disabled verification page. The popup says
  whether the fill changed a field or kept every value it found.

The session store holds at most 100 authentication proofs and 512
generation/fill claims, at most 64 of them for one tab, so one long-lived tab
cannot turn confirmation filling off in the others. A full, corrupt or
unavailable store refuses further confirmation filling. A tab's new top document
drops the claims of the page it left, except those of documents the tab still
shows, as a frame that announced before its page's top document. A page brought
back from the back/forward cache may therefore be filled again, by design: the
content script's own record of the inputs it filled still keeps those inputs and
their values, so only fields still empty and untouched are filled. Closing a tab
removes its entries. No vault value or page text is written to this store.

## Amendment 2026-11-17: Fill from the popup

The owner decided on 2026-11-17 at 13:15 UTC, answering two questions about
verification pages a tab reaches without Pateat's own login in it:

1. Automatic filling stays as it is ("as it is now"): a `confirm` or `unclear`
   page is filled by itself only in a tab whose own Pateat login finished
   `authenticated`, with that login's account, as
   [delivery 3](#implementation-of-delivery-3) describes.
2. The popup gets a button for such pages ("add it"). On a page whose path has
   a `confirm` or `unclear` recipe, the popup shows **Fill** (「入力」) instead
   of **Log in now**. The person picks one of the page's matching accounts, and
   Pateat fills that account's password into the recipe's fillable fields. It
   never presses a button and never asks the model to classify a page that has a
   recipe again.

The details below were proposed with the question and not objected to; they are
the agent's choices, not confirmed by the owner:

- **Fill** is not offered where `confirm` is `off` for the page's site or
  profile, and the worker refuses a press there (`not-a-verification-page`, or
  `page-off` when the setting changes while the press waits).
- As the person's own action, like an account pick or **Log in now**, it works
  on a paused or excluded site and in a private window where automatic login is
  off. Every other check of a confirmation fill still runs: site access, the
  exact document and path, the vault account's URI match, item and field policy,
  master-password re-prompt, form destinations, the recipe-cache fence and the
  session's mutation claims.
- The press fills what the recipe's fields ask for with the picked account, as a
  login's confirmation fill does: its password, or the item's matching field for
  a secret answer.
- A re-prompt item opens the master password window. The press waits for it,
  holding no tab, and fills once the vault accepts the password while the same
  document is still on the same path; closing the window ends the press
  (`closed`). As for a login's window, a closed window leaves the page to the
  person: the tab's own login does not fill that document on that path
  automatically afterwards either.
- A later press, also with another account, may replace a value Pateat itself
  wrote into the input, unless trusted input events show that the person, or
  another extension, edited it since; such an input is kept without its value
  being read. A value already there that Pateat did not write is kept. The
  content script keeps only which inputs it wrote, never a value or anything
  derived from one, so a value a page script sets without an event after
  Pateat's is not seen and may be replaced. A login's own automatic confirmation
  fill still keeps every value, including one a press put in.
- The scope is the selected document: the top page, or a frame whose picked
  account matches the tab's top page as well (the frame rule of
  [ADR 0086](0086-logins-in-frames-like-top-pages.md)). The press ends when that
  page, its URL or its top page changes, after five minutes, on a worker
  restart, or when the tab closes.
- A secret-answer page without a recipe (the `text-answer` page of delivery 1)
  offers **Fill** too, while it could be sent for generation now. A press sends
  that page for ordinary generation once, under the usual sent-page cooldowns
  and spending limits and without `manual: true`, and only the pressed document
  is asked to announce the result. A returned `confirm` or `unclear` recipe then
  fills with the picked account. Any other recipe, or an abstention, ends the
  press (`not-a-verification-page`), and the popup offers no **Fill** on that
  document and path again; the pressed document starts no login, also with a
  returned `sign-in` recipe, while it stays on that path: a press never leads to
  a login that presses buttons. Its announcements there are answered as
  watching, before SSO admission, so no SSO entry is pressed either. The press's
  generation claim, kept in the session store with the other claims, holds the
  document, so the hold outlasts a worker restart; it goes once the document
  moves to another path, and with the tab's page as the other claims do. The
  person's own **Log in now** or popup account pick for that document still logs
  in. Other pages on that path follow the returned recipe as usual. The hold
  answers only after a login of one of the page's frames that the page's move
  ends has ended. A generation that got no answer (failed, unavailable or
  skipped) ends the press with its own reason, leaves no claim and holds
  nothing, so a later press may send the page again.
- The announcement a press asks for is never taken by SSO admission: while the
  press waits for its document, that document skips SSO admission and the press
  is admitted with the tab's record. Announcements without a press keep SSO
  admission as before.
- Known limit: a worker restart while a press's page is being generated keeps
  the press's claim with no answer recorded. That document stays held on that
  path, and a later press there is refused as `not-a-verification-page`, until
  the document moves to another path or the tab shows another page.
- A `confirm` page without a recipe that shows only a password form is not
  offered **Fill**: **Log in now** sends it once through its own generation, and
  once that comes back `confirm`, the popup offers **Fill** on the page.
- Each press fills at most once and creates no login record, default, binding or
  session account (amended on 2026-11-22: a press with a chosen field saves that
  binding,
  [below](#amendment-2026-11-22-the-field-fill-uses-chosen-in-the-popup)); a
  later press fills again. The log rows `confirm-fill` and
  `confirm-fill-stopped` carry `accountSource`, `pick` for a press and `login`
  for a login's automatic fill, never the account or a value. It stays on the
  device: a problem line leaves it out, as it does `permissionSource`
  (`LOCAL_ONLY_FIELDS`).
- While a press waits, the tab's popup offers neither **Log in now** nor another
  **Fill**, and another login, account switch or confirmation fill in the tab
  refuses the press (`login-running`). The popup shows the press's progress and
  closes once it filled.

Amends
[ADR 0088](0088-popup-manual-login.md#amendment-2026-11-17-fill-on-verification-pages)
for the popup's offer.

## Amendment 2026-11-17: Fill after a worker restart

On a real Chrome, the popup on a verification page whose path had a `confirm`
recipe showed **Log in now** with "No sign-in form was found on this page."
about 17 minutes after the page logged `confirm-unsupported`. The worker keeps
the documents it admitted in memory only, and Chrome stops an idle worker. A
restarted worker asks only the tabs of sites with a saved default or a login
record to announce again (`apps/extension/src/login/runtime/index.ts`), and the
popup's offer did not wait for any of them, so it found no document of the tab
and offered nothing.

The agent's fix, not confirmed by the owner (`announceUnknownPage` in
`apps/extension/src/login/runtime/confirm-announce.ts`):

- When the worker knows no top document of the tab, the tab's path, as observed
  with its token segments redacted, has a `confirm` or `unclear` recipe and
  `confirm` is `fill` there, the offer gets the tab's top document to announce
  again before it lists the tab's documents.
- The restarted worker keeps each tab's reconnect while it is in flight. The
  offer first waits for the restarted worker to send its own reconnects, then
  for the one to this tab, or for another offer's, and sends `login.reconnect`
  to the top frame only when none brought the page and no announcement of it is
  being admitted. So one tab gets one reconnect at a time.
- Each wait is bounded: after 1.5 seconds in all (`UNKNOWN_PAGE_ANNOUNCE_MS`,
  then named `CONFIRM_ANNOUNCE_MS`), as on a page whose script a dialog blocks,
  or at once on a page without Pateat's content script, the offer goes on
  without that document and the popup says no sign-in form was found.
  [ADR 0088's amendment of 2026-12-28](0088-popup-manual-login.md#amendment-2026-12-28-a-page-that-has-not-answered-yet)
  replaces what the popup says then.
- The announcement is admitted as the page's own was, and as a restarted
  worker's reconnect of a site with a saved default is; the offer itself fills
  and presses nothing. The popup then offers **Fill** there, also on an excluded
  site or in a private window, as before the restart.
- Only the tab's top page is asked. A verification page in a frame, such as a
  3-D Secure frame, is not, and neither are a secret-answer page without a
  recipe, a sign-in page where `sign-in` is not `auto`, or a verification page
  where `confirm` is `off`. A page where `sign-in` is `auto` is asked since
  [ADR 0085's amendment of 2026-11-18](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page),
  so a sign-in the restart lost starts again. After a restart the popup still
  says no sign-in form was found on them until their page announces again.
  [ADR 0088's amendment of 2026-12-28](0088-popup-manual-login.md#amendment-2026-12-28-a-page-that-has-not-answered-yet)
  asks the top page whatever its kind, permission or pause.

## Amendment 2026-11-19: forms that save changes with the current password

An account details page ([#1709](https://github.com/risu729/pateat/issues/1709))
shows one form with an email, a required **Current Password**, **New Password**
and **Confirm New Password**, names and a phone number, and saves with
**Update My Account**. Generation abstained on it twice in production, while the
response format named every password-change form as no login form, so the popup
never offered **Fill** there. The owner decided on 2026-11-19 at 01:37 UTC
("include it", on a card that read "With Fill, fill only the current-password
field. Leave the new-password fields empty, and press no button."): such a page
is a verification page, and **Fill** fills its current password alone.

Seen on a real page on 2026-12-31 (12:32 UTC, version 0.13.0, the owner's
Chrome): on Yodobashi's password change page, opened in the tab of Pateat's own
login, the automatic fill of
[delivery 3](#implementation-of-delivery-3) put the saved password into the
current password field alone. The new password and its confirmation stayed
empty, and nothing was pressed.

The details below are the agent's choices, not confirmed by the owner:

- The generation instructions say that a form that saves changes to the
  signed-in account, such as its details or a new password, only once the
  current password is entered is `confirm`: the secret maps to the current
  password field alone, never to a new or confirmation password field, and no
  other field is filled. A form that sets a new password without asking for the
  current one, such as a reset from an emailed link, is still no login form and
  abstains. The response format's `no-login-form` now names sign-up forms and
  forms that set a new password without the current one, and its `confirm` names
  the current password a form asks for before it saves changes. The response
  format is shared, so the prompt versions of generation, account-list,
  passkey-only and entry requests all change. No paid benchmark was run for this
  change.
- A local check refuses a `confirm` or `unclear` plan that fills such a form
  anywhere else (`password-change-field`, `verificationPlanRejection` and
  `passwordChangeForm` in `packages/inference/src/password-change.ts`). It reads
  structure and labels only, never a site
  ([ADR 0033](0033-no-site-specific-features.md)). An input's words come from
  its label, then its `id`, `name` or test ID locator, then its placeholder, and
  the first text that tells decides (`fieldReading`): one that names the current
  password and no new value reads as current, one that names a new value, or the
  current password beside words that set a value apart from it ("Must differ
  from your current password", 「現在のパスワードと異なるもの」), reads as new,
  and one that names both tells nothing. So a label outweighs a placeholder that
  mentions the current password. 新 counts only where no other kanji comes
  before it, so 更新パスワード is not new.
- A form counts when it holds two or more password inputs and one of them is
  marked `new-password`, names a new value in any text or reads as new, or when
  it holds three or more and one reads as current. Three password inputs without
  such words, as a login password, a PIN and a second PIN asked before a
  transfer, are no such form. Its current password input is the one marked
  `current-password`, else the one that reads as current, else its first
  password input unless that one is marked `new-password` or reads as new. Each
  set of such a plan may then fill only the `secret` slot, into that input; a
  form with no current password input by these rules, or with two, takes
  nothing, so a reset form is refused even when the model answers it with a
  plan.
- Every other password input of such a form is refused, also one placed before
  the current password, as when a form puts its current password last. Two
  password inputs without a new-password mark or word, as a sign-in password
  beside a transaction password, are not such a form and keep the usual checks.
- Known gap: a form that puts its current password last and labels it only
  "Password", after the new password and its confirmation, has no current
  password input by these rules, so its verification plan is refused and
  **Fill** is not offered there.
- A form that changes the email with the current password, with one password
  input, is not such a form. The check covers it in part: a `confirm` or
  `unclear` plan never puts an identifier into an input that reads as new, such
  as "New email" or 「新しいメールアドレス」. Which other field such a form may
  fill is left to the model.
- A `sign-in` plan from generation is refused (`password-change-form`,
  `signInPlanRejection`) when its form has a password input that reads as
  current beside another that reads as new or is marked `new-password`, as its
  button would save the account's changes. It goes by words, never by marks
  alone, so one page-wide form that holds a sign-in marked `current-password`
  and a registration marked `new-password` still signs in. The ordinary checks
  already refuse an input marked `new-password` in a sign-in plan unless it is
  the form's only password field (ADR 0018).
- The finite-choice decision role abstains as `no-login-form`, leaving the page
  to generation, when a field it maps is in a form `passwordChangeForm` counts,
  whatever its confirmation question answered
  ([ADR 0083](0083-clef-first-for-sign-in-forms.md)): it only answers `sign-in`.
- A `confirm` page that changes something is never pressed, so **Update My
  Account** is not clicked;
  the recipe still names it as its action, as for any verification page.
- The synthetic corpus gains an English and a Japanese account form answered
  `confirm` with the current password alone, and a reset form that abstains. A
  truth may now name its kind, and a plan answering `sign-in` on a `confirm`
  truth scores as a false submit, since it would press the button.

## Amendment 2026-11-21: signed in after the tab's own login

DOCOMO SMTB Net Bank ([#1760](https://github.com/risu729/pateat/issues/1760))
asks for the password again on its first page after the login, in a tab whose
own Pateat login had just finished `authenticated`. Its header shows neither a
learned signed-in marker nor the username, so the request carried `signedIn`
false. With
[ADR 0064's 2026-11-21 amendment](0064-enter-in-a-form-without-a-button.md#amendment-2026-11-21-fields-outside-a-form),
the page's logged observation gave 2 correct `confirm` plans and 3
`insufficient-evidence` abstentions in 5 calls, and 5 of 5 correct plans with
`signedIn` true. The owner decided on 2026-11-21 at 19:00 UTC ("tell it only for
automatic filling", on a card that read "send true only for automatic input
after the tab's own Pateat login"):

- The automatic generation of [delivery 3](#implementation-of-delivery-3), which
  runs only in a tab whose own login finished `authenticated`, sends `signedIn`
  true without reading E1 or E2. That login is the evidence. A page whose
  usernames cannot be read is still skipped as `username-unread`.
- A **Fill** press
  ([amendment 2026-11-17](#amendment-2026-11-17-fill-from-the-popup)), also one
  in a tab that holds its own login, keeps the hint read from E1 and E2. Every
  other request is unchanged.

The details below are the agent's choices, not confirmed by the owner:

- The generation instructions are unchanged: they still describe the hint as a
  signed-in element or the username shown on the page. Two wordings that named
  the new source ("a sign-in just finished in this tab", and "the extension
  finished signing the user in on this tab before this page") turned the same
  page's 5 calls with `signedIn` true from 4 correct and 1
  `insufficient-evidence` abstention (unchanged instructions, rerun) into 0
  correct, all abstentions. The model may read a sign-in that just finished as a
  reason to doubt that the page asks to confirm.
- A true hint sends the page past Clef to Claude
  ([ADR 0083](0083-clef-first-for-sign-in-forms.md)), as for any page the device
  reports signed in. Its request log row is kept until labelled, as for any row
  sent with `signedIn` true, and a `recipe.generate` problem line for it carries
  no path ([ADR 0066](0066-problem-lines-sent-to-the-service.md)), as for any
  page sent signed in.
- A true hint also skips the start path alias
  ([ADR 0060](0060-recipe-layouts.md)), which runs only for a page sent with
  `signedIn` false. A page on this path that shows the origin's start form
  unchanged is no longer answered by the sign-in recipe without a call; it goes
  to Claude, which may store it as `confirm`.
- The evidence lasts while the tab holds that login, until its record for the
  origin is released or the tab closes, not only on the first page after it.
  Risk: when the site's session ended meanwhile, its sign-in form is sent as
  signed in and may be stored as a `confirm` recipe, which never starts a login.
  The model still judges the page's structure, and the hint stays "not proof".
  `login.confirm-left`'s `nextE1` still reads E1 and E2 on the visit, not the
  hint sent.
- The hint's source is not logged apart. A generation row sent with `signedIn`
  true while the same tab holds an `authenticated` login on that origin may have
  come from this path.

## Amendment 2026-11-22: a custom field in a verification's password input

Context: on ANA's 会員専用機能へのログイン page (`https://cam.ana.co.jp`,
`/amcmember/amcprofile/AMCProfileInfo`, Real Chrome, 2026-11-22 14:52 UTC), a
verification whose heading reads
「ANAマイレージクラブのパスワードを入力してください。」 and whose one password
input is labelled 「パスワード：」, the owner pressed **Fill**. The recipe,
generated as `confirm`, filled the item's hidden custom field 「AMCパスワード」,
four characters, and the page came back after the owner's submit. The site signs
in with the item's own password, 14 characters. The model had compared the
field's name with the heading, as its instructions ask; nothing it is sent tells
the two secrets apart, and a secret's length is never sent (ADR 0010). The
recipe of `/amcmember/amcprofile/AMCEmailInfo` made the same choice.

Decision (owner, 2026-11-22 15:07 UTC, "name match + manual choice" on a
decision card):

- On a `confirm` or `unclear` plan for a page that starts its layout, a slot
  that offers a custom vault field fills a `password` input only when the
  field's name shows in one of that input's own texts (its label, `id`, `name`
  or test ID, placeholder or description, compared in NFKC, lower case, with
  letters and digits only) or the input is shaped for a PIN (`inputMode`
  `numeric`, or `maxLength` 6 or less). Headings and the page's other text never
  count. Otherwise that set fills the account's password there, when the request
  offers that slot, the set fills it nowhere else and no other of its password
  inputs takes a custom field so (`namedSecretSlots` in
  `packages/inference/src/password-change.ts`, applied before
  `validateGeneratedPage`). This follows Bitwarden, which fills a custom field
  only into an input its name matches, but loosely: the name only has to show
  inside one of those texts. A continuation page is unchanged; a `sign-in` plan
  was too until the amendment of 2026-11-23 below.
- The PIN shape and the description are the agent's additions after review: a
  bank's four-digit PIN input labelled 「暗証番号」 beside a field named
  「取引暗証番号」 would otherwise get the account password, cut to four
  characters, and count toward the bank's lockout.
- The person can choose which vault field **Fill** uses in the popup, saved for
  the account; that part is delivered separately.

Not chosen: telling the model which field the site's sign-in uses, which would
send binding data to it (ADR 0010) and still leaves the choice to the model;
sending a secret's length, which ADR 0010 refused.

Recipes stored before this change keep their slots. ANA's two `confirm` recipes
are not revoked: the person chooses the password once in the popup, as the next
amendment allows, and that choice outranks the recipe's slots.

## Amendment 2026-11-22: the field Fill uses, chosen in the popup

Decision (owner, 2026-11-22 15:07 UTC, the same "name match + manual choice"
choice):

- When a verification page's recipe fills exactly one slot there, other than
  `username` and `totp`, the popup's **Fill** shows a 「入力する項目」 choice
  for the selected account: the item's password when it holds one, then its
  named Text and Hidden custom fields in the item's order, those the account's
  field policy allows, at most 30. A field the catalog flags as a TOTP key, or
  whose name is an SSO method's, is never offered. An account with fewer than
  two such fields shows no choice (`confirmFieldChoices` in
  `apps/extension/src/login/runtime/confirm-field.ts`).
- The choice shows the field the account's saved binding of that recipe names,
  or 「ページのレシピに任せる」 when it names none that is offered. A press
  sends a field only when the person changed it for the page and account shown;
  a choice made for another page or account is dropped. A saved field no longer
  offered, as one renamed or excluded since, would stop every fill, so a press
  with 「ページのレシピに任せる」 removes that entry instead, and the binding
  once it holds no other.
- A press with a field saves it, before the fill, as the account's binding of
  the page's recipe (cause `account-choice`), replacing only that slot's entry
  of a binding already saved where it stands. The background checks the field
  against the live settings and vault catalog in the settings queue and writes
  what it checked; a field not offered, as one the item no longer holds, refuses
  the press with `field-unavailable` and fills nothing. A choice equal to the
  saved one writes nothing. The fill then reads the saved binding, which
  outranks the recipe's slots, with every check it makes as before.
- The binding is an ordinary saved binding: it syncs with the settings, and
  later presses and a login's automatic fill of the page use it. For a slot of
  the recipe's own name, as ANA's stored recipes have, another account of the
  page with no binding of its own takes the choice as a template before the
  generated slot map, as it takes any sibling binding; a built-in slot never
  does, since a template always names the built-in field there. (Since
  2026-12-30 a slot that neither names takes the custom field of its own name:
  [ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-30-a-slot-named-as-a-vault-field),
  and since 2026-12-31 the one named as the secret question:
  [ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-31-a-slot-whose-field-is-named-as-the-question).)
- The save is the person's choice and stays when the press is refused after it,
  as when the page changed meanwhile; the fill reads the binding as it is when
  it runs.

This amends the 2026-11-17 rule that a press creates no binding: a press without
a chosen field still creates none.

Known limit: a binding is keyed by the recipe's ID, which stays the same when
the page on its start path is generated again as another kind. Should a
verification's path be generated again as a sign-in page, a login reads the same
binding, so a custom field chosen for the verification's `password` slot is
typed into the sign-in form; a sign-in binding may name a custom field there in
its own right (as the service's generated bindings may), so a login cannot tell
the two apart. The login then fails as with any wrong binding, and the person
chooses again in the popup.

Not chosen: a choice kept only on the device, which would ask again on every
device and after every reinstall; revoking ANA's recipes, which puts a step on
the owner's list and leaves the model to choose again.

## Amendment 2026-11-22: a verification that shows one account's username

Context: the owner asked whether Pateat should fill a verification page while
the site is signed in also when Pateat did not log in to it in that tab
(2026-11-22, on ANA's pages). Until now only the tab's own `authenticated` login
lent its account (delivery 3), and every other tab had only the popup's
**Fill**.

Decision (owner, 2026-11-22 15:07 UTC, "when the username decides it" on a
decision card):

- In a tab without a login record for the page's origin, a top page on whose
  path a `confirm` or `unclear` recipe starts with a fill, which Pateat may fill
  there (page setting `fill`), on a site not paused, is filled automatically
  when it shows the username of exactly one of its matching accounts
  (`admitConfirmShown` in `apps/extension/src/login/runtime/confirm-admit.ts`,
  `shownConfirmAccount` in `confirm-shown.ts`).
- Which account the page shows is read as ADR 0029's E2 reads it: each matching
  item's username is read from the vault, compared with the page's header and
  navigation in its content script, and dropped. Only items matching the page's
  own URL count, every one of them is compared, and an item without a username
  or whose username the policy excludes never shows. Nothing fills when no
  account or more than one matches (as two items with the same username), when
  the one that matches asks for the master password on the site, when a vault is
  unavailable or an item's URIs could not all be checked, when a username cannot
  be read or the page does not answer, or when more than `MAX_HINT_USERNAMES`
  (8) accounts would be read.
- An account number shown masked counts too (owner, 2026-11-22 17:16 UTC, "fill
  if the visible digits decide it" on a decision card, for ANA's 「お客様番号：
  ******0287」 inside its re-authentication form, 2026-11-22): for an all-digit
  username of 8 digits or more, a run of digits and mask characters (`*`, `●`,
  `•`) in a form, dialog, header or navigation, as long as the number and ending
  in at least 4 digits, each shown digit equal to the number's digit at its
  position, and not touching a Latin letter, a digit, `_@-/` or a `.` followed
  by a letter or digit (`showsMaskedNumber` in
  `apps/extension/src/page/sign-in-state.ts`). Another masked run there that
  does not fit the number, as on a page listing several members' numbers,
  refuses it. As every matching account is compared, two accounts whose numbers
  share the shown digits leave the page to the person. ADR 0029's E2 itself
  still reads only the header and navigation.
- The account is read once per document, path and recipe, in the background
  after the page first announces there, so the page's own answer is not delayed;
  a later announcement of the same document on the same path, as its report of
  the step shown, does not stop it. Once one account is found, the document is
  asked to announce again, and that announcement starts the fill. An account
  found while the tab is held (a paused site, a login, a press being checked) is
  dropped instead and read again at the page's next free announcement, as the
  vault may have changed meanwhile; a press refused meanwhile has the document
  announce again. The background keeps what it found for the latest 256 such
  pages. A page whose header shows the account only after that read is left to
  the popup's **Fill**.
- The fill is the delivery-3 confirmation fill with that account: one `prepare`
  fill of the recipe's step, keeping any value already in the page and pressing
  nothing. Its attempt ID is `confirm:shown`, and the content script writes it
  only while the page still shows that account's username, just before it
  writes; otherwise it answers `wrong-account` and fills nothing. It never asks
  for the master password (it stops at `reprompt` instead). It stops when a
  login, SSO flow or login record of the origin appears in the tab, and gives
  way to the person's own **Fill**, **Log in now** or account switch, which
  cancel it once accepted rather than being refused; none starts while such a
  press is checked, and a refused press leaves it at work. Its log rows carry
  `accountSource` `shown`, never the account.
- A page where this fill ended is not filled again while the document stays on
  that path, and its later announcements keep its `confirm-filled` status and
  rows; the popup's **Fill** still works there.

Not chosen: filling every verification of a signed-in site with the site
default, which could put one account's secret into a page signed in as another;
and filling only after the person's **Fill**, which is how it was.

## Amendment 2026-12-10: a verification with one matching account

Context: a verification asks for the password on a page where the person is
already signed in, as the Phone Number dialog of Reddit's `/settings/account`.
In a tab without Pateat's login, the rule of 2026-11-22 above filled it only
when the page showed the username of exactly one matching account; otherwise the
page logged `confirm-unsupported` and waited for the popup's **Fill**, also when
only one account matched it.

Decision (owner, 2026-12-10 05:43 UTC, "fill automatically if there is one" on a
decision card: with the conditions below, fill only, automatically, even when
the page shows no name, never press):

- Everything the rule of 2026-11-22 requires still holds: a top document only,
  on whose path a `confirm` or `unclear` recipe starts with a safe `prepare`
  fill, which Pateat may fill there (page setting `fill`), on a site not paused,
  in a tab without a login record of the page's origin, and with no login,
  **Fill**, **Log in now** or account switch running or being checked in the
  tab.
- The lookup's scope is complete (no vault unavailable, no item whose URIs could
  not all be checked) and holds exactly one item, counted as that rule counts
  the page's matching items against the tab's current URL (URI matching with
  equivalent domains), and no item that matches only a frame. An SSO-only item
  counts as an item, and an item without a username is the one account too
  (`shownConfirmAccount` in
  `apps/extension/src/login/runtime/confirm-shown.ts`). A top document's scope
  never holds frame-only items today (only a frame's or a selected account's
  does), so that check only guards against a later change.
- Any other item that matches the page, or whose URIs could not all be checked,
  prevents the fill even when this device may not use it: one excluded, outside
  the selected folders, collections or items, waiting for its custom fields to
  be reviewed, with every field excluded, or quarantined (`leftOutItems` of
  `findLiveSiteCandidates` in `apps/extension/src/vault/site-candidates.ts`). A
  vault connection turned off for Pateat on this device is not searched, as for
  every other lookup.
- The item does not ask for the master password on the site.
- Precedence: the tab's own login, then the account whose username the page
  shows (`shown`, as before), then the page's only matching account (`only`).
  With several matching accounts the rule of 2026-11-22 applies unchanged.
- The lookup reads the settings revision and each vault connection's snapshot ID
  and state before and after matching, finds no account when they differ, and
  the fill stops once they differ from what it read, so an item that a sync
  added meanwhile is noticed (`confirmScopeKey` in `confirm-state.ts`, checked
  by every `confirmAccount` in `confirm-scope.ts`). It logs `stoppedAt`
  `account` when the change is found before the fill reads its step, and `plan`
  or `changed` once it is filling the step.
- The fill's attempt ID is `confirm:only`. Its content script answers
  `wrong-account` and fills nothing when the page's form, as every fill compares
  it, or its outermost header and navigation landmarks (headers first, each up
  to 1,000 characters and 4,000 in all, so a long menu does not hide the header)
  and first eight headings, read behind an open modal dialog as E2 reads them,
  show an email address or a masked identifier of the username's kind and none
  of them fits the item's username (`onlyAccountOther` in
  `apps/extension/src/login/sign-in-fill-page.ts`, `pageShowsOther` in
  `apps/extension/src/page/accounts.ts`); mail links, addresses, footers,
  outputs, editable text and live regions there are not read.
- A fill for the account the page shows and one for its only matching account
  share one claim per document, path and step, so neither fills a page the other
  filled, also after a worker restart.
- Everything else is the shown fill's: once per document and path, values
  already in the page are kept, nothing is pressed, it gives way to the person's
  own **Fill**, **Log in now** or account switch, and its log rows carry
  `accountSource` `only`, never the account.

Known limits: a page signed in to an account the vault does not hold is filled
with the one account it does hold, and a page that names the account only as a
plain handle, as Reddit's `u/name`, or with a username of another kind than the
item's (an address for an item whose username is a handle) cannot be told apart;
the site then rejects the password, and nothing is pressed. An item without a
username is never compared. An item in a vault connection turned off for Pateat
on this device is never matched, so it does not stop the fill of the one account
in the vaults Pateat uses. This is narrower than the site default rejected
above: it needs exactly one matching item in a complete scope, never a default
the person saved for several, and refuses a page that names another account.

Not chosen: keeping the page for the popup's **Fill** only, which is how it was.

## Amendment 2026-12-25: a verification on a site signed in to through an IdP

Context: JRE POINT asks for a second password (「第2パスワード」) on
`/certificate/passwd2nd/`
([#2262](https://github.com/risu729/pateat/issues/2262)). The site's only item
signs in through JRE ID (a URL-form `SSO` field, no password) and holds the
second password as a hidden custom field. The rule of 2026-12-10 above counts an
SSO-only item as the one account, but the page never reached it: the SSO offer
of [ADR 0085](0085-one-item-for-native-and-sso-login.md) is made first, found no
entry for the IdP there and waited for the person
(`entry-required:identifier:password-field`, 2026-12-25 01:04 UTC), so the page
was neither classified nor filled.

Decision (agent, 2026-12-25, a fix so that the owner's rule of 2026-12-10 is
reached):

- An automatic SSO offer whose IdP is decided and that finds no entry for it
  does not wait on a page that may be a verification (`verificationClassifies`
  in `apps/extension/src/login/runtime/confirm-admit.ts`). The page goes on as
  one without an offer: to its classification, or to the fill of 2026-12-10.
- Such a page asks for one password and nothing else, which is no code's input;
  the item holds a filled text or hidden custom field that Pateat may use and
  that is neither an SSO method nor a TOTP key; and the path either has a
  `confirm` or `unclear` recipe or may be sent for generation now.
- The waiting offer also kept a login from starting on the page. So the rule
  leaves out every page where one could: a path where a login's recipe has a
  first step, a later step or a handler (as a `totp` handler, which would type a
  code and submit it), and a page that announced such a step. It also leaves out
  a tab with a login record of the origin that has no proof of a confirmed
  sign-in, since such a page is neither classified nor filled.
- Where the page shows an entry for the IdP, the entry is pressed as before.
  Where several entries qualify, or the one found cannot be pressed, the offer
  waits as before.
- A document tells its password input once on a path, which is what sends the
  page. After that its offer waits as before, also across a worker restart
  (`SSO_CLASSIFIED_KEY`), unless a verification's recipe is there. Where none
  comes of the classification, as when the page is classified as `sign-in`, is
  abstained on or the service does not answer, the page is asked to announce
  again, so the person can still choose an entry there. A page that told its
  input while no item could be read, as with a locked vault, is neither
  classified nor offered an entry until it is loaded again, as any page is not
  classified then.
- A page of the path that announces while another is being classified gets the
  waiting offer as before. A recipe that comes of it has every such page
  announce again, which ends that offer. **Log in now** is unchanged.

Not chosen: leaving out the offer on every page with a password input, because a
sign-in page whose entry does not name the IdP needs the person's choice once.

### After the first check on the site (2026-12-25)

The first check in the owner's Chrome (03:22 UTC, `1209419`) sent the page, and
nothing was filled. The model called it `sign-in`: the prompt gives that name to
a page that continues a login, and nothing in the request says that the login
took place at the IdP. The stored recipe filled the second password and pressed
the button. In a test with such an item it started no login, since the item has
no sign-in of its own there, so the page would have stayed empty for good.

Decision (agent, 2026-12-25, for the same rule of the owner):

- A page sent under the rule above carries `signsInElsewhere` when no item that
  matches the site has a password. The service then stores a plan that fills
  nothing but custom fields as `confirm`, whatever kind the model answered:
  Pateat fills it and never presses. A plan that also fills the username keeps
  the model's kind. The model is not told of the flag, and the request log keeps
  its own answer beside the flag.
- Pateat's own SSO flow can come back straight to such a page. A page with a
  password input proves no sign-in, so the flow ends `sso-return-unconfirmed` as
  before ([ADR 0026](0026-sign-in-through-identity-providers.md)). If the flow's
  item has no password and no passkey for the site, and the page asks for one
  secret alone as above (`ssoAsksAgain` in `runtime/sso/asks-again.ts`), the
  page then goes on as one of a tab without a login: the flow's own `cancelled`
  record of the site is released, no SSO offer is made, and the page is
  classified or filled. Unlike above, this holds where the page also shows an
  entry for the IdP: the flow has just used it, and it is not pressed again.
- The holds after such a flow stay. The tab's other pages of the site and the
  IdP wait for the person for ten minutes. Other tabs do not log in to the site
  for five minutes, as with the record
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)); the flow's journal
  entry now holds them. A later page in the tab that asks for such a secret is
  admitted the same way.

Not chosen:

- Telling the model that the item signs in elsewhere, because its answer would
  still decide whether a button is pressed.
- The same rule for every item without a password, because a site may ask for a
  PIN alone to sign in, and Pateat would then stop submitting it.
- Counting the return page as signed in, because an IdP's refusal can also lead
  to a page with a password input.

Known limits: a recipe stored as `sign-in` before this change keeps its path
from being sent again, and has to be revoked once. Where the site also matches
an item with a password, the flag is not sent, and the model's kind decides.

## Amendment 2026-11-23: a custom field in a sign-in's password input

Context: after the owner revoked ANA's `confirm` recipe of
`/amcmember/amcprofile/AMCProfileInfo` (2026-11-23 01:43 UTC), the page was
generated again in a tab without Pateat's login, as a `sign-in` (`gen-33fc01f1…`
revision 3), since the page shows no signed-in marker there. Its plan again
filled the hidden custom field 「AMCパスワード」, four characters, into the
input labelled 「パスワード：」, and the login submitted it at 01:46 UTC: the
site rejected it (`credential-rejected`), one failed password attempt on the
owner's account. The rule of 2026-11-22 above covered only `confirm` and
`unclear` plans, and a sign-in form is answered by Clef first
([ADR 0083](0083-clef-first-for-sign-in-forms.md)), whose plan no such rule
checked.

Decision (agent, 2026-11-23, following the owner's "name match + manual choice"
of 2026-11-22 and Bitwarden, which fills a custom field only into an input its
name matches):

- A `sign-in` plan, generated or Clef's, follows the rule above for an input
  that reads as the account's plain password: marked `current-password`, or one
  of its own texts names a password (`password`, `passwort`, `mot de passe`,
  `contraseña`, `senha`, `パスワード`, `비밀번호`, `密码`). There a custom field
  goes in only where the input's own texts name it or the input is shaped for a
  PIN, and the account's password otherwise (`namedSecretSlots` in
  `packages/inference/src/password-change.ts`, called by generation and by
  `createFieldMappingDecider` in `decision.ts`). Any other input keeps the
  model's field, so a 「暗証番号」 input that a bank checks only by script never
  gets the account password counted toward its lockout. So does an input whose
  label, placeholder, `name`, `id` or test ID names another secret, as
  「取引パスワード」, 「第2パスワード」 or "Transaction password", even when it
  is marked `current-password`; a hint under the input that warns about another
  secret, as 「キャッシュカードの暗証番号とは異なります」, does not count. A
  `confirm` or `unclear` plan keeps the rule above unchanged.
- A continuation page keeps the slots its first page left to it, unless no
  earlier page of its route fills the account's password (`passwordFilled` in
  the request, from the base recipe's fill steps; a chooser branch's first page
  has none; a request without it, as a replayed log row, counts as none): then
  it follows the same rule, as an identifier page followed by a password page
  would otherwise submit an unnamed custom field.
- When the rule turns one of a page's sets into the slots of another set, or a
  subset or superset of them, that set is dropped and the others are kept, so
  two forms of one page no longer refuse the whole plan as `duplicate-variant`.
- A person's saved binding still outranks the recipe's slots.

Recipes stored before this change keep their slots; ANA's `sign-in` revision 3
is revoked once this is deployed.

## Amendment 2026-12-11: card details on payment forms (decisions so far)

[#1300](https://github.com/risu729/pateat/issues/1300) reports that Oracle
Cloud's "Add payment method" form, reached after the login, gets nothing. Its
card inputs are in a frame of `shop.oracle.com` inside `cloud.oracle.com`.
Filling a card item there is the card part of delivery 4 (`personal-details`).
All the proposal's questions were answered on 2026-12-11. The judgement of card
inputs ([below](#implementation-of-the-card-judgement)), the device's
descriptions of a payment page and its local hint
([below](#implementation-of-the-page-descriptions)), and when the worker sends a
page, the judgements it keeps and each tab's state
([below](#implementation-of-the-triggers-and-the-kept-judgements)), and the
popup's card section and its **Fill**
([below](#implementation-of-the-popups-fill)), default cards
([below](#implementation-of-the-default-cards)) and the keyboard shortcut
([below](#implementation-of-the-keyboard-shortcut)) are built.

Decisions (owner, 2026-12-11, on decision cards after a subagent-reviewed
proposal; the keyboard shortcut below widens the first one):

- When (02:57 UTC, "only when Fill is pressed"): a card is filled only when the
  person picks a card item in the popup and presses **Fill**, as the official
  Bitwarden extension and Chrome do. Opening a page never fills a card, even
  when one card would be the only candidate, and Pateat never presses the form's
  submit button. Rejected: filling on page load when one card is decided, as
  `confirm` pages are; filling on page load on sites where the card was filled
  before; a suggestion under the focused input (the official inline menu). A
  card item has no URIs, so automatic filling would give the number to any page
  that looks like a payment form. One exception since 2026-12-25: a
  [card verification form](#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)
  gets its expiry date and security code, never the number, from the one card
  the person chose for the login.
- Which inputs (02:57 UTC, "judge with AI every time"): a payment page's card
  inputs are judged by the AI, as a login page's are, rather than by local rules
  alone or by rules with an AI fallback the person asks for. The local rules of
  the proposal (`autocomplete` `cc-*` tokens, English and Japanese words, an
  input group with a number and an expiry or code) check the inputs the AI
  names. Values never leave the device; the AI sees the page description only.
- Frames of another site (02:58 UTC, "judge the safety too, with the AI
  judgement" and "no, I mean the iframe"): whether a card number and code may go
  into a frame of another site than the tab's page is judged by the AI too,
  replacing the proposed rule that needed the person to click an input in the
  frame or to approve the pair of sites once. The top page's judgement names,
  for each frame that holds card inputs, a `role` of `same-site`,
  `payment-provider` (the page's payment service, such as `js.stripe.com`),
  `unrelated` (an advertisement, embedded article or chat) or `unclear`. Only
  `same-site` and `payment-provider` frames are filled. A nested frame is judged
  by its outermost frame of another site, so a real payment frame inside an
  advertisement frame is not filled. The device's own checks (https, the input
  shown and not covered, form destinations, the same document as when offered)
  still apply whatever the role.
- What that judgement reads (04:42 UTC, "judge from the top page only"; replaced
  on 2026-12-18 by "the top page or the nearest document of the page's site
  around the frame",
  [below](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)):
  only the top page's description and the frame's current origin: the frame
  element's title, ID, name, size and position, and the headings and text around
  it. The frame's own text is never part of it, because an advertisement can
  write "this is the official payment form" in its frame, while the frame
  element and the page around it cannot be changed from another origin. The
  frame's text is read only by the separate judgement of its inputs, as
  [ADR 0086](0086-logins-in-frames-like-top-pages.md) describes each frame's
  page today. Rejected: showing the frame's text in the same judgement, and
  letting it only refuse.

Out of scope of the frame rule: a top page that draws a card form itself, or a
script or `about:blank` frame of the top's origin that does, can collect the
number without any frame; the popup shows the top site prominently for that
reason.

- Which pages are sent (04:51 UTC, "both"): a page is sent for the card
  judgement when it opens and shows a local hint (an input marked `cc-*`, or
  card words such as カード番号, 有効期限, セキュリティコード, card number or
  CVC in an input's texts, read in the frame that holds it; no list of
  payment-provider hosts), and otherwise when the popup opens on a page not
  judged yet that shows inputs. Rejected: hints only, which misses Japanese
  shops whose inputs show only 「0000 0000 0000 0000」, and the popup only. A
  page is sent only with at least one card item the synced vault policy allows,
  on an allowed site that is not excluded or paused, over https. Hints are read
  at page changes, not after a fixed wait (ADR 0082). The worker makes the call
  and keeps its result, so closing the popup loses nothing. A judgement is kept
  per origin and path; a frame or input group it does not cover counts as not
  judged, and a frame added later never inherits a role. Pages not tied to a
  login, such as a guest checkout, are sent too, which widens
  [ADR 0016](0016-recipe-generation-trigger.md)'s pages observed.
- An `unclear` frame (04:51 UTC, "do not fill, and judge again"): Pateat fills
  nothing there, not even the expiry or name, and the popup says why. `unclear`
  is not kept, so the page is judged again when it changes. Rejected: the person
  approving the pair of sites once, which would bring back the rule the AI
  judgement replaced and lets a frame aim for `unclear`, and confirming each
  time.
- Which card comes first (04:55 UTC, "order by last use"): as in the
  official extension, the popup lists cards by their last successful fill on
  this device, then by name. The last use is device data, like the official
  `lastUsedDate`, not a synced setting. Rejected then: recording the last card
  per site, on the device or synced (which would leave the shops where the
  person paid on the service), and no ordering.
- A keyboard shortcut (04:56 UTC, "fill it directly if there is one card"): a
  command like the official `autofill_card`, with no default key. When a card is
  chosen by the order below, it fills that card without the popup, with every
  check the popup's Fill makes, and then shows the card's name and where the
  number went (for example "Visa, card number, CVN → shop.oracle.com");
  otherwise it opens the popup. This widens the first decision: a card is filled
  when the person presses the popup's Fill or this shortcut. A second press
  while the first fill's values are still in the page opens the popup instead of
  moving to the next card, which would give the page several card numbers.
  Rejected: a shortcut that only opens the popup with Fill focused, and no
  shortcut.
- Default cards (owner's suggestion at 04:56 UTC, chosen at 05:43 UTC, "default
  → last 4 digits → last used"): the person may set a default card for a site
  (the top page's registrable domain, such as `oracle.com`, never a frame's
  site, so `js.stripe.com` does not carry one card to every shop) and a default
  for all sites, from the popup or the settings page. Only a default the person
  sets is stored, as a synced setting holding the vault connection and item ID,
  never the card's name; an entry whose item is gone or no longer allowed is
  ignored. The shortcut fills, and the popup preselects, the first of: the only
  allowed card; the site's default; the one card the page's last four digits and
  brand decide; the default for all sites; and, for the shortcut only, the card
  last used on this device (the popup only lists it first). When the site's
  default and the card the last digits decide differ, the shortcut opens the
  popup, since a page that replaces a card shows the old card's digits.
  Rejected: the last-used card only, as the official extension does, and
  defaults only.
- Where the shortcut shows what it did (2026-12-11 15:45 UTC, on a decision
  card): the toolbar icon's badge and its tooltip (the action's title) for the
  tab. After a fill the badge marks it and the tooltip names the card and where
  each detail went, such as "Pateat filled Visa: Card number, Security code →
  shop.example"; a press that filled nothing, or whose popup could not open,
  says so there too. Rejected: a Chrome notification, which needs the
  `notifications` permission (the official extension declares it for its
  notices), and opening the popup after the fill to show the result, which would
  undo "without the popup". Pateat asks for no new permission for the shortcut.

All the card questions of the proposal are answered; building it is the next
step.

### Implementation of the card judgement

The first part is the judgement of a payment page's card inputs, on the service
and the devices; the
[third part](#implementation-of-the-triggers-and-the-kept-judgements) calls it.
Its new role, `card-form` (`packages/inference/src/card-form.ts`), is reached at
`POST /v1/card-forms` (`packages/generation/src/card-form.ts`,
`services/api/src/routes/card-forms.ts`; request and answer shapes in
[the service's README](../../services/api/README.md#card-judgement)), on the
three paths of [ADR 0040](0040-running-without-the-service.md): the service with
the owner's credential, a paired device's own key through the service, and an
unpaired device's own key (`apps/extension/src/service/device-generation.ts`).
It reads and writes no recipe (`GenerationCall` is a union keyed on its role:
generation and the sign-in judge name a recipe, `card-form` none), so its
request log rows have no recipe columns. The extension has only the typed call
(`apps/extension/src/service/card-form.ts`), which keeps a judged answer only
when its inputs and frames are the request's own, each once, frames only for a
top page, and a frame named `same-site` only when it is of the page's site
(`cardFormResultFits`, with `cardFrameRoleFits`); any other answer is `failed`
`unexpected-response`.

- One request describes one document: the tab's top page or one frame's own
  page. Only the top page's lists frames, each as the top page shows the frame
  element (current origin, title, ID, name, box, and the headings and text
  around it; for a frame nested in a frame of the page's site, as that frame's
  document shows it, with `parent`, since the
  [amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)),
  never the frame's own text. A top page that lists frames may have no inputs of
  its own, as a page whose card inputs are all in frames (the contract's
  `pageObservationSchema` is the login page's description without its rule that
  a page shows inputs or accounts); a request with neither inputs nor frames is
  refused. The answer names card inputs in the judge's `details` shape
  (`card-number`, its digit groups as parts; `card-expiry` with a format, or
  `month` and `year` parts; `card-code`; and two new details, `card-name` and
  `card-brand`) and, for the top page, each frame's `role`. The model may
  abstain. The answer's contract ties a format to the field and part: only
  `card-expiry` has one, a whole date's `mmyy`, `mm/yy`, `mmyyyy` or `mm/yyyy`,
  a month part's `mm` or `m`, a year part's `yy` or `yyyy`; a card number's
  digit groups have none. A year in a select keeps the format the model named
  (`yyyy` when it named none): the device matches the select's options by the
  year's four digits or two whatever the format says
  ([ADR 0061](0061-personal-details-during-a-login.md)), so a `yy` answer is
  right too and is not rewritten.
- No text of the description may hold a number: the contract refuses any
  `\p{Number}` in the title, headings, labels, placeholders, descriptions and
  the frames' texts, and in the value of a locator that names an element by its
  text (`text`, `label`, `accessible-name`, `password-form-text`), as "Pay
  ¥3,000" or "Card ending 4242"; an attribute locator's value is no text. So the
  device must hide numbers as it does on a signed-in page (`withoutNumbers`).
  The request carries no `headerText`, `nearCode`, `nearButtons` or accounts,
  and no input carries a login page's own description: a split identifier's part
  ([ADR 0089](0089-identifiers-split-over-several-inputs.md)), a secret's chosen
  characters ([ADR 0091](0091-chosen-characters-of-a-secret.md)), a software
  keypad ([ADR 0067](0067-software-keyboard-entry.md)) or a click layer
  ([ADR 0090](0090-click-layers-named-by-overlaid-text.md)).
- Observations carry the card autofill field names (`cc-name`, `cc-given-name`,
  `cc-additional-name`, `cc-family-name`, `cc-number`, `cc-exp`, `cc-exp-month`,
  `cc-exp-year`, `cc-csc`, `cc-type`) besides the sign-in and personal-data
  ones, so the local rules check the inputs the AI names (the owner's decision
  above).
- The role's local checks refuse the whole answer when a candidate or frame is
  unknown or named twice, an input is not one the detail's fill rule admits, an
  input's `autocomplete` names another detail (`autocomplete`: another card
  field's, as `cc-csc` for the number, or a personal-data token such as
  `postal-code`, `tel` or `bday`; a sign-in token, `username`, `email`,
  `current-password`, `new-password` or `one-time-code`, is `sign-in-field`; an
  expiry date's month or year part may carry its own token or `cc-exp`, and a
  holder name's input `cc-name`, `name`, `cc-given-name` or `cc-family-name`, as
  checkouts often mark their one name input), a format or part does not fit, a
  split value names a part twice or its digit groups make no number (`parts`), a
  detail is named twice (but a holder name:
  [amendment of 2026-12-27](#amendment-2026-12-27-a-holder-name-in-two-inputs-and-in-kana)),
  the inputs are in more than one
  form of the document (`several-forms`), or a frame whose origin is not the
  page's and whose registrable domain (tldts, private suffixes included, as
  `registrableSite` reads it) is not the page's is named `same-site`
  (`frame-site`; a frame at the page's own origin is `same-site` even on an IP
  address or `localhost`, which have no registrable domain); a frame of another
  site may only be `payment-provider`, `unrelated` or `unclear`, and one without
  an origin any role. One document's answer may name any card detail alone: a
  payment service may split the card over several frames, as Stripe Elements
  puts the number, expiry date and code each in a `js.stripe.com` frame, so a
  rule that each document holds a number with an expiry date or code would
  refuse every such page. Likewise a document may name only some parts of a
  split expiry date, each once (`detailPartsWithin`), as a frame that holds only
  the month select while the year is in another; an expiry date named whole
  with a part's format (`mm`, `m`, `yy` or `yyyy`) is taken as that part. A
  part whose document lacks the rest of the date must be in a control holding
  only that part, never one marked `cc-exp` (`parts`): a select; an input whose
  `maxlength` is at most 2 for a month or 4 for a year; else, with no
  `maxlength`, one whose placeholder is the part's pattern alone (`MM`, `M`,
  `YY` or `YYYY`), or whose placeholder shows no date pattern and whose
  `autocomplete` is the part's own (`cc-exp-month`, `cc-exp-year`). So a month
  alone is never typed into an `MM/YY` input. A placeholder of the part's
  pattern alone names the part's format: a format named otherwise is refused
  (`format`), and a part named without one takes it, before a select's `yyyy`
  or the input's `maxlength` (4 `yyyy`, 2 `yy`); a year with none of these is
  refused (`format`), and the instructions ask the model to always name it.
  Rakuten's frames (2026-12-20) hold text inputs with no `maxlength`,
  `cc-exp-month` and `MM`, `cc-exp-year` and `YY`.
  A card
  number's digit groups are all named in one document or not at all, since the
  fill cuts the number by the maxlengths of its own document's inputs. The
  instructions tell the model that a document may hold only some parts of a
  value and to name each such input with its part.
- Whether the page holds a card (the
  [decision](#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far)'s
  local rule of an input group with a number and an expiry or code) is judged on
  the device over its documents: `cardFormComplete` in
  `packages/contracts/src/card-form.ts` takes the judged documents (the top
  page's, and each frame's with the role the top page's judgement gave it) and
  is true when the top page and the frames whose role is filled (`same-site` or
  `payment-provider`, `cardFrameFillable`) together name a card number with an
  expiry date or code, and no detail in two of them, which would be two forms,
  except an expiry date whose parts they share out: every document names it as
  parts only, no part twice, and it counts once the parts together make the date
  (`detailPartsFit`), so a month alone names no expiry date. A card number's
  digit groups in two documents are two forms. A frame that is not filled counts
  for nothing. The tab's card state reads it
  ([third part](#implementation-of-the-triggers-and-the-kept-judgements)).
- Every call goes to Claude, never Clef
  ([ADR 0083](0083-clef-first-for-sign-in-forms.md) answers sign-in forms only).

The daily count is the owner's, set on 2026-12-11 (15:44 UTC) in place of the
agent's first choice of 50: 100 card judgements per owner per UTC day
(`CARD_FORM_JUDGEMENTS_PER_DAY`; 1,000 since
[2026-12-24](0018-recipe-generation-route.md#amendment-2026-12-24-ten-times-the-daily-limits)),
counted wherever the page was judged and answered `unavailable`
`card-form-limit` past it. It counts requests, each once just before its first
model call, however many calls a refusal's fallback or fast mode's retry at the
standard speed made: the service keeps a row per request in
`card_form_judgements`, the owner's earlier days' rows going with the next one
written, and an unpaired device keeps the times in
`pateat.device-generation.v1`. Deleting the owner's request log deletes the rows
too, so the day's count starts again. A paired device's own key sends its
request again with each call's response: only the first pass, with no response
yet, is checked against the count, so a request whose calls the device paid for
is never refused for it; requests running at once may pass the count by as many.

The agent's choices, not confirmed by the owner:

- The role uses the owner's judge models; there is no separate model setting.
- Migration `0043_inference_log_card_form` rebuilds `inference_log` so its role
  `CHECK` admits `card-form` and creates `card_form_judgements`; the owner
  dashboard counts the role on its own.
- `card-name` and `card-brand` are details of payment forms only. The contract
  keeps the sign-in details apart (`signInDetailSchema`): the sign-in judge's
  answer schema, a recipe's `detail` handler fields, the synced detail links
  (`detailLinkSchema`) and the extension's detail session and popup messages
  take those only, so a recipe or settings document that names `card-name` or
  `card-brand` is refused. The card judgement has its own list
  (`cardDetailSchema`). No sign-in fill rule fills them. A brand is admitted in
  a select or a radio group only, a holder name in a text input only.
- The rule that a page holds a card (a number with an expiry date or code) is
  judged over the page's filled documents on the device, not within each
  document, and a detail named in two filled documents makes the page incomplete
  rather than picking one.
- A split expiry date's month and year may be in different documents (seen on
  2026-12-20 on Rakuten's card form, which puts the number, the month select and
  the year select each in a frame of `static-content.payment.global.rakuten.com`
  and the holder name in the top page; both expiry frames were refused as
  `invalid-output` before): each document's own fill gives it only its part. The
  page is complete only when every document names the date as parts, no part
  twice, and the parts together make it; a card number's digit groups are never
  shared out over documents, as the fill cuts the number by the inputs of one
  document.

### Implementation of the page descriptions

The second part is the device's description of one document of a payment page,
ready for the judgement's call, and the local hint that says a document is worth
describing. The
[third part](#implementation-of-the-triggers-and-the-kept-judgements) reads the
hint and sends the descriptions.

- The hint (`apps/extension/src/observation/card-words.ts`, `showsCardHint`) is
  a shown, enabled text, email, tel, number or password input or single-choice
  select of the document whose `autocomplete` names a card field (`cc-*`), or,
  unless it names a sign-in field, whose own texts (its label as the description
  reads it, `aria-label` included, placeholder, `name`, `id`, `data-testid`,
  `data-test`) hold a card word: card number, `cardnumber`, `ccnum`, `card pan`,
  expiry, expiration, `exp`, `mm/yy`, CVC, CVV, CVN, CSC, security code, card
  verification, cardholder, name on card and the like, or カード番号, 有効期限,
  セキュリティコード, カード名義 or 名義人. English words are matched as whole
  words after NFKC, case folding and splitting at `camelCase`, digits and
  punctuation, so `exp` is no part of `export`; Japanese ones anywhere. `PAN`
  alone is no card word: it is also India's tax ID, so only `card pan`
  (`cardPan`) is. A bare `pan` input (`name="pan"`) is no hint; only `card pan`,
  a `cc-*` token or a label holding another card word makes it one. An input
  whose texts also name another card (ポイント, 会員, ギフト, マイナンバー,
  口座, `gift`, `IC` or `PAN card` as words), a code sent for a sign-in
  (`one time`, `OTP`, `sent`, `SMS`, ワンタイム, so "the security code we sent
  by SMS" is none), a verification code (`verification code`, 認証, 確認コード)
  in a text that holds no card security code word (CVC, CVV, CVN, CSC, security
  code, `card security`, card verification, `cc verification`,
  セキュリティコード: "CVV / Verification code", `ccVerificationCode` and
  本人認証用セキュリティコード are card hints, 認証コード is none) or another
  document's or a password's expiry (`passport`, `license`, `licence`,
  `password expiry`, パスポート, 免許, パスワード有効期限) is no hint. No list
  of payment-provider hosts is read
  ([ADR 0033](0033-no-site-specific-features.md)).
- A document's description (`extractCardObservation`) holds its title, headings
  and the inputs that may take a card's detail: shown, enabled text, email, tel,
  number and password inputs that are no site search, single-choice selects (an
  expiry month or year) and radio groups, never a button, link, checkbox or text
  area, and none of a login page's own descriptions of an input. Every number of
  its texts is hidden (`withoutNumbers`), each input is located as a signed-in
  page's field is (an attribute holding no email address, long number or token,
  an `autocomplete` token or its visible name), and a text locator with a
  number, or an input without a locator, is left out. Inputs that hint at a card
  come first; the description is incomplete, and so refused by the judgement,
  only when one of them has no locator or is past the 48 candidates it holds.
- A radio group (`radio-group`, a new candidate role of a payment page's
  description only; a login page's description refuses it) is the native radio
  buttons of one `name` that no other element carries, all in one form, at least
  two of them shown and one enabled, located by that `name` and labelled by its
  `<fieldset>`'s `<legend>`, a radio group's `aria-label` or the text that
  labels the buttons by layout, as Oracle's "Card Type" over its Visa,
  Mastercard, Amex and JCB buttons. Its choices are not described, as a select's
  options are not, and it carries no `autocomplete`, placeholder, length or
  split. Its `name` locator matches each of its buttons, so the code that fills
  one must pick its button among them and never ask for a single match. The
  judgement admits it for `card-brand` only, and its prompt says so. The
  document and the group's container are read through the platform's prototypes
  (`form-native.ts`), so an element the page names `getElementsByName`, or a
  container that is a form with a control named `getAttribute`, changes nothing.
- The top document also describes its frame elements
  (`apps/extension/src/observation/extract-card-frames.ts`): each rendered
  `<iframe>` or `<frame>` whose viewport is more than a pixel each way, up to 16
  in page order, as `frame:1`, `frame:2`…, with its `title`, `id` and `name`,
  its box in the top page's viewport, the three nearest shown headings before it
  and up to three short texts around it, each with its numbers hidden, all read
  from the top page's side. It walks into each shown frame whose document is of
  the top page's origin, the only ones `contentDocument` lets it read, right
  after that frame's own description, so the frame elements there are described
  too, as Oracle Cloud's card frame (`#opayifrm`, of `shop.oracle.com`) inside
  its frame of `cloud.oracle.com` (`#sandbox-maui-preact-container`): each with
  its box offset by the frames around it (their position, border and padding),
  its headings and texts read from the document that holds it, which the top
  page's site wrote, and the ID of that frame (`parent`). A frame of another
  origin is never read into, so a frame inside it is not described. A frame's
  document has its own realm, whose nodes and animations are no `instanceof` the
  top page's constructors, so the shared helpers that walk a page's trees and
  read its text (`apps/extension/src/page/shadow.ts`, `text.ts`, its button,
  link and name helpers and its check of an animation's `KeyframeEffect`
  included) and the code submission check (`code-submission.ts`) tell a node's
  kind from the node itself (`apps/extension/src/page/node-kind.ts`). The
  form-control checks that still use `instanceof` (`inputsOf` in `shadow.ts`,
  `targets.ts`, `extract-labels.ts`) read only the document of the content
  script that runs them, never a frame walked into.
- The worker sends `card.describe` to one document by its `documentId`
  (`apps/extension/src/login/card-form-describe.ts`, `describeCardDocument`; the
  content side in `content-card-form.ts`), which answers its description and,
  from the top document, its frame elements. Chrome has no `runtime.getFrameId`
  that maps a frame element to the frame it shows
  ([ADR 0086](0086-logins-in-frames-like-top-pages.md)), so the top document's
  content script posts each frame element's window a new random nonce, and the
  content script of any frame, a nested one included, reports a trusted message
  whose source is the top page's window to the worker (`card.frame` on the
  `card` channel); a frame of another origin around it cannot post as that
  window. (Since the
  [amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)
  it reports one that its parent's window, or the window of any document around
  that up to the top page, posts too, with the message's origin, which the
  worker matches with the document that posted the nonce.) The worker takes the
  frame's ID, document and origin from the browser's sender of that report,
  which no page can change. The binding trusts the top page's origin: the top
  page's own script, or one of a frame of its origin, which can run code as the
  top page's window, can post a frame any nonce, and a frame's own script reads
  the nonce posted to it. Misused, a nonce only makes frames drop out: one that
  two frames reported names neither, and an element whose nonce no frame
  reported is left out. A frame reports at most 16 nonces a second (as many as
  one description posts), and the worker keeps reports of at most 64 nonces per
  description, so a page that posts nonces of its own sends the worker little
  and at worst drops its own frames. The worker waits for the reports and at
  most one second (`CARD_FRAME_REPORT_MS`, a bound,
  [ADR 0082](0082-waits-on-signals.md)), and leaves out of the request a frame
  element no frame reported, as one still loading, rather than send it without
  an origin, which would let the judgement call any frame of another site
  `same-site`. A frame that reported but whose origin is opaque, as a sandboxed
  one's, or no HTTP(S) origin is left out of the request too; its binding stays,
  without an origin, so that neither it nor a frame inside it is filled. The
  result is the request for `apps/extension/src/service/card-form.ts` and, for
  each listed frame element, the frame ID, document and origin it shows and, for
  a nested one, the nearest listed frame around it (`parent`, skipping one left
  out: every frame walked into was of the top page's origin). The request does
  not carry `parent`; the device uses it (replaced on 2026-12-18 by "the request
  carries `parent`, which must name a frame listed before it",
  [below](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)).
- Which frames are filled follows "a nested frame is judged by its outermost
  frame of another site" (`cardFrameFillRoles` in
  `packages/contracts/src/card-form.ts`): from the bound frames with their
  origins and parents, the page's origin and the top page's judged roles, it
  walks each frame's chain from the top. A frame whose origin is the page's or
  of the page's site (`registrableSite`) is `same-site` whatever the judgement
  said, on the page's scheme or on `https:` (an `https:` frame of the site on an
  `http:` page is of the site, an `http:` one on an `https:` page of another
  site); the outermost frame of another site decides for itself and every frame
  inside it, filled only when judged `payment-provider` and never when it has no
  origin. So Oracle's card frame of `shop.oracle.com` is `same-site`, a payment
  service's frame right in the page or inside a frame of the page's site takes
  the role the top page's judgement gave it, and a payment service's frame
  inside an advertisement's frame is never filled. The role it gives each frame
  is the one `cardFormComplete` takes (`cardFrameFillable`).
- Limits: the top page describes only frames inside frames of its own origin. A
  payment frame inside a frame of the same site but another origin (top page
  `www.example.com`, a frame of `checkout.example.com`, the card frame inside
  it) is described by that frame's own document since the
  [amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site),
  two levels of such documents below the top page at most; a frame inside a
  frame of another site is never described. Nor are inputs inside an
  `about:blank` or `srcdoc` frame, whose content script does not run, so no
  nonce is reported for it.

The agent's choices, not confirmed by the owner:

- The frame's origin comes from the sender of the frame's own report rather than
  from `webNavigation.getAllFrames`, which would need a new `webNavigation`
  permission and still could not tell which element shows which frame.
- The words, the exclusions beyond the decision's (`gift`, `IC` and `PAN card`
  matched as words, the sign-in code's and the other documents' and password's
  expiry words), `PAN` counted only as `card pan`, the one-second bound and the
  rule that a radio group's choices are not described.
- A nested frame's `parent` stays on the device rather than in the judgement's
  request (replaced on 2026-12-18: the request carries it,
  [below](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)),
  and a nested frame whose outer frame no frame reported is kept with the next
  listed frame around it as its parent, or as the top page's own.
- A frame without an origin, as a sandboxed one or one whose origin is no
  HTTP(S) origin, is never filled, nor is any frame inside it, whatever the
  judgement says: it is left out of the request, and its binding, kept without
  an origin, gives it and the frames inside it no role when it is their
  outermost frame of another site.
- A frame counts as of the page's site only on the page's scheme or on `https:`.
- The report limits: 16 a second in a frame, 64 nonces a description in the
  worker.

### Implementation of the triggers and the kept judgements

The third part sends payment pages for the judgement, keeps what it answered on
the device and tells the popup, through each tab's state, what each document of
the page is. The popup's section and its **Fill** read that state
([below](#implementation-of-the-popups-fill)).

- Every https document watches for the local hint
  (`apps/extension/src/login/content-card-hint.ts`) at the page's own signals
  (ADR 0082): a DOM change in the document or a shadow tree, a stylesheet or
  frame loading, a CSS animation or transition ending, a popover toggling, a
  same-document URL change or a custom element defined, read at the next frame
  and at most once per 500 ms (`CARD_HINT_GAP_MS`, a gap between reads, never a
  wait for the page). It tells the worker (`card.page` on the `card` channel,
  carrying only whether it shows a hint) when a hint first shows and when an
  input with a hint shows that did not before. The tab's top document, once the
  worker asked it (`card.ask`) or it showed a hint itself, also tells when a
  shown frame element appears that it did not show before, and so does a frame's
  document the worker asked to describe its frame elements
  ([amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)).
  A same-document move to another path counts as a new page, and so does a
  document the browser restores from its back/forward cache (`pageshow` with
  `persisted`), whose state the worker dropped when the tab left it. A
  plain-http document does not watch: the worker sends https pages only.
- Trigger A, the page: a `card.page` with a hint from any document of the tab
  starts a look at the tab's page. A hint in a frame makes the worker ask the
  top document to report itself (`card.ask`, answered by a `card.page` whose
  browser-given sender names the top document), waiting for that report at most
  a second. Trigger B, the popup: `card.ensure` with the tab's ID (from the
  popup only, which the popup is to send when it opens) asks the top document
  the same way and looks at the page whatever it shows; a page with neither
  inputs nor frames is not sent (`nothing`). `card.ensure` answers once the look
  it started, or the next look of a look already running, ended, never after
  later ones; `card.state` answers the state as it is. The worker makes the
  calls and keeps their results, so closing the popup loses nothing.
- Each look checks the send conditions first, before it asks the page anything,
  in this order, and keeps the first that fails as the state's `blocked` reason:
  an https top page (`not-https`), readable settings (`settings-unavailable`),
  an active card item with a card number of a connection the synced policy uses
  and that the policy allows (`getItemEligibility`; `vault-locked` when none is
  allowed while a vault is locked, else `no-card`), a top site no exclusion
  covers (`site-excluded`) that the allowed sites allow (`site-not-allowed`,
  [ADR 0077](0077-allowed-sites.md)) and that is not paused (`site-paused`,
  `private-window`, `pause-unreadable`,
  [ADR 0062](0062-log-in-again-after-a-logout.md), read for the tab's own
  window), and `personal-details` not `off` for the top page's host
  (`personal-details-off`) and a pairing or a key of the device's own
  (`not-connected`, [ADR 0040](0040-running-without-the-service.md)). A state
  blocked before the page was asked names no top document. Then the top document
  is described (`card.describe`); a description that fails is the `blocked`
  reason too (`nothing`, `no-answer` and the others of `describeCardDocument`).
  The daily count is no send condition: kept judgements still show while it is
  reached, and only calls stop (below).
- The top document is judged first. Only once it is judged, each bound frame
  whose role is filled (`cardFrameFillRoles` over the top page's judgement:
  `same-site` or `payment-provider`), whose origin is https and whose host
  allows `personal-details`, is described and judged on its own, those frames at
  once. A top page that abstained, or whose call gave no judgement, sends no
  frame, one of its own site included, and fills none (`no-role`). A frame whose
  role is not filled (`unrelated`, `unclear`, none) is never sent, nor read. A
  frame without inputs (`no-inputs`, as a frame of the page's site whose card
  inputs are in a frame inside it, which the top page's judgement lists since
  the
  [amendment of 2026-12-18](#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)),
  whose description failed (`no-answer`, `unsupported-page` and the others of
  `describeCardDocument`) or that shows another origin now (`frame-moved`) is
  left out of the tab's state, and only its `card.form` line says why; one whose
  host has `personal-details` `off` or that is not https is described locally
  but kept as `not-sent` with that reason. A top document that does not report
  itself when asked (`card.ask`) leaves the tab's state as it was, logged as
  `not-sent` with `no-report`.
- The calls go through `apps/extension/src/service/card-form.ts`: the paired
  service, or without a pairing the device's own key (ADR 0040), kept alive
  while they run. A call for a document whose call with the same description is
  still running is joined. Each tab runs one look at a time; a trigger while it
  runs makes it look once more when it ends, and a popup's trigger is not
  replaced by a page's. A run makes at most four looks (`MAX_LOOKS_PER_RUN`); a
  page change heard during its last one is let go, and the page's next report
  starts a new run, but a popup's trigger heard then gets one look more, so the
  popup is answered by a look of its own.
- A page is judged again only when it changes (owner): a document whose
  description lists the same inputs and frames (by the digest of their keys,
  below) as at its last look in the same top document keeps its last outcome, a
  judgement with the frames' roles it named (an `unclear` one too), an
  abstention, or a call that gave no judgement. Only a document no call was made
  for (`not-sent`) or whose call the worker lost (`interrupted`) is sent again.
  A look that a send condition or the top document's description stops
  (`vault-locked`, `not-connected`, `no-answer` and the others) changes no
  document's outcome or calls: the worker keeps each document's last outcome in
  memory by tab and document ID while the tab shows the same page (at most 32
  documents a tab), and a blocked state of the same top document keeps the
  documents and frames the tab's state had, but is never `complete`.
- The device keeps judgements in `pateat.card-forms.v4` (`storage.local`,
  trusted contexts only; `apps/extension/src/login/card-form-cache.ts`), one per
  origin, path (as the description carries it, token segments as `[id]`) and
  kind of document (`top` or `frame`), at most 200, the oldest stored going
  first. An entry holds the locators that name each input the judged description
  listed (its role and locator) and each frame (its browser-given origin and its
  element's `id`, `name` and `title`), the role the judgement named for each
  frame, and the details by input; never a value. A read waits for the writes
  started before it, a second at most (`CARD_FORM_WRITE_WAIT_MS`), then reads
  the judgements as they were before a write that did not land. It covers a
  later description only when every input and frame of it is one the judgement
  described, each input named by a key no other input shares; then its details
  and roles are read in the new description's IDs, and no call is made. Frames
  that share a key (one origin, no `id`, `name` or `title` that tells them
  apart, as the three `static-content.payment.global.rakuten.com` frames of
  Rakuten's card form, 2026-12-23) cover and keep a role only when the
  judgement named every one of them with the same role and the description
  shows as many of them (the tab's state keeps the `count`); then each takes
  that role. Frames judged unlike, one left unnamed, or a key one of whose
  frames is `unclear` keep none, and one more or fewer frame of the key takes
  none, as nothing tells which is which. Before, a later look at such a page
  (the popup's, or a frame's report) kept the top page's judgement but no frame
  role, so the page read as incomplete.
  A frame or input it did not describe makes the page not judged, and it is sent
  again; a frame added later never takes a judged frame's role. A frame judged
  `unclear` is not kept, so a page loaded again that shows it is judged again.
  An abstention is kept like a judgement. A call that `failed`, was
  `unavailable` or `skipped` is not kept. `card-form-limit` and `daily-limit`
  stop every call until the next UTC day, `monthly-limit` until the next UTC
  month; meanwhile a document no kept judgement covers is `not-sent` with
  `card-form-limit`. A document gets at most four calls
  (`MAX_SENDS_PER_DOCUMENT`, then `send-limit`), and an origin and path at most
  eight calls an hour, whatever its documents (`MAX_CALLS_PER_PATH`, then
  `path-limit`), so reloading a page or swapping its path does not drain the
  count. When no call may be made, a judgement or abstention the document had
  stays, and only the line says why.
- Each tab's state (`apps/extension/src/login/card-form-state.ts`,
  `cardTabStateSchema`, in `storage.session` under `pateat.card-form-tabs.v1`,
  at most 100 tabs) is kept for its top document and the tab's URL without its
  query and fragment: what started it (`page` or `popup`), whether a call runs
  (`pending`), the `blocked` reason, each document described (top or frame, its
  frame ID, document ID, origin and path, the frame element it is shown by, the
  digest of its description, its calls, for a judged top document the frames'
  roles by key, and its judgement: `judged` with each detail's candidate, field,
  format or part and locator, from a `call` or the `cache`; `abstained`;
  `pending`; or `failed`, `unavailable`, `skipped` or `not-sent` with a reason),
  each frame element of the latest top description bound to its frame (frame ID,
  document ID, origin, `parent`, the judged role, the role it is filled by,
  `fillable`, and why not: `unclear`, `unrelated`, `no-origin` or `no-role`),
  and whether the filled documents make one card form (`complete`,
  `cardFormComplete`). A state is answered only while the tab shows the same
  URL; the fill is to read it only for the top document it fills (`state` with
  the document's ID), so a state another document of the same URL left, as
  before a reload, fills nothing. It is dropped when the tab moves to another
  page or closes, and a look still running for the page the tab left publishes
  nothing, whether a state was kept for it or not. A page's report in a private
  window, where only the popup is answered, never replaces the state the popup
  left. A restarted worker reads each tab's entry on its own, a damaged one
  holding no state, and keeps a document whose call the old worker was making as
  `failed` with `interrupted` and its calls counted, so it is sent again at the
  next look.
- Each document judged or not sent, and each look's result, logs a `card.form`
  line ([architecture](../architecture.md#local-log)) with codes and counts
  only. A call `failed` with `invalid-output` logs which check refused the
  model's answer (`rejection`: the role's own code, as `parts` or `format`,
  `json`, or `schema:` and the output format's first issue), which the service
  already answers with the failure. These lines stay on the device, like
  passkey reports, even as warnings
  ([ADR 0066](0066-problem-lines-sent-to-the-service.md)): their origins name
  the shops the person pays on.

The agent's choices, not confirmed by the owner:

- A frame whose role is not filled is not sent for its own judgement, and frames
  are sent after the top page's judgement, not with it, and only when it judged
  the page. The popup's trigger sends the same frames as a page's hint does:
  those the top page's judgement lets be filled that show inputs, whether they
  show a hint or not.
- Whether a judgement covers a page is read by input and frame (an input's role
  and locator; a frame's origin, `id`, `name` and `title`), and an input the
  page no longer shows leaves the judgement covering it, without its detail.
- The popup's trigger is answered in a private window while automatic login is
  off there, as the person's own passkey request is (ADR 0062 E); a page's hint
  there is not sent. A timed pause, an exclusion and the allowed sites stop
  both. The send conditions read the top page's site rules and pause only; a
  frame's host is checked for its `personal-details` permission and https.
- The top document reports frames only after the worker asked it or it showed a
  hint; the watch reads a document at most every 500 ms and only an https one;
  the worker waits a second at most for the top document's report; four calls
  per document, eight per origin and path an hour, four looks per run; the daily
  and monthly limits stop calls until the next UTC day or month; 100 tabs of
  state and 200 kept judgements.
- The judgements are kept on the device only, never on the service, so another
  device judges a page again. The time the daily or monthly count stops calls
  until, and each origin and path's calls, are kept in the worker's memory: a
  restarted worker may make one more call, which is answered `card-form-limit`
  again, or up to eight more for a path.
- `card.form` lines stay on the device
  ([`LOCAL_ONLY_EVENTS`](../../packages/contracts/src/problems.ts)).
- A `card.form` line names the check that refused the model's answer
  (`rejection`), so a refusal seen in a real Chrome shows its cause without the
  request log.

### Implementation of the popup's Fill

The fourth part shows the tab's card form in the popup and fills a card item
when the person presses **Fill** there; the
[keyboard shortcut](#implementation-of-the-keyboard-shortcut) runs the same
**Fill**. The card the popup preselects follows the order of the
[default cards](#implementation-of-the-default-cards).

- The popup asks `card.state` when it opens, so the section shows at once, then
  `card.ensure` (trigger B), and reads the state again every second while a
  judgement runs. The worker answers both with the popup's section
  (`apps/extension/src/login/card-section.ts`, `cardSectionSchema`) instead of
  the raw state: the top page's host and registrable domain, one line per host
  it fills, in the order of the first document of that host it fills (the top
  one first), with the card details the host's documents take merged and named
  in a fixed order (a provider can split the card over several frames of one
  host), the card items it may use and the one it chooses, and the reasons
  nothing can be filled. The section shows under "This page" whether or not the
  settings hide the page's status (`apps/extension/src/popup/site-card.tsx`),
  and none shows on an excluded site, one the allowed sites leave out, a page
  that is not https or shows no card form, or a page only the popup asked about
  until it holds a card form. The registrable domain is shown first and large,
  decoded when the browser gives it as Punycode
  (`apps/extension/src/popup/unicode-host.ts`, with punycode.js) with the
  Punycode beside it. A name is shown decoded only when each label holds only
  ASCII digits and hyphens and the scripts of one CJK language: Han, Hiragana
  and Katakana (Japanese, with `ー` after a kana), Han and Hangul, or Han and
  Bopomofo, and no combining mark is left once the browser composed it. A label
  that mixes ASCII letters with any of those scripts stays in Punycode, as a Han
  `丨` among Latin letters can pass for an `l` (`xn--googe-en1h.com`,
  `goog丨e.com`), and so does one where a character that can pass for a digit, a
  letter or a stroke stands beside a character of another script, as an ASCII
  digit or hyphen: the Han and Bopomofo ones Chromium's IDN spoof checker lists
  (`一 ㄧ 丨 乛 七 丅 十 〇 ㄒ ㄚ ㄟ ㄨ ㄩ ㄈ ㆺ ㆳ 工 ㆲ 讠 丁 丶`, the
  ideographs it reads Kangxi radicals as, `亅 二 亠 冖 宀 巛`, with `口` and
  `乙` added) beside anything but Han, kana or Bopomofo on either side, and, as
  Chromium, its slashes (`ノ ン ソ ゾ 丶 乀 乁 丿`) between two of anything but
  Han or kana (`xn--1236-ix3c.cn`, `123〇6.cn`; `xn--0120456-8t3k.jp`,
  `0120一456.jp`; `1ノ2.jp`), so `マンション123.jp` and `パン-1.jp` show
  decoded. Any other letter, as a non-ASCII Latin one (`gıthub.com`,
  `pɑypal.com`), a Cyrillic or Lisu one that can pass for a Latin one
  (`xn--pple-43d.com`, `аpple.com` with a Cyrillic `а`), or one of any other
  script, keeps the name in Punycode, and the ASCII host is shown alone. Each
  destination reads as "Card number, Security code → js.pay.example", its host
  decoded by the same rule with its Punycode beside it. The reasons are neutral:
  a judgement running, no card item, a locked vault, no AI, the AI not
  answering, the day's or month's count used, the site paused or a private
  window, `personal-details` off for the page or a frame's host, the page's
  inputs not read, no complete card form, a frame Pateat does not fill (one
  judged `unclear` always; an `unrelated` one or one without an origin only when
  the page holds no complete form, so an advertisement beside a checkout is not
  named), and, first so that the list's bound of 8 never drops it, a document to
  fill on a site the exclusions or the allowed sites leave out
  (`frame-site-excluded`, with its host). When the site's matching login items
  are listed and none matches, the section also says the vault holds no account
  for the site.
- The cards are every connection's active items with a card number that the
  synced policy allows with `card.number`, by the last successful fill on this
  device, then by name. The last fill is kept per connection and item ID with
  its time in `pateat.card-uses.v1` (`storage.local`, trusted contexts, 200
  items; `apps/extension/src/login/card-uses.ts`), never synced or sent. One
  card is chosen for the person when it is the only one, or by the order of the
  [default cards](#implementation-of-the-default-cards), where the page's digits
  decide a card when its last four digits, or with none its one brand, beside
  the card number's input name exactly one card (`cardHints` answered by the
  document that holds the number, `card.hints`; then `rankCards` over the cards'
  numbers and brands read on the device, never a re-prompt card's). Otherwise
  none is chosen and **Fill** waits for the person's pick.
- **Fill** (`card.fill`, from the popup only) names the tab, the top document
  the section was for and the card item; the worker
  (`apps/extension/src/login/card-fill.ts`) reads the tab's state for that
  document again and refuses with `page-changed` when it is gone, `busy` when
  another **Fill** still runs in the tab, `not-ready` when the page holds no
  complete form, a judgement runs, a look stopped, or the top page or a document
  to fill is excluded, not allowed, not https or has `personal-details` off,
  `site-paused` when the site's pause, read again as the person's own request
  reads it (`pauseOf`, [ADR 0062](0062-log-in-again-after-a-logout.md)), pauses
  it, `not-a-card` for an item it may not use and `unavailable` for a locked
  vault. The section marks a frame to fill on an excluded or not allowed site as
  one Pateat does not fill, and is not ready while one is. An item with
  Bitwarden's re-prompt asks for the master password at every fill, on any site,
  in the account chooser's window
  ([ADR 0021](0021-account-choice-outside-settings.md)); after it, the state and
  the settings are read again. Only the card's fields the documents' inputs take
  are read, each allowed by the policy.
- The worker sends each document to fill (the top one and each frame filled by
  its role) its inputs by locator, with the judged origin and path and a bound
  of 15 seconds (`CARD_FILL_WAIT_MS`), and no value (`card.fill.document`, by
  frame and document ID). Each document checks before it asks for a value
  (`apps/extension/src/login/content-card-fill.ts`): https, its origin and path,
  each input found once and one its detail goes into (never one marked
  `username`, `email`, `current-password`, `new-password` or `one-time-code`; a
  brand's radio group of the other inputs' form, or of none), all in one form or
  none, each shown once brought into view in turn
  (`apps/extension/src/page/card-shown.ts`: rendered, not `inert`, drawn at an
  opacity of at least 0.5 once its own `opacity` and `opacity()` filters and
  those of every element around it as the page draws it (the flat tree: across
  shadow roots, and from an element of a host's own tree through the slot that
  shows it to the elements of the shadow tree around that slot) are multiplied,
  never through an SVG filter (`filter: url()`) or a mask image, its text's
  glyphs drawn: by a `-webkit-text-fill-color` not fully transparent (which
  Chromium computes from `color` when the page sets none, so a transparent
  `color` with an opaque fill colour shows its text), by a `-webkit-text-stroke`
  of some width at an alpha of at least 0.5, or by a `text-shadow` of that alpha
  blurred at most 1 and offset at most 4 CSS pixels each way, as a page that
  hides the caret with `color: transparent; text-shadow: 0 0 0 #000` does
  (Oracle's CyberSource card number input, 2026-12-24, has a transparent
  `color`; before, a transparent `color` refused it whatever drew the
  glyphs), at least 8 by 8 CSS
  pixels inside the viewport once its own `clip-path` or `clip` and the elements
  around it clip it (an `inset()` or `rect()` measured, any other shape cutting
  to its element's box), its centre inside the viewport, and clicks at that
  centre and at the corners of an 8 by 8 square around it reaching it, read with
  `elementsFromPoint` while a sheet adopted by the document and each shadow root
  for that one task makes every element and pseudo-element hit-testable
  (`*, ::before, ::after { pointer-events: auto !important }`), so an overlay of
  `pointer-events: none` is found too; each element found over the input there
  must draw nothing at that point, as a transparent container of notices over
  the page or a text field's notched outline drawn after its input, or be one of
  the input's labels, or inside one, where neither it nor any element up to the
  label has a background colour that is not fully transparent or a background
  image, as a floating label; that walk up stops at the first element that holds
  the input, whose background lies under it, as a label drawn as a filled text
  field around its input with a ripple laid over it all, but a label found
  around the input itself, drawn over an input below it, is read whole
  (`apps/extension/src/page/card-covered.ts`). An element is judged by what it
  draws at the point (`apps/extension/src/page/card-paint.ts`): one drawn at an
  opacity under 0.5, its own and those of the elements around it down to the one
  it shares with the input multiplied, draws nothing, nor does a colour whose
  alpha at that opacity is under 0.5, as a focus overlay at 0.12 or a shadow of
  `rgba(0, 0, 0, .175)`; otherwise text of its own (but at a point less than a
  pixel inside the edge of its box, as layout places a box at fractions of a
  pixel, so a narrow field's floating label whose box ends half a pixel into the
  square read does not count), an image, canvas, video, frame or form control,
  or an SVG or MathML element draws, and so do, inside its border box, a
  background colour or image, a border image, a filter, a backdrop filter or a
  column rule; a side of its border only along that side, within its width; an
  inset box shadow only in its band inside each side of its padding box, as wide
  as its spread and blur and its offset away from that side (the top by spread +
  blur + y offset, the bottom by spread + blur − y offset), over the whole
  padding box only where the bands of opposite sides meet (rounded corners read
  as square); an outline where it lies; its own `content` of more than white
  space, a list marker, a top-layer `::backdrop`, and a `::before` or `::after`
  that draws (content of more than white space, as a clearfix's `" "` or a
  no-break space is not, or a box that draws; never one hidden, or scaled to
  nothing along an axis by its `transform` or `scale`), read inside the
  element's box, and at a point outside it where clicks found the element: its
  text, image, counter or quote wherever it lies, and its box where it is placed
  and draws, read as for an element around the input below but whatever their
  paint order, so the underline that an overlay laid over a whole field draws by
  its pseudo-elements along the field's edge counts only there; a box it cannot
  place counts at any such point where it draws at all. An outer box shadow
  draws only past its box. An element around the input, found over it there by a
  pseudo-element drawn over it, draws there only by what it draws over what it
  holds: its own background, border, inset shadow, text and content as a form
  control lie under the input and do not count, but its outline does, and so
  does a `::before` or `::after` of it as above that is painted after the input
  (at a higher `z-index` level, positioned over an input in flow, or at the same
  level and kind an `::after`): text, an image, a counter or a quote wherever it
  lies, and otherwise its box, read from its computed offsets, size and margins
  in the element's padding box where it is absolutely placed in a positioned
  element (or one that holds fixed boxes, or fixed in the latter) and neither is
  transformed but for a translation, moved back by how far the element is
  scrolled (but for the root element and the document's scrolling element, whose
  scrolling is the viewport's), by its background over that box, a side of its
  border or an inset shadow's band by which the point lies, its outline, or an
  outer shadow past it; a box it cannot read so counts at any point where clicks
  found the element when it paints a background, an image, a filter or a column
  rule, and is left out where it draws only lines or shadows. So a text field's
  underline, a control's own background drawn by its `::before` under a
  positioned input, and a focus ring around the input do not cover it. Where the
  input lies under that element's own box, at a negative `z-index` level of a
  stacking context the element does not make, the element is judged as any
  other. Lengths of computed style (border, outline and shadow widths, a
  pseudo-element's offsets, and a clip's lengths) are read at the element's
  effective CSS zoom (`currentCSSZoom`), which scales its box but not those
  lengths. A shadow host found there whose tree the check reads (open, or closed
  through `dom.openOrClosedShadowRoot`) is read through: its root's
  `elementsFromPoint` at the point, each element of its tree judged the same way
  down to the input or the host, a nested host's tree in turn, and then the host
  by its own style, as a component that shows a slotted input under its outline;
  a host whose tree is not read, as another extension's closed overlay, by its
  own style alone. While the sheet applies, the check also walks the document
  and each shadow root it reads, one query and a computed style per element, for
  what clicks cannot find there: an element still of `pointer-events: none` (its
  own `style` attribute's or an `@layer`'s `!important`, or a transition with
  `allow-discrete`) or `inert` whose box holds one of those points and that
  draws there by the same rules (a label of the input as above); an outline
  drawn at a point, also one of an element around the input, which is drawn over
  what that element holds; an outer box shadow reaching a point past its
  element's box (each side by its spread and blur less its offset towards the
  other side, as the top by spread + blur − y offset); and a top-layer element's
  `::backdrop` that draws, unless the input is inside that element or the
  element is a modal dialog opened before the input's. But for the backdrop and
  an outline around the input, each counts only when it may be drawn over the
  input, as the paint order reads roughly: one in the top layer is over an input
  outside it, but for a modal dialog under the input's (clicks reached the
  input, so its dialog is the modal one opened last, which blocks every other),
  else the higher `z-index` level of the stacking context they share, a
  positioned element over one in flow at the same level, and the later in tree
  order at the same level and kind, but for an outline, drawn after everything
  in flow at its level; an element hidden, drawn at an opacity under 0.5 as
  above or of no box is left out, and so is an outline or a shadow whose colour
  does not cover. The page cannot change what the check reads, but it can learn
  that the check ran from the transition events of such an `allow-discrete`
  transition. The whole check runs as each input is brought into view and once
  its value is typed; between the characters typed it reads only what clicks
  find, as the page has them, without the sheet and the walk, as adopting the
  sheet restyles the whole page twice and the walk reads every element (together
  about 40 to 70 ms on a page of 16,000 elements in Chromium, for each
  character, against about 3 ms for the clicks alone). So Pateat refuses an
  input it finds hidden or covered by these checks, and no clip of any shape
  leaves less of it; the checks are defence in depth, since the page's own
  scripts can read a filled value anyway, and a page set on hiding an input can
  still do so. Known gaps: text shadows; a `drop-shadow()` filter's shadow past
  its element's box; a pseudo-element placed outside its element's box that
  keeps `pointer-events: none`; the border of a rotated or skewed element, read
  along its bounding box; custom scrollbars; another extension's closed overlay,
  read only by its host's own style (a page can attach such a tree to its own
  element right under `<body>`); a paint order the rough reading above gets
  wrong, as the order of an element's pseudo-elements against the input it
  holds; a pseudo-element of an element around the input whose box is not read
  as above and that draws only lines or shadows; and a cover drawn after the
  check, while the value is typed: one that lets clicks through is found only
  once the value is typed, which takes the values back, and one drawn after that
  is not; an element's `overflow` clips only an input whose chain of containing
  blocks passes through it (a fixed one's only through a transformed, filtered,
  `perspective`, `preserve-3d`, paint- or layout-contained element, or one whose
  `will-change` names such a property or `contain`), so a fixed dialog that
  scrolls itself over a page whose `<body>` does not scroll is filled, and the
  root element's `overflow`, or `<body>`'s while the root's is `visible` and
  neither applies containment, clips along the viewport; an element of
  `display: contents`, which has no box, neither clips it nor draws it at its
  opacity; the walk up ends at an open modal dialog, popover or fullscreen
  element, which the top layer draws apart from the elements around it; an input
  the elements around it clip away along an axis the person cannot scroll is not
  scrolled to; one that `content-visibility: auto` skips out of view counts as
  rendered until it is scrolled to), a frame's document showing in the tab's
  page (`watchFrameShown`, [ADR 0086](0086-logins-in-frames-like-top-pages.md),
  here with the observer's visibility tracking, `trackVisibility` with its least
  `delay` of 100 ms: shown only once read and while Chromium reads the frame's
  root element as uncovered, untransformed and opaque; a root element with no
  box, as of absolutely placed content, is never read as visible, so its frame
  shows while it intersects; a browser without the tracking never shows a
  frame), a frame's viewport at least 8 by 8 CSS pixels holding each input whole
  within a pixel's rounding (a viewport is a whole number of pixels: a frame
  19.2 pixels tall, holding an input as tall, has an `innerHeight` of 19), and
  each input of a frame, once in view, showing whole in the tab's view as the
  same observer reads the input itself, asked afresh after the scroll by
  observing the input and the root element anew: the part of the input in view
  (its `intersectionRect`) is its whole box within a pixel's rounding and at
  least 8 by 8 CSS pixels, and either the input's own reading is visible or it
  lies inside the part of the root element in view read as visible. When it does
  not show, the input is scrolled into the tab's view, which scrolls the pages
  around the frame, and read once more. The visibility tracking does not see the
  page around a frame clip it with `overflow` or `clip-path`; the input's area
  does, from inside a frame of another origin too, wherever the input lies
  against the root element's box (absolutely placed content, a short root
  element, or content scrolling past a root element as tall as the viewport),
  but only by the clip's bounding box, and neither sees a mask (`mask-image`,
  `-webkit-mask-box-image`) around the frame. So each frame element around the
  document, up to the tab's top page, must show its frame (`frameElementShown`):
  rendered and drawn as an input must be wherever it lies against the viewport
  (not `inert`, an opacity of at least 0.5 with every element around it, through
  no SVG filter or mask, at least 8 by 8 CSS pixels once clipped), and neither
  it nor any element around it up to the top layer clipped by a `clip-path`
  other than an `inset()` (Chromium computes `rect()` and `xywh()` to one) or a
  reference box alone; a polygon, circle, ellipse, path or SVG clip path refuses
  it. A frame reads those frame elements itself where each page around it is of
  its own origin (`elementsShown`), and the worker asks the tab's top document
  for the rest: before a frame's document gets its values, the worker sends the
  top document `card.fill.frame` with the frame element's ID from its last
  description, and the top document's content script, which holds that element
  and reads each frame element up from it (each in a page of the top page's
  origin, as the description walked them), answers with a new nonce it posts the
  frame only when they all show their frames; the frame reports it
  (`card.frame`) and the worker gives the values only when that report comes
  from the frame and document it fills, by the fill's 15-second bound
  (`apps/extension/src/login/card-fill-frame.ts`). A top document that does not
  answer, does not hold the element or reads it as hidden, or a report from
  another document or none, fills no frame and takes back what the documents
  before it filled. This is read once per frame, just before its values are
  given; a page that masks the frame later, while the frame types, is not seen.
  The input's own visibility counts what the frame draws over it, as a card
  brand icon or a floating label, as covering it, so it is needed only where the
  root element's reading cannot vouch for the input's part of the frame, and
  only for an input the frame's own cover check above (which finds an overlay of
  `pointer-events: none`) passed first. The document also checks that no form or
  submit button around the inputs, a hidden one included, sends them where the
  page refuses (`formDestinations`, `submitterDestinations`; a `javascript:`
  action is the page's own). It then sends the worker its destinations off its
  own origin and each input's `maxlength` (`card.fill.authorize`); the worker
  allows a destination only on https and the document's or the top page's
  registrable domain, and answers the values only once every document of the
  fill asked, and the tab, its state, the settings and the site's pause are
  still those of the fill, read again for each document after the first when its
  turn comes. Each document's values are made when it asks; one whose inputs
  cannot take them, as digit groups the number does not fit, stops the fill
  before any document gets a value. The documents check and fill one after
  another, in the state's order with the top one first, so no two scroll the tab
  at once: each is sent its command once the one before asked for its values or
  answered, and gets its values, once every document asked, only after the one
  before answered having filled. A document that cannot fill stops the others
  before they get a value, the later ones unasked, and one that filled is told
  to take its values back (`card.fill.clear`). A document still unanswered one
  second past the fill's 15-second bound is given up: the fill and the tab's
  lock end, and that document is sent `card.fill.clear` too, which a fill still
  running there honours by stopping at its next check, taking back what it typed
  and watching nothing. Each document gets only its own inputs' values.
- Since the
  [amendment of 2026-12-19](#amendment-2026-12-19-frames-when-the-browser-cannot-confirm-visibility),
  a frame whose visibility Chromium's tracking cannot confirm before the values
  are asked for is read by its area in view alone, and each page around it reads
  the frame element with the checks above instead: not transformed other than
  moved nor inside an SVG drawing, not filtered or blended, its content box the
  frame's viewport at its CSS zoom, each of the frame's inputs' boxes at least 8
  pixels each way and partly in view, and nothing drawn over those boxes, at the
  points and by the rules of an input's cover check, before the values are given
  and once they are typed. The known gaps above apply to each page around such a
  frame too.
- The values are made in the worker by ADR 0061's rules (`detailValue`,
  `detailFieldValues`): the number's digits cut into its digit groups by each
  group's `maxlength`, the expiry date in the judged format or its month and
  year parts (a part without a format: a year in two digits in a two-character
  input, else four), the security code, the holder's name trimmed (`card-name`,
  into one text input) and the brand as `card.brand` names it (`card-brand`).
  The document puts the brand in by its text, never by its place: the one select
  option, or the one radio button of the group its `name` locates, whose label,
  image text, title or value names that brand and no other, in English or
  Japanese (`apps/extension/src/page/card-brand.ts`). Text is typed as the
  confirm fill types it (`typeValue`), replacing what the input held, and
  selects are chosen with `chooseOption`. Inputs and destinations are checked
  again before each input, which is brought into view and must show then (a
  brand's radio button: the one chosen, or one of its labels).
- After the fill the document waits for the page's first change, bounded by 500
  ms (`CARD_FILL_SETTLE_MS`), and then watches the form until it is submitted,
  the document is left, each filled input was edited by the person or is gone,
  or 10 minutes pass (`CARD_FILL_WATCH_MS`). An input replaced, a new
  destination, or the page emptying the values takes the values back, except in
  inputs the person edited, and reports `form-changed` (`card.fill.changed` once
  the fill was answered); a radio button put back fires `input` and `change` as
  a select does. The person's edit is a trusted `input` or `change`, or a
  trusted `beforeinput` after which the input's value changed by the next check
  (a page may cancel it, which edits nothing, or make the edit itself), heard in
  the document and in each shadow root, open or closed, that holds a filled
  element, read at the element itself. The page's DOM changes, in the document
  and in each shadow tree it held or an added element brought (each added
  element scanned once, through the outermost one added), and the person's edits
  are read together at its next frame, so the form is checked at most once a
  frame, and not while the page is quiet; a shadow tree attached later to an
  element already in the page is not watched. A page that marks a value invalid
  is only noted. If filling throws, what was filled is taken back and the fill
  stops with `field-changed`.
- Each document and each fill logs a `card.fill` line
  ([architecture](../architecture.md#local-log)): the document's kind and
  origin, the details filled as codes, the outcome and reason codes, the
  documents and frames filled, whether the master password was asked and the
  time; never a value or a digit. These lines stay on the device, like
  `card.form`. A document that filled nothing answers a cause beside its reason
  (`CardDocumentCause`), which its line carries: where it stopped (`stage`:
  `find`, `frame`, `show`, `enter` or `after`), the input by its detail and
  part, the check that failed (as `frame-hidden`, `covered`, `clipped`,
  `out-of-view` or `outside-frame`, read again once the check failed, or
  `not-shown` when it shows by then) and how many inputs it had begun to write
  (`typed`), so a refusal on a real page says which input and check stopped it.
  The checks and what is taken back are the same as without it.

The agent's choices, not confirmed by the owner:

- The section is made in the worker and answers `card.state` and `card.ensure`
  in place of the raw state, so the vault catalog and the page's digits stay in
  the worker.
- Card values reach a document only in the worker's answer to that document's
  `card.fill.authorize`, after every document of the fill passed its checks,
  rather than in the fill's command.
- A number's digit groups are cut by each input's live `maxlength`, and a group
  without one fills nothing. The brand is matched by text only.
- An excluded site, or one the allowed sites leave out, shows no card section,
  since the pause row says why Pateat does nothing there.
- Each input is scrolled into view at once, in turn, when part of it is outside
  the viewport, and one that still does not show there fills nothing; while
  another input is filled, the others are checked only as rendered. Between the
  characters typed into an input, its cover check reads only what clicks find,
  as the page has them; the whole check runs before it is typed and once it is,
  so a cover that lets clicks through, drawn while it is typed, takes the values
  back once it is typed rather than stopping the typing.
- A second **Fill** in a tab while one runs is refused with `busy`.
- A frame's input must lie whole inside the frame's viewport and show whole in
  the tab's view as the observer reads the input itself, read afresh after each
  scroll; one that does not is scrolled into the tab's view once. The documents
  of a fill check and fill one after another rather than together.
- An input drawn at an opacity under 0.5, its own and its ancestors' multiplied,
  fills nothing, nor one drawn through an SVG filter or a mask image, whose
  effect cannot be read, or whose text is fully transparent. One gradient mask
  is read since
  [2026-12-25](#amendment-2026-12-25-an-input-that-a-gradient-mask-fades-at-its-end).
- What lies over an input is read with every element made hit-testable, and only
  an element that draws nothing where the input is read, or a label of the input
  without a background, may lie over it, so a transparent container of notices
  that lets clicks through over the whole page, a text field's notched outline
  whose border runs along the input's edge, or a focus overlay drawn at an
  opacity under 0.5 does not stop a fill, while an opaque one, or a label with a
  background, does. A shadow tree found over the input is read through when the
  check can read it, so a component that wraps its input fills, and another
  extension's closed overlay is read by its host's own style alone.
- A frame's document gets its values only once the tab's top document vouched
  for its frame element and each one around it (`card.fill.frame`), read once
  per frame just before its values are given rather than before each input, and
  only once the frame reported the nonce that vouch posted it, so an element
  that now holds another document vouches for nothing.
- A frame's input needs its own visibility reading only where the root element's
  reading does not cover it, as Chromium counts an icon or a label the frame
  draws over the input as covering it.
- The decoded host shows only by the script rule above, stricter than Chrome's:
  only one CJK language's scripts with ASCII digits and hyphens are decoded,
  never mixed with ASCII letters in one label (`abcストア.jp` shows in
  Punycode), so a name of one other script that Chrome shows decoded
  (`münchen.de`, `пример.рф`, `ไทย.com`) shows in Punycode here.
- The post-fill watch lasts at most 10 minutes; the person's edits are never
  taken back.
- The re-prompt uses the account chooser's window with its login wording.
- Punycode is decoded by punycode.js (Mathias Bynens, MIT; `toUnicode`),
  imported as `punycode/punycode.js` so that Node's deprecated core module is
  never resolved in its place, rather than by a decoder of the extension's own;
  the decoded name is shown only when the browser encodes it back to the same
  host. The owner approved the library on 2026-12-11
  ([development](../development.md#dependency-policy)).

### Implementation of the default cards

The fifth part stores the person's default cards and makes the popup preselect a
card by the owner's order. The
[keyboard shortcut](#implementation-of-the-keyboard-shortcut) reads the same
choice.

- The settings hold `cardSiteDefaults`, one entry per site, and `cardDefault`,
  the one for all sites (`packages/contracts/src/settings/card-defaults.ts`),
  each absent while none is set. An entry names the card item by its provider
  account (provider, server, user ID) and item ID, as the other synced
  references do ([ADR 0023](0023-synced-vault-policy.md)): a vault connection's
  own ID is this device's, so the decision's "vault connection" is stored as the
  account it connects, and a device maps it back to its connection
  (`siteDefaultConnection`). No name, label or value of the card is stored. A
  site is the top page's registrable domain (`cardDefaultSite`, tldts with
  private suffixes, the host itself for `localhost` or an IP address); the
  schema refuses any other host. Both are profile parts
  ([ADR 0024](0024-settings-profiles.md)), carried by the service's profile
  document, three-way sync (`cardSiteDefaults` per site, `cardDefault` as one
  value), profile copying and file transfer.
- The popup's section (`card-section.ts`) lists the cards as before and, with
  `chooseCard` (`apps/extension/src/login/card-choice.ts`), chooses the only
  card at once, and once the page holds a form to fill the site's default, else
  the one card the page's last four digits or one brand decide, else the default
  for all sites. A default counts only for a card the section lists: an item
  that is gone, in the trash, waiting for review, in a locked vault, of an
  account not connected here or connected twice, or one the synced policy no
  longer allows with its number is ignored, and the next step of the order
  decides. When the site's default and the digits' card differ, no card is
  chosen and the section says `conflict`, with a line that the page shows
  another card's digits; the shortcut opens the popup then. The section names
  why a card was chosen (`preselect.by`: `only`, `site-default`, `page-digits`
  or `default`) and the defaults among its cards (`defaults.site`,
  `defaults.all`), which the popup marks "Default for this site" and "Default
  for all sites" beside the card's account. The cards stay in the order of their
  last fill on this device.
- Under the cards, once a card is chosen on a page ready to fill, two controls
  side by side set the defaults. "Use as default for this site"
  (「このサイトの既定にする」) makes it the site's default, and on the site's
  default it reads "Stop using as default for this site"
  (「このサイトの既定をやめる」) and clears it. "Use as default for all sites"
  (「すべてのサイトの既定にする」) makes it the default for all sites, and on
  that default it reads "Stop using as default for all sites"
  (「すべてのサイトの既定をやめる」) and clears it. A page without a site of its
  own shows only the second. A card without a synced reference, of an account
  not known yet or connected here twice, shows neither (the section marks it
  `noDefault`). Each sends `card.default` (tab, the section's top document,
  `scope` `site` or `all`, and the card, or none), which only the popup may
  send; the worker (`apps/extension/src/login/card-defaults.ts`) refuses with
  `page-changed` when the tab's card state for that document is gone or its top
  page is not https, for either scope, takes the site for `site` from that
  state, and in the settings store's queue checks that the card is one the
  section would list (`not-a-card` otherwise) before it writes the reference,
  with the change cause `card-default`. A default already as asked writes
  nothing.
- Pairing with an existing profile replaces this device's default cards as its
  other site settings, so the pairing warning counts them too: "Your default
  card for all sites and your default cards for 3 sites are replaced too.", or
  the sentence for only one of them
  (`apps/extension/src/options/service-connection.tsx`).
- The settings page's **Cards** section
  (`apps/extension/src/options/card-defaults.tsx`) chooses or clears the default
  for all sites among the cards Pateat may use on this device that have a synced
  reference, and lists each site's default with its card, or "A card that Pateat
  cannot use on this device" when none matches here, with **Remove**. It edits
  the draft and saves it as every other setting there.

The agent's choices, not confirmed by the owner:

- At most 200 sites (`MAX_CARD_SITE_DEFAULTS`), about 33–36 KB of the
  settings document's limit (120 KiB then, 768 KiB since 2026-12-31) when full
  with Bitwarden's UUIDs and the sites' hosts. A new site past it is refused
  (`full`, "Too many sites have a default card. Remove some in the settings."),
  as a full list of login site defaults saves nothing, rather than dropping
  another site's choice. A sync merge past the limit keeps the service's entries
  first and then this device's in order (`cardSiteDefaultsWithin`), as learned
  code senders are cut, so two devices that each set defaults near the limit
  never stop syncing.
- A popup change is its own settings cause, `card-default`, and a choice-only
  one ([architecture](../architecture.md#choice-only-revisions)): no login or
  fill reads the defaults, so it stops no running login, passkey request or
  **Fill**. The settings page, whose saves are whole drafts, keeps writing
  through `settings.save`; `card.default` is accepted from the popup only.
- The site's default and the digits' card are compared only once the page is
  ready, and the digits are read as before (never a re-prompt card's); the brand
  alone decides only when one card has it, so a brand two cards share leaves the
  site's default standing. A page with no registrable domain, as a bare public
  suffix, takes no site default.
- The conflict line is neutral and names no digits.

### Implementation of the keyboard shortcut

The sixth part is the keyboard shortcut: a press fills the card the owner's
order decides without the popup, or opens the popup.

- The manifest declares the command `fill_card`, described as "Fill a card into
  the page's payment form" (「ページの支払いフォームにカード情報を入力」, by
  Chrome's own UI language from `public/_locales`), with no suggested key, as
  the official extension's `autofill_card` has none: the person sets one at
  `chrome://extensions/shortcuts`. The worker hears it in `commands.onCommand`
  (`apps/extension/src/login/card-forms-runtime.ts`,
  `apps/extension/src/login/card-shortcut.ts`) for the tab Chrome names, the
  active tab of the focused window.
- A press reads the popup's section for the tab as its card state is now
  (`sectionOf`, what `card.state` answers), judging nothing. Its card is the one
  the section chooses (`chooseCard`: the only card, the site's default, the one
  the page's last four digits or brand decide, the default for all sites), else
  the card listed there that was last filled on this device
  (`pateat.card-uses.v1`; `shortcutCard` in
  `apps/extension/src/login/card-choice.ts`). The popup opens instead
  (`action.openPopup` for the tab's window) when the tab has no section (a page
  with no card form Pateat knows of, a site the exclusions or the allowed sites
  leave out, a page that is not https), when the section is not ready (a
  judgement runs, a look stopped, as on a paused site, in a private window
  before the popup asked, with `personal-details` off or a locked vault, or the
  page holds no complete form), when the site's default and the digits' card
  differ (`conflict`), and when nothing decides a card. A page never judged
  opens the popup, whose own trigger judges it.
- A decided card is filled by the popup's **Fill** itself (`card.fill`'s worker
  side, with the section's top document): every check it makes, its one fill per
  tab (`busy`), the site's pause read again, the master password of a re-prompt
  card asked every time in the account chooser's window, and the card's use
  recorded. A fill refused with `page-changed` or `not-ready`, or for an item
  that is no card Pateat may use (`not-a-card`), opens the popup, as before a
  fill; any other refusal is shown on the badge (below).
- What a press did shows on the toolbar icon's badge and its tooltip for the tab
  ([decision](#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far),
  `apps/extension/src/login/card-notice.ts`, drawn by the login badge of
  [ADR 0038](0038-login-status-badge.md) below a waiting account choice, a model
  request in flight and a code wait, over a pause, a login's result and the site
  count). Once filled, a green `✓` and the tooltip "Pateat filled Visa: Card
  number, Security code → shop.oracle.com; Expiry date → js.pay.example" (the
  card item's name, then each host and the details it took as the popup's
  destination lines read them, the host decoded by the popup's rule) with a
  second line asking the person to check them and submit the form. A refusal
  shows a red `!` and "Pateat did not fill a card." with the popup's text for
  the reason; a fill that another one in the tab still runs (`busy`) has the
  shortcut's own words ("Press the shortcut again once it is done"), not the
  popup's "Press Fill again". The tooltip follows the extension's language when
  it is drawn. One notice is kept per tab: the next press replaces it, and a
  press that opens the popup ends it, except one that opened it because the
  earlier fill's values are still in the page.
- A notice ends 10 minutes after the press at the latest (`CARD_FILL_WATCH_MS`,
  the longest a filled form is watched; an alarm, `pateat.card-notice`, wakes a
  stopped worker for it). It ends sooner when the tab moves to another page
  (origin and path) or closes, a notice of a press that filled nothing when a
  page starts loading in the tab, a busy tab's (`busy`) once the fill that holds
  the tab ends, and a notice of a filled card once no document still holds and
  watches the fill (asked with `card.fill.watching` at each load or move of the
  tab, as after a reload or a submitted form), when the page took the values
  back (`card.fill.changed`), when another fill filled the tab, or when the
  vault of the card's connection locks (or is logged out or removed; asked at
  each change of a vault's state, every notice of a filled card ending when the
  states cannot be read), so a card item's name never stays in the tooltip while
  its vault is locked. Each tab's notice is kept in `storage.session`
  (`pateat.card-notices.v1`: the tab, its top page, the bound and what the press
  did, the card's name, connection and hosts included, at most 100 tabs; a top
  page longer than the tab's card state keeps, 8192 characters, or a name over
  1000 is cut), so a restarted worker draws it again, and redraws a tab whose
  notice ended while it was stopped. An end, a move or a close of the tab that
  comes before the restarted worker read the stored notices wins over them, and
  a busy tab's notice is not drawn again, since no fill outlives the worker.
- A second press while an earlier fill's values are still in the page opens the
  popup. Each fill that filled every document it named, from the popup or the
  shortcut, is kept per tab in `storage.session` (`pateat.card-fill-watches.v1`:
  the top document, the fill's ID and its documents' frame and document IDs, at
  most 100 tabs) until its documents' watch must have ended, 10 minutes after
  the fill (`CARD_FILL_WATCH_MS`). A press in the same top document asks each of
  those documents whether it still holds and watches the fill
  (`card.fill.watching`, answered from the document's running and watched fills,
  each asked at most a second, `CARD_WATCH_ASK_MS`, a bound,
  [ADR 0082](0082-waits-on-signals.md)). The question is asked once the fill
  holds the tab's one-fill lock (`CardFillMarker.unless`), so a second press, or
  the popup's **Fill** and a press, can never both pass it before either fills;
  when one does, the popup opens, and when none does (the form was submitted,
  the document left, each input edited by the person or gone, the values taken
  back), the entry goes and the press fills as above. A reload or another page
  is another top document, which the entry never matches.
- When the popup cannot open (`openPopup` throws, as without a focused browser
  window), the badge shows an amber `?` and the tooltip says to click Pateat's
  icon to choose a card, unless the press was for an earlier card still in the
  page (`watching`) whose filled notice is shown: that notice stays.
- The fill's `card.fill` lines carry `via: shortcut`, and the fill's own line
  also `by`, why the card was chosen (`only`, `site-default`, `page-digits`,
  `default` or `last-used`); a press that opened the popup logs a `card.fill`
  line with the outcome `popup` and its reason (`no-section`, `not-ready`,
  `conflict`, `undecided`, `watching`, `page-changed`, `not-a-card`, with
  `:not-opened` when the popup could not open) and the top page's origin as the
  tab's card state names it. They stay on the device like every `card.fill`
  line.

The agent's choices, not confirmed by the owner:

- The badge's marks: `✓` on the login result's green for a card filled, `!` on
  its red for a press that filled nothing, and `?` on the account choice's amber
  for a popup to open by hand; and the notice's place among the badge's states.
- How long a notice lasts and what ends it, as above; a notice of a filled card
  names the card item's name and the hosts, never a value or a digit.
- The command's name, `fill_card`, follows Pateat's **Fill** rather than the
  official `autofill_card`.
- A press reads the tab's state as it is and never starts a judgement: a page
  not judged yet opens the popup, which asks for one, rather than holding the
  press until a call ends.
- An earlier fill from the popup's **Fill** counts for a second press as one
  from the shortcut does, so a press never puts a second card in a page that
  holds one.
- A filled card's notice ends when its vault locks rather than keeping the
  notice and dropping the card's name, so the badge never shows a fill it can no
  longer describe.
- When the popup cannot open for a press whose earlier card is still in the page
  (`watching`), the filled card's notice stays instead of the `?`: it already
  says what the page holds.
- Whether an earlier fill's values are still in the page is asked of its
  documents at the press, rather than kept as a flag the documents clear, so a
  document that went or was frozen counts as holding none.
- A fill refused for a changed page, as not ready, or for an item that is no
  card Pateat may use opens the popup; other refusals are shown on the badge.
- The notice shows a decoded host without its Punycode beside it.
- In a private window the shortcut fills, as the popup's **Fill** does (the
  person's own request), but only once the popup asked about the page there,
  since a page's hint is not sent in a private window.

## Amendment 2026-12-18: card frames inside a frame of the page's site

On [#1300](https://github.com/risu729/pateat/issues/1300) in a real Chrome,
Oracle Cloud's "Add payment method" nests its frames as: the top page of
`cloud.oracle.com`, a frame of the same origin with no inputs
(`/plugins/maui-preact`), in it a frame of `shop.oracle.com`
(`/app/paymentservice/`, the same registrable domain, another origin) with no
card inputs, and in that, once "Credit Card" is pressed, a frame of a third,
other-site origin, likely a payment service's, with the Card Type radio buttons,
the card number, the expiry month and year selects and the CVN. The top page
cannot read the `shop.oracle.com` document, so it never described that innermost
frame, and the popup said the page holds no complete card form.

Decision (owner, 2026-12-18 18:34 UTC, on a decision card after a
subagent-reviewed proposal, option A′): what judges a frame's role is no longer
"only the top page's side" (the decision of 2026-12-11 04:42 UTC, "judge from
the top page only") but "the top page or the nearest document of the page's site
around the frame". A frame of the page's site already gets the card number
directly, as a `same-site` frame, so its own description of the frame element it
shows, its title, ID, name, box and the text around it, is as trustworthy as the
top page's; a document of another site still neither describes a frame nor binds
one. The frame's own text is still never part of its role's judgement. Rejected:
describing the frame of another site through a frame of another site, and
leaving such pages unfilled.

What is built:

- Describing (`describeCardPage` in
  `apps/extension/src/login/card-form-describe.ts`): after the top document's
  description, the worker asks each bound frame whose origin is https, of the
  page's site (`cardFrameOfPageSite`: the page's origin or the same registrable
  domain by `registrableSite`) and not the origin of the document that described
  it (whose frames of its own origin that document walked into already) to
  describe its frame elements too: `card.describe` with `frames`, the most it
  may describe. Only the worker decides which documents qualify; a frame cannot
  know it is of the page's site. Such a document describes its frame elements as
  the top page does (`describeCardFrames`, walking into its frames of its own
  origin), posts each a new nonce, and answers its own inputs too, which its own
  judgement reuses. Its frame elements are asked in turn, down to two levels of
  such documents below the top page (`MAX_DESCRIBING_DEPTH`; the top page, a
  frame of the site, a frame of the site in it). Their frame elements join the
  top page's one request as frames nested in the frame whose document described
  them: one frame ID space per page, numbered after the top page's (`frame:4`
  and on, never a second `frame:1`), `parent` naming that frame (or the nearest
  bound frame of its own origin inside it), the box offset by that frame's box
  in the top page (roughly: that frame's border and padding are not known), and
  at most `MAX_CARD_FRAMES` (16) frames for the whole page. The request carries
  `parent` now, which must name a frame listed before it, so the judge knows
  which frame holds which; the judge's instructions say that a frame with a
  parent is nested inside that listed frame, that its element and the text
  around it come from that frame's document, and that its box is only roughly
  placed (the prompt version, a digest of the instructions, changes with them).
  The binding keeps the describing document (`holder`, with the element's own ID
  there) for the fill.
- Binding: a frame's content script reports a nonce from a trusted message whose
  source is the window of its parent or of any document around that up to the
  tab's top window (the top page and a describing frame of the site both post
  their frame elements directly, those nested in their frames of their own
  origin included), with the message's `origin`, which the browser sets. The
  worker takes a nonce only from a report whose `origin` is that of the document
  that posted it: the top page's for its own, the describing frame's for its. So
  a frame of another site that reads a real nonce posted to it and posts it on
  to a frame inside it binds nothing: that frame's report carries the other
  site's origin.
- Judging: still one AI call per page for the frames' roles. A frame nested in a
  frame of the site is judged from its frame element and the text around it in
  that frame's document; its own text is never read for its role.
- Fill roles do not change (`cardFrameFillRoles`): the outermost frame of
  another site decides, so the card frame is filled only when judged
  `payment-provider`, and the frame of the site stays `same-site`.
- Vouches before a frame's values (`frameVouched`): for a frame a frame of the
  site described, that frame's document vouches for its element
  (`vouchForFrame`, the element and each one around it up to that document shown
  and not clipped, `frameElementShown`), and the top document then vouches for
  that frame's own element, each matched by the reporting frame's document ID
  and the poster's origin. A describing frame's document vouches only for the
  frame elements it last described.
- Kept judgements: a frame's key holds the digest of the key of the frame it is
  nested in, so the top page's description signature changes when a frame
  appears or goes inside a frame of the site, and a frame now right in the top
  page, or in another frame, never takes a role judged for it nested.
- A late frame: the document of a frame of the site asked for its frame elements
  reports a new shown frame element (`card.page` without a hint) as the top
  document does, and the worker starts a look for it while the tab shows the
  page that look was for; the card frame's own hint starts one too.

The safety properties above stay: a misused nonce only drops frames; an opaque,
sandboxed or originless frame is never filled, nor anything inside it; an
`about:blank` or `srcdoc` frame is still not described.

The agent's choices, not confirmed by the owner:

- `parent` goes into the judgement's request, where the request had none before
  (the earlier agent's choice kept it on the device), so the judge can tell
  which frame holds which.
- The frames of one level are asked at once, each told how many of the page's 16
  frames are left, and their answers are taken in page order until none are
  left.
- A frame of the site's origin inside a describing frame of another origin of
  the site (as one of the top page's origin inside `shop.oracle.com`) is asked
  too, depth permitting.
- A frame's report of a nonce is kept by its poster's origin and nonce in the
  frame, and the worker's watch counts only reports of the expected poster: one
  posted from another origin is dropped before the watch's cap of 64 nonces, so
  a frame of another site that posts the frames inside it nonces of its own
  pushes out none of the real ones.
- A frame takes a nonce from any window around it up to the top page rather than
  its parent's only, so a frame inside a describing frame's frame of its own
  origin, which that document posts directly, binds; the poster's origin still
  decides.
- The worker keeps which frames it asked for their frame elements in memory
  only; a restarted worker hears their new frame elements again after its next
  look.

## Amendment 2026-12-19: frames when the browser cannot confirm visibility

On [#1300](https://github.com/risu729/pateat/issues/1300) in the owner's Chrome
(Beta 160 with extensions), **Fill** on Oracle Cloud's "Add payment method"
filled nothing: the card frame's line was `reason: input-hidden`,
`stage: frame`, `check: frame-hidden` (build `89c91fc0`, 2026-12-19 16:00 and
16:15 UTC). A frame's document read whether it shows with the observer's
visibility tracking (`isVisible` of an `IntersectionObserver` with
`trackVisibility`), and in that Chrome `isVisible` was `false` for every
ordinary element of every page checked, with nothing to be seen over them: a
paragraph and boxes of `example.com`, a fixed box at a `z-index` of 1000000, and
a box at 2147483647 placed first in `<html>`; only that box placed last in
`<body>` read `true`. Chrome 156 without extensions, and the cloud Chromium on
`zenn.dev` and `oracle.com`, read `true`. The cause is not known: an extension's
invisible layer, or a change of `isVisible` in Chrome 160. So in that Chrome no
card input inside a frame could ever be filled, while inputs of the top page,
which Pateat checks itself (`uncovered`), could.

Decision (owner, 2026-12-19 17:08 UTC, on a decision card after a
subagent-reviewed proposal, option A, "check again with Pateat's own checks in
each outer document"; the owner had said that an invisible cover is no cover and
should be ignored): when the browser cannot confirm that a frame is visible, its
frame is no longer refused at once; every document around it reads it with
Pateat's own checks instead, the same checks the top page's inputs get. When the
browser reads the frame as visible, nothing changes. Rejected: doing so only
when Pateat finds a layer that draws nothing (option B), which does not help
when the cause is another extension's closed overlay or the browser, and is no
stronger against a page that places such a layer itself; and keeping the refusal
with a note in the popup (option C).

What is built:

- The frame (`checkAndFill` in `apps/extension/src/login/content-card-fill.ts`):
  when the observer's reading of the frame, or of an input against the frame's
  visible part, is not visible but its area alone passes
  (`FrameShown.shown({ area: true })`, `insideFrameArea(..., { area: true })`),
  the frame reads itself by area from then on: its viewport in the tab's view,
  each input whole in the tab's view, nothing in the frame over it. Clipping and
  being out of view still stop it. From the ask for values on, the mode no
  longer changes, so a frame the browser read as visible then is still read so
  while it types, as before. A frame read by area sends with
  `card.fill.authorize` where its inputs lie in its own viewport (`area`: each
  input's or select's box, a radio group's rendered buttons and labels, or all
  of them when none is rendered, and the viewport's size), and once it has
  typed, its answer carries the boxes of the inputs it filled (for a radio
  group, the button chosen and its labels). A frame with more than 48 such boxes
  is refused (`too-many`) rather than sending some. Each input was brought to
  the middle of the tab's view in turn, which can leave an earlier one out of
  it, so before it reads the boxes the frame brings them into the tab's view
  together as far as they fit (`showTogether` in
  `apps/extension/src/page/frame-covered.ts`): the highest box, then the lowest,
  each by the least scroll, which the browser carries to every document around
  the frame.
- The worker (`authorize` and the document's answer in
  `apps/extension/src/login/card-fill.ts`, `frameVouched` in
  `card-fill-frame.ts`): with an area, `card.fill.frame` carries it to each
  document around the frame, innermost first, as the frame's vouches already
  went (the document of a frame of the page's site that described the card
  frame, then the top document); each answers the area in its own viewport,
  which the next one out reads. After a frame read by area answers that it
  filled, the worker asks again with the area of its answer; a refusal, or an
  answer without an area, fails the document (`input-hidden`) and every document
  holding values is told to take them back (`card.fill.clear`), as when another
  document fails.
- Each document around the frame (`vouchForFrame` and `frameChainShown` in
  `content-card-form.ts`, `frameAreaShown` in
  `apps/extension/src/page/frame-covered.ts`) reads each frame element from the
  one it described up to itself, through the frames of its own origin between,
  as before (`frameElementShown`), and with an area also:
  - neither the frame element nor an element it is drawn through (in the flat
    tree, as for an input of the top page, so the shadow tree around a slot
    counts) has a `transform` other than a 2D translation, a `rotate` of an
    angle other than zero, a `scale` other than 1, a `translate` along the third
    axis or an `offset-path`, nor is an SVG element, as a `<foreignObject>`
    whose drawing's `viewBox` scales the frame while every computed transform is
    `none` (`transformed`), nor has any `filter` or a `mix-blend-mode` other
    than `normal` (`filtered`); an opacity under 0.5 was already refused;
  - the frame element's content box (its border box less its borders and padding
    at its CSS zoom) is the frame's viewport at that zoom, within a pixel either
    way (the zoom in pixels when it is over 1), as the viewport's size is a
    whole number of pixels (`resized`): a frame element scaled by other means,
    or resized by the page after the frame read where its inputs lie, which
    would move them elsewhere, is refused;
  - each box, moved into this document's viewport by that content box and scaled
    by the zoom, is at least 8 pixels each way (`tiny`), has a part and at least
    one of the points an input's cover check reads (`probePoints`) in this
    document's viewport less its scroll bars (`out-of-view`; the root element's
    client size in a standards-mode document, the window's inner size in a
    quirks-mode one), and is read at those points by the same rule as an input
    of the top page (`uncovered`) against the frame element: anything that draws
    there over it refuses it (`covered`), an image, a video or a frame included;
    an element that draws nothing there, such as a transparent layer over the
    whole page that lets clicks through, and another extension's closed overlay
    are not counted.
- When the reading after the typing refuses the frame, the worker sends it
  `card.fill.clear` at once, without waiting for the other documents' answers,
  and once more with the others' when the fill ends.
- Logs: a refused frame's `card.fill` line names `stage: frame`, the check
  (`covered`, `transformed`, `filtered`, `resized`, `tiny`, `out-of-view`,
  `frame-hidden`, `too-many` when the frame had too many boxes to send, or
  `unvouched` when a document did not answer, answered without the area, or
  another frame reported the nonce) and, new, `around`: the document that
  refused it, `top` or `frame-1` (a frame of the top page), `frame-2` and
  deeper. A refusal before the values keeps the reason `not-authorized`; one
  after the typing is `input-hidden` with how many inputs were given values
  (`typed`).

What this weakens: the browser's visibility tracking reads every cover it draws,
whatever made it, while Pateat's checks read only what they model. A page can
make `isVisible` false by itself, with any cover the browser sees, a layer that
draws nothing included, and the frame is then read by these checks instead. So
in every Chrome, not only the owner's, a page can have a card frame's covers
checked at the level of the top page's inputs and no more, and the checks' known
gaps listed in the
[implementation of the popup's Fill](#implementation-of-the-popups-fill) apply
to each page around the frame. Among them: the page's own closed shadow root
attached right under `<body>` or `<html>`, which is read as another extension's
overlay and judged by its host's own style alone, so what it draws over the
frame is not counted; text shadows; a `drop-shadow()` filter's shadow past its
element's box; and custom scrollbars. As before, these checks are defence in
depth: the page's own scripts can read what is typed, and a page set on hiding a
frame can still do so. In the owner's Chrome a cover that does draw something,
as the checks model it, would still stop the fill, and its line then names the
document that found it.

The agent's choices, not confirmed by the owner:

- `mix-blend-mode` other than `normal` counts as a filter, as a blend can hide a
  frame as fully as a filter.
- The boxes are scaled by the frame element's CSS zoom, and its content box must
  be the frame's viewport at that zoom, so a CSS `zoom` around the frame moves
  them correctly and any other scaling, or a resize since the frame read them,
  is refused; a frame's own report of its boxes is trusted, as the frame is the
  document the values go to.
- A frame inside an SVG drawing is refused whatever the drawing's `viewBox` or
  transforms, as such frames are rare and the drawing's scaling is not in any
  style the check reads.
- The second reading runs in the worker once the frame answered that it filled,
  rather than in the frame between its typing and its answer, so the end-to-end
  test, in which the test stands for the worker, can read it too; a cover found
  then takes the values back as another failure does. The frame answers once the
  page first reacts to the typing or 500 ms passed, and the documents around it
  are asked one after another within the fill's bound; so the typed values stay
  in the frame from the typing until that refusal's `card.fill.clear` arrives:
  past that wait, as long as those documents take to answer, at most until the
  fill's 15-second bound and the second of grace after it.
- Every input's box must lie partly in each document's viewport when it reads
  them, so a frame whose inputs do not fit in the tab's view together, as a form
  taller than the view, is refused (`out-of-view`) when the browser cannot
  confirm it visible; one whose inputs fit is scrolled so they all show before
  each reading.
- A frame the browser reads as visible sends no area, and the documents around
  it read only what they did before, as the owner's decision leaves that case
  unchanged.

## Amendment 2026-12-24: the cards the card section leaves out

The owner decided this on 2026-12-24 at 14:16 UTC, while looking into
[#2085](https://github.com/risu729/pateat/issues/2085). Without knowing which of
the popup's lists left out cards on EPOS Net, the owner chose one line under
each list, so this one gets it as well as the card detail list of
[ADR 0061](0061-personal-details-during-a-login.md#amendment-2026-12-24-the-cards-a-card-details-list-leaves-out).
Under its cards, the popup's card section counts the card items it leaves out,
by reason, as that ADR's amendment does. The line names no card and reads no
value. Example: "Cards not listed: 2 with no card number saved."

The section lists the cards of every open vault, so it has no
`other-account` count. Its reasons are:

- `no-value`: the card number is empty.
- `not-used`: Pateat's settings do not use the card.
- `review`: the card waits for a review.
- `vault-stale`: the card changed after the device read the vault.
- `more`: the card is past the section's first 100.

The section does not count:

- a card in the trash, archived or quarantined;
- a card of a vault whose settings cannot be told;
- a locked vault's cards. The section says `vault-locked` only when it lists
  no card at all, as before.

## Amendment 2026-12-25: a code sent to the person after the login

Status: decided by the owner on 2026-12-25 (12:08 UTC, decision card "how far
Pateat handles a mailed or texted code that a page asks for after the login",
option "Fill only, automatically": "The code goes in automatically and no button
is pressed. A page that reads as a transfer or an order waits for the popup's
Fill."). Implemented; the first check on a real site typed nothing and changed
the rules [below](#after-the-first-check-of-a-code-after-the-login-2026-12-25),
which local tests with synthetic pages cover. Amends
[ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-wait-that-belongs-to-no-login),
whose waits belonged to logins only.

Context: a site may ask for a code sent by email or SMS after the login is done,
as SBI Securities does to register a device. The login's own wait has ended by
then, and delivery 3 left every code input to the person.

Everything below is an agent's choice, not confirmed by the owner. It runs on
the device by the page's own words and inputs: no recipe, no model call and no
site's name takes part.

**Where.** In the tab's top document, with a paired service, on a page whose
**Verification while signed in** is `fill`, on a site neither paused nor
excluded, while no login, SSO flow or account switch runs in the tab. A code in
a frame stays the person's, as a payment's frame cannot see the amount around
it. A private window follows its own setting.

**Whose code.** The first of these that holds, and otherwise nothing:

1. the tab's confirmed login of the page's origin;
2. the tab's confirmed login of another origin of the same registrable site,
   when its item also matches this page, as SBI signs in on a host of its own;
3. in a tab without a login of the origin, the account the page shows, or its
   only matching account when the page also shows a signed-in marker or has a
   `confirm` recipe on its path.

An item that asks for the master password leaves the code to the person. When
another document than the one the wait started in shows the field, the account
is found anew there, and the wait ends unless it is the same item of the same
connection.

**Which field.** The page's one empty code input or split code, of at least four
characters where the page declares a length, that Pateat can name with a target
of its own. An authenticator app's field never counts here; the page's recipe
fills it since the
[amendment of 2026-12-31](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press).

**When the wait starts.** The service gives a code only to a wait that stood
before it came, so the wait starts as early as something says so:

- beside the person's press of a control whose own text names a code and sending
  it (`sendsCodeLabel`); such a press also replaces a wait still empty. Beside a
  typed code a form's submit button counts only when its text asks for a code
  (`asksForCodeLabel`), as 「認証コードを再送する」 does, since 「コードを送信」
  may send the typed one;
- beside the first press, or Enter, on a page that led to a code page before, or
  on a verification page
  ([below](#after-the-first-check-of-a-code-after-the-login-2026-12-25));
- when a code field shows whose page says the code was sent.

After a press the page need not say that the code was sent, but its words or its
input must still name a one-time code. The press itself is the person's: Pateat
neither holds nor makes it. The badge and the popup show the wait once the field
shows. The device keeps the origin and the redacted path of each page that led
to a code page, at most 100, with no button or text, and none of a private
window.

**When it ends.** The code is in, the person types into the field or presses
**Stop waiting**, the wait expires, the field's document is replaced or its path
changes, the third later page of the tab shows no field, the tab closes or
leaves the site, the site is paused, excluded or set to `off`, the vault no
longer gives the item, or a login of the site starts. A change of the settings
or the vault that leaves the page and its item alone ends nothing, also not a
registration under way; for a page's only matching account, that account is
looked up again and must be the same item. A field that goes away while its
document and path stay, as when the page draws it anew, only hides the wait
again until a field shows; a code that comes meanwhile is kept for it. From then
on the wait ends as one the person does not see yet. A page starts one automatic
wait per document and path; after it only a press that names sending a code, or
a new document, starts another. Going back to a document that the browser kept
starts none: the last 10 documents of a tab that had one are remembered until
the tab closes. One wait stands per site in the browser: a press in another tab
takes it over, but the first press of a leading page only while no page asks for
its code and none came; a field that merely shows does not. None starts while a
login of the site waits or registers its wait. A worker that restarts loses the
wait and a code already given to it, of which it leaves a notice; the page then
reports its field again, which may start a new one.

**The fill.** The page, account and settings are read again. A code sent to
another address than the item's username, or an item whose username cannot be
read, fills nothing and leaves a notice; an address that cannot be compared, as
an SMS's number, is filled as in a login. Pateat then types the code and does
nothing else: no click, no Enter, and no choice whether the site remembers this
browser. A page that submits by itself once the code is in counts as filled. No
sender is learned, as no login's result confirms the code.

**Pages that may move money.** The press described here is gone since the
[amendment of 2026-12-31](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press):
the code is typed there as on any other page. What counts as such a page still
keeps a login from starting there. The page shows an amount (`pageShowsAmount`),
or its title, first-level headings, the headings and texts near the field, or a
button beside it, name a transfer, payment, application, order, purchase,
withdrawal, incoming payment, refund, direct debit or sale (`codeMovesMoney`).
Words that the sign-in page of a shop, a broker or a charity says of the site
itself, as "buy", "trade", "deposit", "donate", an exchange of a currency or an
asset, 積立, 寄付 and 両替, count here alone, so that they refuse no login that
starts at a code page (ADR 0049). Words of a change, as 変更, 削除 or "change",
do not count. This is read when the field shows and again in the task that
types. The service gives a code once, so the wait runs there too, but the code
stays in the worker's memory, and the worker stays up (`keepAlive`), until the
person presses **Fill the code** in the popup or the wait ends. The press is for
that field, document and path only, and may come before the code; when the page
then shows another field in its place, the person is asked again. Once a field
of the wait was on such a page, each later one of the wait asks for the press
too. A code never asked for is dropped with a notice.

**Beside
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler).**
A path with a `sent-code` handler at which a login may start stays that login's,
which presses the button, as the owner decided on 2026-12-24. This rule serves
that path only when the page asks for more than a sign-in, which that login
refuses.

**Limits.**

- The first visit can lose the race when no button names sending a code, as
  「確認し手続きへ進む」 does not, and the page is no verification page: the
  code may come before its page shows.
- An amount shown for another reason counts as money (since 2026-12-31 this only
  keeps a login from starting there), and words of money in an
  image, a frame or another language are missed.
- A code that the site sends for something else while the wait stands can be
  taken for it.
- A username that is no email address cannot be compared with the recipient.
- A wait that stands on a page's only matching account ends when another
  document shows the code's field with neither a signed-in marker nor a
  `confirm` recipe on its path, as the account is found anew there: that code is
  the person's.

### After the first check of a code after the login (2026-12-25)

SBI Securities asks for the trading password on `/repww011` and, at the press of
「次へ」, answers on the same path with a page that asks for a mailed code: one
`<input type="text" name="authCode">` without `autocomplete`, and
「閲覧」. In the owner's Chrome (14:43 UTC, `e6566fc5`) the password went in and
the code's field stayed empty. The log had only the verification's
`confirm-fill` and `confirm-fill-stopped` for the code's page.

A test of that order of events shows that the stopped fill keeps no code from
being typed. Reading the page's shape found these gaps instead:

- An input counted only by its `autocomplete`, its numeric kind with a length,
  its own label or its placeholder. This one has none of the first two, and
  without a label or placeholder of its own it was no code's field at all.
- 「次へ」 names no code, so a wait could start only once the field showed. A
  code mailed at the press may arrive before that, and is then given to no wait.
- The page that led to the code was not remembered, since it has the path of the
  code's page.

Decision (agent, 2026-12-25, so that the owner's rule above is reached; not
confirmed by the owner):

- Where the page marks no input as a code's, a text, tel or number input that it
  only names one counts too: by the text that labels it by layout, as the header
  of its table row, or by its `name` or `id` (`namedAsCode` in
  `packages/contracts/src/code-step.ts`). No such input counts where any text
  that labels it, by itself, by layout or as its placeholder, names something
  else (`namesOtherValue`): a member number, a postal or ZIP code, a coupon, an
  invitation or a booking. By its `name` or `id` alone it counts only where each
  such text names a one-time code, or says no more than the code's format or how
  it came, as 「半角数字」 (`allowsCode`); any other label refuses it, known or
  not. A short numeric input counted before, and only a label that names another
  value refuses it. A `mailCode` alone names no code, as it may be a
  postal one. As before, the page's words must name a one-time code, only a page
  that says the code was sent starts a wait, and an authenticator app's field
  never counts. Only a page after the login is read so, not a login's own code
  page.
- An input for the characters of a picture, as a CAPTCHA's
  「画像に表示されている認証コード」, takes no code, whatever its label or name:
  where a text that labels it, its description or its name says so, or where a
  sentence of the page asks for them and the page does not say that a code
  was sent. One marked
  `one-time-code` counts as before.
- A short numeric input whose name says something else, as `quantity`, is a
  code's field only beside words of a code.
- Beside a field that is marked or named, a short numeric input that nothing
  names is ignored where it is clearly another's: its name says so, as
  `stockCode`, or it stands in another form with no word of a code near it, as a
  search in the page's header. Any other one still makes the page ambiguous, and
  nothing is typed.
- The first press that sends a verification page's form on starts a hidden wait,
  as on a page that led to a code page before. A verification page has a
  `confirm` or `unclear` recipe on its path: it is a check after the login, and
  a site may add a mailed code as its next one. The press is on the recipe's own
  button, also where that is a link, on a submit button of the form that holds
  the recipe's fields, or Enter there. A button that goes back, cancels, closes
  or signs out (`goesBackLabel`) starts none, here or on a page that led to a
  code before; there any other button counts, also where the page has such a
  recipe.
- A page is remembered as leading to the code page also on the same path, unless
  it showed a code's field itself, as the code's page before a reload did.
- A page on a verification recipe's path that shows none of the recipe's fields
  but showed a code's field is the code's page: its fill ends without a status
  or a log row, where it said that it stopped. A page that shows one of the
  recipe's fields is the verification page as before, also beside a code's
  field, and the popup's **Fill** still says that nothing went in.

Not chosen: starting no fill on such a page, because what it shows is known only
once it is drawn, and the two do not hinder each other.

**The declared length.** A text or tel input that is marked or named as a code's
counts with any `maxlength` from 4 up, also 12 or 20, and without one
(`takesConfirmCode`): what an input is called says more than its limit, and the
page's words are still needed. An input that is only numeric counts as a login's
code page reads it: with a `maxlength` of up to 10, or as a `type="number"`,
which has none. A numeric one with `maxlength="12"` that nothing names takes no
code. Whether the site's field declares a length was not read. Not yet checked
on the site again.

**What a wait of a first press costs, and when it ends.** Most verification
pages are followed by no code. While such a wait (`confirm-known`) stands, the
service gives it any code that comes for the site, and gives it once: a code the
person asked for elsewhere, as on another device, would go to a wait nobody
sees. So it ends as `no-field` once the person went on by themselves past a page
without a code's field: they press a button or a link, or Enter, on such a page
(`settled`, said once for each path), and the tab then shows the next one. The
page itself does not end it. That a page loaded, shows a link and shows no field
is no sign, as a page drawn by a script shows its header first and its field
later, and no event tells that it is done. So a wait stays, up to its expiry, on
the first later page while the person stays there. These do not count: a page
that a script or a `<meta http-equiv="refresh">` sends on, as nobody pressed
anything on it, or a press beside such a `refresh`; and the verification page
shown again, or another page whose press may lead to a code. The bound of the
third later page holds beside this, and alone for a wait beside a press that
names sending a code, which does say that one comes.

A code that was given to a wait which then ends unseen leaves the notice that
any ended wait leaves. That holds for a wait that a stopped worker left too:
each live wait's site, channel and kind are kept with its ID in
`chrome.storage.session`, and the next worker, which removes them from the
service, keeps a notice where the service answers that it had given a code. A
code that was handed over is recorded as read before anything can type it, and
is never told of: the next worker cannot know whether it was typed.

**A press the worker does not expect yet.** A page may go on the moment its
button is pressed, before the worker answered its announcement. The top document
therefore listens from its content script's start and reports a press that names
sending a code at once. The worker takes it once the document's admission
recorded it, or, when the tab showed the next page meanwhile, by what the
browser named as the sender and the document's announcement. Every rule of
"Where" and "Whose code" still holds for the pressed page, the tab must still
show the same site, and the page that asks for the code is checked on its own
before anything is typed. In a frame nothing is reported.

Limits of these rules:

- On the first later page the wait takes any code that comes for the site until
  the person goes on or it expires, and through the next page too where they
  leave by the address bar. They learn of such a code only by the notice.
- A page in between on which the person presses something, and whose next page
  asks for a code, ends the wait. That code is then the person's, unless its
  page starts a wait in time; the next visit starts one at the page in between.
- A worker that stops after a code came and before it was typed, as while the
  code waits for its field to show again, leaves no notice of it.
- A CAPTCHA that no words or name tell, only its picture, is not noticed.
- The content script runs once the document is idle. A press before that is not
  heard, and the wait starts only when the field shows.
- The first press on a verification page needs the worker's answer, which names
  the recipe's targets; one before it starts no wait.

## Amendment 2026-12-25: the card chosen once fills a card verification form

Some card issuers ask a signed-in person for the expiry date and the security
code of the card they already know, before showing an account's page. Pateat
treated that as any card form: the popup's **Fill** needed a card number's
input, so it offered nothing there.

The owner decided this on 2026-12-25 at 12:08 UTC, on a decision card, choosing
"Automatic after choosing once": "Only the first time you choose the card in the
popup. From then on the two values go in automatically; the card number and the
button are never touched." The card also said that this is an exception to the
rule of 2026-12-11 that opening a page never fills a card, for the one card
chosen per site. Everything below is an agent's choice within that decision,
tested on synthetic pages only.

### Which page

- A _card verification form_ is a page whose top document holds exactly one
  expiry date (whole, or a month with a year) and one security code in one form,
  and no card number, name or brand, beside no frame judged `payment-provider`
  or `unclear` (`cardVerificationForm` in
  `packages/contracts/src/card-form.ts`). A page that asks for the code alone
  never is one: shops ask for it beside a saved card.
- The card judgement answers a third thing, `purpose`: `verification` when an
  issuer or an account the person signed in to asks for the card to check who
  they are, `payment` when the card is charged or saved to be charged, else
  `unclear`. Only `verification` is ever filled by itself. This adds no call: it
  is one more field of the same answer. The device's kept judgements move to
  `pateat.card-forms.v2`, so pages are judged once more.
- A `purpose` holds only for a page that says the same of itself: it is kept
  with a digest of the title and headings the description carried
  (`pageMeaning` in `apps/extension/src/login/card-form-cache.ts`). When the
  form asks for these two values alone and that digest differs, the page is
  judged again, also in the same document, and where no call may be made its
  purpose is `unclear`. A page that asks for a number is not judged again for
  its title.
- The answer is a strict schema on both sides, so the service and the extension
  are released together. Until an installed extension updates it refuses the new
  service's answers, and pages without a kept judgement get no card **Fill**;
  nothing wrong is filled.
- The page is checked on the device too, right before the values are asked for
  (`namesPayment` in `apps/extension/src/page/card-payment.ts`). It refuses when
  an amount shows anywhere, or when the title, a shown heading, the form's text
  or a button that may send it names an order, a payment, a purchase, a cart, a
  booking, a gift, a subscription, a cash advance or loan applied for, a
  transfer or a charge. Where the form has a shown submit button, its own
  buttons are read; a form without one, or inputs without a form, may be sent by
  any script button of the page, so every shown one outside its navigation, and
  outside the page's own header when that does not hold the inputs, is. The
  header of a dialog, a section or the main part is no such header.
  変更 (a change) does not count, as an issuer may ask for the two values before
  one. Only that flag leaves the page. A shop's step that asks again for the
  expiry date and code must pass this check, the judgement and the login below.

### Whose card

- The page belongs to the tab's confirmed login (`hasConfirmAuthentication`,
  [delivery 3](#implementation-of-delivery-3)) of its origin. Where the tab has
  no login of that origin, it is the only confirmed login of the registrable
  domain, when its item matches the page's URL. With none, or with two accounts,
  nothing is automatic. A login of the page's own origin that is not confirmed
  gives none. Since
  [2026-12-26](#amendment-2026-12-26-the-kept-card-in-a-tab-where-no-login-ran)
  a tab without a login of the origin takes the account the page tells.
- The choice is kept as the two links of
  [ADR 0061](0061-personal-details-during-a-login.md#the-link-to-the-value),
  `card-expiry` to `card.expMonth` and `card-code` to `card.code`, for that
  login item and the page's origin. So two logins of one issuer keep a card
  each, links confirmed during a login count here, and links kept here serve
  later logins. The card must be in the login item's vault account. The two
  links must name one card this device may use.

### The popup

The card section shows for such a form, unless `confirm` or `personal-details`
is off there. The first time it says what the page asks for, lists the cards,
and says under **Fill**: "Next time, Pateat fills these two by itself for
{login}. It never fills the card number or presses the button." That line is
left out while the chosen card asks for the master password. **Fill** fills,
replacing what is there, and keeps the card when the page was judged
`verification` and names no payment, the login is known and the card is in its
account. Otherwise it fills once and one line says why the card was not kept.
Later the section says "Filled from {card}" with that card chosen. Another card
and **Fill** replace both links, unless that card cannot be kept: then the card
kept before stays, and the line says so ("Pateat keeps {card} for next time:
..."). **Stop filling automatically**, or for a card with a re-prompt
**Stop choosing this card**, removes them. Default cards have no part in this
([amended later that day](#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai):
the site's default card is the first an automatic choice looks at),
and the card shortcut opens the popup (`verification`).

### The automatic fill

It runs once per document and path, and once a page of the site was given the
values for a login it runs no more for that login in the tab, until a new login
there ([2026-12-26](#amendment-2026-12-26-a-card-that-is-sure-needs-no-click))
(`pateat.card-verifies.v1` in `storage.session`, kept before the page is told
anything, and before it is given a value), when a look at the
page ends, when a login of the tab is confirmed, and when a confirmation fill
ends (`apps/extension/src/login/card-verify.ts`).

- It makes every check the person's **Fill** makes, and needs `confirm` to be
  `fill`, `personal-details` not `off`, a site that is allowed and neither
  excluded nor paused, and no private window that automatic login is off in.
- The command names an expiry date and a security code only: its schema admits
  no other field, and the worker never reads `card.number` for this form. Since
  a
  [later amendment](#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from)
  it may also name the input for a bank account's last four digits.
- All or nothing: a value in any input, or a select whose first choice was
  changed, stops it (`not-empty`), and so does a card input that the judgement
  did not name (`other-input`).
- A card with Bitwarden's re-prompt is never filled by itself, and no window
  opens for it. The popup's **Fill** asks for the master password every time.
- It yields to a running login, a confirmation fill, an account switch and a
  press in the popup: it does not start, or gets no value, while one holds the
  tab. Only a press of the popup's card **Fill** while it runs has it take back
  what it typed; another press then leaves the two values in the page.
- Pateat presses nothing.
- The values count as sent from the moment the page is given them, by itself or
  for the person's **Fill**, whether or not a submission is seen: a page may
  send its form by script once the code is complete, or from an element that
  looks like no button. So a refused code is never typed again by itself in that
  tab, and any later form of that login there, also after a plain reload, needs
  the popup's **Fill**, also after Chrome gave the tab a new ID, until a new
  login there. A fill that
  stopped before that moment, as with `payment-page`, sent nothing and does not
  count.

A confirmation fill never puts the account's password into an input that the
page's card judgement names a security code, since a masked one looks like a
password input. It asks the page itself (`card.code`) whether an input it fills
is the judged one, and stops with `card-code`. An input whose own texts name a
card's security code (`cardCodeHintInput`) waits for the judgement of its page,
15 seconds at most, and counts as one when none comes. Any other input waits for
nothing.

### When the site refuses the values

After a fill, the page tells the worker that the filled values were submitted:
by the form's `submit`, a press of a button that sends them, or Enter. A
`submit` event that a script made up counts only once the person pressed
something in the page. Values the person edited are not reported, and an edit
after the submission ends the watch: what the site answers then is about the
person's own values. The card
counts as refused when the tab's next document asks for the two values again on
a page of the site, when the same document does on its next path, or when it
empties, marks or replaces the filled inputs (`content-card-submit.ts`). Emptied
or replaced ones count only while the page still shows every input of the form:
one it reuses for a mailed code, once it accepted the card, asks for no card.
Documents are counted as their content scripts announce themselves, never by
Chrome's `loading` events, and a changed query or fragment is no other page.
Inputs already empty at the first frame after the submission do not count, as a
page may empty them while it sends them, and neither does an alert alone. When
no submission was seen, a form that asks again may be a reload: the links stay,
and the form is left to the person's **Fill**.

A refusal removes both links at once (`detail-refused`, as ADR 0061's
[refused values](0061-personal-details-during-a-login.md#refused-values)), also
where the write fails, and the popup says "The site asked again. Check the card
in your vault, then fill." When no login was known while the person filled the
form, the links are those of the login the page belongs to at the refusal, or
once one is confirmed in the tab. A card chosen again after the removal, as in
another tab once the vault's card was corrected, stays.

A form that comes back only after another page, as one that says the request is
being processed or an error page with a link back, may or may not be a refusal.
So may one in a new document after a single-page site moved on to another path
without the form, which the filled document tells (`card.fill.left`). The card
stays, and the popup shows it for the person's **Fill**.

Known limits: a site that asks for the same two values twice in a row although
it accepted them counts as a refusal, and the person chooses the card again. So
does a single-page site that takes the values and shows its next page on the
same path, or only hides the form, when its next document asks for them. A tab
whose page was given the values once needs the popup's **Fill** at its next
check, also after a reload; a new tab or a new login there does not. A site
that never tells of a wrong code in one of these ways, or whose submission was
not seen, would get it again at the next visit in another tab. A card refused
while no login was known loses its links for the login confirmed next in the
tab, even where that is another one than the person had signed in to by hand:
the popup then asks for the card once more.

### Logs

`card.fill` lines of an automatic fill have `via: auto`, and a refusal has a
line with the outcome `refused` and the reason `asked-again` or `in-place`. They
stay on the device and never hold a value, a card's name or an account.

A bank account's last four digits, which some of these pages ask for too, were
left out here; a
[later amendment](#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from)
adds them.

## Amendment 2026-12-25: an input that a gradient mask fades at its end

**Problem.** On Yahoo! Shopping's new-card form
([#2410](https://github.com/risu729/pateat/issues/2410)) the popup's **Fill**
put nothing in (the owner's Chrome, 2026-12-25 12:30:29 UTC, `input-hidden`,
`stage` `show`, `input` `card-code`, `check` `mask`). The site's text field has
an eye button at its end, and its stylesheet fades the last 18 pixels of the
input under that button while the input has no focus:
`mask-image: linear-gradient(90deg, #000 calc(100% - 18px), #0000)`. The check
refused an input drawn through any mask image, and one refused input stops the
whole fill.

**Decision** (by an agent). A mask that is one `linear-gradient()` along a side
of the box is read (`maskedBox`, `apps/extension/src/page/card-mask.ts`). The
longest stretch that it leaves fully opaque cuts the input's box as an
`inset()` clip does, so what is left must still be at least 8 by 8 pixels, lie
in view at its centre and be uncovered there. What the gradient only fades
counts as hidden. This holds for the input and for each element it is drawn
through in its document.

Clicks reach an input where a mask hides it, so the cover check, which finds a
clip read wrongly, does not find a mask read wrongly. The mask is therefore read
only while its box surely has the mask's own size and direction: the masked
element and all it is drawn through are moved at most (no scaling, turning or
mirroring), lie in no SVG drawing, and the masked element is one that does not
break over lines.

Every other mask still refuses the input: a slope, a repeating or radial
gradient, an image, several layers, a colour other than `rgb()` or `rgba()`, a
hint between two colours, a size, place, origin, clip or mode of its own, a box
image, and a gradient that leaves no opaque stretch. So does any mask on or
around a **frame**: a frame's own reading of what shows does not see a mask of
the page around it, so the part it leaves could not be compared with the input
inside.

An independent review of the first version found that a scaled, mirrored or
wrapped element could pass with next to nothing of the input visible; the rule
above came from it.

Tested with synthetic pages in Chromium; the mask is the one in the site's
public stylesheet. Not yet checked on the site's own form.

## Amendment 2026-12-25: a card form whose inputs only numbered ids name

**Problem.** On JP BANK CARD's page that checks the card before a change
([#2383](https://github.com/risu729/pateat/issues/2383)) Pateat offered no card.
Its inputs are named only by ids such as `vp-view-VC8403-001_RS0001_month`. A
payment page's description used no `id` or `name` with four or more digits in a
row, as an account number may be in one, so the expiry date's and the security
code's inputs were left out, and the service refused the page as incomplete
(`incomplete-observation`, 2026-12-25 17:40:45 UTC, build `268d754`). The same
form asks for 「お支払い口座の口座番号下4桁」, and the local payment check read
支払 in it, so an automatic fill would have stopped there too.

**Decision** (by an agent, not confirmed by the owner; synthetic pages only).

- Where nothing else names an input that hints at a card, that input and the
  others nothing else names keep such an `id` or `name` on the device, which
  fills by it. Never one that holds an address or may be a token. On any other
  page such an input is left out as before: its number may change with every
  load, and each would call for a new judgement. A page that renumbers the card
  input itself on every load does call for one each time, within the limits of
  the kept judgements (8 per path an hour).
- Before the request leaves the device, each run of four or more digits in an
  `id` or `name` is replaced by `[number]` (`maskedCardFormRequest` in
  `packages/contracts/src/card-form.ts`), also when the device calls the model
  with its own key. Two inputs alike once hidden get `.2`, `.3` and so on. The
  answer names inputs by their number in the description, so nothing else
  changes. The device's kept judgements hold the locators as they are.
- The number of the account a card is paid from (お支払い口座の口座番号, as one
  run of text) names no payment. Any other 支払 on the page still does, such as
  お支払い口座から引き落とします.

Not changed: the other descriptions of a page after a login, whose fields with
such ids stay left out.

## Amendment 2026-12-25: a card chosen by its name or by the AI

**Problem.** The person had to choose the card once in the popup before a
[card verification form](#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)
filled by itself, although the names usually say which card it is
([#2383](https://github.com/risu729/pateat/issues/2383)).

**Decision** (owner, 2026-12-25 17:46 UTC, on a decision card: "Let the AI
choose too when no name matches"). The first card is decided on the device by
name: the login item "JP BANKカードWEB" on `www.jp-bank-card.jp` uses the card
item "JP BANK ALente (Visa)". When the names decide nothing, the card items'
names are sent to the AI, which chooses, and the names stay in the request log
for a year. The person is asked in the popup only when neither decides.

This is an exception to the rule that no vault item's name goes to a model
([ADR 0061](0061-personal-details-during-a-login.md#amendment-2026-12-25-item-names-sent-to-choose-a-card),
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-25-item-names-sent-to-choose-a-card)),
and holds for this question alone. Everything below was chosen by an agent, not
confirmed by the owner.

### When a card is chosen without the person

Only for a form the automatic fill would fill if a card were kept, with every
one of its checks. No card is chosen for a login item and page origin once a
card was kept for them, the site refused one, the person pressed
**Stop filling automatically**, or they filled one themselves; not even after
that card's links are gone. Nor does the AI choose one once a chosen card's
values were given there twice ([below](#how-often-a-guess-is-made)). The device
keeps that (`pateat.card-picks.v1` in `storage.local`, by a SHA-256 digest of
the origin and the login item, the newest 1,000). Another device learns it from
the links it sees, so a stop made elsewhere before this device ever saw a link
is not known here.

The first of these that applies decides, among the cards of the login item's
vault account:

1. **The site's default card**, set by the person. One that cannot be filled
   now, or is of another vault account, decides that none is chosen. The default
   for all sites has no part, since it says nothing of the issuer.
2. **The name**, on the device (`namedCards` in
   `apps/extension/src/login/card-name.ts`).
3. **The AI**.

A card can be filled when it is active, allowed by the item and field limits,
not quarantined, asks for no master password, and has an expiry date and a
security code. While the vault is locked none is chosen.

### The name

A phrase counts when the page's host and the login item's name both hold it. The
card item whose name holds it too is the one, when it is the only one.

- Texts are compared in NFKC and lower case, in whole words. A word ends where
  the script changes, so "JP BANKカードWEB" is `jp`, `bank`, `カード` and `web`.
  Words written as one on one side match words written apart on the other.
- Words that name no company end a phrase: such as card, web, net, online,
  member, カード, 会員 and ログイン. A few say too little alone but count beside
  another word: such as bank, JP, 銀行 and a card's grade (gold, ゴールド). Both
  are short lists per language and name no site.
- Only the longest shared phrases count: with "zentora bank" shared, a card of
  another bank or another card named Zentora is no match.
- A phrase made only of card network names (Visa, Mastercard, JCB, American
  Express, Diners Club, Discover, UnionPay, 銀聯 and their Japanese spellings)
  and grades (gold, platinum) decides nothing, as many issuers' cards hold one:
  "My JCB" on `my.jcb.co.jp` names no card "楽天カード JCB". A part of such a
  name, as "american", is a word that says too little alone.
- A card whose name says another kind of company than the host and the login
  item's name do may be a sister company's, so it decides nothing: "Rakuten Bank
  デビット" for the login "Rakuten", and "Rakuten Card" where the host or the
  login names the bank. The kinds are a
  bank, a trust, a Japanese credit union (such as 信用金庫), securities,
  insurance, finance and pay, by short lists in English and Japanese
  (`companies`), also at the end of a longer word
  (信託銀行). "JP BANK ALente (Visa)" stays the card of "JP BANKカードWEB",
  which holds BANK too.
- The host is read without its public suffix, and an internationalized one in
  its own script. The page's title, headings and text are never read, since a
  page could steer the choice with them.
- A card that cannot be filled now still counts as a match, so an ambiguous name
  decides nothing. If any match is such a card, nothing is filled and the AI is
  not asked. This leaves out a match that may be a sister company's.

### The question to the AI

Asked when no card, or more than one that can be filled, matches by name, and
when a match may be a sister company's.

- **What is sent** (`POST /v1/card-choices`): the page's origin, of which the
  model is told the host, the login item's name, and the names of the cards that
  can be filled, as `c1`, `c2` and so on in the order of their names. No path,
  title or text of the page, and no card's number, brand, last digits or item
  ID. In every name each run of four or more digits becomes `[number]` and each
  email address `[email]` (`maskedItemName`), on the device; the service refuses
  a request that shows either.
- **When it may be sent**: under the conditions of the card judgement: an https
  page of an allowed site that is neither excluded nor paused, **Other
  personal-detail forms** not off, no private window that automatic login is off
  in, and a paired service or the device's own key.
- **The answer** is one of the IDs or an abstention: `ambiguous` when two fit
  equally, `no-match` when none clearly is of that issuer, also when there is
  only one card, `unsafe-instructions` when a name tries to instruct it. Names
  are untrusted data to the prompt. The service and the device both refuse an ID
  that was not sent, and a choice between two cards whose names read the same
  counts as an abstention.
- **How often**: the device keeps the answer, also an abstention, by a digest of
  the login item, the origin, the names as sent and their items, so the same
  question is asked once. A question that got no answer is asked again only for
  another document or path, also after Chrome stopped the worker: the document
  and path are kept before it is asked (`pateat.card-choice-asks.v1` in
  `storage.session`, by digest, the newest 256). More than 100 cards are not
  asked about.
- It has a model role of its own, `card-choice`, on the three paths of the card
  judgement, and counts toward the same 1,000 requests a UTC day
  ([ADR 0018](0018-recipe-generation-route.md#amendment-2026-12-24-ten-times-the-daily-limits)).
  Its request log rows hold the names as they were sent and the path `/`, are
  deleted after a year as every row is, and at once by **Delete all**.

### What happens with the card

- It is filled as a kept card is. Until the site took it, it is not kept for the
  login: it becomes the two links only once the person's submission was seen and
  the tab's next page of the site shows no card input, or the filled page itself
  moved on without the form. The next top document is asked once (`card.ask`)
  whether it shows a hint of one. Links that cannot be written then, as while a
  login runs, are written at a later page of the tab.
- The links are written only while the login has no card link at the time of the
  write, so they never replace a choice that a sync brought meanwhile.
- The popup says what chose the card: "Filled from {card}, chosen because its
  name matches this login.", "..., chosen by AI from your cards' names." or
  "..., your default for this site.", each followed by "To use another card
  here, choose it and press Fill." It says so at later visits too, as the device
  keeps that the links came from a guess, until the person fills a card by hand
  or stops it there. The mark is written before the links and stays on this
  device, so another device shows the card as chosen by the person. No badge or
  tooltip is shown, as for every automatic fill.
- `card.fill` lines name what chose the card (`by`: `site-default`, `name` or
  `ai`). `picked` and `not-picked` lines tell how a question ended and why no
  card was chosen. They stay on the device and hold no name.

### How often a guess is made

A chosen card may be wrong, and each wrong submission counts at the issuer, so a
guess is held to more than a card the person chose:

- **Two tries in all**, since
  [2026-12-26](#amendment-2026-12-26-a-card-that-is-sure-needs-no-click) only
  for a card the AI chose. Right before the page gets the values, the device
  writes down that this card is tried for the login item and the origin
  (`pateat.card-picks.v1`). Where that cannot be written, the page gets nothing.
  Until a guess is kept as the links, at most two tries are made there,
  whichever card, tab or browser session. After them only the popup fills, until
  the person chooses. Check and write are one step in the worker, so two tabs
  never take the same try.
- **The form coming back refuses it.** Once its submission was seen, the login's
  form in the same tab counts as a refusal, also after any page between and on
  the path of the filled document itself (since 2026-12-26, for a card the AI
  did not choose, only until
  [a new login](#amendment-2026-12-26-a-card-that-is-sure-needs-no-click)). The
  links saved from it are removed, the choice ends there for good and the popup
  asks. This holds at later visits too, while the links count as a guess. A form
  of another login of the site says nothing, nor does one that comes back
  without a submission seen, which may be a reload. A card the person chose
  stays under [the earlier rule](#the-automatic-fill): a page between leaves it
  in doubt, and the card stays.
- **Stop filling automatically** ends the choice there for good too.

Known limits: a site that took a guess and asks once more in the same tab counts
as refusing it, and the person chooses the card once. A guess kept after an
error page without the form is filled again at a later visit in another tab;
only that visit's own refusal, or the person, ends it. A page that takes its
values back uses up a try of the AI's card. Two tabs may make the two tries at
the same time, and each device counts its own. Two cards of one issuer whose
names do not differ in that issuer's words go to the AI, which should abstain.

Not chosen: matching the card's brand, last digits or an issuer list, because a
brand names no issuer and the list would be made of site names.

Tested with synthetic pages, names and answers only; no model was asked, and it
is not yet checked on the issuer's page.

## Amendment 2026-12-25: the last four digits of the bank account a card is paid from

**Problem.** JP BANK CARD's page that checks the card
([#2383](https://github.com/risu729/pateat/issues/2383)) asks, beside the expiry
date and the security code, for 「お支払い口座の口座番号下4桁」, and says under
the input that it means the ゆうちょ銀行 account. The vault holds that number in
a custom field of the bank's own login item, which is another site's.

**Decision** (owner, 2026-12-25 17:46 UTC, on a decision card, choosing
"Automatic when the bank name matches"). When the input's own explanation names
a bank and exactly one vault item has that name, the last four digits of its
account number are filled without asking. No other digit is given to the page.
This is the one exception to decision 13 of
[ADR 0061](0061-personal-details-during-a-login.md), for this detail only.

Everything below was chosen by an agent and is not confirmed by the owner.

### Which input

- The card judgement gets one more detail, `account-last-4`: one plain input
  (`text`, `tel` or `number`) that declares a `maxlength` of 4 or none, never
  split. A longer one may take the whole number.
- An answer whose `account-last-4` fails a check (a password or longer input,
  two inputs, another `autocomplete`, an input of another detail or form) loses
  that detail alone, and the expiry date and code are filled as before. The
  service's request log says which check dropped it (`accountDropped`).
- It counts only in a document whose `purpose` is `verification`, beside the
  expiry date or the security code and no other card detail
  (`accountDigitsAsked` in `packages/contracts/src/card-form.ts`). Named
  anywhere else, as on a payment form or alone, it is dropped in the same way
  (`not-asked`). The result's schema refuses it there, and a payment form's fill
  command cannot name it.
- A card verification form may ask for it once. A page without it is judged and
  filled as before. The answer's schema is strict on both sides, so the service
  and the extension are released together, and the kept judgements move to
  `pateat.card-forms.v3`, so pages are judged once more.

### Which vault item

The device decides this without a model (`accountDigitsSource` in
`apps/extension/src/login/card-account-digits.ts`), in the vault account of the
tab's login only; where no login is known, nothing is filled there.

- The page's document reads the text that belongs to the input itself
  (`ownInputTexts` in `apps/extension/src/observation/input-texts.ts`): the
  label, `title` and description the page ties to it, and its own table row,
  list item, or definition with its term and that term's other definitions, when
  that holds no other field, hidden ones included. While that holds, the row
  around the table or list the input is in counts too, as the real page's
  nesting is not known, but not the other entries inside it. Without such a row
  it is the largest element at most three levels up that holds only this field,
  or the one further up that also holds its `<label>`. A button in the row is no
  field, and its text does not count; a link's does, as it may be the bank's
  name. The page's title, headings, announcements, another input's row and a
  text that only stands near it never count. The text stays on the device.
- Before any item is looked for, the device checks by itself that the input asks
  for such digits (`asksAccountDigits` in
  `apps/extension/src/login/account-words.ts`), as the model may be wrong. One
  of its texts must ask for exactly the last four of an account's number in one
  run of words, as 口座番号下4桁, 記号番号の末尾四桁 or "last 4 digits of your
  bank account", and not show them. Where the input has a label or its row a
  heading, one of these must ask for those digits too, and what is left of each
  without such words must name no other number, digits, date or secret:
  引き落とし金額, 会員番号下4桁, 暗証番号, 口座番号の上4桁 and
  口座名義人の電話番号 are refused. When that label does not name an account
  itself, no explanation may ask for the end of another number. Else the input
  stays empty (`other-number`), also in the rare case where a label only denies
  the other number.
- An item is the bank's when its whole name stands in that text
  (`bankNameStands` in `apps/extension/src/login/bank-name.ts`), compared in
  NFKC without spaces or case. A name inside a longer one does not count, as
  三井住友 in 三井住友信託銀行, nor does one in a sentence that excludes it
  (以外, ません, "not"). A name of fewer than three letters, or of generic words
  alone such as 銀行, お客様, 給与口座, メインバンク or "Joint account", never
  counts. Where that cannot be told, it does not count.
- Exactly one item must match, with exactly one text or hidden custom field
  whose whole name says it is an account number (`namesAccountNumber` in
  `account-words.ts`), of the kind the text asks for (amended
  [2026-12-26](#amendment-2026-12-26-an-item-with-both-of-an-accounts-numbers)).
  The name must be 番号 alone, or one phrase for such a number (口座番号,
  記号番号, 通帳番号, "account number", "account no.", "account #"). Beside it
  only a few harmless words may stand (銀行, ゆうちょ, 普通, 通常, 総合, 当座,
  貯金, 預金, 口座, 通帳, "bank", "savings", "checking", "passbook"), and the
  item's own name. A note in brackets may hold only the same words. Any other
  word refuses the field, so a name such as 番号（取引用） must be changed by
  the person first.
- An item in the trash, excluded, not selected, waiting for a review or with
  Bitwarden's re-prompt counts as a match, since the page may mean it, but it is
  never read. So does an excluded field. The item policy of
  [ADR 0023](0023-synced-vault-policy.md) applies as everywhere.
- The value must be digits alone, with spaces or hyphens between them at most,
  and at least five, so that four are never the whole number. Only the last four
  leave the function that reads it.

### The fill

- The digits go in with the expiry date and the security code, by themselves and
  at the popup's **Fill**, under the same checks, and are taken back with them.
  Before any value is given, the worker asks the page for the input's text again
  and stops the fill when the text, the login or the vault would now give
  another answer.
- Where no item gives them, the other two still go in and the input stays empty.
- The popup names the item only once its digits are in the page. Before that its
  field has not been read, so the popup lists the detail alone, or says that the
  person must enter the digits when no item can give them. The `card.fill` line
  says `bank`: `filled`, or the reason as a code. It names no item and holds no
  digit.
- Nothing is kept as a link: the item is looked for each time. The tab's record
  of its last fill holds the item's ID, so that the popup can name it.
- When the site asks again after a submission, the card is forgotten as before,
  also where the bank digits were the wrong value: the page does not say which
  one it refused.

### Limits

- A text that names several banks of which the vault holds only one takes that
  one, as the owner's rule is about the vault's items.
- An item named otherwise than the page writes the bank, such as ゆうちょ for
  ゆうちょ銀行, gives nothing.
- Tested on synthetic pages only, one of them laid out as the page above. The
  site's own form: see
  [2026-12-26](#amendment-2026-12-26-an-item-with-both-of-an-accounts-numbers).

## Amendment 2026-12-25: a code page no login came before

An agent's choice, not confirmed by the owner; implemented, local tests only.

The rule for
[a code sent to the person after the login](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)
takes no page for which "Whose code" finds no account, as JAL's code page in a
tab where Pateat logged in nowhere
([#2063](https://github.com/risu729/pateat/issues/2063)). Such a page is now
learned, and a login starts there and submits the code, when
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-code-page-learned-when-it-opens)
allows it. A page for which an account is found stays this rule's, which presses
nothing. The document reports an authenticator app's field too, but only as a
page a login may start at; this rule still never fills one. The wait of a page
being learned stands beside this rule's waits, one per site.

## Amendment 2026-12-26: the kept card in a tab where no login ran

Implemented; tested with a fake browser and on synthetic pages only.

Evidence ([#2383](https://github.com/risu729/pateat/issues/2383), 2026-12-26):
Pateat logged in to JP BANKカードWEB at 09:03 UTC and filled the expiry date and
the security code. At 09:21 the session was still valid, the owner opened the
page in a new tab, and nothing was filled, because
["Whose card"](#whose-card) wanted a confirmed login of that tab.

Decision (owner, 2026-12-26): "choose once, then automatic" holds there too.

Every other choice here was made by an agent and is not confirmed by the owner.

### Whose session

Where the tab has no login of the page's origin, the rule for
[a code sent to the person after the login](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)
finds the account, by the same function (`confirmCodeAccount`):

- the one matching account whose username the page shows;
- else the page's only matching account, when the page also shows a signed-in
  marker of the origin's recipes or has a `confirm` recipe on its path.

A card's code is worth more than a mailed code that the person still sends, so
the only matching account is held to more. It does not count where the page's
header, navigation or first headings show another account, nor where the tab has
a login on another host of the site, whose session the page may be. With neither
answer the page gets nothing.

A tab with a login of the origin keeps the rule of 2026-12-25, also where that
login failed or is not confirmed: the page alone then decides nothing.

### What differs from a tab with a login

- **Only a card already kept goes in**, or since
  [later that day](#amendment-2026-12-26-a-card-that-is-sure-needs-no-click) the
  one card that the site's default or the names decide. The AI chooses none
  there, and no card name is sent. A wrong guess costs one of the few tries an
  issuer allows, and here the login itself is inferred. The person chooses the
  card once in the popup, whose **Fill** now keeps it in such a tab too, or
  Pateat chooses it after a login.
- **The checks before the values.** The account is read from the page again just
  before the values are given. Another account, no account, or a login that
  began in the tab since then stops the fill.
- **Private windows, pauses, exclusions and settings** count as before.
- **The bank account's digits** come from the vault account of the login found
  this way, by the rule of
  [2026-12-25](#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from),
  which did not change.
- **A refusal** forgets the kept card as before, since it is recorded with the
  login item, not with the tab's login.
- The page can be asked only once the worker knows its document, so its
  announcement looks at the form again.

### Limits

- Only an email address or a number can be compared with an account the page
  shows. For an item with another username, or none, the page's only matching
  account counts whatever the page shows. So on a computer that several people
  use, another person's session at the issuer would get the kept card's expiry
  date and security code typed in; nothing is pressed.
- A signed-in marker that appears after the look is not waited for. The next
  look at the page finds it.
- "Once per login and tab" holds per tab. A card the site refused without Pateat
  seeing it, as in a tab closed right after, is given again in the next one.

### The bank account's digits on the same page

The page also asks for the last four digits of the account the card is paid
from. A test with the structure of the real page
(`apps/extension/src/login/content-card-bank.browser.test.ts`) passes without a
change of the code. The input's locator is the label `[number]`, its masked
placeholder `1234`. A disabled input in a hidden row has the same placeholder,
but only shown inputs count, so the locator finds one input, at the fill too. If
the hidden row showed, the locator would find two and nothing would be typed.

## Amendment 2026-12-26: an item with both of an account's numbers

An agent's choice, not confirmed by the owner; implemented, local tests only. It
applies the owner's rule of
[2026-12-25](#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from)
to one more kind of item.

On the card issuer's real page the expiry date and the security code went in,
and the account's digits did not (2026-12-26 10:31 UTC,
[#2383](https://github.com/risu729/pateat/issues/2383)). The bank's item has two
fields for its account's number: 口座番号, which other banks pay into, and 番号
with the note that it is the 記号番号 of the passbook. Two fields gave nothing.
They end in different digits, so either one would not do.

- Where a sentence of the input's texts asks for the 記号番号's last four
  digits, a field named only for the 口座番号 does not count
  (`fitsAccountNumber` in `account-words.ts`). A name that says both numbers or
  neither, such as 番号 alone or 通帳番号, still does.
- A heading that asks for the 口座番号's digits does not change that: this page
  has one, and explains below it that the 記号番号's are meant.
- Everything else leaves both kinds, as before: a text that says only 口座番号,
  which may mean either, a sentence that excludes or refuses one of the two, a
  choice between them (または, でも), words of a transfer (振込, 変換, 除く),
  記号 and 番号 written apart, and 通帳番号.
- One field must be left. So an item with both kinds gives nothing where the
  page's words are not clear, and an item that holds only the 口座番号 gives
  nothing where the page asks for the 記号番号.

A limit: where the words are not clear, an item with one field gives the end of
that one, though the page may mean the other number.

## Amendment 2026-12-26: a card that is sure needs no click

Implemented; tested with a fake browser only.

Evidence ([#2383](https://github.com/risu729/pateat/issues/2383), 2026-12-26).
At 12:12 UTC the form on the issuer's page stayed empty: the one card its name
decides had been given twice in earlier tests, without a submission. The owner
chose it in the popup, and it went in and was kept. At 12:21, after a new login
in the same tab, the form stayed empty again, because that tab's page had been
given the values once.

Decision (owner, 2026-12-26 12:20 UTC): "It's one card, so it may be decided
automatically and filled, right?" So where one card is sure, no click is needed.

Which cards are sure, and what follows, was chosen by an agent and is not
confirmed by the owner. A card is sure when it is kept for the login, is the
person's default for the site, or is the one card the names decide:

- **No limit of tries.** The default card and the one the names decide are given
  at every visit until the site refuses them or the person stops or replaces
  them. The AI's choice is less sure and keeps its two tries.
- **Also in a tab where no login ran**, when the page tells the account
  ("Whose session"). The AI chooses none there. It need not become the login's
  kept card there, which changes nothing for the person, as it is decided anew
  each time.
- **A new login in the tab starts afresh.** Values given before it no longer
  keep the form for the person's **Fill**, and the form that comes back after it
  is no refusal of a kept card or of one the default or the names decided.
  Without a new login both rules stay as they were, also for a reload, and they
  stay for values that were given while no login was known. Each login confirmed
  in the tab counts once, also where two hosts of the site keep one each. While
  the new login is not confirmed yet, a form that comes back is neither filled
  nor read as a refusal of such a card, but one not kept yet is no longer kept
  after it. A login the person makes by hand is none that Pateat confirms, so it
  does not count.

The popup still asks when the names leave no one card and the AI chooses none,
after a refusal or **Stop filling automatically**, for a card with Bitwarden's
re-prompt or without one of the two values, and wherever the page's checks stop
an automatic fill.

Limits: a wrong card whose submission was not seen, or after which the site
signs the person out, goes in again at the next login. Pateat presses no button
there, but a page may send its form by script once it is filled. If such a page
also signs the person out after a wrong code, the card is sent again after each
login Pateat makes, which is held back only by the limit of automatic logins,
two for a site in ten minutes. The popup names the card. A form that comes back
while the tab tells no account refuses no such card, so one the names decide
goes in again in the next tab. A new login that ends in the document and on the
path filled before leaves that form to the popup's **Fill**. On a computer that
several people use, the limit of
[the amendment before](#amendment-2026-12-26-the-kept-card-in-a-tab-where-no-login-ran)
now holds for a card that was never kept too.

## Amendment 2026-12-27: a holder name in several inputs is left to the person

Implemented; the rest of the card was filled on the live site the same day. An
agent's choice.
[The amendment below](#amendment-2026-12-27-a-holder-name-in-two-inputs-and-in-kana)
replaces it for two inputs that tell which half of the name each takes.

Evidence (2026-12-27 04:05 UTC, `https://order.shopping.yahoo.co.jp/orderform`,
the form for a new card). The holder's name takes two inputs, 姓 (`セイ`,
`card-holder-kana-last-name`) and 名 (`メイ`, `card-holder-kana-first-name`).
The model named the number, the month, the year, the security code and both
name inputs as `card-name`. The check for a detail named twice
(`duplicate-field`) refused the whole answer, so nothing could be filled.

Decision: when an answer names `card-name` for more than one input beside a card
number, those inputs are left out and the rest of the card is kept, so Pateat
fills it and the person types the name. They must still be inputs of the page,
each named once, for no other detail and in the card's own form, else the whole
answer is refused as before. Nothing goes into them, so their type and
`autocomplete` are not checked. Every other detail named twice still refuses the
answer.

Without a card number in the same document the answer is refused as before
(`duplicate-field`). The device would see an expiry date and a security code
alone as a
[card verification form](#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)
and might fill it without a press, though the form also asks for a name.

The check runs in the service for a paired device, so an extension already
installed gains it with the service's release.

## Amendment 2026-12-27: a holder name in two inputs, and in kana

Implemented. Worked on Yahoo! Shopping in the owner's Chrome on 2026-12-27
(11:27 UTC).

The owner decided on 2026-12-27 (08:10 UTC), after the fill above left the name
empty: the holder's name must be filled too. An English name may be turned into
Japanese, into kana only, and Pateat works out which half is the family name.
How it does so, below, is an agent's choice.

**The name stays on the device.** The service says only which input takes which
half and in which script. It reads that from the input's own words, after the
model named the inputs as `card-name`
(`packages/inference/src/card-name-input.ts`), so the model's instructions did
not change. The worker makes the value from the card item's holder name
(`apps/extension/src/login/card-holder-name.ts`).

What an input takes:

- `part` is `family` or `given`, from `cc-family-name` or `cc-given-name`, else
  from the first of the label, the placeholder, the `id` or `name` and the
  description that names one half alone (姓, セイ, last name; 名, メイ, first
  name). Two inputs with one half each are kept. More than two, or two that do
  not tell their halves, are left out as above.
- `format` is `kana`, `half-kana`, `hiragana` or `kanji`, for one whole input
  too, as `カード名義（カナ）`. A word for a script decides first, and one for
  Latin letters (ローマ字) before any other. Then the placeholder's example,
  then a label of kana alone, then the `id` or `name`. JAL's payment page labels
  its inputs セイ and メイ with the examples `例：OOZORA` and `例：TABITO`, so
  they take Latin letters. Without a format the name is typed as the card item
  holds it.

The value:

- **Halves.** A comma or slash ends the family name. A name in Japanese starts
  with it. In Latin letters the given name comes first, as cards print it,
  unless only the first word is a common Japanese family name (`YAMADA TARO`). A
  title before the name is dropped.
- **Kana.** Latin letters mostly drop a long vowel, as SATO for サトウ. So a
  list of common family and given names is looked up first
  (`apps/extension/src/login/card-holder-kana.ts`). Any other name is read by
  its letters, with a long vowel where the sound nearly always has one (ショウ,
  タロウ). The reading of a rare name, or of one with two readings (YUKI is ユキ
  or ユウキ), can be wrong. The person sees it in the form before they pay.
- **Left empty.** Both halves become kana or neither does, so `JOHN SMITH` gives
  none. A name in kanji gives no kana, and a name in Latin letters no kanji. A
  half longer than its input's `maxlength` is left out too. The rest of the card
  is filled all the same.

The answer's schema is strict on both sides, so an extension without this change
refuses an answer that names a half or a script, and fills nothing on that page
until it is updated. The kept judgements move to `pateat.card-forms.v4`, so
pages are judged once more.

## Amendment 2026-12-30: a passkey asked again after the login

Implemented. Tested in Chromium on synthetic pages, in the managed build too. On
the real site of the issue, version 0.11.0 refused the request in Lustret on
2026-12-30, because a heading of the home page names a savings plan. Headings
that only name an offer do not count since then (below). Version 0.11.1 answered
that site in Lustret on the same day. No site has been answered yet in the
owner's Chrome.

A site asked for the passkey again when a signed-in person opened their own
details ([issue 2561](https://github.com/risu729/pateat/issues/2561)). Pateat
handed the request to the browser. In Lustret's browser nobody answers there, so
the page waited for good.

Since 2026-12-31 one press of Pateat's own counts too, on a page that
[only confirms the person by their passkey](#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey).

The owner decided on 2026-12-30 (06:04 UTC): "Answer after a press: only right
after you or the AI pressed a button, Pateat answers with the passkey of the
item that logged in. It does not answer on a transfer or order page, nor on the
page after one." It holds in ordinary Chrome and in the managed build. The
details below were chosen by an agent.

**Which request.** One that is a [re-verification](#passkey-re-verification): it
names its credentials, is not `conditional`, and comes from a tab whose Pateat
login of the origin is confirmed. A request that names no credentials also stays
as it was: it looks the same as a sign-in after a logout that Pateat did not
notice. So does a request on another origin of the login's site.

**The press.** The page's isolated world reads the browser's own
`navigator.userActivation` when the request arrives. The page cannot set it, and
a click made by an agent's browser tool counts as one by the person. Chrome
keeps it for a few seconds, so a page that first asks its server for the options
is still answered. Without a press the request is handed on as `confirm-fill`.

**Whose passkey.** Only that of the item that signed in to this tab, and only
when exactly one of its passkeys is named by the request. It opens no chooser
and never uses another item. A master password re-prompt, a nonzero signature
counter or a vault that was not read in full hands the request on. So does a tab
in which another login, an account switch or an identity provider's sign-in is
under way, as the account may be about to change (`confirm-account`).

**Where money may move.** The page that asks counts when it shows an amount
anywhere (`pageShowsAmount`), or when its title, a shown heading or a shown
button has a word for a transfer, payment, order, withdrawal, sale or the like
(`namesMoneyMove`, the words that hold back a
[sent code](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)).
It is read behind an open dialog too (`apps/extension/src/page/money.ts`). A
page that showed money once counts until its path changes, since a confirmation
step may hide the amount.

**The page before** (`confirm-money-before`) counts for such a word too, but for
an amount only where it is asked for: in an input, or in a form with a button.
The owner's words are a transfer or order page, and a home page that shows a
balance is none.

- Headings with such a word do not count where the page shows no amount and has
  nothing to send or press: no form, and no shown field, button or frame outside
  its header, footer and navigation. A home page names there what the site
  offers. A person presses a link on it. On the page that asks they count as
  before. So do a script link and a part of the title with such a word on any
  page. A script link without one is no such button, as home pages have them.
- Such a page can also be a step of a transfer, as one that says it is done. So
  it leaves what came before it, also when it was pressed: a transfer page, then
  a page that says "transfer done", then the details page is refused, also when
  a page between them was left before it was read. What it ever showed still
  counts. Once it had an amount, a form, a field or a button, its headings count
  as before.
- If the page before such a page is not known, it leaves nothing, as any page
  that was pressed does. A redirect page between the login and the home page is
  often left before it is read, and would refuse every request.
- A document that changes its path in place shows a new page, also when it goes
  back to a path it showed before.
- A page that was left without a press leaves what came before it. A page that
  says "processing" and goes on by itself so does not hide the transfer before
  it. Any trusted click or key press on the page counts as a press.
- After Pateat's own press the page before does not count once a link on it was
  followed
  ([amendment of 2027-01-02](#amendment-2027-01-02-money-on-the-page-before-one-that-asks-for-the-passkey)).
- **A page before that Pateat does not know is treated as one that moves money**
  (`confirm-page-unknown`). To know it in the ordinary case, the login content
  script reports each page of a tab in which Pateat signed in, starting with the
  page the login ran on. So a menu page followed by the details page is
  answered, also after the service worker restarted.

**What only names the site.** A broker or a payment service has such words in
its own name, and a bank's menu names transfers on every page. Reading those
would refuse every request on the site. These are not read:

- Links, and everything in the navigation, the page's header and its footer. The
  `<header>` of a part of the page, as of `<main>`, is read.
- A logo: a heading that is only a link to a site's root.
- A script link that opens a part of a menu. It stands among two or more links
  that lead somewhere, in a list without an amount or in a group that holds
  nothing but links. A script link alone, as one that places an order, is read.
- The name the site gives itself, in its `og:site_name` or `application-name`
  metadata or on a link to its root.
- A part of the title that the title of the login's own page has too, also where
  it stands as a heading. A sign-in page moves no money, so such a word names
  the site. A title is split at `|`, `:`, `;`, `>`, dashes and the like, and
  each other part counts. Comparing with any other page of the tab was
  not chosen: the two pages of one transfer often share a title.

To compare them without keeping a page's text, the page gives a short digest of
each text that names a money's move. It cannot be read back, but a guessed text
can be checked against it. Only the document's ID, its path as observed
([ADR 0039](0039-redacted-token-path-segments.md)), those digests, how an amount
shows and whether something was pressed, since 2027-01-02 also whether that was
a link, are kept: for the last three pages of at
most 64 tabs and the login's own page, in session storage. No text, amount or
value leaves the page.

**While the login itself still answers.** Until its result is confirmed, and for
30 seconds after it in the document it completed in
([ADR 0029](0029-local-sign-in-state.md#amendment-a-second-factor-after-an-early-completion-2026-11-17)),
a login answers its tab's requests with its own item, also without a press. The
person can open a transfer in that time. So a request is handed on as
`confirm-money` when the login has sent a credential and all of these hold
(`leftLogin`):

- It comes from another page than the one the login last did a step on: another
  document, or another path in the same one.
- A trusted click or key press was reported on a page shown between that step
  and the page that asks. Without one the site itself led there.
- That page asks for an amount, where no page the login did a step on asked for
  one, or a heading or button on it has such a word that none of those pages
  had.

A site's second factor often is such another page, and a bank's or a broker's
speaks of money: a heading that asks for the passkey to prevent fraudulent
trades, a button that stops the trade, or a fee beside the form. So the words
alone do not tell it from a transfer, and the press does. A word in the title
alone and an amount that only stands on the page, as in an advert, do not count
here either. A login none of whose pages said what it shows before the
credential went out is answered as before.

**Checks that stay.** The site's `confirm` setting, browser-only sites, user
verification, the checks that the page did not move, and the signing limits
apply as before. On a paused site the request is handed on (`paused`). After the
signature, the tab's path, the login and the pages are read once more. If any
changed, the signature is dropped (`page-moved`).

**When it is not answered.** Ordinary Chrome shows its own dialog, as before.
The managed build refuses the request at once
([ADR 0093](0093-recludat-managed-vault.md#amendment-a-passkey-request-that-is-not-answered-2026-12-30)).

**The log.** `passkey.request` carries `reverification` for these requests, so
an `assertion` with it is an answer after the login and one without it is not.

Known limits:

- **A tab in which Pateat never logged in keeps the behaviour it had**: after a
  login by hand, in another tab or before a browser restart, a request that
  names its credentials is answered as a sign-in's is, also on a transfer page.
  So is one of a tab whose login's result settled as unknown.
- While the login still answers, a page of the sign-in page's own document and
  path, as on a site that signs in in place, counts as the login's, and a press
  on it does not count. A page that names money only in its title or beside an
  amount counts as the login's too. A tab that the login moved to another origin
  ([ADR 0036](0036-passkey-after-the-identifier.md)) is not held to these rules,
  as that origin's words cannot be told from the sign-in page's.
- In that time a transfer page is answered where no press came before it, as
  when it is opened by its address or a bookmark. So is one that opens in place,
  on the path of the page that was pressed, and one after a page that was
  pressed before Pateat watched it. The time ends with the login's result, or 30
  seconds after it in the document the login completed in.
- A second factor's page with such a word is not answered where something was
  pressed on a page before it, as on a page that offers several factors, unless
  the login did a step there itself.
- After the login, a site whose name has such a word, but whose sign-in page and
  metadata do not say it, is not answered.
- An agent that opens each page by its address presses nothing, so the pages in
  between do not count. After a transfer, requests are answered again only once
  something was pressed on a page without money and another page opened.
- A step of a transfer that shows no amount and only links, as a list of payees
  to choose from, looks the same as a home page. A passkey asked for on the page
  after it is answered, unless its title names the transfer, that page itself
  names money, or a page before it did. The same holds for a page that says a
  transfer is done, where the transfer's own page was left before it was read.
- Text inside frames is not read, so an amount shown only in a frame is missed.
  A page that names money only in plain text without an amount is missed too.
- A page on which Pateat has no content script, such as a browser error page, is
  not seen. The page known before it then counts as the one before.

## Amendment 2026-12-31: a mailed password that is chosen

A page after the login may show pictures or checkboxes and have the person
choose the ones that a mail names. Pateat chooses them under the rules of
[a code sent to the person after the login](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login):
the same pages, account and recipient check. A page where money may move is no
exception since a
[second amendment of that day](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-codes-and-choices-where-money-may-move).
By a
[third one](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-the-button-after-the-pictures-that-a-mail-names)
the page's button is pressed too, once per login, where the press only confirms
the person: links alone led to the page, and it names no other purpose and no
money. A code that is typed is still not sent.
Decided by the owner on 2026-12-31; the details are in
[ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-pictures-chosen-by-the-words-of-a-mail).

## Amendment 2026-12-31: a page that asks only for the birth date

Implemented. Tested in Chromium on synthetic pages, in the managed build too.
The structure of one real page of this kind was read on 2026-12-31, and the
tests hold a page built the same way with neutral names. That page was filled
and submitted once with version 0.13.0 the same day (08:10 UTC), and the site
went on to the account page.

Some sites ask for the birth date once more after the login
([issue 2591](https://github.com/risu729/pateat/issues/2591)): a page that says
"Confirm date of birth", with three inputs for the day, the month and the
year, and one button. It comes after the login is confirmed, so no `detail`
handler of [ADR 0061](0061-personal-details-during-a-login.md) runs, and it
shows no sign-in input, so no recipe is made of it. It was left to the person.

The owner decided on 2026-12-31 (04:35 UTC, decision card "may Pateat fill the
fields of a page after the login that asks only for the birth date?"):
**"Fill and also submit."** The card said that the page then passes by itself,
and that a wrong value is sent once before anyone sees it. This is an exception
to ["Pateat never presses on it"](#implementation-of-delivery-3), for this page
alone; the
[next amendment](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
makes both one rule: a page that only confirms the person is pressed once. The
details below were chosen by an agent.

**Where.** In the tab's top document, on the origin of a login of Pateat's that
is confirmed in this tab, while **Verification while signed in** is `fill`, the
site is neither paused nor excluded, and no login, SSO flow, account switch or
other fill is at work in the tab. The page is known by its own words and inputs
alone: no recipe, no model call and no site's name takes part.

**Which page.** The page must itself say that it confirms the birth date, in
words that say nothing else. A page that only does not say otherwise is not
enough, since "Confirm your date of birth" also stands on a page that deletes
the account or shares records. All of these must hold, and any doubt leaves the
page to the person (`apps/extension/src/page/birth-date-*.ts`):

- One form of the content asks for one birth date and nothing else: three inputs
  or selects, each naming the year, the month or the day in its label, hint,
  name or `autocomplete` and with room for it, or one input named as a birth
  date that is of the type `date` or whose format the page states. Inputs whose
  names disagree, or a date whose order of day and month is not said, count as
  doubt. Every word of an input's `name`, `id` and labels must be a birth
  date's, a part's or a word without meaning, as `input`; `PassportIssueDay`
  refuses.
- The smallest part of the content around the inputs that asks for the birth
  date before them holds only sentences of known kinds. A sentence is known when
  nothing is left of it once the words such pages use are taken out. The kinds
  are: it asks to confirm, verify or enter the birth date; it confirms who the
  person is; the birth date's name; how to write a date, with an example, or
  that it is required (never that it is optional, or an age, as "Are you 18?");
  a reason that names security, or that personal data or privacy is protected;
  and whom to contact for help. Any other sentence refuses, so "To cancel,
  confirm your date of birth" and 「退会するため生年月日を入力してください」 do.
- One of these sentences, or a heading, proves the purpose: it asks for the
  birth date and confirms or verifies, or says that the site holds the date
  already, or it confirms the person's identity. "Enter your date of birth"
  alone does not, nor beside a reason, as "For your security".
- Each heading of the content confirms the birth date or the person too, is the
  birth date's name, or is only the site's name (a link to its root, or the same
  words as such a link or its metadata) or the account area's, as "My account".
  Any other heading refuses. A heading without a text is read by its accessible
  name, and refuses without one.
- A title need not be a heading. A text before the part above, larger or bolder
  than the sentence that asks, and a text of up to 80 characters directly before
  that part, must be of a known kind or such a name too. So must the names given
  to the form and to the regions around the inputs (`aria-label`,
  `aria-labelledby`), and what pictures, SVG texts and styles (`::before`,
  `::after`) say in that part.
- Nothing else names another purpose or another person: the rest of the content,
  its pictures and buttons, a heading above it, the title, and the path, query
  and hash of the page, of its form and of its button (`formaction`). This
  second guard is a list of words, such as deleting, cancelling, consenting,
  sharing, signing, requesting, linking and changing. The title is only read
  against the page, never for it.
- It shows no error ([below](#what-counts-as-an-error)), no amount in its
  content, no unsolved CAPTCHA, no frame in the form, and nowhere a password,
  code or card input.
- Every field is empty, no layer lies over it, and the person typed in none.
- One button sends the form, and its text, accessible name and tooltip say only
  that, as "Submit", "Continue" and "Confirm" do. A button that says "Cancel",
  "Close" or "Back" and nothing more may stand beside it and is never pressed;
  "Close account" refuses.

The content is the page's `<main>`, or without one the page but its fixed
layers, footer, cookie notice, chat and the like. Navigation, asides, menus and
dialogs are left out of it. What stands outside, such as a newsletter's field or
a delivery price, does not refuse the page. Inputs in a dialog are left to the
person, as the page behind the dialog says what it is for.

**Whose date.** Of the login item's birth date, by the order of
[ADR 0061](0061-personal-details-during-a-login.md#amendment-2026-12-31-the-login-items-own-field-goes-first):
the owner's confirmed link, else the login item's own field, else the identities
and secure notes when all of them give the same date. Another item with
Bitwarden's re-prompt is left to the person, on any site, unless the login
already holds the master password: no window asks for it here. The login item
itself is left only where it asks for the password on this site. No link is
saved from such a fill.

**The fill.** The document tells the service worker only that it shows such a
page, once it is loaded and its DOM has been quiet for a second, or for five
seconds at most. The worker finds the date and sends it to the document, which
types each part, checks that every part holds, waits for a button that the page
still disables, and presses it once. It asks the worker right before it types
and again right before it presses. The worker then reads the page, the settings
and the vault anew, and the destination of the form is checked as for every fill
([ADR 0051](0051-form-destinations-by-item-uri-match.md)). The document reads
the whole page again at each of these steps, its words too. It does not press
when a part was not taken, the page shows an error, the page shows another
account, or anything else of the page changed. While it types, an error does not
stop it yet, as a page may say that the parts not typed yet are missing. What
was typed by then stays, for the person to look at.

A page may submit its form itself at the last digit. The document hears the
form's `submit` event, counts the date as sent and does not press. A script that
calls `form.submit()` causes no such event, and its page may stay for a while.
It does make a `formdata` event, as does one that reads the form by
`new FormData(form)` to send it by `fetch`. Once the whole date is in, that
event counts as sent too, so a page that only reads its form then is left unsent
to the person. When the page is gone before the document could answer, the log
says `page-left`.

**A reason that may pass.** When nothing was typed yet because something else
worked in the tab, the site was paused, the settings or the item did not allow
it, or the vault did not answer, the page is looked at again once that may have
changed: a login, SSO flow, account switch, the person's own start or another
fill ended in the tab, a pause ended, or the settings or the vault changed. No
timer does so. One document is looked at again ten times at most, as a vault
that fails may count its own failure as a change. Each such reason is in the
log.

**Once per login.** Before anything is typed, the login's proof in
`session:pateat.confirm-fills.v1` keeps that its one fill was used. Whatever
becomes of it, no page gets a date again before the next login in the tab, also
after a restart of the worker. When that cannot be kept, nothing is typed.

**A refused date.** The date counts as refused when the tab's next page, at the
same path, asks for a birth date again, whether its inputs are empty or hold the
values, when the submitted document itself shows an error beside the form, or
when the site signed the tab out: its sign-in form shows on the first page after
the submit, and [ADR 0062](0062-log-in-again-after-a-logout.md) releases the
login for another one. It is then not filled again unasked in this browser
session, as for a refused candidate during a login. The owner's link is not
removed for it, as the page may ask again for another reason. This needs the
worker that submitted the page: after a restart nothing says so.

### What counts as an error

- `aria-invalid="true"` on an input, a custom validity message, or a class that
  marks an input or a box around it as wrong (`has-error`, `is-invalid`,
  `input-validation-error`).
- A text in an alert (`role="alert"` or `aria-live="assertive"`), anywhere on
  the page.
- A text in a place for errors in the content: an element named by
  `aria-errormessage`, with `data-valmsg-for` or `data-valmsg-summary`, or with
  a class or ID that says error, invalid, danger or validation. So the messages
  of jQuery Validate and ASP.NET count, which have no role.
- A sentence of the content that says that a value was wrong, or that few
  attempts are left.

What the page asks for, repeated in such a place, is no error, and neither is a
sentence for a case, as "If your date of birth is wrong, contact us". An error
that only a picture or a color shows, or one in other words outside such places,
is not seen as an error. In the smallest part around the inputs it refuses the
page all the same, as a sentence of no known kind.

**What is told.** The agent of a managed browser learns that a date is missing
or was refused
([ADR 0093](0093-recludat-managed-vault.md#amendment-the-agent-learns-which-detail-is-missing-2026-12-30)).
The log's `login.birth-date` line names only the outcome and stays on the
device. The date is never logged or stored.

Known limits:

- A wrong date is sent once.
- A page that sends the date itself by a `fetch` it makes from the inputs,
  without a `FormData` of the form, tells of nothing, so its button is pressed
  too.
- A site that signs the tab out after another page of its own, as one that says
  so, is not known to have refused the date.
- A right date counts as refused when the site shows a page of its own at the
  same path after the submit and the person then logs out. It is not filled
  unasked again in that browser session.
- Another purpose is missed when it stands in a text of plain size with another
  sentence between it and the form, or in one after the form, in words the list
  does not hold.
- A purpose word in the query, as in a return address, leaves the page to the
  person.
- The words are known in English and Japanese only.
- A page in a frame, on another origin of the login's site, or in a tab where
  Pateat did not log in is left to the person.
- A year of two digits, a birth date without a day, eras such as 昭和, and a
  list that is no `<select>` are not filled.
- A page that a recipe already fills as a verification
  ([delivery 3](#implementation-of-delivery-3)) is filled by it first, and then
  not submitted, as its fields are not empty any more. The
  [next amendment](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
  presses it then only when it has one field that names the vault field typed
  into it.
- A site that shows the page again under another path is not known to have
  refused the date, and one that shows it again without an error in the document
  that was submitted neither.

## Amendment 2026-12-31: a page that only confirms the person

Implemented. Tested in Chromium and in the runtime on synthetic pages only; not
yet tried on a real site. Since
[2027-01-01](#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)
the tab needs no login of Pateat's; what that changes is marked below.

Some sites ask for a secret answer, the password or a second password once more
after the login, before they show the account's data
([issue 2634](https://github.com/risu729/pateat/issues/2634)). Pateat filled the
value and left the button to the person, although pressing it only says who the
person is. The same question asked by a passkey is answered since
[2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login), and
the birth date's page is submitted since the
[amendment above](#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date).

The owner approved the proposal on 2026-12-31 (13:13 UTC): **on pages after the
login that only confirm the person, whether by a secret answer, a password or a
second password, Pateat fills the value and presses the button once.** With the
birth date this is one rule: a page that only confirms the person is pressed
once, and every other `confirm` page is filled only, but for the pictures that
[a mail names](#amendment-2026-12-31-a-mailed-password-that-is-chosen). Each
kind of page keeps its own words, since a birth date is also asked for where
nobody is confirmed.

**What it replaces.** This ADR said that pressing is "proposed again only after
the evaluation below shows that the kinds can be told apart". The evaluation was
the `confirm` pages of the production `inference_log` from 2026-11-03 to
2026-12-31. The model does not tell them apart well enough: it answered
`irreversible: no` for a settings page whose button says 「確定する」. The
headings and buttons do: nine pages that only confirm say so in both, and the
pages that change or delete something name it in their heading, title or button.
So word rules on the device decide, not the model, and doubt leaves the page
filled only. A wrong press on a page that acts is the failure that matters; a
press too few costs the person one click.

**Which page.** All of these must hold
(`apps/extension/src/page/identity-page.ts`, `identity-words.ts`):

- It is the tab's top document, not a frame or a dialog, on the origin of a
  login of Pateat's that is confirmed in this tab, and **Verification while
  signed in** is `fill`. A fill the person asked for with **Fill** is not
  pressed. Nor was one of a tab where Pateat did not log in, until
  [2027-01-01](#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats).
- Its form shows one field and nothing else to fill or tick, and Pateat typed
  its value just now. A value that was there already, or that the person edited,
  is not sent.
- The login's password goes only where the page asks for a password and names no
  other secret, as 取引, 第2, 暗証 or PIN: the service puts the login's password
  in place of a custom field it does not know. Any other value goes only where
  the field, its heading or its question names the vault field, and no other
  secret. A username is never sent so.
- One button sends the form, and its whole text is 確認, 確認する,
  確認して続ける, 認証, 再認証, 本人確認, 次へ, 続ける, 送信, "Confirm",
  "Confirm password", "Verify", "Continue", "Submit" or "Send". 「確定」,
  「変更する」, 「保存」 and 「削除」 are not among them.
- A heading or the title says that the page confirms: 本人確認, 認証, "Confirm
  access" and the like, or the 確認 of a password, a passcode, a 暗証番号, a
  secret, its question or answer, a 合言葉, or of the vault field by its own
  name. The 確認 of anything else, as 「返金の確認」 or 「ご注文内容の確認」, is
  what an act goes through once more, and "Enter your password" is what a
  sign-in says too. Nor does the page confirm the person when it lets someone
  or something else in: 「アプリの認証」, 「外部サービス認証」, "Confirm access
  to" or "for" a name.
- The heading, title, button, body, and the address the form is sent to name no
  transfer, order, deletion, leaving, pausing, resetting, cancellation, change,
  update, registration, setting, link to another service, consent, permission,
  export, plan, subscription or the like, in Japanese or English, nor that
  something cannot be undone. The body is read by the same words as the
  headings. The content shows no amount, no error and no CAPTCHA. That the
  account is locked once the value is wrong a few times is a warning, no error;
  an error beside it in the same sentence still counts.
- No trail or list of steps that leads to the page names such a purpose:
  「ホーム > 退会手続き > 本人確認」. It is read with its links, wherever it
  stands, when it is named so (`breadcrumb`, `steps`, パンくず), is an ordered
  list with `aria-current`, or has an entry without a link that says 本人確認.
- The form does not tell the site to end, delete or pay something: by a hidden
  field named `action`, `mode`, `type` or the like, by its button's name or
  value, an `<input>` button's too, by a link in the content that gives an end
  up, such as 「退会をやめる」, or by Rails' `_method`.
  A path or an address in a hidden field is not read.

The site's header, navigation and footer, and links and buttons of the content,
are not body text, as they name 退会 or 設定 on every page of a site. So are the
words for the value the site holds (「登録済みのパスワード」,
「設定した秘密の質問」), for a forgotten one, that a session or the login ends
after some minutes or without any action, and that the site offers its service
safely (an agent's reading of the rule, without which it would hardly ever
apply). Only a session or the login may be what ends there and only the service
what is offered: 「10分で退会処理が終了します」 names an end. Of a title, the
parts after the page's own name are a site's slogan: they are read as body text,
but for what a point site exchanges its points for. A shop's 「お買い物」 is
left out of the body and of the slogan, never of a heading or the page's own
name. The query of an address is never read: it may name the page that comes
next. The page's own path and fragment are read only for a deletion, an end, a
payment or an order.

**How it was reached.** The page must have been reached by links or addresses
alone since the login, or since the last page that a link opened: a form sent or
a button pressed in a page's content may be the act that the page confirms. A
link that names a withdrawal, a deletion, a transfer or an order does not count,
while 「登録情報変更」 does: the page after it is where the change is made. A
button that names such an end, also one of the site's header or a link without
an address, counts as such a link, and so does one that shows the question in
place. Neither a button or a form on the page after it nor a login in between
resets that, only a link that leads away; a login resets any other button. A
link that only leads on, as 「次へ」, 「こちら」, 「本人確認へ」 or "Next step",
passes on what came before it. A press in a frame, which the page does not hear,
and a list that was changed leave it unknown how the next page is reached. The
tab's top document reports only the kind of what was pressed
(`login.document.page-reach`, `page/pressed.ts`), and only in a tab where Pateat
logged in (since
[2027-01-01](#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)
also where a vault item matches the page), to `session:pateat.page-reach.v1`
(`login/page-reach.ts`). It holds no text, link or address. What is not known,
as after the browser's Back or a page that said nothing, is not pressed. No
permission was added for it. The space bar on a link only scrolls the page, so
it counts as no press.

Since 2027-01-01 (an agent's choice) a page of the login's site is asked to say
what is pressed on it as soon as it announces itself (`login.pages.watch`), no
longer only with the answer to its announcement: that answer waits for the
page's own check, which can now take 30 seconds
([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2027-01-01-a-page-that-loads-slowly)).
What it says of money is asked for with it.

**The press.** The fill stays the one of
[delivery 3](#implementation-of-delivery-3), with its checks. Before it types,
the worker asks the document whether it shows such a page
(`login.identity.look`), and keeps the claim. After it, the document waits until
the page is quiet, reads all of it again, waits for a button that the page still
disables and asks the worker (`login.identity.authorize`), which reads the
vault, the settings, how the page was reached and the form's destination
([ADR 0051](0051-form-destinations-by-item-uri-match.md)) anew. Then it presses
once (`login/content-identity-page.ts`, `login/runtime/identity-press.ts`). A
page that sends its form by itself counts as sent and is not pressed. A value
that goes in by the page's own keys
([ADR 0067](0067-software-keyboard-entry.md#amendment-2026-12-31-any-value-in-any-input-whose-page-cancels-every-key))
is pressed like any other, unless the page took it at the last key; the keys
themselves are none of the form's buttons. So is an answer found by the question
the page asks.

A page that asks for a code is filled by the
[amendment below](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)
and not pressed, whether the code comes from an authenticator app or was sent to
the person, and also when the recipe fills a password beside it. A value whose
recipe marks it as sending the page is typed, and counts as sent by the page:
nothing is pressed after it.

**Once.** One login, page path and vault field is sent once. The claim is kept
in `session:pateat.confirm-fills.v1` before the value is typed, so a restarted
worker does not send it again; when it cannot be kept, nothing is typed or
pressed.
When the next page is the same one, or asks for the same vault field under
another path, when the page shows an error in place after the press, or when the
site signs the tab out right after it, the value counts as refused, for both
paths: no later login of the browser session sends it there, though it is
still filled for the person. So does it when one other page, as one that only
shows the error, leads back to the page of the press, even if the value had gone
through. Where typing alone sends it, it is not typed
either.

**The log** has `login.identity-page`, on the device only: `submitted`,
`fill-only` with the reason, or `shown-again`. No text of the page and nothing
of the value is in it.

Known limits:

- A wrong value is sent once.
- A page opened by a link that names its purpose only in words the list does not
  hold, or in a picture or another language, is pressed.
- Pages whose heading names a change or a deletion, as AIRDO's for card details,
  and pages opened by a button stay filled only.
- A form with a second field stays filled only, even when that is a box such as
  "Trust this device", and so does a button that says 「認証する」 or
  「次へ進む」.
- A page that sends the value by a `fetch` it makes from the input, without a
  `FormData` of the form, tells of nothing, so its button is pressed too.
- A page about two-step verification stays filled only, as it may turn it off.
- So does a page that names a change it leads to, as "to change your registered
  data, enter your secret answer" or a trail through 登録情報変更.
- A link pressed before the tab's first login is not known: the page after that
  login counts as reached by the login, also when the link named an end (since
  2027-01-01 only where no vault item matched the page of the link).
- A trail that is no list and is not named so is not read.
- When a page that only shows the error is left for anywhere but the page of the
  press, it stays unknown that the value was refused.
- That a value was refused under another path is known only while the worker
  that sent it runs, and once the page there has a recipe.

## Amendment 2026-12-31: a page that confirms the person by their passkey

Implemented. Tested in Chromium, in the runtime and in a managed browser on
synthetic pages. On the page of the issue, opened by its link after a login, the
button was pressed and the passkey answered on 2027-01-01 with version 0.16.2,
in Lustret (13:52 UTC) and in the owner's Chrome (14:00 UTC).

Qantas shows a page before the member's details that says "Verify it's you with
your Passkey" and waits for a press of its one button, "VERIFY"
([issue 2635](https://github.com/risu729/pateat/issues/2635)). It has no field
and no form, so nothing filled it and the
[amendment above](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
did not press it. Once an agent pressed the button, the passkey was answered
([2026-12-30](#amendment-2026-12-30-a-passkey-asked-again-after-the-login)).

The owner decided on 2026-12-31 (13:16 UTC): **the identity check passes by
itself with the passkey used for the login**, so both the press and the answer
after it are Pateat's. The rule is one for every site. The details below were
chosen by an agent.

A passkey that a page after the login asks for with no press at all is still
handed on. The owner decided so on 2027-01-01 (09:51 UTC), over answering on
pages that a link opened and over answering everywhere but on a transfer or an
order. No real site that asks so is known, while a harmful script on a site
could get an answer with nobody there. When a site turns up that stops this way,
answering only on pages that a link opened is the option to look at again.

**Which page** (`apps/extension/src/page/passkey-page.ts`). It is read with the
rules and words of the page with a field, so an amount, an error, a CAPTCHA or a
word of another purpose leaves it to the person. In place of what is said of the
field, all of these hold:

- The content shows no field, and no password or code is asked for anywhere.
- A heading, the page's own part of the title or the button names a passkey, or
  a sentence says that one is used. None of them speaks of making, changing or
  losing one, offers to start with one or says that one failed.
- The passkey is not only one of the ways ("you can also use a passkey",
  「パスキーも使えます」), and no heading, title or sentence names another, as a
  code, an SMS, a mail, a notification, a link, a call, a card or a question:
  the button may start that one, and a code would be sent. The names of pictures
  count too, but "question mark" only names a help icon.
- Exactly one button only confirms or goes on ("Verify", "Continue", 確認する),
  alone or with the passkey named in it (「パスキーで認証する」). The words are
  a list of what a button may say, not of what it may not, so "Sign with
  passkey" and 「パスキーで送信する」 are left alone. So are "Submit", "Send"
  and 「送信」, as nothing was typed that they could send.
- Every other button of the content only leaves the page or offers another way
  ("See options", "Use password instead", 「別の方法を選ぶ」). "Not now" is none
  of these, also as a link: it belongs to an offer to make a passkey.
- The button is not disabled, hidden or covered, and its form, if it has one, is
  sent to the page's own origin.

**When it is pressed.** The tab's top document looks for such a page once a
login of its origin signed in there, and asks the worker when the page has said
the same for a second, digits left out, as a countdown changes every second
(`login.document.passkey-page`, `login/content-passkey-page.ts`). The worker
allows it when all of these hold (`login/runtime/passkey-page.ts`):

- The login is confirmed in this tab and its item holds a passkey. Without one
  the press would only open the browser's own dialog. For the same reason a site
  whose passkeys the browser answers is left alone.
- **Verification while signed in** is `fill`, and nothing is paused.
- Links or addresses alone led to the page, by the record of the amendment
  above.
- The page and the one before it move no money, by the rules for a passkey asked
  again. The request after the press would be refused there anyway. Since the
  [amendment of 2027-01-02](#amendment-2027-01-02-money-on-the-page-before-one-that-asks-for-the-passkey)
  a page before does not count once a link on it was followed.

The document then reads the page again and presses, unless the person or an
agent clicked or typed on it meanwhile.

**Once.** Before the press, the page is recorded as reached by a pressed button,
and its path as one that was pressed, in session storage. So it is not pressed
again until a link leads to it once more: not after a reload, a restarted worker
or a failed passkey, nor after another login that the site led back from. This
needs no claim per login: no secret is sent that a site could count as wrong.

**The answer.** The worker keeps the press in memory. The first request after it
that names its credentials is treated as one after a press of the person's, when
it comes from that document and path within ten seconds, with every check of
2026-12-30, the one of the page before as changed on
[2027-01-02](#amendment-2027-01-02-money-on-the-page-before-one-that-asks-for-the-passkey).
When the document was allowed to press but did not, as the person was faster,
that one request is still answered so.

**The log** is `login.identity-page`: `press`, or `no-press` with the reason.

Known limits:

- A page that a button opened, or that follows a sent form, is left to the
  person.
- A page that names the passkey only in a picture, or in another language than
  Japanese or English, is left to the person.
- So is one that also says what to do about a lost passkey or whom to call or
  mail for help, and one whose button says more than the list, as "Verify and
  view details".
- So is one whose heading only says "Verify with your passkey", which a sign-in
  says too.
- A page that offers a passkey, or starts another way, in words that none of the
  lists hold may be pressed. The browser then asks the person before it makes a
  passkey.
- When the page changes between the worker's answer and the press, it is not
  pressed, and not tried again.
- A link followed before the worker knows the page that holds it, or before the
  login is confirmed, leads to a page that is left to the person. Where the
  worker did not know the page, Pateat does not answer the passkey asked for
  there either: it goes to the browser, or is refused at once in a managed
  browser. Where the vault answers slowly, this can last some seconds after the
  page shows.

## Amendment 2026-12-31: every value but a card's goes in without a press

**Problem.** After the login Pateat filled ordinary fields by itself, but three
kinds of value still waited for the person:

- a mailed or texted code on a page that reads as a transfer, a payment or an
  order, until **Fill the code** was pressed in the popup;
- the code of an authenticator app, which only a login typed;
- a field that the recipe marks as advancing or submitting the page as it is
  typed.

The person then had to open the popup, or type the value by hand, on a page
whose button they press themselves anyway.

**Decision** (owner, 2026-12-31 13:13 UTC, translated from Japanese): "Apart
from cards, I think everything up to the input can always be automatic. A TOTP
may time out, but that can't be helped, and mail/SMS too."

This replaces the owner's words of 2026-12-25 that a page that reads as a
transfer or an order waits for the popup's **Fill**. The setting
**Verification while signed in** still decides whether anything is filled, and
this amendment has Pateat press no button: only a page that confirms the person
is pressed,
[by a value](#amendment-2026-12-31-a-page-that-only-confirms-the-person),
[by their passkey](#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey)
or by
[pictures that a mail names](#amendment-2026-12-31-a-mailed-password-that-is-chosen).
Cards keep their own rules. The rest is chosen by an agent.

**A mailed or texted code** is typed on every page of the
[amendment of 2026-12-25](#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login).
**Fill the code**, its badge and its notice are removed. The checks of the
account, the recipient, the field, the expiry, what the person typed and the
document stay. A code is held only while its field is away. For pictures that a
mail names, see
[ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-codes-and-choices-where-money-may-move).

**An authenticator app's code** (`confirm-fill.ts`) goes into the `totp` field
of the page's `confirm` or `unclear` recipe, for the same accounts as the page's
other fields:

- It is an operation of its own, after the ordinary fields of the same step, so
  a code that cannot go in never keeps the password out, as where the item holds
  no key.
- It is read last, as a login's is ([ADR 0093](0093-recludat-managed-vault.md)):
  after the wait for the page and the read of the username, right before the
  last check. When that check took 15 seconds or longer (`LOGIN_OPERATION_MS`),
  the code is not typed and is read once more. Nothing waits for the next code
  of the app, as no fill does ([ADR 0082](0082-waits-on-signals.md)), and the
  vault does not say how long a code still holds. So a code may go in with a few
  seconds left.
- A code split into one input per digit is typed as a login's
  ([ADR 0027](0027-per-account-login-routes.md)).
- It goes in once per document, path, recipe and step, so a code that timed out
  is not typed again there. When the page loads again, the rule below holds.
- It never goes into a field whose page says that its code was sent, nor, while
  a code sent to the person is awaited for that field, into one that names no
  authenticator app (`code-sent`). A code counts as awaited from the person's
  press that may have sent one, before the page tells of its field. The sent
  code's own rule fills that field.

**A field that may send the page while it is typed** is typed as a person types
it: its characters and their ordinary events, without the recipe's own event.
Fills that follow each other directly on the page all go in, no longer the first
alone. A page that leaves or takes its form away once such a value or a code is
in counts as filled, but only once the last of the step's fields is in. Neither
such a value nor a code goes in where the page's header, navigation or first
headings show another account, as the page may leave no time to see whose it is.

**A page that sends itself and shows again** would get such a value anew at each
load, until the site locks the account, and need not say that it refused
anything. So the worker keeps, by tab, the account, the page's origin and path
and the slots of each code and each field that may send the page (`typed` in the
session store of the claims, so a stopped worker still knows). It is written
before the value goes to the page and taken back when nothing was typed. Then:

- A field that may send the page gets its value once.
- A code goes in again only after the person, or their agent, clicked or pressed
  a key on another page of the tab, as on the way to a second transfer. The
  documents already report such presses for the passkey rule (`pageMoney`), and
  each lets a code in once more.
- The person's **Fill** in the popup types the value whatever is kept here, but
  no app's code on a page that says it sent the person one.
- The next login of the account's site in the tab, and the tab's end, forget it.
  A tab that Chrome replaces keeps it.
- On a page that only confirms the person by a value, the claim of its amendment
  is kept beside it. When such a page shows again, that claim counts as refused,
  so a later login of the browser session does not type the value there either
  (`identityAgain`).

**Unchanged.** **Fill only** for sign-in pages still leaves codes and such
fields to the person (`fillOnlyStep`). The chosen characters of a secret
([ADR 0091](0091-chosen-characters-of-a-secret.md)) stay with the person after
the login. A passkey asked again after the login still goes to the browser where
money may move, and the rule for the birth date is as before. A field that takes
no typing is entered on the page's own keys, a code's too
([ADR 0067](0067-software-keyboard-entry.md#read-only-inputs)).

**Known limits.**

- A page that submits by itself once its last digit or value is in now approves
  what it asks for without a further press, also a transfer, a payment or an
  order. The owner accepts this for codes; no rule tells such a page beforehand.
- An authenticator app's code may time out before the person presses the button.
  They then type the new one, or press **Fill** in the popup.
- A page that asks for nothing but an authenticator app's code gets a recipe
  only when its input is marked `one-time-code`, as Pateat describes no other
  such page after the login. Elsewhere that code stays with the person.
- With no service paired, nothing waits for a code sent to the person. A field
  that says only "Enter the verification code" then takes the authenticator
  app's code, also where the site sent another one.
- A second transfer in the same login gets no code by itself when the site shows
  the code's page again without a press on a page with another path, or when
  Pateat did not log in in that tab, as such a tab reports no presses. **Fill**
  in the popup types it. On a page's own keys, a code goes in by itself only
  once in ten minutes ([ADR 0067](0067-software-keyboard-entry.md)).
- A field the recipe does not mark as sending the page is typed at each load, as
  before, also where the page does send itself with it, unless the page only
  confirms the person.
- When the recipe marks a field as sending a page that only confirms the person,
  and the page does not send itself after all, its button stays with the person.
- A page in a frame gets no mailed or texted code, as before.

Tested with synthetic pages, unit and browser tests only. No real site was used.

## Amendment 2027-01-01: a page that confirms the person without a login of Pateat's

Implemented. Tested in the runtime and in Chromium on synthetic pages only.

In the owner's Chrome a point site was signed in from an earlier session. Its
link 「登録情報変更」 led to a page that asked for the secret answer, on another
host of the site. Pateat filled the answer, did not press 「本人確認」, and
logged nothing. The
[amendment of 2026-12-31](#amendment-2026-12-31-a-page-that-only-confirms-the-person)
named this as a limit, but a site that keeps its session is the everyday case.
The owner decided (2026-12-31 13:13 UTC) that a page after the login that only
confirms the person is pressed once, and did not ask for that login to be
Pateat's. So a page that confirms by a password or a secret answer is now
pressed in such a tab too. The conditions below are an agent's choice. All the
others, on the page, its words, its one field and button, the form's destination
and the person's edits, stay.

**How it was reached.** The record of 2026-12-31 is now also kept in a tab
without a login, with the same states and without text or addresses. A document
reports only where a confirmation fill may run: the vault can be read, an item
matches the page, **Verification while signed in** is `fill`, and nothing pauses
the site or the private window (`login/runtime/page-reach.ts`). The worker's
answer asks for it by `pageReach`. `pageMoney`, which the rule for a passkey
needs, stays with a login of Pateat's.

- The tab's first page is not known, and the page that a link on it leads to is
  reached by a link.
- A link from a page of another site, as from a mail, leaves it unknown how the
  page was reached. The worker keeps the site of a tab's last page in memory
  only. A press reaches it before the next page does, so it knows the site again
  after a restart.
  Only the tab's current document sets that site: one that the tab left may
  still speak late.
- A page that none of this holds for is forgotten, unless the tab has a login.
  So is one that the browser shows again from its back/forward cache, whose
  document says whether the worker ever asked it to report (`followed`).
- A page after a login takes nothing from a page beside it (`apart`). A tab
  without a login never pushes one with a login out of the 64.
- A link to an end that was followed before the tab's first login still counts
  after that login.

**Whose page it is.** The account is the one the confirmation fill already takes
in such a tab: the only matching one that the page shows, or the only matching
one while the page shows no other. `login.identity.authorize` finds it anew
right before the press, and it must be the same one, found in the same way
(`identity-account.ts`).

An account that only the vault tells is not enough once a sign-in page showed in
this browser session, on the page's site or on any page that the same item
matches, and no login of Pateat was confirmed on the page's site since: the
person may have signed in with an account that they never saved. The page is
then filled only (`signed-in-by-hand`), unless it shows the username.
`session:pateat.confirm-fills.v1` keeps these sign-in pages (`byHand`), at most
200 for normal windows and 200 for private ones, whose entries go when the last
private window closes:

- The vault is asked which items match the sign-in page. A page that none
  matches is forgotten. Otherwise its site is kept, with the IDs of the items.
- While the vault cannot be asked, as when it is locked, the page counts for
  every account it may have matched. The vault is asked again before the next
  press that depends on it. For that, the entry of a normal window keeps the
  page's origin, without path or query, in session storage and only until the
  vault was asked. The full address is in memory only. A private window's entry
  names nothing, so after a restart of the worker it stays until the last
  private window closes.
- Once an entry is dropped at the limit, every site counts as signed in to by
  hand until the browser closes.
- A confirmed login of Pateat's excepts its own site from all of this, until the
  next such sign-in page.

**Once.** Without a login, the claim is keyed by the account, the page's path
and the vault field, for the browser session and for all tabs:

| What became of the value     | Without a login           | After a later login       |
| ---------------------------- | ------------------------- | ------------------------- |
| refused                      | never sent again          | never sent again          |
| not known                    | never sent again          | never sent again          |
| went through                 | sent again in ten minutes | sent again                |
| its button was not pressed   | sent again                | sent again                |

Where the page sends itself once the value is in, a value that is not sent again
is not typed either.

A claim of a login counts in the same way for a tab without one. A refusal is
noticed as before: the same page again, another path that asks the same, an
error in place, or one page in between that leads back. Without a login record
to release, the site's sign-in page tells it by itself: a recipe's first step,
or a page that asks for an identifier alone, on any host of the site.

**The log.** `login.identity-page` now has a row for each fill of a password or
another value on a verification page that was not pressed, with the reason. New
are `popup-fill` and `signed-in-by-hand`. Only a registration page and a code
have none, as neither is such a page.

Known limits:

- Pages that confirm by the birth date, a passkey or a mail's pictures still
  need a login of Pateat's in the tab.
- A link that opens a new tab or window makes the question the tab's first page,
  which is filled only. So does a vault that was locked while the page before it
  was shown.
- So does a page that no press led to, as by a bookmark, when the worker stopped
  since the page before it.
- A sign-in by hand is not noticed on a page that has no recipe and asks for the
  password at once, nor when it was made before the browser started. Where the
  page does not name the account, the only matching one's value is then sent
  once.
- A sign-in page that the item does not match is not noticed, as on another host
  where the item's URI matches one host alone.
- After a restart of the worker, a sign-in page that showed while the vault was
  locked is looked up by its origin. An item that matches it by its path alone
  is then not found, unless the page is on the site of the question.
- A sign-in page that was only looked at counts as one by hand, and so does a
  passkey sign-in that no login of Pateat made.
- A site that answers a wrong value by another page, and is left from there for
  anywhere but the question, seems to have taken it. A later visit sends it once
  more, where a login of Pateat's would send it once in all.
- When the worker stops between the press and the next page, the outcome stays
  unknown, and the page is filled only until the browser closes.

## Amendment 2027-01-02: the code of an app on a page that resets a password

Implemented. Tested in the runtime and in Chromium on synthetic pages only.

An agent reset a password in Lustret, and after the mailed code the site asked
for the code of the authenticator app
([issue 2668](https://github.com/risu729/pateat/issues/2668)). The page was
titled "Reset your password…". Its field stayed empty and nothing said why: such
a page may start no login (`codeApprovesOther`), and the account of a page after
the login comes from a login that had not gone through there. The
[amendment of 2026-12-31](#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)
fills every value but a card's without asking on a page after the login. A reset
proves the same person to the same site, so the code goes in there too. An agent
chose this and the conditions below; the owner did not confirm them.

**Which page.** Its title or a first-level heading names resetting a password or
recovering an account (`namesPasswordReset`, the words that
[ADR 0060](0060-recipe-layouts.md#amendment-2027-01-02-a-page-that-resets-a-password-is-no-start-page)
keeps from being a start page), it shows one empty code field whose words name
an authenticator app, and nothing there opens an account or sets up an app. The
document sends `reset` with its `login.document.code-field`, and no word of the
page. It reads all of this again in the task that types.

**Whose code.** The first of these that holds:

1. The account of a login of Pateat's that signed the tab in to the site.
2. The account that the person picked for the page or an agent named, or the
   only matching item.
3. Of several, the one whose username the page shows, also before a saved
   default: people reset the account that they use less.
4. The account of the tab's last login there, which did not sign in. A reset
   often follows such a login.
5. The site's default. In a managed browser it is not used where several items
   match ([ADR 0093](0093-recludat-managed-vault.md)).

Else the popup offers the choice, and the agent of a managed browser gets
`choose_account`. So it does at once where an agent named several that match, or
one that may not be used (`unknown_account`). An item that asks for the master
password still counts: the fill then stops with `reprompt`, and no other
account's code goes in instead. Beside the record of a login the popup offers no
choice, so that page is left with `no-account:account-ambiguous`. A login that
ended in the tab, or that only waits for its result, does not hold the page. One
that still works does.

**What goes in.** The code alone, once per document and path, by the fill of a
verification page with its checks: **Verification while signed in** set to
**Fill only**, no pause, an item that may be used here and asks for no master
password, and a field that the person left alone. Nothing is pressed. The recipe
of this one step is made from the page and never stored, and no model is asked.

**What is told.** The log's `login.refused` has `accountSource` `reset`. Where
no code went in, `stoppedAt` says why, with `no-code` for an item that holds no
key of an app, or `no-account:` with the reason that refuses a login there, as
`no-account:vault-unavailable:locked`. The agent gets the same as `not_started`
with `reset-code-stopped:no-code`. Nothing is told where **Verification while
signed in** is **Off**, the site is paused or excluded, or no item matches, as
on every page that Pateat leaves alone.

Known limits:

- The new password is not typed or saved. The mailed code is typed only as on
  any page after the login.
- A page that names the reset only in a picture, or in a language whose words
  are not listed, gets nothing, and so does a code page whose words name no app.
- A reset that only a second-level heading or a box names gets nothing, as such
  a box also stands beside a sign-in's code. Nor does a page that asks for the
  code and the new password at once, unless the code's own label names the app.
- A code that the site refused is not typed again on the same path, also when
  the page loads again. Typing it is left to the person or the agent.

## Amendment 2027-01-02: money on the page before one that asks for the passkey

Implemented. Tested in the runtime on synthetic pages only.

On 2027-01-02 (15:19 UTC, build acf78e4) "VERIFY" was not pressed at Qantas in
the owner's Chrome, although it had been the day before
([issue 2635](https://github.com/risu729/pateat/issues/2635)). The log said
`no-press` with `money-before`: a heading or button of the account page, from
which the page was opened, had a word for a transfer, an order or the like.
Which one is not known, as the log keeps no words. An account page may offer
something else on each visit, so this rule can change the result from day to
day.

**Decision.** For a page that Pateat presses, and for the passkey asked for
right after that press, the page before does not count when what was pressed on
it last is a link that leads to another page: what `login/page-reach.ts` calls
`link`. A link that names a transfer or the like is `ending`, and one that only
goes on, as "Continue", is `onward`. The same holds over a page in between that
only forwards. An agent chose this; the
owner asked that the button be pressed.

A transfer goes on by a button, a form, a link that only goes on, or by itself,
as a page that says "processing" does. After each of these the page before still
counts. That is why the rule was not dropped for every page that links or
addresses led to (`pageReach`): a page that forwards passes on how it was
reached, so the one after "processing" would have been pressed.

What stays:

- Links or addresses alone must have led to the page since the login. So it is
  not pressed after a button or a form, also when its address is opened then
  (`reached-acted`).
- A page that itself shows an amount or names a transfer is not pressed
  (`money-here`), and a passkey asked for there is handed on (`confirm-money`).
- A passkey asked for after the person's own press keeps the rule of 2026-12-30
  with the page before it.

Known limits:

- A site that goes on with a transfer by a link whose words do not say so
  ("Move money" is not in the lists), and then asks for the passkey on a page
  that names neither an amount nor the transfer, gets the press and the answer.
- After a page that names a transfer, a page opened by its address is not
  pressed, as an agent may open it. The page cannot tell this from one that the
  page before went on to by itself: `document.referrer` is empty in both cases
  on a site that keeps its addresses back (`no-referrer`).
- The store keeps three pages. After two that only forward, the page before them
  counts again.
