# ADR 0094: Share the provider and managed client through Recludat packages

Status: accepted by the owner on 2026-12-20 before 20:21 UTC (exact time
unavailable), "shall we first do this move, pateat -> recludat, and migrate the
Pateat side to use these npm packages". Implemented for the local extension and
the managed adapter with an injected transport. This amends
[ADR 0005](0005-bitwarden-local-crypto.md) and
[ADR 0093](0093-recludat-managed-vault.md). Live managed access remains
unverified.

Date: 2026-12-20

## Context

Pateat's local extension and Recludat's private vault both interpret encrypted
Bitwarden data and WebAuthn requests. Independently editing those rules or
building one product from a checkout of the other can leave consumers using
different versions of the same checks.

## Decision

Pin two public [Recludat](https://github.com/risu729/recludat) packages by
exact version and integrity in the lockfile. The owner approved moving
the implementation and consuming the npm packages. An agent chose the
specific entry points and injection interface below. The owner has not
separately confirmed those details.

- The installed extension uses `@risu729/recludat-provider` locally for
  provider HTTP, account admission, SDK integration and vault operations.
  Pateat still controls connection lifetimes, permissions, storage and the
  release of values. The provider's WebAuthn helpers implement request
  admission and assertion assembly. Pateat applies its own policy, chooser
  and browser checks.
- The [managed entry point](../../apps/extension/src/vault/recludat-client.ts)
  uses `@risu729/recludat-client` and its matching WebAssembly module. The
  managed host supplies an authenticated exchange for one account. The
  adapter uses the provider's metadata and WebAuthn exports without loading
  the SDK, provider transport or local vault. The installed build has no
  managed entry point.

## Consequences

Provider tests and release artifacts belong to Recludat. Pateat keeps
consumer tests with synthetic fixtures, browser probes and the
[Corresponding Source](../sdk-source.md) checks for its own builds.
A package update needs a review of the consumed exports, licenses and
bundled code. This change grants no additional browser permissions or
authority to access or edit vaults.

## Alternatives

- Keep a provider in each repository. Both copies would need coordinated
  fixes and independent compatibility checks.
- Import a pinned Pateat checkout into Recludat. That couples package
  builds to the extension's private source layout and leaves Pateat
  unable to consume the same published artifact.
- Use the managed client for the installed extension too. That would
  introduce a remote dependency for existing local users and require a
  separate decision about permissions and credential handling.
