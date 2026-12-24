# ADR 0071: Elements may be named by their `data-test` attribute

Status: accepted by the owner on 2026-10-23 at 11:32 UTC. Built ahead of the
decision as the owner asked that day ("go ahead on reasonable assumptions, and
decide afterwards"), then shown this proposal on a card; the owner picked the
recommended option, "adopt and merge".

Date: 2026-10-23

Amended 2026-10-24: test attributes come before `id` and `name`
([amendment](#amendment-2026-10-24-test-attributes-first)), accepted by the
owner.

Amended 2026-11-08: a field's `id` and `name` come before its test attributes
([amendment](#amendment-2026-11-08-a-fields-id-and-name-first)), accepted by the
owner.

## Context

A recipe step names its element with an allowlisted locator: an `id`, `name`,
`data-testid` or `autocomplete` attribute, a button's text, a field's visible
name ([ADR 0037](0037-fields-by-visible-name.md)) or, for some buttons, an
accessible name ([ADR 0048](0048-password-method-button.md)). A login form's
control that none of them names alone makes the page incomplete, and an
incomplete page never reaches inference.

Duolingo's sign-in (`https://www.duolingo.com/log-in`, observed 2026-10-23 in
Chrome for Testing 156 with the extension's extractor, main `381116f`) opens
over its landing page, which keeps its own header button with the same text,
under the overlay:

```html
<button class="_2V6ug ..." data-test="have-account"><span>ログイン</span></button>
<form>
  <input data-test="email-input" id="web-ui1" type="text">
  <input data-test="password-input" id="web-ui2" type="password">
  <button data-test="register-button" type="submit"><span>ログイン</span></button>
</form>
```

The submit has no `id`, `name` or `data-testid`, and its text is shown twice, so
the page was incomplete (`unlocated-button`). Every control of the page carries
`data-test`, a test attribute some sites use instead of `data-testid` (others
use `data-qa` or `data-cy`).

## Decision

1. **The locator.** A target may be
   `{ "by": "data-test", "value": "register-button" }`: the element whose
   `data-test` attribute equals the value, with the same value rule as `test-id`
   (`[A-Za-z0-9_.:-]`, 1 to 120 characters). It is counted, and found by the
   executor, like the other attribute locators, including the shown-copies rule
   of ADR 0037's 2026-10-22 amendment.
2. **When the extractor gives it.** After `id`, `name` and `data-testid`, before
   `autocomplete`, a field's visible name, a button's text and an `id` another
   load may change: an element with a stable `id` or `name` keeps it.
3. **Where.** Wherever a `test-id` locator is allowed: route steps, handlers,
   signed-in markers, a sign-in entry and list controls.
4. **Only `data-test`.** `data-qa`, `data-cy` and other test attributes are not
   added until a page needs them.
5. **Deployment.** The service must accept the new locator before an extension
   that sends it: CI deploys the service when the change is merged, before the
   owner installs the new extension build.

## Consequences

- Duolingo's sign-in is described completely: the submit is
  `{ by: "data-test", value: "register-button" }` (live, Chrome for Testing 156,
  2026-10-23). The value says "register" on a sign-in button, and the model sees
  each candidate's locator with the page, so such a value may push it toward
  abstaining as a sign-up form; not checked with a paid generation run.
- Pages that carry `data-test` but also stable `id`s keep their `id` locators.
  An element that today gets an `autocomplete`, visible-name or text locator and
  carries `data-test` is observed with `data-test` instead, so checks that
  compare an observed target with a stored recipe's exactly miss it until the
  recipe is generated again.
- An older extension build fails to read a synced recipe that holds the new
  locator; Pateat keeps no backward compatibility before release.
- A site that renames its test attributes breaks the recipe, as for
  `data-testid`.

## Alternatives

- **Count only the button not covered by the overlay.** A hit test
  (`elementFromPoint`) would tell the covered header button apart, but it sees
  only the viewport and depends on scrolling and animation, and the executor
  would have to agree with the extractor on every visit.
- **A form-scoped text locator** ("the ログイン in the form holding these
  fields") also works, but the owner did not choose a form-scoped `name` on
  2026-10-22 (ADR 0037 amendment, option C), and it changes the recipe format
  more than a new attribute.
- **Keep it as is.** The page stays incomplete and is never generated.

## Amendment 2026-10-24: test attributes first

Status: accepted by the owner on 2026-10-24 (23:07 UTC, decision card "A: put
the test attributes first", recommended, over B, demoting counter IDs alone, and
C, no change).

Real Chrome on 2026-10-24: Duolingo's generated recipe `gen-d0ad348b…` (revision
2, read from the service's copy) names its fields
`{ "by": "id", "value": "web-ui1" }` and `{ "by": "id", "value": "web-ui2" }`.
Duolingo numbers these IDs per render: its remembered-account screen ("Welcome
Back!") shows the password input alone as `id="web-ui3"`, with the same
`data-test="password-input"`, so no login started there
([ADR 0049](0049-start-at-a-later-step.md)'s password-alone start never found
it).

Decision 2 changes: the extractor tries `data-testid`, then `data-test`, then
`id`, then `name`, each only when it names the element alone, before the other
locators, as test tools such as Playwright, Cypress and Testing Library treat a
test attribute as the stable hook. An element without a test attribute keeps its
`id` or `name`.

Consequences:

- Recipes generated before keep their targets and work as before; Duolingo's
  must be removed on the management page and generated again to get `data-test`
  targets.
- A site that changes its test attributes between releases breaks its recipes,
  as one that renames its IDs does.
- Demoting only counter-like IDs (B) was not chosen: it guesses from the page (a
  stem and digits shared by another element), demotes stable numbered IDs such
  as `address1` and `address2`, and misses a counter alone on its page.

## Amendment 2026-11-02: counter-shaped IDs give way

Status: accepted by the owner on 2026-11-02 (07:19 UTC, decision card "only ids
that end in a digit come later", recommended, over `name` before `id` for every
element, and no change). It reverses the "demoting only counter-like IDs (B)"
rejection above, for a shape that needs no other element.

Discord's login form
([issue #1161](https://github.com/risu729/pateat/issues/1161)) has no test
attribute. Measured in Chromium on 2026-11-02, its inputs read
`<input name="email" id="uid_7" autocomplete="username webauthn">` and
`<input name="password" id="uid_9" autocomplete="current-password">` on
`/invite/<code>/login`, and `id="uid_13"` and `id="uid_15"` on `/login`. A
recipe that names them by `id` stops matching whenever the page renders a
different number of components first. The step then waits out its 10 seconds
(`elements-timeout`) until the retry limit, and nothing is filled.

Decision 2 changes: an `id` is counter-shaped when it is lower-case words joined
by `-` or `_`, ends in one to four digits and holds at least one `-` or `_`
(`uid_7`, `web-ui3`, `field-12`, `password-field-1`). Such an `id` gives way to
a unique `name`, then to a fillable input's login `autocomplete` token. It is
still used when neither names the element alone, so a stable numbered ID loses
nothing on a page without another locator. IDs without a separator before the
digits (`address1`) are unchanged.

Consequences:

- The shape is read from the ID alone, so a counter alone on its page is caught
  and no other element is compared.
- A stable ID of that shape is named by its `name` or `autocomplete` token
  instead, which is as stable for a form field.
- Recipes generated before keep their targets. Discord's must be removed on the
  management page and generated again.

## Amendment 2026-11-08: a field's id and name first

Status: accepted by the owner on 2026-11-08 (15:07 UTC, decision card "A:
id/name first for inputs only", recommended, over B, teaching each check that a
code input is no step's field, and C, no change).

JetBrains Account ([issue #1413](https://github.com/risu729/pateat/issues/1413))
swaps its views in place on `/login`, and every input carries
`data-test="input__inner"`:

- the email view: `<input id="email" name="email" autocomplete="username"
  data-test="input__inner">`;
- the password view: the same email input and
  `<input id="password" name="password" type="password" data-test="input__inner">`;
- the two-factor view: only `<input id="code" name="code"
  autocomplete="one-time-code" data-test="input__inner">`.

On the email view the test attribute names the email input alone, so its
generated recipe (revision 5 on 2026-11-08) names the username field
`{ "by": "data-test", "value": "input__inner" }`. On the two-factor view the
same locator names the code input alone, and every check that compares a page
with the recipe took the code input for the email input: the sign-in state read
the sign-in form as still shown, the service declined to judge the page
(`not-judgeable`), the `totp` handler's field equalled a route step's target
(`step-target`), and the extension waited for the email input to go before
typing the code. The person typed every code.

Decision 2 changes for fields only: an `<input>` other than a button, a
`<select>` or a `<textarea>` is named by its `id`, then its `name`, then
`data-testid`, then `data-test`, each only when it names the field alone. A
counter-shaped `id` (amendment of 2026-11-02) gives way to all of them and then
to a login `autocomplete` token, so Duolingo's `id="web-ui1"` still gives way to
`data-test="email-input"`, and Discord's `id="uid_7"` to `name="email"`.
Buttons, links and the other elements a signed-in page's markers name keep the
test attributes first. A host of a shadow tree (ADR 0070) gives a counter-shaped
`id` last too, and a field inside one is looked for in the same order.

Reasons:

- A field's `id` and `name` name that field apart from its neighbours, as a form
  submits it by `name`; a test attribute names the kind of component, which a
  site may give every field alike.
- A button keeps its test attribute first: Duolingo's buttons have no `id`, and
  a signed-in page's controls more often carry the account in their `id` (such
  as `user-menu-taro`), which a marker would then send to the model.
- A per-render `id` that the counter shape does not catch, such as `ember123`
  (no separator) or `react-select-2-input` (a number inside), now names a field
  before its test attribute; it gave way before. Such a recipe stops matching
  after the page renders differently, and is repaired as any other.

Consequences:

- Recipes generated before keep their targets and run as before: the extension
  finds a target by its attribute whatever the order. The service, though,
  compares a saved target with a new page's by equality (the judge's
  `not-judgeable` check, the page sample's, `login-page` and `step-target` when
  a handler is learned, a form beside the sign-in form), and a new page names a
  field by its `id` or `name` now. Those checks no longer recognise the fields
  of a recipe that names a field by a test attribute while it also has a usable
  `id` or `name`, until it is generated again; the extension's own check that a
  sign-in field still shows runs first and finds it by its attribute. JetBrains'
  recipe must be removed on the management page and generated again.
- A signed-in page's field that has a test attribute is now named by its `id` or
  `name`, filtered as before (`redactAttributes`); one without a test attribute
  already was. The order is the same on every page, so a signed-in page names a
  login field as its recipe does.
