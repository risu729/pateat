# ADR 0041: Repair a generated recipe by adding a layout

Status: accepted by the owner on 2026-10-23. The core is part of case B of the
recipe-schema proposal, accepted at 11:41 UTC with
[ADR 0060](0060-recipe-layouts.md), which left its repair items to this ADR: a
repair adds a layout and never overwrites one, a page is sent after one load,
one repair per device a day, at most three layouts with the least recently used
one replaced, nothing written for a start page a layout already has, a passkey
button alone merged into its layout, a 503 page never counted, and a page in
another language counted. The #617 root decision of 2026-10-19 (1-1 A) makes
repair automatic, once a UTC day, within the $5 a day. The owner's answers on
2026-10-23: same-path advances count (12:51 UTC, option B, section 4), the claim
of section 5 is per missing route for 3 days (12:53 and 12:54 UTC), the stale
steps are not sent to the model (12:54 UTC, option A) and chooser and sign-in
entry recipes are repaired too (13:03 UTC,
[section 6](#6-chooser-and-sign-in-entry-recipes)). The rest is an agent's
design, marked where it applies. Implemented on main through
[#911](https://github.com/risu729/pateat/pull/911) (2026-10-23), local tests
only. Replaces the overwriting repair first proposed in
[#617](https://github.com/risu729/pateat/pull/617). Amends
[ADR 0016](0016-recipe-generation-trigger.md) (generation runs only where no
cached recipe starts), [ADR 0018](0018-recipe-generation-route.md) (failed
recipes are not repaired) and [ADR 0058](0058-automatic-recipe-removal.md) part
A (a recipe the chosen item cannot run is revoked).

Amended on 2026-11-08 by
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-11-08-the-page-after-any-sign-in)
(owner, 02:58 UTC: no rule split by sign-in method): "the page after a submitted
password form" below also means the page after a submitted `one-time-code` form
or a passkey Pateat answered.

Amended on 2026-12-20 by
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-20-a-passkey-handler-learned-from-the-start-page)
(owner, 20:27 UTC, "D: remember it as a passkey branch"): a stale start page
that shows no fillable field and a passkey button (by its own words, or a step
button under a heading that names a passkey sign-in) is sent before any list it
shows, as a passkey-only request with `repair`; the answer adds the button as a
`passkey` handler to the recipe's layouts on that path and adds no layout.

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; delivery 3): a generated recipe's start page, chooser form,
chooser list and later step are repaired in a frame of the tab's page too; an
entry recipe's page still only in the tab's page.

Amended on 2026-12-25 by
[ADR 0031](0031-sign-in-entry-pages.md#amendment-2026-12-25-a-control-that-opens-the-form-in-place)
(owner, 06:39 UTC): an entry recipe is repaired only as an entry (section 6). A
form or a list on its path is generated beside it, under an ID of its own.

Amended on 2026-12-24 by
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-12-24-a-remembered-accounts-card-in-place-of-a-stored-form)
(owner, 18:02 UTC): a start page that shows an account by name beside a control
for another account, not only one that lists accounts by email, is sent as a
list (sections 1 and 6), unless the site is paused or another tab signed in to
it within the hour.

Amended on 2026-12-25 by
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)
(an agent's change, not confirmed by the owner;
[#2342](https://github.com/risu729/pateat/issues/2342)): a first step that types
a password or code and no identifier counts as missing on a form that also asks
for one, so the page is stale instead of `unusable`.

Amended on 2027-01-01 (an agent's change, not confirmed by the owner, local
tests only; [#2665](https://github.com/risu729/pateat/issues/2665)): a form on a
chooser's path is sent also where the chooser has a button for another account,
once it has that button's branch
([section 6](#6-chooser-and-sign-in-entry-recipes)).

Related on 2026-11-21:
[ADR 0089](0089-identifiers-split-over-several-inputs.md)'s fill field for an
identifier split over several inputs names the first part, which repair reads as
any field's target
([below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Amended on 2026-12-25 (an agent's change, not confirmed by the owner;
[#2333](https://github.com/risu729/pateat/issues/2333)): a page whose first step
matches and whose later element is missing is sent too, while its login runs,
and the login goes on with the answer. See
[the amendment](#amendment-2026-12-25-a-pages-later-element-that-is-missing).

Amended on 2026-12-29 (an agent's change, not confirmed by the owner;
[#2541](https://github.com/risu729/pateat/issues/2541)): a page whose identifier
field is too short for the saved username is not sent for repair until the
username is corrected. See
[the amendment](#amendment-2026-12-29-a-username-the-field-does-not-take).

Date: 2026-10-23

## Context

Nothing regenerated a recipe whose elements no longer match its page: generation
runs only on a path where no cached recipe starts (ADR 0016), so a redesigned or
translated login page failed the same way on every visit until the owner revoked
the recipe on `/manage`. The [roadmap](../plan.md#phase-3-public-release) asks
for repair early in phase 3 and for the owner's two cases (2026-10-13 19:14
UTC): the same page in another language, and a maintenance page on the login
URL, which must not be taken for a changed login page.

\#617 replaced the recipe's start page as a new revision. That drops what the
recipe had learned (second-factor handlers, signed-in markers, continuation
pages), and a page that switches language would be rewritten back and forth.
With layouts (ADR 0060), a recipe document holds up to three layouts of the same
start page, so a repair can add one instead.

## Decision

### 1. When a start page is sent for repair

The content script's `shown` report, sent once per document and path when a
sign-in input shows for the step wait without a ready first step, now carries
what the first steps watched on the path missed (`miss`): the targets that match
no element or several, and the document's load status
(`PerformanceNavigationTiming.responseStatus`). It is also sent for a page whose
only text input is an identifier, where a first step is watched on that path.
The worker (`classifyStartMiss` in `apps/extension/src/login/repair.ts`) sends
the page on **the first load that misses**, unless:

- the load answered outside 2xx (`status`), as a maintenance page usually does
  (503);
- a first step's targets were all found shown and are only not usable yet
  (`unusable`), as on a slow page; an element still not rendered after the step
  wait counts as missing, as a form the page swapped for another and kept hidden
  (x.com's start page swaps its first form for another about 2 seconds after it
  shows), and so does, since 2026-11-28, a fill's element of a kind it never
  fills, such as a link where the recipe learned an input: HCP Terraform's
  sign-in gave a recipe's per-load Ember ID `ember9` to its "Create an account"
  link on a later load, which no slow page explains (#1847);
- the page also starts the recipe's login meanwhile (`running`);
- the page showed no detail (`no-detail`);
- the page is the tab's next page after a submitted password form
  (`after-sign-in`), or a signed-in marker of the recipe shows (`signed-in`);
- a list (section 6) shows every element of one of the recipe's handlers on its
  path (`handler`), as a second-factor page on the sign-in form's own URL that
  shows the account's email above its "Verify" button: a later page of the
  recipe's own login, which must not replace the recipe. A form beside such a
  button is still sent, since it only adds a layout (an agent's rule,
  2026-11-04, [#1248](https://github.com/risu729/pateat/issues/1248));
- the recipe is not generated (`gen-` IDs), the page is a frame, or a later step
  of the recipe shows there (ADR 0049).

A start page that lists accounts by email instead (ADR 0028) is reported the
same way, and sent as a list (section 6).

A start page whose first step matches starts the recipe's login instead. When a
later element of it is missing, that login sends the page
([amendment of 2026-12-25](#amendment-2026-12-25-a-pages-later-element-that-is-missing)).

A page in another language counts: it gets its own layout, which records its
language. Each document is sent once (`pateat.recipe-repairs.v1`, trusted
storage).

### 2. The request and its limit

The page is sent as a first page with `repair: { recipeId, revision }`. The
service:

- answers the current recipe without a model call when the named revision is not
  the current one, as after another device's repair; the device then tries that
  revision;
- answers `recipe-revoked` for a revoked recipe and `recipe-conflict` for one
  that is not a generated route recipe of the origin and start path;
- allows **one repair per recipe, device and UTC day** (`recipe_repairs`),
  checked and reserved with the existing spend limits ($5 a day, up to five
  calls at a time since
  [2026-10-23](0018-recipe-generation-route.md#five-calls-at-a-time), so two
  devices repairing the recipe at once are both charged), before the model is
  called; a second one answers `unavailable` `repair-limit`. The ADR 0016 retry
  window and the recipe room check do not apply.

The device holds the recipe until the next UTC day after any answer but a new
revision, `busy`, or a request left free to send again, so a page that keeps
missing does not send on every load; the current revision answered back, as when
nothing was written, holds it too. The day is reserved before the model is
called, so a provider error or timeout after that still spends it, as the ADR
0016 retry window does (an agent's choice).

### 3. What the answer writes

- A new layout beside the others, with the page's language. Nothing is removed.
- An answer whose start page equals an existing layout's, locators and their
  values included, writes nothing and returns the current recipe.
- An answer that only adds a passkey button to an existing layout's start page
  is merged into that layout. The model may name the start page's elements by
  other locators, so a layout whose start page does the same (step kinds, paths,
  slots and purposes) also takes the button when the page still shows every
  element that layout names, and keeps its own locators (an agent's rule).
- An answer whose page kind is not `sign-in` (ADR 0035), as a maintenance page
  answered 200 that kept an input, writes nothing: no login would ever choose
  such a layout, and it would hold one of the three places (an agent's rule).
- With three layouts already, the least recently used one is replaced.
- An abstention writes nothing; the day is spent.

### 4. A later step that no longer shows

When a top-frame `password` login of a layout's own steps (no other variant, no
entered handler) settles as unknown after an `advance` whose next step never
showed, on that step's path, where the page shows a password input and no
CAPTCHA (ADR 0029 S2 without S4, so the judge was asked first and did not move
the login on), the device sends that page with
`repair: { recipeId, revision, layout, step }`, under the same limits. The
service copies the layout cut before that step, without its signed-in markers,
and continues it with the page as a continuation (ADR 0018), as a new layout. An
`advance` on its next step's own path counts too, as a single-URL form that asks
for the identifier, then the password (owner, 2026-10-23 12:51 UTC, option B).
The next login chooses the newer layout (ADR 0060); the old one is removed after
90 days unused (ADR 0058 B). When the step after the `advance` shows and a later
element of its page does not, the running login sends the page
([amendment of 2026-12-25](#amendment-2026-12-25-a-pages-later-element-that-is-missing)).

### 5. A recipe the chosen item cannot run (ADR 0058 A)

Instead of revoking the recipe and generating it again, the device first pulls
the service's recipes: a newer revision, as after another device's repair added
the route the item needs, is tried without a model call (`recipe.unfit` outcome
`newer`). Otherwise it sends the same repair of the start page, after claiming
it in `pateat.recipe-replacements.v1`: once per recipe, device and missing route
(`passkey` or `password`) in 3 days, so at most two claims per recipe (owner,
2026-10-23 12:53 and 12:54 UTC, replacing ADR 0058 A's 30 days per recipe), and
a claim whose request never reached the model is given back. An answer that adds
the missing passkey button is merged into the layout (section 3), so accounts
that used the other route keep what it learned; the page announces again and
starts it. Any other answer refuses the page as before. The claim logs
`recipe.unfit`. A passkey-only recipe
([ADR 0053](0053-passkey-only-generation.md)) is claimed and sent only when one
immediate read (`login.entry.check`'s `signIn`) finds a sign-in or identifier
input on its page; otherwise the page is refused at once with no claim
(`recipe.unfit` outcome `not-due`, reason `no-form`; owner, 2026-10-25 00:16
UTC), including a form the page renders only after its button. A page that shows
a list of accounts beside the button instead is claimed and sent as a list,
whose chooser layout keeps the button as its `passkey` (section 6,
[ADR 0079](0079-passkey-button-beside-an-account-list.md)).

### 6. Chooser and sign-in entry recipes

Owner, 2026-10-23 13:03 UTC: account choosers
([ADR 0028](0028-account-chooser-login-pages.md)) and sign-in entries
([ADR 0031](0031-sign-in-entry-pages.md)) are repaired too, and the answer is
written as the kind the page is now, as the next revision of the same ID.

- **Chooser.** A login on the list that finds nothing to click while a button
  the chooser names (`other`, `continue`) matches no element sends the list, as
  a list, while the login ends as before (`account-not-listed`). The answer adds
  a chooser layout without branches, which the next login generates; a list
  whose buttons a layout already has writes nothing, and with three layouts the
  least recently used one is replaced. Amended by
  [ADR 0079](0079-passkey-button-beside-an-account-list.md) (owner, 2026-10-25):
  a list answer that names the passkey button beside a list a layout already has
  adds it to that layout as its `passkey`, or puts it in place of one on another
  button, and keeps the layout's branches.
- **Entry.** Only when the press found its link missing on a page whose URL
  names a page of the site to return to (`returnTarget`, checked before the
  press),
  since a signed-in page drops the link too. The page goes as an entry page,
  which answers the entry's next revision (`POST /v1/recipes/generate` with
  `repair` and no slots), or nothing when the model names the same link. A load
  answered outside 2xx is not sent, nor is a page whose URL names no path, where
  a recipe's own first step is stored (ADR 0031, 2026-12-25). Until 2026-12-25
  it went as a form when it showed a sign-in input, or as a list when it listed
  accounts by email; such a page now goes on as one without an entry (ADR 0031).
- **Kind changes.** Amended on 2026-11-04 (owner, 11:30 UTC, after
  [#1248](https://github.com/risu729/pateat/issues/1248)): the same URL shows a
  sign-in form or a list of accounts by the state of the browser's session, so a
  recipe holds layouts of both kinds on its start path (ADR 0028, ADR 0060), and
  a repair adds the kind the page showed beside the other instead of replacing
  it. A list answer adds a chooser layout to a login recipe, which keeps its
  layouts with what they learned; a form answer adds a layout to a chooser's
  recipe, which keeps its list. An entry recipe was replaced by the kind its
  page showed until 2026-12-25; it now stays beside that kind's recipe. A
  passkey-only layout whose button the list answer names again is copied into
  the new chooser layout's `passkey`, with its handlers and markers (ADR 0079),
  and stays as a layout of its own. Each kind keeps at most three layouts, and
  an unused layout goes after 90 days whatever its kind (ADR 0058 B); a kind
  whose last layout goes leaves the other alone. A login recipe's start page
  that became a list is reported as in section 1. On every chooser path, the
  page's `shown` report carries what the list's buttons missed as its `miss`. A
  chooser whose path shows a form instead of its list is its `other` branch's
  page (ADR 0028) and is not repaired, while a layout of the chooser has a
  button for another account and no branch stored for it (since 2027-01-01;
  until then, whenever a layout had that button). Otherwise the form is sent as
  a form, which adds a login layout to the recipe, unless its list shows by then
  (`list-shown`), the first step of one of the list's branches shows there
  (`branch`, as after the person pressed "Continue" themselves), the page said
  nothing of its miss (`no-detail`), the load answered outside 2xx (`status`) or
  it is the tab's next page after a submitted password form (`after-sign-in`);
  as for a start page, only a generated chooser's top-frame page with no login
  of it running is sent, and a failed lookup of the chooser's layouts sends
  nothing (an agent's rule, 2026-11-04, #1248: a second-factor page that showed
  only the account's email above "Verify" was stored as such a chooser,
  replacing the login recipe that had signed in, and the sign-in form on the
  same path then never started a login). Before 2026-11-04 a kind change
  replaced the recipe, which lost every layout of the other kind each time the
  page changed kind. Since 2027-01-01 a page that shows a signed-in marker of a
  branch is not sent either (`signed-in`), as for a login recipe. A later page
  of a branch, as a password or code form after the person typed their address
  themselves, is sent as well: no login starts at a branch's later step or
  handler (ADR 0049), so the page needs a layout of its own to be answered. The
  changes of 2027-01-01 are an agent's, for
  [#2665](https://github.com/risu729/pateat/issues/2665): Microsoft asks a
  signed-in session for the authenticator app's code again on the path of its
  list of accounts. That list had its button for another account and the branch
  after it, an email form, so the code page was neither that branch's page nor
  sent for repair. Every visit ended `first-step-missing`, and nothing was
  filled.

The same limits apply: one repair per recipe, device and UTC day, and the
device's hold.

### 7. Logs

`recipe.repair` logs a page sent (`due`, info) or not (`skipped`, debug) with
why. A login that looks again on each of its tries logs `repeat` for a page it
sent already. The request itself is `recipe.generate` with page `repair`.

## Consequences

- A redesigned or translated login page is repaired on its first visit for one
  model call (about
  $0.007), at most once a day per recipe and device, within the $5 a day.
- A maintenance page answered with an error status never spends a call. One
  answered 200 that shows a sign-in input is sent; the model usually abstains,
  which spends the day.
- More requests reach the service and Anthropic than with #617 (up to one per
  recipe and device a day); they carry the same redacted page description as a
  first page.
- A signed-in page on the start path that shows a password or a sole identifier
  input is caught only by a learned signed-in marker or the after-sign-in rule.
- Not verified on a real site or in the owner's Chrome.

## Alternatives

- **Replace the start page (#617).** Loses learned handlers and markers, and a
  page that switches language is rewritten back and forth.
- **Two loads before a repair (#617).** Needed only because a wrong repair
  overwrote a working recipe; adding a layout breaks nothing, so one load is
  enough.
- **For a kind change, put back the recipe's previous revision of the other kind
  without a model call** (2026-11-04, #1248). Keeps what that revision learned,
  but the recipe still holds one kind at a time, so a page that shows either by
  the session's state goes back and forth, and it makes the first replacement
  pointless (owner, 11:29 UTC). Not chosen: both kinds are held instead.
- **Two pages of the other kind on different days before a kind change**
  (2026-11-04). Fewer wrong replacements, but a recipe still holds one kind at a
  time. Not chosen.
- **Skip a page in the other language (#617).** It would never get a working
  layout.
- **Detect maintenance pages by their text.** Language- and site-specific
  ([ADR 0033](0033-no-site-specific-features.md)).
- **Send the stale steps to the model as a repair prompt** (`repair` in
  `packages/inference`). The page is generated as a first page or continuation
  instead, with the prompts already tested; the stale steps would only bias the
  answer.

## Amendment 2026-11-21: an identifier split over several inputs

A note, not a change to this ADR's rules. A fill field of
[ADR 0089](0089-identifiers-split-over-several-inputs.md) names the first input
of a split identifier as its `target` and the parts' lengths as `split`. A
repair reads and compares that target as it does any field's; a layout it adds
is generated with the same mark, so its field carries `split` again.

## Amendment 2026-12-25: a page's later element that is missing

An agent's change, not confirmed by the owner;
[#2333](https://github.com/risu729/pateat/issues/2333).

**Problem.** The recipe of `auth.jetstar.com` was learned on the Japanese page:
it fills the email address by the input's ID, then clicks the button named
"続ける". On 2026-12-25 the same path showed the page in English. The input's ID
matched, so the login started and filled it, but no button had that name. The
step waited three times for 10 seconds and the login ended `retry-limit` with
`unsubmitted`. Nothing was sent for repair, as only a missing first step was: of
the start page (section 1) or of the page after an `advance` (section 4). So
every login on the English page failed the same way.

**Decision.** When a step's wait for its element runs out, and no other layout
of the recipe has a step there that shows (ADR 0060), the login sends its page
for repair before the try counts as failed (`repairMissingStep` in
`apps/extension/src/login/runtime/repair-run.ts`).

- **What counts.** A fill or click after the first step of its page whose
  element is missing: none matches, several match, or the one is not rendered. A
  page begins at the recipe's first step, or at the step after an `advance`.
  Also a page's first step that fills the only field of a sign-in page marked
  `new-password`, when the page says other words than it was learned with
  (`other-words`,
  [ADR 0018 amendment of 2026-12-25](0018-recipe-generation-route.md#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password)).
- **What is sent.** On the start page, the same request as section 1:
  `repair: { recipeId, revision }`. On a later page, the request of section 4,
  with the layout and the first step of that page, not the step that is missing,
  since the service continues a layout only from the step after an `advance`.
  The description is the one of any sign-in page: the values of inputs are never
  read, and the matching items' usernames are hidden in it. Text the page itself
  renders from another value, as from a custom field, is not hidden, as in any
  description. The login's own item must match the page, as for a continuation
  (ADR 0018), since its username is hidden only then; otherwise nothing is sent
  (`no-vault-match`, or `scope-incomplete` when an item could not be checked).
  This holds for section 4's page too, and for the page of a login that ended
  because its form asks for an identifier it does not type
  ([ADR 0049 amendment of 2026-12-25](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)).
- **The login goes on.** The answer is in the recipe cache before the login
  looks for another layout again. A new layout with the same steps before the
  missing one takes over the running login as any layout does where layouts part
  (ADR 0060): the new button is pressed and nothing is filled twice. An answer
  that names an earlier element otherwise serves the next login only. Without a
  layout to go on with, the try fails and the login ends as before.
- **Only on the page the login left.** The person may go on themselves during
  the call, and a page swapped in place may show a button of the same name. So
  once the document was claimed for its repair, the login checks its page before
  it goes on at that step, on this try or a later one:
  - With any layout, its own too, the person must have made no sign-in step of
    their own in the document since the first try's wait for the element began
    (`person-step`, [ADR 0034](0034-answer-page-passkey-requests.md)). Nothing
    is asked of the page for this.
  - With a layout the login did not know before the repair, the page must also
    be on the same path, and each input the login filled must still show and not
    have been edited since that fill (`fields-changed`). A layout of the recipe
    that was cached before is taken without this, as where layouts part (ADR
    0060). A page that could not be read holds that try only.
- **When that is checked.** When a layout takes over, before a passkey button of
  the page is pressed or learned (ADR 0036), before a wait for a sent code is
  registered (ADR 0092), and last just before the step is recorded and sent.
  When it fails, nothing is pressed, the try fails (`page-changed` once the
  step's element shows) and the login ends as before. Whether an input was
  edited is learned from its input events, never its value; a document that did
  not record them from its start, as one open while the extension was updated,
  counts as edited.
- **When not.** For an element that shows and cannot be used yet
  (`not-clickable`, `not-writable`), a page on another path than the one its
  document announced, a recipe that is not generated, and a login that is not
  the `password` route on the layout's own steps (another variant, an entered
  handler, a list of accounts), that only fills, or that stops before a missing
  password. Nor, on a later page, for a recipe with other variants, as in
  section 4. Nor when an input the login filled on the page no longer shows
  (`fields-gone`), as after the person's own press swapped the page's content:
  its description would be stored as a layout of a page it is not. Nor after a
  step of the person's own since the first try's wait for the element began
  (`person-step`), as the site may be about to take the page away. Nor while the
  page shows an unsolved CAPTCHA (`captcha`), which may be what holds the
  element back. Nor while automatic login of the site is paused or excluded
  ([ADR 0062](0062-log-in-again-after-a-logout.md)), also for a login the person
  started by picking its account (`paused`): this is checked before the
  document's one repair is claimed, for section 4's page too. The document's
  load status is not checked as in section 1, because the wait's answer does not
  carry it and a page whose first step matched is unlikely to be an error page.
- **Limits.** Those of section 2: once per document and revision, and once a UTC
  day per recipe and device. The login's later tries find the page already sent.
- **Recipes only.** An answered repair pulls recipes and no settings, as a
  continuation does: a settings change from another device would stop the login
  the page belongs to. Settings follow at the next full sync.

On the next visit the layout whose start page shows whole starts (ADR 0060), so
each language runs its own.

**Consequences.**

- A login on such a page takes one step wait (10 seconds) and one model call
  longer, once, instead of failing on every visit. The request gives up after 90
  seconds, which bounds that wait; a login whose document goes meanwhile takes
  no answer, and the next one uses the layout.
- A page that is only slower than the step wait may be sent as well. Its answer
  usually equals the layout and writes nothing (section 3), but spends the day's
  repair. Otherwise the model may abstain, or a layout that nearly repeats the
  old one may take one of the recipe's three places. The login also waits for
  the answer before it presses its own button, though that has shown meanwhile,
  and leaves it when the person pressed it during the call.
- The person's own press is seen only in the tab's own page, on a form's submit
  button or Enter (ADR 0034). In a frame, or on a button outside a form, a press
  whose page has not changed yet is not, so the new button may be pressed again.
- What the login knows of its page is in memory only. After a restart of the
  extension's worker, the login finds the document sent already (`repeat`) and
  checks the inputs from then on. But a step the person made before the restart
  is forgotten, and until the login's own wait has run out once more, a layout
  the repair added that is already in the cache is taken without these checks.
- On a site that changes the path in place, a later page is not sent from this
  rule, because a page is described only on the path its document announced.
- Tested with a synthetic page only, not on the real site.

**Alternatives.**

- **Check every element of the page before filling the first.** Some pages add
  or show the button only once the input has a value, so working recipes would
  be sent for repair.
- **Wait for all three tries before sending.** The page is described after 30
  seconds instead of 10, and the login has ended by then, so the answer would
  help only the next one.
- **Match a button by its position or by its text in several languages.** The
  first may press another control, and the second is a list to maintain
  ([ADR 0033](0033-no-site-specific-features.md)).

## Amendment 2026-12-29: a username the field does not take

An agent's change, not confirmed by the owner;
[#2541](https://github.com/risu729/pateat/issues/2541).

**Problem.** `mypage.gaitame.com` signs in with a number, and its input has
`maxlength="7"`. The vault item held a username of 16 characters when the recipe
was made on 2026-12-25, so the model mapped no slot to that input, and the
recipe types the password only. Such a recipe does not start beside an empty
identifier input
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-password-alone-beside-an-empty-identifier-input)),
so its page is stale. On 2026-12-29 a visit at 06:02 UTC sent it for repair, and
with the same username the answer was the same. The username was corrected four
minutes later, but the device's one repair of the UTC day was spent, so every
later visit that day ended `not_started` with `first-step-missing`.

**Decision.** When a page is stale because its form asks for an identifier that
the recipe does not type, and every account field above the form's password has
a `maxlength` below the saved username's length, the page is not sent, also when
the person pressed **Log in now**. This is the comparison the popup already
makes after an abstention. It is logged as
`skipped` with `username-too-long`. The repair is not spent and the recipe is
not held, so the first load after the username is corrected and synced sends the
page. The popup shows both lengths, and an agent in Lustret gets `not_started`
with `username-too-long` instead of `first-step-missing`.

**Consequences.**

- The limit of one repair per recipe, device and UTC day stays as it is.
- A field without a `maxlength` gives no sign that the username is wrong. Its
  page is sent as before and spends the day's repair. So is one with an
  identifier split over several inputs or a code field, one whose matching
  items' usernames differ in length or kind of characters or could not all be
  checked, and one where another identifier of the item may fit.
- A login that had already started when the identifier input appeared ends with
  its own reason, which the agent keeps. The popup still shows both lengths.
- A recipe's first generation is still sent with such a username, because the
  model may find another way to sign in, as a passkey button.
- Tested with a synthetic page. The real site signed in at 06:34 UTC on
  2026-12-29 with the corrected username, after the old recipe was revoked and
  before this change was released.

**Alternatives.**

- **Allow another repair on the same day when the username has changed.** The
  service counts the repairs and does not know the username, so it would have to
  store something derived from it.
- **Raise the daily limit.** It would also raise the cost of every page that no
  repair can fix.
