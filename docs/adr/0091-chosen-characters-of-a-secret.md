# ADR 0091: Chosen characters of a secret

Status: accepted by the owner on 2026-12-09. The owner adopted the proposal with its
bounds at 16:25:32 UTC (「この案で実装する」). The condition written at 16:25:31 UTC was
「上限はページ超えて保持しないこと。。他はいい」 (keep no bound across pages; the rest
is fine). At 16:24:28 UTC the owner also asked for the form that takes one character per
`<select>` to be built now (「一緒に作る」), tested on synthetic pages only.
Implemented. Tested only with local and synthetic tests; not yet tried on the real page.
Found on Santander International's second login step. Amends
[ADR 0013](0013-service-held-recipes-and-settings.md) (fill restrictions),
[ADR 0016](0016-recipe-generation-trigger.md) and
[ADR 0018](0018-recipe-generation-route.md) (what a login page's description marks and
what a plan's field may be), and [ADR 0027](0027-per-account-login-routes.md) (what a
code input is). It is kept apart from ADR 0027's code split into one-digit inputs and
from [ADR 0089](0089-identifiers-split-over-several-inputs.md)'s split identifier.
Points marked "agent's choice" below go beyond the owner's answers and are not confirmed
by the owner.

Date: 2026-12-09

## Context

Santander International's second login step (`/online-banking/servletcontroller`, the
same path as the first) asks for three characters of the Log on Password and three of
the Security Code. The page was opened twice in the owner's Chrome on 2026-12-09, and
nothing was typed:

```html
<div>Please enter the indicated characters from your Log on Password</div>
<div id="C1__FMT_…">
  <div id="C1__COL_…">
    <div id="C1__row_HEAD_…"><div class="muted textMedium"><div>1st</div></div></div>
    <div id="C1__row_ansRowQUE_MW_INPUT_1"><div><div>
      <label for="C1__QUE_MW_INPUT_1" class="accessibilityStyle">MW Seeds</label>
      <input id="C1__QUE_MW_INPUT_1" name="C1__LOGIN[1].SEEDEDMW1" type="password" maxlength="1" autocomplete="off">
    </div></div></div>
  </div>
  <!-- the same for "2nd" (SEEDEDMW2) and "8th" (SEEDEDMW3) -->
</div>
<div>Please enter the indicated characters from your Security Code</div>
<!-- the same shape: "1st", "2nd", "6th", SEEDEDPIN1 to SEEDEDPIN3, label "PIN Seeds" -->
<button id="C1__BUT_…">Cancel</button>
<button id="C1__BUT_…">Log on</button>
```

- The positions changed on each visit: 1, 2, 8 and 1, 2, 6 the first time, then 4, 6, 8
  and 1, 3, 5. The ids and names stayed the same.
- A position is written only as plain text in the heading row above its input's column.
  It is not in an `aria-label`, `title`, `placeholder`, hidden input or image. Each
  input's own visually hidden `<label>` is the same for all three (`MW Seeds`,
  `PIN Seeds`).
- The item's Password holds the Log on Password. The Security Code is a Hidden custom
  field.

Pateat filled nothing there, and generation answered `insufficient-evidence`, for four
reasons:

1. No rule read a one-character input as a position in a secret.
2. A recipe fill maps one slot to one input, and the same slot twice is refused
   (`Duplicate fill slots`).
3. The positions change on every visit, so a recipe cannot name them.
4. The value checks compare the whole value with `maxlength` 1 (`too-long`).

ADR 0027's split code and ADR 0089's split identifier both type a whole value from its
start, so neither fits. The official Bitwarden clients have no such feature. The form is
common at UK banks, so it is a general page rule
([ADR 0033](0033-no-site-specific-features.md)); no site is named in the code.

## Decision

1. **A group.** 2 to 4 controls are one group of chosen characters
   (`apps/extension/src/page/chosen-characters.ts`) when all of these hold:
   - They are all shown, writable inputs of type `password` or `tel` with a `maxlength`
     of 1, or all shown, enabled selects whose choosable options (2 or more, with a
     value) each hold one character. `type="text"` is never a member, as ADR 0013's
     Hidden fill rule refuses it.
   - They are in one form (or all outside every form) and named, by `name` or else by
     `id`, as one stem and the numbers 1, 2, 3… in order, as in ADR 0089.
   - Each has exactly one position. It is read from all of the control's own texts (its
     `<label>`s, `aria-labelledby`, `aria-describedby`, `aria-label`, `title` and
     `placeholder`) and from the outermost ancestor that holds no other form control (on
     Santander, the column). Each text is split into lines, and a cut last line is
     dropped. The ordinal reader (`apps/extension/src/page/ordinal.ts`) takes a whole
     line in NFKC, ignoring case. It reads `1st` to `20th`, `first` to `twentieth`, with
     an optional `the` before and `character` or `letter` after, `character N`,
     `letter N`, `N文字目` and `N桁目`. It reads nothing else, so `digit 1` (common on
     code inputs), `3 characters` and `1st line of address` are no positions.
   - The positions differ and increase in page order. They are not exactly 1 to n,
     which is a whole value. No member is marked `one-time-code`.

   Any other case is no group, and the page is treated as before. Group members are
   never code inputs (`codeInput`, `shownCodeInputs`, `splitCodeInputs`, `splitCodeOf`,
   `isCodeField`), so a group of `tel` inputs is not taken as a code.
2. **The description.** A login page's description keeps one candidate per control and
   marks each member `characters: { group, member, of }`. Agent's choice: groups are
   numbered `k1`, `k2`… in page order, since `c1` is taken by candidate ids. A group is
   marked only when every member is a chosen candidate of role `password`, `tel` or
   `select`, located by `id`, `name`, `test-id` or `data-test`. A position is never
   sent: any label, placeholder or description of a member that names one is dropped
   (`mentionsPosition`). Agent's choice: the first member's label becomes the text that
   labels the group by layout (`groupLabel`, as in ADR 0089), such as "Please enter the
   indicated characters from your Security Code", unless that text names a position. The
   member's own label (`PIN Seeds`) does not tell which secret is asked. A select member
   becomes a `select` candidate. Agent's choice: a group of selects that cannot be
   marked is left out and makes the description incomplete (`unsupported-control`). The
   contract (`observedCandidateSchema`) accepts the mark only on a `password` or `tel`
   field of `maxLength` 1, or a `select`, located by an attribute. Every group must list
   its members 1 to `of` once each, in order, in one form, and all inputs or all
   selects.
3. **The plan.** A plan maps a `password` (`secret`) or Hidden slot to a group's first
   member only, and any other mapping into a group is refused (`incompatible-role`).
   Generation's instructions say: "Elements with characters each take one character of a
   secret at a position the page chooses: map the password or hidden slot whose secret
   the label names to member 1 alone." Clef's questions
   ([ADR 0083](0083-clef-first-for-sign-in-forms.md)) describe the first member as "the
   first of N inputs that each take one character of a secret at a position the page
   chooses" and the others as "input K of N for characters of one secret", and ask no
   question of the others. The device's value check (`checkPlanValues`) accepts a value
   with more characters than the group has (`too-short` otherwise, `missing-value` when
   empty). A sign-in form's lone `new-password` check and the password-change form
   ignore members.
4. **The recipe.** The fill field keeps `target`, the first member, and gains
   `characters`, how many members there are (2 to 4). Positions are never in the recipe:

   ```json
   { "slot": "password", "target": { "by": "id", "value": "C1__QUE_MW_INPUT_1" }, "characters": 3 }
   ```

   `target` is `id`, `name`, `test-id` or `data-test`, never a text locator, which would
   read the changing position. A field with `characters` never has a `keypad` or
   `split`, and only a preparing fill has one.
5. **The fill.** For each such field:
   1. The worker keeps the value in memory for this operation only and sends the page
      an empty value in its place, so the whole secret never reaches the page's process.
   2. The content script finds the group again from the first member by the rule of 1
      and reads its positions. It fills nothing when the group's size is not the
      recipe's (`structural-mismatch`, `characters-mismatch`). It then sends only the
      positions to the worker (`login.characters`).
   3. The worker checks the request against the running operation. It must come from
      the same tab, frame and document, for a field with `characters`, with as many
      positions as the field names, and not in a sign-in fill. It then checks the
      bounds: 2 to 4 positions, each from 1 to 20, distinct and increasing, fewer than
      the value's characters, none past its end, and each character one UTF-16 unit
      (`chosenCharacters`). It answers only the characters at those positions, once per
      field and operation (agent's choice), and drops the value at the step's end.
   4. If the worker refuses, nothing is filled and nothing is pressed: the step fails
      `value-mismatch` with the detail `characters-refused`. A character a member cannot
      take (no single matching option in a select) is a plain `value-mismatch`.
   5. Otherwise the content script types each character into its input as a field is
      typed ([typing](../architecture.md#background-execution)), one frame apart, with
      the field's checks after every wait and each member still in the group. For a
      select, it chooses the one option whose value or text is that character. The
      characters are cleared from memory after typing.

   No log line, problem line ([ADR 0066](0066-problem-lines-sent-to-the-service.md)) or
   login record holds a position, a length or a character, only the fixed codes above. A
   rejected password is not retried, as in any login, so wrong characters are not sent
   over and over to a bank that locks accounts.
6. **No bound kept across pages (the owner's condition).** The bounds are judged only
   from the current page's controls and the current value. Nothing about which
   positions a page asked is stored, logged or compared across pages or visits. A page
   that asks different positions on every visit can learn the whole secret over several
   visits. That page is the site the secret belongs to (its origin matches the item's
   URI), which today receives the whole password in an ordinary field, so the risk does
   not grow.
7. **Fills that only fill.** Agent's choice: a fill-only login, a sign-in fill and a
   confirmation fill ([ADR 0035](0035-page-kinds-per-site.md)) and the popup's **Fill**
   ([ADR 0088](0088-popup-manual-login.md)) never fill chosen characters. `fillOnlyStep`
   leaves the field out, and the worker refuses a sign-in fill's request. Only a login
   that runs the recipe fills them. Agent's choice: a page on a new path is never taken
   as a recipe's first page by its chosen characters fields
   ([ADR 0060 amendment of 2026-11-18](0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)):
   those fields are never compared.
8. **Fill restrictions (amends ADR 0013).** A chosen characters field takes a password
   or Hidden value only. The value's characters go into the group's members, which are
   `password` or `tel` inputs of `maxlength` 1 or selects. So one character of the login
   password may go into a `tel` input or a select of such a group. The rule for whole
   values is unchanged.

## Consequences

- Santander International's second step can get a recipe whose fill names both groups,
  and its Log on button is pressed once both are typed. A check in the owner's Chrome is
  still pending ([plan](../plan.md)).
- The worker's step result gains the details `characters-mismatch` and
  `characters-refused`. Both are codes in the first-login result
  (`loginOutcomeCauseSchema`).
- A split TOTP of six one-digit inputs, ADR 0089's split identifiers, and a postal code
  in two inputs are not groups. A group of tel inputs labelled `1st`, `2nd`, `3rd` is
  no group (positions 1 to n) and stays a code input.
- The synthetic test vault's demo account gains a Hidden field, Security Code, for the
  end-to-end page `/characters`.

Known misses:

- Positions in a shared header row of a table, not inside each control's own area,
  are not read. Neither are positions over 20, positions shown only as images, and
  positions written as `digit N`.
- A group of more than 4 controls, or of controls named other than as stem and 1, 2,
  3…, is no group.
- `type="text"` one-character inputs are never members.
- The select form is tested only on synthetic pages. No real site was available.

## Alternatives

- **The model reads the positions on every visit.** That needs a paid model call and a
  wait of seconds on every login, while the positions can be read from the page's text
  on the device by a fixed rule.
- **Leave the page to the person (as before).** The person types step 2 by hand on
  every login.
