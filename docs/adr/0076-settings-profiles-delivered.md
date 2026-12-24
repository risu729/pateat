# ADR 0076: Settings profiles, delivered

Status: accepted by the owner on 2026-10-23. The owner chose each point marked
"owner" below on 2026-10-19 and 2026-10-23; the rest follow the accepted
[ADR 0024](0024-settings-profiles.md) or were chosen by the implementation and
are marked so. Supersedes the temporary proposal that was ADR 0054 on the
[#664](https://github.com/risu729/pateat/pull/664) branch. The
[2026-11-07 amendment to ADR 0030](0030-pairing-without-warp.md#2026-11-07-amendment-one-access-application)
replaces the WARP and separate-pairing-application boundary below; the accepted
text is preserved as history.

Date: 2026-10-23

## Context

[ADR 0024](0024-settings-profiles.md) split the settings document into profile
parts and owner parts and described profiles as later work. This change builds
them for the parts that exist today: `excludedSites` and `siteDefaults` are per
profile, and `bindings` stay the owner's. `repromptSites` (the sites that ask
for the master password, ADR 0021) joined the profile parts on 2026-10-23, and
so did `passkeyBrowserSites` (the sites whose passkey requests go to the
browser, ADR 0007), `loginInPrivateWindows` (automatic login in private windows,
[ADR 0062](0062-log-in-again-after-a-logout.md)) and ADR 0023's lists
(`accountPolicies`, `itemPolicies` and `customFieldReviews`), as did the popup's
`popupPageSection` choice
([ADR 0038](0038-login-status-badge.md#amendment-a-synced-setting-hides-the-popups-section-2026-10-23)),
stored only while `false`. `detailLinks` (the links to the vault fields that
hold a login's personal details, ADR 0061) joined the owner's parts beside
`bindings` the same day: like a binding, a link names a vault item and field for
one login item on one site, which does not depend on how a browser is used. ADR
0035's page permissions joined the profile document (`profileDocument` in
`services/api/src/settings-store.ts`) and the extension's merge in November
2026; its delivery 2 also adds their extension editors and pairing-replacement
warning.

## Decision

### Storage and revision

- `profiles` holds each owner's profiles (`owner_id`, `id`, `name`, `document`,
  `deleted_at`); `devices.profile_id` names the profile each device uses;
  `settings` keeps the owner's `bindings` and the owner's one revision.
- One revision per owner covers every profile and the bindings (owner, Q3). A
  login saves a site default and a binding together, and a device moved to
  another profile must not have an in-flight write land in the old one, so
  moving a device also advances the revision.
- Migration `0031_settings_profiles` deletes every `settings` row instead of
  converting it (owner, Q8): the product has no release to keep. Each owner gets
  a profile named "Default" whose ID is the owner's ID, and every device uses
  it. The first device to sync uploads its settings again.

### Pairing

- An owner's first pairing creates the owner, a profile named "Default" and the
  device in one batch.
- A later pairing must name a profile: `POST /pair` without `profileId` or
  `newProfile` answers 409 `profile_required` with the owner's profiles, even
  when there is only one, so a reinstalled agent browser never takes the local
  browser's wider settings silently (ADR 0024).
- The extension's settings page then asks which profile the device uses, with a
  choice to create a new one named after the device by default (owner, Q4: "make
  it possible to create a new profile and so on, too"). A new profile has no
  document until the device's first sync, which uploads the device's own
  exclusions and saved accounts into it (`newProfile: true` on
  `GET /v1/settings`).
- Choosing an existing profile replaces the device's exclusions, allowed sites
  ([ADR 0077](0077-allowed-sites.md)), sites that ask for the master password
  and saved accounts with the profile's (owner, Q4: "use the service's"). When
  the device holds any, or has the allowed sites on, the page first shows a
  warning with their counts and three buttons: **Pair and replace**,
  **Create a new profile instead** and **Back** (owner, Q4: "the warning screen
  is needed").
- Bindings belong to the owner, so they keep merging both ways when a device
  adopts a profile (implementation).

### Managing profiles

- `/manage/profiles` lists each profile with the devices that use it, renames
  it, creates one copied from another and deletes one (owner, Q5). Inheritance,
  where a profile follows another's later changes, stays out.
- Deleting is refused while any device that is not revoked uses the profile, and
  the refusal names those devices (owner, Q5); the owner's last profile cannot
  be deleted (implementation). Deleting removes the profile's document, so its
  exclusions, allowed sites, master-password sites, passkey sites and saved
  accounts leave the service; only the row stays, with its name and
  `deleted_at`, so revoked devices still name it (implementation).
- Names follow device labels' rules and are unique per owner, ignoring case
  (implementation).
- The devices page moves a device to another profile; the Sites pages edit one
  profile at a time, and the read-only Vaults page lists one, showing which only
  when there are several and remembering the choice for the browser tab
  (implementation).

### Editing another profile from the extension

- The extension's settings page can edit another profile with its own vault
  catalog (ADR 0024). Its requests go to `/extension/profiles`, behind the
  host-wide Access application (`ACCESS_AUD`), which then required WARP, and
  only from an extension the pairing allowlist names (owner, root A on
  2026-10-19); for reads, see the next point. The "pateat pair" application of
  [ADR 0030](0030-pairing-without-warp.md) was not accepted there, so a browser
  without WARP could pair but could not edit other profiles; this ADR left ADR
  0030 unchanged. Its 2026-11-07 amendment removed that application, above.
- Chrome leaves `Origin` out of an extension page's `fetch` `GET` to a host the
  extension can access (seen in Chromium 153, issue
  [#1124](https://github.com/risu729/pateat/issues/1124)), so the allowlist
  cannot be checked on reads. A read is also accepted without `Origin` when it
  carries `Sec-Fetch-Site: none` and `Sec-Fetch-Mode: cors`, which no request
  whose answer a page can read carries. Any extension with host access passes
  that, but it can already read the same profiles through `/manage/api` (ADR
  0020's threat model). Writes still need a listed extension's `Origin`, which
  Chrome sends on `PUT` (implementation, 2026-10-29; changes the owner's rule
  above for reads only).
- A `403` with `extension_not_allowed` tells the editor that the service does
  not list this extension; any other `403` is a refused sign-in
  (implementation).
- The editor changes a profile's exclusions and saved accounts; a save keeps the
  profile's vault policy (ADR 0023) as it was (implementation).
- When the sign-in is missing or expired, the editor shows
  **Open sign-in page**, which opens `/extension/signed-in` behind the same
  application.
- A device credential never selects or edits another profile.

## Consequences

- An agent browser can use its own exclusions and saved accounts while sharing
  the owner's bindings, recipes, Claude credentials and spending.
- Pairing a further device always takes one more choice.
- Existing service settings were deleted once by the migration; devices upload
  theirs again on their next sync.

## Alternatives

- Per-profile revisions plus a binding revision: a login's site default and
  binding would need two compare-and-set writes, which ADR 0024 already
  rejected.
- Keeping the device's entries when it takes an existing profile: the owner
  chose the profile's, with the warning and the new-profile choice instead.
- Editing other profiles under "pateat pair": it would have let a browser
  without WARP change the policy other browsers use, which ADR 0030 did not
  allow before its 2026-11-07 amendment.
