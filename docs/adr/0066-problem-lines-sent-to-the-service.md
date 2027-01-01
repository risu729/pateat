# ADR 0066: Warning, error and did-nothing log lines are sent to the service

Status: accepted by the owner on 2026-10-23. At 12:28 UTC, of the options in the
Japanese proposal (`designs/error-log-upload-proposal-ja.md` in the project
files), the owner chose option A: the extension sends its `warn` and `error`
lines automatically. A setting to turn the sending off waits for the
[pre-release list](../plan.md#phase-3-public-release), as the revisit of
[ADR 0055](0055-login-records-sent-to-the-service.md) does. At 13:00 UTC, on
decision cards, the owner answered the two remaining questions: the `info` lines
that say why Pateat did nothing are sent too (option B), and the service keeps
the lines a year like its other logs (option A). Earlier that day the owner had
asked for work to go ahead on the most likely answer and be judged later
("ignore the phases for now, go ahead on reasonable assumptions, and decide
afterwards"). Which `info` events count as doing nothing, the limits and the
redaction are an agent's choices, not confirmed by the owner. Implemented and
deployed: production `problem_log` holds lines from the owner's devices (read
2026-11-06). Amends [ADR 0019](0019-local-diagnostics-and-logs.md) (logs are not
synced) and [ADR 0055](0055-login-records-sent-to-the-service.md) (what a device
sends). Amended on 2026-11-02: the profile setting described in ADR 0055's
amendment of that day turns the sending off; it is on by default.

Amended on 2026-11-07 for
[issue 1317](https://github.com/risu729/pateat/issues/1317): send only the final
watched failure, as
[the dated amendment](#amendment-send-the-final-watched-result-2026-11-07)
records. Implemented with runtime and diagnostics regression coverage; CI
validates it.

Amended on 2026-11-07 for
[issue 1381](https://github.com/risu729/pateat/issues/1381): a page handler
Pateat did not run is a did-nothing line too, as
[the dated amendment](#amendment-a-page-handler-not-run-2026-11-07) records.

Amended on 2026-11-17: a `detail` handler that filled nothing is a did-nothing
line too, as
[the dated amendment](#amendment-a-personal-detail-left-to-the-person-2026-11-17)
records.

Amended on 2026-11-18: a login that passed over its item's passkey or SSO method
logs a `login.route` warning, as
[the dated amendment](#amendment-a-login-that-passed-over-a-passkey-2026-11-18)
records.

Amended on 2026-12-11: a payment page's card judgement lines stay on the device,
as [the dated amendment](#amendment-card-judgement-lines-stay-local-2026-12-11)
records.

Amended on 2026-12-25 by
[ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site):
a `login.moved-code` line with outcome `refused` or `unanswered`, a code page on
another origin of the login's site that got no code or did not go on after it,
is a did-nothing line and goes to the service, without its path.

Amended on 2026-12-30: a `no-recipe-on-path` line also says why the page was not
sent for a recipe, as
[the dated amendment](#amendment-why-a-page-without-a-recipe-was-not-sent-2026-12-30)
records.

Date: 2026-10-23

## Context

The owner uses Pateat on many sites and wants an agent to find and fix failures
without a report for each
([plan](../plan.md#phase-2-use-it-and-fix-what-comes-up)). The local log
([ADR 0019](0019-local-diagnostics-and-logs.md)) records why each login stopped,
but it stays on the device for 14 days and reaches an agent only when the owner
copies the bug report or downloads the log. The service already receives
value-free records: each recipe revision's first login result
(`login_outcomes`), every ended login's result and times (`login_timings`, ADR
0055), recipe use (ADR 0058), and the generation and judgement requests it
serves (ADR 0012). It does not receive:

- exceptions that stopped a login (`login.exception`) or the worker
  (`error.unhandled`);
- how a login stopped beyond the outcome and cause: the step, route, reason,
  stop and the page's path, and logins with no record at all, such as a repeat
  login whose result settled as unknown;
- Bitwarden failures (`vault.sync`, `vault.check`, `vault.refresh`,
  `vault.state`), service sync and send failures, generation requests that never
  reached the service, and dropped log lines;
- why Pateat did nothing on a page of a site set up in it, which the log records
  at `info`: a refused start (`login.refused`), a refused sign-in entry press
  (`login.entry`), a page generation skipped or abstained from.

The owner approved sending the first-login codes (2026-10-18 06:08 UTC) and
every login's record (08:38 UTC: client to server is fine, server to client is
not), both on condition that no value leaves.

## Decision

- The worker sends to `POST /v1/device/problems`, oldest first and each once,
  the local log's `warn` and `error` entries, and the `info` entries that say
  why Pateat did nothing (`PROBLEM_INFO_LINES` in
  `packages/contracts/src/problems.ts`): every `login.refused`, a `login.entry`
  with outcome `refused`, and a `recipe.generate` with outcome `skipped`,
  `abstained` or `unavailable`. `debug` entries and other `info` entries never
  leave. Passkey reports (`passkey.request`, `passkey.create`) and fill-only
  logins stay local, at any level: the events are `LOCAL_ONLY_EVENTS` in
  `packages/contracts/src/problems.ts`, and every line of a fill-only login that
  may be a `warn` (`login.attempt`, `login.exception`), and its `login.start`,
  carries the local log's `fillOnly` flag (`LOCAL_ONLY_FLAGS`, which since
  2026-11-18 also holds the `ssoChild` flag of the IdP's own login inside an SSO
  flow,
  [ADR 0026](0026-sign-in-through-identity-providers.md#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit),
  and since 2026-12-30 the `registrationFill` flag of a `login.refused` line
  about a registration page's fill,
  [ADR 0018](0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)).
  A fill-only login writes no `recipe.judge` line: it never takes a step with an
  effect, and the attempt contract refuses it a judgement at its stop. Neither
  is in `PROBLEM_EVENT_FIELDS`, so the service refuses them too. The tab's
  asking after the fill (`login.refused` `logged-out`) is not the login's line
  and still leaves.
- What leaves (`problemLine` in `apps/extension/src/diagnostics/log.ts`): the
  event, level and device time, and the fields a log download carries with sites
  shown that the contract lists for the event, which is the log's allowlist less
  the item and connection pseudonyms. A page URL leaves as its path alone,
  without the query's and fragment's parameter names, with each segment that may
  carry a token replaced by `[id]` as in an observation
  ([ADR 0039](0039-redacted-token-path-segments.md)), each segment holding `@`
  (an email address, also percent-encoded up to three times) too, and a last
  segment the log's 512-character cut may have left partial.
- Only a line's own page (`url`) may leave as a path, never another page's, such
  as the tab's previous page (`previousUrl`). It leaves only on an allowlist
  (`pathAllowed`) of event and state, outcome or reason known to come before a
  login's submit, where the path is a recipe's own or one already sent for
  generation: a login's start (`login.start`); a login blocked at a step it
  neither filled nor clicked, before it submitted anything and in the document
  it began in, outside a handler and not settled (`login.attempt` `blocked` with
  `unsubmitted` and `wrong-account`, `account-switched`, `value-mismatch`,
  `fill-rejected` or `account-not-listed`); an exception under the same
  `unsubmitted` flag (`login.exception`), which the runtime sets when the
  attempt's submissions are 0 and it is still in the document this worker began
  it in, so never for a resumed or recovered login or after a passkey answer
  fell back; a sign-in entry press refused by one of the checks before the
  press, on the entry recipe's own path (`login.entry` `refused`; not
  `unconfirmed`, `exception` or `page-changed`); a new login's page where a
  recipe starts but its first step is missing (`login.refused` `not-started`
  with `first-step-missing`); a page sent for generation and not read as signed
  in (`recipe.generate` `abstained`, `unavailable`, `failed`, or `skipped` as
  `sending` or `sent`); and a recipe the chosen item cannot run at a new login's
  first page (`recipe.unfit`, which replaced `recipe.revoke` with
  [ADR 0041](0041-repair-stale-recipes.md)). Everything else sends no path: a
  watched, settled, reconciling or awaited login, one blocked by a challenge, an
  ended watch, a cancel, a move to another origin, a rejected or unknown submit
  or a handler step; every other refusal, as one of a resumed login may come
  from its page after a submit; generation skipped on another page, as after a
  sign-in, while signed in elsewhere or when a username shows; every other
  event; and any event, outcome or reason added to the log later until it is
  listed. The log cannot read the vault, so unlike an observation a plain
  username in the path of a configured site's page before a submit (a sign-in
  page under `/u/<name>/login`) still leaves.
- Origins of sites not set up stay pseudonyms the service cannot reverse.
  Exception messages stay limited to Pateat's own error codes; a value the log
  cut leaves out. Each entry records the build that wrote it, and a request
  carries only one build's lines, so stack positions are read against their own
  bundle (entries of older logs without a build go with the current one). Each
  request carries the log's random ID (`logId`), made once with the diagnostics
  database and kept in its `meta` store; the service adds the device from its
  credential and its own time.
- The contract (`problemReportSchema`) takes at most 100 lines, and checks each
  line's fields against the event's own list (`PROBLEM_EVENT_FIELDS`) by kind:
  codes, error names, counts, flags, builds, recipe IDs, origins (a configured
  site's or an `origin:` pseudonym), script positions and page paths. No string
  but a stack holds whitespace, none `@`, `?` or `#`, only an origin `://`, and
  no path `;` or `=`, so free text, a URL with a query or parameters or an email
  address is refused even if the extension ever let one through. An `info` line
  passes only for an event and outcome of `PROBLEM_INFO_LINES`. The extension's
  test holds the list equal to its log's events. The service checks each line on
  its own (`problemReportEnvelopeSchema`): a line it refuses is left out and the
  others in the report are kept, so a newer extension whose new events or fields
  an older service does not know yet loses only those lines, not the good ones
  beside them, which the device never sends again. Only a report with no line
  that passes is refused whole.
- Sending (`apps/extension/src/service/problems.ts`): 5 seconds after an entry
  that goes is stored, at worker start and after a successful recipe sync. At
  most 50 lines and 32 KiB a request and 4 requests a run; a read that looks at
  2,000 entries without filling a batch goes on within the run. A line identical
  to the last one sent (event, level and fields) less than an hour before it is
  left out, as a stuck vault state each new worker logs again. A cursor in the
  diagnostics database's `meta` store, per service and device, records the last
  key sent or passed over, the failures in a row, when the next run may send and
  the last line sent, so all of it survives a worker restart; pairing starts it
  after the newest entry, so no backlog from before it is sent. A failed request
  keeps the lines and holds off runs for 1 minute, doubling to at most an hour,
  or as long as a 429's `Retry-After` asks (at most an hour). A 404 or 405, as
  from a service not yet deployed with the route, is such a failure. Another
  refusal (4xx) skips the batch; a rejected credential sends nothing. Each
  request logs a `service.problems` line, `debug` when kept and `info`
  otherwise, never `warn`, and never an event that goes, so a failed send is not
  itself a line to send.
- Service: one `problem_log` row per line (migration 0028), keyed by device, log
  ID and `seq`, so a retry changes nothing and is not counted, and a log made
  again on the device, whose `seq` restarts, never collides with the old one's
  rows. At most 2,000 new lines per owner in any 24 hours (429 with
  `Retry-After: 3600` past it, the whole report refused; read before the insert,
  so two reports at once may pass it by one report) beside the existing
  per-owner request limit. A device keeps at most 1,000 `warn` and `error` lines
  over 14 days, and the did-nothing `info` lines are estimated at a few hundred
  a day (each is logged once per reason and page, or once per document), so a
  day's lines fit with room for a backlog after an outage; past the cap the
  device keeps its lines and sends them later. Rows are kept a year, like the
  request log, purged with it, counted and deleted by the Request log page's
  Delete all, and listed (newest 200) on a new `/manage/problems` page. Agent
  sessions read them through the read-only D1 query tool.
- A synced profile setting turns off both this and the login records of ADR 0055
  (added 2026-11-02, on by default; lines logged while it is off are never
  sent). Before Pateat has other users, this decision is revisited with ADR 0055
  ([plan](../plan.md#phase-3-public-release)). Logs still never go from the
  service to a device.

## Consequences

- The service learns, for sites set up in Pateat, when and at which step a login
  stopped and why, why Pateat did nothing on a page of such a site, the redacted
  path of those pages before a submit, Bitwarden and service failures, and
  extension exception names and script positions. With the did-nothing lines
  this comes close to a history of the login-related pages visited on those
  sites, which the owner accepted. It does not learn sites that are not set up,
  values, page text, queries, fragments or email addresses. A plain username can
  still reach it in the path of a configured site's page before a submit, which
  an observation would refuse; the redaction does not catch it because the log
  cannot read the vault.
- An agent can query the failures and the pages where nothing happened, of every
  device, for a year without the owner's report, and join them with
  `login_timings`, `login_outcomes` and the request log by recipe and revision.
- Each run costs at most 4 requests against the owner's request limit; an outage
  costs about one request an hour once backed off.
- No permission is added: the service origin is already allowed.

## Alternatives

- **B: a "Send logs" button on the diagnostics page.** The same lines, sent only
  when the owner presses it. Failures the owner does not notice still go
  unreported, which is the problem this solves.
- **C: none.** The local log and the bug report stay the only source; failures
  older than 14 days or never reported stay unseen.
- **Only `warn` and `error`.** Fewer lines, but the sites where Pateat silently
  did nothing stay unseen; the owner chose to send the did-nothing lines too.
- **Send the whole log, `info` included.** Rejected: more than failures and
  did-nothing reasons, close to a browsing history of every page a login
  touches.
- **Keep the lines 30 days.** Enough to fix a failure, but the owner chose a
  year, the same as the other logs.

## Amendment: send the final watched result (2026-11-07)

As recorded in
[ADR 0019](0019-local-diagnostics-and-logs.md#amendment-a-watched-result-has-one-final-problem-line-2026-11-07),
a login's provisional watched result is `info` and stays local. Its successful
final result stays local too; a final blocked result, an expired watch, or a tab
closed while the result is watched is `warn` and is eligible for the existing
problem-line upload. The persistent alarm and startup reconciliation end expired
watches without waiting for another page. An ended record is not warned again on
tab closure. The existing redaction and upload allowlists are unchanged.

## Amendment: a page handler not run (2026-11-07)

On VRChat's code page (2026-11-07 12:48 UTC), the judge learned a `totp` handler
and the running login took the new revision over, but the handler was never
entered and the person typed the code. Only the login's step index showed that
Pateat typed nothing, and no line said why: a handler the page did not show was
passed over silently, and the other reasons (`shown-again`, `missing-fact`,
`code-used`, `no-room`) stayed in the local log. Now:

- A handler on the page's path that the login has not run yet, whose elements do
  not show as it needs, is logged as `login.handler` with outcome `not-shown`
  and `why`: `moved` when the page left the path before it was read, else the
  check that decided each of its own targets in order (a `totp` handler's code
  field, then its button; a `detail` handler's inputs, then its button), joined
  with dots, as `ok.missing`, then `sign-in-shown` when a route field still
  showed beside it. Codes only. Only the latest reading's reason is kept, for
  the first such handler in entry order, and it is logged once the login leaves
  the page to the person without that handler entered: it settles as unknown,
  starts a watch, or blocks on a challenge or an unknown result. A rejected
  password, a cancel or a policy change drops it. So a code page read while it
  still renders logs nothing when its handler is entered after all. A page read
  during a watch is already the person's, so its reason is logged at once, and
  an `entered` line follows if a later reading enters the handler. The line is
  logged only while the tab still shows that document and path, so its URL names
  that page (for `moved`, the page it moved to), and each is logged once.
- `login.handler` lines with outcome `not-shown`, `shown-again`, `missing-fact`,
  `code-used` or `no-room` are did-nothing lines (`PROBLEM_INFO_LINES`) and go
  to the service. `entered` and the `detail-*` outcomes stay local, as before
  (the amendment of 2026-11-17 sends those of a `detail` handler that filled
  nothing).

## Amendment: a personal detail left to the person (2026-11-17)

On My Digital Connect (2026-11-17 13:04 UTC), the owner's logins stopped on the
phone number lightbox and the popup never offered a fill there, while the same
page and recipe in a test browser entered the `detail` handler and offered one.
The service could not tell which: a `detail` handler left to the person ends the
login `challenge` exactly as a page whose handler was never entered, and its
`detail-*` outcome stayed in the local log. Now a `login.handler` line with
outcome `detail-unlinked`, `detail-reprompt`, `detail-manual`,
`detail-unreadable`, `detail-unavailable` or `detail-unfit`, each a `detail`
handler that filled nothing, is a did-nothing line (`PROBLEM_INFO_LINES`) and
goes to the service. `entered` and the outcomes after a fill (`detail-saved`,
`detail-not-saved`, `detail-forgotten`, `detail-kept`) stay local. The line
carries the same fields as the other `login.handler` lines, codes and counts
only; the upload allowlist is unchanged.

Since 2027-01-01 `detail-not-pressed` goes to the service too: the popup's
**Fill** typed the value and left the page's button to the person, with the
reason in `why`
([ADR 0061 amendment of 2027-01-01](0061-personal-details-during-a-login.md#amendment-2027-01-01-fill-goes-on-with-the-login)).

## Amendment: a login that passed over a passkey (2026-11-18)

The owner asked that a login of an item holding both a password and a passkey
say which it used, and that a password used instead of the passkey be treated as
a potential bug (2026-11-18 01:57 UTC), and chose option A of the proposal at
02:59 UTC, SSO methods included and a route the person changed not counted as an
error
([ADR 0055](0055-login-records-sent-to-the-service.md#amendment-2026-11-18-which-sign-in-method-a-login-used)).
Now:

- A login whose item holds a passkey or SSO method that ranks above everything
  it used, for a reason that may be a bug (`no-passkey-route`,
  `request-missing`, `answer-failed`, `sign-in-rejected`, `sign-in-shown`,
  `passkey-refused`, `later-start` or `unknown`), logs one `warn` line
  `login.route`: the origin, recipe and revision, layout, route, the methods it
  used and its item holds, the reason (`why`) and its outcome. Being `warn`, it
  goes to the service and lists on `/manage/problems`. The person's pick, a
  fill-only login, a sign-in fill and an item none of whose SSO methods is
  automatic log nothing.
- A login that did not sign in logs it when it ends. One that signed in logs it
  once a passkey can no longer come as its second factor
  (`RESULT_CORRECTION_MS`, 30 seconds, the window
  [ADR 0029](0029-local-sign-in-state.md) gives such a request); a passkey the
  login's item answers before then leaves it out. The timer bounds a wait for
  that answer and never holds the login ([ADR 0082](0082-waits-on-signals.md));
  the worker stays up for it as for a model call, so a stopped worker does not
  lose the line.
- An end that says nothing of the method logs nothing: a cancel, a change of
  settings, vault or account, a page that left the origin, a wrong or unlisted
  account (`cancelled`, `policy-changed`, `account-switched`, `wrong-account`,
  `account-not-listed`, `left-origin`), and a login on the passkey's own route
  that ended before it answered and never went back to the password
  (`not-answered`), which its own `login.attempt` line covers. A passkey the
  item answers counts for the tab's login after the tab moved to another origin
  too, as it can then ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)).
- The line carries no page path: it is logged after the login submitted, which
  `pathAllowed` never lets leave. Its fields are codes and counts only.
- The local `login.attempt` line where a login ended names the same `used`,
  `held` and `why` codes, so the device's log says which method it used. Added
  on 2026-11-18 after Qantas's login, which signed in with the item's passkey at
  the stop after its passkey button, ended on a line that named neither the
  passkey nor that stop (`stop` was `password`; it is now `passkey-button`). Its
  problem line leaves them out: the service refuses a line with a field its
  contract does not know, and the server can deploy after a build reaches a
  device (each main push deploys it after CI, and a later push can cancel a
  waiting deploy), while the login record and `login.route` already carry them.

Not confirmed by the owner (the agent's choices): the line's name and fields,
the 30 seconds, logging it for a login that sends no record, and the methods on
the local `login.attempt` line.

## Amendment: card judgement lines stay local (2026-12-11)

A payment page's card judgement
([ADR 0035](0035-page-kinds-per-site.md#implementation-of-the-triggers-and-the-kept-judgements))
logs `card.form` lines, a failed call's as `warn`. They are a third
`LOCAL_ONLY_EVENTS` event beside the passkey reports: their origins name the
shops the person pays on, which the owner kept off the service when choosing to
order cards by their last use on the device rather than per site (ADR 0035,
04:55 UTC). The service's own request log already records each judgement the
service made. The service refuses such a line too. The popup's card fill
([ADR 0035](0035-page-kinds-per-site.md#implementation-of-the-popups-fill)) logs
`card.fill` lines, a document that filled nothing as `warn`; they stay local for
the same reason.

Not confirmed by the owner (the agent's choice): keeping these lines local.

## Amendment: why a page without a recipe was not sent (2026-12-30)

**Problem** ([#2546](https://github.com/risu729/pateat/issues/2546)). A page of
`direct.smbc.co.jp` under `/servlet/` showed a sign-in form and was neither
filled nor sent for a recipe. The only line the service got was `login.refused`
`not-started` `no-recipe-on-path`, which says that no recipe starts on the path
but not why none was asked for. The reason was lost: a page that no vault item
matches, one that offered nothing and three other reasons are logged at debug
level, as every page of ordinary browsing has one (ADR 0019), and debug lines
are not sent. A page that is never offered, as when its recipes could not be
read, logged nothing at all.

**Decision**. The owner was asked whether the reason may go to the service's log
too, only on a site with a recipe, as a short code without the names or values
of an item: send it, leave out the reasons about the vault, or do not send it.
The answer was "Send it" (06:10 UTC). The `no-recipe-on-path` line therefore
carries one more code, `unsent`. The codes and where they are read are an
agent's choice, not confirmed by the owner:

- the reason of the document's last skipped `recipe.generate` on its path, with
  its detail after a colon, such as `no-vault-match:no-item`;
- `recipes-unread`, `code-page`, `path-start`, `path-entry`, `path-confirm` or
  `no-offer` when the page is not offered in the first place, which goes before
  an older reason;
- `nothing-offered` when the page may be sent and offered nothing until then.

The line is logged only on an origin with a recipe, for a page that shows a
sign-in input for ten seconds, once per document and path, so ordinary browsing
adds nothing. The code is one the log has already, or one of the fixed ones
above: never a text, URL or item name. It does tell the owner's service that no
vault item matches such a page.

The agent of a managed browser gets the same code after `no-recipe-on-path`
([ADR 0093](0093-recludat-managed-vault.md#amendment-the-agent-learns-how-a-login-ended-2026-12-26)).
Its host, Lustret, holds no list of these codes: `signInReason` in its
`mcp/tools.mjs` takes any text of up to 100 characters that starts with a small
letter and has only small letters, digits, `:`, `.` and `-` (read on
2026-12-30). Pateat checks the same rule and leaves `unsent` out of a reason
that would break it.

Not chosen: raising the skipped lines themselves to info, which would send one
for most pages of ordinary browsing; and putting the code into `detail`, which
the agent's status compares as a whole.

**Known limit.** The service refuses a batch with a field its contract does not
know, so lines sent by a build that reaches a device before the service was
deployed are lost.
