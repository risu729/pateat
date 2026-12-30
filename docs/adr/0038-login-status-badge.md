# ADR 0038: The toolbar badge and popup show what a login did

Status: accepted by the owner on 2026-10-13 at 19:28 UTC, answering the four
questions of the reviewed proposal: "1. braille for now 2. red! 3. green for a
few seconds 4. something warning-like for a few seconds, the details can be in
the popup". Amends [ADR 0021](0021-account-choice-outside-settings.md) (the
waiting-choice badge and the
[site count badge](0021-account-choice-outside-settings.md#site-count-badge))
and replaces the spinning toolbar icon the owner chose at 14:04 UTC the same
day.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md)
(accepted and implemented): the badge's after-logout state is removed, the
popup's fill-only line names a tab that asks for an account, and a paused site,
also one an exclusion rule pauses or a private window while automatic login is
off there, shows a gray `II` unless a choice waits or a model request spins.

Amended on 2026-10-14 by
[ADR 0029](0029-local-sign-in-state.md#amendment-unconfirmed-completion-2026-10-14):
only confirmed completion counts as a successful sign-in (implemented); see the
dated amendment below.

Amended on 2026-12-24 by
[ADR 0029](0029-local-sign-in-state.md#amendment-say-that-the-form-still-shows-2026-12-24):
the popup says that the sign-in form still showed after a password was submitted
(implemented).

Amended on 2026-12-25 by
[ADR 0029](0029-local-sign-in-state.md#amendment-a-failure-sign-no-longer-ends-the-login-2026-12-25)
(owner, 03:57 UTC, implemented): `credential-rejected` is no longer an outcome.
An unknown result with the cause `failure-shown` shows the failed badge until
the result changes, and the popup says that the site showed an error. After
[an HTTP error page](0029-local-sign-in-state.md#amendment-the-status-of-an-http-error-page-2026-12-25)
the popup's line of an unknown result names its status (agent's choice,
2026-12-25, implemented).

Amended on 2026-12-30 by
[ADR 0018](0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)
(agent's choice, not confirmed by the owner; implemented): the yellow `!` shows
for four seconds once the saved password's fill into a registration page ended,
filled or stopped, and when a generation came back without a recipe for such a
page. The popup says what was filled, or what the page sent to the AI is until a
login of the tab starts.

Date: 2026-10-13

## Context

Since main 2425307 the toolbar icon of a tab spun while a model request for its
page was in flight. The owner tried it in installed Chrome and wrote at 18:56
UTC that the spinning icon was not what they expected, and asked whether the
badge could turn instead. At 19:10 UTC the owner asked to see, without reading
the diagnostics log, whether a page has a recipe and whether it was applied at
login, partly for debugging, to be hidden by a setting later. Until now the
badge showed only a waiting account choice, and the popup showed no recipe,
attempt or failure.

Chrome's badge holds only text and colours (`setBadgeText`,
`setBadgeBackgroundColor`, `setBadgeTextColor`, per tab), so a turning badge is
drawn by changing its text. A survey of other extensions on 2026-10-13 found
per-tab count badges common (Bitwarden, Proton Pass, KeePassXC, uBlock Origin,
Privacy Badger), a bare `!` for errors rare (Privacy Badger red, uBlock Origin
yellow), and animation almost unused.

## Decision

### Badge

One state shows per tab, the first that applies:

| State                      | Badge                                      | Colours (background / text)  |
| -------------------------- | ------------------------------------------ | ---------------------------- |
| A login waits for a choice | the candidates, e.g. `2`                   | amber `#8a5a00` / white      |
| A model request in flight  | braille frames `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`, 100 ms each | indigo `#4f46e5` / white     |
| The last login failed      | `!`, until it is cleared                   | red `#b91c1c` / white        |
| The last login signed in   | `✓`, for 4 seconds                         | green `#15803d` / white      |
| The last result is unknown | `!`, for 4 seconds                         | yellow `#facc15` / `#1e293b` |
| Otherwise                  | none (the phase 2 count when it exists)    |                              |

1. **Model requests.** A first page or a continuation sent for generation, a
   sign-in entry page, or a page sent to the judge spins its tab's badge from
   the request's send until it returns, and at most two minutes. The toolbar
   icon shows only the lock state again; the spin's icon frames are removed. The
   owner chose braille "for now" (一旦); whether Windows Chrome draws it must be
   checked in installed Chrome.
2. **Failed.** A login that ends `blocked` with `credential-rejected`,
   `structural-mismatch`, `timeout`, `retry-limit`, `submission-limit`,
   `value-mismatch`, `fill-rejected`, `wrong-account` or `account-not-listed`; a
   refusal that stops the page's login before it starts (`no-route`,
   `field-unavailable`, `storage-unavailable` or `attempt-limit`, and since
   2026-12-25 `item-missing`, a saved account whose item the vault lacks, and
   `item-unreadable`, one this device cannot read); or a generation that came
   back `failed` or `unavailable`. The refusals other than `storage-unavailable`
   were added on 2026-10-13 after the owner tried Netflix at 20:42 UTC: the spin
   ended and the page was refused `no-route` (`password-empty:no-passkey`, the
   only item has neither a password nor a passkey), with no badge. The owner
   asked for a failure badge whenever a login fails, and at 20:47 UTC kept
   Pateat doing nothing on such a page until email-code sign-in is supported.
   The tooltip and the popup name the refusal and its detail.
3. **Unknown.** A submission whose result settled as `unknown-submit`, a second
   factor the page asks for (`challenge`), and a login that ended `blocked` with
   one of those (a watch that ran out) or with `challenge-abandoned`,
   `watch-abandoned` or `left-origin`.
4. **No result badge.** `cancelled`, `account-switched`, `interrupted` and
   `policy-changed` end a login without one, and a new login clears the last
   result. The vault's lock stays shown by the gray icon only (ADR 0021).
5. **Lifetime.** A result belongs to the tab. It is cleared when the tab starts
   another login, when the tab's top page loads with another origin than at its
   previous load (a page Pateat cannot read counts as another origin), or when
   the tab closes; the held-login tooltip and a waiting choice go with it. A
   login in a frame of another origin keeps its result while the top page stays.
   Chrome resets tab-specific badges when a tab commits a navigation, so the
   badge is written again after each commit and load. Results and spinning tabs
   are kept in `chrome.storage.session` (`pateat.login-badge.v1`), so a
   restarted worker redraws them and clears a spin that died with it; a result
   that changed since the start is not restored over.
6. **Tooltip.** The title names the state and, for a result, the outcome as the
   log names it, such as
   `Pateat: the login did not succeed (credential-rejected). Open Pateat for details.`
   The strings are English until the Japanese localisation.
7. **Waiting choice.** Its amber colour, decided for the site count badge,
   applies now.

### Popup

The popup gets a section for the current page, always shown for now; a setting
to hide it comes later. It says whether the site has a recipe, and if not
whether the AI was asked, is making one, or could not, and why; and whether this
page's login started, is running, signed in, or why it did not start or did not
succeed. Outcomes get a plain sentence; others show their log name. It ends with
a link to the diagnostics page, and shows no value, recipe content or URL query.

The section sits under the popup's header and asks the worker with
`login.status.get` every second while the popup is open. The worker answers from
three sources:

- the recipe cache: a recipe, list of accounts or sign-in entry that starts on
  the top page's path (`page`), only on other paths, or none;
- its record of the top page, while the tab still shows that path: watching,
  sent for generation or refused with a reason, why its sign-in input did not
  start a login, and why it was last not sent for generation;
- the tab's last login (including a logout after it, ADR 0021 D), last model
  request and last refusal of item 2, which the badge keeps from the log reports
  and drops with its result (item 5), also in `pateat.login-badge.v1`. A login
  that starts or changes state drops only the refusal (the badge keeps its `!`
  until that login ends); a repeated refusal is not kept.

Whether a model request is still in flight comes from the badge's spin: a page
sent with no answer recorded and no spin, as after a worker restart, says so
rather than showing the AI as still busy. The reason a page was not sent shows
on any page without a recipe of its own. For `structural-mismatch`, `timeout`
and `retry-limit` the section adds that the recipe is not made again
automatically. A login that only fills the form after a logout (ADR 0021 D) and
ends as designed, before anything is pressed, says that after a logout Pateat
only fills the form, rather than that the login stopped; the attempt report's
`fill-only` reason is kept as `fillOnly` in the stored page status and the
popup's status.

## Consequences

- The site count badge, when built in phase 2, sits below the spin and the
  results, and a brief result goes back to the count.
- The worker writes the badge on each frame of a spin and after each page load;
  writes for one tab are ordered and send only changed fields.
- No permission or library is added: `tabs.onUpdated` gives the URL only for
  pages Pateat can read, and a result is kept when the URL is unknown.

## Amendment: show unconfirmed completion as unsettled (2026-10-14)

The owner's decision at 07:24 UTC in
[issue #546](https://github.com/risu729/pateat/issues/546), recorded in
[ADR 0029](0029-local-sign-in-state.md#amendment-unconfirmed-completion-2026-10-14),
amends the badge table's success and unknown rows:

| State | Badge | Colours (background / text) |
| --- | --- | --- |
| The last login confirmed sign-in | `✓`, for 4 seconds | green `#15803d` / white |
| The last login ended `authenticated` with `unconfirmed: true` | `!`, for 4 seconds | yellow `#facc15` / `#1e293b` |

The latter is `unsettled`. The popup's "This page" section says "The sign-in
could not be confirmed." The report and stored page status carry `unconfirmed`;
the popup retains the explanation after the badge expires and across a worker
restart, under the existing origin and tab lifetime rules. The earlier table
above is retained as history; all other badge priorities and lifetimes are
unchanged.

## Amendment: a synced setting hides the popup's section (2026-10-23)

The owner's decision at 12:47 UTC (choice B for the earlier draft
[#608](https://github.com/risu729/pateat/pull/608)) adds the setting this ADR
left for later. The settings page's **Show "This page" in the popup** checkbox,
under the Theme select, is checked by default. Unchecking it stores
`popupPageSection: false` in the settings document, a profile part synced like
the site exclusions ([ADR 0024](0024-settings-profiles.md)), so every paired
device follows it. While it is hidden the popup shows neither the page's status
nor its **Open the detailed log** link and does not ask the worker for the
page's status; the badge is unchanged. The personal details a page asks for
([ADR 0061](0061-personal-details-during-a-login.md)) are something to do on the
page rather than its status, so they still show under the "This page" heading.
The account switch ([ADR 0063](0063-switch-accounts-from-the-popup.md)) belongs
to the section and is hidden with it. The pause row
([ADR 0062](0062-log-in-again-after-a-logout.md)) stays: it needs only the tab's
site and its pause, which the popup asks for alone (`login.pause.get`), so all
three lengths and Resume are offered. A document without the field shows the
section. The official extension keeps its popup display options on each device
([Bitwarden differences](../bitwarden-differences.md#popup-display)).
