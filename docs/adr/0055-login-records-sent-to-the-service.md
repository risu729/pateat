# ADR 0055: Every login's result and times are sent to the service

Status: accepted by the owner on 2026-10-18 at 08:38 UTC. On a decision card for
section 2.4 of the speed dashboard proposal, which asked whether each login's
times and result should be sent to the service, the owner chose option A, "send
every time". At 08:38:40 UTC the owner added: "by 'logs are not synced' I mean
that I do not want server -> client, but client -> server is fine. Do record it
as something to consider before the release. I am the only user for now, so it
is all right". Implemented (local tests only; not deployed). Amends
[ADR 0019](0019-local-diagnostics-and-logs.md) (logs are not synced) and
[ADR 0012](0012-inference-request-log.md) (what the service keeps beside the
request log). Amended on 2026-10-19 by
[ADR 0058](0058-automatic-recipe-removal.md): a device also tells the service
when a login starts on a recipe revision, recipe ID and revision only (an
agent's choice, not confirmed by the owner). Amended on 2026-10-23 by
[ADR 0066](0066-problem-lines-sent-to-the-service.md): a device also sends its
local log's `warn` and `error` lines and why Pateat did nothing. A setting to
turn off both kinds of sending was on the
[pre-release list](../plan.md#phase-3-public-release).

Amended on 2026-11-02: the settings page's "Reports to the service" section has
a checkbox, "Send login records and problem reports to the service", that turns
off both kinds of sending (owner, 2026-11-02 07:51 UTC:
"just add it, and keep the default as it has been"). It is on
by default. It is the profile setting `serviceReports`, synced with the profile
like `loginInPrivateWindows` ([ADR 0024](0024-settings-profiles.md); owner,
09:48 UTC: settings sync by default), such as
`{ "send": false, "since": 1793600000000 }` while off; it is absent until the
setting is first changed, and kept as `{ "send": true, ... }` once it is turned
back on. `since` is when the settings page last changed it, in epoch
milliseconds. While it is off, a login's record is dropped, not kept for later,
no problem line is sent, and each device moves its own position in the log past
every line it holds, so a profile switch or another device's clock does not send
them later. Once it is on again, problem lines written before `since` are passed
over as well, which covers a device that had not seen it off yet. Lines logged
while it was on but not sent yet when it changed, such as during a retry wait,
are passed over too. Settings that cannot be read send nothing. The first login
result of each recipe revision
([ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation))
and the recipe use of [ADR 0058](0058-automatic-recipe-removal.md) are not
covered: the first keeps the evaluation corpus and the second keeps recipes from
being removed.

Revisited on 2026-11-03 for other users: on a decision card asking whether login
records and problem lines should stay on by default once other people use
Pateat, the owner chose "keep it on by default" (03:19 UTC).
Other people run their own Pateat service rather than sharing the owner's, so
what a device sends goes to a service its own user runs, and the checkbox above
turns it off. Logs still never go from the service to a device.

Amended on 2026-11-18 by the owner's choice that each record names the sign-in
method the login used
([amendment](#amendment-2026-11-18-which-sign-in-method-a-login-used)).

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (layouts accepted by
the owner on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests
only): a record always carries `branch`, which names the layout the login ran
(`<key>`, or `<key>:account` / `<key>:other` for a chooser's branch), and the
service marks that layout used.

Extended on 2026-12-28 by [ADR 0095](0095-close-notices-of-own-sign-ins.md): a
device also reports each sign-in as it makes it, its origin only, and
`serviceReports` turns that off too.

Date: 2026-10-18

## Context

The owner asked for speed to be recorded and shown on an owner dashboard (07:28
UTC). The extension measures each login locally: from its first page until it
ended, the time spent waiting for the service, of that for the network, and the
time spent waiting for the person and for the site
([ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-10-18-how-long-requests-and-logins-take)).
That stays on the device. The only login result the service had was the code of
each recipe revision's first login, kept for the evaluation corpus
([ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation)).
Most logins are a revision's second or later and run on the recipe alone, so the
service learned nothing of them, and a dashboard could not show how fast logins
are.

## Decision

- When a login on a service recipe revision ends, signed in or blocked (a
  watched login when its watch ends), the extension's worker sends one record to
  `POST /v1/recipes/:recipeId/logins`: the revision, the chooser branch when
  there is one, the `login.attempt` outcome, a cause from the fixed
  `loginOutcomeCauseSchema` list, the extension build (`PATEAT_BUILD_REVISION`),
  and `totalMs`, `serviceMs`, `networkMs`, `personMs` and `pageMs` in whole
  milliseconds. Every such login sends one, not only a revision's first; the
  first-login result code is sent as before.
- Never sent: a URL, path, origin, page text, reason text, label, value,
  username, the time typing took, or `otherMs` (the service derives the rest
  from the total).
- The service reads the site, the recipe revision's `origin`, from the revision
  it holds when it writes the row; the device does not send it. Each report is
  one row of the owner-scoped `login_timings` table with the service's own time.
  Rows are kept one year like the request log, purged with it, and counted and
  deleted by the web UI's Request log page.
- The record is sent once, in the background after the login ended. Sending
  never waits on, throws into or changes the login. A failed send is not retried
  or stored; the local log keeps the login's `login.attempt` line with its
  times, and the send is logged as a value-free `service.login` line.
- The dashboard's speed section starts with these logins.
- Logs still never go from the service to a device. The decision was revisited
  for other users on 2026-11-03 and kept, on by default (see the status above).

Not confirmed by the owner (the agent's choices):

- Which logins send nothing, consistent with the first-login result code: a
  login without a service recipe revision, a fill-only login, any login of an
  item without a password that stops before it, and `policy-changed`,
  `account-switched` or cause-less `cancelled` ends. A result that settled as
  unknown without a watch has no end and no times, so it sends nothing either. A
  record the contract refuses, such as a time over a day or a build it does not
  accept, is not sent and is logged locally as `failed:invalid-record`.
- The route name `/logins`, the 1 KiB body limit, and the build as a 7 to 40
  digit commit or `development`.
- A report for a recipe the service keeps no document of, as after its
  revocation, is refused (404), since the service cannot name its site. The site
  comes from the reported revision, or the newest kept one when that revision
  was pruned.
- The dashboard times only logins that signed in, as their total less the
  person's time; a login waited on the service when its `serviceMs` is above 0.
- `pageMs`, the time the login waited for the site, is sent apart from the rest,
  so the dashboard tells page loads from Pateat's own time (not asked for by the
  owner) ([timing](../architecture.md#request-and-login-timing)): it runs while
  the login waits for the result of a step that may have changed the page, until
  it read that result in the same page or the next one, and from a sign-in entry
  press until the next page was seen. The rest, `otherMs`, is Pateat's own work
  and waits.
- `networkMs` counts only the time to and from the Pateat service, from the
  service's `Server-Timing` header: a request whose answer did not name the
  service's time adds nothing, so 0 can also mean unknown, as for logins against
  a service deployed before it sent the header. It stays a plain number rather
  than a nullable one: the service sends the header on every device answer
  before any build sends records, so after that only requests that got no answer
  from the service, whose round trip still counts in `serviceMs`, leave it
  short. The dashboard calls it a lower bound.

## Amendment 2026-11-03: where Pateat's own time went

On 2026-11-03 the local log began to say where a login's own time (`otherMs`)
went
([ADR 0019](0019-local-diagnostics-and-logs.md#amendment-2026-11-03-where-a-logins-own-time-went)),
on the device only, so as not to widen this record without the owner. The owner
asked "why only on the device?" (11:11 UTC) and, after the reason and a proposal
to send them, answered "yes, do that" (11:15 UTC). So the record also carries
those parts, and the dashboard shows their medians:

- `beforeShownMs`, `startMs`, `awaitMs`, `saveMs`, `statusMs`, `checkMs`,
  `vaultMs` and `commandMs` (`LOGIN_RECORD_PARTS`), each in milliseconds rounded
  down to 100. All of them, 0 for a part the login had no time in, or none when
  the device kept none: a login that typed on a software keyboard, or one that a
  restarted worker resumed, whose parts before the restart are lost. The
  contract refuses a record with only some of them. Older builds send none, and
  their rows hold null. A service older than this amendment refuses a record
  with the parts, since the record is a strict object; the service deploys from
  `main` before a build that sends them is released.
- The time typing took is still never sent: no part times a fill, the parts are
  rounded down, and a login that typed on a software keyboard sends none, so
  `otherMs` less the parts does not tell it either.
- The dashboard's "Where the rest of the login goes" table gives, for the
  signed-in logins that sent them, the median of each part and of the rest of
  the login less all of them, never below 0. `beforeShownMs` is part of the
  login's time and mostly of `otherMs`; generation may run inside it, so the
  service's time may overlap it.

Not confirmed by the owner (the agent's choices): the parts are flat optional
fields of the record and nullable columns of `login_timings`; the contract takes
only whole steps of 100 ms; the dashboard groups them as its other login parts
are, by whether the login waited on the service.

## Amendment 2026-11-18: which sign-in method a login used

The owner asked (2026-11-18 01:57 UTC): "if the login item have both password
and passkey or smth, we need to know which is used in the log (on the server)
and treat them as potential bugs if password is used instead of passkey". The
record named the layout, the outcome and the times, but not whether the login
signed in with the item's passkey or its password, and a login's route alone
does not tell it: a login on the `password` route answers its page's passkey
request with the item too ([ADR 0027](0027-per-account-login-routes.md) rule 4).
On the proposal (`designs/login-method-used-log-proposal-ja.md` in the project
files), the owner chose option A at 02:59 UTC: "A1. A. 2. Yes, and the user
changing the route and the like is not an error. 3. I think SSO may be shown
too? There is no need to exclude it". So the record also carries:

- `route`: the route the login ran, `password`, `passkey` or `sso`
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md)).
- `used`: what it used before it completed, in the automatic order passkey, SSO,
  password and joined with dots (`loginMethodList`): `passkey` when the passkey
  bridge answered its page with the login's own item, `password` when a step
  submitted the item's password, `sso` for an SSO method's login, as
  `passkey.password`, or `none`, as for a login that went on with an emailed
  code alone.
- `held`: what the item holds the same way: its discoverable passkey for the
  page (`discoverablePasskey`), an SSO method when the method chooser offered
  one, and its password.
- `routeWhy`: when the item holds a passkey or SSO method that ranks above
  everything the login used (`missedLoginMethod`), why it did not use it
  (`LOGIN_METHOD_WHYS`): `no-passkey-route`, `request-missing`, `answer-failed`,
  `sign-in-rejected`, `sign-in-shown`, `passkey-refused`, `later-start` or
  `unknown`, each of which may be a bug, or `picked`, `fill-only`,
  `sign-in-fill`, `sso-not-automatic` (since 2026-12-25, the page offers none of
  the item's SSO methods) or `not-answered` (the passkey's own route ended
  before it answered), which are the person's choice or a setting. A
  hand-off (`ssoHandoff`) is the item's automatic SSO sign-in and names no
  missed SSO method
  ([ADR 0085, amended 2026-11-29](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-29-an-rp-return-on-another-site-the-rp-item-matches)).

The same login logs a `login.route` warning for a reason that may be a bug,
which goes to the service as a problem line
([ADR 0066](0066-problem-lines-sent-to-the-service.md#amendment-a-login-that-passed-over-a-passkey-2026-11-18)).

Not confirmed by the owner (the agent's choices):

- The device keeps these from a login's start until it ends, in memory
  (`apps/extension/src/login/runtime/methods.ts`) and, from 2026-11-18, in
  session storage (`session:pateat.login-methods.v1`, at most 64 logins), so a
  login that a restarted worker ends still sends them. A login drops them when
  it ends, its tab closes or its record is released, and a restarted worker
  restores them only for the records it holds that have not ended. On build
  `ce71c5f0` a USI login whose result stayed watched for ten minutes while the
  worker stopped sent a record with all four fields null. A login whose write
  failed still sends none of them, and the parts of a login's own time stay in
  memory only. The contract takes `route`, `used` and `held` together or none,
  and `routeWhy` only with them; the service stores them in nullable
  `login_timings` columns (migration 0042).
- A login that went on after its passkey button to a layout asking for the
  account
  ([ADR 0060 amendment of 2026-11-18](0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account))
  ran all of that layout's steps, so it sends a record, though it stops for the
  passkey as a login of an item without a password does. Its first-login result
  code leaves out an end `challenge` at that stop, which says nothing of the
  plan. Its `route` is `password`, the route it ran, and `used` is `passkey`
  when the passkey answered at the stop.
- `used` counts only what came before the record was sent: a passkey a site asks
  for after the login completed, as Cloudflare's security key after its
  password, is not in the record, though it keeps the warning from being logged.
- The person's pick of a method in the popup is `picked`, whichever method it
  was; the method chooser's own pick, after the site refused the item's passkey,
  is `passkey-refused`. A site whose passkeys go to the browser
  ([ADR 0007](0007-existing-passkey-assertions.md)) and a page where passkeys
  cannot run read no passkey for the item, so the item holds none there.
- An item that holds none of these here, as one with only a passkey that is not
  discoverable, names none of them.
- A login with no record, such as an item without a password stopping before it
  ([ADR 0036](0036-passkey-after-the-identifier.md)), still logs its warning.

## Consequences

- The service now learns when, and on which site, each login with a recipe
  happened, whether it signed in, and how long it took, including how long the
  person took to enter a code. It keeps this for one year unless the owner
  deletes it. The recipe ID is derived from the site's address, so the site was
  never hidden by the ID alone.
- The dashboard shows login speed for every login, the share that waited on the
  service, and how logins ended, not only the first login of each revision.
- Each ended login costs one more request against the owner's request limit.
- No permission is added: the service origin is already allowed.

## Alternatives

- **B: only logins that reached the service** (whose first page was generated or
  that called the judge). The service already sees their site and time, so it
  would learn only the result and times, including the person's. The dashboard
  would show only the slower logins.
- **C: none.** Times stay on the device's diagnostics page, and the dashboard
  shows only the service's own times.
