# Proposed architecture

Status: accepted reference design. Sections with their own status line say what
is implemented; otherwise the capabilities below remain planned unless
[the plan](plan.md) records their implementation and evidence.

## Product boundary

A Chrome MV3 extension logs into the user's configured accounts, including
background tabs operated by another browser agent. Bitwarden is the first vault
adapter, not the product identity. Passwords, custom fields, TOTP, and existing
exportable software passkeys belong in scope. Another vault can be added behind
the same narrow capability boundary when there is a concrete second integration.
For the time being Pateat supports only Bitwarden, and no other vault is planned
(owner decision, 2026-10-11).

The client works without a native helper or desktop daemon. Settings, recipes
and account bindings live on the owner's self-hosted Pateat service and are
edited on its web UI
([ADR 0013](adr/0013-service-held-recipes-and-settings.md)). The extension keeps
a last-known-good cache, so login keeps working while the service is offline,
and a reinstalled extension restores the data by syncing. A mode without the
service is planned for [phase 3](plan.md#phase-3-public-release). Missing
recipes produce an explicit result rather than guessing. Bitwarden sync still
needs its own service. The same Worker provides the initial inference path.
Direct extension-to-AI calls with user-owned keys are a later option, not the
recommended initial setup.

Configure accounts and site permissions once, then automatically fill and submit
login forms. Cover multi-page flows and separate branch/account/password fields,
including a username step before a passkey request. Login completion ends the
initial executor's responsibility. Credential saving/updating, email/SMS OTP,
magic links, session switching and separately authorized post-login operations,
including transactions and approvals, are later product capabilities. They are
not permanent exclusions and must not silently broaden the initial executor.
Unsupported challenges produce specific results rather than indefinite retries.
Prioritize ordinary login paths. Uncommon cases may remain explicitly
unimplemented; report the unsupported capability without misclassifying it as
bad credentials or attempting another method. An unsupported unrelated vault
item must not prevent use of otherwise valid, supported login items.

This targets locally installed Chrome. Running in a hosted browser depends on
that environment allowing installation and storage; it is not an initial
compatibility claim or an alternative cloud-browser implementation.

Logins and fills never read what the person types or chooses on a page in order
to keep it (owner, 2026-10-23). No such value is stored, logged, synced, sent to
the service or the AI, and recipes are never built from the person's own clicks
or input ([ADR 0028](adr/0028-account-chooser-login-pages.md)). Pateat reads a
field's value only to check whether it is empty or holds what Pateat typed, and
keeps neither. A record that the person acted, such as the submission signal
(`login.document.submitted`, ADR 0028), holds no value they entered. Saving a
credential to the vault, as the Bitwarden extension offers, is the separate
later writeback capability below, not part of logins and fills.

One exception (owner, 2026-10-23 22:32 UTC): when several vault items match a
page and none is its default, the value the page itself put into the recipe's
account input before anyone typed, such as the email Money Forward remembers,
picks the item whose username equals it, for that document only and never saved
([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-10-23-the-value-the-page-set-in-the-account-input)).
A content script that runs from the start of the page records such values and
stops at the person's first trusted input of any kind, so it never holds what
the person typed; the values are only compared in the page's content script and
never stored, logged or sent. Where a login starts at a password or an
authenticator app's code alone, the one unmasked email address in that input's
form or the page's headings is compared instead, under the same limits
([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-12-25-the-address-a-password-page-shows),
[amended 2027-01-01](adr/0028-account-chooser-login-pages.md#amendment-2027-01-01-the-address-a-code-page-shows)),
and on a list of accounts the only one it shows
([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-12-25-a-list-of-one-account)).

## Components and trust boundaries

| Component               | Responsibilities                                                                           | May hold secrets?                                               |
| ----------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| MV3 service worker      | Vault sync, crypto-host coordination, account selection, recipe cache and attempts       | Yes, extension-owned contexts only                              |
| Offscreen crypto host   | Own Dedicated Workers for local SDK operations and hard cancellation                     | Yes, private background channel only                            |
| Isolated content script | Extract sanitized form structure, validate document identity, execute fixed DOM operations | Only the specific values being filled, briefly                  |
| MAIN-world bridge       | Mediate WebAuthn requests and return results to the site                                   | No vault keys; assertions necessarily reach the requesting site |
| MAIN-world click relay  | Click or submit what runs a `javascript:` URL, under the page's own policy                 | No; it receives no values                                       |
| Settings page           | Vault connection, re-authentication, unlock and service pairing                            | Deliberate user setup only; no auto-opening during login        |
| Toolbar popup           | Current site's default account and pause (ADR 0062); choosing among matches (ADR 0021); switching accounts (ADR 0063) | Item names and login usernames only; opened only by the user    |
| Passkey chooser window  | Choosing a passkey for one pending request: several match, or the site default counts as unset (ADR 0062, ADR 0063) | Item names and passkey user names only                           |
| Worker API + D1         | Settings, recipes and account bindings, owner web UI, device authorization, inference, request log | Service credentials only; no vault values or keys               |
| AI provider             | Match observed elements and propose declarative steps                                      | No vault values, account bindings, cookies, or assertions       |

Content/page messages are untrusted. Validate payloads with Valibot and bind
requests to the browser-supplied sender, permitted origin, tab, frame, document,
and short-lived operation ID. Page-provided origin strings never authorize a
secret lookup. A document's origin is the sender's browser-reported `origin`,
accepted only when it is the origin of the sender's `url`: a document with an
opaque origin, such as a page served with a CSP `sandbox` header or a sandboxed
frame, is refused for logins, recipe generation and passkeys alike, and the
login content script compares its own effective origin (`self.origin`), not its
URL's, with the operation's before each fill or click. MAIN-world bridging needs
its own request matching and cancellation protocol; TypeScript types and a
message nonce alone are not authorization.

Extension pages and content scripts send their requests to the service worker
through `@webext-core/messaging`, under one key per area (settings, service,
diagnostics, passkey chooser, login, passkey); the request keeps its own `type`.
The worker checks the sender before the area's handler runs. An extension page
is matched by its URL without the fragment: Chrome reports the URL a page was
loaded with, so a settings page reloaded at `options.html#sync` reports `#sync`.
A query is not ignored. The handler still validates the request with Valibot and
checks a content script's tab, frame and document. A handler that fails answers
`undefined`, so no error the library would serialize reaches the sender. The
worker's sends to a tab stay raw `tabs.sendMessage` calls addressed by `frameId`
and `documentId`, which the library's tab send cannot address. The Ports to the
settings page and the offscreen crypto host, the offscreen document's Worker
messages and the `window.postMessage` channel between the passkey scripts also
stay raw.

DOM-filled values can be read by the receiving page and potentially its
debugger. The local-only vault boundary does not promise invisibility to Chrome
use or a compromised destination page.

## Vault adapter

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Distinguish a provider type from a connection and model multiple simultaneous
vault connections from the start. Scope item and field IDs by connection.
Adapters are developer-written and bundled with extension releases; no remotely
loaded executable plugins or speculative second provider implementation.

The installed extension uses the local `@risu729/recludat-provider`
implementation ([ADR 0094](adr/0094-recludat-packages.md)). Provider source
paths below refer to the
[Recludat provider package](https://github.com/risu729/recludat/tree/main/packages/provider)
at the version in `bun.lock`. The crypto Worker loads the browser SDK locally.
Pateat retains its own account cache, site policy and disclosure checks.

The [managed browser backend](#managed-browser-backend) uses a separate
Recludat connection. The following descriptions of the local vault, unlock
key, sync and re-prompt apply to the installed extension.

Bitwarden's master password re-prompt is honoured per site. The adapter carries
a cipher's `reprompt: 1` into the vault catalog as the item's `reprompt`. By
default such an item is used like any other: it is filled and its passkeys sign
without asking. Bitwarden describes re-prompt as "an interface-only guardrail"
and "not an encryption mechanism"
([Master Password Re-prompt](https://bitwarden.com/help/master-password-re-prompt/),
checked 2026-10-14), so the vault data does not enforce it. On a site listed in
the settings' `repromptSites` (the settings page's Sites section, or the popup's
"Ask for the master password" switch), a login with such an item starts only
after its master password is entered in Pateat's chooser window
([ADR 0021](adr/0021-account-choice-outside-settings.md)), and a passkey request
that such an item answers signs only after the same (owner, 2026-10-23 12:46
UTC). There is no per-item or per-field setting, and passkey UP and UV are
unchanged. The window opens only for the active tab of the focused window
outside incognito; elsewhere the login does not start until the popup's "Enter
the master password" opens the window, and a passkey request goes to the
browser. A started login goes on across its pages, and answers the site's
passkey request with its item, without asking again. It also reads personal
details from the vault account's other re-prompt items; another login asks in
the same window before such a read
([ADR 0061](adr/0061-personal-details-during-a-login.md#items-with-bitwardens-re-prompt)).
Five wrong passwords end the request. The crypto Worker checks a typed master
password offline against the open session's account: the SDK unwraps the user
key from the accepted record's encrypted master-password unlock data
(`decrypt_user_key_with_master_password`), and the result must equal the
session's user key. The answer is only `matches: true` or `false`; Pateat's code
keeps nothing derived from the password, though copies in the SDK's native
memory are not wiped (implemented).

Expose authentication, unlock, sync, eligible references, field resolution, OTP
generation and signing capabilities. Reserve create/update capabilities for
later writing. Distinguish unsupported, supported-but-denied and available:
adapter support does not grant permission. Keep cipher formats and protocols
inside the adapter.

Initial Bitwarden connections target official US/EU cloud and ordinary HTTPS
self-hosted instances, plus plain HTTP on `localhost` or `127.0.0.1` (ADR 0059).
Support email/master-password authentication and required verification/MFA
through settings; record tested methods instead of claiming all methods work.
Vaultwarden is supported in its latest release only, and no older one
([ADR 0059](adr/0059-latest-vaultwarden-server.md)). Special endpoint and
certificate configurations are later compatibility work.

The initial transport library fixes service paths for each selected environment.
Reject endpoint credentials, query/fragment components and unsupported custom
service layouts. Do not follow redirects or send browser cookies. Each provider
operation owns its method, path and request shape; no generic authenticated
request function is exposed. Bound response bytes while reading, support
explicit cancellation and report sanitized errors without request bodies or
tokens. Manual connection setup requests the canonical provider HTTPS hosts from
the options page's user gesture. The install-time HTTPS site access of
[ADR 0009](adr/0009-install-time-https-site-access.md) normally already covers
them, so the request prompts only when the user has withheld site access. The
background rechecks actual permission before each provider operation and cancels
affected authentication flows when permission is removed. Chrome's host grant
does not constrain endpoint paths, so the fixed transport still enforces the
configured origin, method and service path. Extension CSP permits HTTPS
connections while keeping script sources packaged locally. See Chrome's
[optional permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions)
and
[network request policy](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests).

Prelogin, password/refresh-token requests and encrypted sync are isolated
library operations. Manual options setup composes them through a dedicated
private Port bound to the options-page sender, its URL compared without the
fragment. Passwords and manual codes never enter the metadata query cache.
Closing that Port cancels its flow and withholds late results. Every setup
failure crosses that Port as an error code only; provider HTTP statuses and
other failure details stay in the background. The exceptions are an account
mismatch, which names the failed consistency check, and `crypto-failed`, which
names the check that refused a received item, that item's ID and its server
revision date, for the diagnostic log. Only value-free connection, group, item
and field metadata returns to the settings catalog; vault field resolution
remains an internal background API. The field metadata holds flags, never
values: `empty` on a built-in username, password or TOTP field without a value,
and `totpSeed` on a Text or Hidden custom field shaped like a TOTP key
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-23-a-totp-code-from-a-custom-field)).
The one exception is the default account picker: for the items that match the
entered origin, and the items the settings page names for it (a saved default's
item, or every listed item when it lists those that do not match), the
background returns each item's login username so same-named items can be told
apart. The crypto Worker keeps each live login's username in memory while the
vault is unlocked and answers from it
([ADR 0080](adr/0080-login-usernames-kept-while-unlocked.md)); it is not
persisted or synced. These searches run one at a time, the popup's before the
settings page's, which asks for every saved default. Password requests accept
explicit manual authenticator/email codes and new-device OTP values. Return
bounded challenge categories and provider IDs, never raw challenge parameters,
server descriptions or URLs. An email code is requested with
`POST {api}/two-factor/send-email-login`, sending the master-password hash the
password grant sent, which the sign-in keeps in memory only (ADR 0059).
Interactive providers need separate integration. Keep successful token and
encrypted-account results local; they do not establish account ownership or
unlock a vault by themselves. Sync sessions persist apart from the vault record
([ADR 0008](adr/0008-durable-provider-sessions.md)). Preserve unknown encrypted
format metadata for later crypto validation; successful HTTP parsing does not
prove decryptability or authorize use of a newly fetched snapshot. The server
can filter sync data according to client version and device capability headers.
Record the protocol profile and validate completeness in the later adapter
before replacing a usable cache; an intact outer envelope alone is not evidence
that every vault item was returned. Treat coverage as the received envelope
only. The
[pinned server restricts partial-cipher support to Web clients](https://github.com/bitwarden/server/blob/9ee4e0ebf502fd1c8bf5c1bbcbc2942c3b66bbcc/src/Core/Vault/Authorization/PartialCipherSupport.cs),
so an honest Chrome device profile can omit restricted items. Missing records
cannot prove deletion. An explicitly unavailable item cannot authorize reuse of
its old cached secret; cache reconciliation still needs its own integration. The
isolated requests advertise the fixed read-protocol baseline
`Bitwarden-Client-Version: 2026.10.1` and truthful Chrome `Device-Type: 2`. This
is a protocol compatibility label, separate from Pateat's product version, and
does not claim support for every official-client capability or item type. The
[official server](https://github.com/bitwarden/server/blob/b0c3a69cbe820b0f23d60eaedc34cf97e2a39243/src/Identity/IdentityServer/RequestValidators/ClientVersionValidator.cs)
([minimum version](https://github.com/bitwarden/server/blob/b0c3a69cbe820b0f23d60eaedc34cf97e2a39243/src/Core/KeyManagement/Constants.cs#L5))
and
[Vaultwarden 1.38.0](https://github.com/dani-garcia/vaultwarden/blob/d9c15a57f626348db121e48341e2a4c6b56b5547/src/api/identity.rs#L613-L670)
require a version header, and refuse a V2 account's password sign-in below that
version. Report version rejection as protocol incompatibility; do not retry with
another version or device identity.

The pure account mapper prepares trusted transport responses for local crypto.
It correlates token subject, sync profile and a known account's canonical
provider binding. Decoding unsigned JWT claims does not verify their signature
or establish ownership; the calling host must preserve the fixed HTTPS response
provenance. An access token whose `exp` has been reached is expired. Like the
official clients' `TokenService`, which reads only `exp`, the mapper never
compares `nbf` (the server's issue second) with the local clock, so a clock
behind the server's still accepts a fresh token; `nbf` and `iat` must only be
non-negative integers. Authentication salt/KDF and vault-unlock salt/KDF remain
independent. Incomplete modern account keys cannot fall back to legacy state.
Previously verified account format and signed security-version floors must
survive subsequent syncs.

The initial mapper admits login, secure-note, card and identity items. Other
types, and items it cannot admit (no organization key, a malformed or partly
sent item), have explicit unavailable results containing only IDs and a reason
([ADR 0006](adr/0006-atomic-local-vault-cache.md#items-the-account-mapper-cannot-admit-2026-11-11)).
Validate uniqueness across both sets. No secrets from unavailable records
may be released. Mapping success is preparation only; native cryptographic
verification and later cache acceptance remain separate gates.

The isolated local-crypto library uses the owner-approved official OSS SDK, with
no SDK HTTP/token provider. It validates supported input shapes, rejects partial
decryption and binds each session to one connection. V2 account state requires
both the signed public key and the signed security state; the SDK verifies both
signatures during initialization before a security-version floor is checked. The
SDK exports no accessor for that version, so the library decodes the security
state's COSE_Sign1 payload the SDK has just verified with `cbor2`
([`security-state.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/security-state.ts)).
The pinned SDK's asynchronous `initialize_user_crypto` never settles its Promise
when an argument fails conversion (malformed COSE, invalid base64, a user ID
that is not a UUID): the error is thrown from a microtask as an uncaught
exception. The library rejects invalid base64 and the shapes its input schema
checks, but no longer checks COSE structure itself, so the library alone does
not guarantee that initialization settles. In the extension, the uncaught
exception reaches the owning Worker's `error` event and the offscreen host
terminates that Worker and answers `crypto-failed`; a call that neither settles
nor errors ends at the host's 30-second `timeout`. The bug is in the SDK,
outside Pateat. Cipher views withhold the decrypted cipher, attachment and
passkey private keys; only the Worker's passkey signing step reads a private
key. Ordinary cipher decryption leaves separately encrypted passkeys out, so an
unreadable passkey makes only passkey use of that item unavailable. Disposal
withholds stale results; native cleanup waits for in-flight operations, while
Worker termination is the hard cancellation boundary. Local
password-authorization hashing uses the SDK's primary KDF followed by native
WebCrypto's protocol-specific single-iteration PBKDF2. Preserve the password
exactly and normalize the authentication salt according to the pinned SDK,
independently of vault-unlock parameters. Provider settings, cache
reconciliation and persistent unlock still need their own integration and
acceptance tests.

The background broker in `apps/extension/src/crypto/host.ts` checks successful
replies through `host-result.ts`, whose pure admission rules bind each result to
its requested operation and account. The broker retains cancellation, session
retirement and the checks before and after its asynchronous checkpoint.

The background host uses a packaged offscreen document with the `WORKERS`
reason to construct Dedicated Workers. A private runtime Port starts in that
document; the background validates its browser-supplied extension identity and
exact URL against the single live offscreen context from `runtime.getContexts`.
Each host uses a fresh URL query to reject connections from a previous host.
Chrome may omit the Port sender's document ID for this non-tab context; the live
context supplies the authoritative opaque document ID, and any sender document
ID that is present must match. Tab, frame and native-application senders are
rejected. Secret operations do not use broadcast messages.
The host exposes fixed authentication, session and field operations only to
trusted background code, with no generic page-facing SDK API.

Every background incarnation replaces any surviving offscreen document before
accepting secret work. Request and session identities include fresh generation
bindings. Disconnect, cancellation and deadlines invalidate pending results and
terminate the affected Workers; a fresh host never replays old operations. A
session's Worker runs one job at a time, so the host delivers a session's jobs
in turn: a job for a busy session waits instead of failing `resource-limit`, as
when a passkey is signed while a login matches the page's URI. Opens and
password derivations likewise wait their turn one at a time, as when a page
restores one connection while a sync opens another's candidate. A job's budget
is 30 seconds, and 60 seconds for an Argon2id derivation (a sign-in's hash, or
an open with the master password), whose largest Bitwarden setting took about 25
seconds in Node (owner's choice 2026-10-23); the offscreen document applies the
same budgets. A job may wait for its turn as long as the longest budget of the
jobs ahead of it, so an open behind an Argon2id derivation waits up to 60
seconds, and it gets a full budget once it is delivered. A job cancelled while
it waits, or whose wait outlasts that limit (`resource-limit`), never reaches
the Worker and leaves the session open. Locking or closing the session fails its
waiting jobs with `crypto-locked`, and the pending limit still refuses extra
jobs with `resource-limit`. The number of connections with an open vault is not
capped (owner's choice 2026-10-23); each connection has room for one sync
candidate besides its live session, and a third open for it fails
`resource-limit`, checked again when a waiting open's turn comes. The offscreen
document backs this up with the same two sessions per connection. Past 5
connections the options page warns that the official extension allows 5 accounts
and that each unlocked vault uses more memory
([differences](bitwarden-differences.md#connections-and-key-derivation)). The
vault manager forgets a live session the host has ended (a timeout,
cancellation, Worker failure or a lost offscreen document), so while the vault
is unlocked the next vault read restores it from the key kept on disk or in the
browser session instead of failing until the service worker restarts; a locked
vault's restore fails `vault-locked`, and a logged-out one's
`auto-unlock-disabled` ([ADR 0075](adr/0075-vault-lock-and-timeout.md)). The
initial caller remains a synthetic compatibility probe. Durable cache, retained
unlock material and production connection setup are separate gates. Opening a
new snapshot does not itself accept it or retire older sessions. The future
cache manager must explicitly retire superseded handles and invalidate affected
policy/recipe references before accepting a replacement snapshot for credential
release.

Design later personal API key, SSO, device approval and Bitwarden passkey login
flows without assuming every user has a master password. Authentication and
decryption are independent states: a connection may be authenticated but locked.
Passkey login must accommodate authentication-only and PRF-enabled decryption.
RP ID, extension-origin and server acceptance need tests. This is distinct from
using a stored passkey to log into a website.

Keep the existing Bitwarden account as source of truth. Implement its protocol
against versioned upstream specifications and synthetic interoperability
vectors; do not depend on automating the official extension's UI. Preserve
URI-match semantics but enforce an explicit destination policy before filling.
Personal items, custom fields, organization keys, KDF variants, and passkey
formats each need an explicit support test; missing support is reported, never
guessed.

The isolated URI matcher evaluates provider candidates only, following the
[pinned provider modes](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/models/view/login-uri.view.ts#L132-L207).
It supports Domain, Host, raw-string Exact and StartsWith, Regex and Never. The
crypto Worker runs Regex patterns in a nested Worker it owns, which receives
only the patterns and the page URL and is terminated after 5 seconds for one
URL; a pattern without a result is `regex-unevaluated`
([ADR 0056](adr/0056-regex-uris-in-a-nested-worker.md)). Domain matching uses
tldts after WHATWG URL parsing, including private suffixes and direct
equivalent-domain groups from the same account. Host includes the parsed port;
Exact and StartsWith preserve the original strings. A backslash in the query or
fragment, as in `https://bank.example/login?next=a\b`, is kept in a page URL and
a stored URI, and they match like any other. Before the query or fragment, a
page URL with one is refused: WHATWG reads `https://bank.example\@evil.test` as
host `bank.example` where other parsers, such as Python's `urlsplit`, read
`evil.test`, and WHATWG rewrites one in the path to `/`, so a tab URL never
holds one there. In a stored URI, a backslash in the host or path matches as the
pinned client matches it: after an `http://` or `https://` scheme, or after the
first `/` of a bare host, WHATWG URL (its Host match) and tldts (its Domain
match) both end the host at the backslash, so `https://bank.example\@evil.test`,
`https://bank.example/a\b` and `bank.example/a\b` match `bank.example`.
Malformed or unsupported individual stored URIs receive unavailable metadata
without blocking unrelated valid candidates. The page URL is matched at any
length up to Chromium's own URL limit of 2,097,152 characters
(`url::kMaxURLChars`), as the official clients match it at any length; a longer
one refuses as `url-too-long` before any vault is asked (the owner chose to
match the official clients here on 2026-10-19). A stored URI over 8192
characters is invalid; the Bitwarden server stores at most 10,000 encrypted
characters for one. Equivalent groups and the effective default mode are
retained with the prepared account snapshot; an unavailable or conflicting
context makes the affected URIs unavailable instead of falling back. A group
entry that is not a hostname, such as a URL, `host:port`, an empty entry or a
name over 253 characters, is ignored and the rest of its group applies, as in
the official clients; malformed group structure still marks the groups
unavailable. Decrypted URI rules stay in the crypto Worker.

Deliberate differences from the official Bitwarden clients, with the official
code that shows each, are listed in
[Differences from Bitwarden](bitwarden-differences.md).

A provider match and its descriptive target origin are not a credential-release
grant. Raw StartsWith can match a different host with the same prefix. Live
integration must enforce site exclusions, account selection, recipe and document
identity, and destination/field policy separately; the form destination policy
uses a match only within the document's site
([ADR 0051](adr/0051-form-destinations-by-item-uri-match.md)). This does not
introduce a first-visit confirmation: eligible provider matches may
automatically enter candidate scope under the agreed settings contract. URI
matching alone neither updates settings nor authorizes a page operation.

Persistent automatic unlock across browser restarts is a requirement while the
vault timeout is **Never**, the default; any other timeout keeps the key in
memory only and locks the vault after that timeout, a browser restart included
([ADR 0075](adr/0075-vault-lock-and-timeout.md)). Store encrypted vault data and
the necessary unlock material locally, not in browser sync. Restrict storage
access to trusted extension contexts, exclude secrets from
logs/backups/telemetry, and define revoke/lock/delete behavior. This
intentionally accepts the local-device risk of retaining a usable decryption
key. An extension-only design cannot claim native OS-keystore protection it does
not use. Initial setup and server-side session/MFA expiry remain distinct from
unlocking a local cache. Authentication failure must not erase a usable cache
silently.

Use native IndexedDB revision transactions for the vault cache, as specified in
[ADR 0006](adr/0006-atomic-local-vault-cache.md). Account verification and
strict decryption of every supported received cipher precede durable acceptance.
Retain only the verified SDK user key alongside encrypted data. Keep provider
tokens, master passwords and page grants out of this record. Offline admission
validates the saved encrypted context without depending on expired online
tokens. Disabled records retain verified identity and security floors; an
ordinary refresh must not re-enable automatic unlock. Atomic expected-revision
writes prevent a stale operation from undoing a newer disable after worker
restart. Lock cancels that connection's pending sign-in or manual sync and waits
for that sign-in's cleanup, such as undoing a half-finished acceptance, before
locking. A first sign-in that has not finished is undone as if cancelled.
Sign-in and offline-unlock admissions that began before or during the lock
cannot reopen it afterward; another explicit unlock or sign-in is needed. The
encrypted cache and provider sync sign-in stay, and work on other connections is
unaffected. Uncertain commits invalidate both candidate and old live sessions
until a fresh read and SDK verification. Immutable records preserve snapshot
identity across restart, while replacement data receives a fresh snapshot and
requires policy reconciliation before credential release.

The local vault manager uses one live-session guard for field listings, the
catalog, URI matches, login usernames, passkey discovery and signing, and
master-password verification. Each operation validates its input before the
guard checks the handle and durable record, calls the crypto host with that
session, then checks the durable record and live-session identity again before
returning. Field resolution retains its own snapshot-grant checks; batch
resolution checks durable authority once before and once after the batch. The
catalog is asked of the crypto host once per live session and copied for each
read, and the vault store returns a copy of the record it last admitted when a
read finds the same revision on disk
([ADR 0006](adr/0006-atomic-local-vault-cache.md#amendment-a-record-is-admitted-once-per-revision)).

Initially vault use does not write back: passwords, TOTP and counter-zero
assertions only. Nonzero counters produce an unsupported result. Do not reset
them to zero or keep an unsynchronized local substitute. Later writeback needs
provider sync/conflict handling and separate read, create and update grants per
connection. New capabilities do not automatically gain grants. Future automatic
password saving can be enabled without confirmation on every save, within those
grants and applicable policy. Read-only is an initial scope, not the provider
API.

Handle all custom field types: Text, Hidden, Boolean and Linked. Preserve
leading zeros and duplicate names. Synced references name a custom field and,
for duplicate names, its position among them
([ADR 0013](adr/0013-service-held-recipes-and-settings.md)); resolve Linked
fields to their source. Second passwords and card PINs are valid field roles.
Prefer explicit mappings; abstain from ambiguous mappings instead of trying
every candidate. Values never go to inference; allowed field names and the
coarse shape of visible identifier values may
([ADR 0010](adr/0010-inference-field-hints.md)), and item names only to choose
the card for a card verification form
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai)).
A plan is checked against
the real values locally before filling. After filling and before the click, the
executor stops when the page marks a filled element invalid or shows a new
alert. The executor runs both checks
([Background execution](#background-execution)). Automatic generation sends the
username's shape when every matching item agrees
([ADR 0016](adr/0016-recipe-generation-trigger.md#username-shape)).

Local field snapshots detach supported decrypted items from caller mutation. The
crypto Worker keeps no decrypted item between requests: each field listing or
field resolution decrypts that one item, answers from a snapshot made for the
request, and disposes the snapshot before it replies, so a field request returns
only the listing or the one value asked for (the probe build's `decrypt`
operation still returns a whole item). JavaScript cannot wipe the disposed
copies; they only become unreachable. Between requests the session keeps no
decrypted item data beyond the value-free catalog and the login URI rules and
usernames captured during verification
([ADR 0080](adr/0080-login-usernames-kept-while-unlocked.md)); closing the
session destroys the Worker. References bind connection, user, item and snapshot
identity; custom fields use snapshot-scoped positional IDs because Bitwarden
does not supply a persistent field UUID. Resolution requires an explicit field
allowlist. Linked aliases also require permission for every source field, and
Boolean fields retain a typed Boolean result. Metadata lists never include field
values or OTP seeds. The trusted host must assign a fresh snapshot UUID whenever
captured item state changes; caller-supplied identifiers do not prove freshness
or authorization.

Snapshot-bound references alone do not preserve persistent exclusions, so synced
exclusions name custom fields by name, position and count, and a synced
`customFieldReviews` record keeps the item's custom-field evidence (a SHA-256 of
its encrypted custom-field material, or of the whole sealed blob) and revision
date at its last review ([ADR 0023](adr/0023-synced-vault-policy.md)). An item
with a custom exclusion or a record whose current evidence differs waits for
review before any secret release; when its revision date is older than the
record's, it waits for its vault to sync instead. Equal names and types cannot
establish identity when names repeat, so a changed or ambiguous sequence always
needs review; unrelated items and built-in exclusions keep their policies.
Bitwarden re-encrypts the whole item on every save, so when a sync replaces a
snapshot that is still open, the crypto host also compares the decrypted custom
fields (name, value, type and linked source, in order) of each protected item;
equal fields move the record to the new evidence. Each Worker returns
HMAC-SHA-256 digests under a key the offscreen document creates and keeps, so no
value leaves the crypto host and a digest cannot be tested offline against
guesses of a short value; it is no defense against a compromised background
([ADR 0025](adr/0025-automatic-vault-sync.md#protected-items-after-a-sync)).

Review must identify the current snapshot. Start every current custom field
excluded, and require a deliberate save of that item's reviewed choices, which
records the new evidence. Reloading metadata or saving unrelated settings must
not clear the old exclusions or count as review. Keep the record after review
even when every field is allowed; an empty exclusion list must not let an
interrupted review authorize a newer, unreviewed field sequence. Cache and
settings use separate stores: an interrupted update can leave mismatched
records, which must deny release until reconciled. Do not claim an atomic
transaction across both stores. Persistent reconciliation and its restart tests
are under implementation in the
[connection setup slice](plan.md#connection-setup-and-live-catalog-progress).

Generate TOTP locally, giving the code the official Bitwarden SDK gives for the
same stored key (owner, 2026-10-23), including keys it reads loosely; see
[TOTP progress](plan.md#local-field-and-totp-progress). Test raw Base32,
`otpauth://` URIs and Bitwarden's Steam variant against the published SDK.
Bitwarden setup's manually entered verification codes are distinct from future
automatic email/SMS challenge retrieval.

### Managed browser backend

The [managed adapter](../apps/extension/src/vault/recludat.ts) implements
[ADR 0093](adr/0093-recludat-managed-vault.md) behind explicit dependency
injection. Only the [managed build](#the-managed-build) uses it. The ordinary
extension has no switch, URL, manifest permission or message handler for it.

The [managed client factory](../apps/extension/src/vault/recludat-client.ts)
initializes `@risu729/recludat-client` from a WebAssembly module compiled by
the trusted host from the package's `/wasm` asset. It binds the client's
`exchange` callback to the host's private authenticated transport. This host
must enforce the connection and revocation on every request, including the
separate assertion input. The client validates each reply and assembles
pages. Only the provider's `/metadata` and `/webauthn` entry points run in
this adapter.

The trusted extension host constructs one backend for an attempt and a
specific provider server, connection and user. Its `current` callback
checks the browser sender, effective origin, tab, frame, documents, live
attempt and policy before reporting ready. It must invalidate the attempt on
navigation, cancellation, lock, profile change or logout. It supplies the
incognito flag and either the running attempt's ID, connection, item and
snapshot or an explicit `null` when there is no current login. An unavailable
lookup stops the operation. During a login only the selected item may answer,
even when another item is the site default. Immediate UI is refused in
incognito.

A single backend covers one connection. For automatic selection the host
supplies every registered connection to the
[connection set](#managed-catalog-sessions) and reports the session's
"Ask every time" setting. Each client collects every page of one
snapshot. The authenticated host and vault
verify revocation and both the key and data generations before releasing
any result. A key change
requires a fresh snapshot ID because the login executor binds its choice to
that ID. Pateat checks account IDs and refuses a changed catalog or document.
The full catalog stays in the privileged client and adapter. No catalog
crosses the page bridge.

- `candidates` runs the current URI and passkey selection rules. The
  [shared URI matcher](../apps/extension/src/crypto/uri-candidates.ts) uses
  the same equivalent domains, HTTP guard and isolated regex evaluation as
  the local connection. Both frame and top page must match the item. A
  partial search cannot establish a sole match. Passkey selection considers
  all matching credentials before the chooser removes those with nonzero
  counters. A valid default can still sign. An unsupported default or a
  single usable alternative in an ambiguous set stops the operation.
- `use` accepts an in-memory choice from that search exactly once. New searches
  retire earlier choices. It checks the context before and after the request. A
  restarted backend rejects the old choice. The login executor's `loginField`
  callback repeats selection for the specific account and snapshot it
  authorized. Linked fields require access to the source too. Notes count toward
  item eligibility but cannot be read. TOTP slots yield a current code. A
  credential request names an admitted WebAuthn challenge, origin and selected
  credential. The adapter checks the returned client and authenticator data
  against the local assertion builder.
- The adapter covers automatic reads of login fields and top-level passkey
  requests. Paused sites, cross-origin form destinations, related-origin
  passkeys and conditional UI still need dedicated integration. The adapter
  has no registration, vault editing or personal-detail operations.

#### Managed catalog sessions

The [session adapter](../apps/extension/src/vault/recludat-session.ts) wraps an
authenticated host's
[private registered reads](https://github.com/risu729/recludat/blob/d3ca3963af9872d282586293b1eea27c510d73b5/workers/vault/managed.mjs)
for one server, user, connection and enrollment. It shares metadata across
attempts in extension memory. Each attempt still gets its own backend, live
context checks and single-use choices.

- `scan` returns the result of `scanManaged` after the client accepts every
  page. An exact `unchanged` reply can reuse a complete catalog. The
  enrollment, snapshot and content fingerprint must all match. New metadata
  retires outstanding choices and late results. An older scan cannot
  replace a newer result.
- `selection` binds a fresh client's field or assertion exchange to
  `exchangeManaged` and the exact revision. Recheck the provider and both
  stores there before returning the result. Neither a revision nor a
  browser choice authorizes the caller.
- A failed scan or exchange may mean revocation, even if the caller also
  cancelled. Discard the catalog and invalidate pending checks. The next
  attempt must acquire all pages again. Preserve a newer confirmation
  already accepted before the older failure arrived.
- The host must close the session on logout, lock, revocation, profile
  change or shutdown. Start cold on restore. Neither MCP can supply these
  callbacks.

The [transport](../apps/extension/src/vault/recludat-transport.ts) is that
host's extension side. It sends each step as one JSON `POST` to
`http://pateat.invalid/vault`. No DNS server answers that name. Chrome hands the
request to the proxy on its own machine, which passes it to the browser's host.
It therefore crosses no network in plain text, and Chrome needs no extra
certificate. The managed build's Content Security Policy must allow the name.

| Body | Answer |
| --- | --- |
| `{"op":"session"}` | `connectionId`, `userId`, `keyGeneration` and `server` (`cloud-us`, `cloud-eu` or a Vaultwarden server's HTTPS origin) of the launch. A Recludat before [recludat#180](https://github.com/risu729/recludat/issues/180) sends `region` (`us` or `eu`) instead for Bitwarden's cloud |
| `{"op":"scan","previous":null}` | `{"kind":"scan","scan":"<id>"}`, or `unchanged` with the revision |
| `{"op":"page","scan":"<id>","raw":"…"}` | `{"reply":"…"}` |
| `{"op":"finish","scan":"<id>"}` | `{"revision":{…}}` of the complete scan |
| `{"op":"exchange","previous":{…},"raw":"…","assertion":null}` | `{"reply":"…"}` |
| `{"op":"usernames","previous":{…},"raws":["…"]}` | `{"replies":["…"]}` |
| `{"op":"accounts"}` | `{"accounts":["<item ID>"]}`, at most 20 that the agent named |
| `{"op":"notice","tab":<tab ID>,"named":["<item ID>"],"notice":{…}}` | `{}`; a `null` notice, without `named`, withdraws it |

The last two never reach Recludat. The host answers them from its own record,
and they do not wait behind the others. A notice says why the tab's sign-in
waits for an account, or how it goes. `named` repeats the accounts that were
named by then. Once the agent has changed them, the host hides an
`unknown_account` notice, and a `choose_account` one that lists a named account.
A question in another tab stays:

```json
{
  "site": "login.example",
  "state": "choose_account",
  "accounts": [
    { "id": "<item ID>", "name": "Work", "username": "a@login.example", "default": true }
  ],
  "more": 3
}
```

`choose_account` lists up to 20 matching items, and `more` counts the rest. The
saved default comes first, with `default`.
`unknown_account` lists them too, after the agent named an item this browser may
not use. `rejected`, `stopped` and `paused` list none, because naming an account
does not start that login. A `username` is `null` where the settings exclude it
or it cannot be read.
[ADR 0093](adr/0093-recludat-managed-vault.md#amendment-an-agent-names-the-account-2026-12-24)
says what a named account changes.

While no account has to be chosen, a notice holds one of these states. It is
withdrawn once the login signed in, and when the page shows nothing to sign in
with:

| Notice | Meaning |
| --- | --- |
| `{"site":"…","state":"running"}` | A login runs, or the model is asked about the page or one with the same address |
| `{"site":"…","state":"running","reason":"captcha-shown"}` | The login waits for a person. `challenge` is a second factor that Pateat cannot answer |
| `{"site":"…","state":"running","reason":"detail-unlinked:birth-date.phone-last-4"}` | The page asks for one of these personal details ([ADR 0061](adr/0061-personal-details-during-a-login.md#the-values-pateat-knows)), and Pateat cannot fill it from the vault, or the page refused what it filled. The agent hands over to the person |
| `{"site":"…","state":"failed","reason":"retry-limit:elements-timeout"}` | The login ended |
| `{"site":"…","state":"not_started","reason":"default-not-set:no-uri-match"}` | A sign-in form shows, but no login started |
| `{"site":"…","state":"not_started","reason":"detail-unlinked:birth-date"}` | A page after the login asks only for the birth date ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date)), and the vault gives none that Pateat may use, or the site refused it. The agent hands over to the person |
| `{"site":"…","state":"not_started","reason":"reset-code-stopped:no-code"}` | A page that resets a password asks for an authenticator app's code ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2027-01-02-the-code-of-an-app-on-a-page-that-resets-a-password)), and none went in. After the colon stands where the fill stopped, `no-code` for an item without an app's key, or `no-account:` and why a login there would be refused |

A `reason` is an outcome or refusal code of the log, with its cause after a
colon. The tab's next login replaces `failed` and `not_started`, and another
page withdraws them. A login that is still watched tells its `failed` again
about 3 seconds later on a page that showed its signed-in marker
[before the login](#markers-shown-before-a-login), and `failure-shown` at once
on any page. `username-too-long` means that the saved username does not fit the
page's field, so the vault item has to be corrected first.
`registration-page` means that the page looks like one that registers an
account and that nothing was filled there. `registration-filled` means that the
saved password went into both password inputs of such a page and nothing was
pressed, so the rest of the form is the agent's; `registration-fill-stopped`
that this fill stopped, so the password inputs have to be checked first
([ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)).
`detail-unlinked` is not replaced by the `challenge` of its page. It is
withdrawn once the login goes on or the tab shows another page
([amendment](adr/0093-recludat-managed-vault.md#amendment-the-agent-learns-which-detail-is-missing-2026-12-30)).
[ADR 0093](adr/0093-recludat-managed-vault.md#amendment-the-agent-learns-how-a-login-ended-2026-12-26)
has the reasons.

The host answers `session` from its launch record. The connection's fixed ID is
not part of what Recludat gives it at launch, so the host adds it. It passes the
other bodies to
[Recludat](https://github.com/risu729/recludat/blob/main/docs/design.md). The
extension waits for each answer before it sends the next request, because
Recludat refuses a fifth unanswered one. A request carries no credential and
does not name its launch, as
[ADR 0093](adr/0093-recludat-managed-vault.md#amendment-launch-authorization-without-native-messaging-2026-12-23)
explains. A status other than 2xx refuses it without a reason.

The [connection set](../apps/extension/src/vault/recludat-connections.ts)
opens one session per registered connection in a launch. Recludat currently
registers just one connection with the fixed ID `primary`. Only synthetic
hosts exercise multiple independent IDs. Preserve the registered ID on
every scan and exchange. Never relabel a connection to create another one.

The host's `current` callback reports the full roster with each account's
server, user ID, connection ID, key generation and quarantined item IDs. These
identities must match the injected sessions. A changed roster or enrollment
requires a new set. The synced account policy determines which catalogs to read.
An ambiguous account or a failed read stops the search.

The adapter collects every enabled catalog before applying the existing
URI or passkey matcher. It checks the whole set again before returning
choices, even an empty list, and before and after requesting the selected
field or assertion. A changed or revoked catalog invalidates the choice
even when a different connection supplied the item. A changed document,
attempt, policy or quarantine also requires a fresh search. Discard a late
result, including a code that expired during the final checks.

Every one of these requests makes Recludat read the whole vault from the
provider, which takes about two seconds. Where the caller asks for a value at
once and shows no list, the adapter therefore leaves out the scans of the
connection that answers: the running login's own, or the only enabled one. It
chooses from the catalog that it holds, and the exchange names that catalog's
revision. Recludat reads the vault for the exchange and refuses it unless the
revision is still the current one. All other connections are scanned as above.
The value reads of `fields`, `usernames` and `passkeys` work this way. A
comparison of usernames that needs no exchange scans once instead.

A running login stays on its own connection, item and snapshot. Otherwise
use the saved site default if it identifies an eligible match, or the
sole match when there is no default. Keep connection IDs with item IDs
throughout selection. An unresolved default, multiple matches without a
default or "Ask every time" leaves no automatic choice. A passkey request that
names its credentials is not held to the saved default. Only the preferred
choice from that search can request a result.

The [login source](../apps/extension/src/vault/recludat-login.ts) connects a
set to the ordinary login runtime. It supplies what the local vault does:

- `metadata.catalog` lists every registered connection for the settings
  store. A connection that fails or takes over 15 seconds stays in the list as
  `unavailable`, so the runtime does not take another account's item for the
  only match. A connection that the settings turn off is not read. Callers
  waiting for a read share the next one.
  Beside the logins, a catalog lists the cards and identities whose filled
  fields Recludat names, never a secure note.
- `heldCatalog` returns the last answer of `metadata.catalog` without a request.
  It returns none before the first read, after a failed one, 30 seconds after
  the last one began, or while the launch may not read. The first two checks of
  a login step, before its intent, use it, and so do the checks before a login
  reads its page. A page that is admitted looks up three things in it: whether
  its account signs in without an identity provider, whether the page may ask
  for a code, and whether the item holds a passkey for the site. The first two
  take only an answer whose read began after the page announced itself. The
  check after the intent of a step uses it too, as the request for each value is
  refused once the vault has changed. A press that is compared with the item's
  username or goes on a list of accounts, and a fill that is tried again, read
  the vault there. The check before a step goes to its page always reads the
  vault. That read also answers the page's first question about the step, within
  a second; its later questions read the vault. So does the scope check of a
  sign-in through an identity provider, at each of the four. The fill of a page
  after the login ([ADR 0035](adr/0035-page-kinds-per-site.md)) reads the vault
  before its values are read, before they go to the page and each time the page
  asks whether they may go in, and repeats each check with this answer. The card
  judgement and a card's fill use it too. Each value of the card is then read
  with that catalog, and Recludat refuses it once the vault has changed.
- `uris` matches the items of that same snapshot against the page. The
  runtime then applies its usual rules, saved site defaults and "Ask every
  time".
- `fields` reads one value for a step of a running login or for a page after it:
  a verification page's fill, the birth date that a page asks for, or the
  username that a code's recipient or the page's account is compared with. The
  runtime passes the page with the request, and the source checks it again
  before and after the exchange. A detail (ADR 0035, ADR 0061) comes from
  another item: a card, an identity, or the login item of a bank whose account
  number a card verification form asks for. The runtime chose that item by its
  own rules, so the source does not match it with the page, and a card's fill
  passes the page without a running login. The source gives no login's password,
  username or code as a detail. Requests from anywhere else get no value yet.
  Examples are the popup's fills, which the managed build does not have, and the
  shape of a custom field that is offered for a new recipe.
- [`sso`](../apps/extension/src/vault/recludat-sso.ts) reads the `SSO` fields
  and usernames that a sign-in through an identity provider compares. These
  reads have no page to check.
- `usernames` reads the usernames of several accounts together for one page,
  also before a login starts. The runtime chose the accounts, so the source does
  not match them with the page again. One can be a login's own account on a page
  its item does not match. The runtime uses it where it chooses an account by
  what the page shows: a value the page set in its username input, the address
  it shows beside a password or code alone, a chooser's list and a verification
  page. It also hides them from a page that it sends for a recipe or a
  judgement. When one of them cannot be read, or a connection did not answer
  when the matching items were looked for, the page is not sent. One connection
  answers up to 32 in one exchange with
  [two provider syncs](https://github.com/risu729/recludat/blob/main/docs/research/managed-comparison.md),
  where single reads took two each. The page, settings and every enabled
  connection are checked again before any username is compared. If one
  connection fails or changes, none is. An account without a username the
  settings allow stays unread, as with the local vault, which still reads one
  username at a time.

A managed read of a value or a catalog is cancelled after 15 seconds, the
validity of a login's operation (`LOGIN_OPERATION_MS`). A late answer is
dropped. Closing the tab does not cancel it earlier. The reads of all tabs and
connections run one after another, and the 15 seconds of each begin with its
turn. They take the stored settings outside the settings store's queue
(`readStored`), as a save waits in it for the catalog. A `settings.get` does not
hold that queue while its catalog is read. While both kinds wait, reads of a
catalog or for a passkey request take turns with all others. A passkey request
that ends takes its waiting read out of the queue. A cancelled read holds the
next one for at most one more second, so that its failure does not discard the
newer result. A caller that finds a catalog read running waits for that one and
for its own.

A managed read that gives no value fails instead of returning nothing
(`RemoteReadError`). Nothing was typed, so an expired one lets a fill be tried
again. A page after the login is filled at most once, so there the read itself
is made once more while the page stays. Any other step ends the login. An item
without that value, or whose settings exclude it, still answers with nothing.
The login also needs the username to compare it with the account that the page
shows and with the recipient of a sent code or link. Without it, the login does
not type the password or the code, or open the link. The local vault keeps its
behavior: its host has its own time limit, and a username that cannot be read is
not compared.

[Tests](../apps/extension/src/login/runtime-tests/managed-vault.test.ts) run
the real login runtime against synthetic hosts with two accounts.

#### The managed build

`mise run //apps/extension:build:managed` builds the extension for Lustret's
managed browser in WXT's `managed` mode. It has the ordinary background, content
scripts and login runtime.
[`background.ts`](../apps/extension/entrypoints/background.ts) replaces only
these parts:

- The vault. The [managed vault](../apps/extension/src/vault/managed.ts) asks
  the browser's host for its account on the first use and again while it gets
  none. The host fixes the account for the whole launch.
  Local connections are never read. Without an account from the host no item
  matches, so a login ends as without a vault.
- The service. The device is
  [always connected](../apps/extension/src/service/managed.ts). A request for
  `/v1/settings` goes to `http://pateat.invalid/v1/settings` as a `POST` with
  `Pateat-Method: GET`. Chrome leaves `Origin`, which the host checks, out of a
  `GET`. The request carries no credential. The host passes it to
  [`ManagedBrowser`](../services/api/README.md#managedbrowser).
- Settings. Each browser start uses no vault item before a complete settings
  sync, also with settings kept in a saved profile. A page waits for that sync,
  at most until its requests time out, and the next page tries a failed one
  again. Once a sync finds the device revoked, no vault item is used either.
- Passkeys. The ordinary passkey runtime chooses among the managed vault's
  passkeys and hands Recludat the page's own request to check and sign. There is
  no chooser window, so several matches without a saved default, a default
  without a passkey, or a page that shows another account than the default, sign
  nothing. A page that names its credentials gets the one it names. A username
  that cannot be read, or a changed setting, also signs nothing. One that the
  settings exclude is not compared, as in the ordinary extension. The request
  waits for the first settings sync before its 30 seconds start. One that is not
  answered is refused at once (`refuseUnanswered`), since nobody answers the
  browser's own dialog; a `conditional` one still goes to the browser
  ([amendment](adr/0093-recludat-managed-vault.md#amendment-a-passkey-request-that-is-not-answered-2026-12-30)).
- The [platform authenticator](#existing-passkeys) that sites are told of. It
  needs synced settings and a connection that is not revoked instead of a vault
  on the device, and there is none on a paused site, as there is no chooser
  ([ADR 0093](adr/0093-recludat-managed-vault.md#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30)).
- Sign-ins through an identity provider. The ordinary flow asks Recludat for the
  text of the item's `SSO` fields and for the
  [usernames it compares](../apps/extension/src/vault/recludat-sso.ts). There is
  no popup, so a method that needs a person's choice, as a label without a saved
  provider account, waits up to ten minutes and signs in nowhere.
- Regex URIs. A service worker cannot start the Worker that runs them, so one
  [offscreen document](../apps/extension/src/crypto/regex-offscreen.ts) does.

It has no popup, settings page, diagnostics page, passkey chooser or
cryptography host, and no fixed extension ID. Its Content Security Policy allows
`http://pateat.invalid` instead of a vault on the same machine.

A [browser test](../tests/extension/managed.spec.ts) loads the build in Chromium
at synthetic pages. One is filled, and one signs in with a passkey, from a
synthetic vault and the built API Worker.
[Further tests](../tests/extension/managed-vault.spec.ts) change that vault
between and during logins:

- While Recludat refuses, or a changed vault is not read to its end, nothing is
  filled, also not from the catalog read before. The next page after it answers
  again signs in with the current password.
- An answer for another enrollment closes the vault until the next launch. The
  host keeps naming the enrollment of the launch, so a restarted service worker
  does not open it either.
- A password that arrives after its page was replaced is not typed. The login
  ends as one whose result is unknown, as with a local vault.
- A stopped service worker starts again with the next page and signs in.

[Another test](../tests/extension/managed-passkey.spec.ts) answers an autofill
request, one of a related origin, and one made again after the login, which it
refuses after a transfer page, and reads whether the browser has a platform
authenticator.
[Another test](../tests/extension/managed-sso.spec.ts) signs in through a
synthetic identity provider, once from a URL and once from a label with a saved
provider account.
[Another test](../tests/extension/managed-details.spec.ts) fills the last digits
of an identity's phone number on the page after the password.

[One more test](../tests/extension/managed-generation.spec.ts) has a new site
analysed by a stand-in for Claude and signs in with the resulting recipe. The
username is hidden from both pages that are sent.

These cases are not done yet:

- The vault timeout setting has no effect. The browser's host ends the launch.
- The managed vault holds no secure notes, so a birth date in one is not found.
- A card verification form after a login is filled by the card that ADR 0035
  chooses. A payment form is not: only the popup's **Fill** and the keyboard
  shortcut fill one, and the managed browser has neither.
- An identity or a card with Bitwarden's re-prompt gives nothing where Pateat
  asks for the master password, as nobody can type it there.
- No automatic test runs the build in Lustret's container. In a local trial on
  2026-12-23, the CRX of a
  [release dry run](https://github.com/risu729/pateat/actions/runs/51458888275)
  passed Lustret's verifier, was installed in its guest image and signed in to a
  synthetic HTTPS page with a password and a passkey. The vault and the site
  were stand-ins and the service was the built API Worker. The trial image
  accepted the site's throwaway certificate.

### Unsupported Bitwarden sign-in cases

The settings page's Bitwarden setup does not support these cases, checked
against the code on 2026-10-17 (the email case on 2026-10-19); each ends in a
refusal rather than a guess:

- A self-hosted server under a path (`https://example.com/bitwarden`) or with
  separate identity and API addresses: the address must be an HTTPS origin, or
  an HTTP origin on exactly `localhost` or `127.0.0.1`
  (`normalizeBitwardenProfile` in
  [`environment.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/environment.ts)).
  Plain HTTP on any other host, `[::1]` included, is refused. The page trims a
  typed address's ends before checking it and asking for site access.
- Accounts that cannot sign in and unlock with a master password. A sign-in
  refused because an organization requires SSO ends `interaction-required` with
  reason `sso`
  ([`auth-models.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/auth-models.ts)),
  or `unsupported-challenge` when the answer names no organization; the page
  shows "Setup is incomplete: Bitwarden asks for a step Pateat does not support
  (sso)." Key Connector, a forced password reset or a sync without
  master-password unlock data ends with `unsupported-unlock`
  ([`account.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/account.ts)),
  shown as "The connection could not do this (unsupported-unlock). Refresh, then
  try again." Trusted-device encryption has no path of its own. Passkey and
  login-with-device sign-in are not offered: setup sends only the password
  grant.
- Two-step methods other than an authenticator app (provider 0) and email
  (provider 1), such as Duo, YubiKey OTP, FIDO2/WebAuthn or a recovery code.
  Choosing email sends one code, and "Resend code" sends another (ADR 0059). The
  page never asks Bitwarden to remember the device, so every password sign-in
  asks for a code.
- A verification code with a space inside, such as `123 456`. The official
  clients trim a code's ends only (`tokenFormValue.trim()` in
  `two-factor-auth.component.ts`; the new-device page trims a pasted code only),
  and the settings page trims every code's ends: it sends ` 123456 ` as `123456`
  but `123 456` as typed, which the server refuses.
- Email addresses that the official Bitwarden login page refuses. The settings
  page and the worker use that page's rule (Angular's `Validators.email`), as
  `bitwardenEmail` in
  [`email.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/email.ts):
  only ASCII, no leading, trailing or repeated `.` before the `@`, at most 64
  characters before the `@` and 254 in all, and a domain of letters, digits and
  `-` labels of at most 63 characters, with no IP literal. So
  `o'brien@example.com`, `tom&jerry@example.com` and `name@example.x` work,
  while `名前@example.com` does not. Both pages' email fields send a non-ASCII
  domain in its punycode form (`user@例え.jp` becomes `user@xn--r8jz45g.jp`), so
  an account the Bitwarden server registered with the non-ASCII domain itself is
  not matched, as on the official login page.
- A sign-in or sync that takes longer than 120 seconds: the settings page's
  request times out and closes its connection to the worker, which cancels the
  work. A verification challenge expires 5 minutes after the sign-in started, as
  the official clients' pending sign-in does
  ([`LOGIN_SESSION_TIMEOUT_LENGTH`](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/common/services/login-strategies/default-login-strategy-session-timeout.service.ts#L14)).
  The challenge reply carries that end as `expiresAt`, and the code screen says
  "Enter the code by 8:26 PM. After that the sign-in ends and needs the master
  password again." A code the server refuses (Bitwarden's "Two-step token is
  invalid. Try again.", Vaultwarden's invalid or expired TOTP and email token
  messages) keeps the sign-in waiting, as the official two-step page does
  ([two-factor-auth.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/angular/two-factor-auth/two-factor-auth.component.ts#L338-L353)):
  the reply is the same challenge with `invalidCode: true`, and the code screen
  keeps the chosen method and the sent email and says "The code was not
  accepted: it is wrong or no longer valid." A refused new-device code does the
  same through `invalidOtp`. Before 2026-10-23 a refused code ended the sign-in
  and the form asked for the master password again; the owner asked for this
  change that day (11:50 UTC). The waiting sign-in, password included, lives
  only in the service worker, which Chrome stops after 30 seconds without an
  event, so the settings page sends the worker a `connection.keep-alive` message
  as soon as a challenge shows and every 20 seconds after (the interval of
  Chrome's own heartbeat examples). A tab Chrome froze or slowed, or a computer
  that slept, hears late, so the page also sends one at `expiresAt` and whenever
  it becomes visible; of several answers that find the end at once, only the
  first ends the challenge. A provider request that the end itself aborts
  answers `setup-expired`, not `cancelled`; the vault download and unlock after
  an accepted code still count against the 5 minutes, and work the end stops
  there answers `cancelled`, which the form shows as "The sign-in reached its
  5-minute end before it finished." An answer that the flow is gone ends the
  challenge, a first sign-in then offers "Sign in again", and the sign-in form
  says why next to the master password (the field's `aria-describedby`): "The
  sign-in timed out at 8:26 PM: no code was entered within 5 minutes." once
  `expiresAt` passed, else "The sign-in ended early, by 8:24 PM, before its 5
  minutes. This usually means Chrome stopped Pateat's background." (the time is
  when the page found out; Chrome restarting the worker is the usual cause, but
  a permission removal or a second settings page's Log out ends it the same
  way); any other error that ends a waiting sign-in is said there too; the panel
  status says "The sign-in timed out waiting for the code." or "The sign-in
  ended before the code was entered." The local log records it as
  `vault.sign-in` with step `keep-alive`, `continue` or `send-email-code` and
  outcome `setup-expired`. Closing the settings page ends the sign-in. Before
  the heartbeat, on 2026-10-22 in the owner's Chrome with a local Vaultwarden
  and email two-step, diagnostics recorded four worker starts while the code was
  fetched, and the sign-in asked for the master password again. With it, on
  2026-10-23 the owner left the code screen for about 10 minutes, and the form
  asked for the master password again; the only explanation was "This
  verification session expired. Start sign-in again." in the panel status above
  the connection rows.
- A second sign-in step or sync from one settings page while one runs, a new
  sign-in or sync while that page's verification challenge waits (the challenge
  stays usable), a sign-in or sync of a connection that already has one, or a
  fifth at once across settings pages: the worker answers `resource-limit`.
  Forget sync sign-in and Delete connection answer it too while a password
  sign-in of that connection runs or waits for its code.
- Changes made in another settings tab or by automatic sync while the page is
  open: the connection rows show them only after Refresh.

### Unsupported vault session cases

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

These cases of the crypto host and the vault manager are known and not handled;
each fails as stated rather than retrying:

- A received item that strict decryption refuses, or that the account mapper
  cannot admit (no organization key, a malformed item), is left out of the vault
  and listed on the settings page by its ID and check. An item only some of
  whose values do not decrypt is used without them instead, and listed with
  those values' paths
  ([ADR 0006](adr/0006-atomic-local-vault-cache.md#amendment-one-unreadable-item-does-not-fail-the-vault)).
  A URI the SDK leaves out for its checksum does not make an item unusable: the
  item is used without it, as in the official clients
  ([ADR 0005](adr/0005-bitwarden-local-crypto.md#amendment-uri-checksums-as-the-official-clients-2026-11-11)).
  An organization key that does not open leaves out that organization's items
  and collections; its items are listed with the check `organization-key`. An
  item without a valid or unique ID still fails the whole sync.
- A crypto job has 30 seconds. A vault whose open, or whose check of every
  received item, takes longer (a very large vault on a slow device) cannot be
  opened or synced.
- The host measures that budget on the wall clock. A job still running when the
  computer sleeps, or when the system clock jumps forward past the budget, ends
  with `timeout`, and a job on an open vault ends that vault's session with it.
- Cancelling a job the Worker has already received ends the whole session,
  because terminating the Worker is the only way to stop it. On an open vault,
  only the catalog read after an accepted password sign-in, settings-page sync
  or automatic sync passes such a cancellation (`acceptSync` in
  `apps/extension/src/connections/setup-sync.ts`), so stopping that work then,
  as closing the settings page or a password sign-in that stops an automatic
  sync does, ends the session it just accepted. Logins and passkeys pass none.
- A Worker that fails while it has no job is noticed only by its next job, which
  fails `crypto-locked`.
- One vault manager runs one open at a time. A restore, sync or password sign-in
  of a connection that reaches the vault while another of the same connection is
  opening it fails `resource-limit`: the page sees the vault as unavailable, a
  settings-page sync or sign-in reports the limit and is not retried by itself,
  and an automatic sync counts as failed and runs again at a later check. An
  automatic sync never meets settings-page work of the same connection this way:
  it is skipped while that work runs, a password sign-in stops it, and a
  settings-page sync waits for it.
- When the offscreen document's creation outlasts its 30-second budget, the host
  creates no other document until Chrome settles that call; if it never settles,
  vault work fails until the service worker restarts.
- Work in flight when the service worker stops (an idle stop, a browser restart
  or an extension update) is lost and its page request fails. The next service
  worker opens each vault again from the retained key on its first use, so that
  first use waits for the open.

## Settings, eligibility and operation grants

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Settings, exclusions, account defaults and inference settings are edited on the
service's owner-authenticated web UI
([ADR 0013](adr/0013-service-held-recipes-and-settings.md)). The extension's
settings page handles vault connection, re-authentication, unlock and service
pairing, and still edits local policy, exclusions, account defaults and
automatic login in private windows (ADR 0062 E; the web UI does not show that
setting). The toolbar popup edits only the active tab's site default account and
the site's pause, through the same worker-owned store
([ADR 0021](adr/0021-account-choice-outside-settings.md),
[ADR 0062](adr/0062-log-in-again-after-a-logout.md)). Its pause row, which
replaced the "Pateat on this site" switch, pauses automatic login of the tab's
registrable site for 10 minutes or an hour on this device, also across a reload
or update of the extension
([amended 2026-12-26](adr/0062-log-in-again-after-a-logout.md#amendment-2026-12-26-a-pause-outlives-the-extensions-reload)),
or "Until turned back on", which adds the exclusion rule
`{hostname: <registrable site>, includeSubdomains: true}`; Resume ends a timed
pause or removes the site's own covering rules. The popup, the extension's
settings page and the owner web UI use one pure pause-rule policy
(`sitePauseRules` in `packages/contracts/src/site.ts`): it identifies those
rules and broader shared rules, and transforms the latest exclusion list when an
edit is applied, so changes made while an edit waits are kept. When a rule for a
parent of the site covers it, the row links each such rule to the settings page,
and in a private window while automatic login is off there it links that
setting. While the allowed sites are on ([ADR 0077](adr/0077-allowed-sites.md))
and leave the tab's site out, the site is paused as by a rule: the popup lists
its accounts, and its pause row says "Paused, as this is not an allowed site"
and offers "Allow <registrable site>", which adds the allow rule
`{hostname: <registrable site>, includeSubdomains: true}`. While the tab's page
waits for an account choice, the choice is the popup's only list (the owner
asked for one list on 2026-10-13 at 03:54 UTC): its cards mark the saved
default, its "Make it the default" checkbox makes the picked account the default
once that login succeeds (a pick of another account that starts no login says it
was not made the default), and a saved default can still be removed there. A
paused site offers its choice too: every matching account, also a single one,
the saved default first, and a pick logs in once; once the site is no longer
paused, a choice offered only because of the pause ends and the page announces
again. The default-account list, where a default is chosen without logging in,
returns once the page no longer waits. An open popup reads the settings again
from the worker whenever the stored settings change, so a default saved by a
picked login that succeeds while it is open shows without reopening it. The
popup waits up to 45 seconds for the site's matching vault items. When the
search has not answered by then, as while the vault is busy right after the
extension restarts, the popup stops waiting and says to reopen it a little
later, while the worker finishes the search, and the saved default shows by its
saved labels. Under the header, a "This page" section (its status and log link
shown unless the synced `popupPageSection` setting is `false`, set by the
settings page's **Show "This page" in the popup** checkbox under the Theme
select, while the personal details a page asks for, the payment page's card
section and the pause row, which then asks for the site's pause alone with
`login.pause.get`, still show and the account switch is hidden with the section;
[ADR 0038](adr/0038-login-status-badge.md#popup) and its 2026-10-23 amendment;
`apps/extension/src/popup/page-status.tsx`) asks the worker every second with
`login.status.get` and says whether the site has a recipe that starts on the
page (a later step a login may start at counts, ADR 0049), one on other paths
only, or none; the AI's last answer for the tab (making a recipe, made one,
chose not to, could not, or a page sent with no answer recorded; when it chose
not to for want of evidence on a first page whose account fields are all too
short for the saved username, also both lengths, as "The saved username (14
characters) did not fit the sign-in page's field (at most 8 characters)", which
the local log leaves out; or, until a login of the tab starts, that the page
sent looks like a registration page, in place of an answer refused as
`invalid-output` or of `no-login-form`,
[ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)),
or why the page was not sent (a recipe's page that
waits until the saved username fits its field also shows both lengths,
[ADR 0041](adr/0041-repair-stale-recipes.md#amendment-2026-12-29-a-username-the-field-does-not-take));
and the tab's last login on the site (logging in, logged in, waiting on a second
step, a result not known yet whose next pages are checked, for a watched login
or one whose result settled as unknown, or that the sign-in form still showed
after submitting, so the saved username and password should be checked (ADR 0029
amendment of 2026-12-24), or that it still shows where Pateat's passkey went, so
Chrome may have blocked a window of the site (ADR 0029 amendment of 2026-12-26),
with a link to the setting that lets Pateat allow it while that is off, or the
HTTP status of an error page the site answered the sign-in with (ADR 0029
amendment of 2026-12-25), an ended sign-in that could not be confirmed, or why
it did not start, stopped or did not succeed, with a note that a broken recipe
is not made again automatically), and a refusal the badge shows, such as "the
vault item has neither a password nor a passkey". While the tab's login waits
for a code sent to the person
([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md#delivery-7-the-badge-and-popup),
`apps/extension/src/popup/code-wait.tsx`), the login's line says what it waits
for and the minutes left from the wait's `expires`, as "Waiting for the code
sent by email — 9 minutes left", redrawn by one display timer when the count
changes, and a **Stop waiting** button (`login.code-wait.stop`) removes the wait
and ends the login `challenge`; both go once a code came, and both show also
while the settings hide the page section. A code that came for the site and was
not typed is said once, with why and never the code, its sender or recipient,
from a notice the worker keeps per site in `chrome.storage.session` for at most
10 minutes and gives only to a status read whose page (`pageOrigin`) is of that
site. A wait for a sign-in link reads "Waiting for the sign-in link sent by
email — 9 minutes left", one before the next page is known "the code or sign-in
link sent to you", and a link that came and was not opened "A sign-in link
arrived by email but Pateat did not open it: <why>" (ADR 0092, delivery 8). A
wait of a page after the login reads as a login's
([ADR 0035 amendment of 2026-12-25](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)).
When a sign-in link to the site came from another domain
([ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain),
`apps/extension/src/popup/link-offer.tsx`), the wait's line asks instead: "A
sign-in link for app.example.com arrived from mail.sender.example. Pateat opens
it only if you say so.", with **Open the sign-in link** and **Always open from
this sender** (`login.link-offer.open`, which names the very offer shown by its
ID, so a newer link never opens in its place) below **Stop waiting**, which
stays where it was when the question comes, also while the settings hide the
page section. The line under the buttons says that **Always open** opens a link
from anyone who can send mail from that domain. A
`no-route` refusal of an item without a password says why its login could not go
on without one, by each `password-empty:<why>`
([ADR 0036](adr/0036-passkey-after-the-identifier.md), `later-start` of
[ADR 0049](adr/0049-start-at-a-later-step.md)), and, outside a frame for an item
that holds a passkey, that the passkey signs in only when it needs no username
and the page asks for a passkey or the recipe presses a passkey button. Known
codes get a plain sentence and others show their log name; a link opens the
diagnostics page. The worker answers from the recipe cache, its own record of
the top page, the badge's spin for a request in flight, the tab's login record
for whether a `reconciling` login's result settled as unknown (`settled`), and
the last login and model request the badge keeps from the log reports, with the
badge's lifetime: a top page of another origin or the tab's closing drops them,
and `chrome.storage.session` keeps them across a worker restart. Item selection,
field exclusions and custom-field review are synced and stay on the extension's
settings page ([ADR 0023](adr/0023-synced-vault-policy.md)). The popup lists
items waiting for field review and opens that settings review. A stopped saved
custom-field binding can be repaired by choosing allowed named custom fields,
without their values, for every broken input. A document-scoped session override
retries the login and follows only its admitted attempt; confirmed
authentication alone saves the rewrite. The original binding, account, vault
snapshot, profile, settings revision and recipe must still match. Broken
built-in fields and changed recipe slots stay outside this repair. Recipe and
pairing mutation epochs and the vault's current open snapshot are checked
synchronously at the final settings mutation, after its asynchronous
authorization reads. The service keeps excluded sites, allowed sites, site
defaults, default cards (`cardSiteDefaults`, `cardDefault`,
[ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-default-cards))
and the synced vault policy per settings profile, and bindings, personal-detail
links (`detailLinks`, [ADR 0061](adr/0061-personal-details-during-a-login.md)),
SSO mappings (`ssoMappings`,
[ADR 0085](adr/0085-one-item-for-native-and-sso-login.md)), learned code senders
and keywords (`codeSenders`,
[ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md#learned-senders-and-keywords)),
the senders whose sign-in links always open (`linkSenders`,
[ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain))
and the fields of values a site refused (`refusedDetailValues`,
[ADR 0061 amendment of 2026-12-30](adr/0061-personal-details-during-a-login.md#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link))
per owner, under one owner revision ([ADR 0024](adr/0024-settings-profiles.md),
[ADR 0076](adr/0076-settings-profiles-delivered.md)). Each device uses one
profile, chosen when it pairs or on the management page's Devices page;
`/manage/profiles` renames, copies and deletes profiles, and the Sites pages
edit one profile at a time. The extension's settings page can edit another
profile with its own vault catalog through `/extension/profiles`, behind the
same host-wide Access application as pairing and management; that does not move
its device. The management API and extension editor share the profile list and
revision-checked settings handlers, with separate access and origin middleware.
An identity that has not paired a device sees an empty profile list; settings
requests answer `404 not_paired` in management and `404 not_found` in the
extension editor. When a device's profile changes, the extension replaces its
exclusions, saved accounts and vault policy with the new profile's and drops its
merge base for them, while bindings, personal-detail links and SSO mappings keep
merging. Chrome use access to these pages is not assumed. Keep settings and
execution operations independent of their UI.

Page behavior
([ADR 0035 delivery 2](adr/0035-page-kinds-per-site.md#implementation-of-delivery-2))
is the profile's `pagePermissionDefaults` and `sitePagePermissions`, carried by
profile copying, adoption, three-way sync and file transfer. An absent
`pagePermissionDefaults` means `sign-in: auto`, `confirm: fill` and
`personal-details: fill`; when present it holds all three keys. An absent or
empty `sitePagePermissions` means no overrides. A row names a canonical
hostname, whether it includes subdomains and at least one kind's permission; at
most 1,000 distinct hostnames are accepted. The longest covering hostname
decides each kind separately. Canonical synced documents omit the default object
and the empty override list; concurrent default changes merge per kind and site
rows per hostname, with the service winning concurrent changes to the same
entry. The extension's settings page edits the defaults and every site rule in
its Page behavior section (`apps/extension/src/options/page-permissions.tsx`),
and its remote profile editor shows the same section for another profile. The
toolbar popup edits only the tab's canonical hostname as an exact-host row; when
that host's row also covers its subdomains, the popup shows the row read only
and links to the settings page's section, so it never narrows the row silently.
Pairing with an existing profile warns when this device has site rules or
changed defaults. `sign-in: fill` runs the fill-only login described under
[Filling sign-in pages without pressing](#filling-sign-in-pages-without-pressing);
`confirm: off` leaves a verification page alone and reports `page-off`, and
`confirm: fill` fills it, by itself after the tab's own login, in a tab without
Pateat's login when the page shows one matching account's username or only one
account matches it, or with the popup's **Fill**, as described under
[Filling confirmation pages after authentication](#filling-confirmation-pages-after-authentication),
while filling `personal-details` forms is a stored choice without an
implementation yet.

Each provider account (provider, server and user ID, synced in
`accountPolicies`) is either used or not, and supports all items except
exclusions or selected folders/collections/items only; `itemPolicies` keep
per-item selection, exclusion and excluded fields, built-in fields by ID and
custom fields by name, position and count
([ADR 0023](adr/0023-synced-vault-policy.md)). A connection added on a device
keeps its add-form choice in local `connections` until its account is known; a
synced account policy wins over it. Use existing Bitwarden metadata; independent
Pateat tags are deferred. Item and field exclusions win over inclusions.
Excluded fields are neither inference candidates nor fill sources. An item whose
custom fields changed since their last review (`customFieldReviews`) waits for
review before Pateat uses it, and until a device's first settings sync no vault
item is used. These are Pateat use restrictions, not reduced Bitwarden server
permissions or decryption access.

Provider URL matching plus eligibility makes a site automatically in scope,
without first-visit approval. Site exclusions use host matching with an explicit
subdomain option. Since [ADR 0062](adr/0062-log-in-again-after-a-logout.md) a
rule pauses automatic login on its hosts until it is removed, as a timed pause
from the popup does and as a private window does while `loginInPrivateWindows`
is off: Pateat starts no analysis, inference, filling, submission, entry press
or passkey answer there by itself, while a login picked in the toolbar popup and
a passkey request the person starts, answered through the chooser, still run.
Ordinary browser authentication is preserved. Apply them before collecting
observations; policy changes cancel stale work.

Separately, the synced `passkeyBrowserSites` lists exact hostnames whose passkey
requests Pateat leaves to the browser
([ADR 0007](adr/0007-existing-passkey-assertions.md), amended 2026-10-23). The
passkey chooser's "Always for this site" adds the page's hostname, and the
extension's settings page only removes one. On a listed host every bridged `get`
(modal, conditional or Immediate UI) and `create` is handed on: nothing is
signed, chosen or left to a login before the list is known, which the worker
keeps in memory until the settings change. A hostname just chosen is written to
the settings at once and holds while its write runs; a revision of only such a
choice stops no running login (see
[choice-only revisions](#choice-only-revisions)). A login there treats its item
as holding no passkey, so it takes a password route or none; observation,
filling and recipe generation for passwords are unaffected.

The account choice is a saved site default applied on the next login. One chosen
with the popup's **Use as default** makes that tab's frames announce again as
new pages, so its login starts at once, and a sign-in form shown in place after
its window closed may be sent for a recipe once more
([ADR 0021](adr/0021-account-choice-outside-settings.md#amendment-a-default-chosen-in-the-popup-logs-in-at-once-2026-11-04)).
A default names the provider account and item, not this device's connection.
Without one, a single eligible provider URI match is used and saved only after
confirmed `authenticated`; a saved choice keeps winning when more items match
later ([ADR 0013](adr/0013-service-held-recipes-and-settings.md)). Changing it
does not log out the current session. No match or several matches require a
choice rather than trying accounts in turn. Under
[ADR 0021](adr/0021-account-choice-outside-settings.md) the choice is made in
the toolbar popup for the refused document. After a finished login in a tab, the
recipe's first step (or a later step a login may start at,
[ADR 0049](adr/0049-start-at-a-later-step.md), or a `passkey` handler shown
alone, its amendment of 2026-12-19, or, after a confirmed sign-in, a code
handler, its amendment of 2026-12-24) appearing again in that tab's page
releases its record and starts an ordinary login
([ADR 0062](adr/0062-log-in-again-after-a-logout.md) A), unless two automatic
logins of the site ended `authenticated` in the last 10 minutes, when it asks
(`relogin-limit`, C). A rejected password, a stopped login and an abandoned
watch still make the tab ask, first filling the page once without pressing when
one account is to be used (B). So does the first step appearing again in the
document the login completed in within 30 seconds: the completion is corrected
to a failure, and that document is never filled
([ADR 0029, amended 2026-11-03](adr/0029-local-sign-in-state.md#amendment-read-the-result-at-once-and-correct-it-2026-11-03)).
A pick not made the default makes its site ask every time, filling nothing,
until the browser closes or a default is set
([ADR 0063](adr/0063-switch-accounts-from-the-popup.md)). A login whose account
the page itself named (`site-value`) is an automatic one, not a pick.
The popup's **Log in now** action starts one explicit login with an eligible
matching account, including a single match, independently of the optional
**This page** section ([ADR 0088](adr/0088-popup-manual-login.md)). It comes
first in the popup, except while the tab's account choice shows or the popup
still checks for one: it is then hidden, and shows after the choice only while
the choice is `held`, while its offer lists another document, a **Fill** target
or an account the choice does not offer, or while a request of the tab is at
work or this popup sent or cancelled one; the section keeps its React key as it
moves, so a request's state survives
([ADR 0088, amended 2026-11-21](adr/0088-popup-manual-login.md#amendment-2026-11-21-hidden-beside-the-account-choice)).
It lists the current admitted page and eligible embedded forms separately. Its
offer fingerprints the exact document, URL, frame and containing page; the
worker checks the offer again before using the account. The request can retry
its own ended or settled-unknown login and bypass automatic pauses, the
repeat-login guard and other tabs' ended-record cooldowns. It also replaces the
tab's own login that is only watched after a `challenge`, unless that login has
a wait for a code or link sent to the person that the popup can stop, has a
later page, a passkey page or a code page of another origin to go on with, or is
the identity provider's own login inside an SSO flow that still runs
([amended 2026-12-26](adr/0088-popup-manual-login.md#amendment-2026-12-26-a-login-that-waits-for-the-person)).
Active logins, another tab's challenge watch and account switches still hold it.
No other tab's record is removed. A cached non-login judgement is checked again
through the normal recipe-repair route; it is never executed as a sign-in
recipe. An explicit first-page generation bypasses the device's and service's
automatic ten-minute retry cooldown; in-flight request deduplication, recipe
revision checks, daily repair limits and spending limits remain. All site
access, item eligibility, frame URI matching, vault unlock, master-password
re-prompt, field policy and form destination checks still apply. A verification
page under `confirm: fill` offers **Fill** in its place
([Filling confirmation pages after authentication](#filling-confirmation-pages-after-authentication)).

Pending manual authority is held only in memory for the chosen page, for at most
five minutes, including while its generation or master-password prompt waits.
Navigation, failure, prompt closure, expiry, the popup's **Cancel this login**
or a worker restart ends it. The worker ends it as soon as `tabs.onUpdated`
reports a changed top-level URL, so a page restored from the back/forward cache
with its old document and URL does not revive it; this needs no permission
beyond the HTTP(S) host access. Cancel names the pending request and never stops
a login that already started. A sibling frame's announcement cannot use or
cancel it. Starting the login clears the tab's ask after a rejected or stopped
login of the origin (`stoppedAsks`, `rejectedAsks`), as an ordinary popup pick
does. Once an attempt starts, only the ordinary attempt-scoped account pick and
its manual provenance persist, and the tab's later pages resume that attempt
with it as they resume one an ordinary pick started. A new login still refuses a
manual pick that is neither its current request's nor attached to the attempt it
resumes. The popup distinguishes preparation and generation from a started login
and displays actionable blockers. On an item with SSO methods the request
presses a mapped preferred SSO method's single qualifying entry at once, as an
automatic login would, where no numbered method or passkey stands beside it and
its scope reaches the IdP; otherwise it opens the item's explicit method offer
for the person's choice and is `choosing` while it waits, so the popup's start
answers at once and points to **Sign-in method**; the offer ends with the
request, and the request with the offer and its reason
([ADR 0088, amended 2026-11-18](adr/0088-popup-manual-login.md#amendment-2026-11-18-a-sign-in-method-choice-for-log-in-now)).
This action saves no default, keeps no session account, changes no
ask-every-time policy and resumes no pause, including after a successful login.

The popup's account switch logs the tab out, through the site's stored logout
recipe, a logout control the page names in plain words, or the model, and then
logs in with the picked item. Cookies may be shared across tabs even during
initial login. Another tab's login of the origin that is running or ended
without success holds the origin until that tab closes or its record has not
changed for 5 minutes; an `authenticated` one, one that ended `interrupted` or
`left-origin` without submitting or after sending only its account identifier
before its stop
([ADR 0036](adr/0036-passkey-after-the-identifier.md#amendment-a-login-that-sent-only-its-identifier-2026-11-28)),
or one Pateat itself stopped with nothing in flight (such as `policy-changed`)
does not. A tab keeps one attempt record per origin and runs one attempt at a
time; a page resumes only its own origin's record, except that a new page
releases one Pateat itself stopped with nothing in flight before any submission
and logs in as a new tab would, and a top-level attempt that may have submitted
ends `left-origin` when the tab moves to another origin, or `authenticated`, on
any route (ADR 0022 amended 2026-11-08), when the tab moves within 30 seconds of
the login's last credential step (a password it submitted, a TOTP code, or a
passkey Pateat answered) to an HTTPS origin of any site (for a login on an
`http:` origin, an HTTP origin counts too;
[ADR 0050](adr/0050-http-pages-for-http-items.md)) whose page reads quiet (only
one of the login's own registrable domain once the site answered that step with
its sign-in form again in a new page,
[amended 2026-12-30](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-30-a-move-after-the-sign-in-form-showed-again)),
or within 30 seconds of its other last step (as an identifier's Next) to another
HTTPS origin of the same registrable domain whose page shows the account's
username and no sign-in or, when it shows no username, a signed-in marker
learned on that origin or the judge, asked once; a login that sent only its
account identifier before its stop never completes so, and its page is not
judged (ADR 0036). The time of a robot check in place of the site's page counts
toward neither 30 seconds while the tab's page is on the check's origin
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30)).
An ended record of a site the tab left, including a frame's
login on that site's page, never holds the new site's page or its frames
([ADR 0022](adr/0022-login-attempts-per-tab-and-origin.md)). Wider
shared-session domains need explicit coordination before broader support, not a
guessed relationship between origins. A passkey assertion Pateat returned to a
tab's page while no login of the tab's origin ran, as for a page's own
`required` request, is that page's sign-in: for 15 seconds, the wait after which
ADR 0034 rule 6 reads a form still showing as the site's refusal, no login
starts by itself on that page or its frames, also at a later step
(`passkey-signed-in`), and also when the answer came while the login's start was
being checked. A pick in the popup or an account switch still logs in, and the
page announces again when the 15 seconds end, so a later step it shows by then,
such as a code, is filled. A sign-in form still showing then means that the site
did not take the passkey, and gets nothing by itself for ten minutes. The
answer's time is kept in the service worker's memory only, so after a worker
restart the page logs in at once. An answer that comes after such a login was
registered is answered only with that login's item, or handed on, and does not
stop it.

Credential eligibility does not grant arbitrary post-login actions. Later
transactions/approvals require separate site/action grants and deterministic
execution checks. Users may preauthorize bounded automatic operations without
confirmation every time; AI cannot expand those grants. The initial action
vocabulary contains login operations only.

### Choice-only revisions

Every settings revision records its cause. Six causes write only a choice the
person made, or a fact a completed login taught, which nothing already
authorized depends on: a hostname chosen "Always for this site" in the passkey
chooser (`passkey-browser-site`,
[ADR 0007](adr/0007-existing-passkey-assertions.md)) and the removal of
personal-detail links a site refused, with the fields of refused values
(`detail-refused`,
[ADR 0061](adr/0061-personal-details-during-a-login.md#refused-values)), which
the device already applies in memory before the write lands, and an SSO method's
provider mapping saved or removed (`sso-mapping`,
[ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-16-sso-mappings-sync-with-the-settings)),
which a running login or flow never reads again and an open offer compares
itself, and a code sender learned for a site (`code-sender`,
[ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md#delivery-6-the-sent-code-handler)),
which only a later wait reads, a sender whose sign-in links always open, added
in the popup (`link-sender`,
[ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain)),
which only a later wait and the opening of its link read, and a default card, a
site's or the one for all sites, set or cleared in the popup (`card-default`,
[ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-default-cards)),
which only chooses the card the popup offers and no login or fill reads. All six
are written at once, with no session buffer and no wait for a running login. A
login, an open offer (a login's account choice being saved, a binding review, a
confirmation, a detail fill from the popup or a vault passkey picked in the
chooser) or a write authorized under an older revision stays authorized while
every later revision in the kept history has one of these causes
(`CHOICE_ONLY_CAUSES`, `onlyChoicesSince`). So do an SSO flow's validate fence
and its saved choices, and two reads a confirmation compares, which then agree
apart from their settings. An SSO flow and an open SSO method offer go further:
they stay over a revision of any cause that leaves what they read as it was
([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-17-an-open-offer-outlasts-settings-it-does-not-read)).
A later write that such work makes, as an account choice or a binding review,
checks this inside the settings queue and applies to what the queue holds; the
removal of refused links and a chosen browser site expect no revision at all.
The settings store itself stays exact, since a settings sync merges from an
older read and would undo such a choice; a sync conflict merges again. A
revision older than the history, without a recorded cause, ends what it
authorized as any other change does. Saving such a choice stops no running login
or passkey request, but it is uploaded, counted and logged (`settings.changed`)
as any other save. A chosen browser site whose write failed stays chosen in
memory and is written again with the next settings write.

### Settings that stay on the device

Settings are synced by default (owner, 2026-11-02 09:48 UTC;
[ADR 0024](adr/0024-settings-profiles.md)): a new setting is part of the
profile, or of the owner's shared parts, unless the owner agrees that it stays
on the device. The vault timeout, language, theme and spend limits are synced
since 2026-11-02; since 2026-11-16 the owner's rule is that all settings sync
and the service is the source of truth, so a choice is written to the synced
settings at once rather than held in a session buffer
([choice-only revisions](#choice-only-revisions)), the blocks of sign-in entry
recipes are the owner's ([ADR 0031](adr/0031-sign-in-entry-pages.md)), and the
owner web UI's theme is kept by the service
([page styles and theme](#page-styles-and-theme)). What stays on the device is
not a setting but a secret, a sign-in, this device's own data or a cache:

| Setting | Where it is stored | Why it stays |
| --- | --- | --- |
| This device's Anthropic API key ([ADR 0040](adr/0040-running-without-the-service.md)); its spend limits are synced | `storage.local` `pateat.device-model.v1` | The key is a secret |
| This device's Cloudflare account ID and API token for Clef ([ADR 0083](adr/0083-clef-first-for-sign-in-forms.md)) | `storage.local` `pateat.device-clef.v1` | The token is a secret |
| Debug logging until a time or until turned off ([ADR 0019](adr/0019-local-diagnostics-and-logs.md)) | the diagnostics log's IndexedDB | The log itself never leaves the device |
| Whether Pateat may allow a site's windows during its login ([ADR 0009](adr/0009-install-time-https-site-access.md#amendment-2026-12-26-windows-a-site-opens-at-login)) | Chrome's optional `contentSettings` permission | Chrome asks the person on each device; no page can give it for another |
| Vault connections: server, account and sign-in ([ADR 0013](adr/0013-service-held-recipes-and-settings.md)) | `connections` in `pateat.local-settings.v1` | Each device signs in to Bitwarden itself |
| The demo vaults' policies | `accountPolicies`, `itemPolicies` and `customFieldReviews` entries of the `dummy` provider | The demo vaults exist on this device only |
| The spend counted against this device's own Anthropic key ([ADR 0040](adr/0040-running-without-the-service.md)) | `storage.local` `pateat.device-model-spend.v1` | It counts calls made with a key only this device holds; the limits it is held to sync |
| Generated slot maps: the vault field each custom slot of a recipe generated here names ([ADR 0027](adr/0027-per-account-login-routes.md#custom-fields-in-generation)) | `storage.local` `pateat.generated-slots.v1` | It names this device's vault fields for the recipe until a login saves a binding, which syncs; before that, other devices fill only a verification page's slot that has the name of one custom field of the item ([amendment](adr/0027-per-account-login-routes.md#amendment-2026-12-30-a-slot-named-as-a-vault-field)) or whose input asks the secret question that one is named after ([amendment](adr/0027-per-account-login-routes.md#amendment-2026-12-31-a-slot-whose-field-is-named-as-the-question)) |
| Blocks of entry recipes this device holds as its own without a pairing ([ADR 0040](adr/0040-running-without-the-service.md), [ADR 0031](adr/0031-sign-in-entry-pages.md#amendment-2026-11-16-the-block-is-the-owners)) | `storage.local` `pateat.login-entry-blocks.v1` | Not a cache: without a pairing they are the only copy, as the recipes they block are. Once the device pairs and uploads a recipe, its block is copied to the service's revision and syncs |
| Passwords a site refused, of items that also sign in with SSO ([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-refused-password-is-not-sent-again)) | `storage.local` `pateat.login.refused-passwords.v1` | At most 200 entries of a site's origin with an item's connection ID, ID and revision date, never a value: another device may hold the item at another revision, and at worst sends the password once itself |
| The sites paused for 10 minutes or an hour ([ADR 0062](adr/0062-log-in-again-after-a-logout.md#amendment-2026-12-26-a-pause-outlives-the-extensions-reload)) | `storage.session` `pateat.login-pauses.v1`, and `storage.local` `pateat.login-pauses-copy.v1` for normal windows | A pause is this device's and ends with the browser. The site, the window kind, the length and the end, for at most 256 sites; the copy only brings the pauses back after the extension's reload, which clears session storage, and never holds an incognito window's site |
| Payment pages' card judgements ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-triggers-and-the-kept-judgements)) | `storage.local` `pateat.card-forms.v4`, and each tab's card state in `storage.session` `pateat.card-form-tabs.v1` | A judgement is no setting but this device's cache of what the model answered; another device judges the page again. It names the shops the person pays on, which stay off the service |
| The last card fills ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-popups-fill)) | `storage.local` `pateat.card-uses.v1` | Device data like the official extension's `lastUsedDate`, which orders the popup's cards and is the card shortcut's last choice: each card item's connection and item ID with the time of its last successful fill here, never a card's value or name |
| Each tab's last fill of a card verification form ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)) | `storage.session` `pateat.card-verifies.v1` | The tab's document, origin and path, the fill's ID, the IDs of the card item, the login item and the item that gave a bank account's last digits, whether the values were submitted and refused and the page then moved on without the form, up to four documents and pages the tab showed since, up to 32 documents and paths filled before, and up to 32 sites, each with the login item and the ID of the login whose values its pages were given, for at most 100 tabs, so a restarted worker neither fills a page twice nor misses a refusal; no value, name or digit. The card itself is kept as the login item's detail links, which sync |
| The logins no card is chosen for any more, the tries and kept links of a guessed card, and the AI's choices of a card ([ADR 0035](adr/0035-page-kinds-per-site.md#how-often-a-guess-is-made)) | `storage.local` `pateat.card-picks.v1` | SHA-256 digests of a page origin with a login item, for some with the item IDs of the cards tried there (two at most) and of the one its links were guessed as, with what chose it, and digests of a question's names and items with the chosen card's item ID or none, at most 1,000 of each, the oldest dropped first; no name, site or value. They say what this device did or asked; the card itself syncs as the login item's detail links |
| The pages the AI was asked to choose a card for ([ADR 0035](adr/0035-page-kinds-per-site.md#the-question-to-the-ai)) | `storage.session` `pateat.card-choice-asks.v1` | SHA-256 digests of a question with a document and its path, at most 256, the oldest dropped first, so a restarted worker does not ask again for a page that got no answer |
| Each tab's last card fill still in its page ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-keyboard-shortcut)) | `storage.session` `pateat.card-fill-watches.v1` | The tab's top document, the fill's ID and its documents' frame and document IDs, for at most the fill's 10-minute watch, so a second press of the card shortcut opens the popup; no card, value or host |
| Whether the last pages of a tab may move money ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)) | `storage.session` `pateat.page-money.v1` | For the last three pages of at most 64 tabs where Pateat signed in, the document's ID, its path as observed, how an amount shows, digests of the words that name a transfer or the like and whether something, or last a link, was pressed or the login did its last step on it, and the same of the page the login signed in on, so a restarted worker still knows the page before; no text or amount |
| How the page of a tab was reached ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-only-confirms-the-person)) | `storage.session` `pateat.page-reach.v1` | For at most 64 tabs, where Pateat signed in or a vault item matches the page and the settings let it be filled, the document's ID, its path as observed, whether links alone, a pressed button, a link to an end or an order, or something unknown led to it and leads on from it, whether the login did its last step on it, and whether the tab has no login of the page's site, so a restarted worker still knows whether such a page may be pressed; no text, link or address |
| The card shortcut's last notice in each tab ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-keyboard-shortcut)) | `storage.session` `pateat.card-notices.v1` | The tab, its top page, when the notice ends (10 minutes at most) and what the press did: the card item's name, its connection and each host with the details it took, or why nothing was filled; never a value or a digit. It lets a restarted worker draw the badge again |
| Copies of synced state: recipes, the settings base, the blocks of synced entry recipes and the owner web UI's theme | `storage.local`, and the web UI's `localStorage` `pateat.theme` | Caches only, for a page to render or a login to start before the service answers; the service's copy replaces them |

### Hostnames Pateat does not run on

Policy inputs accept only hostnames whose labels are 1 to 63 lowercase letters,
digits and inner hyphens (`normalizeHostname` in
`packages/contracts/src/settings.ts`), plus IP addresses and `localhost`. Pateat
never runs on a page whose hostname fails this check (`unsupported-host`), so it
never observes, fills or answers a passkey request there, and such a hostname
cannot be entered as an exclusion rule. Browsers still open these hosts:

- a label with an underscore, such as `my_host.example.com`;
- a label that starts or ends with a hyphen, such as `-a.example.com`;
- a label longer than 63 characters, or a hostname longer than 253.

A hostname ending in a dot (`example.com.`) is accepted, and exclusion rules
match it as `example.com`. Its origin keeps the dot, though, so a site default,
binding or recipe saved for `https://example.com` does not apply on
`https://example.com.`.

### Unsupported cases in the popup and settings page

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Checked against the code on 2026-10-17:

- A login form in a frame of another origin than the tab's page (ADR 0017). The
  popup offers a choice that waits in such a frame, for the frame's origin
  ([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)), but otherwise edits
  the top page's site only: its default list edits the top page's origin and its
  pause row the top page's site while frame defaults are saved under the frame's
  origin, and its recipe line describes the top page's site.
- A tab that moves to another site while the popup is open. The popup reads the
  tab once, so its header, pause row and default list stay on the site it opened
  on, while the page section and any choice disappear.
- Ports and schemes. A default is saved for an exact origin, port included,
  while a pause or an exclusion rule covers a site or hostname on every scheme
  and port; the popup names only the hostname. The settings page accepts a
  default for an `http://` origin, where Pateat never runs, since its content
  scripts match HTTPS pages only.
- Hostnames Pateat does not run on (see
  [Hostnames Pateat does not run on](#hostnames-pateat-does-not-run-on)): the
  popup says Pateat works on HTTPS websites.
- Internationalized domain names show in their punycode form (`xn--…`). A
  default's origin may be typed in any spelling of the bare origin that the
  browser's `URL` reads as that origin, with no path, query, fragment or
  trailing slash, as the official clients parse stored URIs:
  `HTTPS://Bank.Example:443` and `https://例え.jp` are saved as
  `https://bank.example` and `https://xn--r8jz45g.jp`.
- HTTPS pages where Chrome runs no extension content script, such as the Chrome
  Web Store or the PDF viewer: the popup still shows the pause row and default
  list.
- Private windows share the settings of normal ones: a rule added from the popup
  and "Use as default" change them for every window; only a pick's "Make it the
  default" box starts unchecked there (ADR 0021). Automatic login there is off
  until "Log in automatically in private windows" is turned on
  ([ADR 0062](adr/0062-log-in-again-after-a-logout.md) E), and timed pauses and
  repeat counts are kept apart from normal windows'.
- Exclusion rules name hostnames only: no wildcard patterns, paths or ports,
  subdomains only through the checkbox, and no warning for a rule on a public
  suffix such as `com` or for subdomains of an IP address.
- At most 1000 exclusion rules, 1000 allowed sites, 1000 site defaults and 1000
  IDs in each item selection or exclusion list; a draft over a limit is not
  saved and says only that it is invalid.
- A settings edit that meets a revision conflict is not merged: reloading the
  saved settings discards it, and it has to be made again.
- Accounts are told apart by an item ID's first 8 characters when their names
  read the same; two items whose IDs share that prefix still read the same.

## Background execution

The login runtime implementation lives under
`apps/extension/src/login/runtime/`. `index.ts` owns construction, startup and
the public callbacks; `state.ts` owns each runtime instance's dependency
references, collections and mutable scalar `vars`. Responsibility modules export
plain functions that receive that runtime explicitly. Mutable scalar values are
read through `rt.vars` at each use, including after awaits; callbacks forward
the same runtime. Schema modules have no runtime-function imports, so schema
initialization cannot join the function modules' import cycles. This is a
behavior-preserving source split accepted by the owner on 2026-10-30; admission
and policy decisions retain their existing await, stale-document and persistence
ordering.

Admission has four sequential owners: document/site checks in `admit.ts`,
earlier login records in `admit-record.ts`, recipe/layout selection in
`admit-recipe.ts`, and plan authorization/start in `admit-start.ts`. Their
mutable `AdmitContext` retains local values shared across those phases,
preserving the existing persistence effects and the document checks that follow
them.

`admit.ts` owns the order of the document's checks. `admit-confirming.ts`
answers a document whose confirmation is being filled, `admit-frames.ts` settles
a login in a frame when the tab's page announces itself, `admit-live.ts` makes
the document's record, and `admit-refuse.ts` refuses it. `admit-move.ts` ends a
login the tab moved on from.

`admit-recipe.ts` owns the order in which a page's recipe is found.
`admit-layouts.ts` chooses between a recipe's layouts and its list of accounts,
and `admit-later.ts` a later step the page shows alone. A page that shows no
first step goes to `admit-watch.ts`, which presses a sign-in entry, fills a
verification or watches, and `admit-offer.ts` sends it for generation.

`admit-start.ts` owns the order of the start's checks. `admit-plan.ts` plans the
account over the recipe's layouts and buttons, `admit-unfit.ts` refuses a login
or sends its page for repair, `admit-list.ts` chooses the click on a chooser's
list, and `admit-ready.ts` reads the start path and asks for a re-prompt's
master password. `admit-attempt.ts` makes the login's record and waits for
nothing, so the last checks still hold when `admit-start.ts` registers it.

One step of a login is run by `run-steps.ts`, which owns the order of its waits,
checks and records. `step-values.ts` reads a fill's vault values into an object
that `run-steps.ts` creates and clears in one `finally`. `step-delivery.ts`
sends the operation without waiting for anything first, so the checks just
before it still hold. `step-reply.ts` acts on the page's answer, as
`step-reply-policy.ts` reads it.

Address tabs explicitly by `tabId`, frames by `frameId`, and documents by
`documentId`. Never select the target by whichever tab happens to be active. Use
declarative content scripts/host permissions and browser events, not a popup or
focus event as the execution trigger. The one exception is a choice the user
makes in the toolbar popup: it restarts only the one recorded document that was
refused for several matches, through `login.reconnect`
([ADR 0021](adr/0021-account-choice-outside-settings.md)). A vault check after a
page with a recipe found no matching item likewise reconnects only that refused
document, once the check applied a new snapshot within ten seconds
([ADR 0025](adr/0025-automatic-vault-sync.md#after-no-item-matches)). A static
content script runs on every HTTP(S) page and frame; the background admits
documents with host access on hostnames Pateat runs on (an exclusion rule pauses
rather than refuses, ADR 0062, as a site the allowed sites leave out does, ADR
0077) and needs a cached recipe for the exact origin before any policy or vault
access ([ADR 0009](adr/0009-install-time-https-site-access.md)). On an `http:`
page only a vault URI saved with an explicit `http://` scheme matches, so only
those items can be chosen, counted or trigger generation there
([ADR 0050](adr/0050-http-pages-for-http-items.md)). A frame also needs the
tab's page admitted, and its account must match the tab's URL as well as the
frame's ([ADR 0017](adr/0017-login-forms-in-frames.md)). The exception is recipe
generation: a page on whose path no recipe starts, the tab's own or a frame of
it that shows in the tab's page and whose item matches the tab's URL too
([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)), that shows a login
field within 10 seconds of loading, or of a same-document URL change after that
window closed (owner,
[amendment of 2026-10-24](adr/0016-recipe-generation-trigger.md#amendment-2026-10-24-a-same-document-url-change-is-a-new-page)),
or later in place without a URL change, once per path of the document (owner,
[amendment of 2026-11-04](adr/0016-recipe-generation-trigger.md#amendment-2026-11-04-a-form-shown-in-place-later-is-sent-once-per-path)),
and has a vault URI match is observed and sent, and not again within 10 minutes
per origin and path once a request for it reached the model, unless the tab
holds an attempt record other than an account switch on that origin
([ADR 0016](adr/0016-recipe-generation-trigger.md)). A recipe's first page that
lists no accounts carries `signedIn`: whether a signed-in marker learned by the
origin's recipes or a URI-matching item's username shows in its header or
navigation (ADR 0029's E1 and E2), or true when the page is generated
automatically in a tab that holds its own `authenticated` login; only the flag
leaves the device. A page sent as a verification of an item that signs in only
through another site also carries `signsInElsewhere`, which keeps a plan of
custom fields alone from being stored as `sign-in`. Generation answers each
page's kind, stored on the recipe as `pageKind` (`sign-in`, `confirm` or
`unclear`); a recipe that is not `sign-in` never starts a login, never counts as
a logout, is never filled while a tab asks, and its path is not sent again
([ADR 0035](adr/0035-page-kinds-per-site.md)). A page that shows no login field
once its DOM has been quiet for a second, or 5 seconds after the content script
starts waiting
([ADR 0057](adr/0057-decide-no-input-pages-when-the-dom-is-quiet.md)), is sent
instead, without slots, only when its URL names another path of its site, or its
top page as an absolute URL, in a query value and it asks no secret answer
([ADR 0035](adr/0035-page-kinds-per-site.md)), and a cached entry recipe on a
page's path is pressed: one click on a same-site link or a button in the top
document, then the tab's next page is checked
([ADR 0031](adr/0031-sign-in-entry-pages.md); see
[Declarative recipes and AI](#declarative-recipes-and-ai)).

The page watch observes every node, text and attribute change in the document
and its shadow trees, since any attribute can change a target's name, as
`aria-label` or a label's `for` do, or, through the page's CSS selectors,
whether it shows. Its first-step checks stay limited to one per 100 ms. The
pending one-second quiet wait counts only node and text changes and changes of
the attributes that can change whether a target matches, shows or accepts input
(`quietAttributes` in `page/quiet.ts`, such as `class`, `style`, `hidden` or
`value`, without a namespace), as ADR 0057 defines a DOM change (note of
2026-11-12): a page whose only movement is an attribute animation, as an SVG's
`transform` or a progress bar's `aria-valuenow` each frame, is still decided
after a quiet second rather than at the five-second cap. The looks for a sign-in
input shown later, in place or after a same-document URL change, read the page
at most once per frame and once per 100 ms too, and watch the shadow trees they
find.

A page that shows no input but an enabled button naming a passkey or security
key, not a registration, is decided in the same wait (ADR 0057) and sent with
`passkeyOnly: true` and no slots, only when one of the URI-matching items holds
a discoverable, usable passkey for the page's RP ID; its recipe has only the
`passkey` route, so a password-only item never presses the button
([ADR 0053](adr/0053-passkey-only-generation.md)). Beside a sign-in entry the
button is used only when every matching item holds such a passkey, since the
page's recipe is shared; otherwise the entry is handled as without it (owner,
2026-10-19 22:44 UTC). Beside a list of accounts the page is sent as a list,
whose observation carries the button, and the answer's `passkeyButton`, asked
for only when the list shows such a button, becomes the chooser layout's
`passkey` route: on the list, an account whose item holds a
discoverable passkey presses it, and any other takes the list
([ADR 0079](adr/0079-passkey-button-beside-an-account-list.md)). A list by names
that names no matching item and shows no control for another account is sent for
its button alone. A conditional passkey request alone sends nothing, and the
page right after a submitted sign-in form is not sent: a form with a password
input or a code input marked `one-time-code`, or a page Pateat answered a
passkey request for, whatever the sign-in method
([ADR 0028, amended 2026-11-08](adr/0028-account-chooser-login-pages.md#amendment-2026-11-08-the-page-after-any-sign-in)).
The request also offers one slot per custom field a matching item allows (Text,
Hidden, or Linked with an allowed source), named by field name and position,
under an opaque ID such as `custom-1`
([ADR 0027](adr/0027-per-account-login-routes.md)). The authenticator code is
offered only for a page with a code field, and not where the page says that its
code was sent to the person (`codeSent`, `slotsForPage`;
[ADR 0027 amendment of 2026-12-24](adr/0027-per-account-login-routes.md#amendment-2026-12-24-no-authenticator-code-for-a-sent-code)).
A field named `SSO` or `SSO <number>` (`isSsoFieldName`: after NFKC
normalization, ignoring surrounding white space and letter case) is never
offered, read for a shape, bound to a slot or used as a personal detail, and a
Linked field that reads one is never offered; a saved binding that names such a
field refuses `sso-field` before any fill, a template or generated slot map that
names one is passed over and refuses `sso-field` when no other fits, and a
`password` variant with such a binding is passed over for the next
([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md)). Just before
sending, it reads the matching items' usernames and the values of Text fields
and of Linked fields that read the username or a Text field for their shape,
each sent only when all items agree. A list of accounts is sent with no slots or
shapes at all, and a sign-in entry page without slots; both have the matching
items' usernames hidden as every page sent does (owner, 2026-10-23 11:48 UTC;
[ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-10-23-sent-without-slots),
[ADR 0031](adr/0031-sign-in-entry-pages.md#amendment-2026-10-23-the-matching-items-usernames-are-hidden)).
The returned recipe enters the recipe cache and starts at once:
`login.reconnect` asks every tab's page still tracked on that origin and path
that holds no login to announce again. That covers the page that was sent and a
page refused for want of a recipe while the request was in flight, such as one
that replaced it in its tab or the same page in another tab. A generated recipe
the chosen item cannot run is revoked and its page generated in the same visit
([ADR 0058](adr/0058-automatic-recipe-removal.md#a-a-recipe-the-chosen-item-cannot-run)):
when a new login's plan on the tab's own page, at the recipe's first step,
refuses for the item's facts, and the item holds a discoverable passkey the
recipe has no button for or a password none of its variants fills (a
passkey-only recipe, or since 2026-11-17 a layout learned on a one-time-code
page that asks for the code alone,
[ADR 0058 amendment](adr/0058-automatic-recipe-removal.md#amendment-2026-11-17-a-route-that-fills-no-password),
which is claimed only while the page shows a writable password input outside a
one-time-code or new-password form and is otherwise `not-due` with `no-form`),
the page waits as for a generation. The worker records the revocation in
`pateat.recipe-replacements.v1`, at most once per recipe ID in 30 days per
service and device, sends `PUT /v1/recipes/:recipeId` with `state: "revoked"`
and pulls recipes only. The document then announces again and is offered as a
page where no recipe starts, or is refused as before when the recipe was not
revoked or is still cached. This never happens in a frame, for a resumed login,
while the tab asks, after an account switch, on a chooser's list, for a login
that starts at a later step, or while a login of the recipe runs or is watched.
After a recipe's final `advance` step, a page that has loaded and shows a
password, username or email input for a slot the recipe does not fill yet, on
one path for a second, is sent once per step with the revision it continues; the
running login takes the continued revision over when it only appends steps and
still resolves to the login's account, and runs the new steps
([ADR 0018](adr/0018-recipe-generation-route.md#continuing-after-an-advance));
so is the page after a learned `password` handler's click that follows that step
([ADR 0048](adr/0048-password-method-button.md)). A final `advance` click whose
button stays disabled while a password input opens in its form is not waited
out: its page is sent once with `base.replacesLast`, and the login takes over
the revision whose page's password fill and click on the same button replace
that click, at the same plan step
([ADR 0018](adr/0018-recipe-generation-route.md#replacing-a-disabled-final-advance)).
Any other page that an effect step leads to and no check explains is sent to be
judged, which can learn a signed-in marker, a second-factor handler or a button
that goes on to the password
([ADR 0018](adr/0018-recipe-generation-route.md),
[ADR 0027](adr/0027-per-account-login-routes.md), ADR 0048; see below). A
judgement, continuation or repair that changes the recipe pulls recipes only;
settings wait for the next full sync, since a settings write would stop the
login the page belongs to. Inactive, frozen, discarded, and navigated documents
are different states; only live documents can execute.

Do not inject `chrome-extension://` iframes, automatic overlays or unlock
windows into the flow. There is no page UI; use an icon badge, the toolbar popup
and manually opened settings. The one extension window is the passkey chooser of
[ADR 0021](adr/0021-account-choice-outside-settings.md), opened for a pending
request from a focused page, with several matches or for any match while
automatic login of the site is paused
([ADR 0062](adr/0062-log-in-again-after-a-logout.md)), and never in incognito.
Do not attach our own debugger in normal operation. Another installed extension
can still inject a conflicting frame; coexistence requires an explicit
compatibility test and documented settings.

Each login is an attempt state machine (`loginAttemptMachine`): detected ->
ready -> executing -> submit-intent -> awaiting-result or reconciling ->
authenticated or blocked, with retryable after a failure that changed nothing.
Records are kept per tab and origin
([ADR 0022](adr/0022-login-attempts-per-tab-and-origin.md)). One writer owns an
attempt, and a tab runs one attempt across all of its frames; other tabs can
progress independently. Revalidate origin, account binding, target elements, and
document immediately before each fill or click. Expire late AI results after
navigation and cancel outstanding work. Synthetic events and lack of trusted
user activation may limit some sites. An attempt starts when a recipe's first
step, that of its start-page `passkey` route or of any of its `password`
variants, is ready on the page, including after a same-document URL change, and
each later fill or click waits a bounded time for its elements
([ADR 0013](adr/0013-service-held-recipes-and-settings.md#recipe-lookup)). When
no recipe's first step is ready, a login may start at a later `fill` step of a
`password` variant on the page's path that fills more than a one-time code,
while the page shows no other visible writable username or email input and no
signed-in marker of the recipe proves a sign-in; the start page's passkey button
showing beside it does not count as a first step, and an account whose route is
that button presses it as on the first page. A `fill` step, first or later, that
fills a password together with an account identifier may also start with its
password fields alone, as on a sign-in form that shows only its password input
for an account the site remembers, unless an input it drops shows writable,
another text input shares the password's form or the form is marked
`new-password`; the same step shown whole goes first. A step from which a login
would type a password or a one-time code and no account identifier (readiness
`alone`), a layout's first step included, is no start while its form also shows
an empty input for one before the field, so a layout learned on a page that
remembered the account does not run on the site's full form, also when a passkey
button the account cannot use announced the page; the page is then sent for a
layout that types both, unless another layout starts there. A login of an item
with a discoverable passkey still starts there while the page shows a passkey
button to press instead of the password (`orPasskey`), and never types the
password beside the empty input
([ADR 0049 amendment of 2026-12-25](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).
A login starts at the earliest later step of the variant chosen for the account,
presses as a first-step login does, answers a page's own passkey request on that
step's page, and never starts in a chooser's branches. Later steps of two
recipes start nothing. Such a step counts as a first step for logout, watch and
stopped-login detection and keeps the page from being sent for generation
([ADR 0049](adr/0049-start-at-a-later-step.md)).
A page that shows a recipe's `passkey` handler's element (its readiness
`handler`) and none of the origin's first or later steps, with no writable text
input (else the handler misses `text-input`), is announced as `start` with
`handler: passkey`; the worker looks its recipes up by path (`handlers`), and in
the tab's top document of a tab with no login record of the origin, while one
recipe's handler shows and no signed-in marker of the origin's recipes does,
starts a `password` login whose plan is the variant's steps, never run, and the
handler's press (`startStep` at that press, `handlers` holding the handler from
there, `startHandler` naming it). It is planned without the first page's passkey
button (`handlerStart` of `planFor`), among the recipe's layouts whose handler
shows, and the item must hold a passkey for the page but none of the values the
variant fills, so an item without a password starts too. The press is sent with
the item's username, compared just before it (`pressShowsOther`, also with a
read-only field beside the button that shows the account), and with no
account switch: another account ends it `wrong-account` with nothing pressed.
The page's passkey request is answered with the item's passkey. After a finished
login such a page counts as a logout, unless a signed-in marker shows on it too
([ADR 0049 amendment of 2027-01-01](adr/0049-start-at-a-later-step.md#amendment-2027-01-01-a-handler-beside-a-signed-in-marker));
it never ends a watched or stopped one. A
ready handler does not hold back the offers of a page without inputs, so a page
whose start is refused is offered as before
([ADR 0049 amendment of 2026-12-19](adr/0049-start-at-a-later-step.md#amendment-2026-12-19-a-start-at-a-passkey-handler)).
A handler whose button a step of the recipe also clicks on that path, as JAL's
「ログイン」, starts a login, or is entered by a running one, only on a page
whose heading names the passkey and that has no field but a read-only one with a
value
([its amendment of 2026-12-26](adr/0049-start-at-a-later-step.md#amendment-2026-12-26-a-passkey-page-whose-button-the-form-also-has)).
A `sent-code` or `totp` handler starts a login the same way
(`handler: sent-code` or `totp`), whose plan is the handler's fill and its
button's click. Its field must be empty on a page whose words name that code's
source and nothing other than a sign-in that the code approves
(`codeApprovesOther`), with no other text input and no amount on the page; a
sentence far from the field or beside other elements in one parent does not
count here
([ADR 0027 amendment of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-sentence-far-from-the-codes-field)).
A step on the same input does not count as shown. The item must make a code for
`totp`; for `sent-code` a paired service must be there, the wait is registered
just before the fill, and a signed-in marker does not stop the start. Nor does a
marker alone end the login: the settled page's sign-in state does, in which the
code field it started at, while it shows, counts as a code page
(`asksCodeAgain`). The first fill also compares the page's header and
navigation, and reads the page again as at the start, as the press after it does
(`codeStart`; `code-page`, `code-unnamed`). For 10 minutes from its start, and
again from its end, no other login starts by itself at a
code page of the site (`code-start.ts`, session storage), at a first step that
types an authenticator app's code alone included
([ADR 0049 amendment of 2026-12-24](adr/0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler)).
A login that starts at such a first step holds the site too, and its page is
read again before the fill and the press (`codeStart` `step-totp`;
[amendment of 2027-01-01](adr/0049-start-at-a-later-step.md#amendment-2027-01-01-a-first-step-that-types-the-code-alone)).
On a code page the recipe does not know, but where a login could start at such a
handler (`start` in `login.document.code-field`), the worker registers the
mailed code's wait and asks the judge about the page with `direct`, as no step
of a sign-in led there. That question has instructions, a response format and
kept judgements of its own, and adds only a `sent-code` or `totp` handler. The
worker then pulls the recipes and has the document announce itself again
(`login.reconnect` with `settle`, answered once the document asks for no start
any more), so the login starts there and takes the wait over
(`runtime/code-learn.ts`, `takeStartWait`); a wait left by then ends. It asks
once per document and path, only where the origin has one recipe for the page
and no login of the origin is on record in the tab
([ADR 0049 amendment of 2026-12-25](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-code-page-learned-when-it-opens)).
The browser-provided `sender.url` keeps a document's load URL, so the executor
takes a top-level document's current path from the tab's committed URL. A frame
announces its own current URL, which counts only on the origin the browser named
(`senderNow`,
[ADR 0086 amendment of 2026-12-25](adr/0086-logins-in-frames-like-top-pages.md#amendment-2026-12-25-a-frame-that-changes-its-url-in-place)).
The vault match for generation (`generationSlotsFor`) uses that URL too, on a
first page as on the page after an `advance` step.

A preparing fill (`prepare`) enters its inputs in order, one rendered frame of
the page apart (one task on a hidden page; `nextFrame` in `src/page/frames.ts`,
[ADR 0082](adr/0082-waits-on-signals.md)) so the page's handlers for one field
run before the next. A field that already holds its value, as a password field
filled earlier holds it behind its mask, is left as it is, with no focus, key or
event (owner decision, 2026-10-18, after a Cloudflare login filled fields that
already held the values again), except a login's password or Hidden value in a
password input, which gets focus and then blur alone, so that a page that
encodes it as the field is left does so (below). Leaving a field as it is is a
known limit for a page that keeps its own copy of a value and never saw one the
browser restored without an event, or one an earlier fill typed but stopped
before `change` and blur, which may then
submit it empty. Any other field is typed as a keyboard would type it: focus
without scrolling, which blurs the field before; a field that already holds text
is cleared first (`beforeinput` and `input` of type `deleteContentBackward`);
then each character, one task apart, so the page's handlers for it and their
microtasks run first (no timer, which Chrome throttles on a hidden page to a
second, or to a minute after five minutes hidden), as `keydown` and `keypress`
naming its key (no `keypress` for a control character), `beforeinput`, the
character appended through the native `HTMLInputElement` value setter (so a
framework that tracks the value, such as React, sees a change; a number input
gets the characters typed so far, as Chrome empties one that is not yet a
number, such as `1.`), `input` (an `InputEvent` of type `insertText` with the
character as its data) and `keyup`; then `change`, and blur unless the page
moved focus elsewhere. Chrome moves focus without sending the page `focus`,
`focusin`, `blur` or `focusout` while the page does not have focus
(`document.hasFocus()` is false), because its window is not the focused one, as
when the person works in another application during a login, or its tab is in
the background; then the fill sends them itself, in Chrome's order and naming
the other element as `relatedTarget`, so a page that reads a field only on blur
still sees the value (`src/page/focus.ts`, owner, 2026-10-17 04:41 UTC), and so
does a press's focus. Those events are a known limit too: the element that had
focus already got Chrome's `blur` when the page lost focus, so it gets a second
one, and the element left focused gets Chrome's `focus` again when the person
returns; a focus move the page's own handler makes for one Pateat's own move
sent gets no events. While a fill types, a focus move the page makes itself, as
one that goes to the next field once a field is full, gets its events the same
way right after the event or the wait it was made in, except one into another
frame from a page that had focus, whose events Chrome sent: without them a bank
that encodes each field as it is left kept the typed value, which Pateat then
submitted (found while tracing
[#1325](https://github.com/risu729/pateat/issues/1325)). Key events carry Shift
for the characters a US layout types with it. A page that cancels a character's
`keydown`, `keypress` or `beforeinput` keeps it out, as a browser does. One more
wait follows the last character, 25 ms on a shown page and one task on a hidden
one (a framework writes a key it cancelled only once its handlers ran; a set
time still to be replaced,
[ADR 0082](adr/0082-waits-on-signals.md#still-to-replace)); then the fill stops
as `fill-rejected` without `change`, blur or a click, so a value the page
changed is never submitted, when the input does not hold the value after a
cancelled event, or holds a value of another length. Since 2026-10-13, when a
bank's password field held one character fewer than the typed value with no
event cancelled and the login was sent and rejected, the length is checked after
every typing. A value of the same length is kept when no key was cancelled and
each character only changed case or between full-width and half-width, or became
a mask symbol (`*`, `＊`, `∗`, `•`, `●`, `○`, `◦`, `·`, `∙`, `・`, `･`), as a
page that masks or upper-cases what is typed leaves it; any other substitution
or reordering, such as `1234` into `1235`, is refused (owner, 2026-11-08 06:57
UTC,
[ADR 0010 amendment](adr/0010-inference-field-hints.md#amendment-2026-11-08-same-length-rewrites-only-change-case-width-or-mask)).
One exception: when a login's fill types a whole password or Hidden value into
an input of type `password`, any other value of the same length is kept too if
no key was cancelled and the input held exactly the typed value as it was first
left after the last character, by the page or by Pateat, as a bank's page that
encodes a password as its field is left does (owner, 2026-12-24 14:37 UTC,
[#1325](https://github.com/risu729/pateat/issues/1325)). A rewrite before the
field is left, and one that changes the value again between the two checks, stay
refused, as does any in another kind of field, a code, a card's value, a
secret's chosen characters or a confirmation page's fill
([ADR 0010 amendment](adr/0010-inference-field-hints.md#amendment-2026-12-24-a-password-the-page-encodes-as-its-field-is-left)).
Since the owner's decision on 2026-11-07 at 03:45 UTC, a value changed only by
inserting ASCII spaces (U+0020) and hyphen-minus (U+002D) is kept too: removing
only the inserted characters must give exactly the typed value, with its
original characters and separators preserved in order. Each insertion sits
between two of the typed characters, never before the first or after the last,
and a number input gets no insertion, since there a hyphen only changes the
number. The rule covers every typed field, password and code fields included; a
one-character value, such as a digit of a split code, has nothing between to
take an insertion. The held value, including insertions, must still fit
`maxlength`. Other inserted punctuation gets no exception. This exact comparison
uses raw characters, so an inserted fullwidth space or hyphen cannot become an
allowed separator through width folding
([ADR 0010 amendment](adr/0010-inference-field-hints.md#amendment-2026-11-07-values-formatted-with-inserted-separators)).
A value the page rewrote between full-width and half-width characters, as an
address form turns `１－２－３` into `1-2-3` or a kana field turns `ガ` into
`ｶﾞ`, is kept whatever its length, and also after a cancelled key, as when the
page writes the rewritten character itself (owner, 2026-10-18 02:07 UTC), unless
it no longer fits the field's `maxlength`. The held value and the typed one are
compared with their full-width and half-width forms (U+3000 and U+FF01 to
U+FFEF) folded as Unicode NFKC folds them and then composed, so `ｶﾞ` matches
`ガ`; other compatibility characters, such as `①` or `…`, are not folded, so a
page that rewrites one into characters of another length is still refused. Until
then such a value was refused as `fill-rejected` whenever its length changed or
a key was cancelled. A rewrite the fold does not cover, such as hiragana into
katakana or `-` into `ー`, is refused. The same acceptance checks run again one
wait after `change` and blur, whose handlers may rewrite the value, and a fill
refused then has sent both; a field emptied then, as by a form that switches to
other fields, is left to the checks before the click. A page that cancels the
clearing `beforeinput` and does not clear the field itself by that wait refuses
the value the same way before any character is typed. A code split into
one-digit inputs gets the same per digit, a frame apart. Typed keys are only a
value's characters, so a page's Enter handler does not run. Each field's scope
checks, and a split code's per-digit checks, run after the wait before it and
again after each wait of its typing, including the waits after its last
character; a typing they stop leaves the characters typed so far in the field
and fails the step, so nothing is clicked, unless the code watch of
[ADR 0027](adr/0027-per-account-login-routes.md) saw the page take the code, as
a page that replaces its form once the last digit is in does: that ends as
`submitted`. The 500 ms check of [ADR 0010](adr/0010-inference-field-hints.md)
follows the last field. A fill that advances or submits through the page's own
event sets the value and sends that one `input` or `change` event alone, with no
focus, keys or blur that could run its effect again. Known limits: the events
are not trusted (`isTrusted` is false), so a page that checks that, or opens a
software keyboard on focus, can still refuse a fill (a read-only field on a
page's software keyboard is typed by pressing its keys instead,
[ADR 0067](adr/0067-software-keyboard-entry.md))
(`chrome.debugger` is the only extension API that sends trusted events, and the
rule above keeps Pateat's own debugger detached); no `compositionstart`,
`compositionupdate` or `compositionend` events are sent, so a page that takes a
value only when an input method's composition ends gets none (read from the
code; no such page has been seen); key events name the key and Chrome's
`keyCode` that a US layout types the character with, as
`{ key: "@", code: "Digit2", keyCode: 50, shiftKey: true }`, whatever the
person's own layout, and a character no US key types, such as `é`, gets an empty
`code` and `keyCode` 0 (owner, 2026-10-17 04:41 UTC, which added the symbols); a
frame Chrome does not render while its document reads as shown, as an off-screen
one, gets no animation frame, so each wait for its next frame ends at its 100 ms
bound instead; a page that writes the field from its own timer after each key
may drop characters, and its fill then stops at the check after typing, while
one that keeps its own copy of the value from such a timer may hold another
value while the field passes that check, and the copy is submitted (a page's
zero-delay timer runs before the next character only when Chrome queues it
first, which it does not once it clamps nested timers to 4 ms); and a page that
submits on its own from a key or blur handler of a preparing fill is not watched
for, so the click after the 500 ms check still runs if its button stays
clickable. Before 2026-10-13 a preparing fill sent only `input` and `change`
after the setter, in one task; that day a bank page showed its required-field
error under its filled fields. Until later that day it then set the whole value
at once between bare key events, as Bitwarden's autofill does; the same page's
React inputs kept their state empty after that (a dummy-value probe in the
owner's Chrome), and took each value when it was typed a character at a time.
Characters were 25 ms apart, about 0.5 s for a username and a password, until
the owner chose one task apart that day (2026-10-13), for speed: a character the
page drops from the field still stops the fill before the click. Fields are not
typed at the same time: only one input has focus, and typing two at once would
move focus, and run the page's blur and focus checks, at every character; one
task apart, a field's characters take a few milliseconds, so typing the fields
in turn costs little (owner, 2026-10-13).

When the wait for the next click then finds its button shown but disabled, the
last input of that fill, if it took an identifier, gets focus again and its last
character is deleted and typed again, once per fill, for a page that takes a
value only while its input keeps the focus, as Apple Account's sign-in does
([#2554](https://github.com/risu729/pateat/issues/2554)). An input that has the
focus by then is left alone if the person used the page since its typing began,
or if it had the focus and the value before the fill; otherwise the page focused
it, as Apple's does with each error it shows
([#2709](https://github.com/risu729/pateat/issues/2709)). A secret, a value that
fills its `maxlength` and one the page shows signs of submitting by itself are
never typed again. The input keeps the focus until the button is enabled, or for
at most 1.5 s, and is then left with a `change` and a blur, unless the person
used the page meanwhile (`src/login/content-retype.ts`,
[ADR 0010 amendment](adr/0010-inference-field-hints.md#amendment-2026-12-30-a-button-enabled-only-while-the-input-has-focus)).

An identifier split over several inputs
([ADR 0089](adr/0089-identifiers-split-over-several-inputs.md), owner,
2026-11-21 19:00 UTC), as a customer number in three boxes, is one fill field
whose `target` names the first input and whose `split` names each part's
`maxlength`. Its rule is its own, apart from a code split into one-digit inputs:
2 to 6 shown, writable `text` or `tel` inputs side by side among their form's
text-like inputs, named (by `name`, else `id`) as one stem and the numbers 1, 2,
3… in order, each with a `maxlength` of 2 to 8 (`src/page/split-identifier.ts`).
The worker splits the value just after its vault read: in NFKC, without spaces
and hyphens, each part but the last exactly its length and the last the rest, 1
character up to its length; a value that does not fit is never sent, and the
login ends `challenge` with the cause `identifier-unfit`. The content script
finds the other parts from the first by the same rule and fills nothing unless
their number and each `maxlength` are the recipe's (`split-mismatch`) and every
part fits; then it types each part in turn, a frame apart, with the field's
checks after every wait and each part still in the group, and the 500 ms check
reads every part. A form without a button is submitted by Enter in the last part
([ADR 0064](adr/0064-enter-in-a-form-without-a-button.md)). A passive fill (ADR
0035) treats every part as the field's input: a kept value or the person's edit
in any part keeps the whole field, and a destination change gives every
untouched part back its value. A confirmation fill's value that does not fit
stops the fill before the step is sent. Only a group that names an identifier is
marked in the page's description, and a marked part is never a code input
(`isCodeField`).

Chosen characters of a secret
([ADR 0091](adr/0091-chosen-characters-of-a-secret.md), owner, 2026-12-09 16:25
UTC), as a bank that asks for the 1st, 2nd and 8th characters of a password, are
one fill field whose `target` names the first input and whose `characters` says
how many inputs there are (2 to 4). A group is 2 to 4 shown, writable `password`
or `tel` inputs of `maxlength` 1, or shown, enabled selects of one-character
options, in one form, named as one stem and the numbers 1, 2, 3… in order, each
with exactly one position read from its own texts and its own area (`1st` to
`20th`, `first` to `twentieth`, `character N`, `letter N`, `N文字目`, `N桁目`;
`src/page/chosen-characters.ts`, `src/page/ordinal.ts`). The positions must
differ and increase, and no member is marked `one-time-code`. When the page is
read to find groups, the positions must also not be exactly 1 to n, which is a
whole value's boxes; a login that fills a recipe field with `characters` accepts
them, and the worker's bound below still keeps the whole value from the page. A
member is never a code input. The page's description marks each member
`characters: { group, member, of }` and never sends a position; the first
member's label is the sentence above the group. The worker keeps the value for
the operation and sends the page an empty value in its place. The content script
finds the group again (`characters-mismatch` when it finds none from the first
input, or one of another size than the recipe's), reads the positions and sends
only them to the worker (`login.characters`). The worker checks them against the
running operation and the value (2 to 4 distinct, increasing positions of 1 to
20, fewer than the value's characters, none past its end) and answers only those
characters, once, and only for a password or Hidden field; a refusal fills
nothing and presses nothing (`value-mismatch`, `characters-refused`). The
content script then types each character a frame apart, or chooses the select's
one matching option, and clears the characters however the step ends. A request
from the operation's own document uses up its field even when it is malformed,
so the fill then fails `characters-refused`. A step that was given characters is
never retried in the same visit: a page that clears its inputs as it loads ends
it at once as cancelled (`form-changed`), with no reconciling, when no keypad
key was pressed; after a key press it reconciles, as any emptied fill does, and
is not retried. Nothing about the positions is kept across pages, and no log
holds a position, a length or a character. While a page shows a group, marked or
not, and also one asking for positions 1 to n, its description carries no title,
heading, header or nearby text that names a position (`mentionsPosition`: an
ordinal, or a numbered character, letter or digit such as
`Characters 2, 5 and 8` or `Character #3`), and no member keeps a label,
placeholder or description that names one. A fill-only login, a sign-in fill, a
confirmation fill and the popup's **Fill** never fill such a field.

An input whose page cancels the `keydown` of every character, or keeps it
read-only, takes its value from the page's software keyboard, one press per
character, whatever the value, the input's type and the fill are (`typeOrPress`,
[ADR 0067](adr/0067-software-keyboard-entry.md#amendment-2026-12-31-any-value-in-any-input-whose-page-cancels-every-key)).
In a login, a comparison with the shown account that was left to the click is
made before the first key, once the page has settled, and the worker is told of
the first press. A fill the person did not start (a fill-only login, a sign-in
fill, a confirmation fill) presses keys for the same fields of a page at most
once in 10 minutes in a tab (`mayPressKeys`), since the page may submit at the
last one. A read-only input counts as writable only while the page has a
software keyboard for it (`takesCharacters`).

Native inputs and buttons must not match the browser's `:disabled` pseudo-class
before being filled, entered through a software keypad or clicked. A disabled
fieldset disables its descendants too, except controls inside its first legend,
as HTML defines. Selects use the same enabled-state rule, and so do a software
keypad's keys and the read-only field they enter, the sign-in state's reading of
fields and forms, and the page observation's disabled fields: a control's own
`disabled` property misses a disabled fieldset. Visibility, input read-only
state and the existing click restrictions still apply.

MV3 workers can stop. Persist only resumable metadata, never an instruction to
blindly replay a submit. Input and change handlers can submit without a click.
Declare whether a fill prepares fields, advances a flow or submits it; an
input-triggered advance or submission uses one explicit event and initially one
field. Record intent before any field mutation or event, including preparation
fills. An acknowledgement proves local execution, not remote acceptance. After
interruption around a fill or click, observe the current page and reconcile the
outcome before another attempt. An uncertain fill must not be repeated merely
because the original fields remain visible. Only a confirmed failure before
mutation can permit a bounded retry. Never use an observation timeout to fall
back from an input-triggered submission to a click. Recipes for ordinary click
flows must explicitly describe tested preparation behavior. Exactly-once effects
at a remote website cannot be guaranteed by local state alone. Apply a finite
retry budget per attempt, with a terminal outcome for lockout risk. The
submission budget reserves each executor effect before delivery; only a
validated failure proving that the current operation made no mutation can
release its reservation. A fill whose operation no longer validates just before
the worker reads its values (`operation-invalid`, as when it expired while its
authorization was read, or with the reason `vault-replaced` when the vault
changed since its check) never reached the page, so it is such a failure and is
tried again. A separate retry budget still applies: a failure that changed
nothing on the page (`retryable`) is tried again from the same step at most
twice, and a spent budget ends the attempt `blocked` with `retry-limit`. A TOTP
code's click after the code is in, a `totp` handler's or a route step's, is
never retried, since a late click could submit an expired code; its failure ends
the attempt `retry-limit` at once (ADR 0027). Initiated or possibly initiated
effects remain counted, not proven server requests: one page handler can itself
issue more than one request. Each fill step writes only inputs inside one form
(or only inputs outside any form), and one input per field: when two of its
locators name the same input, the step fills nothing and fails
`structural-mismatch` (`fields-shared`). A plan's click is in the same form,
except a button outside every form for the fields of the page's only password
form when that form lists no button of its own, no field outside every form is
described and the button comes right after that form's last described element
(`besideForm` in `packages/inference/src/plan/page.ts`, owner's choice
2026-10-23; since 2026-11-07 other buttons outside every form may follow it).
Where the values go is checked in the page, as the browser would submit the
form: before a fill step writes into a form, the form's `action` attribute, and
before a click on a submit button or image input, that control's `formaction`
attribute or else its form's `action`, resolved against the document's base URL
(so a `<base href>` counts; an empty or missing value is the document's URL),
must have the document's own origin, or be allowed by the background
([ADR 0051](adr/0051-form-destinations-by-item-uri-match.md)). The content
script sends only an HTTP(S) destination on another origin to the background
(`login.destination.check`, with the attempt's token and current operation),
which allows it only on the document's site, through HTTPS unless the document
is HTTP, at an admitted site, and when the login's item matches the
destination's full URL by its static allowed origins or a live Bitwarden URI
match under its own match detection, as a frame's tab is checked (ADR 0017). Any
other destination, a `data:` or `vbscript:` URL, or a value that does not parse,
refuses the step with `form-off-origin` before anything is written or clicked;
when the settings could not be read or the item's rules could not be evaluated
now, the detail is `form-destination-unchecked`. The destinations are read again
after the background's answers, and one that changed fails the step as
`form-changed`. The popup's personal-detail Fill and its continuation after a
master password prompt apply the same destination policy before typing: every
field's form and every submitter of the field's form, including the shown
handler button, is checked with its override, image inputs too, since a pressed
Enter submits through the form's default button even when it is hidden, and the
person may submit the form where Pateat does not press. A short-lived,
memory-only fill grant binds the check to the exact offer, login account,
document, frame, token, targets, settings revision and vault snapshot; it
expires after the step wait and is removed when the fill answers. The background
rechecks that scope after asynchronous work and matches destinations using the
login item, never the card or identity item supplying the detail. The content
script rechecks the authorized destinations and target identities after
authorization, around choosing a radio, between split fields and while typing. A
changed or unchecked destination fills nothing further. This does not intercept
a person's later submission or constrain JavaScript running in the receiving
page. A `javascript:` destination is allowed (owner's decision, 2026-10-18 04:19
UTC): submitting to it navigates nowhere and sends no request of its own, and
legacy forms such as `<form action="javascript:void(0)">` post the values from
their own handlers. Since 2026-11-21 the executor's click or Enter that submits
such a form runs the URL in the page's main world under the page's own content
security policy, exactly as a person's click does, where the content script's
isolated world's policy (`script-src 'self'`) refused it before
([script links](#declarative-recipes-and-ai);
[ADR 0051 amendment of 2026-11-21](adr/0051-form-destinations-by-item-uri-match.md#amendment-2026-11-21-a-javascript-destination-runs-under-the-pages-policy)).
So a form whose action alone signs in, such as `action="javascript:doLogin()"`,
logs in, and the URL's script can read the filled values, as it can after a
person's click. For a click, both the nearest link, button or input from the
clicked element up (or the element itself) and the control of a `<label>` around
it are checked, as either can submit a form. Injected markup could otherwise
choose the destination: a dangling `<form action="https://attacker.example/">`
makes the parser drop the page's own `<form>` start tag and take its inputs,
which then submit to that action. Only the destination's origin is checked, not
which `<form>` element holds the inputs, so a form the parser gives inputs
outside it, as in a legacy `<table>` layout, is filled when it submits to the
document's origin. A refused fill step is retried like any other failed fill and
then ends the attempt `retry-limit`; a refused click ends it
`structural-mismatch` and moves it to reconciling, as other failed clicks do. A
click on a control that does not submit a form, also one outside any form, is
not checked here; when the page's script then submits a form, the only check is
the one on that form's `action` made when a step filled inputs inside it, so an
action the script changes after the fill, or a form no step filled, is not
checked. This does not cover values the page's own script sends, such as with
`fetch` or `XMLHttpRequest`, whose relative URLs an injected `<base href>` can
also redirect, nor a same-origin path that redirects elsewhere or serves user
content. A provider password goes only into a password input, and a TOTP code
only into a one-time-code or short numeric input, or a text input without an
`autocomplete` token, whose `maxlength` is absent or 6 to 10 and whose
`inputmode` is absent, `text` or `numeric`, or a tel input without `maxlength`
([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md)) or with one over 10
([ADR 0027 amendment of 2026-12-26](adr/0027-per-account-login-routes.md#amendment-2026-12-26-a-tel-input-longer-than-a-code)),
or a number input,
which the service names only as a handler's code field the judge named (ADR 0027
amendments
[of 2026-11-07](adr/0027-per-account-login-routes.md#amendment-2026-11-07-code-inputs-the-judge-names-without-maxlength),
[of 2026-11-08](adr/0027-per-account-login-routes.md#amendment-2026-11-08-a-code-input-without-inputmode),
[of 2026-11-21](adr/0027-per-account-login-routes.md#amendment-2026-11-21-a-plain-code-input-with-a-maxlength)
and
[of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-number-input-as-the-judged-code-field)),
so no recipe the service plans places them in a search box; such an input takes
a code in a login only where the judge names it. A code also goes into 4 to 8
shown one-character text inputs of a form that asks for nothing else, letters
included (`page/code-boxes.ts`, ADR 0027 amendment
[of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-sent-code-with-letters-one-box-per-character)).
A Hidden custom field goes
only into a password or short numeric input, and a Linked custom field follows
the field it reads. On a `confirm` or `unclear` page a Hidden field also answers
a secret question in a text input, only while the input asks, as one whole
question, what the field is named after or its link stores (`hiddenAnswers` in
`packages/inference/src/plan/fit.ts`, `answerValue` in
`apps/extension/src/login/content-fill-form.ts`,
[ADR 0061, amended 2026-12-25](adr/0061-personal-details-during-a-login.md#amendment-2026-12-25-a-hidden-field-as-the-answer-on-a-verification-page)).
On a page that starts its layout, or a later page when no
earlier page of its route fills the password, a plan, generated or Clef's, fills
a custom field into a password input (for a sign-in, one that reads as the
account's plain password) only where one of the input's own texts names it or
the input is shaped for a PIN, and the account's password there otherwise
(`namedSecretSlots`,
[ADR 0035, amended 2026-11-23](adr/0035-page-kinds-per-site.md#amendment-2026-11-23-a-custom-field-in-a-sign-ins-password-input)).
A username or password never goes into an input marked
`autocomplete="one-time-code"` or one whose own label or placeholder names a
one-time code
([ADR 0029](adr/0029-local-sign-in-state.md#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator)):
a fill step's wait never counts such a field's
target on one as ready, and its fill refuses it, so a new login on a page that
swapped its sign-in form for a code form in place never types the account there
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-11-08-no-account-in-a-code-input)).
Before a fill step that writes a secret but not the username (a site that
remembers the account and asks only for the password), the background sends the
selected item's username to the content script with that one fill, and with the
press of a login that started at a `passkey` handler, which compares it,
ignoring case, just before the press with the account shown beside the button:
the rendered text of the button's nearest ancestor that shows an email address
or masked ID, up to the nearest form, fieldset, section, article, dialog, group
or region and never as far as `main` or the body, without the header,
navigation, contacts, footer, outputs, editable text and live regions, never an
input's value; and with the page's header, navigation and first headings
(`pressShowsOther`). While the page shows no identifier to compare with, a
`prepare` fill followed on its path by a click fills at once and the comparison
runs just before that click or Enter instead, after waiting for the document's
`load` (at most 5 seconds) if the page still shows none (Enter always waits so,
[ADR 0064](adr/0064-enter-in-a-form-without-a-button.md#amendment-2026-12-24-a-transparent-default-button)),
because a page can show the remembered account after its password field
(Duolingo, 2026-10-23); on another account the typed values are cleared and
nothing is pressed
([ADR 0049](adr/0049-start-at-a-later-step.md#amendment-2026-11-03-the-shown-account-checked-at-the-click)).
A fill-only login's, a software keyboard's or a code's fill, or one that may
submit by itself, first waits until the document has loaded and its DOM has not
changed for 1 second, for at most 5 seconds and until 2 seconds before the
operation expires; this wait and the switch's below count DOM changes as the
offer's quiet wait does, so an attribute animation alone does not hold them to 5
seconds. The content script compares the username with the account identifiers
shown in the form, or the page when there is no form, and the first eight
`h1`-`h3` headings; every element boundary but a `<wbr>` separates words, format
characters are left out (so `taro.yamada@<wbr>example.com` is one address), and
`mailto:` links, `<address>` and `<footer>` are skipped as contact addresses. An
unmasked address in a hidden or read-only input for an identifier (type `email`,
autocomplete `username` or `email`, or a name or ID with `user`, `mail`,
`login`, `account` or `ident`) counts too, as the form submits it: a form for a
remembered account may keep the address only there
([ADR 0049](adr/0049-start-at-a-later-step.md)). An input the person can type
into is never read. The username never leaves the content script or reaches
status. An email username is compared with shown email addresses. A username of
digits only is compared with masked IDs that show at least two characters
(`****1234`), and only on a step that fills a masked secret (`maskedSecret`: a
password, Hidden field, PIN, card number or card code; on a page after a login
also a secret answer), because a one-time-code
page usually shows the masked phone number the code was sent to. On such a step
it is also compared, without spaces, hyphens or leading zeros on either side,
with the 4 to 64 digits of a read-only input marked `autocomplete="username"`
that the page shows (`presence` visible), as a member number shown again above
the password (an agent's choice after
[#1676](https://github.com/risu729/pateat/issues/1676),
[ADR 0067](adr/0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value)).
A hidden or off-page input's number, which may be the site's own user ID, one
beside a software keyboard and one in an input the fill itself fills are not. If
comparable identifiers are shown and none fits (`myaccount@example.com` or
`****9999` shown while `my2@example.com` or `00001234` is selected), the step
fills nothing and the attempt ends `wrong-account` without a retry or a spent
submission. A masked value consistent with the username (`m***@example.com`,
`****1234`) proceeds, as does an item without a username, a username of another
kind (`taro99`) or a page that shows no comparable identifier. A masked number
that is not the account, such as a card number on a password page, still stops a
digits-only username: a known limitation. A recipe can name an `accountSwitch`
target: the control that switches to another account
(`{ "by": "text", "value": "Use another account" }`; text locators match link
text only here and in a signed-in marker; the recipe must not use it for a click
step, a handler, `rejection` or a signed-in marker). When the page shows another
account, nothing was submitted in the attempt, and that target matches exactly
one shown element that may be clicked by the one rule for a control for another
account (entry-like as ADR 0028 defines it, no address, masked text, four or
more digits or word for another action in its text, and its click reaches no
submit button of a form with a shown field;
[ADR 0078](adr/0078-the-pages-own-account-switch.md), which a list's `other`
button also follows), the background first records the attempt as
`account-switched` (blocked, no submission spent) and then has the content
script click it. The click happens only within 10 seconds, on the same path,
while the target still matches exactly that element; otherwise the record
becomes `wrong-account` and keeps holding that origin in the tab. After the
click, the tab's next document of that origin that reports ready starts a new
attempt instead of resuming, so a recipe that starts on the page the switch
leads to logs in, such as an email page at `/signin/id` after a password page at
`/signin/pwd` that showed `myaccount@example.com` (owner decision, 2026-10-11).
That attempt carries the switch and never clicks another: a page that still
shows another account ends it `wrong-account`. A recipe without the target
clicks the page's own control for another account instead, when exactly one
entry-like control outside page chrome has words for another account and passes
the same rule ([ADR 0078](adr/0078-the-pages-own-account-switch.md)). When the
target is missing or ambiguous, or no single such control shows, the attempt
ends `wrong-account` as above. A switch that changes the page in place, without
loading a new document, continues once the page has settled (load and 1 second
of DOM quiet, at most 5 seconds) and the switch no longer shows: the document
announces itself again, marked as switched, so a recipe that starts on its path
starts a new attempt and a page without one may be offered for generation once
more. Before a fill step writes anything, the content script checks every value
against its input ([ADR 0010](adr/0010-inference-field-hints.md)): non-empty,
within the input's `maxlength` and `minlength` (ignored on `number` inputs), and
a valid email or number for those input types (`valueMismatch` in
`packages/contracts/src/values.ts`). A 22-character password and an input with
`maxlength="8"` fills nothing and ends the attempt `value-mismatch` without a
retry or a spent submission. After a preparing fill, the content script waits
500 ms for the page's own handlers, a set time still to be replaced
([ADR 0082](adr/0082-waits-on-signals.md#still-to-replace)), and ends the
attempt `fill-rejected`, without a retry or the click, when a filled input is
invalid (`validity.valid`, which unlike `checkValidity()` fires no `invalid`
event), became `aria-invalid="true"`, or a visible alert shows text that no such
region showed before the fill. Alerts are `role="alert"` and
`aria-live="assertive"` regions anywhere, and `role="status"` and polite regions
inside the filled form or named by a filled input's `aria-describedby` or
`aria-errormessage`. Named feedback resolves in the input's own document or
shadow tree, for both the fill check and the sign-in state reading; a matching
ID in another tree does not name that region (ADR 0070). A message the page
already showed and renders again is not new, nor is a mark the input had before
the fill. The text stays in the content script. A rejected fill reports a fixed
cause: `typed-refused`, the failing input validity flag
(`input-pattern-mismatch`, for example), `aria-invalid`, `alert-shown`,
`status-shown`, or `form-invalid` for Enter's form check, whose attempt ends
`structural-mismatch`. A code sent to the person that the document would not
type names `code-unwatched`, `code-typed` or `code-not-sent` (ADR 0092). A
field-specific cause also logs its zero-based index in the fill step's fields;
split code inputs map to their one recipe field. Cause codes reach the
outcome/timing records; the field index reaches the service through the existing
warning problem line. No page text, label, identifier or value leaves with these
diagnostics. A fill that submits through its own event is checked only before
filling. When a filled input was replaced during the wait, nothing is clicked
and the attempt observes the page instead. After that replacement check, a
filled input that is now empty and still writable ends the fill as
`structural-mismatch` (`form-changed`) before validity, ARIA and feedback
checks. This permits the existing recipe repair path to handle a page that
cleared its form, including a required input; it never submits the emptied form.
When the document was still loading as the fill began (`readyState` before
`complete`) and has loaded since, the page set its form up as it loaded, as one
that writes a remembered username, or nothing, into its fields does: unless a
key of the page's software keyboard was pressed or it is a sign-in fill, the
failure reports no change on the page, so the step is tried again at once within
the attempt's retries instead of reconciling
([ADR 0010](adr/0010-inference-field-hints.md#amendment-2026-12-09-a-form-set-up-once-the-page-loaded)).
A fill whose page was given a secret's chosen characters, with no keypad key
pressed, instead ends at once as cancelled (`form-changed`), with no reconciling
and no retry
([ADR 0091](adr/0091-chosen-characters-of-a-secret.md)).
A click is not made, and the attempt ends `structural-mismatch` and moves to
reconciling, when the page emptied a shown input that this document's fills
wrote to since the last click, or, for a submitting click, when a shown password
input that was not writable when those fills began is empty. Only the clicked
element's form counts (the page, for an element outside a form), and only once
Pateat filled something in it since the last click. St.George's logon page
(`ibanking.stgeorge.com.au`) with a remembered access number hides its Security
Number field; typing the access number clears every field and shows it
(2026-10-12), so the form would otherwise be sent with the access number and
Security Number empty. A passkey button beside an empty password field, a
registration panel's password field shown from the start, and an earlier step's
field the page hid and cleared do not hold a click. When the page shows a
CAPTCHA frame (ADR 0029's S4) as a click is about to run and none of its
services' token fields holds a token yet, the form stays filled and nothing is
clicked: the click is left to the person and held as a handler's click is, up to
ten minutes while its button shows
([ADR 0029](adr/0029-local-sign-in-state.md)); a chooser's click on its list is
made as before. A form that asks for the characters of a picture beside an empty
input is held the same way, and there Pateat never presses the button after the
characters were typed
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-the-characters-of-a-picture-2026-12-30)).
A CAPTCHA the page shows only once the step ran, as Epic Games'
hCaptcha after Continue, holds the step's result instead: while it shows
unsolved beside the sign-in form, and while that form still shows with no
failure after it closed, the result is neither settled nor judged, up to ten
minutes, though the page is still read for a next step, a continuation, a
failure or a sign-in
([ADR 0029, amended 2026-11-07](adr/0029-local-sign-in-state.md#amendment-a-captcha-after-the-step-2026-11-07)).
A login that met such a CAPTCHA and whose page then shows, for five seconds,
where the login began, ends there, and the tab starts again once
([ADR 0029 amendment of 2026-12-28](adr/0029-local-sign-in-state.md#amendment-back-at-the-start-after-a-robot-check-2026-12-28)).
A page that is only a robot check in place of the site's page, as Cloudflare's
challenge page, is neither settled nor judged either: the login waits there for
the tab's next document and reads that one as the page after the step
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30)).
The document of the `sent` route's press waits the same way, up to ten minutes
in all, while its form still shows, with a failure beside it or none and without
a CAPTCHA, unless the person starts another login in the tab from the popup
([ADR 0029 amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-a-failure-after-only-the-address-was-sent-2026-12-25)).
Explicit credential rejection stops retries with that credential. A structural
mismatch sends the page for repair, once a UTC day per recipe and device
([ADR 0041](adr/0041-repair-stale-recipes.md)). A login whose first step on a
page matched and whose later element is missing sends the page while it runs and
goes on with the layout the answer adds, without filling again, unless the
person edited an input since the fill or went on themselves meanwhile; after a
step of their own it leaves its own button too
([amendment of 2026-12-25](adr/0041-repair-stale-recipes.md#amendment-2026-12-25-a-pages-later-element-that-is-missing)).
Unknown submission outcomes require reconciliation before any resubmission.

Every click Pateat makes on a page (a step's, a chooser's list, an account
switch and a sign-in entry) first sends the element the mouse events a person's
click sends, in Chrome's order and with its properties for a mouse moved onto
the element and pressed (`src/page/pointer-press.ts`, owner, 2026-10-17 03:58
UTC), at the centre of its first box: moving onto it, when this document's last
press left the mouse elsewhere, `pointerout` and `pointerleave` there
(`pointerleave` on each ancestor left), then `pointerover` and `pointerenter`
(on each ancestor entered, outermost first, neither bubbling nor composed), then
the same as `mouseout`, `mouseleave`, `mouseover` and `mouseenter`, then
`pointermove` and `mousemove`; one task later `pointerdown`, `mousedown`, focus
(the nearest ancestor a click can focus, without scrolling, or a blur of the
focused field when there is none) and the end of any text selection, as Chrome's
own `mousedown` ends it, since a label does not pass a single click to its
control while text is selected; one task later `pointerup` and `mouseup`, then
the `click` itself (`personClick` in `src/page/script-url-click.ts`), dispatched
as the mouse's `PointerEvent` with `detail` 1, the main button and the same
point, as a mouse's click is, and with the element's activation (a link is
followed, a submit button submits, a checkbox toggles), from whichever world
clicks; a disabled control gets none, as with `click()`. Until 2026-11-23 the
click was `click()`, whose `detail` is 0, as a keyboard's activation is, and
ANA's header sign-in, which acts only on a click with `detail` above 0, never
signed in. The page's microtasks run after each event, as they do between the
events of one input, so a framework that renders in a microtask, such as one
that disables a button once its `mousedown` submitted, renders before the next
event. Until that day `click()` alone sent the page only `click`, so a control
that acts on `pointerdown` or `mousedown` never reacted. As in a browser, a page
that cancels `pointerdown` gets no `mousedown` or `mouseup`, and one that
cancels `mousedown` keeps focus where it was. Before each task's events the
press is checked again, as a fill is between its characters: when the page's
handlers removed the element from the document, the page moved to another path
(for an entry press, another URL), or the document's login was cancelled or its
operation expired, the press stops there without the click. After `pointerdown`
it is answered as made, since the page may have acted on it, and before it as
not made, so a step ends `structural-mismatch` (`target-missing`), or
`cancelled` after a cancel, a path change or the operation's expiry, an account
switch is withdrawn and an entry press does not count. The isolated world sends
the events, also before a `javascript:` link's main-world click. Known limits:
like a fill's events they are not trusted and carry no user activation;
`screenX` and `screenY` are 0; they go to the element even where another element
covers its centre; an element in a shadow root's slot gets the events its
light-DOM ancestors get rather than the slot's; Pateat does not know where the
person's own mouse is; and a `mousedown` handler that rewrites an entry link's
`href` sends the press where it now points, as a person's click would.

A new login reads its item's facts once and records them in its attempt
([ADR 0027](adr/0027-per-account-login-routes.md)): a non-empty, not excluded
password and TOTP field from the catalog's value-free `empty` flags (an allowed
Linked field that reads one counts like it; when the item's `totp` field is a
custom field, that field allowed:
[ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-23-a-totp-code-from-a-custom-field)),
and any usable or discoverable passkey from one item-scoped vault search per RP
ID the origin may use. The facts never leave the extension. The attempt also
records its route. A recipe may have a start-page `passkey` route, one click on
the start page's passkey sign-in button; it is taken first when the item has a
discoverable passkey. After the click, once the button is gone and the start
page of another layout of the recipe that asks for the account first shows on
the button's path (one that fills identifier slots only and ends with an
`advance`), the login goes on with that layout's steps, stops just past them and
answers the page's passkey request there with its item, as a stop of ADR 0036
does, never typing a password or continuing the recipe
([ADR 0060 amendment of 2026-11-18](adr/0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account)).
Before the click, a button that shows but cannot be pressed (`not-clickable`, as
one kept `disabled` until the account is typed), observed once before its wait
or found so when its wait runs out and looked at again then, gets the account
identifier first: the login records `IDENTIFIER_FIRST` and, still on the
`passkey` route, types it with the recipe's leading `password` variant 0 fills
on the button's path that prepare and fill no password or code
(`identifierFirstFills`), with that variant's binding when it reads no secret
into them, then waits for the button and clicks it once. The policy check before
each step checks again that the binding reads no secret into those fills, and
each of their fields is checked again before its value is read; either ends the
login as a policy refusal (`POLICY_CHANGED`, cause `plan`, reason
`identifier-secret`) without typing. Not on a recipe with alternatives, in a
frame, on a chooser, for a fill-only or sign-in fill login, or once anything ran
or was submitted
([ADR 0027 amendment of 2026-12-11](adr/0027-per-account-login-routes.md#amendment-2026-12-11-a-passkey-button-that-waits-for-the-identifier)).
Since 2026-12-30 a click that only opened, in the same document, the view with
such a button counts too: the page made no passkey request and took the clicked
button out, so the login types the identifier and clicks the new button, once
([ADR 0027 amendment of 2026-12-30](adr/0027-per-account-login-routes.md#amendment-2026-12-30-a-passkey-button-that-only-opens-the-view-asking-for-the-identifier)).
Since 2027-01-01 a page that took out the password inputs shown at the click
counts as well, the identifier's fields must take text, and a first fill that
types the password beside the identifier types the identifier alone; before the
click it does so only once the wait for the button ran out
([ADR 0027 amendment of 2027-01-01](adr/0027-per-account-login-routes.md#amendment-2027-01-01-an-identifier-that-its-step-fills-beside-the-password)).
After that click the switch to a layout that asks for the account applies as
above. Otherwise the click needs no binding, and a login on the route that
reaches no signed-in page is watched as a `password` login is, settling as
unknown or `challenge` (a rejection is a `challenge` on this route): it never
falls back to typing the password once the page asked for a passkey, and after
`authenticated` it saves only the site default. When the page never asks, or
shows no passkey button at all once the wait for it ran out
([ADR 0034 amendment of 2026-12-30](adr/0034-answer-page-passkey-requests.md#amendment-a-page-that-shows-no-passkey-button-2026-12-30)),
the login goes on to its recorded `password` variant from the same form, as
below.
On a recipe without that button, a start page that asks for a
passkey by itself with a `conditional` request gets the same route, whose one
step answers that request with the login's item; a `password` login switches to
it before anything is submitted, and a login on a chooser's list
([ADR 0028](adr/0028-account-chooser-login-pages.md)) before its click there. It
falls back to the recorded `password` variant when no request comes or the item
cannot answer it. When the recipe's rejection shows after the answer, or the
sign-in form still shows 15 seconds after it, that is a failure shown
(`refusedAnswer`), and until then a page on the start path is not judged
(up to two minutes while it shows nothing to describe, as a loader).
While the tab asks for an account (ADR 0062 B), that request waits for the popup
pick, whose login answers it the same way. So does it, for up to four minutes,
while the popup offers the page an ordinary choice of accounts in which an item
holds a discoverable passkey, checked with one vault search per RP ID; it is
handed on three seconds after that choice goes away
([ADR 0034](adr/0034-answer-page-passkey-requests.md)). A new login refused, or
sent for repair, because the recipe lacks the `passkey` route while the item
holds a discoverable passkey keeps a request that comes later until the repair
is over, then has its document announce again once, so that login answers it
(ADR 0034 amendment of 2026-10-25). A recipe's `password` route has one to four
variants, one per identifier set its start page offers (such as branch and
account numbers, or a contract number), and the attempt records the variant it
took: the first, in recipe order, whose binding resolves on the item and whose
every bound password or TOTP field, built in or Linked to one, has its fact; the
item's own password must also be present. A saved binding's entries are used as
they are, and the variants are first tried with it as it is; when none fits, the
slots it does not hold are filled as for an item without a saved binding
(built-in slots from the item, custom slots from the templates below, never a
built-in field the binding already reads under another slot) and the variants
are tried again, and after `authenticated` the filled slots are added to the
saved binding
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot)).
When none fits, a recipe with one variant refuses the page with that variant's
reason, and a recipe with several refuses it `no-route`, with the first
variant's reason as the logged refusal's detail. A `no-route` of a variant names
the fact it missed as the detail instead: `password-empty` (the item holds no
password), `password-not-allowed` (it holds one the account may not fill),
`no-totp` (a bound TOTP field without a secret) or `passkey-unresolved` (the
facts chose the passkey route, which did not resolve). An item whose password is
missing or empty (`password-empty`, never `password-not-allowed`) but that holds
a usable passkey, discoverable or not, still takes the `password` route of a
recipe without alternatives, in the tab's own page, when an `advance` step comes
before the route's first step that fills the password and no step before that
one fills a value the item lacks
([ADR 0036](adr/0036-passkey-after-the-identifier.md)). On a chooser's list (ADR
0028; owner, 2026-10-13 06:32 UTC) that route is the click's: the click, chosen
as for any item, is the `advance`, and the stop lies at the branch's first step
that fills the password, just past a branch that fills none and ends with an
`advance`, or just past the click while the branch is not generated yet. The
account branch's route is checked before the list is read, and the `other`
branch's again when the list leads there. When the account branch cannot take
the stop, the list is read on the click alone, so an account it does not show
still goes on through `other`; a stored branch the list leads to that cannot
take the stop is refused `no-route`, with nothing pressed. The same holds for a
route that fills no password at all and ends with an `advance`, as an
identifier-first recipe whose page after the identifier is not generated yet,
when none of its steps fills a value the item lacks and no slot of its binding
reads a password from another field (the `password` slot, a field Linked to the
password, or a hidden custom field): its stop lies just past its last step. Such
an attempt gets one submission more than the recipe's budget, kept for the
passkey answer at the stop: no step, handler or page's own submission may spend
it, and a switch to the `passkey` route gives it back. When such an item does
not go on, the `password-empty` detail names why after a colon:
`password-empty:no-passkey` (no usable passkey for an RP ID the origin may use),
`:alternatives`, `:no-password-step` (the route fills no password and does not
end with an `advance`), `:no-advance` (no `advance` step before the one that
fills the password), `:fills-lacking`, `:password-field` (a slot reads a
password from another field) or `:frame`, also for a variant whose binding reads
nothing from the empty password. The attempt records that step as its stop
(`stopAt`, its index in the plan, or the plan's step count for a stop past its
last step, moved along when a handler is entered before it), and the attempt
contract never prepares it or a later step, so neither a worker restart nor a
vault sync that adds a password meanwhile types one; a handler shown after the
stop is not entered, but for one after a passkey answered at a stop past the
last step
([ADR 0036 amendment of 2027-01-01](adr/0036-passkey-after-the-identifier.md#amendment-handlers-after-the-answer-at-the-stop-2027-01-01)),
and at the stop only a `passkey` handler is (below). The
binding keeps naming the empty password, so the item signs in with its password
once it has one. The steps before the stop run as on any `password` login. The
login reaches the stop once the stop step's elements show. For a stop past the
last step, the page after that step's `advance` takes the login there at once
when it asks for a passkey after the step, waiting on the path the page shows or
answered by the passkey bridge. A page the recipe knows to say that a sign-in
link was mailed ends the login `challenge` there, waiting for the link
([ADR 0092 amendment of 2026-12-26](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-26-a-mailed-link-for-an-item-with-a-passkey-alone)).
Otherwise that page is continued as any login's
([ADR 0018](adr/0018-recipe-generation-route.md); the owner's decision of
2026-10-13 04:42 UTC), offering the `password` slot though the item's password
is empty: a continuation the login takes over moves the stop to its first step
that fills a password (or past its steps again), and its kept submission into
the continued budget; one the stop cannot be moved into is not taken over, and
the login's `challenge` at its stop then names why
(`password-empty:fills-lacking` and the like). A page that does not qualify for
continuation is judged once the step's 10-second wait runs out, and a `passkey`
handler the judge learns is entered before the stop and pressed. When the
continuation fails or abstains, or the judge leaves the page undecided or a
challenge with no handler, the login goes on to the stop; an advance the record
cannot go on from ends `challenge` unjudged. At the stop the login fills
nothing: it waits up to 3 seconds for its document's `conditional` passkey
request, counting one already waiting, and answers it with its item, or counts
an answer the passkey bridge gave a request of the tab's page since the login's
last effect step. The answer is a submission (`STOP_ANSWERED`), and the page is
then observed as after a click: while the stop step's fields still show it is
not judged or settled, for up to 15 seconds after the answer, and a page on the
stop step's path, or for a stop past the last step on the path the answer was
given on in the same document, is held as the `passkey` route's page is after
its answer ([ADR 0034](adr/0034-answer-page-passkey-requests.md)). Without a
request in those 3 seconds, a `passkey` handler of the recipe shown on the page
is entered before the stop step, which moves along, and its button pressed
(owner, 2026-10-13 05:39 UTC); the request that follows is answered with the
item, and the click is held while its button shows, as any handler's. Without
one, a page that still shows the stop step's password field on its path, where
the recipe has no `passkey` handler, is sent once per attempt to be judged as a
stop's page (`stop: true`, recorded as `stopJudged` before the request, so a
restart does not send it again), within the judge's limits on the service, which
keeps only a `passkey` handler from it; the login takes that revision over and
enters the handler in the same way. On a chooser's branch the page is judged and
the button pressed the same way, and the handler is kept on that branch; it is
not entered while the list still shows without a field of the form, after a
click on an account only when its button is the list's own (`stillOnList`), nor,
after a click for another account, before the page was sent the account for a
passkey that is not discoverable (`passkeyUnnamed`). A login on the `password`
route, before its stop if it has one, in the tab's page, whose item holds a
passkey for the page, presses the page's passkey button before it types the
password or a code: before each ready route step until the password was typed,
and before a step that types a code, it enters the recipe's `passkey` handler of
that path when its button can be pressed (`instead`), and the login stops just
past it (`pressedInstead`), so no password is typed after it, nor the identifier
of an item without a password. A handler whose button is a bare step button that
names no passkey, as "Continue", is entered only while the page shows no field
to type in but its search (`passkey-button`). One missing when the step's
elements show is waited for once per document and path, for up to a second. When
the recipe has no such handler there, the page is described once per document,
path and step, and a page with a button that names a passkey
(`signsInWithPasskey`) is sent to be judged as a stop's page is, once per
attempt, recorded apart from the stop's own judgement before a stop
(`judgedBeforeStop`); for a login without a stop, a page that shows a handler
for a code, or for how to confirm the sign-in or goes on to the password, is
treated the same before that handler is entered. Once Pateat answered that
passkey, the login's pages are read as after any credential, not as a stop's
(`openStop`) (ADR 0036 amendments of
[2026-12-25](adr/0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-password-and-before-a-code-2026-12-25)
and
[2026-12-30](adr/0036-passkey-after-the-identifier.md#amendment-a-passkey-before-the-identifier-2026-12-30)).
The service judges such a page only when a fill field of its route, or an
element of a handler on its path, matches exactly, and answers `not-judgeable`
otherwise (a known gap, ADR 0036). Without a request or a button, after an
answer the item could not give, or with the form still showing after those 15
seconds, the login ends `challenge` and is watched. A hand-off, an SSO item's
login that types its saved Username on a site's identifier-only page and presses
Continue (`ssoHandoff`, marked `handoff` on the tab's native method choice),
stops at the step after its route's first `advance` whatever the item holds,
only when every step before it fills the `username` slot alone from the item's
Username; otherwise it is refused `no-route` with an `sso-identifier:<why>`
detail (`fills-other`, `no-identifier`, `username-field`, `frame`,
`alternatives` and the like). It enters no handler, takes no `passkey` route,
continues no recipe and sends no page to the judge; at its stop on the site it
skips the passkey wait, the button and the stop's judge, ends `challenge`
unwatched as `sso-identifier:same-site`, leaving the page to the person; a move
off the origin ends it `left-origin`. Its method choice ends with it, or with a
refused admission of its document, so the document never runs it again
(`sso-identifier:ended`)
([ADR 0036](adr/0036-passkey-after-the-identifier.md#amendment-a-hand-off-stops-after-the-identifier-2026-11-28-1847)).
A login that switched to the `passkey` route before its first submission never
falls back to a variant with a stop; it ends `challenge`. A running or resumed
login checks only its recorded variant and never reads the facts again
([ADR 0027](adr/0027-per-account-login-routes.md#implementation-choices)). After
each effect step the executor checks the signed-in markers, the rejection and
the plan's next step, then the recipe's handlers on the page's path. A click or
an `advance` fill continues when its next step's elements are unique on that
step's path, if that path is another one. An `advance` whose next route step is
on its own path, as an identifier-first form that swaps in its password form in
place, continues only once that step's elements are ready as the step waits for
them (each fill field a shown writable input, a click's button shown and
enabled, an `assert`-present step's element present) and each fill field and
button is also visible as the page's description reads it (not hidden from
assistive technology, transparent unless it fades in, its own label shows it (a
floating label, as Airbnb's email input on 2026-10-23) or it lies over boxes
drawn for it (as Luma's code input on 2026-11-17), tiny or moved before the
page's start, as [ADR 0018](adr/0018-recipe-generation-route.md) reads a page to
continue), none of them was ready that way or matched several elements when the
content script measured them in the same task as the click or the fill's first
input, just before it, and none is one of the advance's own elements
([ADR 0013](adr/0013-service-held-recipes-and-settings.md)). So a password input
an email form keeps off-screen for the browser to fill (inferred on Microsoft
Entra's email view on 2026-10-17) neither keeps the advance from being confirmed
once the password form shows nor confirms it while the email form still shows
(2026-10-17, agent fix). This holds in the same document, after a
`history.pushState` that keeps the path, and in a new document the form posts
back to that path once the advance's answer arrived. So a page that still shows
only the account form, or showed the password form from the start, never
continues, and Next is never clicked again; it settles as any advance its next
step never confirmed, after 10 seconds. The measurement is kept in the worker's
memory only, so after a worker restart such an advance settles that way too. As
on another path, the next step comes before the recipe's handlers: a page that
shows the password form beside a handler's elements on that path gets the
password, not the handler. "Shown" is the content script's visibility check,
which ignores occlusion, opacity, off-screen position, `aria-hidden` and
`inert`; content the browser skips with `content-visibility: hidden` (inside a
closed `<details>`, under `hidden="until-found"` or the property itself) counts
as hidden, as the description reads it, wherever the content script requires a
shown element (also the sign-in signs, completion markers and account-switch
links); unlike the description, content `content-visibility: auto` skips off
screen counts as shown (2026-10-18, agent fix). The description's visibility
still ignores occlusion, so a password form revealed under a captcha or consent
overlay counts as ready unless the overlay hides the rest of the page with
`aria-hidden` or `inert`, when it is ready only once the overlay closes: a known
limitation. A click that submits never continues on its own path, and handler
steps keep their own rules. A handler that has not run is entered once per login
when all its elements are unique and usable: its code field a shown writable
input, its button shown, enabled or not, since many code pages enable Verify
only once the code is typed (the click step waits for it to be enabled). Its
steps follow the effect step and grow the attempt's step and submission budget
(at most 4 handlers, 40 steps and 12 submissions). A `totp` handler whose button
is also a route step's on that path is entered only while none of the route's
fill fields there shows. A `totp` handler is never entered on a page whose words
say its code was sent
([ADR 0027 amendment of 2026-11-17](adr/0027-per-account-login-routes.md#amendment-2026-11-17-where-a-code-comes-from);
its code field's requirement is `totp-code`, a writable input whose page
`codeSourceOf` in `packages/contracts` does not read as `sent`): the content
script reads the texts near the code field, as the judged page's near texts are
read, the text its `aria-describedby` names without the links, buttons and
controls in it, and the headings of its part of the page (its nearest parent
with a heading and no other field to type in, inside an open modal dialog at
most the dialog itself), and gives only the class, never the text. A verb says
it was sent: English "sent", "delivered", "emailed", "texted", "text message" or
"send", "sending" or "resend" with a code, "again" or a way after it, or, where
no text names an app or a phone, a request to enter the code from or in an
email, inbox or SMS, and Japanese
送信しました, お送りしました, 再送, 届いた or ショートメッセージ; a bare "Send",
送信, 送信してください, "email", "SMS" or メール does not. "Authenticator app",
"TOTP", 認証アプリ or 認証システム name an authenticator app, an "email
authenticator" does not; a page that says both or neither reads as neither, and
is entered as before. So Luma's emailed code, on the same path and in the same
input as its authenticator app's code
([#1655](https://github.com/risu729/pateat/issues/1655)), never takes the TOTP.
The page is then a handler miss logged `code-sent` and the login goes on as on a
page with no handler, unless the recipe has a `sent-code` handler there
([ADR 0092, delivery 6](adr/0092-codes-and-links-sent-to-the-person.md#delivery-6-the-sent-code-handler)):
the judge gives one, with the code's `channel` (`email` or `sms`), for a code it
says was sent on a page whose words read `sent`, and it may share the `totp`
handler's path, input and button. That channel limits no wait, as a site may
send the code another way at the next login (`sentCodeChannel`,
[ADR 0092 amendment of 2026-12-27](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-27-a-code-pages-channel-is-not-fixed)).
A login that chose a mail on a page that shows it takes the code from a mail
alone: its wait is registered anew for one before that press (`mailWait`), and
its record keeps the choice (`codeBy`,
[of 2026-12-30](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-30-an-address-beside-a-phone)).
Its code field's requirement is `sent-code`,
an empty writable input whose page reads as `sent` (`code-not-sent` or
`code-typed` otherwise). Before a `sent-code` or `totp` handler's code goes in,
a choice of two radio buttons in its form whether the site should know this
browser again, with none chosen, gets the one that declines (`declineTrust`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-choice-to-register-this-browser)).
A modal dialog that the press of a code's button opens within a second, in the
page itself and not in a frame, and that asks only whether to stay signed in, by
one checkbox that is not ticked, gets its button of the same text pressed and
the box left (`staySignedInAnswer`,
[ADR 0092 amendment](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-dialog-that-asks-whether-to-stay-signed-in)).
Once the login entered a `code-destination` handler, or left that page's choice
among several addresses to the person and kept its wait (`personChooses`, also
in a watched login), it is `chosen-code`, which only a page that names an
authenticator app fails, and a `totp` handler's is `watched-totp-code`. On a
page whose own button sends the code (a `code-destination` handler with the same
`field`), it is `stated-code` until the login or the person pressed that button:
the page must say that a code was sent, not that it will be. That press gets a
new wait (`freshDestinationWait`), is made once, and is not made while another
login of the site waits, nor once the login entered that `sent-code` handler or
the person pressed the button, which the login's record keeps (`codeAsked`);
after either press a new document that shows the code's page again within
`CODE_FIELD_WAIT_MS` is awaited (`codeFieldAgain`) and is not a code page left
(`asksForSentCode`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-send-button-beside-the-codes-input)).
A login whose recipe has one, and that is not fill-only, a
sign-in fill or an SSO hand-off, registers its wait for the code on the paired
service just before the route's last submitting step, or its last that advances
when none submits (`apps/extension/src/login/runtime/sent-code-register.ts`),
with the page's title read then, or when the handler is chosen if none was
registered. Every `password` login that is not one of those three registers one
beside each other step of its own that goes to the site, and the last one too
where the recipe knows no code page, submitting or only advancing (not after a
submit), whatever page the recipe expects next, in place of the one of the step
before, unless its recipe waits for a link (below). That step does not
wait for it (`awaitFirstCode`,
[ADR 0092 amendment of 2026-12-26](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-26-a-login-waits-from-its-first-click)):
at most four at once, not shown until a code page takes it over. Without one (no
paired service, no registrable site, a refusal) the handler is not entered
(`no-code-wait`). The handler's fill asks the content script to watch the code
input (`login.sent-code.watch`, again when the login goes on in a new document)
and holds the wait's request until the code comes: a trusted `beforeinput`,
`input` or `paste` that began (`composedPath()[0]`) on a text input that is the
code input, found again at each event as a page may render it anew, another text
input of its form (`formOf`, across a shadow host), or, outside any form,
another input of its split code (`splitCodeOf`), says only that the person typed
(`login.document.code-typed`), which stops the wait. Each shadow root gets its
own listeners, as for the person's own edits (`fill-edits.ts`), so a closed one
hides no typing; a checkbox or radio, such as "Remember this device", does not
count. The watch runs until the login ends or is watched, its bound, or that
typing, and the document keeps whether the person typed. The item's username is
then read and compared with the code's recipient (`recipientFits`); `differs`
types nothing. A code is typed under the slot `sent-code` and its button clicked
as a `totp` handler's; the wait's answer, with the code, its recipient and
sender, is dropped as soon as the fill reads it, and a retried fill types
nothing more. In the task that types it, the content script refuses the code,
typing nothing (`mutation: none`), when no watch ran in the document
(`code-unwatched`), the person typed during it or the input holds a value
(`code-typed`, also checked between its characters), or the page's words no
longer read `sent`, as after the person switched it in place to an authenticator
app's code (`code-not-sent`); this holds whatever the worker knew when it sent
the fill. Any such refusal or other end (the person typed, another recipient,
the wait expired, was ambiguous, spoiled, lost or failed, the input gone) ends
the login `challenge` and leaves the page to the person. When the login settles,
is left watching, or leaves `rt.attempts` without ending (a watch abandoned, a
paused site's stop, a released record, a manual restart, an account switch, a
closed tab), the wait is acknowledged if a code of it was opened, else removed,
and its entry goes; the waits of logins neither running nor kept unended are
also swept when another is registered or a tab is forgotten, while a replaced
tab's login keeps its wait. A code that matched through the model check
(`via: "model"`) teaches its sender only when the login reaches `authenticated`,
not unconfirmed, straight from the submission of the code Pateat typed (its fill
that submits, its button, or the page submitting it): a refused, failed or
shown-again code, a CAPTCHA or any other wait for the person, a state outside
`awaiting-result` and `reconciling` after that submission, or the person typing
into the code's inputs teaches nothing. The sender, and the keywords the model
check named the site by (sealed with the value as `keywords`), are then learned
into `codeSenders` as one choice-only settings change (`code-sender`). A code
with letters (owner, 2026-12-11 10:50 UTC) is typed only into inputs that take
letters: for a number or tel input, `inputmode="numeric"`, `"decimal"` or
`"tel"`, or a `pattern` that refuses it but takes as many digits, the document
types nothing (`code-letters`) and the login ends `challenge`; a pattern that
refuses digits of that length too is left to the fill's own checks
([ADR 0092, delivery 9](adr/0092-codes-and-links-sent-to-the-person.md#delivery-9-codes-with-letters-and-learned-keywords)).

A code sent to the person that a page asks for after the login has a wait of its
own that belongs to no login
([ADR 0035 amendment of 2026-12-25](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login),
`apps/extension/src/login/runtime/confirm-code.ts`). The answer to a top
document's `login.document.ready` says with `codes` that Pateat may type a code
there, with `leads` that the page led to a code page before
(`runtime/code-pages.ts`, `pateat.code-pages.v1` in `chrome.storage.local`, at
most 100 origins and observed paths), and with `sends` the targets of a
`confirm` or `unclear` recipe on its path. Only then does the document watch
(`login/content-confirm-code.ts`): it reports the first press that sends such a
page on (`login.document.code-press`), and the one empty code field it shows,
that the field went away, or once that the person pressed something beside none,
`settled`, after which the wait of such a first press ends at the next page
(`login.document.code-field`, read by `page/confirm-code.ts`, with `other` where
a login may not start, as on a page that may move money, `codeMovesMoney` or
`pageShowsAmount`). A trusted press on a control that names sending a code it
reports from its start on, before that answer; the worker waits for the
document's admission, or decides by its announcement when the tab moved on
(`pressedDocument`). The worker finds the account
(`runtime/confirm-code-account.ts`), registers a `first` wait without a page
title and shows it once a field shows. The fill (`runtime/confirm-code-fill.ts`)
is a `login.execute` with `confirmCode`: the document reads the field and the
person's typing again in the task that types, and it clicks nothing, presses no
Enter and makes no choice about the browser. A field that goes away while its
document and path stay leaves the wait hidden until one shows again, with a code
that came meanwhile held for it in memory and the worker kept up (`stayUp`). An
input that the page only names a code's, by its layout label, `name` or `id`,
counts where none is marked (`namedForCode`). A confirmation fill whose fields
never show on a page that showed a code's field ends as `code-page`, with no
status and no log row (`isCodePage` in `runtime/confirm-fill.ts`). The wait
stands in `rt.sentCodes` beside the logins', which end it (`endConfirmCodes`).

A page that resets a password gets an authenticator app's code
([ADR 0035 amendment of 2027-01-02](adr/0035-page-kinds-per-site.md#amendment-2027-01-02-the-code-of-an-app-on-a-page-that-resets-a-password)).
The same `codes` answer also goes to a document whose tab has no confirmed
login, or one that ended or only waits for its result, while an item matches the
page. The document then marks the field `reset` (`codeResetsPassword` in
`page/code-source.ts`), and `runtime/reset-code.ts` finds the account and runs a
confirmation fill (`shown: "reset"`) with a recipe of one step that is made from
the page and never stored. The `login.execute` says `appCode: {reset: true}`, by
which the document reads the page and its one field again in the task that types
(`appCodeMiss`).

A mailed one-time password may also be chosen among pictures or checkboxes, on a
page a login stopped at or on one after it
([ADR 0092 amendment of 2026-12-31](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-pictures-chosen-by-the-words-of-a-mail)).
The answer to `login.document.ready` then says `choices`, and the document looks
for one set of them (`page/choice-code.ts`, `login/content-choice-code.ts`) and
tells their names (`login.document.choice-code`). The worker registers a
`choice` wait with the names, kept in `rt.choiceCodes` by tab
(`runtime/choice-code.ts`). When the service answers with the places that the
mail named, the worker compares the recipient and the document clicks those
(`login.choice-code.choose`). It presses the one button beside them once
([third amendment of that day](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-the-button-after-the-pictures-that-a-mail-names))
where the command says `press`: `runtime/choice-press.ts` decides by the
settings, the login and how the page was reached, and keeps a claim in
`session:pateat.confirm-fills.v1` first (`runtime/choice-claims.ts`). The
document presses (`login/content-choice-press.ts`) when `page/choice-press.ts`
finds a page to press, `page/choice-taken.ts` saw the page take each picture and
the worker agrees (`login.choice-code.authorize`). `runtime/choice-refused.ts`
follows what the tab shows next, and a refusal bars that account and path for
the browser session.

An item with a username and neither a
password nor any passkey takes the `sent` route
([ADR 0092, delivery 8](adr/0092-codes-and-links-sent-to-the-person.md#delivery-8-the-sent-route-and-the-link-page)),
tried after the `passkey` and `password` routes refused, when the recipe has its
`sent` button (generation's `sendButton`,
`packages/inference/src/send-button.ts`): it types the `username` that the
`password` route's first variant types on the start page and presses the button,
which makes the site send a code or a sign-in link (`sentRouteSteps`). A recipe
without that button takes the route too when its steps only type the username on
the start page and end with an `advance` click there (`identifierOnlyButton`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-first-page-that-only-goes-on)):
it presses that click, whose next page is judged, and which a `link` page
teaches the recipe as its `sent` button. It starts nothing where a layout of the
recipe types a password or has a `password` handler, and by itself at most twice
in 10 minutes for each site and item
(`apps/extension/src/login/runtime/identifier-start.ts`). The item's own
password field must hold no value, even one the account may not fill, and a
vault search for its passkeys, made also where the page's passkey requests are
not answered, must finish and find none; a site whose passkey requests go to the
browser (ADR 0007) never takes it. A recipe whose `sent` button a variant clicks
with another step after it, as an identifier-first Continue before the password
page, has no such route (`sentButtonLeadsOn`; assembly drops the button and its
`link` pages when a continuation follows that click). Only a new login in the
top document of a tab, shown or not (ADR 0092 amendment of 2026-12-18), takes
it, an automatic re-login after a logout (ADR 0062 A) of a login that ended
`authenticated` included (ADR 0092 amendment of 2026-12-20), never a paused
site, a later-step start or a chooser's login
(`apps/extension/src/login/runtime/sent-route.ts`). A generated recipe without
the route, whose start page types the username and does not lead on to another
page with an `advance` first, is sent for repair for such an item as
`recipe.unfit` with `route` `sent` (ADR 0058 A), and a repair that only adds the
button merges it into the layout. Its wait is registered just before the press,
for a `link`, a `code` or, before the recipe knows its next page, `any` (on
`email` only when every code page is by email, since a link comes only by
email), whose sealed value holds the source's one code and one link. A code page
types the code as above. A page the judge answered `link` (a challenge that
tells the person to open a mailed link and asks for nothing but, at most, a code
the opened link shows, source `opened-link`, which Pateat never types) gives a
`link` handler with no element, which a `sent` login reads, or one whose
`password` route types the username alone, as for an item with a password that
the site never asks for (`followsSentLink`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-mailed-link-for-an-item-with-a-password)),
once the route's fill fields are hidden on its path or gone from it, not only
disabled
([ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-link-page-that-also-takes-a-code)),
and on the `password` route once the loaded page has shown no password input for
a second, nor, for an item with a passkey and no password, a passkey request
([ADR 0092 amendment of 2026-12-26](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-26-a-mailed-link-for-an-item-with-a-passkey-alone)).
Such a login registers a wait for the link before its press when the
recipe knows the page. The login ends `challenge` there, watched, and keeps its
wait; when the link comes it is opened once with `chrome.tabs.update` in the
login's tab, only while the same login is watched in the same top document, the
tab still shows that page, the link is an https link of the site or a learned
email sender, and the recipient is not another address than the item's username,
and never one the service's model check matched
(`apps/extension/src/login/runtime/sent-link.ts`). Nothing is pressed on the
page it opens, which the watched login reads as after any move. The link is
blanked once used and never logged. While a login waits there, or once its link
was opened, a page that asks for a code, also one that replaced the link's page
in place, is read and its `sent-code` handler entered, without the page having
to say that a code was sent, unless the person typed there first; the wait takes
a code too once the page changes, and keeps an SMS code that came before
([ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-code-asked-for-after-a-mailed-link)).
A link to the site in mail of another domain
is only offered while the login is watched there
(`apps/extension/src/login/runtime/link-offer.ts`,
[ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain)):
the wait's held request brings it as a candidate, the worker keeps it in memory
and shows it when it leads to the site itself and was sent to the item's
username, and the person's press opens it once in the login's tab after the same
checks run again. It is withdrawn when the login ends, the document or path
changes, the wait ends or expires, the service withdraws it, or a link the
service matched comes.
**Always open from this sender** then saves the site and the exact domain in
`linkSenders`; a later link from it comes as matched (`chosen`) and opens
without a press, only to the site itself, while the entry is still on the
device's list and when the recipient is the username, never when it cannot be
compared. A candidate whose mail comes from the
site's operator, the one domain that the terms and privacy links of the page the
login pressed on lead to (`apps/extension/src/login/runtime/site-operator.ts`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-link-from-the-sites-operator)),
opens at once after the same checks as an offered one, without a press. A
watched login, in the tab's page on the recipe's own origin, that does not only
fill, whose item has a TOTP and that types no code, enters a `totp` handler once
too, on a page that asks for another sign-in step: its code field must be empty
on a page that names an authenticator app (`watched-totp-code`, missed as
`code-typed`, `code-sent` or `code-unnamed`). Without such a handler on the
path, the page is judged only when its description names an authenticator app,
and a `totp` handler the judge learns there is taken over and entered. The watch
reads a code page its own document swaps in place, as Luma's dialog does: the
document says once when its first code field's digest (code source and nearby
headings, never a text) changes, checked at each change of the page, and that
page is read as the tab's next page. A login that settled as unknown after a
submission without a failure asks the same of its document, and enters only a
`totp` or `sent-code` handler on the page drawn then
([ADR 0027 amendment of 2026-11-17](adr/0027-per-account-login-routes.md#part-3-the-authenticator-apps-code-during-a-watch),
[of 2026-12-27](adr/0027-per-account-login-routes.md#amendment-2026-12-27-a-code-page-drawn-after-the-result-settled)).
Route steps that fill the `totp` slot are not checked this way. A handler that
already ran counts as shown again when its elements show as its entering check
needs them, disabled or busy included, or, on a page that shows a route fill
field writable, when they are present at all, hidden too (ADR 0027 amendment of
2026-11-21); the one whose click the document still holds, shown again there
before the login settled, holds the page as its button does instead, so a code
page drawn again on the way to the signed-in page ends nothing (ADR 0027
amendment of 2026-11-08). The `passkey` handler clicks a button such as "Use
security key" only for an item with a usable passkey. The `totp` handler fills a
code from the item's built-in TOTP field into its code field under the TOTP fill
rule and clicks its button once; it needs the TOTP fact and that field allowed
for the account. When the item's `totp` field is a custom field, the code is
made from that field's key instead, in the crypto Worker, and the field's value
is never typed. That field is the one a saved binding names for `totp`, or, when
no saved entry names one and the built-in field holds no value, the item's one
Text or Hidden custom field the catalog flags as holding a TOTP key
(`totpSeed`). A binding that names any other field for the code ends
`challenge`, and a route's binding that puts a flagged field in another slot, or
an unflagged custom field in the `totp` slot, is refused before any step
(`totp-field-mismatch`). Every fill of the `totp` slot, a route step's too, asks
the Worker for a code. A flagged field is never offered to generation and never
filled as text
([ADR 0027 amendment](adr/0027-per-account-login-routes.md#amendment-2026-10-23-a-totp-code-from-a-custom-field),
owner 2026-10-23). A `totp` handler without a button, learned for a code page
whose form shows none, as one that submits the code once its last digit is in,
is entered once its code field shows writable; its one step types the code, one
digit per input for a split code, as a fill that submits through the input
itself (`effect: "submit"`), and nothing is clicked. A page that disables,
clears, removes or replaces the input or leaves the path once the last character
is in is taken as submitting the code, one that kept a character out of an input
it still shows ends the login `fill-rejected`, and otherwise the page is held
and settled as after a handler's click
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-23-code-pages-without-a-button)).
The `password` handler ([ADR 0048](adr/0048-password-method-button.md), owner
2026-10-18 01:38 UTC) clicks a button such as "Password" on a page that asks how
to confirm the sign-in, as an `advance`, and the route's steps then type the
password. It needs the `password` fact and is entered only by a login on the
`password` route without a stop, that is not fill-only (ADR 0062 B, while its
tab asks), on the recipe's own origin in the tab's page or a frame of it (ADR
0086), and that has not filled its password yet; never while one of the route's
fill fields on that path shows writable; and only when the button names the
password by the shared word list (`namesPasswordControl` in
`packages/contracts`, English and Japanese), so a "Forgot password?", "One-time
password" or "Use Touch ID or password" button is never pressed. A button with
an accessible name (`aria-labelledby`, else `aria-label`) names it when that
name passes the list and all the text it holds, shown or not (`aria-hidden`
text, images' `alt` and an input button's `value` too), holds none of the list's
refused words, so a "Select" labelled "Select Password." passes and a "Send
code" with that label does not, even when "Send code" is `aria-hidden`; a text
too long to read in full (over 480 characters) refuses it, and only one with no
text at all passes on its name alone (since 2026-10-19, ADR 0048's amendment).
One without a name names it by its rendered text. The content script reads them
when the handler is entered (`password-choice`) and again in the click's own
task, just before the press (`passwordChoice`); a button that no longer passes
there is not pressed and the step fails as one whose target is missing
(`target-missing`). A `password` handler's button may be named by its accessible
name and may then be a link to a fragment of its own page
([locators](#declarative-recipes-and-ai)). The service learns one only from a
button of the judged page whose label and text or accessible-name locator pass
the same list, that is no route step's or other handler's element there, for a
recipe with no `password` handler on that path and no step that fills the
password (`not-password`, `password-filled`, `step-target`, `duplicate`,
`not-on-page`, `origin-mismatch` or `invalid-recipe` otherwise), and never from
a stop's page (`stop`). On a later login the route's next step on the same path
confirms its click as an in-place `advance` does, only when that step was not
ready just before the click. The `authenticator` handler
([ADR 0081](adr/0081-authenticator-method-button.md), owner 2026-11-02 06:58
UTC) clicks a button such as "Use code from authenticator" on a page after the
password that asks how to confirm the sign-in, as an `advance`; the code page it
shows is judged and may add a `totp` handler on the same path. It needs the
`totp` fact and a code the account may fill, and is entered only by a login
whose first factor went back in this login, its password filled or Pateat's
answer to its step's passkey request, on any route (ADR 0081 amended
2026-11-08), and that typed no code yet, that is not fill-only, on the recipe's
own origin in the tab's page or a frame of it (ADR 0086), never while one of the
route's fill fields on that path shows writable, and only while its rendered
text names an authenticator app by the shared word list
(`namesAuthenticatorChoice` in `packages/contracts`) and none of its text,
hidden text and accessible name names another way, such as a text message or a
backup code (`authenticator-choice` when entered, `authenticatorChoice` in the
click's own task). The service learns one from a button of the judged page whose
label and text locator pass the same list (`not-authenticator` otherwise), never
named by its accessible name. When several handlers show, the first that
qualifies is entered: a `password` handler, then a `passkey` handler (before the
`password` handler for a login whose item holds a passkey, ADR 0036), then a
`totp` handler, then a `sent-code` handler, then an `authenticator` handler,
then a `code-destination` handler, which presses the button or link of a page
that asks where to send a code
([ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-choosing-the-one-address-a-code-goes-to)),
once it chose the page's one address or number, or the one address beside one
phone (`destinationRadio`); only such a choice, or a button that issues the
code, is the person's where the page speaks of registering the device or shows
an address that cannot be the item's username (`readDestinationOption`,
[its amendment of 2026-12-30](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-30-an-address-beside-a-phone)),
or, with a `field`, the send button of a page that takes the code itself, whose
`sent-code` handler the login enters once it pressed that button
([its amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-send-button-beside-the-codes-input)),
then an `email-code` handler, which takes a mailed code on a page whose buttons
are the ways to confirm a sign-in, and after a password, or with an address in
its button's text, only while those are one mail, at most one phone and what
goes back, under the same two conditions (`emailCodeChoice`, ADR 0092 amendments
of
[2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-choice-of-method-and-a-button-that-sends)
and
[2026-12-30](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-30-an-address-beside-a-phone)),
then a `detail` handler
([ADR 0061](adr/0061-personal-details-during-a-login.md)), which the judge
learns from a page that asks for a personal detail, such as a birth date or the
last four digits of a phone number or the whole number, with each input's detail
and the button that submits them. The owner's settings link the login item, per
site and detail, to the identity or card item's field that holds the value
(`detailLinks`, synced as the owner's like the bindings). Every link, confirmed
question and refused detail is scoped to the site's origin, provider, server,
vault user and login item. The same user and item IDs on another server keep
their own links: syncing, replacing or removing one server's link leaves the
other's intact. One identity
(`packages/contracts/src/settings/detail-link-identity.ts`) is used for
validation, sync and runtime matching; secret-question links additionally name
their source field. A login fills the first input with a usable link that is
writable, checking the radio button that chooses it first, and clicks the
button; the value is made in the service worker from the vault read (the date or
card expiry date in the input's format, the last four digits, a card code, a
whole card number or a PIN, read only from the login item or a card item, as its
digits; every linked value is filled, a whole card number and a PIN included, by
the owner's decision of 2026-10-23 11:41 UTC). A `detail` handler with no usable
link ends the attempt `challenge` with `detail-unlinked`, and the popup then
proposes the vault fields that could give each detail, a card first when its
last four digits or brand match those the page shows, compared in the service
worker (owner, 2026-10-23 12:26 UTC). A birth date or phone number is read only
from the login item, an identity or a secure note, in that order; the popup
shows the value each such field gives. Without a link, a login fills the login
item's own field when that gives a value, whatever the other items hold, and
else the only one that gives a value, or the first of several that give the
same, unless another may hold a different value, keeping the link as a **Fill**
does (owner, 2026-11-21;
[amended 2026-12-30](adr/0061-personal-details-during-a-login.md#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail)
and
[2026-12-31](adr/0061-personal-details-during-a-login.md#amendment-2026-12-31-the-login-items-own-field-goes-first)).
A secret question's answer is filled without a link too, from the login item's
one custom field named as the whole question that labels the input or stands
right before it (`apps/extension/src/page/question.ts`), and a whole phone
number from the login item's phone field or else the identities', with the
country's code unless the page shows that country and no other in the input's
form or right around it, lets the login choose it, or shows none and is Japanese
(`apps/extension/src/page/phone-country.ts`, `country-list.ts` and
`form-block.ts`). Neither field becomes a link, and a value the site refused is
not sent again while its item is unchanged (`refusedDetailValues`,
`apps/extension/src/login/runtime/detail-once.ts`; owner, 2026-12-30;
[amendment](adr/0061-personal-details-during-a-login.md#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)).
The popup's **Fill** fills the input, unless the page shows another account than
the login item's, and keeps the link for the tab, saved only once the login ends
`authenticated`. It then presses the page's button once, also when the login's
watch ran out, unless the page asks for another detail, changed or refused the
value, shows a CAPTCHA or keeps the button disabled, or the login only fills
([ADR 0061 amendment of 2027-01-01](adr/0061-personal-details-during-a-login.md#amendment-2027-01-01-fill-goes-on-with-the-login)).
A login that stopped with `detail-reprompt` enters the handler itself, out of
its watch, once the vault took the master password
(`apps/extension/src/login/runtime/detail-reprompt.ts`;
[amendment](adr/0061-personal-details-during-a-login.md#amendment-2027-01-01-a-login-goes-on-after-its-own-master-password-question)).
A link whose value the site refused, as when the login is rejected or the
handler's page shows again, is removed. Only the detail sent last is refused, as
the site went on after the others (`lastPressed`), and one refused in a private
window is kept in the browser session alone. A `detail` handler on a route path
is not entered for the first time while its sign-in state reads `rejected` (S1
with F1 or F2): the login goes on to read the page and marks a failure shown
(`failureShown`). A `password` handler shown but passed over, as when its button
shows again after its press, ends the attempt `challenge` instead of letting a
handler beside it be entered. So does a page that shows this login's passkey
button again after its press: a failed passkey leads to no `password`, `totp`,
`sent-code`, `authenticator` or `code-destination` handler beside it (ADR 0036).
Otherwise one is passed over when it already ran, the item lacks its fact, or,
for a `totp` handler, the login already types a TOTP code (`code-used`), since a
login types at most one code. When every shown handler is passed over, the
attempt ends `challenge`. After the code goes in, the content script watches the
page for 2 seconds before the click: a submit event, unless the page only
checked its field with it through a hidden button it takes out again (ADR 0027
amendment of 2026-12-26), the document unloading or navigating, the field or
form disabled, removed or replaced, the field cleared, the button gone, hidden,
busy, disabled after it was enabled or still disabled half a second after the
code went in, or a new busy indicator in the form each mean the page submitted
the code by itself. So do a page that leaves the path or shows a signed-in
marker or the rejection without the button before the click, and a new document
after the fill. Each counts as the handler's click (`AUTO_SUBMITTED`); the code
is never filled again or followed by a click. A route step that fills only the
`totp` slot, followed by a click on the same path, is watched and settled the
same way. A passkey button's click, a handler's or the route's, counts as done
by the page too once Pateat answered the page's own request there with the
login's item, and the button is not pressed
([ADR 0034 amendment of 2026-12-26](adr/0034-answer-page-passkey-requests.md#amendment-a-request-in-place-of-the-buttons-press-2026-12-26)).
A button rendered again at the same locator and a status message alone, such as
a digit counter, are not signs, and a status message never refuses the code.
While a handler's or the `passkey` route's clicked button, or the button of a
code the page submitted itself, still shows in that document, the page is
neither judged nor settled for up to two minutes; then it ends `challenge`. For
a passkey button it does so 15 seconds after Pateat's answer already when the
button can be pressed again and the page waits for nothing else. Once answered,
a login that ends so, or on a new document that shows that button again, never
starts again by itself (`leftAfterAnswer`, `passkeyRefused`,
[ADR 0036 amendment of 2027-01-02](adr/0036-passkey-after-the-identifier.md#amendment-a-pressed-button-that-stays-after-the-answer-2027-01-02)).
A sent code's page that then names an authenticator app beside its empty input,
and does not say that a code was refused, is the next page: the hold ends, and
that `sent-code` handler does not count as shown again (`sentCodeLeftForApp`). A
document that shows another path than the handler's, where none of the inputs
the login filled holds a value any more and no code was refused, is the next
page too, whatever its button is called; after a press that only chose how to
get a code, one that asks for a code is. At the handler's own path, a page is
the next one once those inputs no longer show and every input for a code it
shows, at least one, is empty, unless a refusal was seen there. The next page is
read as any page after a step (`movedInPlace`, ADR 0027 amendments of
2026-12-27,
[the next page](adr/0027-per-account-login-routes.md#amendment-2026-12-27-the-next-page-in-the-same-document)
and
[another input](adr/0027-per-account-login-routes.md#amendment-2026-12-27-another-codes-input-at-the-same-address)).
A `passkey` handler's page and a press left to the person stay held.
Once a sent code was typed on a path, a `totp` handler there needs such a page,
in a new document too, and one that refused the sent code gets no app's code
from this login. The `passkey` route's button whose press led to no passkey
request ends no login: once an answer of the site to the page's scripts came
back with an HTTP error after the press and three seconds passed since the last
of them, or the two minutes ran out, the login goes on to the password variant
it recorded, or to the SSO method chooser that picked the passkey, if the page
still shows the same sign-in form without a failure, an unsolved CAPTCHA or a
new modal dialog, the person did nothing in it and no embedded page, new tab or
popup window may ask for a passkey
(`apps/extension/src/login/runtime/passkey-unasked.ts`,
[ADR 0034 amendment of 2026-12-25](adr/0034-answer-page-passkey-requests.md#amendment-a-button-that-leads-to-no-request-2026-12-25)).
A new document of the tab that shows the `passkey` route's button
again ends `challenge` at once, and so does one that shows a handler that
already ran and no other that qualifies; a handler shown there that still
qualifies is entered, but none of those beside a `passkey` handler that already
ran. Each round of the observation that nothing above explained also reads the
page's sign-in state ([ADR 0029](adr/0029-local-sign-in-state.md)): on the
`password` and `passkey` routes, evidence of a sign-in in the fully loaded
document completes the login as `authenticated` at once, without waiting for the
budget
([ADR 0029, amended 2026-11-03](adr/0029-local-sign-in-state.md#amendment-read-the-result-at-once-and-correct-it-2026-11-03));
a page that may be the next sign-in step after the final `advance`, a page still
exchanging Pateat's passkey answer and a login on its way to a stop are left to
the settled reading. When the result settles, the sign-in state is read again
first, once its document has loaded (its `load` event is waited for, at most 10
seconds): evidence of a sign-in completes the login as `authenticated`, and a
failure shown next to the sign-in fields (S1 with F1 or F2) ends nothing on the
`password` route: the result is unknown, marked `failureShown`, and the login
goes on being watched while the tab asks for an account
([ADR 0029, amended 2026-12-25](adr/0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)).
On the `passkey` route it is a `challenge` (owner, 2026-10-24 22:45 UTC). In the
submitted document F1 and F2 are a new mark or new alert text. When the sign-in
form comes back in the first new top document of the tab after a password
submission, announced within 30 seconds of it, any mark on its sign-in inputs or
any text of an alert next to the form counts (inside it, named by one of its
inputs, or sharing a container with it that is not the body and holds no page
chrome, no `main` area and no other shown form with a shown, enabled field to
type in or pick from, as a passkey or social sign-in form of buttons and hidden
inputs is not), also while a CAPTCHA
shows; this also marks a login already watched after the submitted document's
reading. Later documents and pages after an `advance` or passkey step
are not read this way. No failure rejects a `sent` login that submitted only the
address. Otherwise a page no check explains is sent to be judged unless it still
shows a fill field of any of the route's variants on a route path or a signed-in
marker (on the `passkey` route, its button or a fill field of any `password`
variant on its path or a `password` route path). A marker counts for nothing,
here and when it would complete a login, on a page whose heading asks for a
one-time code or where to send it
([ADR 0029 amendment of 2026-12-24](adr/0029-local-sign-in-state.md#amendment-a-marker-on-a-page-that-asks-for-a-one-time-code-2026-12-24)).
Nor does it complete a watched login on a page that
[showed it before the login](#markers-shown-before-a-login).
This applies to later documents of the tab too, while
the attempt has not ended. Before such a page would be sent, a stay-signed-in
question is answered instead
([ADR 0065 amendment of 2026-11-22](adr/0065-optional-pages-after-a-sign-in.md#amendment-2026-11-22-a-native-login-presses-yes-on-a-stay-signed-in-question)):
once the attempt has sent its credential (as for `optional` below), in the tab's
page on the recipe's own origin, for a login that is not watched, has no stop,
does not only fill and is not an SSO flow's IdP login, the document reads the
page with the SSO flow's IdP reading
([ADR 0026](adr/0026-sign-in-through-identity-providers.md)) and the login's own
username, which never leaves it. A page whose own title or heading asks to stay
signed in, with no sharing or access wording, no other or masked account, the
login's account shown exactly and one button labelled Yes or はい, has that
button pressed, at most once per login: prepared first, its destinations off the
page's origin checked under the login item's rule (ADR 0051), read again with
the same checks and authorized by the worker before the pointer events and
before the click, and refused for a native attempt the SSO coordinator
cancelled. A press whose answer went with its document counts only once its
click was authorized. That page is not sent (`not-sent` `stay-signed-in`) and
nothing is learned from it; the page after the press gets the step's usual
budget and is then read and judged as any page, and a question shown again goes
to the judge. Any other reading, or a press that fails, leaves the page to the
judge, which answers `challenge` for such a question. The page of a login's stop
before its item's missing password, and one with a passkey button the recipe
lacks (ADR 0036 amendment of 2026-12-25), are the exception: sent as a stop's
page, it must show a fill field of the route or an element of a handler of its
path, and the service keeps only a `passkey` handler from it
([ADR 0036](adr/0036-passkey-after-the-identifier.md), owner 2026-10-13 05:39
UTC). So is a `password` login's page without a chooser or a stop, on the
recipe's own origin in the tab's page or a frame of it (ADR 0086), that still
shows a route fill field on a route path, with its sign-in state read and no
failure beside it (S1 with F1 or F2), when its description also shows, in a form
other than every shown route fill field's, a text, tel or number input that is
no route fill field and a button of that form (`showsBesideForm`), and its path
has no `detail` handler: sent with `beside: true`, it is judged under its own
prompt version and instructions, and the service keeps only a `detail` handler
from it (other handlers logged with `beside`) and any other answer, or a
`challenge` that adds no `detail` handler, as `unclear`
([ADR 0061](adr/0061-personal-details-during-a-login.md)). Any other such page
is described, then not sent (`sign-in-shown`). At most 2 pages count per effect
step: the attempt counts a page once its complete description is in hand, before
the request, so a restart during the request cannot resend without bound. A page
is given back only after a temporary refusal before any model call (a busy
service, the service's own 429, an unreachable service, no paired service, a
rejected device, or a request that failed before the model). Permanent refusals
such as `already-judged`, `not-judgeable` or `recipe-conflict` count, and so do
the provider's rate limit, a timeout and an unexpected answer, which may follow
a model call; so a settled login sends at most 2 counted pages per effect step
plus retries after temporary refusals. A page whose description is incomplete,
failed or of another path is not sent and does not count. A judged page's path
carries `[id]` in place of each segment that may hold a token, as every observed
page's does ([ADR 0039](adr/0039-redacted-token-path-segments.md)), so pages
that differ only there share one judgement, its locators never use an attribute
value that may be a token, and a field no locator names is left out unless it
may be a sign-in field (ADR 0029); an input of a split code whose first input is
located is left out too, and the first says how many there are (`digits`, ADR
0027 amendments of 2026-12-24 and, for boxes that may hold letters, 2026-12-25).
Since ADR 0039 a handler is learned on a path with `[id]` too, and matches that
page of every tenant. A disabled field that may not be a sign-in field is left
out too: the request says so (`partial`), the page then completes only on
`signed-in`, and the service keeps the model's abstention on it as `partial`, so
the path is judged again when a page of it is described in full (ADR 0029). A
path kept `challenge` is judged again once its page is described with other
inputs, as a code field that was not yet drawn when it was first judged (ADR
0029 amendment of 2026-11-06), and so is one kept `unclear`, as another page of
the path that asks for a step (amendment of 2026-11-11). A page where a route's
sign-in field shows (S1), on any path, is not sent; only an input of a kind
Pateat fills counts as that field, never another element its locator names on
another page nor a one-time code's input, marked `one-time-code` as the one
JetBrains Account swaps in with the email input's test attribute
([issue #1413](https://github.com/risu729/pateat/issues/1413)) or named so by
its own label or placeholder, as Visit Japan Web's with the email input's ID
([amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator)),
while the passkey route's button counts as shown. A handler's click is a new
effect step. A `challenge` verdict that added a handler hands back the newer
revision: the attempt takes it over (`REVISED`) when it only adds handlers,
signed-in markers or code pages of other origins, and runs the handler on the
page it is on. A resumed attempt accepts a newer cached revision on the same
terms only while the worker still holds its recorded revision; after a worker
restart only the recorded revision resumes. A resumed attempt that its cached
recipe no longer runs (a revision that replaced its own, any other one after a
restart, or a recipe or layout the cache no longer holds) ends on the page that
resumes it, `blocked` `policy-changed` with cause `recipe-changed`; that page is
refused `recipe-not-found` and nothing is filled there. A lookup that could not
read the pairing or the recipe cache leaves the attempt to resume (owner,
2026-10-23). Later pages of the tab treat it as any login stopped
`policy-changed`: one that submitted is resumed while it holds the site for 5
minutes (ADR 0022, owner 2026-10-24), and then the tab's next page that shows a
recipe's first step asks and only fills (ADR 0021 D); one that submitted nothing
lets the tab's next page log in. What the judge answers settles the login on the
`password` route as the ADR's outcome table says: `signed-in` completes it,
`rejected` marks a failure shown (above), and `challenge` ends it `challenge`.
The model's answer `error`, for a page that only reports an error of the site,
the connection or the session, reaches such a login as a `challenge` without a
handler, or as `rejected` on another origin its tab moved to, and the service
keeps no verdict of that page
([ADR 0029](adr/0029-local-sign-in-state.md#amendment-a-page-that-only-reports-an-error-2026-12-31)).
`optional`, a page after the sign-in that only offers something the person may
put off, such as a check of two-factor settings or an offer to add a passkey,
while the person could already reach the account
([ADR 0065](adr/0065-optional-pages-after-a-sign-in.md)), completes it as signed
in, confirmed, watched or not, and presses nothing: the page stays as it is. It
does so only once the attempt's credential went back (the item's password or a
second factor's handler it submitted, or Pateat's answer to its step's passkey
request, on any route; ADR 0065 amended 2026-11-08), when the page confirmed no
sign and no evidence before the request and the loaded document still shows none
after the answer on the same path, the description left out no disabled field,
the page shows no radio button, select or text area, or an ARIA widget for one,
outside a site search (`inputLeftOut`; disabled and styled ones count, a page
footer's select does not), and the login has no stop before a missing password;
otherwise it ends `challenge`, or before the credential settles as an undecided
page without completing. A moved login (ADR 0022) completes on it after the
move's own re-check, on the path it was judged on, once the attempt sent the
password, a TOTP code or a passkey answer, without a stop and with nothing left
out. The judge's own answer fails closed too: `optional` on a page with any
input other than a search box counts as `challenge`. The service learns nothing
from it, no marker and no handler, since the page's elements may never show on
the usual signed-in page, and does not reuse it: a later login that reaches the
path is judged again. An `unclear` answer completes it, as a warning marked
`completed`, only when the page confirmed no sign and no evidence (S1 to S5, E1
to E3) before the request and still shows none in the loaded document after the
answer, the login is not watched, the description left out no disabled field,
the attempt's credential went back as for `optional` above, on either route (ADR
0029 amended 2026-11-08; a path judged signed in before needs none), and the
model abstained or the service answered `already-judged`, `judged-signed-in`,
`judgement-limit`, `daily-limit` or `monthly-limit`. Only the `signed-in`
verdict or `unclear` with `judged-signed-in` is confirmed (and `optional`,
above); other undecided completions carry `unconfirmed: true`, save no pending
account choice and note no sign-in for passkey registration refusal beyond the
credential they sent (ADR 0007 amendment of 2026-12-25). They show
the yellow unsettled badge and the popup says the login could not be confirmed.
Automation still stops, the site is released to other tabs and later logout
detection is unchanged
([ADR 0029 amendment](adr/0029-local-sign-in-state.md#amendment-unconfirmed-completion-2026-10-14)).
A page with nothing to describe for the judge (`no-candidates`) completes the
login the same way, unconfirmed and without a request, when it shows only click
layers named by their overlaid text
([ADR 0090](adr/0090-click-layers-named-by-overlaid-text.md)) and leaves out no
field or choice (`layersOnly`), in the top document the login's own step ran in,
on a sign-in path of its route, with none of the route's sign-in inputs found
there even hidden, once the attempt's credential went back, while the login has
no stop and is not watched, or settled as unknown in that same document and is
read again once the document says it shows something or only click layers, and a
fresh reading on that path still shows no sign; any other such page is not sent
and is read again once it shows something, and `recipe.judge` names the first
condition that did not hold as `emptyMiss`
([ADR 0029 amendment of 2026-11-28](adr/0029-local-sign-in-state.md#amendment-a-page-with-nothing-to-describe-completes-unconfirmed-2026-11-28)).
An `unclear` answer on a page with a confirmed sign of another sign-in step (S2
to S5), or the service's `judged-challenge` for a path judged `challenge` before
in the revision with the same inputs and the same code source (an authenticator
app's, a sent one, or neither;
[ADR 0029 amendment](adr/0029-local-sign-in-state.md#amendment-a-judgement-for-each-code-source-of-a-path-2026-11-17)),
ends it `challenge`. Anything else, including the service's `judged-rejected`
for a path judged `rejected` before, its `judgement-unanswered` for a path whose
request of the last ten minutes has no verdict, and a page that was not sent,
leaves it unknown.
A login that stops before its item's missing password
([ADR 0036](adr/0036-passkey-after-the-identifier.md)) never reads the username
in the header or navigation (E2), after its steps, while watched or on a move to
another origin of the site, since the page after the identifier may show it
before the sign-in; an `unclear` answer that would complete it ends it
`challenge` instead, watched. Nor does a `sent` login read it on a sign-in path
in the document its press ran in, before any handler of it ran: only the address
was submitted there. Where that page keeps the route's sign-in inputs hidden, it
goes to the judge with `addressOnly`, and even the judge's `signed-in` does not
complete it: the service keeps only a `challenge` and its handlers from such a
page, never a marker or another verdict, and answers it from no judgement of the
path's other pages, so a wrong answer never keeps its `link` handler from being
learned
([ADR 0029 amendment of 2026-12-24](adr/0029-local-sign-in-state.md#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24)).
After a recipe's final `advance` step on its first
`password` variant, a page that has loaded and shows, for a second on one path,
a password input other than the recipe's own fields while the recipe fills no
password, or a username or email input other than them while the recipe fills no
username and none of its fill fields is writable on the page, outside any form
with a `new-password` or `one-time-code` input, or whose only field is marked
`new-password` on a page that reads as a sign-in page (below), is not judged
(the recipe's own fields are the inputs its fill targets each find alone: a test
attribute the identifier input shares with the password input added beside it,
as on JetBrains Account, names neither,
[issue #1413](https://github.com/risu729/pateat/issues/1413)): it is sent once
per step to continue the recipe, offering only the slots the recipe does not
fill yet and no custom field its generated slot map already names (`CONTINUING`,
recorded before the request and given back by `UNCONTINUED` only when the
generation claim is freed or the request was not sent, as for the first page,
and not after `recipe-revoked` or `recipe-conflict`; the document that sent it
never sends it again). The attempt takes the returned revision over
(`CONTINUED`) when it keeps every step of the recorded one, only appends steps
that fill none of its slots again, and a dry run of its route still resolves to
its account, with the slots a saved binding lacks filled as at a login's start
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot));
its step and submission budget grows by the appended steps and effects. A
revision not taken over is logged with why (`recipe.generate` `notTakenOver`).
The advance that the continued revision now follows had no next step when it
ran, so it was measured with nothing and the takeover alone moves the login on.
The request is kept in the worker's memory, so a later document of the login
waits up to 100 seconds for its answer. A spent or unusable request on such a
page settles `unknown` without a judge call
([ADR 0018](adr/0018-recipe-generation-route.md#continuing-after-an-advance)).
Since 2026-10-18 the click of a learned `password` handler that is the last step
of the plan after the recipe's final `advance` is continued the same way
([ADR 0048](adr/0048-password-method-button.md)): its page is checked for
continuation before the click's hold, so the button left beside the shown
password form does not hold it, the continued steps follow the handler's in the
plan, and the handler stays in the recipe.

Some sign-ins ask for the password on a page of its own whose input is marked
`new-password`, as Lenovo ID's
([#2334](https://github.com/risu729/pateat/issues/2334)). Such a page is
continued, and its steps are stored with `signInPage`, only when
([ADR 0018 amendment of 2026-12-25](adr/0018-recipe-generation-route.md#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password),
owner):

- the login's last steps typed the item's username and advanced
  (`advancesUsername`), in the tab's own page;
- that password input is the only thing to type in or choose from outside the
  site's own header, navigation and footer, with no other password input or code
  field anywhere (the service trusts the extension's mark for the former, as a
  description does not tell a footer's field from the page's);
- its button's whole text signs in and does nothing else, and no other text of
  the page's own creates an account or sets a password (`readsAsSignInPage` in
  `packages/contracts/src/sign-in-page.ts`); and
- the model calls the page a sign-in page. Its request says that the account's
  address was entered on the page before, with a prompt version of its own.

`signInPage` in `apps/extension/src/page/sign-in-page.ts` reads the page itself:
all that `<main>` or the dialog around the field shows up to the form and
shortly after it (`page/area-text.ts`), what describes the field and the button
even when hidden, the level-1 heading of the site's header and what a ticked box
says, without the rest of that header, its navigation and footer, links, and
boxes not ticked with, for a reward scheme's, what stands beside them. For a
field in neither `<main>` nor a dialog, a header or footer that an element
smaller than the page holds with the field, as a card's, is read as the page's
own (`inSiteChrome`). It also gives
the title, the heading nearest above the field, the field's words and the
button's, which the description carries on the field (`signInPage`), the service
stores on both steps, and the model never gets. A page whose words hold a
username is not sent (`username-shown`).

A login that runs such a step asks the same function while it waits for the
field and the button (the readiness's `signInPage`), before every character and
before the press, and needs exactly the stored words. Once either check fails,
nothing more is typed or pressed, and a password this login typed there, not
edited by the person since, is cleared, whatever ended the step. The login ends
as for an element that did not show, with the reason `not-sign-in`, or
`other-words` for a page that still reads as a sign-in page. The latter, met
before the password is typed, is first sent for repair
([ADR 0041](adr/0041-repair-stale-recipes.md), `repairMissingStep`), and the
login goes on by the layout with the new words. No login starts at such a step.

A top-level `password` login whose result stops at `challenge`, for any reason,
or settles as unknown is watched for 10 minutes from that moment
([ADR 0027](adr/0027-per-account-login-routes.md#watching-after-a-challenge),
owner's choice on 2026-10-12): the record keeps a `watch` (its start, the
document it began in, and its own judged pages). A `challenge` login moves to
the `watching` state, where it runs no step: each new top-level document of its
tab and origin, other than the one the watch began in, is only read. A signed-in
marker, except one the page
[showed before the login](#markers-shown-before-a-login), or a `signed-in`
reading of the loaded document completes the login as
soon as it shows; after 3 seconds without either, the sign-in state is acted on
as after a click: a confirmed `signed-in` reading completes the login, and a
page with no sign of a sign-in going on and no evidence (the `judge` decision)
is sent to be judged, at most 2 pages for the whole watch, counted apart from
the effect step's own. `signed-in` completes, so does `optional` on a page with
no sign once the password or a second factor was sent (ADR 0065), `rejected`
marks a failure shown and leaves it watched, and any other answer, a refusal
such as `already-judged` or a spent budget leaves it watched, logged as a
warning; a judge that adds a handler is never followed while watched. A login
whose result settled as unknown keeps its checks of later pages as before (its
next step, a handler, a continuation), and its judged pages also count against
the watch's 2. While a login is watched, each later page of its tab gets the
origin's first steps to watch for. A watched login never signed in, so one of
them ready in a new document is no logout
([ADR 0021 D](adr/0021-account-choice-outside-settings.md); owner, 2026-10-13):
the login ends (`WATCH_ENDED` with `abandoned`) as `blocked` with
`challenge-abandoned` from a `challenge`, or `watch-abandoned` from a result
settled as unknown, and its record is forgotten. Only that tab asks
(`pateat.login-stopped-asks.v1`, as after a login stopped after a submission)
and, with one account to use, fills without pressing anything; the site's other
tabs log in as before. Until then, the watched login holds the site against its
other tabs for the whole watch, also past the 5-minute hold, so a new tab is
refused `origin-busy` instead of sending a second code (owner, 2026-10-23); only
the watched tab's own first step ends the watch. Holds and asks never cross
between a tab in an incognito window and one outside, which keep separate
cookies. When the watch is over, the next page of the tab ends the login where
it stopped (`WATCH_ENDED`: `blocked` with `challenge` or `unknown-submit`)
without changing the record's last change time, so it holds the site only until
5 minutes after that time; a login stopped after a submission is then handled as
before, also on a page the watch already followed, other than the one it began
in. If the tab still showed that page when the watch ran out, as a robot check
the person solves late, its next page within an hour of the watch's start is
watched for 10 more minutes, once, unless it shows the recipe's first step
(`lapsedWatch`, `renewWatch`;
[ADR 0027 amendment of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-page-left-only-after-the-watch-ran-out)).
A restart keeps the watch, and the document the watch began in is not read
again: a restarted worker that resumes a login whose result settled as unknown
in that document runs no check there, and the tab's next page or one after the
watch's 10 minutes is handled as before (agent fix applying ADR 0027,
2026-10-17; a bank's settled login in the owner's Chrome was read again in its
submitted document after each worker restart). A route of that document to
another path in place, as a single-page site's after its sign-in, is read once
as the tab's next page (ADR 0027 amendment of 2026-10-25). So is a page of the
top document whose judged page showed an open modal dialog in front of the
route's sign-in input hidden in a closed dialog, once one of the modal dialogs
open then closes, as ANA's confirmation of the sign-in once the person pressed
ログイン in it: the document is asked so (`login.extract.watch` with `modals`)
before the judge's answer, checks at each change of the page for at most the
watch's time left, and is asked at most 3 times in all with its asks for a page
that described nothing; the asking is in memory, so a worker restart forgets it.
On any login's page with no sign, watched or not, a route's sign-in input only
hidden in a closed dialog does not keep the page from the judge, with or without
another modal dialog open, and such a page completes only on the judge's
`signed-in`; an input hidden outside every dialog still does. ANA's step's own
page in real Chrome on 2026-12-10 was signed in with no confirmation and its
three dialogs closed, the inputs hidden in one. Such a page goes with `rejudge`,
and a signed-in marker that shows there without proving the sign-in no longer
holds it back as `marker-shown`; never a code page whose words say where its
code comes from, watched or not, whose `totp` handler a login takes over and
whose kept judgement the service keys by that source. The service judges such a
page afresh for that login only: no kept row answers it and its markers do not
stop it, and nothing of it is kept (no `page_judgements` row, handler, marker or
revision), since the path shows both the confirmation and the signed-in page. It
counts toward the recipe's 200 judgements a UTC day; once those are spent, the
request is answered as without the flag. That limit counts every request sent to
the judge once, whatever its verdict and fallbacks: a page judged again, a
stop's page and an SSO return page included. The entry is written in one step
with the check, just before the request's first model call (before a paired
device with its own key is handed that call), in `judgement_requests` on the
service and in `pateat.device-generation.v1` on an unpaired device, so
concurrent requests never pass the limit together; deleting the request log does
not reset it
([ADR 0027 amendment of 2026-12-24](adr/0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)).
A login sends at most 2 such requests after each
effect step, counting its taken-over handlers' steps, and 2 in its watch, so 4
with one submit step and no handler; a request may make more than one model call
(another model, the standard speed after a fast call, or the same call after a
timeout)
([ADR 0029 amendment of 2026-12-10](adr/0029-local-sign-in-state.md#amendment-a-closed-sign-in-dialog-2026-12-10)).
Leaving the origin without a confirmed sign-in ends it the same way where it
stopped, not `left-origin`, so its first step showing again later in the tab is
no logout either (2026-10-13). Newer settings end it `policy-changed` only when
they no longer allow its account on the page; otherwise the watch takes over
their revision, since it only reads, so another site's saved account choice does
not end it. The `passkey` route is watched as the `password` route is since
2026-11-08, its unproven pages settling as unknown and a rejection on it ending
`challenge`, as the held click's limit and its button shown again do; a login in
a frame is watched too, and the page that replaces its frame's page during the
watch is read for its result
([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)). Whether that frame is
gone is asked with `login.frame.present` by its frame ID alone, which the
`document_start` content script (`login-start`) answers in every document, and
the move is kept in `leftFrames` until a hello of the tab's top page ends the
login. The attempt store is `pateat.login-attempts.v5` since the login's site
time (2026-10-18); a previous store is left unread, as one record that no longer
parses would stop the whole store from loading.

Chrome use coordination is an open integration gate. Expose a scoped status
contract for a future trusted consumer, but do not assume Chrome use already
waits for it. Coexistence tests must include overlapping actions; avoid claiming
race-free operation before a wait/ownership mechanism is established.

### Markers shown before a login

Some sites show their sign-out link to everyone. A page that shows a signed-in
marker while no login of its site is signed in or undecided is therefore
remembered, and the same marker on it completes no watched login
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-marker-the-page-showed-before-the-login-2026-12-30),
`apps/extension/src/login/runtime/seen-markers.ts`).

- `noteSeenMarkers` reads the tab's page once per announcement when the page
  starts no login. `rt.seenMarkers` keeps the origin, the path, whether the tab
  is incognito, the markers and the time. It has at most 64 pages and is stored
  in `storage.session` as `pateat.login-seen-markers.v1`, so it survives the
  worker's stops.
- An entry counts for 30 minutes after the page was last kept
  (`SEEN_MARKER_MS`), compared when it is read. An expired entry stays stored
  until the next page is kept. A confirmed sign-in to the site, an account
  switch's sign-out and the end of the incognito session remove the entries they
  concern.
- `markersSay` decides what a marker says for a login: `proved`, or `seen` for
  a watched login on such a page, also in a tab that the login's tab opened
  (`opened-tab.ts`). `seen` gives the sign `e1Seen` and, without other evidence,
  the reading `unknown`. The judge is not asked (`recipe.judge` `not-sent` with
  `marker-shown`), and the watch stays as it was.
- The popup's status keeps what the login's last other page showed. A new page
  withdraws the agent's notice, so `notePage` then tells the agent that result
  again: `sign-in-shown`, `error-page:N`, or nothing. `failure-shown` comes
  again earlier, with the report that the login goes on in the new page.
- A login that ends on a page of another origin which refused it tells the agent
  `error-page:N` or `failure-shown` as well (`moveToAgent` in `move-doubt.ts`,
  [ADR 0022](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in)).

### A code on another origin of the site

A login's steps, handlers and markers run on its recipe's own origin. One page
elsewhere gets something typed: right after the password, a page on another
origin of the login's registrable site that asks for the authenticator app's
code
([ADR 0022 amendment of 2026-12-25](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site),
`apps/extension/src/login/runtime/moved-code.ts`).

1. `endLeftLogin` finds that the tab's new top page asks for a code and nothing
   else, and that the move fits (`movedCodeFits`: HTTPS, the same site, at most
   30 seconds after the step that sent the password, without the time of a robot
   check on that origin, no code typed). The page
   then holds the login (`rt.movedCodes`, memory only), and it and its frames
   start none of their own. The document announcing itself again goes on with
   its hold (`heldForCode`).
2. `check` reads everything anew: the tab's document and path, site access, a
   pause or exclusion, automatic sign-in there, the settings, the login's own
   item against the page's whole URL, and its authenticator key.
3. The input and button come from the recipe's `movedCodes`, found by origin and
   path, while the page still has them (and, for an entry without a button,
   shows none in the code's form), or else from one judgement of the page,
   whose `totp` answer the service adds there, in place of the page's old entry
   (`addMovedCode` in `packages/inference/src/assemble.ts`).
4. The page types the code and then presses the button once it is enabled: two
   `login.execute` commands with `codeStart` `moved-totp`, bound to the document
   and path. Before each the document reads its own words, inputs and shown
   account, and whether the code's form shows an amount (elsewhere on the page
   it may be an advert's, `codeShowsAmount`), and asks the worker, which runs
   `check` again (`authorizeMovedCode`), at most 60 seconds after the password
   for the typing, or 30 seconds after a page that a robot check made come
   later. Before the first the login's record is stored with `codeTyped`, which
   keeps any later page of it from typing another code, and the site's code
   pages are held for 10 minutes (`holdCodeStarts`), so a refused code's page
   starts no new login by that origin's own recipe. A page that sends the code
   by itself, or goes away with it, is not pressed.
5. The code counts as the login's credential step from then on
   (`lastCredential`), so the tab's next quiet page completes the login. For a
   page that changes in place, `login.code.gone` waits for the input to go away;
   the login completes once the page reads quiet on another path, or shows the
   account's username.

Apart from that mark the attempt does not change while a page holds it. A
refusal, a page that asks again or the end of the hold (60 seconds after the
password, or 30 seconds after the code or after a page that a robot check made
come later) ends it `left-origin`, and no second code is typed. A robot check in
place of the page after it keeps the hold, within the login's wait for the site
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30)).
`login.moved-code` in the [local log](#local-log) says which.

### A login that ends in a tab it opened

A site may show its signed-in page in another tab, as one that posts its form to
a named window, and leave the login's page as it is
([ADR 0022 amendment of 2026-12-26](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened),
`apps/extension/src/login/runtime/opened-tab.ts`).

1. Each top page that announces itself in a tab with an opener is kept with that
   opener's undecided login of the page's origin, when the login's last step had
   submitted by then and its own page showed no failure (`noteOpenedTab`,
   `pateat.login-opened-tabs.v1` in session storage, the tab's latest 8
   documents until it closes). A document keeps its first entry, also when the
   person goes back to it. For a window that a background tab opens, Chrome
   names the tab in front as the opener. The login is then the only one of the
   origin whose last step, or the passkey answer it asked for, came within 30
   seconds before the tab was created (`unnamedOpener`,
   [ADR 0022 amendment of 2027-01-02](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2027-01-02-a-window-a-background-tab-opens)).
2. Before the page is admitted, `endOpenersLogin` reads it for that login, in
   the same incognito state only. A signed-in marker of the recipe or the
   account's username in the header or navigation on the loaded page, with no
   sign of a sign-in, completes the login; a page without either may be judged,
   once per login (`pateat.login-opened-judged.v1` in session storage until the
   login ends) and within the login's own limit of pages, and only `signed-in`
   completes. Anything else leaves the login as it was.
3. The login takes `OBSERVED` `authenticated` with `openedTab` and keeps its own
   document. The form that document still shows is then no correction of the
   result and no logout (`leftByOpenedTab`), until the tab shows another
   document or the person picks an account or switches there. Nor is that
   document a page after the login (`onLeftPage`): it is not classified, and
   gets no verification fill, code or card by itself; the person's **Fill**
   press still works.

### Windows a site opens at login

With the optional `contentSettings` permission, Pateat allows pop-ups for the
page's origin during its own press
([ADR 0009 amendment of 2026-12-26](adr/0009-install-time-https-site-access.md#amendment-2026-12-26-windows-a-site-opens-at-login),
`apps/extension/src/login/runtime/login-windows.ts`).

1. `runSteps` awaits `allowWindows` before the last checks of a press that
   submits the login or asks for a passkey on the tab's own page. It returns at
   once without the permission, and a call that fails never stops the step.
2. `windowsAnswered` starts the rule's 30 seconds again when the page answers
   the press, or takes the rule back when nothing was pressed or the press is
   left to the person. `windowsOver` takes it back when the press was not sent
   or its page is gone; it names the operation, so an older run in the tab ends
   nothing of a newer login. The next fill or press ends it in `allowWindows`.
   `reviewWindows` checks the rest, as whether the login ended or the page left:
   with every write of the login records, at a new page of a tab, when a passkey
   request is over and when the time may have run out. A login that settled, and
   a window that opened, end nothing.
3. `rt.loginWindows` keeps in memory which tab's press needs which origin,
   ordinary and private windows apart, and runs every change of Chrome's rules
   in one queue. `clear` drops all rules of a scope, so the ones still needed
   are set again after it. A timer and the `pateat.login-windows` alarm, set
   before the rule, stand for the rule that ends first.
4. A starting worker clears both scopes, so the alarm only has to wake a stopped
   one. `login.windows.withdraw`, which only the settings page may send, clears
   them and then removes the permission.

### Limits of the step executor

Read from the code on 2026-10-17; none of these is handled today, and none is a
decision to keep it. Generated recipes hold only preparing fills and clicks
(`packages/inference/src/plan/page.ts` and
`packages/inference/src/plan/generated.ts`), so the cases about other step kinds
arise only from recipes written by hand.

- At most 100 login records, one per tab and origin, are kept. A record stays
  after its login ended, until its tab closes or the record is released (a
  logout, the sign-in form shown again after a rejection, or the end of a
  fill-only login), so with 100 records a new tab and origin pair is refused
  `attempt-limit`. So is the next login of a tab whose record ended
  `account-switched`, though it reuses that record's place.
- A step's operation is valid for 15 seconds from when the worker builds it,
  again from the end of the policy check that follows its intent (except for the
  click that submits a typed one-time code), and again from when the worker
  delivers it to the page, after the step's vault reads and last policy check
  ([ADR 0026](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-21-an-idp-steps-operation-counts-from-its-delivery)).
  A `wait` step therefore ends at whichever comes first, its own `timeoutMs` or
  that limit, so a `wait` of 15,000 ms always ends a little early. A page whose
  authorization of the step, which checks the policy again, ends past the limit
  refuses the step, and the login ends `cancelled` (`not-authorized`) without a
  retry.
- A page that replaces or hides a field while a value is typed into it, or
  changes it so that the value or secret no longer fits, or moves to another
  path meanwhile, ends the login `cancelled` (`field-changed`, `page-changed`).
  Every `cancelled` answer ends the login, even one caught before the first
  character went in, so it is not tried again.
- A `wait` step, or an `assert` that an element is absent, gives no element to
  look for, so it cannot confirm that an `advance` on the same path went on;
  neither can a next step that names the advance's own element, or a step of a
  handler. Such a login does not go on to its next step: once the reconcile wait
  ends it is read as after a submission (a signed-in marker or state, a
  rejection, the judge), and otherwise settles as unknown.
- Steps after a fill that submits through its own event (`effect: "submit"`)
  never run: that fill ends the recipe's steps, while a submitting click may be
  followed by more.
- The handlers that may be entered on one path, with the route's fields in the
  same form, are observed in one bound of 24 elements, taken in recipe order. A
  handler whose elements no longer fit is never entered there.
- While a code is watched after it goes in (a `totp` handler's, or a route's
  code fill followed by its submit click), any navigation of the document counts
  as the page submitting the code, including a same-document URL change such as
  `history.replaceState` or a new fragment on the same path; the button is then
  not clicked.
- A message to the page has no time limit of its own: a document whose content
  script never answers keeps its login's step waiting until the document goes
  away.

## Extension icon

The owner chose the logo on 2026-10-11: a Roman arch whose keystone completes
it, after the Latin name ("let it be open"). The arch is green `#1C9A7E`, the
keystone gold `#E0A100`, and the background is transparent. Both colors stay
visible on light and dark Chrome toolbars; the mark avoids blue and shield
shapes so it is not confused with the official Bitwarden extension. The source
is `apps/extension/icons/icon.svg`; `mise run render:icons` writes the committed
PNG files in `apps/extension/public/icon/`, drawing the 128 px store icon at 96
px with transparent padding.

Pateat shows no Bitwarden logo. Bitwarden's
[trademark guidelines](https://github.com/bitwarden/server/blob/main/TRADEMARK_GUIDELINES.md)
allow its logos only with written permission, and open-source licences grant no
trademark rights. Pateat names Bitwarden only in plain text, to say which vault
it connects to, and marks Bitwarden in the settings page with the generic
`lucide-react` `Shield` icon (owner, 2026-10-13 15:02 UTC); the shield stands
for Bitwarden there, so Pateat's own mark still avoids shield shapes. This
follows independent Bitwarden-compatible projects checked on 2026-10-13:
[Vaultwarden](https://github.com/dani-garcia/vaultwarden/blob/main/README.md),
which renamed from bitwarden_rs to avoid trademark and branding issues, and
[Keyguard](https://github.com/AChep/keyguard-app/blob/master/README.md) use
their own logos and state that they are not associated with Bitwarden, Inc.
Small launcher plugins such as the
[Raycast extension](https://github.com/raycast/extensions/blob/main/extensions/bitwarden/package.json)
use the Bitwarden shield without any stated permission, although the guidelines
require it. Using the logo needs Bitwarden's written permission first.

The toolbar icon shows whether Pateat can log in without asking for a password,
as the Bitwarden extension shows its lock state (owner-approved). Unlocked shows
the logo; locked draws the whole mark gray `#8A8F98` with the keystone lifted
out of the arch (`apps/extension/icons/icon-locked.svg`). The icon is unlocked
only when at least one vault connection exists and every configured connection
holds an active local vault record, so automatic unlock needs no password;
otherwise, including an unreadable record, it is locked. The manifest's default
action icon is the locked one; the worker re-reads the records when it starts,
at browser start, after each vault record write and after each settings-page
connection request (`apps/extension/src/connections/action-icon.ts`). The owner
confirmed the switch in installed Chrome on 2026-10-11 (main 863ad90 or later).
After a full Chrome 154 restart with automatic unlock on main f7d3cf5, the icon
showed the logo with no visible gray phase; this is expected, because the built
manifest's `action.default_icon` is the locked icon and the worker replaces it
as soon as it reads the active records.

The toolbar badge shows, per tab, a waiting account choice, a model request in
flight, and how the last login ended
([ADR 0038](adr/0038-login-status-badge.md);
`apps/extension/src/login/badge.ts`). It replaced a spinning toolbar icon the
owner had chosen at 14:04 UTC on 2026-10-13 and found unexpected in installed
Chrome at 18:56 UTC. While a first page or a continuation is sent for
generation, a sign-in entry page is sent, or a page is sent to the judge, the
badge cycles braille frames (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`, 100 ms each) on indigo, from the send
until the request returns, and at most two minutes, longer than the 90-second
inference timeout. A failed login, or a refusal that stops one before it starts
such as `no-route` for an item with neither a password nor a passkey, shows a
red `!` until the tab starts another login, its top page loads another origin or
it closes; a signed-in login shows a green `✓`, and a login whose result is
unknown a yellow `!`, each for 4 seconds. A waiting choice wins over all of
them. Below the spinner, a tab whose site is paused shows a gray `II` ({A}),
titled with the pause's end, "until turned back on" for an exclusion rule, or
that automatic login is off in private windows. Each write sends only the fields
that changed, writes for one tab are applied in order, the badge is written
again after each page load because Chrome resets tab-specific badges on
navigation, and a tab Chrome replaces (`tabs.onReplaced`) keeps its badge.
Results and spinning tabs are kept in `chrome.storage.session`, so a restarted
worker redraws them. Each frame is an extension API call, so a spin keeps the
worker running, at most for those two minutes; the model call keeps it running
anyway.

Below a waiting choice, a spin and a code wait and over a pause, a login's
result and the site count, the badge shows what the card keyboard shortcut's
last press did in the tab: a green `✓` titled with the card it filled and where
each detail went, a red `!` titled with why it filled nothing, or an amber `?`
when the popup it would have opened did not open
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-keyboard-shortcut);
owner, 2026-12-11 15:45 UTC, instead of a Chrome notification).

While a tab's login waits for a code sent to the person by email or SMS
([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md#delivery-7-the-badge-and-popup)),
the badge shows a white `✉` on blue (`#0369a1`), titled with the channel, where
the wait is for one alone, and the wait's end as a local time, from the wait's
registration, or for one registered before a page asked for the code
(`awaitFirstCode`) from that page on, until a code is typed, the person types or
stops it, or the wait ends, and at the latest at its `expires`. While the popup
asks about a sign-in link from another domain
([ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain))
it shows `✉?` in the amber of a waiting choice, titled with the link's host and
the sender's domain (`apps/extension/src/login/badge-code-wait.ts`). It stands
below a waiting choice and the spinner and over a paused
site's `II`, a login's result and the site count. The wait is held in the
worker's memory only; its tab is stored with the spinning tabs, so a restarted
worker, which holds no wait, draws the badge again without it.

Below those states the badge counts the vault items that match the tab's HTTP(S)
origin
([ADR 0021](adr/0021-account-choice-outside-settings.md#site-count-badge);
`apps/extension/src/login/site-count.ts`): the usable count in teal (`#115e59`),
or the matching count in light gray (`#cbd5e1`) when every match is excluded,
`99+` above 99, with a title that names how many more are excluded or wait for a
custom-field review, why none is usable, and usable items whose URI rules or
passkeys could not be read. A tab whose vault was not checked (locked, not
opened since Pateat restarted, unreadable or being updated) or whose count a
login or an admission stopped shows no number and says why in the title. A count
matches the origin's URI rules for `origin/` and its RP IDs' passkeys in each
enabled connection through the popup's own matchers, so an `http:` page counts
only `http://` URIs, and it also counts on excluded sites. It reads only a vault
the service worker already has open on the stored record's accepted snapshot,
never restoring one, through the login runtime: inside the vault-replacement
hold an admission takes, one crypto job at a time, each only while no login runs
and no page is being admitted. An admission waits for a job already sent and the
count stops before its next one; a stopped count is tried again after 1 to 32
seconds, after the next handled announcement, or when a login ends. A count runs
on a cache miss once the runtime has handled the tab's top-frame announcement,
or 5 seconds after a finished load the page never announced; worker starts, tab
activation and finished loads only show a cached count, and a saved or synced
settings change, an account choice or passkey default a login saves, a vault
record write, or a vault serving a new snapshot after a sync or a restore shows
again what the cache has for the new settings, which clears a count of the old
ones, and counts the misses of tabs whose page announced. Counts are cached per
origin, numbers only, keyed by the settings revision and each enabled
connection's accepted snapshot, at most 200 origins, in memory and in
`chrome.storage.session` (`pateat.site-count.v1`); of each open snapshot's
catalog only the item, group and field IDs that eligibility reads are kept in
memory, until that vault is no longer open on it.

The service's pages use the same unlocked logo as their favicon (owner request,
2026-10-12). The owner web UI links the SVG, which Vite emits under
`/manage/assets/` behind the same Access check as the page. The Worker's own
HTML pages (`services/api/src/pages.ts`, including `/pair/signed-in` and error
pages) inline it as a `data:` URL and allow only `img-src data:`, so the icon
never needs a request to a path that another Access application, or none,
guards.

## Extension UI language

Every extension page (the popup, the passkey chooser, the settings page with its
Bitwarden, sites, sync service and theme sections, and the diagnostics page) and
the toolbar tooltips bundle English and Japanese catalogs with the owner-chosen
i18next and react-i18next libraries (`apps/extension/src/locales/`). Labels,
status explanations, notices, accessible names, `<html lang>` and document
titles follow the language selected on the settings page. Vault names, usernames
and hostnames are interpolated as text; unknown status codes remain visible as
codes. The setting does not change login policy.

As [ADR 0043](adr/0043-extension-language-preference.md) records as amended, the
language is the synced profile setting `language` (`en` or `ja`, absent for
`system`; [ADR 0024](adr/0024-settings-profiles.md)), read from the settings
snapshot in `chrome.storage.local`; `system` takes the first English or Japanese
entry of `navigator.languages`, else English. Each page reads it before its
first render and follows changes a sync or the settings page makes; the worker
reads it at start and rewrites every tab's tooltip when it changes. A notice
already on screen keeps its catalog key and values, so a language change
translates it again without resetting drafts, focus or a running operation.

Bug report text, exported log entries and diagnostic codes stay English. The
manifest description comes from `public/_locales` by Chrome's own UI language.
The service's pages, such as `/manage`, are not translated yet.

## UI text

The owner accepted these rules for the text of the extension's popup, toolbar
icon title, settings page and passkey chooser on 2026-10-23 at 12:46 UTC
([#601](https://github.com/risu729/pateat/pull/601)). The diagnostics page, the
messages of the settings store in `packages/contracts` and the service's pages
are not covered yet. The Japanese catalogs (`apps/extension/src/locales/ja.ts`
and `*-ja.ts`) follow the same rules, with full-width punctuation (。、：),
保管庫, アイテム and デバイス, and toolbar titles that start "Pateat：".

- A line that is a sentence ends with a period: notices, status lines, notes,
  errors and the icon's title. Labels, headings, buttons, menu items, options,
  badges and short state lines such as "Local vault ready" or "Automatic unlock
  off" do not.
- What Pateat does on a site is "log in" and "login"; "sign in" names only
  Bitwarden's and the sync service's sign-ins and a site's own sign-in page,
  form or link.
- Pateat is the subject, not "the extension"; Bitwarden is named, not "the
  provider". Failures say "could not", not "unable to", and what to do next.
- A line says only what is known. A logout that another tab or the site may have
  caused says "You were logged out", and the reason for an account choice after
  another tab's logout or rejected login covers both unless the popup knows
  which one it was (`choiceReason` in `apps/extension/src/login/choice-wire.ts`,
  which says "A login in another tab did not go through." with the choice's
  `rejectedElsewhere`). The icon's title (`choiceTitle` in
  `apps/extension/src/login/badge-text.ts`) repeats that line in its own
  whole-sentence catalog keys but never knows which one it was, so it keeps the
  sentence that covers both. A login whose result is unknown is not called a
  failure.
- A switch is turned on or off ("Turn off automatic unlock", "The vault
  connection is turned off"); "excluded" is kept for sites and vault items.
- The settings page's unsaved changes are "unsaved changes", not a draft; a
  message that asks for **Reload saved settings** says that reloading drops
  them, and only while there are unsaved changes.
- Codes the log names, such as `structural-mismatch`, show only in parentheses
  after a plain sentence or where no sentence exists yet.
- A catalog key is the whole English sentence where it can be, so a variant,
  such as a message with or without unsaved changes, or the icon's title beside
  the popup's reason line, is its own key rather than text recased at run time.
  A few lines are still joined from whole-sentence keys: the settings page's
  matching-accounts note adds its incomplete-list sentence, a no-route refusal
  adds the passkey sentence after its reason (`{{text}}. Pateat logs in…`), and
  the icon's count title adds its follow-up sentences (`{{first}} {{next}}`).

## Page styles and theme

The extension's pages (settings, popup, diagnostics and the passkey chooser) and
the owner web UI take their colors, type, radii and focus ring from the
[Pateat design system](https://claude.ai/artifact/WRXAnVi9RDw9cVWccy2fxJ)
(owner, 2026-10-12 20:53 UTC). `apps/extension/entrypoints/options/style.css`
and `services/api/web/styles.css` each define its tokens as CSS custom
properties and Tailwind colors, with each light/dark color pair written once
using `light-dark()`. `color-scheme: light dark` follows the browser, and the
explicit theme overrides set only `color-scheme`; shadow colors are paired
separately from their shapes. The Worker's script-free pages
(`services/api/src/pages.ts`: `/pair/signed-in` and the Access and error pages)
inline a small stylesheet, `services/api/src/page-styles.ts`, with the same
tokens, the logo beside "Pateat" and the page in one panel.
`tests/options/design-tokens.test.tsx` compares the three token copies and
checks their resolved light and dark palettes, including shadows.

Each page has light and dark themes. The extension's pages and the owner web UI
have a Theme select (Browser setting, Light, Dark): at the foot of the extension
settings page's section list and in the owner web UI's footer (owner, 2026-10-12
20:54 UTC); the Worker's script-free pages always follow the browser. Browser
setting, the default, follows the browser's `prefers-color-scheme`. The choice
is presentation only. The owner web UI's choice is the owner's, kept by the
service (`owners.web_theme`, null for Browser setting; the API writes only
`light` or `dark`, and the column has no CHECK: Drizzle's `check()` is a table
constraint, which SQLite adds only by rebuilding the table, so drizzle-kit would
rebuild `owners`, which every owner table references, and a hand-written column
CHECK in the migration would differ from the Drizzle schema, which
`check:migrations` rejects) and read and saved through `GET` and
`PUT /manage/api/preferences`, so every browser the owner signs in with shows it
(2026-11-16, under the owner's rule that all settings sync). It is the owner's
rather than a profile's: the web pages belong to no device and so to no profile,
and following one profile's `theme` would change the pages when another profile
is edited. Each browser keeps a copy in `localStorage` under `pateat.theme` only
to paint the page before the service answers; the service's answer, read again
when the page regains focus, replaces it, and a choice made on the page is saved
to both. An identity without a paired device has no owner, so its choice stays
in that browser. The extension's choice is the synced profile setting `theme`
(`light` or `dark`, absent for Browser setting; owner, 2026-11-02,
[ADR 0024](adr/0024-settings-profiles.md)), saved by the settings page like its
other settings; each extension page keeps a copy in its `localStorage` under
`pateat.theme` (`src/theme-profile.ts`). A page applies the stored copy before
it renders, as a `data-theme` attribute on the root element, then the synced
value once read, and an open page follows a change made on another page of the
same program through the `storage` event and a sync through `chrome.storage`.
Because neither program's pages allow inline script (the MV3 policy, and the
owner web UI's `script-src 'self'`), the choice is applied from the page's
module, so a page whose stored choice differs from the browser's scheme may
paint one frame in the browser's scheme first.

Forced colors, such as Windows contrast themes, replace the popup's accent
colors and drop its shadows, so the popup gives its selected account card and
its switch system colors of their own (owner, 2026-10-23 12:57 UTC): the
selected card has a 2px `Highlight` border; the switch has a 1px `ButtonText`
border and knob, a `Highlight` track with a `HighlightText` knob when on, and
`GrayText` while disabled. Both keep their sizes.

The settings page's section list marks one section with
`aria-current="location"` (owner, 2026-10-23 12:59 UTC): the last section whose
top has passed 40% of the window height, or, once the page has scrolled to its
bottom, where short last sections never get there, the last one shown. A clicked
link stays marked while the page jumps to its section, until the person turns
the wheel, presses a key or presses the pointer (`wheel`, `keydown`,
`pointerdown`), or the address changes to another fragment, such as by Back.
Chrome sends `pointerdown` for a press on the page's scrollbar too, which
`tests/extension/foundation.spec.ts` checks with the scrollbar shown.

Deleting a Bitwarden connection in settings asks in a modal Base UI
`AlertDialog`. It names the connection and explains removal of its local vault
copy, unlock key and sync sign-in. Focus starts on **Keep connection**; Keep and
Escape close without deleting, report "Connection kept." and return focus to
that row's **More** button. Backdrop clicks leave the question open, and the
page behind it is blocked until it closes. **Delete connection** runs the
existing local deletion operation, reports its result in the settings status
line and moves focus there. The owner approved this change on 2026-10-14 at
08:40 UTC
([adopted platform features](research/2026-10-14-platform-feature-candidates.md)).
The `/manage` recipe revoke and diagnostics **Clear logs** confirmations remain
inline; whether they follow is a separate owner decision.

Keyboard focus in the popup and the settings page's Bitwarden setup stays with
the operation the person started instead of falling back to the top of the page
(owner, 2026-10-23 12:32 UTC):

- A button that starts an operation stays focusable while it runs: Base UI's
  `focusableWhenDisabled` marks it `aria-disabled` instead of `disabled`,
  because Chrome moves focus off a focused control that becomes disabled.
  `Button` dims both states. A row's **More** menu trigger cannot (Base UI's
  `Menu.Trigger` lacks the option), so during a menu action focus sits on the
  page until the action ends.
- When the result removes the pressed button or leaves it disabled, including
  **Cancel setup** with nothing left to cancel, focus moves to the result line
  (`#popup-message`, `#bitwarden-setup-status`) with
  `focus({ preventScroll: true })`, so a mouse click does not scroll the page.
  Both are polite live regions, so a screen reader may read the result twice.
- A control the result opens takes focus instead: a verification challenge's
  code field (also after sending or resending the email code, or a refused
  code), the master password for **Sign in again**, and **Server** after
  **Add another connection**. Focus the person moved out of the setup panel
  meanwhile stays where it is.

## Diagnostics

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

`diagnostics.html`, linked from the settings page, shows per-device versions and
state for bug reports ([ADR 0019](adr/0019-local-diagnostics-and-logs.md)). The
page asks the service worker for `{ version: 1, type: "diagnostics.status" }`;
the worker answers only that exact page URL and returns a value-free summary
(`apps/extension/src/diagnostics/`):

- the manifest version with the build revision (`PATEAT_REVISION` in CI,
  otherwise the checkout's `git rev-parse HEAD`), build mode, the pinned
  Bitwarden SDK version and the Bitwarden protocol label; the page adds the
  Chrome version and install type (`development` is shown as
  `unpacked install (development)`);
- the platform, granted API permissions, the manifest's host patterns (other
  granted origins are only counted) and the toolbar icon state;
- per Bitwarden connection, an HMAC pseudonym of its ID (`bitwarden:5c1e9a`,
  keyed by a non-extractable per-device key in IndexedDB
  `pateat.diagnostics.v1`), the environment kind, the server from
  `GET {api}/config` (the release number of its `version` without any suffix,
  and, from `server`, whether it is Bitwarden, Vaultwarden or another
  third-party server, whose version is the Bitwarden version it is compatible
  with), setup state, automatic unlock, sync sign-in, the vault record's
  accepted time and read failure code, item counts by type (trash excluded)
  while the vault is unlocked, read from the still encrypted record (a sealed
  login item, whose content is in an encrypted `data` blob, counts as `sealed`,
  and its TOTP and passkeys are not counted), the unlock KDF family (`PBKDF2` or
  `Argon2id`) and, on the page only, its parameters;
- the Pateat service pairing state, `rejected` and `cacheFull`, site access to
  the paired origin, its `/health` revision, the last recipe sync, next
  scheduled sync (now, when the clock was set back before the last attempt, as
  sync treats it), settings revision, settings hold and recipe cache size;
- the service's own record from `GET /v1/device` with the device credential:
  when the device was paired, the owner's live recipe count and settings
  revision, and whether recipe generation would run now, in the order a
  generation call checks it (`monthly-limit` or `daily-limit`, then
  `credentials-not-configured`, then `issuer-unavailable` when the issuer
  settings are missing or the signing key does not import, otherwise `ok`), or
  the reason code when it could not be read;
- setting counts, `storage.local` usage, the log's size and debug state, and
  checks for site access, the crypto host, each vault cache and sync sign-in
  (`refresh-required` is ok with automatic unlock, since the next Sync tries to
  renew the token, and info without it, since Sync needs the stored unlock key),
  the vault copy's age with the last automatic check and its outcome (info; warn
  when that check failed, was rate limited, needs sign-in again or found the
  account deleted), each Bitwarden server's `/config` (warn when it fails or is
  not checked), service reachability, clock skew over 30 s against the service
  `Date` header, recipe generation (info without Claude credentials, warn when
  the issuer is missing or a spend limit is reached), whether the cached recipes
  and settings revision match the service (info when they differ, since the next
  sync catches up), a recipe sync older than 24 hours and the errors and
  warnings logged in the last 24 hours (warn when there is an error, info for
  warnings only). Reworded states keep the raw code in parentheses.

The page lists the checks first, each as a line led by its level's icon with the
level read out to screen readers, then the Version and Settings and storage
panels, the Bitwarden connections and Pateat service panels, and Logs. Values
are shown as the summary has them, in a monospace face.

Computed ages use `Intl.DurationFormat("en", { style: "short" })`, with the
selected unit's display set to `always` so zero remains visible. They floor to
minutes below one hour (`0 min`, `59 min`), hours below 48 hours (`1 hr`,
`47 hr`), then days (`2 days`); future times count as `0 min`. Recipe sync
overdue labels floor to hours even beyond 48 hours, including `0 hr` during the
first overdue hour. The locale stays English until phase 3 localisation passes
the UI locale. Fixed phrases such as "in the last 24 h" remain unchanged.

The worker fetches `/health` only for a paired service with site access, and
`/v1/device` only then and while the service has not rejected the credential,
with a 5 s timeout; that route reads the database and imports the signing key,
but signs nothing and never exchanges a Claude token. It fetches `{api}/config`
only for an enabled connection whose provider permission sync also requires,
with a 5 s timeout and no credentials. It never reads the config's `environment`
(host URLs) or a third-party server's name other than Vaultwarden.
**Copy for bug report** shows the exact text before copying it; that text leaves
out the unlock KDF parameters. It ends with the log's last update
(`Updated <time> from <revision>`), its warnings and errors of the last 24 hours
(newest 10, one line each with the time, level, event and allowlisted field
values), the count of passkey requests left to the browser in those 24 hours by
reason, and the count of pages that looked like a verification but were not sent
(`text-answer`; ADR 0035) by reason. The worker builds these lines from the log
and always numbers sites and recipes in them as a download does when they are
hidden, but separately, so `site-1` there can be another site than in
**Download logs**. Labels, emails, item names and IDs, URLs and host names are
never part of the summary. The recent warnings, errors and both counts use the
same inclusive time bounds: 24 hours before the current time through 24 hours
after it. The future allowance tolerates a clock change; entries farther ahead
are left out of all three.

The owner checked the page in installed Chrome on 2026-10-11 against production
(extension main 8581f1d, service e48b4e7). The Bitwarden cloud server showed as
`Bitwarden server 2026.9.2`, and the report carried only the KDF family. The
service record matched `/manage/recipes` and the local settings revision, with
recipe generation `ok`. A settings-page Sync logged `vault.sync` with outcome
`ready`. No email, label, item name, host or ID appeared.

### Local log

The service worker keeps a log in the `entries` store of the same IndexedDB
database (`apps/extension/src/diagnostics/log.ts`). Only the worker writes it,
one transaction per entry, and mirrors each entry to its console as
`Pateat <event> {fields}`. Each event allowlists its fields by kind; other
fields are dropped, a field failing its kind's check is left out and a string
over 512 characters becomes `"[truncated]"`. An entry a page caused also records
`tab`, the Chrome tab ID, so two tabs of one site can be told apart
([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-2026-10-19-tab-numbers-and-closed-tabs-that-asked)).

The persistent site-wait alarm also ends expired watches, including after a
worker restart, at their original deadline. It keeps the record's hold time and
logs no second warning for an already terminal record. The toolbar badge follows
the result as before; changing the provisional log level does not change it (ADR
0038).

| Event | Level | Fields |
| --- | --- | --- |
| `runtime.started` | debug | build revision |
| `runtime.updated` | info | previous and new build revision, version |
| `vault.state` | warn for `unavailable`, `review-required` or `reauthentication-required`, even at a worker's first sight; else debug at the first sight, then info | connection pseudonym, state, previous state, sync sign-in, `synced` when a new snapshot was accepted |
| `vault.sync` | info for a result, including `unchanged` since the person pressed Sync, and for `cancelled`, else warn | connection pseudonym, the settings-page Sync's result kind or error code, and the account mismatch check when there is one; on `crypto-failed`, the `check` that failed (the strict decryption checks `BITWARDEN_DECRYPT_CHECKS` in [`errors.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/errors.ts), `session-open` among them, `worker-exception` for a crypto Worker command that threw, `apps/extension/src/crypto/wire.ts`, and `cipher-count` when the Worker verified another number of items than were received), the refused item's pseudonym (`item`) and its server revision date (`revised`, local only), so the owner can find the item in Bitwarden. A `crypto-failed` without a check comes from the crypto host itself: a Worker that crashed or could not start a job, a refused open, a closed port or a malformed reply |
| `vault.sign-in` | info, except warn for an error other than `cancelled` and `setup-expired` and for an email code that was not sent | the settings-page sign-in step (`begin` for the password, `continue` for the code, `send-email-code`, or `keep-alive` only when the heartbeat found the sign-in gone) and its result kind, `code-refused` when the server refused the code and the sign-in still waits, email send result or error code. The account mismatch check, and on `crypto-failed` the same `check`, `item` and `revised` as `vault.sync`. No connection: a new connection's challenge shows before its ID is listed |
| `vault.check` | debug for `unchanged` and the same outcome as the connection's last stored check other than `synced`, a `failed` one only with the same `cause`, `status`, `check` and `item`, also after the worker restarted (such as a sign-in that still needs the password, where no request is sent); `deferred` is info when it is changed (the first deferral of its run, or its `blockedBy` or `overLimit` differs from the connection's last reported deferral, or this worker reported none), else debug; `skipped` is info when it is `pending` and changed (its `reason` differs from the last pending skip's), else debug; both memories outlive alternating deferrals and skips and are forgotten when the run ends ([#1819](https://github.com/risu729/pateat/issues/1819)); otherwise info for `synced`, else warn | connection pseudonym and the automatic check's outcome (ADR 0025): `unchanged`, `synced`, `deferred`, `rate-limited`, `failed`, `reauthentication-required`, `account-deleted` or `skipped`; every `failed` check includes a `cause` code (`exception` for a thrown error), and `status` for an HTTP error; a `crypto-failed` one also the `check`, `item` and `revised` that `vault.sync` records. A `deferred` check includes `blockedBy` (`replacing`, `pages` or `login`: what refused the replacement hold), `deferredMs` (how long the run of deferrals has lasted, 0 for its first) and `overLimit` (whether the hold found the run past the two-minute limit when it refused, after which a login no longer holds it, and `pages` means a page announcement, passkey request or site count still held the vault five seconds after new ones were kept out, or within a minute after such a wait for any connection, ADR 0025 amendment of 2026-12-11); a `pages` deferral also includes `holders` (how many held the vault) and `heldMs` (how long the earliest of them had held it); a `skipped` one includes a `reason` code (`busy`, `no-configuration`, `no-vault`, `locked`, `session-none`, `session-unavailable`, `changed`, `not-permitted`, `refresh-claimed`, `stale`, `cancelled`, `timeout-unclosed` or `timeout-check-failed`) and `pending` when a run of deferrals was recorded, so a found change still waits. Only the brief skips `busy`, `changed`, `refresh-claimed`, `stale` and `cancelled` keep that run and its two-minute limit; every other skip and every other outcome ends it (ADR 0025 amendment of 2026-11-27). These fields stay on the device. A failure with a new cause, status, check or refused item warns again, so an outage of a self-hosted server sends one warning, not one per check; the schedule stores the last failure's cause, status, check and item ID only for this comparison and never reads them |
| `vault.refresh` | debug for `refreshed`, info for `not-sent`, else warn | connection pseudonym; `not-sent` when no usable session was refreshed and no refresh was sent, with why: `no-session`, `no-refresh-token`, `claimed` (another refresh in this worker holds it), `provider-permission-required`, `cancelled` or the store's error code; `refreshed`, `restored` (the session was put back after a network failure, timeout, 429 or 5xx), `rejected`, `account-mismatch` or `failed` (a non-retryable error drops the claim's refresh token so the sync sign-in needs the password; a store error leaves the claim to resume; a conflict means forget or a password sign-in replaced it); the transport or store error code and HTTP status when there is one |
| `service.sync` | warn when a change was left out as `unreadable`; debug for `synced`, `incomplete`, `not-connected` unless a recipe was added, updated or removed, then info; info for `unreachable`, since a device offline for a while would otherwise fill the warnings, and `busy` (a settings write that waits for a login, a sync superseded by a later one, or attempts that ran out); else warn | recipe and settings sync outcome; `full`, or `recipes` for a recipes-only run after a judged page; recipes added, updated and removed in the cache; `unreadable`, active changes left out because this build cannot read them ([minimal service](#minimal-service)); how long the run's requests took, added up ([timing](#request-and-login-timing)): `roundTripMs`, and `serverMs` and `networkMs` when every answer named the service's time |
| `service.outcome` | info for `kept` and `failed:unreachable`, else warn | recipe ID and revision (`recipeRevision`), the chooser branch, and the result of one [first login result](#first-login-results-on-the-service) request: `kept`, `refused`, `rejected` or `failed:<code>` |
| `service.login` | info for `kept`, `refused` and `failed:unreachable`, else warn | recipe ID and revision (`recipeRevision`), the chooser branch, and the result of one [login record](#login-records-on-the-service) request: `kept`, `refused`, `rejected` or `failed:<code>`, or `failed:invalid-record` for a record the contract refuses, which is not sent |
| `service.use` | debug for `kept` and `refused`, info for `failed:unreachable`, else warn | recipe ID and revision (`recipeRevision`), the layout used (`layout`, [ADR 0060](adr/0060-recipe-layouts.md)) and the result of one [recipe use](#recipe-use-on-the-service) request: `kept`, `refused` (a 404, as for a recipe revoked meanwhile), `rejected` or `failed:<code>` |
| `service.sign-in` | info for `kept`, `refused` and `failed:unreachable`, else warn | origin and the result of one [sign-in report](#sign-in-reports) request: `kept`, `refused`, `rejected` or `failed:<code>` |
| `service.problems` | debug for `kept`, else info, never warn | the lines (`lines`) and result of one [problem lines](#problem-lines-on-the-service) request (ADR 0066): `kept`, `refused`, `rejected` or `failed:<code>` |
| `settings.changed` | info | `synced` (a settings sync wrote local settings) or `saved` (the settings page); the settings revision when the entry is written. Running logins and passkey requests stop; a watched login stops only if the new settings no longer allow its account |
| `settings.popup-accounts` | info, never sent to the service | one search for the accounts of the page the popup shows ([ADR 0080 amendment of 2026-12-31](adr/0080-login-usernames-kept-while-unlocked.md#amendment-2026-12-31-the-popups-search-goes-first)): its result (`listed`, `incomplete` when a vault or an item could not be checked, `failed`), how long it waited behind other searches (`waitMs`) and how long it ran (`searchMs`). No origin and no account |
| `login.attempt` | debug when a new page resumes the attempt without changing its state or outcome, once per document, state, outcome and step, as a restarted worker admits its page again ([ADR 0019 amendment of 2026-12-10](adr/0019-local-diagnostics-and-logs.md#extended-to-every-unchanged-resume-2026-12-10)); otherwise info for `authenticated` and `retryable`, for a route change and for the end of a fill-only login while its tab asks, warn for other `blocked` and unknown results without a watch, info while a result remains watched (including `watching` and `unknown-submit`, marked `settled`), then warn only if its final result failed, warn also for a watched unknown result whose `cause` is `failure-shown`, info for `document-gone` with a reason other than `no-receiver` and for `captcha-shown` and a `sign-in-shown` that is not settled, warn when its tab closed while its result was watched, otherwise info on tab closure, else debug | origin, recipe ID and revision (`recipeRevision`), route and `password` variant, state, step, step count, the current step's kind (`fill`, `click`, `wait`, `assert`) and effect (`prepare`, `advance`, `submit`), the entered handler the step belongs to, outcome (`challenge-abandoned` or `watch-abandoned` when a watched login's first step showed again before it signed in, [ADR 0027](adr/0027-per-account-login-routes.md#watching-after-a-challenge)); for `policy-changed`, its cause (`paused` when a pause of its site stopped it, ADR 0062) and a refused plan's reason; else `fill-only` as the reason for a login that only fills the form while its tab asks (ADR 0062 B); `routeChange` when the login changed route ([ADR 0034](adr/0034-answer-page-passkey-requests.md)): `page-request` (to the `passkey` route, because the page asked for a passkey), or back to the `password` route as `request-missing`, `button-missing` (the page shows no passkey button), `answer-failed`, `sign-in-rejected` or `sign-in-shown`, or `passkey-button` (from the `passkey` route to the `password` route of the layout its button led to, which asks for the account first, [ADR 0060 amendment of 2026-11-18](adr/0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account)), or `identifier-first` (still on the `passkey` route, whose button could not be pressed, it types the account identifier before the click, [ADR 0027 amendment of 2026-12-11](adr/0027-per-account-login-routes.md#amendment-2026-12-11-a-passkey-button-that-waits-for-the-identifier)); `layout` and `layoutFrom` when the login switched to another layout of its recipe where the layouts part ([ADR 0060](adr/0060-recipe-layouts.md#running-one-layout)) or after its passkey button, logged at info; `stop` (`password`) on every entry of a login that stops before its item's missing password, also one whose stop lies just past its route's last step, and `password-empty` as the reason when it ends `challenge` at that stop (for a login that went on after its passkey button, whose item may hold a password, `passkey-button` as both its `stop` and that reason), or `password-empty:<why>` (such as `password-empty:fills-lacking`) when a continuation of a stop past the plan's last step could not take the stop over ([ADR 0036](adr/0036-passkey-after-the-identifier.md)); the item's lack of a password shows as the `no-route` detail does, never a value. A result that settles as unknown (`unknown-submit`) on a page that still shows a sign-in element of the route, with no failure that acted (S1, [ADR 0029](adr/0029-local-sign-in-state.md)), names `sign-in-shown` as its `cause`, and so does one the judge gate held back for a route's sign-in input it found there, even hidden ([ADR 0029 amendment of 2026-12-09](adr/0029-local-sign-in-state.md#amendment-a-modal-dialog-in-front-of-a-hidden-sign-in-form-2026-12-09)); without `settled`, the same cause says that the result waits for the person on the form the `sent` route's press left shown ([ADR 0029 amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-a-failure-after-only-the-address-was-sent-2026-12-25)). A login the site answered with a failure or with its sign-in form again names `failure-shown` from then on, also once the person finished it ([ADR 0029 amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)). A completion whose own document showed the recipe's first step again within 30 seconds is logged once more as `blocked`, `unknown-submit`, with the reason `sign-in-shown` and `corrected`, and without times, which went with the completion ([ADR 0029, amended 2026-11-03](adr/0029-local-sign-in-state.md#amendment-read-the-result-at-once-and-correct-it-2026-11-03)). A login that the page of a tab its own tab opened completed names `opened-tab` as the reason ([ADR 0022 amendment of 2026-12-26](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened)). A `challenge` because the page still offered the passkey button fifteen seconds after Pateat's answer names `sign-in-shown` as the reason ([ADR 0036 amendment of 2027-01-02](adr/0036-passkey-after-the-identifier.md#amendment-a-pressed-button-that-stays-after-the-answer-2027-01-02)). A login that failed or was cancelled names its `cause` when one is known (a plain wait timeout or a cancel without a reason has none): the step's elements did not show in time (`elements-timeout`, with the check that still failed when the wait ran out as the reason: `path` on another path, else the first target's check, as `missing`, `matches-2` to `matches-9`, `not-writable`, `not-clickable`, `hidden-attr` or `not-rendered`, else a username or password target on an input marked `one-time-code` (`code-input`), an identifier the form asks for and the login, still at the step it started at, would not type (`identifier`), a later step's `identifier`, `absent`, `form-input` or `new-password`, or `not-sign-in` on a page whose words are no longer those of a sign-in page, or `other-words` on one that is a sign-in page and says something else than when its step was learned ([ADR 0018 amendment of 2026-12-25](adr/0018-recipe-generation-route.md#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password)); none for a chooser's list), the element of a step whose page was claimed for repair showed after the person had made a step of their own there or, for a layout the repair added, once the page had moved to another path, an input the login filled was edited or gone, or the page could not be read ([ADR 0041 amendment of 2026-12-25](adr/0041-repair-stale-recipes.md#amendment-2026-12-25-a-pages-later-element-that-is-missing)) (`page-changed` with the outcome `structural-mismatch`), a code page neither submitted the code nor took the click (`code-not-submitted`), no operation could be built (`no-operation`), the login's item could not answer the page's passkey request (`answer-failed`), the operation no longer validated (`operation-invalid`), a field had no vault binding (`slot-unbound`), the value of an identifier split over several inputs does not fit them, so the login ends `challenge` before the page gets the step (`identifier-unfit`, [ADR 0089](adr/0089-identifiers-split-over-several-inputs.md)), the page did not answer or its answer failed its check (`no-answer`), the tab closed before the login ended or while it was watched (`tab-closed`, with the state, step, outcome and `settled` it had reached and no URL; it sends no outcome or login record, and a tab Chrome replaced writes none, [ADR 0019, amended 2026-11-04](adr/0019-local-diagnostics-and-logs.md#amendment-2026-11-04-a-closed-tabs-login-and-dropped-debug-lines)), a code page said it submitted the code itself but no check confirmed it (`page-submitted`), the page showed a CAPTCHA, so the click was left to the person and the attempt waits in `awaiting-result` (`captcha-shown`; also logged, without a change of state, when the page shows a CAPTCHA after the step and its result waits for the person, ADR 0029 amendment of 2026-11-07), the document stopped answering, as when a submit replaced it, so the attempt waits in `reconciling` for the next document to resume it (`document-gone`, with what the browser said as the reason: `no-receiver` when no listener was left or the page went into the back/forward cache, logged at debug as a submit's usual navigation, else `port-closed` when the listener did not answer or `send-failed`, logged at info as they may hide a fault), or the page's own reason: the worker did not authorize the step (`not-authorized`), the document was cancelled (`document-cancelled`), the operation was used (`operation-used`) or expired (`operation-expired`), the page moved to another path (`page-changed`, also with a `timeout` outcome when the wait ended on another path), a field changed under the fill (`field-changed`), the step threw (`threw`), the form was replaced (`form-replaced`), the target is missing or not writable, or a `password` handler's button no longer names the password at the press ([ADR 0048](adr/0048-password-method-button.md)), or an `authenticator` handler's no longer names an authenticator app ([ADR 0081](adr/0081-authenticator-method-button.md)) (`target-missing`), the form changed before a click (`form-changed`), an `assert` did not hold (`assert-failed`), the step was sent values it does not fill (`unexpected-values`), two of its fields name the same input (`fields-shared`), its fields are in different forms (`fields-split`), a split identifier's inputs are not the ones its recipe field names (`split-mismatch`, ADR 0089), no group of a secret's chosen characters is found from the first input its recipe field names, or the group has another number of inputs (`characters-mismatch`, [ADR 0091](adr/0091-chosen-characters-of-a-secret.md)), the worker refused the positions the page names for them, so nothing was filled or pressed (`characters-refused`, ADR 0091), the page of a `new-password` field no longer reads as a sign-in page, or it is in a frame (`not-sign-in`), an input refused its secret (`secret-refused`), the page's inputs have no value setter (`unsupported-input`), a code field's submission watch could not start (`code-watch-failed`), the form or the clicked button would send the form off the document's origin to a destination the background did not allow (`form-off-origin`), or the background could not decide that now (`form-destination-unchecked`, [ADR 0051](adr/0051-form-destinations-by-item-uri-match.md)); `unconfirmed` for an undecided completion without a confirmed sign-in (ADR 0029), `unsubmitted` while nothing was submitted yet and the login is in the document this worker began it in (ADR 0066); `fillOnly` on every entry of a fill-only login while its tab asks, which keeps it on the device (ADR 0066); `ssoChild` on every entry of the IdP's own login inside an SSO flow, which keeps it on the device and out of the badge, the first-login result, the login records and the recipe use, where its parent stands for the login ([ADR 0026, amended 2026-11-18](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit)); on the entry where a login ends signed in or blocked (a watched login when its watch ends), how long it took: `totalMs`, `serviceMs`, `networkMs`, `personMs`, `pageMs` and `otherMs` ([timing](#request-and-login-timing)), and, when the device kept them, the sign-in methods it used (`used`) and its item holds (`held`) and why it did not use a better one (`why`), as its login record names them, kept on the device and left out of its problem line ([ADR 0055](adr/0055-login-records-sent-to-the-service.md#amendment-2026-11-18-which-sign-in-method-a-login-used)) |
| `login.route` | warn | origin, recipe ID and revision (`recipeRevision`), the layout, the route, the sign-in methods the login used (`used`) and its item holds (`held`) as the login record names them, why it did not use the passkey or SSO method (`why`: `no-passkey-route`, `request-missing`, `answer-failed`, `sign-in-rejected`, `sign-in-shown`, `passkey-refused`, `later-start` or `unknown`; the person's pick, a fill-only login, a sign-in fill, an item whose SSO methods are none automatic, a passkey route that ended before it answered (also one that went on after its passkey button to the step asking for the account, [ADR 0060 amendment of 2026-11-18](adr/0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account)), and a cancelled, policy-changed, account-switched, wrong-account, account-not-listed or left-origin end log nothing) and the outcome; logged when the login ended, or for a login that signed in once a passkey can no longer come as its second factor (`RESULT_CORRECTION_MS`, the worker kept up meanwhile), and goes to the service ([ADR 0066](adr/0066-problem-lines-sent-to-the-service.md#amendment-a-login-that-passed-over-a-passkey-2026-11-18)) |
| `login.code-wait` | info | origin, recipe ID and revision (`recipeRevision`), what happened to a login's wait for a code sent to the person ([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md#delivery-6-the-sent-code-handler)): `registered` (`reason` `first` for one registered before a page asks for the code, ADR 0092 amendment of 2026-12-26), `unavailable` or `failed` (none could be registered; `reason` is the refusal or transport failure), `arrived` (a code came; `via` is the service's step that matched it, `site`, `learned` or `model`, and `reason` is `recipient-fits` or `recipient-unknown`), `typed` (the person typed into the code's inputs during the wait, or the document refused the code because they had), `recipient-differs`, `ended` (no code to type: `recipient-unread` (a remote vault did not give the username to compare), `expired`, `ambiguous`, `spoiled`, `gone`, `stopped`, `lost`, `unreadable`, `delivered` for a fill retried after the code went in, `not-sent`, `unwatched` or `letters` (a code with letters for an input that takes digits only, ADR 0092 delivery 9) when the document refused the code, or a transport failure), `learned` (with `keywords`, how many keywords it learned besides the sender) or `not-learned` (with `sender-invalid`, `no-settings`, `settings-limit` or `save-failed`), `link` (a login waits on a page that says a sign-in link was sent) or `opened` (the link was opened in the login's tab; `reason` is `via-site`, `via-learned`, `via-chosen` for a sender whose links always open, `via-asked` after the person's press, or `via-operator` for mail of the domain the sign-in page's terms links name, opened without an `offered` before, ADR 0092 amendment of 2026-12-25), `offered`, `not-offered` or `withdrawn` for a link from another domain (ADR 0092 amendment of 2026-12-24; `reason` is `unreadable`, `recipient-differs`, `recipient-unknown`, `recipient-unread`, `unwatched` or `ended` when the device refused it, `replaced` or `service` when newer mail or the service withdrew it, or `update-failed`), `sender-saved` or `sender-not-saved` (with `sender-invalid`, `no-settings`, `settings-limit` or `save-failed`), and for a link `ended` with `unreadable` (no link came, or one not of the site or a learned sender, or one the model check matched), `recipient-differs`, `recipient-unread`, `recipient-unknown` or `sender-removed` (of a sender whose links always open), `unwatched` (the login left the link page), `ended`, `stopped`, `delivered` (the wait's link was already opened) or `update-failed` (the tab could not be moved to the link), ADR 0092 delivery 8; for the wait of a page after the login (ADR 0035 amendment of 2026-12-25), which has no recipe fields, `registered` with `reason` `confirm-press`, `confirm-known` or `confirm-field` for what started it (`choice` for pictures or checkboxes chosen by the words of a mail, whose `ended` reasons start with `choice-`, as `choice-chosen`; ADR 0092 amendment of 2026-12-31), `arrived` with the same, and `ended` also with `filled`, `typed`, `replaced`, `field-gone`, `no-field`, `left-site`, `tab-closed`, `login`, `paused`, `settings`, `vault`, `account`, `page` or `error`; for the wait of a code page being learned (ADR 0049 amendment of 2026-12-25), `registered` with `reason` `confirm-start` and `ended` also with `not-learned` (the judge or the recipe named no handler the page shows), `not-started` (the document asked for no start there, or none was given) or `page-left`; the channel and how long it waited (`waitedMs`); never the code, the link, its sender, keywords or recipient, or the page's title |
| `login.handler` | info | origin, recipe ID and revision (`recipeRevision`), handler index, kind (`passkey`, `password`, `authenticator`, `totp`, `sent-code`, `email-code`, `code-destination`, `link` or `detail`), step count; `entered`, `no-code-wait` (a `sent-code`, `email-code` or `code-destination` handler with no wait for its code, or a `link` handler with no wait that can bring a link, ADR 0092), `link-wait` (a `link` page where the login waits, watched, for the sign-in link, ADR 0092 delivery 8), `not-shown` (a handler this login has not run yet is on the page's path, but its elements do not show as it needs; `why` names the check that decided each of its own targets, as `ok.missing`, or `code-sent.ok` for a `totp` handler's code field on a page whose words say its code was sent (ADR 0027 amendment of 2026-11-17), or, in a watch, `code-sent`, `code-unnamed` (a page whose words do not name an authenticator app) or `code-typed` (a field that holds a value) for its code field, or, for a `code-destination` or `email-code` handler, `code-task`, `code-beside`, `code-destinations` or `code-recipient`, an address that cannot be the item's username or could not be compared with it (ADR 0092 amendments of 2026-12-24 and 2026-12-30), then `sign-in-shown` when a route field still shows beside it, or `moved` when the page left the path first; logged once the login leaves the page to the person without that handler, or at once in a watch, never while the page still renders before it is entered; ADR 0066 amendment of 2026-11-07), `shown-again` (left to the person after this login ran it), `missing-fact` (the item lacks what the handler needs, including a `totp` handler's code field: the built-in TOTP field, or the flagged Text or Hidden custom field a saved binding or the default names for `totp`), `code-used` (a `totp` handler in a login that already types a TOTP code, or a second `code-destination` handler in one login, ADR 0092), `no-room` (the attempt's step or submission budget is spent), `detail-unlinked` (a `detail` handler, for whose writable inputs no usable vault field is linked or, for a birth date, phone number or secret answer, gives the value by itself), `detail-reprompt` (its only linked value is in an item with Bitwarden's re-prompt and the login does not hold the master password, which the chooser window then asks for), `detail-manual` (a `detail` handler whose inputs ask only for details Pateat never fills; none today), `detail-unreadable` (the linked value is no date or expiry month and year, or has too few or too many digits, or the field of a birth date or phone number without a link does not give it for sure at the fill), `detail-unavailable` (the vault could not give the linked value), `detail-pressed` (the popup's **Fill** pressed the page's button too), `detail-not-pressed` (it left the button to the person; `why` is `page-changed`, `form-changed`, `value-refused`, `asks-more`, `other-account`, `captcha`, `button-disabled`, `not-allowed` or `not-pressed`), `detail-saved` (a link filled from the popup was saved after the login was confirmed), `detail-not-saved` (it could not be written and was dropped), `detail-unfit` (no input takes the value in any form), `detail-forgotten` (a refused value's link was removed, or its field is kept as refused) or `detail-kept` (that link could not be written, as when the settings could not be read or written; the device then uses it no more until a later login's end removes it; ADR 0061) |
| `login.entry` | info for `pressed` and for the first `refused` of each reason on a document, debug for `refused` with `no-return-target` or `in-progress` and for a reason the document already logged, warn for `blocked` ([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-what-the-log-records)'s levels) | a site's sign-in entry ([ADR 0031](adr/0031-sign-in-entry-pages.md)): origin, recipe ID and revision (`recipeRevision`) and outcome. `pressed` when the document answered that it clicked the link or button. `refused` with the check before the press that failed: `frame`, `storage-unavailable`, `blocked` (the revision is blocked, by this device or, through the recipe sync, by another), `tab-unavailable` (the tab could not be read), `page-changed`, `recipe-changed`, `no-return-target` (the URL names no page of the site to return to), `no-site`, `site-record` (the tab ran a login of the site, or, where the URL names only the site's top page, of an item that matches the page), `site-held` (another tab's login holds it), `press-limit` (the tab pressed an entry in the last 10 minutes), `settings-unavailable`, `paused` (automatic login of the site is paused, ADR 0062), `destination-excluded`, `no-vault-match`, `in-progress` (another document of the tab is being pressed), `no-answer`, `target-missing`, `target-ambiguous`, the element's refusal (`not-link`, `submits`, `disabled`, `hidden`, `no-text`, `new-window`, `download`), the `href`'s (`link-not-https`, `link-off-site`, `link-query-off-site`, `link-same-page`), `target-changed`, `cancelled`, `unconfirmed` (the document never answered the press, which still counts against the tab's limit) or `exception`. `blocked` with why the page after the press blocked the revision: `left-site`, `no-sign-in` or `sign-up`, and the detail `storage-unavailable` when the block holds in this worker only |
| `login.state` | debug for a later page of an attempt that already settled as unknown, else info | origin, recipe ID and revision (`recipeRevision`), route; the page signs of [ADR 0029](adr/0029-local-sign-in-state.md) that show, as flags: a sign-in element of the route (`s1`), a password input not for a new password and not in a form with two or more shown password inputs (`s2`), a code input, or a heading that asks for a one-time code or where to send it ([ADR 0029 amendment of 2026-12-24](adr/0029-local-sign-in-state.md#amendment-a-marker-on-a-page-that-asks-for-a-one-time-code-2026-12-24)) (`s3`), a CAPTCHA widget (`s4`), a passkey request of the top document after the step, outside conditional mediation, and, when the step itself asked for a passkey (the `passkey` route's step or a `passkey` handler's click), after Pateat's last answer to it (`s5`), a new invalid mark on the step's sign-in inputs (`f1`) or new alert text, read as the fill check reads it (`f2`), next to the sign-in fields in the submitted document, or, with `reshown`, any invalid mark on the route's sign-in inputs or any text of an alert next to the form in the first new top document after a password submission, within 30 seconds of it, that shows the sign-in form again, a signed-in marker on any path (`e1`), a marker that proves nothing for a watched login because the page showed it before the login (`e1Seen`, kept on the device; [ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-marker-the-page-showed-before-the-login-2026-12-30)), the username in the header or navigation (`e2`), the return target the sign-in page's URL named (`e3`); and what the ADR would do (`rejected`, `unknown`, `continuing`, `signed-in`, `judge`); `errorStatus`, the HTTP status of an error page the site answered the submission with, or of a refusal (429, 500 to 599) that the page's own request came back with after the press while the form still shows ([amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-sign-in-request-that-the-site-refuses-2026-12-30)), kept on the device ([ADR 0029 amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-the-status-of-an-http-error-page-2026-12-25)); `settled` for a later page of an attempt that already settled as unknown; `reshown` when S1 holds in the first new top document after the attempt's password submission, announced within 30 seconds of it, where `rejected` also marks a watched login. When S1 holds without `reshown`, `reshownMiss` says why: no effect step of the attempt is known (`no-effect`, as after a worker restart), the last one asked for a passkey (`passkey-step`) or did not submit (`not-submit`, as an `advance`), the page is the document the step ran in (`same-document`), no other top document came within 30 seconds of the step (`late`), or the page is a later document than the first one that did (`later-document`). With `reshown` and no F2, `alertMiss` says why no alert next to the form counted: none outside the sign-in inputs shows text (`no-alert`), none of the route's sign-in elements is a single shown writable input (`no-input`), or the first rule failed by the region closest to counting: its nearest common container with the form is the body or the root (`body`), or holds page chrome (`chrome`), another form that asks for input (`other-form`) or the main area (`main`). Both are codes only, never page text. When an `advance` whose next step is on its own path ([ADR 0013](adr/0013-service-held-recipes-and-settings.md)) settles without being confirmed, four more codes say why, each listing up to four of that step's targets in order, joined by `.`: their states as the content script measured them just before the advance (`advanceBefore`: `missing`, `unique`, `ambiguous`, `unusable`, or `unmeasured` without that measurement, as after a worker restart), their states with the same requirement when it settled (`advanceAfter`), the check that decided each of those (`advanceWhy`, which explains `advanceAfter` only: `ok`, `missing`, `matches-2` to `matches-9` for several elements, 9 or more; for the input or button test, an element the content script's visibility check does not see, under a `hidden` attribute (`hidden-attr`) or not rendered otherwise (`not-rendered`), or one it sees that is disabled, read-only or no such control (`not-writable`, `not-clickable`); or else the first reason the page's description does not see the element: an `inert`, `aria-hidden` or `hidden` attribute (`hidden-attr`), not rendered otherwise (`not-rendered`), moved before the page's start (`off-start`), transparent and neither fading in, shown by its own label nor over boxes drawn for it (`transparent`), under 2 pixels (`tiny`) or an input cut off by an element of no size around it (`clipped`)), and whether the page was on the step's path (`advancePath`: `same` or `other`). They are read in a top document only, once, just before the sign-in state is read once the result's budget ran out (2026-10-19, agent change after UNSW's stall after Next). Logged for a page after an effect step that no check explained, before the judge is asked. On the `password` and `passkey` routes a `signed-in` reading of the loaded document after a step that is not an `advance` is logged once, as it completes the login, also before the result's budget ran out (ADR 0029, amended 2026-11-03); readings that act on nothing before the budget are not logged. Once the budget ran out, a reading of a document still loading is taken again, afresh, once its `load` event fired (at most 10 seconds) and that reading is the one logged, for every decision but `unknown` and for an `unknown` reading of the sign-in form shown again with its password input and no other sign, before the tab asks again (ADR 0021 D). A confirmed `signed-in` completes the login without the judge and a confirmed `rejected` marks a failure shown (`failureShown`, the result staying unknown; [ADR 0029 amendment of 2026-12-25](adr/0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)) on the `password` route, and on the `passkey` route of a recipe with a passkey button only in a document other than the one Pateat's answer to the step's passkey request went to and the one the step ran in, once that answer went back; otherwise it rejects no credential there and goes on as before (amended 2026-11-08); the rest go to the judge as described above (ADR 0029). E1 reads the recipe's signed-in markers as the completion check does: a marker counts on any path, but not while one of its `absent` elements is there, even hidden, except in a new document after the login's own step, where only a shown one counts ([ADR 0029 amendment of 2026-11-21](adr/0029-local-sign-in-state.md#amendment-a-sign-in-form-kept-hidden-after-the-submit-2026-11-21)). A login in a frame is read in its frame's document, where `reshown` is read in the first new document of that frame and the advance codes are read too ([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)) |
| `login.move` | info | a login's tab moved to a page of another origin that did not complete it ([ADR 0022](adr/0022-login-attempts-per-tab-and-origin.md)), logged unless the judge decided the move (`recipe.judge` with `moved`): that page's origin, recipe ID and revision (`recipeRevision`), route, and why. The login then ends without resubmitting (`login.attempt` on its own origin) unless `kept` below, and the new page may start its own login; nothing of the ended login runs on that page. The reasons: no step fits the move (`no-factor`, as a move to another site right after an identifier's Next with no password, code or passkey answer, whose page asked for no passkey once read, one to another site after the site showed its sign-in form again in a new page, or any move more than 30 seconds after the login's last step or credential step, such as another site the person opens in the tab of a login settled as unknown or watched, whose page is not read), the account has no username to look for after a step that sent no credential (`no-username`), the page could not be read (`unreadable`), shows a password field, code input or CAPTCHA (`sign-in-shown`) or asked for a passkey since the step (`passkey-request`), never read quiet twice (`not-quiet`), or read quiet after a password, code or passkey answer but was answered with an HTTP error and does not show the username (`error-page`), or names a sign-in in its path and the judge read a refusal there (`judged-rejected`, beside `recipe.judge`), or `unproven` with `kept` when nothing proved a sign-in on such a page, whose next one is checked instead ( [amendment of 2026-12-30](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-30-a-page-that-speaks-against-the-sign-in)); `frame` when a frame of the new page announced first and ended the login; a frame that announced first while the top page could still complete or hold the login is refused `tab-busy` and asked to announce again once the top page ended it. A login in a frame whose page was replaced, by a new top document or by a URL change in place once the frame went away, within 30 seconds of its last step or during its watch, is read the same way on the tab's new page, with `no-vault-match` when the login's item does not match that page's URL; it then ends `cancelled`, or where it stopped when watched ([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)). `page-gone` with `kept` when the page went away before its quiet readings answered, as a redirect through another page does: the login is not ended there, and the tab's next page is checked instead, which must still come within the same 30 seconds; a page that goes away while it is judged still ends the login. `robot-check` with `kept` when the page is only a robot check in place of the site's page ([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30)): the tab's next page is checked instead, and on the check's origin its time does not count toward the 30 seconds. `passkey-request` with `kept` when the page, of any site, asked for a passkey at most 30 seconds after the step: the login waits for the tab's next page, which a passkey answered there with the login's own item lets complete it |
| `login.moved-code` | info | a page on another origin of a login's site that asks for the authenticator app's code right after the password ([ADR 0022 amendment of 2026-12-25](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site)): that page's origin, recipe ID and revision (`recipeRevision`) and what happened. `held` when the page holds the login; `typed` once the code went in, with `reason` `kept` (its input and button were in the recipe) or `learned` (the judge just named them); `sent`, with `reason` `pressed` or `page` (the page sent it by itself or went away); `signed-in` when the page completed the login without a new document (a new one completes it as any move). `refused` when nothing was typed and `unanswered` when the login did not go on after it was, each with why: the page (`page-changed`), the site (`no-site-access`, `paused`, also for an excluded one, `not-automatic`), the login (`login-ended`, `settings-changed`, `recipe-unavailable`, `code-used`), its item (`item-mismatch`, `no-totp`, `no-username`, `code-unread`), the judge (`not-judged`, whose own `recipe.judge` line says why, or `not-learned`), a button that stayed disabled (`button-disabled`), what the page's own check said (as `code-typed`, `code-sent`, `code-page`, `wrong-account`, `target-missing` or `captcha`), or no answer (`no-answer`, `threw`, `timeout`). Never the code or the username. `refused` and `unanswered` go to the service without the page's path (ADR 0066) |
| `login.refused` | info for the first time a reason shows on a login-related page (the tab's page when its origin has a recipe or a login is in progress in the tab, or a frame whose own origin has a recipe, such as a login form embedded in the page); debug for the same reason again on the same document and path (remembered in session storage for the last 256 pages until their tab closes, so a restarted worker's reconnect of every page does not log it again), for a page that is not login-related (such as `recipe-not-found` on an origin without a recipe), for `stale-document` and `duplicate-document` (a document announcing again while it carries a login), and for `tab-busy` in a frame (a held tab refuses every frame on its page, such as ad frames); `stale-document` with `gave-up` is info | origin, reason, `frame` for a frame; for `account-ambiguous`, `account-asked`, `relogin-limit` and `paused` ([ADR 0062](adr/0062-log-in-again-after-a-logout.md)), how many accounts the tab may ask with (`candidates`, at most 100); for `vault-unavailable` when the page's accounts were looked up, why: a vault connection could not be searched (its state or the vault's error code, such as `locked` or `crypto-locked`, `account-unknown` for a connection whose account is not known yet, or `account-ambiguous`), the chosen item awaits field review (`item-in-review`), the first settings sync has not finished (`settings-sync-pending`), or `site-default-account-unknown` when the saved default's account is not one of the connections here and a connection whose account is not known yet may be it; `item-missing` when that account is known here but its chosen or saved item is not in this device's vault, as one deleted since, and no other account matches, and `item-unreadable` when the vault holds that item but Pateat could not read it; `default-item-gone` as the detail of `account-ambiguous` when several accounts match while the saved default's item is gone ([ADR 0025 amendment of 2026-12-25](adr/0025-automatic-vault-sync.md#amendment-2026-12-25-a-saved-default-whose-item-is-gone)); `no-uri-match` as the detail of `default-not-set` when no vault item's URI matches the page, or of `item-origin-mismatch` when the saved default's item no longer matches it; `unsupported-host`, `no-site-access` or `settings-unavailable` when the tab's page of a login-related site is not admitted; `stale-document` with `gave-up` when a document's fourth try in a row to start (about half a second apart, each within 2 s of the last answer) was stale and it waits until its form goes, an estimate since the worker does not see the form go and come back between tries; for `no-route`, the fact the first variant missed (`password-empty`, with why the login did not go on to a passkey after a colon when the item has no password, as `password-empty:no-passkey`; `password-not-allowed`, `no-totp` or `passkey-unresolved`), or on a recipe with several `password` variants the first variant's other reason, as its detail, or `passkey-button-missing` for a passkey the SSO method chooser or the person picked on a page whose recipe has no passkey button (ADR 0085 amendment of 2026-12-25), or for a login that would start at a later step (ADR 0049), `later-variant` when the chosen variant shows no later step on the page or `password-empty:later-start` when the login would stop before that step, or for a login that would start at a `passkey` handler its page shows alone ([ADR 0049 amendment of 2026-12-19](adr/0049-start-at-a-later-step.md#amendment-2026-12-19-a-start-at-a-passkey-handler)) `handler-start:` with why its plan does not fit (`no-passkey` when the item holds no passkey for the page, `no-totp` when it makes no code, `no-code-waits` without a paired service, `fill-only` when the plan only fills, `route` when it takes another route or would stop), also for a chooser login refused when its route is planned again for the list's `other` button ([ADR 0028](adr/0028-account-chooser-login-pages.md)); for `account-asked`, why the tab asks: `rejected` when the site rejected this tab's login, `rejected-elsewhere` when it rejected another tab's that still asks, `one-time-pick` when the site asks every time after a pick not made the default ([ADR 0063](adr/0063-switch-accounts-from-the-popup.md)), `password-refused` when the site refused this password of an item with SSO on an earlier visit ([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-refused-password-is-not-sent-again)), or `stopped-login` when this tab's own login stopped after a submission and its form showed again, or its watched login ended `challenge-abandoned` or `watch-abandoned`; `entry-blocked` for the page after a sign-in entry press that blocked the entry recipe's revision (ADR 0031), on every announcement of that document; `not-started` when a page of an origin with a recipe shows a visible password, username or one-time-code input for 10 seconds without a ready first step and only watches, once per document and path, with why: the tab's earlier login of the origin finished and this form is not a recipe's first step on its path, so it is not taken as a logout (`logged-in`), a recipe starts on this path but its first step's elements are not found (`first-step-missing`), with that recipe's ID and revision, and as `startMiss` `identifier` when a first step that types a password or code and no identifier was found on a form that also asks for one ([ADR 0049 amendment of 2026-12-25](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)); `not-started` also, when the page announced a recipe's `passkey` handler shown alone and no login starts there (ADR 0049 amendment of 2026-12-19), with `handler-recorded` (the tab holds a login record of the origin), `handler-frame` (not the tab's top document), `handler-chooser` (a chooser recipe's list), `handler-missing` (no handler of the path shows as its readiness asks), `handler-ambiguous` (handlers of two recipes show, and are not the same sent code's), `handler-unread` (the origin's recipes could not be read) `handler-signed-in` (a signed-in marker of the origin's recipes shows, not for `sent-code`), `handler-held` (another login started at a code page of the site in the last 10 minutes) or `handler-confirm` (a `confirm` recipe starts on the path); every `not-started` line also carries, when later steps a login may start at are watched on the path ([ADR 0049](adr/0049-start-at-a-later-step.md)), `laterSteps` for how many, `laterPartial` for how many of them start with their password alone, and `laterMiss` for the furthest check any of them reached: `target` (a target matches no unique usable element), `code-input` (a username or password target matches an input marked `one-time-code`), `identifier` (another identifier input shows, or the form asks for an identifier the login would not type), `absent` (a target the password-alone step drops shows writable), `form-input` (another text input shares the password's form), `new-password` `text-input` (another writable text input shows beside a handler a login may start at), `code` (a code handler's field holds something or the page's words do not name its source) `approval` (its page's words say the code approves something other than a sign-in) or `amount` (its page shows an amount), or the origin's recipes start only on other paths (`no-recipe-on-path`), with why the page was not sent for a recipe as `unsent` ([ADR 0066 amendment of 2026-12-30](adr/0066-problem-lines-sent-to-the-service.md#amendment-why-a-page-without-a-recipe-was-not-sent-2026-12-30)): the reason of its last skipped `recipe.generate` with its detail after a colon, such as `no-vault-match:no-item`, `nothing-offered` when the page may be sent and offered nothing, or, for a page that is never offered, `recipes-unread` (the origin's recipes could not be read), `code-page` (the judge is asked about it), `path-start` (a recipe starts on its path and none was chosen, as where several do), `path-entry` or `path-confirm` (an entry or a verification recipe is on it) or `no-offer` (anything else), or the tab's login of the origin stopped after a submission and the page watches for its form (`stopped-login`), or a recipe generated as `confirm` or `unclear` starts on this path, a verification without an eligible same-tab confirmed authentication (`confirm-unsupported`, logged as soon as that recipe's first step shows, with that recipe's ID, revision and `pageKind`, `amount` for whether the forms holding that step show `¥`, `円` or `$` beside a digit, never the amount, absent outside a form, `e1` for whether a signed-in marker of the origin's recipes shows, `e2` for whether a matching item's username shows in the header or navigation, absent without a vault match, both from the last of up to five readings a second apart that ends once either shows and absent when the page went before its first reading, and `previousUrl` for the tab's previous page of the origin, absent after a page of another origin or one not admitted, [ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-delivery-1)); `not-started` with `confirm-fill` for a verification page Pateat fills, and with how that fill ended, `confirm-filled` (it changed a field), `confirm-fill-kept` (it kept every value it found) or `confirm-fill-stopped`, with `accountSource` for whose account fills (`login` for the tab's confirmed login, `pick` for the popup's **Fill**, `shown` for the one matching account whose username the page shows, or whose all-digit username it shows masked, in a tab without Pateat's login, `only` for the page's only matching account there, [ADR 0035, amended 2026-12-10](adr/0035-page-kinds-per-site.md#amendment-2026-12-10-a-verification-with-one-matching-account), `reset` for the code of an authenticator app on a page that resets a password, [ADR 0035, amended 2027-01-02](adr/0035-page-kinds-per-site.md#amendment-2027-01-02-the-code-of-an-app-on-a-page-that-resets-a-password)), never the account, and for `confirm-fill-stopped` `stoppedAt` for where it stopped (`no-step`, `account`, `reprompt`, `plan`, `unreachable`, `not-ready`, `claim`, `value`, `changed`, `delivery`, `no-code` (the item makes no code of an app) or `error`, or with `reset` also `no-account:` and why a login there would be refused, such as `no-account:vault-unavailable:locked`), or on `confirm-fill` `asked` or `claimed` for a fill that waits, all left out of a problem line; a fill that ends before its page reported its first step shown logs these rows at its end, marked `unshown` and without the page's fields, and again with them once the page reports it; `confirm-fill-paused` for a page with a `confirm` recipe on a paused site, once per document and path; `not-started` with `registration-filled` or `registration-fill-stopped` (with `stoppedAt`) for how the fill of a page that registers an account ended, with `registrationFill` and never sent to the service ([ADR 0018, amended 2026-12-30](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)); `not-started` with `stopped-login` also, once per document and path, for a page that resumes the tab's login that stopped after a submission while it still holds the site (the 5-minute hold of ADR 0022) and does nothing; `passkey-signed-in` for a page whose own passkey request Pateat answered within the last 15 seconds while no login of the tab's origin ran; `reconnect-failed` when a page that a returned recipe should start could not be asked to announce again, debug when the tab no longer shows that page's origin and path |
| `login.confirm-left` | info | the tab left a page logged `not-started` with `confirm-unsupported` or a confirmation fill's rows (for its next top page, a page not admitted, or when it closed; not when a discarded tab loads again): origin, recipe ID and revision (`recipeRevision`), `pageKind`, `personSubmitted` for whether the person's own trusted submit of a form holding the recipe's first step was reported first, and, when that page's `e1` was read false and its `e2` was not true (false or not read) in the visit's latest row that read the page (a fill's end row the person left the page before reading keeps the earlier row's), `nextE1` for whether the next page showed a signed-in marker of the origin's recipes within five readings a second apart; the left page's `url`. The worker keeps the visit in memory, so a restart drops it ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-delivery-1)) |
| `login.start` | info | origin, recipe ID and revision (`recipeRevision`), the layout it runs (`layout`) and how many layouts it chose among (`layouts`, [ADR 0060](adr/0060-recipe-layouts.md)), route and `password` variant of a new login; how its account was chosen (`default` for the saved site default, `match` for the only provider URI match, `pick` for a pick in the popup, `switch` for an account switch's pick, `site-value` for the account the page itself put in its input or shows beside its password or code, or that of the tab's login that just moved to this origin, ADR 0028); for `match` the candidate count and the item as a pseudonym; for a password sent since the SSO method whose button may name no provider had no account to look for the button with, why (`ssoMiss`: the vault search's or the saved mapping's reason, `invalid`, or `items-<n>`, how many items with its username and a usable origin were found; ADR 0085, kept on the device); for a login that only fills the page while its tab asks (`fillOnly`), the count of accounts the tab asks with; `startStep`, the index of the step a login started at when that is a later step than the first, and `startPartial` when it started there with the step's password fields alone, then also at a first step (`startStep` 0) ([ADR 0049](adr/0049-start-at-a-later-step.md)); `startHandler`, the index in the recipe of the `passkey`, `sent-code` or `totp` handler a login started at because its page showed it alone, whose first step is then `startStep` ([ADR 0049 amendment of 2026-12-19](adr/0049-start-at-a-later-step.md#amendment-2026-12-19-a-start-at-a-passkey-handler)); for a login on a chooser's list ([ADR 0028](adr/0028-account-chooser-login-pages.md)), what it clicks there (`list`: `entry`, `continue`, `other`), or `none` when it ends `account-not-listed`, or `other-shown` or `account-shown` when the list's path showed that branch's form instead and nothing was clicked, then with what the list showed, never a name or address: the chosen username's kind (`listUsername`: `email`, `name` or `empty`), the entries showing an address, or for a name the innermost entry-like controls (`listEntries`), for an address the entries whose address is masked (`listMasked`), shows the username's domain (`listSameDomain`) or fits the username before masked ones are weighed against the other items (`listFits`), and without entries why a text with an `@` is none (`listEntryMiss`, as `not-a-list` names it), the short texts beside buttons (`listBeside`), for a name the controls whose whole text names it (`listNamed`), and the chooser's `other` and `continue` buttons (`listOther`, `listContinue`: `none` when the recipe has none, else `missing`, `one` or `many` elements found) |
| `login.switch` | info; warn for a failed `end` | an account switch from the popup ([ADR 0063](adr/0063-switch-accounts-from-the-popup.md)): origin, `stage` (`start`, `click` for each logout click, `end`), for a click its `purpose` (`menu`, `logout`, `confirm`) and `source` (`recipe` for a stored logout recipe, `local` for a control the page names in plain words, `model`), `learned` when the clicks came from the model, the click count, the logout recipe ID and revision, `makeDefault`; at the end the outcome (`signed-out` or `failed`) with its reason (`no-logout-control`, `still-signed-in`, `page-unreadable`, `target-missing`, `page-changed`, `left-site`, `service-unavailable`) and the model's or page's code as `detail` |
| `login.pause` | info | automatic login of a registrable site paused for a chosen time (`paused` with `length` `10m` or `1h`), resumed (`resumed`) from the popup, or ended because a login picked in the popup authenticated (`picked`), with `incognito` for a private window ([ADR 0062](adr/0062-log-in-again-after-a-logout.md)); an exclusion rule is a settings change (`settings.changed`) |
| `login.ask-ended` | info | a tab that asked after a rejected or a stopped login (ADR 0062 B) closed: origin, which asking ended (`ask`: `rejected` or `stopped-login`), `cause` `tab-closed`, and `elsewhere` when another tab still asks after the site rejected its own login of the origin; for `rejected` without it, the site's other tabs that asked only because of this tab log in again, while a stopped login asked in its own tab only |
| `login.choice` | info | origin and whether the account a login authenticated with was saved afterwards: `saved`, `already-saved`, or why not: `default-kept` (another account is the saved default, which only a pick in the popup replaces), `account-changed`, `login-in-progress` (another login runs, or is between pages with a record changed in the last two minutes, and saving would stop it), `settings-unavailable` or `write-failed`; logged only when the login's site default or binding was not saved yet: an account found by URI match, one picked to become the default, a saved default whose binding is new, or a saved binding the login widened by the slots it filled ([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot)) |
| `login.popup` | info; debug for `none` without a login record or a refused page | origin and what the toolbar popup was told about the tab's account choice (ADR 0021), logged when that changes for the tab: `offered` with how many accounts (`candidates`), why the tab asks (`ask`: `rejected`, `rejected-elsewhere`, `stopped-login`, `relogin-limit`, `one-time-pick` or `password-refused`), `paused` when the choice is offered because the site is paused (ADR 0062), `held`, and `rejectedElsewhere` when the site rejected another tab's login that still asks, so the popup chooses no account, `frame` when the choice waits in a frame of the tab's page and is for the frame's origin ([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)), or `none`; the tab's login record for the origin as `recordState` and `recordOutcome`, and the page's last refusal reason as `pageReason`, which together say why nothing was offered |
| `login.detail-offer` | info | the popup's list for a card detail that a `detail` handler asks for ([ADR 0061](adr/0061-personal-details-during-a-login.md#amendment-2026-12-24-the-cards-a-card-details-list-leaves-out)), logged when it changes for the tab: origin, the `detail`, how many cards it lists (`listed`), and how many it leaves out by why: `otherAccount`, `noValue`, `notUsed`, `review`, `vaultStale` and `more`, counted from the device's catalog; never a card's name or digits, and never sent to the service |
| `login.windows` | info; warn when `failed` | the site's pop-ups during one press ([ADR 0009 amendment of 2026-12-26](adr/0009-install-time-https-site-access.md#amendment-2026-12-26-windows-a-site-opens-at-login)): origin and `outcome`: `allowed` just before it; `restored` with the `reason` `timed-out`, `step-ended`, `login-ended`, `page-left`, `tab-closed`, `not-pressed`, `left-to-person` or `permission-removed`; `kept` where nothing was set (`site-allowed`, `site-blocked`) or another login still needs it (`other-login`); `failed` when Chrome refused to allow (`allow`) or to take back, with the reason that was due; never sent to the service |
| `login.opened-tab` | info | why the page of a tab that a login's tab opened did not complete the login ([ADR 0022 amendment of 2026-12-26](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened)): origin and `reason`: `not-signed-in` (it shows a sign-in step or a marker that proves nothing), `not-loaded`, `page-left`, `no-recipe`, `no-username`, `paused`, `not-judged` or `undelivered`; a page the judge did not find signed in has its `recipe.judge` line alone; never sent to the service |
| `login.timed-out` | info | the one control of a page that only says its session timed out ([ADR 0031 amendment of 2026-12-28](adr/0031-sign-in-entry-pages.md#amendment-2026-12-28-a-page-that-says-its-session-timed-out)): origin and `outcome`: `pressed`, or `refused` with the `reason`, as `press-limit`, `no-vault-match`, `vault-unavailable`, `paused`, `sign-in-fill`, `login-running`, `site-held`, `link-off-site` or `target-changed`; never sent to the service |
| `login.birth-date` | info | a page after the login that asks only for the birth date ([ADR 0035 amendment of 2026-12-31](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date)): origin and `outcome`: `submitted`, with the `reason` `by-itself` when the page sent its form without a press; `stopped` with the `reason` `busy`, `not-allowed`, `vault-unavailable` or `page-changed`, after which the page is looked at again once something changed, or `page-left`, `edited`, `value-unfit`, `destination`, `other-account`, `value-refused`, `button-disabled` or `not-pressed`; `unlinked` when no field gives a date that Pateat may use; or `shown-again` when the page showed again or an error after it was submitted, with the `reason` `signed-out` when the site's sign-in page did; nothing of the date; never sent to the service |
| `login.identity-page` | info | a verification page after the login, asked whether it only confirms the person ([ADR 0035 amendment of 2026-12-31](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-only-confirms-the-person)): origin and `outcome`: `submitted`, with the `reason` `by-itself` when the page sent its form without a press; `fill-only` with why the button was left to the person: `popup-fill` (the popup's **Fill**), `signed-in-by-hand` (without a login of Pateat's, the page's only matching account may not be the one signed in, [amendment of 2027-01-01](adr/0035-page-kinds-per-site.md#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)), `frame`, `fields`, `unnamed`, `other-secret`, `button`, `not-confirming`, `other-purpose`, `amount`, `error`, `captcha`, `place`, `field`, `field-missing`, `destination`, `reached-acted`, `reached-ending`, `reached-unknown`, `sent-before`, `refused-before`, `claim`, `changed`, `page-changed`, `page-left`, `kept`, `not-filled`, `edited`, `value-refused`, `other-account`, `button-disabled`, `not-allowed`, `not-pressed` or `unreachable`; or `shown-again` when the page showed again after it was submitted, with the `reason` `other-path` when it asked for the same field under another path, `error` when it showed one in place and `signed-out` when the site's sign-in page did. Of a page that [confirms the person by their passkey](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey): `press` with the `reason` `passkey` when its button may be pressed, or `no-press` with `no-passkey`, `browser-site`, `busy`, `not-allowed`, `money-here`, `money-before`, `money-unknown`, `reached-acted`, `reached-ending` or `reached-unknown`. No text of the page, nothing of the value; never sent to the service |
| `login.choice-press` | info | the pictures or checkboxes that a mail named were to be chosen ([ADR 0092, third amendment of 2026-12-31](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-the-button-after-the-pictures-that-a-mail-names)): origin and `outcome`: `submitted`, with the `reason` `by-itself` when the page went on after the last choice without a press; or `left` with why their button stays with the person: by the worker `fill-only`, `failure-shown`, `login-over`, `login-busy`, `no-login`, `reached-acted`, `reached-ending`, `reached-unknown`, `pressed-before`, `sent-before`, `refused-before`, `earlier-mail` or `claim`; by the page `choices`, `not-taken`, `touched`, `amount`, `money`, `fields`, `button`, `covered`, `other-purpose`, `place`, `error`, `captcha`, `destination`, `page-changed`, `button-disabled`, `not-allowed` or `not-pressed`; or `not-chosen` and `page-left`; or `shown-again` once the site refused the choices that were sent: `choices`, `error`, `alert`, `signed-out` or `failure-shown`; no name of a choice, no text of the page; never sent to the service |
| `login.exception` | warn | origin, recipe ID and revision (`recipeRevision`), route, the state the login was left in and its step, `unsubmitted` and `fillOnly` as for `login.attempt`, the exception's class name, its message only when it is a Pateat error code, and up to five of its stack positions inside the extension's own files; logged when an exception stops a running login. A document that stops answering is no exception: `login.attempt` logs it with `document-gone` |
| `recipe.generate` | debug for `skipped` with `no-vault-match`, `not-connected`, `not-a-list`, `no-listed-account` or `nothing-offered`, warn for `failed`, else info | origin, outcome (`sent` when the page goes out, then `recipe`, `abstained`, `failed`, `unavailable`, `skipped`) and its reason: the abstention, failure or unavailable code, `device-rejected`, `error` for a thrown error, or why nothing was sent (`sending`, `sent`, `no-vault-match` with a detail (`no-item`, `no-slots`, `no-connection`, `incomplete-item`, `invalid-url`, `frame-top-mismatch` for a frame's page whose matching items match no URL the tab shows, `tab-url` when the tab shows no web page (ADR 0086), or `no-passkey` for a passkey-only page whose matching items hold no discoverable passkey and that shows no entry or list to handle instead, ADR 0053), `vault-unavailable` with the vault's reason (or `settings`, `tab`, `error`), `connection-disabled` when every vault connection is turned off, `paused` when automatic login of the site is paused ([ADR 0062](adr/0062-log-in-again-after-a-logout.md)), `not-a-list` with why a page whose text holds an `@` is not a list of accounts (ADR 0028: `aria-hidden`, `inert`, `hidden`, `not-rendered`, `page-chrome`, `inside-control`, `no-entry`, `unread-text`, `split-address`), `no-listed-account` when no short text beside the buttons named an item (`no-name-match` when the page also shows no control to sign in with another account; when words for another account show but no such control counts, why: for a usable control with the words, `other-holds-name` when its text or label holds a shown name, `other-not-clickable` when a list click could not press it, `other-text-long` when its text is over 64 characters, `other-label-only` when only an `aria-label` has them; for words outside every usable control, `other-in-chrome` in page chrome, `other-not-entry` with nothing shown, enabled and clickable around them, `other-not-control` in a clickable element that is not an innermost control; or the vault's reason), or for any list on a page whose path holds a matching item's username (`username-in-path`), or for a list by email when no matching item's username is an email and the page shows no control for another account (`no-email-username`), `nothing-offered` when a page that could be sent showed no list of accounts, sign-in entry, identifier input or passkey button once its DOM was quiet (ADR 0057) and no sign-in input by the end of the 10-second wait (`no-list`), was the page right after a submitted sign-in form (`after-sign-in`, also with a secret answer), or showed a sign-in input only at the end of the wait (`sign-in-shown`), or, with none of those, showed a writable `type="text"` input named or labelled as a secret or security answer or question (`text-answer`) when no vault item matches, `text-answer` itself when such a page has a matching item, a page that looks like a verification and is never sent ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-delivery-1)), `frame-hidden` for a frame's page that no longer showed in the tab's page when it was to be described ([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)), `field-not-described` for the page after a final `advance` step whose description lacks the sign-in input it qualified with (ADR 0018), `incomplete-observation` with why as `detail`: for an incomplete description the extractor's first cause, in this order for a login page `unfillable-field` (a transparent or tiny, read-only or disabled fillable field of a login form; one transparent only while it or an ancestor fades in from opacity 0, only under its own `<label>` that holds it and shows text opaque, as a floating label, or only by its own opacity 0 while enabled, writable, in the tab order, hit by a click at its centre in the viewport and laid over elements beside it that hold no control and none of its labels, as a code input over its digit boxes, counts as opaque, and one both transparent or tiny and disabled is left out, as is a shown, enabled read-only `text`, `email`, `tel` or `number` input that holds a value, opens no picker (`role="combobox"` or `aria-haspopup`), is not marked `current-password`, `new-password` or `one-time-code` and has no software keyboard beside it, such as an account number shown again above the password; only whether it is empty is read, and a login form whose only field it is gives `no-candidates` ([ADR 0067 amendment of 2026-11-17](adr/0067-software-keyboard-entry.md#amendment-2026-11-17-a-read-only-field-that-shows-a-value))), `unsupported-control` (a select, radio button, text area or other input the executor cannot act on in a login form; since 2026-12-30 not the radio buttons of a choice the page has already made, [ADR 0016 amendment](adr/0016-recipe-generation-trigger.md#amendment-2026-12-30-a-choice-the-page-has-already-made)), `unlocated-field`, `unlocated-checkbox` and `unlocated-button` (a login form's field, required checkbox or button without a locator that names it alone, including an icon button in a form with no other button to submit with and a `type="button"` button with text in a form without a located native submit button right after its sign-in fields and before the button; a checkbox without `required`, `aria-required="true"` or a locator is left out; since 2026-12-09, `unlocated-button` is followed by `:` and, for the first such button found (required buttons before `plain` ones before `icon` ones, each kind in page order), its kind, `required`, `plain` (that `type="button"` button) or `icon`, then `unnamed` with no text and no accessible name, `shared` when another control shows its text or has its name, or `unread`, and the marks `disabled`, `shadow` (in a shadow tree), `formless` and `modal` (in an open modal dialog, or a layer over the whole page, that asks for the password), such as `unlocated-button:required.shared.formless`, never its text, [ADR 0016 amendment of 2026-12-09](adr/0016-recipe-generation-trigger.md#amendment-2026-12-09-the-page-behind-a-modal-that-asks-for-a-password)), `too-many-candidates` (more than 48), and for a list of accounts `too-many-accounts` (more than eight), `unlisted-accounts` (an account whose text could not be sent), `too-many-elements` (more than the 4,000 elements the list scan reads) and `too-many-controls` (more than eight other controls outside page chrome, the page's footer included), or `incomplete` without one; `invalid-observation` for a description that fails its schema; for a complete one `origin-changed` or `path-changed` when it describes another origin or path than the document's, `list-mismatch` when a page announced as a list is described without accounts or another page with them, and for a page offered as a site's sign-in entry `not-entry` when it shows a field or lists accounts; the content script's refusal (`no-candidates` for no field or nothing in a login form to locate or act on, with why as `detail`: the page's inputs other than hidden ones (`n`), the fields the description accepted (`d`) and the first three inputs as `type-presence`, the presence `shown` or why the description does not see it (as in `advanceWhy`), with `-out` for one outside every form, such as `n2.d0.text-hidden-attr.password-hidden-attr` (agent change, 2026-10-23, after x.com's field was not described in the owner's Chrome only), `no-locator` for a login form whose controls could not be located, `unsupported-page` for a description that fails its schema or a list whose raw path holds a listed name (a path that may carry a token is sent with `[id]` instead, ADR 0039), `extract-error` when the extractor threw, `cancelled` for a cancelled document), `extract-failed` for an answer that fails its check or never came, `unreachable` when the page went away or stopped answering before it could be read, as during a navigation, with how as `detail` (`no-receiver`, `port-closed`, `send-failed`), `exception` when reading the vault for it, or anything else, threw while the page still shows, `no-slots`, `not-connected`, `storage-unavailable`, `username-unread` when a matching item's username could not be read to hide it, `username-too-long` for a recipe's page not sent for repair because its identifier fields are too short for the saved username, whose lengths the log leaves out ([ADR 0041](adr/0041-repair-stale-recipes.md#amendment-2026-12-29-a-username-the-field-does-not-take)), `username-shown` when a username shows in the page's path or a field's locator, where it cannot be hidden, for the page after a final `advance` step `scope-incomplete` while the vault match could not evaluate every item, `after-sign-in` for the tab's next page after a submitted sign-in form when it lists accounts, offers an entry, asks for an identifier alone or shows a passkey button, `signed-in-elsewhere` for a list of accounts while another tab's login of the origin authenticated less than an hour ago and neither this tab clicked a control that logs out in the last 10 minutes nor any tab of the origin asks after a logout, which also keeps a sign-in entry offered beside the list from being sent (ADR 0028), and for a page offered as a site's sign-in entry `no-return-target`, `site-record` and `logged-out`, and for a form on a chooser's path `no-account-field` when it has no field for the account and `list-shown` when the list shows by then); `page` (also for a page that asks for an account identifier alone, [ADR 0016](adr/0016-recipe-generation-trigger.md#pages-that-ask-for-an-identifier-alone), in one input or split over several ([ADR 0089](adr/0089-identifiers-split-over-several-inputs.md)), and a passkey-only page, ADR 0053), `accounts` for a list of accounts (ADR 0028), `entry` for a page sent as a site's sign-in entry (ADR 0031), or `other` for a form on a chooser's path sent as its `other` branch's first page (ADR 0028), with the chooser's ID and revision once the page is sent; for `invalid-output`, the check that refused the model's output (`json`, `schema` or `plan`), the plan check's code or the output format's issue, and for a format issue where in the output it was; a page that is not sent is logged once per document, with the last reason after up to ten reads a second apart; for the page after a final `advance` step, the recipe ID and the revision it continues, and for a returned revision whether this login took it over, left out when the page that asked was left before the answer, and when it did not, why (`notTakenOver`, [ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot)): the dry run's plan refusal (such as `binding-slots-mismatch`, `field-missing` or `field-ambiguous`), `left`, `route-missing`, `route-not-password`, `recipe-changed`, `not-continued`, `settings-unavailable`, `settings-revision`, `account-changed`, `stop:<miss>` for a login stopping before its item's missing password, `not-ready`, `budget-exceeded` or `not-recorded`; once answered or failed, how long the request took: `roundTripMs`, `serverMs`, `networkMs`, `tokenMs` and `modelMs` ([timing](#request-and-login-timing)); `signedIn`, the hint a recipe's first page was sent with, and for a returned route recipe its `pageKind` ([ADR 0035](adr/0035-page-kinds-per-site.md)); `registrationPage` beside `invalid-output` or `no-login-form` when a first page looks like a registration page, kept on the device ([ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)) |
| `recipe.judge` | warn for `retry` after a request that failed (any reason but `not-connected`, where nothing was sent), for an undecided answer that completed the login (`completed`, ADR 0029, also a `not-sent` page of click layers only) or that did not complete it only because a disabled field was left out or the login stops before its item's missing password (`notCompleted`), and for a watched login's `unclear` or `challenge` or its `not-sent` `page-limit`, which leave it without a result (ADR 0027), else info; `unclear` stays info even with a failure code such as `timeout`, since it also covers permanent refusals such as `already-judged`, and its reason tells them apart; `sent` is logged just before the request leaves the device and is kept because it is all that is left when no answer comes | origin, recipe ID and revision (`recipeRevision`), route; `sent` when the page goes out, then the verdict (`signed-in`, `rejected`, `challenge`, `optional`, `unclear`, `retry`); for `unclear` and `retry`, the transport, service or model code (for example `already-judged`, `busy`, `timeout`), or `no-layout` for a login on a recipe without a layout key, as the probe build's, which is never sent ([ADR 0060](adr/0060-recipe-layouts.md)); for a returned revision, whether this login took it over; `watched` for a page of a watched login; `rejudge` for a page with no sign whose route input is hidden in a closed dialog, watched or not, never one whose code field's words say where its code comes from, which the service judges afresh for that login and keeps nothing of ([ADR 0029 amendment of 2026-12-10](adr/0029-local-sign-in-state.md#amendment-a-closed-sign-in-dialog-2026-12-10)), kept on the device and left out of a problem line (the service's inference log has it for each request it received); `addressOnly` for the document of the `sent` route's press with its form hidden, where only the address was submitted ([ADR 0029 amendment of 2026-12-24](adr/0029-local-sign-in-state.md#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24)), also beside `rejudge`, kept on the device in the same way; `codePage` for a code page judged with no login running, so that one can start there ([ADR 0049 amendment of 2026-12-25](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-code-page-learned-when-it-opens)), kept on the device in the same way; `completed` when the judge did not decide a page with no sign and no evidence, or found it `optional` ([ADR 0065](adr/0065-optional-pages-after-a-sign-in.md)), and the login completed on it, or with `not-sent` `no-candidates` when a page of click layers only completed it unconfirmed without a request, else with `emptyMiss` naming the first condition that kept it from completing ([ADR 0029 amendment of 2026-11-28](adr/0029-local-sign-in-state.md#amendment-a-page-with-nothing-to-describe-completes-unconfirmed-2026-11-28)); `moved` for a page of another origin of the site that a login's tab moved to, on any route, right after a step that sent no password, code or passkey answer, as an identifier's Next, or right after the password where it asks for the authenticator app's code (`login.moved-code`), or a page that replaced a frame login's page during its watch past its credential's 30 seconds (ADR 0086), judged once, whose verdict alone decides the login (ADR 0022, amended 2026-11-08: within 30 seconds of such a credential step a quiet page of any site completes the login without the judge, unless it is one of the login's own site whose path names a sign-in, amended 2026-12-30), with that page's origin; `disabledLeftOut` on each entry of a page whose description left out a disabled field that may not be a sign-in field, which completes the login only on `signed-in`, and `notCompleted` (`disabled-left-out`) when an undecided answer would otherwise have completed it (ADR 0029), or `hidden-field` when a route's sign-in input is kept hidden in a new document after the login's own step, or in a closed dialog on a page with no sign, which completes the login only on `signed-in` ([ADR 0029 amendment of 2026-11-21](adr/0029-local-sign-in-state.md#amendment-a-sign-in-form-kept-hidden-after-the-submit-2026-11-21)), and when the `sent` route's press hid it in its own document, where `signed-in` does not complete the login either (amendment of 2026-12-24), or `password-empty` for a login that stops before its item's missing password, which ends `challenge` instead ([ADR 0036](adr/0036-passkey-after-the-identifier.md)); `stop` (`password`) on each entry of the page judged at such a login's stop for a passkey button beside the password field, `not-sent` with `stop-judged` when the attempt sent it already; `beside` on each entry of a page sent beside the sign-in form for a `detail` handler ([ADR 0061](adr/0061-personal-details-during-a-login.md)); `not-sent` when the page after an effect step is not sent to the judge, with why: the step's two pages, or the watch's, were already sent (`page-limit`), a sign-in field of the route is still there on a sign-in path, even hidden, or shown in a new document after the login's own step (ADR 0029 amendment of 2026-11-21) or in the document of the `sent` route's press ([ADR 0029 amendment of 2026-12-24](adr/0029-local-sign-in-state.md#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24)), and on a page with no sign also not when it is only hidden in a closed dialog, whether or not another modal dialog is open ([ADR 0029 amendment of 2026-12-10](adr/0029-local-sign-in-state.md#amendment-a-closed-sign-in-dialog-2026-12-10)), with no form beside it to judge (`sign-in-shown`), a signed-in marker shows but does not prove the sign-in, as more than once or beside one of its `absent` elements, except on a page whose route input is hidden in a closed dialog, sent with `rejudge` instead, or shows as it did before a watched login (`marker-shown`), one that cannot be filled and may be a sign-in field (`unfillable-field`: a password or email input, one with any autocomplete token the description carries other than `off`, such as `username`, `current-password`, `one-time-code` or a personal-data token such as `tel`, or a short numeric field; other read-only, disabled, transparent or tiny fields, as a read-only date picker, are left out, and so is a read-only field that holds a value, by the login page's rule above, whatever its other tokens, so a signed-in page whose only field it is is complete), one that may be a sign-in field without a usable locator, as above, except a password field of a form with two or more of them or for a new password, or an input of a split code whose first input is located ([ADR 0027 amendment of 2026-12-24](adr/0027-per-account-login-routes.md#amendment-2026-12-24-a-sent-code-of-four-or-five-inputs-some-without-a-name)) (`unlocated-field`; other fields without one are left out), more than 48 fields (`too-many-fields`), nothing to describe (`no-candidates`), a description that fails its schema (`unsupported-page`; a path that may carry a token is sent with `[id]` instead, as on every page since ADR 0039), an extractor that threw (`extract-error`), a response that fails its check (`invalid-page`), a cancelled login (`cancelled`), a page that changed meanwhile (`page-changed`) or could not be asked (`unreachable`), a username that could not be read to hide it (`username-unread`) or that shows where it cannot be hidden (`username-shown`), a sign-in page after a recipe's final `advance` step, which is sent to continue the recipe instead (`continuation`), a watched login's code page whose description does not name an authenticator app (`code-unnamed`, ADR 0027 amendment of 2026-11-17), a stay-signed-in question whose Yes button was pressed instead ([ADR 0065 amendment of 2026-11-22](adr/0065-optional-pages-after-a-sign-in.md#amendment-2026-11-22-a-native-login-presses-yes-on-a-stay-signed-in-question)) (`stay-signed-in`), or, for a `moved` page, a recipe revision no longer at hand (`recipe-unavailable`) or no paired service (`no-service`); once answered or failed, how long the request took: `roundTripMs`, `serverMs`, `networkMs`, `tokenMs` and `modelMs` ([timing](#request-and-login-timing)) |
| `recipe.sample` | debug for `sent`, `recent`, `gone` and `not-sent`, info for `kept` and `refused`, warn for `failed` | origin, recipe ID and revision (`recipeRevision`), route; a repeat login's signed-in page sample ([ADR 0029](adr/0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18)): `sent` just before it leaves the device, then `kept` (the service logged it), `recent` (the service had a sample of the recipe and branch from the last 30 days), `gone` (a 404: the service no longer holds the recipe revision, as when it was revoked meanwhile), `refused` (a 400: the service turned the page away, as one still showing a fill field of the route) or `failed` with the transport's code or `device-rejected`; `not-sent` with why when one was due: the page changed (`page-changed`), the site was paused since the login started (`paused`, checked again just before the request), the settings could not be read, the description's own `not-sent` codes of `recipe.judge`, a disabled field left out (`disabled-left-out`) or a record that could not be stored (`storage-unavailable`). Nothing is logged when no sample is due, or for a login on a recipe without a layout key, as the probe build's, whose sample the service could not file (`no-layout`, [ADR 0060](adr/0060-recipe-layouts.md)) |
| `recipe.repair` | info for `due`, else debug | origin, recipe ID and revision (`recipeRevision`) of a generated recipe whose page was or was not sent for repair ([ADR 0041](adr/0041-repair-stale-recipes.md)); the outcome `due` or `skipped`, with why it was skipped as `reason`: `status`, `unusable`, `no-detail`, `after-sign-in`, `signed-in`, `running`, `held`, `repeat`, `unavailable`, `captcha`, `fields-gone` or `person-step` for a page whose later element a running login missed, `captcha`, `person-step` or `chooser` for a login that ended as its form asks for an identifier it does not type, under an unsolved CAPTCHA, after the person's own step or on a list of accounts ([ADR 0049 amendment of 2026-12-25](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)), `person-step` or `fields-changed` after its `due` or `repeat` when the person made a step of their own, or the page or its filled inputs changed, before the login went on there, `scope-incomplete` when the login's own item could not be checked ([amendment of 2026-12-25](adr/0041-repair-stale-recipes.md#amendment-2026-12-25-a-pages-later-element-that-is-missing)), `no-passkey` for a start page that shows only a passkey sign-in no matching item can use, `handler` for one that shows a handler of the recipe, `frame` for one in a frame, `passkey-only` for one of such a recipe ([ADR 0049](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-passkey-page-that-shows-the-account-in-a-read-only-field)), `no-listed-account` for a list by names that names no matching item and shows no control for another account ([ADR 0079](adr/0079-passkey-button-beside-an-account-list.md)), `paused` or `signed-in-elsewhere` for a start page that shows an account by name or only a passkey sign-in ([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-12-24-a-remembered-accounts-card-in-place-of-a-stored-form)), `paused` also for a login's own page on a paused site, or a generation miss such as `no-vault-match` |
| `recipe.unfit` | info for `claimed` and `newer`, warn for `not-sent`, else debug | origin, recipe ID and revision (`recipeRevision`) of a new login's recipe the chosen item cannot run ([ADR 0058](adr/0058-automatic-recipe-removal.md#a-a-recipe-the-chosen-item-cannot-run), amended by ADR 0041); `route`, the route the item would take that the recipe lacks (`passkey`, `password`, or `sent` for an item with a username and nothing else on a recipe whose start page types it, [ADR 0092 delivery 8](adr/0092-codes-and-links-sent-to-the-person.md#delivery-8-the-sent-route-and-the-link-page)); the outcome: `newer` when a pull brought a newer revision, which the page tries before any repair, or the repair's claim: `claimed`, `not-due` with `not-connected`, with `no-form` when a passkey-only recipe's page shows no sign-in or identifier input, nor a list of accounts beside its button (sent as a list, ADR 0079), at that moment ([ADR 0053](adr/0053-passkey-only-generation.md)), or when the `password` route of a recipe that has one but fills no password with it is missing and the page shows no writable password input outside a one-time-code or new-password form ([ADR 0058 amendment of 2026-11-17](adr/0058-automatic-recipe-removal.md#amendment-2026-11-17-a-route-that-fills-no-password)), so nothing is claimed or sent, or without a reason when this device sent one for the recipe and route in the last 3 days, or `not-sent` with `storage-unavailable` or `error`; as `detail`, the plan's refusal (its `no-route` detail, such as `password-empty:no-advance` or `no-totp`, or its reason) |
| `passkey.request` | info | the passkey report described in [development](development.md#why-a-passkey-request-was-delegated), with `reverification` for a passkey asked again after Pateat's login in the tab, answered or not ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)) |
| `card.form` | warn for a call that `failed`, debug for a judgement read from the device's cache and for `not-sent`, else info; never sent to the service ([ADR 0066](adr/0066-problem-lines-sent-to-the-service.md#amendment-card-judgement-lines-stay-local-2026-12-11)) | a payment page's card judgement ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-triggers-and-the-kept-judgements)): origin, the `document` (`top` or `frame`), the `trigger` (`page` or `popup`), the `outcome` (`judged`, `abstained`, `failed`, `unavailable`, `skipped`, `not-sent`, or `page` for a look's result), the `reason` code (a send condition such as `no-card`, `site-paused` or `personal-details-off`, an abstention, the call's failure, or a call not made: `card-form-limit`, `send-limit` or `path-limit`; for a top page whose document did not report itself, `no-report`; for a frame the top page's judgement lets be filled but that is not judged, its description's failure, as `no-inputs` for one without inputs of its own (as a frame of the page's site whose card inputs are in a frame inside it, which the top page's judgement lists), `no-answer` or `unsupported-page`, or `frame-moved` for one that shows another origin now), for a call that `failed` with `invalid-output` the check that refused the model's answer (`rejection`: the card judgement's own code, as `parts` or `format`, `json`, or `schema:` and the output format's first issue), its `source` (`call` or `cache`), how many card inputs (`details`) and frames (`frames`) it named, or for `page` the documents (`documents`) and frames filled (`frames`) and whether they make one card form (`complete`), and the call's time (`ms`); never a value, a card digit or the page's text |
| `card.fill` | info for a document or fill that `filled` and for a shortcut press that opened the popup (`popup`), for a card verification form's automatic fill that gave way (`via: auto`) and for a site that `refused` its values, else warn, as for a press whose popup could not open (`:not-opened`); never sent to the service ([ADR 0066](adr/0066-problem-lines-sent-to-the-service.md#amendment-card-judgement-lines-stay-local-2026-12-11)) | the popup's card fill ([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-popups-fill)): origin, the `document` (`top` or `frame`) for a document's line, the `outcome` (`filled`, `not-filled`, or for the fill's own line a failure such as `page-changed`, `not-ready`, `busy`, `unavailable`, `no-master-password` or `form-changed`), the document's `reason` code (as `input-hidden`, `form-destination`, `not-authorized` or `form-changed`, also logged as a `not-filled` document line when a filled document later reports that its form changed and its values were taken back, or `rejected` for a value the page marked invalid once its handlers ran, with how in `check` (`aria-invalid`, `input-custom-error`, `input-pattern-mismatch` and the other constraint failures, `alert-shown` or `status-shown`) and the input it marked in `input` when one was), for a document that filled nothing where it stopped (`stage`: `find` while its inputs are found, `frame` while its frame is read before any input, `show` in the first pass over its inputs, `enter` once its values came, `after` at the page's first reaction), the input by its detail and part (`input`, as `card-brand` or `card-expiry:month`), the check that failed (`check`, as `frame-small`, `frame-hidden`, `not-rendered`, `opacity` (the input's own `opacity` or `opacity()` filter below 0.5), `opacity-around` (only with the elements it is drawn through), `mask` (a mask image that cannot be read, or an SVG filter, on it or around it), `text-color` or `text-fill-color` (its glyphs drawn by no fill, stroke or sharp shadow, the fill colour transparent by `color` or by `-webkit-text-fill-color`), `tiny`, `clipped`, `out-of-view`, `not-whole`, `covered`, `stale`, `outside-frame`, `replaced` or `withdrawn`) and how many inputs it had begun to write before it took them back (`typed`), the card details filled or to fill as codes (`details`, as `card-number:card-code`), the documents (`documents`) and frames (`frames`) filled, whether the master password was asked (`reprompt`) and the time (`ms`); for a card verification form that asks for the paying bank account's last four digits, `bank`: `filled`, or why they were left to the person (`no-login`, `no-text`, `other-number`, `no-item`, `several-items`, `not-usable`, `reprompt`, `locked`, `no-field`, `several-fields` or `no-value`); `via` `shortcut` on the lines of a fill the card shortcut started, whose own line also names `by` why its card was chosen (`only`, `site-default`, `page-digits`, `default` or `last-used`), as does a card verification form's fill whose card the person did not choose (`site-default`, `name` or `ai`); for that choice, a `picked` line for a card the AI chose or a `not-picked` line with why there is none (`unusable`, `no-card`, `too-many`, `not-allowed`, an abstention, the question's failure, or `abstained-before` and `failed-before`) and the question's time (`ms`); and the shortcut's `popup` line with why it opened the popup (`no-section`, `not-ready`, `conflict`, `undecided`, `watching`, `page-changed`, `not-a-card`, with `:not-opened` when it could not); never a value, a card digit or a card's name |
| `passkey.create` | info | the registration check described in [development](development.md#why-a-passkey-request-was-delegated) |
| `error.unhandled` | error | `error` or `rejection`, class name, message only when it is a Pateat error code, up to five `file.js:line:column` positions inside the extension |
| `log.dropped` | warn; debug when only `debug` events were dropped | origin, the dropped event's name (`dropped`) and how many of it were dropped over the page limit |
| `log.debug` | info | whether debug logging was turned on or off, and when it ends |

The login, judgement, handler and generation events also carry `url`, the tab's
page URL as of its last announcement, for an event on that page's own origin and
not about a frame, including a login running in a frame of the same site. Only
its path and the names of its query's and fragment's parameters are kept, never
their values, and only when the origin is recorded in full; a pseudonymized
origin gets no URL. An OAuth callback `/callback?code=abc&state=xyz` is kept as
`/callback?code=&state=`. A part without `=` or with an empty value, which may
be a token itself (`?<token>`, or a base64 token's `=` padding), and a name that
is not 1 to 40 letters, digits, `_`, `.`, `-` or brackets starting with a letter
or `_` are left out. A fragment that is a route (`#/signin`, `#!/signin`) is
kept up to a second `#` with its own query's names, and an anchor (`#top`) as
`#` alone. A result over 512 characters keeps its path alone. A path segment or
a route can still hold a token, as a magic link's can (owner decision,
2026-10-13, after an OpenAI callback's authorization code and state were found
in the log). A line an older build stored with values stays on the device and is
left out of downloads, unless the value was a single token ending in `=`
(`/reset?dG9rZW4=`), which has the same shape as a name. The diagnostics page
says so above the download. **Hide site addresses and recipe IDs** leaves `url`
out of a download, and the bug report's recent lines never carry it.

Connection and item IDs become HMAC pseudonyms. An origin or RP ID is kept in
full only when a site default, binding, excluded site or cached recipe names it;
any other becomes `origin:7d2b91aa` or `rp:7d2b91aa`. The rule applies when the
entry is written, so a site set up later keeps its earlier pseudonymous entries,
also in a download with site addresses included.

The causes of `policy-changed` are `settings-revision` (a check found a settings
revision older than the login's that a second read did not resolve, or a newer
one that turns the page to filling only or back; a newer revision that still
allows the login's account on its page is taken over instead, for every login
since 2026-12-26
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-12-26-newer-settings-stop-a-login-only-when-they-change-it)),
also when a page resumes the login; a newer revision of only choices does not
count, see [choice-only revisions](#choice-only-revisions)), `paused` (a pause
or a new exclusion rule covers the page), `settings-unavailable`, `plan` (the
settings or vault no longer allow the login's account on this page, with the
plan's refusal reason such as `connection-disabled`, or `account-changed`),
`settings-synced` and `settings-saved` (logged only before 2026-12-26, when any
saved or synced settings stopped a login that was not watched), `vault-replaced`
(a vault sync replaced the snapshot that authorized a click compared with the
page's account or the typing of a sent code; since 2026-12-29 any other fill
reads its values again instead, and any other click goes on),
`field-unavailable` (a vault field could not be read) and `recipe-changed` (a
page resumed the login after its cached recipe stopped running it).

Other login events, judgement, handler, recipe generation and passkey events are
limited to 30 per minute per tab and origin, since one login writes 6 to 8 of
them, and unhandled errors to 20 per minute in all. `debug` events have their
own 120 per minute, so a page's debug detail never crowds out its other events,
and a login with a second factor, which writes over 20 step lines in its first
15 seconds, keeps all of them. A login attempt's state changes (`login.attempt`
entries other than `debug`, such as `blocked`, `authenticated` and a settled
result) have their own 60 per minute, so other page events never crowd out how a
long login ended. Each `log.dropped` entry names one dropped event, how many of
it were dropped and the tab they came from. The first drop of each event in a
window is logged at once and also logs the drops not yet counted; the rest are
counted when the window ends and the next event or prune runs, so a worker that
stops first loses only that remainder. `debug` entries are written only after
**Turn on debug logging**, until **Turn off debug logging**: in every build but
a release build, `DEBUG_STAYS_ON` keeps it on until then, across restarts, and a
24-hour window a release build opened and that is still open stays on too (ADR
0019, owner, 2026-10-18). A release build (`PATEAT_RELEASE=true` at build time)
sets it to false: its button reads **Turn on debug logging for 24 hours**, its
logging turns itself off after them, and a stored "until turned off" deadline
reads as off. Either change is logged as `log.debug` with `enabled`. Retention:
14 days; `debug` entries for 24 hours; at most 14,000 `debug` and `info` entries
(oldest `debug` first, then `info`) and 1,000 `warn` and `error` entries, pruned
at worker start and every 500 writes.

Each diagnostics refresh reads and admits the stored log once, then derives its
size, problem counts and recent lines from that same snapshot and reference
time. A failed entry read makes both projections unavailable, rather than trying
separate reads that could describe different logs. A failed debug-deadline read
counts as debug logging off, and a failed write that keeps it on (while debug
logging stays on) as on until turned off; neither changes the summary's counts
or the recent lines. The snapshot changes no log fields, retention or export
redaction.

The diagnostics page sends `diagnostics.logs.export` (with `includeSites`),
`diagnostics.logs.clear` and `diagnostics.logs.debug` (with `enabled`), accepted
from the same page URL only. Turning debug logging on or off updates the page in
place (owner, 2026-10-20): the button and its end time follow at once, the
summary is read again in the background, and an open log preview stays open.
Clearing the logs closes the preview and updates the counts the same way. If
that background read fails, the page keeps the summary it shows; only
**Refresh** reads the summary again from the start and closes previews.
**Download logs** previews the exact JSON Lines text and saves it through a
`Blob` link (no `downloads` permission): a header line with the version,
revision and export time, then one line per entry. **Copy all** puts the same
text on the clipboard in full, without selecting the scrolled preview by hand,
and reports how many entries it copied. The export shows sites and recipe IDs as
logged. When **Hide site addresses and recipe IDs** is checked, every origin,
pseudonymized origin and RP ID becomes `site-N` and every recipe ID `recipe-N`,
numbered within that export. The preview can limit the export to the last 15
minutes, hour or 24 hours, and to problem lines
(**Warnings, errors and reasons Pateat did nothing**): every `warn` and `error`
entry and the `info` entries that say why Pateat did nothing (`problemEntry`,
the predicate `sentToService` also uses, which then leaves out lines kept on the
device). The default keeps all retained entries at every level, including
entries ahead of the clock. A time window includes both endpoints, from its
duration before the export time through the export time, which is captured after
reading the entries. The preview shows selected and retained counts from that
exact export. A filtered JSON Lines header retains `entries` as its selected
count and adds `retainedEntries` and `scope` (the range, severity and, for a
time window, `since` and `through`). Site and recipe substitution applies after
selection; the header names no site, recipe or field value. The all-entries,
all-levels header keeps its original shape. Changing a filter or the privacy
checkbox reads a new export; only its newest answer may replace the preview.
While it is pending, the old text and counts are hidden behind an updating
message, and Save file and Copy all wait for it. Filters affect neither
retention nor debug logging, and a filtered export can omit earlier steps and
related events. **Clear logs** deletes every entry and replaces the pseudonym
key.

### Request and login timing

Status: implemented and tested locally
([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-2026-10-18-how-long-requests-and-logins-take)).
Durations are whole milliseconds. They stay in the local log, except a login's
times, which its [login record](#login-records-on-the-service) also sends to the
service.

- Each generation, judgement and sync request
  (`apps/extension/src/service/transport.ts`) is timed from just before it is
  sent until its body is read (`roundTripMs`). The answer's `Server-Timing`
  header gives the service's `total` (`serverMs`), and for generation and
  judgement its `token` and `model` metrics (`tokenMs`, `modelMs`), read by name
  among other entries such as Cloudflare's. `networkMs` is the round trip less
  `serverMs`, never below 0: the time to and from the Pateat service only (the
  network both ways, the Worker's start and the body's transfer), never a
  site's. Without the header, as on an edge error page, a request that got no
  answer or a service deployed before it sent the header, only `roundTripMs` is
  known. A header duration that is not finite or is longer than a day is
  ignored.
- A login attempt keeps `timing` in its record (`pateat.login-attempts.v5`):
  since when the extension saw the page that started it, or the sign-in entry
  pressed just before it, and the service, network, person and site time so far,
  with a running wait for the person or the site as a stamp. The time stored
  with the record outlives a worker restart; service time is written with the
  attempt's next change, and a page's time before its login is kept in memory
  only, so a worker that stops first loses it. Time spent before the attempt
  existed, such as the first page's generation and an account picked in the
  popup, is carried into it once: a later login of the same page counts from
  when the one before it started. A page that waited for a locked vault starts
  again once it can read it. So does a document that announces itself from
  another path it moved to in place, as a single-page site's route to its
  sign-in, and one that shows a sign-in again after a login it started, as after
  a sign-out in place, unless the popup offers it a choice of account after a
  fill-only login or the person picked one there
  ([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-2026-11-03-when-a-logins-time-starts-again)).
  An account pick counts as the person's time only since the document's time
  started, which also starts again when a restarted worker sees the page
  announce itself, so a choice first offered before never counts more than the
  login took.
- `serviceMs` is the time spent waiting for generation (with the recipe sync
  that follows a generated answer) and judgement; `networkMs` the network part
  of those requests that named the service's time. A request without the
  service's time adds nothing to `networkMs`, so it is a lower bound, and 0 when
  no answer named it, as from a service without the header; 0 does not mean the
  network took no time. `personMs` is a watched login's time, also one whose
  result settled as unknown, which includes the site's answer to the code the
  person sent, a click left to the person under a CAPTCHA until its button is
  gone or the page changes, a step's result held while the page shows a CAPTCHA
  it brought up (ADR 0029, amended 2026-11-07) or still shows the form after a
  `sent` login's press (amended 2026-12-25), and an account pick in the popup,
  also for a fill-only login while its tab asks. Service time during the
  person's wait counts only as service time. `pageMs` is the time waiting for
  the site: while the attempt waits in `awaiting-result` or `reconciling` for
  the result of what may have changed the page (a click, a fill that may submit,
  a page that submitted a code itself, a passkey answer, or a new page of the
  tab), until the login read the result in the same page or the next one, a page
  load included; and from a sign-in entry press until the next page was seen. It
  never runs while the person is waited for or after the login's result settled
  as unknown, watched or not (a login in a frame or on the `passkey` route then
  only waits for a later page), and service time during it, as a judged page,
  counts only as service time. When the person presses a held CAPTCHA button,
  the end of their wait and the start of the site's are stored with the
  attempt's next change; a worker that stops in between counts that gap as the
  person's. `otherMs` is `totalMs` less the service, person and site time, never
  below 0, as when overlapping requests add up to more than the time that
  passed: Pateat's own work and waits, such as reading pages, waiting for a
  step's elements before it runs, filling and clicking. `pageMs` is cut so the
  parts never add up to more than `totalMs`. A watch that ran out ends when it
  ran out, however much later a page notices it, and so does a wait for the
  site, which lasts at most 150 seconds, also across a worker stop
  ([ADR 0022](adr/0022-login-attempts-per-tab-and-origin.md), amended
  2026-11-03).
- How long a fill or typing took is never recorded, since values are typed one
  character at a time ([ADR 0012](adr/0012-inference-request-log.md)).
- The same `login.attempt` entry carries where Pateat's own time went
  (`apps/extension/src/login/runtime/spans.ts`), which the
  [login record](#login-records-on-the-service) also sends; a problem line
  leaves these fields out (`LOCAL_ONLY_FIELDS` in
  `packages/contracts/src/problems.ts`). `beforeShownMs` is from when the
  document was seen until it first announced a sign-in on the login's path;
  `startMs` from that announcement until the login started; `awaitMs` waiting
  for a step's elements (mostly the site rendering them); `saveMs` and
  `statusMs` storing the record and telling the page after each change;
  `checkMs` the policy checks around each step; `vaultMs` reading the values to
  fill; and `commandMs` a step's command to the page and its answer, for every
  step but a fill. Each counts only time outside the waits for the site, the
  person and the service, and time where fields of one login overlap counts
  once, in the one that began first, so all but `beforeShownMs` add up to at
  most `otherMs`. Each is rounded down to 100 ms, so the rest does not tell a
  fill's time, and a login that typed on a software keyboard logs none. They are
  kept in memory for the logins that started in the running worker, so a login
  that a restarted worker resumed logs and sends none
  ([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-2026-11-03-where-a-logins-own-time-went)).

### First login results on the service

Status: the owner's decision of 2026-10-18 (06:08 UTC,
[ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation));
implemented and tested locally, not deployed. The diagnostics log stays on the
device. Only three value-free records of a login leave it: this result code, the
[login record](#login-records-on-the-service) of each ended login with its times
([ADR 0055](adr/0055-login-records-sent-to-the-service.md)), and the
[recipe use](#recipe-use-on-the-service) of each started login
([ADR 0058](adr/0058-automatic-recipe-removal.md)). When a login on a service
recipe revision first ends on this device, signed in or blocked, or settles as
unknown without being watched, the worker
(`apps/extension/src/service/outcomes.ts`) sends
`POST /v1/recipes/:recipeId/outcome` with the revision, the layout and chooser
branch ([ADR 0060](adr/0060-recipe-layouts.md)), the `login.attempt` outcome,
its cause when it is one of a fixed list (the worker's stop causes and the
page's step reasons; `settled` or `unconfirmed` only when there is no listed
cause) and the step index. A watched login
([ADR 0027](adr/0027-per-account-login-routes.md)) reports when its watch ends,
signed in or blocked with the outcome the watch left, not where it first
stopped. No URL, origin, reason text, label, value or username is sent, and the
service adds the time. A login without a recipe revision, a fill-only login, any
login of an item without a password (even one that fails before its stop), and a
`policy-changed`, `account-switched` or cause-less `cancelled` end send nothing
and leave the revision for its next login. `pateat.login-outcomes.v1` in
`storage.local` records each reported revision per service and device (at most
500, oldest dropped) before the request, so a device reports each revision once.
Every ended login and every successful recipe sync sends what is still pending,
at most five at a time; a repeat report (a new document of a tab whose login
state did not change) sends nothing unless it is its revision's first. A report
the service refuses (404, 400) is dropped. The first failure (unreachable,
rate-limited, a rejected device, or an unexpected answer such as a 5xx or an
HTML error page) stops the run and keeps the rest, and no run starts for a
minute after it (`OUTCOME_RETRY_MS`). An unexpected answer also moves that
report behind the others. A report still pending after 14 days, the local log's
retention, is dropped unsent. Each request logs a value-free `service.outcome`
line. Sending never waits on, throws into or changes the login.

### Login records on the service

Status: the owner's decision of 2026-10-18 (08:38 UTC,
[ADR 0055](adr/0055-login-records-sent-to-the-service.md)); implemented and
tested locally, not deployed. Every login on a service recipe revision that
ends, signed in or blocked (a watched one when its watch ends), is sent by the
worker (`apps/extension/src/service/login-records.ts`) as one record to
`POST /v1/recipes/:recipeId/logins`: the revision, the layout and chooser
branch, the `login.attempt` outcome, the cause as for the first login's result
code, the extension build, `totalMs`, `serviceMs`, `networkMs`, `personMs` and
`pageMs` from the [login's times](#request-and-login-timing), and the parts of
its own time (`LOGIN_RECORD_PARTS`) when the device kept them
([ADR 0055](adr/0055-login-records-sent-to-the-service.md#amendment-2026-11-03-where-pateats-own-time-went)),
and which sign-in method the login used
([ADR 0055](adr/0055-login-records-sent-to-the-service.md#amendment-2026-11-18-which-sign-in-method-a-login-used)):
`route` (`password`, `passkey` or `sso`), `used` (what it used before it
completed: `passkey` when it answered its page with the item's passkey,
`password` when it submitted the item's password, `sso` for an SSO method,
joined in the automatic order as `passkey.password`, or `none`), `held` (the
item's discoverable passkey for the page, an SSO method the chooser offered, and
its password, the same way) and `routeWhy` (`LOGIN_METHOD_WHYS`) when it did not
use a passkey or SSO method the item holds
(`apps/extension/src/login/runtime/methods.ts`, kept in memory and in session
storage from a login's start until it ends, its tab closes or its record is
released, so a login that a restarted worker ends, as when its watch runs out,
still sends them). No URL, origin, reason text, label, value, username or typing
time is sent; the service takes the site from the recipe revision it holds and
adds the time. The logins that send no first-login result code send no record
either (no recipe revision, fill-only, an item without a password stopping
before it, `policy-changed`, `account-switched`, a cause-less `cancelled`), nor
does a result that settled as unknown without a watch, which has no times. A
login that went on after its passkey button sends a record however it ended, but
no first-login result code for an end `challenge` at its stop
([ADR 0060](adr/0060-recipe-layouts.md#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account)).
A record is sent once after the login ended, a repeat report sends none, and a
failed send is not retried or stored; each send logs a value-free
`service.login` line, and a record the contract refuses, such as one with a
build it does not accept, is not sent and logs `failed:invalid-record` instead.
Logs never go from the service to a device.

### Sign-in reports

Status: [ADR 0095](adr/0095-close-notices-of-own-sign-ins.md), accepted by the
owner on 2026-12-28; implemented and tested locally. As Pateat signs in to a
site, the worker (`apps/extension/src/service/sign-in-reports.ts`) sends
`POST /v1/sign-ins` with the origin and the login's random ID, so the service
can close the site's mail about that sign-in. It is sent just before a step that
may send a credential (`noteCredentialSent`) or a sign-in link opens, as the
person submits what a login only filled (`notePersonSubmitted`), as the tab
returns from an identity provider, when a login reached signed in
(`noteSignedIn`) and when Pateat answers a passkey request, which gets an ID of
its own only in a tab with no login, running or ended. A frame's login sends
its own origin and the page's, and one that ended on another origin sends that
too. The profile setting `serviceReports` turns it off. Sending never waits on,
throws into or changes a login, is not retried, and logs a `service.sign-in`
line.

### Problem lines on the service

Status: the owner's decisions of 2026-10-23 (12:28 and 13:00 UTC,
[ADR 0066](adr/0066-problem-lines-sent-to-the-service.md)); implemented and
deployed (production `problem_log` holds lines from the owner's devices, read
2026-11-06). The worker (`apps/extension/src/service/problems.ts`) sends the
local log's `warn` and `error` entries, and the `info` entries that say why
Pateat did nothing (`PROBLEM_INFO_LINES`: every `login.refused`, a `refused`
`login.entry`, a `login.handler` that was `not-shown`, `shown-again`,
`missing-fact`, `code-used`, `no-room`, `no-code-wait`, or, for a `detail`
handler that filled nothing, `detail-unlinked`, `detail-reprompt`,
`detail-manual`, `detail-unreadable`, `detail-unavailable` or `detail-unfit`, or
whose popup **Fill** left the button to the person, `detail-not-pressed`, a
`login.code-wait` that was `unavailable`, `failed`, `ended`,
`recipient-differs`, `typed`, `not-learned`, `not-offered` or
`sender-not-saved`, and a `recipe.generate` that was `skipped`, `abstained` or
`unavailable`), except passkey reports, card judgement lines, `login.windows`,
`login.opened-tab`, `login.detail-offer`, `login.timed-out`,
`settings.popup-accounts`, `login.birth-date` and `login.identity-page`
(`LOCAL_ONLY_EVENTS`), the lines of a fill-only login of a tab that asks, which
carry `fillOnly` (`login.start`, `login.attempt`, `login.exception`), and the
`login.attempt` lines of the IdP's own login inside an SSO flow, which carry
`ssoChild`
([ADR 0026, amended 2026-11-18](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit)),
and the `login.refused` lines of a registration page's fill, which carry
`registrationFill` (all three in `LOCAL_ONLY_FLAGS`),
to `POST /v1/device/problems`, oldest first and each once, 5 seconds after such
an entry is stored, at worker start and after a successful recipe sync: at most
50 lines and 32 KiB a request and 4 requests a run, each request with one
build's lines and the log's random ID. Each line is the event, level, device
time and the fields `problemLine` lets leave: those a log download carries with
sites shown that the contract's `PROBLEM_EVENT_FIELDS` lists for the event (the
log's allowlist less the item and connection pseudonyms, `fillOnly` and
`LOCAL_ONLY_FIELDS`; a test holds the two equal), with a page URL as its path
alone, token-like and email-like segments as `[id]`; no other page's path, such
as `previousUrl`, leaves. A path leaves only on `pathAllowed`'s allowlist of
event and state, outcome or reason known to come before a login's submit (a
login's start, a login blocked at a step it neither filled nor clicked and an
exception, both only while `unsubmitted`: nothing submitted yet, in the document
the login began in; an entry press refused before the press, a recipe's first
step missing on a new login's page, a page sent for generation and not read as
signed in, a recipe revoked at a new login's first page; ADR 0066 lists them);
every other line, and anything added to the log later, sends none. A line
identical to the last one sent less than an hour before it is left out. A cursor
in the diagnostics database's `meta` store, per service and device, holds the
last key sent or passed over, the failures in a row, when the next run may send
and the last line sent; pairing starts it after the newest entry. A failed
request, a 404 or 405 included, keeps the lines and holds off runs from 1
minute, doubling to an hour, or as long as a 429's `Retry-After` asks (at most
an hour), across worker restarts; another refused batch is skipped. Each request
logs `service.problems` at `debug` or `info`, never `warn`. The service checks
each line on its own, each field against the event's kinds, leaves out a line
that does not pass and keeps the others, so a newer extension loses only the
lines an older service does not know; it keeps one `problem_log` row per line,
keyed by device, log ID and `seq`, for a year (at most 2,000 new lines per owner
in 24 hours), lists the newest on `/manage/problems` and deletes them with the
request log.

### Recipe use on the service

Status: an agent's choice for
[ADR 0058](adr/0058-automatic-recipe-removal.md#b-a-recipe-not-used-for-90-days),
not confirmed by the owner; implemented and tested locally, not deployed. When a
login starts on a service recipe revision (its `login.start` report), the worker
(`apps/extension/src/service/recipe-use.ts`) sends
`POST /v1/recipes/:recipeId/use` with the revision and the layout the login runs
only, so the service does not revoke the recipe as unused, whatever the login
does after. This covers the logins that send no login record: fill-only logins,
those of an item without a password, and `policy-changed`, `account-switched` or
cause-less `cancelled` ends. A revision sent to the same service within the last
hour (`RECIPE_USE_REPEAT_MS`) is not sent again unless that send failed; the
worker keeps this in memory only, for at most 100 revisions. A failed send is
not retried or stored, sending never waits on, throws into or changes the login,
and each send logs a value-free `service.use` line.

## Declarative recipes and AI

Recipes come from the AI's judgement of a page, never from recording what the
person clicked or typed (owner, 2026-10-12): which page is a login page, and
what it offers, is judged by the AI first
([ADR 0028](adr/0028-account-chooser-login-pages.md)).

Share Valibot contracts for observations, recipes, inference results, and sync.
A recipe contains schema/version, allowed origin/path applicability, structural
fingerprint, semantic slots, stable element candidates, bounded steps, an
optional completion and a failure condition, and provenance. The vocabulary is
packaged code such as fill, click, wait-for-state, and assert-state. There is no
eval, remote JavaScript, arbitrary fetch, or model-selected secret destination.

A generated page plan fills its fields and clicks the one button that advances
or submits. When the form shows no such button, as x.com's sign-in before a
username is typed, the plan's action is its last field, and the click step
carries `press: "enter"` with that field as its target: the executor then
submits the field's form as Enter does, once the page has loaded (at most 5
seconds), through the form's default button or `requestSubmit()`, never through
a default button that showed when the fill began, is disabled or sits outside
the form ([ADR 0064](adr/0064-enter-in-a-form-without-a-button.md)). One that
was transparent when the fill began, as SmartEX's under a drawing of it, or that
showed only while the page loaded, is pressed while it does not show. Beside
fields outside every form with no button near them, the action may be a click
layer: an empty element with a negative `tabindex` that sets the pointer cursor
itself, named by the text laid over it in sibling layers, such as UNSW
Endeavour's "log on" (`<div id="274:areaElement" tabindex="-1">` under a sibling
`<div>` with the text). Its click step carries that text as `shows`, and the
executor presses the layer only while it still shows that text
([ADR 0090](adr/0090-click-layers-named-by-overlaid-text.md)).
A judged page's description also holds, in a code input's form, an enabled
submit button that is transparent under its drawing, marked `transparent`, which
only a code's `submit` may name (`transparentSubmits`,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-send-button-beside-the-codes-input)).
It leaves out a field that a panel asking for a one-time code is drawn over, and
describes the first three buttons after a code's field before the header's
controls
([ADR 0029 amendment of 2026-12-31](adr/0029-local-sign-in-state.md#amendment-a-code-panel-over-the-sign-in-form-2026-12-31)).
A form exposes each named control as a property that hides the form's own member
of that name, inherited ones such as `contains`, `isConnected` or `getAttribute`
too, and a document does the same with its named images, forms, embeds, objects
and frames. So code that reads a form, or a node a walk of the page may meet,
goes through the platform's prototypes: this step's constraint validation,
`novalidate` attribute, fallback submission and checks that the form is still
connected and holds its button, and elsewhere the shadow-tree queries and walks
(the document's members included), the check that an element shows, the
rendered-text reader, the reading behind an open modal and every read of a
form's attributes, document, fields or connection. A control or element named
after any of them changes nothing there; other reads of the document outside
those helpers still use its members directly.

A stored recipe is either a login recipe, with `pageKind`, `slots`, `steps`,
`maxSubmissions` and the optional route members, or an entry recipe
([ADR 0031](adr/0031-sign-in-entry-pages.md#recipe-contract)) whose only member
besides its identity, revision and origin is `entry`: the start path of a page
without a login form and the control there that opens the site's login page,
such as `{"path":"/en/","target":{"by":"text","value":"Login"}}` on pixiv's top
page. `entry` is never beside a login route member, and the target is an `id`,
`name`, `test-id` or `text` locator, never `autocomplete`; only an `<a href>`
link or a button that submits no form is to be pressed, which a `text` target
names by its text as an account switch's does. The service validates, stores,
syncs and revokes both kinds, and the owner web UI lists both. Recipe generation
writes one only for an entry request
([API README](../services/api/README.md#recipe-generation)), a page sent without
slots, whose answer names the link or button to press. A request with slots, a
continuation or a judgement whose stored recipe is an entry recipe answers
`recipe-conflict` without a model call. An entry's ID is made of `entry`, its
origin and its path, a form's of the origin and the path alone, so a path keeps
an entry beside a login or chooser recipe
([ADR 0031, amended 2026-12-25](adr/0031-sign-in-entry-pages.md#amendment-2026-12-25-a-control-that-opens-the-form-in-place)).

The extension sends such a page and presses its entry as
[ADR 0031](adr/0031-sign-in-entry-pages.md#decision) describes. The worker
offers a top-level page for generation as ADR 0016 does, with `entry` when a
query value of its URL, parsed against the page's URL, names an `https:` path of
the page's registrable domain other than its own path, `/` only as an absolute
URL (`login/entry.ts`). Once its DOM has been quiet for a second, or 5 seconds
after it starts waiting (ADR 0057), a document that shows no sign-in input and
no ready first step announces `entry` (a list of accounts it also announces goes
first); the worker then checks the tab holds no attempt record for an origin of
the site (nor, where the URL names only `/`, of an item that matches the page),
the site is not paused, the page is not the tab's next page after a submitted
sign-in form and a vault item matches, and sends the page's shown, enabled
buttons and links with rendered text outside forms with fields, header and
navigation first, up to 48, without slots and with the matching items' usernames
hidden as `[account]` (a page refused as `username-unread` or `username-shown`
is not sent,
[ADR 0031](adr/0031-sign-in-entry-pages.md#amendment-2026-10-23-the-matching-items-usernames-are-hidden)).
The content script lists the hosts the page's URL and links name, and the worker
answers which are on the site, so a link to another site, `http:` (unless the
page is `http:` too, ADR 0050), to the page itself or only another fragment of
it, opening another window (by its own `target` or the document's
`<base target>`), downloading, or with a query key or value that leads to
another site is never described, nor is a button that submits or resets a form
or stands inside a link. The URL parser reads each query key and value on its
own and resolved against the link, and either reading off the site refuses the
link; a page's return path counts only when every reading of its value stays on
the site and leads to another path than the page's own. The site's top page
(`/`) counts only as an absolute URL (`returnTarget`). An entry recipe's path
counts as a recipe start in `offersGeneration` only, and no longer once its
entry opened the form in this document or the page showed a sign-in or a list by
itself (`entryPast`).

A path where a login recipe's first step is stored needs no such value in its
URL. A page there that shows no field to type in and no list of accounts, only
controls, as JetBrains Account's sign-in page with "Continue with email", is
reported with `shown.opens` once its DOM was quiet for a second
(`login/content-opens.ts`), and `runtime/entry-open.ts` presses the path's
stored entry, or sends the page for one when no sign-in showed for the step wait
either, while the page keeps watching for its first step. Neither happens on the
page after a submitted sign-in form, while another tab signs in to the site or
signed in to the origin within the hour, while the tab asks the person for an
account, on a site only filled, where a learned signed-in marker shows, or
beside a passkey sign-in a matching item has a passkey for.

When a cached entry recipe starts on a top document's path, the worker presses
it once every check passes, cheapest first: the revision is not blocked and
still cached, the tab's URL still names a page to return to, the tab holds no
attempt record for the site, nor one of a matching item where that page is only
the site's top, no other tab's login holds it, the tab pressed no entry in the
last 10 minutes, the site is not paused, the link's destination is not excluded
and a vault item matches. The content script then names the target's one
element, which must be a shown `<a href>` link or an enabled button that submits
no form, with a box of some size and rendered text, no `target` (its own or the
`<base target>`) other than `_self` and no `download`; the worker checks a
link's `href` as above (a button has none) and the checks again, stores the
press in `chrome.storage.session` (`pateat.login-entry-presses.v1`) and has the
document click it only if the URL, the element and a link's `href` are
unchanged. A press the document never answered is not taken as one: it counts
against the tab's limit, but its next page is not checked. The press is no ADR
0022 attempt and holds nothing. The tab's next top-level document, or the
pressed document at another URL, is checked before anything else runs on it:
another site is `left-site`, unless one of the vault items that matched the
pressed page matches it too (a vault that cannot tell settles the press without
a block); within `ENTRY_SIGN_IN_WAIT_MS` (20 seconds) it must show a sign-in
input, an input that asks for an account identifier alone (ADR 0016), a list of
accounts beside a control for another one
([ADR 0031, 2026-12-25](adr/0031-sign-in-entry-pages.md#amendment-2026-12-25-a-slow-sign-in-page-or-a-list-of-accounts-after-the-press))
or a ready first step (else `no-sign-in`) and no sign-up form, a shown
`new-password` input beside another password input or two password inputs in one
form (else `sign-up`). No next page within 10 seconds is `no-sign-in`, or
`left-site` when the tab's URL is on such a site; a tab on another URL of the
site gets the step wait once more. A page later than 30 seconds after the press
settles the press as `no-sign-in` but is not refused itself. A page that is only
a robot check in place of the site's page
([ADR 0029 amendment of 2026-12-30](adr/0029-local-sign-in-state.md#amendment-a-robot-check-in-place-of-the-page-2026-12-30))
settles the press without blocking the entry, and a page
whose check got no answer leaves the press to that timer, armed again. A failed
check blocks the revision for the owner, logs `login.entry` as a warning and
refuses that page, which is neither generated nor logged in to
([ADR 0031, amended 2026-11-16](adr/0031-sign-in-entry-pages.md#amendment-2026-11-16-the-block-is-the-owners)).
The pressed document is asked too, right after the press, whether a sign-in
opened in place: a sign-in input, an identifier input that did not show before
the press or a ready first step passes, and its first step waits for that
answer; a form no recipe knows is then offered for generation, also one that
opened with another URL of the same document
([ADR 0031, 2026-12-26](adr/0031-sign-in-entry-pages.md#amendment-2026-12-26-a-form-at-a-url-of-its-own-in-the-pressed-page)).

A page that only says its session timed out and shows one control that leads
back into the site, as Mobile Suica's, names no page to return to either
([ADR 0031, 2026-12-28](adr/0031-sign-in-entry-pages.md#amendment-2026-12-28-a-page-that-says-its-session-timed-out)).
`runtime/timed-out.ts` asks each path of the tab's top document once
(`login.timed-out.look`), when it offered no sign-in and no login runs in the
tab or holds the site and its URL names no page to return to. The content script
reads the page by its words (`page/timeout-notice.ts`), and
`login.timed-out.press` presses the control when a vault item matches and the
site is neither paused nor only filled, at most once per tab in 12 hours
(`pateat.login-timed-out-presses.v1` in `chrome.storage.session`). It uses no
recipe, and the page after it is admitted as on any visit.

The device keeps the block of an entry in `chrome.storage.local`
(`pateat.login-entry-blocks.v1`, `apps/extension/src/service/entry-blocks.ts`,
at most 100, the oldest going first), under the pairing it was made in, and a
paired device sends it at once and after each recipe sync until the service took
it (`POST /v1/recipes/:recipeId/entry-block`, whatever the profile's
`serviceReports`). The service keeps the first reason of the head revision and
moves the head, so every device's next recipe sync brings it as the change's
`entryBlock`, which the synced cache keeps beside that revision (`entryBlocks`).
A revision is blocked when this device's own block under the current pairing or
the synced cache names it. A newer revision or a revocation ends the block on
the service and in the cache, so revoking the recipe in the owner web UI, which
shows the block, gets its page generated again. Without a pairing (ADR 0040) the
block is kept for the device's own recipe; an upload of that recipe on pairing
moves it to the revision the service gave the recipe and sends it, and a
disconnect keeps the synced blocks with the synced recipes. When the device's
blocks or its pairing cannot be read, the block holds in the worker only.

A third kind is a chooser recipe
([ADR 0028](adr/0028-account-chooser-login-pages.md#recipe-shape)), whose only
member besides its identity, revision and origin is `chooser`: the path where a
list of accounts shows and its [layouts](#recipe-layouts), each with the
optional `other` and `continue` buttons and the optional `afterAccount` and
`afterOther` branches, each a login recipe under the chooser's own ID, revision
and origin. A layout may also hold `passkey`, the passkey button shown beside
the list as a passkey-only route on the list's path, which an item with a
discoverable passkey takes instead of the list
([ADR 0079](adr/0079-passkey-button-beside-an-account-list.md); the service
stores it from the answer's `passkeyButton`, and the extension runs it as the
chooser click `passkey`, branch `<key>:passkey`). A chooser layout holds a
branch only while `chooserRoute`, which puts the click on the list in front of
it, makes a login recipe of it for every click that leads there. With that
click, the branch has at most 31 steps, at most 7 of them clicks or fills that
advance or submit, and room for `username` among its slots. Nothing on a button
the login clicks on the list proves or hands off the sign-in (a signed-in
marker, account switch, `password` handler button or `totp` code field), and the
branch is not `passkeyOnly`, which the route drops. A generated page that would
break this answers `recipe-invalid`, and a judged marker or handler that would
is not learned. The entry to click is never stored. Like an entry recipe, it is
validated, stored, synced, listed and revoked, and the extension never starts it
yet. The service writes one when the model answers that a page with `accounts`
is an account list, naming the list's `other` and `continue` controls by
reference; the controls must be buttons or links of the page whose text holds no
`[email]`, `[masked]`, `[number]`, `@` or run of four digits. The page's
description also says how many of its listed accounts are entries the extension
clicks itself (`accountEntries`); when none is, an answer naming neither control
is refused (`no-list-control`), since nothing could lead on from the list. A
request with `branch` (`<layout>:account` or `<layout>:other`) and the chooser
as `base` generates that branch's next page: its first page when the branch is
absent, with no alternatives and no passkey route as for any later page, or an
append after the branch's final `advance`. The page judgement takes the same
`branch` and learns a signed-in marker or handler into that branch, with the
list's path among the login paths, and a list shown again is never judged. Each
answer is the whole chooser at its next revision; a branch's page that loses its
write to the other branch is written once more onto the newer chooser.
Generation attempts and judged pages are keyed by branch too. A form page, or a
route recipe's next page, whose stored recipe is a chooser still answers
`recipe-conflict`. The extension sends a page that lists accounts once its DOM
has been quiet for a second, or 5 seconds after it starts waiting (ADR 0057),
unless it follows a submitted sign-in form, with a username that is not an email
and the other texts beside its buttons shown as `[account]` and with
`slots: []`, which the service requires of a list
([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-10-23-sent-without-slots)),
and caches the chooser it gets. Where a recipe's form is expected instead, a
list by email, or a name beside a control for another account, is sent as that
start page's repair
([ADR 0028](adr/0028-account-chooser-login-pages.md#amendment-2026-12-24-a-remembered-accounts-card-in-place-of-a-stored-form)).
A login on the list clicks the account's entry,
the `continue` button or `other`, as the content script finds them for the
account's username, then runs that branch and sends its pages with the branch;
with nothing to click it ends `account-not-listed`
([ADR 0028](adr/0028-account-chooser-login-pages.md#execution)). When the list's
path shows the stored `other` branch's first step instead of the list, as after
the person pressed the button for another account, the login runs that branch
without a click (`other-shown`). It does so for the page after an account's
entry too, when that page asks for the password alone (`account-shown`). Before
the chooser has the `other` branch, such a form with a field for the account is
sent as the branch's first page, as after the login's own click, and starts that
way once stored.

### Recipe layouts

Status: accepted by the owner on 2026-10-23 at 11:41 UTC
([ADR 0060](adr/0060-recipe-layouts.md)). Implemented and tested locally on a
branch, not deployed and not tried on real sites. Repair adds a layout when none
shows, or when those that show type a password and no identifier on a form that
asks for one too
([ADR 0041](adr/0041-repair-stale-recipes.md),
[ADR 0049](adr/0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).

A stored login recipe holds one to three layouts under `layouts`, each the
steps, routes, handlers and markers of one version of its sign-in pages, with a
fixed `key` (its creation time in milliseconds), `createdAt` and, unless the
page was `mixed`, the `language` it was generated from. A chooser holds its
layouts under `chooser.layouts`. Every layout shares the recipe's ID, origin,
start path, start page kind (`pageKind`) and the owner's bindings; the slots of
all layouts together are at most 20, and a document is at most 120 KiB as JSON
(`MAX_RECIPE_DOCUMENT_BYTES`), so a device can write back any document it synced
within the 128 KiB body limit. Requests and the service's records name a layout
in `branch`: `<key>`, or `<key>:account`, `<key>:other` and `<key>:passkey` for
a chooser's branches. A document may also list up to seven other start paths in
`starts`: paths where the service saw a page show one of its sign-in layouts'
first page unchanged, added instead of generating a recipe there, unless the
page's title or headings say that it resets a password; the service
reads a page on one of them as one of the start path
([ADR 0060](adr/0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)).
The device's recipe cache lists one start for each of these paths and answers a
lookup there with the projection moved onto that path: every step, handler,
passkey button and chooser path that is the start path takes the page's path,
and markers stay as they are. A path on which two recipes start, counting
`starts`, starts neither. A login that begins on such a path records it in the
attempt's `start`, so a resumed login, a layout switch and a revision the
service sends (always on the start path) run on the same path.

The device's recipe cache (version 2) keeps the documents and hands the login
runtime a projection: one layout as a recipe of the earlier shape with `layout`
set. The projection carries that layout's markers only; the checks for an
existing sign-in read every layout's. A new login on a start page keeps the
layouts that fit the page best: one of whose first steps shows whole, then with
the fewest of their start-path elements missing, then the most shown, all read
in one observation. Among those it takes the first whose plan passes for the
account, preferring one in the page's language and then the newest, and records
its key in the attempt; a resumed login loads the same layout, and stops with
`recipe-not-found` when that layout was removed. The page's language is read
from the page's description, as the layout's was when it was generated, and only
when the best layouts differ in it. A login that starts at a later step chooses
among the layouts of that recipe by how many of their later steps show, then
language and age, and a chooser login on the list by its buttons, then language
and age.

Generation writes a new recipe with one layout. A continuation, a judged handler
or marker, a page sample and a first-login result name their layout, and the
service writes into that layout only. The service keeps each layout's last use
in `recipe_layout_uses` ([ADR 0058](adr/0058-automatic-recipe-removal.md) B): a
started or ended login on it, or a write into it. A layout unused for 90 days,
counted from its creation when it has no use, is removed while the recipe itself
was used in those 90 days (its head's `lastUsedAt`) and keeps another layout; a
use of that layout reported meanwhile keeps it. A continuation that loses its
write to a write of another layout is written again onto the newer revision.
Migration 0029 discarded every earlier recipe; each site generates again on its
next visit.

The service records which call made each unit of a recipe in the service-only
table `recipe_unit_sources`
([generation provenance](adr/0060-recipe-layouts.md#generation-provenance)),
never in the synced document: each page of a layout (`page:<n>` by its first
step), each handler and marker the judge adds (by index), a chooser's list and
branch units (`account/…`, `other/…`, `passkey/…`) and an entry recipe, with the
unit's content digest, the recipe revision, the model, effort, speed, prompt
version, write time, build, writing device and request log row. A device's own
document marks only the units it changed or added `device`. The rows go with
their layout and the recipe's revocation; the request log's Delete all clears
their device and log row. `/manage` shows the model and time of each layout's
first page.

The shared `canonicalJson` helper in `packages/contracts` serializes each unit's
content before hashing: object keys in code-unit order (including integer-like
keys), omitted `undefined` object members and preserved array order. Undefined
array elements and holes serialize as `null`; parsed recipes never contain
either. Inputs are plain JSON-shaped data without cycles or custom `toJSON`
methods. Login recipe equality uses the same helper.

Custom-field evidence uses it too. Its admitted material has only the named keys
`fields`, `key`, `organizationId` or `data`; each field retains only `name`,
`value`, `type` and `linkedId` through the Bitwarden cipher admission schema.
Sealed `data` stays an opaque string. No integer-like object key reaches that
hash, so code-unit order produces the previous serialization despite
JavaScript's integer-key enumeration rule. One shared order suffices for both
hashes.

A generated recipe has no signed-in marker until the page after its first
sign-in is judged ([ADR 0018](adr/0018-recipe-generation-route.md)). Until then
the executor reports `authenticated` with it only when the sign-in state of
[ADR 0029](adr/0029-local-sign-in-state.md) shows confirmed evidence of a
sign-in on the `password` route (the username in the header or navigation, or
the return target the sign-in page's URL named), or when the tab moves on to the
site of a passkey Pateat has just answered, or, right after a password
submission, to another origin of the site (or, right after a TOTP code or a
passkey answered after the password, of any site) whose page shows the username
or a marker learned there, or that the judge answers `signed-in` for, or
`optional` once the password or a TOTP code was submitted or a passkey answered,
and without a stop (ADR 0022,
[ADR 0065](adr/0065-optional-pages-after-a-sign-in.md)). A login that stops
before its item's missing password never counts the username
([ADR 0036](adr/0036-passkey-after-the-identifier.md)). Otherwise a submission
moves to a later step or stays unknown (`unknown-submit`), also where the site
showed a failure (`failureShown`, ADR 0029), so no account choice is saved. An
unknown attempt stays in `reconciling` until its tab closes or, for a top-level
attempt, until the tab shows a page of another origin that Pateat may run on
(`left-origin`, ADR 0022): meanwhile it holds the origin. Right after the
password, a page on another origin of the site that asks for the authenticator
app's code holds the attempt instead, and gets the code of the login's own item
once ([below](#a-code-on-another-origin-of-the-site)). A `password` attempt
ends sooner, after its 10-minute watch or when its first step shows again in a
new page
([ADR 0027](adr/0027-per-account-login-routes.md#watching-after-a-challenge)),
or, for an attempt in a frame, in a new document of that frame
([ADR 0086](adr/0086-logins-in-frames-like-top-pages.md)).
The extension sends a page no check explains to be judged, which settles such
attempts
([Background execution](#background-execution)).
A page reloaded while the first step's username was typed gets it typed again,
once
([ADR 0022 amendment of 2026-12-25](adr/0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-a-page-reloaded-during-its-first-fill)).

A login in progress keeps off the writes that would stop it. A passkey chosen in
the chooser as a site default is not saved, nor is an account choice from
another tab's login (an account found by URI match, or one picked in the popup
with "Make default" on) while this worker runs a login, or while another
unfinished stored record (a login between pages, as after a worker restart, of
any site) last changed less than two minutes ago, the settings sync's cap below.
An older unfinished record is likely left over: the choice is saved, even though
the write can stop that login `policy-changed` if it resumes (owner, 2026-10-24
21:58 UTC). A choice not saved is made again by the next login. Writes of
personal-details links wait the same way
([ADR 0061](adr/0061-personal-details-during-a-login.md#refused-values), owner
2026-10-25 08:41 UTC). The vault replacement waits
([ADR 0025](adr/0025-automatic-vault-sync.md)), and so does the settings sync's
local write, for at most two minutes, counted from the first deferred write
until a sync runs with no login in progress. Past those two minutes, the
replacement also keeps new page announcements, passkey requests and site counts
out for up to five seconds while those holding the vault leave; one that holds
it longer still defers it, and the next such wait comes a minute later
([ADR 0025 amendment of 2026-12-11](adr/0025-automatic-vault-sync.md#amendment-2026-12-11-past-the-limit-a-replacement-keeps-new-pages-out)).
An attempt counts until it ends or its result settles as unknown, also between
pages and after a worker restart (one that waits for the site ends 150 seconds
after that wait began at the latest, ADR 0022), and a settled one counts again
only while the extension checks or judges one of its pages. A settled attempt
can stay until its tab closes (a top-level `password` one for at most its
10-minute watch), so counting it would use up the two minutes for every later
login. A policy write while an attempt is settled stops it as `POLICY_CHANGED`,
so its later pages are no longer judged
([ADR 0027](adr/0027-per-account-login-routes.md)). A watched login counts the
same way.

A recipe's `movedCodes` lists up to four code pages on other origins of its
site, each with its origin, path, code input and button
([above](#a-code-on-another-origin-of-the-site)). New pages are appended; a page
that changed keeps its place with its new input and button.

A recipe's `completion` is a list of up to four signed-in markers without a path
([ADR 0029](adr/0029-local-sign-in-state.md)), in the order the judge found
them: the first from the page after the first sign-in, each later one from
another page the judge answered `signed-in` for while no learned marker showed
there. A marker is never an element the recipe's steps, passkey route or
handlers use, nor its account switch or rejection, on any path. Each may also
list up to four `absent` elements. The executor reports `authenticated` when one
marker is unique and visible on any path and every `absent` element of that
marker is missing. A marker may be a link named by its text, such as an account
page link without an `id`, matched as an account switch's is. A marker learned
on a page that signs in on its own path lists that path's sign-in fields,
because the executor checks the markers after every step and counts hidden
elements: a login page that keeps a hidden "Sign out" link never counts as
signed in. A site that keeps those sign-in inputs hidden in its pages after
signing in reports `authenticated` with such a marker only in a new document
after the login's own step, where an `absent` element counts only when shown
([ADR 0029 amendment of 2026-11-21](adr/0029-local-sign-in-state.md#amendment-a-sign-in-form-kept-hidden-after-the-submit-2026-11-21)).
A recipe's markers and their absent elements, its rejection and any one step's
elements together stay within one 24-element observation, so a marker that would
exceed it is not learned.

A login that such a marker completed after an effect step sends nothing to the
judge, but its page may go to the service as a sample for evaluation
([ADR 0029](adr/0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18),
owner 2026-10-18 08:05 UTC; local tests only). After the login ended, in the
background, the worker describes the page it ended on as for the judge
(`describeForJudge`, usernames hidden) and sends it to
`POST /v1/recipes/:recipeId/page-sample` when this device has sent none for the
service, device, recipe and chooser branch in the last 30 days
(`PAGE_SAMPLE_INTERVAL_MS`). The time is recorded first in
`pateat.page-samples.v1` (at most 200 entries), so a failed or lost request is
not repeated. Never sampled (agent's choice, not confirmed by the owner): a
login that sent a page to the judge or for continuation, was watched or settled
as unknown, completed through the sign-in state or on another origin, ran in a
frame, filled only or stops at a missing password; a page with a disabled field
left out, one that changed or a site paused since (checked again just before the
request); and nothing without a paired service. The service refuses a page that
still shows one of the password route's fill fields, as the judge does. A
failure only loses the sample, logged as `recipe.sample`.

The extractor names an element by the first of its attributes that names it
alone, in the order `data-testid`, `data-test`, `id`, `name`: test attributes
come first since the
[ADR 0071 amendment](adr/0071-data-test-locators.md#amendment-2026-10-24-test-attributes-first),
as an `id` may be a render counter. A field (an `<input>` other than a button, a
`<select>` or a `<textarea>`) is named by its `id`, `name`, `data-testid`, then
`data-test` instead, since a site may give every field the same test attribute,
as JetBrains Account's `data-test="input__inner"`
([ADR 0071 amendment of 2026-11-08](adr/0071-data-test-locators.md#amendment-2026-11-08-a-fields-id-and-name-first)).
An `id` shaped like a render counter (lower-case words joined by `-` or `_`,
ending in up to four digits, such as `uid_7` or `web-ui3`) gives way to a unique
`name`, a field's test attributes, and then a login `autocomplete` token, and is
used when none names the element (ADR 0071 amendment of 2026-11-02). The other
locators below come after them.

A step names its element with an allowlisted locator, never CSS: an `id` or
`name` (any ASCII except whitespace and control characters, as in
`ctl00$Main$txtUserId` or `user[login]`), a `data-testid` or, after it, a
`data-test` (`[A-Za-z0-9_.:-]`; `data-test` since
[ADR 0071](adr/0071-data-test-locators.md)), an `<input>`'s `autocomplete`
token, a fillable input's visible name
([ADR 0037](adr/0037-fields-by-visible-name.md), below), its `name` within the
sign-in form ([ADR 0072](adr/0072-field-name-in-the-sign-in-form.md), below) or
its place in that form (`password-form-field`, ADR 0037's amendment, below), a
`password` handler's or a route click's button's accessible name (ADR 0048's
amendments, below), a route click's button's text within the sign-in form (ADR
0072's amendment, below), or, for a click or a state check only, a button's
text: `{ "by": "text", "value": "ログイン" }` names the `<button>` whose
rendered text (or, without any, its images' `alt`), the
`<input type="submit|button">` whose value, or the `<input type="image">` whose
`alt` equals the value after whitespace is collapsed (owner decision,
2026-10-11). Hidden buttons and hidden text inside a button do not count, and
text over 120 characters gives no locator. The `autocomplete` locator,
`{ "by": "autocomplete", "value": "username" }`, names the one `<input>` whose
`autocomplete` attribute holds that token, ignoring case and other tokens; the
token is `username`, `email`, `current-password`, `one-time-code` or `webauthn`,
never `new-password`. The owner added it on 2026-10-12 for pixiv's login page,
whose inputs carry only `autocomplete="username webauthn"` and
`autocomplete="current-password webauthn"`. `webauthn` was added the same day
for LinkedIn's remembered-account page, whose shown password field differs from
a hidden copy (`current-password`) only by that token, once its React IDs no
longer counted. The extractor gives it only to a field that no `id`, `name` or
`data-testid` names alone. Such a token is generic: when another form on the
page, such as a newsletter sign-up, also carries `email`, a step that names
`{ "by": "autocomplete", "value": "email" }` matches twice and waits, or, if the
login form has not rendered yet, fills the other input (never with a secret,
which goes only into an input the fill check accepts for it, such as a password
or `current-password` input for the password); and a signed-in page that shows
such an input cannot become the completion. A script button is a control only
scripts make clickable: a script link, another element with `role="button"`, or
an element without a role that the page puts in the tab order (`tabindex` of 0
or more), sets a pointer cursor itself and holds no control, link, role or other
tab stop, such as Logi ID's passkey sign-in `<div class="button" tabindex="0">`
(2026-11-07, [#1375](https://github.com/risu729/pateat/issues/1375)), but never
a form control or anything inside an `<a href>`. Such a tab stop is no `<label>`
or `<summary>`, and a role inside it that only shows content (`img`,
`presentation`, `none`, `generic`, `graphics-symbol`), as an icon's, does not
count. It is located as a `role="button"` one is. A script link is an `<a>`
without `href` that has an `onclick` attribute or `role="button"`, such as
`<a id="login" onclick="document.loginForm.submit()">`, or sets a pointer cursor
itself (CSS `cursor: pointer` that its parent does not have), such as IIJmio's
`<a class="pink_btn">ログイン</a>`, whose script listener leaves no attribute
(owner-approved 2026-10-23); the cursor is read as computed when the page is
read, so one set only on hover or once the fields are filled does not count, or
an `<a href>` that runs a script instead of following the link: a `javascript:`
URL (or a `data:` or `vbscript:` one, which Chrome never follows from a page),
such as `<a href="javascript:;" onclick="login()">ログイン</a>`, or an empty or
fragment-only `href` on a link with an `onclick` attribute or `role="button"`,
such as `<a id="login" href="#" onclick="document.loginForm.submit()">` (some
pages' scripts add `href="#"` after load). The owner chose on 2026-10-11 that
such `href` links are clicked as buttons, so pages whose login control is one,
such as MyJCB and SMBC Direct, can get a generated recipe. Chrome runs a
`javascript:` URL that a click follows under the content security policy of the
world that clicked, and the login content script's isolated world has the
extension's own policy. So a click Pateat makes that runs a `javascript:` URL
(`src/page/script-url-click.ts`; `data:` and `vbscript:` URLs take the same
path, though Chrome follows neither) is made in the page's main world: a click
on an `<a href>` or `<area href>` whose URL, as the browser parses it, is one,
or on an element inside such a link, a click on a submit button or image input
whose form submits to one (its `formaction`, else the form's `action`), or on a
`<label>` for such a control, and the `requestSubmit()` of a pressed Enter on a
form without a submit button whose `action` is one. `login-main.js` makes it; it
runs at document start in the MAIN world wherever the login script runs (every
HTTP(S) page and frame), with no permission or host access of its own. The
isolated script dispatches a fixed, non-bubbling event that carries nothing on
the element itself, or on the form for a submission; the main-world listener
clicks that element or submits that form once, only when it runs such a URL, and
cancels the event. When nothing cancels it, as when the script did not load, the
isolated script clicks or submits itself, as before; only one world clicks, so
an `onclick` handler runs once, and whether the page reacted is still judged by
the attempt's own checks, never by anything the main world reports. A page sees
the event and can click its own links anyway, so it gains no power over its own
login it lacked, though the event tells any HTTP(S) page or frame that Pateat is
installed (the passkey bridge does so in top-level documents). A link in a
closed shadow root is still clicked from the isolated world, since the
main-world listener sees only its host. The click on a list's link for another
account (ADR 0028) takes the same path, so such a `javascript:` link now runs
its URL. Every other click, including links with other URLs, buttons and submits
to other actions, is made in the isolated world as before; either world's click
is the same untrusted event to the page, and only the policy a `javascript:` URL
meets differs. Before this, a link whose action is its URL alone never
submitted: on 2026-10-13 a recruiting site's sign-in logged
`Refused to run the JavaScript URL` in the console after such a click,
reproduced in Chromium with a synthetic page, and on 2026-10-17 the owner's
Chrome on build `d29951d` (01:55 UTC) filled SMBC Trust Bank's sign-on page and
clicked its サインオン control,
`<a href="javascript:submitProc();doTransaction(...)">`, whose `submitProc()`
copies the shown fields into hidden ones and submits, and `chrome://extensions`
logged
`Running the JavaScript URL violates the following Content Security Policy directive 'script-src 'self' 'wasm-unsafe-eval' …'`
from `content-scripts/login.js`, so the page never submitted. On 2026-11-21
(10:55 UTC) the owner's Chrome logged the same refusal from
`content-scripts/login.js` on the Azure AD B2C sign-in page on
identity.britishcouncil.org, the sign-in for connect.britishcouncil.org. B2C's
standard sign-in form is `<form action="JavaScript:void(0);">` with a Sign in
submit button, whose click Pateat then made from the isolated world (inferred
from B2C's standard page; the page itself was not captured). A synthetic
extension in Chromium reproduced the refusal for a submit button's click and for
`requestSubmit()` on such a form, and for a click on an element inside a
`javascript:` link, while the page's own `submit` handler still ran; so such
clicks and submits are now made from the main world too. Clicking such links and
submitting such forms from the main world is an agent implementation choice
under the owner's 2026-10-11 decision that script links are clicked as buttons
and the owner's 2026-10-18 decision that a `javascript:` form destination is
allowed. A text locator names a script link by its rendered text, but only when
no native button carries that text, shown or hidden: native buttons are matched
first, so a login tab such as `<a href="#" onclick="...">Login</a>` never makes
the `<input type="submit" value="Login">` below it ambiguous, and a text locator
waits for a hidden native button rather than clicking a script link with its
text. A recipe that names a script link by text clicks a native button instead
if the page later adds one with the same text. Other script buttons, such as a
`<div role="button">`, are often widgets such as menus and toggles, so their
`id`, `name` or `data-testid` names them, and their rendered text only inside a
login `<form>`, beside a password or account form, or beside the fields of a
sign-in without a `<form>`
([ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-24-a-sign-in-button-without-a-form)),
on a judged page when it names the authenticator app's code
([ADR 0081](adr/0081-authenticator-method-button.md#amendment-a-role-button-that-chooses-the-authenticator-app)),
or when it names a passkey on a passkey-only start page
([ADR 0053](adr/0053-passkey-only-generation.md)) or beside an account list
([ADR 0079](adr/0079-passkey-button-beside-an-account-list.md)), since that name
already tells it from a menu or a toggle (2026-11-07), when no native button
(shown or hidden), script link or other such element carries that text: since
2026-10-13, when Instagram's Log in control was a `<div role="button">` with no
attribute to name it and the page was described without it, the executor matches
them by text after native buttons and script links, but only in lookups that
never name a link: a login's steps and handlers and a marker's `absent`
elements, where such a control showing again counts. Lookups that may name a
link (an entry, an account switch, a signed-in marker) compare links instead and
never match them, so a widget elsewhere on the page never stands in for a link,
and on a login page a link, in any form, loses its text locator when such an
element shares its text, since one observation's candidates need distinct
targets. The extractor leaves out a script button without a locator instead of
marking the page incomplete. It does the same for an icon button that never
submits (`type="button"`, or any type outside every form, with no text of its
own), such as the eye that shows the password on モッピー's and LinkedIn's
sign-in pages (2026-10-12), whose only name is an `aria-label`, or a cookie
banner's close button beside Bank of America's sign-in fields, which sit outside
any form (2026-10-23), but only when its form, or the fields outside every form,
has another located button, and, for a button of another type outside every
form, only when no field outside every form is within two ancestors of it and it
is within two ancestors of none of them (reaching the body counts as near),
where it may be their script-run submit: an icon-only button may be the form's
script-run submit. Since 2027-01-01 (agent change,
[#2364](https://github.com/risu729/pateat/issues/2364)) a button outside every
form is also left out when it is the eye in the password input's own box: a
`<button>` without a `type`, text, name or title, alone with that input in the
nearest area, within two ancestors, that holds a field. An arrow that submits
can look the same, so this needs another button after it, beside those fields
and not in the page's header or footer, that says just "Log in", 「ログイン」 or
the like (`signInHeading`), as on Saison Asset Management's sign-in page. A
`type="button"` button with text, such as `<input type="button" value="Login">`
submitting by script, still marks the page incomplete when it has no unique
locator, unless it is in a login form and a located native submit button of that
form (a `<button>` of type `submit`, or an `<input>` of type `submit` or
`image`) comes after the form's last password field (or, without one, its last
account field: an email input, or one whose `autocomplete` names `username`,
`email` or `webauthn`), with no other fillable field between them, and before
it: such a button never submits the form on its own, and the submit right after
the sign-in fields is the likelier way to submit them. A submit before those
fields, or after another field such as a search box in a form that wraps the
whole page, does not count, and outside a login form such a button still leaves
its form out. Kuroneko Members' sign-in form has its located ログイン submit
and, below it, a `<button type="button">新規登録（無料）</button>` whose text a
second sign-up button outside the form repeats, so nothing named it alone and
the page was incomplete (`unlocated-button`) and never generated in the owner's
Chrome (2026-11-12, [#1491](https://github.com/risu729/pateat/issues/1491));
since 2026-11-17 it is left out (agent change, local tests and a live extraction
of the page in cloud Chromium). Such a button that a locator names is still
described; it never gets the `password-form-text` locator (below), which would
offer it as the form's action. While an open modal dialog (a shown
`aria-modal="true"` dialog or a `<dialog>` opened with `showModal()`) is the
innermost one around a password field the description reads, slotted content of
a dialog component included, the description leaves out every control and field
outside such a modal or in another modal laid over it: the page behind it is
blocked until it closes, so its controls neither mark the description incomplete
nor stand in for the modal's (agent change, 2026-12-09,
[ADR 0016's amendment](adr/0016-recipe-generation-trigger.md#amendment-2026-12-09-the-page-behind-a-modal-that-asks-for-a-password),
[#1666](https://github.com/risu729/pateat/issues/1666)). A modal without a
password field, such as a newsletter's email prompt, changes nothing. Since
2026-12-27 a fixed layer drawn over the whole viewport counts as such a modal
when it is the innermost one around a shown password field outside every form,
though the page gives it no role or `aria-modal`, as KrisFlyer's "Log in" on its
home page, while no modal dialog is open; a control outside it that a click at
its centre reaches is kept (`signInDialogs`, agent change,
[ADR 0072's amendment](adr/0072-field-name-in-the-sign-in-form.md#amendment-a-sign-in-in-a-layer-over-the-whole-page-2026-12-27)).
The executor compares strings and acts only when exactly one element matches;
more than one is a structural mismatch. It clicks buttons, image buttons and
script buttons (not a disabled button, nor a script button with
`aria-disabled="true"`, nor a control that is or sits inside an `inert` element;
the extractor still describes a control `inert` itself, as a disabled button,
since a page may lift it once its fields are filled, as ANA's login modal
does, #853), never links, except a recipe's `accountSwitch`, which may be an
`<a href>` link (a script link with `href` included) named by its rendered text,
or, when its text names no link, any other script button it names, such as a
`<div role="button">`. A switch's text locator names another link only when no
shown button or script link has that text (a hidden native button holds back
only script links), so a switch recipe that names a link clicks a button instead
if the page later shows one with the same text. A link's text is its rendered
text or, for an image-only link such as a header icon, its shown images' `alt`.
The extractor gives a link a text locator only when no other link and no button
shows that text, and only on a login page (for an account switch) or the
signed-in page (for a completion marker). On the signed-in page a link to the
page's own origin is located by its path first
(`{ "by": "href", "value": "/my" }`), when no other link goes there and the path
has only letters, `-`, `.`, `_`, `~` and `/`, no token segment and no segment
that repeats the link's text or one or two words of the page's header (a handle
or name the page shows); the executor finds it as the one non-script `<a href>`
to that path on the page's origin, whatever its query or fragment, never one
with an empty or fragment-only `href` (`#top`). Only completion markers take
such a locator ([ADR 0029](adr/0029-local-sign-in-state.md)), so an account link
whose text is the person's nickname can still give a marker. A click is not tied
to the form the previous fill used: a page that shows a second, previously
hidden button with the same text stops the attempt as ambiguous, but if the
observed button is removed and another button with the same text remains, that
one is clicked.

The extractor gives no `id` that React's `useId` generated (`:r1:`, `«r1»`,
`_r_1_`, a hydrated `:R1aH1:`, also after a prefix such as `radix-`): it counts
the components rendered before it, so another page of the site gives the same ID
to another element. LinkedIn's feed gave its search box the ID of the login
form's username field, so the signed-in page showed that field (ADR 0029's S1,
2026-10-12). An element with no other unique locator gets no target: a login
form that needs it is incomplete, and a possible sign-in field on the signed-in
page is reported as unlocated. Saved recipes keep their targets until they are
generated again.

An `id` holding a random-looking run is demoted rather than skipped: the
extractor gives it only when no `name`, `data-testid`, `autocomplete` token or
text locator is unique. Such a run is eight or more lower-case letters and
digits that no other letter or digit touches and that switch between digits and
letters at least twice. Mantine's `useId` appends `Math.random().toString(36)`
after mount, so a Mantine-built site's recipe filled `mantine-4p5f7ku4o`, an ID
the next load no longer had (2026-10-13). The rule flags about 88% of such IDs;
it misses a run shorter than eight characters, one that switches fewer than
twice, and one beside an upper-case letter. Stable IDs such as `step2of3`,
`input2fa` or `form-3a7bd3e2` also match, so an element that has no other unique
locator still gets its `id`, and a form that only such IDs locate stays
complete. An `id` starting with `mantine-`, the prefix of Mantine's `useId` and
of the IDs its components derive from it, is demoted the same way, as a rule
about the UI library like the one for React's `useId`, not about a site (ADR
0033): the random run can lack a digit, and a signed-in marker on a
Mantine-built site was chosen by `mantine-ypxwydcwg-tab-mypage`, a tab's ID
(2026-10-13). So is an `id` Ember.js gave a component's element, `ember` and a
counter, alone or inside an `id` its components derive from it
(`toggle-button-ember74`), not touching another letter or digit: the counter
numbers the objects the app made before it, so another load or route gives it to
another element. HCP's portal named every navigation link and button only so
(`ember14` to `ember149`), and its page after an SSO return offered no marker
(2026-11-21). On the signed-in page an `id` of either library or a
random-looking one locates no marker, since a marker must match on every later
visit; only a field that may be a sign-in field still gets it, so the page is
not reported incomplete.

A value of any of the four attributes that holds a hash is demoted the same way
(agent change, 2026-12-25,
[ADR 0037's amendment](adr/0037-fields-by-visible-name.md#amendment-2026-12-25-names-that-hold-a-hash-and-fields-by-their-form),
[#2349](https://github.com/risu729/pateat/issues/2349)): a UUID, or a run of 32
or more hexadecimal digits with both digits and letters. It stays the last
resort whatever its length, as a form builder may key a field by such a value
for good. Bic Camera's sign-in page gives its two fields new `name`s of 40 or 64
digits on every load, so each stored recipe worked for one visit. Other `name`s
and test attributes, such as `oauth2login`, stay as they are: only an `id` is
demoted for a random-looking run.

A field that no `id`, `name`, `data-testid` or `autocomplete` token names alone
is located by its visible name before such an `id` (owner, 2026-10-13,
[ADR 0037](adr/0037-fields-by-visible-name.md)):
`{ "by": "label", "value": "メールアドレス" }` names the one shown `text`,
`email`, `tel`, `number` or `password` input whose name equals the value. The
name is the rendered text of the elements its `aria-labelledby` names, else of
its `<label>` elements, else its `aria-label`, else its `placeholder`, the first
that is not empty, collapsed as button text is; a first name over 120 characters
gives none. The extractor uses it only when no other shown fillable input on the
page has that name, it holds no number (a counter such as `0/20` changes as the
person types) and redaction leaves it unchanged, so a placeholder such as
`taro@example.com` is never one; a hidden input never matches. Fill steps and a
`totp` handler's code field take it, never a button, link, entry or list
control. On the signed-in page only a field that may be a sign-in field gets it;
markers never do. 外資就活ドットコム's Mantine fields carry only per-load IDs
and the placeholders 「メールアドレス」 and 「パスワード」, so its recipe failed
on every visit and was generated again each time (2026-10-13). A site that
rewords the field gets its recipe generated again. Last of all, an input without
an `id`, `name` or test attribute takes the text of the `<label>` without `for`
right before it, as `{ "by": "label", "value": "部店", "untied": true }` on
Saison Asset Management's sign-in page (agent change, 2027-01-01,
[ADR 0037's amendment](adr/0037-fields-by-visible-name.md#amendment-2027-01-01-a-label-tied-to-no-field)).

A field that none of those names alone is located by its `name` within the
sign-in form before an `id` another load may change (owner, 2026-10-23,
[ADR 0072](adr/0072-field-name-in-the-sign-in-form.md)):
`{ "by": "password-form-name", "value": "acct" }` names the one shown element
whose `name` equals the value and whose form also holds a shown password input
not marked `new-password`. Hacker News's sign-in shows a create-account form
below its login form with the same `name="acct"`, and its account field has no
other locator. Fill steps and a `totp` handler's code field take it, never a
button, link, entry or list control.

A sign-in form's password or account input that nothing lasting names is located
by the form it was learned in (agent change, 2026-12-25,
[ADR 0037's amendment](adr/0037-fields-by-visible-name.md#amendment-2026-12-25-names-that-hold-a-hash-and-fields-by-their-form)),
after every other locator, an ID with a random-looking run included, and before
a value that holds a hash:
`{ "by": "password-form-field", "value": "account", "button": "ログインする", "text": "メールアドレス" }`.
`password` is the one shown `<input type="password">` of the whole page, shadow
trees included, and `account` the one shown text, email or tel input beside it
in its `<form>`; a second one makes either ambiguous. It is found only while all
the form's shown buttons, script ones included, say exactly `button` and the
page says exactly `text` of the field, or nothing when the locator has none: the
nearest heading before it, the form's text around it up to its other fields and
its last button (the form's end when a button of it is outside it), and the
field's labels, placeholder and description. A `password` learned as the form's
only field to type in says so (`"alone": true`) and is found only so. A button
or image without a readable text, a text that may echo what was typed (a live
region with text, an invalid field's description), or more than 120 characters,
means no locator. Where a text shows a username of a matching vault item, the
value that holds a hash names the field instead (`Aside`). So a reset, a sign-up
or another task on the same path does not match, and its repair adds a layout.
One function reads both texts when a page is learned and when it is filled
(`apps/extension/src/page/password-form-field.ts`), with no word list. An input
marked or shaped for a new password, a code or a PIN is never found.

The texts are compared last in the task that types the step's first character.
While the fill types, each field must only stay the same element at the same
place in the same form, unmarked and of the same shape, as a page answers typing
with hints and new button texts.

A route's fill, wait or check takes it, and a marker's `absent` elements; a
click, Enter included, handlers, the other routes, markers, the rejection, an
account switch and SSO entries never do, and a plan that fills by it must press
one of the form's own buttons. A step that fills only a password so located
never starts a login, whole or partial. A check that the sign-in form is gone
(`targetState` for anything but a field to fill, a marker's `absent` elements,
the judge's gate), or shows an alert in the form shown again (`login.state`),
reads none of the texts, as a failed sign-in changes them, and still counts a
password input that a "Show" control turned into a text one. A judged page's
description gives the recipe's own locator (`known`) to the field at its place
that nothing lasting names, whatever the form says, so the service sees the
sign-in form there, while a card's code or PIN keeps its `id`.

The first input of a code split into one-character inputs that nothing names is
located as such, last of all (agent change, 2026-12-25,
[ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-sent-code-with-letters-one-box-per-character)):
`{ "by": "code-boxes", "value": "5" }` names the first input of the page's only
code of five such inputs. Only a judged page's description gives it, and the
contract allows it only for the code field of a `totp` or `sent-code` handler.
It also names a code split into 6 to 8 digit inputs without a length
([amendment](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-code-in-number-inputs-whose-ids-change)),
and goes before an ID that another load may change.

An `id`, `name`, `data-testid` or `autocomplete` locator that several elements
match counts only the shown ones, by the content script's visibility check
(owner, 2026-10-22, the 2026-10-22 amendment of
[ADR 0037](adr/0037-fields-by-visible-name.md)):
a card site's login (#832, 2026-10-20) kept a closed dialog whose hidden form
repeated the login form's `name="webId"` and `name="webPassword"`, and whose
visible names held `4～30桁`, so no locator named the fields and the page was
incomplete. One match counts shown or hidden, so a step whose element the page
has not shown yet is still found and waited for. The extractor counts the same
way: a value the whole page carries once, or one only the element carries among
the shown elements. A signed-in marker and the elements it needs missing (ADR
0029) still count every copy, in the extractor and in `login.observe` (its
`hidden` flags), as does a `wait` or `assert` step's element that must be
missing, so a marker's hidden copy still makes it ambiguous and an absent
element's hidden copy still keeps it from proving the sign-in. A copy that shows
later makes the step ambiguous, as for visible names; a copy hidden only from
assistive technology, such as a page form behind a modal, still counts.

An `id`, `name`, `data-testid`, `data-test`, `autocomplete` or visible-name
locator may carry `within`, one to three shadow hosts outermost first, each
named by its `id`, `name`, `data-testid` or `data-test`
([ADR 0070](adr/0070-shadow-roots-as-page-content.md)): the first host is looked
up in the whole page, each later one in the previous host's shadow tree, and the
element in the last host's tree, nested trees included. Hosts that share a value
give each tree's matches, so the locator is ambiguous rather than taking the
first. The extractor uses it only for an element of a shadow tree that no
locator names in the whole page, such as an input every component reuses its
inner ID for.

A control is named by its accessible name as a `password` handler's button
(owner, 2026-10-19 01:26 UTC, option A1,
[ADR 0048's amendment](adr/0048-password-method-button.md#amendment-controls-told-apart-by-their-accessible-names)):
`{ "by": "accessible-name", "value": "Select Password." }` names the one shown
control whose name equals the value: a `<button>`, an `<input>` of type
`submit`, `button` or `image`, a script button (a script link, or another
element with `role="button"` outside an `<a href>`) or a fragment link (below);
other links, fields and other roles never count. Role and script buttons count
anywhere on the page, not only inside a login form. The name is the rendered
text of the elements its `aria-labelledby` names, else its `aria-label`,
collapsed as button text is; one over 120 characters gives none. A labelling
element's own `aria-hidden="true"` does not hide its text here (below). It is
counted apart from a field's visible name. The contract refuses it everywhere
else, apart from a route step's click (below): other route steps, `passkey` and
`totp` handlers, signed-in markers and their `absent` elements, the rejection,
an account switch, a passkey route, a sign-in entry and a list of accounts. For
the handler, the extractor offers it only in a description sent to the judge,
for a control that no `id`, `name`, `data-testid` or text locator names alone,
and only when no other control on the page has that name, it holds no number,
redaction leaves it unchanged, and it passes the handler's word check (below),
so two controls that both read "Select" are told apart by
`aria-label="Select Password."` and the other one, whose name holds a phone
number, gets no locator. Such a button may be a fragment link: an `<a>` whose
`href`, as parsed, starts with `#` and leads to the document's own URL (a
`<base href>` counts), that opens in the same tab (its own `target`, or else
`<base target>`, absent or `_self`) and has no `download` attribute; an `href`
that starts with `#/` or `#!`, which a page's router reads as a route, never
counts. Only for a target named by its accessible name do the extractor, the
readiness check, the word check and the click count such a link as a button; the
extractor tries the name first for it and describes it as a button. Everywhere
else such a link stays a link (option A2, which would have counted it as a
button on every page, was not chosen). UniSuper's choice of how to verify shows
its two controls this way (2026-10-18).

Since the owner's decision of 2026-10-23 11:52 UTC
([ADR 0048's second amendment](adr/0048-password-method-button.md#amendment-a-login-forms-button-named-only-by-its-accessible-name)),
a route step's click may also name its button so: the extractor gives a login
page's login-form native button (a `<button>`, or an `<input>` of type `submit`,
`button` or `image`) that no `id`, `name`, `data-testid` or text locator names
alone its accessible name, under the same uniqueness, number and redaction rules
but without the password word check, before an `id` another load may change, and
the click by it presses only a native button, never a script button or a
fragment link. Amazon.co.jp's sign-in submit, an `<input type="submit">` without
a `value` labelled by an `aria-hidden` 「次に進む」 beside it, is named this
way: the text of an element that `aria-labelledby` names is read even when its
own `aria-hidden="true"` hides it.

A route step's click may also name a login form's native button by its text
within the sign-in form (agent change, 2026-11-17,
[ADR 0072's amendment](adr/0072-field-name-in-the-sign-in-form.md#amendment-a-button-named-by-its-text-within-the-sign-in-form-2026-11-17)):
`{ "by": "password-form-text", "value": "Sign in" }` names the one shown native
button (a `<button>`, or an `<input>` of type `submit`, `button` or `image`)
whose text, as a text locator reads it, equals the value and whose form also
holds a shown password input not marked `new-password`, as a
`password-form-name` locator's form. The extractor gives it to a login-form
native button as its last locator, after its `id`, `name`, test attributes,
text, accessible name and a locator `within` its shadow hosts, and before an
`id` another load may change, when the executor's lookup returns exactly that
button and redaction leaves the text unchanged; a `type="button"` button that a
located native submit precedes is left out instead (above). United's password
step (2026-11-17, [#1684](https://github.com/risu729/pateat/issues/1684)) shows
`<button type="submit">Sign in</button>` in the form beside the password,
without an `id` or `aria-label`, while the site header's nav shows
`<button type="button" id="loginButton" aria-label="Sign in">Sign in</button>`,
so the submit had no locator and the page was incomplete (`unlocated-button`).
Two sign-in forms that both show the text, or two such buttons in one form, stay
ambiguous. Since 2026-12-09 (agent change,
[ADR 0072's second amendment](adr/0072-field-name-in-the-sign-in-form.md#amendment-a-button-named-by-its-text-within-a-modal-that-asks-for-the-password-2026-12-09),
[#1666](https://github.com/risu729/pateat/issues/1666)) a native button outside
every form counts too when the innermost open modal dialog around it, slotted
content of a dialog component included, is also the innermost one around a shown
password input outside every form not marked `new-password`, as a password
re-check over a settings page; a button behind that modal, or in another modal,
never does. A layer over the whole viewport (above) counts as such a modal. The
contract refuses it everywhere but a route step's click, a `password` handler's
button included, and never with `press: "enter"`; the observation allows it on a
button only, and the plan, entry, account-list and logout checks refuse it
anywhere else. The click finds exactly one element, in a form that holds an
input the attempt filled (outside every form, in the innermost open modal of
such an input), or fails `target-missing`, so a password hidden or retyped
before the click (another sign-in form's button then being the only match)
presses nothing.

A text locator is stored in the recipe, unlike observation labels, which only
reach inference. Redaction keeps email addresses and long numbers out of it, but
a button such as "Continue as taro_y" still carries an account name, and so can
a signed-in marker's link text, such as a header link showing the person's name:
the judge is told never to pick one, text with a number never names a marker,
and a link to the page's own origin is named by its path instead when it can be,
yet a path can still hold a handle the page never shows, which only the judge is
told to refuse. Nothing enforces the rest. Recipes are per owner today; before
recipes are shared between users, such locators need a review.

Site recipes contain slots such as `店番号`, `口座番号` and `password`. Keep
account-specific bindings separate from recipes. They are stored in the synced
settings document as references, never credential values, and resolved to values
locally. AI input may name the allowed vault fields but never carries bindings,
item or account IDs ([ADR 0013](adr/0013-service-held-recipes-and-settings.md)).
The generation role only maps slots to elements; plan validation names each
custom-field slot it uses from the page's text for that element
(`customSlotNames`): its label, else its placeholder, its description or its
`id`, `name` or test ID, skipping text that holds a redaction mark or a number,
else `欄 N` (`field N` on an English page). Names are NFKC, at most 60
characters and kept in their case and language. Compared without case, a name
equal to a built-in slot, a request slot ID or an earlier name of the page takes
a number after a space, in page order (`店番号 2`)
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-18-slot-names-from-the-page)).
A custom field that the owner's saved bindings of the same origin and recipe
already name, by vault field name, position and count, keeps that name instead,
taken before any page text, unless the bindings disagree or the name fails the
same checks. The names of offers the page does not fill are reserved too, so a
later page can still carry them; the service reads only the bindings' slot names
and field references, and the model's input stays the same
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-19-slot-names-from-the-bindings)).
The recipe stores only that name, and the service answers with `customSlots`,
which maps each such name to the offered slot. The extension keeps that mapping
as the field names it offered, per service, device and recipe, in
`chrome.storage.local`. An item without a saved binding then binds from another
item's saved binding of the recipe, else from that map, and the binding is saved
after `authenticated` as for built-in slots; a saved binding's custom slots that
it does not name are filled the same way and widen it
([ADR 0027](adr/0027-per-account-login-routes.md#implementation-choices)). On a
verification page, a slot that none of these names takes the item's custom field
of the same name (`sameNameTemplate`;
[amendment](adr/0027-per-account-login-routes.md#amendment-2026-12-30-a-slot-named-as-a-vault-field)),
else the one named as the secret question the page asks beside it (`findAnswer`;
[amendment](adr/0027-per-account-login-routes.md#amendment-2026-12-31-a-slot-whose-field-is-named-as-the-question)).
When a start page shows several identifier sets at once (branch and account
numbers, or a contract number), the generation role may also return up to 3
alternative sets, each with its own fields and submit action; they become the
further variants of the recipe's `password` route. An element is filled under
one slot name in every set and no two sets fill the same slots or elements; an
answer that hedges an ambiguous mapping that way fails as invalid output. The
role may also name the start page's passkey sign-in button, never one that
registers a passkey; the service stores it as the recipe's `passkey` route only
when its label or locator names a passkey or security key, and drops a button
that fails its checks without failing the answer. A `hidden` slot is filled only
into an input the Hidden rule of ADR 0013 accepts, or on a verification page
into one that asks a secret answer; the decision role and the heuristic name
custom slots the same way. Signing in to a site through Google or Microsoft
follows the policy in [ADR 0026](adr/0026-sign-in-through-identity-providers.md)
(scoped execution implemented; real-account verification remains). Local
discovery and label-only generation now have separate SSO entry contracts: an
`sso` sibling of a stored recipe holds its path and up to three layouts of
label/target entries, without fill slots or ordinary click steps. Native layouts
may coexist with that sibling; conditional writes, repair and layout provenance
preserve both, and SSO entries on an element a native route uses give way to it.
A dedicated `kind: "sso"` generation request sends only selected account/method
labels and a value-free page description; no IdP origin, account, username or
mapping is sent. New labels join the newest SSO layout, each family is repaired
once a UTC day apart, and the retry window follows the stored SSO entries rather
than the requested labels or the recipe's revision. The method chooser, synced
mappings ([SSO choice](#local-sso-choice-boundary)), the same-tab coordinator
and IdP behavior now integrate those contracts; packaged and independent checks
remain distinct from real-account proof.

A payment page's card inputs are judged by their own role, `card-form`
([ADR 0035, amended 2026-12-11](adr/0035-page-kinds-per-site.md#implementation-of-the-card-judgement)),
on the same three paths as generation: the service with the owner's credential,
a paired device's own key through the service, and an unpaired device's own key.
It writes no recipe. One request describes one document, the tab's top page or
one frame's own page, with every number of its texts hidden, a text locator's
value included, and none of a login page's own descriptions of an input (split
parts, chosen characters, keypads, click layers); the top page's also lists its
frame elements as the top page shows them (origin, title, ID, name, box and the
text around), never a frame's own text. The answer names the document's card
inputs by candidate ID in the judge's `details` shape and, for the top page,
each listed frame's role (`same-site`, `payment-provider`, `unrelated` or
`unclear`). A top page that lists frames may have no inputs of its own.
Observations carry the card autofill field names (`cc-*`), and the role's checks
refuse an answer whose inputs are not the document's, are in more than one of
its forms or carry an `autocomplete` of another detail (another card field's, a
personal-data or a sign-in one), or that calls a frame whose origin is of
another registrable domain `same-site`, but one document may name any card
detail alone, since a payment service may put the number, expiry date and code
each in its own frame, and only the month or the year of a split expiry date;
whether the page holds a card, a number with an expiry date or code across the
top page and the frames whose role is filled, is judged on the device
(`cardFormComplete`), an expiry date shared out over documents counting once its
parts, each in one document, make the date. The owner's judgement requests are
counted per UTC day, each once before its first model call whatever fallbacks it
made, in `card_form_judgements` on the service (deleted with the owner's request
log) and in `pateat.device-generation.v1` on an unpaired device; a paired
device's own key is checked against the count on its request's first pass only,
so a request it paid calls for is never refused for it. The extension has its
transport (`apps/extension/src/service/card-form.ts`), which keeps a judged
answer only when its inputs and frames are the request's own and a `same-site`
frame is of the page's site (`cardFormResultFits`), and the request's making
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-page-descriptions)):
the worker asks one document by its `documentId` to describe itself
(`card.describe`). The document describes its shown inputs, single-choice
selects and radio groups (a `radio-group` candidate, located by its buttons'
shared `name` and taken for a card's brand only) with every number hidden; the
top document also describes its shown frame elements from its own side, walking
into its frames of its own origin to describe the frame elements there too (each
with its `parent` frame; a frame of another origin is never read into), and
posts each frame a nonce that the frame's content script, nested or not, reports
to the worker (`card.frame`) with the message's origin when the window of its
parent or of any document around that up to the top page posted it, whose
browser-given sender names the frame, its document and its current origin. The
worker also asks each bound https frame of the page's site and of another origin
than the document that described it (`describeCardPage`, two levels of such
documents below the top page at most) to describe its own frame elements the
same way
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)),
and lists them in the top page's one request nested in that frame (`parent`, one
frame ID space and at most 16 frames per page, the box offset by that frame's).
A report binds a frame only when its message's origin is that of the document
that posted the nonce, so a frame of another site that posts on a nonce it was
posted binds nothing. The binding trusts the describing document's origin: its
own script, or a frame's of its origin, can post a frame any nonce, and a
frame's script reads its own, but a misused nonce only drops frames (one two
frames reported names neither), and frames report at most 16 nonces a second and
the worker keeps at most 64 a watch, counting only reports posted from the
origin that watch expects. A frame element no frame reported within the
one-second bound, or whose frame has no HTTP(S) origin (as a sandboxed one), is
left out of the request. The device fills a frame by its outermost frame of
another site (`cardFrameFillRoles`): a frame of the page's site on the page's
scheme is `same-site`, and the outermost frame of another site on its chain
fills it only when judged `payment-provider` and never when that frame has no
origin. Frames inside a frame of another site, and inputs in an `about:blank` or
`srcdoc` frame, are not described. Sign-in recipes, the synced detail links and
the sign-in judge take the sign-in details only (`signInDetailSchema`), never a
card's holder name or brand.

When a payment page is sent
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-triggers-and-the-kept-judgements),
widening the pages observed of
[ADR 0016](adr/0016-recipe-generation-trigger.md#amendment-2026-12-11-payment-pages-with-a-card-hint)):
every https document watches for the local hint (`showsCardHint`: a `cc-*` token
or a card word in an input's own texts) at the page's own changes, at most every
500 ms, and tells the worker (`card.page`) when one first shows or a new hinted
input shows; the top document, once asked (`card.ask`) or hinted, and a frame of
the page's site once asked to describe its frame elements, also tell of new
frame elements. Such a report (a frame's without a hint only from a frame the
last look asked so), or the popup's `card.ensure` for the tab, starts one look
at the tab's page; a later trigger makes it look once more when it ends, at most
four looks a run. A look asks the page nothing and sends nothing unless the
synced policy allows a card item, the top page is https on an allowed site that
is not excluded or paused, `personal-details` is not `off` for its host and a
pairing or a device key can judge; the first condition that fails is kept as the
tab's `blocked` reason. The top document goes first, then, only once it is
judged, at once, each frame the top page's judgement lets be filled
(`cardFrameFillRoles`) whose host is https and allows `personal-details`. A
document whose inputs and frames did not change keeps its last outcome: a page
is judged again only when it changes. The device keeps judgements in
`pateat.card-forms.v4` (`storage.local`, trusted contexts, 200 entries, oldest
first) per origin, path and kind of document; one covers a later description
only when every input (by role and locator) and frame (by browser-given origin,
the element's `id`, `name` and `title`, and the frame it is nested in) is one it
described, so a page with another input or frame is sent again, a frame added
later never takes a judged role, and an `unclear` frame is not kept. An
abstention is kept; a call that gave no judgement is made again only for other
inputs or frames, at most four calls a document and eight an origin and path an
hour, and the daily count stops every call until the next UTC day while kept
judgements still show. Each tab's state (`pateat.card-form-tabs.v1` in
`storage.session`, `cardTabStateSchema`) holds the documents judged with their
details by locator, the frames bound with their roles and whether each is
filled, whether the filled documents make one card form (`cardFormComplete`),
pending calls and the reasons nothing was sent; the popup reads it with
`card.state`, the fill only for the top document it fills, and it is dropped
when the tab moves to another page or closes.

The popup's card section and its **Fill**
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-popups-fill))
are made from that state in the worker
(`apps/extension/src/login/card-section.ts`,
`apps/extension/src/login/card-fill.ts`), which answers `card.state` and
`card.ensure` with the section: the top page's registrable domain (shown
decoded, with its Punycode beside it, only when each label holds nothing but one
CJK language's scripts and ASCII digits and hyphens, no ASCII letter among them,
no character that can pass for a digit, a letter or a stroke beside one of
another script, as `〇` beside a digit, nor one that can pass for a slash
between two, as `ノ` in `1ノ2`, and no combining mark; else in Punycode alone),
each host to fill, once (decoded by the same rule, its Punycode beside it), with
the card details its documents take, the allowed card items with a number
ordered by their last fill on this device (`pateat.card-uses.v1`), the card
chosen for the person and why (`apps/extension/src/login/card-choice.ts`,
`chooseCard`: the only card, else the site's default, else the one card the
page's last four digits or brand decide, else the default for all sites; none,
marked as a conflict, when the site's default and the digits' card differ), the
person's default cards among the cards, and neutral reasons nothing can be
filled. The section's "Use as default for this site" and "Use as default for all
sites" send `card.default` (popup only, `scope` `site` or `all`), and the worker
writes the card's provider account and item ID for the top page's registrable
domain or for all sites, or clears it; a card without a synced reference
(`noDefault`) offers neither
([default cards](adr/0035-page-kinds-per-site.md#implementation-of-the-default-cards)).
It shows under "This page" whatever `popupPageSection` says. Except on a card
verification form (below), only a press of **Fill** (`card.fill`), or of the
card shortcut below, fills a card: the worker checks the state, the settings and
the item again, asks a re-prompt card's master password every time, reads the
site's pause again, refuses a document on a site the exclusions or the allowed
sites leave out, runs one **Fill** at a time per tab, and sends each document
its inputs without values (`card.fill.document`), one document after another so
no two scroll the tab at once. Each document checks its inputs are found once,
fit their detail, sit in one form, show once scrolled into view (at least 8 by 8
pixels inside the viewport with their centre in it, not clipped by their own
clip or their containing blocks up to the top layer, not covered at their centre
nor around it, read with every element made hit-testable so an overlay of
`pointer-events: none` counts, where only an element that draws nothing at the
point read or a label of the input without a background over it may lie there,
judged by what it draws (a border only along its side, an inset shadow only in
its bands inside its edges, an outer shadow only past its box, nothing drawn at
an opacity or alpha under 0.5, an element around the input only by its outline
and by what a `::before` or `::after` painted after the input draws at the
point, so a text field's underline or a focus ring along its edge does not
count, and lengths at the element's CSS zoom), a shadow tree found there read
through when it can be read, and where an element still of
`pointer-events: none` or `inert`, an outline, an outer box shadow or a
top-layer backdrop (not an earlier modal dialog's) that clicks cannot find but
that may be drawn over them refuses them too; between the characters typed only
what clicks find is read, and the whole check runs again once an input is typed
(`apps/extension/src/page/card-covered.ts`; defence in depth, since the page's
scripts can read a filled value anyway, with the gaps the ADR lists), drawn at
an opacity of at least 0.5 with every element around them and through no SVG
filter or mask, their text not transparent; in a frame, whole inside the frame's
viewport within a pixel's rounding and whole in the tab's view as Chromium's
observer reads each input afresh, in a frame its visibility tracking reads as
shown and uncovered (or, when it cannot confirm that, as in a Chrome that reads
every element as covered, by its area in view alone, each document around the
frame then reading what covers its inputs as below), and each frame element
around it of the frame's own origin not masked, clipped by a `clip-path` other
than an `inset()` or reference box, filtered or transparent) and are sent
nowhere it refuses, then asks for its values (`card.fill.authorize`) with its
destinations off its origin, which the worker allows only on https and the
document's or the top page's registrable domain. The worker makes each
document's values when it asks, answers once every document has its own and the
tab is unchanged, and each document gets only its own values, once the one
before it filled and the tab, its state and the settings are read again; a
frame's document gets them only once the tab's top document vouched for its
frame element and each one around it by the same rules (`card.fill.frame`, as
the observer inside a frame of another origin sees no mask around it and only a
clip's bounding box) and the frame reported the nonce that vouch posted it; for
a frame a frame of the page's site described, that frame's document vouches for
its element first, and the top document for that frame's. A frame read by area
alone brings its inputs into the tab's view together as far as they fit and
sends where they lie in its viewport, and each of those documents also refuses
it when a frame element up to it is transformed other than moved, inside an SVG
drawing, filtered or blended, or not the size of the frame's viewport at its CSS
zoom, when an input's box moved into its viewport is under 8 pixels either way
or has no part in view, or when anything drawn there covers such a box, read by
the same rule as a top page's input (a layer that draws nothing and another
extension's closed overlay do not count); the worker has them read the boxes the
frame answers once more after the typing, and has the frame take the values back
at once when they refuse. A refusal's `card.fill` line names the check and the
document around the frame that found it (`around`: `top`, `frame-1`, ...;
[ADR 0035 amendment of 2026-12-19](adr/0035-page-kinds-per-site.md#amendment-2026-12-19-frames-when-the-browser-cannot-confirm-visibility)).
A document that cannot fill stops the fill, and each one that filled is told to
take its values back (`card.fill.clear`); one still unanswered a second past the
fill's 15-second bound is given up, which ends the fill and the tab's lock, and
is sent `card.fill.clear` too, so a fill still running there stops and takes
back what it typed. Each document types its values in, replacing what the inputs
held; a brand is chosen by its name in an option's or radio button's text. A
replaced input, a new destination or the page emptying a value takes the values
back (`form-changed`) until the form is submitted, the document is left, each
filled input was edited or is gone, or 10 minutes pass. Each document and fill
logs a local-only `card.fill` line.

The manifest's command `fill_card`, with no suggested key, is the card shortcut
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-keyboard-shortcut);
`apps/extension/src/login/card-shortcut.ts`). In `commands.onCommand` the worker
reads the popup's section for the active tab as its state is, judging nothing,
takes the card the section chooses or else the listed card last filled on this
device (`shortcutCard`), and runs the popup's **Fill** for it with every check
that makes. What the press did shows on the toolbar icon's badge and in its
tooltip for the tab, one notice per tab (owner, 2026-12-11 15:45 UTC;
`apps/extension/src/login/card-notice.ts`): a green `✓` with "Pateat filled
Visa: Card number, Security code → shop.example", a red `!` with why nothing was
filled, or an amber `?` when the popup could not open. The login badge draws it
below a waiting account choice, a model request and a code wait, over the rest.
It ends when the tab moves to another page or closes, when a page loads after a
press that filled nothing, when no document still watches a filled card's fill
or the page took its values back, or 10 minutes after the press at the latest
(an alarm wakes a stopped worker for that); `storage.session`
(`pateat.card-notices.v1`) keeps it across a worker restart, and an end that
comes before a restarted worker read it wins. A filled card's notice also ends
once the vault of its connection locks, so the card's name never stays in the
tooltip of a locked vault, and a busy tab's once the fill that holds the tab
ends. No `notifications` permission is used. The press opens the popup
(`action.openPopup`) when the tab has no section, the section is not ready, the
site's default and the digits' card differ, nothing decides a card, or a fill is
refused with `page-changed`, `not-ready` or `not-a-card`. Each fill that filled
every document is kept per tab in `storage.session`
(`pateat.card-fill-watches.v1`) for at most the 10-minute watch; once a press's
fill holds the tab's one-fill lock, it asks those documents, for the same top
document, whether they still watch the fill (`card.fill.watching`, a second at
most each) and opens the popup when one does, so neither a second press nor the
popup's **Fill** and a press put another card in the page.

A card verification form asks a signed-in person for a card's expiry date and
security code alone
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)).
The tab's card state marks one as `verifies` (`cardVerificationForm`), and the
judgement's `purpose` says whether the page only checks the person.
`apps/extension/src/login/card-verify.ts` fills it with the card kept for the
tab's login, and `apps/extension/src/login/runtime/card-account.ts` finds that
login (the confirmed one of the page's origin, else the registrable domain's
only one whose item matches the page, else, in a tab without a login of the
origin, the account the page tells by the rule of a code after the login,
[ADR 0035 amendment of 2026-12-26](adr/0035-page-kinds-per-site.md#amendment-2026-12-26-the-kept-card-in-a-tab-where-no-login-ran))
and reads and writes its two
[detail links](adr/0061-personal-details-during-a-login.md#amendment-2026-12-25-card-links-used-after-a-login).
The person's **Fill** writes them; `card.unlink` (popup only) removes them.
Where none was ever kept,
`apps/extension/src/login/card-pick.ts` chooses a card
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai)):
the site's default card, else the one card whose name the page's host and the
login item's name decide (`card-name.ts`), else, in a tab with a confirmed
login, the one the AI chooses from the cards' names
(`apps/extension/src/service/card-choice.ts`,
`POST /v1/card-choices`, role `card-choice`), the only request that holds item
names. It becomes the login's links only once the tab's next page shows no card
input after the submission, and only where none exist then. Until then the AI's
choice is given at most twice for the login, each try written before the page
gets a value; the other two have no such limit. Once submitted, the form coming
back in the tab refuses the card, also after another page
([ADR 0035](adr/0035-page-kinds-per-site.md#how-often-a-guess-is-made)); for one
the AI did not choose, not after a new login there
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-26-a-card-that-is-sure-needs-no-click)).
The automatic fill is the popup's **Fill** marked `auto`: the same checks, one
per document and path, `confirm` set to `fill`, no re-prompt card, and nothing
running in the tab. Its `card.fill.document` names only an expiry date, a
security code and, where the page asks for them and one vault item gives them,
the last four digits of the bank account the card is paid from
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from)):
the document answers the text of that input (`card.account`,
`observation/input-texts.ts`), and `login/card-account-digits.ts` finds the one
item whose name stands in it. The worker does not read the card's number. In the
page, `page/card-payment.ts` refuses one that shows an amount or names an order
or a payment, and any input already filled stops it. The kept judgement holds a
digest of the title and headings its `purpose` was read with, and another one
has the page judged again. Once the person submits the form, the document sends
`card.fill.submitted`; `card.fill.refused`, or the tab's next document of the
site asking again, removes the links. The background tells the card forms of
each top document that announces itself on the `login` channel, which is how the
next one is known. The worker keeps that a page is given the values before it
gives them, seen submitted or not, and leaves any later form of that login in
the tab to the popup's **Fill**, until a new login of the item is confirmed
there. A filled page whose script moves on to another
path without the form sends `card.fill.left`, and a later document that asks
again is then no refusal. A confirmation fill asks the document (`card.code`)
whether an input it would put the password into is the one judged a security
code, or one whose own texts hint at such a code; the first stops it
(`card-code`), and the second waits for the page's judgement, 15 seconds at
most, and stops when none comes.

Split inference into independently configured recipe generation/repair and
finite selection/classification roles. Adapters may share an underlying provider
but keep their contracts and model settings distinct. Selection sees only
eligible sanitized semantic references and cannot relax policy. Future AI
account selection uses the same constrained operations as human selection; it
does not change the initial saved-default behavior.

For finite choices, include an explicit unknown/none candidate and validate
returned identifiers, score/probability shapes and joint mapping consistency.
Abstain on insufficient evidence; model confidence never grants permission.
Bound the full input, including candidate/question text, and reject incomplete
observations instead of relying on provider truncation.

Extract an allowlisted observation before filling. The proposed observation
contract lives in `packages/contracts` and the offline role adapters in
`packages/inference`; see
[AI evaluation harness progress](plan.md#ai-evaluation-harness-progress). The
generation, logout and judge routes that call them live in `packages/generation`
and run against a `GenerationBackend`: D1 and the owner's credential on the
service, and the device's storage and key without one
([ADR 0040](adr/0040-running-without-the-service.md)). Exclude values, hidden
inputs, raw HTML, screenshots, query strings, and unrelated page text by
default. On every page Pateat observes (a login page, a list of accounts, a
sign-in entry page, the page after an `advance` step and a judged page), each
whole path segment that may carry a session ID, a tenant or account ID or
another token is replaced by `[id]`
([ADR 0039](adr/0039-redacted-token-path-segments.md), owner 2026-10-16 14:10
UTC), so `/<tenant UUID>/oauth2/authorize` is sent as `/[id]/oauth2/authorize`
and the token never reaches the service or its request log. A segment counts
when, as it is or percent-decoded, it holds a matrix parameter such as
`;jsessionid=`, an ASP.NET cookieless part, `?`, `&` or `=`, an email address
(`/u/taro.yamada@example.com/signin` and `/reset/taro%40example.com` read
`/u/[id]/signin` and `/reset/[id]`), a UUID, or a run of 16 or more letters and
digits with a digit (or a base64url-like run of that length); the whole segment
goes, so `/app/login;jsessionid=X` and `/app/register;jsessionid=Y` both read
`/app/[id]`. A recipe is stored under that path, and the extension compares a
live page with a recipe, an observation or a content-script report only through
the same replacement, so every tenant's page shares one recipe and one retry
window. On a page whose path had a segment replaced, an `id`, `name` or
`data-testid` that may be a token locates nothing, as on a judged page, so a
token the page also writes into such an attribute is not sent through a locator
either. Text, labels and the title are not checked against the replaced segment,
and a short token the rule does not flag is sent as it is, so this is a
heuristic. A username in the path is looked for in the raw path, before the
replacement. The local log's `url` keeps the raw path (owner decision
2026-10-13). Labels can contain private data too: sanitize and bound them, with
privacy fixtures and an abstention path when a useful safe observation cannot be
constructed. The owner chose on 2026-10-11 to redact observed text before it is
sent: email-like strings, including masked ones, become `[email]`, whatever
HTML's valid email address allows in the local part (such as `'` and `#`, but
not `/`, `=`, `?` or `&`, so `youtube.com/@pateat` stays) and with
internationalized domain labels (`taro@例え.jp`); an ASCII last label ends the
address (`taro@example.comでログイン` becomes `[email]でログイン`), while a last
label that is not ASCII takes the text glued to it along
(`taro@例え.日本でログイン中` becomes `[email]`); runs of three or more `*`,
`●`, `•` or `＊` become `[masked]`; and runs of four or more ASCII or fullwidth
digits become `[number]` (`口座番号 ****1234` becomes
`口座番号 [masked][number]`). Page text is read as it renders, both before
redaction and before it is compared with an account: a `<wbr>` line-break
opportunity separates nothing, and format characters (`\p{Cf}`, such as U+200B
zero-width space and U+00AD soft hyphen) are left out, so
`taro.yamada@<wbr>example.com` and `taro.yamada@&#8203;example.com` become
`[email]`, and the sign-in state's E2, the entries of a list of accounts and the
wrong-account check each read them as one address; usernames are compared
without format characters too. Names cannot be detected and stay, except the
account's own usernames: just before a page goes to the service (a recipe's
first page, the page after an `advance` step, the page the completion judge gets
and a signed-in page sample), the worker reads the `login.username` of the items
that match the page as for the
[username shape](adr/0016-recipe-generation-trigger.md#username-shape), and for
a judged page the login's own item's too, and hides each username of three or
more characters (the minimum the sign-in state's E2 uses) where it shows as
`[account]`, by [ADR 0028](adr/0028-account-chooser-login-pages.md)'s rule for a
listed name: as a whole text or inside a longer one, ignoring case and width and
a leading `@`, but never inside a longer Latin word, so `ann` is not found in
`annual`. It looks for each username as it is and in the form the page's
redaction left it in (`taro[number]` for `taro1234`), and also hides the start
of a username at the end of a text cut at its limit (120 characters, 1,000 for
the header text). The title, headings, header text, texts near a code field or
the buttons, account texts and each candidate's label, placeholder and
description are covered. A locator cannot be hidden, since it must name the
element as it is: a button, link or checkbox whose locator (text, `id`, `name`
or `data-testid`) holds a username is left out. The page is not sent
(`username-shown`) when that control would leave it incomplete: a field, a
button or link of a field's form, or a button outside every form beside a field
outside every form (but for a script button there while another button stays,
[ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-24-a-sign-in-button-without-a-form));
nor when a segment of its path holds a username under the
same rule. A username read that fails also keeps the page from being sent
(`username-unread`); an item without a username, with an empty one (the
catalog's `empty` flag) or whose username the user excluded is not read and does
not count. Not covered: an email username's local part shown alone (the address
itself is already `[email]`), a username in the origin, such as a personal
subdomain, the usernames of items on a connection that could not answer, and the
sign-in entry pages of [ADR 0031](adr/0031-sign-in-entry-pages.md). Known
limits: a username that is also a word in the page's path or its form controls,
such as `admin` or `login`, keeps that page from being sent (`username-shown`),
so such a site gets no recipe; on a judged page, a formless control naming the
username, such as an account-menu button beside a header search field, refuses
the judge (`not-sent` with `username-shown`), and the login then settles
`unknown`; and the three-character minimum counts after a leading `@`, so
shorter usernames, two-character CJK names included, are not hidden. The
usernames are never sent or logged
(`apps/extension/src/observation/usernames.ts`). On the page shown after
sign-in, which the completion judge observes, the owner chose on 2026-10-12 to
hide every number instead: each number, whatever its length or script, with
digit groups joined by `.`, `,` or `'`, becomes one `[number]`
(`保有ポイント 1,234pt` becomes `保有ポイント [number]pt`), because balances and
points appear in any form and judging the sign-in needs none of them. Numerals
written as letters, such as most kanji, stay. That page also carries
`headerText` ([ADR 0029](adr/0029-local-sign-in-state.md)): the visible text of
each outermost `header`, `nav`, banner and navigation landmark in document
order, redacted the same way, with usernames hidden as above, and cut at 1,000
characters. No other page carries it. While that page has an open modal dialog
(a shown element with `aria-modal="true"` and the role `dialog` or
`alertdialog`, or a `<dialog>` opened with `showModal()`), an
`aria-hidden="true"` or `inert` element beside the dialog or one of its
ancestors, as modal libraries mark the page behind, no longer hides what it
holds: the description carries that page's header text, headings, fields and
possible markers, with the modal's controls ranked right after the header's, and
E2 reads the header the same way (ADR 0029, 2026-10-13). An element the site hid
at that level for another reason, such as a closed drawer, is read too. That
page, when it shows a code field, also carries `nearCode`: up to three short
texts near the first one, such as a sentence naming an authenticator app outside
the code form, or a sentence farther away that states that a code was sent
([amendment of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-sentence-far-from-the-codes-field)),
redacted the same way, with live regions, error messages,
controls, labels, links and headings left out
([ADR 0027](adr/0027-per-account-login-routes.md#implementation-choices);
a label that belongs to no control gives only a sentence that states that the
code was sent,
[amendment of 2026-12-31](adr/0027-per-account-login-routes.md#amendment-2026-12-31-a-label-that-belongs-to-no-control);
a text beside other elements in one parent counts only when it states that the
code was sent and nothing else names its source,
[amendment of 2026-12-25](adr/0027-per-account-login-routes.md#amendment-2026-12-25-a-sentence-beside-other-elements-in-the-same-parent)).
Beside a plain text or number input that only the judge may name, the page's
only one or the only one labelled as a code, `nearCode` holds at most a text
that says that a code was sent. Without a code field, it carries `nearButtons`
instead: up to three such texts near its buttons, read inside an open modal that
holds one or else the first shown main landmark, and never in the header or
navigation, so the judge can tell that a button labelled only "Verify" starts a
security-key check. The description of a login page carries `nearButtons` only
for the service to find a sign-in button that names no provider: up to three of
the page's sentences about its buttons or an organisation's sign-in, their
numbers hidden
([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-button-that-names-no-provider)).
On a signed-in page, a polite live region without a role of its own that holds
one of those buttons, the modal or main itself or a region inside it, is read as
any other part of the page; every other live region is still left out. Login
pages keep the four-digit rule, since hints such as `4 digits` help map fields.
When a login page already shows a chosen account and offers a button or link to
use another one, the generation role may name it as the plan's `accountSwitch`;
it must be an observed button or link that the plan neither fills nor uses as
its action. The generated recipe keeps the first switch a page names that no
step clicks and that is not the passkey button, a handler's element, the
rejection or a signed-in marker. Only links inside the login form are observed,
so a switch link outside it is not named. A button whose text a link elsewhere
on the page shows too, and a button that would submit a form, are never clicked
as a switch; the attempt then ends `wrong-account`. Locating links by text means
in-form links without an `id`, `name` or `data-testid` are now observed as well,
with their redacted labels, and a switch link's redacted rendered text is stored
in the recipe. Model output must pass structural and semantic checks on the
server and again locally. Screenshot, audio and video collection are deferred. A
provider's multimodal support does not enable these inputs without a separate
privacy/evaluation gate.

Use a cached compatible recipe first. On structural mismatch, the page is sent
for repair, which adds a layout or, for a page whose kind changed, replaces the
recipe, once a UTC day per recipe and device within the daily spend limit
([ADR 0041](adr/0041-repair-stale-recipes.md); implemented on a branch). Wrong
credentials, MFA, network errors, and account lockout do not trigger endless
relearning or reset submission limits. Inference can abstain, refuse, time out,
or return invalid output; all have explicit local outcomes. Never automatically
fall back to another provider or model, except that a refused request asks the
owner's next configured model, failed fast mode the same model at the standard
speed, and a timed-out call at the standard speed the same model once more (ADR
0014). Compatible local recipes continue working when
inference is unavailable or its spending cap is reached.

### Page paths recipes cannot name

Recipe steps, markers and page descriptions name a page by its exact canonical
path (`loginPathSchema` in `packages/contracts/src/login/targets.ts`), so Pateat
neither describes nor runs a recipe on a page whose path:

- is longer than 300 characters once percent-encoded and with token-like
  segments replaced by `[id]`
  ([ADR 0039](adr/0039-redacted-token-path-segments.md)), which non-ASCII paths
  reach early: each Japanese character takes nine, so a path of 34 of them
  exceeds it;
- starts with `//`, such as `https://example.com//login`.

Such a page is not sent for generation and is logged as `unsupported-page`.

### What recipe generation does not handle

Observed in the code on 2026-10-17 (agent reading, local tests only); each case
ends as stated, never as a guessed recipe:

- A path the recipe contract refuses is never sent (see
  [Page paths recipes cannot name](#page-paths-recipes-cannot-name)).
- Only `h1` to `h3` elements are sent as headings; `h4` to `h6` and
  `role="heading"` are not.
- A canvas or `contenteditable` element used as a sign-in field is not
  described, so such a page has no field to map.
- Every form with a field counts toward the 48 candidates, not only the login
  form, so a page with a long unrelated form beside a login form ends
  `too-many-candidates`.
- A described page can still be larger than the 64 KiB a role sends
  (`input-too-large`, checked before any model call) while it passes the
  request's 128 KiB body limit, as 48 candidates with long Japanese labels,
  descriptions and placeholders do. The extension does not trim such a page.
- Redaction does not catch every personal value in a login page's text (a
  signed-in page hides every number): an address written with spaces around `@`
  or as `[at]`, digits of other scripts such as `٤٥٦٧`, digit runs shorter than
  four (only the `1234` and `5678` of `090-1234-5678` become `[number]`) and
  token-like text outside the path are sent as shown, unless they are a matching
  item's username.
- The local plan check does not compare the action's `advance` or `submit` with
  the slots the plan fills, so a password page answered with `advance` waits for
  a next page
  ([ADR 0018](adr/0018-recipe-generation-route.md#continuing-after-an-advance))
  instead of the judge, and an identifier-only page answered with `submit`
  cannot be continued.
- An alternative identifier set
  ([ADR 0027](adr/0027-per-account-login-routes.md)) in another form than the
  main set is not refused locally; only the prompt forbids it.
- A model answer that ends at the output token limit is `truncated` even when
  its JSON is complete, and the paid answer is dropped.
- The service passes no abort signal to the model call, so a device that stops
  waiting or disconnects does not end it; the call is charged and logged as
  usual.
- A button a page shows only after a value is typed is not described, because
  Pateat never types a placeholder value into a page to reveal it (owner,
  2026-10-23 11:25 UTC: "let's not enter placeholder values for now", as a page
  may change when a username is typed; reconsidered only when a site cannot be
  handled otherwise). Such a form is submitted only as
  [ADR 0064](adr/0064-enter-in-a-form-without-a-button.md) does, so one whose
  shown button is not a submit button is not submitted.

## Existing passkeys

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Register the MAIN-world bridge at document start without waiting for remote
configuration. Relay permitted WebAuthn requests to local signing code, then
return standards-compatible assertions. Validate challenge, RP ID, origin,
allowed credential IDs, userHandle, algorithm, signature encoding, backup flags,
counter behavior, cancellation and timeout. Implement existing-key assertions
first, with counter-zero keys only; registration and nonzero-counter writeback
are deferred. Preserve ordinary browser behavior for excluded requests.

Mediation must preserve native admission checks: secure context, effective
publickey-credentials-get Permissions Policy, ancestor/top-origin identity,
public-suffix-aware RP ID validation, and correct clientDataJSON crossOrigin/
topOrigin values. Origin suffix matching alone is insufficient. Start with
top-level same-origin ceremonies; fail closed on cross-origin or opaque cases
until those checks and vectors are implemented. An authorized login origin
embedded under an unrelated top-level site is not automatically authorized.

UV is not synonymous with biometrics. Owning a software key makes flag/signature
construction possible, but setting UV/UP without the required ceremony is not
standards-compliant verification. The owner nevertheless chose to set both flags
on every claimed request; describe this as a deliberate deviation, never as
verification, and keep the flags behind a policy a later per-site setting can
change. Hardware-bound keys cannot be unlocked merely by changing flags.
Pateat's wrapper stays outside wrappers that other providers, including the
official Bitwarden extension, install by assigning `get` or `create`, so it
answers claimed requests first. A top document's conditional request goes to the
login runtime, which answers it only through a login of that document and
otherwise hands it on, or withholds it after that login signed in
([ADR 0034](adr/0034-answer-page-passkey-requests.md)). The one exception is a
conditional request that names its credentials on a path where no recipe starts,
less than `PERSON_STEP_MS` (60 seconds) after the person's own sign-in step, on
that page or the page right after it. The top document's content script reports
that step (`login.document.person-step`, its path only) on the person's own
input that sends a form holding a shown identifier or password input with a
value: a trusted Enter keydown in one of its inputs outside an input method's
composition, or a trusted click whose composed path holds its submit button. It
reads no `submit` event, since a page's own `requestSubmit` fires a trusted one;
a page that places its own submit button under the person's click, and any form
with an email field, such as a newsletter's, still count. The worker keeps the
latest per tab and origin in memory, and the request must come from that
document on another path or from the tab's next top document of the origin. Once
its page announced with no sign-in, or at the three-second bound, and no login
of its tab runs or is watched, it is answered with the one vault passkey it
names, which uses the step up. It is handed on when several passkeys or none are
named, for an unread item or a nonzero counter, on a paused site, one that asks
every time or the relogin guard holds, and on a re-verification after Pateat's
login or its own passkey sign-in in the tab (ADR 0034 amendment of 2026-11-17,
the owner's decision; its details are the agent's). A login that stops before
its item's missing password answers its document's waiting request at its stop,
also one made after its first submission
([ADR 0036](adr/0036-passkey-after-the-identifier.md)). Real-extension
coexistence requires separate compatibility tests.

A modal request that names its credentials after the tab's confirmed login is a
re-verification
([ADR 0035 amendment of 2026-12-30](adr/0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)).
`decideReverification` (`login/runtime/passkey-reverify.ts`) has it answered
with the one passkey it names of the item that signed in, and only right after a
press on the page. It hands the request on where the page or the one before it
may move money, or where the page before is not known; after Pateat's own press
a page before does not count once a link on it was followed. With each modal
request the relay sends the page's path and what the page says of money
(`moneySigns`, `page/money.ts`): whether it shows or asks for an amount, and
digests of the title's parts, headings and buttons that name a transfer, an
order or the like. The pages before come from the login content script: in a tab
with a login of Pateat's, the answer to `login.document.ready` says `pageMoney`,
and the top document then reports the same of each path it shows, and whether
something was pressed on it (`login.document.page-money`,
`login/content-page-money.ts`), to the store in `login/page-money.ts`. A page
left without a press passes on what came before it. So does one whose headings
have such a word while it shows no amount and nothing to send or press
(`offers`), as a home page. As the login does a step, the store keeps what its
page says (`loginActed`): such words name the site, not a transfer. The path,
the login and the store are read again after the signature.

Once a login sent a credential, while it runs and for its second factor right
after it, `leftLogin` hands on a request from another page than the one it last
did a step on, if something was pressed on a page between the two and the page
asks for an amount or names a money's move in a heading or button, as the
login's pages did not. Without a press the site itself led there, as to its
second factor.

Chrome Immediate UI requests (`uiMode: "immediate"`) are answered like modal
requests, chooser window and 10-second limit included
([ADR 0052](adr/0052-immediate-ui-stored-passkeys.md)). Where Chrome's guide
says it rejects one (no user gesture, a nonempty allow list, incognito) Pateat
delegates. Installed-Chrome behavior is not verified.

The bridge, admission rules, assertion format and unattended presence and
verification policy are in [ADR 0007](adr/0007-existing-passkey-assertions.md).
Like the official Bitwarden client, passkey requests search every live login
item by RP ID rather than by saved URI; a site default only chooses among
several matches. The crypto Worker reads passkey metadata from both legacy
field-encrypted items and admitted sealed-blob items. A sealed blob keeps its
passkeys inside its authenticated envelope, so its metadata must be decrypted
before deciding whether it holds any; legacy items without an encrypted passkey
list are skipped. The same rule applies when listing an item's RP IDs for
related origin requests. Every build registers the bridge on top-level
`https://*/*` documents, and production also on `http://localhost/*` as
Bitwarden does ([ADR 0050](adr/0050-http-pages-for-http-items.md)):
`passkey-main.js` in the MAIN world and `passkey-isolated.js` in the isolated
world, both at document start, under the install-time access of
[ADR 0009](adr/0009-install-time-https-site-access.md). The background answers
them from the vault-backed passkey source, which applies the item selection. The
crypto Worker signs with the stored vault passkey, keeping the private key
inside the Worker and signing only zero-counter assertion data for that
credential's RP ID. The probe build adds `http://localhost/*` scripts and a
synthetic test-vector key for that origin.

Some sites offer a passkey only where the browser has a platform authenticator.
Where Chrome says that it has none, the
[page script](../apps/extension/src/passkeys/platform.ts) of every build asks
the background, and says that there is one if Pateat
[takes](../apps/extension/src/passkeys/platform-answer.ts) the site's passkey
requests: a vault is connected, open or locked, and the site is not left to the
browser. It covers `isUserVerifyingPlatformAuthenticatorAvailable()` and the two
matching client capabilities. The answer never depends on what the vault holds.
A page that asks neither, or a browser with a platform authenticator, causes no
message
([ADR 0007](adr/0007-existing-passkey-assertions.md#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30)).

When several signable passkeys match and none is the site default, the
background opens the chooser window `passkey-picker.html`
([ADR 0021](adr/0021-account-choice-outside-settings.md)) with
`chrome.windows.create`. It shows only item names, passkey user names and
connection labels: under "Log in to" the site's host, each passkey as its user
name over its item and connection, with the site default marked **Default**,
unless the default counts as unset: on a paused site, where the window says
automatic login is paused, and on one that asks every time after a one-time pick
(ADR 0062, ADR 0063). The background answers its messages only from that page,
for the request token in its URL and from the window it opened, and keeps the
worker alive while the window waits. Choosing signs with that passkey; a ticked
checkbox then saves it as the origin's site default. When the request's wait
runs out first, the window closes and the request fails with `NotAllowedError`,
as Chrome's own prompt does. Any other ending delegates to the browser. A
settings change, such as a sync, leaves the window open; after a choice the
passkey is looked up again and used only if the current settings still offer it.
A request the person starts on such a site opens the window even for one match
or a site default, with none preselected and the checkbox unticked; where the
window cannot open it is handed on as `paused` or `default-unset`, never signed
unasked. A running login's own requests never open it (below).

A discoverable request the person's click made, that waits for no autofill
choice, also opens the window instead of signing with the site default when the
top page shows another matching account
([ADR 0028 amendment of 2026-11-17](adr/0028-account-chooser-login-pages.md#amendment-2026-11-17-a-passkey-request-on-a-page-that-shows-another-account)).
`passkey-isolated.js` reads, as the request comes, the rendered text of the form
holding the focused element (else the only shown form) and the first headings,
never the header, navigation, footer, frames, outputs, live regions, editable
text or input values, and nothing while the page shows a field to type text into
outside its header and navigation (`shownPasskeyAccount`). Exactly one unmasked
email address there goes with the request. The document's first address found is
kept and goes again with each later such request of the document, never read
again, so a click after a closed chooser is held to it and the page cannot try
another. The background compares it, ignoring case, with each matching item's
login username (read from the crypto Worker as ADR 0080 reads it, where the
settings let the username be filled) and the user name stored with its passkey.
When it fits an item other than the default, and no passkey of the default, the
window lists the fitting passkeys first, then the default; where it cannot open,
the request is handed on as `page-account`. The address and usernames stay in
the extension; `passkey.request` logs only `pageAccount`. The order is: a
running login of the request's origin; then a request's list of credentials;
then a site whose default counts as unset; then the page's display; then the
site default. A moved login (below) takes the site default's place in the last
four: a list naming only other items' passkeys is handed on as
`login-item-no-credential`; a site whose default counts as unset opens the
window with the moved login's passkeys first; the page's display, when the
address fits a matching item and no passkey of the moved login's item, opens it
with the fitting passkeys first, then the moved login's, then the rest, handed
on as `page-account` where it cannot open; otherwise the moved login's item
answers.

The bridge also wraps `navigator.credentials.create`, but only to refuse one
kind of registration
([ADR 0007](adr/0007-existing-passkey-assertions.md#registration-after-a-sign-in)).
A top document's public-key registration with a non-empty `excludeCredentials`
is checked by the background; every other one goes to the browser at once. The
background keeps, per tab in session storage, Pateat's latest sign-ins: each
assertion it returned (origin and RP ID), each login that reached signed in on
any route (origin) and each step of a login that may have sent a credential
(origin, marked `sent`; amended 2026-12-25), at most four per tab for the latest
64 tabs, forgotten when the tab closes and moved to the new tab ID when Chrome
discards the tab (ADR 0021 D). Only a `conditional` request, Chrome's automatic
passkey upgrade, can be refused; any other one, such as a security key the
person adds from account settings, goes to the browser as `modal` (amended
2026-11-24, [#1799](https://github.com/risu729/pateat/issues/1799)). Within five
minutes of such a sign-in to the request's RP ID in that tab, a conditional
request whose `excludeCredentials` lists a passkey Pateat could sign with there,
found by the same lookup a sign-in uses, is refused with `NotAllowedError`, as
Chrome answers when its own prompt is dismissed. Anything else, including a
locked vault or a failed lookup, hands the request on. It never writes to the
vault and is not passkey registration.

While a login is running, a request from its tab and top-level origin is
answered with that login's own vault item only, never the site default or the
chooser ([ADR 0027](adr/0027-per-account-login-routes.md)). A login counts as
running while its stored attempt record for that tab and origin is neither
`authenticated` nor `blocked`, its result has not settled as unknown since it
last moved on, and it is not `watching`. The record carries that settled mark,
so the rule holds the same after a worker restart, and a stored record that
neither ends, settles nor resumes keeps scoping its tab and origin to the same
item until the tab closes. When that item holds no single signable match, or its
search is incomplete, the request is delegated, so Pateat never signs in as
another account. Looking up that running login, including waiting for its
records to load after a worker restart, counts against the request's own
10-second budget. A page cancellation or a settings change also ends that wait
and releases the request's vault hold; a lookup that finishes later cannot
continue to signing. The separate lookup for the value-free request report does
not delay or change the answer.

When no login runs on the request's origin, a running top-level login whose tab
moved to that page answers its request that waits for no autofill choice the
same way, with its own item
([ADR 0036 amendment of 2026-11-17](adr/0036-passkey-after-the-identifier.md#amendment-a-login-that-moved-answers-the-passkey-request-there-2026-11-17),
`movedLogin`): the page may hold the login for a passkey (`passkeyPageFits`: the
request came at most 30 seconds after the login's last effect step, or within 30
seconds of the holding page's earlier request or of an answer given there
since), and the page is another origin of the login's site or the request's RP
ID is one the login's origin may use, by itself or by the RP's list (ADR 0084),
read only when the login's item holds a passkey of that RP ID. On another origin
of the site, or for an RP ID the login's origin may use by itself, an item
without a passkey the request accepts hands the request on
(`login-item-no-credential`); on another site such an item fetches no list and
the request is no moved login's, so the rules as without a login apply. Only a
login still running counts, not one that ended, settled, is watched or only
fills: that is a page that asks as it loads, while the login still checks the
page it moved to (a few seconds, after which a page showing nothing of a sign-in
ends it `left-origin`); a request during that check holds the login on the page.
`conditional` requests still wait for their own document's login. The order
above holds it to a site whose default counts as unset and to the page's
display, so a moved login never signs in as another account than the page shows.
`passkey.request` logs `movedLogin` for such a request.

### Passkey requests Pateat hands on or answers differently

These follow from the rules above and are not planned work. Each one either
hands the request to the browser, and so to any other passkey provider, or
answers it where the browser's own handling would differ.

- **Where the bridge runs.** The production build wraps `navigator.credentials`
  only in top-level `https:` and `http://localhost` documents
  ([ADR 0050](adr/0050-http-pages-for-http-items.md)). Requests from frames,
  from other loopback hosts such as `127.0.0.1` and calls made straight to
  `CredentialsContainer.prototype.get` or `create` never reach Pateat.
- **Requests handed on before any vault search.** Besides the
  [admission](adr/0007-existing-passkey-assertions.md#admission) bounds, the
  whole request goes to the browser when an allowed credential ID is longer than
  1,023 bytes, when the origin's host has a character outside a canonical domain
  (such as `_`), when `rpId: "localhost"` comes from a subdomain of `localhost`,
  when the options also name another credential type, even as `password: false`,
  or when one document already has 4 requests in flight or all documents 32
  (logged as `busy`). An allow list whose entries name only `hybrid` among their
  transports is still answered.
- **Vault items that block a single match.** For one RP ID, an item whose stored
  passkeys include one for that RP ID that Pateat cannot read is unavailable: an
  item with more than one passkey, a key other than ECDSA P-256, a discoverable
  passkey without a user handle, or a credential ID, user handle or counter in a
  form Bitwarden does not write. An item whose passkeys cannot be decrypted at
  all is unavailable for every RP ID, since its RP ID is unknown. Such an item
  makes the search incomplete, so only the site default answers for the
  requested RP ID and every other request is handed on as `vault-incomplete`,
  even one whose allow list does not name that item. A request on a site whose
  default counts as unset (ADR 0062, ADR 0063) opens the chooser even for the
  site default, so it is handed on too. A passkey stored with an RP ID in
  uppercase, Unicode or with a trailing dot never matches a request and is
  skipped.
- **Nonzero counters.** A passkey with a nonzero counter is never offered or
  signed. If the site default's passkey has one, the request is handed on even
  when another match could sign; two matches of which only one can sign are
  handed on as `ambiguous-credential` rather than signed with that one.
- **Extensions and timing.** Client extension results are always empty, so a
  site that asks for `prf` or `largeBlob` gets no output, and one that asks for
  `appid` gets no `appid` result. The page's `timeout` only bounds the chooser
  window; the lookup and signing keep Pateat's own 10-second budget, so an
  answer can come after the point where the browser's own request would have
  timed out.
- **Concurrency.** The browser refuses a second modal request while one is
  pending; Pateat can answer several at once, up to the per-document limit.
- **Visibility to the page.** The bridge carries the request and the assertion
  as `window` messages of the page, so every `message` listener in the top
  document, including third-party scripts, can read the challenge, the listed
  credential IDs and the returned assertion. The browser returns a credential
  only to the caller.
- **Back/forward cache.** Leaving the page cancels Pateat's work on its pending
  requests. When the page is restored from the cache, a request that was waiting
  falls back to the browser's own `get`, which may show the browser's prompt.
- **Chooser window.** Ticking "make default" saves nothing while any Pateat
  login runs, and the window does not say so. If the service worker restarts
  while the window is open, the window shows that the request ended and the
  page's request goes to the browser.
- **Registration refusal.** A Pateat login on `https://example.com` does not
  count as a sign-in for a registration whose RP ID is `login.example.com`,
  because that RP ID does not cover the login's origin; such a registration is
  handed on. So is one a site starts before a login through an identity provider
  or a mailed sign-in link is confirmed, or more than five minutes after the
  last credential Pateat sent, as when the person approves the login on a phone
  late.

## Minimal service

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Use one optional Cloudflare Worker and D1 for private settings/recipe revisions
and inference. Do not add queues, further Durable Objects, browser rendering,
vector search, or an agent framework without a demonstrated need. The one
Durable Object, `CodeWaits` (one per owner, SQLite storage), holds a login's
wait for a code or sign-in link sent to the person and answers the extension's
held request when one arrives
([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md)); a value is kept
only encrypted to the wait's key and never reaches D1. fumi, the owner's mail
and SMS archive, offers it each mail or SMS that carries a code or sign-in link
through the Worker's `FumiOffer` entrypoint, which answers only fumi's Worker,
over a Service Binding: the owner `FUMI_OWNER_ID` (an optional secret; unset,
`FumiOffer` takes nothing) names gets them, and a mail of another domain or an
SMS that names the site only in words is matched by a model check (Clef first,
then Claude) that sees the site, the title, the sender and the text with every
code and link masked, within at most 3,500 ms of fumi's 5,000; a `yes` that
comes later still gives the code to its wait
([API](../services/api/README.md#fumioffer)). The object also keeps the sign-ins
devices reported in the last hour, and the `FumiLoginNotice` entrypoint closes a
site's sign-in notice that one of them explains
([ADR 0095](adr/0095-close-notices-of-own-sign-ins.md)). Lustret forwards the
device requests of Pateat in its managed browsers to the `ManagedBrowser`
entrypoint the same way ([API](../services/api/README.md#managedbrowser)). Use
bound SQL parameters through the approved Drizzle integration, with Hono for API
routing and middleware. Owner scope, conditional revision writes and D1 batch
behavior remain explicit application responsibilities. The current Worker
implements the sync, pairing and device management routes, the recipe generation
routes of [ADR 0018](adr/0018-recipe-generation-route.md) and a payment page's
card judgement (`POST /v1/card-forms`, ADR 0035 amendment of 2026-12-11) and
choice of a card by its name (`POST /v1/card-choices`, amendment of 2026-12-25),
with their limits and the [ADR 0012](adr/0012-inference-request-log.md) request
log with each request's times, and keeps the result codes devices send for the
first login of each recipe revision
([first login results](#first-login-results-on-the-service)) in
`login_outcomes`, a record of every login
([login records](#login-records-on-the-service)) in `login_timings`, devices'
warning and error log lines ([problem lines](#problem-lines-on-the-service)) in
`problem_log`, each layout's last use in `recipe_layout_uses` and which call
made each part of a recipe in `recipe_unit_sources`
([recipe layouts](#recipe-layouts)), as described in
[its README](../services/api/README.md).

The owner part `codeSenders` holds at most 300 senders and keywords learned for
a site's codes. A sender is `{ site, channel, sender, learnedAt }`: the site's
registrable domain, `email` with the lowercase authenticated domain fumi offers
(the From domain Cloudflare authenticated), or `sms` with the trimmed sender the
phone reported (at most 32 characters), and the ISO 8601 instant it was learned.
A keyword is `{ site, channel, keyword, learnedAt }`: a word that names the site
in a mail's sender or subject, or an SMS's sender or text, NFKC-normalized, 2 to
40 characters, holding a letter and no `[code]` or `[link]`
(`codeKeywordShaped`, ADR 0092 delivery 9); the list is read by that shape
alone. A keyword is learned only when the rule of what is learned takes it
(`codeKeywordAllowed`: at least 3 characters, or 2 in Chinese, Japanese or
Korean writing; shaped like a name; no generic word of the contract's stop
list), and `learnedCodeWaitSenders` leaves out a stored one it no longer takes.
There is one entry per site, channel and sender, ignoring case, and one per
site, channel and keyword after NFKC, ignoring case (`codeSenderKey`);
`learnCodeSender` replaces an entry learned again in place with its new instant
and, past 300 entries or 32 KiB of JSON (`MAX_CODE_SENDERS_BYTES`), drops the
entry learned longest ago, and device sync merges the list entry by entry like
`ssoMappings` and then drops the oldest learned past those caps the same way, so
two devices that each learned some never refuse a merge. An import counts each
changed sender as another setting. The `sent-code` handler learns a sender when
a login completes straight from submitting the code it typed, which matched
through the model check (ADR 0092, deliveries 5 and 6), and with it the keywords
the model named the site by (delivery 9): the service seals which step matched
the source (`via`: `site`, `learned` or `model`) and, with `model`, those
keywords with the value. No settings page shows or edits it.

The owner part `refusedDetailValues`
([ADR 0061 amendment of 2026-12-30](adr/0061-personal-details-during-a-login.md#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link))
names the fields whose value a site refused after a login sent it without a
confirmed link: the site's origin, the vault account, the login item, the kind
of detail, the giving item with its revision date, the field (`identity.phone`
or a custom field's place in the item) and the instant. It never holds the
value, a hash of it, a field's name or the question. There is one entry per
field (`refusedDetailKey`), at most 50 (`MAX_REFUSED_DETAIL_VALUES`); past it
the oldest goes, also after a merge between devices, which works entry by entry.

The owner part `linkSenders`
([ADR 0092 amendment of 2026-12-24](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain))
holds the senders whose sign-in links the person chose to always open, apart
from `codeSenders`, whose entries also let codes skip the model check and let
links lead to the sender's own domain. An entry is `{ site, domain, addedAt }`:
the site's registrable domain, the mail's exact authenticated domain in lower
case, and the instant of the press. There is one per site and domain
(`linkSenderKey`), at most 100 and 16 KiB of JSON (`MAX_LINK_SENDERS`,
`MAX_LINK_SENDERS_BYTES`); past either the oldest choice goes, also after a
merge between devices, which works entry by entry. Only
**Always open from this sender** in the popup adds one, by the choice-only cause
`link-sender`; the settings page's **Sign-in links** section
(`apps/extension/src/options/link-senders.tsx`) lists them and removes one, and
moves focus to the list's heading as the pressed button goes. An import counts
each changed entry as another setting.

The extension's side of a wait (`apps/extension/src/service/code-waits.ts`, used
by the `sent-code` handler) sends only the page's registrable domain (none for
an IP address, `localhost` or a bare public suffix), its title, the channel, the
kind, a code length within the contract's bounds, for a login that starts at a
code page how long ago that page was requested (`sentWithinMs`, at most
`CODE_SENT_GRACE_MS`, 30 seconds; none once the person pressed something in it,
[ADR 0092 amendment of 2026-12-25](adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-code-sent-before-its-wait)),
the site's learned senders and keywords and the public half of a P-256 ECDH key
made for that wait. `learnedCodeWaitSenders` picks a site's senders and keywords
from `codeSenders`, the 20 learned last of each kind and channel; the service
matches the wait with those only
([API](../services/api/README.md#codes-and-links-sent-to-the-person)). A wait
that takes a link also sends the 20 newest domains whose links always open for
the site (`chosenLinkDomains`, as `senders.links`). A held `GET` that answers
`waiting` with a candidate, or with its withdrawal, is told to the login
(`onCandidate`) and asked again at once with the change's number as `seen`, so
the worker stays up on the same held request while the popup asks. The private
key cannot be exported and is kept only in the worker's memory, by wait ID,
never in storage; acknowledging or removing the wait forgets it, and a wait
whose key a restarted worker no longer holds ends `lost`, upon which the caller
removes it. Only each live wait's ID, site, channel and kind, and whether its
value was handed over (`read`, stored before the value is given), are recorded
in `chrome.storage.session` (`pateat.code-waits.v1`), so the login runtime
removes the waits a stopped worker left when it starts (`removeLeftoverCodes`)
and keeps a notice for each that the service had given a code nothing read;
ending a wait without its key sends `DELETE`. The held `GET` is asked again at
once on `waiting`, with a 28-second request bound under Chrome's 30 seconds, and
a `keepAlive` the caller gives keeps the worker up meanwhile; a network failure
or 5xx is retried, at once and then after pauses of 0.5 to 2 seconds that only
spread the attempts, and five in a row end the wait. Only a `waiting` the
service held for at least half its 25 seconds starts that count again, as one
the runtime cut short, such as from an overloaded object, comes back at once. A
wait sends at most two requests for each 25 seconds from its registration to a
minute past its expiry, plus the five failures, and ends `too-many-requests`
past that. While `navigator.onLine` is false it sends nothing and waits for the
`online` event, bounded by the expiry. A `ready` value is opened on the device
and checked against the contract, the wait's kind and, unless the wait is on
`any`, its channel. `recipientFits` compares its recipient with the item's
username after trimming and ignoring case: `fits`, `differs`, or `unknown` when
either is not an email address, such as an SMS's number or a handle; nothing of
the value is logged.

Initial human service authentication uses Cloudflare Access, validated through a
supported integration or verified JWT, not an untrusted email header.
Access-free OIDC/passkey authentication is a later adapter. Self-hosting is the
target, but owner-scoped data allows other operators to serve multiple users
later.

Pairing uses the browser's login session to the service
([ADR 0020](adr/0020-direct-device-pairing.md);
[device enrollment](#device-enrollment)), and credentials expire after 90 days
unused. Store only hashed revocable high-entropy device credentials server-side;
scope every query and write by verified owner/device. CORS is not
authentication. No shared universal credential is shipped in the extension.
Separate Access-protected pairing from device-authenticated API routes: a device
token does not automatically pass an Access gate. Steady-state API access must
not require an interactive Access cookie for each call. Service login does not
authenticate or unlock a vault.

Initial synced settings are server-readable so service login can restore them
without another recovery key. E2EE settings sync is a later option. Provider
sessions, vault values and unlock material remain device-local. Deployment
configuration lives in cloudflare.config.ts and
[GitHub environment variables](delivery.md#production-settings), operator keys
in Worker secrets, and runtime settings/recipes in D1. Use revision-checked
settings updates, explicit conflicts and a durable local last-known-good cache;
stale sync must not silently overwrite newer restrictions. Server revocation
stops server access, not guaranteed erasure of offline cached material.

Claude credentials are per owner
([ADR 0015](adr/0015-per-owner-claude-credentials.md)): the Worker holds only
its OIDC signing key, and D1 holds each owner's Workload Identity Federation
identifiers. A device may hold its own Anthropic API key
([ADR 0040](adr/0040-running-without-the-service.md)): it then makes the model
calls of the generation and judge routes itself, sending the request bodies the
service hands it to Anthropic only, and the service checks and stores the result
as before. The key never reaches the service. A device that unpairs may keep the
synced recipes as its own (`pateat.device-recipes.v1`); logins use them while no
service is paired, and the next full sync after pairing uploads them once before
it pulls. Unpaired with a key, the device runs the same generation and judge
routes (`@pateat/generation`) against that store, its own record of the routes'
limits (`pateat.device-generation.v1`) and its key, and logs nothing.

Version recipes immutably with a current pointer and revocation/tombstones. The
owner revokes a recipe on `/manage`, and the service revokes one unused for 90
days ([service limits](#service-limits)). Sync with conditional reads/cursors
and keep a local durable cache. Validate minimum supported schema, origin scope
and device access; reject stale or incompatible results. Start private per
owner. Public recipe sharing and cross-user learning are deferred to a separate
design.

Stored heads are revalidated on every read. An active head whose document no
longer passes the recipe contract, for example after a contract tightened
without a migration that rewrites it, is read as revoked at its revision (owner,
2026-10-18): the change feed sends `{ recipeId, revision, state: "revoked" }`,
devices that read it drop their copy and move their cursor past it, and
generation and completion treat it as revoked, so a device can generate the
recipe again over it. On the service it stays active, counting toward the recipe
limits, until it is revoked or replaced; an owner at a limit gets `recipe-limit`
for that generation until the web UI revokes it. `GET /manage/api/recipes` lists
it in `unreadable` (`{ recipeId, revision, updatedAt }`) instead of `recipes`,
and the Sites list shows it under Unreadable recipes with Revoke. A head whose
recipe ID or revision itself fails its contract still answers 500.

The extension reads a change page one change at a time
([#959](https://github.com/risu729/pateat/issues/959)). The service deploys from
`main` before an extension is updated, so it can send an active recipe this
build's contracts reject, such as one with a locator a newer build added, or a
change with a field this build does not know. Such a change is left out and the
rest of the page is applied, so recipes written after it, including one just
generated for this device, still reach the cache. The cursor moves past it, and
the device keeps any earlier revision of that recipe it held. The cache records
the build that left a change out (`unreadableBy`); a sync by any other build
reads every head again from cursor 0, keeping the cached recipes meanwhile, so
the recipe arrives once an updated extension can read it; it also replaces the
recovery checkpoint of a walk from the old cursor with one that skips nothing.
`service.sync` counts the changes left out as `unreadable`, at warn. A change is
left out for its recipe's body, its `entryBlock` or another field. A page still
fails as `unexpected-response` when its own fields, a change's `recipeId`,
`revision` or `state`, a recipe's `id` and `revision` matching its change's, or
a tombstone do not read.

Keep provider selection independent of recipe contracts: Claude for bounded
generation and Clef-flash, Clef and Jev for finite choices are evaluation
candidates, not fixed model requirements. Initial inference uses server-held
keys. A future direct adapter keeps a user's key in trusted extension contexts
and out of content scripts.

Expose a simple monetary spending cap and stop new inference after recorded
Pateat usage reaches it. Use returned cost where available; otherwise calculate
an explicitly labeled estimate from usage and versioned prices. This is not an
invoice or strict reservation system: in-flight/concurrent calls may overshoot.
Use a monthly USD limit initially; select the default amount during service
implementation. Timeouts, request limits, bounded retries and sanitized
diagnostics remain necessary.

### Service limits

Implementation module ownership is described in the
[development workflow](development.md#workspace-and-tasks).

Status: implemented, except the recipe byte cap below, which the owner chose on
2026-10-14 (07:56 UTC) and [#550](https://github.com/risu729/pateat/issues/550)
builds. The owner asked on 2026-10-11 for common-sense per-owner limits sized
for their own use; an agent chose the other amounts. Revisit them before the
service is offered to other people.

- Requests. The `OWNER_LIMITER` rate-limit binding allows 120 requests a minute
  per owner on `/v1`, counting all of the owner's paired devices together,
  another 120 for the owner's managed browsers in Lustret (ADR 0093), and 120 a
  minute per verified Access identity on `/manage/api`. The check runs right
  after authentication and before any body is read; a refused request gets 429
  `rate_limited` with `Retry-After: 60`. The hosted limiter is approximate and
  counts per Cloudflare location. `/pair` keeps its own 10 a minute per verified
  Access identity. A login result code is at most 1 KiB, and the service keeps
  one per recipe revision. Recipe generation is also bounded by spend and five
  requests making model calls at a time per owner, a sixth answered `busy`
  ([ADR 0018](adr/0018-recipe-generation-route.md#five-calls-at-a-time)).
- Recipes. An owner holds at most 1,000 active recipes. Creating a recipe or
  republishing a tombstone beyond that answers 409 `recipe_limit`; updating an
  active recipe does not add to the count, and a revocation frees its place.
  Generation answers `unavailable` with `recipe-limit` before any model call
  when a first page would add a recipe, or after the call if the last place was
  taken meanwhile. The service revokes an active recipe unused for 90 days
  (`RECIPE_IDLE_LIMIT_MS`, [ADR 0058](adr/0058-automatic-recipe-removal.md)):
  `last_used_at` on its head is its newest write, or reported started or ended
  login. A device's recipe sync and the `/manage` recipe list each check first
  and revoke at most 50, oldest first, as tombstones written by no device; entry
  recipes and route recipes generated as `confirm` or `unclear`
  ([ADR 0035](adr/0035-page-kinds-per-site.md)), which never start a login, are
  never revoked this way.
- Recipe history. Each recipe keeps its newest 10 revisions; a winning write
  deletes older ones in the same D1 batch, and a revocation keeps only the
  tombstone. Only a page sample and a judgement of a login that ran an older
  revision (ADR 0060) read one. At the 128 KiB body limit this
  bounds an owner's active recipes to about 1.2 GiB; generated recipes are a few
  KiB each. Tombstones are not counted: each is two small rows and one
  change-feed entry.
- Recipe bytes on a device. A device caches the owner's active recipes as one
  `storage.local` value of at most 2 MiB (`MAX_RECIPE_CACHE_BYTES`); a sync page
  that would exceed it is not applied. Serialized, a typical generated recipe
  (email, Next, password, two markers, a TOTP handler) is about 1.1 KiB and an
  account-list recipe with both branches about 2.3 KiB (measured on hand-made
  examples on 2026-10-14, not on the owner's recipes), so 2 MiB holds about
  1,800 of the first or 880 of the second; 1,000 recipes fit only while they
  average 2 KiB or less. The service cap below leaves margin for the cache
  envelope. New recipes may initially overflow a stale cache before later
  shrinking current heads are reached. Bounded lookahead saves removals and
  newer non-growing updates to held recipes, while retaining the applied cursor.
  A separate constant-size checkpoint resumes that walk across syncs and worker
  restarts; pending pages advance the applied cursor only once they fit. Thus a
  settled feed under the service cap can recover without a cache reset, even
  when a freeing head lies beyond one run's 50-page budget. See
  [ADR 0013](adr/0013-service-held-recipes-and-settings.md#amendment-durable-recovery-under-cache-pressure-2026-10-14)
  for write ordering, the fresh retry and the live current-head contract.
- Recipe bytes on the service (implemented,
  [#550](https://github.com/risu729/pateat/issues/550)). The owner chose on
  2026-10-14 (07:56 UTC) a cap of 1.5 MiB on the UTF-8 bytes of an owner's
  active recipe documents, so that they fit a device's 2 MiB with room to spare.
  It applies to creating a recipe and to any update that grows one (continuation
  pages, judge handlers and markers); equal or shrinking updates and revocations
  always pass. Only current active head documents count, excluding tombstones
  and retained historical revisions. The claim SQL checks the UTF-8 byte sum
  atomically with the write. Over the cap, a write answers 409 `recipe_limit`
  and generation answers `unavailable` with `recipe-limit`, the reason the
  extension already handles, and generation refuses before a model call when
  less than 32 KiB of room is left, including continuation and entry generation.
  A judged page keeps its answer when the cap refuses its handler or marker
  write (owner, 2026-10-16): a challenge page still answers `challenge`, and a
  signed-in page of a recipe that already has a marker, or of another origin of
  the site, still answers `signed-in`; the refusal is logged. Only a first
  marker on the recipe's own origin that the cap refuses answers `recipe-limit`.
  The cap and `MAX_RECIPE_CACHE_BYTES` are defined together in the contracts; no
  migration is required.
- Settings. Every live profile's document, composed with the owner's shared
  account bindings, personal-detail links and SSO mappings, is at most 768 KiB
  of UTF-8 JSON, and the body of a settings write at most 776 KiB; every other
  request body stays within 128 KiB. The limit was 120 KiB until 2026-12-31,
  when the owner's document reached 122,615 bytes and one more login stopped
  sync: 200 bindings took 74 KB and 192 site defaults 46 KB, about 370 and 240
  bytes each. At those sizes the 1,000 entries each list may hold take about
  600 KiB, so both lists fill up before the document does. The other limits
  leave room for it: a D1 value holds 2 MB, and the bindings and a profile's own
  parts are two values; a device keeps the settings once and, while an upload is
  on its way, four more copies in the sync base, 3.75 MiB when each is at the
  limit, of the 10 MB `storage.local` beside at most 4 MiB of recipes. A
  settings replacement checks the proposed shared parts with every live profile,
  including profiles that no device uses, and may not grow any composition past
  the limit. A profile already over it, as stored before this check, does not
  block writes that leave it as large or make it smaller. The same composition
  and schema defaults are used for readback and byte validation. The owner
  revision guards the atomic write after that check: concurrent settings writes,
  profile copies, deletions and device assignments make it conflict instead of
  committing a composition checked against old data, and a write whose expected
  revision is not the one read conflicts before writing. A new empty profile
  cannot be larger than the valid selected profile with those shared parts. A
  refused composition answers 413 `settings_limit` without changing settings,
  the revision or the writing device's acknowledgement. Device sync and both
  profile editors retain pending edits and report the size failure; device sync
  retries after entries are reduced. Writes replace the shared parts too:
  omitting `detailLinks`, `ssoMappings`, `codeSenders`, `linkSenders` or
  `refusedDetailValues` clears them rather than retaining earlier entries.
- The inference request log, login result codes and login records are kept one
  year (owner, 2026-10-18). The log's calls are bounded by the $50 daily spend
  limit; requests answered without a call are logged too (owner, 08:04 UTC)
  within the request limit above, the same request answered the same way once in
  10 minutes and at most 500 such rows per owner a UTC day; a repeat login's
  signed-in page is logged as a `sampled` row once in 30 days per recipe and
  branch (owner, 08:05 UTC), outside that daily count; the codes are bounded by
  one per recipe revision and the records by the owner's request limit. The
  owner deletes all three on the web UI's Request log page. Devices are not
  counted: each pairing needs an interactive Access login.

The
[offline synthetic measurement report](research/2026-10-23-synthetic-limits.md)
provides a reproducible UTF-8 serialization check against these configured
limits: a valid wide-marker shape reaches the 1.5 MiB owner byte cap at 710
recipes, whose cache still fits the 2 MiB device cap. It is not hosted
enforcement, storage-quota or performance evidence.

### Unsupported service edge cases

Status: recorded on 2026-10-17 from a reading of the Worker code; none of these
is a planned change. Each is current behavior that the service does not handle.

- Access team change. Owners are keyed by `https://<ACCESS_TEAM_DOMAIN>` and the
  token subject. Moving to another team domain or Zero Trust account maps no
  identity to the old owners: `/manage` shows no devices, the next pairing
  creates a new empty owner, and the old device credentials keep working on
  `/v1`. Nothing migrates identities.
- Clock skew. Access tokens get no leeway: a token whose `iat` or `nbf` is ahead
  of the Worker's clock, or one forwarded in the second before its `exp`, is
  refused with 403 rather than "sign in first".
- Device labels. A label is 1 to 64 UTF-16 code units after trimming, so an
  emoji takes two and a joined emoji sequence more. It needs at least one
  letter, digit, punctuation mark or symbol that shows (default-ignorable
  characters such as the Hangul filler U+3164, and the blank Braille pattern
  U+2800, do not count); with one, format and private-use characters such as the
  zero-width joiner of emoji sequences, the zero-width space and the soft hyphen
  are accepted (owner, 2026-10-23 12:57 UTC). Control characters, lone
  surrogates, line and paragraph separators and text-direction marks are refused
  (`deviceLabelSchema` in `packages/contracts/src/pairing.ts`). The settings
  page answers a name with nothing that shows with "Enter a device name.".
- Upper-case IDs. Device IDs in management paths are compared exactly, so
  `/manage/api/devices/<ID in upper case>/revoke` answers 404 for an existing
  device.
- Unaddressable recipe IDs. The recipe ID contract accepts `.`, `..`, `generate`
  and `logout`, but none can be written or revoked: URL normalization turns
  `/v1/recipes/.` and `/v1/recipes/..` (also percent-encoded) into other paths,
  and `PUT /v1/recipes/generate` and `PUT /v1/recipes/logout` are the generation
  and logout routes' 405
  ([ADR 0063](adr/0063-switch-accounts-from-the-popup.md)).
- Tombstones. Revoked recipes keep their head and tombstone forever. A device
  can create and revoke recipes in a loop within the request limit, and every
  new device downloads all tombstones on its first sync;
  `GET /manage/api/recipes` returns every head in one unpaginated answer.
- One invalid stored head. A recipe document that no longer validates is read as
  revoked (see above), but a head whose recipe ID or revision fails its contract
  still makes its change-feed page and the web UI's recipe list answer 500 on
  every retry, and devices cannot move their cursor past it. A direct database
  edit, or a change to the recipe ID or revision contracts without a migration,
  can produce one.
- Requests without limits. `OWNER_LIMITER` runs after authentication, so `/v1`
  requests with unknown credentials are not limited by the Worker; owner pages,
  their assets and `/pair/signed-in` have no per-identity limit either.
- Strict request shapes. Paths match exactly: a trailing slash, another letter
  case or an unknown path under `/manage` answers the JSON 404 `not_found`, not
  an HTML page. The change feed refuses any query parameter but `after` and
  `limit` with 400, and a cursor above the owner's newest change answers an
  empty, complete page. `Authorization` must be `Bearer` in any letter case, one
  space and the credential. A misconfigured `ACCESS_AUD` (for example with stray
  whitespace) refuses every token with 403.

### Device enrollment

Status: direct pairing ([ADR 0020](adr/0020-direct-device-pairing.md)) is
implemented and tested locally, including in bundled Chromium against the built
Worker behind a synthetic Access stand-in. It has not yet paired installed
Chrome with the deployed service. It replaced the typed-code flow, which the
owner had used to pair a real Chrome through Access on 2026-10-11. Pairing uses
the owner's login session once; steady-state API calls carry no cookie.

- Route families. One Access application covers the whole service host, so a new
  route is protected by default (owner decision, 2026-10-11). A second, more
  specific Access application with a Bypass policy exempts the paths that cannot
  pass an interactive login: the `/v1` sync routes, which accept only device
  credentials; `/health`; and the two `/.well-known` issuer routes that
  Anthropic fetches anonymously. The Worker verifies the
  `Cf-Access-Jwt-Assertion` JWT itself: signature against the team JWKS,
  configured audience tag and issuer, and expiry. It never trusts the plain
  identity headers. The owner key is the issuer plus the token subject, not the
  email address. The runtime's `ctx.access` cannot replace this check: Static
  Assets put a router Worker in front that does not pass it on (owner agreed to
  keep this verification, 2026-12-10 05:25 UTC;
  [research](research/2026-12-10-workers-ctx-access.md)). Verification uses
  Hono's JWT utility with the team JWKS, allowing only RS256; Hono's JWK
  middleware reads only `Bearer` values, and a dedicated JWT library would need
  its own owner decision. Tokens without an expiry or a user subject, such as
  service tokens, are refused. The public keys are edge-cached for five minutes,
  so a rotated key may be refused briefly. When they cannot be fetched (an
  error, an answer that is not a key set, or no answer within five seconds), the
  request fails as an outage (owner pages 503 asking to try again later, JSON
  routes 503 `access_keys_unavailable`) rather than as a refused sign-in; the
  extension's settings page and the web UI ask to try again later.
- Pairing. **Pair this device** on the settings page asks for site access to the
  service, then the extension's background service worker sends one `POST /pair`
  with the device label ([device labels](#unsupported-service-edge-cases)),
  `credentials: "include"`, `redirect: "manual"` and
  `X-Requested-With: XMLHttpRequest`, so the browser's Access session travels
  with it. The route sits behind the same host-wide Access application as
  management; the Worker verifies its `ACCESS_AUD` token
  ([ADR 0030 amendment](adr/0030-pairing-without-warp.md#2026-11-07-amendment-one-access-application))
  and requires `Origin: chrome-extension://<id>` for an ID in
  `PAIRING_EXTENSION_IDS`, which lists Pateat's manifest-pinned production ID.
  It then limits pairing per identity, creates the owner on first pairing and
  the device, and answers the credential once; only its hash is stored. The
  background writes the credential straight into trusted extension storage; it
  never reaches the settings page. The Worker sends no CORS headers, so no web
  page can read the answer, and pages cannot set an extension `Origin`. An
  Access redirect, a `401`, or a response that is not JSON, such as the Access
  login page, means "sign in first"; a non-JSON `429` or `5xx`, such as a
  Cloudflare edge error page, counts as rate limiting or an unexpected failure
  instead. On "sign in first" the settings page opens `<service>/pair/signed-in`
  in a new tab once per click, where Access signs the browser in and the page
  asks the user to return; it retries once when it is shown or focused again,
  and offers **Try again** and **Open sign-in page**. Editing the address or
  device name, also while a request runs or the tab opens, drops that retry and
  both buttons, and a request answered after an edit opens no tab (owner,
  2026-10-23 12:59 UTC). A refused sign-in, an unlisted extension ID, a service
  without pairing settings and a service that could not fetch Access's signing
  keys each have their own message. Before sending, the form checks every field
  at once: each invalid one is marked (`aria-invalid`) with its own error under
  the fields, and the first invalid one takes focus.
- Profile choice. An owner's later pairing must name a settings profile: without
  one the Worker answers 409 `profile_required` with the owner's profiles, and
  the settings page asks which one the device uses or offers a new one named
  after the device ([ADR 0076](adr/0076-settings-profiles-delivered.md)). A new
  profile takes the device's exclusions and saved accounts at its first sync.
  When an existing profile would replace ones the device holds, the page shows
  their counts first, with **Pair and replace**,
  **Create a new profile instead** and **Back**. A chosen profile deleted
  meanwhile (`profile_not_found`) or a taken name (`profile_name_taken`) is
  answered with the profiles again. A missing choice or new-profile name is
  marked like the other fields, and editing the address or device name closes
  the warning.
- Lifetime and recovery. A credential expires once it has gone unused for 90
  days, and each authenticated use renews it; there is no absolute lifetime and
  no rotation (owner decision, 2026-10-11). The service records a device's last
  use at most once a day with a conditional update, so the recorded time can lag
  by up to a day and a device can expire up to a day before 90 days of real
  non-use. An expired credential gets 401 `device_expired`, which the extension
  handles like a revoked device: it stops syncing and asks for a new pairing. A
  revoked device keeps getting `device_revoked`. The Access-protected management
  page lists the owner's devices with their last use, marks expired ones, and
  revokes devices; a device can revoke itself on sign-out. A lost device is
  revoked from another Access login and a replacement pairs again. Revocation
  stops later requests; a request already authenticated may still complete. It
  stops service access only and neither erases offline caches nor touches any
  vault.

Local tests cover the token's signature, issuer, audience, expiry and subject
checks; the pairing route's Origin list, body validation, per-identity limit,
missing CORS headers and concurrent first pairings; the extension transport's
mapping of redirects, login pages and error codes; the background's storage of
the credential; the settings page's sign-in tab, retry and messages; and, in
bundled Chromium with the production build, a pairing whose request came from
the background with the session cookie and the extension `Origin`, followed by
cookie-free `/v1` sync. Cross-owner management, self-revocation and credential
idle expiry with its daily renewal are covered as well. The browser test's
Access stand-in does not model Access's own `401`, denial page or cookie
validation; only the transport unit tests' synthetic responses cover those. JWT
verification worked against the real Access application when the owner paired
with the typed code on 2026-10-11. Credential idle expiry has local tests only
so far.

### Sync cases Pateat does not handle

Status: current behavior, read from the code on 2026-10-23; no fix is planned
for any of these yet. Each says what a device does and how to recover.

- A service database restored to an earlier point. A device keeps its recipe
  cursor, and the service answers a cursor past its newest change with an empty,
  complete page. So the device skips every recipe change whose sequence number
  is not past its cursor, for good unless that recipe is written again, and
  keeps cached recipes that the restore removed. While the service's settings
  revision is below the device's stored base, settings merge without a base and
  nothing is removed; once other writes pass that revision, the stored base
  applies again and the device removes every entry the restore dropped
  ([plan](plan.md#service-sync-progress)). Disconnecting and pairing each device
  again recovers recipes, since a new pairing starts from an empty cache; it
  does not recover settings, because local settings stay and the new pairing
  merges them without a base as well.
- An extension built before the service, whose contracts reject a settings
  document the service sends. Settings sync stops at it until the extension is
  updated. A recipe it cannot read no longer stops recipe sync: that change is
  left out until an update ([minimal service](#minimal-service)).
- Sync records that a new build cannot read after an extension update, or an
  older build after a downgrade (such as a cache with `unreadableBy`). The
  recipe cache is discarded and synced again from the start, and each recipe is
  found only once its page arrives. The settings base is discarded too, so the
  next merge has none: an entry that the service or another device removed since
  this device last synced comes back from this device, and one this device
  removed comes back from the service. An unreadable pairing record instead
  stops sync until the device is forgotten and paired again.
- An upload that commits on the service after its request timed out (15 s). If
  the next sync already treated it as not committed, it merges against the base
  before it; the late write's entries then read as changes on the service, so it
  can put back a value the person changed since or remove one the person added
  since, until the next write of that entry. A device's first sync, which has no
  base to record its pending upload beside, has the same gap when its upload's
  answer is lost. So has a download whose final base was lost when more than 16
  local changes followed it, since the local change history no longer shows that
  write.
- A sync whose last attempt wrote nothing locally, because local settings
  already matched the merge, and whose base record at its end was lost (a
  storage failure or a stopped service worker). The base then misses changes
  both sides made the same way, as when two devices added the same entry or the
  person made locally what the service already held, and a person's later
  reversal of such a change on this device reads as no change, so the service's
  value comes back.
- A device credential that could not be written after `POST /pair`. It is kept
  only in the worker's memory and saved on the next request; if the worker stops
  first, it is lost. The device stays active on the service until it is revoked
  on the management page or goes 90 days unused, and pairing again creates a
  second device.
- Failed syncs on the settings page. The page shows only a rejected device,
  recipes or settings that no longer fit, and the time of the last complete
  sync. A sync that keeps failing for another reason (no network, an unexpected
  answer, full extension storage, a login that holds the settings write, a
  backlog over 50 pages, or site access to the service withdrawn) still shows
  the last success. After the first complete sync the page reads this state
  again only when it is reloaded. The diagnostics page warns once the last
  complete sync is more than 24 hours old.

### Owner web UI

Status: design approved by the owner on 2026-10-11, and its reorganisation into
Sites and Devices tabs with a page per site on 2026-10-12 (21:08 UTC). The
Request log tab follows the owner's decision of 2026-10-18 (06:08 UTC) to build
the request log's delete-all action
([ADR 0012](adr/0012-inference-request-log.md)); implemented and tested locally,
not deployed. The Dashboard tab follows the owner's approval of the speed
dashboard on 2026-10-18 (08:38 UTC), with Recharts for its charts (08:39 UTC,
[development](development.md#dependency-policy)); implemented and tested
locally, not deployed. The Claude tab (owner decision of 2026-10-23, 12:46 UTC)
holds the Claude Console values, the WIF identifiers, the connection test and
each role's models in one page; it replaced the temporary script-free
`/manage/claude` form and the Models tab. The app, its Access-checked assets and
API, and the devices, sites and site pages are implemented and tested locally;
the deployed service still has the earlier sites, account bindings and recipes
pages until the next deployment. It replaces the extension's settings page for
the data the service holds
([ADR 0013](adr/0013-service-held-recipes-and-settings.md)), except item
selection, field exclusions and custom-field review, which need the device's
vault catalog
([ADR 0023](adr/0023-synced-vault-policy.md)).

- Pages. A React app under `/manage`, built with the same approved stack as the
  extension's pages ([ADR 0004](adr/0004-library-composition.md)) and served by
  the Worker as static assets. Its header shows the logo and six tabs,
  Dashboard, Sites, Vaults, Devices, Claude and Request log, and its footer the
  version, links to the source and the GPL text at the built commit and to the
  third-party notices, and the Theme select. React's rendered `<title>` sets the
  tab title to `Dashboard – Pateat`, `Devices – Pateat`, `Sites – Pateat`,
  `Vaults – Pateat`, `Claude – Pateat`, `Request log – Pateat` or
  `<origin> – Pateat`; the static HTML keeps `Pateat` before the app renders.
  Each page is its own path, a full page load that the Worker serves only for
  these paths:
  - Dashboard (`/manage/dashboard`): the owner's request log, login records,
    login result codes, recipes and spend over 24 hours, 7 days or 30 days (7
    days first), aggregated by the Worker from the owner's rows
    (`GET /manage/api/dashboard`). Speed comes first, and within it login speed
    from the [login records](#login-records-on-the-service): a login's time is
    its total less the person's time, over the logins that signed in; its median
    and p90 (with the count) for the logins that waited on the service
    (`serviceMs` above 0) and for those that ran on the recipe alone, and the
    share that waited; a stacked bar per group of the median network part (a
    lower bound: only answers that named the service's time), the rest of the
    service time, the wait for the site (`pageMs`) and the rest of the login,
    with the person's median apart; the median login time per UTC day, with a
    gap on a day without one; and tables per site (the record's origin) and per
    extension build. Then, for the requests to Claude, per role, the model
    time's median and p90 with the count, and the token exchange, the time
    before the model call and the server time; a stacked bar of the median of
    each part of the server time; the median model time per UTC day, with a gap
    on a day without one; tables per site (linking the site's page), per service
    build and of the 10 slowest requests. Then every login's result from the
    login records with the share that signed in and their count per UTC day, the
    request counts by role and outcome, the first-login result codes apart (only
    the first login with each recipe revision), tokens, this UTC day's and
    month's spend against the limits, the active recipes and the recipes
    generated in the range (generation requests for a recipe's first page that
    wrote its revision, so a recipe generated again after its revocation counts
    again). Last, the failures by result code (request outcomes other than `ok`,
    login records other than `authenticated`), each opening its latest 20, and
    apart from them the logins that needed the person (`challenge`,
    `challenge-abandoned`, `watch-abandoned`, `cancelled`). A request answered
    without a model call
    ([ADR 0012](adr/0012-inference-request-log.md#amendment-2026-10-18-requests-answered-without-a-model-call))
    counts as a request by its outcome and, unless it answered with a stored
    `recipe`, as a failure, but never as a model call or in the speed numbers:
    the per-role count is of model calls, and the server times, per site and
    build, and the slowest requests count only requests that called the model. A
    signed-in page sample
    ([ADR 0029](adr/0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18),
    outcome `sampled`) is left out altogether: no device waited on it, so it is
    neither a request nor a failure (agent's choice, not confirmed by the
    owner). Latency counts only recorded times; every number comes with its
    count, and below 20 values the values are shown instead of a p90. Each chart
    is hidden from assistive technology and repeated as a table; Recharts loads
    only with this page.
  - Vaults (`/manage/vaults`): the synced vault policy, read-only (see below).
  - Devices (`/manage`): the current list and revocation, moved into the app.
  - Claude (`/manage/claude`, owner decision of 2026-10-23, 12:46 UTC):
    everything the service needs to call Claude for the owner, in one page.
    Claude Console lists the values to enter there for the owner's Workload
    Identity Federation rule
    ([ADR 0015](adr/0015-per-owner-claude-credentials.md)): the issuer URL, or
    that the service has none configured; the exact subject `owner:<ownerId>`;
    the audience; the scope. Federation identifiers is a form of the four
    identifiers, starting from the saved ones and keeping what the owner typed
    across refetches, which shows each field's expected shape, trims whitespace,
    checks each against its pattern before saving, and says when a saved row no
    longer validates; the last save wins. Test the connection exchanges one
    token with the saved identifiers, which calls no model and costs nothing,
    and shows how long the token is valid for or why the exchange failed; the
    token never reaches the page. Models holds, for recipe generation and the
    sign-in judge, the ordered model choices (first, then fallbacks after a
    refusal), each a model, effort and speed, from the models the owner's
    credential can list ([ADR 0014](adr/0014-claude-generation-provider.md)); a
    model without a price, an effort it does not accept and fast mode that keeps
    failing cannot be chosen. Saving writes `PUT /manage/api/models`; Use the
    defaults restores Opus 5.5 then Sonnet 5.5. The page notes that none of the
    values is a secret and that archiving the federation rule in the Console
    stops Pateat's access. It replaced the temporary script-free form the owner
    chose on 2026-10-11 to try WIF before the web UI existed, and the separate
    Models tab.
  - Request log (`/manage/request-log`): how many requests the
    [request log](adr/0012-inference-request-log.md) holds for the owner
    (requests answered without Claude included), and how many
    [login result codes](#first-login-results-on-the-service) and
    [login records](#login-records-on-the-service), since when, that each is
    kept one year, and Delete all, which after a confirmation naming the counts
    deletes every one of the owner's rows of all three, and the record of which
    call made each part of a recipe (ADR 0060). Recipes, settings, judged pages
    and the spend the limits count stay. Its Login history section browses the
    already retained login records, newest first, 50 at a time, with exact
    site-origin and result filters applied before the limit. The Site filter
    keeps only the origin of what is typed, so a trailing slash, a path or an
    uppercase host still matches, and the count names the applied filters, which
    inputs typed since may not match. Older advances by the last record's time
    and ID, a cursor that also bounds the owner and time index from above;
    Newest returns to the first page and refreshes it. A row whose codes the
    current contract no longer accepts is left out of its page, and the cursor
    still advances past it. Each row shows the site, time and result, with the
    recipe and revision, extension build, result code and cause, and recorded
    durations in Details. Network time is a lower bound within service time, not
    an additional duration. Records beyond the one-year retention boundary are
    not listed, even before the next purge. This owner-only metadata view
    neither reads request bodies nor sends logs back to devices. Deleting the
    log refreshes the list; filter input stays as typed while it loads. This
    browsing UI is implemented; hosted and real-account verification remain
    separate from synthetic checks.
  - Sites (`/manage/sites`): one list of every origin the service holds a
    recipe, a `siteDefaults` entry or a `bindings` entry for, each with badges
    for its recipe count, its default account ("<item> in <account>") and its
    binding count, and opening the site's page; then each `excludedSites` rule
    (a hostname, optionally with its subdomains), marked Paused since it pauses
    automatic login until turned back on (ADR 0062), with Resume, which deletes
    it, and a Pause site form to add one. Below them, Unreadable recipes, shown
    only when there are any, lists each active recipe whose document the service
    can no longer read, with its revision, time and Revoke with the same
    confirmation as a site's recipes. Revoked recipes lists each tombstone with
    its revision and time; neither keeps a readable origin, so they belong to no
    site.
  - A site (`/manage/sites/<scheme>/<host>`, one exact origin, the key of
    defaults, recipes and bindings; the Worker serves the app for any host under
    `http` or `https`, and the app shows "No such page." for one that is not a
    canonical origin): an "Automatic login on this site" switch with the popup's
    semantics (turning it off adds the rule for the origin's registrable site
    with its subdomains, which pauses automatic login there until turned back
    on, ADR 0062, turning it on deletes the site's own covering rules, and a
    rule for a parent of the site disables it with the reason, since that rule
    covers other sites too); the default account with Remove, which restores the
    automatic single-match choice, and a pointer to the popup for choosing
    another; the origin's active recipes, each with its ID, revision and JSON,
    then each of its layouts ([ADR 0060](adr/0060-recipe-layouts.md)) with its
    language, creation time, last use, the model and time of its first page (or
    that a device wrote it), slots, signed-in markers, rejection target and
    steps, or an entry or chooser recipe's entry, or a logout recipe's clicks,
    and revocation with a tombstone after a confirmation that names the revision
    shown, or removal of one layout, as the next revision without it (the last
    layout revokes the recipe); and the origin's `bindings` entries with Remove,
    which makes that item fall back to the built-in-slot binding. A generated
    recipe may have no marker yet (ADR 0018).

  The UI does not pick vault items or fields, because the item list exists only
  on devices. Choices are saved by login or by AI generation, and bindings come
  from AI generation. Creating or editing recipe JSON is not offered;
  development keeps using `PUT /v1/recipes/:recipeId`. Item selection and field
  exclusions ([ADR 0023](adr/0023-synced-vault-policy.md)) are only listed, on
  Vaults (`/manage/vaults`, a read-only tab the owner approved on 2026-10-23):
  each provider account with its server, whether it is used, its selection, its
  item entries and how many items have reviewed custom fields. They are edited
  on the extension's settings page.

- Data. The app calls a JSON API under `/manage/api/*`. It does not call `/v1`,
  whose routes accept only device credentials. The API shares the owner-scoped
  read and write code of `/v1/settings` and `/v1/recipes/:recipeId`. Settings
  and recipe writes carry the revision the page last read; a stale write changes
  nothing and returns the current state. The service copy of settings holds no
  `connections`: the extension uploads none, a web write must have none, and the
  page drops any that another client stored. A web write also may not grow any
  live profile's composed document past 768 KiB
  ([service limits](#service-limits)); a size refusal keeps pending edits. An
  identity with no paired device has no settings to edit and is told to pair
  one. Devices receive the change on their next settings or recipe sync. The
  device ID columns recording who wrote a settings or recipe revision are
  nullable; null means the web UI wrote it. A web write records no device's
  `settings_write_id`, which only a device's own winning write sets
  ([plan](plan.md#service-sync-progress)). The Claude identifiers are written
  whole by `PUT /manage/api/claude` without a revision, since only the owner
  edits them and devices never do; an identity with no paired device has none
  either.

- Display names. Site defaults and bindings keep display-only names beside their
  IDs, so the page can name them: `itemName`, the item's label (optional on a
  site default), and an optional `accountName`, the label the owner gave the
  vault connection the account was chosen from on a device. A device sets both
  when it saves a default or a binding. Its settings sync also fills in missing
  names for entries of a provider account connected exactly once there, from the
  item's label and the connection's label. A name already set is kept, even
  after the item or connection is renamed: devices can label one account
  differently, and a device whose vault has not synced yet still holds the old
  item label, so overwriting would make devices rewrite each other on every
  sync. Saving the default again on a device renames it. Bindings made by AI
  generation on the service have no account name until a device syncs. The page
  shows the item ID or `<provider> account <userId>` where a name is missing.
  Login usernames are never stored there.

- Authentication. The host-wide Access application also covers the app's assets
  and `/manage/api/*`. The Worker verifies the Access token on each API request
  as it does for the current pages, finds the owner by issuer and subject
  without creating one, and accepts a state-changing request only with an
  `Origin` equal to its own. The page's Content Security Policy allows scripts
  from its own origin only, with no framing.

## Identifiers

Every ID that Pateat's production code creates is a UUIDv7 from `newId()` in
[`packages/contracts/src/ids.ts`](../packages/contracts/src/ids.ts): D1 rows
such as `owners.id`, `devices.id` and `inference_log.id`, write and lock IDs,
login attempt and operation IDs, vault and session revisions, connection IDs,
the `deviceIdentifier` sent to Bitwarden and message correlation tokens. UUIDv7
starts with its creation time in milliseconds, so IDs from one place sort in
creation order; code still orders rows by their `sequence` or time columns. The
time is readable by whoever receives an ID, such as the owner ID in the Claude
credential JWT's `sub`. Three kinds of value are not created IDs and stay as
they are: secrets (device tokens and digest keys are random bytes),
content-derived IDs that devices must agree on (generated recipe IDs
`gen-<32 hex>` hash the origin and start path, so devices generating together
converge on one recipe) and log pseudonyms (`bitwarden:5c1e9a` is an HMAC of the
connection ID). IDs from Bitwarden or sites are kept as given, and synthetic
probes, tests and the hosted smoke check may use `crypto.randomUUID()`. Rows
created before 2026-10-12 keep their UUIDv4 IDs; both validate as UUIDs.

## Times

Pateat reads the clock with `Date.now()` and keeps times as epoch milliseconds
in extension storage, IndexedDB and D1, and durations as `*_MS` numbers for
timers and comparisons. In the extension, Chrome's native `Temporal` formats,
reads and measures them (first available in Chrome 144; the current minimum is
Chrome 145 for `Map.prototype.getOrInsertComputed`): `isoTime`, `isoMinute`,
`isoTimeMs` and `isoTimeSchema` in
[`apps/extension/src/time.ts`](../apps/extension/src/time.ts) write and read the
ISO 8601 times of the diagnostics report and log export and the stored
entry-page presses and blocks; the local times on the settings and diagnostics
pages, the ages and day counts shown and the Recludat provider's checks of
server dates use Temporal too. The `Date` header of the service's health
response is an HTTP date, which Temporal does not read, so `Date.parse` reads
it. The Worker turns on workerd's `temporal` compatibility flag
(`services/api/worker-runtime.ts`; on by default from compatibility date
2026-12-01), so the service and `packages/inference` (Workers, Node 26 and Bun
1.4 all have it) use Temporal for UTC days, months and parsing the same way. The
owner pages (`services/api/web`) and `packages/contracts`, which they import,
run in whichever browser opens them, so they keep `Date`, and lint forbids the
global `Temporal` there.

## Deferred interfaces and challenges

Settings read/update, permitted selection, execution requests, status, cancel,
pause and repair operations should be independent of presentation. They can
later serve page UI, the service's HTTPS management UI and MCP. Revalidate
caller authority at every entry point and policy at the executing device. Page
UI may show minimal permitted aliases but cannot grant permissions or remove
exclusions. Use accessible ordinary HTML without extension-origin iframes if
added; Shadow DOM is styling isolation, not a secret boundary.

MCP is low priority and must first prove useful autonomous invocation in
intended clients. A server cannot override their approval settings or action
policies. Design device/target readiness, permitted selection,
fill/authentication requests, status/wait/cancel, failure explanations and
bounded repair/pause operations. Do not return raw passwords, PINs, OTPs or
keys. Reject offline-device execution rather than queueing login for later
replay. New tools require their own grants; MCP does not implicitly grant later
writes or post-login operations.

Later challenge adapters retrieve email/SMS codes or continue magic-link
authentication with their own connection and authorization. Bind results to the
intended account, login, origin and expiry. Treat codes and authentication links
as secrets rather than recipe data or model context, and do not treat arbitrary
message links as navigation authority. Provider choices and retrieval transport
belong to that later implementation, not an initial inbox/SMS service.

### Filling sign-in pages without pressing

ADR 0035's `sign-in: fill` permission is a distinct local attempt mode. It
chooses the saved default or the only matching item and uses its password route.
Several matches ask for an account; a valid explicit popup pick starts the
normal login. A passive attempt preserves its account and step across document
and worker replacement, never clicks, submits, judges a page, detects a logout,
learns handlers, or remembers a new default merely because it filled fields. Its
records do not hold other tabs and retire after ten minutes. Local attempt lines
carry `fillOnly` and `sign-in-fill`.

The next step must actually become usable on a new document/path, or change from
not ready to ready in the same document. A DOM mutation or elapsed time is not
progression. The final advance may be continued by normal recipe generation when
the missing input appears, with the existing per-step request and recipe
budgets. When the person/page has advanced, a persistent step key records the
append request without a synthetic click or submission. When the same advance
button still shows beside a revealed password, the established same-button
replacement checks apply instead. Already learned detail handlers fill ordinary
writable inputs without selecting their radio buttons, also when their page
shows later in the same document: the content script's wait answers once their
elements show as well as the next step's. Fields marked as
advancing/submitting and TOTP/code fields remain empty: the current recipe
cannot prove that entering their last digit will not submit, even when it also
names a button. This conservative limit also applies to learned code handlers.

A document-start isolated-world recorder keeps only trusted-edit identities and
fill claims, never typed values. It protects replacements and reconnects; an
absent or invalidated recorder refuses autofill. Ambiguous edited identities
suppress filling. The persisted mutation intent also fences a worker restart
before acknowledgement. A passive mode delegates conditional and unactivated
passkey requests, even when the profile's presence policy is `always`; activated
requests keep the existing account and origin checks. The permission is read
again immediately before signing, and once more before an assertion leaves the
request.

A document takes `sign-in: fill` from its own site rule or from its tab's site
rule, so a framed sign-in form follows the page around it. A hostname that no
site rule can name, such as one with an underscore, takes the profile's default.
A passive attempt ends with `fillDone` once its last safe field is filled and no
continuation or detail handler can follow; it holds no page of the tab after
that. Until then, the content script waits for the next step's readiness and
checks it again at each page change, with the step wait only as the bound, so a
quiet page reads no settings or vault. After an answer that the worker found
nothing to do for, the next wait first waits for another page change. A new
document that shows the first step again, a terminal record, an explicit popup
pick, and a pause each end the previous passive attempt and start from the
current page; a new document that also shows the next field ready, as a form
posted back to its own path does, goes on to fill it instead. The document also
refuses a passive fill command that asks for a click, an effectful fill, a
code, or a choice, whatever the background sent. As Bitwarden's
page-load autofill fills only empty fields, a passive fill keeps a password the
page or person already entered. The edit recorder also keeps each edited field's
bare kind, such as a text input, so one edit leaves every field of that kind in
the document to the person: a known, conservative limit that a later change may
narrow. The popup's **Log in now** ([ADR 0088](adr/0088-popup-manual-login.md))
is such an explicit pick. It may replace a passive attempt only while that
attempt is parked on its read-only wait with no operation, generation or passkey
request in flight, or after the attempt ended. A conditional passkey request
parked for its document's login is not in flight until that login hands it an
item to sign (ADR 0034). The old run is removed before storage yields, so its
late wait answer cannot act beside the new normal login.

### Filling confirmation pages after authentication

[ADR 0035 delivery 3](adr/0035-page-kinds-per-site.md#implementation-of-delivery-3)
uses a separate confirmation operation, never a new login attempt. The original
confirmed login supplies the account; site defaults and popup selections cannot
replace it. A sign-in **Fill only** login or a passive autofill never enables
it. A session-backed proof binds that original attempt, tab, origin, connection
and item. Local login metadata alone, including a record restored after browser
restart, is insufficient. A failed proof write does not fail the login;
confirmation filling refuses until the worker restarts instead. A released
record drops its proof, and a replaced tab carries it over with the record.

Only fills are executable on a `confirm` or `unclear` page under
`confirm: fill`: those that stand first on the path, one after another. Nonempty
or edited inputs are left to the person, and so are buttons but for that of a
page that only confirms the person, told of below. A field marked as advancing
or submitting is typed as an ordinary one, and an authenticator app's code is an
operation of its own (`appCode`), read last and typed once per document
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press));
with `goesOn` a page that leaves once the value is in took it. The page and the
slots of both are kept with the claims (`typed`, by tab and account), so neither
goes in again when the page loads anew, until the tab's next login or the
person's **Fill**; a code also may after a trusted press on another page of the
tab. No judge, logout detection, handler learning, account remembering or
binding save runs. The normal master-password requirement, item/field policy,
URI matching and form destination checks still apply. Passive sign-in and
confirmation fills also check every form submitter's destination, including
hidden/default buttons and external form-associated button/image controls. The
destinations that need the background's word or are refused must remain
unchanged after awaited authorization and before each field mutation or typing
continuation; a same-origin button the page adds or removes meanwhile, as a
show-password button rendered on input, changes nothing. A change stops the fill
and puts the values its unedited inputs had before it back. Passive fills
recheck operation authority after DOM/account readiness, before the first
mutation. A master-password window opened for a confirmation holds no tab; once
the vault accepts the password for the same account, the document's next
announcement on the same path fills once, with the same recipe, within the step
wait; any other announcement drops the answer. A window answered for another
account is followed by one for this account, and an unavailable one asks again
at the next announcement. A window the person closed is not reopened for that
document and path, including the latest 16 pages a tab left. `confirm: off`
fills nothing and leaves a passkey asked for again to the browser. Under `fill`
such a request is [answered right after a press](#existing-passkeys), but not
where money may move.

A new eligible page is offered for ordinary recipe generation before admission
would return `logged-in`, including a recognised secret-answer field. The
content script announces a sign-in input or a secret answer only after an answer
that carries `generate`, so the authenticated record's `logged-in` answer
carries it for a page on a path without a recipe, not yet classified, not
paused, with no **Log in now** pending, and one the service would take now
(`offersConfirmGeneration`). No SSO offer acts on such an announcement first
(`confirmClassifies`). With `confirm` set to `fill`, the default, a page that
comes back `confirm` or `unclear` is then filled by itself with the login's
account. Offered slots belong only to the authenticated account; other matching
usernames remain redacted. Generation retains existing budgets and redaction,
and a returned recipe re-admits the current page. An off setting still permits
classification; paused or unadmitted pages are not sent.

The bounded `session:pateat.confirm-fills.v1` record holds authentication
proofs, each with whether a page got the birth date after that login, generation
claims, mutation claims, which values went to a page that only confirms the
person, by account, path and vault field, never values, where the button beside
a mailed password's pictures was pressed, by login, account and path, with what
became of it, which documents waited for such a mail, and the
sign-in pages where the person may have signed in by hand: the site and the IDs
of the vault items that match it, or, while the vault cannot be asked, the
document's ID and, in normal windows, the page's origin. Automatic
classification is claimed once per original authenticated attempt, document and
path before dispatch; failure, an unknown result or worker restart cannot repeat
it. A generated `sign-in` result preserves the original authenticated record and
starts no login. The separate manual-login action keeps its own authority. A
claim is written before vault reads and delivery. It suppresses repeat work
after unknown delivery or acknowledgement and a worker restart; the
document-start edit recorder also fences repeated or edited inputs. The session
permits at most 100 proofs and 512 claims, 64 of them per tab, and fails closed
on corruption, storage failure or exhaustion. A tab's new top document drops the
claims of the page it left, except those of documents the tab still shows.

Separate in-memory operation identity authorizes the existing fill command.
Every secret delivery and document authorization rechecks the original
authentication, exact document and top page, current settings/profile scope and
vault metadata. A synchronous recipe-cache mutation fence and provider snapshot
check remain valid after awaited reads. A frame's account must match both its
document and current top page. Policy changes and in-place route changes cancel
the worker's confirmation work without disabling the document's content script;
manual login, account switching and vault replacement cannot run beside it.

In a tab without a login record of the page's origin, a top page whose path
starts a `confirm` or `unclear` recipe with a fill, under `confirm: fill` on a
site not paused, is filled by itself in the same way with one account found once
per document, path and recipe in the background (`shownConfirmAccount`): the one
matching account whose username the page's header or navigation shows, or whose
all-digit username it shows masked
([ADR 0035, amended 2026-11-22](adr/0035-page-kinds-per-site.md#amendment-2026-11-22-a-verification-that-shows-one-accounts-username)),
or else the page's only matching item, counted as that lookup counts items
against the tab's URL, SSO-only items and items without a username included,
whether the page shows its username or not
([amended 2026-12-10](adr/0035-page-kinds-per-site.md#amendment-2026-12-10-a-verification-with-one-matching-account)).
Nothing fills when a vault is unavailable or an item's URIs could not all be
checked, or for an item that asks for the master password on the site. The only
item must also be the only one that matches: an item this device may not use
(excluded, not selected, waiting for a custom-field review, with every field
excluded, or quarantined) that matches the page, or may, counts too
(`leftOutItems` of `findLiveSiteCandidates`); a vault connection turned off for
Pateat on this device is not searched. The only item's fill (`confirm:only`)
stops once the settings revision or a vault connection's snapshot or state
differs from the one its lookup read before and after matching, and its content
script answers `wrong-account` when the page's form, or its outermost header and
navigation landmarks (headers first, each up to 1,000 characters and 4,000 in
all) and first eight headings, read behind an open modal, show an email address
or masked number of the username's kind and none fits it. The two fills share
one claim per document, path and step. Either fill gives way to the person's
**Fill**, **Log in now** or account switch once that press is accepted, and none
starts while such a press is checked.

The page's answer carries the origin's first steps, as a `logged-in` answer
does. Confirmation filling leaves the authenticated login journal intact.

Value-free `not-started` details `confirm-fill` and `confirm-filled`,
`confirm-fill-kept` or `confirm-fill-stopped` describe the autofill check and
how it ended, each logged once per visit with the page's evaluation fields once
the page reports its first step shown, or at the fill's end without them
(`unshown`) when the fill ended before it did, and `accountSource` (`login`,
`pick` for the popup's **Fill**, `shown` for the account the page shows, or
`only` for the page's only matching account); `confirm-fill-stopped` names where
the fill stopped (`stoppedAt`), and `confirm-fill-paused` names an automatic
fill a paused site did not start. The popup says whether the fill changed a
field. Existing page-kind evaluation fields and person-submitted tracking
remain. A fill acknowledgement is not authentication, submission or success of
the action guarded by the verification page.

A page that asks for nothing but the birth date, to confirm it, is filled and
also submitted, once per login
([ADR 0035, amended 2026-12-31](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date)).
It uses no recipe and no confirmation operation. Once a login of the tab's
origin is confirmed, the worker has the tab's top document look for such a page
(`login.birth-date.watch`,
`apps/extension/src/login/runtime/birth-date-watch.ts`), and again each time a
top document announces itself. The document reads it by its words and inputs
(`apps/extension/src/page/birth-date-page.ts`, `birth-date-fields.ts`,
`birth-date-parts.ts` and `birth-date-words.ts`) and reports only its path and
whether it may be filled (`empty`), shows an error (`refused`) or asks for a
birth date in another way (`asked`): `login.document.birth-date`,
`apps/extension/src/login/content-birth-date.ts`, at most three times each per
path. The last two only tell a refusal of a submitted date. The answer is false
when the page was not filled for a reason that may pass; the end of what held it
up (`birthDatesChanged`,
`apps/extension/src/login/runtime/birth-date-signal.ts`) has the page looked at
again.
`apps/extension/src/login/runtime/confirm-birth-date.ts` finds the date with the
same functions as a login's fill (`runtime/detail-source.ts`) and sends it with
`login.birth-date.fill`. The document asks with `login.birth-date.authorize`
right before it types and right before it presses. The first of these questions
marks the login's proof (`birthDate`) before it is answered, so no second page
gets the date.

A page that only confirms the person by a password, a second password or a
secret answer is filled by the confirmation operation above, and its button is
then pressed once per login
([ADR 0035, amended 2026-12-31](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-only-confirms-the-person)),
or, in a tab where Pateat did not log in, once in ten minutes
([amended 2027-01-01](adr/0035-page-kinds-per-site.md#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)).
`apps/extension/src/login/runtime/identity-press.ts` asks the document before
the fill (`login.identity.look`, read by
`apps/extension/src/page/identity-page.ts` and `identity-words.ts`), looks up
how the page was reached (`login/page-reach.ts`, told by
`login/content-page-reach.ts` where `runtime/page-reach.ts` asks for it) and
keeps the claim (`identity-claims.ts`). Without a login, `identity-account.ts`
says whose page it is, and `signed-in-by-hand.ts` where that is not sure. After
the fill it sends `login.identity.press`;
`apps/extension/src/login/content-identity-page.ts` reads the page again and
asks `login.identity.authorize` (`identity-authorize.ts`) right before it
presses.

A page that only confirms the person by their passkey has nothing to fill
([ADR 0035, amended 2026-12-31](adr/0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-confirms-the-person-by-their-passkey)).
The top document looks for it from the same command as for the birth date
(`apps/extension/src/page/passkey-page.ts`), asks with
`login.document.passkey-page`
(`apps/extension/src/login/content-passkey-page.ts`), and presses its one button
when `apps/extension/src/login/runtime/passkey-page.ts` allows it. That press
counts as one for the passkey request that follows (`decideReverification`).

A page that registers an account takes the same path
([ADR 0018, amended 2026-12-30](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)).
The top document names its two password inputs beside its sign-in input when it
announces itself (`signIn.registration`,
`apps/extension/src/login/content-registration.ts`), once per path and only
while both are empty and were never edited, and not where the page also signs in
outside their form. Where the answer carries `registration` (a vault item
matches a page that no recipe starts on, and that showed a sign-in input or was
sent just before) or says `generating`, it goes on looking after each change,
until a sign-in form is submitted or the document was filled; any other page
that no recipe starts on it looks at once. `admitRegistration`
(`apps/extension/src/login/runtime/registration-fill.ts`) then runs the
confirmation operation with a one-step recipe made of these two inputs, which is
never stored, and the account a login there would use, or lets the page go on to
the model when it does not fill. The attempt ID is `confirm:registration`, the
claim is per document, both slots take the item's own password, read once, and
the content script refuses unless the page still reads as a registration with
exactly these inputs, empty and never edited, just before it types, and where
the header or navigation shows the account's username. The popup and
the badge say how the fill ended.

The popup's **Fill**
([ADR 0035, amended 2026-11-17](adr/0035-page-kinds-per-site.md#amendment-2026-11-17-fill-from-the-popup))
is the person's own one-time choice of account for such a page, in any tab. The
popup offers it instead of **Log in now** on a document whose path has a
`confirm` or `unclear` recipe, or that asks for a secret answer without a
recipe, while `confirm` is `fill` there. A restarted worker knows no document
until the page announces again, so when it knows no top document of the tab, on
a paused site too, the popup's offer first waits for the restarted worker's own
reconnect of the tab, or another offer's, still in flight (`rt.reconnects`), and
asks the top frame to announce only when none brought the page; all of it is
bounded at 1.5 seconds (`apps/extension/src/login/runtime/confirm-announce.ts`).
A page that has not answered by then is `page-pending`, for which the popup asks
again while it is open, and a loaded page without this extension's content
script is `document-gone`, for which it asks for a reload
([ADR 0088, amended 2026-12-28](adr/0088-popup-manual-login.md#amendment-2026-12-28-a-page-that-has-not-answered-yet)).
A frame's page is not asked. The worker checks the offer's fingerprint and the
picked account against the
page's current candidates (for a frame, also its top page's), then keeps a
per-tab press in memory for that exact document, URL, path and top page for at
most five minutes (`apps/extension/src/login/runtime/confirm-pick.ts`). It asks
the document to announce again; that announcement runs the same confirmation
operation with the press's own identity and account in place of a login's
(`confirm:pick:` attempt IDs), so every delivery check above applies, except
that a pause, an excluded site or a private window does not stop it. A press
fills once and presses nothing; it writes no login record, default or binding. A
secret-answer page without a recipe is offered only while it could be sent, and
a press sends it for ordinary generation once, without `manual: true`, asking
only the pressed document to announce the result. Only a returned `confirm` or
`unclear` recipe fills; after any other recipe or an abstention the popup offers
no **Fill** there again and the pressed document starts no login on that path,
also with a returned `sign-in` recipe, so a press never leads to a login that
presses buttons. Admission answers it as watching before SSO admission, and
after a framed login's move has ended that login (`pressHold` in
`apps/extension/src/login/runtime/confirm-admit.ts`), unless the person's own
**Log in now** or account pick names the document. The press's generation claim
in `session:pateat.confirm-fills.v1` holds it, so the hold outlasts a worker
restart; it is dropped once the document moves to another path. A generation
that got no answer drops the claim instead, so a later press may send the page
again. While a press waits for its document, that document skips SSO admission,
so SSO never takes the press's announcement. In the page, a press replaces a
value Pateat itself wrote unless trusted input events show it was edited since
(`fillWrote` in `apps/extension/src/page/fill-edits.ts`, which keeps only which
inputs were written and reads no value); a value a page script sets without an
event is not seen and may be replaced. Every other nonempty value is kept, and a
login's own confirmation fill keeps every value as before. A master password
window the person closed for a press leaves that document's path to them, also
for the tab's own login.

## Local SSO choice boundary

The local SSO discovery wrapper and method-choice controller implement the
metadata and popup boundary of
[ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-12-local-mapping-and-method-choice),
with the mappings in the synced settings since its
[amendment of 2026-11-16](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-16-sso-mappings-sync-with-the-settings).
The coordinator consumes them to start a scoped SSO login. The account is chosen
first. The coordinator requests a method choice for that account and consumes a
one-use opaque receipt that is validated again; it still owns same-tab
navigation, exact document and origin checks and credential release. SSO
preflight runs before ordinary native admission and keeps its separate effect
boundary.

The owner part `ssoMappings` holds at most 200 mappings, one per site item and
method. Each names its site and IdP items by provider, server, user and item ID,
as other synced settings do, with the method number and the IdP origin, and
nothing else, so a vault sync, a reconnected connection or another device
resolves it. The popup's choice writes it at once with the `sso-mapping` cause,
refusing `mapping-limit` before a write that would fill the list or the settings
document, and `mapping-save-failed` when the write fails. A revision of only
that cause keeps running logins, open offers and the other work fenced on a
settings revision ([choice-only revisions](#choice-only-revisions)), but an
offer whose own site item's mappings changed since it was made, in another tab
or through a sync, is withdrawn, and its write refuses `scope-changed`. A vault
sync drops the mappings of an item that account's previous snapshot held and the
next one no longer lists, counting unreadable items as listed
(`connections/policy.ts`). A saved mapping is validated directly at every use;
discovery runs only for an unmapped method or when the person asks. An unmapped
URL-form method whose discovery finds exactly one IdP item uses it, after the
same validation, for that sign-in only, and saves nothing
([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)).
So does an unmapped bracket-form method in the automatic order, where the page
signs in and shows its button, and its whole label is the registrable label of
the only origin of exactly one account discovery found, as `[GitHub]` of
`https://github.com` (`labelIsOrigin`, `signInPage`;
[ADR 0085, amended 2026-12-25](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-bracket-label-that-names-one-saved-account)).
A mapping this device cannot resolve can still be removed, here in the popup or
from any browser on the service's Vaults page, which lists every mapping by item
ID. Popup choices are memory-only, bounded to ten minutes and withdrawn on
cancellation, a settings change of what the offer reads (its site account and
its selected and mapped IdP accounts, the rules and saved defaults of the site
and those IdP origins, and private-window pausing; amended on 2026-11-17 by
[ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-17-an-open-offer-outlasts-settings-it-does-not-read)),
a catalog change behind the offer's accounts, and a new document or path in the
offer's own frame or the top frame. One that **Log in now** opened is also
withdrawn when that request ends
([ADR 0085, amended 2026-11-18](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-a-log-in-now-offer-ends-with-its-request)).
The automatic order takes the passkey, `SSO`, `SSO 2` and so on, then the
password, and passes over only a method the page does not offer, never one whose
sign-in failed or whose mapping is missing (`waysOnPage` in
`runtime/sso/on-page.ts`, `noEntry` from a service that found no button), also
after the failed sign-in's hold ended (`tried` in `runtime/sso-state.ts`;
[ADR 0085, amended 2026-12-25](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-the-next-method-when-the-page-lacks-one)).
Where the order ends at a password the site refused before, the page is only
filled and the tab asks (`runtime/refused-passwords.ts`,
`pateat.login.refused-passwords.v1`, local;
[ADR 0085, amended 2026-12-25](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-refused-password-is-not-sent-again)).
An automatic URL-form choice with a mapping presses the entry whose own
destination is the mapped origin or, on a broker page where none is, the one
entry the page's SSO layout learned, that goes nowhere but the page's own origin
and that a flow pressed before to reach this very IdP origin
(`pateat.login.sso-entries.v1`, local); the receipt checks it again
([ADR 0085, amended 2026-11-18](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-a-broker-pages-provider-entry)).
On a first visit, where the page learned none, it presses the one entry whose
label names the mapped IdP by the IdP item's name or the registrable labels of
its origin and URIs (`sso-entry-label.ts`), under the same destination check,
never one learned for another IdP, never a device sign-in, and only when no
other observed entry is named; it completes and is learned only once the tab was
seen at the mapped origin, and ends with `sso-idp-unseen` otherwise.
**Log in now** does too; the popup asks a page that a restarted worker forgot to
announce again, and a cancelled automatic offer stays cancelled for its document
(`pateat.login-sso-cancels.v1`)
([ADR 0085, amended 2026-11-18](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-sso-starts-automatically-on-the-login-page)).
Where the page shows no entry for the IdP at all (several, or ones that cannot
be pressed, still wait with `entry-required`) on a top page that asks for an
identifier alone (no password field, exactly one field to fill), with `auto`
sign-in, a site item whose own Username holds a value, a mapping that passes the
same validation (`mapping-required` still waits) and an IdP origin allowed, not
excluded, with `auto` sign-in and not paused (`ssoPageAllowed`, as `ssoScope`
checks; else `idp-scope`), the automatic choice and **Log in now**, where its
hop is allowed, resolve a **hand-off** instead (`native.handoff` in, `handoff`
on the native `password` route out, never on the popup's wire): the tab's native
choice is marked `handoff`, so the item's login types its Username, presses
Continue and stops
([ADR 0036](adr/0036-passkey-after-the-identifier.md#amendment-a-hand-off-stops-after-the-identifier-2026-11-28-1847)).
The page's recipe is generated or repaired, as for any page, for the item's
`username` slot alone (`pageGenerationScope`), also when the chooser's path
shows its form for another account. A hand-off no login took up yet is decided
again on each announcement of its document, so an IdP entry shown later in it,
as in a modal, is pressed as usual. Once a hand-off started on a tab's page of
an origin and path, or that page's recipe refused it (`sso-identifier:*` but
`paused`), that page hands off no more by itself, as after Back, until a login
of that site in the tab signs in or the person's **Log in now** asks
(`pateat.login-sso-handoffs.v1`, session storage, by page with why, the 256
newest, dropped when the tab closes); its next announcement waits with
`entry-required:identifier:<why>`. Otherwise the offer waits as before, its line
naming why the page was no hand-off, as
`entry-required:identifier:password-field`
([ADR 0085, amended 2026-11-28](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-28-an-identifier-page-before-the-idp-entry)).
A flow's RP return may land on another origin, with the RP's scheme, that is not
the IdP's and that the RP item matches (`ssoReturnOrigin`; never for a
`localhost` or IP RP or page): one of the RP's registrable site
([ADR 0085](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-an-rp-return-on-another-origin-of-the-same-site)),
or one of another site once the item's match is found, the flow going on through
the tab's move there meanwhile (`returnOrigins`,
[ADR 0085, amended 2026-11-29](adr/0085-one-item-for-native-and-sso-login.md#amendment-2026-11-29-an-rp-return-on-another-site-the-rp-item-matches));
every other origin stays forbidden. Such a page is read with the RP's markers
learned on its own origin, then that origin's own recipes' markers, then, on the
RP's site only, the RP origin's, and the RP-return judge (`judgeSsoCompletion`)
judges a page of any HTTPS origin (`loginMoveFits` as after a second factor),
not only of the recipe's own
([ADR 0026, amended 2026-11-20](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-20-a-return-to-another-origin-of-the-rps-site)
and
[2026-11-29](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-29-a-return-on-another-site-the-rp-item-matches)).
An SSO route validates its own method and refuses another mapped method on the
same IdP account, even through different connections; a native route needs no
SSO method. A URL-form choice names one of at most 100 observed entries by
opaque ID and checks it again locally; no mapping or exact target goes to
inference. Native credential origin checks are unchanged.

## Same-tab SSO execution boundary

The local choice boundary now feeds `login/runtime/sso/entry.ts` and
`sso/flow.ts`. An SSO parent lives in its own memory map, while the existing
native attempt map holds one exact IdP child. Separate inspect/prepare/commit
commands and a durable intent journal handle entry effects. The journal is
secret-free diagnostics and interruption evidence; a restarted worker cannot
restore click authority. Final delivery checks include current vault snapshots
and synchronous recipe-cache epochs after awaited policy/mapping reads. The flow
keeps its SSO mapping in memory, read once for the settings revision, the flow's
whole source (`work.source`, its `sourceEvidence` included), its IdP choice and
both accounts' vault connections it was read under, and drops it on every vault
notice and settings save; a refused read is never kept
([ADR 0026, 2026-11-22](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-22-an-idp-page-the-tab-leaves-while-it-is-read-ends-nothing)).

Only a confirmed return to the original RP records parent authentication. IdP
child identity survives parent cancellation so late callbacks cannot save an IdP
default or proof. The dedicated `sso-completion` request shares the existing
judge, provider and daily-limit boundary, learns RP-only completion markers, and
requires a fresh local marker plus repeated unsafe-page, identity and
original-entry checks. Native execution schemas and route-switch events still
accept only password and passkey routes; explicit SSO parent metadata cannot
enter that engine. A passkey the method chooser picked and the site refused
(`sso/passkey-refused.ts`) ends that native login and asks its document to
announce again, so the next choice leaves the passkey out instead of falling
back to the password. So does one picked for a page whose recipe has no passkey
button and got none by a repair (`ssoWithoutButton`), before any login started.
See the
[implementation boundary](adr/0026-sign-in-through-identity-providers.md#implementation-2026-11-12-scoped-coordinator)
for supported effects and current verification limits.

If the same IdP page announces again while a check is pending, the newer
announcement repeats the scope checks. When tab, frame, origin, document,
token, URL and incognito state all match, the obsolete check returns
`stale-document` without cancelling the flow or updating the page. Closing a
master password prompt still ends the flow, as does a failed press.

Before a finite step on the native child's document, the flow withdraws that
child from the attempt map immediately. Overlapping announcements wait for the
same `login.native.cancel` acknowledgement and record write. A missing or
negative acknowledgement ends the flow before any step can be prepared. Only
the current announcement may proceed to the normal press checks.

An IdP page that is neither the IdP's sign-in form nor a finite step
(`login.sso.idp` reads `unknown`), as a risk check or a method chooser after the
IdP's own submit, is admitted with the IdP child's record while that child runs,
so it goes on to its handlers or its watch there as a direct login of the IdP
does. That includes an account confirmation over its 16-letter text allowance,
on which the child acts only through its own recipe's targets. Before any child
began, or after the child signed in, such a page waits only when it offers no
visible control of its own (the reading's `controls` is false: no button, link,
field or frame with an area): it refuses `sso-in-progress` and the flow waits,
pressing nothing, bounded by its ten minutes (`sso-expired`); only the RP's own
evidence completes it. An `unknown` page with its own controls at those times,
an `unsafe` reading, or an `unknown` one after the child ended `blocked`, still
ends the flow `sso-idp-stop`. Before any child began, an `unknown` page is first
read again for up to 10 seconds (`settleMs`), until it reads as something else
or the person presses or types something in it, as its script may still render
the sign-in form; the refusal's detail names the reading (`idp:unknown`). A
child whose result settled as unknown, or that is watched after a challenge,
keeps the flow; only a `blocked` child ends it (`sso-idp-child-stopped`). The
child's `login.attempt` lines are logged on the device with `ssoChild`, also its
end when the flow detaches it before a finite step (`sso-detached`). On the RP
return its authority is withdrawn at once and its end recorded with the flow's,
once, with `sso-released`: `authenticated` when the RP showed the sign-in, else
as a login whose tab left its origin ends from its state (`left-origin`,
`unknown-submit`, `challenge` or `interrupted`); it is stored released at once,
so a worker restart leaves it no hold. A step its parent's scope no longer
authorizes logs `login.refused` `sso-scope-changed` with detail `idp-step`, at
info the first time for its document and path, which goes to the service as a
problem line, and at debug for each repeat there; when the tab's URL is no
longer the document's, the login stops reading it and asks it once to announce
again (`leftDocument`); an IdP document that announces, or is checked, once the
tab has left it refuses `sso-in-progress` with detail `idp:left` and ends
nothing, as does one the tab left while it was admitted, as a risk check that
posts itself on at once, once per document, or each time once the tab's next
document announced (an RP page whose scope check fails then refuses with
`rp-return:left`), and not when the person closed the master password's window
([ADR 0026, 2026-11-22](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-22-an-idp-page-the-tab-leaves-while-it-is-read-ends-nothing));
one still the tab's document, whose URL its own routing replaced, is asked once
to announce again. After the IdP, an RP page that shows neither the sign-in nor
the site's sign-in form, another account or an unsafe page waits
(`sso-in-progress`, detail `rp-return:` and why, such as `unobserved` or
`loading`) only while it is loading, cannot be read, shows nothing yet (`blank`:
no visible text, also in shadow trees, and nothing the signed-in extractor would
describe, as a callback or a portal still rendering) or changed its URL in
place: for the tab's next page, for the moved page to announce again
(`ssoReturnMoved`), or for a blank page to show something (`login.extract.watch`
with `shown`, at most three times per document). One page is read at a time, the
RP-return judge is asked once per RP document and path, and a page being read is
asked again only after its reading. After the IdP, any other page that proves
nothing ends the flow `sso-return-unconfirmed` once no judge can confirm it (no
judge can be asked, or it answered that page anything but `signed-in`) and while
it is still the page read; one that moved meanwhile is read again where it went
(`rp-return:unscoped`). So do the site's sign-in (a password form, or an
identifier input that asks for the account: `signInIdentifier`, the page's only
input to type into or one with a password input in its form), a code or CAPTCHA
page (but not one that is only a robot check, which waits), and the judge's
`rejected`; before the IdP such a page waits. Before the
IdP was seen, an RP page that proves nothing waits too, and is read once more
when the tab still shows it ten seconds later (`settleReturn`): one that asks
for no sign-in and is not empty then ends the flow signed in, `unconfirmed`
([ADR 0026, 2026-12-25](adr/0026-sign-in-through-identity-providers.md#amendment-2026-12-25-a-return-page-that-stays-and-proves-nothing)).
A portal
judged while it shows only part of its content ends the flow too, and an RP page
shown only in an iframe or a canvas waits until `sso-expired` (known limits). An
RP page that asks for the item's second secret alone ends the flow as well, but
is then classified or filled as a verification (`ssoAsksAgain`,
[ADR 0035](adr/0035-page-kinds-per-site.md#after-the-first-check-on-the-site-2026-12-25)).
A marker the judge learns on another origin of the RP's site keeps that origin
and counts only there; one naming the recipe's own origin is refused. A
completion whose record cannot be written ends the flow `cancelled`
(`sso-scope-changed`, or the reason that ended it meanwhile), and the IdP's
login is released signed in only once that record was written
([ADR 0026, amended 2026-11-18](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit),
its waiting rule approved by the owner on 2026-11-19, and
[2026-11-20](adr/0026-sign-in-through-identity-providers.md#amendment-2026-11-20-the-rp-return-waits-for-the-rps-evidence)).
