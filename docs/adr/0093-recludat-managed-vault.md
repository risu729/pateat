# ADR 0093: Use Recludat in a managed browser

Status: accepted by the owner on 2026-12-20 at 11:35 UTC
(「pateatに実装もしていいですよ」). The extension adapter is implemented for
synthetic use with an injected client. The installed extension still uses its
local vault. The [catalog amendment](#amendment-catalog-reuse-2026-12-20)
adds session-only reuse. This amends [ADR 0001](0001-local-login-boundary.md),
[ADR 0007](0007-existing-passkey-assertions.md) and
[ADR 0021](0021-account-choice-outside-settings.md) for the managed backend
only.

Date: 2026-12-20

## Context

A disposable browser should be able to sign in without receiving a vault
master password or a long-lived unlock key. Pateat already decides which item
and field to use for a given document. Splitting that decision between the
extension and another service could hide a competing account, drop an
exclusion or select a passkey by a saved URL instead of its RP ID.

## Decision

Keep the existing local connection. A separately provisioned, trusted Pateat
extension may instead use [Recludat](https://github.com/risu729/recludat).
The owner chose access to the whole connected vault
(「基本的にpateatからはvaultの中身すべてにアクセスできる設計でいい」).
This supersedes the narrower candidate visibility proposed in
[issue 2142](https://github.com/risu729/pateat/issues/2142). The extension
collects all pages of one catalog before applying its own settings. It can
request values for individual operations. Pages, the browser control service
and the separate Recludat MCP have no access to this client.

Recludat owns initial enrollment, private synchronization, protected keys,
decryption, code generation and signing. The owner unlocks the account in a
separate browser during enrollment. The extension never obtains the master
password, account key, provider tokens, TOTP seeds or passkey private keys
through this adapter. The settings and recipe service remains outside the
vault path.

The owner chose
「確認なしでパスキー署名返していいし、マスターパスワードの再入力も不要。」 A
selected passkey can therefore sign without another confirmation. Pateat keeps
its existing default presence and verification flags and honors an explicit
stricter setting. Neither flag proves an interactive ceremony. Managed
connections omit the master password question even for a site with re-prompt
enabled. Item choice and field restrictions still apply.

An agent chose the
[adapter interface](../architecture.md#managed-browser-backend) and its initial
restrictions. The owner has not separately confirmed those details. This
decision authorizes neither live account access nor writes.

## Consequences

Anyone controlling this extension, its privileged relay or the decrypting
Worker may be able to access the entire enrolled vault. Paged reads reduce
transfer size. They confer no isolation. A page can read values filled into
its own DOM. The permission to use passkeys for sign-in grants no permission
to modify vault items.

Require authenticated transport, verified caller binding, complete sync,
revocation checks and a review of the packaged extension before enabling a
managed browser. Service failure stops remote use. Never fall back to a local
connection or another account to complete an operation. See the
[remaining acceptance checks](../plan.md#phase-4-issues-and-work-as-needed).

### Amendment: Catalog reuse (2026-12-20)

The owner approved reuse at 20:02 UTC (「そうね、それがよさそう。」).
Keep a complete, verified metadata catalog in trusted extension memory per
connection and launch. Recheck freshness and revocation on every choice,
including a default, a sole candidate or no match. Fetch all pages on first
use and after a change. Preserve Pateat's existing URL matching and selection
rules. A server-side site search could omit alternatives or credentials
without saved URIs.

The [session adapter](../architecture.md#managed-catalog-sessions) implements
this for an injected connection. It never caches released values or signatures.
Reusing one catalog saves page transfers while keeping a complete list in
memory until invalidation or shutdown. The authenticated host and checks
across all enabled connections remain prerequisites for activation.

## Alternatives

- Provision a local Bitwarden session in every disposable browser. That
  places provider credentials and a reusable unlock key in that environment.
- Ask a server to select items per URL. That duplicates the extension's
  device policy and changes the information available to account selection.
- Send private keys to the extension for signing. Keeping signing in the
  Vault lets the extension operate without those keys and confines each
  request to a WebAuthn assertion.
