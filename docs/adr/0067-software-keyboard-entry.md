# ADR 0067: A field on a page's software keyboard is typed one key press per character

Status: accepted by the owner on 2026-10-23 at 12:28 UTC, choosing option A:
press the page's own on-screen keys (setting the field's value, B, and leaving
these pages to the person, C, were the other options). Built ahead of the
decision on the owner's 2026-10-23 rule to set the phases aside, proceed on the
most likely answer and decide afterwards ("with the same exception as the
current PRs: ignore the phases for now, go ahead on reasonable assumptions, and
decide afterwards"); the plan's phase 4 item on entering a value on a page's
software keyboard is the owner's (2026-10-17 03:35 UTC). On 2026-10-23 at 13:01
UTC the owner also chose, on two cards: a keypad that leaves the visible field
unchanged gets no press past the first (the check after each press stays), and
option B for keypads without a unique `id` or `data-testid`: they may be named
by a class or by their position when that names them alone at run time,
letters-only keyboards count, and date pickers, pagination and `A`-`Z` index
bars are kept out by general structural guards. The other choices below are an
agent's defaults. Amends [ADR 0010](0010-inference-field-hints.md) (a read-only
field beside a keypad is described),
[ADR 0016](0016-recipe-generation-trigger.md) (such a password field is a
sign-in input) and [ADR 0029](0029-local-sign-in-state.md) (such a field counts
in the signs of a failure and S2),
[ADR 0021](0021-account-choice-outside-settings.md) (a fill-only login ends
before a keypad fill) and [ADR 0027](0027-per-account-login-routes.md) (a keypad
that submits by itself is taken as a code that does). Revised on 2026-10-23
after an independent review (keypad requirements, value checks before the first
press, a page change after a press, the signs of a failure), after the decision
(a stop after a key press tells the person to reload), and after a second
independent review (no keypad in a fill-only login, no key text in a field's
label, keys read from the keypad alone, a redrawn keypad, the page's own
submission, the wait after a press, password and code fields only). No
installed-Chrome or real-site check has been run.

Amended on 2026-11-17 by an agent's choice, not confirmed by the owner
([below](#amendment-2026-11-17-a-read-only-field-that-shows-a-value)): a
read-only field that holds a value, not marked for a secret and without a keypad
beside it, is left out of a login page's and a signed-in page's description
instead of counting as unfillable, and a member number shown that way is
compared with a digits-only username before a fill that writes a secret (amends
[ADR 0049](0049-start-at-a-later-step.md)).

Amended on 2026-12-25 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)
(owner, 03:57 UTC, implemented): a wrong PIN marks the login `failureShown`
instead of ending it `credential-rejected`; other tabs still never type it
again.

Amended on 2026-12-31 by the owner (12:37 UTC,
[below](#amendment-2026-12-31-any-value-in-any-input-whose-page-cancels-every-key)):
the keys the 2026-12-24 amendment lets a login press for a password take any
value, in any kind of input and in every fill. The same day, the read-only
inputs this record began with lost their limits too
([below](#read-only-inputs)): the kind of field, the keypad's place on the page
and the fills that leave them to the person.

Date: 2026-10-23

## Context

Some bank and card pages keep a password or PIN input `readonly` and take its
characters only from keys the page draws, often in an order that changes on
every load or press. Pateat's fill writes only into inputs that are not
read-only, the observation marks a read-only field as `unfillable-field`, and
the official Bitwarden extension skips such fields too
([differences](../bitwarden-differences.md#software-keyboards)), so these logins
are left to the person (the [phase 1](../plan.md#phase-1-usable) row for
エポスNet).

Public login pages loaded in a cloud browser on 2026-10-23 without credentials
showed two shapes, both optional keyboards beside an ordinary input: SMBC
Direct's `<div id="softwareKeyBoard">` of `<input type="button" value="Ｆ">`
keys with full-width characters, whose letters start at another place and whose
digits change order on each load, and MUFG's list of `<a href="#">A</a>` links
in a fixed order. Keys elsewhere show their character by `aria-label`, by an
image's `alt`, or only as an image.

## Decision

- **The observation names the keypad, never its keys.** A field's keypad is the
  nearest element holding the smallest groups of controls whose label is one
  character in the nearest box around the field, below the body, that holds
  enough of them for a keypad (a button, a submit, button or image input, a
  script button, a link to a fragment of its own page, or an element with an
  `onclick` attribute; the label is its visible text, else its `aria-label`,
  else its one image's `alt`, with full-width forms folded), when there are at
  least 10, they include a key for each of the ten digits or at least 26 letters
  of any script (a letters-only keyboard, owner, 13:01 UTC), and that element is
  not the body. A group is the nearest element above a control whose controls
  are enough, when it holds no smaller such group. A one-character control in no
  group, such as a "?" help button in the form or a text-size switch's 小, 中
  and 大 in the header, is not a key. Several groups around a field make one
  keypad when the element holding them holds no input, as digits and letters
  drawn apart; otherwise the field takes the nearest group after it, or before
  it, with no input between, so two fields in one form each take their own
  keypad. Guards read the page's structure, never a site
  ([ADR 0033](0033-no-site-specific-features.md)):
  - A control inside navigation (`nav`, `role="navigation"`), a grid, a tab bar
    or a menu bar, one marked `aria-current`, a `rel` next or previous link, and
    a link that jumps to an element of its own page by `id` or `name` (an
    `A`-`Z` index bar's `#A`) is not a key; a keypad's links go nowhere
    (`href="#"`).
  - An element is no keypad when it, with its box (its parent below the body),
    sits in or holds navigation or a grid, holds the current item of a list, a
    next or previous link, a `<time datetime>` or such a non-key control, or
    holds a control or table cell whose own label is a whole number from 10 on:
    a date picker's days 10 to 31, a page 12. Only a leaf counts, a control with
    no control inside or a cell with no element inside, so a `role="group"` row
    of keys 1, 2 and 3 never reads as 123. A keypad's `00` key is no such
    number. It is located by the `id`, `data-testid` or class of it or its
    nearest ancestor below the body that names one element alone, skipping IDs
    and classes that look generated, else by its position from each field: up to
    the nearest box holding both, then down by child indexes (owner, 13:01 UTC).
    A visible, enabled, empty read-only password input, or one marked
    `current-password` or `one-time-code`, that shares the keypad's form or a
    container below the body with it is described as a fill candidate with
    `keypad` set to its own keypad's locator. A read-only field that holds a
    value, as a date or an email address shown again, and a read-only text
    input, as a search box beside an `A`-`Z` filter bar of buttons, stay
    unfillable, and so does any field without a keypad, as before. Since the
    [2026-11-17 amendment](#amendment-2026-11-17-a-read-only-field-that-shows-a-value),
    a shown, enabled read-only field of a text-like type other than a password
    that holds a value is left out of the description instead, unless it is
    marked for a secret or has a keypad beside it. The keys of every keypad on
    the page, also an optional keyboard beside a writable field and the
    document's own key groups, are left out of the candidates, and their text is
    never part of a field's label or description: a label by layout stops at a
    key, and a `<label>` or the element `aria-labelledby` or `aria-describedby`
    names is read without the keys and keeps the rest of its text. So the key
    labels and their order never reach the service.
- **The recipe carries only the keypad's locator.** A fill field may name
  `keypad` (`id`, `test-id`, `class` or `position`), only in a preparing fill.
  Any locator names the keypad only while the one element it finds holds the
  field's keypad, read again at run time, else the step ends as
  `keypad-missing`; the keys are read from that keypad alone, never from the
  rest of the element, as a wrapper with the only unique `id` that also holds
  pagination. Generation copies it from the observation in `validatePagePlan`;
  the model never gives it, and the prompts are unchanged. An empty read-only
  password input beside a keypad counts as a sign-in input (ADR 0016).
- **The executor presses one key per character, and never guesses.** A value
  longer than the field's `maxlength` is refused before anything is filled, as
  for any field (ADR 0010). A keypad that already shows its keys must show
  exactly one key a person can press now (shown, enabled, not inert) whose label
  equals each character, case kept, before any field of the step is typed;
  otherwise the step ends as `value-mismatch` with nothing done. Only key labels
  are folded: a value's own full-width character, as `Ａ` in a stored password,
  has no key. Otherwise the executor focuses the field and, when the keypad does
  not show enough keys a person can press for a keypad, presses the field, waits
  up to 2 seconds for the keys, and checks the same before the first key press
  (`keypad-key-missing` in the log). A field that already holds characters is
  refused. The keypad and each key are looked up again just before its press,
  since a keypad may shuffle or redraw itself after each one, and a key is
  pressed with a person's mouse events (`pressElement`); the press stops before
  its click when the key no longer shows its character, as a keypad that
  relabels its keys on `mousedown`. After each press the field must come to hold
  exactly one more character, masked or not, within 1 second, read after the
  page's pause and then at each frame it renders (at each change of a hidden
  page; every 25 ms until 2026-11-03, ADR 0082); more characters, or none in
  time, stop the step as `fill-rejected`. Just before the first key press the
  page tells the background, which allows the presses only while the fill is
  still the attempt's own and authorized. A page that moves to another path, or
  takes the field out of the document, after a key press may have taken the
  characters so far as the whole value, as a PIN pad that submits at its last
  digit or partway. Its own submission then counts as the step's click, as a
  code that submits itself does ([ADR 0027](0027-per-account-login-routes.md)):
  the login records the submission, is settled and judged as after a click, and
  is never typed again. So does a new document that replaces the page while the
  fill is still running, or once it went in and before its click is prepared,
  but only after the page told of the first key press: one before it, as after
  the person's own link click, a redirect or a reload, submitted nothing, and so
  did one after a stop the fill answered, as the reload the person is asked for.
  After the step and before its click, a page that moved to another path, or
  shows a signed-in marker or the rejection without the button, counts the same,
  as for a code. A field the page only redraws, hides or moves to another form
  is no submission: the step stops with `keypad-pressed`. A stop never presses
  again, never presses a clear key and never clicks the submit button. A key
  that shows its character only as an image without `alt` is never used.
- **A fill-only login presses no key** (until 2026-12-31,
  [below](#read-only-inputs)). A fill-only login after a logout (ADR
  0021 D) ends before a fill on a keypad, as before a step with an effect, since
  a press may submit, as a PIN pad does at its last digit; the contracts refuse
  such a step for it.
- **A stop after a key press tells the person to reload.** A stop of the step
  after a key press, other than a possible submission and including one at a
  later field, leaves characters in the field that no step clears. The step's
  detail is then `keypad-pressed`, and the popup tells the person to reload the
  page before entering the value. Pateat never reloads the page itself: a reload
  may send a posted form again. The stopped login, ended while a fill may have
  reached the page, is resumed by the tab's later pages and holds the site in
  other tabs ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)), so the
  reloaded page is left to the person and never typed on again by itself.
- **A rejection is read as for any field.** The read-only field the step typed
  on counts as a sign-in input in the signs of a failure (ADR 0029, F1 and F2),
  in the submitted document and in a sign-in form shown again beside a keypad,
  and an empty read-only password input beside a keypad counts for S2, so a
  wrong PIN ends the login as `credential-rejected` and other tabs never type it
  again (ADR 0021 D).
- Nothing new leaves the device: the keypad's locator goes to the service as any
  locator does; the value, the key labels, their order and which keys were
  pressed do not. Logs and the outcome report (ADR 0019) carry the codes
  `keypad-missing`, `keypad-key-missing` and `keypad-pressed` only.

## Consequences

- A page that takes a password or PIN only from its own keys can log in
  automatically when its keypad and field are as above.
- A keypad whose keys check `isTrusted`, or that keeps the value elsewhere and
  leaves the field unchanged, stops after its first press without submitting, as
  the owner chose (13:01 UTC); the person is told to reload and enters the
  value. A single-character control inside the keys' own group, such as a "?"
  drawn among the keys, counts as one of them, so a value with that character
  presses it and stops at the check after the press. A keypad drawn as a group
  of digits and one of letters in an element that also holds an input is taken
  as its group nearest the field alone, so a value that needs the other group is
  refused before the first press.
- A keypad that switches between letters and digits, showing one half at a time,
  is typed on only when a control names the half not shown, since the
  [2026-12-24 amendment](#amendment-2026-12-24-a-password-input-whose-page-cancels-every-key).
  Without one, a value that needs that half is refused before the first press.
  When the shown half lacks every digit and 26 letters, the page has no keypad.
- After a logout, a keypad login was left to the person, as the fill-only login
  ended before the keypad, until 2026-12-31 ([below](#read-only-inputs)).
- An advance whose next step on the same path is a keypad field is not confirmed
  by that field, which the in-place check reads as writable inputs only (ADR
  0013).
- A keypad with neither every digit nor 26 letters is no keypad, and a keypad
  drawn apart from its field, sharing only the body with it, is not that
  field's. A keypad drawn as an ARIA grid, or placed beside navigation, a
  `<time>` or a jump link in its box, is taken for a date picker, pagination or
  an index bar and left to the person.
- A position locator breaks when the page moves the keypad to another place
  relative to the field; the step then ends as `keypad-missing` and nothing is
  pressed.

## Alternatives

- Setting the read-only field's `value` and sending events (B): the least code,
  but most keypads keep the value in their own state or a hidden input, so the
  page would get no value or another one than it shows, and a wrong submission
  can lock the account.
- The model naming the keys, or a recipe storing the layout: sends the keypad's
  labels to the service and breaks on every shuffle.
- Leaving these pages to the person, as before (C).
- Pressing on when the visible field does not change after a press: would type
  into keypads that keep the value elsewhere, but Pateat could no longer see
  what it typed and a wrong submission can lock the account; the owner kept the
  check (13:01 UTC).
- Requiring every digit and an `id` or `data-testid` (the first build): kept
  date pickers, pagination and index bars out without guards, but left
  letters-only keyboards and keypads without such attributes to the person; the
  owner chose to widen it (13:01 UTC).
- Trusted input through `chrome.debugger` (the debugger API's
  `Input.dispatchMouseEvent` or `Input.insertText`), which a keypad that checks
  `isTrusted` would take: rejected because it needs the `debugger` permission
  and Chrome shows its debugging banner on the tab while attached.
- Reloading the page after a stop that pressed a key: clears the field without
  the person, but a reload may send a posted form again and loses what the page
  held, so the person is told to reload instead.

## Amendment 2026-11-17: a read-only field that shows a value

An agent's choice, not confirmed by the owner, after
[#1676](https://github.com/risu729/pateat/issues/1676). JAL's member re-login,
reached while signed in (2026-11-17, build `200756f`), shows the member number
in `<input type="text" autocomplete="username" readonly>`, filled by the site,
above an empty `current-password` field. The read-only field made the form
incomplete (`unfillable-field`), so the page could not be sent for repair and no
password layout was ever generated for it.

Such a field is information the page shows, not a field Pateat must fill. The
login page's description (`extractLoginObservation`) and the signed-in page's
(`extractSignedInObservation`) now leave out a field that `shownValue` in
`apps/extension/src/observation/extract-candidates.ts` accepts: a shown (not
transparent or tiny), enabled, read-only input of type `text`, `email`, `tel` or
`number` that holds a value and opens no picker (no `role="combobox"` and no
`aria-haspopup` other than `false`). It is left out rather than kept as a
candidate that cannot be filled: the description has no role for one, no step
needs it, and its label could not tell the model more than the password field
beside it does. This matches the rule for a field a continued recipe already
fills ([ADR 0018](0018-recipe-generation-route.md)). Only whether it is empty is
read: the value is never kept or sent
([#932](https://github.com/risu729/pateat/issues/932)). A field the page made
read-only after the person typed in it, as an identifier-first page that keeps
the typed email above its password, is left out the same way.

Unchanged: these still count as fields that cannot be filled
(`unfillable-field`) on a login page and keep a signed-in page from the judge:
an empty read-only field; a disabled one (a disabled fieldset's too); a
transparent or tiny one; a read-only password field (a keypad's field before it
is empty, or a masked value); a read-only field marked `current-password`,
`new-password` or `one-time-code`, whatever its type, since it holds a secret; a
read-only field beside its own software keyboard (found as the keypad search
above finds it), which is described as a keypad field when it is empty and
counts as unfillable otherwise; and a picker (`role="combobox"` or an
`aria-haspopup` other than `false`). Other `autocomplete` tokens do not matter:
a read-only `username` field that shows a value is left out on a signed-in page
too, and a sign-in field the person can fill beside it still counts as one.

A login form whose only field is such a value has nothing left to describe: its
page is refused `no-candidates` (with `d0` in the detail) instead of
`unfillable-field` ([ADR 0016](0016-recipe-generation-trigger.md)), and a
signed-in page whose only field it is reads as complete, so the judge sees it
([ADR 0029](0029-local-sign-in-state.md),
[ADR 0035](0035-page-kinds-per-site.md)).

The account check before a fill that writes a secret
([ADR 0049](0049-start-at-a-later-step.md)) compares a member number shown this
way. `formAccounts` in `apps/extension/src/page/accounts.ts` adds the number of
a read-only input marked `autocomplete="username"` that the page shows
(`presence` is `visible`: no `hidden` attribute, rendered, not moved off the
page, not transparent or tiny) and that holds 4 to 64 digits once its spaces and
hyphens are removed. `showsOtherAccount` compares a digits-only username with
it, also without spaces and hyphens and without leading zeros on either side
(`0001234567` is `1234567`), on any step that fills a masked secret
(`maskedSecret`: a password, Hidden field, PIN, card number or card code). A
form that shows another member's number then ends `wrong-account` instead of
filling this item's secret. The input's own form is read, or the whole document
for a fill outside any form. The value is compared on the device and never kept
or sent. A number that may not be the account shown is not compared: a hidden
input's or a hidden or off-page one's (it may be the site's own user ID), a
disabled input's that is not read-only, one beside a software keyboard (its keys
may have typed it), and one in an input the fill itself fills.

A bank's re-login that shows the customer number read-only beside a software
keyboard for the PIN keeps both rules apart: the number is not left out of the
description (it has a keypad beside it), so the form stays incomplete
(`unfillable-field`) and is never generated or filled, as before this amendment.

Known risk: a read-only field a script sets without being marked as a picker, as
a date picker with a default date and no ARIA, is left out too, so a recipe
generated for its form fills nothing there and the page keeps that default.

## Amendment 2026-12-24: a password input whose page cancels every key

**Problem** ([#2257](https://github.com/risu729/pateat/issues/2257)). The login
page 京都銀行 uses (`www.parasol.anser.ne.jp`, a system other banks share) has a
password input that is not read-only, below a checkbox for its software
keyboard that is on when the page loads. While it is on, the page cancels the
`keydown` of every key but Tab, so the fill typed nothing and stopped as
`typed-refused`. The page's keys append their character to the same input. They
show digits, in an order that changes, capitals or small letters, one kind at a
time, behind the buttons 「数字」, 「大文字」 and 「小文字」.

**Decision** (owner, 2026-12-24 18:02 UTC, on a card: "Press the on-screen
keys"). The other options were to set the input's value at once and to leave the
page to the person. Setting the value worked on this page, but the rule would
hold for every page of the same shape, and one that keeps what its keys typed
elsewhere would be sent a value it never saw typed. The owner had raised that
doubt (17:23 UTC). Pressing the keys is what the page asks of a person, and the
check after each press shows whether the page took it. Pateat does not clear the
checkbox: it is the bank's advice to the person.

**When the keys are pressed.** The recipe names no keypad for such an input,
since its attributes do not tell. A login's own preparing fill types first, as
in any input, and goes on to the keys only when all of this holds:

- the value is a password or a Bitwarden Hidden field's, whole, for an input of
  type `password`;
- the page cancelled the `keydown` of every character, and the input is still
  empty after the pause that follows them;
- the page then shows a keypad for that input, found as for a read-only one
  (`findKeypad`, `besideKeypad`).

A fill-only login, a sign-in fill, a confirmation fill, a code and a login whose
page showed no account to compare yet, so that it is compared only at the click
([ADR 0049](0049-start-at-a-later-step.md)), press no key, as before. The
command says whether a fill may (`pressKeys`), and the worker checks the same
again when the page tells it of the first press. Only the page knows whether the
account waits for the click, so the page alone checks that.

**Switching.** For a character that no key shows, the control that shows its
kind is pressed (`keypadSwitch`), on any keypad: the one control whose whole
label names that kind, 「数字」, 「大文字」, 「小文字」 or its English words, in
the smallest box that has one and holds no input, from the keypad's own out. A
control that toggles, as Shift, is not pressed, since what it does depends on
what shows. Before the first key, each kind the value needs is shown once, so a
character without a single key stops the fill while the input is still empty
(`keypad-key-missing`). For an input whose recipe names no keypad this is a
`fill-rejected`, as when the page takes no keyboard and shows no keys: the page
matched its recipe.

**Checks.** The rules above for one press per character hold. The input must
also hold exactly the characters pressed so far, not only as many: a page that
lets a person type there shows them to its own script. Any other content stops
the fill without submitting, and the popup tells the person to reload. A page
replaced after the first press counts as its own submission, as for a keypad the
recipe names.

**Known limits.**

- A keypad that is not shown once the input has focus is left to the person.
- Symbols that show apart are not reached: a part with symbols alone has neither
  ten digits nor 26 letters, so it is no keypad. A `123` switch drawn among the
  keys reads as a calendar's or a page's number, and leaves no keypad either.
- The operation's time is checked before the first field and before the click,
  not between presses, as a stop in the middle would leave part of the password.
- While the fill runs, the login does not yet hold the site in other tabs as a
  recipe's keypad fill does when its tab leaves the page
  ([ADR 0022](0022-login-attempts-per-tab-and-origin.md)): that hold is recorded
  before the fill is sent, when nothing tells that the page needs its keys.

**Checked.** Unit, runtime and browser tests with synthetic pages. On the bank's
public login page, in a cloud browser on 2026-12-24, the same functions typed
invented values of capitals, small letters and digits exactly, with the checkbox
left on, and pressed no key for a value with `_`. Nothing was submitted. The
check in an installed Chrome with a real account is still to be done.

## Amendment 2026-12-31: any value in any input whose page cancels every key

**Problem** ([#1467](https://github.com/risu729/pateat/issues/1467)). After the
password, EPOS Net asks for the card's security code on 「ご本人様確認」. Its
input is `<input type="password" maxlength="3">`, not read-only, and the site's
script cancels and stops every `keydown`, `keypress`, `keyup`, `click`, `focus`
and `blur` of it. Ten buttons, shuffled on each load, append their digit. That
is the shape of the
[previous amendment](#amendment-2026-12-24-a-password-input-whose-page-cancels-every-key),
but its conditions named only a password and a Hidden field, in a login's own
fill. The popup's **Fill** of a card's code never pressed a key, so it said "The
page did not accept the value." No earlier build filled this page: every login
that reached it had stopped before the fill, for want of a linked card.

**Decision** (owner, 2026-12-31 12:37 UTC: "Make it generic, properly. Remove
every needless limit such as passwords only"). Once the page cancelled the
`keydown` of every character and left the input empty, the keys of the open
keypad the page shows are pressed, whatever the value is, whatever the input's
type is, and whichever fill it is. Typing a value and going on to the keys is
one function (`typeOrPress`), and every place that types into an input calls it:

- a login's fill of the username, a password, a personal detail, a one-time
  code, a value split over several inputs and a secret's chosen characters;
- a **Fill only** login, the refill after a rejected login, and a confirmation
  fill after the login, whose command and page checks stay as they were;
- the popup's **Fill** of a detail, a card's form or verification form, and a
  birth date.

These limits of the previous amendment are gone: the value's kind, the input's
type, the kind of fill, the keypad being beside the input (`besideKeypad`; the
one around it is used, else the document's only one), and the login whose
account is compared at the click. The command no longer carries `pressKeys`, and
the worker accepts the page's word of the first press for any fill it currently
runs, with the checks that let it be typed and the limit below.

**A fill the person did not start.** A fill-only login, a sign-in fill and a
confirmation fill pressed nothing because a page may submit at the last key.
Such a page then shows the same fields again after a wrong value, and these
fills run anew in each document, with no guard like a login's
([ADR 0062](0062-log-in-again-after-a-logout.md)): a wrong PIN would be sent
until the account locks. So the worker refuses their keys for fields of the same
page in the same tab when any fill pressed them in the last 10 minutes
(`mayPressKeys`, an agent's choice). The person can still choose the account in
the popup, which starts a login, and on a page after the login press **Fill**
there, which fills that one document once. A code sent to the person has its own
rule for being typed once. What stays: a page that submits by itself at the last
key does so before the person reviews a form that **Fill only** filled.

**What still holds.** The input must take the value in the first place, by its
type and length, so a password never goes into an input that shows it. The page
must have cancelled every key and show its keypad. Every check after a press
stays: one more character per press, and only the characters pressed so far, now
also as a mask symbol or in another case or width
([ADR 0010](0010-inference-field-hints.md)), as typing allows. After a press
that the page did not take, nothing is pressed again.

**The account.** A fill on a page that shows no account to compare yet leaves
the comparison to its click
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-11-03-the-shown-account-checked-at-the-click)).
The page may submit before that click, so the comparison is made before the
first key: the fill waits for the page to settle, at most 5 seconds, as a fill
on a keypad its recipe names does. Another account ends the login
`wrong-account` with no key pressed.

**A page that submits at the last key.** A fill followed by its submit click, a
handler's included, counts as submitted by the page, as before. A one-time
code's watch counts from its last key, not from the cancelled ones, and an input
still empty after a stop before the last key is not read as a code the page
took.

**Checked.** Browser and runtime tests with synthetic pages for each of the
fills above. EPOS Net's public script on the markup of its page, with an
invented code in a local Chromium: the code before this change failed as the
owner saw, and this one typed all three digits. Nothing was sent to the site.
The check in an installed Chrome on a real login is still to be done.

### Read-only inputs

The same decision applies to the inputs this record began with, whose page keeps
them read-only. Until now only a password input, or one marked for a current
password or a one-time code, took a keypad, only one that shared a form or a box
below the body with it, and only in a login that presses buttons. A fill-only
login, a sign-in fill, a confirmation fill, a page after the login and the
popup's **Fill** left it to the person. Now:

- Any empty, enabled read-only input a person could type text or a number in
  counts as writable when the page has a keypad for it (`takesCharacters`), the
  keypad around it or else the document's only one, as one laid over the page
  is. Every check that asks whether an input can be filled reads that one
  function, so each fill takes such an input wherever it takes a writable one, a
  split identifier's parts, a split code's boxes and a secret's chosen
  characters included.
- `typeOrPress` sends such an input no key of the keyboard and goes straight to
  the page's keys. A recipe need not name the keypad; one that does is used as
  before.
- `fillOnlyStep` and the confirmation fill no longer refuse a field its recipe
  names as entered on a keypad. The limit of once in 10 minutes above holds for
  it, since its first press asks the worker too.
- Every description of a page carries such an input: a login page's with the
  keypad's locator when it has one, a page's after the login and a payment
  page's as any other field, without the keys of the page's keypads.
- When several read-only inputs share an open keypad, the input is pressed
  before its first key, as its page may send the keys to the input pressed last.

Two guards stay, since without them a value could go where no one types. An
input that opens a picker (`role="combobox"` or `aria-haspopup`) is no keypad's
field, and an input that is neither a password's nor a code's needs a key for
each of the ten digits, so an `A`-`Z` filter bar beside a read-only search box
and a calendar's days are no keypad. A read-only input whose keypad is not in
the document until the input is pressed is still left to the person: nothing
tells it from one that only shows a value.

Such an input that already holds characters is never cleared, so a second
**Fill** in the popup is refused until the page empties it, where it would
replace the value of an ordinary input.

An input Pateat entered this way stays writable once it holds characters, and
what it holds is not read as an account the page shows
([ADR 0049](0049-start-at-a-later-step.md)). A code input that was read-only
before the code went in is no sign that the page is sending the code
([ADR 0027](0027-per-account-login-routes.md)).

Checked with synthetic pages only, in browser and runtime tests; no real site
with such an input was tried.
