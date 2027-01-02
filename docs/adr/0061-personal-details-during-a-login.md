# ADR 0061: Personal details asked during a login, filled from a linked vault item

Status: accepted by the owner on 2026-10-23 ([decided](#decided-by-the-owner) 6
to 12). An agent built it ahead of those decisions on best guesses, as the owner
asked at 05:28 UTC. The design was reviewed against the code by another AI
before it was built. Deliveries 1 to 9, all of them, are implemented
([Delivery](#delivery)). Implements the
[phase 2](../plan.md#phase-2-use-it-and-fix-what-comes-up) item on personal
details asked for during a login. Amends
[ADR 0027](0027-per-account-login-routes.md) (a fourth handler kind, what the
judge may name, and which pages are judged),
[ADR 0013](0013-service-held-recipes-and-settings.md) (the owner's settings link
a login item to the items that hold its details) and
[ADR 0036](0036-passkey-after-the-identifier.md) (a second kind of page judged
while it still shows the sign-in form).

Amended on 2026-10-23 by [ADR 0060](0060-recipe-layouts.md) (recipe layouts,
accepted by the owner at 11:41 UTC; merged with this ADR by an agent, local
tests only): a `detail` handler is learned into the layout the login ran, or
that chooser layout's branch, like any other handler. "The path has no `detail`
handler yet" and "judged once per recipe revision, origin and path" hold per
layout (and branch), a page beside the sign-in form included, and the service
records which judge call made the handler, under the beside prompt version for
such a page, as that layout's `handler:<i>` unit.

Amended on 2026-10-25 by the owner (08:41 UTC, on
[#1045](https://github.com/risu729/pateat/issues/1045)): a write of the site's
links waits for another login between pages only while its stored record changed
in the last two minutes, as an account choice does (see
[Refused values](#refused-values)).

Amended on 2026-11-16 by the owner's rule that all settings sync and the service
is the source of truth (agent's design, local tests only): the removal of a
refused link is written at once with the cause `detail-refused`, also while
another login runs, which a revision of only that cause leaves running
([choice-only revisions](../architecture.md#choice-only-revisions)). The
`storage.session` copy of refused links is gone (see
[Refused values](#refused-values)).

Amended on 2026-11-07 by [ADR 0086](0086-logins-in-frames-like-top-pages.md)
(owner, 13:06 UTC; delivery 3): a page beside the sign-in form is sent to the
judge from a login in a frame of the tab's page too, on the recipe's own origin.

Amended on 2026-11-11 by the owner (12:46 UTC, on My Digital Connect's phone
number page): the popup proposes an identity item's fields before any other
item's
([Guess, propose, confirm](#guess-propose-confirm)).

Clarified on 2026-11-17 by an agent: an identity's or a card's own field that
holds no value is no candidate
([Guess, propose, confirm](#guess-propose-confirm)).

Amended on 2026-12-25 by an agent: a verification page takes a Hidden field as
the answer to the question it is named after, without a link
([amendment](#amendment-2026-12-25-a-hidden-field-as-the-answer-on-a-verification-page)).

Amended on 2026-11-21 by the owner (10:12 UTC, choosing all three changes an
agent proposed after My Digital Connect listed another site's phone number
field; 10:12 UTC, secure notes; 10:23 UTC, the login item first): a birth date
or phone number is read only from the login item, an identity or a secure note,
in that order; the popup shows the value each such field gives; and a login
fills the only field that gives it without a link
([decided](#decided-by-the-owner) 13,
[Guess, propose, confirm](#guess-propose-confirm)).

Clarified on 2026-11-12 by an agent: a split-date select option whose text or
value starts with a minus sign says a negative number
([clarification](#clarification-signed-select-option-numbers-2026-11-12)). Such
text never matches, and such a value is left out of the range check; both are
small new rules the owner has not yet reviewed.

Amended on 2026-12-25 by the owner (17:46 UTC): one question to the model, and
no other, holds item names
([amendment](#amendment-2026-12-25-item-names-sent-to-choose-a-card)).

Related on 2026-11-21: [ADR 0089](0089-identifiers-split-over-several-inputs.md)
splits an identifier over several inputs by a page rule and marks the parts on
the login page's description only, so this ADR's judge and its split values are
unchanged
([below](#amendment-2026-11-21-an-identifier-split-over-several-inputs)).

Amended on 2026-12-30 by an agent, after
[#2545](https://github.com/risu729/pateat/issues/2545): without a confirmed
link, a login reads the fields named as a birth date or phone number, strictly,
to find the one that gives it
([amendment](#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail)).

Amended on 2026-12-30 by the owner (06:04 UTC, on
[#2558](https://github.com/risu729/pateat/issues/2558) and
[#2560](https://github.com/risu729/pateat/issues/2560)): a login fills and sends
a secret question's answer and the account's whole phone number without a
confirmed link, each value once
([amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)).

Amended on 2026-12-31 by the owner (04:32 and 04:34 UTC): a birth date in the
login item goes before the identity's, as some sites hold another birth date
([amendment](#amendment-2026-12-31-the-login-items-own-field-goes-first)). A
page after the login that asks only for the birth date is filled too, by
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date).

Amended on 2026-12-25 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)
(owner, 03:57 UTC, implemented): a login whose site shows a failure no longer
ends. The links of the details it typed are still removed at once, and none is
saved when the person finishes it.

Date: 2026-10-23

## Context

Some sites ask for a fact about the person during a login, after the ID and
password:

- MUFG Card NEWS+PLUS (`https://www2.cr.mufg.jp/newsplus/`, live DOM read on
  2026-10-21 for [#832](https://github.com/risu729/pateat/issues/832)): pressing
  ログイン copies the ID and password into hidden inputs of a second form in a
  lightbox, 追加確認項目の入力:

  ```html
  <form id="loginFormNaviPU" action="/newsplus/loginaction.html" method="POST">
    <dl id="authID" style="display:none"> <input id="webId2" name="webId"> </dl>
    <dl id="authPW" style="display:none"> <input id="webPassword2" type="password" name="webPassword"> </dl>
    <input type="radio" name="webAddAuthType" value="2"> 生年月日（西暦）の生年月 <input name="webBirthDay" maxlength="6">
    <input type="radio" name="webAddAuthType" value="3"> 電話番号下4桁 <input name="webPhoneNum" maxlength="4">
    <input id="submit" type="submit" value="ログイン">
  </form>
  ```

  The sign-in form in the sidebar most likely still shows behind it.

- エポスNet asks for the card's security code after the password (owner,
  2026-10-12).

Before this ADR such a page ended the login: a page that still shows the route's
sign-in fields is never judged (`sign-in-shown` in the extension,
`not-judgeable` on the service), and a judged page that asks for a detail gets
no handler. The value is not in the login item: Bitwarden keeps a phone number
in an identity item (`identity.phone`), a card's number and code in a card item
(`card.number`, `card.code`), and has no birth date field, so a birth date sits
in a custom field, usually of an identity item. The crypto Worker already
decrypts identity and card items and lists their fields in the catalog
([feasibility note](../research/2026-10-12-card-security-code.md)).

## Decided by the owner

1. Login-time personal details are one need: birth dates, card codes and similar
   facts asked as extra verification (2026-10-12 05:29 UTC). They belong to the
   `sign-in` page kind ([ADR 0035](0035-page-kinds-per-site.md), 21:12 UTC).
2. The value is in another item, so the login is linked to it. Pateat guesses
   the item from the site and what its pages show, proposes it, and records the
   choice for the site once the owner confirms it (05:27 UTC). So each link is
   confirmed once, not at every login, and a link belongs to one site and one
   login item: two accounts on a site are linked separately.
3. The link is stored like an account binding, in the owner's settings on the
   service, never in a shared recipe
   ([plan](../plan.md#phase-2-use-it-and-fix-what-comes-up)).
4. Each kind of value has its own fill rule, as passwords and TOTP codes have; a
   card code goes only into a password or short numeric input.
5. Values never leave the device; the service and the AI see only which kind of
   value a page asks for.
6. A link may name a custom field, and the field's name is stored in the owner's
   settings on the service as binding references are, even when the name says
   something about the person, as a field named after its secret question does
   (2026-10-23 11:17 UTC, "fine as it is").
7. Every model call gets the same account information unless a reason to differ
   is recorded (11:19 UTC: "things like sending different information depending
   on the page: fix all of it unless there is a valid reason"). The judge
   therefore gets the account's slots as generation does
   ([below](#the-judge-gets-the-accounts-slots)).
8. Every linked value is filled automatically, whole card numbers, expiry dates
   and PINs included (11:41:30 UTC, choosing the option "everything": "2. a.
   Basically everything may be filled. But tracking whether it is logged in
   should remain even if automatic login after a logout is dropped (being
   considered separately), so I think stopping at automatic filling on a
   confirmation screen after a completed login can stay as it is, probably"). A
   confirmation screen after a completed login is unchanged: Pateat still stops
   at the fill there. So a page that asks for a whole card number or a PIN now
   has a detail; `manualDetails` stays empty.
9. A page that shows the sign-in form again with a detail form beside it is
   judged (12:25 UTC, "send it to the judge"), amending ADR 0027's rule that a
   page showing a route fill field is never judged
   ([below](#judging-a-page-beside-the-sign-in-form)).
10. A value split over several inputs is filled, a birth date in year, month and
    day selects and a card number, PIN or expiry date over several boxes
    included (12:26 UTC, "fill all of them"). Delivery 8 builds it.
11. The guess of the vault item also compares the masked last four digits and
    the card brand that the page shows with the vault's cards, on the device
    (12:26 UTC, "look at the last 4 digits and the brand too"). See
    [The card guess](#the-card-guess).
12. On a site that asks for Bitwarden's master password re-prompt, a linked
    identity or card item with re-prompt is read as usual when the login already
    holds the master password, and the master password is asked for first when
    it does not (21:50:15 UTC, "if it was already entered, go ahead, and if not,
    ask; isn't that fine?"). See
    [Items with Bitwarden's re-prompt](#items-with-bitwardens-re-prompt).
13. A birth date or phone number is the person's own, so it is read only from
    the login item, an identity or a secure note, never another site's login
    item, whose field may hold that site's own number, or a card (2026-11-21
    10:12 UTC). The login item's field, kept for the site, comes first, then an
    identity's, then a secure note's (10:23 UTC, "the item being logged in with
    should itself come first"). The popup shows the value each field gives, as
    the fill types it, and says where to save one when no field gives it. When
    exactly one field gives it, a login fills it without a link, as a linked
    value, and saves the link once it is confirmed (10:12 UTC, "1, 2 and 3, all
    of them"). This narrows decided 2 for these two details: the only field is
    no guess to confirm. One exception, for one other detail: the last four
    digits of the bank account a card is paid from come from the bank's own item
    ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from),
    owner, 2026-12-25 17:46 UTC).

## Decision

### The values Pateat knows

A fixed list, so the service can check every handler and the extension knows how
to make each value. A page that asks for anything else stays `challenge`.

| `detail` | Read from | Filled as | Into |
| --- | --- | --- | --- |
| `birth-date` | a Text or Hidden custom field of the login item, an identity or a secure note named as one (below) | the date in the input's `format` | a text, tel or number input; a part also a select |
| `phone-last-4` | `identity.phone`, or a Text or Hidden custom field of the login item, an identity or a secure note named as one (below) | its last four digits | a text, tel or number input |
| `phone-number` (since 2026-12-30) | `identity.phone`, or a Text or Hidden custom field of the login item or an identity named as one, never a secure note's | the whole number, with or without its country's code ([amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)) | a text or tel input |
| `card-last-4` | `card.number` | its last four digits | a text, tel or number input |
| `card-code` | `card.code` | as it is, 3 or 4 digits | a password input, or a text or tel input with `maxlength` 3 or 4 |
| `card-number` | `card.number` | all its digits, 12 to 19 | a password, text, tel or number input whose `maxlength`, when set, holds it |
| `card-expiry` | `card.expMonth` and `card.expYear` of the same card item | month and year in the input's `format` | a text, tel or number input; a part also a select |
| `pin` | a Text or Hidden custom field of the login item or a card item named as a PIN (below) | its digits, 4 to 12 | a password, text, tel or number input whose `maxlength`, when set, holds it |
| `secret-answer` | a Text or Hidden custom field of the login item named as the question (below) | as it is, trimmed, 1 to 128 characters | a text or password input |
| `member-id` | a Text or Hidden custom field of the login item named as a member ID (below) | as it is, trimmed, 1 to 64 characters | a text, tel or number input |

These rules replace the Hidden-field rule for these values: a birth date kept in
a Hidden field may go into a text input. A birth date's `format` is one of
`yyyymmdd`, `yyyymm`, `yyyy-mm-dd`, `yyyy/mm/dd` and `mmdd`, a card expiry's one
of `mmyy`, `mm/yy`, `mmyyyy` and `mm/yyyy`; the contracts refuse a format on
another detail. A stored birth date is read, after NFKC, as year, month and day
from `1990-04-01`, `1990/4/1`, `1990.04.01`, `1990年4月1日` or `19900401`; any
other text is not a date. For the last four digits and a card code, digits are
what is left after removing all but ASCII digits (after NFKC), and fewer than
the value needs (four, or a card code's three) is no value. A phone number whose
field nobody linked is read more strictly
([amendment of 2026-12-30](#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail)).
A card number or a PIN must be written, after NFKC, as digits alone, perhaps
grouped by spaces or hyphens; any other text, such as `12ab34` or a note beside
the PIN, is no value, and so are fewer or more digits than the table allows. An
expiry month is 1 to 12, and a two-digit year is 20yy. No value is unreadable
(`detail-unreadable`). A format written with `/` or `-` never goes into a number
input, which takes digits only. The value is made in the service worker right
after the vault read: a whole phone number or card number reaches the page's
content script only for the fill of a `phone-number` or `card-number` input. A
value split over several inputs reaches it only as its parts
([below](#values-split-over-several-inputs)).

### Card numbers, expiry dates and PINs

Added on decided 8. A `card-expiry` link reads two fields; its `source` names
the card item and `card.expMonth`, and the extension reads `card.expYear` from
the same item, so the link keeps the one-field shape and both fields must be
allowed. A `pin` is read from a Text or Hidden custom field whose name, after
NFKC and without case, holds `pin` as a word of its own (not "shipping"), `暗証`
or `passcode`; no other detail but an answer named after its question reads such
a field, so a PIN never fills a member ID's, birth date's or phone number's
input. An agent chose to read a PIN only from the login item itself or a card
item, never an identity or another login item: a PIN is a credential of one
account or card, and another item's PIN belongs to another account. A card
number and a PIN fill under their own input rule (`card-number`, `pin`), so they
may go into a password input, which no other detail but a card code takes. In
the content script, as on the service, no detail goes into an input whose
`autocomplete` names a sign-in or code field (`username`, `email`,
`current-password`, `new-password`, `one-time-code`).

Security notes:

- The model picks the page input, and the content script checks only its type,
  its `maxlength` and that it is no sign-in field. A whole card number or a PIN
  may therefore land in a wrong input that shows it on screen, such as a second
  password input the judge takes for a PIN's.
- A compromised page on the same origin (XSS) can read a filled card number,
  expiry date or PIN, as it can read a password today.
- This ADR changes nothing about pages after a completed login: on a
  confirmation screen after the login completes, Pateat still stops at the fill
  (decided 8). Since 2026-12-25 a page that asks a signed-in person for a card's
  expiry date and security code reads and writes these links
  ([below](#amendment-2026-12-25-card-links-used-after-a-login)).

### Values split over several inputs

Added on decided 10. A `detail` field is either one input, as above, or a split
value with two to six `parts`, each with its own input:

```json
{ "detail": "birth-date", "parts": [
    { "part": "year", "format": "yyyy", "target": { "by": "name", "value": "birthY" } },
    { "part": "month", "format": "m", "target": { "by": "name", "value": "birthM" } },
    { "part": "day", "format": "dd", "target": { "by": "name", "value": "birthD" } } ] }
{ "detail": "card-number", "parts": [
    { "part": 1, "length": 4, "target": { "by": "name", "value": "card1" } },
    { "part": 2, "length": 4, "target": { "by": "name", "value": "card2" } },
    { "part": 3, "length": 4, "target": { "by": "name", "value": "card3" } },
    { "part": 4, "length": 4, "target": { "by": "name", "value": "card4" } } ] }
```

- A date's parts are `year`, `month` and `day`, each with a format: `yyyy` for a
  birth year, `yyyy` or `yy` for an expiry year, `mm` or `m` for a month and
  `dd` or `d` for a day (`m` and `d` without a leading zero). A birth date is
  split as year, month and day, year and month, or month and day; an expiry date
  as month and year. A birth year in two digits or as an era year stays no
  detail. The judge does not see a select's options, so a select takes `yyyy`,
  `mm` and `dd`, and a year in a select is always `yyyy`, whatever format the
  judge named (a card expiry year still matches an option that writes it with
  two digits, below). A part the judge names without a format takes `yyyy`, `mm`
  and `dd` too, except a card expiry year in an input: `yy` in a two-character
  input, `yyyy` in one of four or more, and in an input that declares no
  `maxlength` no default, so that part and its value are dropped (`format`)
  unless the judge named one. Its input's `maxlength` must hold the part.
- A card number's or PIN's parts are digit groups `1`, `2` and so on in the
  order the digits go, each with the `length` its input's `maxlength` declared
  when it was judged. The lengths add up to 12 to 19 digits for a card number
  and 4 to 12 for a PIN, so a page whose last box takes up to 7 digits for card
  numbers of 16 to 19 (4-4-4-7) is one such set.
- The contracts refuse any other set: a part twice, a format on another part or
  detail, a group without its length or out of order. A split value is one
  choice of the handler, as one input is, and its link is the same one link per
  detail.
- Its steps are one fill of every part's input, slots `detail`, `detail 2` to
  `detail 6`, then the click. The service worker makes every part right after
  the one vault read. Every group but the last takes exactly its length in
  digits, and the last the digits left, at least one and at most its length, so
  16 digits fill 4-4-4-7 as `4000` `0000` `0000` `0002`. Digits that do not fit
  so, too few for the groups before the last or too many for the last, fill
  nothing, and the login ends `challenge` with `detail-unfit`, as a value no
  input takes (below), not as a changed policy. The content script gets only the
  parts and checks every part's input before it fills any: a group goes only
  into an input whose `maxlength` is the length the recipe gave it, a date's
  part into a text, tel or number input or a single-choice select. That check is
  what keeps the fill all or nothing. The parts are then filled one after
  another with the pause between fields of every preparing fill, each input
  checked again just before it, so a page that changes a later input meanwhile
  stops the fill with the earlier parts already in (`field-changed`), as for any
  fill of several fields.
- Before the click, every select a part was chosen in must still show the option
  that was chosen, the same element: a page that set it back, or rebuilt its
  options, gets no click (`field-changed`). The check of the click's form's
  inputs reads inputs only, so the selects are checked on their own.
- The popup's Fill of a split value takes every part's input in one form, or
  every one outside any form, as a login's fill does (`fields-split`), and reads
  the account the page shows from that form.
- A select is set only by matching text, never by position (the header of
  `apps/extension/src/page/select-option.ts` says the same). An option's visible
  text, after NFKC and trimming, decides when it holds one run of digits: the
  option matches when that number equals the part's (`4`, `04`, `4月`,
  `1990年`). Its value counts only when its text holds no number, as a month's
  name, and only when every value of the select that holds digits lies in the
  part's own range: 1 to 12 for a month, 1 to 31 for a day, four digits for a
  year (or two for a card expiry year), and none is 0. So month names with
  values that count from 0 (`<option value="0">January</option>`) never match,
  and May is never chosen for April. Only a card expiry year matches an option
  that writes it with the other number of digits, when no option says it as
  made: `31` for 2031, or `2031` for `31`. A birth year never does, so an era
  year (`昭和55年`, value `S55`) matches no year and the select is left alone. A
  disabled or hidden option, or one in a disabled group, never matches. When no
  option matches, or several do, nothing is chosen in any part's input, and the
  login ends `challenge` with `detail-unfit` in the log. A match is chosen
  through the native `selectedIndex` setter, with `input` and `change` events
  that bubble; the option's place is read again after the select took focus,
  since the page's focus handlers may add options.
- A login that ends so, a top-level `password` login, is then watched as one
  stopped at a judged challenge ([ADR 0027](0027-per-account-login-routes.md)),
  so the person's own finish of the page is confirmed as the login's sign-in; a
  frame's or another route's login ends there.
- The judged page's description lists up to twelve shown, enabled single-choice
  selects as `select`, by their label and position, never their options. A login
  page's description still leaves selects out.

Security notes:

- The judge names each part's input, and the content script checks only its
  type, `maxlength` or options. A part can land in a wrong input, as a whole
  value can; a wrong group length or a missing box fills nothing, since the
  groups must hold every digit and each box's `maxlength` must be its group's.
- An option is never chosen by its position, so a select that lists years from
  either end, or puts a placeholder first, is never off by one.

### Secret-question answers and member IDs

An agent added both on the recipe-schema plan's §2.6 (its option b); decided 6
and 8 keep them. Bitwarden keeps neither in a fixed field, so both are read only
from custom fields of the login item itself, never another item, and only after
the owner confirmed the field in the popup once (as every link; since 2026-12-30
an answer's field named as the page's whole question needs no link,
[amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)).
A Hidden field may fill a visible input here too, an exception to
[ADR 0013](0013-service-held-recipes-and-settings.md)'s Hidden-field rule like
the birth date's.

- `member-id`: a field whose name, after NFKC and without case, holds `id`,
  `number`, `no`, `番号`, `会員`, `お客様`, `customer`, `member` or `契約`, and
  none of `暗証`, `pin`, `pass`, `パスワード`, `code`, `コード`, `card`,
  `カード`, `phone`, `電話`, `hidden` or `note`. The popup proposes these fields
  but selects none, as their names say little.
- `secret-answer`: people name the field after its question (a Hidden field
  named 「母親の旧姓は？」). The link names the field, as bindings do. A field
  named otherwise is linked through the judge's pairing (below), and its link
  then also stores the question (`question`, in the compared form below, 4 to
  200 characters), synced like field names. A site that asks one of several
  questions has one link per question field; the settings' duplicate check keys
  `secret-answer` links by field and, for links with a `question`, by question
  too.
- Which answer: the worker sends, for each linked field, its stored `question`
  or, without one, its name, to the input's document (`login.detail.question`);
  the document answers which one is shown. A link with a `question` is never
  matched by its field's name. The document reads the rendered text of the
  input's nearest ancestor that holds no other fillable input, stopping at the
  form, at most 4,000 characters, and compares after NFKC, without case, with
  curly apostrophes made straight, white space collapsed and a trailing `?` or
  `:` removed. A name counts when that text contains it. A stored question
  counts only as one whole question: equal to one text block of the region (a
  block element's run of text, inline elements included), or to such a block
  without a label of at most 40 characters before its first colon, as in
  「秘密の質問：」 or "Security question:". A block ending in a colon is a
  label, and a part of a block never counts, so a label or a fragment such as
  "your" is no question. The longest one of at least 4 characters that counts
  picks its link; none, or two of that length, fills nothing and the login ends
  `challenge` (`detail-unlinked`), so a generic label such as 「回答」 never
  picks an answer. Page text never leaves the document.
- The fill carries the same name or question, and the content script checks
  again, in the same task as the typing, that the input still asks it, so a
  question changed between the read and the fill gets no answer. Nothing is
  fuzzy.
- The popup offers, for an answer input, the login item's field named as the
  page's question, or the field the judge paired with it.
- AI pairing, an agent's design under decided 7: since the judge gets the slots,
  it may pair a question with a field, and the owner confirms the pairing once
  in the popup, as every link. The judge's `details` entry for `secret-answer`
  may name a `slot` (an index into the sent slots) and `shown`, the whole
  question sentence copied from the page without a label before it. The service
  hands them back as `questions` (input, slot ID, question) only beside a kept
  `detail` handler; they never enter the recipe, whose handler names only detail
  kinds and targets ([ADR 0027](0027-per-account-login-routes.md)). The
  extension maps the slot to the login item's custom field and keeps the pairing
  in the tab's detail offer, in session, with `shown` trimmed for the popup
  only. The login ends `detail-unlinked`; the popup reads "This page asks 「…」"
  with that text and proposes the field. Nothing is filled until the owner
  presses **Fill**, which first checks that the page still shows the question,
  in its compared form, as one whole question. Once the login is confirmed, the
  link stores that compared form; later logins look for it in the same way with
  no model.
- Refusal: the handler's page shown again after an answer is a refusal of that
  answer only while the page asks the same question, or one the item has no
  field for. A page that now asks another of the item's questions keeps the
  first link, ends `challenge`, and the popup proposes the field for the new
  question. A rejected login removes the answer link it used, as for every
  detail.
- The judge names `secret-answer` for an input that asks the answer to a
  question shown on the page, and `member-id` for a member, customer or contract
  number that is not the account's sign-in ID; it compares the slots' names and
  shapes with the inputs' labels to tell them apart. An answer input located by
  its label is refused (`label-locator`): the label may be the account's own
  question, which a shared recipe never holds.

Security notes:

- The model picks the page input; the content script checks only its type, its
  `maxlength`, that it is no sign-in field and, for an answer, that the question
  beside it is the field's name. An answer can still land in an input that shows
  it on screen.
- A compromised page on the same origin (XSS) can read a filled value, as it can
  read a password today, and could show another question's text to obtain that
  answer; an answer goes only beside its own question's text.
- Links are per login item and are not slots, so `templateLoginBinding`, which
  copies a binding's same-named slots to another account, never copies them:
  every account confirms its own fields.
- The names of the linked fields are stored in the owner's settings on the
  service as references, as binding references to custom fields already are. A
  field named after its question therefore puts the question's text on the
  service, though never the answer; decided 5 holds for values. The owner
  accepted this (decided 6). A stored `question` is the same kind of text and is
  synced the same way.
- The pairing is the model's guess. A wrong one fills nothing by itself: the
  owner sees the question and the field and decides, once per link. A label in a
  block of its own with no colon (「秘密の質問」 above the question) still reads
  as a whole question; the popup shows it, so the owner can refuse it.

### The judge gets the account's slots

Owner, 2026-10-23 11:19 UTC (decided 7). The judge request carries `slots`,
built with the same schema and builder as a generation request's
([ADR 0010](0010-inference-field-hints.md),
[ADR 0027](0027-per-account-login-routes.md#custom-fields-in-generation)): the
login item's built-in fields it can fill, one slot per custom field it allows by
`fieldName` and position, the username's shape and the Text fields' shapes.
`totp` only when the page shows a code field and does not say its code was sent
(`slotsForPage`); Hidden fields are never shaped; never a value, an item name or
a binding (an item name goes to the model only in
[a later amendment's question](#amendment-2026-12-25-item-names-sent-to-choose-a-card)).
The slots come from the login's own item only, not every item that matches the
page. On the `passkey` route, which reads no vault value, they carry no shapes.
The username's shape comes from the read that hides the username from the page,
so it is read once, and the slots are built once the page counts as judged. The
service sends them to the model with the page and logs them with the request as
generation's are; the answer's log keeps each pairing's slot index and question.
The page sample of
[ADR 0029](0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18)
carries the same slots, so its logged request is the judge's. The prompt version
changed, so stored judgements of the earlier prompt are purged as for any prompt
change.

### A `detail` handler

```json
{
  "kind": "detail",
  "path": "/newsplus/",
  "fields": [
    { "detail": "birth-date", "format": "yyyymm", "target": { "by": "name", "value": "webBirthDay" } },
    { "detail": "phone-last-4", "target": { "by": "name", "value": "webPhoneNum" } }
  ],
  "target": { "by": "id", "value": "submit" }
}
```

- `fields` lists one to three inputs, each with the value it asks for, or a
  value split over several inputs ([above](#values-split-over-several-inputs)).
  A page that offers a choice, as MUFG's radio buttons do, lists each input.
- It is entered as other handlers are: its path matches and its button shows. A
  login fills the first field whose detail it has a value for (below), and only
  that one; its input, or every part's input, must be writable or a choosable
  select, the others need not show. The chosen input is recorded with the
  entered handler, so the attempt's plan is the same after a service worker
  restart.
- Its steps are a fill of that input and a click on `target`. A login that only
  fills ([ADR 0035](0035-page-kinds-per-site.md)) fills it and does not press
  the button.
- It runs at most once per login, so a value the site refuses is never retried
  in that login; see [Refused values](#refused-values) for later ones.
- It comes after the `totp` handler in the order of handlers shown together.
- The service keeps it only when every input is a fill-role input of the page
  that the table admits for its detail, located by an attribute or its visible
  name, not marked `username`, `email`, `current-password`, `new-password` or
  `one-time-code`, with a declared `maxlength`, when it has one, that holds the
  value (`yyyymm` needs 6), and in the button's form; no input or the button is
  a route step's element or fill field, the recipe's `totp` code field there, or
  another element the recipe checks; no input is the one the judge names as the
  page's code, sent or not, or one of a split code's inputs (`code-field`); no
  route step fills a slot named `detail` to `detail 6`, the handler's own; and
  the path has no `detail` handler yet.

### Choice radios

A radio button chooses an input when it belongs to a group of two or more radios
with the same `name` in the input's form, comes before the input in document
order, and no other radio and no text-like input or select lies between them.
Filling a detail input checks its choosing radio first, when it has one and it
is not checked, in the same task as the fill, with a `click` so the page's
handlers run. This is a property of the fill, not a recipe step, and it is not a
submission. A page whose radios all come before their inputs has no choosing
radio, and its input is filled only if it is writable as it is.

### What the judge names

On a `challenge` page the judge may also answer:

```json
{ "details": [{ "field": "c3", "value": "birth-date", "format": "yyyymm" },
              { "field": "c4", "value": "phone-last-4" }],
  "detailSubmit": "c5" }
```

Its instructions say what each value is, that a page asking for anything else (a
password, a code sent to the person or, until 2026-12-30, a whole phone number,
[amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link))
has no `details`,
that a birth date written in a form no `format` matches (a two-digit or era
year, a separator it lacks) is none either, that a PIN is never the account's
password, and that a card's security code is a detail, never a `code`. A value
split over several inputs or selects lists each of them with the same value and
its `part`: `year`, `month` or `day` with its own format, or `1`, `2` and so on
for a card number's or PIN's boxes. Inputs that fail the checks above are
dropped and logged by reason, as `totpDropped` is; one dropped part drops its
whole value (`parts`). A paid run on synthetic pages
([results](../research/2026-10-23-detail-judge-eval.md)) gave the expected
answer on every requested page with four model settings; the split-date line
came from it. The lines for decided 8's values have not been run against a
model. Those for split values (delivery 8) were, on synthetic pages
([results](../research/2026-10-23-split-detail-judge-eval.md)): the production
setting named every part but often no format, hence the default above.

### Judging a page beside the sign-in form

Delivery 2 builds this.

After an effect step, a page that still shows a route fill field on a route path
is not judged today. It is judged when it also shows, in another form than every
route fill field, a text, tel or number input that is no route fill field, with
a button in that form. Only a `password` login without a chooser or a stop sends
it, from the tab's top document on the recipe's own origin, once its sign-in
state is read and shows no failure beside the sign-in fields. The request says
so (`beside: true`). Like a stop's page
([ADR 0036](0036-passkey-after-the-identifier.md)), it is judged under its own
prompt version and instructions, and the service keeps only a `detail` handler
from it: its other answers, and a `challenge` that adds no `detail` handler, are
kept and answered as `unclear`. It is judged once per recipe revision, origin
and path, as every page is.

A `detail` handler on a route path is not entered for the first time while the
sign-in form there shows a failure beside its fields: the password was wrong,
and the login ends `credential-rejected`.

### The link to the value

The owner's settings gain `detailLinks`, one per login item, site and detail:

```json
{
  "origin": "https://www2.cr.mufg.jp",
  "provider": "bitwarden",
  "server": "cloud-us",
  "userId": "...",
  "itemId": "<login item>",
  "detail": "birth-date",
  "source": { "itemId": "<identity item>", "field": { "custom": "生年月日" } }
}
```

The login item's vault account is named by provider, server and user ID, as
[ADR 0023](0023-synced-vault-policy.md) names accounts. `field` is
`identity.phone`, `card.number`, `card.code`, `card.expMonth` (for
`card-expiry`, whose year the same card item gives) or a custom field by name,
as binding references name them. A link is per site, not per recipe, so a new
recipe for the origin keeps it, and it exists before the first binding is saved.
It holds no item name: a card item's name often carries its last digits, so
names are shown from the device's catalog only.

The linked item belongs to the same vault account as the login item. It has no
URIs, so it is exempt from URI matching; the confirmed link is what lets the
login read it. It must still be one the device may use: selected, not excluded,
not quarantined or under review, not in the trash and not archived, and so must
its field. Otherwise the link counts as missing. On a site that asks for the
master password, an item with re-prompt is read only once the login holds it
([below](#items-with-bitwardens-re-prompt)).

### Guess, propose, confirm

When a `detail` handler shows and no link has a value for any of its inputs:

1. The login ends `challenge`, as before, with `detail-unlinked` in the log. It
   is watched afterwards as such a login is
   ([ADR 0027](0027-per-account-login-routes.md)).
2. Pateat lists candidates locally from the catalog, in the login item's vault
   account and under the rules above: identity items, and Text or Hidden custom
   fields whose name contains `phone`, `tel` or `電話` and does not read as a
   PIN, for `phone-last-4`; Text or Hidden custom fields whose name reads as a
   birth date (contains `birth`, `dob`, `生年月日` or `誕生日`, in any case) and
   does not read as a PIN for `birth-date`, each only of the login item, an
   identity or a secure note (decided 13); card items for `card-last-4`,
   `card-code` and `card-number`, and those whose expiry month and year are both
   allowed for `card-expiry`; Text or Hidden custom fields named as a PIN, of
   the login item or a card item, for `pin`. A link reads only such a field, so
   a link edited elsewhere never types another custom field, such as a PIN into
   a member ID's input, into the page. An identity's or a card's own field that
   holds no value is no candidate, and a link to one reads nothing, so an
   identity without a phone number is never proposed first (agent, 2026-11-17,
   after My Digital Connect's Fill read an empty one). An identity item's fields
   come first, since an identity holds the person's own details (owner,
   2026-11-11 12:46 UTC); for a birth date or phone number, the login item's own
   come before them and a secure note's after (decided 13). Then, within each,
   an item whose name points at the page comes first: a word of three or more
   ASCII letters or digits of its name is in the page's host name, a word of
   the login item's name is in its name, or it appears whole in the page's
   title. Generic words, card network names and grades never point
   (amendment of 2027-01-02). For a card detail, what the page shows about its
   card ranks before that ([The card guess](#the-card-guess)).
3. The popup's "This page" section shows what the page asks for and the
   candidates, the first one selected unless the guess is a tie, for example
   "This page asks for your birth year and month." and "本人 › 生年月日", with
   **Fill**. A birth date or phone number shows the value its fill types under
   each field's name, as "1234" under "本人 › 電話番号" or "1990-04-01", read on
   the device for the popup only (decided 5 still holds). An item with
   Bitwarden's re-prompt is not read for it, on any site, and shows its name
   only; a field whose value no fill can use is not listed. The values are read
   once per offer and kept in the worker's memory while the settings and vault
   stay the same, so the popup's polls read nothing more; they are dropped when
   the vault locks or the login ends.
4. **Fill** fills the input, or every part's input of a split value, in the
   tab's current document, checking its choosing radio, when that document is
   the login's, the tab's login is still the one that stopped there, the site
   and the login item are still allowed, and the page still shows the input
   writable and the button, and the page shows no other account than the login
   item's, as for a login's fill. Since 2027-01-01 it then
   [presses the button](#amendment-2027-01-01-fill-goes-on-with-the-login);
   before, the person checked the value and submitted. One link is kept per
   handler: a second
   **Fill**, as after choosing the other radio, replaces the first. The link is
   kept for that tab in session storage and saved to the owner's settings only
   when the watched login ends `authenticated`, as an account chosen in the
   popup is ([ADR 0023](0023-synced-vault-policy.md)); otherwise it is dropped.
5. The popup also lists the site's saved links, each with **Remove**.

The popup shows nothing more when there is no candidate; the person types the
value. A birth date or phone number with none says where to save one: in an
identity's phone number, or in a custom field named as a birth date in an
identity or a secure note.

A birth date or phone number with no saved link the device may read, as one to
another site's login item, skips steps 1 to 4 when a candidate's value gives it
and no other candidate gives or may give another value (decided 13, as read by
the
[amendment of 2026-12-30](#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail)):
the login fills that candidate, the first when several give the same value, and
presses the button as for a linked value, and keeps the link for the tab as a
**Fill** does, saved once the login ends `authenticated`. An item with re-prompt
that waits for the master password is asked for as a linked one is
([below](#items-with-bitwardens-re-prompt)). Refused, as when the login is
rejected or the handler's page shows again, or its link removed with **Remove**,
the candidate is not filled unasked again in that browser session; its key
(site, login item, detail, item and field) is kept in `storage.session`, and the
popup still offers it. A link refused but not yet removed is not filled as such
a candidate either.

### The card guess

Added on decided 11. When the popup asks for the proposal and a card detail
(`card-last-4`, `card-code`, `card-number`, `card-expiry`) has two or more
candidates, the worker asks the input's document (`login.detail.card`). The
document reads the rendered text of the input's region, as for a secret question
(the whole page when the input is its only fillable input outside a form), and
answers only two lists, read after NFKC:

- Last digits, from the region and the page's title, without case: each four
  digits after a run of two or more mask characters (`*`, `•`, `●`, `x`, `X`,
  `＊`; a run that starts with `x` follows no Latin letter or digit) or after
  末尾, 下4桁, "ending in", "ends with" or "last 4 digits". Four digits followed
  by `-` or `/` and a digit are a date or an order number, not last digits. A
  masked phone number such as `***-****-5678` still reads as `5678`.
- A brand, from the region only, as Bitwarden's `card.brand` spells it (Visa,
  Mastercard, Amex, Diners Club, Discover, JCB, UnionPay): without case, but
  "Discover" only as the brand writes it. A region that names several brands, as
  a list of accepted cards does, names none.

A page that shows neither reads nothing from the vault, nor does a vault that is
not unlocked. Otherwise the worker reads, one at a time through the fill's vault
read, the `card.number` and `card.brand` of the first 20 candidates, each only
while its item may be used and the field is allowed, keeps the number's last
four digits and the brand, and ranks:

1. The one card whose last four digits the page shows comes first and is
   selected. Among several, the one whose brand the page names too; otherwise
   they come first and none is selected, so two cards ending in the same digits
   are never chosen.
2. When the page shows last digits and no card ends in them, the cards whose
   digits are unknown come before those whose digits differ, the brand's first,
   and none is selected.
3. When it shows no last digits, the only card of the brand it names comes
   first.
4. Otherwise the order by name above.

A field without a value, as a card without a brand, is unknown, but reads that
give no value at all read as a locked vault. A read that fails, or a vault that
locks or opens another snapshot or settings revision during the reads, keeps the
order by name. With more candidates than the 20 read, none is selected. The
page's answer and the values read are dropped after the ranking and are never
logged or sent to the service or the AI. The popup asks again every second while
it is open; the worker keeps in memory, per offer and input, only the order of
item IDs, whether one is selected, and a key of the settings revision, the vault
snapshot, the candidates and a SHA-256 digest of the page's answer. The cards
are read again only when that key changes, and a poll the document does not
answer keeps the kept order.

Security notes:

- Every candidate card's whole number is read in the worker before any
  confirmation, once per offer, input, page answer, vault snapshot and settings
  revision (again after a failed read or a service worker restart); only its
  last four digits and its brand are compared, and nothing leaves the device.
- A page can steer the guess by showing digits or a brand, but only the order
  and the selection in the popup change; the owner still confirms the card with
  **Fill**.

### Items with Bitwarden's re-prompt

[ADR 0021](0021-account-choice-outside-settings.md#amendment-master-password-re-prompt-in-the-chooser-window-2026-10-23)
asks for the master password in Pateat's chooser window before a login with a
re-prompt item starts on a site in `repromptSites`. A detail read from another
item would skip that question, so on such a site an item other than the login
item, as an identity or a card, that has Bitwarden's re-prompt is read only once
the login holds the master password for that vault account (decided 12):

- A login started after the window accepted the password holds it, across its
  pages. Its linked re-prompt items are read and filled as any other.
- A login that does not hold it never reads such an item without asking. When
  the only linked value a `detail` page asks for is in such an item, the login
  ends `challenge` with `detail-reprompt` instead of filling, the popup proposes
  the link as for `detail-unlinked`, and the same chooser window asks for the
  master password with that item's name, under the same rules for when it opens.
  Once the vault accepts it, the login holds the password and goes on at that
  page as one that held it from the start: it reads and fills the value and
  presses the button
  ([amendment of 2027-01-01](#amendment-2027-01-01-a-login-goes-on-after-its-own-master-password-question)).
- The popup's **Fill** of such an item asks the same way first, and fills once
  the vault accepts the password. A closed window, or one that cannot open,
  reads and fills nothing, and the popup says the master password was not
  entered (`no-master-password`); the popup's next **Fill** asks again.
- The card guess never asks. A re-prompt card is not read for it while the login
  does not hold the password; it stays a candidate in the name order, and as a
  candidate not read, the guess selects none, not even by name. Its **Fill**
  asks.
- One window asks per document. An ask while it is open, for a detail or for the
  login's own item, waits for its answer, and the password then counts for each
  waiting login of the same vault account that the tab still runs. An ask for
  another vault account opens its own window once that one ends. A window closed
  because the page changed gives no password, and the page coming back asks in a
  new window.

The login item's own answers and member IDs are read as before, as its login
started only after its master password. On a site not in `repromptSites`,
nothing changes. Which logins hold the password is kept in the service worker's
memory only, by login, so after a worker restart the window asks again.

### Refused values

A link whose fill the site refuses (the login ends `rejected`, or the handler's
page shows again after its fill, and since 2026-12-30 only while that fill's
press is the last the login sent, and never in a private window,
[amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link))
is removed from the owner's settings, so the
next login asks again instead of submitting the same value on a site that may
lock the account. The removal is written at once with the cause
`detail-refused`, also while another login is in progress: a revision of only
that cause leaves every running login and open offer authorized (amended
2026-11-16; [choice-only revisions](../architecture.md#choice-only-revisions)).
When the settings cannot be read or written, the link stays in the settings and
the log says so (`detail-kept`), but the device uses it no more: the worker
keeps it refused in memory and writes the removal again each time a login ends.
Choosing the same detail's field again in the popup lifts it. Saving a link
filled from the popup and the popup's **Remove** still wait for no other login
in progress: one this worker runs, or another unfinished stored record (a login
between pages, as after a worker restart) that changed less than two minutes
ago; an older one is likely left over and the write goes ahead, even though it
can stop that login `policy-changed` (owner, 2026-10-25 08:41 UTC). For
**Remove**, the tab's own unfinished login counts too.

### Logs

`login.handler` gains the `detail` kind and the outcomes `detail-manual` (never
used since every linked value is filled; kept for a detail that a later owner
decision stops filling), `detail-unlinked`, `detail-reprompt` (the only linked
value is in an item that waits for the master password, which the window then
asks for; decided 12), `detail-unreadable` (the linked value is not a date or an
expiry month and year, or has too few or too many digits, or the field of a
birth date or phone number without a link does not give it for sure at the fill)
and
`detail-unavailable` (the vault could not give the linked value at the fill); a
login that meets either stops as a changed policy (`field-unavailable`). It
gains `detail-unfit` too: a split value fits none of its inputs, as when no
option of a select matches its part or a card's digits do not fit its boxes, and
the login ends `challenge`, watched as above. About links it gains
`detail-saved` (a link filled from the popup was saved after the login was
confirmed), `detail-not-saved` (it could not be written, as while another tab's
login runs; it is dropped), `detail-forgotten` (a refused value's link was
removed) and `detail-kept` (that removal could not be written now, or
was refused in a private window). The judge's
log keeps `details` with each ID that is not a candidate replaced by `?`, and a
pairing's slot index (`-1` for one not sent) and question. Never a value or an
item name.

## Clarification: Signed select-option numbers (2026-11-12)

The split-date select rule above reads a number as negative only when the
option's text or value, after NFKC and trimming, starts with one minus sign
(ASCII or fullwidth, or U+2212), then optional whitespace and its one run of
digits, with no other `-` or U+2212 after it: `-4`, `- 4`, `－４` and `−1990`.
Negative visible text never matches a positive date part, and its value is not
read instead. A negative option value, such as a placeholder's `-1`, says no
number: it is never matched and is left out of the range check, so the select's
other values can still say the part. A value of 0 still makes that check fail. A
hyphen or dash anywhere else is a separator, as before: `April - 04`, `Apr-04`,
`Day-7`, `m-04`, `-- 4 --` and `- 4 -` say a positive number, and `2024-01` or
`1-15`, with two runs, says none.

## Delivery

1. The `detail` handler, the judge's `details`, and the extension ending such a
   login `challenge` with `detail-unlinked`.
2. Judging a page beside the sign-in form (`beside`, decided 9).
3. Links, the value rules, choice radios, the popup's proposal, and removal on
   refusal.
4. Secret-question answers and member IDs, read from the login item's custom
   fields.
5. Whole card numbers, card expiry dates and PINs (decided 8).
6. The judge's account slots (decided 7) and its secret-question pairing.
7. The card guess from the last digits and brand the page shows (decided 11).
8. Values split over several inputs and selects (decided 10).
9. Items with Bitwarden's re-prompt read only once the login holds the master
   password, which the chooser window asks for (decided 12).

## Not covered

- An input disabled until its radio is chosen is not entered while disabled.
- A value filled from the popup that the site refuses, when the person then
  types the right one in the same document and the login succeeds, is saved; the
  next login submits it once, and its refusal removes the link.
- No icon or badge says that the popup has a proposal; the login's ending as
  `challenge` is what shows ([ADR 0038](0038-login-status-badge.md)).
- A page beside the sign-in form is judged only when it shows a text, tel or
  number input, so one that asks only in selects there is not judged.
- An option whose text holds two numbers, as `1990 (平成2)`, matches only by its
  value, and only while the select's values are years.
- A select the page keeps disabled until an earlier part is chosen, as a day
  select enabled once the month is, is not settable, so the handler is not
  entered while it is: the login ends `challenge` with `detail-unlinked`, and
  the popup proposes the link. A part's select that the page disables after the
  handler was entered ends the fill as a missing target (`structural-mismatch`).
  A dependent select that is enabled but still empty has no option for its part,
  so the login ends `challenge` with `detail-unfit`. Choosing a part and waiting
  for the next select's options is not done.
- Whether MUFG keeps the sidebar sign-in form shown behind the lightbox, and the
  order of its radios and inputs, needs a check in the owner's Chrome.
- A pairing arrives only with the login whose page the service judged: a page is
  judged once per revision and path, so a second account, or a worker restart
  before the offer is in session, gets none and needs a field named as the
  question.

## Amendment 2026-11-21: an identifier split over several inputs

A note, not a change to this ADR's rules.
[ADR 0089](0089-identifiers-split-over-several-inputs.md) (owner, 2026-11-21
19:00 UTC) fills a route's identifier split over several inputs, found by
numbered names and `maxlength`, not by the judge: the recipe field names the
first input and each part's length, and the content script finds the others. Its
mark (`split`) is on the login page's description only, which this ADR's judge
does not read, so the judge still names every part of a split value itself. Its
value is split as a card number's is here, letters allowed, and one that does
not fit ends the login `challenge` with `identifier-unfit`, as a split value
that fits none of its inputs does with `detail-unfit`.

## Amendment 2026-12-24: the cards a card detail's list leaves out

Decided by the owner (2026-12-24 14:16 UTC), after
[#2085](https://github.com/risu729/pateat/issues/2085): on EPOS Net's security
code page, the popup's list seemed to leave out some saved cards, and nothing
said why. Step 3 of [Guess, propose, confirm](#guess-propose-confirm) gains one
line under a card detail's list (`card-last-4`, `card-code`, `card-number`,
`card-expiry`). The line says how many card items the list leaves out and why,
for example "Cards not listed: 1 in another Bitwarden account, 2 with no
security code saved." It names no card and shows no digits. A card detail whose
cards were all left out still shows its question with this line and no
**Fill**.

Pateat counts from the device's catalog only and reads no value. It counts each
card once, under the first of these reasons that fits:

1. `other-account`: the card is in another vault account than the login item's,
   and that account's own settings would list it. A card from an account this
   device does not use is not counted.
2. `no-value`: the card's field for the detail is empty. For `card-expiry` this
   is its month or year.
3. `not-used`: Pateat's settings do not use the card. It is not selected or is
   excluded, or its field for the detail is excluded.
4. `review`: the card waits for a review of its custom fields.
5. `vault-stale`: the card changed after this device last read the vault, and a
   sync brings the device's copy up to date.
6. `more`: the card is past the list's first 100 (20 before the amendment of
   2027-01-02).

A card in the trash, archived or quarantined is the person's own choice and is
not counted. Neither is a card whose account cannot be told, nor one of the
login item's own account connected a second time, whose cards the list already
has. A login item whose vault is locked gives no list, so no line either. The
worker logs the same counts, value-free, as `login.detail-offer`, each time they
change for the tab. That line stays in the device's log and is never sent to the
service.

The card stays in the login item's vault account, as
[The link to the value](#the-link-to-the-value) says. Whether a card from
another account may be linked is decided after this line shows which reason left
out the cards on EPOS Net.

## Amendment 2026-12-25: a Hidden field as the answer on a verification page

Context: moppy asks a secret question before it shows the member's details, on
`/auth/` after the sign-in
([#2371](https://github.com/risu729/pateat/issues/2371)). The item holds the
answer in a Hidden field named after the question. The model called the page
`confirm` and gave the field to its text input, and the plan was refused as
`incompatible-role`: [ADR 0013](0013-service-held-recipes-and-settings.md) keeps
a Hidden value out of a plain text input, and this ADR's exception was only for
a login's `detail` handler. A Text field with the same name would have been
filled.

Decision (agent, 2026-12-25): a verification page
([ADR 0035](0035-page-kinds-per-site.md)) takes the Hidden field too, under this
ADR's check of the question.

- The service accepts a `hidden` slot in a text input of a `confirm` or
  `unclear` plan when the input's label, placeholder, name or ID says that it
  takes a secret answer (`namesSecretAnswer`, the words by which the device
  already recognizes such a page). It stays refused on a `sign-in` plan and on a
  later page of a recipe, whose ordinary logins would run the step.
- The worker sends the value as a Hidden one together with the question the
  person confirmed for the field, where a link holds one, else the field's name.
  The content script types it into a text input only while the input asks that
  question. An input that asks something else ends the fill `secret-refused`,
  before any field changes. The question is read again just before the typing
  and between characters, now for a login's `detail` handler too; one that
  changed ends the fill `field-changed`, with at most the characters typed so
  far left in the input.
- Nobody confirmed that such a name is a question, so containing it is not
  enough: a hint, a link or a longer question may hold another field's name. The
  name must be one whole question
  ([Secret-question answers](#secret-question-answers-and-member-ids)), apart
  from a note in brackets at its end and the ending 「は」, 「は何ですか」 or
  「は何でしょうか」. The text of a link or button is no question, and a field
  named only 「秘密の質問」 or "Security question" is never sent with its name.
  Since 2026-12-30 it must also be the question of that input, not any text
  block near it
  ([amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)).
- Three words count as the same however they are written in such a whole
  question: 「初めて」, 「始めて」 and 「はじめて」; 「一番」 and 「いちばん」;
  「子供」, 「子ども」 and 「こども」. moppy asks 「初めて飼ったペットの名前」
  and the owner's field is named 「はじめて飼ったペットの名前」, so the first
  version refused it in the owner's Chrome (2026-12-25 14:46 UTC). The name
  still needs four characters as it is written, and a confirmed question, or a
  name looked for anywhere in the text, is compared as before, since a part of a
  longer word or number could then read alike. A general reading of kanji was
  not added: it needs a dictionary.
- A Hidden value in a password input or a short numeric input is filled as
  before, whatever the page asks.
- No link has to be confirmed first. The account is the one that signed in, the
  one the page shows, the site's only one or the person's choice, as ADR 0035
  has it; the field is filled only under its own question; and Pateat presses
  nothing, so the person sees the answer before it is sent.

Not chosen:

- Filling without the question, as a Text field is, because a wrong pairing by
  the model would then show a hidden value on the page.
- Asking for a confirmed link here, because the popup has no such offer on a
  verification page, and its **Fill** was refused by the same rule.

Known limit: a field named otherwise than the page words its question, as "First
pet" for "What was your first pet called?", is not filled unless a link stores
that question.

## Amendment 2026-12-25: card links used after a login

Decided by the owner (2026-12-25 12:08 UTC, "Automatic after choosing once"):
once the person chose a card in the popup, a page that asks for the card's
expiry date and security code after a login gets both by itself. The rules are
in
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form);
an agent chose to keep the card as this ADR's links rather than in a setting of
its own.

- The links are `card-expiry` to `card.expMonth` and `card-code` to `card.code`,
  for the login item and the page's origin. A login's own detail fill and such a
  page use the same two, so a card confirmed in one serves the other. Both must
  name one card.
- The popup writes both in one revision. As every saved link, they are not
  written while a login is in progress (`busy`), whose policy revision the write
  would bump: the card is filled, the popup says that the choice could not be
  saved now, and a card kept before stays.
- A site whose next page asks for the two values again after they were submitted
  refused them: both links are removed as in [Refused values](#refused-values),
  with the cause `detail-refused`.
- Unlike a linked value filled during a login, a card with Bitwarden's re-prompt
  is never filled by itself there.

## Amendment 2026-12-25: item names sent to choose a card

Decided by the owner (2026-12-25 17:46 UTC, "Let the AI choose too when no name
matches"): when a card verification form has no card kept and the names decide
none on the device, the names of the login item and of the account's card items
are sent to the model, and stay in the request log for a year. The question,
what is hidden in the names and when it is asked are in
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai).

- It is the only request that holds an item's name. The judge's request and the
  links still hold none.
- A card chosen so, or by its name on the device, becomes the login's two
  [links](#amendment-2026-12-25-card-links-used-after-a-login) without the
  person's confirmation, once the site took its values. They are the same links
  as a chosen card's: a later login's own detail fill uses them too, and a
  refusal removes them. They are written only while the login has no card link,
  and the device keeps that they came from a guess
  ([ADR 0035](0035-page-kinds-per-site.md#how-often-a-guess-is-made)).

## Amendment 2026-12-30: a field counts only with a value that gives the detail

My Digital Connect asked for the last four digits of the phone number, and the
login filled nothing
([#2545](https://github.com/risu729/pateat/issues/2545)). A field of the login
item named 「電話」 held a memo with a date instead of a number. By its name it
was a second candidate beside the identity's phone number, so no field was the
only one. Had it been the only one, digits of the memo would have been
submitted, as any text with four digits gave its last four. Decided 13 asks for
the only field that gives the detail, not the only one named so. An agent chose
these details, for a birth date or phone number without a usable link:

- **The value decides.** The login reads each candidate, as a fill would. A
  value gives the detail, gives none, or is unclear. Candidates that give none
  are left out. The login fills the one that is left, or the first of several
  that give the same date or digits. That last part is an agent's reading of
  decided 13, not the owner's words: the owner said "exactly one field", and
  several fields with the same value leave nothing to choose between.
- **An unclear value** may hold another value, so nothing is filled when one of
  several candidates has it. An only candidate with it is not filled either: the
  page is left to the person, and the popup offers the field, whose own **Fill**
  takes the last four digits as they are. Only when that candidate could not be
  read to choose it does the login enter the page first: a value that then gives
  nothing for sure ends the login `policy-changed` with `detail-unreadable`, as
  any unreadable value does, and the popup offers nothing.
- **A phone number** gives its digits only when it is complete and is the only
  number in the text beside dates and times. A Japanese number has 11 digits
  from 050 to 090 and else 10, starting with 0, or with +81 and perhaps the 0. A
  number of another country starts with + and has 10 to 15 digits. Digits of
  either width and the usual separators count: spaces, hyphens and other dashes,
  brackets and dots. It must also be the last number in the text, because the
  link that the login then keeps reads the last four digits of the whole text. A
  Japanese number has at most three groups, and its last one has 3, 4 or at
  least 7 digits, so a range of dates such as `01.04-30.06.24` is not one. A
  value of exactly four digits gives them only when the field's own name says
  that it holds the last four (下4桁, 下四桁, `last 4`, `last four` or `last-4`)
  and names no password, code or PIN. In any other field it is unclear, as it
  may be a PIN or a year.
- **None and unclear.** A phone field gives none only when nothing like a number
  is left without the dates and times, as for `2024年5月10日に変更`. Eight
  digits that read as a date, such as `20121231`, count as one, also where they
  are a phone number without its area code. Everything else is unclear, such as
  `下4桁 5678`, two numbers, a number without its area code or plus sign, or
  `03-1234-5678 (12)`. A text that is no date Pateat reads gives no birth date
  only when it has no digit, kanji number or era name, so `昭和55年4月1日` is
  unclear. The rule rejects some real numbers rather than submit a wrong one.
- **A candidate that cannot be read** may hold another value too, so none of
  several is filled then. A failed read is such a case. So is an item other than
  the login's with Bitwarden's re-prompt, on any site, unless the login holds
  the master password; none of the candidates is read then. An only candidate is
  read again for the fill, or asked for as before, and filled only when its
  value is clear, also after the master password. More than 20 candidates are
  not read, and none is filled.
- **Refused values.** Fields that give the same value are refused together. The
  field of a refused and removed link of a birth date or phone number is not
  filled unasked again in that browser session either, as a refused candidate is
  not. Before, the next login could submit the same value once more.
- **What is kept.** The login reads only the details whose inputs are writable,
  in the handler's order, until one can be filled. It keeps in memory which
  fields gave the detail, never a value, so the fill reads only its own field.
  No value is logged or sent.

A confirmed link still comes first for its detail. For that detail the login
reads no other field, and it takes the last four digits of the linked value as
before, whatever else the text holds, because the person chose the field. The
popup shows and fills the same digits. On a page that takes one of several
details, another detail without a link may still be read to choose its field.
Every other detail is unchanged: a member ID, a PIN and a card's details are
filled only from a confirmed link. A secret question's answer was too, until the
[next amendment](#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link).
The agent of a managed browser learns which detail Pateat cannot fill
([ADR 0093](0093-recludat-managed-vault.md#amendment-the-agent-learns-which-detail-is-missing-2026-12-30)).

## Amendment 2026-12-30: a secret answer and a whole phone number without a link

Two logins stopped at a question the vault could answer. A site asked a secret
question whose answer the login item holds
([#2558](https://github.com/risu729/pateat/issues/2558)), and another asked for
the account's whole phone number between the account's name and its password,
which was no detail Pateat knew
([#2560](https://github.com/risu729/pateat/issues/2560)). Both waited for a
person who was not there.

Decided by the owner (2026-12-30 06:04 UTC, on a card that asked whether Pateat
may fill and send these without asking): "Use the personal details item too".
The value of the login's own item is sent once: the field named as the question
on the page, or its phone field. Where the login item has no phone field, the
number of the personal details item is sent too. The owner accepts that a site
may then be given another number than the registered one. The last four digits
keep the
[rule above](#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail).

The rest was chosen by an agent.

**A secret question's answer.**

- Without a link, the login fills the login item's own Text or Hidden custom
  field whose name is the page's whole question, compared as a verification page
  compares it
  ([amendment](#amendment-2026-12-25-a-hidden-field-as-the-answer-on-a-verification-page)):
  whole names only, with the same few spellings read alike. A name that is part
  of the question, or a label such as 「秘密の質問」, answers nothing. The popup
  offers a field named in another of those spellings too.
- The question is what labels the answer's input (`aria-labelledby`, `<label>`
  or `aria-label`), else the text block right before the input or its
  placeholder. The answer's own label (「回答」, "Your answer") and a note on
  how to type are passed over on the way there, as is a hint that holds nothing
  but words for characters and lengths (「全角20文字以内」). A note that quotes
  something else than the answer's label or a button to press is not passed
  over, as it may quote the question. Brackets around a question
  (「母親の旧姓は？」) are left out of the comparison. Any other block is no
  question. Counting every block of the form, as the first version did, took a
  heading 「メールアドレス」 above another question for the question, and the
  item's field of that name would have gone in as the answer. A question that
  stands elsewhere, or is worded otherwise, leaves the page to the person. This
  holds for a verification page too.
- Exactly one field must be named so. A second one, also one that may not be
  used, leaves the page to the person, as the two may hold different answers.
- A link the person confirmed comes first. A field linked to a stored question
  answers that question alone. An answer never comes from an identity or a
  secure note.

**A whole phone number (`phone-number`).**

- The judge names it for the number the account already has, asked to confirm
  who signs in, never for one to add, change or send a code to.
- The login item's own phone fields are read first. When they give a number, no
  other item is read, as that is the number the site is most likely to know.
  Without one, the identities are read by the rule above: all of them must give
  the same number, and none may be unclear. A field that holds the last four
  digits, as its name says, gives no whole number. Secure notes are left out,
  since the owner named the login item and the personal details item only.
- The number must be complete by the same strict reading as above, also from a
  linked field, because a part of a number is no whole one.

**The number's country.** The worker gives the page the number with its
country's code, and the page's own document decides how it goes in, as only it
sees what stands beside the input:

- A select of calling codes that no other field parts from the input, or one of
  country names in one small box with it: the login chooses the number's country
  when exactly one option says it, then types the number without its code, with
  the leading 0 in Japan. The press of the button checks that the select still
  shows it. When something beside the input still names another country after
  the choice, nothing is typed. A code is read with its `+`, and a country by
  its name or flag, when most options have one. A code without the `+` (`81`,
  `0081`, `JP 81`) and an ISO 3166-1 code (`JP`, `JPN`) are read in the text or
  the value only when every option is one, since the same letters and numbers
  mean other things elsewhere. Numbers alone must all be calling codes in use,
  and hold `81`, or `1` beside a code that is no round number, so amounts, days
  and kinds of phone are none. A list named as a country code's, by its label,
  its `name` or `id`, or the text or a `+` right before it, needs only most
  options to be codes; when it can't be read, it counts as another country's
  sign. An option that is blank or only a line (`-----`) is left out of the
  count in every list, and says nothing when shown. So is a single option for
  the others (「その他」, "Other"), but when shown it counts as a country Pateat
  can't tell, whatever number is its value. A list of names in a row of its own,
  or labelled as the person's nationality or residence, may be another answer
  about the person, so Pateat chooses nothing in it and only reads the country
  it shows.
- Otherwise every sign of a country counts: a calling code or a country's name
  or flag in the input's label and description, in the text of its row and of
  the boxes around it, before or after the input; a code in another input of the
  form, also a locked one, or an empty input for a code; a button or list that
  opens countries; and a select of the form that shows another country. A `+`
  counts together with the digits that follow it in another element. A `+` right
  before the number's own input counts as a country Pateat can't tell. The
  browser's own country names are used, in English, Japanese and the page's
  language. The number goes in without its code only when all signs say its own
  country (`+81`, 「日本」). Pateat does not open a list that is no select.
- No sign at all: a number of Japan goes in without its code only on a Japanese
  page, or where the example in the input is such a number.
- Everywhere else, as with another country's sign, with two that differ, or with
  a list whose country Pateat can't surely choose, the number goes in with its
  code (`+81…`), if the input's length, pattern and keyboard allow it. Otherwise
  nothing is filled (`detail-unfit`, with `phone-country` as the cause).

Signs are read in the number's own form and in a bounded block around it:

- In the form: every element that no other writable input parts from the
  number's input, and all its text inputs and selects. A code by itself, with a
  country's name, flag or letters at most, counts anywhere there. A code or
  country within other text counts in the form's own text, in the boxes around
  the input, and in elements within three boxes of it.
- Beside the form: the up to three boxes around it that are below `<body>`. The
  reading of these stops before a box that holds another shown form. In the
  nearest box that shows anything but the form, all the signs above count. In
  the boxes further out only a code by itself, a code in an input and a select
  of calling codes do, as a site's header may name countries.
- In `<body>` itself, which is none of the three: always, however many boxes lie
  between it and the form and whatever forms these hold, but only the one text
  or element right before and the one right after the part of the page that
  holds the form, each only when it shows at most 40 characters and holds no
  form. They count as in a box further out, or as in the nearest box when no box
  between shows anything, whether or not that box is read.
- `<nav>`, `<footer>` and elements with their roles are left out when they stand
  directly in one of the boxes or in `<body>`.
- A whole phone number beside the form is the site's own and says nothing. A
  select beside the form is only read, never changed, as the form may not send
  it.
- Without a form, or for an input that stands outside the form it names, the
  whole page is read as a form is.

So a field with `+1` in that block, or with a country there that the page does
not say plainly, never gets a number of Japan without its code: it would be
another person's number. A code further away is not seen. A sign that has
nothing to do with the number, as a foreign support number in the same row,
costs a fill at most.

**Sent once.** A value the site refused is not sent again without the person:

- A refusal is what
  [Refused values](#refused-values) calls one: the page asks again, or the login
  is rejected. A login that ends without either sign says nothing about the
  value.
- Only the detail whose press was the last thing the login sent is refused
  (`lastPressed`). A site that went on to the next step took the value: a wrong
  password after an accepted phone number refuses the password alone. Refusing
  every detail of the login, as before, would have stopped each later login at
  the phone number, on every device. This holds for every detail, linked or not.
- A value sent without a link is refused too when its page still stands after
  its press, once that press is waited for no more (two minutes). The page may
  have asked again in place, where no new document tells. A press left to the
  person under a CAPTCHA may have sent nothing, so it refuses nothing.
- What a login answered is kept across its documents, so a second question on
  the next page is a new question and no refusal of the first answer. For an
  answer sent for a field's whole name, the page's question is compared with
  whole names first, then with questions the person confirmed, and with nothing
  else. A link's answer compares confirmed questions first, then whole names; a
  name merely contained in the text counts only once the linked one is gone from
  it. Taking contained names first let a field 「メールアドレス」, named as the
  page's heading, pass for a new question, and the refused answer was sent again
  by the next login.
- The refusal is kept in the owner's settings (`refusedDetailValues`), written
  with the cause `detail-refused`. They sync, so a browser that starts empty for
  each task knows of it too. A recipe could not hold it: recipes are shared and
  hold nothing about an account.
- An entry holds the site's origin, the vault account and login item, the kind
  of detail, the item and field that gave the value, that item's revision date,
  and when it was refused. It holds no value, no hash of one and no question. A
  custom field is named by its place in the item, not by its name, because the
  name is the question.
- Nothing refused in a private window is written to the settings, as they sync:
  neither the value's entry nor the removal of a link. The browser session keeps
  it instead, so no login sends the value again until the browser closes.
- It counts while the item is unchanged. Saving the item in Bitwarden lifts it,
  as the field may hold another value then. So does a link to the field that the
  person confirms from the popup. At most 50 entries are kept, the newest.
- A version that does not know `refusedDetailValues` or a `phone-number` link
  refuses the whole settings response that holds one (0.9.4 does), so its
  settings stop syncing. There is no fallback for it, as nothing is kept
  compatible before 1.0
  ([compatibility before 1.0](../development.md#compatibility-before-10)): all
  devices, and the managed browser's build, must be updated together.
- While the settings cannot be written, the browser session keeps the refusal,
  and the write is tried again when a login ends.
- The field is not saved as a link. Nobody chose it, and a phone field added to
  the login item later must win over an identity.
- A confirmed link that the site refuses is removed as before, and its value is
  kept as refused too. Without that, the field's name would send it once more.

**Nothing to send.** The page is left to the person at once, as before. The
agent of a managed browser is told which detail is missing, also when a value
was refused or fits no input
([ADR 0093](0093-recludat-managed-vault.md#amendment-the-agent-learns-which-detail-is-missing-2026-12-30)),
and does not wait out the login. The login stays watched, so it still sees a
person's answer, in the owner's Chrome as in a managed browser.

**The step after it.** A detail's page may come before a step of the recipe, as
the phone number before the password. When both are on one path, the login goes
on once the next step's fields appear that were not usable before the press, as
it does after a recipe's own advance.

**Limits.** A phone number split over several inputs is no detail: Pateat fills
none of them and leaves the page to the person. A country list that is no select
is not opened, so its input gets the number with the code. A country said only
by a picture without a name, or in a language other than English, Japanese and
the page's own, is not read. The judge's new wording has not been measured with
a paid run.

## Amendment 2026-12-31: the login item's own field goes first

Implemented; synthetic tests only.

The owner decided on 2026-12-31 (04:32 and 04:34 UTC) where personal details
come from: the one item that keeps them together, the identity, and not a field
in every login item. But some sites were registered with another birth date. So
**a birth date field in the login item goes first**, whatever the identity
holds.

Until now a login without a confirmed link filled nothing when the two differed
([amendment of 2026-12-30](#amendment-2026-12-30-a-field-counts-only-with-a-value-that-gives-the-detail)).
Now, once a field of the login item gives the detail, the other items are not
asked:

- The order is a confirmed link, then the login item's own field, then the
  identities and secure notes, whose values must still agree.
- The rule of 2026-12-30 still decides whether a field gives the detail. When
  two fields of the login item disagree, or one of them is unclear, nothing is
  filled. When none of them gives it, the other items decide as before.
- A refused value stays refused: an identity's field that the site refused and
  that holds the login item's value keeps that value from being sent again.
- An identity with Bitwarden's re-prompt no longer holds up a login whose own
  item gives the detail, as it is not read.

An agent applied the same rule to the last four digits of a phone number
(`phone-last-4`), so that all three details follow one rule: a whole phone
number was already taken from the login item first. A phone field in a login
item is that site's number for the same reason. The owner has not confirmed this
part.

## Amendment 2027-01-01: Fill goes on with the login

Implemented; synthetic tests only.

EPOS Net asks for a card's security code after the password. No card was chosen
for it yet, so the login left the page to the person. The owner chose the card
in the popup and pressed **Fill**; the code went in, and nothing else happened.
The owner said (2027-01-01, 09:51 UTC): "I think it should press Next, but it
stopped." That was this ADR's own rule, not a decision of the owner's: **Fill**
left the button to the person so that they could check the value.

But the person has just chosen the field, mostly with its value or the item's
name in view, and the next login fills and presses by itself. So **Fill** now
presses the page's button too, the one the login would have pressed:

- **Once per Fill.** A page that shows again after the press, as after a refused
  value, is not pressed again in that login: the next press needs another
  **Fill** or the person. The choice is saved only once the login signed in. The
  press is no step of the login, which reads the next page as after a person's
  own press, except that the press does not count as the person's own step
  ([ADR 0034](0034-answer-page-passkey-requests.md)).
- **Also after the login stopped waiting.** A login waits ten minutes for the
  person. At EPOS Net the **Fill** came after that. The popup still offers the
  field while the page shows, so the press does not depend on the wait, and the
  next page is read, and the choice saved, as before
  ([ADR 0027](0027-per-account-login-routes.md)).
- **Only when the page needs nothing more.** The button stays the person's, with
  the value filled, when another detail of the page still waits for a value (an
  empty input that no unchecked radio button would choose), when the page
  changed or emptied what was filled, marks it as wrong, shows a new password
  input, another account or a CAPTCHA that is not solved, or when the button
  stays disabled. A page that sends its form itself is not pressed as well, and
  a button that could be pressed and was then disabled is left alone, as the
  page may have sent the value by a request of its own.
- **The choice is kept right before the press**, since the page may be gone
  before it can answer. Settings, vault, page and the form's destinations are
  checked again then, as before the typing.
- The popup says "Filled and sent", or as before "Filled. Check it and submit
  the form". The log has `detail-pressed` or `detail-not-pressed` with the
  reason, and the second is sent to the service
  ([ADR 0066](0066-problem-lines-sent-to-the-service.md)).

**Unchanged.** Pages after a login
([ADR 0035](0035-page-kinds-per-site.md)) and logins that only fill get no press
from this.

**Limits.**

- A **Fill** of a field that is already linked, as one whose item waited for the
  master password, is pressed too, and its link stays when the site refuses the
  value: only a handler that the login itself entered removes a link.
- When the site refuses the chosen value and the person then signs in with
  another one they typed, the first choice is saved, as before this amendment.
  The next login sends it once, and its refusal removes it.
- A page that sends the value by itself at the last character is pressed too
  when nothing tells of it: a request of its own while the button stays enabled,
  or a script's `form.submit()` into another frame or tab.

## Amendment 2027-01-01: A login goes on after its own master password question

Implemented; synthetic tests only.

A login that stopped at a `detail` page because the linked item waits for the
master password (`detail-reprompt`) asked for it, filled the value and left the
button to the person. So the login still stopped there, which the owner had just
called wrong for **Fill** (2027-01-01, 09:51 UTC, above). Here the person chose
nothing on the page: the value comes from a link an earlier login confirmed, or
from the only field that gives it, and a login that already held the password
fills and presses it without a word.

So once the vault takes the password, the login, which watches the page
meanwhile, enters that `detail` handler, as a watched login enters a `totp`
handler ([ADR 0027](0027-per-account-login-routes.md)), and runs its steps:

- The page, the item, the link and the input are checked again, the value is
  read only then, and the login presses the page's button once.
- A page that shows again after the press is left to the person, and the link is
  removed, as for any linked value. A value that turns out not to give the
  detail for sure is not filled, and the page stays the person's
  (`detail-unlinked`).
- It is entered from the login's own loop, never beside another step of it.
- The popup no longer offers the page's fields from then on. When the person
  pressed the popup's **Fill** for that page while the window asked, that
  stands, also when it failed: the login then fills and presses nothing there,
  as one page would otherwise get two values.
- A value the person typed into the input meanwhile is replaced, as before, and
  is now sent too: they gave the master password for the linked one.

**Limits.** A login that no longer waits for the person when the password is
given, ten minutes after it stopped, that has no step left in its budget, that
only fills, or whose page is in a frame or on another origin than its recipe's,
fills the value as before and leaves the button to the person. A worker that
restarts while the window asks forgets the question, as before; the popup's
**Fill** asks again.

## Amendment 2027-01-02: a card detail lists up to 100 cards

The owner decided on 2027-01-02 at 16:09 UTC that a card detail's list holds up
to 100 cards, as many as a payment form's card section. Other details keep 20.
On EPOS Net, the line showed that the list had left out the cards past the first
20: `listed=20 noValue=2 more=23`, so 43 cards could give the code. The card
guess still reads the number and brand of the first 20 only.

## Amendment 2027-01-02: which card names point at the page

The owner chose on 2027-01-02 at 16:19 UTC, and asked at 16:20 UTC, that a
card's name points at the page as step 2 of
[Guess, propose, confirm](#guess-propose-confirm) now says:

- **No generic words.** The words of an item's name are read as the card
  verification form reads a card's name (`namingWords` in `card-name.ts`):
  without words such as "card", "net" or "カード", card network names, grades
  such as "Gold", and words that say too little alone. Before, a card named
  "Example Card" pointed at every host with "card" in it, so on EPOS Net's
  `www.eposcard.co.jp` every such card came before the issuer's own and out of
  the 20 cards the guess reads.
- **The login item's name.** A word of the login item's name, which the owner
  wrote, in a card's name points at the page too: a login item "Zentora Net"
  points at a card "Zentora Gold". A word of kana or kanji is found inside the
  card's name, since such a name is written without spaces ("ゼントラゴールド"),
  with katakana and hiragana alike; a Latin word only as a whole word. A word
  needs three characters, or two kanji, so "W" in "JCB CARD W" points at
  nothing.
- **Not a part of the title.** The page writes its title, so only the whole name
  in the title counts, as before. A page could otherwise choose which card is
  selected by writing an issuer's name.
- **A tie selects none.** When the names point at several cards alike and the
  page's last digits or brand decide nothing, no card is selected.
  The page may ask for any of them, and **Fill** sends the value and presses the
  page's button in one click.

Kana are not read as Latin letters, so "エポス" never matches a host
`eposcard`, nor a Latin login item name "EPOS Net". The login item's name covers
that case only when it writes the issuer's name as the card's name does.
