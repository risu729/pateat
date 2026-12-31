# ADR 0023: Synced item selection, field exclusions and custom-field review

Status: accepted by the owner on 2026-10-11 (12:02 and 12:15 UTC). Amends
[ADR 0013](0013-service-held-recipes-and-settings.md) (resolves its open item on
settings that use device-local IDs, and keeps their editing in the extension)
and [ADR 0021](0021-account-choice-outside-settings.md) (the popup may also
repair one binding). Implemented on 2026-10-23, with the toolbar popup's
reporting and binding review implemented on 2026-11-12
([implementation notes](#popup-implementation-2026-11-12)). The owner approved
the [implementation notes](#implementation-notes-2026-10-15) on 2026-10-23
(12:43 UTC), with the first settings sync not applying to a device used without
the service, and chose the read-only Vaults tab of the owner web UI (12:44 UTC).
Amended the same day: 1,000 `excludedFields` per item instead of 50, and a
settings-page save records evidence only for the snapshot the page showed (see
the notes). The three lists are settings profile parts
([ADR 0076](0076-settings-profiles-delivered.md)).

Date: 2026-10-11

## Context

ADR 0013 left open how settings that use device-local IDs are converted to
synced form, and where custom-field review happens. Each device keeps one
`connections[]` entry per vault connection:

```json
{
  "connectionId": "7d0f3c1e-…",
  "enabled": true,
  "selection": { "mode": "selected", "groupIds": ["<folder UUID>"], "itemIds": ["<item UUID>"] },
  "excludedItemIds": ["<item UUID>"],
  "excludedFields": [
    { "itemId": "<item UUID>", "fieldId": "login.password" },
    { "itemId": "<item UUID>", "fieldId": "custom.<snapshotId>.2" }
  ]
}
```

`connectionId` is random per device, and a custom field ID changes with every
vault sync. Folder, collection and item IDs and built-in field IDs
(`login.password`, `card.number`, …) are the provider's and are the same
everywhere. None of this is synced today, so a reinstall or another device
starts with every item allowed.

Custom-field review is device-local too. When an item that has custom-field
exclusions changes, `fieldPolicies[].quarantinedItemIds` blocks it until the
settings page saves a review, which starts with every current custom field
excluded.

## Decision

### Synced shape

The settings document gains two lists, so that a merge works per account and per
item:

```json
"accountPolicies": [
  {
    "provider": "bitwarden",
    "server": "cloud-us",
    "userId": "00000000-0000-4000-8000-000000000001",
    "accountName": "Personal",
    "enabled": true,
    "selection": { "mode": "selected", "groups": [{ "id": "<folder UUID>", "name": "Banking" }] }
  }
],
"itemPolicies": [
  {
    "provider": "bitwarden",
    "server": "cloud-us",
    "userId": "00000000-0000-4000-8000-000000000001",
    "itemId": "<item UUID>",
    "itemName": "Example Bank",
    "selected": true,
    "excluded": false,
    "excludedFields": [
      "login.password",
      { "custom": "PIN", "position": 2, "count": 2 },
      { "custom": null, "position": 1, "count": 1 }
    ]
  }
]
```

- Keys are `provider` + `server` + `userId` for an account and the same plus
  `itemId` for an item. The existing three-way settings merge uses them; a whole
  entry wins.
- `server` is `"cloud-us"`, `"cloud-eu"` or a self-hosted server's normalized
  origin (`normalizeBitwardenProfile`'s `url.origin`), because a self-hosted
  server can return any user ID. It is also added to catalog connections, to the
  account reference of `bindings` and `siteDefaults`, and to the binding merge
  key; site defaults stay keyed by origin. A connection whose `provider` and
  `userId` match an entry but whose `server` differs is refused like
  `account-ambiguous`, so its exclusions are never silently dropped. Self-hosted
  server origins are therefore stored on the service.
- The same account connected twice on one device is refused as
  `account-ambiguous`, as for site defaults. A locked connection whose `userId`
  is unknown stays `vault-unavailable`.
- `enabled` is synced in `accountPolicies`; an account with no entry is not
  used, as a new connection is disabled today. Disabled connections stay
  unlocked and can be synced by hand, but are not used for login or passkeys and
  are left out of automatic vault sync. A device that should differ will use
  another settings profile, which the owner asked to design for
  ([ADR 0024](0024-settings-profiles.md)).
- Built-in fields keep their IDs. A custom field is named like a binding
  reference, by name with `position` (from 1) and `count` among fields of that
  name, but it is a separate type: `count` may be 1, and unnamed fields (catalog
  `name: null`, including names over 200 characters) form the group
  `custom: null`.
- A reference that no longer resolves (name gone, `count` changed, a name
  without `position` now ambiguous) blocks the item until it is reviewed; an
  exclusion never silently stops applying.
- Names (`accountName`, `groups[].name`, `itemName`) are for display only.
- Local `connections[]` keeps only `connectionId`, plus `enabled` for the
  unsynced `dummy` provider of the preview and probe builds. The device applies
  the synced lists to its live catalog at each eligibility check, as bindings
  are resolved today. `fieldPolicies` is removed.
- Limits: 100 `accountPolicies`, 1,000 `itemPolicies` and 1,000
  `customFieldReviews`, 1,000 `excludedFields` per item (50 until 2026-10-23: a
  review starts with every custom field excluded, so an item with more than 50
  could not be reviewed), within the settings document limit (120 KiB, and 768
  KiB since 2026-12-31). Items without a selection, exclusion or review are not
  listed. The `dummy` provider is not synced.

### First settings sync

A paired device records whether a settings sync has completed since pairing and
does not use any vault item, for login or passkey assertions, until one has.
This covers a reinstall that connects its vault before or after pairing. A sync
whose merge does not fit is not a completed sync, and a device rejected with 401
stays blocked. A device that was never paired is unaffected, and so is one used
without the service: it has no settings sync to wait for (owner, 2026-10-23).

### Editing and trust

Item selection, field exclusions and custom-field review are edited on the
extension's settings page, because only devices have the item and field lists.
This extends ADR 0021's amendment of ADR 0013 (site defaults and site exclusions
in the settings page and popup) to these settings. The owner web UI first only
lists them.

Settings from the service may remove exclusions or widen the selection, as they
already may for `excludedSites`. The owner accepted this for now; requiring each
device to approve loosening changes, possibly in bulk, is later work.

### Custom-field review

Review state is synced per item:

```json
"customFieldReviews": [
  {
    "provider": "bitwarden",
    "server": "cloud-us",
    "userId": "00000000-0000-4000-8000-000000000001",
    "itemId": "<item UUID>",
    "evidence": "bitwarden-v1:sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "revisionDate": "2026-10-11T07:10:03.1234567Z"
  }
]
```

- `evidence` is the SHA-256 of the encrypted custom-field evidence the device
  already compares (`customEvidence`: the cipher's sealed `data` or encrypted
  `fields`, its `key` and `organizationId`), serialized in a fixed order. The
  `bitwarden-v1:` prefix names the provider and that serialization, so another
  provider or a later format uses its own prefix. Pateat passes the server's
  ciphertext through unchanged, so every device computes the same value for the
  same item revision. Only this hash reaches the service, never names or values.
- `revisionDate` is the cipher's raw `revisionDate`, compared as an instant.
- An item with custom-field exclusions (or a review record) is usable when its
  current evidence matches. Otherwise:
  - if the local `revisionDate` is strictly older than the record, the device's
    vault is stale: the item stays blocked and the settings page asks for a
    vault sync instead of a review. If it is still older right after a vault
    sync, review is offered;
  - otherwise the item waits for review.
- When the evidence changed but the custom fields themselves did not (Bitwarden
  re-encrypts the whole item on every save), the device compares the old and new
  decrypted custom fields inside the crypto host and, if they are equal, writes
  the new evidence as reviewed without asking. This also covers a Bitwarden key
  rotation, which changes the evidence of every item. That comparison belongs to
  the automatic vault sync design; a device without the old snapshot relies on
  the synced record.
- Adding the first custom-field exclusion records the current evidence. A review
  starts with every current custom field excluded, as today.
- An item waiting for review is reported on the settings page and in the toolbar
  popup. A review made on one device takes effect on another at that device's
  next settings sync, so its first login there may still be refused.
- Records are not deleted because an item is missing locally, since a stale
  vault cannot tell a new item from a deleted one.
- Reviews from different devices merge per item; when two devices change the
  same item at once the service's copy wins, as for other entries.
- The service can mark an item reviewed, as it can remove an exclusion (see
  above).

### Binding review

Bindings that name custom fields are not generated yet; this sets their review
now so that it lands later as a small change.

- A binding reference that does not resolve (`field-missing`,
  `field-count-changed`, `field-ambiguous`) stops the login before any fill, as
  today. These reasons stay distinct. `binding-slots-mismatch` means the recipe
  changed and is not reviewed here.
- The stopped document is recorded as in ADR 0021 B
  (`{tabId, frameId, documentId, origin}`), the toolbar icon gets a badge, and
  the popup offers the item's fields that can fill that slot's input on the
  recorded document: not excluded, referenceable by name, and allowed by the
  existing fill rules. Only field names are shown.
- The choice is kept in `chrome.storage.session` for that document and the
  document is reconnected. The binding's slot is rewritten (for example
  `{ "custom": "PIN", "position": 3, "count": 3 }`) and synced only after the
  outcome is `authenticated`. This is the one edit the popup makes beyond ADR
  0021 A.
- Asking Claude to remap from field names is a later option.

## Alternatives

- Keep these settings device-local: a reinstall or another device loses them.
- Sync only item-level exclusions: no way to exclude one field such as a PIN.
- Review when the ordered list of custom-field names changes: misses value moves
  between fields and changes to unnamed fields, and would upload every
  custom-field name.
- Keep review per device: every device, and every reinstall, would review again.
- Review in the owner web UI: devices would have to upload all custom-field
  names of blocked items.

## Consequences

- ADR 0013's open item on device-local IDs and custom-field review is resolved
  here.
- The service learns which items have selections or exclusions (by ID and
  display name), a hash of their encrypted custom fields, and self-hosted server
  origins.
- `bindings` and `siteDefaults` gain `server`; with no stored data to keep
  before release, nothing is migrated.

## Implementation notes (2026-10-15)

Status: proposed by an agent and approved by the owner on 2026-10-23 (12:43
UTC), who found them technical or settled by the service being the source of
truth. These fill in details the decision above leaves open.

- `connections[]` keeps `{ connectionId, enabled }` only until the connection's
  account is known: the add form's "Use this vault" choice is applied at the
  first accepted vault sync, which creates an enabled account policy unless one
  is already synced, and the entry is then removed. Until then a connection
  added as unused is skipped, not reported unavailable, and Delete connection
  removes the entry. The `dummy` provider of the preview and probe builds uses
  the same `accountPolicies`, `itemPolicies` and `customFieldReviews` lists as
  other providers instead of `connections[].enabled`; its entries are never
  uploaded and stay on the device when a sync replaces the synced part. Its
  catalog connections name the server `cloud-us`.
- A custom-field exclusion is always written with `position` and `count`, also
  when `count` is 1; a reference without them is accepted and resolves when
  exactly one field has that name.
- An account connected twice on one device shares one account policy. Naming it
  from a site default, binding or automatic choice refuses as
  `account-ambiguous`, as before. A connection whose user ID has synced entries
  (account or item policies, or reviews) for another server is refused as
  `account-ambiguous` for every item, and the vault search reports it as
  unavailable.
- While a connection is locked, the catalog keeps the account ID of its last
  accepted snapshot (`lockedUserId`) only to tell whether the account is used,
  so a disabled, locked vault does not stop logins as unavailable.
- Item eligibility reports `review-required` for an item that waits for review
  or for a vault sync, and `vault-unavailable` while the first settings sync is
  pending.
- "Still older right after a vault sync" is recorded per connection and accepted
  snapshot in the device-local `olderAfterSync` list of the settings snapshot;
  until the next accepted snapshot those items are offered for review instead of
  another sync.
- A review record is carried to the new evidence after a vault sync only when
  the record matched the replaced snapshot's evidence and the crypto host found
  the item's decrypted custom fields equal
  ([ADR 0025](0025-automatic-vault-sync.md#protected-items-after-a-sync)).
- The settings sync merges an item's policy and its review record as one entry,
  so the side that wins takes both: a review is never paired with exclusions it
  did not choose.
- A settings-page save cannot change review records. It keeps the stored
  custom-field exclusions of an item that waits for review or a vault sync, and
  records the current evidence when an item gains its first custom-field
  exclusion. The save names the snapshot of each connection its draft was edited
  against (`shownSnapshots`, kept across the one automatic retry after a
  background conflict); when a connection's snapshot changed since, as after an
  automatic vault sync, no evidence is recorded and the item waits for review
  instead (2026-10-23). Item policies that select, exclude and name nothing are
  dropped.
- The evidence is the SHA-256 of the JSON of `{ data }` (a sealed cipher) or
  `{ fields }`, with `key` and `organizationId`, every object's keys in
  code-unit order.
- "A settings sync has completed since pairing" is a `settingsSynced` flag on
  the service record, set when a settings sync ends `synced`; a new pairing
  starts without it. Until then the catalog says `settingsSyncPending`, no item
  is eligible, and the settings page says why. A record that cannot be read
  counts as pending.
- The owner web UI lists the policies on a read-only Vaults tab
  (`/manage/vaults`), per account (owner's choice, 2026-10-23 12:44 UTC), for
  one settings profile at a time.
- `accountPolicies`, `itemPolicies` and `customFieldReviews` are kept per
  settings profile, as [ADR 0024](0024-settings-profiles.md) assigns them: each
  profile has its own, and a device that takes an existing profile takes that
  profile's policy with its exclusions and saved accounts
  ([ADR 0076](0076-settings-profiles-delivered.md)).

## Popup implementation (2026-11-12)

The popup lists items waiting for custom-field exclusion review and opens the
existing Bitwarden settings section. It never approves a review or changes
exclusions itself.

A fresh login stopped by `field-missing`, `field-ambiguous` or
`field-count-changed` offers a repair of its saved custom references, with every
broken slot chosen together. Candidates are named custom fields allowed by
current fill rules: Text, Hidden and Linked fields whose source is allowed and
text-like. Unnamed, excluded, empty, Boolean and reserved SSO fields are not
offered. A TOTP seed is offered only for a code slot. Duplicate names show
position and count. Broken built-in references, changed recipe slots and
failures outside those three reasons stay outside this repair.

Session storage records the stopped document, frame, path, top page, account,
vault snapshot, settings revision, service/device/profile identity, recipe
revision/layout, original binding and chosen override, without field values. The
override stays inactive while its session write is pending and is dropped if
that write fails. It restarts only that document, then follows only its exact
admitted attempt, whose plan read the override itself. If the session write
naming that attempt fails, the override is dropped and the attempt stops at its
first step without filling. Origin, destination, eligibility, field exclusions
and SSO checks still run, and so does Bitwarden's master password re-prompt: the
override stays with the document while the window asks, and the restart after
the password uses it without a second pick. A window closed or unable to open,
another document in that frame or a closed tab drops it. When the password is
verified but the restart never reaches the page, the override stays with that
page and item, and once the password grant has expired the next start asks for
the password again. The popup's polls never ask a page to announce again; only
its first successful read does, as after a worker restart.

Only confirmed `authenticated` saves the rewritten binding. Filling alone, an
unknown outcome or a rejection saves nothing, and a challenge saves nothing
until a confirmed sign-in of the same attempt. After a fill-only or
settled-unknown result, the used review stays in session storage until the tab
plans that recipe again, the settings change or the tab closes. A vault
replacement hold and the settings store's optional authorization guard keep the
final check inside the mutation queue: the profile, recipe and live catalog must
still match before the original binding is replaced at its expected settings
revision. Existing three-argument mutations keep their behavior. The normal
account saver cannot save a repair through another path: an attempt that took a
repair keeps no account choice, and derives none again. The recipe cache, device
recipes and pairing record supply mutation-epoch fences captured before their
reads. The final authorization and the synchronous mutator check those fences
and the provider's currently open snapshot, so a later recipe replacement,
pairing change or manual vault lock cannot hide behind an earlier awaited read.
A missing fence refuses the repair save without changing other account-saving
paths. The profile identity follows the settings-sync base's `localWrite` only
when the local change history proves that exact `service-sync` revision landed.
An uncertain profile identity refuses repair. Installed-Chrome and real-account
checks remain separate gates.

## Amendment: a connection nobody is signed in to (2026-12-24)

The owner's Chrome on release build `9e7bc41`, 2026-12-24 03:53:04 UTC: on
Resend, which has no saved default account, Pateat refused with
`vault-unavailable` although the Bitwarden Cloud connection was ready and
synced. The device's second connection, the synthetic Vaultwarden at
`127.0.0.1:8080`, had no provider session (`providerSession: none` in
`vault.state`) and its server was not running. Any connection that cannot be
searched made Pateat refuse rather than log in with another connection's
matches, because the unsearched one might hold another account of the site.

Decision (the owner's choice on a decision card at 13:15:28 UTC, worded
「サインアウト中の接続は飛ばす」):

- A connection nobody is signed in to on this device is `signedOut: true` in the
  vault catalog: it has no provider session, and no vault it could unlock
  offline, as one never synced here or logged out (a `disabled` record,
  [ADR 0075](0075-vault-lock-and-timeout.md)). Its items are not looked for: the
  site's matches, a page's passkeys, an SSO page's accounts and the toolbar
  count come from the other connections alone, and it does not make a saved
  default of another account `vault-unavailable`; a saved default of its own
  account still is.
- A connection that is signed in but locked, a locked vault whose sync sign-in
  was forgotten (it still unlocks with its master password), and one whose
  record or session cannot be read still hold back the login as before
  (`vault-unavailable`, with its `detail`).
- The cost the owner accepted: an account of the site kept only in a signed-out
  connection is not seen, so Pateat may log in with the one account it does see.
