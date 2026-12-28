# ADR 0031: Press a site's sign-in entry on pages without a login form

Status: accepted by the owner on 2026-10-12 (03:31 to 06:53 UTC). Partly
implemented: the stored entry recipe
([#325](https://github.com/risu729/pateat/pull/325)) and, on 2026-10-12, the
service side (#336): an entry request, the `entry` decision, its prompt line and
plan checks, and the stored entry recipe. Also on 2026-10-12, the extension
side: sending such pages, the checks before and after the press, the press
record, the device block and the `login.entry` log, tested locally and with
synthetic pages only. Not yet verified on pixiv in the owner's Chrome. Amends
[ADR 0016](0016-recipe-generation-trigger.md) (a page without a sign-in input
can be sent), [ADR 0018](0018-recipe-generation-route.md) (a generated answer
that is not a form plan) and the recipe contract in
`packages/contracts/src/login.ts`. Like
[ADR 0028](0028-account-chooser-login-pages.md)'s `chooser`, it needs a recipe
whose start has no fill step.

Amended on 2026-11-08 by
[ADR 0028](0028-account-chooser-login-pages.md#amendment-2026-11-08-the-page-after-any-sign-in)
(owner, 02:58 UTC: no rule split by sign-in method): "the page after a submitted
password form" below also means the page after a submitted `one-time-code` form
or a passkey Pateat answered.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md)
(accepted and implemented): the checks no longer read a logout state or a logout
click, and nothing is pressed or sent while the site's automatic login is
paused, also by an exclusion rule (`paused`; the `site-excluded` check is gone,
`destination-excluded` stays); and by
[ADR 0063](0063-switch-accounts-from-the-popup.md): an account switch presses an
entry without the `no-return-target` and `site-record` checks.

Amended on 2026-11-16 (owner: every setting and piece of user state syncs, and
the service is the source of truth; approved for the remaining device-local
state the same day):
[the block is the owner's](#amendment-2026-11-16-the-block-is-the-owners),
reported to the service and skipped by every device's recipe sync, instead of a
block on one device.

Implementation notes (2026-10-12), which leave the decision below as accepted:

- The `login.entry` levels follow
  [ADR 0019's standard](0019-local-diagnostics-and-logs.md#amendment-what-the-log-records)
  of the same day, not "refused (debug)" below: a refusal is `info` once per
  document and reason, and `debug` for `no-return-target` (an entry page visited
  while signed in), `in-progress` and a reason the document already logged.
  `pressed` is `info` and `blocked` `warn`.
- The URL parser reads every query key and value of a link, on its own and
  resolved against the link, and a link is refused when either reading leads to
  another site; a page's return path counts only when every reading of it stays
  on the site. So `https:evil.example/x`, `\\evil.example/x` and a bare key
  naming another site are refused.
- A link is also refused when it leads only to another fragment of the page,
  downloads, has an empty box, or opens elsewhere through the document's
  `<base target>`.
- A press the page never answered is not taken as one: its next page is not
  checked, but it counts against the tab's 10-minute limit. A page that comes
  after the wait settles the press as `no-sign-in` without being refused itself.

Amended by the owner on 2026-10-12 (decision card answered "fix" at 15:30 UTC):
the page after the press also passes when it asks for an account identifier
alone, by the same email and identifier-word rules that send such a page for
generation
([ADR 0016](0016-recipe-generation-trigger.md#pages-that-ask-for-an-identifier-alone)),
so an entry whose login page asks for the email address first (as Resend's does)
is kept instead of blocked as `no-sign-in`. Known cost: a wrong link that leads
to a page with an email input beside other inputs, such as a contact or
newsletter form, or to a sign-up flow that asks for the email first, also
passes, so that entry stays and is pressed again on later visits (at most once
per tab in 10 minutes) while its next page's generation abstains; the owner
revokes it in the web UI.

Amended on 2026-12-25 (an agent's choice): the page after a press has
[20 seconds to show its sign-in, and a list of accounts counts](#amendment-2026-12-25-a-slow-sign-in-page-or-a-list-of-accounts-after-the-press).

Amended on 2026-10-19 by
[ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md) (owner, 20:22
and 20:23 UTC, implemented):
[an entry page is sent](#amendment-2026-10-19-sent-once-the-dom-is-quiet) once
its DOM is quiet for a second, at most 5 seconds, instead of 10 seconds after
loading. The checks after the press keep their 10-second waits.

Amended on 2026-10-23 (owner, 11:48 UTC, implemented):
[the matching items' usernames are hidden](#amendment-2026-10-23-the-matching-items-usernames-are-hidden)
from the page sent, as on every page sent for generation; still no slot is sent.

Amended on 2026-12-25 (owner, decision card answered at 06:39 UTC, "press on
both"): [a button may be the entry, and the next page may be on another site the
same item matches](#amendment-2026-12-25-buttons-and-the-items-other-sites), and
[a control may open the sign-in form in place, also where a recipe starts](#amendment-2026-12-25-a-control-that-opens-the-form-in-place).

Amended on 2026-12-25 (owner, 09:39 UTC):
[a URL that names only the site's top page counts too](#amendment-2026-12-25-a-url-that-names-only-the-top-page).

Amended on 2026-12-25 (an agent's choice):
[on a page that remembers accounts, the entry is the button for another one](#amendment-2026-12-25-a-page-that-remembers-accounts).

Amended on 2026-12-26 (an agent's fix):
[a form that opens at a URL of its own is taken up at once](#amendment-2026-12-26-a-form-at-a-url-of-its-own-in-the-pressed-page).

Amended on 2026-12-28 (owner, decision card answered at 01:38 UTC, "press it by
itself"):
[a page that only says its session timed out is left by its one control](#amendment-2026-12-28-a-page-that-says-its-session-timed-out).

Date: 2026-10-12

## Context

On 2026-10-12 the owner opened
`https://www.pixiv.net/en/?return_to=%2Fbookmark_new_illust.php` while signed
out of pixiv. pixiv had sent the visitor there to sign in before showing
`/bookmark_new_illust.php`. The page has no form; it shows "Create account",
"Login" and icons for signing in with other services. "Login" leads to
`https://accounts.pixiv.net/login`, the real login page. Pateat did nothing on
the top page. Checked against main `88a8222`:

- ADR 0016 sends a page only when it shows a sign-in input. `showsSignIn`
  (`apps/extension/src/login/content.ts:97-107`) finds none, so the content
  script never offers the page (`content.ts:251`) after the background allowed
  it (`offersGeneration`, `apps/extension/src/login/runtime.ts:3727`). The
  extractor would refuse it anyway: a page without a field form gives
  `no-candidates` (`apps/extension/src/observation/extract.ts:598`).
- A recipe needs at least one slot and one step (`recipeSlotList` and
  `routeStepList`, `packages/contracts/src/login.ts:178-184`) and holds one
  origin (`login.ts:227`), so nothing can describe "press this, then go on
  elsewhere". An ADR 0018 continuation cannot cross from `www.pixiv.net` to
  `accounts.pixiv.net`: the assembler refuses it as `origin-mismatch`
  (`packages/inference/src/assemble.ts:101`), and a top-level attempt whose tab
  moves to another origin ends `left-origin` or `interrupted`
  (`packages/contracts/src/login-attempt.ts:294-298`, `:366-368`).
- The owner's pixiv items carry URIs on `accounts.pixiv.net`. Under Bitwarden's
  default Domain match they also match `www.pixiv.net`, since both share the
  registrable domain `pixiv.net` (`domainKey`,
  `packages/bitwarden/src/uri.ts:114`).

The login page itself works since 2026-10-12 07:24 UTC: on build `e9144a6`,
after [#297](https://github.com/risu729/pateat/pull/297) added the
`autocomplete` locator for inputs that pixiv names only by
`autocomplete="username webauthn"`, generation on
`https://accounts.pixiv.net/login` succeeded. The pixiv item has no usable
password; the offered slots were the username and a Hidden custom field "Backup
codes". The generated recipe fills the username field, presses "Log In" and has
the page's passkey button, and the login signed in to `www.pixiv.net`. After a
logout, Pateat now only fills the login form and presses nothing
([#294](https://github.com/risu729/pateat/pull/294), an
[ADR 0021](0021-account-choice-outside-settings.md) amendment), and a login
completes on local evidence of a sign-in
([#299](https://github.com/risu729/pateat/pull/299),
[ADR 0029](0029-local-sign-in-state.md) delivery 2, first part).

## Decision

The owner decided on 2026-10-12:

- 03:31 UTC: prompts stay short and language-neutral.
- 04:36 UTC: Pateat never records the person's own clicks or input to build
  recipes ("things like learning the person's operations are out of scope");
  what a page is and what it offers is judged by the AI first, as in ADR 0028.
- 06:26 UTC: on pixiv's top page Pateat presses "Login" itself to reach the real
  login page. It never presses "Create account" or a sign-in through another
  service.
- 06:53 UTC (decision card, option "only with a return target"): Pateat presses
  only when the site sent the visitor to the page to sign in first, shown by a
  query value that names another path of the same site, such as
  `return_to=/bookmark_new_illust.php` on pixiv. A manual logout that lands on
  the bare top page is never undone.

The approved proposal's design follows. The press only opens the site's login
page. It reads no vault field and fills nothing. The page it leads to logs in
through its own recipe, or is generated, as any login page is today; on pixiv
that is the `accounts.pixiv.net/login` recipe described above.

- **Stored recipe.** A recipe of the page's origin with only `entry`: the start
  path and the control to press,
  `{"origin":"https://www.pixiv.net","entry":{"path":"/en/","target":{"by":"text","value":"Login"}}}`.
  ADR 0028's `chooser` needs the same kind of recipe, one whose start has no
  fill step.

- **When the page is sent.** A top-level HTTPS page (or HTTP page, whose item
  must be saved with an `http://` URI;
  [ADR 0050](0050-http-pages-for-http-items.md)) of a site that is not excluded,
  with a vault item whose URI matches its origin, on whose path no recipe
  starts, and that 10 seconds after loading shows no sign-in input. Its URL must
  carry a query value naming another path of the same site, such as
  `return_to=/bookmark_new_illust.php`. ADR 0016's 10-minute retry window
  applies. A page asking a secret answer is a verification, never an entry, and
  is counted when nothing else is offered
  ([ADR 0035](0035-page-kinds-per-site.md#implementation-of-delivery-1),
  2026-11-07, [#1376](https://github.com/risu729/pateat/issues/1376)).

- **What the AI sees and answers.** The visible, enabled buttons and links that
  carry text, outside forms with fields. Links to another site are dropped on
  the device, so off-site social sign-ins never reach the model. It names one of
  them as `entry`, or abstains.

- **Prompt line**, one sentence, by meaning only:

  > If the page has no sign-in fields, name in `entry` the one control that
  > opens sign-in to an existing account for a visitor who is not signed in;
  > never one that creates an account or signs in through another service;
  > otherwise abstain.

- **Checks just before the press.** The site is not excluded; the vault is
  unlocked with a URI match for the page; the recipe is current and not blocked;
  the document is the tab's top frame; the press is bound to the document. The
  current URL still carries the query value naming a same-site path, so a manual
  logout that lands on the bare top page is never undone. The target is unique
  and has rendered text; a link's `href` is on the same site (registrable
  domain) and names no URL of another site in its query. The tab holds no Pateat
  record for the site, and nothing holds the site in any tab. At most one press
  per tab per 10 minutes.

- **Checks after the press.** Within 10 seconds the next page must be on the
  same site, show a sign-in input and show no sign-up form (a visible
  `new-password` field beside a confirmation field, or two password fields in
  one form). Otherwise the recipe is blocked on this device, a warning is
  logged, and that page is not sent for generation. Since the
  [2026-11-16 amendment](#amendment-2026-11-16-the-block-is-the-owners) the
  block is the owner's, for every device.

### Implementation choices

These follow from the decisions above and were made on 2026-10-12 without a new
owner decision.

#### Recipe contract

The recipe with only `entry` has no `slots`, `steps` or `maxSubmissions`, and
none of the members only a login route uses (`alternatives`, `passkey`,
`completion`, `rejection`, `accountSwitch`, `handlers`). The ID here is
synthetic:

```json
{
  "version": 1,
  "id": "entry-01",
  "revision": 1,
  "origin": "https://www.pixiv.net",
  "entry": { "path": "/en/", "target": { "by": "text", "value": "Login" } }
}
```

`entry` is never beside `slots`, `steps` or the login route's members, and never
gains steps: a continuation (`base`) of such a recipe is refused. The shape of a
recipe with `chooser`, which gains slots once a branch is generated, stays ADR
0028's. The contract change that lets a recipe start without a fill step is
delivered once for both. The service keeps the recipe as the one generated
recipe of its origin and start path (ADR 0016's amendment), so its path is a
path where a recipe starts.

#### Query value naming a same-site path

A query value counts when, after URL decoding, it is an absolute URL or starts
with `/`; other values, such as `lang=en`, are not read, since any word resolves
to a path of the page. Whether a value stays on the site is decided by the URL
parser, never by its characters: the value is parsed against the page's URL, and
the result must be `https:`, on the page's registrable domain (as `domainKey`
computes it), with a path other than `/` and other than the current path.
`reachedReturnTarget` (`apps/extension/src/login/sign-in-state.ts:50`) reads ADR
0029's E3 values much the same way but compares origins. So `//evil.example/x`,
`/\evil.example/x` and `/<TAB>/evil.example/x` (the parser reads a backslash as
a slash and drops tabs) resolve to `evil.example` and do not count. Any
parameter name counts. The query is read on the device only; the observation
never carries it.

#### More conditions for sending

Besides the proposal's conditions and ADR 0016's (no path that may carry a
token, the claim and `recipe.generate` log entry), a page is not sent when:

- the tab holds an ADR 0022 attempt record for any origin of the page's site,
  ended or not (per site, as the check before the press);
- a logout state is kept for an origin of the site in any tab
  (`pateat.login-logouts.v1`, ADR 0021 D); or
- the page is the next page of its origin in the tab after a form holding a
  password input was submitted there, ADR 0028's skip of a page right after a
  manual sign-in, delivered with whichever of the two ADRs comes first.

#### Request and answer

The request is ADR 0018's `POST /v1/recipes/generate` with a `LoginObservation`
and no `slots`, since nothing of the vault is offered.
`recipeGenerationRequestSchema.slots`
(`packages/contracts/src/generation.ts:102`) requires at least one slot today;
it becomes optional for this request only, which the service recognises by an
observation with no fill candidate.

```json
{
  "version": 1,
  "observation": {
    "version": 1,
    "origin": "https://www.pixiv.net",
    "path": "/en/",
    "language": "en",
    "title": "pixiv",
    "complete": true,
    "candidates": [
      { "id": "c1", "role": "link", "target": { "by": "text", "value": "Create account" } },
      { "id": "c2", "role": "link", "target": { "by": "text", "value": "Login" } }
    ]
  }
}
```

Candidates in `<header>`, `<nav>`, `role="banner"` or `role="navigation"` come
first, then the rest in document order, up to the observation's 48 candidates;
the rest are left out without making the observation incomplete, since one
control is all such a page needs. A link is dropped on the device when its
parsed `href` is not on the page's registrable domain or a query value of it
names a URL of another registrable domain. Labels are redacted as in every
observation (`[email]`, `[masked]`, `[number]`). The path goes without its
query, and no `href` is sent.

The model's output format gains one decision beside `plan` and `abstain`:

```json
{ "result": { "decision": "entry", "entry": "c2" } }
```

The prompt line goes only into requests without slots. `entry` is accepted only
for a request without slots, and only when it names a `link` candidate; a
request with slots that answers `entry`, or a request without slots that answers
`plan`, fails `invalid-output` with the plan check's code. The service resolves
the candidate to its target and saves the recipe. An abstention is not saved: it
is logged and counts toward the 10-minute retry window
([API README](../../services/api/README.md#recipe-generation)), so the page is
sent again on a visit after 10 minutes.

#### What may be pressed

Only an `<a href>` link is pressed. The `text` target names it by its rendered
text, as a recipe's `accountSwitch` and completion may name such a link;
"rendered text" excludes a link whose only text is an image `alt`. Its parsed
`href` must be `https:` on the page's registrable domain, no query value of it
may name a URL of another registrable domain (parsed as above), and it has no
`target` attribute, or `_self`. Buttons and script links are never pressed. A
same-site link that redirects to another provider, such as `/auth/google`,
passes these checks; it is guarded only by the model before the press and by the
`left-site` block after the first press. pixiv's "Login" control type is not
verified; if it is a button, the implementation PR comes back to the owner with
that evidence before the rule is widened.

#### More checks just before the press

- The link's destination site is not excluded either.
- "The tab holds no Pateat record for the site" means no ADR 0022 attempt record
  for any origin of the site, ended or not: a tab that already ran a login
  there, failed or not, is not sent back to the login page. "Nothing holds the
  site" means ADR 0022's holding rules, and no logout state kept for an origin
  of the site in any tab.
- Amended on 2026-10-16 by
  [ADR 0021 D's logout clicks](0021-account-choice-outside-settings.md#logout-clicks):
  no entry is pressed in a tab while a control that logs out, clicked there on
  the site in the last 10 minutes, waits for the site's first step
  (`logout-clicked`).

Neither the press nor the recipe's start is an ADR 0022 attempt. The press
starts no attempt, holds no origin, is not a first step for ADR 0021 D's logout
detection and is not a signed-in state, so the entry page showing "Login" again
is never taken as a logout.

#### Checks after the press

The next page is a new top-level document, or a same-document URL change, in the
same tab within 10 seconds of the press. The checks on it then get their own
wait of up to 10 seconds (`LOGIN_STEP_WAIT_MS`). No navigation within 10
seconds, or a modal on the same page, counts as `no-sign-in` and blocks the
recipe. A new tab or popup window is never followed: a link with another
`target` is refused before the press, and a window a script opens is out of
scope.

On that page:

- it must be on the entry page's registrable domain (else `left-site`);
- it must show a visible `type="password"` input, an input with
  `autocomplete="username"` or `autocomplete="one-time-code"` (ADR 0016
  condition 3), an input that asks for an account identifier alone as ADR 0016's
  amendment of 2026-10-12 defines it (a writable email input, or the page's only
  text input named with an identifier word), or a ready first step of a cached
  recipe (else `no-sign-in`);
- it must not show a visible `autocomplete="new-password"` input together with a
  second visible password input in the same form, nor two or more visible
  password inputs in one form (else `sign-up`).

When they hold, that page goes on as any login page: its own recipe starts, or
it is generated under ADR 0016. A sign-up page that passes these checks is then
judged by its own generation: [#298](https://github.com/risu729/pateat/pull/298)
refuses a plan that puts a secret into a lone `new-password` field unless the
page is shaped like a sign-in (ADR 0018), and otherwise the model's
`no-login-form` abstention keeps it out.

#### Records and log

The press is kept per tab in `chrome.storage.session` until the tab closes, so
the 10-minute limit and the checks after the press survive a worker restart.
Field names are settled in the implementation; the shape is:

```json
{
  "tabId": 812,
  "origin": "https://www.pixiv.net",
  "recipeId": "entry-01",
  "revision": 1,
  "pressedAt": "2026-10-12T07:30:00.000Z"
}
```

A block is kept in `chrome.storage.local` until the device's recipe sync brings
a newer revision of the recipe or removes it:

```json
{
  "recipeId": "entry-01",
  "revision": 1,
  "reason": "sign-up",
  "blockedAt": "2026-10-12T07:30:04.000Z"
}
```

`reason` is `left-site`, `no-sign-in` or `sign-up`. Since the
[2026-11-16 amendment](#amendment-2026-11-16-the-block-is-the-owners) this local
copy is a cache, and the only copy without a pairing. To recover, the owner
revokes the recipe in the web UI; since
[#269](https://github.com/risu729/pateat/pull/269) its start page is generated
again on the next visit. While the blocked recipe stays cached, no page is
generated on its path, because a recipe starts there.

The log event is `login.entry`, with the origin, recipe ID and revision and an
outcome: `pressed` (info), `refused` with the failed check before the press
(debug), or `blocked` with the reason (warn).

## Consequences

- No new permission: the page is already reachable under
  [ADR 0009](0009-install-time-https-site-access.md), and the press is one click
  on a same-site link in the top document.
- Nothing of the vault is read on the entry page beyond ADR 0016's URI match
  and, since 2026-10-23, the matching items' usernames, which are only hidden
  from the page sent
  ([below](#amendment-2026-10-23-the-matching-items-usernames-are-hidden)). The
  password and other fields are read only on the login page the press leads to,
  by that page's own recipe.
- The service and Anthropic see, for each such page, its origin, its path
  without the query, its title and headings, and the text of its buttons and
  on-site links, redacted as every observation is. That is more ordinary
  browsing than a login page shows; it is sent only for vault-matched sites
  whose URL names a same-site path in its query.
- A call costs about $0.007, like a login page. It is bounded by ADR 0016's
  10-minute window per origin and path and by the service's daily and monthly
  limits. Once the recipe exists the page is not sent again; after an abstention
  it is sent again on a visit at least 10 minutes later.
- A manual logout that lands on the bare top page is never undone, because that
  URL has no query value naming a same-site path. A logout that redirects to a
  URL carrying `return_to`, in a tab where Pateat never logged in to the site
  and while no tab keeps a logout state for it, would be pressed, unless the
  person clicked a control that logs out there (ADR 0021 D, since 2026-10-16).
- A wrong answer that leads to another site, to a page without a sign-in input
  or to a sign-up form blocks the recipe on the device after one press.

## Alternatives

- **Continue across origins.** Extend ADR 0018's continuation so one recipe
  spans `www.pixiv.net` and `accounts.pixiv.net`. Rejected: a recipe holds one
  origin, the assembler refuses `origin-mismatch`, an attempt that leaves its
  origin ends by ADR 0022, and a recipe that carries vault fields across origins
  weakens the account-origin-tab scope of every login.
- **Reuse ADR 0028's chooser.** The chooser is for a list of accounts, compares
  the chosen item's username on the page and keeps branches of steps. An entry
  page has no account and no branches, and needs no vault read. The two share
  only the contract change for a recipe that starts without a fill step.
- **Navigate to a learned URL.** Save `https://accounts.pixiv.net/login` and
  send the tab there. Rejected: recipes hold no URLs (`loginTargetSchema` allows
  locators only), a saved URL drops the site's own return target and other
  state, and Pateat would choose where the tab goes instead of the site.
- **A local word list or device-local cache.** Find the control with a list of
  words such as "Login" and keep the result on the device. Not used, because the
  AI judges a page first (owner, 04:36 UTC). Recipes are also held by the
  service ([ADR 0013](0013-service-held-recipes-and-settings.md)), and a word
  list ties Pateat to languages.
- **Press on every signed-out visit to the top page.** Rejected by the owner
  (06:53 UTC): it would undo a manual logout that lands on the top page.

## Delivery

1. The login page first: until `accounts.pixiv.net/login` logs in, pressing
   "Login" gains nothing. Done on 2026-10-12 07:24 UTC, build `e9144a6`, as
   described in [Context](#context).
2. The contract change for a recipe that starts without a fill step, in the
   contract, the service and the extension's recipe cache, delivered once for
   this ADR's `entry` and ADR 0028's `chooser`.
3. The press: sending such pages, the `entry` decision and prompt line, the
   checks before and after the press, the press record, the device block and the
   `login.entry` log. Verified on pixiv's top page in the owner's Chrome; the
   paid generation calls that needs were approved by the owner on 2026-10-12 at
   06:28 UTC.

## Not covered

- A sign-in button that opens a form on the same path or in a modal, without a
  new page. The page then shows a sign-in input only after a click, which ADR
  0016 does not send.
- A sign-in control that is a button or a script link rather than an `<a href>`
  link.
- A sign-in link that opens a new tab or window.
- Pressing a sign-in entry on a bare top page whose URL names no same-site path
  in its query.
- Signing in through a social or SSO provider, which waits for
  [ADR 0026](0026-sign-in-through-identity-providers.md).

## Amendment 2026-10-19: sent once the DOM is quiet

Amended by [ADR 0057](0057-decide-no-input-pages-when-the-dom-is-quiet.md)
(owner, 20:22 and 20:23 UTC). "10 seconds after loading shows no sign-in input"
in [When the page is sent](#decision) now means the wait of ADR 0057: it ends
once the page's DOM has not changed for 1 second, or 5 seconds after it began.
The next page after a press is still checked within 10 seconds of the press,
with its own wait of up to 10 seconds.

## Amendment 2026-10-23: the matching items' usernames are hidden

The owner's rule (2026-10-23 11:19 UTC): every model call gets the same account
information unless there is a sound reason, and a reasoned difference is
recorded. An entry page was sent without the vault being read, so its text was
not run through `withoutUsernames` as a page sent for generation and a judged
page are, though a signed-out page may still greet a remembered account by name.
The owner chose "hide only the username" (11:48 UTC). The worker keeps the vault
items that matched the page when the entry was offered (the match
`no-vault-match` checks), reads their usernames one at a time once the page is
described, and hides them by generation's rule: each place in the title,
headings and controls' texts becomes `[account]`, a link or button whose locator
holds one is left out, and a page whose path holds one is not sent. As on every
page, a username the owner excluded, or one shorter than three characters, is
not read and so not hidden. A username that cannot be read is logged as
`username-unread`, one that cannot be hidden as `username-shown`, and a page
whose every link was left out as `no-entry-link`, each with `page: entry`. The
usernames are never sent, logged or kept.

Item and field names (slots) are still not sent with an entry page, a recorded
difference: they do not help find the sign-in button, and an entry recipe fills
nothing.

## Amendment 2026-11-16: the block is the owner's

The owner's standing rule is that every setting syncs and the service is the
source of truth; on 2026-11-16 the owner asked for the remaining device-local
user state to sync and approved it. A block kept only in one device's
`chrome.storage.local` broke that: every other device, and the same device after
a reinstall, pressed the same failed revision again, once per tab in 10 minutes,
and the only recovery was revoking the recipe. A block says the recipe revision
leads nowhere, which is a fact about the owner's recipe, not about the device.

- **Reported.** When the check after a press fails, a paired device keeps the
  block and sends `POST /v1/recipes/:recipeId/entry-block` with
  `{ version: 1, revision, reason }` at once, as the device's login result codes
  are sent, and again after each recipe sync until the service took it or
  refused it for good.
- **Kept by the service.** `recipe_entry_blocks` holds one row per recipe for
  its active head revision: the reason, the reporting device and the service's
  time. The first report of a revision wins and later ones, from any device,
  change nothing (grow-only per recipe and revision). A report of a revision
  below the head changes nothing, since a newer revision supersedes it;
  revisions only grow, also for a recipe generated again after a revocation. A
  newly kept block moves the head to the owner's next sequence; the row names
  the request that kept it, so a repeat, even in the same millisecond, moves
  nothing. The owner web UI lists recipes by their last write, so a block does
  not move one up the list.
- **Synced.** The recipe sync change of that head carries
  `entryBlock: { reason, blockedAt }`; every device's cache keeps it beside the
  revision, and no device presses it. A device checks its own block under the
  current pairing and the synced one. A block counts against the cache's size
  cap like a recipe. A full cache takes a page's new blocks one at a time while
  they fit, and the sync ends `cache-full`. A block that does not fit comes with
  the normal walk, at the page of the cache's cursor, once revocations have made
  room. The lookahead goes on meanwhile, so it still finds those revocations.
  The cache does not evict a recipe to make room: its page would be generated
  again, and that upload would end the block.
- **Ended.** Every winning write of the recipe deletes the row in its batch: a
  newer revision from a device, the service's generation or repair, and a
  revocation from a device, the idle check or the owner web UI. The web UI's
  recipe list shows the block and its reason with the entry, and revoking the
  recipe there ends it and has its start page generated again.
- **Without a pairing** ([ADR 0040](0040-running-without-the-service.md)), the
  block of a recipe the device holds as its own is kept only on the device. When
  the device pairs and uploads that recipe, which the service stores as revision
  1, the block is copied to that revision under the pairing and sent. The
  device's own block stays while its own copy of the recipe does, and ends once
  the synced cache holds the upload and that copy is forgotten, so a disconnect
  in between keeps the own copy blocked. A disconnect keeps the synced blocks of
  the paired cache with the synced recipes, as the device's own; for each recipe
  the newest revision's block is kept, as the device keeps the newest copy. A
  block made under another pairing never applies or is sent.
- **Not behind `serviceReports`.** The profile's `serviceReports.send` turns off
  what a device sends about its logins for evaluation and diagnosis: login
  records (ADR 0055) and problem lines (ADR 0066). A block is not a report of
  that kind. It is functional state that decides what every device does, as a
  recipe write or a revocation from the device is (ADR 0058 A), and it holds no
  page text, URL or value, only the recipe ID, revision and reason code. Turning
  reports off must not make other devices press a link one device found leads to
  a sign-up form, so it is always sent while a service is paired, and the
  request log's delete-all keeps it, as it keeps recipes.

Rejected: blocking by revoking the recipe. A revocation drops the recipe from
every device, so its path no longer counts as a recipe start and the entry page
is sent for generation again on the next visit, likely producing the same
answer; a block keeps the revision cached and the page unsent until the owner
acts.

## Amendment 2026-12-25: buttons, and the item's other sites

Asked by the owner on 2026-12-25 (06:27 UTC,
[#2350](https://github.com/risu729/pateat/issues/2350)) and approved on a
decision card the same day (06:39 UTC). "What may be pressed" above said to come
back to the owner if a real entry is a button. It is: on
`https://account.microsoft.com/account` the model named the button "ME Sign In"
nine times since 2026-11-07, and each answer was refused as `incompatible-role`;
the same happened on two other sites.

- **A button may be the entry.** The model may name a `button` candidate, and it
  is stored and pressed as a link is: a native button, or a control only scripts
  make clickable, including a script link, which the observation has always
  described as a button. Every condition before the press stays, the return path
  in the URL included.
- **A button that submits or resets a form never is one.** It is neither
  described nor pressed (`submits`), since the press would send the form's data.
  A disabled button (`disabled`) and one inside a link (`not-link`), whose
  destination nobody checked, are left out too. A control only scripts make
  clickable is left out inside any form, since it mostly submits it, and so is a
  script link that a `<base href>` leads to another page.
- **Where a button leads cannot be checked before the press**, unlike a link's
  `href`. A press may reach an excluded site or open a window once; the check of
  the next page then blocks the entry. No vault value is used until the page it
  leads to runs its own recipe under its own checks.
- **The next page may be on another site.** It was blocked as `left-site` on
  another registrable domain. It now goes on when one of the vault items that
  matched the pressed page matches it too, as Bitwarden's equivalent domains let
  one item match `microsoft.com` and `live.com`. The press record keeps those
  items' IDs. A page only another item matches is still `left-site`. When the
  vault of one of those items cannot tell, as after it was locked or signed out,
  the press is settled without a block, which would hold for every device; the
  page goes on under its own checks.
- **The prompt line** says "the one button or link" instead of "the one link".
  `no-entry-link`, a page that lists no link, is gone: any listed control may be
  the entry, and a page whose every control names a username is
  `username-shown`.

This replaces "Only an `<a href>` link is pressed" and "Buttons and script links
are never pressed" above, and the sign-in control that is a button or a script
link under [Not covered](#not-covered). A form's submit button stays uncovered,
an element with `role="button"` other than an `<a>` is described only when an ID
or a test attribute names it, since a text locator that may name a link never
names one,
and so does a button that shows the sign-in form in the same document, which the
[next amendment](#amendment-2026-12-25-a-control-that-opens-the-form-in-place)
covers.

Rejected: checking the URL a button would open. A page's script decides it only
when the button is pressed.

## Amendment 2026-12-25: a control that opens the form in place

Approved on the same decision card (06:39 UTC), for the second page of
[#2350](https://github.com/risu729/pateat/issues/2350).
`https://account.jetbrains.com/login` shows only "Continue with Google" and
similar buttons and "Continue with email"; the last one shows the account field
in the same document, at the same URL. A recipe for that field was generated
while the form was open, so its first step never showed on a fresh visit, the
page's URL names no path to return to, and nothing pressed the button.

- **Where a recipe starts, the URL need name no path.** A start page that shows
  no field to type in and no list of accounts, only controls, is reported once
  its DOM was quiet for a second, once per path in a document
  (`shown.opens`). There is no cap on the wait, so a page that never becomes
  quiet is not reported. The stored entry of that path is pressed, or without
  one the page is sent for its entry as any entry page is, though only when no
  sign-in showed for the step wait (`LOGIN_STEP_WAIT_MS`) either: a form that
  only loads slowly needs no control, and asking costs a model call (an agent's
  rule). The page keeps watching for its first step meanwhile.
- **Its own conditions stand in for the path in the URL**, since it may be a
  signed-in page or one the person means to look at. Neither is done on the page
  after a submitted sign-in form (`after-sign-in`), while another tab signs in
  to the site (`site-held`) or signed in to the origin within the hour
  (`signed-in-elsewhere`), while the tab asks
  the person for an account or after a failed login (`asking`), on a site only
  filled (`sign-in-fill`), on a page that shows a learned signed-in marker
  (`signed-in`), or beside a passkey sign-in a matching item has a passkey for
  (`passkey`, [ADR 0085](0085-one-item-for-native-and-sso-login.md)). The tab's
  attempt record, the pause, the press limit, the excluded sites and the vault
  match apply as before.
- **The pressed page itself is checked.** It passes when a sign-in input, an
  input for an account identifier or a ready first step shows within the step
  wait, by the rules for a next page; an identifier input beside others that
  showed before the press, as a newsletter's, does not count. A sign-up form
  blocks the entry, and so does a page that opened nothing, once the press's
  wait is over. The login starts only after that check, which a restarted worker
  runs again.
- **A form that opened and no recipe knows is offered for generation at once**,
  though the URL names a path to return to: after its entry passed on this
  document, the page is its form's, not the entry's.
- **An entry and a form have separate recipe IDs.** Both were stored under the
  ID of their path, so a path held one or the other, and a stored form refused
  the entry (`recipe-conflict`). An entry's ID is now made of `entry`, the
  origin and the path, and a path keeps both. An entry no longer refuses a form
  or a list there, nor counts as another path's start. An entry stored under the
  old ID still refuses a form of its path until it is revoked.
- **A page that shows a sign-in now, or a list of accounts in place of its
  entry, is not pressed** (`sign-in-shown`, `accounts-shown`); it goes on as a
  page without an entry.
  This replaces the repair of an entry as a form or a list
  ([ADR 0041](0041-repair-stale-recipes.md#6-chooser-and-sign-in-entry-recipes)).
- **An entry that is missing on such a page is not repaired**, since a signed-in
  page without a learned marker drops it too.

A logout that lands on a page where a recipe starts may now be followed by a
press, as a login page's form is filled then: the rule above that a logout on
the bare top page is never undone holds for pages without a recipe. After a
login Pateat did in the same tab, the tab's record still prevents it, and a
pause always does.

Limits:

- **Log in now** in the popup presses no such control; it waits for the form.
- A page with any field to type in, as a newsletter's or a search box, is never
  reported.
- A page is reported once, so one that was paused or refused then is not taken
  up again before it loads anew.

Rejected: a member of the login recipe for the control in front of its first
step. The form is generated while it is open, when the control may be gone, and
the entry has the conditions and the block a press by itself needs.

## Amendment 2026-12-25: a URL that names only the top page

Asked by the owner on 2026-12-25 (09:39 UTC,
[#2350](https://github.com/risu729/pateat/issues/2350)). Signed out,
`https://account.microsoft.com/` leads to `/account` with
`https://account.microsoft.com/` as the page to return to in `ru`. Nothing was
pressed there, since a value naming `/` did not count, while
`https://account.microsoft.com/profile` was pressed.

A query value that names only the top page of the site (`/`) now counts as a
page to return to, under these conditions:

- **The page itself is not at `/`.** The bare top page is still never pressed,
  whatever its query says.
- **The value is an absolute URL.** `?next=/` and `?redirect=//site/` do not
  count, since ordinary pages carry such values and each would cost a model
  call.
- **The tab holds no attempt record of a vault item that matches the page**
  (`site-record`). The record's site alone does not tell: a Microsoft login runs
  on `live.com`, another registrable domain than the page's. A record whose
  vault cannot tell, as while it is locked, counts too. An account switch
  skips this check, as it skips the one by site.

Every other condition holds as for a URL that names another path, for sending
the page, pressing its entry and repairing it. A URL that names another path as
well is read as before.

This gives up a part of the rule that a manual logout is not undone. A logout
that the site sends to such a URL, as `/account?ru=https://site/`, is followed
by a press when the tab holds no such record: after a login by hand, or one that
another tab did. A pause of the site prevents it, as on a site whose logout
lands on its login form ([ADR 0062](0062-log-in-again-after-a-logout.md)). Where
Microsoft's own logout lands was not checked.

Rejected: pressing on the bare top page too. Nothing there tells a visit from a
logout.

## Amendment 2026-12-25: a page that remembers accounts

An agent's choice, for [#2399](https://github.com/risu729/pateat/issues/2399).
Signed out, `https://discord.com/login` may show "Choose an account" with the
remembered account's display name and two buttons, "Log in" and "Add an
account". It is no list of accounts by
[ADR 0028](0028-account-chooser-login-pages.md): it shows no email address, and
"Add an account" lacks the words for another account that a list by names needs.
A recipe starts on that path, so the page was sent for its entry. The model
answered with a list, which an entry request refuses
(`unexpected-account-list`), and nothing was pressed.

- **The entry is the control that adds or uses another account.** It opens an
  empty form whichever account the page remembers. The control beside a
  remembered account is never the entry, since Pateat cannot tell from a display
  name whose account it is. A page that offers no other account has no entry.
- **Only the entry prompt line says so**, with the sentence never to answer with
  a list. Requests with slots and requests for a list keep their instructions.
  The conditions and checks before and after the press stay.
- **This is an exception to ADR 0028's
  [one rule for a control for another account](0028-account-chooser-login-pages.md#amendment-2026-10-24-one-rule-for-a-control-for-another-account)**,
  by which Pateat never clicks "Add another account" on a list or while another
  account shows. There a signed-in person may be offered to add an account, and
  a list has other controls to go on with. An entry is pressed only for a
  visitor the model reads as signed out, and on such a page nothing else leads
  to the vault's account.

Costs and limits:

- A login that the site could finish with one press on the remembered account
  types the username and password instead. The site may keep one more remembered
  account.
- A signed-in page that asks for one of the person's accounts by names only,
  beside "Add an account", looks the same. On a URL that names a page to return
  to, only the model's reading keeps it from a press, which would sign the
  vault's account in as one more session.
- On a path where no recipe starts and whose URL names no page to return to,
  such a page is still neither sent nor pressed (`no-return-target`).

Measured with the paid benchmark on the new `entry` corpus (14 synthetic pages
and the 4 entry pages of the request log), with the service's model: 10 of 18
right in both runs before, 16 of 18 in all three runs after. The six pages that
remember accounts went from none right to all. The two pages still counted wrong
are from the request log and were answered the same way before. For one of them,
which signs in with an email address behind a button, the label dates from
before a button could be the entry, and the answer is right by today's rule.

Rejected: reading such a page as a list by names. Its rule for the control for
another account would have to take "Add an account" on every page, signed-in
ones included.

## Amendment 2026-12-25: a slow sign-in page or a list of accounts after the press

An agent's choice, for [#2350](https://github.com/risu729/pateat/issues/2350).
In the owner's Chrome (12:03 UTC) the press on `account.microsoft.com` worked,
but the page after it was taken for none that signs in: the entry was blocked as
`no-sign-in` and the page refused as `entry-blocked`, while it showed its email
field when it was looked at later.

`login.microsoftonline.com` first shows "Trying to sign you in" while it asks
`login.live.com` in a frame for remembered accounts. Read from a cloud browser
without an account, with a synthetic answer of that frame:

- An answer that comes late or never keeps that page for about 12 seconds after
  loading, longer than the 10 seconds of the check. Then the email field shows.
- An answer in time that names an account can lead to "Pick an account": the
  account's address, "Use another account" and no input at all.

The log and the page read afterwards fit the first case. Which of the two the
owner's Chrome showed during the check was not recorded.

- **The page after a press has 20 seconds to show its sign-in**
  (`ENTRY_SIGN_IN_WAIT_MS`) instead of the step wait's 10. The wait still ends
  at the change that shows it, so only a page that shows none takes longer: a
  wrong entry is blocked 10 seconds later. A page after that one, as when the
  first moves on by itself, settles nothing as too late until 30 seconds after
  the press, instead of 20. How soon the first next page must come, and the
  pressed page's own check, keep their times.
- **A list of accounts beside a control for another account passes the check**
  and ends the wait, whether it lists them by email address or by names
  ([ADR 0028](0028-account-chooser-login-pages.md)). Without that control it
  does not: a support address or a heading beside a button reads as such a list.
  The page then goes on as any list of accounts.

Known limits: a signed-in page whose menu shows the account beside a control for
another one passes too, so that entry is kept. A list that the pressed page
opens without a new URL is still no sign-in. One it opens at a new URL without
loading passed too, but was taken up only at the next load on the visit that
learned the entry, until the
[amendment of 2026-12-26](#amendment-2026-12-26-a-form-at-a-url-of-its-own-in-the-pressed-page).

Checked with local tests; not yet on the real page.

## Amendment 2026-12-26: a form at a URL of its own in the pressed page

An agent's fix, for [#2486](https://github.com/risu729/pateat/issues/2486). On
`accounts.spacexsi.com` in Lustret (2026-12-26) the press of "Login with email"
kept the document, changed its URL to `?email=true` and showed an email field.
The check passed the press, and nothing was typed: a document whose page was
already offered offers an identifier alone, or a list of accounts, again only
after a load ([ADR 0016](0016-recipe-generation-trigger.md)).

- **The pressed document is asked to announce as a new page** (`login.reconnect`
  with `fresh`) once its check passes at another URL, as it already is when the
  form opens without a new URL
  ([amendment of 2026-12-25](#amendment-2026-12-25-a-control-that-opens-the-form-in-place)).
- A stored recipe's ready first step is left out, as there: it announces itself.
- Another document after the press is not asked, since it announces as it loads.

Checked with local tests, one of them a synthetic page in Chromium that changes
its URL and then shows an identifier field; not yet on the real page.

## Amendment 2026-12-28: a page that says its session timed out

Decided by the owner on 2026-12-28 (decision card, 01:38 UTC), for
[#2347](https://github.com/risu729/pateat/issues/2347). With an old session
cookie, `https://www.mobilesuica.com/` leads to `/cm/lb/SessionTimeout.html`. It
says 「画面を操作することなく20分が経過しました」 and has one button,
「会員メニュートップへ」, which leads to `/index.aspx`. Its URL names no page to
return to, so nothing was pressed. After the button was pressed by hand, Pateat
pressed the sign-in through JRE ID by itself and the login went through
(2026-12-27, 12:12 UTC).

The card's option: on a page that says time ran out and shows only one button,
which leads back, Pateat presses it once, on other sites too, and goes on to the
login. The rest is an agent's choice:

- **The device reads the page by its words**, Japanese and English, and sends
  nothing (`page/timeout-notice.ts`). A sentence must say as a fact that a
  session timed out or expired, or that time passed without anything being done.
  "The session ended" does not count, since a logout ends it too, and neither
  does a warning or a rule ("if", 「場合」), a code or link that expired, or a
  connection that timed out. A page of over 600 characters is no notice.
- **A page that says the person signed out is left alone**, whatever else it
  says, so a logout is not undone.
- **One control.** The page shows nothing else to press, follow or type in, and
  no frame; only links that open another tab are left out, as a company's logo.
  The control's own text must lead back, as "top", "home", "back to" or "sign
  in" do, and must not name signing out, signing up, paying or the previous
  page. It may be pressed as an entry may: a button that submits a form is not,
  and a link must stay on the site.
- **The conditions of an entry hold**, except the page to return to in the URL
  and the tab's attempt record: the tab's top page, not the next one after a
  sign-in form submitted by hand, a vault item that matches, a site that is
  neither paused, excluded nor only filled, and no login running in the tab or
  holding the site. They are checked again right before the press. An earlier
  login of the tab that ended does not count, since its session is what timed
  out.
- **At most one press per tab in 12 hours**, kept in `chrome.storage.session`
  (`pateat.login-timed-out-presses.v1`) before the press. A site that leads back
  to its notice is left there, and a tab left open on a site that moves it to
  its notice every 20 minutes does not log in all night.
- **A page whose URL names a page to return to is left to its entry**, so the
  two presses never meet on one page.
- **The press is no entry press.** It stores no recipe, and the page after it is
  not checked for a sign-in: it is admitted as on any visit, so Mobile Suica's
  top page then has its own entry pressed.
- **The page is read once**, when it is quiet for a second (ADR 0057). Most
  pages show a second control, which ends the reading before any text is read.
- **The log** has `login.timed-out`, on the device only.

Rejected:

- Asking the model, as for an entry. The prompt's line names a control that
  opens a sign-in, which this one does not, and a new line would need the page's
  text, which an entry page's description does not carry.
- Changing the vault item's URL to `/index.aspx`. The notice comes from the old
  session cookie, not from that URL, and other sites have such pages too.

Known limits: a notice beside a site's usual navigation has more than one
control and is left to the person, as is one in other words or another language.

Checked with local tests, and on Mobile Suica in the owner's Chrome on
2026-12-28 (03:04 UTC): the notice's button was pressed by itself, and the login
through JRE ID went through 14 seconds later.
