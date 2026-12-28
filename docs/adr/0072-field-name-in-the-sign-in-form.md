# ADR 0072: A field may be named by its `name` within the sign-in form

Status: accepted by the owner on 2026-10-23 at 11:32 UTC. Built ahead of the
decision as the owner asked that day ("go ahead on reasonable assumptions, and
decide afterwards"), then shown the proposal on a card; the owner picked the
recommended option, "go ahead".

Date: 2026-10-23

## Context

A fill step names its field with an allowlisted locator: an `id`, `name`,
`data-testid` or `autocomplete` attribute, or the field's visible name
([ADR 0037](0037-fields-by-visible-name.md)). Each must match one element on the
page (or one shown element, ADR 0037's 2026-10-22 amendment), or the field
cannot be located and its login form makes the page incomplete.

Hacker News's sign-in (`https://news.ycombinator.com/login`, observed 2026-10-23
in Chrome for Testing 156 with the extension's extractor, main `381116f`) shows
two forms, both shown, that repeat the same field names:

```html
<b>Login</b>
<form action="login" method="post"><table>
  <tr><td>username:</td><td><input type="text" name="acct" size="20"></td></tr>
  <tr><td>password:</td>
    <td><input type="password" name="pw" size="20" autocomplete="current-password"></td></tr>
</table><input type="submit" value="login"></form>
<b>Create Account</b>
<form action="login" method="post"><input type="hidden" name="creating" value="t"><table>
  <tr><td>username:</td><td><input type="text" name="acct" size="20"></td></tr>
  <tr><td>password:</td>
    <td><input type="password" name="pw" size="20" autocomplete="new-password"></td></tr>
</table><input type="submit" value="create account"></form>
```

The password field is named by `autocomplete="current-password"` and the submit
by its text, but the account field has no `id`, `autocomplete` token or unique
visible name ("username:" sits in a table cell, not a label), and its
`name="acct"` shows twice, so the page was incomplete (`unlocated-field`).

## Decision

1. **The locator.** A field target may be
   `{ "by": "password-form-name", "value": "acct" }`: among the elements whose
   `name` equals the value and whose form (its form owner, or for another
   element its nearest `<form>`) holds a shown password input whose
   `autocomplete` does not hold `new-password`, the one shown element, counted
   as ADR 0037's 2026-10-22 amendment counts shown copies. A lookup that counts
   hidden copies, as for a signed-in marker's elements that must be missing (ADR
   0029) or a `wait` or `assert` step's missing element, also takes a form whose
   password input is hidden. The value follows the `name` locator's rule.
2. **When the extractor gives it.** Only to a fillable input on a page whose
   fields get visible names, after its `id`, `name`, `data-testid`, `data-test`
   ([ADR 0071](0071-data-test-locators.md)), `autocomplete` token and visible
   name, and before an `id` another load may change. Only when the executor's
   lookup returns exactly that input, the value carries no token-like segment
   and redaction leaves it unchanged.
3. **Where.** Fields, like the visible name: the extractor gives it only to a
   fillable input, so fill steps and a `totp` handler's code field take it, and
   a fill step's field on a marker's path becomes one of the marker's missing
   elements. The observation schema refuses it on a candidate that is not a
   field, and the account-list and entry checks refuse it; the recipe schema
   allows it wherever it allows a visible name.
4. **Deployment.** The service must accept the new locator before an extension
   that sends it: CI deploys the service when the change is merged, before the
   owner installs the new extension build.

## Consequences

- Hacker News's sign-in is described completely: the account field is
  `{ by: "password-form-name", value: "acct" }`, the password
  `{ by: "autocomplete", value: "current-password" }` and the submit
  `{ by: "text", value: "login" }` (live, Chrome for Testing 156, 2026-10-23).
- Two sign-in forms that both repeat the name, or a create-account form whose
  password is not marked `new-password`, stay ambiguous and the page stays
  incomplete.
- The form must show its password input when the step runs: a field on an
  identifier-first page, with no password yet, never gets this locator. A page
  that removes the `new-password` mark, or shows another sign-in form with the
  same names, breaks the recipe, which is then generated again.
- An older extension build fails to read a synced recipe that holds the new
  locator; Pateat keeps no backward compatibility before release.

## Alternatives

- **A form-scoped `name` in general** ("the `acct` in the form holding this
  password"), option C of ADR 0037's 2026-10-22 amendment, which the owner did
  not choose that day: it needs a second locator in each target. This ADR scopes
  only by a fixed rule (the form with a sign-in password), so a target stays one
  value.
- **The visible name from the table cell before the input.** "username:" is not
  tied to the input by markup, and guessing nearby text names the wrong field on
  other pages.
- **Keep it as is.** The page stays incomplete and is never generated.

## Amendment: a button named by its text within the sign-in form (2026-11-17)

Status: an agent's choice, made while fixing
[#1684](https://github.com/risu729/pateat/issues/1684); not yet decided by the
owner.

### Context

United's sign-in (`https://www.united.com/en/us/account/profile`, a single-page
app that shows both steps on that path) asks for the email, then shows a form
with the email as text, `<input id="password" type="password">` and a
`<button type="submit">` reading "Sign in" with no `id` and no `aria-label`. On
2026-11-17 the log of that step read `recipe.generate` `skipped`
`incomplete-observation` `unlocated-button`, and a check of the page reported a
second shown button reading exactly "Sign in": `button#loginButton`
(`type="button"`, `aria-label="Sign in"`) in the site header's navigation,
outside every form. Neither the text nor the accessible-name locator
([ADR 0048](0048-password-method-button.md)) names the submit alone, so the
password step was incomplete and the password was never filled.

### Decision

1. **The locator.** A route step's click may name its button as
   `{ "by": "password-form-text", "value": "Sign in" }`: among the shown native
   buttons (a `<button>`, or an `<input>` of type `submit`, `button` or `image`)
   whose text, as a `text` locator reads it, equals the value and whose form
   owner holds a shown password input not marked `new-password` (the form a
   `password-form-name` locator looks in), the one such button. The value
   follows the `text` locator's rule.
2. **When the extractor gives it.** Only to a login form's native button, as its
   last locator: after its `id`, `name`, test attributes, text, accessible name
   and a locator `within` its shadow hosts
   ([ADR 0070](0070-shadow-roots-as-page-content.md)), and only before an `id`
   another load may change; only when the executor's lookup returns exactly that
   button and redaction leaves the text unchanged. A `type="button"` button with
   text that a located native submit precedes, which the extractor leaves out
   without a locator ([#1491](https://github.com/risu729/pateat/issues/1491)),
   never gets it, so it is still left out rather than offered as the form's
   action.
3. **Where.** A route step's click alone, never with `press: "enter"`: the
   observation schema refuses it on a candidate that is not a button, the recipe
   schema refuses it on every other element (a `password` handler's button
   included, unlike an accessible name, as the handler's word check reads the
   text a page sent and this locator adds nothing there), and the plan's account
   switch, the entry, account-list and logout checks refuse it.
4. **Execution.** As for every locator, the click acts only when exactly one
   element matches, and only when that button's form holds an input this attempt
   filled; otherwise it fails `target-missing` and presses nothing, so another
   sign-in form's button that became the only match is never pressed.
5. **Deployment.** As for the field locator (decision 4 of this ADR): the
   service accepts the locator before an extension that sends it.

### Consequences

- United's password step is described completely, with the submit as
  `{ by: "password-form-text", value: "Sign in" }` (a DOM fixture of that step;
  not yet tried on the live site).
- Two sign-in forms that both show the text, or two such buttons in one form,
  stay ambiguous, and the page stays incomplete.
- A page that renames the button, removes the password input, hides it or
  retypes it (as a show-password toggle switching it to `type="text"`) before
  the click, or marks it `new-password`, breaks the recipe: the click fails
  `target-missing`, and the recipe is then generated again.

### Alternatives

- **Leave the submit out** as an icon button or a form's `type="button"` text
  button is left out: the recipe would have no button to press, and Enter in the
  password field ([ADR 0064](0064-enter-in-a-form-without-a-button.md)) refuses
  a default button that was already shown.
- **Make the page-wide `text` locator prefer a login form's button**: it changes
  what every stored text locator matches, so a recipe made before could press
  another button.
- **`within` for forms**: a form often has no `id` or `name` to name it by, as
  United's.

## Amendment: a button named by its text within a modal that asks for the password (2026-12-09)

Status: an agent's choice, made while fixing
[#1666](https://github.com/risu729/pateat/issues/1666); not yet decided by the
owner.

### Context

On 2026-12-09, signed in on Reddit's account settings in the owner's Chrome
(build `9220065`), choosing to change the phone number opened a modal over the
blurred page that asks for the password again: one empty password field, "Forgot
password?", "Cancel", "Continue" (disabled until the field is typed in) and a
close icon. The log read `recipe.generate` `skipped` `incomplete-observation`
`unlocated-button`. The site's markup could not be read, so the fix was built on
DOM fixtures of such modals. A password field outside every form leaves the
modal's buttons outside every form too, so the decision above, which looks only
in forms, cannot name "Continue" when the page behind the modal shows another
button with that text.

### Decision

1. **The locator.** A `password-form-text` locator also matches a shown native
   button outside every form whose innermost open modal dialog (a shown
   `aria-modal="true"` dialog or a `<dialog>` opened with `showModal()`, slotted
   content of a dialog component counting as the dialog's) is also the innermost
   open modal around a shown password input outside every form that is not
   marked `new-password`. A button behind that modal, in another modal, or in a
   modal nested inside it without such an input never matches.
2. **When the extractor gives it.** As before: only to a login form's native
   button, here one of the fields outside every form, as its last locator, when
   the lookup returns exactly that button.
3. **Execution.** The click acts only when the button's innermost open modal is
   also the innermost one around an input this attempt filled; otherwise it
   fails `target-missing` and presses nothing, so another sign-in modal's button
   never stands in once the filled modal closes.
4. **Deployment.** The service already accepts the locator; nothing changes
   there.

### Consequences

- A password re-check in a modal is described completely even when the page
  behind it shows a button with the modal's text (DOM fixtures; not yet tried on
  the live site).
- A password asked again over a page that is already signed in, as Reddit's
  before a phone number change, is expected to be classified `confirm`
  ([ADR 0035](0035-page-kinds-per-site.md)): such a page is filled at most, and
  its "Continue" is never pressed: this change does not make it pressed. The
  modal's click fence matters for a modal classified as a sign-in, such as a
  re-login after the session expired.
- Two such buttons in one modal stay ambiguous, and the page stays incomplete.
- The executor reads the page's open modals on each such click, one more query
  of the page.

### Alternatives

- **`within` the modal**: a dialog component's host often carries no `id` or
  `name`, and slotted content is not in the host's shadow tree, which `within`
  searches.
- **Leave the page incomplete**: the re-check is never filled.

## Amendment: a sign-in in a layer over the whole page (2026-12-27)

Status: an agent's choice, not yet decided by the owner. Tested with DOM
fixtures; worked on KrisFlyer in the owner's Chrome on 2026-12-27 (11:21 UTC).

### Context

On 2026-12-27 the owner pressed LOG IN on KrisFlyer's home page
(`https://www.singaporeair.com/en_UK/gb/home/`) and the login did not start. The
site's recipe knows `/customer-login` only, and the home page was not sent to
the AI: `recipe.generate` `skipped` `incomplete-observation`
`unlocated-button:required.shared.formless`.

Read in the owner's Chrome, the page has no `<form>`, no `role="dialog"`, no
`aria-modal` and no `<dialog>`. The fields and their
`<button type="submit">LOG IN</button>`, without an `id` or `aria-label`, sit in
`<div class="dwc--LightBox__Bg">`: `position: fixed`, the size of the viewport,
half-transparent black. That layer is inside the site's header, beside
`<button type="button" aria-label="Log in to access your account">LOG IN</button>`,
which it covers. So the two amendments above did not apply, and nothing named
the dialog's button alone.

### Decision

1. A fixed layer over the whole viewport counts as an open modal where the two
   amendments of 2026-12-09 look for one (this ADR's and
   [ADR 0016's](0016-recipe-generation-trigger.md#amendment-2026-12-09-the-page-behind-a-modal-that-asks-for-a-password)):
   the login page's description, the `password-form-text` locator and its click.
   So the description leaves out what lies behind the layer, and the button is
   named by its text within it.
2. Such a layer is the innermost element around a shown password input outside
   every form that has `position: fixed`, a box that reaches every edge of the
   viewport, and inside it whatever a click at the viewport's centre lands on.
   None counts while a modal dialog is open anywhere in the page.
3. A layer declares nothing, unlike a modal, so a control outside it is left out
   only when it cannot be pressed: one whose centre takes a click, as in a
   footer an app draws beside its full-screen part, stays in the description.
4. Nothing else that reads open modals changes, such as the watch of a login's
   page or the search for a question after it.

### Consequences

- KrisFlyer's home page is described completely in a fixture of that markup.
- An app whose whole page is one fixed element is described as before. A button
  of it that a covered button outside shares its text with can now be named. The
  click's check, that the button is in the layer of an input the login filled,
  says little there, as the layer is the whole app.
- The rule is read again before the click. A page that moves or closes the layer
  meanwhile gets no press (`target-missing`).

### Alternatives

- **Take the button nearest to the password field.** It needs no geometry and
  would also cover a dialog beside its backdrop rather than inside it. But the
  buttons behind the dialog would stay in the description, for the AI to choose
  between two with the same text.
- **Name the button by its text alone when every other one has an
  `aria-label`.** It hangs on how the site names its other buttons.

Not covered: a dialog that is not inside its backdrop, and one in a
`position: absolute` layer.
