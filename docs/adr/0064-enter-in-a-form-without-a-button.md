# ADR 0064: A form that shows no button is submitted by Enter in its last field

Status: accepted by the owner on 2026-10-23 at 11:31 UTC (「ok」, after asking
what was left to decide and its downsides: "this seems fine to me, but what is
there to decide? Are there downsides?"), implemented. It was built ahead of that
decision under the owner's 05:28 UTC rule to set the phases aside, proceed on a
working rule and decide afterwards. Found on x.com
([#860](https://github.com/risu729/pateat/issues/860)). Amends
[ADR 0018](0018-recipe-generation-route.md) (what a plan's action may be).

Amended on 2026-11-21 by
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (owner, 19:00 UTC,
implemented): Enter in a form whose last field is an identifier split over
several inputs is pressed in its last part
([below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Date: 2026-10-23

Amended on 2026-11-21 by an agent
([below](#amendment-2026-11-21-fields-outside-a-form)): the instruction line
says that only a field inside a form is submitted by Enter.

Amended on 2026-12-24 by an agent, not confirmed by the owner (implemented; the
live page was read without signing in)
([below](#amendment-2026-12-24-a-transparent-default-button)): a transparent
default button does not count as shown, and Enter waits for the page to load.

## Context

x.com's sign-in (`/i/jf/onboarding/web?mode=login`, checked in cloud Chrome 156
on 2026-10-23) shows a username field, "電話番号で続ける" and "Appleで続ける"
buttons (`type="button"`), and under the field a grey "続ける" that is a
`<div><p>`, no button. Only once the field has a value does the page add
`<button type="submit">続ける</button>`, twice (one 0x0, one 370x48). The page
described for generation therefore has no control that goes on with the
username, and the generation role abstained with `insufficient-evidence`. A
person presses Enter, or the button that appears.

The official Bitwarden extension's auto-submit, which runs only for its
"automatic app login" policy, fills the form and then clicks a submit or login
button it finds in the form, else calls `requestSubmit()` on it
([auto-submit-login.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/content/auto-submit-login.ts#L111-L142)).

## Decision

1. **Plan.** When the form the plan fills shows no button that advances or
   submits, the generation role names the plan's last filled field as the action
   (one instruction line, which since 2026-11-21 also says that only a field
   inside a form is submitted so and that fields in no form take the button
   after them; the answer format is unchanged). The local check accepts the
   action equal to a filled field only when it is the last of the plan's fields,
   inside a `<form>` (the observation's `group`) and not a code field; its
   `advance` or `submit` is read from the page as for a button (#834).

2. **Recipe.** Such a plan becomes the usual preparing fill and then a click
   with `press: "enter"` whose target is that field:

   ```json
   { "kind": "fill", "path": "/i/jf/onboarding/web",
     "fields": [{ "slot": "username", "target": { "by": "id", "value": "jf-input-username_or_email" } }] },
   { "kind": "click", "path": "/i/jf/onboarding/web",
     "target": { "by": "id", "value": "jf-input-username_or_email" },
     "purpose": "advance", "press": "enter" }
   ```

   The contract allows `press: "enter"` only on a field locator, right after a
   preparing fill on the same path whose last field is that target, and never
   for the `totp` slot. Everything else treats it as a click: the submission
   budget, a CAPTCHA left to the person, the result checks and retries, a
   fill-only login stopping before it, and a later page on the same path
   continuing it.

3. **Executor.** The field must be the one element the target names, writable
   and filled by this attempt since the last effect, inside a form. The form's
   default button is read then: its first submit button (`<button type=submit>`,
   `<input type=submit>` or `type=image`) in tree order, as Enter uses. That
   button is pressed with `click()`, as Enter does; with none, the form gets
   `requestSubmit()`, Bitwarden's fallback. The step fails `target-missing`
   without submitting when the default button is disabled (Enter does nothing
   then), is only associated with the form from outside it (`form=`), or was
   already shown when a fill began in the document: such a button was on the
   page the model saw and did not name. Only the first fill in a document whose
   fields already hold values counts, so a button that a page shows once a value
   is in, as x.com's, is not taken as one shown before when a second login in
   that document starts with the username still there. A hidden default button
   is pressed, as Enter presses it. A form the page's own constraint validation
   refuses is not submitted (`fill-rejected`). Before submitting, the checks of
   a click run: the destination of the default button, or of the form without
   one ([ADR 0051](0051-form-destinations-by-item-uri-match.md)), the form and
   its default button unchanged after that check, the form still holding the
   values filled into it, and a CAPTCHA.

## Consequences

- x.com's first page gets a recipe: with this rule the production generation
  role (`claude-opus-5-5`, effort `low`) answered the observation above with the
  username field as the action and purpose `advance` in 3 of 3 calls on
  2026-10-23 (about $0.013 each), and with an added "次へ" button it named that
  button instead (2 of 2). Signing in on x.com itself is not tested; it needs
  the owner's account.
- A page whose only submit button stays visible from the start, such as a form
  with a "Sign up" submit before the login fields, is never submitted this way:
  the login ends `structural-mismatch` (`target-missing`) after the fill, as a
  click that finds no button does.
- A page that shows its button for a value already there when Pateat first fills
  it, as a username the browser or the page prefilled on such a page, fails like
  the "Sign up" case above: the button counts as one the model saw.
- A form that a person can only submit through a script button outside the form,
  or that has no `<form>`, still gets no recipe.
- A form whose button shown after typing is not a submit button
  (`type="button"`, a `<div>` with a click handler) and whose page ignores the
  submit event is not submitted: the attempt ends as one whose click did
  nothing, and nothing else is pressed.
- `requestSubmit()` goes beyond what Enter does in one case: a form with no
  submit button and several text inputs, which HTML does not submit on Enter.
  Bitwarden submits it.
- Logs and outcome causes gain no new value.

## Alternatives

- **A fill step that submits through a new `event: "submit"`**: refused by its
  review. An effectful fill counts as submitted before anything is typed, a
  fill-only login would never fill the field, and the contract forbids a click
  after such a fill on the same path, which x.com's password page on the same
  path needs.
- **A new step kind `submit`**: equivalent to the click with `press: "enter"`,
  but every place that treats a click as the submission (budget, CAPTCHA hold,
  retries, code steps) would need it added.
- **Bitwarden's keyword search for a login or "next" button**: language word
  lists are a site-specific style of rule (ADR 0033) and the model already
  judges the buttons it sees.
- **Typing a placeholder value while generating, so the model sees the button
  the page then shows**: would also cover a button that appears but is not a
  submit button. Refused by the owner on 2026-10-23 at 11:25 UTC for all
  generation: a page that changes when a username is typed makes it troublesome
  ("let's not enter placeholder values for now. Reconsider if something comes up
  that cannot be handled without it", "because it is a hassle if the page
  changes when a username is entered"). Reconsidered only when a site cannot be
  handled without it.
- **Typing a real Enter key**: a content script cannot send a trusted key press;
  `click()` on the default button is what the browser's implicit submission
  does.

## Amendment 2026-11-21: fields outside a form

The instruction line of decision 1 said only "if the form shows no such button",
while the local check accepts the field as the action only inside a `<form>`. On
DOCOMO SMTB Net Bank's customer-details verification page
([#1760](https://github.com/risu729/pateat/issues/1760)) the password input and
its 「表示する」 button are in no form, and the production role
(`claude-opus-5-5`, effort `low`) named the password input as the action, which
the check refused (`duplicate-candidate`) and the page showed as a failed
generation: 5 of 5 calls on 2026-11-21 with the observation from
`inference_log`. The line now adds: "Only a field inside a form, one with a
group, is submitted so: for fields with no group, the action is the button after
them in page order that submits them." The same observation then gave 2 correct
plans (`表示する` as the action) and 3 `insufficient-evidence` abstentions in 5
calls, and 5 of 5 correct plans with the request's `signedIn` hint set to true.
The synthetic corpus scored 16 correct, 3 correct abstentions, 1 missed and no
false submit. The request-log corpus scored 133 correct, 15 correct abstentions,
1 missed, 3 invalid outputs and 2 false submits, against 135 correct, 15 correct
abstentions, 1 missed, 3 failed (two invalid outputs, one ambiguous list) and no
false submit for the line before it on 2026-11-20. Both false submits were
account-list pages with no fields (wise.com and platform.openai.com), which the
line does not address; their reruns gave 2 false submits in 4 runs with the new
line and 1 false submit and 2 misses in 4 runs with the old one, so the
difference is within the list answers' run-to-run variation as far as these runs
show.

## Amendment 2026-11-21: an identifier split over several inputs

Status: accepted by the owner on 2026-11-21 through
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (decision card
answered option A at 19:00 UTC; implemented).

When the plan's last field is an identifier split over several inputs, its form
is submitted by Enter in the group's last part: the model may name the first
part (the plan's last field) or the last part as the action, and the click step
names the last part, which the fill typed last.

## Amendment 2026-12-24: a transparent default button

An agent change, not confirmed by the owner.

SmartEX's login page
(`https://shinkansen2.jr-central.co.jp/RSV_P/smart_index.htm`,
[#2039](https://github.com/risu729/pateat/issues/2039)) lays its drawn
「ログイン」 over the real `<input type="submit">`, which a script gives
`opacity: 0` once the document is parsed. The description leaves out a
transparent button, so the model saw no 「ログイン」 and the recipe presses
Enter in the password field. The executor, however, counted every rendered
button as shown when the fill began, whatever its opacity, and refused to press
it (`target-missing`) after filling both fields: on 2026-12-11 and twice on
2026-12-20 in the owner's Chrome.

- The default button counts as shown when the fill began only as the description
  reads a button, on a loaded page: not when it is transparent, under 2 pixels
  wide or high, or hidden from assistive technology. The model could not have
  named such a button.
- A default button that was rendered when a fill began but not shown so, or
  while the document was still loading, is still never pressed when it shows by
  the time Enter is pressed, as a "Sign up" that a script fades in. SmartEX's is
  opaque until its script runs, and transparent from then on.
- Before Enter, a document that has not loaded is waited for: its `load` event,
  at most 5 seconds and until 2 seconds before the step expires
  ([ADR 0082](0082-waits-on-signals.md)). SmartEX's own check ignores every
  submit until its `load` handler ran. A wait that runs out presses anyway. A
  click on a button the page shows is not delayed.
