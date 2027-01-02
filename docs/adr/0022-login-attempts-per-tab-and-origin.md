# ADR 0022: Login attempt records per tab and origin

Status: accepted by the owner on 2026-10-11 (11:42 UTC) as a bug fix and
implemented in the PR that adds this record. Amends
[ADR 0016](0016-recipe-generation-trigger.md) (which tabs may offer a page) and
[ADR 0017](0017-login-forms-in-frames.md) (one attempt per tab). Tested on
synthetic fixtures only; no real site or account has been used. Amended on
2026-10-13 by [ADR 0036](0036-passkey-after-the-identifier.md) (moves of a login
that stops before its item's missing password; implemented). Amended on
2026-10-13 by [ADR 0021](0021-account-choice-outside-settings.md) (D, after the
owner's github.com report): a top-level password login whose site answers with
its sign-in form again, or that ends `credential-rejected`, is released as after
a logout in its page, so other tabs of the site ask instead of being held; none
submits by itself (implemented). Amended on 2026-10-13 (after the owner's "go
ahead with all of it" at 06:58 UTC, as a bug fix): a new page that goes away
before its quiet readings does not end a moved login, and a move that does not
complete is logged with why. Evidence: on Oracle Cloud a login whose passkey
second factor Pateat answered at 06:48:12 UTC ended `left-origin` 7 ms after its
sign-in page went away, with no judgement of the console it reached; that a
redirect page caused it is inferred. Amended on 2026-10-13 (owner's choice
"treat it as completed" on a decision card at 13:54 UTC): a passkey that Pateat
answers, with the login's own item, on a page of another origin of the site that
the tab moved to and that asked for it lets the tab's next page complete the
login; see "A move after a passkey answer". Evidence: in the owner's Chrome on
`4deb95d` at 08:51 UTC, an OpenAI Platform login pressed the remembered
account's row on `platform.openai.com`, the tab moved to
`auth.openai.com/auth_challenge/passkey`, which asked for a passkey, and the
login ended `left-origin` there; Pateat then answered that request outside the
login, and the tab came back to `platform.openai.com/auth/callback` signed in.
Which item answered was not recorded. Amended on 2026-11-04 by the owner's
choice "record it as a success" on a decision card at 11:20 UTC
([ADR 0036](0036-passkey-after-the-identifier.md), "A page of another site that
asks for a passkey"): for a login that stops before its item's missing password,
that page may be of any site, and the answer also lets the login's own origin
complete.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md)
(accepted and implemented): a released record is followed by an ordinary login
instead of asking, except after a rejection, a stopped login or an abandoned
watch, which ask and fill the page once without pressing; a third automatic
login of a site within 10 minutes asks (`relogin-limit`).

Amended on 2026-11-08 (owner's choice, see the last section): one move rule for
every sign-in method.

Amended on 2026-11-03 (bug fix restoring this ADR's bound on the wait after a
step, under the owner's rule against fixed waits at 03:31 UTC that day): a
login's wait for the site's answer to a step lasts at most 150 seconds
(`SITE_WAIT_MS`: the held click's 120 seconds plus 30), also across a worker
stop; see "A wait for the site that ran out" below. Evidence: a Microsoft login
in the owner's Chrome stayed `reconciling` with its page clock running after a
page of another origin of the site asked for a passkey, and ended `left-origin`
hours later with `totalMs` 7139740 and `pageMs` 7077918 in its login record. The
61-second end of that hold lives in the worker's memory, and an MV3 worker that
stops after 30 idle seconds loses it; while the record waited it counted as a
login in progress and held settings writes back.

Amended on 2026-12-25 (an agent's choice, for
[#2400](https://github.com/risu729/pateat/issues/2400); implemented): a page
reloaded while Pateat types the username of its first step gets it typed again,
once; see
[the amendment](#amendment-2026-12-25-a-page-reloaded-during-its-first-fill).

Amended on 2026-12-26 (an agent's choice, not confirmed by the owner, for
[#2210](https://github.com/risu729/pateat/issues/2210); implemented): a page of
a tab that the login's tab opened may complete the login; see
[the last section](#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened).

Amended on 2027-01-02 (an agent's choice, not confirmed by the owner, for
[#2210](https://github.com/risu729/pateat/issues/2210); implemented): that also
holds for a tab that a background tab's login opened, for which Chrome names
another opener; see
[its amendment](#amendment-2027-01-02-a-window-a-background-tab-opens).

Amended on 2026-12-30 by [ADR 0029](0029-local-sign-in-state.md) (an agent's
choice, not confirmed by the owner, for
[#2559](https://github.com/risu729/pateat/issues/2559); implemented): the time
of a robot check that stands in for the page a login's tab moved to does not
count toward this ADR's 30 and 60 seconds on that page's origin, and keeps a
page's hold on the login, within the login's wait for the site; see
[its amendment](0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30).

Amended on 2026-12-30 (an agent's choice, not confirmed by the owner, for
[#2592](https://github.com/risu729/pateat/issues/2592); implemented): a quiet
page answered with an HTTP error, or whose path names a sign-in, completes a
login only with a proof; see
[the last section](#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in).

Amended on 2027-01-01 (an agent's choice, not confirmed by the owner, for
[#2635](https://github.com/risu729/pateat/issues/2635); implemented, local tests
only): a page of the login's own site that the login's tab moved to has until 30
seconds after the login's last step to load; see
[the last section](#amendment-2027-01-01-a-page-that-loads-slowly).

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; implemented): the tab's new page after a `password` login in
a frame, or its page's URL changed in place once the frame went away, is read as
a move right after a password submission is, also during the login's watch, when
the item matches its URL.

Amended on 2026-11-11 by [ADR 0088](0088-popup-manual-login.md) for the explicit
one-time popup login.

Amended on 2026-12-25 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)
(owner, 03:57 UTC, implemented): a login the site answered with a failure no
longer ends `credential-rejected`. It stays watched without holding the origin,
and other tabs ask.

Amended on 2026-12-30 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-marker-the-page-showed-before-the-login-2026-12-30)
(agent change, not confirmed by the owner; implemented): in a tab that the
login's tab opened, too, a signed-in marker that the page showed before the
login does not complete a watched login.

Amended on 2026-12-30 (an agent's choice, not confirmed by the owner, for
[#2576](https://github.com/risu729/pateat/issues/2576); implemented): once the
site answered a login with its sign-in form again in a new page, a quiet page of
another site no longer completes it; see
[the last section](#amendment-2026-12-30-a-move-after-the-sign-in-form-showed-again).

Date: 2026-10-11

Amended on 2026-10-11 (18:27 UTC, owner's choice in the thread): a finished
login in another tab no longer holds the origin; see "Holding the origin in
other tabs" below. Amended again on 2026-10-12 (02:42 UTC, owner's choice on a
decision card): a login Pateat itself stopped no longer holds the origin either.
Evidence: in the owner's Chrome a `policy-changed` record from a transient vault
error kept a new npm tab from logging in for 8 hours, across an extension
reload. Amended again on 2026-10-12 (05:08 UTC, owner's choice in the thread
after a decision card): a record that still holds the origin stops holding it 5
minutes after it last changed. Evidence: in the owner's Chrome a github.com
login that had succeeded after a passkey step stayed `reconciling` with an
unknown result in one tab, so a pick in another tab was refused `origin-busy`
until that tab would close. Amended on 2026-10-12 (05:41 UTC, owner's request in
the project chat): a tab that moves to another site starts clean there, also for
a login form in a frame; see "A tab still runs one attempt at a time" below.
Amended again on 2026-10-12 (bug fix applying the 02:42 UTC choice to the
stopped tab itself): a login Pateat itself stopped with nothing in flight and
before any submission no longer holds its own tab either. Evidence: in the
owner's Chrome, removing github.com's saved default stopped that tab's login as
`policy-changed`; after a reload the page was refused for several matching
accounts, but it had resumed the stopped record, so the toolbar popup offered no
account choice and the tab never logged in again until it was closed. Amended
again on 2026-10-12 (08:22 UTC, owner's choice on a decision card, proposal in
the project notes `jal-same-site-completion-proposal.md`): a move to the site of
a passkey Pateat has just answered completes the attempt; see "Leaving the
origin after a possible submission ends the attempt" below. Evidence: in the
owner's Chrome, JMB's sign-in page `jallogin.jal.co.jp` asked for a passkey
after the username step, Pateat answered, and the site moved to `www.jal.co.jp`
signed in, but the login ended `left-origin`, so it held the site for 5 minutes
and saved no account choice. Amended again on 2026-10-12 (13:08 UTC, owner's
choice on a decision card, recorded in
[ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge)): a
top-level `password` login that ends `challenge` or settles as unknown is
watched for 10 minutes. A `challenge` login then waits as `watching`, which
holds the origin like `challenge` did, for 5 minutes after the record last
changed; a page judged during the watch is not a change. Completing during the
watch releases the origin, and the end of the watch keeps the record's last
change time. During the watch, the recipe's first step showing in a page of
another tab of the site, first seen after the watch began, releases the watched
record as a logout (ADR 0021 D), so that tab asks and fills without pressing
anything instead of being refused `origin-busy` (owner's request, 13:49 UTC,
after the person restarted an expired QR approval on 三菱UFJ銀行 and Pateat did
nothing until the old tab closed; on 2026-10-13 this became the end of the watch
without a logout, so that tab logs in as before,
[ADR 0027](0027-per-account-login-routes.md#watching-after-a-challenge); since
2026-10-23 the watched login holds the site for its whole watch instead, and no
hold crosses between incognito and normal windows). Amended again on 2026-10-12
(21:18 UTC, owner's choice "AI judgement" on a decision card): a `password`
login whose tab moves to another origin of the same site right after the
submission completes when the new page shows the account's username, and, as the
next change, the judge decides once when it does not; see "Leaving the origin
after a possible submission ends the attempt" below. Evidence: on モッピー at
20:52 UTC Pateat submitted the password on `ssl.pc.moppy.jp`, the site moved the
tab to the signed-in `pc.moppy.jp`, and the login ended `left-origin`, so it
saved no account choice and held the site in other tabs for 5 minutes. The judge
for a page without the username was implemented as that choice's second delivery
(2026-10-12). Amended again on 2026-10-13 (01:59 UTC, owner's choice "only after
a code was submitted" on a decision card; confirmed in the thread at 02:25 UTC):
the same check also completes a move to another site, but only right after a
TOTP code was submitted; see "A move to another site after a second factor"
below. Evidence: in the Grok Bot's browser at 22:05:05 UTC on 2026-10-12, Pateat
submitted a TOTP handler's code on `login.microsoftonline.com`, the site moved
the tab to the signed-in `m365.cloud.microsoft` two seconds later, and the login
ended `left-origin`, so it saved no account choice and held the sign-in page in
other tabs for 5 minutes. Amended again on 2026-10-13 (03:13 UTC, owner's choice
"same treatment" on a decision card; confirmed in the thread at 03:30 UTC): a
passkey Pateat answered as the second factor after the password counts like a
TOTP code there. Evidence: on Oracle Cloud at 02:59 UTC, Pateat answered the
security key request that followed the password, the tab moved to the signed-in
`cloud.oracle.com` of another site 3 seconds later, and the login ended
`left-origin`. Amended again on 2026-12-25 (14:29 UTC, owner's choice "Type and
send automatically" on a decision card; implemented): right after the password,
a page on another origin of the same site that asks for the authenticator app's
code gets the code of the login's own item, once; see
[the dated amendment](#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site),
and [that of 2026-12-26](#amendment-2026-12-26-an-advert-beside-the-codes-form)
for a price an advert shows there.

## Context

The executor kept one attempt record per tab in `pateat.login-attempts.v1`,
terminal or not, until the tab closed. A new page in the tab always resumed that
record, so:

- After any attempt on `https://login.example` (even `authenticated`), a page of
  `https://idp.example` in the same tab was refused `recipe-not-found`: the
  runtime looked up the old recipe's ID on the new origin. A site that sends the
  tab to an identity provider after its email step, and ordinary browsing (log
  in to one site, then to another in the same tab), never logged in on the
  second origin.
- After a submission on one origin, a move to another origin left the attempt
  `reconciling` with outcome `unknown-submit` until the tab closed.
  `login.active()` stayed true, so settings sync was deferred for up to two
  minutes per run.

These came up while discussing sign-in through identity providers. The owner
chose to fix them now; the SSO policy itself is recorded separately.

## Decision

- **One record per tab and origin.** A record is keyed by its tab and its
  `account.origin` (the attempt document's origin; a frame's own origin for a
  frame attempt). A tab may hold records for several origins; all are deleted
  when the tab closes.
- **A page resumes only its own origin's record**, also an ended one. A new
  attempt starts only when the tab has no record for that origin. A record
  Pateat itself stopped with nothing in flight, as described under "Holding the
  origin in other tabs" below, before any submission is the exception (amended
  2026-10-12; `wrong-account` stays with logout detection and `account-switched`
  with its own exception below): a new document of that origin in the tab that
  the one-attempt rule below lets start releases it and is handled like one in a
  new tab, with the saved default or by asking when several items match. The
  same document announcing again, as after a restarted worker, still resumes it.
  A stop after a submission is resumed, unlike in another tab: this tab's new
  pages arrive without the user, so a site that sends the tab back to its first
  step would otherwise get the credentials again each time. Once such a
  top-level record no longer holds the site against other tabs, its login form's
  first step showing on a later top-level document of the tab releases it, and
  that tab asks and only fills, never submitting (ADR 0021 D, amended
  2026-10-12). A finished top-level record whose login form's first step shows
  again is released by the logout detection of ADR 0021 (part D), which then
  asks for an account instead of submitting. Returning to an origin the tab
  already tried therefore never submits again, which keeps a loop such as site →
  identity provider error → site → identity provider from resubmitting
  credentials. The `account-switched` exception of ADR 0016 stays.
- **A tab still runs one attempt at a time.** When a new top-level page of
  another origin arrives while the tab's top-level attempt has not ended, that
  attempt ends first (`NAVIGATED`) and keeps its record; then the new top-level
  page is handled like one in a fresh tab. Frames of that page are too (amended
  2026-10-12). A record belongs to the site of the tab's page when its login
  started: the record's own origin for a top-level login, and the page around it
  (stored as `pageOrigin`) for a frame's login. An ended record of another site
  than the tab's page never holds the page or its frames, also after a worker
  restart. A top-level one that has not ended ends `NAVIGATED` first, also when
  a frame announces before its page; a frame's one ends when the new page
  arrives, as below. Before, a frame of a later page got `tab-busy` while the
  tab held any earlier record, so a site whose login form is in a frame never
  logged in in a tab used for another site's login, and after a restart the next
  site's page did not either. A document of the left site's own origin, such as
  a frame of it on the new page, still resumes that origin's ended record and
  never submits there again, unless Pateat stopped that record before any
  submission, which releases it as above. While the tab's latest record belongs
  to the page's site, it still holds the page's other frames with `tab-busy`.
  Frame attempts keep ADR 0017's rule: a whole-tab navigation ends them
  `blocked` with outcome `cancelled`. A frame that itself moves to another
  origin does not end its attempt; it ends with the next whole-tab navigation or
  when the tab closes, as before.
- **Leaving the origin after a possible submission ends the attempt.** A
  top-level attempt that may have submitted (any fill or a click that submitted)
  and sees the tab's page move to another origin ends `blocked` with the new
  outcome `left-origin`. Without a possible submission it ends `interrupted`.
  Neither is `authenticated`, so no account choice is saved, and neither is
  retried. For the logout detection of
  [ADR 0021](0021-account-choice-outside-settings.md) (part D), both count as
  finished, like unknown outcomes.
  - **Before the new page's SSO offer** (amended 2026-11-28,
    [#1847](https://github.com/risu729/pateat/issues/1847); agent's choice, not
    confirmed by the owner). A top page of another origin ends such an attempt
    before any SSO admission or offer reads it, with the same move rules,
    outcome and detail as below. Before, the page's SSO offer
    ([ADR 0085](0085-one-item-for-native-and-sso-login.md)) ran first and found
    the tab's login still running, so a login whose step sent the tab to another
    origin's page, such as a broker page with a provider entry, kept that page
    from offering its entry. A move that completes the attempt, a page of
    another origin that asks for a passkey and holds it, and a page that went
    away before it was read still decide as before; a tab with an SSO flow reads
    its pages through that flow first, a page answering the person's Fill press
    or account pick ends the attempt later as before (no SSO offer runs there),
    and frames and pages of the attempt's own origin are unchanged. On the RP or
    IdP origin of an interrupted SSO flow, the attempt now ends before that page
    is refused as `sso-interrupted`, instead of running until a later page.
  - **Nothing submitted** (amended 2026-10-23). A fill whose failure confirmed
    it changed nothing, waiting to be tried again, is no possible submission. A
    `password` login still at its first step that has submitted nothing and has
    nothing in flight that may have, when a new page of its origin shows or the
    worker restarts, does not settle as unknown when the reconcile budget runs
    out: the page goes on at that step as one that does not show it yet, left to
    the step's own wait and retries. After any fill the person may have
    submitted the values themselves, so such a page still settles as unknown and
    is watched; so does an advance fill waiting to be tried again, which this
    would take past its step, and a login with a stop or on the `passkey` route
    ends as before.
  - **A wait for the site that ran out** (amended 2026-11-03). A login that
    waits for the site's answer to a step (`awaiting-result` or `reconciling`,
    with its result not settled; the `pageMs` clock of
    [ADR 0019](0019-local-diagnostics-and-logs.md) runs then) waits at most 150
    seconds from when that wait began, service time during it not counted. The
    waits the worker keeps in memory decide first: the running login's own
    bounded waits, a page of another origin that asked for a passkey holding it,
    and the check of the tab's new page. When none of them runs any more, as
    after a worker stop, the login ends at the time its wait ran out, without
    resubmitting: a top-level login whose tab shows a page of another origin
    ends as that move would have (`left-origin` after a possible submission,
    else `interrupted`), and so does one whose tab shows no web page Pateat can
    read (amended 2026-11-04, below); any other settles as a page that proved
    nothing would (`unknown-submit`, or `challenge` on the `passkey` route or
    for a login with a stop), and a top-level `password` one is watched from
    then; one that submitted nothing, which would go on at its step, ends
    `cancelled` instead, as no step runs any more. A page of the tab being
    admitted decides first too. Its record keeps the time it last changed, as
    for a watch that ran out. A worker start checks the stored records before
    any page announces, and a `browser.alarms` alarm (`pateat.login-site-wait`)
    at the first such end, or at the end of a stored login's watch, wakes a
    stopped worker to check again; one that memory still decides is looked at
    again 30 seconds later, Chrome's shortest alarm delay. A page of the tab
    that ends such a login only after its wait, or its watch, ran out ends it at
    that time too, so the time between counts for nothing; a move that completes
    it still ends it when the page shows. A bound, not a pause: nothing waits
    for it to pass. While any stored login waits for the site, or one whose wait
    ran out is still decided in memory, the worker calls an extension API every
    20 seconds, as it does during a model call, so Chrome's 30-second idle stop
    does not lose the waits kept in memory (owner's question at 11:16 UTC on
    2026-11-03); an update, a reload, a browser restart or a crash still stops
    it, which the bound covers. A watch alone keeps no worker up: its end is in
    the stored record, which the alarm checks. Amended on 2026-11-04 (agent's
    choice, not confirmed by the owner): an app.notion.com tab went to
    `about:blank` right after its password submit; at the bound the login
    settled as unknown and was watched for 10 minutes, so the site's other tabs
    were refused `origin-busy` for about 11 minutes until the tab closed. Pateat
    may read the URL of every HTTP(S) page and of no other page, so a tab
    without a URL shows `about:blank`, a new tab page or another browser page,
    where the login can neither go on nor show its result: such a top-level
    login ends as a move to another origin (`LEFT` in the attempt machine). It
    is not watched, and its record holds the site for 5 minutes from its last
    change, as any `left-origin` record does. A tab that could not be read at
    all, as one Chrome is replacing, still settles as unknown; a site's own
    `blob:` page counts as its origin.
  - **A move after a passkey answer** (amended 2026-10-12). Such an attempt ends
    `authenticated` instead when all of these hold: after its last effect step
    and at most 30 seconds before the move, Pateat returned an assertion to a
    passkey request of the attempt's page (its tab and origin); the new top page
    is HTTPS and its host is the passkey's RP ID or a subdomain of it, so
    `jallogin.jal.co.jp` may move to `www.jal.co.jp` for RP ID `jal.co.jp`; and
    that page, read when it announces itself, shows no password field, code
    input or CAPTCHA and makes no passkey request of its own, in two readings a
    second apart once it has loaded (at most 5 readings). The readings are the
    page signs of [ADR 0029](0029-local-sign-in-state.md); Pateat fills and
    clicks nothing there. A username-only form is not among those signs, and the
    failure signs next to the sign-in fields cannot apply to a new page. The
    page's announcement waits for the readings. A frame of the new page that
    announces first leaves the move to the top page (it is refused `tab-busy`
    while the attempt still runs), and one that announces during the readings
    waits for them. A new top page that goes away before its quiet readings
    answer, as a redirect through another page does, is not where the move ended
    (2026-10-13): the attempt is kept, as before any new page announced, and the
    tab's next top page is read instead; it must still come within the same 30
    seconds of the step or answer. A page that goes away while it is judged
    still ends the attempt as above. Nor is a new top page of another HTTPS
    origin of the attempt's registrable domain (as for a move after a password
    submission, below) that asks for a passkey after the attempt's last effect
    step, at most 30 seconds after it (2026-10-13, owner's "treat it as
    completed"): the attempt is kept, logged as `passkey-request` with `kept`,
    and that page starts no login of its own; its frames leave the move to the
    tab's top pages. A passkey Pateat answers there, as any page's request (ADR
    0034), counts as above only when the item that signed it is the attempt's
    own and it came after that page's request: the tab's next top page, at most
    30 seconds after the answer, then completes the attempt when its host is the
    passkey's RP ID or under it, the attempt's own origin included, and it reads
    quiet as above. That page announcing again keeps the attempt waiting while
    it shows no password field, code input or CAPTCHA, within 30 seconds of its
    request or of such an answer, unless it reads quiet itself after the answer.
    Once such a page asked, nothing else completes the attempt: an answer before
    its request, with another item or none at all, a page after the answer that
    asks for a passkey again, a later page, and the move rules below for a
    password submission each end it `left-origin` on the tab's next page, as do
    a page of another site and a request more than 30 seconds after the step. A
    login that stops before its item's missing password (ADR 0036) is kept by a
    page of any site that asks so (HTTPS, or HTTP for an HTTP login), its new
    top page read as above for that request, and after such an answer its own
    origin completes it too, whatever the passkey's RP ID (2026-11-04, owner's
    "record it as a success"). A page that asked and stays open ends it
    `left-origin` 61 seconds after it last held the attempt, once no next page
    could complete it, or, when the worker stopped meanwhile, when its wait for
    the site ran out (below). The item is kept in memory with the answer only,
    as the answer is, and so is the waiting: after a worker restart, the tab's
    next page on the attempt's own origin resumes it as the page after its last
    step (ADR 0029), and one on another origin ends it `left-origin` (an agent's
    reading, not confirmed by the owner separately). A page whose request comes
    only after its readings ended is not held. This and every other move that
    does not complete the attempt is logged with why (`login.move`). The
    completion saves an automatic account choice and releases the origin like
    any other `authenticated` attempt; it is the one completion that needs
    neither a completion check, ADR 0029 evidence nor the judge, also on the
    `passkey` route of [ADR 0027](0027-per-account-login-routes.md). The answer
    is kept in memory only, so after a worker restart, or with any condition not
    met, the attempt ends `left-origin` as before. A site that rejects the
    assertion and sends the tab to a quiet page of the same site is counted as
    signed in; other tabs may then log in there again.
  - **A move after a password submission** (amended 2026-10-12, owner's choice
    at 21:18 UTC). A top-level attempt on the `password` route ends
    `authenticated` instead when all of these hold: its last effect step (a fill
    or a click that may have submitted, not one that asks for a passkey) was
    sent to the page at most 30 seconds before the move, and no passkey answer
    after it decides the move as above; the new top page is HTTPS and on the
    attempt's registrable domain (as Bitwarden's Domain match compares it, each
    name under a private suffix such as `github.io` being its own domain), so
    `ssl.pc.moppy.jp` may move to `pc.moppy.jp`; and that page shows no password
    field, code input or CAPTCHA, makes no passkey request at or after that
    step, and shows the account's username in its header or navigation (E2 of
    [ADR 0029](0029-local-sign-in-state.md)), in two readings a second apart
    once it has loaded (at most 5 readings; a loaded page that does not show the
    username yet, as a single-page site may render its header late, is read
    again). The username goes to the new page's content script for that
    comparison only, as for E2 after an effect step; it is read with the
    settings the login started with, so after a settings change the attempt ends
    `left-origin`. The recipe's sign-in fields (S1) and the return target (E3)
    are not read on the other host. Pateat fills and clicks nothing there and
    never reopens the login URL. Frames of the new page wait for or leave the
    move to the top page as above, and the completion saves an automatic account
    choice and releases the origin like any other `authenticated` attempt. The
    step's time is kept in memory only, so after a worker restart, or with any
    condition not met, the attempt ends `left-origin` as before. Generic signs
    only; no site is named in the code
    ([ADR 0033](0033-no-site-specific-features.md)).
  - **The judge for such a move** (owner's choice at 21:18 UTC, implemented in
    its second delivery). When the new page shows none of those signs in its
    last two loaded readings but never the username in two, a signed-in marker
    learned on that origin (below) that shows on it completes the attempt as the
    readings would. Otherwise the page is described and sent once to the sign-in
    judge of ADR 0029, with the account's username and those of the items
    matching the page hidden as for any judged page, and `signed-in`, or the
    service's `judged-signed-in` for a page of that origin and path the judge
    answered `signed-in` before in the revision, completes the attempt once the
    page, read again after the answer, has loaded and still shows none of those
    signs, with no passkey request since the step. Any other answer, including
    one the judge could not decide (`unclear`, `already-judged`), `challenge`,
    `rejected` or a refusal, a page that cannot be described or sent, and a
    recipe revision no longer at hand, ends the attempt `left-origin` as before,
    each logged as a `recipe.judge` entry marked `moved` with the new page's
    origin. The page's announcement, and frames of it, wait for the answer; the
    same document announcing again meanwhile waits for that answer instead of
    sending the page again. The service judges a page of another HTTPS origin of
    the recipe's registrable domain, for the `password` route only, as one of
    the recipe's own (one rule, `loginMoveFits` in the contracts, for the
    extension's check, the service and the markers, so a later widening changes
    it in one place), except that the recipe's paths are not compared with it,
    its markers there are only those learned on that origin, a `challenge` there
    adds no handler, since no login runs on that origin, and a `signed-in`
    verdict whose marker cannot be learned still answers `signed-in`, as a later
    request for the page would. Each judged page is kept per recipe revision,
    origin and path (D1 migration 0015; earlier rows were dropped, as Pateat is
    unreleased), so a second login on the recipe's own origin and on the other
    one are judged apart. A `signed-in` page there learns its marker with that
    origin (`completion[].origin`), which proves a sign-in only on a page of
    that origin a login's tab moved to, never on the recipe's own origin, and
    markers of the recipe's own origin are never read on the other one. The page
    is judged at the path it shows when it is described, which may differ from
    the URL it announced: a signed-in single-page app can change its own URL
    while it loads, as Microsoft's did in the Grok Bot's browser on 2026-10-13
    at 04:33 UTC, where the judgement was dropped as `page-changed`. Pateat
    still fills and clicks nothing on that page and never reopens the login URL.
  - **A move to another site after a second factor** (owner's choices at 01:59
    UTC and 03:13 UTC on 2026-10-13). The same two checks, the username in the
    header or navigation and otherwise one judgement, also complete a move to an
    HTTPS origin of another registrable domain, but only when the attempt's
    second factor came at most 30 seconds before the move. That is a TOTP code
    it submitted: the click on a `totp` handler's or a route's code button, or a
    code fill that the page may submit by itself
    ([ADR 0027](0027-per-account-login-routes.md)). Or it is a passkey Pateat
    answered for the login's page after the attempt's last effect step, once a
    submitting step had followed the attempt's fill of the item's password; a
    passkey answered without a submitted password, as the sign-in itself, is
    still decided by the passkey's own site only, as above. The later of the two
    counts. The passkey request and the readings count from it, and the page
    must show no password field, code input or CAPTCHA, as above. Such a second
    factor also lets a move to another origin of the site count when the last
    effect step was earlier. A move to another site right after the password
    step, or later than 30 seconds after the second factor, still ends
    `left-origin`, as does any answer but `signed-in` or `judged-signed-in`. The
    service judges a page of another site for the `password` route only; a site
    may ask for a passkey without any recipe step, so it cannot tell from the
    recipe whether a second factor came, nor see when, and the extension's
    30-second check is the one that limits it. Its judgement row and any marker
    learned there are keyed by that page's origin, as on another host of the
    site. The page's text goes to the judge although Pateat was not set up for
    that site, with its header and navigation and with the usernames, email
    addresses and numbers hidden as on any judged page; the owner accepted that,
    and that a rare error page that shows the username may complete the attempt,
    because the code page showing at all means the password was accepted, as
    does a passkey request after it. No site is named in the code
    ([ADR 0033](0033-no-site-specific-features.md)).
- **Holding the origin in other tabs** (amended 2026-10-11 and three times on
  2026-10-12). Cookies can be shared across tabs, so another tab's record of the
  origin refuses a new attempt with `origin-busy` until that tab closes or the
  record has not changed for 5 minutes (`changedAt`, written when the login's
  progress changes: a new page of its tab or a page sent to be judged does not
  count, nor does a restarted worker finding it; a record without it does not
  hold), unless it is `authenticated`, ended `interrupted` or `left-origin`
  without any submission (`left-origin` since 2026-11-09, below) or, since
  2026-11-28 (#1847), after only the account identifier of a login that stops
  before its item's missing password
  ([ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-login-that-sent-only-its-identifier-2026-11-28)),
  or ended `blocked` because Pateat itself stopped it with nothing in flight:
  `policy-changed`, `value-mismatch`, `wrong-account`, `account-switched`,
  `retry-limit` (its retries spent on failures that changed nothing on the page;
  owner, 2026-10-12), or `cancelled` before any submission (a frame login whose
  page went away also ends `cancelled`), without a pending mutation intent, a
  click the page may have received, or a result settled as unknown. A withdrawn
  authorization before the page received the prepared fill or click takes back
  that operation's reserved effect, so such a record shows nothing in flight; a
  record a restarted worker finds with an intent pending keeps holding. Once the
  page said it took the step (`SUBMITTED`), neither a withdrawn authorization
  nor a failure that reports no change takes the effect back (2026-11-04, found
  by the walk over every order of events). Such a record does not hold: the
  login form showing in a new tab means the site's session has ended, as when
  the first tab is closed, and a stop by Pateat says nothing about the password.
  This includes a stop on a second-factor handler step after the password was
  accepted. The tab then logs in as a new tab would, with the saved default or
  by asking when several items match. While an automatic account choice is being
  saved, or if one was saved after the tab read its settings, the new login
  waits for the save and is checked again with the new settings, because the
  save bumps the policy revision it would otherwise be stopped by. A record in
  any other state keeps holding, for example one that is running, `retryable`
  (it is tried again from the same step at once, or, after a restart, once a new
  page of its tab shows, until its retries are spent), still reconciling,
  settled as unknown, watched after a `challenge` (`watching`, ADR 0027), ended
  `interrupted` after a submission, stopped by Pateat while a fill or click may
  have reached the page, or ended `credential-rejected`, `challenge`,
  `submission-limit` or `left-origin` after a submission. A watched login,
  settled or `watching`, stops holding once its first step shows in another
  tab's page first seen after the watch began (ADR 0027). A top-level password
  login whose page shows its sign-in form again right after the submission, or
  that ends `credential-rejected`, is released as after a logout once that page
  announces, so other tabs ask instead of being held (ADR 0021 D, 2026-10-13).
  So a password is not submitted again while a first submission may still be in
  flight or was refused, or while the user may be answering a challenge Pateat
  does not handle. Releasing `account-switched` lets another tab start between
  the switch click and the first tab's fresh attempt, which then waits as
  `origin-busy`. A refused tab's tooltip says that another tab's login holds the
  site and that closing that tab, or waiting 5 minutes and reloading, lets it
  log in, and is reset when the tab logs in
  ([Background execution](../architecture.md#background-execution)). A refused
  page does not announce again when the hold ends; reloading it starts the
  login, as does a pick in the toolbar popup while the page waits for an account
  choice ([ADR 0021](0021-account-choice-outside-settings.md)).
- **Generation offers.** ADR 0016's "a page is not offered while its tab holds
  an attempt record" now means a record for the page's own origin.
- The move is noticed only when the new page announces itself, which needs
  HTTPS, a site that is not excluded and site access (ADR 0009). Elsewhere the
  old attempt keeps today's behaviour.

## Alternatives

- **Release a hold once its tab moves to another page of the site.** Not chosen
  (2026-10-12): a second-factor page is such a move while the login is still
  running, so telling it from the page after a login needs the login-completion
  judge, which already releases a record it judges `authenticated`. A tab opened
  before an extension update has no content script, so its moves are not seen at
  all.
- **Release a hold after 10 minutes.** The owner chose 5 minutes instead.
- **Keep every record holding the origin until its tab closes** (the original
  rule). Replaced on 2026-10-11: after a logout that does not show the login
  form again in the same tab (npmjs.com's logout lands on its home page), a
  login form opened in a new tab did nothing, and nothing said why, until the
  first tab was closed.
- **Ask for an account in the new tab instead of logging in.** Not chosen: the
  owner preferred the same behaviour as a new tab after the first tab is closed.
  A page that shows a login form while the site is still signed in, such as an
  add-account page (`accounts.google.com/AddSession`), is therefore logged in to
  with the saved default even while the first tab is open, as it already was
  with no other tab. Telling such pages apart is later work with low priority.
- **Complete any move to the same site after a submission.** Not chosen
  (2026-10-12): a second-factor or error page on another origin of the site is
  such a move. The owner chose the passkey case only, where Pateat's own answer
  and the quiet new page tell it from one; the same for a return URL the sign-in
  page names was not chosen, as sites also return there after a cancel or
  failure. For a password submission the owner later chose the username on the
  new page, with the judge as its fallback (21:18 UTC, above).
- **Treat a move to another site after any submission like one to the same
  site** ("same treatment", 2026-10-13). Not chosen: right after the password
  step, an error page or an identity provider of another site could complete the
  login, while after a TOTP code the password is known to have been accepted.
- **Keep ending a move to another site `left-origin`** ("as it is now", the rule
  before 2026-10-13). Not chosen: on Microsoft the signed-in page is on another
  site, so the login never completed, saved no account choice and held the site
  in other tabs.
- **After a passkey second factor, keep ending a move to another site
  `left-origin` unless it is the passkey's own site** ("as it is now" on the
  03:13 UTC card). Not chosen: on Oracle Cloud the signed-in page after the
  security key is on another site, and the password was accepted before the
  passkey was asked for, as before a TOTP code.
- **After a password submission, keep ending such a move `left-origin`** (the
  rule before 21:18 UTC on 2026-10-12). Not chosen: on モッピー the signed-in
  page is on another host, so the login never completed and held the site in
  other tabs.
- **After a password submission, complete when the new page shows no password
  field, code input or CAPTCHA.** Rejected by the owner (21:18 UTC): a page that
  waits for an approval in an app, or an error page, shows none of them and
  would complete.
- **After a password submission, watch the new page for 10 minutes** ("watch for
  10 minutes" on the owner's card): read the new page for 10 minutes, as a login
  is watched after a `challenge` ([ADR 0027](0027-per-account-login-routes.md)),
  and complete on evidence or the judge. The card noted that it could also
  complete after a second factor on the new page, and that it was the largest
  change. The owner chose "AI judgement" instead.
- **Release the origin hold on `left-origin`.** Rejected after a submission:
  moving to another origin is not proof of success (an identity provider can
  forward to a second factor on another origin, or to an error page). Another
  tab could then submit the same password again, adding second-factor prompts or
  locking the account. Accepted when nothing was submitted (owner, 2026-11-09
  11:08 UTC, "it may be released right away"): on 2026-11-06 at 21:40 UTC in the
  owner's Chrome, a Resend login whose tab was sent to another page while its
  first step filled the email address ended `left-origin` with no submission,
  and a new tab's login was refused `origin-busy` for 5 minutes. Only a
  submission (a click, or a fill whose step submits) counts; a filled username
  or password whose button was never pressed sent nothing to the site. A fill
  the page may submit by itself (a software keyboard's keys before its submit,
  or a TOTP code, ADR 0067 and ADR 0027) still holds when the tab leaves while
  it runs, since a PIN pad may have submitted at its last key. The outcome stays
  `left-origin`. Widened on 2026-11-28 (#1847, an agent's change applying this
  rule, not confirmed by the owner separately): a login that sent nothing but
  its account identifier before its stop (ADR 0036) holds nothing either, though
  its Next was a submission, since no credential went to the site.
- **Start a new attempt for every new page of another origin, even one the tab
  already tried.** Rejected: an identity provider that sends the tab back to the
  site with an error would make both origins submit again in turn.

## Consequences

- A sign-in that briefly shows a page on another origin before returning to the
  same site (a JavaScript or meta-refresh bounce) now ends `left-origin` instead
  of being resumed on its return, so it is not counted `authenticated` and its
  automatic account choice is not saved. HTTP redirects do not load a page and
  are not affected.
- The stored format changes without migration; Pateat is unreleased.
- Each origin a tab visited with an attempt counts towards the 100-record limit
  until the tab closes.

## Amendment 2026-11-08: one move rule for every sign-in method

Accepted by the owner on 2026-11-08: "B: a quiet page is a success" on a
decision card at 02:58 UTC, after the agent's proposal to use one rule for the
password and the passkey ("what is the point of treating the password and the
passkey differently?"), then "likewise, fix everything that is split by sign-in
method for no reason". Evidence: in the owner's Chrome on `8364867e` at 16:27
UTC on 2026-11-07, a Logi ID login on the `passkey` route answered its passkey
for RP ID `id.logi.com`, the tab moved to the signed-in `www.logicool.co.jp` 5
seconds later, and the login ended `left-origin` (`login.move` reason
`no-factor`), as the same move after a password alone would have.

This replaces the RP ID condition of "A move after a passkey answer", the
username and judge of "A move after a password submission" after a submitted
password, the second factor of "A move to another site after a second factor",
and the stop condition of the page of any site that asks for a passkey:

- **The credential step.** A top-level attempt's last credential step is the
  latest of: its last submitting step, other than one that asks for a passkey,
  after its fill of the item's password; a TOTP code it entered (a click on a
  code button, or a code fill the page may submit by itself); and a passkey
  Pateat answered for the attempt's page after its last effect step. A page of
  another origin that holds the attempt for a passkey keeps the rule above: only
  an answer since its request counts, for the attempt's page, or for that page
  and signed with the attempt's own item.
- **The move.** At most 30 seconds after that step, a move to an HTTPS origin of
  any site (or an HTTP one for a login on an HTTP origin, ADR 0050) completes
  the attempt when the new page reads quiet: no password field, code input or
  CAPTCHA, and no passkey request since the step, in two readings a second apart
  once loaded, as above. It does so whatever the route and whatever the
  passkey's RP ID. Neither the username nor the judge is asked, so no page of
  another site is sent to the service for this. A login in a frame whose page is
  replaced (ADR 0086) reads its new page the same way after such a step, once
  its item matches that page's URL.
- **Without a credential step.** A move within 30 seconds of a login's other
  last effect step, as an identifier's Next, or a stop's (ADR 0036), keeps the
  old check on an HTTPS origin of the site: the account's username in the header
  or navigation, a marker learned there, or one judgement, with `optional` (ADR
  0065) as before. A frame login's watch past the 30 seconds keeps the same
  check. Both apply on any route since the third change of this amendment
  (below): the judge is asked on the login's own route, as for a page of its own
  origin, and the service judges a moved page on any route the stored recipe
  has.
- **A page of any site that asks for a passkey** may hold any top-level attempt
  within 30 seconds of its last effect step, not only one with a stop; its page
  is read for that request as a stop's was. A frame of such a page that
  announces before the top page decided is refused `tab-busy` as before, and is
  now asked to announce again once the top page ended the attempt, so a sign-in
  form of the new site in a frame starts its own login (an agent's addition,
  after review).

Accepted risk, as for the return to the attempt's own origin in ADR 0036: a site
that rejects the credential and sends the tab to a quiet page of any site within
30 seconds is recorded as signed in (_since 2026-12-30 not when it first showed
its sign-in form again,
[below](#amendment-2026-12-30-a-move-after-the-sign-in-form-showed-again)_).
Since 2026-12-30 a page that itself speaks
against the sign-in needs a proof
([below](#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in)).
That saves an automatic account choice and
releases the origin early; it never submits anything again. A move to a page
that asks for a code, a password or a CAPTCHA still ends `left-origin`. _Since
2026-12-25 a page of the site that asks for the authenticator app's code right
after the password gets it once
([below](#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site))._

Third change, the same day, under the same request: a move without a credential
step, and a frame login's watch, were only read for a `password` login, and the
service judged a page of another origin only on that route. The route no longer
decides either check; only a step that asks for a passkey itself (the passkey
route's own step or a `passkey` handler's click) is left out, as its answer is
the credential step above. On the passkey route this reaches its watch and the
later steps of a handler. The extension sends the moved page on the login's
route (the `passkey` route only on a recipe with its button, as for a page of
its own origin), and the service accepts it on any route the stored recipe has,
still only over HTTPS on the site or another site.

## Amendment 2026-11-11: explicit one-time login

[ADR 0088](0088-popup-manual-login.md) implements the owner's request for a
popup action that tries a login stopped by automatic conditions.

The explicit **Log in now** action may retry after a safely ended or settled
record. It may pass an inactive hold in another tab without changing that
tab's record. Active operations, challenge watches and account switches still
prevent a concurrent login. Automatic admission and ordinary popup picks keep
the original hold policy. Since 2026-12-26 the tab's own challenge watch gives
way to it
([ADR 0088](0088-popup-manual-login.md#amendment-2026-12-26-a-login-that-waits-for-the-person)).

## Amendment 2026-12-25: a page reloaded during its first fill

**Problem** ([#2400](https://github.com/risu729/pateat/issues/2400)). On
2026-12-25 at 09:12 UTC `platform.claude.com`'s login page was reloaded while
Pateat typed the email address. A fill whose page went away counts as one that
may have submitted, since some pages submit by themselves once a field is
filled. So the login only watched the new page, with the same empty form, and
nothing was typed there for 10 minutes.

**Decision** (an agent's choice; the issue asked for a new start once):

- When a new document of the tab shows every field of the login's first step,
  visible and writable, on that step's path, the login fills the step again
  (`REFILL`) and goes on from there. It stays the same login: the account, the
  route and a wait for a mailed code remain.
- Only while that fill was in flight, only prepares (it presses nothing, also no
  key of a software keyboard) and fills nothing but the item's built-in
  username, and only before anything was submitted.
- A page that only keeps the username, hidden or locked, as a password page
  often does, is read as before.
- Once per login (`refilled` on its record). A page that submits by itself and
  comes back is therefore typed into twice at most; after that the login is
  watched as before.
- A step that fills a password is not filled again. The page may have submitted
  the password and the site refused it, and a refused password must not be sent
  a second time.
- The new document must come after the one the fill ran in. A worker that
  restarted in between and no longer knows this leaves the page as before.
- A login that only fills while its tab asks is left out.

**Known limits.** A form with the username and the password in one step is still
left alone after such a reload. So is a page reloaded after the fill and before
the press of its button, which this does not change.

Tested with unit tests of the attempt and of the runtime on synthetic pages; not
tried on the site.

## Amendment 2026-12-26: a page reloaded before its fill

**Problem** ([#2486](https://github.com/risu729/pateat/issues/2486)). In
Lustret's browser a login first reads the vault, which takes seconds. An agent
saw an empty form and reloaded the page meanwhile. The fill's intent was on
record already, so the login took it for one that the page may have submitted.
It watched the new page and typed nothing there. My Digital Connect fills the
user ID and the password in one step, which the
[amendment above](#amendment-2026-12-25-a-page-reloaded-during-its-first-fill)
leaves out.

**Decision** (an agent's choice): when a new document of the tab replaces the
page before the fill was sent to it, the fill ends as one that changed nothing.
So does a fill for which the browser finds no page any more, as when the values
come while the new page still loads.
The login tries the step again in the new document, also one with a password,
because no value reached a page. It uses one of the login's two retries.

The login watches the new page as before in these cases:

- Both retries are used, as on a page that keeps reloading. A first step with
  only the account's name can still be filled once more, by the amendment of
  2026-12-25.
- The person sent a sign-in form of the site themselves since the login started.
  The site may have refused what they typed, and a second password could lock
  the account. A button outside a form, or one that does not submit, is not
  noticed, so the new page is filled then.
- The login is in a frame. A form that the person sends there is not noticed.
- An earlier step of the login was on the same page. The new page does not have
  what that step did.
- The step fills a one-time code. The person may have typed the code
  themselves meanwhile, and the page may have taken it
  ([ADR 0092](0092-codes-and-links-sent-to-the-person.md)).
- The fill itself moves the page on, without a button.
- The browser's worker restarted in between, so it does not know whether the
  fill was sent.
- The page is reloaded between the fill and the press of its button.

Tested with unit tests of the runtime on synthetic pages; not tried on the site.

## Amendment 2026-12-25: an authenticator app's code on another origin of the site

**Problem** ([#2423](https://github.com/risu729/pateat/issues/2423)). Docker's
login submits the password on `https://login.docker.com` and moves the tab to
`https://app.docker.com/auth/mfa`, which asks for the authenticator app's code:
one text input with the accessible name "Authentication Code", and a "Verify"
button that is disabled while the input is empty. A login's steps and handlers
run on the recipe's own origin only, so no code was typed there, whatever the
recipe had learned.

**Decision** (owner, 2026-12-25 at 14:29 UTC, "Type and send automatically" on a
decision card that asked whether to type and send the code when a login moves to
another address of the same site): Pateat types the code of the login's own item
there and presses the page's button. The card stated these limits: the vault
item's URL matches the new page, only within the same site, at most 30 seconds
after the password was submitted, and once only.

**Accepted risk** (stated on the card): someone who took over a sibling host of
the site, and can send the tab there right after the password, gets one code.

The rest of this amendment is an agent's choice, not confirmed by the owner.

**When a page holds the login for its code** (`movedCodeFits` and `check` in
`apps/extension/src/login/runtime/moved-code.ts`). All of these hold:

- The page is the tab's top document, over HTTPS, on another origin of the
  login's registrable site. It shows a code input and neither a password input
  nor a CAPTCHA.
- The login submitted the item's password at most 30 seconds ago
  (`SITE_MOVE_MS`), counted from the step that sent it: a later submitting step
  does not start the time again. It is a top-level login that is not watched and
  does not only fill, and no SSO flow's IdP login.
- Pateat may act on the new origin: it has site access, is neither paused nor
  excluded, and signs in by itself there.
- The login's own item matches the page's whole URL. Another item is never used.
- The item has an authenticator key and a readable username, which the page's
  shown accounts are compared with.
- The login typed no code, no step of its route fills one, and it chose no code
  sent to the person.

Everything the worker knows is read again before the code is typed and again
before the button is pressed. The page may not change its document or its path
between them.

**The times.** The card's 30 seconds bound the move: the new page must announce
itself within them. Finding the input, which may take a model call, comes after,
so the code itself is typed later than that. A second bound covers the typing:
the page may type the code at most 60 seconds after the password was submitted,
and is refused later, whenever the move came. The longest time from the password
to the typed code is thus 60 seconds. The button is pressed at most 30 seconds
after the typing, so at most 90 seconds after the password.

**Once only.** Before the page may type the code, the worker records on the
stored login that it does (`codeTyped`); a login that cannot be stored types
none. A `totp` handler counts that as the login's code (`attemptUsesCode`), so a
return to the login's own origin types no second one, also after a worker
restart, which forgets the hold.

The other origin may have a recipe of its own that types the code of that page,
in a handler or as its first step. A page that refuses the code and loads again
ends this login, and that recipe would start a new one there with a second code.
So the site is held from just before the code is typed, as after a start at a
code page
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler),
rule 6): for 10 minutes no login starts by itself at a code page of the
registrable site, in any tab of the same normal or incognito session, also after
a worker restart. Once the page says that it took nothing of the code, the hold
is put back as it was: nothing was refused, and the page's own recipe may type
it. The held login itself goes on, and one the person asks for in the popup
starts.

**What the page checks**, in the task that types and again in the one that
presses, as for a login that starts at a code page
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler)):
the input is empty before the typing, the page asks for nothing else, its words
name no other approval, the code's form and headings show no amount
([amended 2026-12-26](#amendment-2026-12-26-an-advert-beside-the-codes-form):
before, the whole page), and it shows no other account. It must
also not say that the code was sent. A page that names no source of its code is
accepted, as after any step of a login.

**The code's input and button.**

- The judge of [ADR 0029](0029-local-sign-in-state.md) is asked once about the
  held page. Its `totp` answer is kept in the recipe's `movedCodes`: origin,
  path, field and button, at most four in a layout. The next login uses it
  without a model call.
- Before it is used, the page is asked whether it shows that input and has that
  button. Where one is gone, as after a change of the site, the judge is asked
  about the page, and its answer takes the place of the page's entry. An entry
  without a button, of a page that sent the code by itself, is out of date once
  the code's form shows a button: the page describes itself to the worker for
  that, and nothing is sent to the service while it shows none. A running
  login may take over such a revision (`extendsRecipe`), as none of its steps
  refers to these entries.
- A login on another start path of its recipe
  ([ADR 0060](0060-recipe-layouts.md)) keeps and uses the entries as one on the
  recipe's own start path does.
- It is no handler. Handlers are found by their path alone, and a path of
  another origin says nothing of the recipe's own.
- The service keeps one only for an HTTPS page of the recipe's site and not of
  its own origin. The extension checks that again before it uses one.
- Such a page is judged under a prompt version of its own (`-moved`). An earlier
  `challenge`, kept while a recipe had no place for the page, then does not keep
  the page from being judged once more.
- The code and the username never go to the service or to the log.

**Typing and sending.** The code is typed, the worker waits until the page
enables the button, and presses it. A page that sends the code by itself gets no
press. The attempt keeps its steps and state as they were after the password, as
its steps belong to its own origin.

**The end.**

- From the moment the page may type it, the code is the login's credential step.
  A next page that reads quiet completes the login, as after any code.
- A page that takes the code without a new document completes it in place: once
  the input is gone and the page reads quiet on another path, or on the same
  path when it also shows the account's username. A form that is only hidden
  while the page checks the code proves nothing.
- A page that goes away once the code is typed, or moves to another path, before
  the button is ready or pressed has most likely sent the code itself: nothing
  more is pressed, and the next page or the new path decides. So does a next
  page that is already being read when the held one is refused.
- The held document announcing itself again changes nothing: its hold goes on,
  with its checks.
- Otherwise the login ends `left-origin`. That is so when a condition fails, the
  page or the next one asks again, or no answer comes in time. The code is never
  typed again in that login.
- The hold ends 60 seconds after the password was submitted, or 30 seconds after
  the code was last typed or sent. It is kept in memory only: after a worker
  restart nothing is typed on another origin.
- While a page holds the login, it and its frames start no login of their own.
  When no code was typed they announce themselves again afterwards, as on any
  page.

**Logs.** `login.moved-code` names each hold, each typing and sending, and the
reason of each end. `refused` and `unanswered` are did-nothing lines and go to
the service ([ADR 0066](0066-problem-lines-sent-to-the-service.md)).

**Known limits.**

- An item whose URL names only the login's host, as
  `https://login.docker.com/`, with a match rule narrower than the domain, does
  not match the new page (`item-mismatch`). The code is then the person's.
- A code page that only appears after the 30 seconds, or after a stop on another
  page that took them up, is the person's.
- A page of another site is never typed into.
- A page that the judge needs over the rest of the 60 seconds for gets no code
  in that login; the next one uses what the judge named.
- A button that shows only once the code is in, or outside the code's form, does
  not make an entry without a button out of date: the code is typed and its
  press is the person's.
- A page has one entry. A site that shows two forms at one address by turns has
  the judge asked at each change, within the recipe's daily limit.
- A signed-in page that sets up an authenticator app within the 30 seconds may
  be taken for such a page when the judge names its input. It gets one code of
  the item's current key.
- A page that shows a spinner alone for over a second on another path may read
  as quiet, and the login as signed in.

**Alternatives.** Filling the code and leaving the press to the person; a recipe
of the other origin of its own (its login would have to start in the middle,
with no proof that this tab's password came first); a handler with an origin
(every reader of handlers would have to check it, and one that did not would
type a code on the wrong page).

Tested on synthetic pages with Docker's shape: the contracts, the judge's answer
on the service, the runtime and the page's part in Chromium. Not yet tried on
Docker.

## Amendment 2026-12-26: a login that ends in a tab it opened

An agent's change, not confirmed by the owner.

**Problem** ([#2210](https://github.com/risu729/pateat/issues/2210)). Some sites
open their signed-in screen in another tab and leave the login page as it is.
SBI VC Trade's trader login posts its form to a window named `FX_BOARD_WINDOW`:
the new tab is signed in, but the login in the first tab only sees its own form
and ends `unknown-submit` when its watch runs out ten minutes later. Meanwhile
every other tab of the site, the signed-in one included, is refused
`origin-busy`.

**Decision.** A page in a tab that the login's tab opened completes the login as
`authenticated` when the page itself proves the sign-in. All of these hold
(`apps/extension/src/login/runtime/opened-tab.ts`, `mayEndInOpenedTab` in
`packages/contracts/src/login-attempt/policy.ts`):

- **The link.** The page's tab names the login's tab as its opener
  (`openerTabId`). It is looked up each time a top page announces itself, not
  when a tab is created: a named window that is open already creates none. The
  last opener is kept, since Chrome drops it when a tab moves to another window.
- **The time.** The login's last step had submitted, or answered a passkey, when
  the page's document first announced itself, and its result is not known. A
  document that was open before proves nothing, however often it announces
  itself again, also when the person goes back to it and Chrome shows it from
  its back/forward cache. Each such tab's latest 8 documents are kept in session
  storage (`pateat.login-opened-tabs.v1`), each with the login that had
  submitted when it came, so a worker restart does not forget them. The cache
  holds fewer pages of one tab.
- **No failure.** The login's own page showed no failure (`failureShown`). Such
  a login no longer holds the site
  ([ADR 0029 amendment of 2026-12-25](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)),
  and the person may have signed in with another account since, so a completion
  would free nothing and could name the wrong account. A site that shows an
  alert in the first tab although its other tab opened, as about a blocked
  popup, is left out with it.
- **The place.** The page is the tab's top document, on the login's own origin,
  in the same normal or incognito session. The login runs in its tab's page and
  neither only fills, nor hands off to an identity provider, nor runs inside an
  SSO flow, nor sent only its account identifier.
- **The proof.** The document is loaded, shows no sign of a sign-in going on (S1
  to S5 of [ADR 0029](0029-local-sign-in-state.md)), and shows a signed-in
  marker of the login's recipe (E1) or the account's username in its header or
  navigation (E2). With neither, and no marker on it at all, the judge may be
  asked, and only its `signed-in` counts.

The page is read as a watched login's new page is: up to 3 seconds
(`WATCH_SETTLE_MS`) as the bound, ending at the first proof, then once more
after its `load` event when it still loads. It starts nothing while it is read;
after that, a page that wants to log in is refused `origin-busy` as before while
the login is undecided.

**The judge.** No new way to ask it was added: the page goes through
`askMoveJudge`, with the usernames hidden, and counts toward the 2 pages of the
login's step or watch. A login sends at most one page of an opened tab, over all
of its steps (`pateat.login-opened-judged.v1` in session storage, by login ID
until the login ends), and only while both of those pages are left, so one stays
for its own tab. A paused site, or an account whose username cannot be read,
sends none.

**The first tab** goes on showing its form. The login keeps that document as its
own and is marked `openedTab`. In that document the form is neither the
correction of [ADR 0029](0029-local-sign-in-state.md)'s 30 seconds nor a logout,
and offers no SSO method by itself. Another document in the tab, an account
picked in the popup, **Log in now** or an account switch ends that, as after any
finished login.

Nor is that document, or a frame in it, a page after the login
([ADR 0035](0035-page-kinds-per-site.md)), on whatever path it shows: it is a
step of the login itself, such as a password page on a path of its own, and as a
verification page it would get the password a second time. So it is not sent to
be classified, no verification recipe fills it by itself, no code is waited for
or typed there, no card is filled there, and a page that names the account there
is not learned as a list (`onLeftPage`, which `hasConfirmAuthentication` reads).
Only another document in the tab ends this. The person's own **Fill** press
still fills the page. A passkey request there is not answered as the login's
second factor either.

**What stays.** A page that proves nothing, navigates away or closes changes
nothing: the login goes on being watched. A rejection shown in the opened tab is
such a page. SSO flows and a passkey request answered in another tab
(`openedElsewhere`) are as before.

**Logs.** The completion is `login.attempt` with the reason `opened-tab`, under
the login's tab. A judgement is `recipe.judge` under the opened tab. No field is
new, so the service needs no change first. Since 2027-01-02 a page that was read
and did not complete the login says why in `login.opened-tab`, kept on the
device.

**Alternatives not taken.**

- Any origin of the site. A sibling host may be another service or belong to
  someone else, and the markers and the recipe are the login origin's. Out of
  scope here.
- The opener as proof by itself. A help page opened with Ctrl+click from the
  login page has the same opener.
- A quiet page as proof, as after a move of the login's own tab. That tab went
  there because of the login's step; an opened tab need not have.

**Known limits.**

- A page that shows its proof only after the 3 seconds, without a new document
  or path, is not read again.
- Chrome names no opener for a popup window, as one a page opens with a size, so
  a page there is not linked and the login ends as before.
- Reloading the first tab's login page is a new document. If it shows the form
  although the site is signed in, the login runs once more, within the limit of
  [ADR 0062](0062-log-in-again-after-a-logout.md). If it shows a later step of
  the login, as a password page of its own, it is a page after the login, as
  after any finished one.
- A single-page site whose first tab goes on to a real verification page in the
  same document gets no automatic help there.

Tested on synthetic pages only; not tried on the site.

## Amendment 2027-01-02: a window a background tab opens

An agent's change, not confirmed by the owner.

**Problem** ([#2210](https://github.com/risu729/pateat/issues/2210)). On
2026-12-26 at 11:33:55 UTC in the owner's Chrome (build `2de132f1`), Pateat
answered the passkey of SBI VC Trade's trader login and the trading screen
opened in a new tab. The login stayed `awaiting-result` until its tab closed 70
seconds later, and the service was asked nothing about the new tab. The likely
cause was reproduced in Chromium: when the tab that opens a window is not the
one in front of its browser window, `openerTabId` names the tab in front. So the
trading screen was not linked to the login. Whether the login's tab was behind
another then is not recorded. The log showed no vault or settings change that
could explain it.

**Decision.** When the opener Chrome names has no login that the page may end,
or Chrome names none, the page is linked to the login that fits by time. The tab
was created (`tabs.onCreated`) at most 30 seconds (`SITE_MOVE_MS`) after the
login's last step, or after the passkey answer that Pateat gave for that step. A
tab opened in between, while the person still decides on a passkey, is not
linked. Only one login of the page's origin may fit, in the same normal or
incognito session. Everything else of the
[amendment of 2026-12-26](#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened)
holds as before. The link says only which login the page may end, and the page
itself has to prove the sign-in. A tab the person opens on the site in those
seconds can therefore end the login only when it is signed in, and it shares its
cookies with the login's tab. The times are kept in the worker's memory alone.

**Alternatives not taken.**

- `webNavigation.onCreatedNavigationTarget` names the tab that opened the
  window, also from the background. It needs the `webNavigation` permission,
  which the extension does not have, and a new permission is the owner's choice.
- Linking any page of the origin, however old its tab. A tab that was open
  before may have been signed in all along.

**Known limits.** A named window that was open already creates no tab, so one
that an earlier login did not link stays unlinked. A worker that Chrome stopped
between the login's step and the tab's first page forgets both times. The login
then ends as before. A tab that the person opens on the site in those seconds
also counts as the site's window, so the popup does not hint at a blocked window
([ADR 0029](0029-local-sign-in-state.md)), and its page may take the login's one
judgement.

Tested on synthetic pages, in Chromium too; not tried on the site.

## Amendment 2026-12-26: an advert beside the code's form

Status: an agent's choice after
[#2423](https://github.com/risu729/pateat/issues/2423), not confirmed by the
owner. Implemented; tested on a synthetic page laid out as Docker's.

Evidence (the owner's managed browser, 2026-12-26 at 09:23 UTC, from the
service's problem log): Docker's code page showed a banner above the code's
form, "LIMITED TIME Get $30 of inference/month + $250 in compute. All for
$20/mo." Pateat typed nothing (`login.moved-code`, `refused`, `code-page`),
because an amount anywhere on the page counted as a payment to confirm. Without
the banner the same page passes.

**The rule.** On a page that the login's own password just led to, on another
origin of the site (`codeStart` `moved-totp`), an amount counts only in the
code's own form (its text, or the value of a shown control of it) and in the
texts that say what the code is for: the title, the first-level headings, the
headings of the field's part of the page and the words at the field.
Without a form the field's own part of the page counts, as the description of a
page finds it (`codePart`), and without such a part the whole page
(`codeShowsAmount` in `apps/extension/src/page/amount.ts`). The check before the
fill and the one before the press use the same rule.

**Why only here.** The login typed the password seconds before, so the page is
known to be its next step. Everywhere else the whole page still counts: a login
that starts at a code page, a code page Pateat learns, and a code after the
login. There, nothing but the page says what the code is for.

**What stays.** Words that say the code approves something else, as a payment or
a transfer, still refuse the page (`codeApprovesOther`), and so does another
text input. Judging such a page never looked at amounts, so nothing changed
there.

**Alternatives not taken.**

- Leaving out elements that look like adverts. No mark of one holds across
  sites.
- No amount check at all on such a page. A form that states an amount beside its
  code asks to approve it.

**Known limits.** An amount outside the form without words of a payment no
longer refuses the page when it stands neither in a heading nor at the field, as
in a summary beside the form. An advert inside the code's form still does.

## Amendment 2026-12-30: a move after the sign-in form showed again

An agent's change, not confirmed by the owner.

**Problem** ([#2576](https://github.com/risu729/pateat/issues/2576)). A site
answered a submitted login with its sign-in form again, so the result was
unknown and the login was watched. Within 30 seconds of the submission an agent
opened its next address, a quiet page of an unrelated site, in the same tab. The
rule of 2026-11-08 took that page for the login's result and completed it as
`authenticated`.

**Decision.** Once the site answered the login's last credential step with its
sign-in form again, a quiet page of another registrable domain no longer
completes the login (`credentialMoveFits` in
`apps/extension/src/login/runtime/moves.ts`). It ends as the same move does
after the 30 seconds. The answer is a loaded document of the login other than
the one its last step ran in. It shows a sign-in field of the recipe (S1 of
[ADR 0029](0029-local-sign-in-state.md)), alone, with a failure or with a
CAPTCHA. Beside a code input, a passkey request or evidence of a sign-in it is
no answer, as the login goes on there.

A later credential step makes a move fit again: a code Pateat typed, or a
passkey it answered, after that. A page of the login's own registrable domain
completes it as before, and so does every move of a login that had no such
answer.

**A form shown for a moment.** The form counts only as the page's settled
reading, about 3 seconds after the document announced itself and once it loaded.
A site that shows its form on the way to its signed-in page of another domain,
as from `id.logi.com` to `www.logicool.co.jp`, completes as before when it moves
on within that time.

**The step's own document** is left out, also when it shows a failure. A page
that sends its form keeps showing it until the site answers, which can take
longer than those 3 seconds: the owner's Logi ID login moved 5 seconds after its
passkey. Nothing in the page tells such a wait from a refusal without a word. A
new alert there is no safe sign either, as "Signed in, redirecting…" is one too.

**Alternatives not taken.**

- The account's username on the other site's page as proof. A page of an
  unrelated site shows it when the person was signed in there before with the
  same address, which says nothing of this login. Since 2026-11-08 no move to
  another site reads it.
- The judge for such a page. It would send a page of an unrelated site to the
  service, and that page may well look signed in.
- Asking who opened the page. A navigation's cause and its referrer are not
  reliable signs, as in ADR 0029's amendment of the same day.

**Known limits.**

- A login that is refused in place, without a new document, is still completed
  by a move to another site within the 30 seconds.
- So is one whose code was refused with the code page again, as that page shows
  a code input.
- So is a `passkey` login whose next document shows the passkey button again.
  It stops there as a `challenge` at once, and that document is not read again.
- A person who signs in by hand on the form shown again, and is led to another
  domain within the 30 seconds, ends the login without a confirmed result, as
  after the 30 seconds.
- A site that shows its form for longer than the settled reading before it goes
  on to another domain does too. So does one whose signed-in page holds a field
  of the recipe, such as an email box, and shows no evidence of a sign-in.
- A login in a frame is unchanged: its next page must match the item's URL.

The time of the answer is kept in memory only, as the steps' times are; without
those no move completes a login. Tested on synthetic pages only.

## Amendment 2026-12-30: a login that begins while a frame waits

An agent's change, not confirmed by the owner.

**Problem.** A login in Lustret's browser ended `cancelled` after about 20
seconds, before it typed anything, and the log gave no cause. The next try
worked. It happened four times on three sites, two of them known to have a frame
there. A tab runs one login, and a document of another frame is refused as
`tab-busy` while it runs. That was asked only once, before the document's
look-up of its account. With a vault that takes seconds to answer
([ADR 0093](0093-recludat-managed-vault.md)), the page's login could begin
during that look-up. The frame then took the login over as if the tab had moved
to the frame's document, which ends a login. That this caused the four is
inferred from the code and the times. The takeover itself is reproduced in a
test.

**Decision.** The question is asked again right before the document looks for
the tab's login. It counts a login that the tab did not have at first, running
or ended. The later document is refused as `tab-busy`, as it would have been a
moment later. The same holds when the login is in the frame and the page waits.
Nothing waits between this question and the use of the tab's login. A sign-in
through an identity provider ([ADR
0085](0085-one-item-for-native-and-sso-login.md)) keeps the same rule: a frame
that waited starts nothing once the page began one, and the page begins none
once a login runs in a frame.

**Alternative not taken.** One record for each frame instead of each tab and
origin would let two frames log in at once with the same session, which this ADR
rules out.

## Amendment 2026-12-30: a page that speaks against the sign-in

Status: chosen by an agent for
[#2592](https://github.com/risu729/pateat/issues/2592), not confirmed by the
owner; implemented. It narrows the owner's rule of 2026-11-08 that a quiet page
is a success.

**Problem.** On 2026-12-30, in Lustret, Optus blocked a login. The password was
sent on `identity.optus.com.au`, and the tab moved to
`auth.optus.com.au/…/optus-login.fcc`, which said only that further log in
attempts are blocked. The page has no password field, code input or CAPTCHA, so
it read quiet, and the login was recorded as `authenticated`. The agent of the
managed browser was told of no failure.

**Decision.** After a credential step the page a tab moved to still has to read
quiet, on the same terms. Two kinds of quiet page now also need a proof
(`quietAfterCredential` in `move-doubt.ts`):

- **An error page.** The page's own load was answered with a status of 400 to
  599, other than 404 and 410, as
  [ADR 0029](0029-local-sign-in-state.md#amendment-the-status-of-an-http-error-page-2026-12-25)
  reads it. It completes the login only when its header or navigation shows the
  account's username. The judge is not asked. 404 and 410 stay as they were:
  some sites answer so for every page of a single-page app.
- **A page of the login's own site whose path names a sign-in**: its last
  segment has `login`, `signin`, `logon` or `signon` as a word, as
  `optus-login.fcc` and `login.do`, and nothing that names what follows one, as
  `login-success` or `login_callback`. It is read as a page after any other step
  is: the account's username, a marker learned on that origin, or one judgement.
  The path is the one the page shows once it read quiet, so a single-page site
  that has gone on in place by then is not judged.

An error page without the username, and a page the judge read as a refusal, end
the login `left-origin`, logged as `error-page` or `judged-rejected`. The agent
of a managed browser is then told `failed`, with `error-page:403` for the status
or `failure-shown` for the refusal.

An undecided page (`unproven`) may also be a step between the sign-in and the
site, as a callback at `/signin-oidc`. It does not end the login: the tab's next
page is checked instead, within the same 30 seconds of the credential step, as
after a page that is only a robot check. A passkey request that comes during the
judgement holds the login as before.

The login of an identity provider in an SSO flow keeps the old rule. The flow
reads the page it returns to by itself
([ADR 0085](0085-one-item-for-native-and-sso-login.md)).

**What is sent.** The judge now also gets a page of the login's own site whose
path names a sign-in, in the form and with the usernames hidden as for any moved
page. No page of another site is sent, as before.

**Limits.** A refusal on another path, answered with 200, still completes the
login. So does one on another site whose path names a sign-in. A signed-in home
page answered with an error, and without the username, now ends the login
without a confirmed result, and a later page does not change that. A login whose
item has no username is not completed by a page whose path names a sign-in.
After an undecided page without a next one, the page is read again 30 seconds
after the credential step. That ends the login `left-origin`, also when the page
has gone on in place by then, and only from then on can the page start a login
of its own. The status that Optus sent is not known. Tested on synthetic pages
only.

## Amendment 2027-01-01: a page that loads slowly

Status: an agent's choice, not confirmed by the owner; implemented, tested with
synthetic pages only.

**Problem.** A move completes a login on a page that reads quiet twice, a second
apart, once it has loaded. The page was read at most five times, also while it
loaded, so it had about four seconds to finish loading. One that showed at once
but took longer, as for its images or a tracker, ended the login `left-origin`
(`login.move` `not-quiet`), though the person was signed in. No page after it
then counted as one after a login of Pateat: none was confirmed by a passkey, a
birth date or a code ([ADR 0035](0035-page-kinds-per-site.md)).

This was found while looking into Qantas
([#2635](https://github.com/risu729/pateat/issues/2635)): a login there ended
`left-origin` on 2027-01-01 at 09:52 UTC in the owner's Chrome, on
`www.qantas.com`, which greeted the member, after 10.5 seconds of the site's own
time. With this change a login there ended `authenticated` at 11:47 UTC, after
11.8 seconds. What kept "VERIFY" from being pressed was another cause
([ADR 0049](0049-start-at-a-later-step.md#amendment-2027-01-01-a-handler-beside-a-signed-in-marker)).

**Decision.** While a page of the login's own site (the same registrable domain)
loads, its readings no longer count toward the five, until 30 seconds after the
step that the move follows (`SITE_MOVE_MS`, without the time of a robot check,
and never more than 30 seconds after the page announced itself). Each such
reading waits for the page's `load` event for at most a second, so what the page
shows meanwhile is still seen: a password field, a code input, a CAPTCHA or a
passkey request ends the wait as before, and a page that goes away leaves the
login to the next one. For one that has not loaded by then, they count after
all: with five or more the login ends `left-origin`, and a page that came late
gets what is left of the five.

A page of another site has the five readings it had. It completes a login after
a password or a passkey too, but it may also be the next address the person
opens, and a slow one would have longer to be taken for the login's result.

**Consequences.**

- The login waits up to 30 seconds for a page of its site that never finishes
  loading, where it waited about four. So do that page's own admission, and that
  of its frames, which wait for the page's check.
- A page that slowly loads on another site still ends the login `left-origin`.
- So does one that replaced a login's frame more than 30 seconds after the
  login's last step, during its watch: its time to load counts from that step or
  from the watch's start.
