# ADR 0016: Automatic recipe generation on pages with a vault match

Status: accepted by the owner on 2026-10-11. Amends
[ADR 0009](0009-install-time-https-site-access.md); amended by
[ADR 0018](0018-recipe-generation-route.md), by the owner's account-switch
decision of 2026-10-11
([Pages where no recipe starts](#pages-where-no-recipe-starts)) and by the
owner's username shape decision of 2026-10-11
([Username shape](#username-shape)), by the owner's retry decision of 2026-10-12
(condition 4), by the owner's identifier-page decisions of 2026-10-12
([Pages that ask for an identifier alone](#pages-that-ask-for-an-identifier-alone)),
and by [ADR 0027](0027-per-account-login-routes.md) (implemented): each request
also offers the matching items' allowed custom fields by name and position, with
the Text shapes all of them agree on, read just before sending as for the
username. Implemented in the extension
([Background execution](../architecture.md#background-execution)), including
that amendment; the service route enforces the retry window as well
([API README](../../services/api/README.md#recipe-generation)). Amended on
2026-10-13 by ADR 0021's
[site count badge](0021-account-choice-outside-settings.md#site-count-badge)
(implemented on 2026-10-23): condition 2's vault match is no longer the only
vault access a page without a recipe gets. Amended on 2026-10-16 by
[ADR 0039](0039-redacted-token-path-segments.md) (owner, 14:10 UTC,
implemented): a page whose path may carry a token is observed and sent with
`[id]` in place of each such segment, replacing the 2026-10-11 choice below that
such a page is never observed. Amended on 2026-10-18 by
[ADR 0029](0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18)
(owner, 08:05 UTC, implemented): a later login's signed-in page is also
observed, once in 30 days per recipe and branch, as an exception to the
Consequences' "Other pages are never observed".

Amended on 2026-11-08 by
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-11-08-the-page-after-any-sign-in)
(owner, 02:58 UTC: no rule split by sign-in method): "the page after a submitted
password form" below also means the page after a submitted `one-time-code` form
or a passkey Pateat answered.

Amended on 2026-12-30 (an agent's choice, not confirmed by the owner;
implemented): the radio buttons of
[a choice the page has already made](#amendment-2026-12-30-a-choice-the-page-has-already-made)
no longer make a login page's description incomplete.

Amended on 2026-10-18 by [ADR 0049](0049-start-at-a-later-step.md) (owner, 01:40
UTC, implemented): a page that shows a later step a login may start at is not
sent; the existing recipe logs in there.

Amended on 2026-10-19 (implemented; a clarification, not an owner decision):
[the identifier input's `autocomplete`](#amendment-2026-10-19-autocomplete-tokens-of-an-identifier-input)
is read as the attribute's tokens.

Amended on 2026-10-19 by the owner through
[ADR 0053](0053-passkey-only-generation.md) (the vault check by decision card at
14:08 UTC; implemented): condition 3 also admits a page without an input that
shows only a button naming a passkey or security key, and condition 2 gets a
second vault access to decide whether such a page is sent
([passkey-only start pages](#amendment-2026-10-19-passkey-only-start-pages)).

Amended on 2026-10-19 by
[ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md) (owner, 20:22
and 20:23 UTC, implemented): a page
[that asks for an identifier alone](#amendment-2026-10-19-the-wait-ends-when-the-dom-is-quiet)
is offered once the page's DOM is quiet for a second, at most 5 seconds, instead
of after 10 seconds; the 10 seconds for a sign-in input are unchanged.

Amended on 2026-10-19 by [ADR 0058](0058-automatic-recipe-removal.md) (owner,
20:28 UTC, implemented): a page whose recipe the chosen item cannot run is
generated again, its recipe revoked first, though a recipe starts there.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md) (owner,
implemented): condition 1 reads "the site is not paused": a timed pause, an
exclusion rule, or a private window while automatic login is off there keeps the
page from being sent (`recipe.generate` skipped `paused`).

Amended on 2026-10-24 (owner, 09:06 UTC, decision card "A: send when the URL
changes", implemented):
[a same-document URL change is a new page](#amendment-2026-10-24-a-same-document-url-change-is-a-new-page)
whose sign-in input may be sent within 10 seconds of the change.

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (accepted by the
owner on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests only): a
recipe holds up to three layouts, a continuation and a page judgement name the
layout they continue or judge in `branch`, and generated pages, judged pages and
the signed-in page sample of the ADR 0029 amendment are kept per layout. A page
where any layout's first step shows is a page where a recipe starts.

Amended on 2026-10-23 by [ADR 0067](0067-software-keyboard-entry.md): an empty
read-only password input beside the page's software keyboard counts as a sign-in
input for condition 3.

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; delivery 3, implemented): a frame's page is sent too when the
item matches both the frame's and the tab's URL and the frame is shown in the
page.

Amended on 2026-11-10 (owner, 02:29 UTC, decision card "A: read the heading and
番号 (number)", implemented):
[an identifier input's label by layout, and customer numbers](#amendment-2026-11-09-an-identifier-inputs-label-by-layout-and-customer-numbers).

Amended on 2026-11-18 by
[ADR 0060](0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)
(owner, 2026-11-19 01:37 UTC):
[a page where no recipe starts](#pages-where-no-recipe-starts) that shows
another recipe's form unchanged starts that recipe instead of a new one.

Amended on 2026-11-21 by
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (owner, decision card
answered option A at 19:00 UTC, implemented):
[an identifier split over several inputs](#amendment-2026-11-21-an-identifier-split-over-several-inputs)
counts as one input, which changes the "Not covered" line on a text input beside
another.

Amended on 2026-12-09 by [ADR 0091](0091-chosen-characters-of-a-secret.md)
(owner, 16:25 UTC, implemented): a login page's description marks each input of
a secret's chosen characters with `characters: { group, member, of }`, never the
position the page names next to it, and labels the group's first input by the
sentence above the group.

Amended on 2026-12-11 by the owner (02:57 UTC, implemented):
[a field named only by its table cell's header](#amendment-2026-12-11-a-field-named-only-by-its-table-cells-header)
is labelled by that header, so the identifier rule below may read it.

Amended on 2026-12-11 by
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far)
(owner, 04:51 UTC, "both"; implemented):
[payment pages are observed too](#amendment-2026-12-11-payment-pages-with-a-card-hint),
not tied to a login, for the card judgement.

Amended on 2026-12-24 by an agent, not confirmed by the owner (implemented):
[a lone `number` or `tel` input that asks for a customer number](#amendment-2026-12-24-a-customer-number-in-a-number-or-tel-input)
asks for an identifier alone too.

Date: 2026-10-11

## Context

AI generation is the main way recipes are made
([ADR 0013](0013-service-held-recipes-and-settings.md)). ADR 0009 lets a
document without a cached recipe do nothing: no attempt, observation, policy
catalog or vault access. Generation therefore needs a rule for which pages
without a recipe are observed and sent to the service. Sending every page would
disclose browsing to the service and the provider and spend inference on pages
the owner never logs in to; a manual trigger needs a click on every new site.

## Decision

A top-level HTTPS document without a cached recipe for its origin (since the
amendment below: on whose path no cached recipe starts) is observed and sent for
recipe generation automatically when all of these hold:

1. The site is not excluded.
2. The vault has at least one item whose URI matches the origin under the
   existing provider URI rules. This is the only vault access a document without
   a recipe gets to decide whether it is sent; it needs an unlocked vault and
   does not read field values. Only a page that is about to be sent reads the
   matching items' usernames, for their shape
   ([Username shape](#username-shape)).
3. The page shows a visible `type="password"` input, or an input with
   `autocomplete="username"` or `autocomplete="one-time-code"`; or, since the
   amendment below, it asks for an account identifier alone
   ([Pages that ask for an identifier alone](#pages-that-ask-for-an-identifier-alone)).
4. No generation was attempted for the same origin and path in the previous 10
   minutes, whatever its outcome (a recipe, an abstention or a failure). The
   owner lifted the first rule of once in 24 hours on 2026-10-12, so a page can
   be tried again the same day; the 10-minute window, chosen without a new owner
   decision, keeps a page that reloads itself from calling the model on every
   load.

Example: opening `https://bank.example/ib/login`, with a Bitwarden item whose
URI matches `bank.example` and a visible password input, sends the page's
observation to the service. Generation costs about
$0.007 a page (the 16-page benchmark cost $0.108) and stays under the monthly
spend stop of
[ADR 0014](0014-claude-generation-provider.md).

The observation is the value-free `LoginObservation`
(`packages/contracts/src/observation.ts`) built by the extension; an incomplete
observation is not sent.
When the generated recipe is used, and the service route, are decided in
[ADR 0018](0018-recipe-generation-route.md).

Implementation choices that follow from this decision, made on 2026-10-11
without a new owner decision:

- A page whose path may carry a session ID or another token, such as
  `;jsessionid=`, an encoded query or a long letter-and-digit run, is never
  observed or sent, so the path never reaches the service or the
  [ADR 0012](0012-inference-request-log.md) request log
  ([AI evaluation harness progress](../plan.md#ai-evaluation-harness-progress)).
  Replaced on 2026-10-16 by [ADR 0039](0039-redacted-token-path-segments.md):
  such a page is sent with `[id]` in place of each such segment, so the token
  still never leaves the device.
- Only a page that shows such an input within 10 seconds of loading is sent, the
  same wait a login step gets; a form shown later, for example after a click, is
  not. Since 2026-10-12, a page that could be sent but shows nothing to send by
  then is logged at debug level as `nothing-offered`
  ([architecture](../architecture.md#local-log)). Since 2026-10-12 (added after
  this decision, after Vpass's post-logout login page was logged as not
  described), a page whose description is refused, fails its check or is
  incomplete is read again up to twice, one second apart, before it counts as
  not described, since a form rendered in steps may show its password input
  before the rest of it. A cancelled or replaced document stops at once. Since
  2026-10-17 (added after this decision, after UNSW's Microsoft Entra page was
  logged as incomplete while its form still faded in), it is read a second
  apart, at most ten times, so a form that fades in after its input shows is
  still sent. Since 2026-10-23 (added after this decision, not confirmed by the
  owner, after x.com's sign-in was offered as a passkey or list page while it
  loaded and then never sent), a page offered as a list of accounts or a passkey
  button whose description finds none (`no-candidates`) is read as a sign-in
  page, and sent as one when it shows by then an input it would have been
  offered for as one above.
- The vault match is checked only once the input shows, and only matching items'
  built-in fields decide which of the `username`, `password` and `totp` slots
  are offered.
- The extension claims a page as `sending` just before it sends it, so another
  tab on the same page does not send it too. The claim becomes `sent`, which
  holds the page for the 10-minute retry window, only when the answer shows the
  request reached the model: a recipe, an abstention, or a `failed` code other
  than `incomplete-observation`, `invalid-request` and `input-too-large`. Every
  other end frees the page for its next visit: an `unavailable` answer
  (including `busy` and `recently-tried`), a refusal before the model, an
  unreachable service or its request limit, a rejected device, a timeout, an
  unexpected answer and a thrown error. A timed-out request may still have
  reached the model; the service then answers its next send with
  `recently-tried`, or with the recipe it wrote, without another model call. A
  `sending` claim expires after two minutes, longer than the 90-second request
  timeout, so a request lost with a stopped or reloaded service worker frees the
  page soon after. Condition 4 therefore counts a request as an attempt once it
  reached the model. This replaced the earlier claim on 2026-10-12, without a
  new owner decision, after Moppy and LinkedIn stayed claimed for a day by a
  send that never reached the model; claims in the earlier record shape are
  dropped. A page that continues a recipe after an `advance` step is claimed
  (2026-10-12) under its origin, path and the recipe revision it continues, as
  on the service; when its claim is freed, or it was not sent because no service
  is paired, storage could not be written or the same request is still
  `sending`, the login gives its request back for a later document to send,
  except after `recipe-revoked` or `recipe-conflict`, which any later document
  would get too
  ([ADR 0018](0018-recipe-generation-route.md#continuing-after-an-advance)).
- Each page offered for generation is logged as `recipe.generate` with its
  outcome (`recipe`, `abstained`, `failed`, `unavailable` or `skipped`) and
  reason, including a page not sent because it is `sending` or `sent`, once per
  document ([local log](../architecture.md#local-log)).
- A page is not offered while its tab holds an attempt record for the page's
  origin ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)), which an
  executing or ended attempt keeps until the tab closes, even when no recipe
  starts on its path. The one exception is an `account-switched` record of the
  same origin. A generated recipe's later pages go through its continuation in
  ADR 0018 instead.
- Frames are not sent; only the tab's own page is. Superseded on 2026-11-07 by
  [ADR 0086](0086-logins-in-frames-like-top-pages.md): a frame that shows in the
  tab's page is sent for an item that matches the tab's URL too.

## Pages where no recipe starts

Amended by the owner on 2026-10-11, choosing how a login continues after an
account switch. A page is now eligible when no cached recipe of its origin
starts on its path, not only when its origin has no recipe at all. Conditions 1
to 4 still apply, and a page an attempt in its tab is executing is not observed.
The recipe generated there is a separate recipe that starts on that path, so one
origin can hold several generated recipes, one per start path; this amends ADR
0018's one generated recipe per origin.

Example: the recipe for `https://accounts.example` starts on `/signin/pwd`, a
password page that shows a remembered `myaccount@example.com`. The selected item
is `my2@example.com`, so the executor clicks the recipe's `accountSwitch` ("Use
another account"), which leads to `/signin/id`, an email page. No recipe starts
there, so that page is observed and sent, and the recipe generated for it logs
in to `my2@example.com`
([Background execution](../architecture.md#background-execution)).

The extension offers such pages, and the service keeps one generated recipe per
origin and start path
([API README](../../services/api/README.md#recipe-generation)).

Since the
[ADR 0060 amendment of 2026-11-18](0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)
(owner, 2026-11-19 01:37 UTC), such a page that shows the first page of exactly
one of the origin's sign-in layouts unchanged is not generated: the service adds
its path to that recipe's `starts` and answers with that recipe, with no model
call. A path in a recipe's `starts` is a path where that recipe starts.

## Pages that ask for an identifier alone

Amended by the owner on 2026-10-12, after Resend and Grafana Cloud were never
sent: their first page asks for the email address or username alone, without a
password input or `autocomplete="username"`. Two decision cards, both answered
"send" (14:43 and 14:51 UTC), add to condition 3 a page that shows a visible
writable input that is:

- an email input, by `type="email"` or `autocomplete="email"` (Resend), or
- the page's only text-like input (`text`, `email`, `tel`, `number`, `url`), of
  type `text` with no `autocomplete` other than `on` or `off`, when a whole word
  of its name, id, placeholder, `aria-label` or label names an identifier:
  email, mail, user, username, userid, login, loginid, account or id, or,
  anywhere in the text, メール, ユーザー, ログイン or アカウント (Grafana
  Cloud's `name="login"` labelled "Email or username"). Names split into words
  at case changes and punctuation first, so `loginId` and `e-mail` match and
  `hidden` does not.

Neither counts inside a form with a `new-password` input. A search box
(`type="search"`, inside `<search>` or `role="search"`) and an input with a word
of another kind of field (search, coupon, promo, tracking, order, newsletter,
subscribe, zip or postal, or anywhere 検索, クーポン, 注文, 追跡, メルマガ,
マガジン, 購読 or 郵便) neither count nor are counted as text-like inputs beside
one, so a login field beside a site search box is still the page's only one. The
word lists are local, as the passkey button words are, and name no site
([ADR 0033](0033-no-site-specific-features.md)). Conditions 1, 2 and 4 still
apply.

Such a page is offered only once the content script's ten-second step wait ends.
A list of accounts by email ([ADR 0028](0028-account-chooser-login-pages.md))
goes first. A sign-in entry to press ([ADR 0031](0031-sign-in-entry-pages.md))
goes first too, unless the identifier input is the page's only text-like input,
so a newsletter email field does not hide a site's entry button. A list by short
names only, or an email shown outside any list, is dropped for such a page,
which is sent or logged instead. As for lists and entries, the page right after
a submitted sign-in is not sent: the tab's next document of the origin is logged
as `skipped` with `after-sign-in`, and a next path in the same document is not
offered at all, since a profile or settings page that shows the account's email
is no sign-in page. The first visit to such a site therefore starts generation
after ten seconds; once a recipe exists, its first step starts the login at
once.

Known costs, accepted by the owner: on a site with a matching item, a newsletter
field without one of the excluded words, a member-ID lookup page, or a checkout,
contact or profile page with an email input can be sent (about $0.007 a page, at
most once in the 10-minute window of condition 4), and the AI abstains there. A
landing page whose only text input is such a field also hides the site's sign-in
entry, since a sole identifier input goes first. Not covered: an identifier
input of type `text` beside another text input (a company code), words in other
languages, and compounds not on the list. Since a later owner decision the same
day, a sign-in entry whose press leads to such a page passes its check
([ADR 0031](0031-sign-in-entry-pages.md)).

## Amendment 2026-10-19: autocomplete tokens of an identifier input

The rule reads the `autocomplete` attribute's tokens, ignoring case, as the
locators do, since Chromium's `autocomplete` property is empty for a token list
that is not a valid autofill detail. "No `autocomplete` other than `on` or
`off`" means no autofill field name among those tokens: a token Chrome ignores,
such as `nope` or `chrome-off`, counts as none, as the implementation read it
before, while a field name among other tokens, such as `off given-name`, marks
the input. This clarifies the accepted text; the owner has not confirmed it.

## Amendment 2026-10-19: passkey-only start pages

Owner decisions of 2026-10-19, recorded in
[ADR 0053](0053-passkey-only-generation.md):

- **Condition 3.** A page also qualifies when it shows no input but only a
  button that names a passkey or security key (the ADR 0027 words, not a
  registration button), and a URI-matching item holds a passkey for the site. It
  is decided in the no-input page wait of
  [ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md), as
  identifier-only pages are. Beside a sign-in entry or a list of accounts, the
  button is used only when every matching item holds such a passkey; otherwise
  the page is offered as the entry or the list (22:44 UTC; see ADR 0053).
- **Condition 2** (decision card, 14:08 UTC). For such a page only, the
  extension also looks up which items hold a discoverable, usable passkey for
  the page's RP ID, and sends the page only when one of the URI-matching items
  does. (That the lookup runs only after an item's URI matched is an
  implementation choice, not the owner's; see ADR 0053.) This is an explicit
  exception to "the only vault access a document without a recipe gets to decide
  whether it is sent". No field value or passkey fact is read into the request
  or leaves the device; the request carries only `passkeyOnly: true` with no
  slots.

## Username shape

Amended by the owner on 2026-10-11. After a page's observation is built and
checked, just before each generation request (a first page, a page after an
`advance` step, or a page reached through an account switch), the extension
reads `login.username` of every item whose URI matches the page, across all
enabled connections, and computes its [ADR 0010](0010-inference-field-hints.md)
`valueShape`. The `username` slot carries the shape only when every matching
item with a username gives the same length, character classes and email form:

```json
{
  "id": "username",
  "kind": "identifier",
  "description": "account username, email address or login ID",
  "valueShape": { "length": 8, "classes": ["ascii-digit"], "email": false }
}
```

Two items with `00001234` and `0000123456` send the slot without `valueShape`.
An item without a username, or with an empty one, does not count, and one whose
`login.username` the user excluded from filling is never read. Items Pateat does
not fill from (for example an excluded, unselected or quarantined item, or one
awaiting custom-field review) are not matching items here either. When an
enabled connection could not answer, an item's URI rules could not be evaluated,
a username read fails, or a username is too long to shape (over 1,024
characters), no shape is sent. The username itself never leaves the extension.

Note added on 2026-10-12 with the roadmap's redaction of the account's own
username ([architecture](../architecture.md#declarative-recipes-and-ai)): the
same reads also hide each username from the page as `[account]` before it is
sent. As an implementation consequence of the roadmap's "never sent", not a new
decision, a username read that fails now sends no page at all, not only no
shape, since a username that was not read cannot be hidden. An item whose
username is empty or absent is flagged `empty` in the catalog and is not read,
so it still does not count and blocks nothing.

## Consequences

The service and the provider see the login pages of sites the owner has vault
items for, as structure and labels, once per page per day at most. With them go
the length, character classes and email form of the matching usernames when all
agree, which the request log keeps like the rest of the slots
([ADR 0012](0012-inference-request-log.md)). Other pages are never observed,
except the page shown right after the first sign-in with a generated recipe (ADR
0018). A locked vault, a site without a vault item, or a login page that shows
its fields only after a click gets no automatic generation.

## Alternatives

- Manual: send a page only when the owner clicks the toolbar icon. Discloses
  only chosen pages but needs a click on every new site.
- Automatic on every page with a password input, without the vault match: also
  covers sites the vault does not know, but sends far more pages.

## Amendment 2026-10-19: the wait ends when the DOM is quiet

Amended by [ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md)
(owner, 20:22 and 20:23 UTC). Only pages without a sign-in input are decided
earlier: the ten-second step wait after which a page that asks for an account
identifier alone is offered is now a wait that ends once the page's DOM has not
changed for 1 second, or 5 seconds after it began, so the first visit to such a
page starts generation after that wait instead of after ten seconds. "Only a
page that shows such an input within 10 seconds of loading is sent" is unchanged
(an agent's addition, not confirmed by the owner): a page that showed nothing to
send when that wait ended is still sent if it shows a sign-in input within the
10 seconds.

## Amendment 2026-10-24: a same-document URL change is a new page

Status: accepted by the owner on 2026-10-24 (09:06 UTC, decision card "A: send
when the URL changes"), over sending a form shown at any time once per path (B)
or no change (C).

Real Chrome on 2026-10-24 (08:25 UTC): Duolingo's landing page
`https://www.duolingo.com/` routes to its sign-in form in place. The person
presses "I already have an account", the page calls `history.pushState` to
`/?isLoggingIn=true` and replaces its content with an email and a password
input, in the same document. The page's 10-second window had long closed, so the
form was never sent, and with a recipe only on another path the login was
refused `not-started` `no-recipe-on-path`.

Decision: when the document's URL, without its fragment, changes in the same
document (`navigation`'s `currententrychange`, which `pushState` and
`replaceState` fire, or `popstate`) after its window closed, the content script
watches the page for a sign-in input for another 10 seconds. That needs the
background to have answered that the page may be sent, with no login taking the
document over since. When a password, username or one-time-code input shows
within those 10 seconds and no recipe's first step is ready, the document
announces it, once per change, and the background decides as for a new page: the
vault match, the pause and the retry window per origin and path (condition 4)
apply as before. A route that shows no such input sends nothing and costs the
background nothing. A list of accounts, an identifier alone, a sign-in entry or
a passkey button is still offered only after a load, and a form shown later
without a URL change, such as a sign-in dialog, is still not sent. A document
that carries a login keeps watching for it when announced again.

## Amendment 2026-11-04: a default chosen in the popup opens the window again

By
[ADR 0021](0021-account-choice-outside-settings.md#amendment-a-default-chosen-in-the-popup-logs-in-at-once-2026-11-04)
(owner's request, 13:45 UTC): when the popup's **Use as default** saves the site
default, the tab's frames announce again as new pages, so a form shown in place
after the window closed, as Discord's after "Add an account", may be sent once
more under the rules above. Since the next amendment such a form is sent once
per path without that choice too; the choice sends it once more.

## Amendment 2026-11-04: a form shown in place later is sent once per path

Status: accepted by the owner on 2026-11-04 (14:04 UTC, decision card "send
(once per path)"), over keeping the rule of the 2026-10-24 amendment that a form
shown later without a URL change is not sent.

Real Chrome on 2026-11-04 (13:43 UTC): Discord's `/login` first shows Discord's
own list of remembered accounts, which is not sent (`nothing-offered`,
`no-list`). Its "Add an account" button swaps in the email and password form at
the same URL, long after the page's window closed, so the form was never sent
and no login could follow. The 2026-10-24 rule came from one site (Duolingo),
where the URL changed; Discord, a sign-in dialog and any single-page app that
renders its form in place without a route change were left out.

Decision: once the page's window to be sent has closed, and while the
background's last answer said the page may be sent with no login taking the
document over since, the content script keeps watching the document. When a
password, username or one-time-code input shows, no recipe's first step is
ready, and the path is not the one shown right after a submitted password form,
the document announces it, once per path of the document: a path whose input was
already announced, within the window, after a URL change or by this watch, is
not announced again by it. The background decides as for a new page, so the
vault match, the pause and the retry window per origin and path apply as before.
The watch reads the page at most once per frame and once per 100 ms, as the page
watch does (ADR 0082), and also watches the shadow trees it finds (ADR 0070).
Once the document submitted a form with a password input, the watch stops, so a
password asked again later on the signed-in page, as before a settings change,
is not sent. A default chosen in the popup still announces the page as new
(amendment above), which offers its form once more (implemented).

## Amendment 2026-11-09: an identifier input's label by layout, and customer numbers

Status: accepted by the owner on 2026-11-10 (02:29 UTC, decision card "A: read
the heading and 番号 (number)", over listing number phrases one by one or
reading no words at all; implemented)
([#1435](https://github.com/risu729/pateat/issues/1435)).

Real Chrome on 2026-11-09: Mizuho Direct's first page asks for the customer
number alone and was never sent, so its first step was never generated; the
password page after it, on another origin, was sent and filled. The page's only
input is

```html
<h2>お客さま番号</h2>
<div class="text-wrap">
  <input type="text" name="txbCustNo" id="txbCustNo" autocomplete="off" inputmode="numeric">
</div>
<button type="button" disabled>次へ</button>
```

Its name and id split into `txb`, `cust` and `no`, none of them an identifier
word, it has no `<label>`, `aria-label` or placeholder, and its heading says
"customer number", which the lists above do not name. The page's observation
already labels the input `お客さま番号` from that heading.

Decision: when none of the input's own texts names an identifier, the rule also
reads the label the page's observation gives it: its `aria-labelledby` text,
`aria-label`, `<label>` text, else the nearest preceding text that labels it by
layout (at most three levels up, never across another control and never outside
its form, so a heading outside the `<form>` is not read), else its `title`. That
label counts only when it holds no excluded word, so `郵便番号` stays out; the
excluded words and the secret-answer rule still read only the input's own texts,
so a heading such as "Sign in to see your order history" does not exclude the
email input under it. A number an account is known by also names an identifier:
the whole word `number`, or `番号` anywhere, as in `お客さま番号`, `会員番号`,
`契約者番号` or "Customer number", unless it is a phone, card, PIN or
verification number: phone, telephone, tel, mobile, cell, card, pin, code,
verification or security right before `number`, or 電話, 携帯, カード, 暗証,
認証 or 確認 right before `番号`, in any of the texts, or such a word anywhere
in the input's name or id (`name="tel"`). Only the word right before counts,
since a label read by layout can be a whole sentence, such as
`通帳に記載のお客さま番号を確認のうえ入力してください`. Conditions 1, 2 and 4,
and the input being the page's only text-like one of type `text`, still apply.

Known costs: on a site with a matching item, a lone input labelled with another
number, such as a reservation number, is sent too, and the AI abstains or labels
it; a nearby heading such as `ログイン` above an unlabelled lone input now makes
it an identifier input. A site whose number page and password page are on two
origins, as Mizuho Direct's `web.ib` and `web2.ib` or `web4.ib` are, logs in as
two attempts: the first ends `left-origin` after its `advance` click (ADR 0018),
which shows the unknown badge, and the second starts on the password page; with
several matching items and no default, the account is asked for on each origin.

Verified in the owner's Chrome on 2026-11-11 (build `84c64dd5`): Mizuho Direct's
customer number was filled and 次へ pressed on `web.ib`, the password page
opened on `web4.ib`, its password was filled and the login ended `authenticated`
(11:15:17 UTC, `personMs` 0).

## Amendment 2026-11-21: an identifier split over several inputs

Status: accepted by the owner on 2026-11-21 through
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (decision card
answered option A at 19:00 UTC; implemented)
([#1758](https://github.com/risu729/pateat/issues/1758)).

A group of 2 to 6 inputs that split one identifier, such as ゆうちょダイレクト's
customer number in `okyakusamaBangou1` to `okyakusamaBangou3`, counts as one
input, its first, for
[a page that asks for an identifier alone](#pages-that-ask-for-an-identifier-alone):
such a group alone on the page, with no autofill field name on any part and in
no sign-up form, is `sole` when its parts' texts, their shared name without the
numbers, or else the text that labels the group by layout names an identifier or
a number an account is known by, with the exclusions of the
[2026-11-09 amendment](#amendment-2026-11-09-an-identifier-inputs-label-by-layout-and-customer-numbers).
The group rule and how the parts are filled are ADR 0089's. The "Not covered"
line above still holds for a text input beside any other text input that is not
part of such a group.

## Amendment 2026-12-09: the page behind a modal that asks for a password

Status: an agent's choice, made while fixing
[#1666](https://github.com/risu729/pateat/issues/1666); not yet decided by the
owner.

On 2026-12-09, signed in on Reddit's account settings in the owner's Chrome
(build `9220065`), a modal that asks for the password again before a phone
number change was not sent: `recipe.generate` `skipped` `incomplete-observation`
`unlocated-button`. The site's markup could not be read. In DOM fixtures of such
a modal, a password field outside every form drew every control outside a form
on the page into the login form's description, so the settings page's repeated
buttons behind the modal (two "Change" buttons, say) named no button alone and
the page was incomplete.

Decision:

1. While an open modal dialog (a shown `aria-modal="true"` dialog or a
   `<dialog>` opened with `showModal()`) is the innermost one around a password
   field the description reads, slotted content of a dialog component counting
   as the dialog's, the description leaves out every control and field outside
   such modals, and those of another modal laid over one, whose innermost modal
   is that other one. The page behind is blocked until the modal closes, so none
   of its controls marks the description incomplete or stands in for the
   modal's. A modal without a password field, such as a newsletter's email
   prompt, changes nothing. A button of the modal whose text the page behind
   repeats is named within the modal
   ([ADR 0072's amendment of 2026-12-09](0072-field-name-in-the-sign-in-form.md#amendment-a-button-named-by-its-text-within-a-modal-that-asks-for-the-password-2026-12-09)).
   Since 2026-12-27 a layer over the whole page that is no declared dialog
   counts too
   ([ADR 0072](0072-field-name-in-the-sign-in-form.md#amendment-a-sign-in-in-a-layer-over-the-whole-page-2026-12-27)).
2. The log says which button had no locator: `unlocated-button` is followed by
   `:` and value-free codes for the first such button found, required buttons
   before plain ones before icon ones, each kind in the page's order: its kind
   (`required`, `plain` for a `type="button"` button with text, `icon`), why
   (`unnamed` with no text and no accessible name, `shared` when another control
   shows its text or has its name, `unread` otherwise) and the marks `disabled`,
   `shadow`, `formless` and `modal`, such as
   `unlocated-button:required.shared.formless`
   ([architecture](../architecture.md#local-log)). It never holds the button's
   text, name or attributes, so the next real-Chrome run of a page whose markup
   cannot be read says what to fix.

Not covered: a textless button that is not `type="button"` and has no accessible
name in the modal's own form, such as a close icon, still marks the page
incomplete (`unlocated-button:required.unnamed.modal`), as it may be the form's
submit.

## Amendment 2026-12-11: a field named only by its table cell's header

Status: accepted by the owner on 2026-12-11 at 02:57 UTC, and implemented,
choosing option A on the card "May an input without a name take the table
heading (th) or dt in the same row as its label?" ("use th and dt as the label
(A)"). Passing the text near the field to the judge instead, or the form's lead
sentence, were the other options.

On EPOS Net's 本人様確認 page
([#1467](https://github.com/risu729/pateat/issues/1467)), read in the owner's
Chrome on 2026-12-11, the card security code input
`<input type="password" name="securityCode" maxlength="3" id="input_pass">` has
no `<label>`, ARIA name, placeholder or title. Its only name is the row's
header, `<tr><th>セキュリティコード</th><td>…</td></tr>`, five parents above the
input, with the page's on-screen keypad (`<input type="button">` keys) between
them. The label by layout reads at most three levels up and stops at another
control, so the page's description named the input with nothing, and the sign-in
judge answered `challenge` instead of a `card-code` detail
([ADR 0061](0061-personal-details-during-a-login.md)).

Decision: when a field's `aria-labelledby` text, `aria-label`, `<label>` text,
label by layout and `title` all give nothing, its label is the text of the
`<th>` right before its innermost `<td>`, or of the `<dt>` right before its
innermost `<dd>`, however deep in the cell the field sits. It gives none when a
`<form>` sits between the field and the cell (a whole form laid out in one
cell); when the field sits in a `<th>` or `<dt>` itself; when the cell holds
another shown, enabled field to type in or a select (a radio button and buttons,
such as a keypad's keys, do not count, nor does a checkbox, except beside
another checkbox, as several choices under one header are); when the header is
not the element right before the cell; or when the header holds another control
or another field's `<label for>`. A keypad's keys give no text. A header over
several rows (`rowspan`), a column's header and the `headers` and `scope`
attributes are not read.

Effects: a field that had a label keeps it. A field that had none and sits in
such a cell now has one wherever the label is read: the page judge's
description, the identifier rule of
[the 2026-11-09 amendment](#amendment-2026-11-09-an-identifier-inputs-label-by-layout-and-customer-numbers)
(a lone input deep under `<th>お客様番号</th>`, past the label by layout's
reach, now names an identifier), the names of custom field slots in new recipes
([ADR 0027](0027-per-account-login-routes.md)), the reading of current and new
password fields, and the description's language. Locators by label (`fieldName`)
do not read it.

## Amendment 2026-12-11: payment pages with a card hint

Status: accepted by the owner on 2026-12-11 at 04:51 UTC through
[ADR 0035's card decisions](0035-page-kinds-per-site.md#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far)
("both"), and implemented
([ADR 0035](0035-page-kinds-per-site.md#implementation-of-the-triggers-and-the-kept-judgements)).

The pages observed and sent are no longer only pages with a vault match where no
recipe starts. A payment page is observed and its description sent for the card
judgement, a role of its own that writes no recipe, when a document of the tab
shows a local card hint (an input marked `cc-*`, or a card word in an input's
own texts), and otherwise when the popup opens on a page not judged yet that
shows inputs. Such a page need not be tied to a login: a guest checkout, which
no vault item's URI matches and which no recipe or login reaches, is sent too.
It is sent only with a card item the synced vault policy allows, over https, on
an allowed site that is not excluded or paused, and with `personal-details` not
`off` for the top page's host; a frame's own page goes only once the top page is
judged, when that judgement lets the frame be filled (a frame of the page's own
site too) and its host allows `personal-details`. A page is sent again only when
it changes, and at most eight calls an hour go for one origin and path. No value
of the vault or the page is sent: the description hides every number of the
page's text. The conditions above for recipe generation are unchanged.

## Amendment 2026-12-24: a customer number in a number or tel input

Status: chosen by an agent for
[issue 2261](https://github.com/risu729/pateat/issues/2261), not confirmed by
the owner; implemented.

JAL Pay's first login page asks for the JMB customer number alone, the password
being on the next page. Its only input was never offered, because the rule for
[pages that ask for an identifier alone](#pages-that-ask-for-an-identifier-alone)
took no other type than `text`:

```html
<label for="inputJmbNumber">JMBお得意様番号</label>
<input id="inputJmbNumber" name="jmbNumber" type="number" required>
<button type="submit" disabled>次へ</button>
```

Decision: the page's only text-like input counts when it is of type `number` or
`tel` too, both of which sites use to show a numeric keyboard, but only when it
names the number of a customer or member: its label or placeholder does, else
the text that labels it by layout, else its name or id when no text says what
it asks for (a heading that only says ログイン or "Sign in" does not). That is
`番号` right after お客様, お得意様, 会員, 顧客, 契約, 契約者, 加入者, 利用者,
ユーザー, 社員, 職員, 従業員 or 学籍 (様 or さま may stand between), or `number`
right after customer, client, member, membership, subscriber, user, student,
employee or flyer. This is stricter than
[the 2026-11-09 amendment](#amendment-2026-11-09-an-identifier-inputs-label-by-layout-and-customer-numbers)
is for `text`, where any `番号` or `number` it does not exclude counts, and an
identifier word alone, such as `ログイン`, does too: these types also take
quantities ("Number of guests"), phone numbers, a transfer's bank account
(`振込先口座番号`) and one-time codes (`6桁の番号`), and such a page must
neither be sent as a sign-in nor hide the site's sign-in entry.

An input whose page says where its code comes from (`codeFieldSource`) or whose
headings ask for a one-time code (`pageAsksForCode`) never counts. The words the
2026-11-09 amendment excludes, inputs marked for another autofill field and
sign-up forms stay out, and conditions 1, 2 and 4 still apply. Not covered: a
number named otherwise, such as a bank's `口座番号` as its login ID, `会員No.`,
or an ID (`ログインID`) in such an input.

## Amendment 2026-12-30: a choice the page has already made

Status: chosen by an agent for
[issue 2595](https://github.com/risu729/pateat/issues/2595), not confirmed by
the owner; implemented.

Yodobashi's login form asks whether the visitor is a member, with the member's
answer already chosen:

```html
<td><input type="radio" name="loginType" checked></td>
<td>ヨドバシ・ドット・コム会員</td>
<td>会員ID <input name="memberId" autocomplete="username">
    パスワード <input name="password" type="password"></td>
...
<td><input type="radio" name="loginType"></td>
<td>新規会員登録</td>
<td>メールアドレス <input name="mailAddress"></td>
```

Each radio button made the description incomplete (`unsupported-control`), so
the page was never sent, neither for a new recipe nor for a repair. A recipe
learned in a browser that remembered the member ID, whose page asks for the
password alone, could then never learn the page that asks for both.

Decision: in a login form, the radio buttons of a group whose chosen answer is
that of a person who signs in, while every other one is that of a person without
an account, are left out of the description and no longer make it incomplete
(`settledChoice`). So is every control in the part of the page of
another answer, as `mailAddress` above: the largest part around that answer's
button that holds no other button of the group. The group is the browser's own:
the same `name`, form and tree. Pateat never presses such a button.

An answer is the button's label, or the text right after it, or the next table
cell's where the button is alone in its own. The whole answer must be a wording
known for one of the two: a person who has an account (会員 after the site's
name, 登録済みの方, アカウントをお持ちの方, ログイン, "returning customer") or
one who has none (新規会員登録, 初めての方, 非会員, "guest", "create an
account"). A word inside the answer is not enough, as 会員番号をお持ちでない方
or "non-business account" may still sign in. A wording that is not known leaves
the page as it was.

The page stays incomplete, as before, when no button of the group is chosen, the
radio button has no name, an answer says anything else or cannot be read, the
answers stand before their buttons, or when what would be left out holds a
password field, every other field, every button or the button that signs in.
So it does when a field goes with another answer that has no part of its own
(`choosingRadio`,
[ADR 0061](0061-personal-details-during-a-login.md#choice-radios)).

Not covered: a choice of which account or identifier the fields take, such as
"personal" or "business", or "email" or "phone number" above one input: such a
page still gets no recipe.
