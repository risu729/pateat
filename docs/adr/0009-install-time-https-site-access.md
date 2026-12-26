# ADR 0009: Install-time HTTPS site access for login pages

Status: accepted by the owner on 2026-10-10 and implemented in the production
document admission PR. No real-site or installed-profile acceptance has been run
yet. Amended by [ADR 0013](0013-service-held-recipes-and-settings.md): recipes
come from the synced service cache, and admission no longer requires a saved
site default. The same HTTPS access also carries the passkey bridge of
[ADR 0007](0007-existing-passkey-assertions.md): a MAIN-world and an
isolated-world document-start script on every top-level HTTPS document, in
addition to the login script below. Amended by
[ADR 0016](0016-recipe-generation-trigger.md): a document without a cached
recipe may check for a vault URI match and be observed for automatic recipe
generation. Amended by [ADR 0017](0017-login-forms-in-frames.md): the login
script runs in every HTTPS frame, and a frame is admitted only when the tab's
page is admitted too. Amended on 2026-10-13 by ADR 0021's
[site count badge](0021-account-choice-outside-settings.md#site-count-badge)
(implemented on 2026-10-23): a tab's origin is matched against the open vault
locally for the count even without a recipe. Amended on 2026-10-17 by the agent
(implementing the owner's 2026-10-11 decision that script links are clicked as
buttons): the same access also carries `login-main.js`, a MAIN-world
document-start script in every HTTPS page and frame that clicks a `javascript:`
link the login script names, so Chrome runs its URL under the page's own policy
([architecture](../architecture.md)). It needs no permission of its own and
receives no values. Amended on 2026-10-18 by
[ADR 0050](0050-http-pages-for-http-items.md): `http://*/*` is declared too, the
login scripts run on plain HTTP pages, and an `http:` page matches only items
saved with an `http://` URI. Amended on 2026-10-19 by ADR 0050: the passkey
bridge also runs on top-level `http://localhost` documents, as Bitwarden's does.

Amended on 2026-10-23 by [ADR 0062](0062-log-in-again-after-a-logout.md) (owner,
implemented): an exclusion rule no longer stops admission; an excluded document
is admitted and paused, so Pateat starts nothing there by itself while a popup
pick still logs in. Only a hostname Pateat does not run on is refused
(`unsupported-host`).

Amended on 2026-12-26 (owner, 09:00 UTC, for
[#2210](https://github.com/risu729/pateat/issues/2210); implemented): the
optional `contentSettings` permission lets a site open windows during Pateat's
login; see
[the amendment below](#amendment-2026-12-26-windows-a-site-opens-at-login).

Date: 2026-10-10

## Decision

Declare `https://*/*` as a required host permission and register one static,
isolated-world content script on every top-level HTTPS document. Do not add the
`scripting` or `activeTab` permission. Plain HTTP pages are never admitted
outside the synthetic loopback probe build.

The content script only announces its document. The background admits a document
only when the site is not excluded and Chrome still reports host access for its
origin. A saved site default is not required: since ADR 0013 an account can also
be chosen by a single provider URI match. An admitted document still needs a
cached recipe for its exact origin (scheme, host and port), looked up before the
policy catalog is opened; without one it gets no attempt, observation, policy
catalog or vault access. Every policy check of the declarative executor applies
unchanged. The cache is the synced service copy
([ADR 0013](0013-service-held-recipes-and-settings.md)); without a paired
service or a cached recipe, admitted documents stop with `recipe-not-found`
without opening the catalog or vault.

Probe-only behavior stays confined to the probe build: the loopback origin
grant, the probe recipe and binding, probe control messages and attempt status
echoed to the page.

## Alternatives and consequences

Per-site optional host permissions with programmatic injection through
`scripting` would request access only for sites the user configures, at the cost
of a permission prompt per site and an extra API permission. The owner chose
install-time access to all HTTPS sites instead, so configuring a site needs no
further browser prompt.

Chrome shows a broad "read and change your data on all websites" warning at
install, and the content script runs on every HTTPS page. Admission therefore
depends on local settings, not on the browser grant. Users can still withhold
site access in Chrome's extension settings; the background respects that per
origin.

The grant also covers provider HTTPS hosts, so connection setup prompts for host
access only when the user has withheld site access. Chrome lets the extension
re-request a withheld required host, so no `optional_host_permissions` entry is
declared; Chrome would omit it as redundant with a warning. The provider
transport still enforces the configured origin, method and service path; the
broader browser grant does not widen which endpoints a connection may call.

## Amendment 2026-12-26: windows a site opens at login

**Problem** ([#2210](https://github.com/risu729/pateat/issues/2210)). Some sites
open their signed-in screen in a new window. Pateat's own press carries no user
activation, so Chrome's pop-up blocker stops a window that a script of the page
opens after it, as once the site has checked a passkey. A login can end in such
a window
([ADR 0022](0022-login-attempts-per-tab-and-origin.md#amendment-2026-12-26-a-login-that-ends-in-a-tab-it-opened)),
but only when it opens.

**Decision** (owner, 2026-12-26 09:00 UTC, on a decision card about windows that
Chrome stops on such sites): "Give Pateat a permission". The option read:
"Pateat allows new windows only during its login. It is a broad permission that
can also change cookies and more, and needs one approval."

**Not taken** (the owner's other options):

- Allowing pop-ups by hand in Chrome, once per site. It still works and stays
  the popup's first advice
  ([ADR 0029](0029-local-sign-in-state.md#amendment-a-window-chrome-may-have-blocked-2026-12-26)).
- The content script opening the named window first, for the site to reuse. It
  gets past the pop-up blocker, and even past a site the person blocked, but
  rests on behavior Chrome does not document.

The rest of this section is an agent's choice, not confirmed by the owner.

**The permission.** `contentSettings` is an optional permission, so an update
does not disable the extension and nothing changes until the person agrees. The
settings page asks in the click of **Allow windows during login** and says that
Chrome's own question names more than Pateat uses. While it is not given, the
popup's hint of a blocked window links there.
[Managed releases](0093-recludat-managed-vault.md#amendment-managed-releases-2026-12-20)
do not have it: Lustret checks a release's permissions independently, the
packaging tool refuses any optional permission, and the build has no settings
page to ask from.

**What is allowed, and when**
(`apps/extension/src/login/runtime/login-windows.ts`). Just before a press on
the tab's own page that submits a login or asks for a passkey, also a fill that
submits by itself, the worker sets `contentSettings.popups` to `allow` for that
page's origin and waits for Chrome's answer. This holds for every such press,
not only on sites known to need it: Chrome tells an extension nothing of a
window it blocked, so the first login on each site would fail before anything
could be learned. The rule stays until the first of these:

- the login ended: signed in, also through a tab it opened, or blocked,
  cancelled or dropped;
- the page that was pressed is gone from the tab, or the tab closed;
- Pateat makes its next fill or press, or the press was not made after all, as
  one left to the person under a CAPTCHA, whose own press Chrome lets open a
  window;
- the person took the permission back;
- 30 seconds (`SITE_MOVE_MS`) have passed since the press or since Pateat's
  passkey answer to that page, whichever came last.

The last one is a bound, not a pause
([ADR 0082](0082-waits-on-signals.md)): nothing waits for it. While Pateat still
works on the page's passkey request, as while the person chooses a passkey, it
does not run out. A rule ends at the latest 2 minutes and 30 seconds after the
press (`SITE_WAIT_MS`), however often the page asks: the 2 minutes a login holds
the pressed button, and the 30 seconds after an answer at the end of them.

Two things do not end it, though a first version of this change let them:

- A login that settles without a result, is watched or may be tried again. That
  happens about 3 seconds after the press, before a slow site has checked the
  sign-in and opens its window.
- A window that opens. The site may open another right after it, under a second
  name or because the first gave it no handle (`noopener` or a cross-origin
  opener policy). Chrome also names no opener for a popup window, so an
  unrelated one ended the rule too.

**When Chrome stops the worker.** A timer ends the rule in a running worker. A
`chrome.alarms` alarm (`pateat.login-windows`), set before the rule, wakes a
stopped one, which clears every rule as it starts. Chrome's shortest alarm delay
is 30 seconds, the same as the bound, so the alarm for a press or an answer is
on time. One set anew for less time than that, as for a second login's rule once
the first one's ended, may come up to 30 seconds late, which matters only if the
worker stopped meanwhile. Without the alarm no rule is set. An error of the API
is logged and the login goes on, as without the permission.

**Logins at the same time.** `clear` drops all of an extension's rules at once,
so the worker keeps which press needs which origin, clears only when an origin
is no longer needed, and then sets the others again. Changes run one after
another. A worker that starts clears everything and does not allow a login again
that was waiting.

**Taking the permission back.** Chrome keeps an extension's rules when the
permission goes, and nothing can clear them then. So the settings page asks the
worker, which clears the rules first and keeps the permission when that fails.

**The person's own setting.** Chrome keeps an extension's rules in a layer over
the person's, so clearing them restores it. Where the site is allowed already,
no rule is set. Chrome answers `block` alike for a site the person blocked and
for its own default, so such a block cannot be told apart and is overridden
during the press, which the settings page says. It is respected where the person
allows pop-ups for all sites but this one.

**Private windows** use a rule of their own (`incognito_session_only`), which
allows nothing in ordinary windows. An ordinary window's rule counts in private
ones too, while its own press needs it.

**The log.** `login.windows` says what was allowed and taken back. It stays on
the device (`LOCAL_ONLY_EVENTS`), so the service needs no change.

**Known limits.**

- While the rule stays, any script of that site can open windows, also in its
  other tabs, not only the one that shows the signed-in screen.
- A site that opens its window later than the bound is still blocked. So may be
  one whose passkey request the person handed to the browser: Pateat does not
  see how long Chrome's own dialog takes, so the 30 seconds count from the
  press.
- When Chrome refuses to clear the rules, the log says so, and the next rule or
  the next start of the worker clears them.
- A login that ends in a tab it opened is not seen when the site opened another
  tab in front of its own first, as Chrome then names that tab the opener. Its
  rule ends by the bound.
- When one of several logins ends, the others' sites are not allowed for the
  moment between the clear and the next `set`.
- A browser that closes during a login may leave a rule until the worker next
  starts.
- A person who removes the permission outside Pateat's settings page during a
  login leaves that rule until Chrome drops it.
- Not covered: presses in frames, the press of an identity provider's button,
  a code typed on another origin of the site, and a passkey request the page
  made by itself, which Pateat answers without a press.
- Tested in Chromium on synthetic pages only, where a form that the press itself
  posts to a named window opened also without the permission, and a window
  opened by a script after a request did not. Not tried on a real site yet.
