# ADR 0018: Service recipe generation route

Status: accepted by the owner on 2026-10-11; implemented. Amends
[ADR 0016](0016-recipe-generation-trigger.md) (which pages are observed) and
settles the retention left open by [ADR 0012](0012-inference-request-log.md).
The service routes are implemented
([API README](../../services/api/README.md#recipe-generation)). The extension
sends a recipe's first page, a page that an effect step leads to and no check
explains, and the page after a recipe's final `advance` step, which continues
the recipe in the running login
([Continuing after an advance](#continuing-after-an-advance)).
Its one generated recipe per origin is amended to one per start path by
[ADR 0016](0016-recipe-generation-trigger.md#pages-where-no-recipe-starts),
which the service and the extension implement. How a page after a submission is
settled, and when it is sent to the judge, is amended by
[ADR 0029](0029-local-sign-in-state.md), whose first part of delivery 2
(completing on confirmed evidence of a sign-in) is implemented. A plan's action
may also be its last field, whose form Enter submits, by
[ADR 0064](0064-enter-in-a-form-without-a-button.md).
Amended on 2026-10-11 by [ADR 0027](0027-per-account-login-routes.md): a page is
judged after any effect step that leads nowhere known, a judgement can add a
second-factor handler, and judgements are limited per revision and path and to
20 per recipe a day (implemented with the `passkey` and `totp` handlers).
Amended on 2026-10-12 by the owner's decision on a sign-in form's lone
`new-password` field ([Decision](#decision)), which the plan check implements.
Amended on 2026-10-12: every number on the page shown after sign-in becomes
`[number]`
([Architecture](../architecture.md#declarative-recipes-and-ai)).
Amended on 2026-10-14: [retention purge failures](#retention-purge-failures) are
isolated from sync and call logging (implemented). Amended on 2026-10-18 by
[ADR 0048](0048-password-method-button.md) (owner, 01:38 UTC): the click of a
learned `password` handler that follows the recipe's final `advance` is
continued like that advance
([Continuing after an advance](#continuing-after-an-advance)); implemented.
Amended on 2026-10-19 by [ADR 0027](0027-per-account-login-routes.md) (owner,
22:48 UTC): a saved binding that lacks a slot of the continued revision no
longer stops the takeover when the slot can be filled as for an item without a
binding, and a refused takeover logs why
([Continuing after an advance](#continuing-after-an-advance)); implemented.
Amended on 2026-10-18 by
[ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-rows-for-a-real-page-corpus)
(owner, 06:08 UTC): [request log retention](#request-log-retention-of-one-year)
is one year for every row, and the web UI's delete-all action exists;
implemented. Amended on 2026-10-18 by
[ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-requests-answered-without-a-model-call)
(owner, 08:04 UTC):
[requests answered without a model call](#requests-answered-without-a-model-call)
are logged too; implemented. Amended on 2026-10-19 by
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-19-slot-names-from-the-bindings)
(owner, 01:22 UTC): generation reads the owner's saved bindings of the recipe to
keep their slot names
([slot names from the bindings](#slot-names-from-the-bindings)); implemented.
Amended on 2026-10-22 by the owner (11:36 UTC, #834): a generated page stored
without alternatives takes its action's `advance` or `submit` from its fields,
not from the model's answer ([the action's purpose](#the-actions-purpose));
implemented. Amended on 2026-10-23 by the owner (22:05 and 22:06 UTC): an
owner's requests make
[at most five model calls at a time](#five-calls-at-a-time) instead of one;
implemented. Amended on 2026-11-03 by the owner (11:13 UTC,
[#1139](https://github.com/risu729/pateat/issues/1139)): a final `advance` click
whose button stays disabled while a password input opens beside it is
[replaced by its page's steps](#replacing-a-disabled-final-advance);
implemented.

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; delivery 3): a login in a frame of the tab's page is
continued after its advance as one in the tab's page is, under ADR 0017's rule
that its item matches the tab's URL too.

Amended on 2026-11-21 by
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (owner, 19:00 UTC,
implemented): a plan maps an identifier split over several inputs to its first
part only, and its fill field carries the parts' lengths
([below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Amended on 2026-11-28 by [ADR 0090](0090-click-layers-named-by-overlaid-text.md)
(owner, 00:53 UTC, implemented): a plan's action may be a click layer named by
the text laid over it, and its click step carries that text as `shows`, which
the layer must still show when it is clicked.

Amended on 2026-12-09 by [ADR 0091](0091-chosen-characters-of-a-secret.md)
(owner, 16:25 UTC, implemented): a plan maps a password or Hidden slot to the
first input of a secret's chosen characters only, and its validated fill field
carries `characters`, how many inputs the group has; the value check asks only
that the value has more characters than that.

Amended on 2026-12-11 by [ADR 0092](0092-codes-and-links-sent-to-the-person.md)
(owner, not implemented): generation learns the first step of an email-only
sign-in, the username and the button that sends the code or link, for the `sent`
route.

Amended on 2026-12-24 (agent change, not confirmed by the owner; implemented,
local tests only): the description leaves out an input that an element of no
size around it cuts off
([below](#amendment-2026-12-24-an-input-its-page-cuts-off)).

Amended on 2026-12-24 (agent change, not confirmed by the owner; implemented,
read on the live page without signing in): the description names a script
button of a sign-in without a `<form>` by its text
([below](#amendment-2026-12-24-a-sign-in-button-without-a-form)).

Amended on 2026-12-24 (owner, 23:28 UTC; implemented): the daily limits on model
calls are ten times what they were, $50 a day in place of $5
([below](#amendment-2026-12-24-ten-times-the-daily-limits)).

Amended on 2026-12-25 (owner, 11:59 UTC; implemented, local tests only): after
the page that took the account's username, the password also goes into a page's
only field when it is marked `new-password` and the page reads as a sign-in page
([below](#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password)).

Amended on 2026-12-30 (owner, 06:10 UTC; implemented, local tests only): on a
page that registers an account the saved password goes into both password inputs
automatically and nothing is pressed; one that is not filled is named as such
when the model makes no recipe of it
([below](#amendment-2026-12-30-a-registration-page-gets-the-saved-password)).

Date: 2026-10-11

## Context

ADR 0016 decides which pages are observed and sent for recipe generation, but
leaves open how the service turns a `LoginObservation` into a recipe and when
the extension uses it. The generation role (`createRecipeGenerator` in
`packages/inference`) maps slots to the candidates of one page and names one
button. A recipe (`loginRecipeSchema` in `packages/contracts/src/login.ts`) also
needs a `completion` target: an element on the page reached after signing in,
which the executor uses to report `authenticated`. That target cannot be derived
from the login page alone.

## Decision

The owner chose these on 2026-10-11:

- **Success check: the page after submitting is sent too.** A generated recipe
  starts without a `completion` target. After its final `submit` step, the
  extension observes the resulting page once and sends it to the service. Claude
  decides whether that page is signed in. If it is, it names an element only a
  signed-in page shows, such as a logout button. The service saves that element
  as the recipe's `completion` in a new revision, and the attempt ends
  `authenticated`. Otherwise it ends `credential-rejected`, `challenge` or
  `unknown` as Claude reports. Later runs use the saved `completion` and send
  nothing after login.
- **Use: immediately.** A recipe the service returns is cached and run on the
  same page at once, about 5 to 20 seconds after the page loaded, with the
  existing submission limits and fill rules.
- **Request log retention: 90 days** for the ADR 0012 log, after which rows are
  deleted. A delete-all action comes with the web UI.

The owner added on 2026-10-12 (chosen on a decision card as "allow it when it is
the only field" and confirmed at 05:59 UTC, with the wish that Pateat never
signs up by mistake):
**a lone `new-password` field on a sign-in form takes the password.** SBI
Securities' login form marks its only password field
`autocomplete="new-password"`, and the plan check refused Claude's correct plan
for it (username, password, submit) as `incompatible-role`. A password or Hidden
slot may now go into such a field; every other `new-password` field still
refuses a secret (since 2026-12-25 but the one of
[the amendment below](#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password)).

The checks that keep sign-up forms out are implementation choices made with it,
not owner decisions (`loneNewPassword` and `validatePagePlan` in
`packages/inference/src/plan/fit.ts` and `packages/inference/src/plan/page.ts`).
All must hold:

- It is the only input of its form that is a password input or marked
  `current-password` or `new-password`, so there is no confirmation field.
- No input of its form carries a personal-data autofill token (a name,
  organization, address, birthday, sex or telephone part), which a sign-up form
  asks for. A sign-in by phone number marked `tel` is therefore refused, a
  conservative choice.
- No input of its form is marked `one-time-code`, as on a password-reset form.
- No input outside its form shows a sign-in as the judge reads one: a password
  input not marked `new-password`, or an input marked `username`,
  `current-password` or `one-time-code`. Such a page signs in there, and the
  lone field belongs to a sign-up form, as when an identifier-first sign-in sits
  beside an email and new-password sign-up form.
- The plan fills an identifier of the same form whose `autocomplete` is
  `username`, `email`, `off` or absent. A plan that fills the field without one
  fails the plan check as `lone-new-password`.

A sign-up form with only an email and one password still passes these checks, so
the model's `no-login-form` abstention remains the guard there; its description
in the response format now names sign-up forms and forms that set a new password
without the current one (since
[ADR 0035's amendment of 2026-11-19](0035-page-kinds-per-site.md#amendment-2026-11-19-forms-that-save-changes-with-the-current-password),
a form that saves changes with the current password is a `confirm` page
instead). The same holds for a widget that shows its sign-up tab while the
sign-in tab is hidden, since hidden inputs are not observed, and for a sign-up
form whose name or phone inputs carry no `autocomplete` token. If the model
misses one, the existing username and password are submitted to that form, which
a site usually refuses as already registered.

The route follows from these and from ADRs 0013 to 0016:

- `POST /v1/recipes/generate` takes a device credential and
  `{ version: 1, observation: LoginObservation, slots: SemanticSlot[] }`. The
  service validates it with the package schemas. It resolves the owner's
  credential through `resolveClaudeCredential` (ADR 0015) and calls
  `createRecipeGenerator` once. It checks the plan with `validatePagePlan` and
  saves the steps as one recipe per origin (per origin and start path since the
  ADR 0016 amendment). It answers synchronously with the saved recipe, an
  abstention reason, a failure code or an unavailable reason (no credentials, a
  limit reached, busy, or tried within the ADR 0016 retry window).
- A login that spans pages is generated one page at a time. When an `advance`
  step leads to a page the recipe has no steps for, that page is sent and its
  steps are appended to the same recipe in a new revision.
- The extension writes the slot-to-field bindings itself and uploads them with
  settings sync; the service never sees item IDs in a generation request (since
  2026-10-19 it reads the stored bindings' slot names and field references while
  generating, never their item IDs:
  [slot names from the bindings](#slot-names-from-the-bindings)).
- Limits per owner:
  $100 a month (the ADR 0014 default, estimated from returned usage and a
  versioned price table), $5
  a day (UTC), one call at a time (five since
  [2026-10-23](#five-calls-at-a-time)), and the ADR 0016 retry window per origin
  and path (24 hours until 2026-10-12, now 10 minutes), enforced again on the
  service. The owner replaced the first limit of 50 calls a day with the daily
  amount on 2026-10-11 ($50 since
  [2026-12-24](#amendment-2026-12-24-ten-times-the-daily-limits)).

Failed recipes are not repaired by this route; repair is a later design.

Implementation choices that follow from these decisions, made on 2026-10-11
without a new owner decision:

- The daily limit counts the spend of judgement calls as well as generation
  calls, so repeated post-login pages for one revision are bounded too. Like the
  monthly one, it is checked before each call against the day's estimated spend,
  including the upper bound held for a call whose usage was not reported (about
  $0.43), so a day can end at most one call over $5. A typical call costs about
  $0.007 (the approved benchmark), so $5 is about 700 calls; a day of calls that
  report no usage stops after about 12.
- A page that continues a recipe after an `advance` step counts toward the retry
  window under that recipe revision, not under its path alone, so the password
  form of a login that stays on `/login` is not refused as a retry of the email
  form.
- Each origin and start path has one generated recipe ID. Revoking it stops its
  later pages and judgements, but its start page is generated again on the next
  visit, as the revision after the tombstone (owner decision, 2026-10-12). That
  attempt is keyed by the tombstone's revision, so the earlier recipe's attempt
  does not hold it back. A device offers the page again once its recipe sync has
  removed the revoked recipe. The recipe keeps its ID, so a saved binding or
  this device's slot map for it still applies. Until then a revoked recipe
  stopped generation on its start path for good.
- Log rows older than 90 days are deleted whenever a call is logged and whenever
  a device reads the recipe change feed, since routine releases do not apply
  scheduled triggers. Requests refused locally before any model call are not
  logged.
- The extension sends the page after the final submission once the usual
  three-second observation finds no other result. A page that still shows one of
  the recipe's fields on one of its paths is not sent, since the sign-in has not
  finished there. Each attempt sends at most one such page while the extension's
  service worker runs; an attempt resumed after the worker restarts may send it
  again, within the daily limit.
- That page is described by `extractSignedInObservation`: every field on the
  page, which the judge needs to refuse a page that still shows a sign-in field.
  Until 2026-10-12 every field that could not be filled made the page
  incomplete; since then (added after this decision) a read-only, transparent or
  tiny field that does not look like a sign-in field is left out: not a password
  or email input, no `username`, `email`, `current-password`, `new-password` or
  `one-time-code` autocomplete token, not a short numeric field. A hotel
  search's read-only date picker is such a field. A disabled one is left out too
  since 2026-10-12 (22:03 UTC), but as a code field waiting for a timer may be
  disabled, such a page completes only on `signed-in`
  ([ADR 0029](0029-local-sign-in-state.md)). Then come buttons and links as
  possible markers up to the 48-candidate limit, those in the page header or
  navigation first. A link may be located by its text, and the executor then
  finds the completion marker by that text; text with a digit never locates a
  marker. An `id`, `name` or `data-testid` value that the label redaction would
  change is never used as a locator there, since signed-in pages often name the
  account in them: such a button or link is left out, and such a field makes the
  page incomplete.
- While a model call runs, the extension calls an extension API every 20
  seconds, so Chrome does not stop its service worker and lose the answer. It
  waits up to 90 seconds; a page whose answer timed out is freed for its next
  visit, which the service answers with `recently-tried` or the written recipe
  if the model was called ([ADR 0016](0016-recipe-generation-trigger.md)).

Diagnostics added on 2026-10-12, after a real page's `invalid-output` could not
be told apart from other failures; they are implementation choices, not owner
decisions:

- A generation that fails `invalid-output` names the check that refused the
  model's output in its answer and in the request log, in codes only: the output
  was not JSON, failed the output format at a path, or failed the plan check
  with its code. The request log also keeps a plan the plan check refused,
  reduced to the request's candidate and slot IDs, with each name the model gave
  replaced by a placeholder. The extension logs the check and its codes with
  `recipe.generate`.
- Each request log row records the role's prompt version, a short hash of its
  instructions and response format, so a row shows which instructions produced
  it.

### Continuing after an advance

Implementation choices for the page after a recipe's final `advance` step, made
on 2026-10-12 without a new owner decision:

- **Which logins.** Only a login on the `password` route and the recipe's own
  steps (its first variant), in the tab's own page rather than a frame, whose
  recipe has no `completion` and no `alternatives`, and only once the step in
  flight is the recipe's last step, an `advance`, and never a login that only
  fills the form after a logout, which stops before the advance (ADR 0021 D).
  Since 2026-10-18 ([ADR 0048](0048-password-method-button.md)) the step in
  flight may also be the click of a `password` handler when that click is the
  last step of the login's plan and the recipe's own last step is an `advance`;
  its page is checked for a password input before the click's hold, and the
  continued steps follow the handler's. Once the result would settle as unknown,
  confirmed sign-in evidence still completes the login before the continuation's
  own rule applies (ADR 0029). A recipe with a completion has already reached a
  signed-in page; its later pages are judged as before
  ([ADR 0027](0027-per-account-login-routes.md)).

- **Which page.** The page qualifies once it has finished loading
  (`document.readyState` is `complete`) and has shown, on one path for a second
  within the advance's 10-second wait, a sign-in input for a built-in slot the
  recipe does not fill yet that is not one of the recipe's own fields
  (2026-11-08, agent fix, not an owner decision: an input the recipe's fill
  target finds alone; a target that finds several inputs, as a test attribute
  the identifier input shares with the password input added beside it, names
  none of them, [issue #1413](https://github.com/risu729/pateat/issues/1413)):
  - a visible writable password input, while the recipe fills no `password`. It
    qualifies even beside the identifier field the recipe filled, still
    writable, as a form that reveals its password input below the email field on
    the same path;
  - a visible writable email input or one marked `username` or `email`, while
    the recipe fills no `username` and none of the recipe's fill fields is
    writable on the page, on any path. So the identifier form shown again where
    it posted (an unknown account, a captcha) and a signed-in page with an
    unrelated email box are judged instead.

  Visible means visible as the page's description reads it (2026-10-12): an
  input hidden from assistive technology (also by an ancestor, as behind a
  dialog), transparent, tiny or moved before the page's start never counts, as a
  password input an email form keeps for the browser to fill; a page that shows
  no other is judged. Since 2026-10-17 (agent fix, not an owner decision), an
  input that is transparent only because it or an ancestor is fading in from
  opacity 0 counts as visible, as everywhere the page is read. On the Grok Bot
  computer (19:51 UTC), the page after Microsoft's Next was sent with only its
  email form described; such an input making that form qualify is the inferred
  cause, not checked on the live page. Since 2026-10-23 (agent fix, not an owner
  decision), a fillable input transparent only under its own `<label>`, which
  holds it and shows text opaque, also counts as visible: a floating label that
  reveals the input on focus, as Airbnb's email input; the official Bitwarden
  extension reads only the input's own opacity. Since 2026-11-17 (agent fix, not
  an owner decision), so does a fillable input, enabled, not read-only and in
  the tab order, at opacity 0 of its own whose parent shows, that a click at its
  centre lands on while it is in the viewport and that lies over elements beside
  it holding no control and none of its labels, as Luma's code input over six
  digit boxes ([#1655](https://github.com/risu729/pateat/issues/1655)); the
  official Bitwarden extension leaves such an input out. An input marked
  `new-password` or `one-time-code`, and every input of a form that holds one,
  never counts, but the only field of a page that reads as a sign-in page after
  the username
  ([2026-12-25](#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password)):
  a sign-up, password change or code form is not continued, and a code page is
  judged, which may add a `totp` handler (ADR 0027). Any other page
  is judged as before. The email input and the `email` token widen ADR 0016's
  third input condition for this page only, since email-first sign-in pages
  often mark their field only as an email address.

- **One request per step.** The page is described by `extractLoginObservation`
  and sent only when the description is complete, on the login's origin and on
  the path that qualified, and shows an input of the kind the page qualified
  with: a password input not marked `new-password` or `one-time-code` (but the
  marked one the page qualified with, since 2026-12-25), or an email input or
  one marked `username` or `email` that is not one of the recipe's fill fields.
  A description without one, where the check and the description read the page
  differently, as an input in a form the description leaves out, is not sent
  (`field-not-described`); the page must then qualify for another second before
  it is read again. The login's own vault item must still match the page, as for
  a first page; a vault or tab that cannot answer for a moment, or a match that
  could not evaluate every item, is asked again on the next round. The request
  offers only the slots the recipe does not fill yet, and no custom field the
  recipe's generated slot map already names (ADR 0027), and both the extension
  and the service refuse a page whose steps fill one of the recipe's slots
  again, before anything is stored. A read-only or disabled field that the
  recipe already fills on any of its paths, such as an identifier the page shows
  again, is left out instead of making the description incomplete. The request
  is recorded in the attempt before it is sent, so a worker restart cannot send
  that step's page again, and the login makes one model call per final advance
  within the 10-minute retry window
  ([ADR 0016](0016-recipe-generation-trigger.md)). The request is given back for
  a later document of the tab by the generation claim's own rule
  ([ADR 0016](0016-recipe-generation-trigger.md)): when its claim is freed
  because the request did not reach the model, or it was not sent because no
  service is paired, storage could not be written or the same request is still
  `sending`. A continuation answered `recipe-revoked` or `recipe-conflict` is
  spent instead, since a later document would get the same answer. The same
  document does not send it again, even after a path change or a moment in which
  the page stopped qualifying. A document left while the request was being
  recorded may leave it recorded with nothing sent; that fails closed, as a
  spent request. A qualifying page whose request is spent or whose answer cannot
  be used settles `unknown` without a judge call: it still asks for credentials,
  so the judge could not learn anything from it. The log says why such a page
  was not sent (`recipe.generate` `skipped`, once per document) and that the
  judge was skipped (`recipe.judge` `not-sent`, `continuation`).

- **Recipes-only refresh.** A returned revision is pulled with recipes only, as
  after a judgement, so a settings change from the service does not stop the
  login that asked for it.

- **Taking over.** "Use: immediately" applies to a continuation too, as the
  owner decided at 04:11 UTC on 2026-10-12
  ([ADR 0027](0027-per-account-login-routes.md), First login after an advance):
  the running login takes the new revision over when it keeps every step, slot,
  handler and setting of the revision the login ran and only appends steps
  (`continuesRecipe` in `packages/contracts`), and when a dry run of the login's
  recorded route on it still resolves to the login's own account. The steps
  already run do not run again. The step and submission budget grows by the
  appended steps and effects: at most 32 steps and 8 effects per recipe, and at
  most 40 steps and 12 submissions per login. The account choice saved after
  `authenticated` is derived from the new revision, so it covers both pages'
  slots; a saved choice that cannot fill the new page's slots stops the
  takeover. Since 2026-10-19 the slots a saved binding lacks are first filled as
  for an item without a binding, and the binding is widened by them after
  `authenticated`; only a slot that cannot be filled stops the takeover, and
  `recipe.generate` names why as `notTakenOver` beside `takenOver: false`
  ([ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-19-saved-bindings-that-lack-a-slot)).
  A revision that is not taken over stays cached for the next visit, and this
  login settles `unknown`.

- **New documents and restarts.** A form that posts back during the request
  makes a new document; the login there keeps the revision it ran and takes the
  continuation over once it reaches the recipe cache, or once the answer the
  earlier document asked for arrives: the extension keeps that request in memory
  until the login ends, and the new document waits for it for up to 100 seconds,
  past the step's 10 seconds. An answer that gives the request back lets the new
  document send it. A login resumed after a worker restart does not send the
  page again and settles `unknown` on it unless the cache already holds the
  continuation.

- **Limitations.** A page that shows the password and a one-time-code input in
  separate forms may put `totp` into the recipe's steps rather than a handler;
  in one form it is not continued. A continuation on another origin is not
  supported: the login ends `left-origin`. When a worker restart lost the answer
  and the cache already holds the continued revision, a later document of that
  login answers `recipe-not-found`. A recipe whose first page fills no
  `username` can still be continued on a later page with an unrelated email box.
  On a form that reveals its password input below the email field, a later login
  continues after Next only when the password input was missing, hidden or
  disabled before Next ([ADR 0013](0013-service-held-recipes-and-settings.md)'s
  same-path rule); one that was already usable leaves the login `unknown` after
  Next. A code input typed `password` without `autocomplete="one-time-code"`
  counts as a password input, so such a code page is sent to be continued rather
  than judged. A page whose only password field is marked `new-password` is
  continued after an `advance` step only under
  [the amendment of 2026-12-25](#amendment-2026-12-25-a-sign-in-page-whose-only-field-is-marked-new-password);
  any other such page, as one with an email field beside it, is judged.

### Replacing a disabled final advance

The owner chose this amendment on 2026-11-03 at 11:13 UTC
([#1139](https://github.com/risu729/pateat/issues/1139)). Some email-first forms
keep their password input hidden until the email is typed and keep their one
button disabled until the password is filled too. The first page's recipe then
fills the email and clicks that button as an `advance`, which never becomes
clickable: the login timed out with `elements-timeout` (`not-clickable`). The
page is now sent so its steps replace that click, and the recipe becomes "fill
the email, fill the password, click the button".

- **Which logins.** The same logins as
  [Continuing after an advance](#continuing-after-an-advance), standing at their
  plan's last step with nothing in flight: a click of the recipe itself, not a
  handler's, whose effect is `advance`, of a recipe that fills no `password` and
  has no completion or alternatives, with no handler entered, no stop, no
  chooser and not only filling.
- **Which page.** While that click waits for its button, the content script also
  answers `revealed` once the button shows but takes no click and a visible
  writable password input, not marked `new-password` or `one-time-code`, shares
  its form (outside any form, the page outside forms). It checks on each change
  of the page, as every step's wait does ([ADR 0082](0082-waits-on-signals.md)),
  with no second of stability first: the disabled button and the opened input
  are the condition. A button that becomes clickable is ready as before.
- **One request per step.** The page is described and checked as a page after an
  advance is (a password input must be described, the login's own item must
  match, only the slots the recipe does not fill yet are offered), and sent with
  `base.replacesLast`. The attempt records it first as `continuation.before`,
  the click's plan step (`CONTINUING`), so a restart never sends it again; a
  request that did not reach the model is given back (`UNCONTINUED`) for the
  login's next document. The document that asked does not ask again: a spent
  request, an unusable answer or a page that was not sent leaves the login
  waiting for its click as any step, which then times out as before. A later
  document of the login, as after a reload during the request, keeps the
  revision it ran and takes the replacing revision from the cache once it is
  there; after a worker restart, a cache that already holds it ends the login as
  replaced, as for a continuation. The device claims such a page apart from a
  continuation of the same revision (`base.replacesLast` is part of the claim).
- **The service.** It drops the base's last step only when that step is a click,
  the page's steps fill the `password` slot and click the same element only as
  their last step (`replacesClick` in `packages/contracts`), and they fill no
  slot of the kept steps; otherwise the answer is `recipe-invalid` and nothing
  is stored. A chooser branch's page never replaces a click (`invalid-request`).
  The page is recorded as the unit `page:<n>` at the replaced click's index `n`
  (ADR 0060), and the page before it keeps its own call, with the digest of what
  is left of it.
- **Taking over.** `continuesRecipe` with `replacesLast` accepts only such a
  revision (the kept steps unchanged, the rest as above). The login stays at the
  same plan step, now the page's first; the click's effect is no longer counted
  and the page's effects are (`CONTINUED` with `replacesLast`), within the same
  caps.
- **Limitations.** An account whose form never shows a password input after its
  email, as a single sign-on account on the same form, waits on the replaced
  recipe's password step and ends `elements-timeout`. A form that enables its
  button only after another input than a password is not handled. A request
  whose document was left before an answer that gives it back stays spent for
  that step. A description that cannot be sent at the moment the input opens, as
  one read mid-render, is not tried again by that document, which then times out
  as before.

### Retention purge failures

The owner chose this amendment on 2026-10-14 at 07:24 UTC
([issue #543](https://github.com/risu729/pateat/issues/543)): a failed purge is
logged without request or error values and never fails recipe sync or the call
log.

### Request log retention of one year

The owner chose on 2026-10-18 at 06:08 UTC
([ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-rows-for-a-real-page-corpus)):
every row of the request log is kept one year instead of 90 days, and rows older
than that are deleted at the same two points. The delete-all action is the web
UI's Request log page (`DELETE /manage/api/request-log`).

### Requests answered without a model call

The owner chose on 2026-10-18 at 08:04 UTC
([ADR 0012](0012-inference-request-log.md#amendment-2026-10-18-requests-answered-without-a-model-call)):
a request answered without a model call, refused locally included, is logged
with the code it was answered with, at no cost.

### Slot names from the bindings

The owner chose on 2026-10-19 at 01:22 UTC
([ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-19-slot-names-from-the-bindings))
that a custom field the saved bindings already name keeps that name. The
bindings the extension uploads with settings sync hold item IDs, and the
generation route now reads them: of the bindings of the page's origin and
recipe, it takes only each entry's slot name and field reference. The generation
request still carries no item ID, and nothing of the bindings reaches the model.

### The action's purpose

The owner chose on 2026-10-22 at 11:36 UTC (#834, option A): Pateat decides
whether a generated page's click advances or submits. On Money Forward the model
answered `submit` for the button after an email alone, twice, so a passkey-only
item never reached the page after it
([ADR 0036](0036-passkey-after-the-identifier.md),
`password-empty:no-password-step`). `actionPurpose`
(`packages/inference/src/plan/page.ts`) sets it when the plan is checked:

- a click after a password, a hidden value or a code submits;
- a click after identifiers alone advances, unless its form (the action's group,
  or for a button kept beside the page's only password form, which lists no
  button of its own, that form, `besideForm`, owner's choice 2026-10-23; inputs
  outside any form count as one) shows a password or code input that the plan
  leaves empty, which the click would submit empty. A short numeric input, such
  as a phone number box, counts as a code input, so such a page still submits;
- a start page with alternatives keeps the model's answers, where every set must
  submit (ADR 0027); a later page, which stores only its first set, reads that
  set's purpose again; a passkey-only page's click still submits (ADR 0053).

The model still answers a purpose, which the request log keeps. A stored recipe
changes only when it is generated again. A site that only mails a link after the
email is still sent on as the page after an advance.

### Five calls at a time

The owner chose on 2026-10-23 at 22:05 UTC to lift the one-call limit, since a
login started in tabs of two sites at once was answered `busy` while the other
recipe was generated, and at 22:06 UTC to keep a limit of five against abuse,
which stays acceptable once Pateat is public. Each request holds one of the
owner's five call slots (`inference_locks`, one row per slot) for all its calls,
until it ends or 90 seconds after it took the slot, when another request may
take it over; a sixth request is answered `busy`. The checks before a call run
as before, without excluding each other, and the owner accepted that:

- a spend stop can be overshot by the calls running when it was crossed, up to
  five (about $0.02 each typically);
- the same page sent at once from several devices passes the ADR 0016 retry
  window up to five times and is charged each time, while the recipe's revision
  claim keeps one write; one device sends a page only once at a time (the
  extension claims it) and never runs two logins of an origin at once
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md));
- the ADR 0041 repair limit is per recipe and device, so devices never shared
  it, but a second device's repair of the recipe at once is no longer turned
  away by the head check after the first one's write: both are charged, and one
  write is kept;
- the ADR 0027 limit of 20 judgements a recipe a day counts across its pages:
  five pages of one recipe judged at once at 19 all pass, ending at 24 (no
  longer: since the
  [ADR 0027 amendment of 2026-12-24](0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)
  one of them is sent);
- at 999 active recipes, five new recipes generated at once all pass the recipe
  room check and are charged, and four end `recipe-limit` at the write.

A page is still judged once per revision and path: a request whose gate passed
but that finds another request's judgement row when it writes its own stops
before sending and answers as that row does, or `judgement-unanswered` while it
is judged or when the row could be taken again, so two verdicts for one page
cannot race the recipe write.

## Consequences

The service and Anthropic see, once per new recipe, the page shown right after
the first sign-in. That page can carry the owner's name or balances in its title
and headings, within the extractor's label redaction (`[email]`, `[masked]`, and
`[number]` for every number on that page since 2026-10-12). The page after an
`advance` step, like any judged page, may show the identifier just entered and
is sent as observed; redacting the account's own username from every description
is planned in [phase 1](../plan.md#phase-1-usable). A new site costs about two
Claude calls, roughly $0.015. A post-login page the extractor cannot describe
completely is not sent, and that attempt ends `unknown`; the next run tries
again.

Real calls to the owner's Anthropic organization start only after deployment and
the owner's approval. Tests use a fake token endpoint and fake models.

## Alternatives

- Treat a vanished login form as success: no extra data sent, but sites that
  move to an error page would count as signed in.
- Never judge generated recipes: always `unknown`, so the chosen account is
  never saved.
- Use a generated recipe from the next visit, or only after the owner confirms
  it in the web UI.
- Keep the log 30 days, or until deleted.

## Amendment 2026-11-21: an identifier split over several inputs

Status: accepted by the owner on 2026-11-21 through
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (decision card
answered option A at 19:00 UTC; implemented).

A login page's description marks each part of an identifier split over several
inputs with `split: { group, part, of }`, only for a group that names an
identifier. A marked part is never a code input, so a click after only its first
part advances and Enter may be pressed in its last part, whatever the parts'
type. A plan may map only an identifier slot into such a group, and only to its
first part; the plan check refuses any other (`incompatible-role`). The
validated fill field names the first part and gains `split`, each part's
`maxlength` from the description, and a click that presses Enter in the group's
form names its last part. The value check compares the value without its spaces
and hyphens with the parts together.

## Amendment 2026-12-11: the email-only first step

[ADR 0092](0092-codes-and-links-sent-to-the-person.md) (delivery 8) lets the
plan of a start page name `sendButton`, the button that sends a code or sign-in
link to the account's address, such as "Continue with email" or "Email me a
sign-in link". It is kept as the recipe's `sent` route when the page's first set
types the built-in `username` slot, and otherwise dropped without failing the
page, as a passkey button is. On an email-only page it is the plan's own action,
so the `password` route and the `sent` route share the click. A later page never
brings one.

## Amendment 2026-12-24: an input its page cuts off

An agent change, as a general page rule
([ADR 0033](0033-no-site-specific-features.md)), not confirmed by the owner.

Money Forward ID's email page (`https://id.moneyforward.com/sign_in`) keeps a
password input for password managers inside a 0 by 0 `<div>` with
`overflow: hidden`. The input itself is 22 by 40 pixels, so the description
listed it. [The action's purpose](#the-actions-purpose) therefore read the
email's button as submitting an empty password, and the stored recipe ends in a
`submit`. An item with a passkey and no password then had no route once the
page's own passkey request had gone to the browser, as on 2026-12-24 at 13:10
UTC, when the page had asked before a vault item matched it: the login was
refused `password-empty:no-password-step`, and the repair's model answered
`insufficient-evidence`.

- The description leaves out an input to type in that an element around it cuts
  off whole: one whose `overflow` is not `visible` and whose box is under 2
  pixels on that axis (`clipped`, `presenceMiss`), as it leaves out an input
  moved before the page's start. An input that is itself transparent or under 2
  pixels there still counts as a field that cannot be filled. The email's button
  then advances, so such an item types its email and goes on to its passkey on
  the next page ([ADR 0036](0036-passkey-after-the-identifier.md)).
- A box cuts nothing off while it, or the element around it, runs an animation
  or transition, as one that opens; a box a script opens step by step does until
  it has a size. Nor does the root element or `<body>`, whose `overflow` is
  usually the viewport's, an inline box, or a table's row or column, which
  `overflow` does not apply to. Only an element in the input's chain of
  containing blocks counts.
- Buttons and other controls are described as before, since a click presses them
  unseen.
- A stored recipe changes only when its page is generated or repaired again. The
  repair adds the new layout beside the old one, and a login takes the layout
  its item can run ([ADR 0060](0060-recipe-layouts.md)).

## Amendment 2026-12-24: a sign-in button without a form

An agent change, as a general page rule
([ADR 0033](0033-no-site-specific-features.md)), not confirmed by the owner.

Logi ID's sign-in page (`https://id.logi.com/index.html`,
[#2215](https://github.com/risu729/pateat/issues/2215)) has no `<form>`. Its
button is `<div class="button" tabindex="0"><p>ログイン</p></div>`, a script
button ([Architecture](../architecture.md#declarative-recipes-and-ai)) with no
attribute to name it. The text of such a button was a locator only inside a
login form or beside one, so the description held both fields, five other
buttons and not ログイン. On 2026-12-23 at 20:12 UTC the first model named the
password field as the action, which only a field inside a form can be, and the
second answered `insufficient-evidence`: the page got no recipe, and Pateat
filled nothing.

- The description also names a `role="button"` element or pointer tab stop by
  its text when it is outside every form, the fields outside every form are
  themselves a sign-in (one is a password or account field), and the element is
  in their area: their nearest common ancestor and up to four levels above it,
  or the whole page when that reaches the body, as already decides which
  controls count there. A site search box no longer widens that area, and a
  select for a secret's chosen characters
  ([ADR 0091](0091-chosen-characters-of-a-secret.md)) now does. An element in a
  header, navigation or footer is named only within two levels of such a field,
  as in a dialog's own footer. A text of one character, or a number with at most
  five letters after it (`7 PQRS`), names none, since it may be a key of a
  software keyboard Pateat did not recognize
  ([ADR 0067](0067-software-keyboard-entry.md)). The text must still name no
  other button, script link or such element.
- When the page holds more controls than a description may (48), these elements
  are the first left out, those farthest from the sign-in's fields before
  others.
- This holds with a native button on the page too, as it does inside a login
  form. Until now the native button alone was described there.
- Such an element whose text holds the account's username, as a chip with the
  account's name above the password, is left out while another button outside
  every form stays, instead of keeping the page from being sent
  (`username-shown`): it was not described before this change either. As the
  only button outside every form it may be the submit, so the page is not sent;
  before this change it was sent with no button to press.
- A recipe's account switch named by its text is also found when it is such an
  element. Until now only a button or link was looked up, inside a login form
  too, so a switch described there could never be pressed.
- A page whose fields outside every form are neither a password nor an account
  field, as a search box, names none, as before.

## Amendment 2026-12-24: ten times the daily limits

The owner asked at 23:28 UTC to loosen the daily limits on model calls
substantially, since use through MCP will raise the number of calls. No limit
had been reached: the highest day was 2026-11-12 with 425 calls and $3.33. In
the request log, one recipe had at most 7 judgements in a day, and one day at
most 26 card judgements. The amounts are an agent's choice:

| Limit | Before | Now |
| --- | --- | --- |
| Estimated spend per owner and UTC day (`CLAUDE_CALL_LIMITS.dailyMicroUsd`) | $5 | $50 |
| Judge requests per recipe and UTC day (`JUDGEMENTS_PER_RECIPE_DAY`, [ADR 0027](0027-per-account-login-routes.md)) | 20 | 200 |
| Card judgements per owner and UTC day (`CARD_FORM_JUDGEMENTS_PER_DAY`, [ADR 0035](0035-page-kinds-per-site.md)) | 100 | 1,000 |

- Older text in the ADRs that names $5 a day, 20 judgements a recipe a day or
  100 card judgements a day means these limits, at their amounts of now. At a
  typical $0.007 a call, $50 is about 7,000 calls.
- What stays: $100 a month
  ([ADR 0014](0014-claude-generation-provider.md)), which two days at the new
  daily limit use up; five calls at a time; the ten-minute retry window; and one
  repair per recipe, device and UTC day
  ([ADR 0041](0041-repair-stale-recipes.md)), which keeps a page that no answer
  repairs from being paid for on every load.
- The two count limits also apply on a device that runs without the service,
  which keeps its own counts. The spend limits of any device's own key still
  start at $5 a day and $100 a month
  ([ADR 0040](0040-running-without-the-service.md)), since they guard the key of
  any person who installs Pateat, who can change them on the settings page.

## Amendment 2026-12-25: a sign-in page whose only field is marked `new-password`

Lenovo ID's sign-in ([#2334](https://github.com/risu729/pateat/issues/2334))
asks for the email address first. After 「次に進む」 the page changes in place,
under the same URL: a `role="heading"` text 「パスワードを入力」, one password
input marked `autocomplete="new-password"`, and the button 「ログイン」,
disabled until something is typed. An address without an account leads to a
registration page of its own. An input marked `new-password` never counted for
[continuing](#continuing-after-an-advance), so Pateat typed the address, went on
and ended `challenge` with an empty password field.

The owner was asked at 11:59 UTC, on a decision card, whether Pateat may enter
the saved password and sign in on such a page (translated). The answer was
**"Enter it if the page reads as a sign-in page"**, with this consequence: "Each
time, checks the words of the title and buttons, and stops when they are those
of a registration page. A registration page whose words are the same as a
sign-in page's cannot be told apart." The card's reason was that both the
model's judgement and the page's words then prevent a wrong sign-up, every time.
The wish of 2026-10-12, that Pateat never signs up by mistake, stands.

The rest is an agent's choice:

- **When.** The login's last steps typed the item's `username` and pressed the
  `advance` that follows it (`advancesUsername` in `packages/contracts`), no
  step fills a password yet, and the page is the tab's own, never a frame's, on
  the recipe's origin. A first page keeps the rule of 2026-10-12 alone.
- **One field.** The password input is the page's only shown element to type in
  or choose from. A field for personal data or an email address, an editable
  text, a file input, a select, a list or combo box, or a group of radio
  buttons, a styled one shown by its label too, stops it. A site search box, an
  input that only shows a value, as the address typed before, and what the
  site's own header, navigation or footer holds do not: Lenovo's footer asks for
  a newsletter's address and a country on every page. A second password input
  and a code field stop it wherever on the page they are, as does any field of
  the password's own form. Nor does a box to tick count, as the site's reward
  scheme beside Lenovo ID's field; Pateat never ticks it. The service's
  description does not say which fields are the header's or the footer's, so the
  service relies on the extension's mark (`signInPage`) for the others and
  refuses only another password or code field and one of the same form
  (`signInPassword`).
- **The button's whole text signs in and does nothing else**
  (`namesSignInOnly`): ログイン, ログインする, サインイン, "Log in", "Sign in"
  and the like. A list of refused words always leaves gaps, so only known texts
  pass: 「登録してログイン」, "Sign up and log in", "Continue", 「次へ」 and
  every other language are refused. Exactly one such button stands after the
  field in its form or, without a form, in the nearest element around both. Only
  while it is being pressed may it also say that the sign-in goes on, as
  「ログイン中」 or "Signing in…".
- **Nothing says that the page creates an account or sets a password**
  (`readsAsSignInPage`): not the title, nor any text of the page's `<main>` or
  of the dialog the field is in (without either, of the whole page) from its
  start to the end of the form and shortly after it: headings of every level,
  plain text, the names of images, text hidden from assistive technology, and
  the accessible names of the form, its groups and the dialog, each read apart
  from the text so that it cuts no sentence
  (`apps/extension/src/page/area-text.ts`), nor a main heading outside `<main>`,
  one of level 1 in the site's own header included, nor the field's label and
  placeholder, nor what describes the field or the button, hidden or not, nor
  the form's other buttons, but one that only resets a forgotten password. A
  heading's name and its text are judged each on its own, as Lenovo ID's heading
  has an `aria-label` that repeats its text. Some words count in a title or a
  heading alone, as 「登録情報」 and 「…に参加」, and "new" in the text around
  the form counts only with what is new, as an account or a password, since a
  shop's banner calls much else new. A heading or label that names a password
  must also ask for one as a sign-in does, as 「パスワードを入力」 or "Enter
  your password", and one in letters of neither Japanese nor English is refused,
  as is a page that declares another language.
- **Which header and footer are the site's.** One outside the `<main>` or the
  dialog the field is in, and in no other part of the page, as an article. For a
  field in neither, only one that nothing smaller than the whole page (its
  `<body>`) holds together with the field: the header of a card around the form
  may be the one place that says "Create a password for your new account", so it
  is read as the page's own words, and its fields count.
- **What does not count.** The other text of the site's own header, navigation
  and footer, links, and what a box not ticked would do: its label or, when that
  is empty, its row, and a sentence beside it about what joining brings
  (「登録すると…」). Lenovo's header says 「登録またはサインイン」 on every
  page, and its box joins a reward scheme. Only an `aria-label` names that box,
  so the text of its row counts as its label too when it says the same or offers
  to join, and so do the offers beside it ("Rewards Signup", "Join for Free").
  These offers and that sentence are left out only beside a box whose name says
  "reward" or 「リワード」, not beside one of a newsletter, offers or a
  campaign. An offer must also stand in a part of the page without the field and
  the button, and must not speak of an account or a password. What a ticked box
  or a chosen radio button says counts as the page's own words.
- **The model must call it a sign-in page.** The page goes through the ordinary
  continuation request. For such a page alone the request says that the saved
  account's address was entered on the page before, under a prompt version of
  its own; the words of every other request, and so their versions, stay. An
  answer with another page kind is refused as `lone-new-password`. The service
  also checks the texts it knows are the page's own: the title, the
  field's, the button's and the form's other buttons'. Its description does not
  tell a header's heading or button from the page's, so the headings are read on
  the page and by the model.
- **Later logins need the words it was learned with.** No list of refused words
  is complete, so what the page said when it was learned is a second check that
  needs none. Both steps are stored with `signInPage`: the title, the heading
  nearest above the field, the field's own words and the button's text, each cut
  at 120 characters and redacted as labels are, read as the
  `password-form-field` locator reads them
  ([ADR 0037](0037-fields-by-visible-name.md), `page/form-words.ts`). A page
  that says anything else there, or lost one of them, takes no password, even
  when the rules above find nothing wrong. Such a page still reads as a sign-in
  page, so it is sent for repair before the password is typed, at most once a
  day for a recipe as every repair
  ([ADR 0041](0041-repair-stale-recipes.md)): the model judges it again, and the
  login goes on by a new layout with the new words. Nothing is sent once the
  password was typed, or for a page that no longer reads as a sign-in page. The
  words go to the service with the page's description, and not to the model. A
  page whose words hold a username is not learned, since they are stored as
  read.
- **Every later login reads the page again.** The extension applies the same
  rule and compares the words while it waits for the field and for the button,
  right before it types, before each character, right before the press and
  between the events of the press. When either fails, nothing more is typed or
  pressed. The login ends as for an element that did not show, with the reason
  `not-sign-in`, or `other-words` when only the words differ.
- **A password typed there is taken out again** whenever such a step fails, or
  its wait ends, on a page that no longer reads as learned, whatever stopped it:
  a button that is gone or disabled, or a second field. What the person typed
  after Pateat stays theirs: it is neither cleared nor sent. The document tells
  by the edits it saw (`page/fill-edits.ts`), and a press needs the password
  this login typed into that same field, unedited, so a button is never pressed
  over a value from elsewhere. On a page still as learned the password stays for
  the step's next try.
- **No start there.** The recipe schema takes a marked step only right after
  such an `advance`, alone with the password, and no login starts at one
  ([ADR 0049](0049-start-at-a-later-step.md)). Keys of a software keyboard are
  pressed for it only when the page cancels every key typed (since 2026-12-31,
  [ADR 0067](0067-software-keyboard-entry.md#amendment-2026-12-31-any-value-in-any-input-whose-page-cancels-every-key)).

What stays open:

- A registration page with a single password field, no word these rules know
  and, after the step is stored, exactly the words the sign-in page was learned
  with. Only the model tells such a page apart, and not after the step is
  stored, as the owner accepted.
- A character already typed when the words change was seen by the page's
  scripts.
- Some words are not read: those CSS draws, those of an image without a name
  (only a heading, label or button that is such an image stops the login), plain
  text between the site's header and `<main>`, and text outside the form with
  the pointer of a link. A heading in another language written in plain Latin
  letters passes when the page declares no language.
- A site without a `<main>` that holds its header, its footer and the form in
  one element, as an app's root `<div>`, has them read as a card's: a
  newsletter's field there, or a text there that offers an account, keeps the
  page from being continued.
- A title that names both, as 「ログイン・新規会員登録」, keeps such a page from
  being continued: the login ends as before. So does a newsletter's email field
  outside the site's `<footer>` and `<header>`, as in a plain `<div>`.
- A page whose title, heading, label or button changes from visit to visit costs
  a repair each time, and its login ends once the day's repair is spent.

## Amendment 2026-12-30: a registration page gets the saved password

On the member registration of `dena.snar.jp`
([#2551](https://github.com/risu729/pateat/issues/2551)) one `<form>` around the
whole page holds a sign-in in the header, whose inputs are unlabelled and
`type="text"`, and the registration: two password inputs, `tbx_Password` and
`tbx_Password_R`, and the button 「次へ」. A vault item matched the site, so the
page was sent, and the model's answer was refused. Nothing was filled, and the
popup, the badge and the agent of a managed browser only heard `invalid-output`,
which told neither the person nor the agent what to do. Had the model abstained
with `no-login-form`, the agent would have heard nothing.

Decided by the owner on 2026-12-30 (06:10 UTC, decision card "Fill the saved
password on DeNA's member registration page?"): "Fill automatically". The card
said of it: "No manual work, but if a password change page is taken for a
registration, the old password goes into it." The other options were "Don't
fill, only make the reason clear" and "Fill only when asked".

So on a page that Pateat reads as a registration, of a site with a matching
vault item that holds a password, the saved password goes into both password
inputs by itself. No other field is filled, and Pateat presses no button there:
the owner's wish of 2026-10-12 that it never signs up by mistake stays, so the
account is made only when the person, or the agent of a managed browser, presses
the button. Implemented, synthetic tests only; not yet checked on the site.

**The accepted risk.** A password change that the rule below does not recognise
as one gets the old password in both inputs. It is not sent, since nothing is
pressed, but the page's own scripts can read it, as with any fill, and the
person has to clear it.

The rest is an agent's choice, not confirmed by the owner:

- **When in doubt, nothing is filled.** A registration that is missed costs one
  paste; a wrong fill puts a real password on a wrong page.
- **What a registration page shows** (`registrationInputs` in
  `apps/extension/src/page/registration-page.ts`). Its only password inputs are
  two empty, writable ones of one form with no field between them, both seen by
  the person: not transparent, off the page or under a layer over it. A word of
  registering or applying stands in the title, a heading, a later button or the
  path of the page or its form, or the form also asks for something else, as the
  page of #2551 does with the sign-in in its header. The second input repeats
  the first: both are marked `new-password`, or the
  second has the first's `id` or `name` with an addition such as `_R` or
  `Confirm`, or a word such as "confirm", 「確認」 or 「再入力」. A number is no
  such addition, since `password2` may be a second password of a sign-in.
- **What it does not show.** A third password input, as on a page that changes
  the password or has a sign-in beside the registration. Nor an input that names
  the current password, a new one or another secret, such as 「取引パスワード」,
  「出金パスワード」, an encryption, master, vault or archive password. Nor a
  title, heading, legend, path or later button that changes, updates or resets a
  password, names a new one ("Create new password", 「新しいパスワードの設定」;
  "New customer" is none), names such another secret, or speaks of an account
  made by or for someone else ("Add user", 「ユーザー追加」, an invitation or
  activation). Nor a later button that only signs in, such as 「ログイン」, or
  that saves or sets a password. Every later button of the form counts, also one
  that only a script handles; one that shows the password or clears the form
  does not. A page that is missed so keeps the reason it had.
- **A signed-in person's page is none.** Their password would go into another
  account or another secret, as on an administrator's "Add user" page, and
  Pateat knows only the logins it recorded itself. So a page that shows a
  control to log out is no registration, nor is one that holds such a control
  unshown, as in a closed menu, unless it shows a button or link that only signs
  in. The fill is also refused where the header or navigation shows the saved
  username.
- **A page that also signs in outside that form** is not filled but sent as any
  other, so its sign-in can still get a recipe: it shows a form that asks for
  the account alone, or a button that signs in with a passkey or another
  account. A sign-in inside the registration's own form, as on the page
  of #2551, does not count.
- **When the page is watched.** Inputs that show later are looked for only where
  a vault item matches the page, and until a sign-in form is submitted or the
  document was filled. The vault is not searched for ordinary browsing: a page
  that showed no sign-in input and was not sent just before is looked at once,
  or watched for its first sign-in input where it may be sent.
- **The page itself starts the fill, not the model.** The model's refusal
  differs from visit to visit, and a page loaded again within 10 minutes is not
  sent again. A page that is filled is not sent to the model. That saves the
  call, and it keeps the header's sign-in from becoming a recipe whose button
  belongs to the same form as the registration.
- **How it is filled.** By the path of a verification page's fill
  ([ADR 0035](0035-page-kinds-per-site.md)), so with its checks: site access,
  the exact document and path, the settings and vault read again before the
  delivery, the form's destination, another account shown on the page, and each
  vault read naming its page
  ([ADR 0093](0093-recludat-managed-vault.md)). The password is read once for
  both inputs. Just before it is typed, the page must still read as a
  registration with these two inputs, both empty and never edited.
- **Once.** A document is filled once, whatever its path, also after a worker
  restart.
- **Which account.** The one a login there would use: the agent's named one in a
  managed browser, the saved default or the only match elsewhere. With several
  and none chosen nothing is filled. The window that asks for an account does
  not open, as its answer starts a login; a default saved in the popup makes the
  page announce itself again, and it is then filled.
- **What stops it.** A recipe with a step on the page's path, which goes first;
  a frame; a site that is excluded or whose automatic login is paused; a site
  whose pages after a login are not filled (`confirm`); an item without a
  password, one whose password is not allowed there, or one that asks for the
  master password; a locked vault, for which no window opens; a running login or
  one-time request. Also a page of an account that likely exists: one right
  after a submitted sign-in form, or while Pateat's login of the site is
  recorded in this tab or signed in in another.
- **A page that is not filled** is sent as before. Pateat still names it when
  the model's answer about a first page is refused (`invalid-output`) or is
  `no-login-form`, and the page showed a registration when it was described. A
  timeout or another abstention keeps its own reason.
- **What is said.** After a fill the popup says that only the saved password was
  filled in, and that the rest and the button are the person's; after one that
  stopped, to check the password fields. The badge shows its yellow `!` for four
  seconds ([ADR 0038](0038-login-status-badge.md)). The agent gets `not_started`
  with `registration-filled` or `registration-fill-stopped`. For a page that was
  only named, the popup says that the page sent to the AI looks like a
  registration page and that nothing was filled in there; the line is kept for
  the tab and its site until a login of the tab starts. **Log in now** says that
  nothing is filled in here, or that the password already was. The badge is
  yellow too, and the agent gets `registration-page`.
- **The log.** The fill's `login.refused` lines carry `registrationFill` and
  stay on the device whole (`LOCAL_ONLY_FLAGS`), and so does the field
  `registrationPage` of `recipe.generate`.

What stays open:

- The words are read in English and Japanese only, and only in the places above.
  A page that changes a password, invites someone or asks for another secret,
  and says so in another language or only in plain text (a `<div>`, a paragraph,
  an image), is filled if its form also asks for something else, as an email
  address, or if it says a word of registering elsewhere.
- A signed-in person's page that has no control to log out in it, as one whose
  menu is built once it opens, is filled if it otherwise reads as a registration
  and its header and navigation do not show the saved username.
- A link, not a button, that signs in through another account beside the
  registration does not keep the page from being filled, so it gets no recipe.
- An account that the person registers for someone else in words of one's own
  registration, as 「メンバー登録」, is filled if neither a control to log out
  nor the saved username in the header or navigation shows.
- A vault that was locked when the page was told is not asked again there: the
  page is filled only once it is loaded again.
- Inputs that an element with its own scrolling has out of view are taken for a
  panel cut off, and the page is not filled.
- On a device without the service, inputs that show only later are not found
  unless the page showed a sign-in input before.
- When a page that is not filled is loaded again within the 10 minutes in which
  it is not sent again, the agent gets `generation-sent`, as for every other
  answer.
- The saved item may hold a password that the site's rules refuse. A message the
  page shows about it right after the fill makes the fill count as stopped.

**Alternatives.**

- **Only making the reason clear**, and **filling only when asked.** The owner
  chose against both.
- **Not sending a registration page at all.** It would save more calls, but a
  page that is not filled and that the rule takes for a registration by mistake
  would then never get a recipe.
- **Filling after the model's refusal.** The fill would then come on some visits
  only, and would cost a call each time.
- **A path of its own for the fill.** Every check would have to be written and
  kept twice.
