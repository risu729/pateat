# Permissions

Pateat asks Chrome for as little as its job allows. This page lists each
permission in its manifest and what Pateat does with it.

| Permission | What Pateat uses it for |
| --- | --- |
| Access to all sites (`https://*/*` and `http://*/*`) | Finding and completing login pages, answering passkey requests, and reaching your Bitwarden server, Pateat service and, with your own key, Anthropic's API |
| `storage` | Keeping its settings, recipe copy, vault connection records, service pairing and Anthropic API key in Chrome |
| `offscreen` | Running the Bitwarden SDK in a hidden extension page, where it decrypts the vault and signs passkey requests |
| `alarms` | Checking every 5 minutes, even while its service worker sleeps, whether the vault is due to sync again; ending a vault timeout; ending a login's wait for the site's answer to a step; no longer allowing a site's [windows](#windows-opened-at-login); and taking the card shortcut's mark off the toolbar icon |
| `idle` | Locking the vaults, or logging out, when the computer goes idle or is locked, if you chose that [vault timeout](./setup.md#vault-timeout); Chrome shows no warning for it |
| `contentSettings`, optional | Letting a site open windows while Pateat logs in to it, if you turn that on; see [below](#windows-opened-at-login) |

Pateat asks for all of these when you install it, except the optional one. It
does not request `tabs`, `scripting`, `activeTab`, `cookies`, `webRequest`,
`history`, `nativeMessaging` or any other permission.

## Access to all sites

Pateat declares access to every HTTPS and plain HTTP site when it is installed,
rather than asking for each site later
([ADR 0009](https://github.com/risu729/pateat/blob/main/docs/adr/0009-install-time-https-site-access.md),
[ADR 0050](https://github.com/risu729/pateat/blob/main/docs/adr/0050-http-pages-for-http-items.md)).
Adding a site therefore needs no further Chrome prompt. In exchange, Chrome
warns that Pateat can read and change your data on all websites, and Pateat's
scripts load on every HTTP and HTTPS page:

- A login script runs in every page and frame. It only announces the page to
  Pateat's service worker until the page is admitted for a login. A second,
  smaller script runs beside it in the page's own context; it reads nothing from
  the page and only follows a `javascript:` link when the login script asks it
  to, so that the link runs under the page's own security policy.
- Two passkey scripts run at the start of every top-level HTTPS page and every
  page on `http://localhost`, where browsers also allow passkeys. One wraps the
  page's passkey requests (`navigator.credentials.get` and `create`); the other
  relays a request to Pateat's service worker. A request that Pateat does not
  answer goes on to Chrome unchanged, so Chrome, your phone or another passkey
  provider can still answer it. Three requests are exceptions: one where
  Pateat's account chooser timed out without a choice fails as Chrome's own
  timed-out prompt does; a passkey suggestion that a page asks for after Pateat
  signed it in waits until the page cancels it; and a request to create a
  passkey that lists one of your vault's passkeys, right after Pateat signed the
  tab in, is declined.

Loading on a page does not mean acting on it. Pateat logs in by itself only on a
site that you have not paused, that matches an item in your vault or that you
chose an item for, that has a recipe for the page and that still has site access
in Chrome. The vault must also be unlocked. It fills only the fields its recipe
names for that exact origin, in that tab, frame and page. A page without a
recipe can be described to your Pateat service so that one is written; what that
description holds is in the
[privacy policy](./privacy.md).

To show on its toolbar icon how many of your vault's items match the current
tab, Pateat compares the tab's address with your vault on your device. That
needs no recipe, sends nothing, and also happens on sites you paused.

The same access lets Pateat reach your Bitwarden server, your Pateat service
and, when you saved an [AI key](./setup.md#ai-key), Anthropic's API
(`https://api.anthropic.com/v1/messages`). Pateat calls only the fixed endpoints
it needs there: on Bitwarden, those of the server you chose.

Verification autofill uses the account of a confirmed Pateat login in the same
tab and browser session, under the profile's verification-page setting. The
popup's **Fill** uses the account you choose, once, for the page you are on. A
code sent to you by email or SMS that a page asks for after the login is typed
in for that same account, and so is the code of your authenticator app, also on
a page that may move money. On a page that resets a password, that app's code is
typed in for the account the tab is signed in with or the only one that matches;
of several, for the one you picked or the page shows, the one the tab last
tried, or the site's default. Verification autofill fills empty, untouched
fields and presses nothing, except on a page after that login that only confirms
who you are, by a password, a secret answer, your birth date or the pictures
that an email names, which it also submits, once per login, and one that does so
by your passkey, whose one button it presses. Where you are signed in without a
login of Pateat's, it uses the account the page shows or the only one that
matches, and also submits a page that only confirms who you are by a password or
a secret answer. To know that a link led to such a page, it notes in the
browser's memory what kind of thing you press on pages that one of your items
matches, never a text or an address; **Fill** may also replace a value Pateat
itself put in earlier, unless you edited it since. A value a page script changes
without telling the browser of an edit may be replaced too. It does not
authorize a transfer, order, account change or other action; you review such a
form and press its button yourself. A page that sends itself once a code or
another value is complete takes no press from you. It requests no additional
Chrome permission.

[SSO sign-in](./setup.md#sso-sign-in) uses the same site access. It stays in one
tab, with one selected provider account and an origin from that account's own
saved websites. This mapping does not authorize new permissions, data sharing,
account creation or another provider hop. Pateat confirms success at the
original site and does not use the provider's sign-in as permission to fill the
original site's confirmation pages. SSO requires no additional Chrome
permission.

## Windows opened at login

Some sites open their signed-in screen in a new window. Chrome may block that
window, because Pateat pressed the login button and not you. Under **Windows
opened at login** on the settings page, **Allow windows during login** makes
Chrome ask you for one more permission, `contentSettings`.

With it, Pateat allows pop-ups for the page's site just before it presses a
login or passkey button there. It takes that back when the login succeeds or
stops, when the tab leaves the page, and at the latest about 30 seconds after
the press or the passkey. While you choose a passkey, it goes on for up to two
and a half minutes. Your own Chrome setting for the site then counts again.
Until then the site can open any window, not only its signed-in screen. This
includes a site whose pop-ups you blocked: Chrome does not tell Pateat such a
block from its own default.

Chrome's question is broader than that. The same permission covers settings such
as cookies, JavaScript, location, microphone and camera for every site. Pateat
changes only pop-ups. **Stop allowing windows** gives the permission back. It
applies to this Chrome only and does not sync.

Without it everything else works as before. You can also allow pop-ups for a
site in Chrome yourself: log in once and choose the blocked pop-up icon in the
address bar.

## Plain HTTP pages

On a plain HTTP page, Pateat logs in only with an item whose website is saved in
your vault with an explicit `http://` address, such as `http://192.168.1.1`. An
item saved as `https://example.com` or as a bare `example.com` is never used
there, even on the same site. That is stricter than Bitwarden, which also fills
such an item after a warning: an automatic login has no one to answer the
warning. A login on an HTTP page fills and submits as on HTTPS, but answers no
passkey requests, except on `http://localhost`.

On plain HTTP, what Pateat fills, including the password, travels unencrypted:
anyone on the network between you and the site can read it, or change the page
so that Pateat fills a form they inserted. Save an item with `http://` only for
a site that you trust on that network, such as your router.

## Limiting site access

Chrome lets you withhold site access from any extension: on Pateat's card in
`chrome://extensions`, choose **Details**, then **Site access**. Pateat respects
that choice for each site. Where it has no access, it neither logs in nor
answers passkey requests, and its settings page asks for access to your
Bitwarden server or Pateat service when it needs to reach them.

To stop Pateat logging in on one site by itself while keeping its access
elsewhere, use **Pause automatic login** in the toolbar popup instead.
**10 minutes** and **1 hour** pause the site on this device only;
**Until turned back on** adds a rule that every device using the same settings
profile follows. While a site is paused, Pateat still logs in with an account
you pick in the popup.

## Storage

Pateat keeps its data in the extension's own storage in Chrome (`chrome.storage`
and IndexedDB). Websites cannot read it. Removing the extension from Chrome
deletes all of it. An unlocked vault's key, unless the vault timeout is
**Never**, is kept only in memory (`chrome.storage.session`), which Chrome
clears when it restarts or the extension is reloaded or updated.
