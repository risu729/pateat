# ADR 0013: Service-held recipes, settings and account bindings

Status: accepted by the owner on 2026-10-10. Amends the local-first statements
in [ADR 0001](0001-local-login-boundary.md), [ADR 0003](0003-service-and-ai.md)
and [ADR 0009](0009-install-time-https-site-access.md). The binding format below
is the current contract in `packages/contracts`. `/v1/settings` stores it as
part of the settings document, but the executor does not use it yet (see the
[plan](../plan.md)). Amended on 2026-10-11 by
[ADR 0021](0021-account-choice-outside-settings.md): the extension's toolbar
popup also edits the current site's default account and exclusion, and manual
and one-time account choices are made there. Amended on 2026-10-11 by
[ADR 0023](0023-synced-vault-policy.md): item selection, field exclusions and
custom-field review are synced and edited on the extension's settings page, and
synced account references gain the provider server (implemented on 2026-10-15,
except the popup's binding review). Amended on 2026-10-11 by
[ADR 0027](0027-per-account-login-routes.md): recipes carry routes and
second-factor handlers chosen per account, a binding covers the slots of the
route it uses, and generation maps slots to custom fields by name (handlers and
custom-field names are implemented, with a `hidden` slot kind that follows the
Hidden fill rule below, and so are `password` route variants, where a binding
covers the slots of the variant the login uses; the `passkey` and `sso` routes
are not yet). A generated mapping becomes an item's binding after its first
`authenticated` login, and another item's saved binding of the recipe is reused
by name
([ADR 0027](0027-per-account-login-routes.md#implementation-choices)).

Amended on 2026-10-14: the implemented cache-overflow behavior below applies
revocations without advancing past skipped active changes
([revocations while the cache is full](#amendment-revocations-while-the-cache-is-full-2026-10-14)).
A second amendment on 2026-10-14 adds non-growing active updates and durable
bounded lookahead recovery
([durable recovery](#amendment-durable-recovery-under-cache-pressure-2026-10-14)).

Amended on 2026-10-14 by
[ADR 0029](0029-local-sign-in-state.md#amendment-unconfirmed-completion-2026-10-14):
a binding and an automatic or popup account choice are saved only after a
confirmed `authenticated` login, never after an unconfirmed completion
(implemented).

Amended on 2026-10-18 by [ADR 0049](0049-start-at-a-later-step.md) (owner, 01:40
UTC, implemented): an attempt may also start at a later `fill` step the page
shows when no first step does ([Recipe lookup](#recipe-lookup)).

Amended on 2026-10-19 by
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot)
(owner, 22:48 UTC, implemented): a saved binding is no longer saved only once.
The slots of a login's route that it does not name are filled as for an item
without a binding, and after `authenticated` they are added to it, keeping each
of its entries; a binding's entries are never replaced.

Amended on 2026-10-18 by
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-18-slot-names-from-the-page)
(owner, 08:58:31 UTC): custom-field slot names come from the page's text, so the
check before recipes are shared covers them
([sharing review](#amendment-2026-10-18-slot-names-in-the-sharing-review)).

Amended on 2026-10-19 by [ADR 0058](0058-automatic-recipe-removal.md) (owner,
20:28 UTC, implemented): the service also revokes an active recipe that has not
been written or reported in a login for 90 days, so the owner is no longer the
only one who revokes.

Amended on 2026-11-18 by
[ADR 0060](0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)
(owner, 2026-11-19 01:37 UTC): a recipe starts on the other paths in its
`starts` too
([Recipe lookup](#recipe-lookup)).

Amended on 2026-12-09 by [ADR 0091](0091-chosen-characters-of-a-secret.md)
(owner, 16:25 UTC, implemented): a fill field of a secret's chosen characters
takes a password or Hidden value, and one character of it goes into each member
of its group, a `password` or `tel` input of `maxlength` 1 or a select; so one
character of the login password may go into such a `tel` input or select
([Fill restrictions](#fill-restrictions)). Whole values keep the rules below.

Date: 2026-10-10

## Context

Login needs saved recipes and, per account, a mapping from recipe slots to vault
fields. The owner requires that this data survive an extension reinstall and be
shared across machines. The service is per owner but must support several
owners.

## Decision

### Source of truth

The owner-scoped sync service is the source of truth for settings, recipes and
account bindings. The extension keeps only a last-known-good cache of what it
last synced. Login keeps working from that cache while the service is offline,
and a reinstalled extension restores the data by syncing again. Vault keys and
unlock material, provider sessions and the device's service credential stay
device-local.

Settings, recipes and bindings are edited on the service's owner-authenticated
web UI (initially behind Cloudflare Access). The extension's settings page is
deferred. The extension keeps only the pages that handle local secrets: vault
connection, re-authentication and unlock, and service pairing.

Running without the service, including direct AI calls from the extension, is
later scope. Designs must not rule it out.

### Device-independent references

Synced data refers to vault items by provider account ID and item ID, which are
the same on every device. This applies to account bindings and site defaults.
Custom fields are referenced by name, because the current local IDs
(`custom.<snapshotId>.<index>`) differ per device and per sync. When several
custom fields share a name, the reference also stores its position among them
and how many there are; if that count changes, the binding is not used until it
is reviewed again. Swapping two same-name fields in the vault keeps the count,
so the binding then fills the other field; this is a known limitation. Item and
field names are stored for display and logging; a site default keeps its
optional `itemName` for the same reason (owner decision, 2026-10-11). Site
defaults and bindings saved on a device also keep that vault connection's label
as an optional, display-only `accountName` (2026-10-11).
[ADR 0023](0023-synced-vault-policy.md) converts the other settings that used
local IDs (item selection and field exclusions) to synced form, adds the
provider server to these references, and decides where custom-field review
happens and how its state is synced.

### Recipes and account bindings

A recipe holds only site structure: origin, step paths, element locators, slots
and completion conditions. Recipes can be shared between users later. An account
binding belongs to one owner, one recipe and one vault item, and is never
shared. Bindings are stored in the synced settings document next to the site
defaults:

```json
{
  "recipeId": "example-bank-signin",
  "origin": "https://bank.example",
  "provider": "bitwarden",
  "userId": "00000000-0000-4000-8000-000000000001",
  "itemId": "00000000-0000-4000-8000-000000000002",
  "itemName": "Example Bank",
  "slots": [
    { "slot": "branch", "field": { "custom": "Branch number" } },
    { "slot": "pin", "field": { "custom": "PIN", "position": 1, "count": 2 } },
    { "slot": "password", "field": "password" }
  ]
}
```

AI generation is the main way to create recipes and bindings. The AI receives
the names of the fields allowed for automatic fill (with positions for duplicate
names), never values, item IDs or account IDs, and returns a slot-to-field
mapping in the same form. The service or extension combines that mapping with
the selected item to form the binding. The web UI therefore needs no item or
field picker.

A saved account choice selects the item. Without one, when the provider URI
match finds exactly one eligible item, the attempt uses that item, and the
choice is saved only after the outcome is `authenticated`. Nothing is saved on
`credential-rejected` or an unknown outcome. A saved choice wins even if more
items match later; deleting it restores automatic choice, and since 2026-12-25 a
saved choice whose item is gone from the vault is passed over
([ADR 0025](0025-automatic-vault-sync.md#amendment-2026-12-25-a-saved-default-whose-item-is-gone)).
(Since 2026-10-19 a
saved binding that lacks a slot of the route is widened by the slots the login
filled, after `authenticated`; its entries are kept, see the amendment in the
status above.) Two or more matches still need a manual choice, and so does a
single match whose account is connected more than once (`account-ambiguous`, as
for a saved choice of that account; 2026-10-11). The manual choice is made in
the toolbar popup and is saved like an automatic one, only after
`authenticated`, unless the user marks it as one-time
([ADR 0021](0021-account-choice-outside-settings.md)). Until AI generation maps
slots, an automatic choice binds only the slots named `username`, `password` and
`totp` to the item's login username, password and TOTP; a recipe with any other
slot needs a manual binding. Until AI generation exists, development writes
recipes through the existing `/v1/recipes` API and bindings through
`/v1/settings`, both with a paired device credential.

### Recipe lookup

Lookup returns every cached recipe for the document's origin. A separate
selector picks the recipe and the step a new attempt starts on. For now it
allows only a recipe's first step and refuses when more than one recipe starts
on the page, so a site that goes straight to its password page does not start an
attempt. On-screen step detection can replace the selector later without
changing the stored format. Since [ADR 0049](0049-start-at-a-later-step.md)
(2026-10-18) the extension's runtime, beside this selector, also starts an
attempt at a later `fill` step the page shows when no recipe's first step does,
with the stored format unchanged.

Since
[ADR 0060](0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)
(amended 2026-11-18, owner 2026-11-19 01:37 UTC), a recipe also starts on the
other paths in its `starts`, where a page showed one of its sign-in layouts'
first page unchanged; the one-recipe-per-page rule counts those paths too.

The owner decided on 2026-10-11 when an attempt starts and how long it waits:

- A new attempt starts when a recipe's first step is ready on the current path,
  not only at page load. A page on an origin with recipes watches for those
  first steps while it is open, so a form rendered after a same-document URL
  change (`history.pushState`) or inside a dialog that opens later still starts
  an attempt. A `fill` step is ready when each target is one writable input, a
  `click` step when its target is one enabled visible button and an `assert`
  step for a present element when that element exists; a `wait` step or an
  `assert` step for an absent element starts as soon as the path matches. Pages
  on origins without recipes do not watch. A document stops watching once it
  starts an attempt or the attempt is refused for account or policy reasons, and
  a tab that already has an attempt resumes it instead.
- After an attempt starts, each `fill` and `click` step waits up to 10 seconds
  for its elements, checking every 50 ms and continuing as soon as they are
  ready. When the limit passes, the step fails with `structural-mismatch`
  without filling or clicking, and the tab does not try again. Confirming an
  advance by the next step's elements has the same 10-second limit; when that
  passes, the outcome is unknown, as for any submission whose result cannot be
  seen. The page is never blocked while Pateat waits; a person can keep using
  it.

### Fill restrictions

The executor enforces these regardless of where a recipe came from:

- The login password fills only `type=password` or
  `autocomplete=current-password` inputs.
- A Hidden custom field fills those password inputs or short numeric inputs
  (`inputmode=numeric`, `type=tel` or `type=number` with `maxlength` 1 to 10),
  so a `type=tel` PIN works but a `type=text` passphrase input is refused. A
  Linked custom field follows the rule of the field it reads; one linked to the
  login password gets the password rule. The owner chose this on 2026-10-10. A
  personal detail filled from a linked field, such as a birth date or a secret
  question's answer kept in a Hidden field, follows
  [ADR 0061](0061-personal-details-during-a-login.md)'s rules instead, and so
  does a Hidden field that answers a verification page's secret question
  (ADR 0061 amendment of 2026-12-25).
- TOTP fills only `autocomplete=one-time-code` or short numeric inputs; the
  length limit is set at implementation. Amended by ADR 0027 (amendments of
  2026-11-07, 2026-11-08 and 2026-11-21): also a text input without `maxlength`,
  or with one of 6 to 10, that the judge names as a `totp` handler's code field.
- All fills of one step share one form owner, or all have none.

There is no per-binding exception. A bank PIN input with `type=tel` therefore
cannot receive the vault password; this is a known limitation to revisit if such
failures are common. The provider URI match still gates every origin, following
the official clients with the differences recorded in the
[architecture](../architecture.md).

When recipe sharing is built, a shared recipe is untrusted input. It is imported
without approval, and the fill restrictions above still apply. Recipes are
checked for personal data, such as user IDs in paths, before they are shared.

## Alternatives

- Putting vault field names, or a selector-to-field map, directly in the recipe
  instead of slots (owner kept slots on 2026-10-10): the recipe could not be
  shared, because field names are per user, and it would expose the owner's
  vault naming. Two accounts on one site with differently named fields would
  need two copies of the recipe, and a recipe revision with new selectors would
  invalidate every binding. With slots, a revision keeps bindings valid while
  slot names are unchanged.
- Extension-local storage as the source of truth: `storage.local` is cleared on
  uninstall and is not shared across machines.
- `storage.sync`: the
  [Chrome documentation](https://developer.chrome.com/docs/extensions/reference/api/storage)
  (checked 2026-10-10) limits it to 102,400 bytes and 8,192 bytes per item, and
  a [developer report](https://habr.com/en/articles/993286) says it is also
  cleared on uninstall.
- Storing settings and recipes in the vault: needs vault write support, which is
  later scope, and ties the data to one provider.

## Consequences

Real logins depend on a deployed service, device pairing and the extension sync
client, and provisioning the service needs the owner's approval. The service now
holds provider account IDs, vault connection labels and item and field names, in
addition to the site origins it already held through site defaults and recipes.
A device the service rejects with a 401 keeps using its cached recipes but
receives no further changes, revocations included, until it is disconnected and
paired again; disconnecting clears the cache. A device whose cache is full keeps
using the recipes it has in the same way until recipes are removed on the
service.

## Amendment: Revocations while the cache is full (2026-10-14)

The owner approved this change on 2026-10-14 at 07:24 UTC in
[issue #544](https://github.com/risu729/pateat/issues/544). This replaces the
final cache-full consequence above: a full cache keeps its remaining recipes,
but a bounded revoke-only walk still applies removals, including those after the
page that does not fit. These writes keep the old persisted cursor, so active
changes remain pending and their order is preserved. A later active change in
the walk does not restore a revoked recipe; it stays missing until normal sync
can apply that change's full page.

Normal sync and the revoke-only walk share the 50-page limit, including the
blocked page. Revocations outside that walk wait for a later sync; this is not
an unlimited revocation scan. After walking, sync retries the blocked page once
from the persisted cursor, with one additional request. Removals free room for
active changes only when the whole blocked page fits, at which point normal
sync advances the cursor. If it still does not fit, sync reports `cache-full`.
Each page's removals are saved before requesting another page, so a later
transport failure leaves those revocations applied. An overflow containing only
active changes writes nothing unless the retry fits.

## Amendment: Durable recovery under cache pressure (2026-10-14)

The owner approved the cache-pressure recovery follow-up on 2026-10-14. This
amends the revoke-only behavior above: lookahead also saves a newer active head
of an already cached recipe when its serialized UTF-8 document does not grow.
It never adds a missing recipe during lookahead. The applied cursor stays with
the last complete page; pending additions and growing updates remain pending.
Normal replay ignores equal or older revisions already held, so it neither
undoes a saved newer shrink nor counts that replay as another update.

Lookahead checkpoints its last scanned sequence in a separate trusted
`storage.local` record containing only the service origin, device ID, applied
cursor and scan cursor. It contains no recipe bodies or tombstone history and
has constant space independent of the backlog. The serialized recipe cache
retains its actual 2 MiB cap, including its envelope; an exactly full old cache
can still checkpoint. A valid cache of the same device and applied cursor is
required to resume a checkpoint. Advancing the applied cursor invalidates the
old checkpoint; an absent, corrupt or differently bound cache starts normally.

Each run still shares 50 page reads between normal sync and lookahead, plus one
fresh retry from the applied cursor. A blocked cursor's next run resumes
lookahead after the checkpoint, so freeing heads beyond 50 pages are reachable
across worker restarts. Safe cache writes finish before checkpoint writes; a
checkpoint failure repeats work without skipping an unwritten reduction. A
transport failure or rejection preserves earlier saved reductions. Clearing
waits behind pending cache and checkpoint writes, then removes both records, so
a late durable write cannot restore a disconnected device's state.

The service returns each recipe's current head, ordered by its globally
increasing sequence; updating or revoking it replaces that head and moves it
forward. Requests bypass HTTP caches. Retry refetches these current heads after
lookahead rather than applying the saved pre-scan page. Thus a revocation seen
in lookahead cannot be resurrected by that earlier active response. A later
strictly newer republication can be added when its whole fresh page fits.
This relies on the service's current-head contract, not on retaining an
unbounded historical feed or a tombstone history in the extension.

With a finite settled feed whose current active documents fit the service's
1.5 MiB cap, repeated successful bounded runs eventually reach its reductions
and apply pending pages. The cap alone does not promise completion during
continuous service changes, unavailable storage or failed requests. Until a
whole page fits, the outcome remains `cache-full`; successful partial normal
progress beyond one run's budget remains `incomplete`. Logged changes count
only successfully written additions, updates and removals.

## Amendment 2026-10-18: slot names in the sharing review

Recipe slot names other than `username`, `password` and `totp` are now page text
([ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-18-slot-names-from-the-page)),
such as `店番号` or a label that shows a person's display name. The
personal-data check before a recipe is shared covers them as it covers paths and
locators. Recipe sharing is not built yet.

## Amendment 2026-10-23: the settings merge base before each write

The owner asked on 2026-10-23 at 22:24 UTC to fix a lost merge base found by a
model of the settings sync: an upload whose answer was lost, or a download whose
base record was, left a base older than the writes made, and the next merge put
back what another device changed since. The extension now records the base
before each write it makes. Each upload carries a new write ID, and the service
stores the ID of each device's own last winning settings write
(`devices.settings_write_id`), which `GET /v1/settings` answers to that device
as `written`. A device learns from it whether an upload whose answer was lost
committed; no other client sees it. The [plan](../plan.md#service-sync-progress)
describes the records, and the architecture lists the cases still not handled.
