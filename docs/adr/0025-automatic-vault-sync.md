# ADR 0025: Automatic Bitwarden vault sync

Status: accepted by the owner on 2026-10-11 (12:10 UTC, option B with a
five-minute alarm). Amends [ADR 0008](0008-durable-provider-sessions.md), which
synced only on an explicit Sync action. The check after a page with a recipe
finds no matching item and the custom-field comparison that keeps unchanged
protected items usable, both listed as later work at acceptance, are implemented
as [After no item matches](#after-no-item-matches) and
[Protected items after a sync](#protected-items-after-a-sync) describe. The
settings page's reason for a save that met a revision conflict, also later work
at acceptance, is implemented as
[Settings saves after a sync](#settings-saves-after-a-sync) describes; the owner
chose on 2026-10-23 that a conflict only background work caused is retried once
by itself, and the other details were chosen by an agent. Recording the evidence
of items found equal in the synced review record of
[ADR 0023](0023-synced-vault-policy.md), also later work, is implemented:
adopting a sync moves a record to the new evidence when its old evidence matched
and both sessions found the custom fields equal. Amended on 2026-10-12 by
[ADR 0034](0034-answer-page-passkey-requests.md): a conditional passkey request
waiting for a login is not a request being handled; the hold covers it only
while it reads the vault and signs. Amended on 2026-10-23 by
[ADR 0075](0075-vault-lock-and-timeout.md): a locked vault is not synced.
Amended on 2026-11-27 by an agent while investigating
[issue 1819](https://github.com/risu729/pateat/issues/1819), not yet decided by
the owner: a briefly skipped check keeps the deferral clock, and why a sync
waits is logged
([amendment](#amendment-2026-11-27-brief-skips-keep-the-deferral-clock-why-a-sync-waits-is-logged)).
Amended on 2026-12-11 by an agent fixing that issue, which the owner asked to
have handled: past the two-minute limit, pages no longer keep a replacement out
([amendment](#amendment-2026-12-11-past-the-limit-a-replacement-keeps-new-pages-out)).
Amended on 2026-12-25 (owner, 09:09 UTC): a login goes on without a saved
default whose item is gone from the vault
([amendment](#amendment-2026-12-25-a-saved-default-whose-item-is-gone)).

Date: 2026-10-11

## Context

Pateat fetched the vault only when a connection was created, after a password
sign-in and from the settings page's **Sync** button. An item added on another
device stayed invisible to logins until someone opened the settings page. The
owner allowed automatic sync on 2026-10-11 (12:02 UTC): it only reads the vault,
so the official extension's frequency, or a higher one within Bitwarden's
limits, is acceptable.

A full sync is not free for a login in progress. `manager.accept()` always
creates a new snapshot ID and adopting the policy bumps the settings revision,
so a login that spans a replacement stops with `POLICY_CHANGED`, and a passkey
assertion fails with `stale-vault-handle` and is handed to the browser.

The official browser extension (read at
[bitwarden/clients `df96418`](https://github.com/bitwarden/clients/tree/df9641824436b65207f393d35b8d07225129797b))
asks `GET {api}/accounts/revision-date` before each non-forced sync and calls
`/sync` only when the value is newer than its last sync. Organization item
changes bump the revision of every user who can see them.

## Decision

### When to check

Each connection with automatic unlock (an active vault record), a sync session
that is `active` or `refresh-required`, and `enabled` in settings is checked at
most once a minute (every ten seconds after a page finds no matching item, see
[below](#after-no-item-matches)), on any of:

- a `login.document.ready` announcement, which every HTTP(S) page and frame
  sends ([ADR 0050](0050-http-pages-for-http-items.md));
- a `passkey.get` request;
- the `pateat.vault-sync` alarm, every five minutes (`chrome.alarms`, re-created
  on each service worker start if missing). The `alarms` permission adds no
  install warning.

Browser startup does not check by itself, since the network is often not up yet;
the first page or alarm does (Chrome fires an alarm missed while the browser was
closed soon after it starts). Checks run one connection at a time, and one check
runs at a time however many pages open together. Nothing is sent while
`navigator.onLine` is `false`.

### What a check does

1. Renew the access token only when it is within 60 seconds of expiry (ADR
   0008).
2. `GET {api}/accounts/revision-date`.
3. Run the full `GET {api}/sync`, `accept()` and policy adoption only when the
   value differs from the one recorded after the last applied sync. "Differs",
   not "is newer", so a server restore or clock change cannot strand the cache.

| Response | Handling |
| --- | --- |
| A non-negative number | Compared as above |
| `null` or HTTP 204 (ASP.NET's empty `long?`) | Full sync |
| A negative number | Recorded as `account-deleted`; no further automatic checks until a manual sync or sign-in succeeds; local data stays |
| HTTP 401 | The session that was used is discarded, as for `/sync`, and the settings page asks to sign in again |
| HTTP 429 | No check for 15 minutes, as for the Pateat service |
| Network failure, timeout, 5xx | Recorded as `failed`; the next trigger after the one-minute limit retries |

Connection setup, password sign-in and the **Sync** button also read the
revision date and record it after a successful sync, so the next automatic check
does not repeat their work. The **Sync** button still always runs the full sync,
like the official `fullSync(true)`, and waits for an automatic check in progress
instead of reporting the connection as busy. A password sign-in cancels an
automatic check and waits for it to stop, and no check starts while either runs.
Forget, removal, disabling and permission removal cancel it and delete its
stored revision.

The record is `pateat.vault-sync-schedule.v1` in `chrome.storage.local`, holding
no secret: per connection the local time of the last check, its outcome, the
local time of the last check that found the revision unchanged, the cause and
HTTP status of a failed check (to log a repeated failure quietly and, with the
time that check was sent, to show it on the settings page; an applied full sync
or a check that does not fail drops it, so the next failure is logged as new;
since 2026-11-11 also the decryption check and the ID of an item that failed
strict decryption, so another item warns again), the server revision of the last
applied sync, the local time a run of deferrals began and, after a 429, the
local time before which no check is sent. The check time is written before the
request, so a restart does not resend it at once; a check time in the future
counts as due. The diagnostics page shows the last check, its outcome and, after
a 429, when the next check may be sent.

The settings page's Bitwarden card shows "Vault synced" with the local time the
vault was last known to match the server (requested by the owner on 2026-10-13):
when the open snapshot was accepted, or when the last check that found the
revision unchanged was sent, whichever is later. That check time is recorded
only once the check has answered, so a check in flight or cut off does not
advance it and a later failed check does not take it back. The diagnostics page
instead gives the open snapshot's age and the last check with its outcome.

When the last check failed, the card also shows "Last automatic sync failed"
with the local time that check was sent and its error code, or, when strict
decryption refused the data, the check that refused it, and asks to press Sync
to try again. The line goes once a later check does not fail or a sync applies,
either of which drops the stored failure (an agent's choice, added on 2026-11-11
after a failed check went unnoticed for two days because only the log showed
it).

### Not interrupting a login

- A page that may start a login (an announcement carrying a start path) waits up
  to five seconds for a check already in progress, then continues with the
  snapshot it has (past the two-minute limit up to five seconds more, as the
  [amendment of 2026-12-11](#amendment-2026-12-11-past-the-limit-a-replacement-keeps-new-pages-out)
  describes).
- While a login attempt is active, a check does not replace the vault. It skips
  `/sync` when it can tell beforehand, or drops the response afterwards, and
  records `deferred`; a deferred check is due again after ten seconds instead of
  a minute. An attempt whose result settled as unknown is active only while one
  of its pages is checked or judged
  ([ADR 0027](0027-per-account-login-routes.md)).
- Before replacing, a check waits up to two seconds for page announcements and
  passkey requests being handled to finish; if they have not, it defers the same
  way (past the two-minute limit it keeps new ones out instead, as the
  [amendment of 2026-12-11](#amendment-2026-12-11-past-the-limit-a-replacement-keeps-new-pages-out)
  describes). Each announcement is handled in the order the frame sent it, so
  one that waited on a check is dropped as stale once a later one from the same
  frame arrives.
- After two minutes of deferrals the replacement applies even though a login is
  still active, because an abandoned attempt also counts as active. Such a login
  stops with `POLICY_CHANGED`, as it would today. Which skips keep the two
  minutes counting, and how a wait is logged, are in the
  [amendment of 2026-11-27](#amendment-2026-11-27-brief-skips-keep-the-deferral-clock-why-a-sync-waits-is-logged).
- The replacement (accept and policy adoption) holds every new page announcement
  and passkey request until it finishes, without a time limit. The hold is taken
  with no await after the last check that nothing is starting (past the
  two-minute limit it is taken while pages are still inside, and becomes the
  replacement's only once they left, as the amendment of 2026-12-11 describes).

### After no item matches

A page with a recipe whose first step is ready may find no matching vault item,
as when the item or its URI was added on another device after the last sync. Two
refusals count, and only for a fresh attempt, not a resumed one or the page
after an account switch: without a saved default, no eligible item's URI rules
match the page (`default-not-set` with live URI matching), and a saved default's
item no longer matches the page (`item-origin-mismatch`). The reported reasons
stay the same. Since 2026-12-25 a third counts: a saved default's item that is
not in the vault here (`item-missing`,
[#2345](https://github.com/risu729/pateat/issues/2345)), which another device
may have added since; an agent's choice. The
[amendment below](#amendment-2026-12-25-a-saved-default-whose-item-is-gone) adds
two more.

- The refusal asks for a check of each connection last checked at least ten
  seconds ago, counted from the same stored check time as every other check. A
  429 back-off, a deleted account, offline and the deferral for a login in
  progress apply unchanged. The request is asked for while the page still holds
  replacements off, and is kept in the worker's memory only; a request made
  during a check runs one more pass after it.
- When an automatic check of any connection applies a new snapshot within ten
  seconds of the refusal, with the replacement begun after it (so not one the
  page may already have seen), the background sends `login.reconnect` only to
  the refused tab, frame and document, and only while that document is still the
  refused one; one that announced again, was replaced or went away gets nothing.
  The document announces again, and its login starts if an item now matches.
  Otherwise, and after a manual **Sync**, nothing more happens until the page
  announces again.
- A worker restart loses the request. Its startup reconnect asks tabs on sites
  with a saved default or an attempt record to announce again; a page refused
  without a saved default asks again the next time it announces.
- Other refusals ask for no check: several matches, rules that could not be
  evaluated, a locked or unavailable vault, an account not connected here, live
  URI matching not available, a page without a recipe or whose first step is not
  ready, a busy tab, the choice after a logout, and the probe build's synthetic
  origin.

### Protected items after a sync

Bitwarden re-encrypts the whole item on every save, so editing only the password
or a URI on another device changes the encrypted custom-field evidence that
[ADR 0023](0023-synced-vault-policy.md) compares, and the item would wait for
review. When a sync replaces a snapshot that is still open, `accept()` therefore
also asks both sessions, after verifying the new one and before writing it, for
a digest of each protected item's decrypted custom fields (name, value, type and
linked source, in order). An item whose two digests are equal is treated as
unchanged: its custom-field exclusions move to the new snapshot without review.
An unknown or undecryptable item, a closed old session or any failed request
counts as different. Only a failure that may have ended the new session (a
timeout, a locked or failed crypto host) fails the sync, before the write, so
the stored old snapshot stays. Later automatic checks and **Sync** then skip the
comparison, counting every item as different, until a sync commits, so a failure
that repeats cannot block every sync.

Each digest is HMAC-SHA-256 under a random 32-byte key that the offscreen
document creates once and adds to every request it forwards to a Worker,
replacing any key the background sent. The background compares the digests and
keeps only the item IDs that matched. No value leaves the crypto host, and a
digest seen in a log, storage or a memory dump without the offscreen document
cannot be tested offline against guesses of a short value such as a PIN. This
does not protect against a compromised background, which could open its own
session with guessed values and compare digests; such a background already holds
the unlock key ([ADR 0006](0006-atomic-local-vault-cache.md)). The comparison
counts only when it was made against the snapshot being replaced, and a digest
request that may have ended the old session also drops it from the manager. A
device without the old snapshot open still relies on review.

### Settings saves after a sync

Adopting a synced snapshot writes the field policy and so a new settings
revision, and the settings page learns of it only when it saves: the page
expects the revision it loaded, and the save fails as a revision conflict. The
page used to say "Settings changed in another window" whatever wrote the
revision. Each settings revision now records its cause in the snapshot's
`changes` list, which keeps the latest 16 revisions and no setting value:

| Cause | Written by |
| --- | --- |
| `settings-save` | A save from a settings page or the toolbar popup |
| `vault-added` | A new connection's policy entry |
| `vault-sync` | A snapshot adopted after a password sign-in or **Sync** |
| `automatic-vault-sync` | A snapshot adopted by an automatic check |
| `field-review` | A custom-field review ([ADR 0023](0023-synced-vault-policy.md)) |
| `service-sync` | Settings merged from the Pateat service |
| `settings-import` | Settings merged from an exported file ([ADR 0040](0040-running-without-the-service.md#export-and-import)) |
| `account-choice` | An account used on a site, from a login or a passkey request, saved for that site ([ADR 0021](0021-account-choice-outside-settings.md)) |
| `detail-link` | A vault field linked to, or unlinked from, a personal detail on a site ([ADR 0061](0061-personal-details-during-a-login.md)) |
| `detail-refused` | Links whose value a site refused, removed so no login fills them again, and the fields of refused values that were sent without a link ([ADR 0061](0061-personal-details-during-a-login.md#refused-values)) |
| `passkey-browser-site` | A site whose passkey requests go to the browser, from the passkey chooser ([ADR 0007](0007-existing-passkey-assertions.md)) |

The store writes the entry itself, so a background mutation cannot drop or
rewrite it. A `revision-conflict` answer lists the distinct causes of the
revisions after the expected one, oldest first, with `unknown` first when some
of them are older than the list keeps or the store is behind the expected
revision.

When every listed cause is a background one, anything but `settings-save` and
`unknown`, the owner did nothing to cause the conflict, so the settings page
retries by itself: it reads the newest revision, applies the draft's unsaved
edits to it in order, and saves once more against that revision. The edits are
the page's own changes, such as an added site or a vault's item selection, so
they replay on top of what the background wrote. Every write still goes through
the store's revision check. A login's saved account choice, a personal detail's
link saved or removed after a login (`detail-link`, and `detail-refused` for a
refused one) and a custom-field review count as background work too: the owner
made them elsewhere, and the replayed edits change only what the page itself
edited. Before replaying, the page checks the newest revision's own causes, so a
save from another page after the conflict also stops the retry. The page shows
the reason only when the retry also conflicts, when another settings page or the
toolbar popup saved, when a cause is unrecorded, or when the newest revision
cannot be read; a vault catalog change during the retry shows the catalog
message instead. It names each cause in its status line, as in "Saved settings
changed before this save: a Bitwarden vault was synced automatically.", keeps
the draft and asks for a reload. The owner rejected two other options: always
asking for a reload, which is noise when the owner did nothing wrong, and
reloading by itself, which discards the draft. The toolbar popup already reloads
after a conflict and is unchanged.

### Differences from the official extension

| Topic | Official extension | Pateat |
| --- | --- | --- |
| Immediate updates | SignalR notifications (`wss://notifications.bitwarden.com/hub`), with per-item fetches | None. Later work (option C): it needs a SignalR client library choice and the notification host in `providerPermissionOrigins()` |
| Periodic check | Five-minute alarm, syncing only when the last sync is over six hours old | Five-minute alarm and page events, each at most once a minute, always asking the revision date |
| Token renewal | Before every `/sync` | Only near the access token's expiry |
| No matching item | No sync | A check at most every ten seconds on sites with a recipe, then a reconnect of the refused document only |
| Startup | A check 500 ms after the worker starts | The first page event or alarm |
| Failed renewal | Retried at the next trigger | The same, since ADR 0008's restore after a failure without rejection |

## Load on Bitwarden

Per connection and hour of browser use: at most 60 revision-date requests (up to
six a minute while a check is deferred for an active login or a request still
being handled, such as an open passkey prompt, or while pages with a recipe find
no matching item) and about one token renewal; `/sync` only when the vault
changed. Bitwarden cloud allows 200 `GET` requests a minute and 10 token
requests a minute per IP
([API](https://github.com/bitwarden/server/blob/5e68c1e65dd5ea476c3a00283b2a2ba575574c1d/src/Api/appsettings.json),
[Identity](https://github.com/bitwarden/server/blob/5e68c1e65dd5ea476c3a00283b2a2ba575574c1d/src/Identity/appsettings.json)),
so even five connections stay far below it. Self-hosted and Vaultwarden limits
depend on the installation.

## Locked vaults

A vault that is locked ([ADR 0075](0075-vault-lock-and-timeout.md), 2026-10-23)
is skipped: verifying what a sync downloads needs its key. The next automatic
sync after an unlock fetches it.

## Later work

- Show items awaiting review on the toolbar icon.

## Alternatives and consequences

Page events alone (option A) were enough for logins, which only happen on pages,
but the owner chose the alarm as well: the vault is more often current before a
page opens, fewer logins wait or defer, and the refresh token's 30-day sliding
lifetime keeps extending on days without page visits. The cost is that the
worker wakes every five minutes while the browser runs, which also runs the
Pateat service's due recipe and settings sync, and Bitwarden sees requests while
the browser is idle, as it does from the official extension.

Notifications over SignalR (option C) would match the official extension's speed
but need a new library and keep the worker awake; they stay later work.

## Amendment 2026-11-27: brief skips keep the deferral clock; why a sync waits is logged

Status: an agent's choice while investigating
[issue 1819](https://github.com/risu729/pateat/issues/1819), not yet decided by
the owner.

On the owner's Chrome on 2026-11-25, an automatic check found a changed vault at
02:10:44 UTC and logged `vault.check` `deferred` because a login was running,
but no sync applied until 05:13:33 UTC, although
[Not interrupting a login](#not-interrupting-a-login) applies the replacement
after two minutes of deferrals. A login meanwhile filled stale data. The same
day showed other gaps of 2 hours and 8 hours between `deferred` and `synced`. A
repeated `deferred` and every `skipped` check were logged at debug, and debug
lines expire after 24 hours, so nothing left showed what held the replacement.

The replacement hold now records why it last answered no: `replacing` (another
replacement is applying), `pages` (page announcements or passkey requests still
held the vault after the two-second wait, or a page started at the last check)
or `login` (a login is active within the two-minute limit), and whether the run
of deferrals was then past the two-minute limit. Each skipped check returns a
fixed reason code instead of a bare `skipped`, such as `busy`, `locked`,
`session-none`, `changed`, `refresh-claimed`, `cancelled` or `timeout-unclosed`;
the schedule still stores the outcome `skipped`.

A check skipped briefly learned nothing about the vault, so it no longer ends a
run of deferrals: the stored start of the run stays, and the two-minute limit
keeps counting from the first deferral. Brief skips are those other work of the
connection causes for a moment: `busy`, `changed`, `refresh-claimed`, `stale`
and `cancelled`. Before, such a skip between two deferrals (such as one while a
manual Sync or another refresh of the connection ran) dropped it, and the next
deferral started the limit again. Every other skip (a locked vault, no usable
session, no stored vault or configuration, a lost permission, the vault timeout)
may last hours, so it still ends the run: a login started after it is not
stopped at once by a replacement whose limit ran out long ago. A failed check
also still ends the run, as before.

Each `deferred` report carries what held it (`blockedBy`), how long the run has
lasted (`deferredMs`) and whether the hold found the run past the limit when it
refused (`overLimit`); every skip carries its `reason`, and `pending` when a run
of deferrals was recorded (a found change still waits). The background remembers
per connection, in memory, the last reported deferral and the last pending
skip's reason. A deferral is changed when it is the first of its run or its
`blockedBy` or `overLimit` differs from the last one; a pending skip is changed
when its `reason` differs from the last one. Both memories outlive deferrals and
skips that alternate, and are forgotten when the run ends; a new worker
remembers nothing, so it reports its first one as changed. A `deferred` line is
info when it is changed, otherwise debug; a `skipped` line is info when it is
pending and changed, otherwise debug. The fields stay on the device; the problem
lines of [ADR 0066](0066-problem-lines-sent-to-the-service.md) leave them out.

The next long deferral names its blocker at info, so the 14-day log shows
whether a page, a replacement or a login held it, and whether it passed the
limit.

A `busy` or `changed` skip can last minutes when it comes from a sign-in on the
settings page that waits for the person, or from disabling the connection; such
a skip still keeps the clock, so the first check after it may apply at once over
a login that runs then. A sign-in that completes syncs and ends the run itself.
A `session-unavailable` or `no-vault` skip caused by one failed storage read
ends the run, as every skip did before; it is logged at info while a change
waits, so it shows in the log.

## Amendment 2026-12-11: past the limit, a replacement keeps new pages out

Status: an agent's fix of
[issue 1819](https://github.com/risu729/pateat/issues/1819), which the owner
asked on 2026-12-11 (05:40 UTC) to have handled; not yet decided by the owner.

### Context

The owner's Chrome logged, with the fields of the amendment above, 45 deferrals
between 2026-11-28 and 2026-12-07, every one `blockedBy: "pages"`, 29 of them
past the limit (`overLimit: true`). Three runs lasted over five minutes: 18
minutes on 2026-11-29, 17 on 2026-11-30 and 2 hours 54 minutes on 2026-12-07
(03:55 to 06:49 UTC), which ended only when the extension was reloaded. The
two-minute limit lifts only the login rule; a page announcement, a passkey
request or a site count holding the vault when the two-second idle wait ran out
deferred the check every time, however long the run had lasted. A stream of
short holds, each starting before the last ended or before the replacement could
take the hold, kept a found change out for hours, and a login meanwhile filled
values from the old snapshot (the issue's report).

### Decision

Once a run of deferrals is past the limit:

1. A page or passkey request holding the vault no longer keeps the check from
   fetching the vault (`/sync`): only another replacement does.
2. When the fetched vault is to replace the open one and a page or passkey
   request still holds it after the idle wait, the check takes the replacement
   hold at once, so no new page announcement, passkey request or site count
   enters, and waits up to five seconds (`VAULT_DRAIN_WAIT_MS`, as long as a
   starting login may already wait for a check) for those inside to leave. Then
   the replacement applies under that hold. When one still holds the vault after
   five seconds, the hold is given back, the pages waiting enter, and the check
   defers as before (`blockedBy: "pages"`, `overLimit: true`).
3. After such a wait in vain, the checks of every connection (the pages hold
   them all) defer for pages as before the limit for one minute
   (`VAULT_DRAIN_RETRY_MS`); then step 2 is tried again. The time of the wait is
   kept in memory only.
4. A deferral for pages logs how many held the vault (`holders`) and how long
   the earliest of them had held it (`heldMs`), on the device only, so the log
   tells one hold that never ends from a stream of short ones.
5. A passkey-only page's lookup of the passkeys its items hold no longer takes a
   hold of its own: only an admission asks for it, and the admission already
   holds the vault. A second hold would wait behind the replacement that waits
   for the admission.

Before the limit nothing changes.

### Consequences

- A found change applies within about two minutes and fifteen seconds while
  pages keep coming, unless a single page or passkey request holds the vault for
  over five seconds at every try.
- Past the limit, a page that announces during the wait waits up to five seconds
  more, on top of its wait for a running check, so a page that may start a login
  can wait about ten seconds and then for the replacement. A passkey request
  spends that wait out of its own ten-second budget. A flow that stops the
  automatic check (a password sign-in, disabling or forgetting a vault) may also
  wait up to five seconds for it.
- Each wait that fails costs one full `/sync` that is dropped, and one
  five-second stall of new pages; step 3 limits both to about once a minute
  while one hold stays, such as a passkey chooser left open (up to two minutes).
- A page or request that never leaves the vault still keeps every change out.
  The first such deferral of a run is logged at info with its `heldMs`; the
  later ones, with a growing `heldMs`, only with debug logging on.

## Amendment 2026-12-25: a saved default whose item is gone

Status: decided by the owner on 2026-12-25 at 09:09 UTC, on a card that asked
whether Pateat logs in by itself with the one account left when the saved
account's item is not found in the vault: "log in automatically with the one
that is left". The rest is an agent's choice, reviewed by a second agent.

A site default names one vault item. After that item was deleted, every login of
the site was refused, on every visit, although another account of the site was
in the vault ([#2345](https://github.com/risu729/pateat/issues/2345)).

A saved default whose vault is open on this device and does not hold its item,
or holds it in the trash or archived, now counts as no default. The rules for a
site without one apply ([ADR 0013](0013-service-held-recipes-and-settings.md)):
the only matching account logs in, and among several the popup asks. When none
matches, the refusal stays `item-missing`. The lists of a paused site and of a
tab that asks leave the lost item out, and a choice the popup already offers
stays while the vault is locked.

- The saved default is neither deleted nor replaced by itself. A vault that is
  behind cannot tell a deleted item from one another device just added, so an
  automatic login logs `default-kept` and saves nothing. A pick in the popup
  that is made the default replaces it, as it replaces any other.
- Because the vault may be behind, a page with a recipe that asks among several
  accounts for this reason (`account-ambiguous` with the detail
  `default-item-gone`) asks for a vault check too, as one without a match does.
  With one account left the login does not wait for a check. A device whose
  vault is behind may then log in with the older account: normally until the
  next check, which runs every five minutes, but for as long as its vault cannot
  sync, as offline or once its Bitwarden sign-in expired, while its settings
  still do. A limit on the vault's age was considered and left out, since it
  would refuse every such login on a device whose vault rarely syncs.
- An item the vault holds but this device cannot read
  ([ADR 0006](0006-atomic-local-vault-cache.md)) is not gone, so no login starts
  with another account by itself, and a tab that asks lists the others without
  filling one. The login is refused as `item-unreadable`, and the popup says so.
  The catalog lists these items' IDs (`unreadableItemIds`) for this.
- Nothing changes while the vault cannot tell: it is locked or unavailable, the
  first settings sync has not finished, or the account is not connected here.
- A managed browser ([ADR 0093](0093-recludat-managed-vault.md)) keeps refusing
  such a login: an agent must not end up in another account than the saved one.

## Sources

- [Official revision-date check](https://github.com/bitwarden/clients/blob/df9641824436b65207f393d35b8d07225129797b/libs/common/src/platform/sync/default-sync.service.ts)
- [Official alarm](https://github.com/bitwarden/clients/blob/df9641824436b65207f393d35b8d07225129797b/apps/browser/src/background/main.background.ts)
- [`chrome.alarms`](https://developer.chrome.com/docs/extensions/reference/api/alarms)
