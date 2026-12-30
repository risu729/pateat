# ADR 0034: Pateat answers a login page's own passkey request

Status: accepted by the owner on 2026-10-12: the policy at 13:58 UTC ("when the
item has a passkey, Pateat uses it and prefers it over the password"), the
proposal at 14:19 UTC and again in its thread at 14:41 UTC. The second decision
of the proposal, pages without a recipe, takes its recommended default: they
keep delegating. Amends [ADR 0007](0007-existing-passkey-assertions.md)
(conditional mediation is no longer always delegated),
[ADR 0027](0027-per-account-login-routes.md) (the `passkey` route on a recipe
without a passkey button, and its fallback to the password) and
[ADR 0025](0025-automatic-vault-sync.md) (a waiting conditional request does not
hold the vault).

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md)
(accepted and implemented): rule 5's case after a logout is gone, since a logout
is followed by an ordinary login; the remaining asks keep the request as before,
and a conditional request on a paused site (a timed pause, an exclusion rule, or
a private window while automatic login is off there) is handed on at once as
`paused`.

Amended on 2026-12-25 by the owner (decision card, 05:50 UTC): a press of the
page's passkey button that leads to no passkey request goes on to the password
([below](#amendment-a-button-that-leads-to-no-request-2026-12-25)); implemented.

Amended on 2026-10-12 by the owner's choice at 17:56 UTC: while the tab asks for
an account after a logout (ADR 0021 D), the asked document's request waits for
the pick in the popup and is answered with the picked item's passkey, instead of
being handed on (rule 5).

Amended on 2026-10-12 under the owner's policy of 13:58 UTC, after logs from the
owner's Chrome (18:30 and 18:43 UTC) showed Wise's sign-in runs as a chooser
login ([ADR 0028](0028-account-chooser-login-pages.md)) that this ADR had left
on the password: a chooser login takes the `passkey` route too, before its click
on the list (rule 3).

Amended on 2026-10-12 under the same policy, after logs from the owner's Chrome
(20:30 and 20:33 UTC) showed Wise's page judged on the start path before the
site moved on, and one at 20:42 UTC showed it on the start path with only a
loader for more than 26 seconds: the hold of rule 6 also keeps a page on the
start path from being judged, and a page there that shows nothing to describe
waits up to two minutes.

Amended on 2026-10-12 by the owner's choice at 22:04 UTC (implemented, local
tests only): outside a logout too, while the tab offers a page a choice of
accounts in the popup and an offered item holds a discoverable passkey, that
page's request waits for the pick on a recipe without a passkey button, so a
picked item with a passkey signs in with it. It is handed on three seconds after
the choice goes away, and four minutes after it came instead of being withheld
(rule 5). Evidence from the owner's Chrome on build `cdfa420`: at 21:12:36 UTC
GitHub's sign-in page matched three items without a site default and asked in
the popup (`account-ambiguous`); at 21:12:38 its conditional request was handed
on (`no-login`); the pick at 21:16:51 started the login on the `password` route;
after a reload at 21:17:15, the saved default's login took the `passkey` route
and Pateat answered the page's request. Amended on 2026-10-13 by
[ADR 0036](0036-passkey-after-the-identifier.md): for a login that stops before
its item's missing password, a `conditional` request made after the first
submission waits until the login reaches its stop and is answered there (rules 3
and 5; implemented).

Amended on 2026-10-25 (agent change under the owner's policy of 2026-10-12 13:58
UTC, not yet confirmed by the owner;
[the amendment below](#amendment-a-request-after-a-refused-start-2026-10-25)): a
request that comes after its document's login was refused for want of the
`passkey` route starts that login again (rule 5).

Amended on 2026-11-17 (agent fix under the owner's policy of 2026-10-12 13:58
UTC, not yet confirmed by the owner;
[the amendment below](#amendment-a-request-its-page-moved-away-from-2026-11-17)):
a request is answered only while its tab still shows the path it came on,
checked again right before its assertion leaves, and is handed on as
`page-moved` otherwise, or as `page-unknown` when a path could not be read;
Pateat's page script also drops an assertion that comes back after its page's
path changed. This narrows ADR 0036 rule 4.

Amended on 2026-11-17 by two owner decisions on requests that wait for no
autofill choice; `conditional` requests stay as above. Option D (13:50 UTC,
[ADR 0036 amendment](0036-passkey-after-the-identifier.md#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17)):
a running login answers the request of a page its tab moved to, of its site or a
related origin, with its item. Option A (13:51 UTC,
[ADR 0028 amendment](0028-account-chooser-login-pages.md#amendment-2026-11-17-a-passkey-request-on-a-page-that-shows-another-account)):
a click's discoverable request on a page that shows another matching account
than the site default opens the chooser with that account first.

Amended on 2026-11-17 by the owner's decision at 18:22 UTC
([the amendment below](#amendment-a-request-that-names-its-credentials-2026-11-17)):
rule 2 gets an exception. A `conditional` request that names its credentials, on
a path where no recipe starts, less than a minute after the person's own sign-in
step in its tab, and with no login of the tab to answer it, is answered with the
one vault passkey it names.

Amended on 2026-12-25 by the owner's decision at 03:43 UTC
([the amendment below](#amendment-a-refused-answer-is-the-persons-2026-12-25)):
rule 6 goes back to the password only when nothing was sent to the site. A
passkey the site refused after the answer leaves the login to the person.

Amended on 2026-12-26 by an agent, not confirmed by the owner
([the amendment below](#amendment-a-request-in-place-of-the-buttons-press-2026-12-26)):
a passkey request the page made by itself, answered while the login stands at
the page's passkey button, counts as that button's press.

Amended on 2026-12-30 by an agent under the owner's rule of 2026-12-25 (03:43
UTC), its details not confirmed by the owner
([the amendment below](#amendment-a-page-that-shows-no-passkey-button-2026-12-30)):
a login that waited for its recipe's passkey button on a page that shows none
goes on to the password.

Date: 2026-10-12

## Context

On 2026-10-12 at 13:49 UTC Pateat logged the owner in to `https://wise.com` with
the password, although the Wise item holds a passkey for the site and a TOTP
field. The official Bitwarden extension showed its passkey window during that
login, which closed when the login finished.

The recipe's `passkey` route exists only when the start page has a "sign in with
a passkey" button (ADR 0027). Wise has none: its page asks for a passkey by
itself with `navigator.credentials.get({ mediation: "conditional" })`, which
lists passkeys among the browser's autofill suggestions. Pateat handed every
conditional request to the browser and later providers (ADR 0007), so the
Bitwarden extension answered it. The logs from the owner's Chrome (14:41 UTC
relay) show such a request before the login started on Wise, and one handed on
during a login on the `passkey` route on SBI証券. Whether Wise's request is
`conditional` rather than `immediate` is to be confirmed from the `mediation`
field that [#350](https://github.com/risu729/pateat/pull/350) added to
`passkey.request`.

The owner's policy (13:58 UTC): Pateat handles the passkey, and prefers it over
the password when the item has one. The proposal reviewed with the owner is
`notes/passkey-conditional-proposal-ja.md` in the project files (second
version).

## Decision

1. **The login decides.** A top document's `conditional` request no longer goes
   to the browser at once. The passkey bridge passes it to the login runtime,
   which answers it only through a login of that document, so the account choice
   is the login's: the site default, the popup choice, asking again after a
   logout (ADR 0021 D) and waiting for another tab's login (ADR 0022) apply
   unchanged. Requests on pages where Pateat starts no login, such as a home,
   registration or payment page, are handed on as before; Pateat never signs in
   just because a page was visited.
2. **Pages without a recipe keep delegating** (`no-recipe`). Pateat does not
   answer a site it has no recipe for, even with one matching item or a site
   default. (Since the
   [amendment of 2026-11-17](#amendment-a-request-that-names-its-credentials-2026-11-17),
   a request that names its credentials right after the person's own sign-in
   step is answered when exactly one vault passkey is named.)
3. **The passkey goes first.** When the page has asked and the login's item
   holds a discoverable passkey, a login on a recipe without a passkey button
   takes the `passkey` route. That route's one step answers the waiting request
   with the login's item and fills nothing. A login that started on the
   `password` route switches to it while nothing has been submitted, keeping any
   fields it filled. A login on a chooser's list (ADR 0028) does so too: it
   answers instead of clicking on the list, and only before that click, which is
   its first submission; a list where no account fits and no button leads
   elsewhere still ends `account-not-listed`. A recipe with a passkey button
   keeps clicking the button (ADR 0027); its page's conditional request then
   waits as in rule 5, so the two never overlap.
4. **It is a login like any other.** `login.attempt` records the route, the
   attempt's record holds the origin as ADR 0022 says, the sign-in checks and
   the judge of ADR 0029 and ADR 0027 apply, and ADR 0021 D asks before signing
   in again after a logout. The answer counts as the route's submission.
5. **Requests after a submission wait.** A conditional request of a document
   whose login runs, or starts within three seconds, waits without an answer
   until that login ends. It is then withheld if the login signed in, so the
   page's promise stays pending until the page aborts it, as the specification
   allows for conditional mediation, and handed on otherwise (`login-ended`); a
   login watched after a `challenge` or an unknown result (ADR 0027) has ended
   for this. One that waits four minutes is withheld. A waiting request is not
   cancelled when settings are saved and does not hold the vault replacement of
   ADR 0025; the item it is answered with is looked up under the settings
   current at that time. A document whose login does not start within three
   seconds hands it on (`no-login`), unless the tab asks it for an account:
   after a logout (ADR 0021 D), or, on a recipe without a passkey button, in a
   popup choice (ADR 0021 B) in which an offered item holds a discoverable
   passkey. A document so asked, or filled by a login that only fills, keeps its
   request while the tab asks, and the login the popup pick starts answers it as
   in rule 3 when the picked item holds a discoverable passkey; with any other
   item that login takes the password, and the request follows its end as above.
   Pateat answers only through the login the person's pick starts and never
   signs in on its own. A pick that starts no login hands it on three seconds
   later, unless the choice is offered again by then. After a logout, that
   request is also withheld four minutes after it came, since the browser ends
   the message that carries it after five: a pick after that signs in with the
   password, and an item with only a passkey does not sign in until the page is
   loaded again. In a popup choice outside a logout:
   - Whether an offered item holds a passkey is read as at a login's start (a
     discoverable passkey that can sign), with one vault search per RP ID the
     site may use, matched against the offered items; no secret value is read.
     An item the search could not reach, as in a locked vault, counts as holding
     none; when no offered item holds one, the request is handed on as without a
     choice. While the search runs, whether the request or the choice came
     first, the request is not handed on.
   - The request is handed on three seconds after the choice goes away, unless
     it is offered again by then: the document navigates, a site default is
     saved for the origin (in the settings, by sync, by a pick in another tab or
     by Pateat's passkey chooser), another frame's choice replaces it, or the
     choice could not be restored after a worker restart. When the document
     announces again and that starts a login instead of being refused, the login
     decides the request as above, as for any login of its document.
   - Four minutes after it came, unless a login of its document runs by then, it
     is handed on (`no-pick`), not withheld: the browser ends the message after
     five, so there is still time to. A pick after that signs in with the
     password, and an item with only a passkey does not sign in until the page
     is loaded again. A worker restart hands it on as well, and a later pick
     signs in with the password, as after a logout.
6. **Back to the password when the site refuses.** If no request comes within
   three seconds of the step, the item's passkey cannot answer it, the recipe's
   rejection shows after the answer, or the start page's sign-in form still
   shows on the start path fifteen seconds after the answer, the login takes the
   `password` route's variant recorded at its start and goes on from its first
   step. The answer's time is kept per document in the service worker's memory,
   so in a new document or after a worker restart a form that still shows falls
   back at once. A rejection still showing from the answer does not reject the
   password in that document until it has gone. Until those fifteen seconds
   pass, a page still on the start path with its form gone is not judged either,
   since the site may still be exchanging the assertion before it moves on; one
   that shows nothing the judge's description could carry, as a loader, is not
   judged for up to two minutes after the answer, the wait of a held click (ADR
   0027), and then ends `challenge`. It never answers twice. Without a variant
   that fits the item, it ends `challenge`, as the button route does.
7. **Signed without the person.** The answer sets UP and UV with no gesture, the
   policy the owner chose for `optional` requests in ADR 0007. A conditional
   request is meant to be answered when the person picks an autofill suggestion;
   Pateat skips that pick. This adds no attack surface: a page that can make a
   conditional request can already make an `optional` one that Pateat answers
   the same way, and the RP ID and origin checks are unchanged.
8. **Logs.** `passkey.request` names the request's `mediation` on every outcome,
   a new outcome `withheld`, the reasons `no-recipe`, `no-login`, `login-ended`
   and `no-pick` (no pick within four minutes in a popup choice outside a
   logout), the cause `login-wait` when waiting for the login failed (a page
   that cancels a waiting request logs the `cancelled` outcome and
   `page-cancelled`), and `answerFailed` when the item could not answer.
   `login.attempt` names a route change as `routeChange`, logged at info:
   `page-request` (switched to the passkey), or `request-missing`,
   `answer-failed`, `sign-in-rejected` or `sign-in-shown` (back to the
   password).

### Implementation choices

- The `passkey` route on a recipe without a passkey button has one synthetic
  step, a `submit` click on the target of the recipe's first step. It is never
  sent to the page: the runtime answers the request in its place. Start
  detection is unchanged, so the route is chosen at the start only when the
  request already waits; otherwise the `password` route starts and switches as
  rule 3 says, also once its first step's elements are ready. On a chooser login
  the first step is its click on the list, so the synthetic step stands on the
  click's target and the fallback starts from that click; whether the list still
  shows after the answer is read as the click's wait for the list reads it,
  since an account entry's target names no element.
- The attempt machine has a `ROUTE` event. Before any submission or handler, it
  changes route between steps, once each way (amendment of 2026-11-04); after
  the `passkey` route's answer, it goes back to the `password` route once. The
  attempt keeps its `password` variant while on the `passkey` route, so the
  fallback needs no new plan, and the fallback adds the answer to the password
  route's submission budget.
- The judge request names the `password` route for this route, since the service
  accepts the `passkey` route only for a recipe that has the button. The
  extension still never sends a page that shows the sign-in form.
- The page's bridge keeps no time limit for conditional requests, which may wait
  for the whole login; an answer has the usual budget once the login gives it.
- The background's vault hold for passkey requests moved into the passkey
  runtime, which takes it while it reads the vault and signs, not while a
  request waits for a login.
- Whether a popup choice offers an item with a passkey (rule 5) is checked once
  per choice, and only while a request of its document waits: the login runtime
  asks the passkey source for each RP ID the origin may use, holding vault
  replacement off only during that search, and keeps the result in the service
  worker's memory; a choice offered again is searched again unless a passkey was
  found. A site default saved, synced, saved by a pick or saved by the passkey
  chooser since the choice was offered ends it for this.

## Alternatives

- **A recipe route for conditional requests.** Generation cannot see whether a
  page makes a conditional request, and the request comes before a route is
  chosen, so the waiting of rule 5 would be needed anyway.
- **Answer every conditional request at once.** Simpler, but Pateat would sign
  in on every visit to a page of the site, sign in again right after a logout,
  and race the password login.
- **Keep delegating and only log.** Against the owner's policy.
- **Answer pages without a recipe when one item matches or a default exists.**
  Offered to the owner as the second choice; the recommended default,
  delegating, was taken.
- **Keep the request during every popup choice, without checking for a
  passkey.** Offered to the owner on 2026-10-12 with the amendment of rule 5
  (`designs/github-passkey-pick-proposal.md` in the project files, option B);
  simpler, but a site whose accounts hold no passkey would lose other providers'
  suggestions too, so the owner chose the check.
- **Hand on during an ordinary popup choice, as before.** A pick then signed in
  with the password even when the picked item held a passkey, as on GitHub.
  Rejected by the owner's choice at 22:04 UTC.

## Consequences

- On a page like Wise's, Pateat signs in with the passkey, types no password,
  and the Bitwarden extension's window does not open. Its TOTP handler is not
  needed.
- A page whose request comes after the login started on the `password` route
  switches only if nothing was submitted; a page that asks only after the
  password was sent keeps the password login, and its request waits as rule 5
  says.
- A conditional request on a page where Pateat logs in no longer reaches another
  provider while the login runs; after a failed login it does. While the tab
  asks for an account after a logout, the Bitwarden extension's suggestions do
  not show on that page, and an account picked in the popup that holds a passkey
  signs in with it.
- Since the amendment of 2026-10-12 (22:04 UTC), the same holds while the tab
  offers a page a popup choice in which an item holds a passkey, on a recipe
  without a passkey button: on a site with several accounts and no site default,
  the Bitwarden extension's and Chrome's passkey suggestions do not show on that
  page until the person picks, the choice goes away, or four minutes pass, also
  for a person who does not use the popup. A pick after those four minutes signs
  in with the password. A choice whose items hold no passkey, or whose vault
  could not be searched, hands the request on as before.
- If the RC check finds Wise's request is `immediate`, not `conditional`, this
  ADR is revised before the work is called done.
- Verified with unit tests of the attempt machine, the route helpers, the bridge
  and the login runtime. Real-site checks on Wise run in the owner's Chrome. The
  wait for a pick outside a logout has local tests only; it is next checked on
  GitHub in the owner's Chrome.

## Amendment: a request after a refused start (2026-10-25)

On 2026-10-25 at 00:20 UTC, on build `557cdf9` in the owner's Chrome, Money
Forward's sign-in page (`https://id.moneyforward.com/sign_in`, recipe
`gen-9985d5176d1a9e9e5a7e6eb96a021ef5`, an email step and a submit, no passkey
button) started no login for an item with a discoverable passkey and no
password. The login started before the page's own `conditional` request came:
without the request, the `password` route had no step to stop at
(`password-empty:no-password-step`) and the recipe lacked the `passkey` route,
so the page was sent for repair (ADR 0058 A). The request came during the repair
and was handed on three seconds later (`no-login`); the start after the repair
was refused (`no-route`). On 2026-10-24 at 01:37 UTC the same recipe had signed
in on the `passkey` route, as the request came first.

An agent change, as a general rule (ADR 0033), under the owner's policy that
Pateat uses the item's passkey when it has one:

- A new login of a top document refused, or sent for repair, because the recipe
  lacks the `passkey` route while the item holds a discoverable passkey (and the
  recipe has no passkey button, so a page request would give the route), outside
  an ask, a pause, an account switch and a resumed login, marks its document.
- A conditional request of a marked document waits while its repair runs, up to
  the four minutes of rule 5, and is then handed on (`no-login`) as before; a
  repair that fails or ends without a new announcement leaves it three more
  seconds.
- Once the document is refused and its request waits, the document is asked to
  announce again, once for that refusal (the announcement clears the mark); the
  new login sees the request and takes the `passkey` route (rule 3). It has
  three more seconds to start, as rule 5 gives any document. A document whose
  own login is still in the tab's record, even one that ended, is not asked; its
  request follows that login as rule 5 says.
- Nothing else changes: a document that was not marked hands the request on
  after three seconds as before, and an item without a discoverable passkey is
  never restarted.

## Amendment: once each way (2026-11-04)

The walk over every order of a login attempt's events found that a login that
had submitted nothing could switch from the `password` route to the `passkey`
route and back again each time the page's own request came and went, each time
starting over at its first step. The runtime already took the `passkey` route
only once per login (its fallback marks the passkey as failed), but only in the
worker's memory, and the attempt machine allowed the loop until its cap of 96
operation IDs.

The owner chose on 2026-11-04 at 14:52 UTC to allow each way once before a
submission:

- The attempt records `passkeyLeft` when it goes to the `password` route. A
  login with it never takes the `passkey` route again: the machine refuses the
  `ROUTE` event, and the runtime does not send it. A login that started on the
  `password` route switches at most to the `passkey` route and back; one that
  started on the `passkey` route goes back once and stays.
- The fallback after the passkey answer is unchanged: it comes after a
  submission and was already once.

## Amendment: a request its page moved away from (2026-11-17)

[#1670](https://github.com/risu729/pateat/issues/1670): in the owner's Chrome on
build `92fdd25` (2026-11-17, about 12:38 to 12:42 UTC), OpenAI's sign-in on
`auth.openai.com` moved to its "Select a method to continue" page
(`/auth_challenge`, buttons for a passkey and a recovery key, no input), and
before anyone clicked, the page turned into its own 405 error:
`Route "AUTH_CHALLENGE_SELECTION" does not have an action`, "but you are trying
to submit to it". That text is the client-side router's, so the page itself
submitted its current route from script. No recipe step or handler names that
path, and Pateat's clicks stop when the page leaves the step's path; the one
thing Pateat does there without a click is answer a passkey request. A
single-page site that moves in place from its email page to another route can
leave the email page's `conditional` request waiting: its autofill field is
gone, so no browser would answer it, but rule 3 (the `passkey` route) and ADR
0036 rule 3 (the stop) answered the newest waiting request of the document
wherever the page then was, so the page could act on the answer on the route it
showed. A synthetic login runtime test reproduced both answers before this
change. Which request OpenAI's page made is not proven: the uploaded logs hold
no `auth.openai.com` lines, and the device's own `passkey.request` lines tell
it.

An agent change, as a general rule (ADR 0033), not confirmed by the owner:

- The path stands in for the autofill field the request was made for, which
  Pateat cannot see: a conditional request records the path its page showed when
  it first came. Pateat's page script sends `location.pathname` with the
  request, and the background redacts it as observations carry a path
  (`observedPath`); when the page sent none, or one that is not a path, the
  tab's committed URL stands in, which follows a same-document move
  (`history.pushState`) where a sender's URL does not, but can lag a move made
  just before the request. A request that waits again after a failed answer
  keeps that first path. One trailing `/` does not count.
- A new login takes the `passkey` route for the page's own request (rule 3) only
  when a request came on the path the login starts on. The `passkey` route, the
  switch to it, and a stop of ADR 0036 take only a waiting request whose tab
  still shows its path, and check again just before the answer is recorded; a
  stop that finds the move then goes on as without a request, its submission
  unspent. A request whose page moved to another path is handed on as
  `page-moved`, and one whose path, or whose tab's path, could not be read (a
  failed tab read, or another origin) as `page-unknown`; neither is ever
  answered. The login goes on as when no request waits: the `password` route
  stays, the `passkey` route falls back as `request-missing`, and a stop ends
  `challenge` as `password-empty`. A request the page makes on the route it
  moved to is answered as before.
- The vault is read and the assertion signed after that check, so the background
  reads the tab's path once more right before the assertion leaves, as it reads
  the page's permission again then: a request whose page moved meanwhile is
  handed on as `page-moved`, and its login is told it was not answered: on the
  `passkey` route it falls back as `answer-failed`, and at a stop of ADR 0036,
  whose answer was already recorded, it ends `challenge` with the cause
  `answer-failed`. What remains after that, the trip to the page, the page
  itself closes: Pateat's page script drops an assertion for a conditional
  request that comes back after its path changed, compared redacted as
  observations carry it (a rewrite of a token segment alone is no move) and one
  trailing `/` aside, handing the request to the browser instead. The background
  does not learn of that drop.
- A site whose route after the email keeps the email page's request and offers
  it in a field of its own is not answered there any more; the browser or
  another provider gets the request. Rule 7's case for answering, a request a
  person could pick from an autofill suggestion, does not hold once that field
  is gone.
- This narrows ADR 0036 rule 4, which counts at the stop "one that was already
  waiting": an identifier-first site that keeps the same autofill field across a
  `history.pushState` to its next step now has that request handed on, and the
  login ends `challenge` there unless the page asks again on the new path.
- A router that rewrites the path in place with `history.replaceState` without
  moving the person, such as one that adds a locale or a trailing segment once
  the form shows, also hands its request on, for the same reason: Pateat cannot
  tell such a rewrite from a move to another step. Its passkey then goes to the
  browser or another provider, as on a site Pateat has no recipe for.

## Amendment: a request that names its credentials (2026-11-17)

[#1673](https://github.com/risu729/pateat/issues/1673): Money Forward ID's
sign-in (`id.moneyforward.com`) asks for the email on `/sign_in` and moves to
`/sign_in/password` for any address. That page shows no passkey button, but its
script makes a `conditional` request whose `allowCredentials` names the typed
address's passkeys. No recipe starts on `/sign_in/password`, so rule 2 handed
the request to the browser, which held no passkey for the site. An item with
only a passkey and no password could not sign in there.

The owner's decision of 2026-11-17 at 18:22 UTC, on a decision card: "When the
site asks for a specific passkey after the email is entered, does Pateat
answer?", choosing "answer (recommended)": "If one item holds the requested
passkey, Pateat answers with that item even when no Pateat login runs. It signs
in to the account whose email was typed."

Rule 2 gets one exception: a `conditional` request whose `allowCredentials` is
not empty, made right after the person's own sign-in step, on that page or the
page right after it, is answered with the one vault passkey it names, even
without a login. Rule 1 still holds: Pateat never signs in just because a page
was visited, and a page's script alone never makes the step, within the limit
named below.

The details are the agent's choices, not confirmed by the owner:

- **Only where no recipe starts.** The exception covers a request on a path
  where no login recipe or chooser starts, no later step a login may start at
  (ADR 0049), no sign-in entry (ADR 0031) and no first page of a recipe
  generated as `confirm` or `unclear` (ADR 0035). A path that cannot be read, or
  recipes that cannot be read, count as a recipe's. Everywhere else rules 1 to 7
  decide as before.
- **Only right after the person's own sign-in step.** The card's "after the
  email is entered" is one signal of its own, the person's sign-in step: the
  person's own input that sends a form of the tab's top document holding a shown
  identifier input (an email, a username or a phone number, by its `type` or its
  `autocomplete`) or password input that holds a value. That input is a trusted
  `keydown` of Enter whose target is one of the form's inputs, outside an input
  method's composition (`isComposing`), or a trusted `click` whose composed path
  holds the form's submit button. The content script reports it. A `submit`
  event is never read: a page's own `requestSubmit`, or a script's `click()` on
  a submit button, fires a trusted `submit` in Chromium, also while an earlier
  click of the person still lends the page its activation. So a script's submit
  or click, any other key, an Enter that ends a composition, a form whose
  identifier and password inputs are empty or hidden, and a frame's form, as a
  payment provider's, are none. Whether the input is empty is read in the page;
  the report carries the page's path and nothing about the form or its values.
  Any form with such an input counts, also a newsletter or subscribe form with
  an email field, as the card's "after the email is entered" reads. The signal
  has a limit no page check can remove: a page can place its own form's submit
  button under the person's click, as an invisible one over a cookie banner, and
  that click then counts. The worker keeps, in memory, the latest step per tab
  and origin: its document, path and time. A named request qualifies only when
  the tab's step on its origin was less than `PERSON_STEP_MS` (60 seconds)
  before the request, and the request comes from that page or the page right
  after it: the step's document on another path, or the next top document of
  that origin in the tab after the step (the first that announced, or asked,
  after it). One answer uses the step up. A step is forgotten when its tab
  closes, and when read once no request that came within its minute can still
  wait for it. With no qualifying step the request is handed on as before: as
  `no-recipe` at once on an origin without any recipe, and as `no-login` where a
  recipe exists. The page that loaded with the request, a page seen without any
  action, a step made hours before and a submit of anyone else (the
  `login.document.submitted` report, which keeps its own use for the page after
  a sign-in, ADR 0028) all qualify for nothing.
- **A login comes first, without a set wait.** The request is decided as soon as
  its page announced on the path it came on with no sign-in to start a login
  from, its admission over, and no login of its tab runs. The three seconds of
  rule 5 are only the bound, for a page that does not announce (ADR 0082); the
  decision then reads nothing more, so the bound holds. A login of its document
  that ever took it decides it as before; one of another page of the tab that
  still runs, or is watched for a code, then hands it on as `no-login`.
- **Exactly one passkey.** The vault, read in full, must hold exactly one
  passkey the request names, with a zero counter and no Bitwarden re-prompt.
  Several named passkeys are handed on as `ambiguous-credential`, also two in
  one item and even when the site default holds one of them: the page names the
  typed account, so the default never breaks the tie. None is `no-credential`,
  an unread item is `vault-incomplete` and a nonzero counter is
  `unsupported-counter`. A re-prompt item is `master-password-reprompt`, since
  an autofill request never opens the chooser window.
- **Every guard stays.** A paused site (a timed pause, an exclusion rule, or a
  private window while automatic login is off there) hands the request on as
  `paused`. A site that asks every time after a one-time pick (ADR 0063) hands
  it on as `one-time-pick`. A request on a page set to fill only is handed on as
  `sign-in-fill`, and one of a hostname chosen "Always for this site" as
  `browser-site`. The relogin guard (two automatic sign-ins of the site in 10
  minutes, ADR 0062) hands it on as `default-unset`, as a site that asks every
  time does where the request itself gets past the first check. None of these
  signs without a person, so none opens a chooser.
- **Re-verification.** After Pateat's login in the tab signed in and no logout
  was seen (ADR 0035), the request is a re-verification on a `confirm` page. It
  is handed on as `confirm-fill` (a click's request that names its credentials
  is answered since the
  [ADR 0035 amendment of 2026-12-30](0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)),
  except on the page that login completed in within 30 seconds of its completion
  (`secondFactorAfterCompletion`, ADR 0029 amendment of 2026-11-17), which asks
  for its second factor. This extends that check to `conditional` requests, for
  this path only. A passkey answer outside a login that signed another page of
  the tab in, such as this path's own, counts as signed in too, until a page of
  the tab shows a recipe's first step again, the logout signal that forgets a
  login's record (ADR 0062). That mark is kept in memory per tab and origin and
  is lost when the worker restarts. What keeps a re-authentication page hours
  later from being answered silently is the person's step itself: it must have
  been made less than a minute before the request, and one answer uses it up.
- **The page's path.** The checks of the amendment above apply: the tab's path
  is read again right before the assertion leaves, and a page that moved hands
  the request on as `page-moved`. Pateat's page script drops an assertion whose
  page's path changed.
- **A sign-in Pateat made.** The answer always counts toward the relogin guard,
  also when the page had a user activation, since an autofill request is no
  press. The tab's next page is the page after a sign-in (ADR 0028), as for any
  answer without a login or a choice.
- **Logs.** `passkey.request` carries the flag `namedCredential` on each request
  this path decided, answered or handed on, including one handed on as
  `no-login` because a login of the tab ran or it followed no step of the
  person, as `no-recipe` on an origin without a recipe, and as `paused` when a
  pause starts while it waits. A request handed on before its path is read, as
  `paused` or `one-time-pick` at its first check, or cancelled, carries no flag.
  It records no credential ID, address or username.

Consequences:

- On Money Forward ID, an address the person types and sends with **Next** signs
  in with that account's passkey on the password page, also for an item without
  a password. With automatic login paused there, the request is still handed on
  as `paused`.
- A site whose page after the identifier names one passkey of the vault in an
  autofill request now signs in without a press, where before the browser or
  another provider showed its suggestion. A site that names several passkeys of
  the vault still gets the browser's suggestion, and so does a page that names
  one on load.
- Verified with unit tests of the passkey runtime and the login runtime, and
  with Chromium tests of the step's detection; the real site is still to be
  checked in the owner's Chrome.

## Amendment: a refused answer is the person's (2026-12-25)

The owner decided on 2026-12-25 (03:43 UTC) that another way to sign in follows
only when the one before it is not on the login page, never because a sign-in
with it failed, and that this holds for passkeys too
([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-the-next-method-when-the-page-lacks-one)).

- **After an answer.** When the recipe's rejection shows after Pateat's answer,
  or the start page's sign-in form still shows fifteen seconds after it, that is
  a failure shown
  ([ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)):
  the login is only watched, and the tab's next page asks for an account, which
  it fills once without pressing. Nothing signs in by itself, with the password,
  an SSO method or the passkey again. The log's `login.attempt` names why as its
  `reason`: `sign-in-rejected` or `sign-in-shown`, which are no longer a
  `routeChange`.
- **After an answer outside a login.** The same holds for a passkey Pateat
  returned to a page no login of the tab ran on: from the end of its fifteen
  seconds until ten minutes after the answer, a sign-in form on that page gets
  no account name, password, passkey or SSO method by itself
  (`passkeyAnsweredOn`). A later step, such as a one-time code, is still filled
  then. After the ten minutes, a form there may be a new sign-in, as after a
  logout in place.
- **Not covered.** The tab's next page after such an answer still logs in by
  itself, as before: nothing tells a refused passkey from a sign-in that worked
  and was logged out again, or one that needs a password too.
- **Before an answer.** When no request came, it went away, or the item's
  passkey could not answer it, nothing was sent, and the login still goes on as
  rule 6 says.
- The waits of rule 6 after an answer are unchanged.

**Consequence.** On a site that takes the passkey but whose page still shows its
form after fifteen seconds, the password no longer goes in by itself; the person
signs in or presses **Log in now**.

## Amendment: a button that leads to no request (2026-12-25)

On AirAsia MOVE (`www.airasia.com/account/`), the passkey button first asks the
site for its options. That request answered 400, since it carried an empty
Google Analytics client ID, and the page's script then failed: nothing changed
on the page and it never asked the browser for a passkey. Seen in a cloud
browser and in the owner's Chrome on 2026-12-25; that a content blocker keeps
Analytics from loading there is likely, not tested. The login held the page for
two minutes and ended `challenge`, with a password in the item and its form on
the page ([#2337](https://github.com/risu729/pateat/issues/2337)).

The owner chose on 2026-12-25 at 05:50 UTC, from a card that also offered to ask
in the popup first: when the site does not ask for a passkey and the page is the
same, Pateat types the password without asking, on every site. This is an
exception to the owner's rule of the same day (03:43 UTC, ADR 0036) that a login
goes on only when the better method is not found on the login screen, never
because a login with it failed: here no passkey was asked for, so none failed.
Once the site asked, even once, the password never follows, as before.

Decision:

1. **What is recorded.** The `passkey` route of a recipe with a passkey button
   records the `password` variant that fits, as the route that answers the
   page's own request does, never one with a stop (ADR 0036).

2. **No request.** Every `navigator.credentials.get` call for a passkey in the
   tab's page counts as a request: a modal one, a `conditional` one and one the
   bridge leaves to the browser unread, as with an option Pateat does not know.
   For the last, the page script says only that a request was made (`asked`,
   `passkey.asked`), without anything it holds. Any of them since the press
   leaves the login as it was, and so does a tab the page opened or a popup
   window, which may hold the request.

3. **When.** While the pressed button is held (ADR 0027), either
   - an answer of the page's own site to a `fetch` or `XMLHttpRequest` that
     started after the press came back with an HTTP error, and three seconds (as
     in rule 6 of the decision above) passed since the last such answer, error
     or not; or
   - the hold's two minutes ran out.

   The content script reads the answers' status with a `PerformanceObserver`
   from the press on (`login.responses`), and reports only that one was an error
   and how long ago the last came, never a URL. The status and the time stay on
   the device; the service learns the route change and its `request-missing`
   cause, and the recorded variant, as with any other login.

4. **The same page.** The button and the first field of the recorded variant
   still show on their path (the chooser of rule 5 reads the page again itself),
   the page has loaded and shows no failure and no unsolved CAPTCHA, no modal
   dialog opened since the press, and the person neither typed nor clicked in
   the page since.

5. **Where to.** To the recorded variant, from its first step, as
   `request-missing`; a login whose passkey the SSO method chooser picked by
   itself goes back to that chooser (ADR 0085). Without either the login ends
   `challenge` after two minutes, and after a restart of the worker during the
   hold at once, as before. A form that asks for an identifier the variant does
   not type gets nothing: the login ends `challenge` then, and the page goes for
   repair
   ([ADR 0049 amendment of 2026-12-25](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).

6. **A request that comes late.** A modal request in the same document, or one
   left to the browser unread, stops the login before its next step goes to the
   page, also between the vault's answer and the delivery. A conditional request
   alone, which many sign-in forms make for their autofill, does not. A login
   the chooser started again (rule 5) is a new one, which this rule does not
   cover, and neither does a restarted worker.

An agent's choices, not confirmed by the owner separately: the three seconds,
the error of the site's own answer as the early signal, and rules 4 and 6.

Known limits:

- A page script, or a blocker that breaks the page, can keep a site from asking
  and so get the password typed where the passkey was wanted. The password still
  goes only into the item's own site and form (ADR 0051).
- A site whose script goes on to ask more than three seconds after an error of
  another of its requests gets the password typed first, or a login that stops
  between two steps (rule 6).
- A site's answer from another origin that it does not share with the page
  (CORS) has no readable status, so such a page waits the two minutes.
- Requests the bridge never sees are not known: from an embedded page of the
  same origin, by `CredentialsContainer.prototype.get`, or by a provider that
  redefined `get`. A page that embeds another one it lets ask for a passkey
  (`allow="publickey-credentials-get"`) is left as it was.
- A click of the person that has nothing to do with the sign-in, as one on a
  cookie banner, also leaves the login to them.
- A passkey button pressed at a later step (ADR 0036) still ends `challenge`,
  and so does a handler's pressed at the first one.

Not chosen: a button in the popup to go on with the password, which the owner
was offered first; and going on after the two minutes alone, which would leave
the person waiting on every such page.

## Amendment: a request in place of the button's press (2026-12-26)

**Problem** ([#2486](https://github.com/risu729/pateat/issues/2486)). Amazon's
page after the user name, `/ax/claim`, asks for a passkey while it loads and
disables its button "Sign in with a passkey" meanwhile. In Lustret on 2026-12-26
(18:28, 18:39 and 18:55 UTC) a login that knew the button as its `passkey`
handler waited for it to be enabled. The passkey bridge answered the page's own
request with the login's item, as rule 4 of
[ADR 0027](0027-per-account-login-routes.md) says, and the site went on to
`/ap/mfa`. The login had recorded no step on the page it left, so the next page
was not read as one after a step: it was never sent to the judge, and the login
ended `unknown-submit` with the code field empty. A local copy of the two pages
gave the same log.

**Decision** (by an agent, not confirmed by the owner):

1. **The answer counts as the press.** When the bridge answers a request while
   the login stands at a click that asks for a passkey (a `passkey` handler's or
   the `passkey` route's), that click is recorded as done by the page
   (`AUTO_SUBMITTED` with `passkey`), as a code the page submits itself is. From
   there the login goes on as after the press: the button is held, then the next
   page is read, judged and continued.
2. **Only the login's own answer in its own document counts**: signed with the
   login's item, given to the document the login stands in, and after the
   login's last effect step. An answer that came before the login got to the
   button counts too. One answer serves one button: what a press asked for is
   that press's answer, so a second passkey button of the same document is
   pressed, or waits for a request the page makes while the login stands at it.
   Any other answer leaves the login waiting for the button.
3. **At once.** The step is recorded as the answer goes back, not when the wait
   for the button ends, since the page may leave right after it.
4. **The button is never pressed after it**, also when the page enables it
   again. That page is the person's after the hold, as after a press that led
   nowhere, since a passkey that was refused leads to no other try.
5. **A press recorded but not sent yet**, as while the vault is read for it, is
   not sent either, and counts as sent. The page may leave before the vault
   answers, so the login knows at once that its page has its passkey. A press
   held back for a CAPTCHA is done too, once the CAPTCHA passes. Only a login
   that a changed setting or vault stops in between is recorded as one that
   pressed nothing.

The `passkey` route of a recipe without a button (rule 3 of the decision above)
and a login at its stop
([ADR 0036](0036-passkey-after-the-identifier.md)) answer the page's request
themselves and stay as they were.

Checked with local tests, one of them in Chromium with pages built like
Amazon's; not yet on the real site.

## Amendment: a page that shows no passkey button (2026-12-30)

**Problem** ([#2555](https://github.com/risu729/pateat/issues/2555)). The recipe
of `accounts.qantas.com` holds a passkey button beside a password form. The page
asks the browser whether it can verify the person itself
(`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`) and
shows "SIGN IN WITH PASSKEY" only when it can. In a browser that answers no, the
form showed without the button. The login had taken the `passkey` route from the
recipe and the item, before it could know what the page shows, waited for the
button on each of its tries and ended `retry-limit`, with the item's password
unused.

The owner's rule of 2026-12-25 (03:43 UTC,
[ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-the-next-method-when-the-page-lacks-one))
is that the next way to sign in follows when the one before it is not found on
the login page, never because a sign-in with it failed. Until now it was carried
out for items with an SSO method only.

**Decision** (by an agent within that rule; the details are not confirmed by the
owner):

1. **When.** The wait for the button's click ran out once
   (`LOGIN_STEP_WAIT_MS`, ten seconds), and the button is not on the page or not
   rendered. One that shows disabled, one that matches several elements and one
   on another path are there, and stay as they were. No new wait is added, and
   the step's other tries are not used up first, as each only waits for the same
   button again.
2. **No other passkey button.** The page is then read once by the rules an item
   with SSO methods uses (`passkeyOnPage`): a button whose own words name a
   sign-in with a passkey, a plain button such as "Continue" under a heading
   that names one, and the passkey buttons of the origin's stored recipes. A
   page that shows any of them, as after the site renamed its button, or that
   cannot be read in full, offers a passkey, so nothing is typed. A link does
   not count.
3. **Where to.** To the `password` variant the login recorded, from its first
   step, while the page shows that step. A login whose passkey the SSO method
   chooser picked by itself goes back to that chooser. One the person picked for
   an item with SSO methods records no variant, so it is not replaced. A
   password that the chooser or the person picked is kept on a recipe with a
   passkey button: until now the plan took the passkey again, and a page that
   showed neither that button nor the provider's was refused `no-route`
   (`passkey-unresolved`).
4. **Never after a request.** Only a login that did nothing on the page yet, in
   the document it began in, and only while that document never asked for a
   passkey: a conditional request, one the browser got unread and one that was
   answered count too. A request that may show a prompt and comes later in that
   document stops the login before its next step, as rule 6 of the
   [amendment of 2026-12-25](#amendment-a-button-that-leads-to-no-request-2026-12-25)
   says.
5. **Logs.** The route change is `button-missing`. A login that then signs in
   with the password still logs `login.route`, with the reason
   `no-passkey-route`, since the page may have hidden the button for a reason
   Pateat can change.

What Pateat answers to
`isUserVerifyingPlatformAuthenticatorAvailable` is a separate decision, made the
same day in
[ADR 0007](0007-existing-passkey-assertions.md#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30).

Not chosen: reading the page before the route is chosen, which would need a
second wait for a button drawn late on every login with a passkey; and going on
only after the last try, which types the same password 20 seconds later.

Known limits:

- A button drawn more than ten seconds after the form is passed over.
- A login whose page was loaded again, or whose worker restarted, before
  anything was typed keeps waiting for the button and ends `retry-limit` as
  before, since its earlier requests are not known.
- Requests are remembered in memory only. When the page asked for a passkey, the
  worker restarted and only then the login began in that document, the request
  is not known, so the login may go on to the password after it.
- A password the SSO method chooser picks by itself (rule 3) is held back only
  by a request still waiting, not by an earlier one the browser got.
- A page whose only way to a passkey is a link that no stored recipe holds
  counts as one that shows none, so the password is typed. Links are left out
  since one that names a passkey often leads to help about it.
- A page that makes a conditional request for its autofill and shows no button
  gets no password.

Checked with local tests only, not on the real site yet.
