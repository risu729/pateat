# ADR 0028: Login pages that list accounts to choose from

Status: accepted by the owner on 2026-10-12 (04:36 to 04:45 UTC), and extended
to a single shown account and to usernames that are not emails at 08:36 UTC.
Amended on 2026-10-16 and 2026-10-17 for a form shown on the list's path, and on
2026-10-17 for a list shown while another tab is signed in (below). Implemented
in the service and the extension, with local tests only: it is not yet checked
in the owner's Chrome. It builds on the extension's `advance` continuation of
[ADR 0018](0018-recipe-generation-route.md)
([#332](https://github.com/risu729/pateat/pull/332)). Amends
[ADR 0016](0016-recipe-generation-trigger.md) (a page without a sign-in input
can be sent), [ADR 0018](0018-recipe-generation-route.md) (a generated answer
that is not a form plan) and the recipe contract in
`packages/contracts/src/login.ts`.

Amended on 2026-10-18 by [ADR 0049](0049-start-at-a-later-step.md) (owner, 01:40
UTC, implemented): a chooser's branches never start a login at a later step.

Amended on 2026-10-19 by
[ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md) (owner, 20:22
and 20:23 UTC, implemented):
[a list is checked](#amendment-2026-10-19-checked-once-the-dom-is-quiet) once
the page's DOM is quiet for a second, at most 5 seconds, instead of 10 seconds
after loading.

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (accepted by the
owner on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests only): a
chooser holds up to three layouts under its `path`, each with its own `other`,
`continue`, `afterAccount` and `afterOther`, and a branch is named
`<layout>:account` or `<layout>:other`. A new login on the list takes the layout
whose list buttons fit the page best (all shown, then the fewest missing, then
the most shown), then one of the page's language, then the newest.

Amended on 2026-10-23 (owner, 11:48 UTC, implemented):
[a list is sent without slots](#amendment-2026-10-23-sent-without-slots) or
value shapes.

Amended on 2026-10-23 (owner, 22:32 UTC, implemented, local tests only): with
several matching items and no default,
[the value the page set in the account input](#amendment-2026-10-23-the-value-the-page-set-in-the-account-input)
before anyone typed picks the item whose username equals it.

Amended on 2026-10-24 by [ADR 0078](0078-the-pages-own-account-switch.md)
(owner, 01:35 UTC): the `other` button is
[clicked by one rule](#amendment-2026-10-24-one-rule-for-a-control-for-another-account)
with a recipe's switch and the page's own control for another account.

Amended on 2026-10-25 by
[ADR 0079](0079-passkey-button-beside-an-account-list.md) (owner, 00:16 UTC): a
chooser layout may hold the passkey button shown beside the list, as the
`passkey` branch.

Amended on 2026-11-08 (owner, 02:58 UTC: no rule split by sign-in method): the
page after a sign-in counts after a code or a passkey too; see
[the amendment below](#amendment-2026-11-08-the-page-after-any-sign-in).

Amended on 2026-11-17 (owner, 13:51 UTC, option A):
[a passkey request on a page that shows another account](#amendment-2026-11-17-a-passkey-request-on-a-page-that-shows-another-account)
than the site default's opens the chooser window with that account first instead
of signing with the default.

Amended on 2026-12-24 (owner, 18:02 UTC, "Press it after the AI checks"):
[a remembered account's card in place of a stored form](#amendment-2026-12-24-a-remembered-accounts-card-in-place-of-a-stored-form)
is sent as a list too, and a part of the page is no list entry.

Amended on 2026-12-25 (owner, 11:59 UTC, "Decide by the address shown",
implemented, seen in the owner's Chrome on 2026-12-25): with several matching
items and no default,
[the address a password page shows](#amendment-2026-12-25-the-address-a-password-page-shows)
picks the item whose username equals it. For the same page, where its path holds
a list, a login also starts at
[the password page after an account's entry](#amendment-2026-12-25-the-password-page-after-an-accounts-entry-shown-alone).

Amended on 2026-12-25 (owner, 14:57 UTC, "Press it by itself when there is only
one", implemented, local tests only): with several matching items and no
default, [a list of one account](#amendment-2026-12-25-a-list-of-one-account)
picks the item whose username equals it. Before, the popup asked (04:45 UTC
decision of 2026-10-12).

Amended on 2026-12-25 (an agent's choice):
[a label with words stands for its button without words](#amendment-2026-12-25-a-row-whose-button-has-no-words),
as in a row with an arrow button.

Amended on 2026-12-26 (an agent's choice, not confirmed by the owner, local
tests only): with several matching items and no default,
[the account of the login that moved the tab](#amendment-2026-12-26-the-account-of-the-login-that-moved-the-tab)
to another origin goes on in the login that starts there.

Amended on 2026-12-26 (an agent's choice, not confirmed by the owner, local
tests only):
[a branch's form in front of a hidden list](#amendment-2026-12-26-the-form-in-front-of-a-hidden-list)
is filled although a button elsewhere has the words of the list's `continue`
button.

Amended on 2027-01-01 (an agent's choice, not confirmed by the owner, local
tests only): with several matching items and no default,
[the address a code page shows](#amendment-2027-01-01-the-address-a-code-page-shows)
picks the item whose username equals it.

Amended on 2027-01-01 (an agent's choice, not confirmed by the owner, seen in
the owner's Chrome on 2027-01-02): the service asks for the list's passkey
button
[only when the list shows one](#amendment-2027-01-01-a-list-without-a-passkey-button).

Date: 2026-10-12

Note added on 2026-10-12 with [ADR 0031](0031-sign-in-entry-pages.md): the retry
window quoted below as "at most one generation per origin and path in 24 hours"
and "once a day per path" is condition 4 of
[ADR 0016](0016-recipe-generation-trigger.md); on 2026-10-12, after this ADR was
accepted, the owner lifted the 24-hour rule and a 10-minute window replaced it
([#269](https://github.com/risu729/pateat/pull/269)). ADR 0031's recipe with
only `entry` also starts without a fill step, so the contract change that allows
such a recipe is delivered once for both.

## Context

On 2026-10-12, after a sign-out, `https://dash.cloudflare.com/login` showed
Cloudflare's saved-profile list ("Sign in to Cloudflare"): up to five saved
profiles, each showing its email address, one marked "Last used", and a "Sign in
with another profile" button. The page has no input. Clicking a profile shows a
password form on the same path in the same document; "Sign in with another
profile" shows an email and password form there. A reload shows the list again.
The owner keeps three Cloudflare items in the vault.

Pateat did nothing on that page: [ADR 0016](0016-recipe-generation-trigger.md)
sends a page only when it shows a sign-in input within 10 seconds of loading,
and the observation extractor refuses a page without a field
(`apps/extension/src/observation/extract.ts`). After the owner chose a profile
and typed the password by hand, Pateat completed the following passkey step on
its own.

Google's "Choose an account" page is a similar list on another path.

## Decision

The owner decided on 2026-10-12:

- 04:36 UTC: Pateat never records a person's own clicks or input to build recipe
  steps ("things like learning the person's operations are out of scope"). Which
  page is a login page, and what it offers, is judged by the AI first. On
  Cloudflare Pateat chooses the profile of the item that is the site default in
  Pateat, when the list has one, rather than "Sign in with another profile".
- 04:43 UTC: a profile whose email is partly masked may be chosen when it
  identifies the item unambiguously, with a minimum of visible characters,
  because an account that is not in the vault may look alike. When no profile
  can be chosen, Pateat continues through the page's button for another account.
- 04:45 UTC: the page right after a sign-in is never sent as an account list.
- 04:45 UTC: without a site default, the account is chosen in the toolbar popup
  as for any other login (option B of the proposal).
- 04:46 UTC: finding the list's entries must not depend much on their element
  type, since a list may use buttons, links or `div role="link"` rows.

### List entries

An entry is the innermost visible, enabled element whose rendered text holds the
email token and that is one of: a `<button>` or button-type `<input>`; an `<a>`,
whose `href`, if any, stays on the page's origin; an element with `role`
`button`, `link`, `option`, `menuitem` or `radio`; an element with `tabindex` 0
or more; or an element whose computed `cursor` is `pointer`. A link, button or
element with one of those roles around the text that fails the rule (another
origin, disabled) means the text has no entry, since a click on an element
around it would land on that control. This deliberately wider rule applies only
to list entries and the `other` button, not to the executor's other click steps.

### Which pages are sent

A top-level page of an origin with a vault match, on whose path no cached recipe
starts, is sent for generation when, 10 seconds after loading, it shows no
sign-in input but shows at least one [list entry](#list-entries) whose rendered
text holds a token shaped like an email address, masked or not. Entries inside
`<header>`, `<nav>`, `role="banner"` or `role="navigation"` do not count, so
that the account menu of a signed-in page does not qualify. The check uses the
token's shape only; no vault username reaches the page for it. The other ADR
0016 conditions apply unchanged: the site is not excluded, at most one
generation per origin and path in 24 hours, no path that may carry a session
token, and no page while the tab holds an attempt record for the origin. The
last one already keeps every page after a Pateat login in that tab from being
sent.

A page right after a manual sign-in is not sent either: after a form holding a
password input is submitted in a tab, the next page of that origin in the tab (a
new document, or a same-document URL change) is skipped. The submission is used
only for this skip and is not recorded anywhere else.

The observation lists the page's entries apart from its candidates: up to 8
entry texts as `accounts`, and the page's other controls outside page chrome, by
their text, as candidates the AI may name as the other-account button. An entry
is never a candidate, since its redacted text cannot name it and the AI does not
pick an account. Email-like text, fullwidth included, is redacted to `[email]`
as in every observation, so the AI never sees the profiles' addresses; a text in
which an `@` survives is left out. Such an observation is only ever a recipe's
first page: sent with a `base`, the service refuses it as `invalid-request`
without a model call.

The page's footer counts as page chrome since 2026-10-13, for these controls and
for the controls the login clicks, matches by name or counts as one for another
account (`other-in-chrome` when the words show only there): a `contentinfo`
landmark, or a `footer` without a role outside article, aside, main, nav,
section, their roles or a dialog, which HTML maps to one. A card's own footer
inside a section, or a main region inside a footer, is not chrome. That day
Instagram's saved-profile page showed four controls of its own and 16 links in
its `<footer role="contentinfo">`, so the list went over its eight other
controls and was logged `incomplete-observation` with `too-many-controls`.
Entries and the addresses that make a page a list still count in a footer.

As implemented in the extension: the content script checks once, when its ten
seconds to offer a page for generation end, and announces a list with the page's
path. Without an email listed, it hands over up to 32 short texts instead: those
beside at most three buttons, each at most 64 characters and without an `@`; a
control's own text is never one. Only buttons with words (rendered text, an
input button's value or an image's alt text; an `aria-label` alone does not
count) count toward the three and decide the container: on 2026-10-13
Instagram's saved-profile page showed a settings gear, a control with no text,
beside the profile, "Continue", "Use another profile" and "Create new account",
so the profile's container held four controls and the page was logged `no-list`.
Many ordinary pages show such a text, so on a site with a vault match the worker
reads the matching items' usernames, email usernames included, one at a time on
each such page, and sends the page only when a text names one, or (owner,
2026-10-12 19:11 UTC, below) when the page also shows a control to sign in with
another account; a page offered only by such texts that is not sent is logged at
debug level only, as mostly ordinary browsing (owner rule that Pateat never
stops silently, 2026-10-12). The worker passes the naming texts back with the
request to describe the page. The observation then lists each as `[account]`,
and hides the name wherever it shows, with or without a leading `@`, in any
width or case, such as in a heading; a name starting or ending with a Latin
letter or digit is not found inside a longer Latin word, but is found beside
kana or kanji, as in `taro.yamadaさん`. A control whose text or label holds it
is left out, and so is the page when its path holds it. Every other text beside
the buttons, which may name an account that is not in the vault, is shown as
`[account]` when it is a whole heading or the title, and a control with such a
text is left out. Not covered yet: such another name inside a longer text, such
as "Continue as" and that name, or as a control's own text, still reaches the
AI; and a list whose rows are buttons showing only a username, with no text
beside them, is not found. The page right after a submitted password form is
skipped: the content script skips its own next path, and the worker the tab's
next document when it loads within a minute of the submission, kept in memory
only, so a restart of the worker in between forgets it. The content script's
skip ends with its document, so only the worker's carries to the next document.
A later load, such as a reload after a single-page app signed in and out in one
document, is not skipped (a gap found while checking Cloudflare, 2026-10-12);
nor is a page that loads more than a minute after the submission because a
second step in the same document took that long. A submission in a frame counts
for the tab's page, and a next page of another origin ends the skip; after a
submission in a frame, a same-document URL change of the tab's page is not
skipped, since only the frame saw the submission. A stored chooser's path counts
as a recipe start, so the page is not sent again, and a chooser login starts
there. The local log names a list's generation with `page: accounts`, and the
skips of a list with an email as `after-sign-in`, `signed-in-elsewhere` (below)
or `no-vault-match`. At debug level it also names a page that, once its ten
seconds end without a sign-in input, holds an `@` in its text but is not taken
as a list (`not-a-list`, with why: for its first shown address, such as
`inside-control` or `not-rendered`; else how a hidden one is hidden; else
`split-address`), and a page of texts that named no item (`no-listed-account`,
with why a shown control for another account did not count when one showed, such
as `other-holds-name`, `other-label-only`, `other-in-chrome` or
`other-not-entry`, added 2026-10-12 after Instagram's list was not sent), and
one that showed nothing to send at all (`nothing-offered`: `no-list`,
`after-sign-in` or `sign-in-shown`; added 2026-10-12 after Instagram's
saved-profile list left no log line); other pages without a matching item stay
`no-vault-match` with a detail. At info level, a page not sent because the vault
could not tell is logged as `vault-unavailable` or `connection-disabled`; one
not offered without the service is `not-connected` at debug level. An element
with `display: contents` has no box, so it counts as shown when its parent is
and renders its content, and any child element renders: Cloudflare's saved
profiles wrap each address in one, and the list was not found before
(2026-10-12). The service's check of the answer also refuses a control whose
text holds `[account]`.

Amended on 2026-10-17 by the owner's decision (02:15 UTC, decision card "A: do
not send for 1 hour"), after the owner's Chrome sent a signed-in Cloudflare
dashboard opened in a new tab as a list, five minutes after Pateat's login in
another tab: the dashboard lists the site's accounts with their email addresses,
and the AI abstained (`no-login-form`). While another tab's login of the same
origin authenticated less than an hour ago, including one completed without the
judge's verdict ([ADR 0029](0029-local-sign-in-state.md)), a list of accounts is
not sent (`signed-in-elsewhere`, logged as `after-sign-in` is). It is still sent
once this tab clicked a control that logs out (a click less than 10 minutes old,
until its first step shows), or while any tab of the origin asks after a logout
([ADR 0021](0021-account-choice-outside-settings.md) D). The hour bounds the
skip because that other tab's record stays until its own page shows the recipe's
first step again or the tab closes: a real list opened meanwhile, such as one to
add or switch an account, is first generated up to an hour later, while a list
with a stored chooser starts as before. A session Pateat did not sign in, or one
older than the hour, still sends such a page at most once in the 10-minute
window. A form, a page that asks for an identifier alone and a sign-in entry
page without a list are unchanged; an entry offered beside such a list is not
sent either, as after a sign-in. No site is named
([ADR 0033](0033-no-site-specific-features.md)).

### What the AI answers

Besides a form plan and an abstention, the generator may answer that the page is
an account list: a sign-in page with no fields, where choosing a listed account
leads on to the sign-in. A signed-in page, an account menu, or any other page is
an abstention. The AI does not pick a listed account. It may also name the
list's button that continues without choosing a listed account, such as
`{"by":"text","value":"Sign in with another profile"}`. The button is found by
the [list entry](#list-entries) rule. The extension refuses it when its text
holds an email address, `[masked]` or a run of four or more digits, or when it
is inside a form with fields (since 2026-10-24,
[one rule](#amendment-2026-10-24-one-rule-for-a-control-for-another-account)
decides instead). The prompt gains one short, language-neutral line for this,
which describes the other-account button by its meaning only, with no example
text in any language. Only a request whose observation lists accounts gets it,
after the generation role's instructions, so other prompts stay short.

As implemented, the answer is
`{"decision":"account-list","other":"c1","continue":"c2"}` with optional
candidate IDs, and the instructions say: "An observation with accounts lists
saved accounts and has no fields: answer account-list when choosing one of them
leads on to signing in, else abstain. Never choose an account." (since
2026-10-23 it also says the request has no slots,
[below](#amendment-2026-10-23-sent-without-slots); since 2026-11-03, that a page
showing one account only to ask for consent to share it with another app, or for
another sign-in factor, is no list, after the first request-log corpus of
[ADR 0012](0012-inference-request-log.md)). The service checks the answer before
writing anything: the page must have `accounts` (and a form page's answer must
be a plan), and each named control must be a button or link of the page, not the
other control, with no `[email]`, `[masked]`, `[number]`, `@` or run of four
digits in its text or label. A refused answer fails as `invalid-output` with its
check's code, such as `unexpected-plan` or `account-text`. The extension's own
check of the control on the page comes with execution.

Amended on 2026-10-13, after myUNSW's sign-in page was saved as a chooser that
named no control and every login on it ended `account-not-listed`. Its one
listed account was a button whose text held an address, while the matching
items' usernames were not addresses, which no address can be compared with. So a
list by email is now sent only when a matching item's username is an email or
the page shows a control for another account; otherwise it is logged as
`no-listed-account` with `no-email-username`, and the page is offered neither as
a list nor as a sign-in entry (ADR 0031). Separately, the observation says how
many of its accounts are entries the extension clicks itself (`accountEntries`),
and the service refuses an answer that names neither control when none is
(`no-list-control`), since nothing could then lead on from the list.

### Recipe shape

The answer is saved as a recipe whose start is the list on its path, with the
steps after each choice kept apart, because the form after a profile (password
only on Cloudflare) and the form after "another profile" (email and password)
differ. The contract in `packages/contracts/src/login.ts`
(`loginChooserRecipeSchema`) has this shape:

```json
{
  "chooser": {
    "path": "/login",
    "other": { "by": "text", "value": "Sign in with another profile" },
    "continue": { "by": "text", "value": "Log back in" },
    "afterAccount": { "...": "a login recipe" },
    "afterOther": { "...": "a login recipe" }
  }
}
```

`continue` is the button for a shown account beside it (Wise, below). Each
branch is the login recipe of the page the click leads to, under the chooser's
own ID, revision and origin, so the executor and the continuation handle it as
any login recipe. A branch is absent until a login takes it and its page is
generated as an ADR 0018 continuation (or, for `afterOther`, until the form
shows on the list's path, amended 2026-10-17 below), so a chooser recipe may
have no slots at first; `afterOther` needs `other`. The entry to click is never
stored. [ADR 0027](0027-per-account-login-routes.md) `alternatives` cannot hold
the branches: a continuation cannot add a variant, a password-only set is a
subset of the email and password set, and the executor picks a variant from the
item's binding, not from the page. The continuation contract (`continuesRecipe`
in `packages/contracts/src/login.ts`, the service's `appendPageSteps` and the
extension's `continuable`) accepts only a linear append, so it gains
branch-aware appends for this recipe.

As implemented in the service: a generation request names the branch the login
took beside its `base`, which is the chooser (`"branch":"account"` or
`"other"`). Without the branch's recipe, the page is the branch's first page,
assembled as a recipe's first page but without alternatives or a passkey route,
since the page follows the click on the list; with it, the page is appended
after the branch's final `advance` as any continuation. The judgement request
names the branch too, and its completion or handler is learned into that branch,
with the list's path among the login paths the judge is told. Each write is the
whole chooser at its next revision, so the other branch, if any, moves to that
revision unchanged. A branch's generated page whose write loses to a write of
the other branch meanwhile is written once more onto that newer chooser, as long
as its own branch is unchanged there; a judgement that loses the same way is
answered without a change, and a request sent against the older revision is
answered with the newer chooser without a model call, which the extension sends
the page again against when the chooser still lacks the page's branch step. A
list of accounts shown again after a branch's step is never judged
(`not-judgeable`). A form page on the chooser's own path, as when no profile is
saved, gets no recipe of its own (`recipe-conflict`): it is reached only as the
`other` branch, after the list's click or as that branch's first page (amended
2026-10-17 below). The service's retry window and its once-per-revision
judgement are kept per branch as well. The service sends the `accounts` texts as
they come, so the extension must hide a non-email account name as `[account]`
before it sends any list.

### Execution

A login starts on the list when the recipe's chooser path shows a counted entry
with an email-shaped token or the `other` button. The item is chosen as for any
login: the site default, the single matching item, or the popup when several
match and none is the default.

The background then sends the chosen item's username to the content script with
the click, as it does for a fill that checks for another account. The content
script picks the one entry whose text holds an email that fits the username:

- Only email-shaped usernames are compared, case-insensitively, token by token,
  where element boundaries and whitespace separate tokens. Nested entries count
  as their innermost one.
- An unmasked email fits only when equal (`a@example.com` does not fit
  `aa@example.com`).
- A masked email (`*`, `●`, `•` and the like) fits when the part after `@` is
  unmasked and equal, the visible characters before `@` match the username at
  the same positions from the start and from the end, and at least 3 characters
  and at least half of the username's part before `@` are visible. For
  `risutaku@example.com`, `risu***@example.com` fits and `ri***@example.com`
  does not.
- A masked email that also fits another matching vault item's username is not
  used. The extension makes this comparison; masked texts and usernames stay in
  the extension. For example, with `risu@example.com` and `risutaku@example.com`
  in the vault, `risu***@example.com` fits neither.
- This rule is stricter than the masked-email check before a password fill,
  which accepts any consistent masked email, on purpose: choosing an account
  needs more certainty than stopping.

When exactly one entry fits, it is clicked. Otherwise, with no fit or several,
the `other` button is clicked. Without one, the login ends `account-not-listed`
with no click: no submission is spent, there is no retry, and the record holds
the origin in the tab as `wrong-account` does
([ADR 0022](0022-login-attempts-per-tab-and-origin.md)); it is not a signed-in
state for the logout check of
[ADR 0021](0021-account-choice-outside-settings.md). After the click, the
branch's steps run, or are generated first. The existing check before a password
fill still stops the login when the form then shows a different full email.

As implemented in the extension: a chooser's path is where its login starts,
once the page shows no sign-in input and shows one of the chooser's buttons or
an account listed by email. The account is chosen as for any login. The worker
then reads the account's username and, for an email username, the other matching
items' usernames one at a time
([together from a managed vault](../architecture.md#managed-catalog-sessions)),
and asks the content script what it would click,
without clicking. When an other item cannot be read, its username field is
excluded, or more than 32 items match, the others are incomplete and no masked
address fits. The answer is the one entry that fits, the `continue` button when
the page shows one account, that account fits and the button is one of the
buttons beside it, the `other` button, or nothing. A username that is not an
email fits an entry-like control whose whole text equals it, or the one text
beside buttons on the page whose whole text equals it. The `other` and
`continue` buttons are never clicked when their text holds an email address, a
masked text or four or more digits, or when they are inside a form with a shown
field (for `other`, since 2026-10-24,
[one rule](#amendment-2026-10-24-one-rule-for-a-control-for-another-account)
decides instead). The login runs the chooser's route for that click
(`chooserRoute` in `packages/contracts/src/login.ts`): an `advance` click on the
list, then the branch's steps. Just before the click, the content script makes
the same choice again and refuses any other. Without the branch, the page after
the click is sent with the chooser as `base` and the click's branch, and the
chooser that comes back is taken over as the route of the same click. A chooser
that comes back without the branch's page, because the other branch changed it
meanwhile, is taken over and the page is sent again. A judgement names the
branch. With nothing to click, the login ends `account-not-listed` before its
first step. Like `wrong-account`, it is released as a stop by Pateat. When the
account's username cannot be read, the login does not start and the log names
`field-unavailable` with `list-username`. Each later page of a chooser login
resumes the route of its recorded click. The local log's `login.start` names the
click as `list`. After a logout, the tab's fill-only login presses nothing, so
it does nothing on a list. The branch's pages, and the page judged after the
sign-in, are sent as for any login; since the roadmap's redaction of the
account's own username (2026-10-12), a username shown there, such as in a
heading beside the password, is hidden as `[account]` by the same rule
([architecture](../architecture.md#declarative-recipes-and-ai)).

Amended on 2026-10-16 after a failure in the owner's Chrome on Cloudflare (07:09
UTC): after a logout the tab asked for an account on the list, the account the
owner wanted was not listed, so the owner pressed "Sign in with another
profile", which showed the email and password form on the list's path in the
same document, and then picked the account in the popup. The pick started
nothing ("Pateat could not log in with … on this page"), because a chooser login
started only where the list showed. Now the chooser's start also includes the
stored `afterOther` branch's first step when that step is on the list's path and
waits for an element. When the page shows that step and does not show the list,
a new login runs the `other` branch alone, without a click (`chooser.click` is
`other-shown` in the attempt record, and the log's `login.start` names it as
`list`); it is planned, filled, submitted, continued and judged as that branch.
While the list shows, even beside such a form, the login clicks on the list as
before. Without a stored `afterOther` branch nothing changed (until the
2026-10-17 amendment below): the form was still no start, and a reload shows the
list again, where the login clicks `other`. The person's own click on the button
is not recorded; the login only reads what the page shows, as for any recipe's
first step.

Since that form is now a recipe's first step on the list's path, it also does
what any first step does:

- A page that shows the form directly, as when no profile is saved, starts a
  login with the default or the single match, which submits, where Pateat did
  nothing before.
- After a finished login in the tab, the form showing counts as a logout
  ([ADR 0021](0021-account-choice-outside-settings.md) D), and while another
  tab's login is watched, it ends that watch as the list does
  ([ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge)).
- After a logout, a fill-only login fills the form when it is the document's
  first appearance of a start, as for any recipe. A document is filled at most
  once, so after a fill-only login on the list, which presses nothing there, the
  form reached in the same document is not filled; the tab asks, and a pick in
  the popup logs in on it.
- For an item without a password (ADR 0036), the form is a start page: when it
  fills the email and password on one page, no `advance` comes before the stop,
  so the login is refused `no-route` (`password-empty:no-advance`), unless the
  form asks for a passkey by itself and the item holds one
  ([ADR 0034](0034-answer-page-passkey-requests.md)), while a click on `other`
  from the list stops before the password.

Amended on 2026-10-17 by the owner's decision (00:11 UTC, decision card "A: send
it for generation"), after the owner's Chrome on Cloudflare still started
nothing on that form with the build above: the stored chooser had `other` but no
`afterOther`, since no login had clicked `other` there yet (read from the
service's database on 2026-10-16 15:36 UTC). The form was no start
(`login.refused` `not-started` `first-step-missing`) and, with a chooser on its
path, was never sent for generation. Now, when a chooser has `other` and no
`afterOther`, and its path in a top-level document shows a sign-in form while
the list does not show (checked again just before sending, else logged
`list-shown`), the extension sends that page as the `other` branch's first page:
the request a login sends after its own click on `other` (`base` the chooser,
`"branch": "other"`), held per chooser revision and branch as such a page is.
The service is unchanged; it writes the answer into `afterOther`. The page
announces again once the chooser comes back and starts on the branch as
`other-shown` above, with the same rules after a logout and for several matches.
Only a form that asks for the account is sent: it has a text, email, phone or
number field with no `autocomplete` or one for a username, an email or a phone
number, in the same form as the password field when one shows. The password form
after the person's own click on a listed profile belongs to `afterAccount` and
is never stored as `afterOther`, even beside a search box (logged
`recipe.generate` `skipped` `no-account-field`). The page is not sent right
after a submitted password form, nor while the document has stopped watching
after a refusal such as `account-ambiguous`; it is sent once the document
announces again, as after a pick in the popup or a reload. The log's
`recipe.generate` names it `page` `other`, with the chooser's ID and revision
once it is sent. A chooser whose `afterOther` starts on another path still gets
nothing on such a form.

Amended on 2026-10-13 by the owner's decision at 06:32 UTC
([ADR 0036](0036-passkey-after-the-identifier.md#account-lists)): an item
without a password but with a usable passkey also logs in from a list. The click
is chosen as above; it is the `advance` before ADR 0036's stop, which lies at
the branch's first step that fills the password or just past the branch (or the
click, without a branch), and the page after it is continued and its passkey
request answered as ADR 0036 says (implemented, local tests only).

### A shown account with a separate button, and usernames that are not emails

On 2026-10-12 around 08:40 UTC the owner's Chrome showed two more pages without
a field, neither with a password field (structure only, in the project notes):

- `https://wise.com/login` ("Welcome back"): one container holds, as siblings,
  the initials, the display name in an `<h3>`, the masked email (`w***@…`, one
  visible character before `@`) in a `<p>`, a "Log back in" `<button>` and a
  "Use another account" `<button>`. No button holds the account text.
- Instagram after a logout (`https://www.instagram.com/`): the saved profile
  shows its Instagram username, not an email, in a `<span>` beside a
  `div[role=button]` whose visible text is "Continue" and whose `aria-label`
  starts with "Continue" (likely "Continue as" and the username), then "Use
  another profile" and "Create new account".

Neither has an entry whose text holds an email, so neither is sent. The owner
decided at 08:36 UTC, from descriptions of these pages given before the capture:

- **A shown account with a separate button (Wise).** Besides a page with an
  entry that holds an email, a page is sent when an email-shaped token, in a
  text of at most 64 characters outside page chrome, a footer and `mailto:`
  links, sits in a container that also holds at most three elements meeting the
  [list entry](#list-entries) rule apart from its email requirement, none of
  which holds the token; the container is the token's nearest ancestor that
  holds such an element. The AI's account-list answer may then also name the
  button that continues with the shown account, by meaning as for `other`.
  Pateat clicks it only when the page shows exactly one account and that account
  fits the chosen item's username by the [execution](#execution) rule; otherwise
  it clicks `other`, or ends `account-not-listed` without one. With Wise's
  `w***@…`, fewer than 3 characters are visible, so Pateat continues through
  "Use another account".
- **Usernames that are not emails (Instagram).** When the chosen item's username
  is not email-shaped, a shown account fits when its whole text equals the
  username, ignoring case and a leading `@`; masked text never fits such a
  username. A shown account is an entry's text, or a text beside a separate
  continue button as in the previous point, which on Instagram is the `<span>`
  beside "Continue". To decide whether to send a page without an email-shaped
  token, the content script hands the background those texts outside page
  chrome, at most 64 characters each, and the background compares them with the
  usernames of the items that match the origin. The usernames never reach the
  page, and the AI sees each such text as `[account]`, so neither the matched
  username nor other listed names reach it. This reads the vault before any
  recipe exists, which ADR 0016 otherwise avoids. The check before a password
  fill compares only email and all-digit usernames, so for these usernames the
  exact match is the only check; one username names one account on a site.

Amended by the owner on 2026-10-12 (decision card answered "press" at 19:11
UTC), after Instagram's list was never sent in the owner's Chrome because the
item's username is an email and the list shows only the profile's Instagram
username: a page whose short texts name no matching item's username is still
sent when it also shows, outside page chrome, a control whose whole text (at
most 64 characters) holds a word for another (another, other, different, switch,
別の, 他の, ほかの, 切り替え, 切替) and one for an account (account, profile,
user and their plurals, アカウント, プロフィール, ユーザー), such as "Use
another profile" or "Switch accounts", and that the `other` rule above could
click. Every short text the page handed over is then hidden as `[account]`,
since any of them may name an account. A control whose text holds one of those
texts would be left out of the page sent, so it does not count; nor, as a
precaution, does one whose `aria-label` holds one. A page without another such
control is not sent: "Not taro? Switch accounts" beside the name taro, or
"別のアカウントでログイン" under a heading "ログイン" beside the list. The login
then clicks `other` by the [execution](#execution) rule, since no shown account
fits the username, and the next page is generated as that branch. The page right
after a sign-in is not sent and is logged as `after-sign-in`. The words are a
local list, as the passkey button words are, and name no site
([ADR 0033](0033-no-site-specific-features.md)). Known cost: a signed-in page on
a matching site that shows a short text beside a button and such a control in
its content, such as "Manage other accounts" or "Create another account", can be
sent (about $0.007, at most once in the 10-minute window), and the AI abstains
there. Not covered: a control worded only "Not you?", "Use a different email" or
"Add account".

Amended by the owner on 2026-10-12 (decision card answered "exclude" at 19:45
UTC), after a github.com pull request page was read as a list because a comment
showed the username beside its buttons: a list, of names or with an email, on a
page whose path has a segment that holds a matching item's username, as the
service-bound check refuses it (`username-shown`), is not read or sent, as a
list or as a sign-in entry ([ADR 0031](0031-sign-in-entry-pages.md)). The worker
compares the path with the matching items' usernames, which it now reads for
every list, before the page is read, and logs it at debug level as
`no-listed-account` with `username-in-path`, since such a page is a signed-in
page under the account's own name. No site is named
([ADR 0033](0033-no-site-specific-features.md)). A list on such a page was
refused once read before; this saves reading it and the failure its read could
log, and an entry offered beside such a list is no longer sent. An entry page
that shows no list is not compared here; since 2026-10-23 the entry route reads
the matching items' usernames itself and refuses such a path as `username-shown`
([ADR 0031](0031-sign-in-entry-pages.md#amendment-2026-10-23-the-matching-items-usernames-are-hidden)).

## Consequences

- Cloudflare logs in with the site default's profile and no action from the
  owner after the first login, which costs about
  $0.014 for two generation calls (about $0.007 each), plus one more when the
  "another profile" branch is first taken.
- Pages with an email in an entry outside the header and navigation, on
  vault-matched sites, can be sent once a day per path even when signed in in
  another tab; the AI abstains on them. D1's generation log shows how often.
  Since 2026-10-17 such a page is not sent within an hour of Pateat's login of
  the origin in another tab (above).
- A profile that resumes SSO or social sign-in leads to the identity provider,
  where Pateat does not act before
  [ADR 0026](0026-sign-in-through-identity-providers.md) is delivered (phase 4).
- With the 08:36 UTC extension, a page that shows an email next to at most three
  buttons, such as a signed-in settings page, can also be sent once a day per
  path, and on sites whose usernames are not emails the vault is read on pages
  without a field to compare the shown texts.
- Google's "Choose an account" list is expected to qualify through the entry
  rule, but its page and DOM are unverified.

## Alternatives

- Record the button the person clicked before a form appeared, and prepend it to
  the recipe: rejected by the owner (no learning from the person's operations).
- Always continue through "Sign in with another profile": rejected by the owner
  in favour of the default's profile.
- Pateat clicks the default's profile without asking the AI whether the page is
  an account list: rejected by the owner (the AI judges first). It would also
  need a vault read before any recipe exists.

## Amendment 2026-10-19: checked once the DOM is quiet

Amended by [ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md)
(owner, 20:22 and 20:23 UTC). "10 seconds after loading" in
[Which pages are sent](#which-pages-are-sent) and the content script's "ten
seconds to offer a page" now mean the wait of ADR 0057: it ends once the page's
DOM has not changed for 1 second, or 5 seconds after it began. A list that
renders after that wait is not sent on that visit. Not confirmed by the owner: a
text with an `@` that is not a list, announced only for the log (`not-a-list`),
is still announced when the 10-second window ends, unless a sign-in input is
offered first.

## Amendment 2026-10-23: sent without slots

The owner's rule (2026-10-23 11:19 UTC): every model call gets the same account
information unless there is a sound reason, and a reasoned difference is
recorded. A list of accounts was sent with the slots a form gets, custom field
names and the username's value shape included, only because the request contract
required at least one slot; the model maps no slot on a list. The owner chose
"do not send" (11:48 UTC): a list is sent with `slots: []`. The extension reads
no custom field for its shape and adds no value shape there; it still reads the
matching items' usernames, to compare the shown texts and to hide them. The
reason recorded: a list has no fields, its answer names only controls, and a
chooser fills nothing until a branch is generated, whose pages are sent with
their slots as before.

`recipeGenerationRequestSchema` takes an empty `slots` for an observation with
`accounts` and refuses any slot there ("A list of accounts has no slots"): the
service answers 400, and the generation role `invalid-request` without a call. A
list is still sent only when a matching item offers a slot. The list line now
reads: "An observation with accounts lists saved accounts and has no fields, and
its request has no slots: answer account-list when choosing one of them leads on
to signing in, else abstain. Never choose an account." So the generation role's
slot mapping reads as not applying, and the list request's prompt version
changes.

## Amendment 2026-10-23: the value the page set in the account input

The owner's decision (2026-10-23 22:32 UTC, "go with that for now", after the
criteria below were proposed in the thread): on id.moneyforward.com two vault
items matched, no site default was set, and every login was refused
`account-ambiguous` (Real Chrome, build `c3197c3`, 22:06 to 22:13 UTC). The site
remembers the last account: its `/sign_in` page comes with the email already in
the email input (`mfid_user[email]`'s `value` attribute set by the site), not as
text on the page, so the entries and texts above never see it. The 04:45 UTC
decision still holds otherwise: without a default and without such a value, the
account is chosen in the toolbar popup.

When several items match and none is the site default, on a site that is not
paused and in a tab that does not ask
([ADR 0062](0062-log-in-again-after-a-logout.md): after a rejected or stopped
login, after two logins in 10 minutes, or for a site that asks every time, ADR
0063), the login asks the document's content script which matching item's
username equals the value the page itself set in the recipe's inputs for the
`username` slot on the document's path. The item it names logs in, for that
document only:

- Only a value the page set before anyone could type counts. A content script
  that runs at `document_start` in every page and frame (`login-start`) records
  each text, email or telephone input's `value` attribute as the page inserts
  the input or sets the attribute. It stops for the whole document at the first
  trusted `keydown`, `beforeinput`, `input`, `change`, `paste`, `drop` or
  `compositionstart`, when Pateat starts a step or a detail fill there, or after
  64 inputs. A framework that copies typed text into the attribute, or mounts a
  new input holding it, does so only after such an event, and browser autofill
  and form restore set the property, not the attribute.
- Nothing recorded is nothing read: a document whose recording did not start
  with it, as after an extension reload, or an input inside a shadow root,
  compares nothing, and the attribute is never read later instead.
- The input must still hold the recorded value, every such input of the recipe
  on the path must hold the same one, and it must equal exactly one matching
  item's username, ignoring ASCII case only, unmasked and untrimmed. Otherwise
  the login is refused `account-ambiguous` as before.
- The worker reads every matching item's username, at most 32 items, one at a
  time, and sends them with the inputs' locators (`login.site.account`). An item
  whose username cannot be read or is excluded by the person compares nothing.
  Only the item's index comes back. The content script compares once per
  document, the first time every such input is there, and answers nothing after
  that, so a page cannot try one value after another to learn which accounts the
  vault holds.
- The chosen item is kept as a popup pick for this document would be (ADR 0021),
  without "make default": the login it starts uses it on its later pages, such
  as the password page that no longer shows the email. Unlike the person's pick,
  it is dropped, and the page asks, once the site is paused or the tab asks
  before that login starts.
- The values and usernames stay in the extension and are never stored, logged or
  sent. The choice is never saved as the site default, unlike the single match,
  and the log's `login.start` names it as `account` `site-value` with the item's
  ID.
- Another password manager that fills on load with untrusted events, on a page
  whose framework copies the value into the attribute, is recorded as the page's
  value: it is still the person's saved username, not typed text.

This is an exception to the rule that logins never read what the person types
([architecture](../architecture.md)). It lets the page, not the person, choose
which of the person's own matching items logs in; a credential still goes only
to an item that matches the page.

## Amendment 2026-10-24: one rule for a control for another account

Amended by [ADR 0078](0078-the-pages-own-account-switch.md). The owner found it
wrong that pages behave slightly differently (2026-10-24 01:35 UTC: "it is wrong
that the behavior differs slightly from page to page, so fix it properly"). A
list's `other` button, a recipe's `accountSwitch` and the page's own control for
another account are now clicked by one rule (`clickableSwitch` in
`apps/extension/src/page/account-list.ts`): never when its text holds an email
address, a masked text or a run of four or more digits, or words for another
action ("Add another account", "Sign out of other accounts",
別のアカウントを追加), and never when its click would reach a native submit or
image button of a form with a shown field. Any other control inside such a form
counts, since a remembered account's own password form can hold it. The
`continue` button keeps the rule above: it is refused inside a form with a shown
field.

## Amendment 2026-11-04: a list beside the sign-in form

Owner, 2026-11-04 11:30 UTC, after
[#1248](https://github.com/risu729/pateat/issues/1248): the same URL shows a
sign-in form or a list of accounts by the state of the browser's session, so a
chooser is no longer a recipe of its own kind. The list is stored under
`chooser` in the recipe document of its path, beside the sign-in form's
`layouts` when the recipe has them ([ADR 0060](0060-recipe-layouts.md), Both
kinds on one path). A new login there runs the list when the document reads one,
and the form otherwise; a repair adds the kind the page showed instead of
replacing the other ([ADR 0041](0041-repair-stale-recipes.md) section 6).

## Amendment 2026-11-08: the page after any sign-in

Owner, 2026-11-08 at 02:58 UTC, "likewise, fix everything that is split by
sign-in method for no reason". "The page right after a submitted password form"
was the only page after a sign-in that was never sent as a list of accounts, a
sign-in entry or a page asking for an identifier alone, and that a repair
skipped (ADR 0041). A sign-in by a code or by a passkey leads to the same kind
of page, and nothing gave a reason to treat it otherwise. Now the same skip
follows any of them:

- a form submitted with a code input marked `autocomplete="one-time-code"`
  counts as a password form does: for its document's next path and the tab's
  next document of its origin, and it also ends the document's watch for a
  sign-in form shown in place later (ADR 0016). A short numeric field without
  that mark does not count here, unlike on a code page: it may be a postcode, a
  phone number or a quantity in an ordinary form, where the skip would hide the
  next page for no sign-in (agent's choice, after review);
- a passkey assertion Pateat returned to a tab's top document counts as that
  document's submission, so the tab's next document of its origin within a
  minute is the page after a sign-in. A sign-in in place within that document is
  not seen this way, as the content script does not hear of the answer.

## Amendment 2026-11-17: a passkey request on a page that shows another account

Owner (risu), 2026-11-17 at 13:51 UTC: option A, the recommended option of the
first decision of the proposal
`designs/passkey-account-typed-email-proposal-ja.md` in the project files: "when
the page's form or headings show exactly one unmasked email address and it
equals the username of a matching item other than the default, do not answer
with the default: open the chooser window with that item first". Context:
[#1670](https://github.com/risu729/pateat/issues/1670): OpenAI's vault held
three items with passkeys, the site default was another one than the account the
person typed on `auth.openai.com`, and the page's passkey request named no
account (an empty `allowCredentials`), so Pateat answered with the default.
Until now the address a page shows only stopped a login that would fill another
account (`showsOtherAccount` in `apps/extension/src/page/accounts.ts`), and the
page's values chose an item only without a default (the amendment of 2026-10-23
above).

A passkey request the person's click made, that waits for no autofill choice and
names no credentials (discoverable), and that the site default would answer, now
first compares the address the top page shows:

1. **What is read.** Pateat's isolated passkey script reads, as the request
   comes and without waiting, the rendered text of the form that holds the
   focused element (the control just clicked), else of the page's only shown
   form, and of the first eight `h1` to `h3` headings. Never the header,
   navigation, footer, `mailto:` links, `<address>`, frames, `<output>`, live
   regions or editable text, and never an input's value (#932). The page shows
   an account only when that text holds exactly one email address, unmasked; a
   masked one, or two different ones, show none.

2. **One address a document.** The document's requests are read until one finds
   such an address. That first address is kept and goes with that request and
   with each later such request of the document, which never read the page
   again, so a page cannot try one address after another. Nothing shown yet
   means the rules as before.

3. **Compared in the extension.** The background compares the address, ignoring
   case, with the login username of each matching passkey's item (read from the
   crypto Worker as ADR 0080 reads it, only where the settings let the item's
   username be filled) and with the user name stored with the passkey. The
   address and usernames are never stored, logged or sent; `passkey.request`
   logs only `pageAccount` `other`.

4. **What happens.** When the address fits a matching item that is not the site
   default, and no passkey of the default fits it, the request opens the chooser
   window instead of signing: the fitting passkeys first, then the default,
   marked **Default**, then the rest. Nothing is signed without a choice. Where
   the window cannot open (a private window, a background tab, too little of the
   request's time left), the request is handed on as `page-account`, never
   signed with the default.

5. **Precedence.** In this order:
   1. A login of the page's origin running in the tab answers with its item,
      whatever the page shows (ADR 0027).
   2. A request's list of credentials decides.
   3. A site whose default counts as unset (paused, ADR 0062, or asking every
      time, ADR 0063) asks as before.
   4. The page's display, as above.
   5. The site default answers.

   A login that moved to the page
   ([ADR 0036 amendment of 2026-11-17](0036-passkey-after-the-identifier.md#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17))
   takes the site default's place in steps 2 to 5 (an agent's choice, below): a
   list naming only other items' passkeys is handed on as
   `login-item-no-credential`; a site whose default counts as unset opens the
   chooser with the moved login's passkeys first; the page's display opens it
   with the fitting passkeys first, then the moved login's; otherwise its item
   answers.

The agent's choices, not confirmed by the owner:

- The form read is the one holding the focused element, else the only shown
  form; with several forms and none focused, only the headings are read.
- A page that shows a field to type text into (a text, email, telephone, search
  or URL input, a textarea or editable text, not read-only or disabled) outside
  its header and navigation reads nothing, since its text may echo what is typed
  there; the page after the email, as OpenAI's method selection, has no such
  field. The owner's "an echo of what was typed" is read
  as such a live echo in the same page, not as the next page naming the account
  the person entered, which is the case the decision is for.
- The document is read at each such request until an address is found ("read
  once per document" read as "compared once per document"), so a request made
  before the page showed its account does not use up the document's comparison.
- "Compared once per document" is refined to "one address per document": the
  first address found is kept and sent again with each later click's request of
  the document. Sending it only once would let the next click, after the person
  closed the chooser, sign in with the site default unasked, as in #1670. Only
  that first address is ever sent, so the page still cannot try different ones.
- A login that moved to the page is held to steps 2 to 5 of rule 5 as the site
  default is, so it never signs in with another account than the one the page
  shows, and a site whose default counts as unset asks for it too
  ([ADR 0036 amendment of 2026-11-17](0036-passkey-after-the-identifier.md#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17)).
- The item's username counts where the passkey's stored user name does not name
  the address, and the reverse; a username that cannot be read compares nothing.
- With no site default, or several items that fit, the chooser opens as before,
  with every fitting item first; the page's display does not reorder a site
  without a default.
- Whether OpenAI's page shows the address in its form or headings has not been
  checked on the real site.

## Amendment 2026-12-24: a remembered account's card in place of a stored form

**Problem.** After a sign-out, muse.ai's page `/` shows the remembered Meta
account's name with "Log in" and "Use another account", and no input
([#2048](https://github.com/risu729/pateat/issues/2048)). Two things kept Pateat
from doing anything there in the owner's Chrome on 2026-12-24 at 16:49 UTC:

- The page was described as a list with one entry, whose text began at the
  page's first words, and with no control, and the model abstained
  (`insufficient-evidence`). An element around the whole page was clickable by
  its `tabindex` or its cursor, and an address in the page's text made it an
  entry; every control inside it was then left out as an entry's own.
- Where a recipe's form is expected, only a list by email is reported and sent
  for repair ([ADR 0041](0041-repair-stale-recipes.md), section 6), so read
  rightly, as a name beside buttons, the page would not be sent at all.

**Decision** (owner, 2026-12-24 18:02 UTC, decision card "On the page with only
"Log in / Use another account" that muse.ai shows after signing out, may Pateat
press "Use another account"?", answered "Press it after the AI checks"): the
page is sent to the model with its short texts hidden, and when the answer says
that it is a choice of accounts, Pateat presses the control for another account
and goes on to the password and the code. "Log in" is not pressed, as a display
name does not say which item's account it is. Pressing without the model, and
leaving the press to the person, were the options not chosen.

How it is done (the agent's choices):

- A path where a recipe's first step is watched but missing, and which lists no
  account by email, is reported after the step wait, once per path, when it
  shows short texts that may name an account beside a control for another
  account
  ([the same rule](#a-shown-account-with-a-separate-button-and-usernames-that-are-not-emails)
  as for a first page). Not when the page shows a sign-in input, asks for an
  identifier or a secret answer, or is the page right after a submitted sign-in
  form.
- It is sent as a list under the limits of a start page's repair: once per
  document, and once per recipe, device and UTC day after an answer that adds
  nothing. Every shown text is hidden as `[account]`, or only those that name a
  matching item's username when one does.
- A signed-in page shows such texts more easily than a list by email, so it is
  also held back as a first page is: on a paused site (`paused`,
  [ADR 0062](0062-log-in-again-after-a-logout.md)), and within an hour of
  another tab's login of the origin unless the tab asks for an account
  (`signed-in-elsewhere`). As for any start page, it is not sent after a sign-in
  or where a signed-in marker the recipe learned shows. A list by email is sent
  as before.
- The tab that signed in keeps its login's record after a sign-out, until a
  first step shows again ([ADR 0021](0021-account-choice-outside-settings.md)
  D). There the page is sent as in any tab, without releasing that record; the
  stored list then shows as a first step and releases it. In the document the
  login ended in, a list already showing starts a login by itself only when such
  a card was reported there since the login ended; what the login left showing
  starts none, as before.
- **Log in now** sends a page that lists accounts, by name or by email, as the
  list. The page reports what it shows again for it after the step wait. By
  name, it is not sent where a learned signed-in marker shows or right after a
  sign-in (`not-a-login-page`), since a stored list presses its control by
  itself on later visits. The limits above count as well: a page already sent
  from the same document, or a recipe held for the day, answers
  `repair-not-due`.
- Every check of such a page first looks for the words of a control for another
  account in its text, and searches the page's controls only when they show.
- The answer adds a chooser layout beside the recipe's form. The login on it is
  the existing one: a display name fits no username, so `other` is clicked, once
  per login.
- The form after that click is generated as the layout's `other` branch, also
  when it is the recipe's own stored form: one more call, about $0.007, once,
  and a code page's handler is learned again for the branch. Going on with the
  stored form instead would let a login move from a chooser to a layout of
  another kind, which the attempt record, its resumption on the next page and
  the service's writes for a branch do not know. Copying the form into the
  branch before any press was not done either: the button may lead to a
  different form, and a stored branch keeps the right one from being sent.
- An element that only `tabindex` or `cursor: pointer` makes clickable is no
  entry when it holds more than three innermost clickable elements with words.
  Three is the limit a text beside buttons has already
  ([Wise](#which-pages-are-sent), `maxBesideButtons`). It is no control around
  the texts inside it either, so a name beside its own buttons is read.
  Unchanged: a native button, a link and an element with an entry role, however
  many controls it holds, and an entry inside such a part of the page.

Known limits:

- Another tab gets nothing for an hour while the tab that signed in stays open
  (`signed-in-elsewhere`), unless it asks for an account.
- In the tab that signed in, a list by email in place of a form is still not
  sent, as before.
- The document a sign-in led to is not sent when that sign-in submitted a form
  with a password or a marked code, so a sign-out in place there waits for the
  next page load. In the document the login ended in, a card within 30 seconds
  of the end makes the tab ask for an account
  ([ADR 0029](0029-local-sign-in-state.md)).
- A card reported in a document before a login there is not reported again after
  a sign-out in place, until the page loads again or on **Log in now**.
- More than 8 short texts, or more than 8 controls, make the page's description
  incomplete, so it is not sent.
- A name is hidden where it stands alone or in a longer text with the same
  spelling, never where a longer text writes it differently: with "Taro" beside
  the buttons, "Welcome back, Taro Yamada" goes out as "Welcome back, [account]
  Yamada".
- A row clickable only by `tabindex` or its cursor, with an address and four or
  more worded buttons of its own, is no longer an entry.
- A signed-in page on the form's path that shows a name beside a control such as
  "Switch account" is sent, about $0.007, at most once per recipe, device and
  day, and an abstention there holds the real card back until the next UTC day.
- As for any chooser, once stored its button is pressed wherever its text shows
  on the list's path without a sign-in input, so a wrong answer about a
  signed-in page would press its account menu's control.

Tested locally with pages made up from the logged description. The real page's
markup was not read, and none of this is checked on muse.ai yet, nor where its
"Use another account" leads.

## Amendment 2026-12-25: the address a password page shows

Owner (risu), 2026-12-25 at 11:59 UTC, asked whether the address shown on
Microsoft's password page should decide which account is used: "Decide by the
address shown". Context:
[#2351](https://github.com/risu729/pateat/issues/2351): a university's housing
portal opened `login.microsoftonline.com` with the account already named, so the
page asked for its password alone. Three items matched, none was the site
default, and the login was refused `account-ambiguous`. The amendment of
2026-10-23 reads an input's value, and that page has none to read: its email
input stays in the form, transparent, of no size and empty.

When several items match and none is the site default, on a site that is not
paused and in a tab that does not ask, and a new login would start at a step
that fills a password and no username, the page's text names the account where
its inputs do not:

- **What is read.** The rendered text of the password input's own form and of
  the first eight `h1` to `h3` headings, with everything the amendment of
  2026-11-17 leaves out. It names an account only when it holds exactly one
  email address, unmasked. Nothing is read while the page shows a field to type
  text in outside its header and navigation.
- **An input's value first.** Where the page set a value in a username input the
  recipe has on the path, as in a read-only input, its inputs alone are
  compared, as before.
- **Which step.** The step the login starts at decides, not the path: Microsoft
  shows its email and its password page on one path. A step with both inputs
  counts where only its password shows
  ([ADR 0049](0049-start-at-a-later-step.md)). A verification page keeps its own
  rule ([ADR 0035](0035-page-kinds-per-site.md)), and a login that goes on from
  an earlier page keeps its account.
- **Only the page's own text.** Once anyone typed in the document or Pateat
  started a step or a detail fill there, no text is read, since a page may show
  what was typed. Nor is it where the recording of the amendment of 2026-10-23
  did not start with the document or ended at its limit of 64 inputs.
- **When.** At once where the page shows such an address with its password. Else
  it is looked for once more when the page has loaded and its DOM has had no
  change for a second, at most 2 seconds later
  ([ADR 0082](0082-waits-on-signals.md)), as a page may show it after the
  password. The login asks in the popup only then; where one of the items has an
  SSO method, the popup already offers the choice meanwhile. An account picked
  there during the wait wins.
- **Once a document.** The content script answers one such question and nothing
  after that, whichever way it compared, so an email page that already asked it
  leaves none for a password page shown later in the same document.
- The rest is as in the amendment of 2026-10-23: at most 32 items, only the
  item's index comes back, the item is used for this document and the login it
  starts, `login.start` names it `site-value`, and nothing is saved as the
  default. The address and usernames are never stored, logged or sent.
- **An automatic login.** The person picked nothing, so the login is none of
  their picks: the site does not ask every time after it
  ([ADR 0063](0063-switch-accounts-from-the-popup.md)), it counts for the guard
  against repeated logins and stops when the site is paused
  ([ADR 0062](0062-log-in-again-after-a-logout.md)), and one that ended at a
  challenge starts again once, reading the new page's account
  ([ADR 0027](0027-per-account-login-routes.md)). Until a fix later the same
  day, such a login was treated as a pick there, also under the amendment of
  2026-10-23, so each site asked in the popup after its first one until the
  browser closed.

Accepted with it: another site can open a page such as Microsoft's with an
account of its choice named in the link (`login_hint`), and the item of that
account then logs in without a question. It has to name an account the vault
holds for that page, and the password goes only to the page the item matches.

Not done: a saved default still wins over the address, and a fill for another
account than the one shown stops as before. A masked address picks nothing, as
two accounts can share a mask. A page that shows a second address in the form,
such as a help desk's in plain text, still asks in the popup.

## Amendment 2026-12-25: the password page after an account's entry, shown alone

The address rule above did not reach the page it was made for everywhere
([#2351](https://github.com/risu729/pateat/issues/2351)): on 2026-12-25 at 13:16
UTC, in the owner's Chrome, "Sign On" on `my.unsw.edu.au` opened Microsoft's
`/[id]/oauth2/v2.0/authorize` with "Enter password" for a remembered account.
The recipe of that path is a list of accounts, whose `afterAccount` branch holds
exactly this page. A new login could start on the list or on the `other`
branch's form (`other-shown`, 2026-10-16), not here, so it ended
`first-step-missing` and nothing was filled.

A new login now also starts on the `afterAccount` branch without a click
(`account-shown` in the attempt record and as `list` in `login.start`), by the
rules of `other-shown`: the branch's first step is on the list's path and shows,
and the list does not show. It runs that branch alone, with its handlers and
markers. The details are the agent's:

- **Only a password.** The branch's first step fills a password, and the branch
  types no identifier. One that starts with a code, a press or an identifier
  does not start a login by itself, as such a page may follow a sign-in or ask
  for another account.
- **The other form first.** Where the `other` branch's form shows, the login
  starts there. Beside an identifier input the page asks to fill, the password
  alone does not start
  ([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).
- **The form's own step first.** Where the recipe also holds a sign-in form on
  that path and the password is a later step of it, the login starts there, as
  before, with that start's check that the page is not signed in
  ([ADR 0049](0049-start-at-a-later-step.md)).
- **The account** is chosen as on any page that asks for a password alone: the
  saved default, the only match, or the address the page shows; else the popup
  asks. The address counts on the `other` branch's form too, where that form
  asks for a password alone. A fill for another account than the address shown
  stops, or presses the page's control for another account where the recipe or
  the page has one ([ADR 0078](0078-the-pages-own-account-switch.md)).
- **A passkey** goes before the password here too
  ([ADR 0036](0036-passkey-after-the-identifier.md)): the rule that a click on
  the list comes first holds only for a login that clicks there. This changes
  `other-shown` as well.

Since the page is a start, it also does what any first step does, as listed for
`other-shown` above. The person's own click on the list leads to the same page:

- In the same document nothing starts by itself after a login ended
  `account-not-listed` or the page was refused `account-ambiguous`, until a
  reload or a pick in the popup. After a login that finished there, as
  `wrong-account`, the page counts as shown after a logout.
- In a new document a login starts as on any password page. Where several
  accounts matched, the address of the account they clicked picks the item. With
  a saved default the list did not show, that default is used, unless the
  address shows another account.

**Known limits.** With a saved default or a single match, a page that names its
account by a name or a masked address gets that item's password, as every
password page does, also right after the person clicked another account on the
list; the site then refuses it. As for any first step, a signed-in marker the
page shows does not keep the login from starting, nor does another recipe's
later step on the same path. Several list layouts are ranked by their buttons
and the page's language, and only the first one's branch is started, as for
`other-shown` (since 2026-12-26, that of
[the layout whose form shows](#amendment-2026-12-26-the-form-in-front-of-a-hidden-list)).

Checked in the owner's Chrome on 2026-12-25 at 17:52 UTC: "Sign On" opened the
same page after a sign-out from Microsoft, and the login was `authenticated`
with no time spent by a person.

## Amendment 2026-12-25: a list of one account

Owner (risu), 2026-12-25 at 14:57 UTC, asked whether Pateat should press by
itself when Microsoft's "Pick an account" lists only the university account:
"Press it by itself when there is only one", told that it will also press when
they want to sign in with another account. Context:
[#2351](https://github.com/risu729/pateat/issues/2351): at 14:50 UTC, after a
sign-out, "Sign On" on `my.unsw.edu.au` opened that list with one account and
"Use another account". Three items matched, none was the site default, and the
login was refused `account-ambiguous`.

When several items match and none is the site default, on a site that is not
paused, is set to log in and in a tab that does not ask, a new login on a list
in the tab's own page asks the content script which matching item's username
equals the only account the list shows:

- **One account in total.** The list shows exactly one address, unmasked, in a
  row or beside its button. None is named when it also shows:
  - a masked one, one the vault does not hold, or the same address again, as a
    work and a personal account of one address;
  - another address in any control, also one that cannot be clicked, as a
    disabled button, or one that cannot be read. A link to write mail does not
    count, but a short text with an address near a button does, as "Help:
    <help@uni.example>";
  - a row built like the address's own without a readable address, as a phone
    number, a plain username or a display name. Only a row whose every word
    belongs to an action, as "Use another account" or 「アカウントを追加」, is
    no account. Those words are known in English and Japanese; in another
    language the action counts as a row, and the popup asks.
- **A quiet page.** The list is read once the page has loaded and its DOM has
  had no change for a second, as a row may come later. A page that still changes
  after 2 seconds names none ([ADR 0082](0082-waits-on-signals.md)), nor does
  one the person clicks in meanwhile. So the popup may offer its choice up to 2
  seconds later than before.
- **Its row only.** The login presses the row or its `continue` button, or the
  passkey button beside the list where the item can use it
  ([ADR 0079](0079-passkey-button-beside-an-account-list.md)). When the row is
  gone by then, or the item cannot log in, as without a password, nothing is
  pressed, not even the button for another account, and the popup lists the
  matching items. An SSO method saved on the item is not used here, as on the
  password page.
- The limits of
  [the address a password page shows](#amendment-2026-12-25-the-address-a-password-page-shows)
  hold here too: nothing is read once anyone typed or Pateat acted in the
  document, a document is compared once, at most 32 items are, nothing is saved,
  logged or sent, and the login is an automatic one. `login.start` names it
  `account` `site-value` with `list` `entry` or `continue`.

Accepted with it: the provider's list names an account the browser remembers,
not the one the person wants at the site they came from. If they wanted another
one, that site may be signed in to, or a new account made there, with the listed
one, where the provider asks for no password or consent. Going back to the list
in the same tab starts a login with that account again, until the guard against
repeated logins stops it
([ADR 0062](0062-log-in-again-after-a-logout.md)); a pause or a site default
prevents both. Three kinds of further accounts are not noticed: those behind a
"Show more accounts" control; those shown by a name or phone number alone, in a
row built differently from the address's own or on a list whose addresses stand
beside their buttons; and an address that is plain text outside any control and
in a row built differently.

Not done: taking the item that also matches the site the tab came from, which
would tell more about what the person wants.

## Amendment 2026-12-25: a row whose button has no words

An agent's choice, for [#2365](https://github.com/risu729/pateat/issues/2365).
Wise's "Welcome back" page is now a list of rows: the remembered account (the
name, the masked address with one visible character, "Personal"), "Log in to
another account", and a separate button "Create a new account". Each row is a
`<label>` with `cursor: pointer` that holds the row's words and its one control,
a `<button>` that shows only an arrow; the button's accessible name is the
label's text.

The address does not identify the item (at least 3 characters must show), so
Pateat had to press "Log in to another account"
([execution](#execution)). But a list's controls are the innermost clickable
elements, here the arrow button, and an element without words is not described.
The page was sent with "Create a new account" as its only control, the recipe
got no `other` button, and every login there ended `account-not-listed`.

A `<button>` without words is therefore not counted as a control of its own when
the `<label>` around it is its label, is clickable by the
[list entry](#list-entries) rule and shows words. The label is the control: it
is described, named by its text and clicked, and the browser passes the click on
to the button. Every rule for a control for another account still applies, also
the one about a button that submits a form with a shown field, which looks at
the label's button. A label whose button is disabled is not clicked. Still a
control of its own:

- a button with an `aria-label`, `aria-labelledby` or `title`, since it may do
  something else than the row says, such as removing the account;
- a passkey button, which the `passkey` branch
  ([ADR 0079](0079-passkey-button-beside-an-account-list.md)) presses by the
  button's own locator.

The number of characters a masked address must show is the owner's and stays.

A recipe stored while the row was not seen is not repaired by itself:
[ADR 0041](0041-repair-stale-recipes.md) (section 6) sends a list only when a
button that the recipe names is missing, and this one names none. It has to be
revoked once.

Tested locally with the structure read in the owner's Chrome and made-up texts.
Not yet checked on Wise, nor where "Log in to another account" leads.

## Amendment 2026-12-26: the account of the login that moved the tab

An agent's choice, not confirmed by the owner, for
[#1670](https://github.com/risu729/pateat/issues/1670). On 2026-12-26 at 10:28
UTC the owner picked an account in the popup on `chatgpt.com`. That login typed
the address and the mailed code. The site then moved the tab to
`https://auth.openai.com/email-verification`, which asks for a second code. Two
items match that page and none is its default, so Pateat would have asked for
the account again, though the page belongs to the sign-in that the pick started.

A passkey request on such a page already takes the item of the login that moved
there (owner, 2026-11-17, option D of
[ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17)).
The same now holds for a login that starts there:

- **When.** The tab's last login ended because the tab moved to this page's
  origin, and the new login chooses its account at most 30 seconds
  (`SITE_MOVE_MS`) after the last step, or the last code, of the one that ended.
  Any site counts, as for the passkey. Not after a login that only fills, that
  is part of an SSO sign-in, that ran in a frame, or that was left to the person
  before the move, as they may have gone there themselves.
- **Until when.** A page that asked for its account within those 30 seconds may
  still use it until two minutes after the step, as its form may not be ready,
  or its code page be learned first. A page without a sign-in form or code page
  asks for none, so one on the way changes nothing.
- **Used once.** The next login of the tab uses the account up, whichever it
  takes, so a later one in the same page, as after a logout, asks.
- **Once in ten minutes a tab.** For 10 minutes after a login started with such
  an account, the tab hands on no other, unless the person picked the account of
  the login that ended in the popup. Two sites that send the tab back and forth
  would otherwise be logged in to over and over; now the second move asks in the
  popup, as before. A worker that restarted still knows it.
- **When it cannot log in there,** as an item without a password at a password
  form, or on a list that neither shows it nor has a button for another account,
  it is forgotten and the popup asks, as before. No recipe is repaired for it.
- **For which choice.** Only where the popup would ask: several items match the
  page, the login's item is one of them, none is the site's default, and the
  page is set to log in automatically. A paused site, a tab that asks, the
  account the page itself shows and one the person picks there go first, as
  before. An SSO sign-in is not offered for it by itself.
- **How it is kept.** Like an account the page shows: for the login that starts
  there, named `site-value` in the log, no pick of the person's, and never saved
  as the default. A list of accounts that does not show it gets its button for
  another account pressed, as for a default. From the login's start it takes the
  place of the pick of the login that ended. Before, it is remembered in memory
  only, so a worker that restarted then asks.

The checks of the page stay: a page that shows another account gets nothing
typed, and a mailed code for another address is not used.

Accepted with it: a site that sends the tab on within the 30 seconds decides
where the account is used next without a question, as a redirect to a page with
a single match does already. The item has to match that page.

Known limit: it is no pick of the person's, so where a login starts at a code
page the site's 10 minutes after an earlier such start still hold
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler)).
A second account picked within them gets its second code typed by the person.

Known limit: where one of the items signs in with an identity provider, the
popup and the badge ask for the account from the page's first announcement until
the login starts, as while a code page is learned.

Not chosen: reading the address in the sentence that says where the code was
sent. Some sites mask it, and where it stands differs from page to page. Nor
does the item win over a saved default, which is the person's own choice for
that site; a default for another account is then stopped by the page's account.

Tested with synthetic pages only; not yet checked on OpenAI.

## Amendment 2026-12-26: the form in front of a hidden list

An agent's choice, not confirmed by the owner, for
[#1670](https://github.com/risu729/pateat/issues/1670). On 2026-12-26 at 12:55
UTC "Log in to another account" had been pressed by hand on `chatgpt.com`,
which opened the dialog "Log in or sign up" with its e-mail field and hid the
list behind it. The owner then picked the other account in the popup. That login
ended `account-not-listed` with nothing typed, although the dialog's form is the
stored `afterOther` branch.

A list counts as shown when one of its two buttons or an account listed by email
shows, and it goes before a branch's form ([execution](#execution)). The list's
`continue` button is named by its text "Log in", which the sidebar's own "Log
in" button has too. So the hidden list counted as shown, and nothing on it could
be clicked.

Now, while the page shows the first step of one of the list's branches, the list
counts as shown only by its `other` button or by an account listed by email, no
longer by its `continue` button. Without either, the login starts on the form
(`other-shown`). Where the list has several layouts
([ADR 0060](0060-recipe-layouts.md)), any layout's `other` button counts as the
list, and a login on the form takes the best ranked layout whose branch's form
shows, then the newest.

Known limits:

- Where no branch's form shows, the sidebar's button still counts as the list.
  So a dialog whose form is not stored as the list's `other` branch yet is not
  sent for generation while that button shows; the branch is learned after
  Pateat's own click on `other`.
- A list of names that are no email addresses, whose `other` button does not
  show, now gives way to a branch's form beside it. The login then types the
  account into the form.
- A recipe that also holds the form as a layout of its own starts on that
  layout, as on a page without the list. It may first have to learn the page for
  the mailed code, though the branch knows it.

Tested with synthetic pages only; not yet checked on ChatGPT.

## Amendment 2027-01-01: the address a code page shows

[#2665](https://github.com/risu729/pateat/issues/2665): Microsoft asks a
signed-in session for the authenticator app's code again, on a page that shows
the account's address above the code's input. Three items matched and none was
the site default, so a login that starts there would ask in the popup.

The rule of
[the address a password page shows](#amendment-2026-12-25-the-address-a-password-page-shows)
now also holds where a new login starts at a step that fills the authenticator
app's code and no username. That the address decides is the owner's choice of
2026-12-25; its use on a code page is the agent's. Everything else of that
amendment stays, with two additions:

- The inputs of the code itself, one or split into digits, are text inputs, and
  do not count as a field to type text in. Any other such field the page shows
  still picks nothing.
- The page's words must say that the code comes from an authenticator app
  (`codeFieldSource`). Where a code was mailed, the address shown is the one it
  went to, which need not be the account's.

What such a login then types and presses is held to
[ADR 0049](0049-start-at-a-later-step.md#amendment-2027-01-01-a-first-step-that-types-the-code-alone).

The page is on the path of Microsoft's list of accounts, where no login started
until its form is stored beside the list
([ADR 0041 section 6](0041-repair-stale-recipes.md#6-chooser-and-sign-in-entry-recipes)).

Tested with synthetic pages only; not yet checked on Microsoft.

## Amendment 2027-01-01: a list without a passkey button

An agent's choice, not confirmed by the owner, for
[#2664](https://github.com/risu729/pateat/issues/2664). Agoda's sign-in frame
shows the one account it remembers with the buttons "Continue", "Sign out",
"Other ways to sign in", "Terms of Use" and "Privacy Policy". Both requests for
that page, on 2026-12-31 and 2027-01-01, ended `truncated` at exactly 1,024
output tokens, so no list was stored and the login never started. No other
request in about 2,000 logged calls was cut off; the longest complete answer had
477 tokens.

Reproduced with a made-up page of the same buttons: Claude Opus 5.5 answered
with a complete `account-list` that named "Other ways to sign in" as
`passkeyButton`, took that back and wrote its answer again, until the limit or
the 10-second timeout. The local check drops such a button anyway
([ADR 0079](0079-passkey-button-beside-an-account-list.md)).

Now the list's prompt line and its `account-list` answer have `passkeyButton`
only when the list shows a button that this check would keep: one whose label or
locator names a passkey or security key, not its registration. Any other list
gets an answer format whose `account-list` has no such field, and its own prompt
version. The shared instructions and the form plan's answer, which a list may
not give, still name the field. The list line of both also says that a list is
one "also when buttons beside them sign in another way": in a small sample on a
recorded list beside such buttons, the model abstained on 3 of 8 and 4 of 12
tries without the field and those words, on 1 of 12 with the words, and on 1 of
8 before this change.

Checked with the production model and prompt on 2027-01-01: the made-up page was
answered as a list with "Continue" in 4 of 4 tries in English (25 output tokens
each) and 5 of 5 in Japanese. Of the 25 recorded pages with accounts (14 lists
and 11 to abstain on) and three made-up lists, asked once each, none was cut off
and two differed from the expected answer, each by naming no `other` button.

Checked in the owner's Chrome on 2027-01-02 at 00:17 UTC (build `4adc71cd`): on
Agoda's page with one remembered account, the recipe was repaired to revision 2
and the same visit ended `authenticated` after 18.3 seconds, with nothing
pressed by a person and no code asked for. Which button Pateat pressed was not
read, as the local log was locked.

Known limits:

- A list that does show a passkey button still gets the field, so the same loop
  is possible there; none was seen. Only two made-up lists, one try each,
  checked that prompt: no recorded page with accounts shows such a button.
- A button that signs in with a passkey without saying so in its label or
  locator was dropped before and is not asked for now.
- A `truncated` answer is still not asked of another model (ADR 0014).
