# ADR 0037: Fields located by their visible name

Status: accepted by the owner on 2026-10-13 at 04:50 UTC (decision card "When
inputs have only IDs that change every time, should a recipe find the field by
its name shown on the page?", answer "find by the shown name"). Adds a locator
to the list the [architecture](../architecture.md#declarative-recipes-and-ai)
keeps; no earlier ADR lists them. Corrected on 2026-10-14 by the
[wording changes amendment](#amendment-wording-changes) (item 5 of the
decision). Amended on 2026-10-18 by
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-10-18-slot-names-from-the-page)
(owner, 08:58:31 UTC): recipes also store page text as custom-field slot names
([slot names](#amendment-2026-10-18-slot-names)).
Amended on 2026-10-19 by [ADR 0048](0048-password-method-button.md)'s amendment
(owner, 01:26 UTC, option A1): a control may be named by its accessible name
([amendment](#amendment-controls-named-by-their-accessible-names)).
Amended on 2026-10-22 by the owner (11:36 UTC, #850): a split code input's name
may number its place
([amendment](#amendment-2026-10-22-places-of-a-split-code)); since 2026-12-24
also one of 4 or 5 inputs
([ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-24-a-sent-code-of-four-or-five-inputs-some-without-a-name)).
Amended on 2026-12-25 by an agent, not confirmed by the owner
([#2349](https://github.com/risu729/pateat/issues/2349)): a `name` or test
attribute that holds a hash gives way to the visible name, and a sign-in form's
password and account inputs that nothing names are located by their place in it,
while the form reads as it did when learned
([amendment](#amendment-2026-12-25-names-that-hold-a-hash-and-fields-by-their-form)).
Amended on 2027-01-01 by an agent, not confirmed by the owner
([#2364](https://github.com/risu729/pateat/issues/2364)): a `<label>` before a
field that the page ties to nothing may name it
([amendment](#amendment-2027-01-01-a-label-tied-to-no-field)).

Date: 2026-10-13

## Context

A step names its element with an allowlisted locator: an `id`, `name`,
`data-testid`, an input's `autocomplete` token, or a button's text. A field that
none of them names alone, and that only an `id` holding a random-looking run
names, is located by that `id`, which the extractor demotes but still uses.

外資就活ドットコム is built with Mantine. Its login fields carry only the
per-load IDs Mantine's `useId` makes (`mantine-v0zmrhrmb`), with no `name`,
`autocomplete` or `<label>`, and the placeholders 「メールアドレス」 and
「パスワード」 (AI generation log, 2026-10-13 04:37 UTC). The saved recipe names
the fields by those IDs, which the next visit no longer has, so the recipe fails
on every visit and the AI generates it again each time.

## Decision

A fill target may name a field by its visible name, as
`{ "by": "label", "value": "メールアドレス" }`.

1. **The name.** For a shown `<input>` of a type Pateat fills (`text`, `email`,
   `tel`, `number`, `password`): the rendered text of the elements its
   `aria-labelledby` names, else of its `<label>` elements, else its
   `aria-label`, else its `placeholder`; the first that is not empty, with
   whitespace collapsed and format characters removed. A first name longer than
   120 characters gives no name; a later source is not tried in its place. The
   extractor and the executor compute it with one function (`fieldName` in
   `apps/extension/src/page/text.ts`).
2. **When the extractor uses it.** Only for such a field, never for a button,
   link or checkbox, and only after the `id`, `name`, `data-testid` and
   `autocomplete` locators: a field that one of them names alone keeps using it.
   The name comes before an `id` another load may change (a random-looking run
   or a library's `useId` prefix), and only when exactly one shown fillable
   input on the page has that name, counted as the executor sees the page. A
   name that redaction would change, such as a placeholder holding an example
   address (`taro@example.com`), or that holds a number, which may change as the
   person types (a counter such as `0/20`) and which a signed-in page's text
   never shows, is never used.
3. **Where.** Fill steps and a `totp` handler's code field accept it; the
   observation allows it on fill-role candidates only. A sign-in entry and a
   list control never take it. On the signed-in page only a field that may be a
   sign-in field gets it, as a recipe's fill names it; signed-in markers stay as
   before. ADR 0027 called the `totp` code field's locator an attribute one; it
   may now be a visible name too.
4. **The executor** matches the shown fillable inputs whose name equals the
   value. A hidden input never matches, and, as for every locator, anything but
   exactly one match is a structural mismatch.
5. **Wording changes.** When the site changes the field's wording or language,
   the recipe no longer finds the field, and the recipe is generated again as it
   is today.

The AI never picks a locator: it names candidates, and the recipe takes the
locator the observation offered for each, so the generation prompt does not
change.

## Consequences

- A login form that only per-load IDs and stable names identify keeps its recipe
  across visits, so the second visit to 外資就活ドットコム should run the saved
  recipe without a model call. Checked with synthetic pages only; the real site
  is to be checked in the owner's Chrome.
- The name is page text stored in the recipe, like a button's text locator.
  Redaction keeps email addresses and long numbers out of it, and the account's
  own username keeps the page from being sent (`username-shown`) as for any
  field locator, but a person's display name in a label, as "Password for Taro
  Yamada" on a page that asks again, would be stored when it differs from the
  username.
- A stable `id` that looks random-looking or carries a library prefix now loses
  to the visible name, so such a field's recipe depends on the page's wording.
- A recipe's signed-in marker lists the fields of its own sign-in path as
  `absent`, so a login page that keeps a hidden "Sign out" element never counts
  as signed in. A field named by its visible name never matches hidden, so such
  a page that also keeps the sign-in field hidden is not caught by that field.
- A recipe that relies on a placeholder breaks when the site rewords it, and a
  page that shows a second field with the same name (a hidden copy shown later,
  or a second form) makes the step ambiguous until the recipe is generated
  again.
- The service and the extension share the contract. The service must accept the
  new locator before an extension that sends it: CI deploys the service when the
  change is merged, before the owner installs the new extension build.

## Alternatives

- **Keep it as is.** Such a site's recipe is generated again on every visit,
  about $0.007 a visit, and logs in only after the model answers.
- **Locate by input type.** `type="password"` or `type="email"` alone names one
  field on many login pages, but not a text field, which most identifiers use,
  nor a form with two inputs of one type, and a newsletter field beside the form
  takes it over.

## Amendment: wording changes

Added on 2026-10-14 at the owner's request (08:44 UTC); a correction of a fact,
not a new decision. Item 5 of the decision says that when the site changes a
field's wording the recipe is generated again as it is today. It is not: the
step no longer finds its field, the login ends as a structural mismatch, and the
saved recipe stays until it is revoked. Only a revoked recipe is generated again
([architecture](../architecture.md#declarative-recipes-and-ai)); repairing a
recipe whose elements no longer match is planned early in
[phase 3](../plan.md#phase-3-public-release).

## Amendment 2026-10-18: slot names

Since ADR 0027's amendment of 2026-10-18, a recipe also stores page text as the
name of each custom-field slot, taken under this ADR's rule against numbers and
with redacted text skipped. That text is wider than a visible name: the
extractor's label also takes the text before a field and its `title`, and the
placeholder, description, `id`, `name` and test ID follow. A person's display
name that a label shows, as in this ADR's consequences, can therefore become a
slot name as well. All of it is text the service and Anthropic already receive
with the observation and the request log keeps.

## Amendment: controls named by their accessible names

Accepted by the owner on 2026-10-19 at 01:26 UTC, on the decision card that
chose option A1 of `designs/select-by-accessible-name-proposal-ja.md`; the rules
are in
[ADR 0048's amendment](0048-password-method-button.md#amendment-controls-told-apart-by-their-accessible-names).
Option A2 was not chosen.

Item 2 says a field's visible name is never used for a button, link or checkbox.
That stays: the `label` locator still names only fillable inputs. A separate
locator, `{ "by": "accessible-name", "value": "Select Password." }`, names a
control by the rendered text of the elements its `aria-labelledby` names, else
its `aria-label`, never its `<label>` or `placeholder`. The two are counted
apart, so a control whose name equals a field's never makes the field's step
ambiguous. It names only a `password` handler's button, which may be a link to a
fragment of its own page, and is given on the conditions of item 2 (one on the
page, no number, unchanged by redaction). The service must accept it before an
extension that sends it, as for the `label` locator.

## Amendment 2026-10-22: shown copies only

Accepted by the owner on 2026-10-22 at 04:23 UTC, on the decision card that
chose option A of `designs/hidden-duplicate-name-fields-proposal-ja.md` (#832).
Options B (numbers allowed in a length hint), C (a `name` scoped to its form)
and D were not chosen.

This ADR counted visible names among shown inputs only, while `id`, `name`,
`data-testid` and `autocomplete` counted every element, hidden or not. They now
count the same way: when several elements carry the value, only those the
content script's visibility check shows count (`findTargets`), and the extractor
gives such a value when the field is the one shown element with it. One element
counts shown or hidden, so a step whose element is not shown yet is still waited
for. The official Bitwarden extension also leaves hidden fields out
(`loadPasswordFields(…, canBeHidden = false)` in `autofill.service.ts`).

Signed-in markers and the elements they need missing (ADR 0029) keep counting
every copy, in the extractor and when observed, as decided on the card, and so
does a `wait` or `assert` step's element that must be missing. A field that may
be a sign-in field on the signed-in page is located as on a login page, since
its steps find it that way. An absent element whose hidden copy stays on the
signed-in page therefore still keeps that marker from proving a sign-in.

A copy that a site shows later makes the step ambiguous (`structural-mismatch`),
as a second shown visible name already did. A step's element the page keeps in
two or more copies, all hidden, now counts as missing rather than ambiguous, so
a login form left hidden twice on a page may let that page reach the judge; a
single hidden element is still found, as before.

## Amendment 2026-10-22: places of a split code

Accepted by the owner on 2026-10-22 at 11:36 UTC, on the decision card that
chose option A of `designs/grok-issues-833-834-850-proposal-ja.md` (#850).
Option B (a new locator for a form's first code input, which changes the recipe
format) and C were not chosen.

Slack's two-factor page shows six one-digit inputs with no `id` or `name`,
sharing `autocomplete="one-time-code"`, each named by its place
(`digit 1 of 6`). Item 2 refused those names, so the page was incomplete
(`unlocated-field`) and never judged. An input's name may now hold numbers when
the input is one of a code split into one input per digit (6 to 8 shown inputs
of its form, or of no form, that take one character and that the TOTP fill rule
accepts: `splitCodeInputs` in `apps/extension/src/page/code-submission.ts`, with
shown read as the extractor reads it) and every number in the name is the
input's place among them or their count. A place does not change as the person
types; a name such as `Sent to ••12` or `••• 4 2 7, digit 1` is still refused.
Uniqueness and redaction stay as item 2 says.

This is an exception to item 2's other reason too: the numbers reach the service
and the model as locator values of the signed-in page, which otherwise shows no
number (ADR 0018). A field's label and description there still show `[number]`.
The executor needs no change: a `totp` handler names only the first input, fills
the rest from its form (ADR 0027), and finds the first input by its name again
while it watches for the page submitting the code.

## Amendment 2026-12-25: names that hold a hash, and fields by their form

An agent's change, not confirmed by the owner;
[#2349](https://github.com/risu729/pateat/issues/2349).

**Problem.** Bic Camera's sign-in page (`/bc/member/SfrLogin.jsp`, read signed
out in Chrome on 2026-12-25) gives its two fields a new `name` on every load, 40
or 64 random hexadecimal digits, and nothing else: no `id`, `placeholder`,
`aria-label`, `<label>` or useful `autocomplete`. 「メールアドレス」 and
「パスワード」 are paragraphs before them. Item 2 puts `name` first, and only an
`id` was ever taken as changing with a load. So each recipe held two names that
no later load has: every visit missed the first step, spent the day's repair,
and stored a layout good for that one visit, which in time took the place of the
recipe's other layouts.

**Decision.**

1. **A hash gives way.** An `id`, `name`, `data-testid` or `data-test` value
   that holds a UUID, or a run of 32 or more hexadecimal digits with both digits
   and letters, comes after every other locator, as an `id` with a
   random-looking run does. It names no shadow host, software keyboard or
   signed-in marker. Other names stay first: `password-field-1`, `oauth2login`,
   a run of digits alone, or ASP.NET's `ctl00$Main$txtUserId`. It is still the
   last resort, whatever its length, as a form builder may key a field by such a
   value for good; if it does change, the recipe works for that visit and costs
   a repair on a later one, as before.

2. **Fields by the form they were learned in.** Before such a hash and after
   every other locator, an `id` with a shorter random-looking run included,
   which may as well be stable:

   ```json
   [
     {
       "by": "password-form-field",
       "value": "account",
       "button": "ログインする",
       "text": "メールアドレス"
     },
     {
       "by": "password-form-field",
       "value": "password",
       "button": "ログインする",
       "text": "次回から入力を省略する パスワード パスワードを忘れた方"
     }
   ]
   ```

   `password` is the one shown `<input type="password">` of the whole page, and
   `account` the one shown input to type in beside it in its `<form>`, of type
   text, email or tel. The locator finds it only while the live form says
   exactly what it said when learned:
   - `button`: the text, accessible name, `title` and description of every shown
     button of the form, in order: its native ones but `reset`, tied to it by a
     `form` attribute too, and the script buttons inside it (`role="button"`,
     `<a href="javascript:">`). So no rule has to choose the one that acts, and
     a "Show" or "Continue with …" button that another form has too never stands
     for "Create account" beside it.
   - `text`: the nearest heading before the field, in its own dialog; the form's
     text from the field to type in before it, or the form's start, to it, and
     from there to the form's last button, or to its end when one of its buttons
     is outside it, or, when another field to type in follows, to the next
     control; and its labels, `aria-label`, placeholder,
     title and description. Left out when there is none, and then only a field
     without any matches.
   - `alone`: `true` for a `password` that is the form's only shown field to
     type in, as on a page after the account's. It is not found once another
     field shows beside it, nor is one learned beside another field found alone.

   In both texts images count by their `alt`, and an inline `<svg>` or a
   `role="img"` element by its name (`aria-label`, `<title>`,
   `aria-labelledby`); transparent text and text hidden from assistive
   technology count too. Only an exact repeat of a part, or a label that stands
   in the text around its field, is left out. A part that another merely holds
   stays, or 「ログイン」 under the heading 「ログイン・新規登録」 could become
   「新規登録」 unseen.

   **Unread means none.** There is no locator, neither when learned nor when
   filled, when a button has neither text nor a name, as an icon alone, when an
   image in a button or beside the field has no `alt` (an image button with only
   a `title` included) or has `role="img"` and no name, when a button holds
   another control, when either text is longer than 120 characters, or when the
   form has no button. Nor is there one when the button that acts is not among
   the form's: the extractor gives none to a form whose buttons are at most
   icons of `type="button"`. The value that holds a hash is then the last
   resort, as before. A plan made from the locator that still presses a button
   outside the form, or Enter
   ([ADR 0064](0064-enter-in-a-form-without-a-button.md)), is refused: that
   generation fails, and nothing falls back to the hash.

   One function builds the locator when a page is learned and when it is filled
   (`passwordFormFieldTarget`), so both read alike. The texts are redacted as
   every described text and never read a field's value. Nor do they read a text
   that may echo one, by the rules of a described field's description: with a
   live region that is not empty (`role="alert"` or `status`, `aria-live`,
   `<output>`), the description of a field marked `aria-invalid="true"` or an
   element an `aria-errormessage` names among them, there is no locator. A name
   that the page displays, as in a heading "Hi Taro", may be sent and stored
   with them, as a label's text is. A username of the vault's items that match
   the page is looked for as in any locator: where a text shows one, the value
   that holds a hash names the field instead, and without one the page is not
   sent, as before.

   **Compared before the first value goes in.** The texts of all the step's
   fields are compared when they are looked up, and once more in the task that
   types the first character. What the page then does in answer (a hint, a
   "Show" button, a cleared placeholder, 「次へ」 becoming 「ログイン」) stops
   nothing. Until the fill ends, each field must stay the same element, in the
   same form, at the same place, with the marks and shape of item 3, on the same
   path. The click that follows finds its button by its own locator.

3. **Structural refusals.** Neither input is found when marked `new-password` or
   `one-time-code`, shaped as a code's or PIN's (one of a split code's boxes,
   short and numeric; for the password any `inputmode="numeric"` or a
   `maxlength` of 6 or less), transparent, clipped or off the page, nor on a
   page with a software keyboard.

4. **Where.** Only a route's own steps take it: a fill, and a wait for or check
   of the field. So do a marker's `absent` elements. The contract refuses it for
   any click, Enter included, a handler, the `passkey` route, the `sent` route's
   button, a marker, the rejection, an account switch and an SSO entry or
   marker.

   **Never a password-alone start.** A password step filled by this locator
   alone starts no route and no later or partial start (ADR 0018). The extractor
   gives it on a page a login starts at only beside a field that may be the
   account's, so generation is never refused for it afterwards. A login that
   already typed the account goes on to it.

5. **Is the form still there?** A failed sign-in shows a message beside the
   field or renames its button. So a check that the form is gone reads no text:
   the sign-in state, the alert or mark of a failed sign-in in the form shown
   again, the judge's gate ([ADR 0029](0029-local-sign-in-state.md)), a marker's
   `absent` elements and the account's field that a start with the password
   alone needs gone (ADR 0049) count every such field of a form, hidden ones
   where they count any hidden input, but passwords marked `new-password` or
   `one-time-code`. An input that was a password's when this document was read
   still counts once a "Show" control turned it into a text one.

   A judged page's description, which nothing is typed by, gives the recipe's
   own locator to the field at its place in such a form, whatever the form says,
   when nothing lasting names that field, so the service sees the sign-in form
   after a failure too. Any other field, as a card's security code, a PIN or a
   secret answer, keeps its `id`, by which a `detail` handler can fill it; one
   whose only name holds a hash never had a locator there.

This revisits the alternative "Locate by input type" above, as the last choice
only: a second input makes it ambiguous rather than taking the field over.

**Why no word lists.** A first version matched any form of that shape unless a
list of words told a new password, a code, a sign-up or another task. Reviews
showed that such a list is never complete: 「登録してログイン」, 「退会する」,
「注文を確定する」, a label in bare text or another language were all filled and
submitted, while sign-in pages with "New customer? Register" or 「お名前ID」
were refused. What the page said when it was learned needs no list and no
language. A form that says something else does not match, and its repair adds a
layout for it through the model and the refusals of any page.

**Consequences.**

- Bic Camera's markup is described completely, and a recipe learned on one load
  fills and submits the next, in a browser test of that markup. The site itself
  has not been tried with this build.
- **Limits:** another page of the same path with the same buttons, heading and
  field text, or as little of it, still matches: an unlabelled password under
  「次へ」 may be a new one there. Text that CSS (`content`, a background image)
  or an SVG's shapes draw is not seen, nor the option a `<select>` shows or the
  radio button that is chosen. Nor is a button that only a listener makes one,
  without a role, `tabindex` or `onclick`, told as a button; its text counts as
  the field's where it stands in that range. A password input that a
  script swaps for another element, or that was shown as text before Pateat read
  the document, is not known as the form's.
- A site that rewords its button, label or heading, or shows another language,
  costs one repair, whose layout stands beside the first. So does one whose form
  shows an error when it is filled again. A heading or text that changes with
  every load costs one at each visit, as the changing name did.
- Layouts already stored with changing names are not rewritten. Such a page's
  next visit misses, and its repair stores a layout that later loads match; the
  old ones go as the least recently used ([ADR 0060](0060-recipe-layouts.md)). A
  page whose repair for the day is spent waits until the next UTC day.
- An account field outside a `<form>`, and a form with an icon button that has
  no name, whose text beside a field is long or that sits in a live region with
  text, keep the changing value, as before. An error message without any of
  those marks is read as any text beside the field.
- An older extension build fails to read a synced recipe that holds the new
  locator, as with [ADR 0072](0072-field-name-in-the-sign-in-form.md); Pateat
  keeps no backward compatibility before release. The service must know the
  locator before an extension that sends it, so it is released first.

**Alternatives.**

- **Never store a value of 64 digits or more.** It would save the repairs of a
  field that nothing else names, but the names seen have 40 digits too, and a
  40-digit one may as well be a lasting key.
- **The text before a field as its visible name.** It would name Bic Camera's
  account field, but not its password, and such text belongs to a field only by
  where it stands.
- **Demote base64-like names too.** Their shape is too close to that of stable
  names such as `ctl00$ContentPlaceHolder1$txtUserId`, and no page with them was
  seen.
- **Compare only the submit buttons, or only a label.** A review found a
  `type="button"` or script's "Create account" beside a "Show" submit, and
  labels above more wrappers, behind a checkbox or after a button, that such
  rules never saw; the locator then found another form.
- **Compare the texts after every typed character.** Ordinary pages answer
  typing with hints and new buttons, so ordinary fills stopped halfway.

## Amendment 2027-01-01: a label tied to no field

An agent's change, not confirmed by the owner;
[#2364](https://github.com/risu729/pateat/issues/2364).

**Problem.** Saison Asset Management's sign-in page
(`https://id.saison-am.co.jp/signIn`, read signed out in Chrome on 2027-01-01)
has no `<form>`, and its branch and account number inputs carry no `id`, `name`,
`autocomplete` or `aria-label`:

```html
<div>
  <div><label><span>部店</span></label></div>
  <div><div><div>
    <input inputmode="numeric" placeholder="数字3桁でご入力ください" type="text">
  </div></div></div>
</div>
```

The `<label>` has no `for` and does not hold the input, so the browser ties it
to nothing, and the placeholder holds a number, which item 2 refuses. The page
was incomplete (`unlocated-field`) and no login started.

**Decision.** A `label` locator marked `untied`, as
`{ "by": "label", "value": "部店", "untied": true }`, names such a field by the
text of the `<label>` right before it, when that label has no `for` and holds no
control (`apps/extension/src/page/untied-label.ts`):

1. **Last of all.** Only for an input with no `id`, `name`, `data-testid` or
   `data-test`, whose name of item 1, if any, holds a number, an example address
   or a masked value, and only after every other locator. Not for an input of a
   code split into one input per digit. Items 2 to 4 apply to the name as to any
   other: one shown field has it, it holds no number, and redaction leaves it
   unchanged.
2. **Right before it.** The label must be the nearest text before the field, or
   before one of its first three wrappers, and nothing else may stand in that
   text. The search ends at another control, at a wrapper that holds another
   field, and at the form. Nothing before the label in its parent may hold a
   control, as the label may belong to the field before it.
3. **Told apart.** A locator without `untied` never finds a field by such a
   label, and one with it finds no other. So a saved locator finds what it found
   before, also while its own field is not shown yet and another form has a
   label with the same words.

**Consequences.** The page above is described completely, its fields as 「部店」
and 「口座番号」, in a browser test of that markup, and on 2027-01-01 both were
typed on the page itself in the owner's Chrome. Its show-password button,
which has neither a name nor a `type`, was a second reason the page stayed
incomplete; the [architecture](../architecture.md#declarative-recipes-and-ai)
says when such a button is left out. Of labels and fields that alternate in one
parent, only the first field gets a name, so such a page stays incomplete. The
service must know `untied` before an extension that sends it, so it is released
first, and an older extension fails to read a recipe that holds it, as with the
amendment above.

**Alternatives.**

- **Allow numbers in a placeholder**, which does not change as the person types.
  The owner did not choose numbers in a length hint on 2026-10-22 (option B,
  above), and two fields that both take "3 digits" would share the name.
- **Make the label one more source of the name in item 1.** A review found that
  it renames boxes of a split code, which then lost their `code-boxes` locator,
  and that a second form's label makes a saved name ambiguous.
- **Any text before the field.** Refused in the amendment above: it belongs to
  the field only by where it stands, while a `<label>` says that it names one.
- **A label whose `for` names nothing.** A page may add that element later, and
  no page needed it.
