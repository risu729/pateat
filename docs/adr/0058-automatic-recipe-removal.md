# ADR 0058: Recipes that are not used or cannot run are removed automatically

Status: accepted by the owner on 2026-10-19. At 20:23 UTC the owner wrote "cost
is fine; unused recipes should disappear on their own, how should that work?".
On the decision card "How should recipes that do not work or are not used be
removed automatically?" the owner chose "both" at 20:28:59 UTC: a recipe the
chosen item cannot run is revoked and generated again at once, and a recipe not
used for 90 days is revoked by the service. Parts A and B are implemented (local
tests only); see [Delivery](#delivery). Amends
[ADR 0013](0013-service-held-recipes-and-settings.md) (only the owner revoked
recipes) and [ADR 0016](0016-recipe-generation-trigger.md) (a page with a recipe
is not generated again).

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (accepted by the
owner on 2026-10-23 at 11:41 UTC; implemented on a branch, local tests only):
part B counts use per layout of a recipe
([Amendment: use per layout](#amendment-2026-10-23-use-per-layout)). Part A is
amended by [ADR 0041](0041-repair-stale-recipes.md) (accepted by the owner on
2026-10-23), which repairs the recipe instead of revoking it
([Amendment: repair instead of revoke](#amendment-2026-10-23-repair-instead-of-revoke)).
Amended on 2026-11-17 by an agent's choice, not confirmed by the owner: part A
counts a recipe as lacking the `password` route when none of its `password`
variants fills a password
([Amendment: a route that fills no password](#amendment-2026-11-17-a-route-that-fills-no-password)).

Date: 2026-10-19

## Context

A recipe left the service only when the owner revoked it on `/manage`. Two kinds
of recipe stayed for good:

- A recipe whose site the owner no longer uses. It keeps its place under the
  1,000 active recipes and the 1.5 MiB of recipe bytes an owner may hold
  ([service limits](../architecture.md#service-limits)), and every device keeps
  a copy.
- A recipe the chosen vault item cannot run. Generation runs only on a path
  where no cached recipe starts ([ADR 0016](0016-recipe-generation-trigger.md)),
  so while such a recipe exists, nothing generates one the item can run. The
  owner's example: a recipe that only presses a passkey button, for an item that
  has since lost its passkey and has only a password. Automatic login stays
  stopped on that site until the owner revokes the recipe.

A revoked recipe is generated again on its first page as the revision after its
tombstone (owner, 2026-10-12; `packages/generation/src/generate.ts`), under the
same recipe ID, so the owner's saved bindings and site defaults still apply to
it. One generation costs about $0.007.

## Decision

### A. A recipe the chosen item cannot run

When a login is about to start and the chosen item can take none of the recipe's
routes, but would take a route a recipe for this page can have, the device
revokes the recipe and requests generation for the page in the same visit.

An agent's choices beyond the owner's answer, not confirmed by the owner:

- The trigger is read from the item's facts and the recipe's routes only, never
  from the site ([ADR 0033](0033-no-site-specific-features.md)). A new login's
  plan refuses for the item's facts: every `password` variant it tried lacked a
  value the item does not hold (the `no-route` refusal of
  [ADR 0027](0027-per-account-login-routes.md), including an item without a
  password that cannot take the stop of
  [ADR 0036](0036-passkey-after-the-identifier.md), and one without its TOTP
  secret), and no variant was refused for its binding or a field it names. And
  the item holds what a route the recipe lacks needs: a discoverable passkey, on
  a page the passkey scripts run on
  ([ADR 0050](0050-http-pages-for-http-items.md)), while the recipe has no
  passkey button; or a password, while the recipe has no `password` variant. A
  passkey that is not discoverable never counts.
- A device revokes a recipe this way at most once per recipe ID in 30 days for
  each paired service and device, recorded before the request leaves; a failed
  request that did not reach the service, was rate limited or was rejected frees
  it again, and so does a conflict with a newer active revision, which revoked
  nothing. A regenerated recipe keeps its ID, so this bounds a page whose new
  recipe the item still cannot run, and the service's own retry windows do not.
- Only generated recipes (`gen-` IDs, derived from the origin and start path)
  are revoked, since only they are generated again under the same ID, and only
  when the page may be sent for generation now.
- Only a new login of the tab's own top-level page, at the recipe's first step:
  never a frame, a resumed login, one after an account switch or asked after a
  logout, a chooser's list ([ADR 0028](0028-account-chooser-login-pages.md)) or
  a login that starts at a later step
  ([ADR 0049](0049-start-at-a-later-step.md)), and not while a login of the
  recipe runs or is watched in any tab.
- The device pulls recipes only after the revocation, not settings, so a
  settings write does not stop another tab's login. A revocation answered as a
  conflict, as when another device changed the recipe first, pulls recipes the
  same way.
- The recipe is revoked even if another item that matches the page could run it;
  the 30-day bound limits what such an account loses.

### B. A recipe not used for 90 days

The service revokes an active recipe that has not been used for 90 days.

- A recipe counts as used when the service writes a revision of it (generation,
  a continuation page, a judged handler or marker, or a device write), when a
  device reports a login on it that ended, whatever its result
  ([ADR 0055](0055-login-records-sent-to-the-service.md)), and when a device
  starts a login on one of its revisions. A device sends the service that start,
  the recipe ID and revision only (`POST /v1/recipes/:recipeId/use`), so a login
  that sends no ADR 0055 record still counts: a fill-only login, one that stops
  before the password a passkey item lacks
  ([ADR 0036](0036-passkey-after-the-identifier.md)), or one that ends
  `policy-changed`. The head's `last_used_at` holds the newest of these.
- The revocation is an ordinary tombstone write, as the owner's revoke on
  `/manage` is: devices drop their copy on their next sync, the place under the
  limits is freed, and the next visit to the page generates the recipe again
  under the same ID.
- The service checks for such recipes whenever a device syncs recipes and
  whenever the owner opens the recipe list on `/manage`, since routine releases
  do not apply cron triggers. A recipe used again between the check and the
  write is not revoked.

An agent's choices beyond the owner's answer, not confirmed by the owner:

- Any ended login counts as use, not only a signed-in one, so a recipe that
  keeps failing is left to repair
  ([#617](https://github.com/risu729/pateat/pull/617)) rather than revoked as
  unused.
- Use is a login that started, not only one that ended: a device tells the
  service when a login starts on a recipe revision, at most once an hour for
  each revision.
- Entry recipes ([ADR 0031](0031-sign-in-entry-pages.md)) are never revoked as
  unused. Pressing an entry sends the service nothing, so the service cannot
  tell an entry pressed every day from one never pressed.
- A login record arriving for a revision older than the head still counts as use
  of the recipe.
- Existing recipes start from the newest of their last write and their last
  reported login.
- One check revokes at most 50 recipes; the next sync revokes the rest.

### Amendment 2026-10-23: use per layout

Accepted with [ADR 0060](0060-recipe-layouts.md) by the owner on 2026-10-23 at
11:41 UTC. A recipe now holds up to three layouts, and the service keeps each
layout's last use in `recipe_layout_uses`: a login that starts on it (the use
report names the layout), a login on it that ends, and a continuation, handler
or marker the service writes into it. A write that changes one layout is no use
of the others. A layout's last use is the newer of its creation and its last
reported use. The same check that revokes an idle recipe removes a layout unused
for 90 days, as a new revision without it, while another layout of the recipe is
used; such a removal, like a removal of one layout on `/manage`, is no use of
the recipe. When every layout is idle, the recipe is revoked as above.

### Amendment 2026-10-23: repair instead of revoke

Accepted with [ADR 0041](0041-repair-stale-recipes.md) on 2026-10-23. Part A no
longer revokes the recipe: the device sends its start page for repair, which
adds the route the item needs to a layout, or adds a layout, and keeps what the
recipe learned. A newer revision pulled from the service is tried first, without
a model call. The claim in `pateat.recipe-replacements.v1` bounds it to once per
recipe, device and missing route (`passkey` or `password`) in 3 days, so at most
two claims per recipe (owner, 2026-10-23 12:53 and 12:54 UTC: 30 days was too
long, and one account's gap must not block another's). It is given back when the
request never reached the model. The log event is `recipe.unfit`, and the
request itself is `recipe.generate` with page `repair`. The Delivery section
below describes part A before this amendment, then after it.

### Amendment 2026-11-17: a route that fills no password

An agent's choice, not confirmed by the owner, after
[#1676](https://github.com/risu729/pateat/issues/1676). On JAL's member re-login
(2026-11-17, build `200756f`) the recipe's start path held two layouts: one
learned on the site's emailed one-time-code page, which shows on the same path
and reuses the password field's ID, whose only step fills the TOTP code there;
and one for the identifier page. Only the code layout showed on the re-login
page, so a new login took it, and an item with a password and no TOTP secret was
refused `no-route` (`no-totp`). That layout has a `password` variant, so part A
found no missing route, and the page was never sent for repair unless the item
also held a discoverable passkey.

Part A now counts the `password` route as missing when the item holds a password
and none of the recipe's `password` variants fills the `password` slot
(`heldRouteMissing` in `packages/contracts/src/login/routes.ts`), as before for
a passkey-only recipe. The rest of the trigger is unchanged: every variant was
refused for the item's facts, and the claim in `pateat.recipe-replacements.v1`
still bounds it to once per recipe, device and missing route in 3 days. Such a
recipe's repair is claimed only while the page shows a visible, writable
password input that is not marked `new-password` or `one-time-code` and is in no
form with such an input (the `signIn` answer of `login.observe`, read once in
`repairUnfit` before the claim, as a passkey-only recipe's page is read for a
form). A code page whose field is marked `one-time-code`, or one that asks for
the email and a code together, has no password to learn: it is refused at once,
logged `not-due` with `no-form`, and spends no claim. The page is read once,
without waiting: a password input rendered after that read, or a page that
cannot be asked, is refused the same way, and the next document of the page is
checked again. A recipe with no `password` variant at all is claimed as before.
A layout added by the repair fills the password, fits the re-login page better
than the code layout (its button shows and the code page's does not,
[ADR 0060](0060-recipe-layouts.md)), and runs for the same binding, whose new
`password` slot is filled from the item's password
([ADR 0027](0027-per-account-login-routes.md), amended 2026-10-19).

Known cost: when the code page itself starts a new login, as after a sign-in the
person made by hand, and its code field is a plain password input with no
`one-time-code` mark, as JAL's reuses the password field, the page check cannot
tell it from a password page. An item with a password and no TOTP secret then
claims the same repair, so that page may be sent to the model once every 3 days
per device, as an item with a discoverable passkey already did. An answer equal
to the code layout writes nothing (ADR 0041 section 3) and the page is refused
as before; one that names the code page by other locators adds a layout, which
may replace the least recently used of three. A variant that reads the password
through a slot with another name counts as filling none.

## Consequences

- A site visited less often than every 90 days pays for one generation on its
  next visit and loses what the revoked recipe had learned (handlers, markers
  and continuation pages), which later logins learn again. Its bindings stay.
- A recipe sync that runs just as a login starts can revoke its recipe at about
  90 days idle. That login's use report and records then get 404, and the next
  visit generates the recipe again.
- Part A can repeat on a page whose repaired recipe the item still cannot run,
  as a page with no passkey button for an item that only has a passkey: each
  device then sends the page for repair again at most once every 3 days for each
  missing route (amendment above).
- A repair under part A may hint to the service that the chosen item could not
  run the recipe, and so at what the item lacks (its password, its TOTP secret
  or a passkey), since the page it sends still matches the recipe. It sends no
  value or fact by name, and the service is the owner's own.
- An offline device keeps using its copy until it syncs, as after the owner's
  revoke.
- The owner's `/manage` revoke stays as it was.

## Delivery

Part B is implemented in the service (`last_used_at` on `recipe_heads`,
`RECIPE_IDLE_LIMIT_MS` in `services/api/src/limits.ts`,
`POST /v1/recipes/:recipeId/use`) and in the extension, which sends a login's
start (`apps/extension/src/service/recipe-use.ts`).

Part A is implemented in the extension. The login runtime
(`apps/extension/src/login/runtime/`) marks the plan's refusal with the route
the item would take (`heldRouteMissing` in `packages/contracts/src/login.ts`),
waits as for a generation, and asks the worker's generation side
(`apps/extension/src/service/generation.ts`) to revoke the recipe. That side
records the revocation in `pateat.recipe-replacements.v1`, sends
`PUT /v1/recipes/:recipeId` with `state: "revoked"` and pulls recipes. Once the
recipe cache no longer starts that revision on the page, the document announces
again and is offered for generation as a page where no recipe starts
([ADR 0016](0016-recipe-generation-trigger.md)); otherwise it is refused as
before. Each revocation logs `recipe.revoke`. This covered an item with a
discoverable passkey and no usable password, or without its TOTP secret, on a
recipe without a passkey button. A page whose document was already offered for
generation once is generated only on its next visit.

Since the repair amendment, the login runtime asks the generation side's
`claimRepair` (`apps/extension/src/service/generation.ts`) for the route
`heldRouteMissing` names, and sends the start page for repair as a sign-in form,
with the recipe and revision it repairs. For the owner's example, a passkey-only
recipe ([ADR 0053](0053-passkey-only-generation.md), merged in
[#805](https://github.com/risu729/pateat/pull/805)) has no `password` variant,
so an item with a password and no discoverable passkey refuses it with
`no-route`, and the repair is claimed for the `password` route. The button is
never pressed and no secret is read. Only a start page on which one immediate
read (`login.entry.check`'s `signIn`) finds a sign-in or identifier input is
sent, and can gain a layout with the `password` route. A page without one, as
with only the button or the button beside an entry, or whose form renders only
after that read, has nothing to send: it is refused with `no-route` at once,
with no claim (`recipe.unfit` outcome `not-due`, reason `no-form`), so that item
signs in by hand there (owner, 2026-10-25 00:16 UTC, on the card that chose to
give a chooser layout the button). Sending the list as it is would replace the
recipe with a chooser and take the button from the items that hold a passkey.
Since [ADR 0079](0079-passkey-button-beside-an-account-list.md), a page that
shows a list beside the button is claimed and sent as that list, whose chooser
layout keeps the button as its `passkey`, so both kinds of item can use the
page. An item with a discoverable passkey takes the recipe's passkey route and
claims nothing. Runtime tests in
`apps/extension/src/login/runtime.production.test.ts` pin these cases.

## Alternatives

- Revoke on a fixed age since creation, whether used or not: removes recipes in
  daily use and pays to generate them again.
- Count only signed-in logins as use: also revokes recipes that fail every time,
  which is repair's job.
- Delete the recipe rows instead of writing a tombstone: devices would never
  learn that the recipe is gone, since the change feed carries only heads.
