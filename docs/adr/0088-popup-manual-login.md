# ADR 0088: A one-time login from the popup

Status: requested by the owner on 2026-11-11 UTC (recorded at 15:07 UTC), "also,
let the popup's UI force a login (one held back by conditions and the like)".
This change implements the request. The scope and lifecycle details below began
as the implementation's interpretation of that request; the owner approved
merging the change with them on 2026-11-15. Amends
[ADR 0022](0022-login-attempts-per-tab-and-origin.md),
[ADR 0035](0035-page-kinds-per-site.md) and
[ADR 0062](0062-log-in-again-after-a-logout.md) for this new explicit action;
ordinary automatic logins and the existing account-choice action keep their
behavior. Testing is synthetic; no real account or paid model request was used.
Amended on 2026-11-17 by the owner (13:15 UTC,
[below](#amendment-2026-11-17-fill-on-verification-pages)): a verification page
with a `confirm` or `unclear` recipe offers **Fill** instead of **Log in now**.
Amended on 2026-11-18 by an agent's fix of
[#1687](https://github.com/risu729/pateat/issues/1687)
([below](#amendment-2026-11-18-a-sign-in-method-choice-for-log-in-now)): a
request that waits for the person's sign-in method choice says so, and ends with
its method offer, also in a fresh tab; amended the same day by the owner:
**Log in now** presses an SSO entry the automatic order decides, and shows the
chooser otherwise. Amended on 2026-11-21 by the owner (11:26 UTC,
[below](#amendment-2026-11-21-hidden-beside-the-account-choice)): while the
popup shows the account choice, **Log in now** is hidden, and shows below the
choice only for what the choice cannot do.

Related on 2026-11-21: **Log in now** and **Fill** fill an identifier split over
several inputs as a login does
([ADR 0089](0089-identifiers-split-over-several-inputs.md),
[below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Amended on 2026-12-26 by an agent, not confirmed by the owner
([below](#amendment-2026-12-26-a-login-that-waits-for-the-person)): **Log in
now** replaces the tab's own login that only waits for the person after a
`challenge`.

Date: 2026-11-11

## Context

The existing popup account choice is offered only after a document reaches a
refused login with candidates. A single account, an earlier attempt record, a
page without a recipe, or a cached page-kind decision can therefore leave no way
to ask Pateat to try now. Changing the default or resuming a site also changes
later automatic behavior, which is unnecessary for one requested login.

## Decision

- The popup offers **Log in now** for an eligible account on a currently tracked
  HTTP(S) document. It includes a single matching account. Where several
  embedded login documents are available, the person chooses the target as well
  as the account. The action remains available when the optional **This page**
  section is hidden.
- The request applies only to the selected tab, frame, document, URL and, for an
  embedded document, its current top page. Eligibility is checked again on
  execution; the popup's list is not authority to use a removed or
  no-longer-matching item.
- This action overrides automatic pause, private-window and allowed-site
  suppression, repeated-login asks, and safely ended or settled attempt records
  for this one login. A settled record can be retried only while no operation is
  running. Active reconciliation still blocks the request. It does not alter
  another tab's record. An SSO flow that only waits on its relying party's page
  is not active reconciliation: once its entry was spent and the tab came back,
  or its IdP login finished, with nothing written, pressed or admitted in
  flight, the tab's top RP page is offered and the request ends the flow as
  stopped before its login starts there
  ([ADR 0026](0026-sign-in-through-identity-providers.md)). While the tab is at
  the IdP, or an entry or the flow's own step is in flight, the request is
  refused. Active operations, challenge watches and account switches remain
  protected from concurrent logins.
- A missing recipe or an earlier non-login judgement is evaluated through the
  normal generation or start-page repair path. A `confirm` or `unclear` recipe
  is never made executable by relabelling it. A first-page generation request
  may carry `manual: true` to pass the local sent-page cooldown and the shared
  ten-minute attempted-page gate. It still rechecks the current recipe head and
  records the attempt. This flag is rejected on continuation and repair
  requests. In-flight request deduplication, normal schemas, model-output
  validation, repair limits and spending limits remain.
- The action starts on a sign-in form, account chooser or supported passkey
  page. A page that only offers an entry link asks the person to open its
  sign-in page first; pending permission is not carried across that navigation
  before an attempt starts.
- The selected account's normal URI matches, vault availability, host
  permission, item and field policy, master-password checks and form-destination
  checks remain required. The action cannot supply missing credentials, solve a
  challenge or make a missing target appear.
- The popup distinguishes preparation or generation from an actually started
  login and from a refusal. A second click cannot create another pending request
  for the tab. A stale or unavailable page is reported rather than silently
  choosing another page. A web page where no document reported a sign-in form
  says so, without asking the person to reload it.
- Pending permission is bounded and stays in memory. Page replacement, a changed
  URL, tab removal, expiry, a failed evaluation, the popup's
  **Cancel this login** or a worker restart ends it. A changed top-level URL
  ends it as soon as the tab reports the navigation, so a page restored from the
  back/forward cache with its old document and URL does not revive it. Cancel
  ends only the named pending request; it does not stop a login that already
  started. Another frame's announcement does not gain or cancel the selected
  frame's permission. After an attempt starts, its existing account and attempt
  scope govern continuation.
- Starting the login clears the tab's ask for an account after a rejected or
  stopped login of the origin (ADR 0062 B), as an ordinary popup pick does.
- Success does not save a default, retain a session account, clear an
  ask-every-time choice or resume a timed pause. The original account-choice and
  account-switch controls keep their existing setting changes.

## Interaction with page permissions

Delivery 2 of ADR 0035 adds a passive sign-in attempt. **Log in now** may take
over that attempt only while it is parked on its read-only page-change wait,
with no input, acknowledgement, generation or passkey request in flight. A
conditional passkey request of the document that only waits for that document's
login does not count: the login answers it
([ADR 0034](0034-answer-page-passkey-requests.md)); once the login hands it an
item to sign, it counts again. A restored passive record with no running
operation can also yield. A passive attempt that ended, because it filled its
last safe field (`fillDone`) or its watch ran out, holds no page and is retried
like any other ended record. Planning, active field reads, mutation intents,
challenge watches and account switches keep their existing refusal rules.

The request is an explicit popup pick for the selected document, so ADR 0035's
pick rule makes this one login press as an `auto` page would, also when the
document's own site or its tab's site sets `sign-in` to `fill`. Once that login
has started, its later pages keep pressing while it runs as a normal login; the
next passive attempt on the site follows the setting again.

The final authorization checks and removal of the old run occur without an
intervening await. Existing run identity, operation and document checks then
fence its late wait response or acknowledgement before storage yields; a new
manual attempt gets its own identity and the selected pick's authority. Another
tab's idle passive wait does not block the request, but a wake of that old wait
cannot act beside the manual login. This changes no site or profile setting and
grants no account remembering or default save.

A valid request may also reach normal start-page repair when a cached `confirm`
or `unclear` page is set to `off`. It does not execute the cached recipe or
change its kind locally. A page still classified as a confirmation is left
untouched; normal repair, inference, spending, scope and output-validation
limits apply. These are integration details of the existing explicit action, not
a new permission to submit confirmations.

## Consequences

The person can retry a stopped login without changing future automatic behavior.
An explicit retry may ask the configured model again and incur its normal cost,
or submit credentials again after a failure; the action does not promise a
successful login. Existing limits and current authorization still decide what
can run.

A page can change during preparation, so the request may be refused and need a
new click. Pending preparation is deliberately not resumed after a worker
restart. The feature adds a bounded per-tab pending state rather than a
permanent force setting.

## Alternatives

- Only show the existing account-choice button more often: insufficient where no
  choice is recorded or generation was suppressed.
- Resume the site or change its default before retrying: changes future behavior
  and other tabs for a one-time request.
- Ignore every guard or execute a cached non-login recipe as a login: would
  broaden credential release and could press a confirmation action instead of
  logging in.

## Amendment 2026-11-17: Fill on verification pages

The owner decided on 2026-11-17 at 13:15 UTC that a page whose path has a
`confirm` or `unclear` recipe offers **Fill** (「入力」) in the popup instead of
**Log in now**
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-11-17-fill-from-the-popup)).
It fills the picked account's password into that recipe's fields once and
presses nothing, and it never asks the model to classify the page again.

The following are the agent's choices, not confirmed by the owner:

- **Fill** uses this action's offer: the same targets, account list, page
  fingerprint and recheck before the account is used. A target is offered
  **Fill** only when `confirm` is `fill` for the page; with `off`, the page
  keeps **Log in now** and its re-evaluation through start-page repair described
  [above](#interaction-with-page-permissions). A secret-answer page without a
  recipe is offered **Fill** too, and a sign-in page keeps **Log in now**.
- A pending **Fill** is held in memory per tab, as a pending login is, and ends
  on the same events. While either is pending, the tab offers neither action
  again. The worker does not refuse a **Log in now** request for a verification
  page; the popup only stops offering it there.
- **Fill** is not a login: it starts no attempt, clears no ask for an account
  and changes no setting, default or record.
- After a worker restart, the offer gets a top verification page the worker does
  not know yet to announce again, with a bounded wait, so **Fill** shows there;
  other pages are not asked
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-11-17-fill-after-a-worker-restart)).

## Amendment 2026-11-18: a sign-in method choice for Log in now

The owner reported in [#1687](https://github.com/risu729/pateat/issues/1687) on
2026-11-18 that **Log in now** did nothing on `flow.idp.hashicorp.com/login` and
expects it to work there. That **Log in now** presses an SSO entry the order
decides is the owner's decision, as noted below; the rest of this section is the
agent's choice, not confirmed by the owner.

The page's SSO method offer had waited its ten minutes for the person's provider
mapping and entry and ended (`expired`). **Log in now** then opened the offer
again for the person's explicit method choice
([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-12-local-mapping-and-method-choice)),
but the request kept the status `evaluating`, so the popup said only "Preparing
this login…", and the popup's start waited for the whole admission. The request
ran out after its five minutes while the offer stayed open five more, then ended
with `manual-request-ended`; a choice made in between could start nothing.

- **A fresh tab.** The owner then reported on 2026-11-18 at 03:01 UTC that
  **Log in now** did nothing in a fresh tab either. There the page's own method
  offer was still open and waiting for the entry choice
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-a-broker-pages-provider-entry)).
  The request replaced it (`replaced` in the log) with its own offer, and the
  popup again said only "Preparing this login…" until the request ended
  (`manual-request-ended`). The rules below apply to both cases.
- **An SSO entry the order decides.** The owner then decided, on 2026-11-18
  after the 03:01 UTC report, that **Log in now** should just work: where the
  automatic order decides an SSO entry by itself, it presses that entry as an
  automatic login would, and otherwise shows the chooser. The rest of this
  bullet is the agent's reading of that decision. A request on an item with SSO
  methods re-runs the page's admission as the person's request. It presses by
  itself only when all of these hold: the item's preferred SSO method has a
  saved mapping, or is URL-form and discovery finds exactly one IdP item for it
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)),
  it has no numbered method beside it, no passkey would come first in the order,
  exactly one entry qualifies (one whose own destination is the mapped origin,
  the one a broker page learned for that origin, or the one whose label names
  the mapped IdP,
  [ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)),
  and the request's scope reaches the IdP (below). The popup's start then
  answers `started`. **Log in now** never takes the passkey or the password by
  itself, so a route it starts natively is always the person's pick, and a
  passkey the site refuses stops with `sso-passkey-refused` and offers the
  methods again without it, as before.
- **The chooser otherwise.** In every other case, as with no mapping, no learned
  entry or several, a numbered method, a passkey, or a scope that does not reach
  the IdP, the explicit chooser opens, with every method and the password as
  before. While it waits, the request's status is `choosing`: the popup's start
  answers at once, and the section says to choose under **Sign-in method**. Once
  chosen, the request is `evaluating` until the login starts. An SSO method
  picked there on a page whose scope does not reach the IdP ends at once with
  `sso-manual-scope-unavailable`.
- **One lifetime.** The offer belongs to the request. The request ending
  withdraws it at once: its five minutes, with `choice-timed-out`,
  **Cancel this login**, or a page change. A request that ended while its page
  was read opens no offer. An offer that ends, as on the person's cancel under
  **Sign-in method**, a change of the settings or vault it reads
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-17-an-open-offer-outlasts-settings-it-does-not-read))
  or a new page, ends the request at once with its reason, which the popup
  shows, as any refused admission of the request does. Nothing waits for a
  choice that can no longer start a login.
- **Guards kept.** The request still overrides pauses, private-window
  suppression and page permissions for its own page only. A hop to the identity
  provider still needs `auto` sign-in on both origins with neither paused
  (`sso-manual-scope-unavailable`), and site access, item eligibility and
  master-password re-prompt still apply. Since 2026-11-28
  ([#1847](https://github.com/risu729/pateat/issues/1847)) the request also
  checks the IdP's site access and exclusion before it decides
  (`ssoPageAllowed`), which `ssoScope` already refused before any press: the
  method offer stays open instead of pressing nothing.
- **The first visit.** On a broker page whose entry no flow has pressed yet,
  **Log in now** presses the one entry whose label names the mapped IdP, as the
  automatic sign-in does, under the same hop guard
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)).
  Its start waits only for the page's announcement for the request, never for an
  earlier admission of the page.

## Amendment 2026-11-21: hidden beside the account choice

On 2026-11-21 the owner pressed **Log in now** on a bank site where three
accounts matched and the popup also showed the account choice
([ADR 0021](0021-account-choice-outside-settings.md#b-several-password-candidates)
B: the matching accounts, "Make it the default for {host}" and **Log in**).
**Log in now** came first in the popup, above the choice, and it never saves a
default ([above](#decision)), so the site kept asking for an account at every
login. Asked how the popup should show **Log in now** while the account choice
shows, the owner chose at 11:26 UTC to hide it while the choice shows ("hide it
while choosing"), and to show it below the choice section only where the
choice's **Log in** cannot be pressed, as while another tab's login holds the
site.

- While the popup shows the tab's account choice, **Log in now** (or **Fill**)
  is not shown. The choice is where to log in then, and its checkbox makes the
  account the default. Without a choice, **Log in now** keeps its place above
  the rest of the popup.
- It shows after the choice section, its notes and **Remove default** (for a
  choice in an embedded frame, also after the page's own default account list
  and account switch), while any of these holds:
  - Another tab's login holds the site (the choice's `held`), so the choice's
    **Log in** is disabled. **Log in now** checks the narrower hold of an
    explicit request (`manualHeldElsewhere`), so it can still start, or says why
    it cannot.
  - Its offer lists a document other than the one the choice waits in, as
    several embedded login documents or the page beside a frame's choice
    ([ADR 0086](0086-logins-in-frames-like-top-pages.md)), with its page
    selector.
  - A request of the tab is preparing, generating a recipe or waiting for its
    sign-in method choice, or a **Fill** press is at work. Once it showed for
    one, or once this popup pressed **Log in now**, **Fill** or
    **Cancel this login**, the section stays until the popup closes, so its
    status, **Cancel this login** and result never disappear in the middle of a
    request. The section moves without restarting, so it keeps the request it
    sent.

The following are the agent's choices, not confirmed by the owner:

- Two more cases where **Log in now** does what the choice cannot keep it shown:
  a target offered **Fill**, and an account the choice does not offer, as a
  match synced after the login was refused, or an item that signs in only
  through an identity provider, which a choice of several matches leaves out.
- **Log in now** is also hidden while the popup still checks whether the tab
  waits for a choice, or lists the choice's accounts, so it does not show first
  and then vanish under the pointer as the choice appears. While another tab's
  login holds the site it is not hidden for the listing, since it is then the
  only way to log in.
- The decision lives in the popup. The worker's offer, start and hold checks are
  unchanged.

## Amendment 2026-11-21: an identifier split over several inputs

A note, not a change to this ADR's rules. A fill field of
[ADR 0089](0089-identifiers-split-over-several-inputs.md) that splits an
identifier over several inputs fills them all or none for **Log in now** and
**Fill** too. **Log in now** and a **Fill** on a sign-in page run the recipe's
steps as a login does, so a value the inputs cannot take ends the request as the
login would (`identifier-unfit`). A **Fill** on a confirmation page is a
confirmation fill (ADR 0035): such a value never reaches the page, and the fill
stops before it sends the step, with no cause of its own.

## Amendment 2026-12-26: a login that waits for the person

Decided by an agent as a fix, not confirmed by the owner. It replaces "challenge
watches … remain protected from concurrent logins"
([Decision](#decision)) and the same words under
[Interaction with page permissions](#interaction-with-page-permissions) for the
tab's own login.

Evidence (the owner's Chrome, 2026-12-26, 20:59 UTC): on `chatgpt.com` a login
had ended at `challenge` and was watched
([ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge)). For
the 10 minutes of its watch the popup offered no account and said "Another login
is still running. Finish or stop it, then try again.", though nothing ran and
the popup has no control that stops such a login. Only closing the tab ended it.
A login whose result settled as unknown, or that saw a failure, could already be
replaced.

- **The same tab.** A login watched after a `challenge` gives way to the
  person's request, as a settled one does: it runs nothing, so no two logins go
  on at once. Its record is removed and the new login starts on the page.
- **Still refused** (`login-running`): a watched login whose page is being read;
  one whose wait for a code or link the person sees and can stop
  ([ADR 0092](0092-codes-and-links-sent-to-the-person.md)), also while it holds
  a code that came for a later page; one with a later page, a passkey page or a
  code page of another origin of its own to go on with; and the identity
  provider's own login inside an SSO flow that still runs, also when its result
  settled as unknown, since the flow goes on with it
  ([ADR 0026](0026-sign-in-through-identity-providers.md)).
- **What it gives up.** The old login is no longer watched, also when the new
  request then finds no login form, as on the site's approval page itself: an
  approval given afterwards signs in on the site, but Pateat does not record it.
  Replacing a settled login does the same.
- **Fill.** A verification page offers no **Fill** while the tab still watches a
  login, whose press was always refused, and says why instead.
- **Another tab.** A watched login of the site in another tab still holds the
  site (`origin-busy`), as the owner decided on 2026-10-23 so that no second
  code is sent. The popup now says so and what to do: "A login in another tab
  still holds this site. Finish it there or close that tab, then try again."

## Amendment 2026-12-28: a page that has not answered yet

Decided by an agent as a fix, not confirmed by the owner. It replaces the end of
"Each wait is bounded" in
[ADR 0035's amendment of 2026-11-17](0035-page-kinds-per-site.md#amendment-2026-11-17-fill-after-a-worker-restart),
by which the popup said that no sign-in form was found.

Evidence (the owner's Chrome, 2026-12-28, 02:38 UTC): on `chatgpt.com`, with the
site paused, the popup offered two accounts at 02:38:15. Opened again at
02:38:31 and at 02:38:55, it said "No sign-in form was found on this page.": the
worker no longer knew the page, and asking the page did not bring it back. The
log has a start of the worker at 02:38:28, 13 seconds after that answer, which
is before Chrome stops an idle worker. So the likely cause is a second reload of
the extension, which cuts the open page off (`document-gone` below); a reload of
the same build logs only the worker's start, so this is not confirmed. A
Chromium test with a stopped worker and a page that takes longer than 1.5
seconds to answer (`page-pending`) shows the same words, and the popup kept them
for as long as it was open.

- **`page-pending`.** The offer still waits 1.5 seconds at most. When the page
  has by then not answered the worker's request to announce, its announcement is
  still being admitted, as behind a vault update, or it still loads or was left
  while it was asked, the popup says "Waiting for this page to respond…" and
  asks again a second after each answer while it is open. The top page gets no
  second request while its own is unanswered. A frame that answered already is
  offered only once the top page did, whose answer changes the frame's
  fingerprint and would undo a choice made before it.
- **`document-gone`.** When a loaded page has no content script of this
  extension, as one opened before the extension was reloaded or updated, the
  popup asks for a reload of the page. Chrome tells the worker of such a page
  and of one where it runs no extension, such as its Web Store, with the same
  error, so the popup asks for a reload there too. A login that runs in a frame
  of the tab is said first, since a reload would end it.
- **`no-site-access`** for a site that Chrome does not let Pateat read, whose
  text says to allow it.
- **`no-document`** is left for a page that answered and is not tracked. It
  keeps "No sign-in form was found on this page."
- **A paused site is asked too.**
  [ADR 0085's amendment of 2026-11-18](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)
  asked only a page whose site no rule pauses, so on a site paused until resumed
  or left out of the allowed sites, **Log in now** was gone once the worker had
  stopped, though it works there. The announcement is admitted as the page's
  first was and starts nothing by itself.

## Amendment 2026-12-30: a page that announced itself again

Decided by an agent as a fix, not confirmed by the owner. The offer answers
`page-changed` for a page that announces itself anew while the offer is made, as
one that is still loading can, and for one whose address changed since. The
popup said to reload the page and kept that for as long as it was open, even
when a later answer would have listed the accounts. A browser test in CI showed
this once, on a page opened just before. The popup now asks again a second after
such an answer too.
