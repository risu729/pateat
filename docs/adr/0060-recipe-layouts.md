# ADR 0060: A recipe holds up to three layouts of its sign-in pages

Status: proposed by an agent on 2026-10-23 and accepted by the owner on
2026-10-23 at 11:41 UTC, who approved recipe layouts as proposed (the
recommended option, case B, of the recipe-schema proposal), including keeping
the layouts in the recipe document and discarding existing recipes. Chooser
layouts are part of the decision. The owner's wording is not quoted here; the
note under [Later](#later) records a further wish, not decided by this ADR. In
the same message the owner asked for what
[Generation provenance](#generation-provenance) and
[Changing the recipe schema later](#changing-the-recipe-schema-later) record,
and to proceed without asking unless something needed explaining. Implemented on
main through [#909](https://github.com/risu729/pateat/pull/909) and
[#968](https://github.com/risu729/pateat/pull/968) (local tests only, not tried
on real sites, not deployed); see [Delivery](#delivery). Amends
[ADR 0016](0016-recipe-generation-trigger.md) (what a continuation and a
judgement name), [ADR 0028](0028-account-chooser-login-pages.md) (the chooser's
shape and branch names), [ADR 0029](0029-local-sign-in-state.md) (E1 reads every
layout's markers), [ADR 0035](0035-page-kinds-per-site.md) (the page kind is
kept per layout), [ADR 0049](0049-start-at-a-later-step.md) (which recipe a
later step starts), [ADR 0055](0055-login-records-sent-to-the-service.md)
(`branch` names the layout), [ADR 0058](0058-automatic-recipe-removal.md) (part
B counts use per layout) and [ADR 0061](0061-personal-details-during-a-login.md)
(a `detail` handler is kept per layout).

Amended on 2026-10-25 by
[ADR 0079](0079-passkey-button-beside-an-account-list.md): a chooser layout may
also hold `passkey`, named `<key>:passkey`, with its units under `passkey/`.

Amended on 2026-11-04 ([#1248](https://github.com/risu729/pateat/issues/1248),
owner 11:30 UTC): one stored recipe of an origin and start path may hold both
kinds, the sign-in form's `layouts` and a list of accounts under `chooser` with
its own `layouts` ([ADR 0028](0028-account-chooser-login-pages.md)), since the
same URL shows either by the state of the browser's session. See
[Both kinds on one path](#both-kinds-on-one-path).

Amended on 2026-11-18 (owner, 02:16 UTC;
[#1675](https://github.com/risu729/pateat/issues/1675)): a login on the
`passkey` route goes on with the layout its button led to when that layout asks
for the account first and shows after the click. See
[the amendment](#amendment-2026-11-18-a-passkey-button-that-leads-to-a-step-asking-for-the-account).

Amended on 2026-11-18 (owner, 2026-11-19 01:37 UTC;
[#1716](https://github.com/risu729/pateat/issues/1716)): a recipe document may
start on up to seven more paths where a page showed one of its sign-in layouts'
first page unchanged, replacing "A page whose start path changes is still a new
recipe" for such a page. See
[the amendment](#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there).
Amends [ADR 0013](0013-service-held-recipes-and-settings.md#recipe-lookup) and
[ADR 0016](0016-recipe-generation-trigger.md#pages-where-no-recipe-starts).
Amended on 2026-12-24 (by an agent, not confirmed by the owner;
[#2048](https://github.com/risu729/pateat/issues/2048)): a page is judged after
a write of another layout of its recipe. See
[the amendment](#amendment-2026-12-24-a-page-is-judged-after-a-write-of-another-layout).
Amended on 2026-12-25 by
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)
(an agent's change, not confirmed by the owner;
[#2342](https://github.com/risu729/pateat/issues/2342)): a layout that types a
password or code and no identifier does not count as shown on a form that also
asks for one. A login refused there goes on to the recipe's other layouts, also
those that fit the page less than the ones first chosen, newest first, and runs
the first whose plan passes and whose own first step shows.
Amended on 2027-01-02 (by an agent, not confirmed by the owner;
[#2668](https://github.com/risu729/pateat/issues/2668)): a page that says it
resets a password is never added to `starts`. See
[the amendment](#amendment-2027-01-02-a-page-that-resets-a-password-is-no-start-page).

Date: 2026-10-23

## Context

A generated recipe was one set of steps per recipe ID, and the ID is derived
from the origin and the start path. Its locators may name a control by its text
(`次へ`, `Next`), so a site that shows the same sign-in pages in another
language, or a redesigned page under the same path, no longer matches the
recipe. The only way out was to revoke the recipe and generate it again, which
loses what the recipe learned: handlers, signed-in markers and continuation
pages. A chooser's `other` and `continue` buttons
([ADR 0028](0028-account-chooser-login-pages.md)) are text locators too, so a
list of accounts in another language fails the same way.

## Decision

### Shape

- A stored login recipe is a document: `version`, `id`, `revision`, `origin` and
  `layouts`, one to three (`MAX_RECIPE_LAYOUTS`). Each layout is the former
  recipe body (`slots`, `steps`, the route members, `handlers`, `completion`,
  `maxSubmissions`) plus a `key`, its `createdAt` in milliseconds, and the
  `language` of the page it was generated from, left out when the page was
  `mixed`.
- Each layout keeps the kind of its start page (`pageKind`,
  [ADR 0035](0035-page-kinds-per-site.md)), which ADR 0035 put on the recipe:
  only a `sign-in` layout is chosen for a login or counts as a logout, and a
  layout generated as `confirm` or `unclear` never reports use, so it is never
  removed as idle and its recipe is never revoked as idle. A chooser branch's
  route is `sign-in`, as in ADR
  0035. The per-layout `pageKind` is part of the layout shape the owner accepted
  at 11:41 UTC.
- Every layout of a recipe has the same `pageKind`, since they share one start
  page: the document schema refuses a mix, and `withLoginLayout` writes a layout
  of another kind as the recipe's only layout, replacing the others, as the page
  is now of that kind. So a recipe runs, or is kept as a `confirm` or `unclear`
  page, as a whole. (Added on 2026-10-23 after review; not confirmed by the
  owner.)
- The slots of all layouts together are at most 20, as one binding per recipe
  holds them, and a document is at most 120 KiB as JSON
  (`MAX_RECIPE_DOCUMENT_BYTES`), so a device can write back any document within
  the service's 128 KiB body limit. (Added on 2026-10-23 after review; not
  confirmed by the owner.)
- The key never changes and is the decimal creation time, made unique within the
  document. Every record refers to a layout by its key, never by its place in
  the array, which removals shift.
- All layouts share the recipe's start path. The checks that held for one recipe
  hold for each layout; layout keys are unique.
- A chooser keeps its `path` and holds layouts too: each with a key,
  `createdAt`, `language`, and its own `other`, `continue`, `afterAccount` and
  `afterOther`. An entry recipe ([ADR 0031](0031-sign-in-entry-pages.md)) keeps
  its single shape.
- The recipe ID and the owner's bindings do not change. Bindings are kept by
  recipe ID, so they apply to every layout; a custom field named differently in
  another layout takes the bound name through the existing carried-name rule.
- `branch` in requests and in the service's records names the layout: `<key>`
  for a login recipe and `<key>:account` or `<key>:other` for a chooser's branch
  (`recipeBranchSchema`). It is now required on continuations, judgements, page
  samples, first-login results and login records, and a use report names the
  layout. The five tables with a `branch` column keep it and store the layout
  there, so only one table is new.

### Both kinds on one path

Added on 2026-11-04 (owner, 11:30 UTC, after
[#1248](https://github.com/risu729/pateat/issues/1248)).

- A recipe document holds `layouts` (the sign-in form's), `chooser` (a list of
  accounts with its layouts, [ADR 0028](0028-account-chooser-login-pages.md)),
  or both; never neither. The list's path is the start path of the form's
  layouts. Each kind holds one to three layouts, layout keys are unique over
  both, and every route's slots together fit the recipe's 20.
- A repair adds the kind the page showed beside the other instead of replacing
  it ([ADR 0041](0041-repair-stale-recipes.md) section 6), so what each kind
  learned stays.
- A new login on the start path runs the list when the document reads it as one
  now: no sign-in input, and one of the list's buttons or an account listed by
  email, the same check that reports a list ready. Otherwise the form's layouts
  are chosen as below. A list never shows beside a sign-in input, so the two
  kinds never tie, and no model is asked to choose; the model is asked only when
  no layout fits (repair).
- A resumed login keeps its kind: a chooser login resumes on its list's layout,
  a form's login on its own layout.
- The device watches one start for the recipe: the form's first steps and the
  list's buttons together.
- A layout unused for 90 days goes whatever its kind (ADR 0058 B); a kind whose
  last layout goes leaves the other alone, and a recipe none of whose layouts is
  used is revoked as before.

### Running one layout

- The device runs a projection: one layout as an ordinary recipe of the former
  shape with `layout` set to its key, so the executor and the step code read one
  route as before. The projection holds only that layout's signed-in markers, so
  a layout without markers still learns its continuation pages (`continuable`)
  and the four-marker limit holds. The checks that ask whether the tab is
  already signed in (the sign-in state of
  [ADR 0029](0029-local-sign-in-state.md) and the later-step marker check of
  [ADR 0049](0049-start-at-a-later-step.md)) read every layout's markers.
- The content script watches every layout's first step, as it watched every
  recipe of the origin.
- A new login on a start page chooses the layout in this order. It keeps the
  layouts that fit the page best, read in one observation of the elements of
  every route's and variant's steps on the start path: first those one of whose
  first steps shows whole, then those with the fewest of those elements missing,
  then those with the most shown. Among them it takes the first whose plan
  passes for the account (route, slots and binding), preferring a layout of the
  page's language, then the newest. When no plan passes, the first refusal
  stands as before. The last-used layout is never a criterion, so a newer layout
  made after a redesign is not passed over for an old one. (The order of the
  first three was changed on 2026-10-23 after review from the most elements
  shown alone, which let a larger layout missing its own submit button win.)
- The page's language is read the way the layout's was at generation, from the
  page's description (`language` of its observation), and only when the best
  layouts differ in language.
- The attempt records the layout's key, and a resumed login loads the same
  layout. A newer revision whose projection of that layout is unchanged, or only
  adds handlers or markers, is taken over as before, so adding or removing
  another layout does not stop a running login. Since 2026-12-24 it does not
  stop the judgement of that login's page either
  ([amendment](#amendment-2026-12-24-a-page-is-judged-after-a-write-of-another-layout)).
- A login that starts at a later step
  ([ADR 0049](0049-start-at-a-later-step.md)) chooses among the layouts of the
  recipe that owns the step by how many of their later steps show, then the
  plan, the page's language and age as above.
- Where layouts part after the start page, a running login switches at the step
  where they part (added on 2026-10-23 so that a wrong repair of a later step
  cannot break the accounts that still see the original pages; proposed after
  the owner asked whether repair could follow such a change, not confirmed by
  the owner). A sibling of the running layout is another `sign-in` layout of the
  recipe, of the same or a newer revision, whose plan steps before that step
  equal the login's and whose step there differs, or exists where the login's
  own steps ended with an advance. When the login's own step does not show and a
  sibling's does, the login runs that sibling from there on (attempt event
  `LAYOUT`): after an effect step that may have advanced (never after a
  submission that ended the login's own steps), the step after it, confirmed as
  the login's own next step would be (on its path, or on the advance's own path
  only by elements that were not usable just before the advance, which the
  document measures for each sibling as it does for the login's own next step,
  [ADR 0013](0013-service-held-recipes-and-settings.md)); with nothing in
  flight, as when a step's own wait ran out or a new document resumes the login,
  the step at hand once it is ready, and only if it needs an element of the
  page. The account's plan on the sibling's route must pass, as a running
  login's does, and the newest sibling that fits wins. The attempt then records
  the sibling's key and step count, and its submission budget plus what the
  login held beyond its own recipe's (as after a passkey answer fell back to the
  password); a resumed login loads it, and its login record names it. Only a
  `password` login on its recipe's own steps (variant 0) switches, with no
  handler entered, no stop ([ADR 0036](0036-passkey-after-the-identifier.md)),
  no chooser and not only filling. When no sibling's step shows, the login goes
  on as before: its page is continued, judged or settled as unknown. The log
  names both layouts (`login.attempt` with `layout` and `layoutFrom`).
- A new chooser login ranks the layouts by their list buttons (`other`,
  `continue`) as a start page's elements, all of them being its first step, then
  by the page's language, then the newest. The account's plan does not take
  part, since which account the list holds is decided only once the layout is.
  The login records the layout and reports it in its branch.

### Generation and judgement

- The first page of a recipe writes a document with one layout. A first list of
  accounts writes a chooser with one layout.
- A continuation (`base` with `branch`) appends to the named layout, or to that
  chooser layout's branch, and writes the document at its next revision. A
  `base` without `branch`, or a `branch` without `base`, fails the request's
  schema (400 `bad_request`); a layout the document no longer has, a chooser
  branch on a login recipe or a login layout on a chooser answers
  `recipe-conflict` without a model call.
- A continuation whose write loses to a write of another layout, or of the
  chooser layout's other branch, such as a judgement or a removal there, is
  written once more onto that newer revision while its own layout or branch is
  unchanged, so the paid answer is kept.
- The request log keeps the layout of each generation and judge row in `layout`:
  the one `branch` names, or for a recipe's first page sent to the model the key
  of the layout its answer creates, chosen before the call (not confirmed by the
  owner).
- A judgement learns its handler or marker into the named layout. Generation
  attempts and judged pages are keyed by layout, so two layouts of one revision
  and path do not share the once-per-page rule.
- `buildLoginLayout` in `packages/generation/src/generate.ts` builds a layout
  from the model's answer without writing it; the write is separate. Until
  repair lands, new generation writes the recipe's first layout only, and the
  document schema refuses a fourth layout that `withLoginLayout` adds.

### Existing recipes

Existing recipes are discarded, not converted. The rule of
[Compatibility before 1.0](../development.md#compatibility-before-10)
forbids a migration whose only purpose is older data, and wrapping each recipe
as `layouts: [body]` would be one. Migration 0029 deletes every recipe revision
and head, and every judged page, generation attempt and first-login result,
since their `branch` named a route the old way. The request log and login
records stay. The device's recipe cache moves to version 2, so a version 1 cache
is ignored and the device syncs from the start.

### Use and removal (amends ADR 0058 B)

- The service keeps each layout's last use in `recipe_layout_uses`. A layout is
  used when a login starts on it (the use report), when a login on it ends (its
  login record), and when the service writes a continuation, handler or marker
  into it. A write that changes one layout is not a use of the others, and a
  service write that only removes layouts is no use of the recipe.
- A layout's last use is the newer of its creation and its last reported use. A
  layout unused for 90 days is removed by the same check that revokes idle
  recipes, as a new revision without it, while the recipe itself was used in
  those 90 days (any write or login of it, at its head's `lastUsedAt`) and
  another layout stays. A use of that layout reported after the check read the
  uses keeps it. When every layout is idle, nothing is removed, and the recipe
  is revoked as before once it is idle itself.
- A write removes the use rows of layouts the document no longer has.

### Management page

`/manage` keeps one entry per recipe. Its details list each layout with its
language, creation time, last use, the model and time of its first page
([generation provenance](#generation-provenance)) and steps, and offer to remove
one layout (`POST /recipes/:recipeId/layouts/:layout/revoke`, a new revision
without it) or the whole recipe. Removing the last layout revokes the recipe.

### Generation provenance

The owner's request (2026-10-23 11:41 UTC): layouts must be mergeable later into
a canonical recipe the server keeps, once the user who made them is judged
trustworthy (see [Later](#later)), and the model and time of each generation are
stored and taken into account for that merge. The service therefore records
which call made each part of a recipe. The owner chose to keep the record in a
service table, not the document, on 2026-10-23 at 21:15 UTC.

- The record is the service-only D1 table `recipe_unit_sources`, one row per
  unit of an active recipe. It is never synced and never part of the recipe
  document, and the owner's and device's identity stay out of the document.
- A unit is a part one call makes, named within its layout (the row's `layout`,
  null for an entry recipe) by a position that no write shifts, so a migration
  that renames members leaves the IDs valid:
  - `page:<n>`: a page of the layout's route whose steps start at index `n` of
    `steps`, which only grow at the end.
  - `handler:<i>` and `marker:<i>`: the route's handler or signed-in marker at
    index `i`. The judge only appends them (`addHandler`, `addCompletion`), and
    continuations and `withLoginLayout` keep them. One judgement may add several
    handlers: each gets its row, all naming the same request log row. The judge
    never writes `rejection`. A `detail` handler
    ([ADR 0061](0061-personal-details-during-a-login.md)) is one of them.
  - `moved-code:<i>`: the route's code page on another origin of the site at
    index `i` of `movedCodes`, since 2026-12-25
    ([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-25-an-authenticator-apps-code-on-another-origin-of-the-site)).
    The judge appends them and names one anew at its place.
  - `list`: a chooser layout's list buttons (`other`, `continue`).
  - `account/<unit>` and `other/<unit>`: the units of a chooser layout's branch,
    such as `account/page:0`.
  - `entry`: an entry recipe ([ADR 0031](0031-sign-in-entry-pages.md)).
- Each row keeps `digest`, 32 hex digits of the SHA-256 of the unit's content as
  canonical JSON, so a merge can check that a unit is still what its call
  produced. A page holds its own steps; `page:0` also holds the variants,
  passkey route, page kind, rejection and the layout's language. The slots and
  submission count follow from the steps, and a later page may keep, add or drop
  the account switch, so these are no unit's content; a merge takes them from
  the route.
- A row also holds its `origin` (`generated` for a page, `judged` for a handler
  or marker, `device` for a unit a device's document changed or added), the
  model that answered (`provider`, `model`, `effort`, `speed`: the `served`
  model `callClaude` reports), the role's prompt version, the service build, the
  recipe `revision` whose write recorded it (to join `login_outcomes` and
  judgements after older revisions are pruned), the device the revision records
  as its writer, the request log row's ID (not a foreign key, since the log is
  kept one year), and `created_at`, the time of that winning write rather than
  of the call.
- The rows are written in the batch of the recipe write that adds the unit, only
  when that write wins; a continuation written again onto a newer revision
  records its page with that write, at the same first step, since it is written
  only while its route is unchanged. A device's `PUT` of an active document
  splits each route at the recorded pages, keeps the rows of units whose digest
  is unchanged, deletes the rows of units the document no longer has, and writes
  a `device` row for each unit it changed or added; a route with no recorded
  pages is one `page:0`.
- A write drops the rows of the layouts the document no longer has, such as the
  idle layouts the check removes or the layouts a layout of another page kind
  replaces, and a revocation (by a device, the owner or the idle check) every
  row of the recipe. The request log's Delete all keeps the rows but clears
  their `device_id` and `log_id`; the model, prompt version, build, revision,
  digest and time identify no person.
- `/manage` shows, for each layout, the model and time of its first page (its
  `list` for a chooser).

The record is not in the document because:

- Size: a source of about 145 bytes on each of a typical layout's five units
  adds about 720 bytes, about 64% of a layout, to a document every device syncs
  whole and the service keeps ten revisions of.
- Trust: `PUT /v1/recipes/:recipeId` accepts any active document, so a source in
  the document is whatever a device wrote; the service can trust only its own
  table.
- Shared recipes are untrusted input
  ([ADR 0013](0013-service-held-recipes-and-settings.md)) and their kind is
  classified again by the receiver ([ADR 0035](0035-page-kinds-per-site.md)); a
  source carried in a shared document would be untrusted for the same reason.
  Provenance can be copied from table to table when the service itself merges
  layouts.

### Changing the recipe schema later

The owner asked in the same request that a later schema change backfill stored
recipes from the logs without opening login pages where possible, since the
schema may change again, and allowed opening them again where it is not. So:

- A change that needs no new model output, such as renaming or moving a member,
  rewrites the stored recipes in a migration, as migration 0013 did
  ([development](../development.md#compatibility-before-10)). Unit IDs are
  positions, so `recipe_unit_sources` keeps its rows; digests of changed units
  are recomputed by a Worker step, since D1 has no SHA-256.
- A change that needs new model output, as `pageKind` did, is rebuilt by a
  separate tool that sends the logged observations to the current roles again.
  It finds each unit's observation through `recipe_unit_sources.log_id`, so it
  reaches only units whose log row is still kept. That tool is not part of this
  change.
- A recipe with a unit that cannot be rebuilt (its log row expired after a year
  or was deleted by Delete all, or a device wrote it) is discarded by such a
  change and generated again on the site's next visit, as this ADR's own change
  discards every recipe ([Existing recipes](#existing-recipes)): recipes stored
  before the page kinds of [ADR 0035](0035-page-kinds-per-site.md) would need
  new model output in any case.

### Left for later

The following are part of case B but are not decided here and are not
implemented: reporting a start page none of whose layouts shows, sending such a
page for repair after one load, the repair request
(`repair: { recipeId, revision, layout?, step? }`) and its `recipe_repairs`
table and per-device daily limit, adding or replacing a layout on repair (no
write when the new layout equals an existing one including every locator; a
passkey button alone is added to the existing layout; the least recently used of
three is replaced), repairing a later step, the change of
[ADR 0058](0058-automatic-recipe-removal.md) part A from revoking to repairing,
and the rewrite of ADR 0041. The repair work builds on this ADR.

### Later

Recorded on 2026-10-23 from the owner; not designed or decided here:

- The owner wants layouts from trusted users to be mergeable into a canonical
  recipe kept by the server later, once several users share recipes. The merge
  itself is not designed; [Generation provenance](#generation-provenance)
  records what it needs.

## Consequences

- Each site generates its recipe again on its next visit (about $0.02 with the
  first judgement), and learns its handlers, markers and continuation pages
  again. A site with TOTP stops at `challenge` on its first login until its
  handler is learned. Bindings stay, since the recipe ID is the same.
- A device of an older build keeps its cached recipes and cannot read the new
  shape; the recipe sequence of each owner restarts at 1 after the deletion, so
  only a device whose cache was reset, as this build's is, sees every change.
- Revisions restart at 1 too, while `inference_log` and `login_timings` keep the
  old rows' `(recipe_id, revision)` for their retention, so the dashboard may
  show an old and a new revision 1 of one recipe side by side, and a device's
  local entry block (`pateat.login-entry-blocks.v1`) kept for an old revision 1
  also holds for the new revision 1. Both are accepted under the compatibility
  rule: nothing is released, and the dashboard rows age out.
- Up to three layouts fit in the 1.5 MiB recipe bytes an owner may hold: a
  typical layout is about 1.1 KiB. The limit of 1,000 active recipes counts
  documents.
- The login's scope (account, origin, tab, frame and document), the extension's
  permissions and the declarative recipe vocabulary are unchanged. The choice
  reads only the recipe, the page's elements and language, and the account's
  facts, never a site name ([ADR 0033](0033-no-site-specific-features.md)). A
  page can steer the choice only among the owner's own layouts for the same
  origin and start path.
- A page whose start path changes is still a new recipe, and its bindings are
  not carried over.
- When two layouts' plans pass, every account moves to the newer one; the older
  one's learned handlers stay but go unused until it is removed as idle.

## Delivery

- Contracts: `packages/contracts/src/login.ts` (layouts, projection, branch
  helpers), `recipes.ts` (`rankLayouts`, selection), `generation.ts`, `sync.ts`,
  `manage.ts`, `login-attempt.ts` (`layout` on the attempt, the `LAYOUT` event).
- Extension: the recipe cache (`apps/extension/src/service/recipes.ts`, version
  2), the login runtime (`apps/extension/src/login/runtime/`), the page's
  language (`observation/extract.ts`, `login/content.ts`), and the service
  senders that now name the layout.
- Service: `packages/generation/src/generate.ts`, `recipe-store.ts`
  (`markLayoutUsed`, `removeUnusedLayouts`, the unit rows of `writeRecipe`),
  `packages/generation/src/units.ts` (unit IDs), `routes/recipes.ts`,
  `routes/manage-api.ts`, `db/schema.ts` (`recipe_unit_sources`), migration
  `0029_recipe_layouts.sql`, and the management page
  (`services/api/web/recipes.tsx`).

## Alternatives

- Separate recipe IDs per layout (`gen-<hash>-<n>`): the same behavior with a
  smaller change, but bindings must be copied between IDs and `/manage` must
  group them.
- Keep one layout and overwrite it on repair: smallest, but every repair loses
  what the recipe learned, and a site that switches languages repairs again and
  again.
- Wrap each existing recipe as its first layout: keeps learned handlers, but is
  the migration for older data that the compatibility rule forbids.
- Project every layout's markers into the running recipe: stops a layout without
  markers from learning its continuation pages and exceeds the four-marker
  limit.

## Amendment 2026-11-18: a passkey button that leads to a step asking for the account

Qantas's sign-in ([#1675](https://github.com/risu729/pateat/issues/1675)) shows
a form for the membership number, last name and PIN beside "SIGN IN WITH
PASSKEY". The button shows, on the same path, a step that asks for the
membership number alone, then "CONTINUE". The recipe holds two layouts of that
path: the form's, with the button as its `passkey` route, and the step's
(`username`, then an `advance`), learned on 2026-11-17 after the person pressed
the button. The owner (02:07 UTC): Pateat should have used the passkey. In the
owner's Chrome on 2026-11-18 at 01:56 UTC (build `f67d2749`), the login of the
site default took the form's `passkey` route, so the item's passkey is
discoverable, and clicked the button. Its one click ended at the step: the page
was not sent to be judged (`sign-in-shown`, since the membership number input is
the form's own field), the result settled as `unknown-submit`, and no layout
switch ran from the `passkey` route, so nothing typed the number or pressed
"CONTINUE" and the page asked for no passkey. For an item whose passkey is not
discoverable, the form's `passkey` route was never chosen (ADR 0027), and the
login took the `password` route instead.

- **Decision (owner, 2026-11-18 02:16 UTC, option "go ahead (with the current
  recipe)" on the card "Should Pateat automatically go through Qantas's passkey
  → membership number → CONTINUE?"):** after the passkey button's click, the
  login switches to the layout already learned for the step that asks for the
  account, fills the identifier and presses Continue, and the page's passkey
  request is answered with the login's item. No page is generated for it.
- **The layout the button leads to (agent's choice, details beyond the card):**
  another layout of the same recipe, of its revision or a newer one, starting on
  the button's path, with no passkey button of its own, no alternatives, no
  handlers (until the
  [amendment of 2027-01-01](#amendment-2027-01-01-the-step-after-a-passkey-button-may-have-handlers))
  and no passkey-only start, whose steps fill at least one slot, none of them
  `password` or a TOTP code, and end with an `advance`
  (`identifierLayoutAfter`). Generation derives a click's `advance` from a page
  whose filled fields are all identifiers and that shows no password or code
  input beside them. Once the login is watched it may still type the item's TOTP
  into a page that asks for an authenticator app's code, as any watched login
  may
  ([ADR 0027 amendment of 2026-11-17](0027-per-account-login-routes.md#amendment-2026-11-17-where-a-code-comes-from)).
  The account's plan on that layout's `password` route must pass, for the
  login's own account, and its binding must read no secret into the page: no
  `password` slot, no password or TOTP code through any field and no concealed
  custom field.
- **The route choice stays:** the button's route is still taken only for a
  discoverable passkey (ADR 0027 rule 1), as the owner's item at 01:56 UTC was.
  The switch only changes what that route does after its click.
- **The switch (agent's choice):** while the button's click is in flight and its
  result has not settled, in the tab's page, once the button no longer shows on
  its path and every element of that layout's start page shows there, the login
  records attempt event `IDENTIFIER_LAYOUT`. It runs that layout's `password`
  route (variant 0) from its first step, with a stop just past its last step, as
  an identifier-only recipe's login of an item without a password does (ADR
  0036). At the stop the page's passkey request, modal or conditional, is
  answered with the login's item; without one within the stop's wait the login
  ends `challenge`, watched, with the reason `passkey-button`. Its submission
  budget is every submission the login spent so far, which is the button's
  click, plus the layout's own budget plus one kept for the answer. It never
  types the item's password or PIN, never goes back to the button's route and
  never sends the page after Continue to continue the recipe. The newest such
  layout that shows wins. The account's choice is saved for that layout, or
  dropped when its plan names none, as after any layout switch. The log names
  the change (`login.attempt` with `routeChange` `passkey-button`, `layout` and
  `layoutFrom`).
- **How it ends (agent's choice, 2026-11-18):** each `login.attempt` line after
  the switch names its stop as `stop` `passkey-button`, never `password`, as its
  item may hold a password, and a judged page held at the stop names no missing
  password (`notCompleted`). It ran every step of the layout, so it sends its
  login record ([ADR 0055](0055-login-records-sent-to-the-service.md)) however
  it ended, and its first-login result code when it signed in or failed
  otherwise. One that ended `challenge` at the stop, as when no passkey request
  came there, sends no result code: as at a stop before an item's missing
  password, that end says nothing of the layout's plan. A login stopping before
  its item's missing password still sends neither. On build `ce71c5f0` on
  2026-11-18 the stop was named `password`, so Qantas's logins that signed in
  with the item's passkey sent no record. The record names the route it ran,
  `password`, with `used` `passkey` when the passkey answered at the stop:
  `route` is the route the login ran and `used` the method that signed in, as
  for a password-route login that answers its page's passkey request.
- Every other guard stays: a paused site, sign-in fill, a site whose passkey
  requests go to the browser (whose item holds no passkey here), the one-time
  pick and relogin limit of the account choice, the zero-counter rule and a
  re-prompt at the answer.
- This is a general page rule, not a feature for Qantas
  ([ADR 0033](0033-no-site-specific-features.md)).
- Not confirmed in the owner's Chrome yet: whether the site asks for a passkey
  after "CONTINUE", with which mediation and for which RP ID, and whether the
  step is then detected as described here.
- Not chosen: sending the page after the button's click to be continued as the
  `passkey` route's later steps, which needs a paid generation per site and a
  schema change for steps after the button. Also not chosen, and not asked for
  by the owner: taking the button for a passkey that is not discoverable when
  such a layout exists. Nothing before the click proves that the button leads
  there, so that login would need a fallback to the password, which could type
  it under the browser's open passkey prompt or on a page that has not rendered
  its form yet. An agent built it on 2026-11-18 and removed it after review; it
  stays a proposal for the owner.

## Amendment 2026-11-18: the same form on another path starts the recipe there

Added after [#1716](https://github.com/risu729/pateat/issues/1716). The owner
approved it on 2026-11-19 at 01:37 UTC on a decision card, choosing
"add the same form's URL" for the option "If it is the same form as before,
add that URL to the current recipe. No AI call, and the two-step verification
settings are carried over." The rules below marked as the agent's choice were
taken for the most conservative reading and are not confirmed by the owner.
Implemented in two parts: the contracts and the service (both generation
backends) first, then the extension (2026-11-19). Local tests only; not tried on
the site or deployed.

### Context

USI's Student Portal shows its sign-in form on whatever page it guards. On
2026-11-17 a login went through its terms page and the form showed on the item's
URI, `/student/Usi/Forgotten/Success`, so the recipe was generated there and
later learned the `totp` handler for the code page. On 2026-11-18 the same form
showed on `/student`. A recipe starts only on its own path (ADR 0013, ADR 0016),
so nothing was filled, and the page was generated as a new recipe of that path,
which had no handler for the code page. "A page whose start path changes is
still a new recipe" above records that.

### Decision

- A recipe document may hold `starts`: other paths it starts on, at most seven,
  so a recipe starts on at most eight paths (`MAX_RECIPE_START_PATHS`, agent's
  choice); each once, none the start path. A document without it starts on its
  start path alone, as every document stored before this amendment does (agent's
  choice). Paths in `starts` have no aging of their own: they live, are used and
  go with the recipe (ADR 0058, agent's choice).

- A first page on a path where no recipe of its own starts (no active head under
  the ID of that origin and path) is compared with the origin's active recipes
  before any model call. A revoked recipe's tombstone on the path counts as none
  (agent's choice, added on 2026-11-19 with the extension part): no active
  recipe starts there, so taking the path into another recipe's `starts` lets a
  site recover once a second recipe generated on the path by mistake is revoked,
  as USI's on `/student`. Without the match such a page is generated again as
  the revision after its tombstone, as before. The page shows a sign-in layout's
  first page unchanged when (agent's choice, the criterion the owner's
  coordinator set on 2026-11-19, with the guards added on review on 2026-11-20):
  - the device read the page as signed out (its `signedIn` hint is `false`) and
    the request is no explicit retry from the popup (`manual`). A page the
    device could not tell, as a signed-in site's step-up page that asks for the
    password again, is generated as before;
  - the path is none of the origin's recipes names for anything: no step,
    handler, passkey route, list or SSO entry of any layout or branch is on it.
    A form shown on a recipe's code page, as USI's
    `/student/SecondFactor/ChooseAndVerifyOtp`, is a step of that login, never
    its start page. A code page on another origin of the site (`movedCodes`,
    [ADR 0022](0022-login-attempts-per-tab-and-origin.md), since 2026-12-25)
    names no path of the recipe's origin;
  - every element the layout's first page names resolves to exactly one
    candidate of the page's description, by the same locator. The first page is
    each variant's steps from its first, all on the start path, up to and
    including the first that advances or submits, and the passkey route's
    button. A first page that leaves the start path first, never takes effect,
    or waits for or asserts an element is not compared, nor one of a variant
    that fills no identifier, as a password-only form;
  - each candidate has the role its step needs: an identifier a text, email or
    telephone input, the password a password input, a click a button, with the
    same software keyboard if any. A layout whose first page fills the TOTP code
    or a personal detail, a passkey-only layout and a layout of another page
    kind are not compared;
  - the page has no password input the layout does not fill, so a form with more
    password inputs, as one that changes the password, never matches;
  - neither its title nor its headings say that it resets a password (since
    [2027-01-02](#amendment-2027-01-02-a-page-that-resets-a-password-is-no-start-page));
  - exactly one layout of exactly one recipe of the origin matches, and that
    recipe starts on fewer than eight paths.

  Then the path is added to that recipe's `starts` as its next revision, and the
  request answers with that recipe, with no model call and no retry window.
  Otherwise the page is generated as before, as is a page on a path two recipes
  already list, which is added to neither. A write another writer beat reads the
  origin's recipes once more. A first page sent to the model is checked once
  more just before its own recipe is written: when a recipe of the origin lists
  its path by then, the request answers with that recipe and writes nothing. The
  check and the write are not one transaction, so a path added to a recipe's
  `starts` in between still gets a recipe of its own, and then starts neither on
  a device (ADR 0013) until one of them is revoked.

- A repair that rebuilds a recipe's document, a form beside its list or in its
  place, or a list beside its form or in its place, keeps its `starts`.

- A first page of any kind (a form, a list of accounts or a passkey-only page)
  on a path already in one recipe's `starts` answers with that recipe, so no
  second recipe ever starts there.

- The service reads a page on one of a recipe's other start paths as a page of
  its start path wherever it compares a page with the recipe (agent's choice): a
  continuation, a repair (which then names the recipe that starts there), a
  judgement, an SSO entry request (whose entries go to that recipe) and an SSO
  return. So every path the recipe stores stays its start path, a handler or
  marker learned there is kept on the start path, and the retry window, the
  repair limit and the kept judgements of such a page are those of the start
  path. Steps after the start page keep their own paths.

- The extension treats each path in `starts` as a start path wherever a start
  page step's path is compared with the page's: the recipe's starts, execution,
  the judge's sign-in paths, continuation, repair, the chooser, the SSO entries
  and the generation offer. It runs the recipe there with every member's path
  that is the start path replaced by the page's, and records that path in the
  attempt, so a resumed login runs the same projection. In detail (agent's
  choice):
  - The device's recipe cache answers a lookup on such a path with the recipe's
    projection moved onto it: the steps and alternatives' steps, the passkey
    button, handlers, a chooser's list path and the steps of its branches whose
    path is the start path. Signed-in markers, including a link's path, stay as
    they are, since they prove a sign-in on any path. An SSO recipe has only its
    entries' path moved. The cache lists one start per path, and counts these
    paths in the ADR 0013 rule: a path on which two recipes start, by their own
    path or by `starts`, starts neither, and is not offered for generation.
  - The attempt's `start` holds the path only when it is one of the recipe's
    other start paths; a login on the start path records none, as before. A
    login reads that path from the cache before it starts and does not start
    when the cache cannot be read or no longer holds the recipe.
  - A resumed login (a new document, a restarted worker, a chooser login after
    its click, a sign-in fill whose form posts back), a layout switch, and the
    fence on its recipe use `start`. A recorded path the recipe no longer lists
    resumes nothing, as a removed layout does; the sibling layouts of such a
    login are then those on the start path, which do not fit its steps.
  - A revision the service sends or the cache holds for a running login, which
    the service stores on the start path, is moved onto the login's `start`
    before it is compared with or replaces the running recipe; a chooser
    revision is moved too. A chooser login now takes over its chooser's revision
    found in the cache as it takes one the service sent; before 2026-11-20 it
    refused it, on any path.
  - A later page of such a login on the recipe's own start path itself would be
    read on `start` too; a site that shows the form on one path and leads to the
    other is not supported.

- The page's description is the only input; no site name is read
  ([ADR 0033](0033-no-site-specific-features.md)).

### Consequences

- A site that shows one form on several paths keeps one recipe: its bindings,
  handlers and markers apply on each path the form showed on, and the second
  path costs no model call.
- A page on such a path is logged in the request log as answered without a call
  (`recipe`), under the recipe it answered with.
- A recipe stored before the amendment gets other paths too, as the criterion
  reads only its layouts, but two recipes that each start one of the paths
  already stay apart: the page of a third path matches both and is generated, as
  is a page on either path.
- The comparison proves the elements the recipe uses, not the rest of the page:
  a form on another path of the origin with the same locators, roles and only
  those password inputs is taken for the start page. The change-password guard,
  the exact locators and, since 2027-01-02, the words of a password reset bound
  that.
- A signed-in site's page that asks for the identifier and the password again
  with the same locators, read as signed out because it shows no learned marker
  and no matching username, is still taken for the start page, and a login runs
  there. The identifier guard and the `signedIn` guard leave only that case.
  Since
  [ADR 0035's 2026-11-21 amendment](0035-page-kinds-per-site.md#amendment-2026-11-21-signed-in-after-the-tabs-own-login),
  such a page generated automatically in a tab that holds its own
  `authenticated` login is sent signed in and is not taken for the start page.
- A continuation on one of the other start paths is stored on the start path.
  Should a site show the next step of a login in place on such a path, a login
  started on the start path does not find it there.

### Alternatives

- Starting a recipe on any path where its first step shows, without a stored
  list: no request at all, but a same-origin form with the same locators
  anywhere would get the credentials, with no record of where. Not chosen.
- A digest of the first page's description stored with each layout: a stricter
  comparison, but no recipe stored before it could take another path, including
  USI's. Not chosen by the owner's coordinator on 2026-11-19.
- Copying the origin's other recipes' handlers into a newly generated recipe:
  fixes the code page only and still pays for a generation. Not chosen.

## Amendment 2026-12-24: a page is judged after a write of another layout

**Problem.** On 2026-12-12 in the owner's Chrome, a login on `https://muse.ai`
([#2048](https://github.com/risu729/pateat/issues/2048)) ran the recipe's first
layout, which its second page had just completed at revision 2 (17:48:43 UTC).
Another page added a second layout, for the password form alone, at revision 3
(17:48:49 UTC). Two seconds later the login's page after the password, Meta's
authenticator app code page, was sent to the judge with revision 2, and the
service answered `recipe-conflict`, since the head was at revision 3. The first
layout was the same in both, but no `totp` handler was learned and the code
stayed the person's.

**Decision** (by an agent, not confirmed by the owner): the service compares the
judged layout or chooser branch, not the document's revision. A page is judged
when the route the login ran at its revision is the head's, or the head's only
adds handlers or markers to it (`runsBranch`), the rule by which a running login
takes over a newer revision. The page is then judged as one of the head's
revision, and the extension takes over the revision the answer brings as before.
When the judge names a handler the head already has for the page, as another
login of the layout learned it meanwhile, the head's revision is the answer.
A judgement whose own write loses to a write of another layout is written once
more onto that newer revision while the judged route is unchanged there
(`writeJudged`), as a continuation is.

**Consequences.**

- Two tabs of one site no longer cost each other a learned handler or marker.
- A revision the service no longer keeps (the newest ten are) or whose layout
  changed or is gone answers `recipe-conflict` as before.
- A judgement whose write loses to one of its own layout during the model call,
  or that finds the document changed between its checks and the call, still
  leaves the page to the person; the next login is judged afresh or has the
  handler.
- Only the first login of an older revision per page and head is answered with
  the head's handler. A later one is answered from the kept verdict, without a
  revision, and leaves the code to the person; a login that starts then has the
  handler.
- Recipes generated on the device keep only their head, so a judgement there
  still needs the head's revision. So does a return from an identity provider
  ([ADR 0026](0026-sign-in-through-identity-providers.md)).

## Amendment 2027-01-01: the step after a passkey button may have handlers

Status: a fix by an agent, within the owner's decision of 2026-11-18 above and
the request of 2026-12-31 that Qantas passes by itself
([#2635](https://github.com/risu729/pateat/issues/2635)); implemented.

**Problem.** Since 2026-12-31 at 13:19 UTC no login at Qantas got past the
passkey button from the form that shows the PIN. Seen on 2027-01-01 at 07:03 UTC
in Lustret on 0.14.0: Pateat pressed "SIGN IN WITH PASSKEY", the page asked for
the membership number, and nothing was typed there.

The rule above accepts only a layout without handlers. The step's layout had
none until a login on 2026-12-31 at 13:18 UTC was still being checked when the
member's page opened. The judge read that page, and the recipe's revisions 3 and
4 added to the step's layout:

```json
"handlers": [{ "kind": "passkey", "path": "/auth/member/secureprofile", "target": { "by": "text", "value": "VERIFY" } }],
"completion": [{ "target": { "by": "text", "value": "Back to My Profile" } }]
```

So what the recipe learned about a later page stopped every later login at its
first step.

**Decision.** `identifierLayoutAfter` no longer asks whether the layout has
handlers. The rest of the rule stays.

After "CONTINUE", the login enters these handlers as any login without a
password does (ADR 0036): a code page that shows then gets the item's code, or a
linked detail is filled, a PIN linked from a custom field included. What it must
not do stays out of reach, since a login with a stop types no password: a
`password` handler is never pressed, and a button that has a code sent needs a
password filled before it. At the stop itself only a `passkey` handler is
entered, before the page's request was answered. A login could already hold such
handlers, when the judge added one while it ran.

A handler that shows after the answer at the stop was left to the person, so a
login that led straight to the page with "VERIFY" ended there. Since
[ADR 0036's amendment of the same day](0036-passkey-after-the-identifier.md#amendment-handlers-after-the-answer-at-the-stop-2027-01-01)
such a handler is entered.

## Amendment 2027-01-02: a page that resets a password is no start page

Status: a fix by an agent, not confirmed by the owner
([#2668](https://github.com/risu729/pateat/issues/2668)); implemented.

**Problem.** On 2027-01-01 at 09:57 UTC, Canva's page for a forgotten password,
`/login/reset/`, was added to the `starts` of the recipe of its sign-in form on
`/login/switch-user/`:

```json
"starts": ["/login/reset/"]
```

Both pages show the same `username` input and the same "Continue" button, so
every check above passed, and no model was asked. Pateat then started a login on
the reset page and pressed "Continue" there. That login stood in the tab until
10:07 UTC and failed, so Pateat started nothing else there. The model's prompt
already says that a page that resets a password is no login form.

**Decision.** A page is not compared with the recipes, and goes to the model as
before, when its words say that it resets a password or recovers an account
(`namesPasswordReset` in `packages/contracts/src/password-reset.ts`, English and
Japanese):

- a part of its title says so and names no sign-in, as "Reset your password to
  access your Canva account"; or
- one of its headings says so, as "Reset your password", while no other heading
  names a sign-in, nor the title and a button both. Where the heading only
  speaks of a forgotten password, as "Forgotten your password?", neither the
  title nor a button may name one. "Can't log in?" and "Back to log in" name
  none.

The title may name a sign-in beside such a heading, as one title often serves a
site's whole sign-in. Google's page headed "Account recovery" is titled
"Sign in - Google Accounts" (read on 2027-01-02), and its path
`/v3/signin/recoveryidentifier` stood in the `starts` of Google's recipe.

The path is not read: USI's sign-in form above is on
`/student/Usi/Forgotten/Success`. A sign-in page whose box under the form is
headed "Forgot your password?" still matches when its title, another heading or
a button says "Log in". One whose box is headed "Reset your password" matches
when both its title and its button say so, or another heading does. A sign-in
page wrongly read as a reset costs a model request and may get a recipe of its
own, without the first one's bindings and handlers; a third path that shows the
form then matches both and is added to neither. A reset page titled "Log in"
that only asks "Forgot your password?", or whose words are not known, is taken
for the start page as before. So is one whose title and one of whose buttons
both name a sign-in, when only its heading names the reset.

A path stored in `starts` before this amendment stays there until its recipe is
revoked.
