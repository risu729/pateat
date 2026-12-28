# Documentation

The repository contains the extension (Bitwarden connection, local settings, the
login executor, recipe generation requests and passkey signing), the settings
and recipe service with its owner web UI and Claude recipe generation, shared
contracts and libraries, and CI/delivery. The service is deployed at
`pateat.takuk.me`. The [plan](plan.md) records what has been verified, including
real-account and real-site results, and the open gates. The initial design was
adopted in
[PR #1](https://github.com/risu729/pateat/pull/1).

The architecture describes the agreed product boundaries; the plan separates
initial delivery from later capabilities. In particular, initial read-only vault
use and login-only execution are delivery limits, not permanent product limits.
The service is the source of truth for settings and recipes; the extension runs
from a synced cache ([ADR 0013](adr/0013-service-held-recipes-and-settings.md)).

## Reading order and ownership

| Document                                               | Owns                                                                     | Update rule                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| [Architecture](architecture.md)                        | Product scope, proposed runtime boundaries and contracts                 | Update with changes; identify unimplemented behavior               |
| [Implementation plan](plan.md)                         | Ordered work, acceptance gates and open decisions                        | Track milestone evidence here; no second roadmap                   |
| [Development](development.md)                          | Proposed toolchain and dependency policy                                 | Replace proposals with verified commands when bootstrapped         |
| [CI and server delivery](delivery.md)                  | Required checks, repository settings and server release process          | Update with executable workflows                                   |
| [Differences from Bitwarden](bitwarden-differences.md) | Deliberate differences from the official Bitwarden clients, with sources | Add an entry in the PR that introduces a difference                |
| [ADRs](adr/0001-local-login-boundary.md)               | Decision rationale and alternatives                                      | Amend explicitly or supersede; preserve history                    |
| [Research](research/2026-10-10-feasibility.md)         | Dated observations and primary sources                                   | Append new evidence or supersede; never imply current verification |
| [Docs website](../apps/docs/src/index.md) | User-facing pages: installation, setup, permissions, privacy | Derived: update with the document or ADR that owns each fact; owns the privacy policy draft |

The initial ADRs were accepted by merging PR #1.
Acceptance does not mean implementation. A later replacement links the old and
new ADRs. A narrow implementation detail does not need another ADR.

Keep one authoritative location for each fact. Plans link to contracts rather
than copying them. Do not create a chat transcript, chronological decision log,
parallel status catalogue, or permanent document for each small implementation
PR. Verification belongs in the PR; retain a dated report only when it supports
a lasting compatibility or operational claim.

Implementation PRs update the relevant reference and mark the corresponding plan
gate complete only with linked evidence. Distinguish local tests, installed
Chrome coexistence, deployed service behavior, and real-account compatibility.
Use synthetic examples; never commit credentials, real account identifiers,
private page captures, or raw model requests. Reviewed observations derived from
real pages, with synthetic slot hints, may be committed as evaluation data
([ADR 0012](adr/0012-inference-request-log.md)).

The [operations and recovery runbook](operations.md) covers current diagnostics,
release retry, reviewed reverts and the unverified database-restore boundary.

## Decision records

A new ADR starts with `Status:` and `Date:` lines. `Status:` says who accepted
it, the date and UTC time, the owner's words quoted, whether it is implemented
and which ADRs it amends or replaces. The body has Context, Decision,
Consequences and Alternatives sections. Mark anything an agent added beyond the
owner's answer as not confirmed by the owner. After acceptance, change an ADR
only through a dated amendment section, keep the accepted text, and note the
amendment in its `Status:`; an ADR that amends another also updates the other's
`Status:`. Number a new ADR after the highest one (0011 stays unused) and add it
to the list below in the same PR. An accepted ADR can be wrong even where it
quotes the owner; fix it through an amendment as above, and give the owner the
reason when the amendment changes a recorded owner instruction.

- [0001: Local login execution and vault adapters](adr/0001-local-login-boundary.md)
- [0002: Maintained tools and independent feature implementation](adr/0002-toolchain.md)
- [0003: Minimal Cloudflare service and provider-neutral inference](adr/0003-service-and-ai.md)
- [0004: Maintained library composition](adr/0004-library-composition.md)
- [0005: Official OSS SDK for local Bitwarden cryptography](adr/0005-bitwarden-local-crypto.md)
- [0006: Atomic local vault cache](adr/0006-atomic-local-vault-cache.md)
- [0007: Existing passkey assertions](adr/0007-existing-passkey-assertions.md)
- [0008: Durable provider sync sessions](adr/0008-durable-provider-sessions.md)
- [0009: Install-time HTTPS site access](adr/0009-install-time-https-site-access.md)
- [0010: Inference field hints and local fill checks](adr/0010-inference-field-hints.md)
- [0012: Inference request log and evaluation data](adr/0012-inference-request-log.md)
- [0013: Service-held recipes, settings and account bindings](adr/0013-service-held-recipes-and-settings.md)
- [0014: Claude Opus 5.5 for recipe generation](adr/0014-claude-generation-provider.md)
- [0015: Per-owner Claude credentials through Workload Identity Federation](adr/0015-per-owner-claude-credentials.md)
- [0016: Automatic recipe generation on pages with a vault match](adr/0016-recipe-generation-trigger.md)
- [0017: Login forms inside frames](adr/0017-login-forms-in-frames.md)
- [0018: Service recipe generation route](adr/0018-recipe-generation-route.md)
- [0019: Local diagnostics page and logs](adr/0019-local-diagnostics-and-logs.md)
- [0020: Direct device pairing from the extension](adr/0020-direct-device-pairing.md)
- [0021: Choosing an account outside the settings page](adr/0021-account-choice-outside-settings.md)
- [0022: Login attempt records per tab and origin](adr/0022-login-attempts-per-tab-and-origin.md)
- [0023: Synced item selection, field exclusions and custom-field review](adr/0023-synced-vault-policy.md)
- [0024: Settings profiles](adr/0024-settings-profiles.md)
- [0025: Automatic Bitwarden vault sync](adr/0025-automatic-vault-sync.md)
- [0026: Signing in to a site through an identity provider](adr/0026-sign-in-through-identity-providers.md)
- [0027: Login routes and second-factor pages chosen per account](adr/0027-per-account-login-routes.md)
- [0028: Login pages that list accounts to choose from](adr/0028-account-chooser-login-pages.md)
- [0029: Local sign-in state after an effect step, with the judge as a fallback](adr/0029-local-sign-in-state.md)
- [0030: Pairing from browsers without WARP](adr/0030-pairing-without-warp.md)
- [0031: Press a site's sign-in entry on pages without a login form](adr/0031-sign-in-entry-pages.md)
- [0032: aube installs the workspace dependencies](adr/0032-aube-package-manager.md)
- [0033: No site-specific features unless strictly necessary](adr/0033-no-site-specific-features.md)
- [0034: Pateat answers a login page's own passkey request](adr/0034-answer-page-passkey-requests.md)
- [0035: Page kinds, and how far Pateat goes on each, per site and profile](adr/0035-page-kinds-per-site.md)
- [0036: Items without a password go on to a passkey after the identifier](adr/0036-passkey-after-the-identifier.md)
- [0037: Fields located by their visible name](adr/0037-fields-by-visible-name.md)
- [0038: The toolbar badge and popup show what a login did](adr/0038-login-status-badge.md)
- [0039: Token-like path segments are sent as `[id]` on every page](adr/0039-redacted-token-path-segments.md)
- [0040: A device's own Anthropic API key, and running without the service](adr/0040-running-without-the-service.md)
- [0041: A generated recipe is repaired by adding a layout (accepted)](adr/0041-repair-stale-recipes.md)
- [0043: Extension language preference](adr/0043-extension-language-preference.md)
- [0047: Japanese docs pages under `/ja/`, with no language redirect](adr/0047-japanese-user-docs-locales.md)
- [0048: A learned button goes on to the password on a page that asks how to verify](adr/0048-password-method-button.md)
- [0049: A login may start at a later step its page shows](adr/0049-start-at-a-later-step.md)
- [0050: Plain HTTP pages log in with items saved for `http://`](adr/0050-http-pages-for-http-items.md)
- [0051: A form may submit to another host of the site its item matches](adr/0051-form-destinations-by-item-uri-match.md)
- [0052: Chrome Immediate UI requests are answered like other passkey requests](adr/0052-immediate-ui-stored-passkeys.md)
- [0053: Generation on passkey-only start pages](adr/0053-passkey-only-generation.md)
- [0055: Every login's result and times are sent to the service](adr/0055-login-records-sent-to-the-service.md)
- [0056: Regex URIs run in a nested Worker with a 5-second limit](adr/0056-regex-uris-in-a-nested-worker.md)
- [0057: Pages without a sign-in input are decided once the DOM is quiet](adr/0057-decide-no-input-pages-when-the-dom-is-quiet.md)
- [0058: Recipes that are not used or cannot run are removed automatically](adr/0058-automatic-recipe-removal.md)
- [0059: The latest Vaultwarden release is a supported server](adr/0059-latest-vaultwarden-server.md)
- [0060: A recipe holds up to three layouts of its sign-in pages](adr/0060-recipe-layouts.md)
- [0061: Personal details asked during a login, filled from a linked vault item](adr/0061-personal-details-during-a-login.md)
- [0062: Log in again after a logout, and pause automatic login](adr/0062-log-in-again-after-a-logout.md)
- [0063: Switch accounts from the popup](adr/0063-switch-accounts-from-the-popup.md)
- [0064: A form that shows no button is submitted by Enter in its last field](adr/0064-enter-in-a-form-without-a-button.md)
- [0065: Optional pages after a sign-in end the login as signed in](adr/0065-optional-pages-after-a-sign-in.md)
- [0066: Warning, error and did-nothing log lines are sent to the service](adr/0066-problem-lines-sent-to-the-service.md)
- [0067: A field on a page's software keyboard is typed one key press per character](adr/0067-software-keyboard-entry.md)
- [0070: Shadow roots are read as part of the page](adr/0070-shadow-roots-as-page-content.md)
- [0071: Elements may be named by their `data-test` attribute](adr/0071-data-test-locators.md)
- [0072: A field may be named by its `name` within the sign-in form](adr/0072-field-name-in-the-sign-in-form.md)
- [0075: Lock, log out and the vault timeout](adr/0075-vault-lock-and-timeout.md)
- [0076: Settings profiles, delivered](adr/0076-settings-profiles-delivered.md)
- [0077: Allowed sites](adr/0077-allowed-sites.md)
- [0078: A page's own control for another account switches without a recipe target](adr/0078-the-pages-own-account-switch.md)
- [0079: A chooser layout holds the passkey button shown beside its list](adr/0079-passkey-button-beside-an-account-list.md)
- [0080: The crypto Worker keeps login usernames while a vault is unlocked](adr/0080-login-usernames-kept-while-unlocked.md)
- [0081: A learned button goes on to the authenticator app's code](adr/0081-authenticator-method-button.md)
- [0082: Waits for the page wait on signals, not on set times](adr/0082-waits-on-signals.md)
- [0083: Clef first for sign-in forms, Claude when Clef abstains](adr/0083-clef-first-for-sign-in-forms.md)
- [0084: Passkeys of related origins](adr/0084-passkeys-of-related-origins.md)
- [0085: One vault item for a site account's password and SSO sign-ins](adr/0085-one-item-for-native-and-sso-login.md)
- [0086: Logins in frames are treated like logins in the tab's page](adr/0086-logins-in-frames-like-top-pages.md)
- [0088: A one-time login from the popup](adr/0088-popup-manual-login.md)
- [0089: An identifier split over several inputs](adr/0089-identifiers-split-over-several-inputs.md)
- [0090: A click layer named by the text laid over it](adr/0090-click-layers-named-by-overlaid-text.md)
- [0091: Chosen characters of a secret](adr/0091-chosen-characters-of-a-secret.md)
- [0092: Codes and sign-in links sent to the person, through fumi](adr/0092-codes-and-links-sent-to-the-person.md)
- [0093: Use Recludat in a managed browser](adr/0093-recludat-managed-vault.md)
- [0094: Share the provider and managed client through Recludat packages](adr/0094-recludat-packages.md)
- [0095: Close a site's notice of a sign-in Pateat made](adr/0095-close-notices-of-own-sign-ins.md)

This layout follows the useful separation in
[Kogane ADR 0041](https://github.com/risu729/kogane/blob/main/docs/adr/0041-documentation-scope.md),
with fewer document classes and no duplicated roadmap/status history.
