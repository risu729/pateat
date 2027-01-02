# ADR 0092: Codes and sign-in links sent to the person, through fumi

Status: accepted by the owner on 2026-12-11. The owner asked for email codes,
SMS codes and sign-in links through fumi, the owner's mail and SMS archive
([risu729/fumi](https://github.com/risu729/fumi)), at 02:23 UTC; said at 03:35
UTC that fumi extracts the codes, so the owner can also see them from a mail
client; chose the held HTTP request over a WebSocket at 04:41 UTC after a
comparison that included Durable Object billing; and answered the design's three
questions at 04:51 to 04:54 UTC (both the second factor and the email-only
sign-in, in that order; the SMS check below; only the site's domain reaches the
service). The design was reviewed against the code by another AI before the
owner's questions. Delivery 2 is implemented and tested with synthetic offers
only: `CodeWaits` and its routes, under `/v1/code-waits` beside the other device
routes rather than `/api/code-waits`
([API](../../services/api/README.md#codes-and-links-sent-to-the-person)).
Delivery 3 is implemented and tested with unit tests against a fake service
only, not yet used by any login: registering, holding, acknowledging and
removing a wait with its key
([architecture](../architecture.md#minimal-service)). Delivery 4 is implemented
and tested with synthetic offers and unit tests only: the synced owner list
`codeSenders` (each entry with the instant it was learned, `learnedAt`, which
decides the oldest), its merge between devices, and a wait's `senders`, which
the matcher reads in place of the sender arguments `offer()` took before;
`offer()` now takes only the source. Nothing learns a sender yet (delivery 6),
and no login registers a wait. Delivery 5 is implemented and tested with
synthetic fumi offers and faked models only: the `FumiOffer` entrypoint with
fumi's `offer()`, `receipt()` and `manifest()`, and the model check
([API](../../services/api/README.md#fumioffer)), with the choices listed in
[delivery 5](#delivery-5-fumioffer). It takes nothing until the owner sets the
optional secret `FUMI_OWNER_ID` to their owner ID (releases do not need it) and
fumi's owner deploys fumi's side of fumi's ADR 0014 and adopts Pateat's
manifest; no real mail, SMS or model has reached it. Delivery 6 is implemented
and tested with synthetic pages, unit tests and a fake service only: the judge's
`sent-code` handler, the login that registers its wait, types the code and
learns the sender of a code the model matched once the login completes straight
from that code's submission, with the choices listed in
[delivery 6](#delivery-6-the-sent-code-handler); no real site, mail, SMS or
model has been used with it. Delivery 7 is implemented and tested with synthetic
statuses, unit tests and a fake service only: the badge and popup of a wait, the
popup's stop of it, and the notice of a code that came and was not typed, with
the choices listed in [delivery 7](#delivery-7-the-badge-and-popup). Delivery 8
is implemented and tested with synthetic pages, unit tests and a fake service
only: the `sent` route, generation of its first step, the judge's `link` and the
opening of a sign-in link in the login's tab, with the choices listed in
[delivery 8](#delivery-8-the-sent-route-and-the-link-page). Delivery 9 is
implemented and tested with synthetic offers and pages, faked models, unit tests
and a fake service only: codes with letters and learned keywords (owner, 10:50
UTC, below), with the choices listed in
[delivery 9](#delivery-9-codes-with-letters-and-learned-keywords). With it every
delivery is implemented; none has been used with real mail, SMS, a real site or
a real model, and none takes a real code or link until fumi's side is live and
the owner sets `FUMI_OWNER_ID`. Both happened on 2026-12-11: fumi adopted
Pateat's manifest in production at 15:21 UTC, and `FUMI_OWNER_ID` was set to the
owner's ID at 15:34 UTC (owner, 15:33 UTC); the first real offers answered
`not_applicable`, as no wait was live.

At 05:42 UTC the owner chose how mail from a domain other than the site's is
matched (such as `anthropic.com` mail for `claude.ai`): its codes go to the same
model check as SMS, a sender that gave a working code is learned for the site,
links come only from the site's own or a learned domain, and there is no
settings screen for any of it. The owner asked at 05:43 UTC for no manual
setting where a model can judge instead, because the settings pages have grown
too many.

At 10:50 UTC the owner decided:

> Do it even when letters are mixed in. And so the AI check does not have to be
> repeated every time, record an association by keywords in the mail and the
> like.

So a code with letters is typed too, replacing delivery 5's choice of
digits only, and the model check's `yes` also names the words of the mail or SMS
that name the site, which are learned for the site like its sender, so a later
source that holds one matches without a model call
([learned senders and keywords](#learned-senders-and-keywords)).

Amended on 2026-12-24 (owner, 14:37 UTC,
[#2049](https://github.com/risu729/pateat/issues/2049)): a page that tells the
person to open a mailed link is a `link` page also when it shows an input for a
code the opened link shows, and a `link` page needs the route's inputs hidden or
gone, not only disabled; see
[the amendment below](#amendment-2026-12-24-a-link-page-that-also-takes-a-code).

Amended on 2026-12-24 (owner, 14:37 UTC,
[#2049](https://github.com/risu729/pateat/issues/2049)): a sign-in link to the
site in mail of another domain is offered in the popup and opened when the
person presses, and a sender can be set to always open for the site, which the
settings page lists and removes. This changes "a link never does" (teach a
sender) and "no settings page" below, for links only; see
[the amendment below](#amendment-2026-12-24-a-sign-in-link-from-another-domain).

Amended on 2026-12-25 (chosen by an agent, what it sends by the owner,
[#2327](https://github.com/risu729/pateat/issues/2327)): a password login on a
recipe without a code page registers its wait beside its last click that
submits, so the first code of a site is typed too. This replaces "a code that
arrived earlier is the person's that time"; see
[the amendment below](#amendment-2026-12-25-the-first-code-page-of-a-site).
On a route that submits nothing, its last step that advances takes that click's
place, as
[another amendment](#amendment-2026-12-25-a-route-that-submits-nothing) says.
Since 2026-12-26 (owner, 09:21 UTC) the wait starts at the login's first click
that goes to the site; see
[the amendment below](#amendment-2026-12-26-a-login-waits-from-its-first-click).

Amended on 2026-12-25 (asked for by the owner, 06:23 UTC, conditions chosen by
an agent, [#2049](https://github.com/risu729/pateat/issues/2049)): a sign-in
link in mail of another domain opens without a press when the sign-in page's own
terms links name that domain as the site's operator; see
[the amendment below](#amendment-2026-12-25-a-link-from-the-sites-operator).

Amended on 2026-12-25 (approved by the owner, 05:07 UTC, details chosen by an
agent): the `sent` route also starts on a first page that asks for the username
alone and only goes on, whose button is not known to send anything; see
[the amendment below](#amendment-2026-12-25-a-first-page-that-only-goes-on). The
pages after it, which choose the mail and send the code, follow in
[another amendment](#amendment-2026-12-25-a-choice-of-method-and-a-button-that-sends).

Amended on 2026-12-25 (owner, 09:12 UTC, wording and bounds chosen by an agent):
on a code's page that asks whether the site should know this browser again,
Pateat chooses the option that declines and submits the code; see
[the amendment below](#amendment-2026-12-25-a-choice-to-register-this-browser).

Amended on 2026-12-25 (by an agent): a login of an item with a password, on a
site whose login page asks for the username alone, also opens the mailed link;
see
[the amendment below](#amendment-2026-12-25-a-mailed-link-for-an-item-with-a-password).

Amended on 2026-12-25 (owner, 12:08 UTC, conditions chosen by an agent): a code
that a page asks for after the login gets a wait that belongs to no login; see
[the amendment below](#amendment-2026-12-25-a-wait-that-belongs-to-no-login).

Amended on 2026-12-25 (owner, 11:59 UTC, details chosen by an agent,
[#2343](https://github.com/risu729/pateat/issues/2343)): on a page that takes
the code itself and sends it only once its own button is pressed, Pateat presses
that button once, then types and submits the code; see
[the amendment below](#amendment-2026-12-25-a-send-button-beside-the-codes-input).

Amended on 2026-12-25 (by an agent, not confirmed by the owner,
[#2063](https://github.com/risu729/pateat/issues/2063)): a code page that opens
directly registers its wait as soon as it shows, and such a wait also takes a
code received since the page was requested, at most 30 seconds before; see
[the amendment below](#amendment-2026-12-25-a-code-sent-before-its-wait).

Amended on 2026-12-26 (by an agent): a page of a mailed link with a code input
the judge does not name stays a `link` page; see
[the amendment of 2026-12-24](#amendment-2026-12-24-a-link-page-that-also-takes-a-code).

Amended on 2026-12-26 (by an agent): a login of an item with a passkey and no
password also opens the mailed link; see
[the amendment below](#amendment-2026-12-26-a-mailed-link-for-an-item-with-a-passkey-alone).

Amended on 2026-12-26 by
[ADR 0027](0027-per-account-login-routes.md#amendment-2026-12-26-a-tel-input-longer-than-a-code)
(by an agent): a tel input with a `maxlength` over 10 is treated as one without
a `maxlength`.

Amended on 2026-12-30 (owner, 06:04 UTC, details chosen by an agent): where a
page offers one address and one phone for the code, by radio buttons or as
buttons of their own, the login chooses the mail and takes the code from a mail
alone; see
[the amendment below](#amendment-2026-12-30-an-address-beside-a-phone).

Amended on 2026-12-31 (owner, 13:14 UTC, conditions chosen by an agent): once
the pictures or checkboxes that a mail names are chosen, Pateat may press the
button that sends them, once; see
[the amendment below](#amendment-2026-12-31-the-button-after-the-pictures-that-a-mail-names).

Amends [ADR 0027](0027-per-account-login-routes.md) (a `sent-code` handler
beside `totp`, and a `sent` route after `password`), its
[amendment of 2026-11-17](0027-per-account-login-routes.md#amendment-2026-11-17-where-a-code-comes-from)
(a code page that says its code was sent is no longer only the person's), and
[ADR 0018](0018-recipe-generation-route.md) (generation learns the email-only
first step). Implements the
[phase 4](../plan.md#phase-4-issues-and-work-as-needed) item on signing in with
a code or link sent by email, extended to SMS.

Amended on 2027-01-02 (chosen by an agent): a page whose button alone says where
it sends the code, as "Email code to p\*\*\*@example.com", has that button
pressed. Implemented; synthetic tests only. See
[the amendment below](#amendment-2027-01-02-a-button-that-says-where-it-sends-the-code).

Date: 2026-12-11

## Context

- The judge answers a code page with `code: {field, submit, source}`, `source`
  one of `authenticator-app`, `sms`, `email`, `other` and `unknown`
  (`packages/inference/src/completion.ts`). `sms` and `email` are dropped by
  `totpCode()` as `source-sms` and `source-email`, and the login ends
  `challenge`.
- The extension reads a code page's words: `codeFieldSource(field)` is `sent`
  when they say the code was sent, and the `totp` handler is never entered there
  (`code-sent`, [#1659](https://github.com/risu729/pateat/pull/1659)). A watched
  code page that names no authenticator app is not judged (`code-unnamed`), so
  `sms` and `email` come only from the first, unwatched judgement.
- Sites where the person signs in with only a code or link sent by email
  (Claude, Tailscale, Zenn, Vercel) see Pateat do nothing; an item with neither
  a password nor a passkey ends `no-route`.
- Since 2026-12-10, fumi keeps every mail the owner receives (Email Routing, and
  mail delivered straight to Gmail through Gmail's forwarding) and every SMS the
  owner's phone receives. Its owner offer protocol (`docs/plugins.md` there)
  offers a source to a Worker over a Service Binding: `offer()` answers
  `handled` once it claims the source, or `not_applicable`, and `receipt()`
  answers a repeated operation with its earlier result. An offer is made once: a
  source declined is never offered again. Kogane's OTP owner already uses it. On
  fumi main `5321ac5` an SMS is never offered to an owner, only one RPC owner
  can be bound, owner rules see only `subject`, `from`, `to` and
  `hasAttachments`, and an offer carries no extracted code or link.
- The extension reaches the service only through `fetch` with
  `Authorization: Bearer`; the service has no Durable Object. Chrome stops an
  extension service worker whose `fetch()` response takes more than 30 seconds.
- Vault values, usernames included, never reach the service
  ([architecture](../architecture.md)).

## Decision

### Flow

```text
site ──mail/SMS──▶ fumi (archive, extraction)
                      │ Service Binding RPC: FumiOffer.offer(request), after Kogane
                      ▼
          pateat-api Durable Object CodeWaits (one per owner)
                      ▲ POST   /v1/code-waits            register a wait
                      │ GET    /v1/code-waits/<id>       held at most 25 s
                      │ POST   /v1/code-waits/<id>/ack   received
                      │ DELETE /v1/code-waits/<id>       the login ended
              extension (the login's tab)
```

1. The extension registers one wait for a login (below) and gets its `id`.
2. fumi receives a mail or SMS, extracts its codes and links, and offers it.
3. `CodeWaits` claims it (`handled`) when exactly one wait matches
   ([matching](#matching)), and answers `not_applicable` otherwise.
4. The extension holds `GET /v1/code-waits/<id>`. The object answers at once
   when it holds the wait's code or link, else when one arrives, and after 25
   seconds with `{"status":"waiting"}`, upon which the extension asks again at
   once. The held request is the signal; 25 seconds only keeps each request
   under Chrome's 30-second bound ([ADR 0082](0082-waits-on-signals.md)).
5. The extension types the code or opens the link, then sends `ack`, and the
   object forgets the value.

The held request was chosen over a WebSocket (owner, 04:41 UTC): both cost
almost nothing (a held request bills the object's 128 MB for the whole wait, 7.5
GB-s for 60 seconds; ten such waits a day are 0.6% of the paid plan's monthly
400,000 GB-s), and the held request keeps the existing `Bearer` authentication,
which a browser WebSocket cannot send as a header.

### A wait

What the extension sends:

```json
{
  "site": "luma.com",
  "title": "Luma - Sign in",
  "channel": "email",
  "kind": "code",
  "codeLength": 6,
  "publicKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }
}
```

The object adds `id`, `since` (its own clock at registration) and `expires`
(`since` plus ten minutes).

- `site` is the page's registrable domain, by the Public Suffix List with its
  private section (`foo.vercel.app` is its own site). `title` is the page's
  title. Neither is a vault value. The username, the account's address and the
  item's URIs are not sent (owner, 04:53 UTC): the object returns the source's
  recipient with the value, and the extension compares it with the item's
  username on the device; on a mismatch it types nothing and the login ends
  `challenge`.
- `channel` is `any` for a recipe with a code page, whatever `source` the judge
  read there, and `email` or `sms` only after a choice Pateat makes itself
  ([amendment of 2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed)).
- `kind` is `code` or `link`, or `any` for a `sent` login that does not yet know
  which its next page asks for
  ([delivery 8](#delivery-8-the-sent-route-and-the-link-page)). `codeLength` is
  the code input's `maxlength`, or the number of one-character inputs, when the
  page gives one; it counts a code's letters and digits alike.
- `publicKey` is a key the extension makes for this wait only. The object stores
  a code or link only encrypted to it, because a SQLite-backed Durable Object
  can be restored to a point up to 30 days back.
- `expires` bounds the wait; on it the login ends `challenge` and the person
  goes on. A wait is removed when its login ends, and in any case on expiry.

When it is registered: fumi offers a source once, so a code that arrives before
its wait exists is lost to Pateat. On a path whose recipe holds a `sent-code`
handler, the wait is registered just before the click that leads to it: the
route's last click that submits, such as the password's, or its last one that
goes on when it submits nothing
([amendment of 2026-12-25](#amendment-2026-12-25-a-route-that-submits-nothing)).
Beside each other click of a password login that goes to the site one is
registered too, without holding the click, as any may lead to such a page
([amendment of 2026-12-26](#amendment-2026-12-26-a-login-waits-from-its-first-click)).

### Matching

`CodeWaits` claims a source only when exactly one wait matches all of:

- fumi's receive time is at or after `since` and before `expires`; a source
  without one matches nothing.
- **Mail**, by the authenticated domain fumi offers (the From domain Cloudflare
  authenticated: DMARC passed, or the domain publishes no DMARC record and a
  DKIM signature of it or a parent passed), in this order (owner, 05:42 UTC).
  Mail that passed nothing matches nothing.
  1. The domain has the wait's `site` as its registrable domain.
  2. The domain is a learned sender of the wait (below).
  3. For a `code` wait only, the sender or subject holds a learned keyword of
     the wait (below; owner, 10:50 UTC). A mail's text is not read for one: any
     mail may quote a name there, and a sender that gave a working code is
     learned anyway.
  4. Otherwise, for a `code` wait only, the same model check as step 4 of SMS,
     with the domain as the sender and the subject and text masked the same way.
- **SMS**, whose sender is only what the phone reported, in this order (owner,
  04:52 to 04:54 UTC: match mechanically where possible, else let an AI judge
  whether the bank or service the text names is the site):
  1. The text holds the site's registrable domain, as a WebOTP line
     `@luma.com #123456` or a URL or domain in the text. When the text has a
     WebOTP line, only that line counts: a WebOTP line for another host matches
     nothing.
  2. The sender is a learned sender of the wait (below).
  3. The sender or text holds a learned keyword of the wait (below; owner, 10:50
     UTC).
  4. Otherwise the service asks a model whether the text's sender names the
     site: the site, the title, the sender and the text with every code and link
     replaced by `[code]` and `[link]`; the answer is `yes`, `no` or `unclear`,
     and only `yes` matches. Clef answers first and Claude when Clef does not
     answer `yes` ([ADR 0083](0083-clef-first-for-sign-in-forms.md);
     [amendment of 2026-12-24](#amendment-2026-12-24-only-clefs-yes-decides)).
     With `yes` Claude also quotes up to three words of what it read that name
     the site, which the extension learns as keywords; Clef's yes-or-no answer
     names none. So while the wait's site has no learned keyword on the source's
     channel, Claude is asked beside Clef, at the same time and in the same
     budget: Clef's `yes` decides, and takes Claude's keywords only when Claude
     also answered `yes` in time; without it that Claude call decides, with no
     second one unless it found no free slot. Once the site has a keyword on the
     channel, Clef is asked alone first, as before. fumi waits at most 5,000 ms
     for an offer, so the models get at most 3,500 ms; past that the source does
     not match in fumi's answer
     ([amendment of 2026-12-31](#amendment-2026-12-31-a-model-check-that-answers-late)).
     The inference log keeps each call's answer and how many keywords
     came, never the text or a keyword.
- **Code**: exactly one code of `codeLength` characters when the wait has one; a
  code is 4 to 10 letters and digits (owner, 10:50 UTC).
- **Link**: a `link` wait, mail that passed step 1 or 2 of the mail check, and
  exactly one https link whose host has the wait's `site` or a learned `email`
  sender as its registrable domain. A link is never matched by a learned keyword
  or the model: opening it signs in, a keyword is only a word any mail may hold,
  and the model sees only masked text. An `any` wait takes the source's one code
  and its one link together, each by its own rule, so a source that matched only
  through a keyword or the model gives it the code alone. Mail of another domain
  is offered to the person instead, and its link matches when they chose to
  always open that sender's
  ([amendment of 2026-12-24](#amendment-2026-12-24-a-sign-in-link-from-another-domain)).

Otherwise:

- Two or more waits match: none is given the source (`not_applicable`), and each
  held request answers `{"status":"ambiguous"}`, so both logins end `challenge`
  at once.
- A source matches a wait that was already given one (a resend, or another link
  from the same site): it is claimed, the wait is spoiled, and its login ends
  `challenge`. A later source for a spoiled or ambiguous wait is not claimed, so
  fumi still notifies the person of it. A value that cannot be encrypted spoils
  its wait and is not claimed.
- The same `operationId` and `requestSha256` again: the earlier result, not a
  new match. Results (`handled` or `not_applicable` only) are kept for seven
  days. `retryable_error` never means "later".

`FumiOffer` answers only fumi's Worker, and gives its offers to `CodeWaits` only
while the optional private secret `FUMI_OWNER_ID` names the owner of one.
`CodeWaits` and `/v1/code-waits` do not depend on fumi.

### Learned senders and keywords

When a login completes after Pateat typed a code that matched through the model
check, the extension adds the source's channel and sender, and the keywords the
model named the site by (owner, 10:50 UTC), to the owner's synced settings for
that site, and later sources from that sender, or holding one of those keywords,
match without a model call:

```json
{ "codeSenders": [
  { "site": "claude.ai", "channel": "email", "sender": "anthropic.com",
    "learnedAt": "2026-12-11T06:00:00.000Z" },
  { "site": "smbc.co.jp", "channel": "sms", "sender": "SMBC",
    "learnedAt": "2026-12-11T06:05:00.000Z" },
  { "site": "smbc.co.jp", "channel": "sms", "keyword": "三井住友銀行",
    "learnedAt": "2026-12-11T06:05:00.000Z" }
] }
```

- A wait sends its site's learned senders and keywords with it, at most 20 of
  each kind and channel, the newest learned; they are settings the service
  already holds, not vault values:

  ```json
  { "senders": { "email": ["anthropic.com"], "sms": [],
                 "keywords": { "email": [], "sms": ["三井住友銀行"] } } }
  ```

- Only a code learns a sender or keyword, and only one that matched through the
  model; a link never does. A sender whose links always open is a separate list
  that only the person's press adds to
  ([amendment of 2026-12-24](#amendment-2026-12-24-a-sign-in-link-from-another-domain)).

- A keyword is a word or name that Claude quoted with its `yes`, kept only when
  it is found as a whole word in the masked sender or subject of a mail, or the
  masked sender or first line of an SMS (where a bracketed header such as
  `【三井住友銀行】` stands); has 3 to 40 characters (2 in Chinese, Japanese or
  Korean writing); holds a letter and no `[code]` or `[link]`; is shaped like a
  name (an upper-case Latin letter, a digit, a dot inside, or another writing
  than Latin, so never a word in lower-case Latin letters alone); and is not a
  generic word of a stop list (`code`, `verification`, `password`, `Your`,
  `Minutes`, `Do not share`, `Google Play`, `ログイン`, `認証`, `コード` and the
  like). It matches a later source of the same channel whose masked sender or
  subject (mail) or sender or text (SMS) holds it, after NFKC and ignoring
  letter case, as a whole word: whitespace, punctuation (the dot of a domain
  included), brackets such as `【】「」『』（）[]` and Hiragana end a word,
  while Han, Katakana, other letters and digits carry it on, for a keyword of
  any writing. So `SMBC` is in `【SMBC】`, `SMBCからのお知らせ` and `smbc.co.jp`
  but not in `【SMBC日興証券】`, and `楽天` is not in `【楽天銀行】`.

- They merge between devices entry by entry like the other synced lists
  ([ADR 0076](0076-settings-profiles-delivered.md)). The list holds at most 300
  entries and 32 KiB of JSON; past that the oldest learned entry goes.

- No settings page shows or edits them (owner, 05:43 UTC; the senders whose
  links always open do have one,
  [amendment of 2026-12-24](#amendment-2026-12-24-a-sign-in-link-from-another-domain)).
  A wrong one lets that sender's codes, or codes of mail and SMS holding that
  keyword, skip the model for that site, and a wrong sender's mail's links
  match; the recipient check on the device and the one-wait rule still hold.

### The `sent-code` handler

A judged code page whose `source` is `sms` or `email` gives a `sent-code`
handler (`field`, `submit`, `channel`) instead of a dropped `totp`, kept under
the judgement's `sent` code source. It is entered on its path and field like
`totp`, and only while `codeFieldSource(field)` is `sent`, so a site whose
emailed-code page and authenticator page share a path and input (Luma) never
enters the wrong one. Entered, it waits, types the code and presses `submit`. A
wrong code that returns the page ends `challenge`, as with a TOTP. When the
person types into the code input during the wait, the wait is removed and the
input left to the person; its value is not read
([#932](https://github.com/risu729/pateat/issues/932)).

### The `sent` route

An item with a username and neither a password nor a passkey gets the route
`sent`, tried last (passkey, SSO, password, `sent`). Generation learns the first
step: the username and the button that sends the code or link ("Continue with
email"), or takes a Continue that only goes on
([amendment of 2026-12-25](#amendment-2026-12-25-a-first-page-that-only-goes-on)).
The wait is registered just before that press. Each press makes the
site send a mail, so this route starts only in a new login, including an
automatic re-login after a logout
([ADR 0062](0062-log-in-again-after-a-logout.md); amendment of 2026-12-20,
owner); it runs in a background tab as in a shown one (amendment of 2026-12-18,
owner). The next page is a `sent-code` page, or a page that only says a link was
sent, which the judge answers with the new `link` (a challenge with no input). A
link that arrives is opened in the login's tab (`chrome.tabs.update`); nothing
is pressed on the page it opens, whose state is read as after any move
([ADR 0029](0029-local-sign-in-state.md)).

### What the person sees

During a wait the badge and the popup say what is awaited ("Waiting for the code
sent by email, 9 minutes left") and the popup can stop it. A source that was
claimed but not used (wrong shape, other recipient, tab closed, spoiled wait)
makes the popup say that a code arrived and was not typed, because fumi does not
notify a claimed source as it does others. Whether the popup shows the code
itself is not decided.

## Consequences

- Codes and links pass through the service only as values encrypted to the
  extension's wait key, and are never written to D1, the logs, a judgement or
  the inference log. fumi itself keeps the mail and the SMS.
- A login whose code arrives before its wait still needs the person; since the
  [amendment of 2026-12-25](#amendment-2026-12-25-the-first-code-page-of-a-site)
  the first login on a site has its wait in time.
- SMS that name the site only in words, and mail from another domain, cost one
  model check each while a wait runs, until a working code teaches Pateat the
  sender or a keyword that names the site. While the site has no learned keyword
  on the source's channel, the check asks Claude beside Clef, so a source Clef
  is sure of costs one Claude call more than Clef alone, until the site and
  channel have a keyword. Keywords are learned from a code the check matched,
  Clef's sure `yes` included, when Claude beside it also answered `yes` within
  the budget; so a `yes` Clef was sure of waits for Claude's answer, at most to
  the budget's end.
- Every offer to Pateat runs after Kogane's; fumi's backlog and Kogane's retries
  delay it.
- Without fumi's changes (SMS offered to owners, several RPC owners, a `channel`
  match input, extracted codes and links, the authenticated domain, dispatch at
  SMS ingest, purging extracted values from its offer records) `FumiOffer`
  cannot work; the rest can be built and tested with synthetic offers.

## Alternatives

- A WebSocket to the object with the Hibernation API: nearly no duration billed,
  but a ticket mechanism for authentication, its own endpoint and pings.
  Rejected for now (owner, 04:41 UTC); it wins only at a scale of tens of
  thousands of waits a month.
- Polling at a set interval: a fixed wait
  ([ADR 0082](0082-waits-on-signals.md)).
- Sending the account's address, or its hash, to the service to match
  recipients: rejected (owner, 04:53 UTC) to keep vault values on the device.
- Parsing codes in Pateat: rejected; fumi extracts them so the owner can read
  them in a mail client too (owner, 03:35 UTC).
- A settings list of sender domains the person types in, or links matched by the
  model: rejected (owner, 05:42 to 05:43 UTC); the model judges codes and Pateat
  learns from a working one, and a sign-in link is too strong to give on a
  model's word.
- SMS with no check on what they name: any SMS with the right number of digits
  during a wait would be typed, and fumi would not notify it.

## Delivery 5: FumiOffer

Chosen by an agent while building delivery 5 against fumi's protocol at
[810c11a](https://github.com/risu729/fumi/commit/810c11a) where this ADR and
fumi's docs are silent; not confirmed by the owner:

- **Strict requests.** fumi sends an owner request with exactly the fields its
  protocol lists, and an `input` with exactly the fields the adoption granted, a
  subset of the manifest's. Every object is checked strictly, so a request
  missing one of the seven requested fields (an adoption that granted fewer) or
  carrying another is `rejected`, and fumi notifies it as an owner failure. Only
  where fumi's ADR 0014 does not say a field is always sent is its absence
  taken: a missing or `null` `authenticatedDomain` is `null`, and a missing
  `signIn.codes` or `signIn.links` is empty. A request whose canonical JSON, as
  fumi sent it, does not hash to its `requestSha256`, which fumi's receipt
  contract keys on, is `rejected` too.
- **A changed body under a known operation is `rejected`**, not `not_applicable`
  as delivery 2 answered: fumi's protocol says it must be rejected.
- **An expired attempt answers `retryable_error`** with no effect and no result:
  fumi's protocol asks a strict receiver to refuse an attempt whose
  `attempt.expiresAt` has passed just before its claim. fumi has already stopped
  waiting then, finds no receipt and may offer the same body again. This is the
  only `retryable_error`. An attempt already expired when it arrives asks no
  model.
- **Codes are 4 to 10 letters and digits** (owner, 2026-12-11 10:50 UTC,
  replacing this delivery's choice of digits only). fumi's extractor gives
  digits (`482913`, `236213` of `L-236213`), mixed letters and digits
  (`VXN4Y67L`) and letter groups (`ABC-D1E`); the code typed is fumi's `value`
  without spaces and hyphens (`ABCD1E`), and a wait's `codeLength` counts its
  characters
  ([delivery 9](#delivery-9-codes-with-letters-and-learned-keywords)).
- **A mail's sender is its authenticated domain** in the sealed value, as a
  learned email sender is a domain; an SMS's is the phone's `from`. The
  recipient is the mail's `To` header or the SMS's line, not the SMTP envelope,
  which for mail relayed by Gmail is fumi's own address. Since fumi
  [097c8b3](https://github.com/risu729/fumi/commit/097c8b3) (2026-12-12) takes
  `authenticatedDomain` from Cloudflare's verdict instead of its own DKIM check,
  the `To` header is known to be DKIM-signed only in mail that carries sign-in
  links (fumi still offers links only from mail whose signature covers `To`).
  For codes the recipient check sorts mail between the owner's accounts; it does
  not stop a sender of the authenticated domain, or a relay that kept its DMARC
  pass, from naming another recipient. The owner accepted this weaker check over
  a flag or a fumi change (2026-12-12 09:53 UTC).
- **The model check runs under the judge role**: the judge's model choices,
  Clef's threshold of 0.7 for yes (0.3 or less was no until the
  [amendment of 2026-12-24](#amendment-2026-12-24-only-clefs-yes-decides);
  anything less than 0.7 now asks Claude), and a log row with role `judge` and
  an empty recipe, rather than a third role in the model configuration and its
  settings page. The row keeps the site, the title and the channel besides the
  answer; never the sender, subject or text.
- **Masking**: the sender, subject and text are NFKC-normalized first, as fumi's
  extractor reads them, so a code in full-width digits is masked too. Every URL
  in the text, not only fumi's links (also HTML-escaped or percent-coded
  otherwise), becomes `[link]`: a scheme's, a `www.` host's, or a bare host
  followed by a path, port, query or fragment, with parentheses allowed inside.
  Each code of fumi's `signIn` becomes `[code]` as written and as typed,
  ignoring letter case, and with its letters and digits split by any run of
  whitespace, hyphens or dashes, dots or middle dots. Other digits and bare host
  names stay.
- **Which waits are asked about**: every live code wait the source matches by
  every rule but its sender, at once, within one budget, but only when some wait
  the source could match can still take it. The budget is 3,500 ms, or what is
  left of fumi's attempt (`attempt.expiresAt`, which an adoption's timeout may
  set as low as 1 ms) less 400 ms for the claim when that is less; with no
  budget left no model is asked. An SMS with a WebOTP line is never asked about.
  A wait whose check gave no answer does not match; the others are matched as
  usual. An answer after the budget may still give the code since the
  [amendment of 2026-12-31](#amendment-2026-12-31-a-model-check-that-answers-late),
  which applies to the 3,500 ms wherever this ADR names them.
- **Only fumi's Worker is answered** (2026-12-25, asked for by the owner, the
  details chosen by an agent; no longer since the
  [amendment of 2027-01-02](#amendment-2027-01-02-fumis-simpler-offers-and-no-caller-token)).
  `offer()` and `receipt()` take the OIDC token that Cloudflare signs for the
  calling Worker as their second argument, and throw unless it names the Worker
  `FUMI_WORKER_ID`. No receipt is given, because `rejected` speaks of the
  request and `retryable_error` stays for an expired attempt. `manifest()` holds
  nothing of the owner's and needs no token.
- **The manifest** reads only `channel` and matches every mail and SMS, since
  fumi itself offers Pateat only sources that may be for a sign-in; it requests
  `channel`, `signIn`, `authenticatedDomain`, `to`, `from`, `subject` and
  `text`, and no `hasAttachments` or `envelope`. Those were sources whose
  `signIn` holds a code or a link. Since 2026-12-30 06:37 UTC
  ([risu729/fumi#750](https://github.com/risu729/fumi/pull/750)) fumi also
  offers a mail under 15 minutes old whose subject names a one-time code though
  fumi found neither in it, as when the code is chosen from pictures. Both lists
  are then empty, so no wait takes it: Pateat answers `not_applicable`, asks no
  model and leaves the wait open.

## Delivery 6: the `sent-code` handler

Chosen by an agent while building delivery 6 where this ADR is silent; not
confirmed by the owner:

- **The handler's shape** is a `totp` handler's with `channel`:
  `{ kind: "sent-code", path, field, target?, channel }`, where `target` is the
  judge's `submit` as for `totp`, and a page without a button submits through
  the code's own input. Its fill uses its own slot, `sent-code`, which no route
  step may fill and no binding names.
- **The judge's side**: an answer whose code `source` is `email` or `sms` is
  checked as a TOTP code is (field, button, length) and kept as a `sent-code`
  handler only when the page's own words read `sent` (`codeFieldSource`);
  otherwise it is dropped and logged (`words-unsent`), as are a stop's and a
  page beside the sign-in form. A `totp` and a `sent-code` handler may share a
  path, input and button (Luma): which one is entered is decided by the page's
  words when it shows. The judge's prompt is unchanged, so a code page judged
  `challenge` before this delivery keeps that judgement until its recipe
  changes.
- **When the wait is registered**: just before the route's last submitting step
  (or, since 2026-12-25, the last that advances on a route that submits
  nothing, and since 2026-12-26 a wait of its own beside each earlier click), in
  a login whose recipe has a `sent-code` handler; never in a
  fill-only login, a sign-in fill or an SSO hand-off. A login that reaches the
  handler without a wait (none could be registered then) registers it when the
  handler is chosen. The wait's `channel` is `any`
  ([amendment of 2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed));
  no `codeLength` is sent. Without a paired service or a registrable site
  the handler is not entered (`no-code-wait`) and the page is the person's.
- **The wait is held inside the handler's fill**, after the login records its
  intent to fill, so every way it ends without a code (expired, ambiguous,
  spoiled, lost, failed, stopped, another recipient, the person typing, the
  input gone) ends the login `challenge` with the page left as it is. The held
  request has no bound of its own beyond the wait's expiry and a minute's clock
  slack.
- **The person's typing** is told by the content script's trusted `beforeinput`,
  `input` or `paste` that began on the code input (found again at each event, as
  a page may render it anew), another text input of its form, or, outside any
  form, another input of its split code, inside a shadow root too, sent once as
  `login.document.code-typed` with no value; a checkbox or radio such as
  "Remember this device" does not count, and the input's value is never read
  during the wait. Entry still requires the input to be empty, as a watched
  TOTP's does. The watch runs until the login ends or is watched, and the
  document keeps whether the person typed, so the message cannot lose a race
  with the code: in the task that types it, the document refuses the code,
  typing nothing, when no watch ran there (`code-unwatched`), the person typed
  or the input holds a value (`code-typed`), or the page's words no longer say a
  code was sent, as when the person switched the page in place to an
  authenticator app's code while the mail was on its way (`code-not-sent`). The
  login then ends `challenge`. So does one whose code the person typed into
  between two of its characters (`code-typed` with `mutation` `possible`): the
  document stops there and leaves what is in the input (fixed 2026-12-24; until
  then the login's record stayed unfinished).
- **The recipient check**: the username is read from the vault only after a code
  came; an address that cannot be compared (`unknown`, such as an SMS's number
  or a username that is no email address) types the code, leaving it to the
  one-wait rule.
- **The source's step** comes back sealed with the value as `via` (`site`,
  `learned` or `model`); an SMS with a WebOTP line counts as `site`, a learned
  keyword as `learned`. Only `model` with a sender or keywords teaches them
  ([delivery 9](#delivery-9-codes-with-letters-and-learned-keywords)), and only
  when the login reaches `authenticated`, not left unconfirmed, straight from
  Pateat's submission of the code it typed (its fill that submits, its button,
  or the page submitting the code itself), passing only through
  `awaiting-result` and `reconciling`. A code the document refused, a fill that
  failed, a code shown again, a CAPTCHA or other wait for the person, the person
  typing into the code's inputs, or a login left watching, even one the person
  then completes, teaches nothing: the person may have typed another code, from
  another sender. The write is a choice-only settings change (`code-sender`),
  refused, with a log line, past the settings document's cap.
- **Ending the wait**: the wait's answer, with the code, its recipient and
  sender, is dropped as soon as the fill reads it, and a retried fill types
  nothing more (`delivered`). Once the login settles or is left watching, or
  leaves the worker's running logins without ending (its watch abandoned, its
  paused site's stop, its record released, a manual restart, an account switch,
  a closed tab), the wait is acknowledged when a code of it was opened, else
  removed, and the login's entry goes with any sender it would teach; waits of
  logins neither running nor kept unended are swept too, while a replaced tab's
  login keeps its wait. A restarted worker holds no wait or key, so its login
  ends `challenge` (`lost`).
- **The log** (`login.code-wait`) says what happened to the wait (`registered`,
  `unavailable`, `failed`, `arrived`, `typed`, `recipient-differs`, `ended`,
  `learned`, `not-learned`), the channel, the step that matched it, why and how
  long it waited; never the code, the sender, the recipient or the page's title.
  The lines that left the page to the person go to the service as problem lines
  ([ADR 0066](0066-problem-lines-sent-to-the-service.md)).

## Delivery 7: the badge and popup

Chosen by an agent while building delivery 7 where this ADR is silent; not
confirmed by the owner. No setting and no page was added (owner, 2026-12-11).

- **When it shows**: from the wait's registration (just before the click that
  leads to the code page) until the held request answers (a code came, or why
  none will), the person types or stops it, or the wait ends. A code that came
  is no longer waited for, so the badge and Stop go before the fill checks its
  recipient and types it.
- **The badge**: `✉` in white on blue `#0369a1` for every channel, titled
  "Pateat: waiting for the code sent by email, until 14:05. Click to stop
  waiting." (or "by SMS", "by email or SMS"), with the service's `expires` as a
  local clock time, so the title needs no redraw. Precedence, highest first: a
  waiting account choice, a model request in flight, the code wait, a paused
  site's `II`, the last login's result, the site count. A running wait is what
  the tab does now, so it stands over a pause and an older result; a choice
  still needs the person, and a spin lasts seconds. The wait is kept in the
  worker's memory only; the tab is listed with the spinning tabs in
  `chrome.storage.session`, so a restarted worker, which holds no wait, draws
  the badge again without it. It goes by itself at `expires`, a bound.
- **The popup** says "Waiting for the code sent by email — 9 minutes left" ("by
  SMS", "by email or SMS"; Japanese "メールで届くコードを待っています（残り 9
  分）") in the "This page" section, in place of "Logging in…". The worker sends
  the channel and `expires` with the page status (`codeWait` of
  `login.status.get`), and stops sending it a minute's clock slack after
  `expires`, when the held request ends anyway; the popup rounds the minutes
  left up, never below one. The status reads every second only give the wait and
  its expiry; one display timer redraws the minutes left, to the next change of
  the count, and nothing waits on it. With the section hidden by the
  `popupPageSection` setting the wait's line and Stop waiting still show, from
  the `codeWait` of `login.pause.get` the popup reads then, as the wait is what
  the tab does now and the badge's tooltip offers to stop it; the notice does
  not.
- **Stop waiting** (`login.code-wait.stop`, answered only to the popup page)
  removes the wait on the service at once and aborts the held request. The
  login's fill then reads `stopped` and ends `challenge` with the page left as
  it is (`code-wait-stopped`), at once while it holds the wait, else when it
  reaches the code page; it registers no second wait. The log line is
  `login.code-wait` `ended` with the reason `stopped`. Once a code came, Stop
  answers `no-wait` and the code is typed; the person typing while the fill
  reads the item's username still leaves the page to them, typing nothing and
  teaching no sender. `DELETE /v1/code-waits/:id` answers `{ given }`, whether
  the service had given the wait a code, so a code that came while the person
  stopped the wait or typed, whose answer the aborted request lost, or as its
  tab closed, is still told.
- **The notice** says "A code arrived by email but Pateat did not type it:
  <why>." with one of: another address than the item's username, a value that
  could not be read as a code of the wait, a second source (`spoiled`), a source
  two waits matched (`ambiguous`, which the service did not claim, so fumi
  notifies it as well), the person typing, the page no longer saying a code was
  sent, the page changing first, the person's own stop after a code came, or a
  login that ended before reading an answer that came, as when its tab closed.
  No notice comes when no code came (expired, gone, stopped first, lost). It
  names neither the code, its sender nor its recipient, and the code is never
  shown; whether to show it stays undecided. The notice is kept per registrable
  site in `chrome.storage.session` (`pateat.code-notices.v1`: site, channel,
  reason and time only, at most 32), given to one status read of a page of that
  site and then dropped, or dropped after 10 minutes. The popup sends the origin
  of the page it shows with `login.status.get` (`pageOrigin`), and the notice is
  given only when that page is of the site of the tab's page then, so no read
  the popup drops takes it; the popup keeps it on screen while it stays open on
  a page of that site. A login whose fill reads an answer, then stops being the
  current run while it reads the username, tells it as the login's end does
  (`ended`).

## Delivery 8: the `sent` route and the `link` page

Chosen by an agent while building delivery 8 where this ADR is silent, and
tightened after the delivery's independent review (2026-12-11: the item's
excluded password and unreadable passkeys, an identifier-first Continue, the
focused window, a recipe without the route, a link of the model check, token
path segments and the notices' wording); not confirmed by the owner:

- **The route's first step** is a recipe member `sent: { path, target }`, the
  start page's button that sends the code or link, from the generation plan's
  new optional `sendButton`. The route's steps are one preparing fill of the
  `username` fields that the `password` route's first variant types on that path
  before its first effect, never through a software keyboard or as chosen
  characters, then a submitting click on the button (`sentRouteSteps`); the
  binding covers the `username` slot alone. The button is kept only when it is a
  button of the start page that is not overlaid, is located as a click step may
  be, names no passkey and is none of the plan's fields, its account switch or
  its passkey button; it may be the plan's own action only when that set types
  the username alone, as on an email-only page, and otherwise is a second button
  beside the password form ("Email me a sign-in link"). A button the recipe's
  rules refuse (no `username` typed on its path, or an element the recipe
  already uses as a field, handler, marker, rejection, passkey button or account
  switch) is dropped and the page kept, as a passkey button is; a later page
  never adds one. Generation's instructions name it, so the prompt version
  changed. The start page cannot tell an email-only page's Continue from an
  identifier-first page's, so once a continuation follows the click on the
  button (the click led to another page of the route, as a password page),
  assembly drops the button and its `link` pages, and a recipe in which a
  variant clicks the button with another step after it has no `sent` route
  (`sentButtonLeadsOn`); an email-only recipe, whose Continue ends the route,
  keeps it.
- **Which item takes it**: after the `passkey` and `password` routes refused, an
  item whose binding's `username` field is allowed and, by the catalog's
  value-free `empty` flag, holds a value, and that holds neither a password nor
  any passkey, discoverable or not. Its built-in password field must hold no
  value whether or not the account may fill it, so an item whose password the
  person excluded never sends a mail. Its passkeys are searched in the vault for
  this decision even on a page whose passkey requests Pateat does not answer,
  and the route is refused when the search fails, could not finish (an RP ID's
  search, the item's RP IDs or a related origins list could not be read) or
  cannot be made (fail closed); a site whose passkey requests go to the browser
  ([ADR 0007](0007-existing-passkey-assertions.md)) never takes it, as the vault
  does not hold its passkeys. Never for an SSO hand-off, a sign-in fill
  ([ADR 0035](0035-page-kinds-per-site.md)), a method the person chose on the
  page, or a login that only fills.
- **A recipe without it**: for such an item on a page that may take the route, a
  generated recipe that lacks it but whose start page types the username before
  its first effect, and whose first effect is no `advance` with more steps after
  it (an identifier-first Continue, which a repair would only name again), names
  `sent` as the route it lacks ([ADR 0058](0058-automatic-recipe-removal.md) A),
  so its start page is sent for repair under the same guards as the other routes
  (a new top-document login at the first step, a claim per recipe and route
  every 3 days on the device, logged as `recipe.unfit` with `route` `sent`; a
  third missing route beside ADR 0058's `passkey` and `password`, so at most
  three claims per recipe). A repair answer that differs from a layout only by
  the button merges it into that layout when the layout can hold it, and writes
  nothing when the layout already has a button or cannot hold the answer's, as
  an identifier-first Continue.
- **Where it starts**: a new login in the top document of any tab, shown in its
  window or not, its window focused or not (amendment of 2026-12-18, owner,
  which replaced the shown-tab and focused-window checks of this delivery and of
  the amendment of 2026-12-12), an automatic re-login after a logout included
  (amendment of 2026-12-20, owner). A login resumed on a later page keeps its
  route; a paused site, a start at a later step
  ([ADR 0049](0049-start-at-a-later-step.md)) and an account chooser's login
  ([ADR 0028](0028-account-chooser-login-pages.md)) never take it. A pick in the
  popup and **Log in now** ([ADR 0088](0088-popup-manual-login.md)) may. The
  login record refuses a `sent` login with a variant, a stop, a later start, a
  fill-only or sign-in fill mode, a hand-off, a chooser or a frame.
- **The wait before the press**: a `sent` login registers its wait just before
  the press, for a `link` by email when its recipe knows only a link page, for a
  `code` when it knows only code pages, and otherwise, as on the first run
  before the judge has named the next page, for `any`: on any channel, or on
  `email` while the recipe knows only an `email-code` page of those with a code
  ([amendment of 2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed)).
  The service seals an `any` wait's value as `{ kind: "any", value, url }`, the
  source's one code and one link, each `null` when it gives none; an SMS and
  mail that matched through the model give the code alone, and only a code is
  ever asked of the model. The page the login reaches takes the one it asks for:
  a `sent-code` page types the code, a link page opens the link.
- **The judge's `link`**: a challenge answer `link: true`, kept only when it
  names no code and the page shows no input other than a search box (else logged
  as `linkDropped`: `code` or `input`). The service keeps it as a handler
  `{ kind: "link", path }` with no element, only on a `sent` login's page, never
  a stop's or one beside the sign-in form (logged `not-sent-route`, `stop`,
  `beside`), and a recipe without the `sent` route never holds one. The judge's
  instructions name it, so its prompt version changed.
- **The link page**: a `link` handler shows when its path shows without the
  route's fill fields, and only a `sent` login reads it. With a wait that can
  bring a link (`link` or `any`), the login ends `challenge` there and is
  watched, and its wait stays while it is watched (the handler's log outcome is
  `link-wait`); without one the page is the person's (`no-code-wait`).
- **Opening the link**, once the held request brings it, only when all hold: the
  same login is still watched in the same top document of the same tab; the link
  is https, without user info, and its registrable domain is the site's or a
  learned email sender's, checked again on the device; the item's username, read
  only then and dropped at once, is not another address than the recipient (an
  address that cannot be compared opens it, as for a code); the service matched
  it by the site or a learned sender, never the model check, which gives a code
  alone (one marked `model` is refused as `unreadable`); and the tab still shows
  the link page's origin and path, the path read as observed
  ([ADR 0039](0039-redacted-token-path-segments.md)) so a token segment as in
  `/login/check-email/<uuid>` matches the handler's. Then
  `chrome.tabs.update(tabId, { url })`, once per wait however often the page is
  entered, with nothing pressed; the value is blanked, and the watched login
  reads the page it opens as after any move
  ([ADR 0029](0029-local-sign-in-state.md)) and acknowledges the wait when it
  ends. A link not opened is told in the popup as "A sign-in link arrived by
  email but Pateat did not open it: <why>." (another address, not a link of the
  site, the page changed, the login ended, a second source, two matching waits).
  A notice words what arrived: an `any` wait's value with a link alone, or with
  both on the link page, is told as a link, one with a code as a code, each by
  its own channel; a notice without a value is worded by what the wait awaited.
- **The log** (`login.code-wait`) adds `link` when the login waits on the link
  page and `opened` with `via-<step>` (`site`, `learned`); a link not opened is
  `ended` with its reason. The link is never logged; the attempt lines of the
  page it opens keep its path with only the names of its query parameters, as
  every page's line does, so a token in the path itself would still be kept
  there.
- **The badge and popup**: "Pateat: waiting for the sign-in link sent by email,
  until 14:05. Click to stop waiting." and "Waiting for the sign-in link sent by
  email — 9 minutes left" (Japanese
  "メールで届くログイン用リンクを待っています（残り 9 分）"); an `any` wait
  reads "the code or sign-in link sent to you". Stop works as for a code.
- **Tests**: the probe build's `demo-sent-link` recipe and its probe-only
  `password: "empty"` fact serve the browser test, whose fake service seals a
  link to the fixture's own `.example.test` host; the probe lists that recipe's
  start only with that fact, so every other probe keeps its starts within the
  wire's bound of 32. The probe item's configured passkey stands in for the
  vault's passkey search, as for its other facts.

## Delivery 9: codes with letters and learned keywords

The owner's decision of 2026-12-11 10:50 UTC (above) asked for both; the choices
below were made by an agent while building it where the owner's words leave
room, and are not confirmed by the owner. An independent review the same day
found that keywords were learned only when Clef was unsure, and that a keyword
matched too broadly; Claude beside Clef, the word boundaries, the name shape and
the split between what is learned and what is read come from it:

- **The shape of a code**: 4 to 10 ASCII letters and digits, the lengths fumi's
  extractor gives (`src/verification-code.ts` at
  [810c11a](https://github.com/risu729/fumi/commit/810c11a)), typed as fumi's
  `value` without the spaces and hyphens its letter groups keep (`ABC-D1E` types
  `ABCD1E`), in the letter case the text wrote. A wait's `codeLength` and a
  split code count its characters. Masking already covered letters, however
  split and in any case.
- **Typing it**: a code with a letter goes only into inputs that take letters. A
  number or tel input, `inputmode="numeric"`, `"decimal"` or `"tel"`, or a
  `pattern` that refuses the code (or, for a split code, its character) but
  takes as many digits, takes digits only: the document then types nothing
  (`code-letters`), the login ends `challenge` with the page left to the person,
  the log says `ended` with `letters`, and the popup's notice says the code has
  letters but the page's code field takes digits only. A pattern that refuses
  digits of the code's length too refuses more than letters, and the fill's own
  checks answer it as for any value a page's pattern refuses (`fill-rejected`,
  `input-pattern-mismatch`). A split code gets one character per input.
- **The model's keywords**: Claude's answer gains `keywords`, at most three
  words copied from the masked sender or subject of a mail, or the masked sender
  or first line of an SMS; a keyword the rule above refuses is dropped, never
  the answer with it, so the check's prompt version changed. The request log
  keeps how many keywords came, never one. The service seals the keywords the
  rule of what is learned takes (`codeKeywordAllowed`) with a value the model
  matched, as `keywords` beside `via: "model"`.
- **Claude beside Clef**: Clef's yes-or-no question gives no keywords, so first
  only a code Claude matched, one Clef was unsure of, taught any; most codes
  Clef matches would have taught none, and the check would have run again each
  time. So while the wait's site has no learned keyword on the source's channel
  (`learnKeywords`, from `modelQuestions`), the service asks Claude beside Clef:
  the extra call starts once Clef's request holds one of the owner's call slots,
  so it never takes the last slot from the call that decides, and it runs in the
  same 3,500 ms budget under the same credential, slot and spend rules, logged
  as its own judge row with its answer and how many keywords came. Clef's sure
  answer decides; its `yes` is sealed with Claude's keywords only when Claude
  also answered `yes` before the budget ended, and with none otherwise, so a
  code Clef matched then teaches its sender alone. When Clef abstains or fails,
  the Claude call already running decides, and none is made after it. An owner
  without a Claude credential gets neither call, as before; a service without
  the Workers AI binding asks Claude alone, whose answer has its keywords
  anyway. The cost is one Claude call per source the check asks about, until the
  site and channel have a keyword; a `no` Clef was sure of does not wait for it,
  and its call still ends, charged and logged. Since the
  [amendment of 2026-12-24](#amendment-2026-12-24-only-clefs-yes-decides)
  Clef gives no `no`: Claude decides when Clef was asked and did not answer
  `yes`, and is asked once more when its call beside Clef found no free slot.
- **What is learned and what is read**: the stored list, a wait's keywords and a
  sealed value check a keyword's shape only (`codeKeywordShaped`: NFKC, 2 to 40
  characters, a letter, no control character, no `[code]` or `[link]`). The rule
  of what is worth learning (`codeKeywordAllowed`: its length by writing, its
  name shape and the stop list) applies only where a keyword is learned: the
  model's answer (`codeSourceKeywords`), the sealed value (`learnableKeywords`)
  and the extension's settings change (`learnedEntries`). A stored keyword the
  rule no longer takes, as after the stop list grows, still parses, and
  `learnedCodeWaitSenders` leaves it out of the wait instead.
- **One list**: a keyword is an entry of the same synced `codeSenders` list,
  `{ site, channel, keyword, learnedAt }` beside a sender's
  `{ site, channel, sender, learnedAt }`, so senders and keywords share its 300
  entries and 32 KiB, its merge between devices and its eviction of the oldest
  learned; one entry per site, channel and keyword after NFKC and ignoring
  letter case. The list keeps its name.
- **A keyword is per channel**: one learned from an SMS matches SMS only, and
  one learned from mail matches mail only, as a sender is.
- **Where it is read**: in a mail's sender and subject, or an SMS's sender and
  text, as masked for the model, so a keyword is never found inside a link or a
  code; an SMS with a WebOTP line for another host is never matched by a
  keyword, as it is never asked about. A mail's text is neither read for a
  keyword nor learned from: the authenticated domain learned with the same code
  already matches that sender's mail, and any mail may quote a name in its text.
  Chosen against learning from a mail's text too, as such a keyword could only
  match a later subject.
- **Word boundaries**: a keyword matches only with a boundary on both sides, for
  Latin and Chinese, Japanese or Korean writing alike (above). Hiragana ends a
  word because Japanese writes particles after a name (`SMBCからの`), unless the
  keyword's own end is Hiragana (`ゆうちょ`), where the next Hiragana carries it
  on. The dot is punctuation, so a learned `SMBC` is found in `smbc.co.jp`. Two
  characters stay enough for a keyword of Chinese, Japanese or Korean writing
  (`楽天`): with a boundary needed on both sides, `楽天` is never found inside
  `楽天銀行`, so a minimum of three would only refuse short names.
- **Learning**: the same gate as a sender's (delivery 6): a code Pateat typed
  that the model matched, followed straight by `authenticated`. The sender and
  keywords are written in one settings change; an entry the contract refuses, or
  a keyword the rule of what is learned refuses, is left out, and the log line
  `learned` carries how many keywords were learned, never a keyword.

## Delivery

1. This ADR and the plan.
2. The service: `CodeWaits`, `/v1/code-waits`, and tests with synthetic offers.
3. The extension: registering, holding, acknowledging and removing a wait, with
   the wait key.
4. The learned senders: the synced list and the wait's `senders`.
5. `FumiOffer`, after fumi's changes are deployed, with the model check.
6. The `sent-code` handler and its judge side, which also learns senders.
7. The badge and popup.
8. The `sent` route, generation of its first step, and the judge's `link`.
9. Codes with letters, and learned keywords (owner, 2026-12-11 10:50 UTC).

## Amendment 2026-12-11: the `sent` route on an item's first login, and its reason

**Problem.** On 2026-12-11 at 15:56 UTC, in the owner's Chrome on build
`eaee36bb`, the owner pressed **Log in now** on `https://zenn.dev/enter` and
`https://sizu.me/enter` with items that hold the email as their username and
neither a password nor a passkey. Each page got a generated recipe that types
the email and presses its button (確認コードを送信, メールを送信) as an
`advance`, without the `sent` route. The login was refused with `no-route`
`password-empty:no-passkey`, and the popup said "the vault item has neither a
password nor a passkey": no repair was asked to learn the `sent` button, so no
mail was sent. The `sent` route's account was resolved with the slots of the
route as the recipe holds it, none for a recipe without the route, so an item
with no saved binding for the recipe, as on its first login there, found no
binding (`binding-not-found`) and the route was dropped without a word.

**Decision** (owner, 2026-12-11 15:57 UTC in the Real Chrome thread: the popup's
reason should change, since such an item now has a way in):

- The `sent` route is resolved with the `username` slot alone, also on a recipe
  that lacks the route, so an item's first login on the site reaches the repair
  of ADR 0058 A that learns the button.
- Where an item holds a username the account may fill and no password, and the
  password route's refusal is `password-empty:no-passkey`, the refusal's detail
  is instead `sent-not-taken:<why>`, naming why the `sent` route was not taken:
  the login was no new one in a top document (`frame`, `relogin`, `resumed`,
  `later-start`, `chooser`; `tab-not-shown` until the amendment of 2026-12-18),
  another way was chosen (`sso-handoff`, `sign-in-fill`, `method-picked`), the
  vault could not tell about passkeys (`passkey-unknown`), the recipe's route
  does not fit (`route-unfit`), the window was not focused (`window-unfocused`,
  until the amendment of 2026-12-18), the recipe cannot learn the route
  (`not-learnable`), or its repair did not start (`repair-<condition>`, as
  `repair-recipe-in-use`). The popup says "the vault item has only a username,
  and Pateat did not have the site send a sign-in email" with that reason. A
  login kept from the route before the item was read searches no passkey for it.
  The detail stays `password-empty:no-passkey` on a paused site, whose pick
  answers `paused-no-password` from it
  ([ADR 0062](0062-log-in-again-after-a-logout.md)), in a plan on a later page
  or step, and for an item whose account the `sent` route cannot resolve or that
  the site only fills.

**Follow-up** (2026-12-11 17:28 UTC, `https://sizu.me/enter` on build
`89ae74a6`, the owner pressing **Log in now**): the repair was sent, but Clef
answered it, as it answered the page's first generation
([ADR 0083](0083-clef-first-for-sign-in-forms.md)), and Clef never names the
button that sends a code or link, so the answer had no `sent` and nothing was
learned; the next login found the repair not due for 3 days and said only "the
vault item has neither a password nor a passkey". So:

- A start page asked for an item with a `username` slot and no `password` slot
  goes to Claude without asking Clef, as a passkey-only page does: only Claude
  names the `sent` route's button. This also covers the page's first generation,
  so such a recipe has the route from the start. The service sees only the
  slots, so a start page asked for an item with a passkey and no password, an
  SSO hand-off's username alone, or an item whose password the account may not
  fill goes to Claude too, at Claude's cost; and a page also matched by an item
  with a password still goes to Clef first.
- When the `sent` route's repair is not sent, the refusal's detail is
  `sent-not-taken:repair-<outcome>`: `repair-not-due` (popup: the recipe was
  sent to learn the button less than 3 days ago), `repair-not-sent`, or the
  answer's outcome when the repair got no recipe back (`repair-abstained` and
  `repair-failed`: the popup says the AI was asked but named no button).

## Amendment 2026-12-12: a press in the popup and the focused window

Replaced by the amendment of 2026-12-18 "the `sent` route logs in in a
background tab".

**Problem.** On 2026-12-12 at 01:54 UTC, in the owner's Chrome on build
`9399495`, the owner pressed **Log in now** on `https://zenn.dev/enter` with a
username-only item. The repair learned the `sent` route, but the login was
refused with `no-route` `sent-not-taken:window-unfocused`: while the toolbar
popup is open, Chrome reads the page's window as not focused
(`windows.get(tab.windowId).focused` is false), so a press in the popup could
never take the route.

**Decision** (by an agent, fixing a check that delivery 8 meant for windows
nobody looks at): a login whose account was picked in the popup for that page
(`source` `pick`, which **Log in now** also is, and not a pick carried on from
an earlier login, as one past an account switch) skips the focused-window check;
the tab was the one its window shows when the login was admitted
(`tab-not-shown`). A login the page starts by itself is still checked.

## Amendment 2026-12-18: a mailed code's tel input with no ID, name or label

**Problem.** On 2026-12-18 at 17:08 UTC, in the owner's Chrome on build
`7a18c62`, the `sent` route pressed **送信する** on `https://zenn.dev/enter` and
Zenn mailed its code. The dialog then showed the code's input 0.9 s after the
press:

```html
<p><code>ADDRESS</code>に確認コードが送信されました。次のフィールドに入力してください。</p>
<input placeholder="1234-5678" required spellcheck="false" type="tel" value="">
<button disabled>送信する</button>
```

The judge's description (inference log `01a28a20-0393-73c7-8966-7d94bdf25482`)
held the page's buttons alone, with no input: a tel input with no `maxlength`
was no sign-in field on a signed-in page (`mayBeSignIn`), so it needed a lasting
attribute, and it has none; its only name, the placeholder, holds a run of
digits, which a locator never carried. The judge had kept `unclear` for that
description on 2026-12-12, answered `already-judged`, and the login ended
`unknown-submit` with the mailed code untyped.

**Decision** (by an agent, fixing the fault the owner reported on 2026-12-18
17:08 UTC, "the login-completion judgement is wrong"):

- A tel input that declares no `maxlength` (or one past 1024) and whose
  `autocomplete` names nothing the description shows but `off` may be a `totp`
  or `sent-code` handler's code field when the judge names it (`judgedCodeInput`
  on the service, `judgedTelInput` in the extension's fill rule for `otp`). This
  reverses the line of ADR 0027's amendment of 2026-11-07 that kept such an
  input out as a phone number's: the same holds for the numeric text input that
  amendment took, and there too the judge's answer, on a page whose words say
  where the code comes from, is what names it a code. `isCodeField` is
  unchanged, so it makes no page a code page anywhere else.
- On a signed-in page's description, the page's only such tel input counts as a
  field that may be a sign-in field: it is located by its visible name as a
  login page's field is, and one nothing can locate leaves the page incomplete
  (`unlocated-field`). Two or more, as a phone number's parts, do not count.
- A field's visible name (ADR 0037) reads each run of four or more digits as
  `[number]`, as the page's description writes it, on every side that compares
  it (the locator index, the description and the executor), so Zenn's field is
  `{ "by": "label", "value": "[number]-[number]" }` and no digit leaves the
  page. A name that holds `@` or three masking characters keeps its digits, so
  an address such as `taro1990@example.com` is still refused whole rather than
  sent as `taro[number]@example.com`. No stored locator holds such a run, as one
  was never sent, so none stops matching.
- The page's first code field (`firstCodeField`) is, after a code field and a
  split code's first input, the page's only tel input that `judgedCodeInput`
  takes, whatever text inputs it shows, so the texts near it are carried and its
  page's code source is read from them. A plain text input's are not, as a
  page's only text input is as often a search box. Since such a tel input may as
  well be a phone number's, its page also carries the texts near its buttons, as
  a page without a code field does.

The kept `unclear` row does not answer the page again: its inputs' digest now
holds the tel input, so the judge sees the page afresh.

## Amendment 2026-12-18: a page refused out of view starts once shown

Replaced by the amendment of 2026-12-18 "the `sent` route logs in in a
background tab".

**Problem.** On 2026-12-18 from 16:38 to 17:06 UTC, in the owner's Chrome,
Zenn's `/enter` was refused `no-route` `sent-not-taken:tab-not-shown` every one
or two minutes, and `window-unfocused` once the popup opened: the page had
announced while its tab was behind another, and nothing asked it again once the
owner looked at it, so the login never started by itself
("it should log in automatically in the first place").

**Decision** (by an agent, fixing that fault): when a tab becomes the one its
window shows (`tabs.onActivated`), or a window takes the focus
(`windows.onFocusChanged`, for the tab it shows), a top document of that tab
whose last login was refused `no-route` only as `sent-not-taken:tab-not-shown`
or `sent-not-taken:window-unfocused` is asked to announce again
(`login.reconnect`, `retryShownSent`). Its login then runs every check again,
the shown tab and focused window included, as on a page opened in view. Nothing
waits for a time; a page refused for any other reason is not asked. Any
activation counts, however long after the refusal, as Chrome's own choice of the
next tab when one closes does: the page is then the one its window shows, as a
page opened in view is.

## Amendment 2026-12-18: the popup says the tab closed only when it did

**Problem.** On 2026-12-18 at 17:08 UTC Zenn's login ended `unknown-submit` with
its tab still open on the code's page, and the popup said "A code arrived by
email or SMS but Pateat did not type it: the login ended before Pateat could
type it, as when its tab was closed", which the owner read as wrong.

**Decision** (by an agent): a code or link the login never read is told with the
reason `closed` only when its wait ended because its tab was closed, and
otherwise with `ended`; a link's notice says "open" in place of "type":

- `closed`: "its tab was closed before Pateat could type it",
  「Pateat が入力する前にタブが閉じられました」.
- `ended`: "the login had ended before Pateat could type it",
  「Pateat が入力する前に、このログインは終わっていました」.

## Amendment 2026-12-18: the code input's own label says the code was sent

**Problem.** On 2026-12-18 at 19:23 UTC, in the owner's Chrome on build
`85f06c4`, Zenn's `/enter` started its login by itself and the judge named its
code page `email` with the `sent-code` handler, but the handler was never
entered (`login.handler` `not-shown`, `code-not-sent`): the extension read no
word saying a code was sent. Zenn writes
`<p><code>ADDRESS</code>に確認コードが送信されました。…</p>` before its input.
The `code` element makes the paragraph no text near the field
([ADR 0027](0027-per-account-login-routes.md)), and the paragraph is the input's
label only, which the service reads (`judgedCodeSource`) and the extension did
not (`codeFieldSource`).

**Decision** (by an agent, fixing that fault): the extension reads a code
field's own label (`fieldLabel`, with its addresses as `[email]`) and
placeholder too, as the service reads a judged page's, so both read the same
words.

## Amendment 2026-12-18: the `sent` route logs in in a background tab

**Problem.** Delivery 8 let the `sent` route start only in the tab its window
shows, in the focused window, so that a window restored at startup or left
behind another would never send a mail; that was an agent's choice, never the
owner's. On 2026-12-18 at 19:15 UTC Zenn's `/enter`, opened in a background tab,
was refused `sent-not-taken:tab-not-shown`, and started only once the owner
switched to it.

**Decision** (owner, 19:23 UTC (04:23 JST, 12-19), in the owner's Chrome thread:
"why do we need to open the tab. it should log in in the background"): the
`sent` route starts in any tab, shown or not, in any window, focused or not, as
the password and passkey routes already do. The `tab-not-shown` and
`window-unfocused` refusals, the skip of the focus check for a popup pick
(amendment of 2026-12-12) and the retry once shown (amendment "a page refused
out of view starts once shown") go. Every other guard stays: only a new login in
a top document, never an automatic re-login after a logout, a paused site, a
resumed login, a later step's start or an account chooser's login, and the limit
of [ADR 0062](0062-log-in-again-after-a-logout.md) C on repeated automatic
logins. No new limit is added: a sign-in page Chrome restores at startup now
sends its mail as any newly opened one does.

## Amendment 2026-12-18: the popup says the page was left to the person

**Problem.** On 2026-12-18 at 19:23 UTC Zenn's login left the code's page to the
owner and watched it, and the popup showed both "Waiting for you to finish the
site's other step, such as a code" and "A code arrived by email or SMS but
Pateat did not type it: the login had ended before Pateat could type it", which
read as a contradiction.

**Decision** (by an agent): a code or link the login never read because it had
left the page to the person and watched it (the login settled or watching, not
ended) is told with the new reason `left`, and `ended` stays for a login that
ended:

- code: "Pateat had already left the code's page to you",
  「Pateat はコードのページの入力をすでに手動に任せていました」.
- link: "Pateat had already left the page to you",
  「Pateat はこのページをすでに手動に任せていました」.

## Amendment 2026-12-20: a mailed-code site logs in again after a logout

**Problem.** On 2026-12-20 in the owner's Chrome (build `2ab37acd`), a Zenn
login signed in at 17:30:00 UTC. After a sign-out in the same tab, the email
form showed again at 17:30:34 UTC and nothing happened (`login.refused`
`no-route` `sent-not-taken:relogin`): the `sent` route never started in an
automatic re-login after a logout
([ADR 0062](0062-log-in-again-after-a-logout.md) A), a rule an agent had added
because each press makes the site send a mail.

**Decision** (owner, decision card, 17:33:26 UTC (02:33 JST, 12-21)): a
mailed-code site logs in again by itself after a logout, as a password site
does. The `sent` route starts in an automatic re-login, and the site sends a new
mail. The limit of [ADR 0062](0062-log-in-again-after-a-logout.md) C on repeated
automatic logins still applies, so a site that logs out again at once asks after
its second login. That limit counts only logins that signed in, so the `sent`
route starts again only after a released login that ended `authenticated`; after
one that left the origin or was interrupted without proving it signed in, it
does not (`sent-not-taken:relogin-unconfirmed`, by an agent), or a site that
sends the tab back to its form could mail again and again. Every other guard
stays: only a new login in a top document, never a paused site, a resumed login,
a later step's start or an account chooser's login. The amendment "the `sent`
route logs in in a background tab" listed the re-login among the guards; this
amendment takes it out.

## Amendment 2026-12-20: a page left before the code came submitted no code

**Problem.** On 2026-12-20 at 17:33:56 UTC in the owner's Chrome, the tab went
back to Zenn's `/enter` 0.4 s after the `sent-code` handler started its fill,
before the code came (Fumi received the mail at 17:33:58 UTC).
The fill counted as one the page may submit by itself at its last digit (ADR
0027), so the new page was read as the page having submitted the code: the
login took the confirm click as done, judged `/enter` `unclear`, and ended
`authenticated`, unconfirmed, on a signed-out page.

**Decision** (by an agent): when a new document of the tab replaces the page
while a `sent-code` fill still waits for its code, nothing went to the page. The
fill is recorded as failed with nothing sent (as an operation that never reached
the page is) and tried again, and the new page is read as for any step that
submitted nothing more. A worker that restarted holds no wait, and a code the
person typed may have gone in: both keep the earlier reading.

## Amendment 2026-12-24: a code page left before the code came starts again

**Problem.** On 2026-12-24 in the owner's Chrome (build `f0a72968`), a Zenn
login went back to the sign-in page at 13:16:33 UTC before the code came. The
amendment of 2026-12-20 read that page as not signed in, but the login watched
on: when the next document announced itself before its form showed, the login
resumed there and held the tab, so the form shown at 13:20:25 UTC was not
filled. Had its form shown first, the login would have ended as a watched login
does when the first step shows again (ADR 0027), and the tab would only have
filled.

**Decision** (owner, decision card "When you go back from the code page before
the code comes, log in again automatically on the next form?", answer "Log in
again automatically (once)", 13:50:06 UTC (22:50 JST)): when the tab's top
document leaves the code page while the `sent-code` fill still waits for its
code, the login ends there (`login.attempt` outcome `cancelled`, reason
`code-page-left`) and holds the tab no more. The tab's next sign-in form starts
a new login from the first step once, as after a challenge (ADR 0027, amended
2026-12-19), and the site sends a new mail. A login that was itself such a
restart, or that used an account the person picked or switched to, asks and
fills only instead. The worker that restarted and the code the person typed keep
the reading of the amendment of 2026-12-20, as does a code page in a frame.

## Amendment 2026-12-24: only Clef's yes decides

**Problem.** On 2026-12-15 at 20:11:40 UTC in the owner's Chrome, a JAL login
([#2063](https://github.com/risu729/pateat/issues/2063)) waited for its mailed
code on `jal.co.jp`, and a source that neither the site's domain nor anything
learned tied to the site went to the model check. Clef put the sender being the
site at 0.0952, a `no`, while Claude, asked beside it for keywords, answered
`yes` with one keyword. Clef's sure answer decided, so the code did not match,
and the log shows the person typing one.

**Decision** (by an agent, not confirmed by the owner): only Clef's `yes` (0.7
or more) answers the check. Below that Claude decides, the `no` range (0.3 or
less) included. While the site has no learned keyword on the channel, that is
the Claude call already running beside Clef, made again when the owner's other
calls left it no slot; afterwards Claude is asked once Clef has answered. Both
stay within the same 3,500 ms (since the
[amendment of 2026-12-31](#amendment-2026-12-31-a-model-check-that-answers-late)
an answer after them may still count). The request log still keeps Clef's
probability; the row's outcome is now `abstained` for a low one.

**Why.** A wrong `no` leaves the person to type the code and teaches neither the
sender nor a keyword, so it repeats at each login. Claude already decided every
source Clef was unsure of, so a code given to the wrong site needs no new kind
of error, only one of Claude's. In a paid run on 2026-12-24 (about
$0.04, under the owner's standing approval of small benchmark runs) of ten
synthetic masked messages, `claude-opus-5-5` at low effort answered `yes` for
five of the six meant to come from the site, two shaped as JAL's among them, and
for none of the four from another company or an unnamed sender. Clef was not
measured in that run, for want of a valid token.

**Consequences.** A source Clef gives a low probability costs one Claude call
once the site has a keyword; before that the call was made anyway. An offer that
does not match is answered up to one Claude call later, within the budget.

## Amendment 2026-12-24: a link page that also takes a code

**Problem.** On `platform.claude.com`
([#2049](https://github.com/risu729/pateat/issues/2049), the owner's Chrome,
2026-12-23 20:30 UTC) the page after the `sent` route's press says "To continue,
click the link sent to …". Seconds later it also shows an input with "If the
link shows a verification code instead of signing you in, enter it here." and a
button "Verify email address". That code is not mailed: the opened link shows
it. Delivery 8 dropped `link` on every page with a code or an input, and the
judge could only name such a code's source as `email` or `other`, so once the
input showed the page was no `link` page, or one that waited for a mailed code
that never comes. The page also hides its email form instead of leaving, which
kept it from the judge
([ADR 0029 amendment](0029-local-sign-in-state.md#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24)).

**Decision** (owner, 14:37 UTC, on a written proposal; the details are an
agent's):

- A page that tells the person to open a mailed link stays a `link` page when
  its only input is for a code the opened link may show. The judge names that
  code's source as the new `opened-link`, beside `link: true`. Its input, or a
  split code's inputs, no longer drops `link`; any other input, an input that
  takes no code, or an answer that does not name the code still does
  (`linkDropped` `input`), and a code from any other source does as before
  (`linkDropped` `code`).
- An `opened-link` code gives no handler (`totpDropped` `source-opened-link`):
  Pateat types nothing there, also when an `any` wait's mail brings a code
  beside its link. The person types the code when the opened link shows one.
- A page that says a code was sent, even beside a link, gives a `sent-code`
  handler as before. The judge's instructions say which is which, so its prompt
  version changed and pages judged before are judged again. The source is only
  in the model's answer and the request log; the stored handler is unchanged.
- A `link` handler shows only once every route input on its path is hidden or
  gone (`shown-input`). One that still shows, only disabled while the site
  answers the press, is the sign-in page.
- The `link` handler is learned also after the judge wrongly answered
  `signed-in` or nothing certain for the page before: the request says that only
  the address was submitted (`addressOnly`), and the service keeps no marker or
  verdict of such an answer (the ADR 0029 amendment above).
- Found on the way: a `link` handler has no element, but the check of a page's
  handlers listed one requirement for it, so each target after it on the same
  path was read by the requirement of the target before. A `sent-code` page
  learned after a `link` page on the same path could therefore never be entered,
  and the route's inputs were read as any shown element. The list now has none
  for it.

Not part of this amendment: a link from another domain than the site's, as
`mail.anthropic.com` sends for `platform.claude.com`, which is
[the next amendment](#amendment-2026-12-24-a-sign-in-link-from-another-domain)'s.
Tested with synthetic pages, unit tests, a fake service and faked models only;
no real model has judged such a page and no real site was used.

**Amended on 2026-12-26** (by an agent,
[#2486](https://github.com/risu729/pateat/issues/2486)): an answer with `link`
that does not name the code no longer drops `link` when the page's only input is
marked or labelled for a one-time code, a heading or a text near the input or
the buttons speaks of a link and a code together, as "If the link shows a
verification code" does, and none states that a code was sent. On
`claude.ai/login`, with the same words as above, the judge answered
`{"decision":"challenge","link":true}` alone in Lustret (2026-12-26 20:29 UTC),
the service dropped it as `linkDropped` `input`, and the mailed link was not
opened. An unmarked input, a second input, a page whose texts speak of a code
alone, or a text such as "We sent a verification code" still drops it.

## Amendment 2026-12-24: a sign-in link from another domain

**Problem.** `platform.claude.com`
([#2049](https://github.com/risu729/pateat/issues/2049)) signs in with a mailed
link only, sent by `mail.anthropic.com`. A link opened only from mail of the
site's own domain or a learned sender ([matching](#matching)), and only a code
teaches a sender, so a site that sends links alone from another domain could
never be signed in to: its mail matched nothing and the person opened it by
hand.

**Decision** (owner, 2026-12-24 14:37 UTC, on a written proposal with three
options: ask each time, also offer to always open, or leave it as it was; the
answer was "Let me also choose Always open", translated from Japanese):

- Pateat asks in the popup before it opens such a link, naming the domain it
  came from, and marks the toolbar badge. Without a press nothing opens.
- The popup also offers **Always open from this sender**. Later links from that
  domain for that site open without asking, and fumi then does not notify the
  person of the mail.
- The settings page lists those senders, each with **Remove**.

It changes two decisions of 2026-12-11, for links only: "a link never does"
(teach a sender), as the person may now add one by a press, and "there is no
settings screen for any of it", because a standing permission needs a place to
take it back. Learned senders of codes are unchanged and still shown nowhere.
A model still never decides that a link is opened.

**The risk.** Somebody else can ask the site for a sign-in link to their own
account and send it to the person, who then uses that account as if it were
theirs (login CSRF), or can send a link that leads elsewhere. The mail's domain
is the one thing the person can judge, so the press shows the whole
authenticated domain, in its ASCII form, and never the From name, which the
sender chooses. For a sender set to always open nobody looks at the domain any
more, which the owner accepted; what is left is that the domain is
authenticated, that the mail went to the login's own username, that the link
leads to the site itself, and that exactly one login waits for it.

A domain is not one sender. Where many people can send mail from it, as a mail
provider's own domain, a company's, or a delivery service's that all its
customers share, **Always open from this sender** means that any of them can
have a link opened without a press while a login for that site waits, one for
their own account included. Pateat cannot tell such a domain from a site's own
and blocks none: the popup says it under that button, the setup page says it
too, and asking each time stays the safer choice for them.

**When it is offered.** All of these must hold:

- The wait takes a link (`link` or `any`), and the mail came while it waited.
- The mail's authenticated domain is neither the site's nor a learned sender,
  and the mail matched no wait at all.
- It holds exactly one https link, without user info, whose host has the site
  itself as its registrable domain. The sender's own hosts, and a learned
  sender's, do not count.
- Exactly one live wait fits it, and none that always opens the domain's links
  fits it too.
- On the device: the login is watched on the page that says a link was sent, in
  the same document, and the mail's recipient is the item's username. A
  recipient that cannot be compared is refused here, while a link from the
  site's own mail still opens then, as before.

A link that fails on the device is dropped without a word: fumi was told
`not_applicable`, so it notifies the person of the mail itself.

**When it is withdrawn.** The login ends, its page moves to another document or
path, the person stops waiting, the wait expires, or a link from the site's own
or a learned sender comes, which always wins. Newer mail of the same domain
replaces the link, by fumi's receive time. Mail of a second domain ends the
asking for that wait, as nothing tells which one the login caused, and mail that
fits two waits is offered to neither. A wait's candidate changes at most ten
times (`MAX_CANDIDATE_CHANGES`); the next newer mail ends the asking for that
wait too. Each change answers the device's held request early, and the device
sends a bounded number of them for one wait (59, about 27 of them used by a wait
that runs its ten minutes), so without that bound many mails of one domain could
end the wait before the site's own link came. The offer and the wait's key live
in the worker's memory only, so a restarted worker offers nothing; the mail is
still in the mailbox.

**The press.** It names the offer the popup showed by an ID made anew for each
link offered, with its sender and site, and the worker checks everything again
before it moves the login's tab to the link. Two presses open it once. A press
on an offer that is gone, or that a newer mail replaced after the popup showed
it, opens nothing and the popup says so, also when the newer link has the same
sender and host. An offer that comes while the popup is open puts its buttons
below **Stop waiting**, so a press meant for that never opens a link. The link
keeps its fragment, where this site's token is. After it opened, the wait is
removed on the service. With **Always open from this sender** the sender is
saved after the link opened; when that fails the popup says that the link opened
and the choice was not saved.

**The choice** is the owner's synced list `linkSenders`, apart from
`codeSenders`, which also lets codes skip the model check and lets a link lead
to the sender's own domain:

```json
{ "linkSenders": [
  { "site": "claude.com", "domain": "mail.anthropic.com",
    "addedAt": "2026-12-24T15:00:00.000Z" }
] }
```

A wait sends its site's domains as `senders.links`. An entry matches that exact
domain, never a parent or a subdomain, and only a link to the site itself; the
code beside such a link still needs its own step. It is given only when the mail
fits no other live wait, as a match or as a link to ask about. Otherwise nothing
tells whose it is: the link is given to none, the mail is the person's
(`not_applicable`) and the waits go on, while another wait's own match, or the
code beside the link, is given as if nothing had been chosen. A link that is
given claims its source (`handled`). The device checks again that the entry is
still on its list and that the recipient is the username; when either fails,
nothing opens and the popup says why, as fumi does not.

**What the service keeps.** The link and its recipient only sealed to the wait's
key, like a value, and beside them the sender's domain and the receive time in
the clear, to tell a newer mail and a second domain apart. They go with the
wait's match, removal or expiry, ten minutes after its registration at most.
None of it is logged on either side; the log holds outcomes and times.

**Chosen by an agent, not confirmed by the owner:**

- The badge shows `✉?` in the amber of a waiting account choice.
- The list holds at most 100 entries and 16 KiB; past that the oldest choice
  goes, and Pateat asks about that sender again. A wait sends the 20 newest.
- The setting belongs to the owner, not to a profile, like the learned senders,
  so it applies on every device.
- After a second domain the wait asks about none, also when the first one mails
  again. Two fitting waits withdraw what they hold, but a later mail that fits
  one of them is offered again.
- A sealed candidate has its own `kind`, so it can never be read as a value the
  service matched, and a value from such a sender is marked `chosen`, which is
  what the stricter check on the device reads.
- Ten changes of one wait's candidate, and asking about none after them rather
  than keeping the last link: ten mails in ten minutes are no person's resends.

**Known limits.**

- Mail of another domain that holds a code and a link, and that a wait took for
  its code through the model check or a learned keyword, offers no link.
- fumi offers a link only from mail whose signature covers `To`.
- A `To` with a display name is compared by the address in its angle brackets;
  one that names several addresses cannot be compared.
- An offer in a tab that Chrome replaces is dropped.
- A wait belongs to the document that showed the page. Where the page loads
  again, as a "Resend" button may do, that wait offers and opens nothing more,
  as for the site's own links before.

Tested with synthetic offers and pages, unit tests, component tests and a fake
service only. The Claude Console mail of 2026-12-23 was read with the owner's
permission (2026-12-24 15:23 UTC) to confirm its authenticated domain and that
its link leads to the site with the token in the fragment; no link was opened.

## Amendment 2026-12-24: a login that starts at the code page

A mailed or texted code's page that opens without a login step of Pateat before
it starts a login at the recipe's `sent-code` handler
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler),
owner, 14:59 UTC (23:59 JST)). No click leads to that page, so the wait is
registered just before the code's fill, and its `since` is that moment: a mail
the service was offered before is not taken.

## Amendment 2026-12-24: choosing the one address a code goes to

**Problem.** After the password, ゆうちょダイレクト
([#2256](https://github.com/risu729/pateat/issues/2256)) shows two pages of its
own. The first asks which email address gets the one-time password: its heading
is 「ワンタイムパスワード送付用メールアドレス選択」, it lists the registered
addresses as radio buttons, and it goes on with 「次へ」, a link. A dialog then
asks
「以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？」
with 「はい」 and 「いいえ」. The second asks for the code and does not say it
was sent. No handler fitted either page, so every login was left to the person.

**Decision** (owner, 2026-12-24 17:22 UTC, on a card: "Choose, send, and enter
the code too"). When the page offers one address, Pateat chooses it, presses
「次へ」 and 「はい」, then types and submits the code that arrives. The card
said that each time the page shows, one mail is sent. With two addresses or
more, the choice is the person's.

**The recipe.** The judge names the button and the channel (`codeDestination`),
and the recipe gets a handler:

```json
{ "kind": "code-destination", "path": "/tp1web/pc/U990102SCR.do",
  "target": { "by": "text", "value": "次へ" }, "channel": "email" }
```

It is one click with the purpose `advance`, marked `sendsCode`, which no route
step may carry. The button may be a link, unlike any other handler's. The
service keeps it only when a heading asks where to send a one-time code
(`asksForCodeDestination`), no heading or title names a payment, an order or a
change to the account, the button's label and text only go on (`goesOnToCode`:
「次へ」, "Continue", "Send code"), and the page has no field or select
(`not-code-destination` otherwise).

**When it is entered.** By a login that typed its password already, is not
fill-only, a sign-in fill, watched or at a stop, in the tab's own page on the
recipe's origin, while no fill field of the route shows. It needs the login's
wait for the code, so the site sends no code Pateat could not type
(`no-code-wait`), also when the person stopped that wait; a wait for the other
channel, registered before the judge learned the handler, is replaced. One login
enters one
such handler: a second page that asks where is the person's (`code-used`), and
so is the same page shown again (`shown-again`). The handler counts for the wait
like a `sent-code` handler, so the wait is registered before the password is
sent.

**What the page must be** (`codeDestination`, read when the handler is entered,
again before the click and again after the radio button is chosen):

- the heading, title and button as above (`code-task` otherwise);
- no shown field, select or text area, no amount in the button's form, and no
  open dialog in front of the button (`code-beside`);
- exactly one shown radio button, enabled (`code-destinations`). Its text is
  never sent. (Since
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone) it is read in
  the page, and an address beside one phone counts too.)

**The press.** The radio button is clicked, and the button pressed once it takes
a click. The document then waits, on the page's own changes and within the
operation's 15 seconds, for a question, also while the page turns the button
busy; it stops at a field to fill, as the code's page shows. It presses the
control that agrees only when all of this holds:

- it is the only such control (はい, OK, Yes, Send) that did not show before;
- its open dialog, or without one the largest part of the page around it that
  does not hold 「次へ」, also got a control that declines, and holds no field
  and no amount;
- that part's text, without its answers, asks only that (`asksToSendCode`): one
  sentence says a one-time code is sent, one asks that or a bare
  「よろしいですか」, and every sentence is made of words Pateat knows for it or
  is a whole note it knows, such as what to do when no mail comes. An unknown
  word leaves the question to the person, because a list of refused words always
  misses one (skipping the code, trusting the device);
- the page did not only draw its own button again;
- a form that control submits goes where ADR 0051 allows, as for any click.

Any other question stays open for the person, and the login holds its click as
any handler's.

**Two addresses or more.** The page is left to the person, as one that offers no
single address (`code-destinations`), and the login keeps its wait, or registers
one when the judge only just named the handler, so the code the site sends after
the person's choice arrives. The login is then watched, or its result settled as
unknown, and Pateat presses nothing on that page. When the page after it asks
for a code and names no authenticator app, the login enters its `sent-code`
handler, also while watched, or has the judge learn it, and types and submits
the code. The bounds of a watched `totp` hold
([ADR 0027](0027-per-account-login-routes.md)): the tab's own page on the
recipe's origin, not fill-only, not a sign-in fill. Everything a code's fill
checks holds too: the input is empty, and the person typed nothing there. The
person's own steps may have led elsewhere, as to a change of the address, so the
page must also be a sign-in's code page as at a start
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler)):
no other text input, no words of a transfer or a change, and no amount, read
before the code goes in and again before its button is pressed.

The wait ends with the login, or once the code's page was entered and left to
the person for any reason, or when that page already holds a typed code or names
an authenticator app. It ends too when the person types into any text input of a
page after the choice: that page is watched for typing from its first
announcement (`login.sent-code.watch` without a target), since the login reads
it only once it settled, and a code they sent meanwhile must not be followed by
another. After that, and after the popup's Stop, the login registers no other
wait. A page left to the person for any other reason ends the wait as before.
While the person chooses, the badge and the popup show the wait.

**The code page after it.** The page before it already said where the code went,
so this page need not. In a recipe with this handler, the service keeps the code
page's `sent-code` handler unless its words name an authenticator app
(`codeWasSent`). When the judge found no source for the code, the service keeps
both that handler, if the recipe's addresses share one channel, and a `totp`
one, as another account may use an app on that page. A login that
entered this handler enters and fills `sent-code` under the same rule, and a
`totp` handler only when the page names an authenticator app. A login that
reached the code page without the choice follows the usual rules of both.

**Known limits.**

- Addresses drawn without radio buttons, or listed in a select, are left to the
  person, and so is a question whose answers are plain elements that say nothing
  of being controls.
- After the person chose among several addresses, the code is typed only while
  the background worker that holds the wait still runs; since
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone) one of either
  channel. A code sent to an address
  other than an item's username that is an address stays the person's, as for
  any login.
- A page that sends the code by a plain link to another page is pressed only
  when the link stays on the page's origin.

The bank refuses connections from the cloud and was not opened for this change.
The pages were rebuilt from their descriptions in the judge's log and from the
issue; their markup is inferred. Tested with synthetic pages, unit and browser
tests only.

## Amendment 2026-12-25: the first code page of a site

The design is an agent's choice. What it sends to the service is the owner's: on
2026-12-25 at 05:07 UTC the owner chose "send the site's name and the page's
title" on a decision card, over sending the site only and over sending nothing
more.

On APA Hotel's first login with a code
([#2327](https://github.com/risu729/pateat/issues/2327)), fumi received the SMS
at 03:54:30.8 UTC and the judge named the code page at 03:54:31.1. The wait,
registered only then, never saw the SMS, because fumi offers a source once. The
recipe already had its signed-in markers from logins without a code, so nothing
in it tells which login will be the first to meet a code page.

Which click the wait stands beside is replaced by
[the amendment of 2026-12-26](#amendment-2026-12-26-a-login-waits-from-its-first-click).

**The wait.** A login of the `password` route whose recipe has no `sent-code`
and no `code-destination` handler registers a wait beside its last click that
submits: a `code` on `any` channel, with the page's title, the site and its
senders as any wait. Not a fill-only login, a sign-in fill or an SSO hand-off.

- **The click does not wait for it.** Most logins meet no code page, and a slow
  or unreachable service must not hold them. The page's title is read before the
  click and the request leaves right after, while a site's mail or SMS takes
  seconds to reach fumi. The code page's handler waits for a registration still
  under way, and registers its own wait when that one failed.
- **The person does not see it.** The badge and the popup show the wait only
  once the login enters a code page.
- **The code page takes it over.** From then on it is that page's wait. A code
  of either channel is typed, unless Pateat chose where it goes at a first login
  ([amendment of 2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed))
  or chose a mail
  ([of 2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone)):
  a code of the other channel is then claimed, ends the wait `unreadable` and
  leaves the page to the person. A wait past its expiry is replaced.
- **It ends as any wait**: with the login, or once the page is left to the
  person. That now also holds for a login that ends without a step's result, as
  when its sign-in brings a page of another origin (`sentCodeOver`): until this
  amendment such a login's wait stood until its tab closed or it expired. A
  registration that completes after its login ended is removed at once.
- **None beside another wait of the site.** A code that fits two waits is given
  to neither. So a login registers no such wait while another login of the
  browser waits for a code of the site, and drops the others' once its own page
  asks for one.
- **At most four** such waits stand at once in one browser, of the eight the
  service holds for an owner over all browsers, so many tabs that log in
  together leave room for the waits of known code pages. A login past that
  registers on the code page, as before.
- **The log** has `login.code-wait` `registered` with the reason `first`. A
  device without a paired service logs nothing, since every password login
  would.

**Costs, accepted.**

- Each password login on a recipe without a code page sends two more requests,
  one to register the wait and one to remove it, every time and not only the
  first. So the service learns the site and the page's title of such a login
  too; the privacy page says so.
- A code that comes for the site while the login still runs is claimed, also
  when the login then leaves its page to the person, so fumi does not notify the
  person of it; the popup says that a code came and was not typed, as for any
  wait. On a site whose code page Pateat never learns this recurs.
- Two browsers of the owner that log in to one site at the same time still hold
  two waits, and a code then goes to neither.
- Mail and SMS with one code that name no site reach the model check while such
  a login runs, for seconds in most logins.

**Rejected.** Letting a wait take a code that came before it: the service would
have to keep codes no wait matched, which it could not encrypt to a wait's key.
Registering only while the recipe has no signed-in markers: APA Hotel's recipe
had them. Holding the click for the registration, as on a known path: it would
slow every password login.

Tested with synthetic pages, unit tests only; not yet checked on a real site's
first login.

## Amendment 2026-12-25: a route that submits nothing

Which click a wait stands beside when the recipe knows no code page is replaced
by
[the amendment of 2026-12-26](#amendment-2026-12-26-a-login-waits-from-its-first-click).

**Problem.** Vercel's stored route types the address and presses "Continue with
Email" ([#2292](https://github.com/risu729/pateat/issues/2292)). The recipe
holds that press as an `advance`, since a password page could have followed, and
it knew the page that asks for the mailed code. The wait was registered only
before a route's last `submit`, which this route does not have, so the login
registered it on the code page. The service's records of 2026-12-25 fit that:
fumi offered the code mails of 04:53:39 and 05:30:35 UTC and no wait took them,
while the logins waited until 04:54:10 and 05:32:14. A mail of 04:50:14 was
taken, so the wait sometimes came first.

**Decision** (by an agent). On a route without a step that submits, its last
step that advances counts as the click that leads to the code page. With a known
code page the wait is registered before it, as before a submit. With none, a
wait is registered beside it only when it is the button that the recipe says
sends a code (`sent`), since most such buttons lead to a password page. Steps
that a login never runs do not count, as the password's for an item without one.

**Limits.** On a route that does submit, a code mailed after an earlier step
that only advances still finds no wait. Before a known code page the click now
waits for the registration on such a route too, for at most the service's
15-second bound, and the popup shows the wait even when a password page follows.
A registration that took all of that bound also used up the click's own time, on
any route, so the click never went to the page; that time now starts after it,
except for the click that submits a typed TOTP code.

Tested with synthetic pages, unit tests only; not yet checked on Vercel.

## Amendment 2026-12-25: a link from the site's operator

**Problem.** On 2026-12-25 at 06:22 UTC the owner's login on
`platform.claude.com`
([#2049](https://github.com/risu729/pateat/issues/2049)) worked up to the end,
but the mail comes from `mail.anthropic.com`, so the login waited 7 seconds for
a press in the popup
([amendment of 2026-12-24](#amendment-2026-12-24-a-sign-in-link-from-another-domain)).
The owner wrote at 06:23 UTC: "can't we automate this? i don't want to click the
popup for this".

**Decision.** The owner asked for the automation; the conditions are an agent's
choice, told to the owner before the merge. When the sign-in page itself names
the mail's domain as the site's operator, Pateat opens the link at once. This
replaces "Without a press nothing opens" of the amendment of 2026-12-24 for such
mail only.

**Who the operator is.** Just before the `sent` route's press, the page is asked
for the hosts its terms and privacy links lead to (`login.terms.hosts`,
`apps/extension/src/page/terms.ts`). `platform.claude.com/login` links its
commercial terms, its usage policy and its privacy policy to
`www.anthropic.com`:

```json
{ "ok": true, "hosts": ["www.anthropic.com"], "doubted": [] }
```

The operator is the one registrable domain all of these lead to, here
`anthropic.com`, and mail of `mail.anthropic.com` is its mail
(`apps/extension/src/login/runtime/site-operator.ts`). There is none, and the
popup asks as before, when the links name the site itself, a second domain or
nothing.

- Only shown links are read whose own text or label speaks of terms or privacy.
  One in an article, a feed, a comment or a quotation, or marked `ugc`,
  `nofollow` or `sponsored`, may be a user's: it names nobody, and neither does
  one that is not https or runs a script. Such a link still speaks against an
  operator it does not lead to (`doubted`), so the popup then asks. While a
  dialog with an input is open, only its links are read, since the page behind
  it may be anyone's writing.
- Only the page of the press is asked, in the tab's own document on the recipe's
  site, once for each press. A wait registered later, on the page that says a
  link was sent, has no operator.
- A domain that anyone can have send words of their own to any address says
  nothing about who sent a mail: a mailbox provider's, or that of a service that
  shares files, pages or events by mail (`ANYONES_MAIL`, about 65 domains such
  as `yahoo.co.jp`, `gmail.com`, `google.com` and `notion.so`). These are left
  out before the links are counted, so the Google links of a reCAPTCHA notice
  neither name an operator nor hide one. The site's own domain is never left
  out: Medium's own terms link says that Medium runs it. It is a list of
  senders, not of sites, and gives no site a behaviour of its own
  ([ADR 0033](0033-no-site-specific-features.md)).

**What does not change.** Every other condition of the amendment of 2026-12-24
holds: the mail's authenticated domain, the time, one https link to the site
itself, one fitting wait, the login watched in the link page's document, and a
recipient that is the item's username. They are checked twice, the last time
right before the tab moves, so a withdrawal, a Stop or the login's end in
between still wins. The link opens once, in the login's tab. Nothing is saved
and the service is told nothing: it still answers fumi `not_applicable`, so fumi
notifies the person of the mail, as when the popup asks. The log has
`login.code-wait` `opened` with the reason `via-operator`.

**Risks, accepted.**

- Mail the operator sends to the person for somebody else's action, such as "Is
  this sign-in yours? Approve it" or a team's invitation, could hold one link to
  the site and arrive during the wait. Opening it could approve that action.
  Mail of the site's own domain has carried this risk since delivery 8.
- A page that has no terms links of its own and shows a user's link named
  "Terms" outside the marks above would name that user's domain. The mail must
  then also reach the person's own address during the wait.
- A second domain's mail ends the asking only when it comes before the
  operator's; a link opens as soon as it is there.
- `ANYONES_MAIL` can miss a domain. Such a domain still counts only for a site
  whose every terms link leads to it.

**Rejected.** Letting a model judge the sender: whoever sends a mail chooses its
name, subject and domain. Opening any single link that fits: that is the attack
the press was made for. Learning the sender from the first press alone: a press
would remain for each site, and "Always open from this sender" does this
already.

Tested with synthetic pages, unit tests and a fake service. The hosts were read
once from the real `platform.claude.com/login`, without signing in. Not yet
checked in a real login.

## Amendment 2026-12-25: a first page that only goes on

**Problem.** The owner's item for V Point (`tsite.jp`) holds a 16-digit number
as its username and neither a password nor a passkey. The first page asks for
that number and has 「次へ」, which leads to a choice of method and then to a
page with 「メール送信」. The recipe knew the number and 「次へ」, but no button
that sends a mail, so nothing started (2026-12-25 03:42 UTC, `login.refused`
`no-route` `sent-not-taken:repair-not-due`). A repair could not help: no button
on that page sends one.

**Decision** (owner, 2026-12-25 05:07:30 UTC, on a decision card about a written
proposal: go on automatically up to typing the mailed code). It is built in two
steps. This amendment is the first: the first page. Choosing the mail among the
methods and pressing the button that sends it come after the texts of those
pages have been read in the owner's Chrome. No rule names a site
([ADR 0033](0033-no-site-specific-features.md)).

**The route.** A recipe without a `sent` button offers the `sent` route when its
steps only type the username on the start page and end with an `advance` click
there (`identifierOnlyButton`). The login types and presses the same two steps.
A recipe whose steps go on to a password page, type anything else or sign in
with that button has no such route, as before.

The rest is an agent's choice within the approved proposal:

- **The press counts as a submission**, as any press of the route does, and a
  wait for a code or a link is registered before it: on many sites "Continue"
  alone sends the mail.
- **The next page** is judged as any page after a login's press. A code page or
  a link page is handled as after a known button. Any other page is left to the
  person, with the login watched and its wait kept.
- **A link page teaches the button.** When the next page says that a link was
  sent, the recipe learns that this Continue sends it (`sent`).
- **Not where the site takes a password.** When any layout of the recipe types a
  password or knows a button that leads to one (`password` handler), an item
  without one starts nothing (`sent-not-taken:password-next`): the person may
  have forgotten to save the password, and the username would be sent for
  nothing.
- **No repair for the button.** A recipe that offers the route this way is no
  longer sent for repair to learn a send button.
- **Two starts in 10 minutes.** Such a login mostly ends with the person, so the
  limit of [ADR 0062](0062-log-in-again-after-a-logout.md) C, which counts
  logins that signed in, does not stop a repeat in another tab. A login that
  Pateat starts by itself this way is counted when it starts, for each site,
  item and normal or incognito session, and a third within 10 minutes does not
  start (`sent-not-taken:start-limit`). The person's own start from the popup is
  neither held nor counted; an account chosen because the page shows its
  username is Pateat's own start, here and for the hold of a login that starts
  at a code page ([ADR 0049](0049-start-at-a-later-step.md)). The counts are
  kept for the browser session, without the username.

**Costs, accepted** (in the proposal the owner approved).

- An item with a username and neither a password nor a passkey now has its
  username typed and sent on any site whose first page only goes on, also where
  the person forgot to save the password. On some of these sites the press sends
  a mail.
- Such a login does not learn an ordinary password page that comes next. Until
  an item with a password logs in there, the username is sent again on each
  visit, within the limit above.
- Once a link page taught the button, the first later login with a password on
  that site stops at its password page, since the recipe it learns no longer
  offers the link. The next one runs through.
- A login left on the next page is watched for up to 10 minutes, and until then
  no other tab of the site logs in by itself.

Tested with synthetic pages and unit tests only; not yet checked on V Point.

## Amendment 2026-12-25: a choice of method and a button that sends

**Problem.** After V Point's first page (the amendment before this one, checked
in the owner's Chrome on 2026-12-25 at 09:32 UTC) come two more pages. Neither
has a heading element or a radio button.

- 「認証方法選択」 has the buttons 「Eメールで認証する」 (under it:
  「登録されているメールアドレスに認証コードが送信されます」),
  「電話で認証する」 and 「戻る」. No handler fitted it.
- 「確認コード送付」 says 「以下のメールアドレスに認証コードが送信されます」
  over one masked address and has 「認証コードを送信する」 and 「戻る」. The
  judge named the button (`codeDestination`), and the service refused it: no
  heading asks where to send the code.

**Decision** (owner, 2026-12-25 05:07:30 UTC, the same card as the amendment
before: go on automatically up to typing the mailed code). A login without a
password that Pateat took past its first page chooses the mail, presses the
button that sends the code, and types the code that arrives. Each such login
makes the site send one mail.

The rest is an agent's choice within that decision.

**The choice of method** is a handler of its own, a click that advances:

```json
{ "kind": "email-code", "path": "/tm/pc/login/STKIp0002011.do",
  "target": { "by": "text", "value": "Eメールで認証する" } }
```

- The judge names it (`emailCodeButton`). The service kept it only from a page
  of a `sent` login (from any login's since
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone)), and the
  extension checks the live page again when it enters
  the handler and in the task of the press (`email-code-choice`).
- The button's whole text, hidden text and accessible name included, must be one
  that takes a mailed code (`namesEmailCode`): 「メールで認証」, "Verify by
  email", "Email me a code". A bare "Email", a link sent by email, an address to
  confirm or change, and a button that also names the phone are none.
- It must be the only such button. (A login with a password asks more since
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone).) The page shows
  no field, no amount in the button's form and no dialog in front. Its texts
  must name a one-time code, no payment, order, change, registration or reset,
  and no code already sent. Its title, headings and short lines must name no
  other task with the account, such as setting up two-step verification or
  adding a number. One of them must itself name the confirmation of a sign-in in
  known words only (「本人認証」, "Verify your identity"), and every heading
  nothing else: refused words alone would always miss one. Links, header,
  navigation and footer do not count.
- Only a login on the `sent` route that pressed the route's button enters it, in
  the tab's own page on the recipe's origin, once. A login that typed a password
  left the page to the person until
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone); it now enters
  it too.
- The press may itself send the code, so it needs the login's wait
  (`no-code-wait` otherwise), as a `code-destination` handler does. A code page
  after it need not say that its code was sent, only name no authenticator app.

**The button that sends** stays a `code-destination` handler, with two changes:

- A page whose headings do not ask where the code goes also counts when one of
  its sentences says it (`saysWhereCodeGoes`) and the button's own text says
  that it sends a code (`sendsCode`): 「認証コードを送信する」 or "Send code",
  never 「次へ」 or 「送信」. Every word of that sentence must be one that
  `send-question.ts` knows, as for the question after the press, so a condition
  or another task does not count. The page's other texts are checked as above,
  none may speak of a call or a voice, and the page shows no amount anywhere.
- Such a page shows one button that sends, at most one address or phone number,
  and no radio button, box to tick, list or button with an address on it: it has
  nothing to choose (since
  [2027-01-02](#amendment-2027-01-02-a-button-that-says-where-it-sends-the-code)
  the sending button itself may show the address). Nor may a heading ask where
  the code goes: without a radio button, how the page lets the person choose is
  not read. A number of 7 to 15 digits or marks counts as a phone number, and so
  does a shorter one that ends in two digits after a mark (`•••34`); a longer
  one is a member's or a card's. This replaces the first known limit of the
  amendment of 2026-12-24 for such pages.

The service learned the page after the choice of the mail as an emailed code's
from a `sent` login only; since
[2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone) it does so from
any login.

A login that pressed the `sent` route's button may now enter the handler, not
only one that typed its password. The second change also holds after a password,
where the owner had already decided that Pateat sends the code when a page
offers one address (2026-12-24).

**Known limits.**

- A site that offers only a text message or a call is left to the person.
- The page is read by its words, in Japanese and English. A page with other
  words is left to the person.
- The service reads at most three texts near the buttons, so it learns nothing
  from a page whose sentence comes after three others.
- A page is left to the person when no short text of it names the confirmation
  of a sign-in, or a heading names the site beside it.
- Whose address or number the page shows is not checked. (Since
  [2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone) the address is
  where Pateat chooses it beside a phone or after a password.)

Tested with synthetic pages modelled on the two pages as they were read, unit
and browser tests only. The last page, which takes the code, was not read.

## Amendment 2026-12-25: a choice to register this browser

**Problem.** クロネコメンバーズ' code page
([#2327](https://github.com/risu729/pateat/issues/2327)) has two required parts:
the mailed code, and 「端末(ブラウザ)登録」, a choice by radio buttons whether
to register this browser. Its button 「送信する」 stays disabled until one is
chosen. So the code alone did not finish the login, and a button still disabled
after the code went in read as a page that checks the code itself.

**Decision** (owner, 2026-12-25 09:12 UTC, in the project thread: "You may send
it without registering"). Pateat chooses the option that declines, then types
the code and presses the button.

An agent chose the rest. No rule names a site
([ADR 0033](0033-no-site-specific-features.md)), so it holds on every code page:

- **When.** Before the code of a `sent-code` or `totp` handler goes in, once the
  checks of the form and the code passed (`declineTrust`). A refused code
  chooses nothing. The page then gets a frame to take the choice, and the form's
  destination, the field and the page's words are checked again before the code
  goes in, since the page's own handlers may have changed the form. A check that
  then fails reports nothing typed, as no code went in. The watch of the code's
  submission starts after the choice.
- **Which choice.** Two radio buttons of one `name` in the code's form (or the
  form's only two without one), both shown (or drawn by a shown label) and
  enabled, none chosen. Their heading and labels must name the device or browser
  and that the site knows it again, and none of a list of words for another
  choice, such as other devices, a newsletter, a card, a passkey, an account or
  a removal; one option must decline and the other agree (`trustDeclined`). A
  note after an option, in brackets or on its own line, is not read as its
  answer.
- **A bare yes or no.** Each option must say itself whether the device is
  registered. 「いいえ」 or "No" is the person's: whether it declines depends on
  its question, which may ask to skip the registration, or whether the computer
  is shared.
- **The heading.** What the page states the group is for (`aria-labelledby`,
  `aria-label`, a `<legend>`), else its `<dt>` or `<th>`, else the text before
  the first button inside what holds both, else the text above the group. A
  container that holds the code's input too heads more than the choice.
- **What stays.** A choice the person or the page already made is kept, also one
  that registers: a page's own first choice looks like the person's. The person
  also keeps a choice with other words, a checkbox, a select, three or more
  options, and buttons a script draws. Pateat chooses no option it does not read
  as declining.
- **Nothing is sent.** The texts are read in the page and not logged.

The cost is that such a site asks for a code at every login, which Pateat types.

Tested with synthetic pages. The site's real option texts have not been read
yet; the check in the owner's Chrome follows.

## Amendment 2026-12-25: a dialog that asks whether to stay signed in

**Problem.** On 国立国会図書館サーチ
([#2344](https://github.com/risu729/pateat/issues/2344)) the press of
「ログイン」 on the code page sends nothing yet when its box to stay signed in
is not ticked. The page opens a modal dialog,
「「ログインしたままにする」設定の確認」, with that box again and a second
「ログイン」. Pateat had typed the code and pressed the button, and the login
then waited for the person.

**Decision** (owner, 2026-12-25 09:17 UTC, in the project: "The NDL one is the
same case as Kuroneko"). Pateat signs in without staying signed in: it leaves
the box unticked and presses the dialog's 「ログイン」.

An agent chose the bounds. No rule names a site
([ADR 0033](0033-no-site-specific-features.md)), so it holds on every code page
(`staySignedInAnswer`):

- **When.** After Pateat itself pressed the button that submits a one-time code,
  a handler's or a route step's (`codeSubmit` with the command), in the page
  itself. A frame may be taken away as soon as its code is accepted, and the
  step's answer must leave before that, so a frame waits for nothing. The dialog
  is waited for at most 1 second and read again at each change of the page. The
  wait ends at once when the page leaves its path or its document
  ([ADR 0082](0082-waits-on-signals.md)).
- **Which dialog.** The one modal dialog that opened after the press. Each of
  its sentences must be a known one about staying signed in, matched whole: how
  long it lasts, that no login is needed meanwhile, or to leave the box on a
  shared computer (`asksOnlyToStaySignedIn`). Two reviews showed why: a list of
  refused words missed the registration of a device and the end of other
  sessions, and a list of known words let them combine into a subscription's
  renewal.
- **Which box.** Its only field is one checkbox whose whole label says to stay
  signed in, enabled, not required and not ticked. A label with a "not" would
  mean the opposite, and is not known.
- **Which button.** The only one there with the text of the button just pressed
  and no other name, and that text only says to sign in. One that says yes, OK,
  confirm or next is the person's, and so is a dialog with a button that says
  no: beside a question, that press would agree to stay signed in. Every other
  button must only close, and a link may only close or name a page of help; each
  counts by every name it has, shown, read out or drawn. The destination of the
  dialog's own form is checked as any press's is, and the dialog is read again
  right before the press.
- **What is not read.** The person's is also a dialog that holds a frame, media,
  a page's own undefined element, an image that is not marked as decoration, a
  drawing with a name outside such a control, text for the eye alone, a script's
  own control, a control that draws into a shadow tree, an amount or a part
  still loading, one that is itself a form, or one that has a name or
  description elsewhere on the page with other words or none. What a style sheet
  draws, what a drawing without a name shows and a paragraph that comes after
  the press are not seen.
- **What stays.** Any other dialog is the person's, also one whose box the page
  ticked itself. Pateat never changes the box.
- **Nothing is sent.** The dialog's text is read in the page and not logged.

This is the reverse of a native login's *Yes* on a page of its own that asks the
same
([ADR 0065](0065-optional-pages-after-a-sign-in.md#amendment-2026-11-22-a-native-login-presses-yes-on-a-stay-signed-in-question)),
which the owner chose for identity providers; here the person's site asks beside
a box that the page leaves unticked.

The costs: such a site asks for a login again once its session ends, and a code
page that neither leaves nor opens a dialog answers up to 1 second later.

Tested with a synthetic dialog that has the heading, box, help text, icons and
names of the site's published scripts. One paragraph of the real one comes from
the site's content server, which refuses to give it outside the dialog (403), so
its words are unknown. If they are not among the known sentences, the dialog
stays the person's until they are added; the check in the owner's Chrome, once
the site asks for a code again, shows which.

## Amendment 2026-12-25: a mailed link for an item with a password

**Problem.** Beem's login page
([#2384](https://github.com/risu729/pateat/issues/2384)) asks for the email
address alone and then says "Click on the link in the email we sent to" it. The
owner's item for it holds a password, which that page never asks for. An item
with a password takes the `password` route, whose two steps there are the same
as the `sent` route's. The judge answered `link` (2026-12-25 05:10:30 UTC), but
the service kept no `link` handler, as the login was not on the `sent` route,
and the extension read none. The link was mailed and nobody opened it.

**Decision** (by an agent). A `password` route that types the `username` alone
and ends with a press (`typesUsernameAlone`), without an alternative or a
`password` handler, submits what the `sent` route submits. So on such a login:

- the service keeps the judge's `link` as a handler, and the recipe learns the
  button as its `sent` button, as after a first page that only goes on;
- once the recipe knows that page, the extension registers the wait for the link
  before the press, reads the page, and opens the link under all the checks of
  delivery 8 (`followsSentLink`): the same tab and document, a link of the site
  or a sender it takes, and the item's username as the recipient.

It holds only in the tab's own page and for a login that runs its route from the
first step to the end: not one that only fills, that starts at a later page,
that stops before a password, that hands off to a site's SSO or that started at
an account list. (Since 2026-12-26 a stop
[just past the route's last step](#amendment-2026-12-26-a-mailed-link-for-an-item-with-a-passkey-alone)
does not keep it out.)

- **A password page on the link page's path.** A link page has no element, so a
  page that replaced the address with a password on the same path looks like it.
  A login that may type a password enters the link page only once the page has
  loaded and shown no password input for a second, the time a next page must
  show its own input before it is learned.
- **A code instead of the link.** A wait for a link alone never brings a code.
  When the page after the press is known or judged to ask for one, the login, on
  the `sent` route too, drops that wait and registers one for the code. A code
  that came before is the person's. A code page on the link page's own path that
  the recipe does not know is still read as the link page, as a link page may
  show a code's input itself.

**Why the item does not take the `sent` route.** It would have to come before
`password` for such an item. A login there never learns a password page, so
where a site mails a link to one account and asks another for its password, the
second would never get past that page. On the `password` route the page can
still be learned as the route's next one.

**Costs and limits.**

- The first link of a site may still be the person's to open. Where the recipe
  knows the `sent` button, the wait beside the first press takes a code only,
  since a link it took could be lost where the recipe cannot learn the page.
  (Since 2026-12-26 every first press has such a wait, known or not.) Elsewhere
  a wait for a link starts once the judge named the page, and a mail that came
  before is not matched. The next login opens the link.
- On a site with both kinds of account, a login that ends on the password page
  registered a wait for a link that never comes, and the popup shows it. Once
  the recipe learned the password page, it drops the link page, and links are
  the person's again. As before, the login that learns it stops there, and a
  recipe that already knows a signed-in page's marker learns no further page.
- A recipe whose one press is held as a `submit` and that has no `sent` button
  learns no link page.
- A page that says a link was sent while it only hides its address input in the
  same document is still read as the sign-in page on this route, and so never
  judged; the `sent` route has a rule for that
  ([ADR 0029](0029-local-sign-in-state.md)).

A page judged `challenge` before this change is not judged again for its
revision and inputs, so Beem's recipe has to be revoked once to learn the page.

Tested with synthetic pages, unit tests only; not yet checked on Beem.

## Amendment 2026-12-25: a wait that belongs to no login

The owner decided on 2026-12-25 at 12:08 UTC that a code sent to the person that
a page asks for after the login "goes in automatically and no button is
pressed", and that "a page that reads as a transfer or an order waits for the
popup's Fill". The second half no longer holds since the
[amendment of 2026-12-31](#amendment-2026-12-31-codes-and-choices-where-money-may-move).
Which pages, when the wait starts and ends and what counts as
money are in
[ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login).
What changes here is an agent's choice:

- **The wait** is a `code` on `any` channel, registered as a login's is, with
  the site's learned senders. It sends no page title, as a signed-in page's
  title can name the person.
- **It gives way to a login.** None starts while a login of the site waits or
  its wait is being registered, and one that stands ends when a login of the
  site starts or registers its own, as a code that fits two waits is given to
  neither. It counts among the four waits the person does not see yet.
- **It teaches no sender**, as no login's result confirms the code.
- **The popup** shows it as a login's, once the page shows the code's field.
  Until the
  [amendment of 2026-12-31](#amendment-2026-12-31-codes-and-choices-where-money-may-move)
  a page that may move money had a button **Fill the code** there, and its own
  badge and notice.
- **The notices** no longer say "this login", as a page after one may have
  waited.

## Amendment 2026-12-25: a code asked for after a mailed link

**Problem.** Beem ([#2384](https://github.com/risu729/pateat/issues/2384)) asks
for more after its link. The page that says "Click on the link in the email"
asks its server every five seconds whether the link was opened, then shows
"Verify your mobile" in place, with `<label for="mobile-verify">6-digit
code</label>`, `<input placeholder="000000" maxlength="6">` and **Verify**
(its public script, read on 2026-12-25 at 14:27 UTC). In the owner's Chrome the
link was opened by hand in another tab, the login's tab went on to that page,
and nothing was typed until the watch ended after ten minutes (13:33 to 13:43
UTC). Four things stood in the way:

- the watched document reports a changed code page only by an input that marks
  itself as a code's, and this one has no `id`, `name` or `autocomplete`;
- the page's description left the input out, as nothing named it;
- a watched login entered no `sent-code` handler but after the person's choice
  of an address;
- the page never says that a code was sent.

**Decision** (by an agent). While a login waits for a mailed link, or opened it,
the page after the link's may ask for a code the site sent. That page is another
document, another path, or what the link's page changed to in place:

- **Seeing the page.** The document is asked to report its first text input
  that a code may go in too (`plain` of `login.code.watch`), also after the
  person chose an address. It is then read as any changed code page is.
- **Describing the input.** A judged page's only text input limited to 6 to 10
  characters is located by its visible name
  ([ADR 0037](0037-fields-by-visible-name.md)) when that name is digits, as the
  placeholder `000000`, which is sent as `[number]`. A name in words, which may
  be the person's own, still leaves the input out. A `<label>` whose `for` names
  nothing on the page counts as text beside a field, not as another control's.
- **Entering it.** The login takes over and enters a `sent-code` handler there,
  as after the person's choice of an address. The page need not say that a code
  was sent, only name no authenticator app, and the input must be empty.
- **Keeping it.** The service keeps the page's `sent-code` handler in any recipe
  that has a `link` handler, when the page names no authenticator app
  (`codeWasSent`). Only a login that waited for a link then enters it. The first
  build lacked this. In the owner's Chrome the judge answered `sms` for Beem's
  page on 2026-12-25 at 17:43 UTC, and the service dropped the handler as
  `words-unsent`, so nothing was typed. A page judged that way is not judged
  again in the same revision, so Beem's recipe has to be revoked once.
- **The person first.** Their typing is watched from the page's first
  announcement on, as after their choice of an address: it ends the wait, and
  Pateat types no code after theirs.
- **The wait.** fumi offers a source once, so the wait has to stand before the
  code comes. One for a link alone is replaced, when the page goes on, by one
  that takes a link or a code on any channel. The old one stands until the new
  one is registered, so a refusal or a slow answer loses nothing. A code that
  comes by SMS before the page shows is kept for it, and the popup still stops
  it. Once the page is known, the same wait is the code's. When Pateat itself
  opened the link, also at the person's press, and the recipe knows a code page,
  a wait for its code starts at once.
- **The first login.** A page that says a link was sent is entered only after
  it stood for a second. A login that has just learned it now waits for that
  too, and registers a wait for the link where it had one for a code; before, it
  left the page to the person without watching the mail.

**Beem's link stays the person's to open.** fumi does not offer it: "Confirm
Login" approves a login that waits elsewhere, and fumi leaves such links out.
Pateat opens a link in the login's own tab, which would end the page that waits
for the approval, so the link must not be offered before Pateat can open one in
another tab.

**Costs and limits.**

- A code or link that comes before the page is known is lost on the login that
  learns the page; later logins wait for either from the press.
- For the moment between the new wait's registration and the old one's removal,
  a link fits both and is given to neither; the person opens it.
- On a link page that shows some other text input later, the wait widens and
  the page may be judged once.
- A code by email without a link, on the link page, is still not typed later.
- The judge named the code, its button and `sms` in three of three runs on a
  synthetic copy of the page (`en-mobile-code-unsaid`, about 0.02 USD each).

Tested with synthetic pages only; not yet checked on Beem. Whether fumi offers
Beem's SMS is not known either.

## Amendment 2026-12-25: a send button beside the code's input

**Problem.** After the password, SmartEX
([#2343](https://github.com/risu729/pateat/issues/2343)) shows
「ワンタイムパスワード入力」, one page with two steps. STEP1 says
「ご登録済みの電話番号にワンタイムパスワードを送信します。」 and has the button
「SMS送信」. STEP2 has the input for the code, to be submitted with
「OK 次へ」. The judge named the input and no button that submits it, so the
page's code was dropped (`submit-unnamed`). Even with that button, a login would
have waited there for an SMS that nobody had asked for: 「送信します」 reads as
a page that sent its code.

**Decision** (owner, 2026-12-25 11:59 UTC, on a card: "May Pateat press a button
that makes a site send a confirmation code, such as SmartEX's 「SMS送信」, once
after it entered the password?", answer: "SMS and mail may both be pressed").
The card said what that means: it presses the button once, then enters and
submits the code that arrives, and each login brings one SMS or mail. It also
said that Pateat never presses on a page that sends a code again or lets the
person choose a number.

The rest is an agent's choice within that decision.

**The recipe** keeps two handlers of the page, never the first without the
second. The `code-destination` handler names the code's input too (`field`), and
the `sent-code` handler of that input types and submits the code:

```json
{ "kind": "code-destination", "path": "/RSV_P/ClientService",
  "field": { "by": "name", "value": "tx01" },
  "target": { "by": "name", "value": "b3" }, "channel": "sms" }
```

The judge names both on one page, and the service then keeps both or neither.
When the button fails a check below, the code's handler is judged alone, as
before: such a login may wait on the page for a code the person asks for, and
presses nothing. When the person presses a button there whose whole text sends a
code, a document of the same path that shows the code's page again is still that
page (below). The judge's instructions changed, so a page judged before is
judged again.

**The page** (`ownCodeDestination`) is read when the handler is entered, when
the step looks for its button, and once more just before the first pointer event
of the press. Right before the click itself only the path, the time left, a
cancelled login and the person's own press are checked again, not the page's
words. It must hold all of this:

- The code's input is its only field, and empty (`code-beside`, `code-typed`).
  Another input, a select, a radio button, a box to tick, a list, an amount or a
  dialog in front leaves the page to the person, and so does any choice of an
  address or a number (`code-destinations`).
- One of its sentences says where a code will be sent (`saysWhereCodeGoes`, as
  for a button that sends without an input). Nothing the page shows says that
  one was sent, in its header, navigation, asides and footer too (`code-sent`).
- Its title, headings and short lines name a sign-in's confirmation and nothing
  else, as in the amendment on a button that sends. A heading may also number a
  step, as "STEP1".
- A sentence that says what the code is for says only signing in or confirming
  who does (`statesOtherPurpose`): 「ログインするには」 and "To verify your
  identity" do, 「カード番号を表示するには」 and "To edit your profile" do not.
  What signing in is made of is listed, not what it is not. What the person
  signs in to is no purpose, as 「マイページにログインするには」 and "Sign in to
  example.com" name it. 「…をご利用いただくには」 counts as signing in only when
  the name before it is a whole part of the page's title or its `og:site_name`.
- The whole text and name of the button say that it sends (`code-task`
  otherwise). Beside the texts of that amendment, one that names only the
  message counts here: 「SMS送信」, 「メール送信」, "Send SMS". Elsewhere it may
  send anything, and the page's own sentence settles it here. 「送信」,
  「次へ」, "Submit" and "Send" never count: they may submit the empty input.
- No other button or link it shows, wherever it is, speaks of a code, of sending
  or receiving, of an address, a number, a phone, a message or mail
  (`mayAskElsewhere`, `code-destinations`): it may send another code or change
  where it goes, as 「もう一回送信」, 「別の番号に送信」, 「電話番号を変更する」
  and "Use a different phone number" do. The words for that have no end, so what
  is harmless is listed: a text that only submits the code, as 「コードを確認」
  and "Verify code", 「送信」 or "Send" alone, and two kinds of links to another
  document. One only helps when no code came, as
  「コードが届かない場合はこちら」. The other names a page that does nothing
  with the code, as a footer does: 「メールマガジン」,
  「お電話でのお問い合わせ」, "Mobile app". A plain "Didn't get a code?" is not
  among them, as it often sends one, nor is 「電話番号の変更」.
- Nor does such a button or a script's link speak of a change, a call or another
  try (変更, 編集, 音声, 通話, 再取得, 再試行; "change", "edit", "retry",
  "voice", "WhatsApp"). A link to another document may, as
  「会員情報の変更」 in a footer, unless it says only that word.
- The button that submits the code shows too, so no code is sent that Pateat
  could not submit.

**When it is pressed.** The conditions of a `code-destination` handler hold: the
password was typed in this login, the tab's own page, the recipe's origin, and
the login's wait. More are needed here, as the page also takes the code:

- The login's wait is replaced by a new one just before the press. A code the
  site sent earlier is never typed as the one asked for. No wait, no press
  (`no-code-wait`), also after a stop in the popup or when the background worker
  restarted before the press.
- There is no press while another login of the site waits for a code, since
  nothing tells whose code comes. The
  [wait of a page after a login](#amendment-2026-12-25-a-wait-that-belongs-to-no-login)
  gives way instead.
- One press for each login. Its record keeps the handler it entered, also when
  the background worker starts again. None in a login that started again because
  the code's page was left (amendment of 2026-12-24). A code the site refused is
  not typed again, and no other one is asked for: once the login entered the
  page's `sent-code` handler, as for a code the site sent by itself, it never
  presses the button that sends another.
- None once the person pressed the button themselves, a trusted click on it. The
  document keeps that at once and refuses its own press in the task that would
  make it. The background keeps it in the login's record (`codeAsked`, from
  `login.document.code-asked`), whether or not the login has a wait, so neither
  the document their press loads, also when it is still being admitted, nor a
  restarted worker presses. With a wait registered before their press, Pateat
  types the code they asked for. One exception: when they press after the login
  already entered the `sent-code` handler, and the page then shown does not say
  that a code was sent, the login ends there (`code-not-sent`) and the code is
  theirs to type. When they press while the login registers the
  new wait for its own press, the login ends at a `challenge`, and that code is
  theirs to type.

**After the press** the page may change in place or load again. The document
waits, within the step's time ([ADR 0082](0082-waits-on-signals.md)), until the
page shows something else than the button's own text, until the button takes no
click any more or says something else than that it is busy, as "Resend code", or
until the page unloads. The login then enters the `sent-code` handler of the
same input, although the send button still shows.

A new document on the same path is the code's page when it shows what that
handler needs: the input, empty and writable, the button that submits the code,
no authenticator app named, and no field of the route as a sign-in's, which may
share the input's name. Each of its changes is read for that, for at most 3
seconds (`CODE_FIELD_WAIT_MS`). This holds for the document the press itself
loads, which may show the button before its input takes a value, and for one
that comes while the code is awaited, once the login or the person (`codeAsked`)
pressed. For the person's press the recipe need not name the button: no code
went to the page, and the login asks for none. When it does not come to that,
the first is left to the person and the second counts as leaving the page, as
before (`code-page-left`).

A login that did not press waits on such a page only when the page says that a
code was sent (`stated-code`), not that it will be. No login starts at the input
of a page with a send button
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-24-a-start-at-a-code-handler)).

**A transparent button.** SmartEX lays its drawn 「ログイン」 over a transparent
submit button
([ADR 0064](0064-enter-in-a-form-without-a-button.md#amendment-2026-12-24-a-transparent-default-button)),
and 「OK 次へ」 is probably made the same way. In the form of a code's input the
description now holds an enabled, transparent submit button (`transparent`) when
a click at its centre reaches it or its drawing. It goes by its own label or the
drawing's, and only the code's submit may be one. When none is described, the
page stays the person's. Enter is no way out: it presses the form's first submit
button, which may be the one that sends the code.

**Known limits.**

- SmartEX's page was read from one description only. Which element 「OK 次へ」
  is, what the page's headings are, and whether 「SMS送信」 loads the page again
  are not known. The page's path is also the password page's: a button that
  shares its locator with one of the route's is not learned (`step-target`).
- A transparent button without an ID or a name has no locator and is left out.
- A page with other words is left to the person, and so is one whose text also
  speaks of a payment, a change to the account or a call. The checks refuse more
  than they must: a link that names a phone, a mail or a number in words not
  listed is enough, a button such as "Change language" too, and so is a purpose
  that names the service by a name its title and `og:site_name` do not hold.
  Whether SmartEX's page has one is not known.
- The service reads no `og:site_name`, so it learns the button of a page whose
  purpose names the site only when the title holds that name.
- A title that names a function of the site rather than the site lets
  「…をご利用いただくには」 name that function, when no heading does.
- The page may change between its last reading and the click, a few pointer
  events later. A change of its words in between, as to 「送信しました」, is not
  seen.
- After the person asked for another code, the wait may still bring one the site
  sent before. The site then refuses it, and the login asks for no other.
- A purpose is found by the words that mark one (ため, には, 際は, 前に, "to",
  "before", "so you can"). One said otherwise, as in a condition
  (「…を表示する場合は」), is seen only when it names a payment, a change or
  another task the earlier amendments list.
- An element that only a script makes clickable is read as a control when it has
  a role, `onclick`, `tabindex` or, for a link, a pointer. One without any is
  read as text. What a frame inside the page shows is not read.
- The person's press is seen only on a button whose whole text sends a code, so
  not on 「再送信」: a document that one loads counts as leaving the page,
  unless the login or the person pressed the first button.
- Without a wait, as with no paired service or after the background worker
  started again, the code the person asked for is theirs to type.
- Two logins of the site that reach their pages at the same moment may both
  leave them to the person.
- A code the person asked for on another page of the site just before, as for a
  transfer in another tab, may arrive for this login's wait and be typed here.
  The site refuses it.
- A login left to the person here types no code they ask for later.

Tested with synthetic pages modelled on that description, unit and browser tests
only. No request went to the site, and no SMS was sent.

## Amendment 2026-12-25: a code sent before its wait

By an agent, within the owner's decision of 2026-12-24 (14:59 UTC) that Pateat
fills in and submits the code of a page that opens directly; not confirmed by
the owner.

**Problem.** JAL mails its code before the code's page shows
([#2063](https://github.com/risu729/pateat/issues/2063)). On 2026-12-25 the
press was at 19:16:01 UTC, the page showed by 19:16:04 and fumi received the
mail at 19:16:05.7. A wait has to stand within about 2 seconds of the page, and
one registered only once the judge knew the page or the login started would come
too late.

**The wait at once.** A code page that a login could start at, but that the
recipe does not know yet
([ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-25-a-code-page-learned-when-it-opens)),
registers its wait when its field shows, before the judge is asked. It is a
`code` on `any` channel for the account that login would use, shown in the popup
once the login takes it over. The login takes over the wait of its own document
and account and registers no second one. It ends when no login starts
(`not-learned`, `not-started`), and as a
[wait that belongs to no login](#amendment-2026-12-25-a-wait-that-belongs-to-no-login)
does: the person types, the page is left, a login of the site starts elsewhere.
None is registered beside another wait of the site.

**The grace.** A wait of a login that starts at a code page, registered by the
page or by the login, also takes a code that fumi received before the wait, but
since the page was requested. The device says how long ago that was
(`sentWithinMs`, from the document's age), at most 30 seconds
(`CODE_SENT_GRACE_MS`), and the service sets the wait's `since` back by it. Its
expiry does not move.

Why this takes no wrong code: it gives exactly what a wait registered at the
moment the page was requested would have been given, and a wait beside the click
that leads to a code page is registered at that moment already.

- A code received before the request belongs to something else, and is refused
  as before.
- After the person pressed a button or link in the document, or Enter, no age is
  said: the code may have been asked for again, and an older one is no longer
  the page's.
- The other rules hold for the earlier code too: the site or its sender, the
  channel, the length, the recipient compared with the item's username, a second
  code that spoils the wait, and a code that fits two waits goes to neither.
  A wait that reaches back can so become ambiguous beside another of the site,
  which leaves the code to the person.
- Durations are sent, not instants, so a device's wrong clock changes nothing.
- 30 seconds bound a page that stayed open unread, as in a background tab. They
  are no wait: nothing is held for them.

It does not bring back a code that fumi had already offered when the wait was
registered. fumi offers a source once, the service keeps none that matched no
wait, and that rejection of the amendment on
[the first code page](#amendment-2026-12-25-the-first-code-page-of-a-site)
stands. The grace covers only the time between fumi's receiving a mail and
offering it.

For the times above: a wait registered from 19:16:04 to 19:16:05.7 takes the
mail as before. One registered later takes it too when fumi offers it after the
registration, as the page was requested at about 19:16:01, before the mail.

No other wait says an age: those beside a click stand before the code is sent,
and a page after a login may show again long after its code.

Tested with synthetic pages and offers only; not yet checked on JAL. How long
fumi takes from receiving a mail to offering it was not measured.

## Amendment 2026-12-26: a login waits from its first click

**Problem.** The owner's login on `chatgpt.com`
([#1670](https://github.com/risu729/pateat/issues/1670)) typed the address and
pressed "Continue", which the recipe holds as an `advance`. The mail with the
code reached fumi at 09:14:26 UTC on 2026-12-26. The judge named the code page,
a dialog on the same page, at 09:14:36, and only then was the wait registered.
fumi's one offer had found none, and the code was not typed. The amendment on
[a route that submits nothing](#amendment-2026-12-25-a-route-that-submits-nothing)
had left such a click without a wait, as most lead to a password page.

**Decision** (owner, 09:21 UTC, on being told the cause):

> If waiting for this gets in the way of fumi's rules on whether to notify, that
> becomes slow and is a problem. So how about this: during a login, wait on the
> long side even without knowing from the page whether a mail is needed, and
> answer at once what comes outside a login and has nothing to do with one?

How it is built is an agent's choice:

- **From the first click on.** A login of the `password` route registers a wait
  beside each of its own steps that goes to the site, submitting or only
  advancing, whatever page the recipe expects next: a password page, a code page
  it knows, or none. A click on a list of accounts counts. It is the wait of
  [the first code page](#amendment-2026-12-25-the-first-code-page-of-a-site) in
  every other way: the click does not wait for it, the person does not see it
  until a page asks for the code, it ends with its login, at most four stand at
  once and none beside another wait of the site.
- **Each click starts it anew**, in place of the one of the click before: a code
  sent before the password is not the one asked for after it, and two codes
  would spoil one wait. The click that leads to a code page the recipe knows
  registers its wait as before, and holds until it stands. A click that only
  goes on after one that submits keeps the submit's wait, whose code may still
  come.
- **The code page may come early.** When a page asks for the code right after an
  earlier click, it takes that click's wait over. So such a code is found too, a
  limit of the amendment on a route that submits nothing.
- **Its channel** is `any`, but that of a choice Pateat makes itself where the
  recipe knows only that
  ([amendment of 2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed)).
- **Not longer than fumi waits.** fumi waits at most 5,000 ms for an answer, and
  here the page was known only 10 seconds after the mail, so holding the answer
  until then would not have helped. A wait that stands before the mail comes
  needs no holding.
- **Outside a login** nothing changes: with no wait an offer is answered at
  once, without a model.
- As before not in a login that only fills, a sign-in fill or an SSO hand-off.
  Nor where the recipe follows a mailed link, whose wait stands before its own
  click.

**Costs, accepted.**

- The two requests of a login without a code page, and the page's title, now go
  out for each click to the site, also in a login that goes on with a passkey
  after the address.
- While a login runs, mail and SMS with a code that name no site reach the model
  check, which delays fumi's answer by up to 3,500 ms.
- A code taken by a wait whose page never asks for it is not typed: fumi does
  not notify the person of it, and Pateat's popup says that a code came. So it
  is when the login then moves to another origin, which ends it, when the
  password's click follows, and for the code in a mail that also holds a link
  the login's page turns out to wait for.
- A code sent after the address but asked for only after the password was not
  typed before either.
- When the service cannot be reached to remove a click's wait, the next one
  stands beside it, and a code then goes to neither: fumi notifies the person.

Tested with synthetic pages, unit tests only; not yet checked on a real site.

## Amendment 2026-12-26: a mailed link for an item with a passkey alone

**Problem.** claude.ai's login page
([#2486](https://github.com/risu729/pateat/issues/2486)) asks for the email
address alone and then says that a link was mailed. The owner's item for it
holds a passkey and no password. Such an item never takes the `sent` route, and
its `password` route has a stop before the missing password
([ADR 0036](0036-passkey-after-the-identifier.md)), here just past the route's
last step. The amendment above left out every login with a stop. So on
2026-12-26 between 21:25 and 21:44 UTC, in Lustret, four logins ended
`challenge` on the page that says the link was sent. The recipe knew that page
since the second, and the link lay in a mail nobody opened.

**Decision** (by an agent). A stop just past the route's last step
(`stopsPastPlan`) cuts none of its steps: the login submits what the `sent`
route submits. So it follows a mailed link as a login of an item with a password
does, under the same conditions and checks. A stop at a step of the route still
keeps the login out.

- **The stop comes first where the page is its.** A page on the link page's path
  may be the password page or ask for a passkey by itself. Such a login enters
  the link page only once the page has loaded and for a second shown neither a
  password input nor a passkey request: one made since the press, one parked
  since before it on the path the page still shows, or one answered since.
  Otherwise it goes to its stop, which answers a parked request with the item's
  passkey. A waiting conditional request of a path the page left does not count,
  as the stop hands it on
  ([ADR 0034](0034-answer-page-passkey-requests.md#amendment-a-request-its-page-moved-away-from-2026-11-17)).
- **A prompt the person dismissed** still counts as made, so the login then ends
  at its stop and the link is the person's to open.
- **After that second** a passkey request on the link page is not answered by
  the login. Before this change the login still judged the page then and went to
  its stop, so a page that took up to about 13 seconds to ask was answered.
- **After the link opened** the account's name in a page's header still does not
  prove the sign-in, as for every login with such a stop: the page that says the
  link was sent may name it too. A learned marker or the judge does.
- **Any stop past the route's last step** qualifies, also that of a login that
  went on after its recipe's passkey button
  ([ADR 0060](0060-recipe-layouts.md)), whose item may hold a password.
- As for an item with a password, a login whose recipe knows only the link page
  waits for a link alone, so a code sent before the page shows is the person's.
- The item still never takes the `sent` route: its passkey comes first wherever
  the page asks for one.

Tested with synthetic pages, unit tests only; not yet checked on claude.ai.

## Amendment 2026-12-27: a code page's channel is not fixed

By an agent, within the owner's decision of 2026-12-24 (14:59 UTC) that Pateat
fills in and submits the code of a page that opens directly; not confirmed by
the owner.

**Problem.** JAL ([#2063](https://github.com/risu729/pateat/issues/2063)) sends
the code of one page, `/contents/login`, by SMS or by email. On 2026-12-27 at
11:22 UTC it was an SMS, and the recipe learned
`{ "kind": "sent-code", …, "channel": "sms" }`. At 12:01 UTC it was a mail. The
login started at the page registered its wait at 12:01:44.7, for `sms` as the
recipe says, and fumi offered the mail it received at 12:01:44.8 one second
later. The service refused it for its channel alone, so nothing was typed, and
fumi offers a source once.

**Decision.** The channel the judge read on a code page limits no wait. A login
whose recipe has a `sent-code` handler registers its wait on `any` channel, at
the click that leads to the page, at the page itself and after a mailed link,
and types the code whichever way it came (`sentCodeChannel`).

- **What still limits it.** Pateat's own choice of where the code goes does: a
  `code-destination` handler's channel, and email for an `email-code` one, while
  the recipe knows no code page, as at the first login. Later ones take either
  channel at the code page, where a login may arrive without that choice.
  (Amended on 2026-12-30: a login that chose a mail, on a page that shows it,
  takes the code from a mail alone, also at a known code page:
  [the amendment below](#amendment-2026-12-30-an-address-beside-a-phone).) The
  button of a page that takes the code itself (`code-destination` with `field`)
  limits it at every login: its wait is registered anew for the press, when the
  channel is known (`freshDestinationWait`).
- **The other rules hold.** The code needs the site or its learned sender or
  keyword, or the model's `yes`; its time and its length; the recipient, where
  that and the item's username are email addresses, so never an SMS's; one code
  in the source; and one wait that it fits. A wait on `any` channel is what
  every login whose recipe knows no code page has had since
  [2026-12-25](#amendment-2026-12-25-the-first-code-page-of-a-site), and a known
  page now has the same.
- **Two recipes' handlers** on one page that differ only in the channel start a
  login, as two that are the same do
  ([ADR 0049](0049-start-at-a-later-step.md)).
- **The handler keeps its `channel`** as what the judge read; no wait or display
  uses it. The badge and the popup say "by email or SMS" while either may come,
  and name one channel only where the wait is for one alone.

Rejected:

- **Reading the channel from the page's words at each login.** A wait beside a
  click stands before the page shows, and a page may name neither. JAL's page
  names an address, others a phone number or only "a code".
- **Judging the page again when its words change.** It costs a paid call, and
  the code comes before the answer.
- **Two waits, one for each channel.** They would type the same codes, and each
  owner may hold eight waits at a time.

**Costs, accepted.**

- A site that sends the same code both ways, or a code by SMS and another by
  mail, now spoils the wait when both come before the page takes the first one,
  and the code is then the person's. Before, the source of the other channel was
  left alone.
- A mail or an SMS with a code that names no site reaches the model check while
  such a login waits, on the channel that was refused before without a call.
- An SMS code of another account of the site, asked for on another device while
  a login waits for a mailed one, is now typed, as an SMS names no account the
  device could compare. The site refuses it.

Tested with synthetic pages and offers only; not yet checked on JAL.

## Amendment 2026-12-30: an address beside a phone

**Problem.** After the password, MyJCB
([#2563](https://github.com/risu729/pateat/issues/2563)) asks
「ワンタイムパスワード送付先の選択」 with two radio buttons, one email address
and one phone number, both partly masked, and the button 「発行する」. A page
with two radio buttons was the person's, and 「発行する」 was no button that
goes on, so the login left the page to the person, who was not told.

**Decision** (owner, 2026-12-30 06:04 UTC, on a card: "Go on by mail: choose
mail, press the send button, fill in the code that comes and go on. With two or
more of one kind it chooses none, as now."). The reason: a mail's sender domain
can be verified, an SMS's cannot. Each such login makes the site send one mail.

The rest is chosen by an agent.

**Two kinds of page.** No list of words tells every harmless note from one that
matters: each longer list still stopped logins that had worked. So the rules
depend on what is new.

- **Pages whose button Pateat pressed before**: one address or phone number, a
  page that only sends the code, and any page of a mail's button in a login
  without a password. The rules of 2026-12-24 and 2026-12-25 stay as they were:
  no other word and no address on the page stops the press, and other ways
  beside the mail's button do not count. The recipient check on the mail that
  arrives stays the guard. Only a ticked box, as one that registers the device,
  now leaves the page to the person (`code-beside`).
- **What Pateat presses only since this amendment** (`strict` in the code): a
  button that issues the code, a mail chosen beside a phone, and a mail's button
  after a password or with the address in its text. The page must not speak of
  registering the device, shows no box or list, and its address must not
  contradict the item, as below.

**Which option** (`destinationRadio`, in the page):

- Each radio button is read by its label, or by its row where it has none
  (`destinationOffered`). It is an address or a phone when it names one of them
  and holds no word but those `send-question.ts` knows for a code's destination.
  A list of refused words would always miss one, such as an option that adds an
  address.
- The mail is chosen when it is the only option for an address, shows at most
  one, and every other option is one phone, whether none or the phone is chosen
  already. Two addresses, or two phone numbers, choose nothing
  (`code-destinations`), as before.
- **A text message and a call to one number** are one phone when both show the
  same number, as they differ only in how that phone is told. Without a number
  on each, nothing says that it is one phone, so nothing is chosen.
- **A phone that only calls** is a phone too: it is the option not taken.
- **A third method**, such as an authenticator app, leaves the page to the
  person, as every option Pateat does not know. The page then asks how to
  confirm the sign-in, not only where a code goes, and the item may hold what
  the other method needs, which a login prefers to a sent code.
- **A box to tick or a list** beside such a choice leaves the page to the person
  (`code-beside`): the same press may register the browser. One in the header,
  navigation or footer does not count, nor one in a widget outside the button's
  form (`inWidget`). The same holds for the ticked box above.
- **A page that speaks of registering, remembering or trusting the device** is
  the person's (`registersDevice`, `code-task`), also under a condition:
  「この端末を登録する場合は、発行するボタンを押してください。」. Only a
  sentence that plainly says that nothing is registered or that the device is
  not known (「登録する必要はありません」, "We don't recognize this device.")
  does not count. 「ご登録のメールアドレス」 names no device.
- Options drawn in any other way stay the person's, as before, unless each is a
  button of its own (below).

**The address** must not contradict the item on such a page
(`login.destination.option`). When the item's username is an email address, it
is compared with the address shown in the chosen option's label or row, or in
the mail button's text or the nearest part of its form around it. This is the
check of the address a code came to (`recipientFits`), made before the mail is
asked for. An address that cannot be the username leaves the page to the person
(`code-recipient` in the log), with the login's wait kept; so does a username
that a remote vault did not give. The username is read for each such page, also
while it shows no address, so that one drawn later, as once the mail is chosen,
is compared at the press. A page that shows none by then compares nothing.

- An address counts beside words for a destination alone, or in a sentence that
  says that the code is sent there (`addressesSentTo`), not in
  「no-reply@… からのメールを受信できるよう設定してください」.
- An only option whose label has a word that Pateat does not know, as
  「Eメールアドレス（推奨）」, is chosen all the same, so its row is read
  without the label.
- A mail's button with the address in its text is compared also in a login
  without a password, whose other mail buttons are not.
- A mask may be any marks in the address, also `t____a@`, `t・・・a@` and an end
  cut off as `@exa...` (`foldMasks`), and may stand for no character.
- The page compares again in the task of each event of the press (`destination`
  of the click), as it may have drawn its options anew.

**The press.** The mail's radio button is clicked, and the button pressed only
while that one is checked and no other option is. When another option is checked
after the click, the person took it, or the page did not follow, and nothing is
chosen again or pressed.

**A choice left to the person** may end in the phone. The wait kept for it takes
a code by either channel (`awaitPersonsChannel`): one the service holds for a
mail alone, as in a recipe that knows only the page of the choice, stands until
a new one is registered.

**The code of that choice comes from a mail alone.** The owner's reason for the
mail, that its sender can be verified, holds only while no text message's code
is typed in its place. So the choice also decides the login's wait:

- **When.** Only where the page itself shows the mail: the option chosen is an
  address, or the button names a mail (`choosesMail`). A channel that only the
  judge read, a choice left to the person and a login that met no choice keep
  the rule of
  [2026-12-27](#amendment-2026-12-27-a-code-pages-channel-is-not-fixed). The
  button of a page that takes the code itself has a wait of its own already.
- **A new wait, not a new label** (`mailWait`). The service matches a source to
  the channel it holds a wait for, so a wait it holds for either channel would
  still claim a text message. Before the press such a wait is replaced by one
  for a mail, as is one that brought its code or link, or whose time ran out. A
  mail from before the choice is then not typed. A wait the service holds for a
  mail stays. Without a wait for a mail nothing is pressed (`no-code-wait`).
- **Remembered in the login's record** (`codeBy`), so a wait registered later,
  as after the first one's ten minutes or in a worker that started again, is for
  a mail too. It is dropped once the choice is the person's: at a later page
  that leaves it to them, or when they press a button that sends a code. The
  wait then takes either channel again.
- **A later page that sends the code another way**, or whose handler does, is
  the person's (`code-destinations`), and so is one that shows a phone at the
  press.
- **Beside another login of the site that waits for its code**, nothing is
  pressed. A code that fits two waits is given to neither, so a second mail
  would spoil both logins. The login that comes second leaves its page to the
  person, which ends its wait, and the first gets its code. A wait whose time on
  the service ran out no longer counts. The button of a page
  that takes the code itself has had the same rule since 2026-12-25.

The cost: one more registration for each such login whose recipe knows its code
page, and a site that sends a text message although the mail was chosen leaves
the code to the person.

**「発行する」.** A label that names the one-time code it issues
(「ワンタイムパスワードを発行する」, "Issue verification code") goes on from a
page whose heading asks where to send a one-time code (`goesOnToDestination`).
「発行する」, 「発行」 or "Issue" alone counts there only while each sentence
that says something is issued says it of a one-time code, or only of issuing it
again. So a page that also issues a card, a certificate, a receipt or a new
password is the person's (`code-task`), as is the button 「再発行する」. The
other checks of the page stay: its headings and title name no payment, order or
change, and it shows no field, no amount in the button's form and no dialog in
front.

**Both routes.** A login with a recipe that does not know the page has the judge
name its button, and the handler it learns is entered in the same login; the
service and the extension share the checks of the button. The judge names
`email` for a page that offers an address, also beside a phone. The handler's
`channel` may still be `sms`, as from a page judged when it offered phones
alone: the login's wait then goes by the option the page shows now.

**Buttons that are the destinations.** A page may offer the ways as buttons,
「Eメールで認証する」 beside 「電話で認証する」, and the press itself chooses.
Such a page has had the `email-code` handler since
[2026-12-25](#amendment-2026-12-25-a-choice-of-method-and-a-button-that-sends),
for a login without a password only. The owner's decision names no route, and
its reason holds after a password too, so a login that filled its password on
the recipe's own origin now enters it as well, and the service keeps the handler
and the code page after it from any login's page. No new handler: the button,
its page and the press are the same. These rules hold after a password; a login
without one keeps those of 2026-12-25, also beside other ways.

- **What the page must show** (`emailCodeChoice`). The buttons outside the
  header, navigation and footer are counted: one for a mail, at most one phone,
  by the same rule for a text message and a call to one number as above, and
  otherwise only buttons that go back or cancel. An app, a passkey, a second
  mail, a button without a name or with a word that is not known leaves the page
  to the person (`code-destinations`), with the login's wait kept for either
  channel. So does a link that names a way or 「その他の方法」; other links, as
  one of help, do not count.
- **Which buttons are counted** (`choices`). Every one that names a way counts
  wherever it stands. Any other counts only in the form around the ways, or else
  in the smallest part of the page that holds them, so that a cookie notice or a
  chat does not stop the login. Ways are also 「アプリで認証する」,
  「プッシュ通知で認証する」 and "Use an app". Where that tells nothing, as for
  a mail alone, the page's main part is read, or the whole page. A button in a
  part that stays in place while the page scrolls (`inWidget`), as one back to
  the top, counts only as a way.
- **A radio button, a box to tick or a list** on such a page leaves it to the
  person (`code-beside`), as does a page that speaks of registering the device
  (`code-task`).
- **An authenticator app goes first.** An item that holds the app's code presses
  a known `authenticator` handler's button. Without that code the page is the
  person's.
- **The address** is compared as above. Several beside the button leave the page
  to the person.
- **After the press** a dialog that asks only whether to send the code is agreed
  to, as after the press of a `code-destination` page (`answerQuestion`). The
  page is read for it until it leaves its document or path, shows an input or no
  longer shows the button.
- **A page after it that sends the code** is entered only while it sends it by
  mail, as above.
- **The service does not count the ways.** It keeps the mail's button also from
  a page with an app or two phones, as it reads neither the numbers nor every
  button. The extension counts at each login, and only a known handler keeps the
  wait for the choice it leaves to the person.

The judge's instructions changed for the radio buttons, so a page judged before
is judged again.

**Known limits.**

- An option with a word that Pateat does not know leaves the page to the person,
  as does an address beside 「SMS」 and 「音声通話」 that show no number.
- An address in one line with a word that is not known, outside the option's
  label, is not compared.
- A sentence that registers the device in words that `registersDevice` does not
  know is not seen, so the button is pressed. Such a sentence stops no press on
  a page that Pateat pressed before, nor does another task with the account that
  a sentence of a page of radio buttons names beside sending the code.
- A harmless note on a new page, as 「ご登録済みの端末をお使いください」 or a
  help desk's address alone on a line beside the mail's button, may leave the
  page to the person.
- A button that is not known, outside the form or the part of the page that
  holds the ways, does not leave the page to the person, also where it is a way
  in other words.
- Beside a mail that is the page's only way, a cookie notice in the flow of a
  page without a main part still leaves the page to the person.
- A way that is no button, script button or link for the browser, as an element
  whose script listens for a click without a role, a tab stop or an `onclick`,
  is not seen, so it does not leave a page of buttons to the person.
- The login learns that its wait's code came only while it asks for it, at the
  code page. A mail that the site sent by itself before the choice, to a wait
  that was for a mail alone from the start, may so be typed after it, and the
  site refuses it.

Tested with synthetic pages, unit and browser tests only. The page's markup is
not known, and it was not opened for this change.

## Amendment 2026-12-31: pictures chosen by the words of a mail

**Problem.** Some sites do not ask to type the mailed one-time password. The
page shows pictures or checkboxes, and the mail names some of them in words
([issue 2553](https://github.com/risu729/pateat/issues/2553)). ANA shows 20
checkboxes with a picture each on a page after the login. MyJCB shows 15
pictures, in plain elements with an `alt`, as a step of its login. Pateat found
no code input there and left both to the person.

**Decision** (owner, 2026-12-31 04:35 UTC, on a card: "Choose, and clear the
notice too. The server compares. When it could choose, no mail notice comes. In
return the names of the page's choices are sent to the server."). The other two
options compared the words on the device, or left the choice to the person. The
owner had asked on 2026-12-30 (06:03 UTC) that no site is handled specially, so
one rule serves every site.

The rest is chosen by an agent.

**Which page** (`pageChoices`). All of these hold:

- One set of 4 to 60 checkboxes, or of pictures that are part of no link, button
  or label, stands together. Each has a name, no two the same after NFKC, case
  and spaces are folded. A checkbox is named by its label's text, or by the one
  picture in it, also where the box itself is hidden behind the label. The few
  of a last row count with the rows before it when they are pictures in elements
  alike.
- The form around them, or else the smallest part of the page with a button,
  has a word for choosing, and the page names a one-time code near them. No
  button there keeps settings, as "Save" or 「変更」 does.
- Nothing there takes text, and nothing is chosen yet, neither as a ticked box
  nor as a copy of a picture elsewhere in the form. A page may mark a chosen
  picture by its look alone, so a click of the person among them also makes the
  choice theirs for good.
- No choice names a transfer, a payment or an order, or shows an amount. Until
  the
  [second amendment of 2026-12-31](#amendment-2026-12-31-codes-and-choices-where-money-may-move)
  the page itself had to do neither.

It is looked for in the tab's top document only, on a page where Pateat may type
a code after the login
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-25-a-code-sent-to-the-person-after-the-login)),
and on a page of the site where a login that sent something still runs or is
watched. Both need the site's setting for verification pages to be `fill`. A
login through an identity provider is left out.

**What the service gets.** A wait of the new kind `choice` with the names, for
mail alone, next to the domain and the learned senders as before. The page's
title is left empty, as a signed-in page's may name the person. The names are
stored with the wait in the clear and go when it ends or expires, after ten
minutes at most. They are not logged.

**Which mail** (`chosenIn`). Mail that holds no code, from the site's own
authenticated domain or a learned sender. A learned keyword or the model never
lets it through, and the model is not asked about it. fumi offers such mail
since 2026-12-30, when the subject names a one-time code. The words are read in
one of two forms, and there must be two or more:

- one line that holds nothing but words in quotation marks or brackets, with no
  more of them and no bare word around it;
- one word on each line, in one block or several, each with headings above it,
  which open with a mark such as `■` or `＜` or end with a colon.

Each word must be the whole name of another choice. A word the page does not
show, a word given twice or a sentence among the words makes the mail match
nothing, and so does a part before or after them with a line that is short and
no sentence, so that no part of a password is chosen. fumi then tells the person
of the mail, as before.

**What Pateat does.** The service answers fumi `handled`, so no notice comes,
and gives the device the places of the named choices, sealed as a code is. The
device reads the page's account anew and compares the mail's recipient with it,
as for a typed code. Then the page clicks the choices one by one. Before each
click it reads the choices again, and it stops when their names changed or a
checkbox did not take its click. At the end exactly the named checkboxes must be
ticked.

**The button** was the person's, during a login too, as a wrong password may
lock the account. Since the
[third amendment of 2026-12-31](#amendment-2026-12-31-the-button-after-the-pictures-that-a-mail-names)
Pateat presses it once under conditions. A watched login goes on in the same way
when the person pressed it.

**When it could not choose** although the mail came, the popup says so once with
the reason, as fumi told nobody: something was chosen by hand, the page changed,
the tab was closed, or the mail was for another address.

**Known limits.**

- Choices drawn as buttons, as radio buttons or as a list are not read, and
  neither are pictures without an `alt` or `aria-label`.
- Checkboxes labelled with nothing but a digit are not recognized, and a page
  with more than 300 checkboxes is not read.
- A word that the page does not show and that reads as a sentence or stands
  where a heading does cannot be told from one, so a mail with such a word could
  have the others chosen. The site then refuses them when they are sent.
- The same choices are served once in a document. After a refused try or a
  resend the page is served again only with other names or in a new document.
- A link for sign-in in the same mail goes to a login's own wait for a link if
  the page did not tell its choices yet, as fumi offers a mail once.
- A picture is no checkbox, so whether the page took its click is known only by
  what the page changes, which decides the press alone (third amendment).
- A login that shows the choices in the document of its first step, without
  opening another page, is not looked at, as only a new document or a worker
  that started again asks the worker what to look for.
- A page that goes on by itself after the last choice may leave a notice that
  the page changed, where Pateat was not to press its button.
- A mail that came more than 30 seconds before the page told its choices is not
  taken
  ([amendment of 2026-12-25](#amendment-2026-12-25-a-code-sent-before-its-wait)).

Tested with synthetic pages and mail that have the build of the two real ones.
On 2026-12-31 version 0.12.0 chose the pictures on ANA's real page in Lustret,
seven seconds after the page opened: exactly the six that the mail named, with
no notice of the mail and no press.

MyJCB's page is not checked with a real choice. MyJCB asks for a new
registration once its password was issued a few times (three were enough)
without being verified, as its mail warns. So a test login there must not stop
before the button, and a login that a person or an agent leaves at that page
counts against the limit too. Since the third amendment the login goes on by
itself where the page fits.

## Amendment 2026-12-31: a model check that answers late

By an agent; not confirmed by the owner.

**Problem.** On 2026-12-31 a login at United
([#2336](https://github.com/risu729/pateat/issues/2336)) reached its code page,
which the judge read as one for an SMS's code. fumi received "Your United
verification code is …" at 13:51:39.5 UTC and offered it within a second. The
text names no domain, so the model check was asked: Clef gave 0.0516, and Claude
was cut off after 2.6 seconds of its own time, at the end of the 3,500 ms. A
check without an answer matches nothing and fumi offers a source once, so the
code was never typed though the wait had more than nine minutes left. By then
six of the 31 Claude calls of this check in the request log had ended so. Those
that answered took 1.3 to 2.4 seconds, after about 0.7 seconds before the call.

**Decision.** The budget bounds fumi's answer, not the check. fumi is answered
as before when the budget ends. A check still running then goes on, up to 15
seconds from its start. When fumi was told `not_applicable` and a late answer is
`yes`, the code goes to the wait it matches, by the same rules: two waits are
both made ambiguous, and one that already holds a value is spoiled. It is sealed
with the keywords Claude named by then, so the site's next SMS needs no model.
When several checks are late, all of them are waited for first, so that two late
`yes` still count as two.

**What stays.** The stored result is what fumi was told, also for a repeated
offer. The person therefore still gets fumi's notice of a code that Pateat then
types. A source that another wait took in time is not looked at again, and the
calls still running for it are ended. The code is held in the Worker's memory
for those seconds and is stored only sealed.

**Not chosen.**

- Asking fumi to offer the source again: `retryable_error` means that the
  attempt expired, and a second offer would ask the models from the start.
- A longer wait in fumi: it holds up the person's notice of every mail and SMS
  the check is asked about, to help the few that are slow.

**Known limit.** An answer that does not come within 15 seconds, or a call that
fails, still leaves the code to the person.

## Amendment 2026-12-31: codes and choices where money may move

**Problem.** On a page after the login that may move money, a code sent to the
person waited for **Fill the code** in the popup, and pictures or checkboxes
that a mail names were left to the person.

**Decision** (owner, 2026-12-31 13:13 UTC, translated from Japanese): "Apart
from cards, I think everything up to the input can always be automatic. A TOTP
may time out, but that can't be helped, and mail/SMS too." It holds for every
page after the login
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-every-value-but-a-cards-goes-in-without-a-press)).

- **A code** is typed there as on any other page, and nothing is pressed. The
  button, the badge `✉?` for it, the notice `not-filled` and
  `login.code-wait.fill` are removed. `✉?` still asks about a link from another
  domain.
- **Pictures or checkboxes** are chosen there too. The service compares the
  words of the mail, so it needs the names of the page's choices: they now leave
  a page that shows an amount or names a transfer as well, but only when every
  choice there is named by its picture (`alt` or `aria-label`). Checkboxes named
  by words may list payees, orders or products there, and stay the person's.
  Neither the amount, the page's words nor its title is sent.
- **What the names say.** On every page, a set is left out whole when one of its
  names names a transfer, a payment or an order, or shows an amount, an `@` or
  five or more digits in a row, also with spaces or hyphens between (`tellsMore`
  in `choice-code.ts`). It is then no such password but what the page is about,
  so its names stay on the page.
- **What is sent** is thus the names of all choices of the one set, 4 to 60, as
  `Kite` or `Lamp`, with the site. On a page that says nothing of money they may
  also be the words beside checkboxes.

**Known limits.** A page that sends its form by itself once the code is in, or
once the last picture is chosen, approves a transfer or an order without a
further press. The name of a choice is read by its words, so a list of people or
products would be sent when the page says nothing of money, or shows each by a
picture with that name, but only where the page also names a one-time code and
says to choose, as before.

Tested with synthetic pages only.

## Amendment 2026-12-31: the button after the pictures that a mail names

**Problem.** Pateat chose the pictures or checkboxes that a mail names and left
the button to the person. During a login that person had to be there for one
press, although nothing was left to decide. MyJCB also asks for a new
registration once a few of its passwords were issued and none was verified, so a
login that stops before the button costs an attempt as well.

**Decision** (owner, 2026-12-31 13:14 UTC, translated from Japanese): "The
pictures that a mail names: I think the button may be pressed there too."

The rest is an agent's reading of these words. It keeps the owner's rule of the
same day that a button is pressed only where the press confirms the person and
moves nothing
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-only-confirms-the-person)).

**When it is pressed.** Once, after exactly the named choices were chosen, and
only when all of these hold. Otherwise the choices stay chosen, the button is
the person's, and the log says why.

- **During a login** the page is one that a running or watched login stopped at
  after it sent its form. **After a login** the tab's login must be known, so a
  page whose account is known only by the name it shows, or as the only match,
  keeps its button.
- **Links or addresses alone** led to the page since the login's last step, and
  no link to an end or an order. This holds during a login too: one may be
  watched for ten minutes although it worked at once, and a button the person
  pressed in that time may be what the page asks for. The page right after the
  login's own form counts as reached by it alone.
- **The page names no other purpose**: neither its headings, title, button and
  form nor the whole text of its content (`<main>`, or the page without what the
  site shows beside it), by the rules of the page that only confirms the person.
  That a heading says so is not needed here, as the page names a one-time
  password and says to choose it. What such a page says of its own mail counts
  as no purpose, as that the password was issued, runs out or ends with an older
  one, how to change a mail filter, or where those go who changed their address.
  During a login the name of its second step, as 「2段階認証」, counts as none
  either, unless it is turned on or off. Text beside the content, as in an
  `<aside>`, is read for a transfer, a payment, an order, a withdrawal or a
  deletion alone, and the site's navigation, menus, footer and links are not.
  There a sentence that only warns against fraud, as
  「不正送金にご注意ください。」, names no act; one that says anything more
  does, and so does such a warning in the content around the choices, as it may
  be read for money there. What a sentence says of using, setting or deleting
  the browser's cookies is left out, and its rest is read.
- **After a login, the title and the headings outside the choices' form** may
  name a plain change of the member's data, as 「お客様情報の確認・変更」. The
  password there guards the view of that page: a link led to it, so nothing was
  changed yet, and the change comes later, as after a link named
  「登録情報変更」. The text, the button, the form's address and any heading in
  the form may not name it, and a withdrawal, a deletion, a transfer or an order
  stops the press in the title and the headings too. A change of one thing, as
  of an address or a password, is no such plain change, and neither is one with
  anything beside it, as 「会員情報変更（メールアドレス）」.
- **Money** never moves by this press, during a login neither: an amount
  anywhere on the page, or a transfer, a payment or an order in its headings,
  near the choices or on a button beside them, leaves the button to the person.
  Only an amount in the site's own header (`<header>` or `role="banner"`), as a
  balance, does not, and only where no payment, transfer or total stands with
  it.
- **The button** is the only visible one with the choices whose whole text and
  names only send: 「認証」, 「認証する」, 「確認」, 「送信する」, 「次へ進む」,
  "OK", "Verify", "Submit" and the like, and during a login also 「ログイン」
  and "Sign in". It may become enabled within the time of the press. Buttons
  that go back, clear, send the password again or help do not matter, but one
  that names another purpose stops the press. So does a field beside the
  choices, except an unticked box that offers to remember the browser.
- **Nothing is wrong on the page**: no error, no CAPTCHA, no frame beside the
  choices, and nothing laid over the button.
- **The settings** let Pateat press: **Fill only** for sign-in pages leaves the
  button to the person, also after the login.
- **Nobody used the page** since the first click: no click and no key.
- **The form goes** only where the login's item allows
  ([ADR 0051](0051-form-destinations-by-item-uri-match.md)).

**Whether the page took every choice** (`page/choice-taken.ts`). A checkbox says
it by being ticked, and exactly the named ones must be. A picture does not, and
a wrong password may cost an attempt. So the part of the page around the choices
is compared before and after each click: its elements, attributes, the values of
its form, and the look and text of the picture's own part. A click counts as
taken when

- the picture's own part changed;
- a copy of the picture came to stand elsewhere; or
- an attribute, an element or a value elsewhere changed within one frame.

What also moves without a click does not count, nor does a text elsewhere, as it
may be a clock. A change must still hold right before the press, so a page that
keeps only the last picture is not pressed. A value or an attribute that lists
what was chosen must still hold each whole part of the list: "14" does not hold
"1". The bound for a late mark is one
second, and only a change that the page tells of ends the wait before it.

**Once.** A press is claimed in the session's record before the page is told to
choose, by login, account and path: one during the login, one after it, and
never a second one on the same path. A restarted worker finds the claim. A press
that was allowed but not made is kept as not sent: it bars its own login only.
The page asks the worker right before the press, everything is read anew, and
the answer is yes once.

**A refusal** bars the account at that path for the rest of the browser session,
so that each new login does not cost another attempt. The site refused the
choices when, right after the press,

- the next page, or the one after a page in between, shows choices again, which
  bars both paths;
- the page says in place, also in a dialog, that the choices or the password
  were wrong, or takes back what was chosen, within 15 seconds. While the
  choices still show, an alert counts too, unless it tells of progress or
  success. After such an alert alone, a later page at another path says that the
  site took them after all. Nothing takes back what the page said itself;
- the site asks to sign in again, or the login sees a failure.

A press whose outcome is not known bars later logins there as well. It is known
to have worked once the tab shows another path or the login is confirmed.

**A late mail.** When a page of the login ended without its mail, as after a
resend, the next mail may still be the first one's and name other pictures. They
are chosen, but the button is the person's. This ends once that mail can no
longer arrive: when the wait's own time is over, with a minute of slack. When
the person chose by hand, only the page right after counts. A page that only
draws more pictures is the same page.

**Without session storage** nothing can be claimed, so nothing is pressed. After
a login nothing is chosen either, as no code is typed then.

**A page that goes on by itself** after the last choice, by its form or to
another path, sent the choices. It is not pressed, counts as sent and leaves no
notice.

**The login** goes on as after a press by the person: its watch reads the next
page. The press also counts as a credential sent and as the login's own step, so
the page after it was reached by the login alone. A press after a login counts
as a button of the page, so what follows is not reached by links.

**Log.** `login.choice-press` says `submitted`, `left` with the reason, or
`shown-again` once the site refused the choices. It stays on the device and
holds no name of a choice and no text of the page.

**Known limits.**

- A page that marks a chosen picture only on a canvas, or only by a text or a
  number elsewhere, counts as not taken.
- A page that answers a click with some change but does not choose, as by a mark
  for a wrong picture, counts as taken.
- A page that sends the choices by a script without a form event, and stays on
  its path, may be pressed too.
- A purpose in other words or only in a picture is missed.
- A button that says more, as 「確定」, or one that stands outside the choices'
  form is the person's.
- After a press that was claimed but not made, as when a picture was not taken,
  the same login gets no second one.
- A page behind a link that names only a plain change of the member's data, but
  makes one with the password, is pressed. Such a page during a login is not.
- A trail that leads through such a change keeps the button, unless the title or
  a heading has the same text as its entry.
- A login whose form leads through a page that sends a form by itself counts as
  reached by that form, so its button is the person's.
- An error on another page without choices, after a login, is not known as a
  refusal. That a refusal showed under another path is known only while the
  worker that pressed runs.

Tested with synthetic pages that have the build of the two real ones, in
Chromium and in the runtime. Neither ANA's nor MyJCB's real page was pressed
yet.

## Amendment 2027-01-02: fumi's simpler offers, and no caller token

fumi simplifies the offers it sends to Pateat
([risu729/fumi#814](https://github.com/risu729/fumi/issues/814)): its owner
request drops `requestSha256`, `manifestSha256` and `attempt`, `receipt()` takes
`{ schemaVersion: 1, operationId }`, and the OIDC token of the calling Worker is
no longer sent. Asked whether Pateat may then answer a call without the token,
the owner wrote "I allow it" (2027-01-02 04:58 UTC).

- **Both shapes.** `FumiOffer` and `FumiLoginNotice` take the old request and
  the new one. Each dropped field is optional on its own, since an offer fumi
  stored before its deploy is sent again unchanged after it, with
  `manifestSha256` but no `requestSha256`, `attempt` or token.
  `manifestVersion` only informs: any string is taken. Once fumi's new shape
  was live (risu729/fumi#911, 2027-01-02 06:15 UTC) and fumi said the old one
  could go, the old shape was dropped: a request that still carries
  `requestSha256`, `manifestSha256` or `attempt` is `rejected`, and answers no
  longer carry `requestSha256`.
- **The digest.** Pateat makes the request's digest itself, as fumi made
  `requestSha256`: the SHA-256 of the canonical JSON without `requestSha256`
  and `attempt`. The receipt store keys on the operation and this digest, so an
  offer stored under fumi's hash keeps its key, and a repeated operation with
  another body is still `rejected`. A request that carries a `requestSha256` the
  body does not hash to is `rejected`, as before.
- **The time budget.** fumi stops waiting 5 seconds after its call. Without an
  `attempt`, fumi's end is taken as 5,000 ms after the request arrived
  (`FUMI_WAIT_MS`), and the model check's budget and the expired-attempt rule
  use it as they used `attempt.expiresAt`.
- **Answers.** `{ schemaVersion: 1, operationId, result }`, with the request's
  `requestSha256` echoed only when it carried one: fumi before #814 needs it,
  and later fumi ignores extra keys. `receipt()` without `requestSha256` finds
  the operation's result whatever its digest.
- **No caller check.** The token is not read, and `FUMI_WORKER_ID` is not used
  any more. This replaces "Only fumi's Worker is answered" above. What still
  limits the callers: the entrypoints are named RPC entrypoints with no HTTP
  route, so only a Worker with a Service Binding to `pateat-api` can call them,
  and Cloudflare allows such a binding only within the same account. Any Worker
  of that account whose deployer binds `FumiOffer` or `FumiLoginNotice` can now
  offer a code or link to a live wait, or close a sign-in notice; before, only
  the Worker `FUMI_WORKER_ID` could. A forged offer still reaches only a wait
  that it matches as fumi's would, and a link only on a host of the wait's
  site or of a sender learned for it.
- **Asked again, with the handbook rule in view.** The handbook's
  [development/worker-callers.md](https://github.com/risu729/handbook/blob/main/development/worker-callers.md)
  says that a Worker that should answer only certain Workers checks the
  caller's OIDC token (owner, 2026-12-25 10:13 UTC), and that no check is needed
  if any Worker of the account may call it. fumi pointed out that the first
  answer came without that rule in view. Told what a Worker of the account could
  then do (a code or link to a live wait, on the wait's hosts only, or a sign-in
  notice closed; no vault item can be read through these entrypoints), the owner
  kept the check removed: "Yes, fix the handbook" (2027-01-02 05:27 UTC).
  Right after, the owner set the general rule the other way round (2027-01-02
  05:31 UTC, in the project chat): by default a Worker of the account does not
  check its caller, and only one that returns secrets, such as Recludat, does
  ([risu729/handbook#49](https://github.com/risu729/handbook/pull/49) is
  rewritten to say so). `FumiOffer` and `FumiLoginNotice` return no secret, so
  they check no caller under that rule.

## Amendment 2027-01-02: a button that says where it sends the code

Implemented. Tested in Chromium and with faked models on synthetic pages only.

The International Baccalaureate's student sign-in runs on Microsoft Entra. After
the password it shows a page titled "Verify your identity" with one button,
"Email code to" and the masked address, beside "Cancel" and a help button
([issue 2708](https://github.com/risu729/pateat/issues/2708)). On 2027-01-02
(15:10 UTC) the judge named that button and the channel `email`, and the local
check refused it, so the login stopped. Since the
[amendment of 2026-12-25](#amendment-2026-12-25-a-choice-of-method-and-a-button-that-sends)
a page without a heading that asks where the code goes needs two things: a
button that only says that it sends a code ("Send code"), and a sentence of the
page that says where to. Here the button says both, and the page has no
sentence.

- **The button** (`sendsCodeTo`): its whole text says that a one-time code is
  sent to the one address or number it shows, masked or not. Examples are "Send
  a verification code to …", "Text a code to …" and 「…に認証コードを送信」. Not
  taken are a button that sends a password, a link or anything else, that sends
  the code again, calls, or shows no address or two.
- **The page** keeps the other conditions of 2026-12-25: its title, headings or
  short lines name the confirmation of a sign-in, and nothing on it names a
  payment, a change, another task, a code already sent or a call. It shows no
  input, box, list or amount, and at most one address beside the button's. It
  also says nothing of registering the device.
- **Several such buttons.** Beside one that mails the code, one may text it. The
  mail's is pressed then, as with radio buttons
  ([2026-12-30](#amendment-2026-12-30-an-address-beside-a-phone)). With two
  addresses or two phones nothing is pressed.
- **Any other way** beside it leaves the choice to the person: an app, a
  passkey, "Use another method", or any other button or link outside the page's
  header and footer that names a mail, a phone or a code (`namesWayBeside`).
  Known limit: a way in words that list does not have, as "Approve with Duo",
  does not stop the press; the person then gets a mail to their own address.
- **The address** on the button is compared with the item's username, as on a
  page with a choice (2026-12-30). When it cannot be that one, nothing is
  pressed: the code would go to another mailbox.
- **The channel** of the wait comes from the button's own text, and a button
  whose hidden text says more is not taken.
- The judge has to name the button as `codeDestination`. As `emailCodeButton`
  it is still refused, unless the page also names the code it mails.

The judge's instructions name such a label as an example. That gives them a new
prompt version, so a page judged before is judged again.
