# ADR 0080: The crypto Worker keeps login usernames while a vault is unlocked

Status: accepted by the owner on 2026-10-25 (08:22 UTC, decision card "Should
the crypto Worker keep the popup's usernames while unlocked?", option "keep them
in the crypto Worker"), after the owner asked at 2026-10-24 22:43 UTC whether
the popup's accounts could be found before it opens ("can't this be computed
before the popup opens?") and agreed at 2026-10-25 03:01 UTC to keep the matched
usernames in memory ("yes, let's do that"). The proposal the owner read is
`designs/popup-account-prefetch-proposal-ja.md` in the project files. Amends
[ADR 0021](0021-account-choice-outside-settings.md) (the popup caches no
usernames) and the owner's decision of 2026-10-23 recorded in
[Decrypted items in memory](../bitwarden-differences.md#decrypted-items-in-memory).

Date: 2026-10-25

## Context

The toolbar popup names each matching account by its login username, so
same-named items can be told apart (ADR 0021). `settings.site-accounts` found
the matches, then read each matched item's username through the connection
runtime's field resolution: one `settings.get` before and one after the reads,
two IndexedDB record checks, and one SDK decryption per item. In cloud Chromium
with 300 Vaultwarden items, 9 of them for `https://x.com/`, the decryptions took
about 16 ms and the settings reads and checks around them about 200 ms of the
request's roughly 410 ms. Each `settings.get` builds the whole catalog, and
every `settings.get` waits in the settings store's one queue, so sending the
popup's requests at the same time would not have shortened it.

The crypto Worker already keeps, while the vault is unlocked, the value-free
catalog and every live login item's URI rules, captured when it verifies the
snapshot. On 2026-10-23 the owner chose that every field listing or resolution
decrypts its one item and disposes it, over keeping a copy narrowed to the
allowed fields.

## Decision

1. When the crypto Worker verifies a snapshot, it keeps each live login item's
   `login.username` (type 1, neither deleted nor archived, up to 1,024
   characters) beside that item's URI rules, from the decryption the
   verification already does. It keeps no other field. The usernames go with the
   URI rules: a new verification replaces them, and a lock, a vault timeout, a
   log out, a disabled or removed connection and a closed session drop them with
   the Worker's session.
2. A new Worker operation, `login-usernames`, answers by item ID with the kept
   username or `null`, for at most 2,000 distinct IDs of the open snapshot (more
   matches are asked in several requests). IDs match case-insensitively. The
   crypto host accepts an answer only with exactly the requested IDs, and
   otherwise locks the session as it does for any reply of another shape.
3. `settings.site-accounts` asks for the usernames of the matched items only. It
   asks for an item only when, under the saved settings, the item is eligible,
   its `login.username` is an eligible field, it is not quarantined, and the
   draft does not exclude that field; the bundled demo vaults are never asked.
   The answer is used only when the vault's open snapshot is the one the catalog
   named, and is dropped when the device was paired meanwhile and waits for its
   first settings sync ([ADR 0023](0023-synced-vault-policy.md)).
4. The search reads the settings once, at its start. When a username was listed,
   it reads the settings revision again afterwards; when the revision changed,
   the search runs again, at most three times in all. If the revision still
   changed, or cannot be read, the matches are answered without usernames.
5. Listing usernames is not a use of the vault for the vault timeout of
   [ADR 0075](0075-vault-lock-and-timeout.md): opening the popup does not keep a
   vault unlocked. (Before this change the popup's field reads counted as use.)
6. The usernames stay in the crypto Worker's memory. They are never written to
   `chrome.storage`, IndexedDB or the service, and the service worker keeps them
   only while it answers the request.

## Alternatives

- Reading the matched usernames when a page loads, so they wait for the popup
  (the first proposal): it would read for every page load, use the crypto Worker
  the login needs, count each read as a use for the vault timeout, and miss most
  popups, since the badge count runs once per origin, settings revision and
  snapshot. Rejected in the proposal.
- Keeping the list in `chrome.storage.session`, so a restarted service worker
  still has it: it would write usernames outside the Worker's memory. Not
  proposed.
- Sending the popup's requests together: the settings queue serializes them, so
  it gains only a message round trip. Dropped.

## Consequences

- Measured in cloud Chromium with the 300-item vault above,
  `settings.site-accounts` takes about 220 ms instead of about 410 ms, and the
  popup names the accounts about 570 ms after it opens instead of about 720 ms.
  The popup's own `settings.get` and its other requests every second still take
  the rest.
- While a vault is unlocked, its crypto Worker holds every live login's username
  in memory, not only those of the matched items. The official extension holds
  every decrypted item while unlocked
  ([bitwarden-differences.md](../bitwarden-differences.md#decrypted-items-in-memory)).
- A setting saved between the search's start and its answer is caught by the
  revision check, a snapshot change by the snapshot check in 3, and a pairing by
  the settings-sync check in 3. A quarantine changes only with a settings
  revision or a snapshot.
- The connection runtime's batched field resolution from
  [#1050](https://github.com/risu729/pateat/pull/1050) is no longer used by the
  popup; `resolveField` still runs through it.

## Implementation note 2026-11-12: SSO discovery

The local SSO foundation in
[ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-12-local-method-discovery-and-mapping-validation)
adds no decrypted cache. It reads SSO custom fields for one call. The source's
Worker returns an ephemeral keyed username proof, which the background holds in
memory for that call and passes to each IdP connection's Worker to compare; the
public descriptor drops those proofs. Its metadata reads check the existing
timeout and durable snapshot fences without reporting vault use. Credential
release by a future SSO executor retains the normal use boundary.

## Amendment 2026-11-21: named items on the settings page

On 2026-11-21 at 10:08 UTC the owner showed the Sites list, where each origin
row's select named its saved default only as
`みずほダイレクト in bitwarden - risu`, and asked for the account ID there
("here, they cannot be told apart unless the ID is shown"). Decision 3 reads a
username only for an item the search finds to match `origin/`, so a row whose
search finds no match, or cannot finish, names its item without one. The
official Bitwarden vault list names every login by its username.

`settings.site-accounts` now also takes `named`, the items the settings page
shows for the origin whether or not they match: the saved default's item on its
origin row, and the items that do not match when the add form lists them, in a
search of its own so the matches stay listed. A named item must be used by the
draft, as every match is. Its username is read under the same rules as decision
3 (eligible under the saved settings, the username an eligible field that the
draft does not exclude, not quarantined, never a demo vault) and with the same
revision check as decision 4. The answer keeps the matches in `accounts` and
adds the usernames of the named items that did not match in `named`; when
decision 4 drops the usernames, it drops `named` too. The toolbar popup sends no
`named` items.

## Amendment 2026-12-31: the popup's search goes first

Chosen by an agent, not confirmed by the owner. On 2026-12-31 at 05:44 UTC the
owner's popup on `https://account.apple.com/sign-in` offered no account while
the sign-in frame of `https://idmsa.apple.com` waited for a choice between two.
It read "Listing the accounts that match this page…": the choice shows once the
page's matches are listed
([ADR 0021](0021-account-choice-outside-settings.md), B), and the list had not
come. Without it the popup shows the choice after 45 seconds, and Log in now is
hidden until then too.

`settings.site-accounts` answered one search at a time, in the order asked. The
settings page asks once for each saved default when it loads, whichever section
it opens at, and again for each when an edit or a newly read catalog changes
what is searched. Nothing withdraws a search, not even closing the page, and a
popup opened again joined the end of the line while its first search kept its
place. In a packaged build in headless Chromium, a popup's search behind 150
such searches of a synthetic vault with 1,000 logins was answered after 13.5 to
16.1 seconds, and alone after about 0.15 seconds. The owner's profile holds more
defaults than that. Whether this held the popup that day is not proven.

A search the toolbar popup asks for now runs before every waiting search of the
settings page, and the newest of the popup's before its older ones, since an
older one belongs to a popup that closed or was asked before the settings
changed. The same measurement then gave 0.23 to 0.30 seconds. A search that
already runs is finished first. What a search answers, and what the popup shows,
stay the same.

Each of the popup's searches now writes a `settings.popup-accounts` line to the
local log: its result, how long it waited and how long it ran, with no origin or
account. The line never goes to the service (`LOCAL_ONLY_EVENTS`,
[ADR 0066](0066-problem-lines-sent-to-the-service.md)). It tells a wait behind
other searches from a vault that is slow itself, which this change does not
help.

The alternative, showing the choice with item names until the usernames come,
would undo ADR 0021's choice that an account is named by its username from the
first time it shows. It was not taken.
