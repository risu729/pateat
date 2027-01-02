# ADR 0036: Items without a password go on to a passkey after the identifier

Status: accepted by the owner on 2026-10-13 at 02:10 UTC (option A, "go on and
answer", of the proposal `designs/email-then-passkey-proposal.md` in the project
files, reviewed against the code by a subagent three times before it was put to
the owner). Amends [ADR 0027](0027-per-account-login-routes.md) (route choice,
the end at `challenge`), [ADR 0034](0034-answer-page-passkey-requests.md) (rules
3 and 5), [ADR 0029](0029-local-sign-in-state.md) (E2 and an undecided answer),
[ADR 0022](0022-login-attempts-per-tab-and-origin.md) (moves) and
[ADR 0021](0021-account-choice-outside-settings.md) D (fill only). Amended on
2026-10-13 by the owner (05:39 UTC): at the stop, a passkey button beside the
password field is pressed when the item has a passkey (rule 6; implemented, with
extensions by an agent that the owner has not confirmed separately). Since the
owner's decision of 2026-10-13 06:32 UTC ([account lists](#account-lists),
below), it also amends [ADR 0028](0028-account-chooser-login-pages.md) (a login
on a list of accounts). Amended on 2026-11-04 by
[ADR 0084](0084-passkeys-of-related-origins.md): an RP ID the origin may use in
rule 1 includes one of another site whose `/.well-known/webauthn` lists the
origin, as `openai.com` lists `https://chatgpt.com`. Amended on 2026-11-04 by
the owner's choice "record it as a success" on a decision card at 11:20 UTC: a
page of another site that asks for a passkey keeps such a login too (below,
[ADR 0022](0022-login-attempts-per-tab-and-origin.md)). Amended on 2026-11-17 by
[ADR 0034](0034-answer-page-passkey-requests.md#amendment-a-request-its-page-moved-away-from-2026-11-17)
(agent change, not confirmed by the owner): the stop answers only a request
whose tab still shows the path the request came on; one whose page moved in
place to another path is handed on as `page-moved`. This narrows rule 4's "one
that was already waiting": an identifier-first site that keeps the same autofill
field across a `history.pushState` to its next step now has that request handed
on. Amended on 2026-11-17 by the owner's option D at 13:50 UTC
([below](#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17)):
a running login answers a passkey request on the page its tab moved to, of its
site or of a related origin, within 30 seconds of its last step, with its item.
Amended on 2026-11-18 by
[ADR 0060](0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account)
(owner, 02:16 UTC; the stop's use there is the agent's choice): a login that
went on after its recipe's passkey button to a layout that asks for the account
first stops just past that layout's steps as rule 2 says, whether or not its
item holds a password, and ends `challenge` there with the reason
`passkey-button`. Amended on 2026-11-28
([below](#amendment-a-login-that-sent-only-its-identifier-2026-11-28), #1847;
agent change, not confirmed by the owner): a login that sent only its identifier
is never completed or judged on a move, and holds nothing once its tab leaves
the origin. Amended again on 2026-11-28
([below](#amendment-a-hand-off-stops-after-the-identifier-2026-11-28-1847), #1847,
after the owner's decision of 07:42 UTC): an SSO item's hand-off login stops
after the identifier's Continue, without a passkey. Amended on 2026-12-25 by the
owner (03:43 UTC,
[below](#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25)):
a login whose item holds a password and a passkey presses its page's passkey
button too, before it types the password or a code. Amended on 2026-12-26 by
[ADR 0092](0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-26-a-mailed-link-for-an-item-with-a-passkey-alone)
(agent change, not confirmed by the owner): a login whose stop lies just past
its last step opens a sign-in link the site mails, where the page after the
identifier says one was sent and asks for neither a password nor a passkey.
Amended on 2026-12-30
([below](#amendment-a-passkey-before-the-identifier-2026-12-30), #2557; the
owner's rule of 2026-12-25 applied by an agent, its details not confirmed by the
owner): a login of an item without a password presses the page's passkey button
before it types the identifier too. Amended on 2027-01-02
([below](#amendment-a-pressed-button-that-stays-after-the-answer-2027-01-02);
agent change, not confirmed by the owner): a pressed passkey button that
can be pressed again fifteen seconds after Pateat's answer ends the hold.

Date: 2026-10-13

## Context

On the Grok Bot's computer, OpenAI Platform (`platform.openai.com/login`) logged
`login.refused` `no-route` `password-empty` (build 25b08b2, 2026-10-12 23:13
UTC): the login item's password is empty. The owner's three OpenAI items each
hold TOTP and one passkey. The start page shows an email field, Continue, and
buttons for Google, Apple, Microsoft and a phone; no passkey button, and no
passkey request of its own (the Bot, 2026-10-13). Such an account signs in after
the email, with a passkey.

Pateat already answers a passkey request of a page after the username during a
login with that login's item (ADR 0027, executor 4), and clicks a learned
`passkey` handler. But the route choice never starts the `password` route for an
item without a password (`chooseLoginRoute`), even when the steps before the
password need only the identifier.

## Decision

1. **Scope.** A login on the `password` route may start without the item's
   password when all of these hold:
   - the password fact is false because the item has no password
     (`password-empty`); an item whose password the account may not fill
     (`password-not-allowed`) still ends `no-route`;
   - the item holds a usable passkey for an RP ID the origin may use (the
     `passkey` fact; it need not be discoverable, since a page after the
     identifier usually names the account's credentials);
   - the recipe has no `alternatives`, ~~is not a chooser recipe (ADR 0028),~~
     and the login runs in the tab's top document (Amended on 2026-10-13 by the
     owner's decision at 06:32 UTC, [below](#account-lists): a chooser recipe
     qualifies, and its click on the list is an `advance` before the stop);
   - the variant has a route step that fills the password, and at least one
     `advance` step comes before it, and no step before it fills a field the
     item lacks.
2. **The stop.** The login records, when it starts, the step that fills the
   password, and never runs it or any step after it. A worker restart or a vault
   sync that adds a password meanwhile does not change that: the attempt
   contract refuses those steps. The steps before it run as on any `password`
   login.
3. **Passkeys up to the stop.** From the login's start until it ends, a passkey
   request of its document is answered with its item. A request that shows a
   prompt is answered so today (ADR 0027). A `conditional` request is answered
   too, which amends rules 3 and 5 of ADR 0034 for these logins only: the item's
   passkey need not be discoverable, and a request that came after the first
   submission waits until the login reaches the stop, and is answered there. The
   answer counts as a submission. While the sign-in form's password field still
   shows after the answer, the login waits for up to 15 seconds
   (`REQUEST_HOLD_MS`, as ADR 0034 rule 6 waits), then ends as below.
4. **The end.** At the stop, the login waits up to three seconds for a request,
   counting one that was already waiting. Without one it fills nothing and ends
   `challenge`, and is watched for ten minutes, as a top-level `password` login
   that stops at `challenge` is (ADR 0027). Requests during the watch are no
   longer the login's (ADR 0027, ADR 0034 rule 5). The watch's own pages are
   judged as any watched login's are, though the login has no step in flight; a
   page judged rejected leaves it watched, since it submitted no password.
5. **Signed in or not.** For these logins the username in the header or
   navigation (ADR 0029 E2) is not taken as a sign-in, also while watched and on
   a move to another origin of the site (ADR 0022): a page after the identifier
   has no password field and may show the username before the sign-in. Signed-in
   markers (E1) and the other rules stay. The judge decides instead, within its
   limits; an undecided answer does not complete the login but ends it
   `challenge`, watched, while a path the judge found signed in before
   (`judged-signed-in`) completes it, on the same origin as on a move. A move
   after a passkey answer completes as ADR 0022 says.
6. **Unchanged.** Recipes, generation and continuation, and saved bindings stay
   as they are; the binding keeps naming the empty password field, so the item
   signs in with its password once it has one. Fill only after a logout (ADR
   0021 D) fills the identifier and presses nothing. A login that switched to
   the `passkey` route because its start page asked never falls back to this; it
   ends `challenge`. ~~A "use a passkey" button beside the password field is not
   clicked: that page is not judged, so no handler is learned for it.~~ (Amended
   on 2026-10-13 by the owner's decision at 04:42 UTC, below: a login of a
   variant that ends at Continue asks for the recipe to be continued, and offers
   the `password` slot.) Amended on 2026-10-13 by the owner (05:39 UTC): a "sign
   in with a passkey" button beside the password field is pressed when the item
   has a passkey, as below in "A passkey button beside the password field" (the
   owner's answer, "if a passkey is registered, isn't it better to press it?",
   to whether Pateat should press it).
7. **Logs.** `login.attempt` names the stop (`stop=password`), and the
   `challenge` at the stop names `password-empty`. A `no-route` refusal of an
   item without a password that does not go on names which condition failed
   after a colon, such as `password-empty:no-passkey` or
   `password-empty:no-advance` (added on 2026-10-13, after the Grok Bot's OpenAI
   Platform login on build 85085b7 still logged `no-route password-empty` with
   no reason). The fact shows in the log as the `no-route` detail already does
   (ADR 0027 keeps facts out of logs otherwise); no value does.

**Identifier-only recipes (owner, 2026-10-13 04:42 UTC, card "go ahead").**
Option A named OpenAI Platform as its goal. Its stored recipe (revision 1) is
identifier-first and ends at Continue: the page after the email was never
generated, so its variant fills no password, and build 85085b7 still refused it
`no-route` `password-empty`. A variant that fills no password at all and ends
with an `advance` step therefore also meets rule 1, when no step fills a value
the item lacks and no slot of its binding reads a password from another field
(the `password` slot, a field Linked to the password, or a hidden custom field;
the detail is then `password-field`). Its stop lies just past its last step
(`stopAt` is the plan's step count), and `login.attempt` names it
`stop=password` too. Such an attempt gets one submission more than the recipe's
budget, kept for the answer at the stop (rule 3): a generated recipe's budget
counts only its own effects, so an email and Continue recipe has one, which
Continue spends. No step, handler or page's own submission may spend the kept
one, and a switch to the `passkey` route gives it back.

**Owner decision (2026-10-13 04:42 UTC).** The owner (risu) replaced this card's
"no continuation" wording: the page after the email is generated too, since it
may ask for a password or a passkey, and a passkey may need a button pressed
first. After such a variant's Continue, the login therefore goes on as follows:

1. A page that asks for a passkey after Continue (a request waiting, or one the
   passkey bridge answered) takes the login to its stop at once, where rules 3
   to 5 apply.
2. Otherwise the page is sent to continue the recipe exactly as for an item with
   a password ([ADR 0018](0018-recipe-generation-route.md); a paid call, once
   per step, and the recipe is shared), offering the `password` slot though the
   item's password is empty; no value is ever sent. A continuation the login
   takes over (ADR 0027's "use immediately") moves the stop to its first step
   that fills a password, or past its steps again when they fill none and end
   with an `advance`; the kept submission then goes into the continued budget,
   which counts the password's own submission. That step and every later one
   never run, whatever the item holds later. A continuation the stop cannot be
   moved into, as one that first fills another value the item lacks, is not
   taken over. A continued page with a password field is not judged after
   Continue; its "use a passkey" button is pressed at the stop instead (rule 6,
   as amended at 05:39 UTC).
3. A page that does not qualify for continuation, as one with only a button to
   use the passkey, is judged once the step's 10-second wait runs out (ADR
   0029). A `passkey` handler the judge learns is entered before the stop, which
   moves along, and pressed; the request that follows is answered with the item
   as any login's is.
4. When the continuation fails or abstains, no handler is learned and the page
   is not found signed in or rejected, the login goes on to its stop past the
   plan's last step: it waits up to 3 seconds for a request, answers it, or ends
   `challenge`, watched, as `password-empty`. The identifier page still showing
   is never sent to the judge (its sign-in field shows), and an advance the
   record cannot go on from ends `challenge` unjudged.

With no stop step, rule 3's hold after an answer applies while the page stays,
in the same document, on the path the answer was given on: for up to 15 seconds,
or longer while it shows nothing, as ADR 0034 holds the `passkey` route's page.
After that it is observed as after any answer, under rule 5. A `no-route`
refusal of such a variant names why after the colon too (rule 7), with
`no-password-step` for a route that fills no password and does not end with an
`advance`. `password-not-allowed` stays out of scope.

**A passkey button beside the password field.** Amended on 2026-10-13 by the
owner (05:39 UTC), answering whether Pateat should press a "sign in with a
passkey" button beside a password field: "if a passkey is registered, it should
press it". So at the stop, a login of an item with a usable passkey presses such
a button, and nothing at or after the stop runs and the password is never
filled, as before. How it does so:

1. A `passkey` handler of the recipe whose button shows on the page at the stop
   is entered before the stop step, and the stop moves along with the plan as
   for any handler entered before it. Its button is pressed once, and the
   passkey request that follows is answered with the item, as any login's (ADR
   0027, executor 4). This needs no model call, so later logins of such items
   press a button learned before.
2. Without one, a page that still shows the stop step's password field on its
   path, where the recipe has no `passkey` handler yet, is sent once to be
   judged, so a handler can be learned for the button. The service judges such a
   page though it shows the route's password field, but never one without it,
   with a signed-in marker, or on a path that has a `passkey` handler already,
   and keeps only a `passkey` handler from it, with the usual checks (a button
   that registers or adds a passkey is refused, and so on); never a signed-in
   marker or a rejection. The attempt records the judgement (`stopJudged`)
   before the request, so a restart does not send it again.
3. A handler learned so is taken over by the running login and entered as in 1.
4. With no button learned (the judge abstains, names none, or the service
   refuses or is busy), the login ends as before: `challenge`, watched,
   `password-empty`.

An agent extended the owner's answer as follows to implement it, and the owner
has not confirmed these points separately:

- The button is looked for only once the stop's 3-second wait for the page's own
  passkey request (rule 4) ran out with none, also for a button learned before.
- Learning the button costs a paid judge call that the owner's answer did not
  name: once per recipe revision, page path and judge prompt version, within ADR
  0029's limits (20 judgements per recipe a UTC day, which this one counts
  toward) and $5 a day. The stop's page is judged with its own instructions and
  prompt version (the usual ones plus asking only for a button that signs in
  with a passkey or security key instead of the password), so a stop's judgement
  never answers another login's page of the path, nor the reverse.
- The request says it comes from such a stop (`stop: true`). Like the `passkey`
  route's name (ADR 0027), it tells the service that the login's item has no
  password but has a passkey, and it is stored in the request JSON of the
  inference log (ADR 0012). The model's instructions name no fact of the
  account.
- No `totp` handler is entered or learned at the stop; a code the judge names
  there is logged as not kept (`stop`).
- A login that may still type its password (on the `password` route, without a
  stop) never enters a `passkey` handler on a path where its plan still has a
  route step to run that fills the password, nor while a fill field of the route
  shows on that path, so such a button never pre-empts a password that is typed,
  even while an in-place form swaps its identifier for its password field. A
  route step still to run there that fills only another slot, such as the
  route's own code step after the password, does not keep the handler out, so a
  security-key page that another account gets there in its place is handled as
  before. Once the password steps ran and the fields are gone, as on a
  second-factor page on the same path, the handler is entered as before. The
  gate is the stop rather than the item's current password, since the stop is
  recorded when the login starts and kept whatever a later vault sync adds.
- The pressed button's click is held while its button shows, as any handler's
  (ADR 0027), for up to two minutes; a site that does not move on is then left
  to the person as a plain `challenge`, watched, not `password-empty`.

Known gap: the service matches the stop's password field to the route's fill
target by its exact locator. If the page description gives that field another
locator than the recipe's step, the stop's page answers `not-judgeable` and no
button is learned there. `password-not-allowed` is still out of scope.

### Account lists

**Account lists (owner, 2026-10-13 06:32 UTC, card "go ahead").** At 06:29 UTC
the owner's Chrome showed `https://platform.openai.com/login` as a page that
starts with buttons: a row for a remembered account, and "Continue with email",
Google and others. It was generated as a list of accounts (ADR 0028, logged
`page: accounts`), and the passkey-only item's login was refused `no-route`
`password-empty:chooser` with nothing pressed. The owner answered:

- Question: "On a page that lists saved accounts, does an account without a
  password go on too?"
- Chosen option: "Press the matching account's row, or 'another account' when
  there is none. Generate the next page's steps (paid, once per site) and wait
  for the passkey."

As implemented (local tests only):

1. **Scope.** Rule 1 applies to a chooser's route (`chooserRoute`): the click on
   the list, then the steps of the branch it leads to. The click is the
   `advance` before the stop. It is chosen exactly as ADR 0028 chooses it for
   any item: the account's row (or its `continue` button), else the `other`
   button, else `account-not-listed` with nothing pressed. The other conditions
   of rule 1 hold unchanged: the item's password is empty (`password-empty`), it
   holds a usable passkey for an RP ID the origin may use, and the login runs in
   the tab's top document; a frame still ends `password-empty:frame`.
2. **The stop.** As ADR 0028 plans a login on the list, the stop is found first
   on the account branch's route and, when the list leads to `other`, again on
   that branch's route. When the account branch cannot take the stop (item 3),
   the list is still read, on the click alone, so that an account the list does
   not show goes on through `other` as the owner's option says. A stored branch
   stops at its first step that fills the password. A stored branch that fills
   none and ends with an `advance`, such as an email and Continue after "another
   account", stops just past its last step, and the identifier-only rules above
   apply. Without its branch the route is the click alone, so the stop lies just
   past the click: the page after it goes on as the page after Continue does
   above (a passkey request takes the login to the stop; otherwise the page is
   continued as the branch's first page, a paid ADR 0018 call, offering the
   `password` slot, and the stop moves into the continued branch).
   *An agent's reading, not confirmed by the owner separately:* the owner's
   option says "paid, once per site". In fact each
   branch (`afterAccount` and `afterOther`) is generated once, so a site can
   take up to two such calls, and an identifier-only branch takes one more for
   the page after its own Continue: one login through `other` with no stored
   branch can make two paid calls (ADR 0018's once per final advance).
3. **A branch that cannot take a stop.**
   *An agent's extension, not confirmed by the owner separately:* a stored
   branch that cannot take the stop, as one that first fills a code the item
   lacks, is never run. When the list leads to it (the account's row or its
   `continue` button for the account branch, `other` for the other branch), the
   login is refused `no-route` with the `password-empty:<why>` detail, as a
   recipe without a list is, and nothing on the list is pressed. When the list
   shows no account that fits and has no `other` button, the login ends
   `account-not-listed` as any chooser login does. A generated branch that
   cannot take the stop is not taken over; the login ends at its stop past the
   click, `challenge`, watched, and the `login.attempt` entry then names why as
   `password-empty:<why>` (such as `password-empty:fills-lacking`) instead of
   the bare `password-empty`. That log detail applies to every continuation that
   a stop past the plan cannot be moved into, with or without a list. It is kept
   in memory only, in the document that asked for the continuation: a later
   document of the login, or the same one after a worker restart, names
   `password-empty`.
4. **Submissions and restarts.** A chooser's route has the branch's submissions
   plus one for the click, which the click spends as on any chooser login; a
   stop just past the plan keeps its one more submission for the answer, as
   above. The attempt records the stop when the login starts, and the attempt
   contract now accepts a stop on a chooser login, so a restart after the click
   never runs the password step or a later one.
5. **Unchanged.** Passkey requests follow rules 3 and 4 from the login's start,
   also one that comes right after the click; with a discoverable passkey, a
   request on the list before the click takes the `passkey` route first, as ADR
   0034 does for any chooser login. Rule 5 decides whether the login signed in.
   A login that only fills after a logout presses nothing on the list (ADR 0021
   D). `login.start` names the click (`list`), and `login.attempt` names
   `stop=password`; the `password-empty:chooser` detail is no longer logged.
6. **A passkey button at the stop.** A branch's stop is its password fill, so
   the rule of 05:39 UTC above ("A passkey button beside the password field")
   applies there too: a `passkey` handler that the branch already holds, such as
   one learned when the branch's page was judged after an earlier step, and that
   shows on the page at the stop is entered before the stop and pressed, and the
   request that follows is answered with the item.
   *An agent's extension, not confirmed by the owner separately:* the page at a
   chooser login's stop is not sent to be judged for such a button, because the
   service built for 05:39 judges no stop's page of a chooser (`not-judgeable`);
   the extension logs `not-sent` with `chooser` instead of asking. Judging it
   per branch would need a service change and its deployment, and is not
   proposed here. Replaced on 2026-12-25: such a page is judged on its branch
   ([below](#a-form-behind-a-list-of-accounts)).

When the click loads a page of another origin, as OpenAI's row does
(`auth.openai.com/auth_challenge/passkey` in the owner's Chrome on 2026-10-13 at
08:51 UTC), the login is moved off its origin as any chooser login is (ADR
0022): it ends `left-origin`, or `authenticated` when the move rules find the
account signed in. It does not continue its branch there (the service assembles
a page only for the recipe's origin, `origin-mismatch`), and the login itself
does not answer a passkey request there; a page of that origin is handled as any
page of that origin, so ADR 0034 may answer its request. Since the owner's
"treat it as completed" (13:54 UTC, amending ADR 0022), a page of another origin
of the site that asks for a passkey keeps the login, and a passkey answered
there with the login's item lets the tab's next quiet page, back on the login's
origin too, complete it. Until then this limit was an agent's decision: the
login ended `left-origin` on that page.

**A page of another site that asks for a passkey** (owner's choice "record it as
a success" on 2026-11-04 at 11:20 UTC). In the owner's Chrome at 11:04 UTC that
day, a login of the OpenAI item on `https://chatgpt.com` sent the email, the tab
moved to `auth.openai.com/auth_challenge/passkey`, which asked for an
`openai.com` passkey ([ADR 0084](0084-passkeys-of-related-origins.md)), and the
login ended `left-origin` (`no-factor`); Pateat then answered the request with
the item outside the login and the tab came back to `chatgpt.com` signed in. A
login with a stop is now kept by a page of any site (HTTPS, or HTTP for a login
of an HTTP origin, as after a second factor) as by another origin of its own
site (ADR 0022, "A move after a passkey answer"): its new top page is read as a
moved page is, within 30 seconds of the login's last step, and a passkey request
there holds the login. A passkey answered there with the login's item lets the
tab's next quiet page complete it, on a host of the passkey's RP ID or, whatever
that RP ID, back on the login's own origin; any other answer, or none, ends it
`left-origin` as before.
*An agent's reading, not confirmed by the owner separately:* the login's own
origin counts after such an answer also when the page that asked was of its own
site; a page of another site that asks for nothing ends the login `left-origin`
once it reads quiet, at most 5 readings a second apart, instead of at once; a
frame of that page leaves the move to the top page meanwhile; and a login
without a stop still ends `left-origin` there at once. As for every move after a
passkey answer, Pateat cannot tell an assertion the site rejected: a site that
rejects it and sends the tab back to a quiet page of the login's origin, such as
a landing page that is not signed in, now ends the login `authenticated` there
too, where it ended `left-origin`. A second page of the other site's origin that
asks again after the first held the login is not read for its request, as for a
page of the login's own site.

Since 2026-11-08 (owner, ADR 0022 "one move rule for every sign-in method"), a
page of any site that asks for a passkey holds every top-level login, not only
one with a stop, and after the passkey answer the tab's next quiet page of any
site completes it, whatever the RP ID.

## Consequences

- A passkey-only account on a site that asks for the identifier first, such as
  OpenAI Platform, signs in with its passkey.
- On a site that sends a code by email after the identifier, each such login
  sends one. The same tab never sends the identifier again by itself; during the
  watch, its sign-in pages ask for an account and fill only when one account is
  to be used (ADR 0021 D); a new tab starts again, both after the watch with no
  release in between and during it, where its sign-in page ends the watch first
  (#472).
- Pages after the identifier are judged by the model more often, within the
  limits of ADR 0029.
- A login of an item without a password on a recipe that ends at Continue sends
  the page after Continue for continuation, a paid call (ADR 0018), once per
  final advance; the recipe is shared, so later logins of any account reuse the
  continued steps.
- What OpenAI shows after the email is not known yet; the Bot's first login
  after this change shows it.
- A password page that offers a passkey button is judged once for each recipe
  revision whose passkey-only login stops there, a paid call; the handler it
  learns is shared with every account of the recipe, and only logins with a stop
  press it while the password field shows.
- On a list of accounts, a passkey-only item's first login on a branch that is
  not generated yet sends the page after its click for continuation: paid, once
  per branch (and once more after an identifier-only branch's Continue), shared
  by later logins of any account (item 2 of [account lists](#account-lists)).

## Amendment: a TOTP during the watch after the stop (2026-11-17)

The owner chose on 2026-11-17 at 08:49 UTC that a watched login types the item's
TOTP once into a page that asks for an authenticator app's code
([ADR 0027 amendment of 2026-11-17](0027-per-account-login-routes.md#part-3-the-authenticator-apps-code-during-a-watch)).
That covers a login watched at its stop too, as Luma's, whose item has no
password: the page after the person's emailed code is judged as any watched page
is, and its `totp` handler is entered there, its steps going in at the stop,
which moves past them. At the stop itself nothing changes: no `totp` handler is
learned or entered there.

## Amendment: a login that moved answers the passkey request there (2026-11-17)

Owner (risu), 2026-11-17 at 13:50 UTC: option D, the recommended option of the
second decision of the proposal
`designs/passkey-account-typed-email-proposal-ja.md` in the project files: "when
a Pateat login moves within 30 seconds to the same site or a related origin (ADR
0084, such as chatgpt.com and openai.com) and a passkey request comes there,
answer it with that login's item". Context:
[#1670](https://github.com/risu729/pateat/issues/1670): a login started on
`chatgpt.com` moved to `auth.openai.com`, whose passkey request was answered
with the site default, because only a login of the requesting origin answered
(ADR 0027, and "the login itself does not answer a passkey request there" in
[Account lists](#account-lists) above).

Now a passkey request that waits for no autofill choice, on the top page a
running login's tab moved to, is answered with that login's item, as a running
login's own request is (ADR 0027: not the site default; when the item holds no
single signable match, the request is handed on as `login-item-*`), except where
the agent's choices below open the chooser, when:

- no login runs on the page's own origin in the tab (that login answers first);
- the page may hold the login while it answers a passkey (`passkeyPageFits`, ADR
  0022): the request came at most `SITE_MOVE_MS` (30 seconds) after the login's
  last effect step and no passkey was answered there since, or the page already
  holds the login and the request came within 30 seconds of that page's earlier
  request or answer;
- the page is of another origin of the login's site, or the request's RP ID is
  one the login's origin may use, by itself or because the RP's
  `/.well-known/webauthn` lists that origin
  ([ADR 0084](0084-passkeys-of-related-origins.md)), as `openai.com` lists
  `https://chatgpt.com`.

The answer with the login's own item lets the tab's next quiet page complete the
login, as "A page of another site that asks for a passkey" above already says.

The agent's choices, not confirmed by the owner:

- Only a login that is still running counts: not one that ended (as
  `left-origin` once its moved page read quiet with no request), settled, is
  watched, only fills, or is an SSO child. In #1670 the login had ended
  `left-origin` before the request, so the page's display decides there instead
  ([ADR 0028 amendment of 2026-11-17](0028-account-chooser-login-pages.md#amendment-2026-11-17-a-passkey-request-on-a-page-that-shows-another-account)).
  Answering for an ended login could sign in with its item after the person
  typed another account. So this answers a page that asks as it loads, or soon
  after: the login checks the page it moved to for a few seconds and ends
  `left-origin` when that page shows nothing of a sign-in and has made no
  request. A request that comes during that check holds the login on the page,
  as a page that asked before announcing itself does; a request after it finds
  no running login.
- "Within 30 seconds" is read as the hold of a moved page already reads it: from
  the login's last effect step to the request, not from the move.
- A page of another site counts only through the RP's list for the request's RP
  ID, read only when the login's item holds a passkey of that RP ID, so a page
  never picks a host for Pateat to fetch from (ADR 0084 rule 3). A login's
  origin that may use the RP ID by itself counts without a list. The two differ
  for an item without a passkey there:
  - On another origin of the login's site, or for an RP ID the login's origin
    may use by itself, the request is the login's even when its item holds no
    passkey the request accepts, and it is handed on as
    `login-item-no-credential` (unless the page's display opens the chooser,
    below), never answered with the site default.
  - On a page of another site, where only the RP's list could relate the two, an
    item without a passkey of that RP ID makes no list be fetched and the
    request is no moved login's: the rules as without a login decide (the site
    default, or the chooser).
- An autofill (`conditional`) request is unchanged: it still waits for the login
  of its own document (ADR 0034), and the checks of
  [ADR 0034's amendment of 2026-11-17](0034-answer-page-passkey-requests.md#amendment-a-request-its-page-moved-away-from-2026-11-17)
  still apply to it.
- Such a login takes the site default's place, in this order, the same as rule 5
  of
  [ADR 0028's amendment of 2026-11-17](0028-account-chooser-login-pages.md#amendment-2026-11-17-a-passkey-request-on-a-page-that-shows-another-account):
  1. A login running on the page's own origin answers first and stays as ADR
     0027 says, whatever the page shows.
  2. A request's list of credentials narrows the moved login's item as for any
     login: a list that names only other items' passkeys is handed on as
     `login-item-no-credential`.
  3. On a site whose default counts as unset (paused, ADR 0062, or asking every
     time, ADR 0063), the chooser opens with the moved login's passkeys first,
     then every other matching passkey, as such a site never signs unasked;
     where it cannot open, the request is handed on as `paused` or
     `default-unset`.
  4. The page's display: when a click's discoverable request comes from a page
     whose one unmasked address fits a matching item and no passkey of the moved
     login's item, the chooser opens with the passkeys that fit the address
     first, then the login's item, then the rest, and where it cannot open the
     request is handed on as `page-account`. This holds also when the login's
     item has no passkey there. Pateat then never signs in with another account
     than the one the page shows. The address may fit the site default too; the
     default then comes first.
  5. Otherwise the moved login's item answers, or the request is handed on as
     `login-item-*`.
- `passkey.request` logs `movedLogin` for such a request.

## Amendment: a login that sent only its identifier (2026-11-28)

Agent change, not confirmed by the owner, for
[#1847](https://github.com/risu729/pateat/issues/1847). A login sent nothing but
its account identifier (`identifierOnly`) while it stands before its stop, or at
it with nothing in flight, on the `password` route, with no handler entered and
never on the `passkey` route before (which includes one that went on after its
passkey button), when its steps before the stop type only the identifier and no
passkey may have been answered for it outside its steps:

- **Only the identifier typed** (`identifierStop`). When the login starts, and
  again when a continuation moves its stop, every slot a fill before the stop
  names must be one the item's binding reads from its built-in username, itself
  or through a Linked field. A slot read from another field, such as a hidden
  custom field holding a PIN or a memorable word, or a TOTP code, or a slot left
  unbound, is more: such a login holds and is read on a move as before.
- **No passkey answered outside its steps** (`maybeAnswered`, recorded when a
  move or the end of its wait for the site ends it). A passkey the bridge
  answered on the login's own origin since the login's time began counts, as one
  answered before the stop recorded its answer (`STOP_ANSWERED`) does, and so
  does one answered on the page of another origin that held the moved login.
  Pateat keeps those answers in memory only, so a login this worker did not run,
  as one a restarted worker finds, counts as answered and keeps its hold.
- **No sign-in from a move.** Rule 5 and ADR 0022 let the judge, or a signed-in
  marker, complete such a login on a page of another origin of its site that its
  tab moved to right after the identifier's Next. Nothing it sent could sign it
  in there, so that page is no longer sent to the judge (a paid call) or read
  for a marker: the move ends the login `left-origin` (`no-factor`), or
  `interrupted` at its stop. A page of any site that asks for a passkey still
  holds it, and a passkey answered there with its item still lets the tab's next
  quiet page complete it (ADR 0022). So a move to a page of the site that is in
  fact signed in, as on a site that signs a remembered device in after the
  identifier alone, now ends the login `left-origin`: it is not recorded as a
  sign-in, saves no automatic account choice, counts no relogin of the site (ADR
  0062) and is not noted as signed in; the new page logs in as any page would.
- **No hold.** Such a login that ended `left-origin` or `interrupted` holds
  nothing against the site's other tabs, which log in as a new tab would. This
  widens the owner's rule of 2026-11-09 (11:08 UTC, ADR 0022 "Release the origin
  hold on `left-origin`"): a login that submitted nothing holds nothing; an
  identifier's Next is a submission, but no credential. A passkey answered at
  the stop, or one that may have been answered outside its steps, is a
  credential step, so that login still holds. A login watched at its stop still
  ends where it stopped and holds through its watch, so a new tab does not send
  a second emailed code (owner, 2026-10-23); a site's own answer, such as
  `credential-rejected`, holds as before.
- The badge is unchanged: `left-origin` still shows briefly as an unsettled
  result.

## Amendment: a hand-off stops after the identifier (2026-11-28, #1847)

The owner's decision of 2026-11-28 (07:42 UTC) lets a URL-form SSO item type its
saved Username on a site's page that asks only for the account identifier and
press Continue, so the site sends the tab on to the identity provider; the
page's recipe may be generated for it on a first visit. That decision and how
the SSO offer starts such a login belong to the offer, in
[ADR 0026](0026-sign-in-through-identity-providers.md) and
[ADR 0085](0085-one-item-for-native-and-sso-login.md). This amendment records
the login itself, a **hand-off** (`ssoHandoff`), which the method choice marks
(`handoff` on the tab's native choice):

- **Its stop** (`passwordStopOrMiss` in hand-off mode) is the step after the
  route's first `advance`, or just past it when that advance is the route's last
  step, whatever the item holds: it needs no passkey and types no password even
  when the item has one. Every step before the stop fills the `username` slot
  alone, read from the item's own Username (`identifierStop`), and at least one
  does. As for any stop, a recipe with alternatives, a step that fills a value
  the item lacks and a frame refuse it. A refusal is `no-route` with an
  `sso-identifier:<why>` detail: `fills-other`, `no-identifier` (as on a
  chooser's route, whose click on the list is its first advance), `no-advance`,
  `alternatives`, `fills-lacking`, `username-field`, `frame`, and `paused`,
  `sign-in-fill` or `fill-only` where the site's mode would only stop or fill.
  The fill target is checked against the live document as for every plan.
- **Nothing more.** It enters no handler, takes no `passkey` route, continues no
  recipe and sends no page after its identifier to the judge or for a
  continuation; the attempt's transitions refuse those events for it.
- **At its stop on the site**, as when the site showed its own password page, it
  skips the passkey wait, the passkey button and the stop's judge (rules 4 and
  6): it ends `challenge` with the reason `sso-identifier:same-site`, not
  watched, whatever the item holds, and leaves the page to the person: the site
  asked for its own password, which a URL-form SSO item does not have. Nothing
  more is filled or offered by it on that document. Its tab leaving the origin
  ends it `left-origin` as the amendment above says, holding nothing.
- **Once.** The method choice that marked it ends with the login on every path,
  and when the document's admission is refused, so a later announcement of that
  document, as after a back/forward-cache restore, never runs the hand-off
  again; one whose login already started is refused `sso-identifier:ended`.

## Amendment: a passkey before the password and before a code (2026-12-25)

The owner, 2026-12-25 at 03:43 UTC: a login goes on to the next method of its
order only when the better one is not found on the login screen, never because a
login with it failed; "the order of passkeys and the like is the same"; and
"even where the passkey choice is there and one is registered, it sometimes uses
the TOTP or the password, so fix that too. Revoke recipes as you like if
needed."

What the service's records showed (2026-12-25, logins whose item holds a
passkey): 56 logins passed it over as `no-passkey-route`. Two causes are proven:

- **Dell** (`www.dell.com`, 2026-11-11): the page after the email has a password
  field and "パスキーでサインイン". The model named that button, but a recipe
  keeps a passkey button of its start page only, so it was dropped; and a login
  that may type its password never entered a `passkey` handler beside the
  password field.
- **IBM** (`login.ibm.com`, 2026-11-12): the page after the password asks to
  confirm the sign-in with "Authenticator App" or "Windows Security". Only the
  first was learned, as an `authenticator` handler, and no later login asked
  again, so the TOTP was typed.

A recipe learned before the site had its button, or before Pateat described it,
is never read again while its steps fit; the record cannot show those pages.

Decision:

1. **Before a step.** A login on the `password` route in the tab's page, whose
   item holds a passkey for the page, looks for a passkey button before each
   route step that types on or presses the page, once that step's elements show,
   until it has typed its password, and also before a step that types a code. A
   `passkey` handler of the recipe on the page whose button can be pressed is
   entered instead of the step. A button that is disabled, as until the account
   is typed, is read again before the next step; one that is missing is waited
   for once, for up to a second, as a site may show it only once it asked the
   browser about passkeys.
2. **Never both.** The handler goes in before the step at hand, and the login
   gets a stop (rule 2 above) right after it, so no step after it ever runs:
   whatever becomes of the passkey, the password is not typed after it. The
   request that follows is answered with the login's item, and a site that does
   not move on is left to the person as `challenge`. Once Pateat answered, the
   next pages are read as after any credential that went back, so a page that
   names the account completes the login as it does after a password.
3. **A failed passkey leads nowhere else.** A page that shows the login's
   passkey button again after its press gets no `password`, `totp`, `sent-code`,
   `authenticator` or `code-destination` handler: the login ends `challenge`.
   Before, ADR 0027 went on to the `totp` handler there. A page after a passkey
   that asks for a code without offering the passkey again still gets the code.
4. **A button the recipe does not know.** The page is described once per
   document, path and step. When it shows a button that names a passkey or
   security key and not its registration or help (`signsInWithPasskey`), it is
   sent to be judged as a stop's page is, once per login, and the handler
   learned is entered. Otherwise nothing is sent. No answer, or one without the
   button, leaves the login to its own next step. So recipes made before this
   need not be revoked.
5. **On a page after a step** that shows a `password`, `totp`, `authenticator`,
   `sent-code` or `code-destination` handler of the recipe and no `passkey`
   handler, the same is done before one of them is entered, also when the item
   holds no code.
6. **Beside a button that goes on to the password** (ADR 0048), the passkey
   button is pressed, with the same stop, also where the password is typed later
   on the same path.
7. **What the service judges.** A stop's page shows any fill field of the route,
   not only its password field, or an element of a handler on its path. The
   stop's instructions say so and name buttons such as "Windows Security", which
   is also a passkey word (ADR 0053): it is the dialog Windows asks for a
   passkey with. A page kept as undecided is judged again once it shows such a
   button.
8. **A bare step button.** A handler learned under a heading (ADR 0049), as
   Rakuten's "Continue" or 「ログイン」 under JAL's 「パスキーで会員ログイン」,
   may also submit the other pages of its path. A button that names no passkey
   and whose text is only such a step word is pressed only while the page shows
   no field to type in, at a stop too. Its search does not count, nor a
   read-only field that shows a value, as the account on JAL's passkey page.

It is left out, and the login goes on as before, when the person picked another
method in the popup, the site refused the item's passkey or the login came back
from the `passkey` route; on a login that only fills or hands off; in a frame;
on a chooser's click on its list; on a page whose button is the recipe's own
`passkey` route; and, before anything was sent, for a passkey that is not
discoverable, as the page cannot name its credential yet.

Agent's choices, not confirmed by the owner separately: the button is learned
through the paid judge call rather than pressed on its words alone, so a wrong
button is not pressed (since
[2027-01-02](0027-per-account-login-routes.md#amendment-2027-01-02-a-passkey-button-the-judge-leaves-out)
also by its words, where that call names only the page's other ways); the stop
after the handler; the one-second wait; and the
exclusions above.

Known limits:

- A link that leads to a passkey page, as "Sign in with Passkey" on
  `auth.openai.com`, is not pressed yet, and neither is a passkey behind a "Try
  another way" button.
- On a site that asks for the account and then the password on one path, the
  recipe's own start-page passkey button is not pressed again beside the
  password, as for an item whose passkey is not discoverable: that button is no
  handler, and the service learns no second one for it.
- A passkey button pressed at a later step, instead of the password or beside a
  code, that leads to no passkey request still ends `challenge` after two
  minutes: the stop after its handler holds whatever the page did. Only the
  recipe's start-page button goes on to the password then
  ([ADR 0034 amendment of 2026-12-25](0034-answer-page-passkey-requests.md#amendment-a-button-that-leads-to-no-request-2026-12-25)).
  Pressed at the step the login started at, on a form that asks for an
  identifier the login does not type, it ends as that form does, sooner, and the
  page goes for repair
  ([ADR 0049 amendment of 2026-12-25](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).
- A site that answers a failed passkey with its password form or a code page,
  and no passkey button, is read as one that asks for the next step.

Not chosen: revoking the recipes concerned. Nothing in the records tells which
ones lack a button their page shows now, and a recipe made again would have lost
Dell's button the same way.

### A form behind a list of accounts

At 14:52 UTC the same day a login on `wise.com` pressed "Log in to another
account" on the list and typed the password into the form behind it, though the
item holds a passkey and the form shows a passkey button (`login.route`,
`no-passkey-route`). A chooser's branch pressed only a handler it held, and
nothing could teach it one there: neither the extension nor the service judged
the page of a chooser login's stop. The owner's rule has no such exception, so
that page is now judged as any other, for each branch (`<key>:account`,
`<key>:other`) on its own, and the `passkey` handler is kept on that branch.
This also holds for the stop of an item without a password (Account lists, item
6). It costs one more paid judge call per branch, once per login until the
button is learned, and only where the page shows a button naming a passkey or
the item has no password.

A list shown again without a form is still not judged, and neither is a page
beside a chooser's sign-in form (ADR 0061). The click on the list itself still
comes first: a passkey button beside the list is the list layout's own
([ADR 0079](0079-passkey-button-beside-an-account-list.md)). Two limits follow
from that click, both an agent's choices:

- A click for another account names no account, so a passkey that is not
  discoverable is pressed only once the form sent the identifier. An item
  without a password that stops at such a form before that ends there.
- The list and the form may share a path and show the same button. While the
  list still shows and no field of the form does, the branch's handler is not
  entered: after a click for another account whatever its button, and after a
  click on an account when the button is the list layout's own.

## Amendment: a passkey before the identifier (2026-12-30)

On Japan Post's ゆうID ([#2557](https://github.com/risu729/pateat/issues/2557)),
the start page has an identifier input (`autocomplete="username webauthn"`), a
次へ button that is disabled until it holds text, and
`<button type="button">パスキーでログイン</button>`. The item holds a
discoverable passkey and a TOTP key, and no password. Its login typed the
identifier and pressed 次へ, and only on the password page asked the service for
a passkey button, which answered `unclear`. The page also makes a `conditional`
passkey request that names no credential, but the login took the `password`
route with its stop at the password.

The cause: the amendment of 2026-12-25 looked for a button only on a login
without a stop (`mayPressPasskey`), so the item with nothing but a passkey was
the one whose start page was never read for it. The owner's rule of that day has
no such exception: a registered passkey the page offers comes first, and another
way follows only when it is not found on the page.

Decision (the owner's rule; how it is applied is the agent's choice, not
confirmed by the owner):

1. **Before the stop.** A login with a stop before its item's missing password
   follows rules 1 to 4 and 8 of that amendment at each step before the stop: it
   enters the recipe's `passkey` handler of the page, or one learned there,
   instead of the step. The passkey must be discoverable until the identifier
   was sent. A button that is disabled then, one just learned too, is read again
   before the next step, so one that waits for the identifier is pressed instead
   of its Continue. This holds for an item with a password as well.
2. **The stop moves.** The login's stop is then right after the handler, so no
   later step of its route runs, whatever becomes of the passkey. A page after
   it that asks for a code still gets the item's TOTP, as after any passkey. The
   attempt records the press (`pressedInstead`): a second button is never
   pressed so, a login that ends at that stop names `passkey-button` rather than
   `password-empty`, and once Pateat answered the passkey its pages are read as
   after any credential, as for an item that also holds a password.
3. **Judged apart.** Such a page is sent to be judged only when it shows a
   button that names a passkey, once per login, recorded as `judgedBeforeStop`.
   The stop's page keeps its own judgement (`stopJudged`), so a first page that
   shows no button, or teaches none, changes nothing after it: the identifier is
   typed and the login goes on as before. A login with a stop asks at most one
   question more than before, and none once the recipe knows the button.

It stays left out where that amendment leaves it out, for a hand-off, and for a
login that went on after its recipe's own passkey button (`passkeyButton`).

Not chosen: one judgement for the whole login, which a first page that teaches
nothing would take from the password page, where Dell shows its button; and
typing the identifier before pressing a button that can be pressed, which sends
the site an identifier the passkey does not need.

Known limits:

- A passkey that failed after such a press leaves the login to the person, also
  on a site whose password page offers the passkey again.
- Rule 5 of that amendment, a button learned on a page after a step that shows
  another handler of the recipe, still holds only for a login without a stop
  (`canJudgeSecondFactor`). A login with one enters the `passkey` handler such a
  page has, but learns none there.
- Checked with local tests only (`passkey-first.test.ts`), not on ゆうID yet.

## Amendment: handlers after the answer at the stop (2027-01-01)

Status: chosen by an agent, within the owner's decisions of 2026-11-17 (a
watched login types the item's authenticator code) and of 2026-12-31 (a page
that only confirms the person by their passkey passes by itself,
[#2635](https://github.com/risu729/pateat/issues/2635)); implemented.
Seen on one real site, the one of the issue, in Lustret on 2027-01-01 with
version 0.15.1 (08:54 UTC): the login answered its passkey, the page that opened
after it got its button pressed once, and the next page was the one behind it
3 seconds later. With 0.15.0 (08:26 UTC) the button was not pressed.

**Problem.** A login with a stop just past its plan's last step answers the
passkey there. Its next page was then read, but no handler of the recipe was
entered on it: the attempt refused it as `no-room`. So a page that asked for the
authenticator app's code, or Qantas's page with "VERIFY" when a login leads
straight to it, was left to the person. Once watched, such a login even entered
a `totp` handler one step too far, typed nothing and ended `retry-limit`.

**Decision.**

- After the answer at such a stop, a handler that shows is entered as after any
  step. Its steps go in at the stop, which moves past them.
- The answer spent the submission that the stop keeps, so the handler adds one
  more than its own steps need. The attempt's cap of twelve stays.
- On the path the answer was given on, also in a new document, the page may
  still exchange that answer. While a button of a `passkey` handler shows there,
  or that of an `authenticator` handler alone, no handler is entered. The page
  is held for up to 15 seconds in the answer's document. Then, or at once in a
  new document, the login ends `challenge`, watched: a username in the header
  beside such a button is no sign-in. A code page that took the place of the
  button is filled. A worker that restarted since no longer knows the path and
  treats every page so.
- In the `watching` state, as before, only the handlers of a watched login are
  entered: a `totp` one, and a `sent-code` one where the person chose the code's
  address.
- The password is never typed, and a `password` handler never pressed.

At a stop that stands for the password's own step nothing changes before the
watch: the page may still show its form.

## Amendment: a pressed button that stays after the answer (2027-01-02)

Status: chosen by an agent, within the owner's decision of 2026-12-25
(03:43 UTC); implemented.

**Problem.** On `vercel.com/login`
([#2706](https://github.com/risu729/pateat/issues/2706)) a login pressed
"Continue with Passkey" and Pateat answered the request. The site refused the
passkey ("Couldn't verify this passkey. Try again or use another method.") and
kept its form and the button. The login was still waiting a minute later, when
the tab left: a pressed button is held for two minutes
([ADR 0027](0027-per-account-login-routes.md)), while the same refusal after the
page's own request is read after fifteen seconds
([ADR 0034](0034-answer-page-passkey-requests.md#amendment-a-refused-answer-is-the-persons-2026-12-25)).
The popup showed a login in progress meanwhile.

**Decision.** Once Pateat answered the request of a pressed passkey button, a
`passkey` handler's or the `passkey` route's, the hold ends fifteen seconds
(`REQUEST_HOLD_MS`) after the answer when the page offers the button again
(`leftAfterAnswer`):

- The button can be pressed, on the path it was pressed on. One that is
  disabled, natively or by `aria-disabled`, or in an `aria-busy` element may
  still wait for the site (`idle-button`).
- The page has loaded and shows neither an unsolved CAPTCHA nor a modal dialog
  without the sign-in form, as one that asks for an approval on a phone.
- The page prompted for no other passkey since the answer, and the tab opened no
  tab or window since the press. A `conditional` request alone does not count.

The login then ends as it does after the two minutes: `challenge`, watched, now
with the reason `sign-in-shown` in its `login.attempt` line. A page that misses
any of these, or that never got an answer, is held for the two minutes as
before.

Once Pateat answered the press, nothing signs in by itself after such an end,
with the password, an SSO method or the passkey again: the record says
`passkeyRefused`, and the tab's next page that shows the sign-in form asks for
an account. This holds after the fifteen seconds, after the two minutes, also
when the page prompted again or opened a window meanwhile, and when the site
loaded a new document that shows the button again, which ends the login at once.
Without it a login that ended `challenge` starts once more on a page loaded
again (ADR 0027 amendment of 2026-12-19), which pressed the button a second
time.

Not chosen: a failure shown, as after the page's own request (`refusedAnswer`).
It would end the flow of an identity provider's login, where the person may go
on another way, and a window the site opens once the person allowed it could no
longer complete the login
([ADR 0029](0029-local-sign-in-state.md#amendment-a-window-chrome-may-have-blocked-2026-12-26)).

**Limits.** A site that takes longer than fifteen seconds and leaves its button
ready to be pressed meanwhile counts as one that refused. When it then signs in
on the same page without a new path, the login does not see it. On a new page a
signed-in account still completes the login, but less is done on the way there,
as a question whether to stay signed in, which is left to the person. The answer
is known to the running worker only: after a restart of it during the hold, the
login is held for the two minutes and may start once more, as before.

Tested with synthetic pages only, not on a real site.
