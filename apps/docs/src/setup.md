# Setup

Setting up Pateat takes two steps on its settings page: connect your Bitwarden
vault, then pair the extension with a Pateat service. Open the settings page
with the toolbar popup's **Open settings** button (the sliders icon), or through
**Details** then **Extension options** on Pateat's card in
`chrome://extensions`.

Pateat's pages follow Chrome's language, English or Japanese, and the settings
page has a **Language** setting to choose one. This page quotes the English
labels.

## Connect Bitwarden

1. Under **Add a connection**, choose the **Server**: **Bitwarden Cloud US**,
   **Bitwarden Cloud EU** or **Self-hosted**, which covers your own Bitwarden
   server and the latest Vaultwarden. For a self-hosted server, enter its
   **Server address**, such as `https://vault.example.com`. It must use HTTPS,
   except on `localhost` or `127.0.0.1`.
2. Give the connection a **Name**, such as `Personal`, and enter your Bitwarden
   **Email** and **Master password**.
3. Leave **Use this vault** on, then press **Connect Bitwarden**.
4. If Bitwarden asks for verification, a **Manual verification** form appears.
   Choose the **Verification method**: **Authenticator code** for the code from
   your authenticator app, or **Email code**, which asks the server to email you
   a code (**Resend code** asks for another). For a new device, Bitwarden emails
   a new-device verification code by itself. Enter the code within 5 minutes,
   without closing the settings page, then press **Verify code**. Other two-step
   login methods are not supported yet.

Pateat signs in to the Bitwarden server directly from your browser, syncs the
vault and decrypts it on your device with the official Bitwarden SDK. The master
password and verification codes are not saved. What stays on this device is:

- an encrypted copy of the vault;
- an unlock key, which decrypts that copy while the vault is unlocked;
- a sync sign-in, so that Pateat can sync the vault again later.

Each connection is a row with its main action: **Sync**, **Unlock** when the
vault is locked, or **Sign in again** when it needs a sign-in first. **Unlock**
asks for the master password and checks it on this device, without the server.
The row's menu also holds **Lock**, which forgets the unlock key and keeps the
sync sign-in; **Log out**, which forgets both; **Forget sync sign-in**; and
**Delete connection**, which, after you confirm with **Delete connection**
again, removes the connection, its vault copy, unlock key and sync sign-in from
this device. None of these signs out your other Bitwarden sessions. You can add
more than one connection, such as a personal and a work vault.

### Choose what Pateat may use

Each connection row also controls which items Pateat may use:

- **Use this vault** turns the whole connection on or off for Pateat.
- **Items for Pateat** is either **All except exclusions** or
  **Selected groups and items only**.
- **Excluded items and fields** lists the items, and the fields of items, that
  Pateat must never fill. Exclusions win over selected groups and items.

When an item with excluded custom fields changes so that Pateat can no longer
tell which field an exclusion meant, Pateat holds the item back until you review
its fields on this page. The toolbar popup lists items waiting for review;
**Review fields in settings** opens this page without approving or changing any
exclusion.

If a login stops because a saved custom-field name is missing or ambiguous, open
the popup's **Review vault fields** section. Choose the current field for each
input and press **Use these fields and retry**. The list shows only names of
allowed custom fields. Pateat retries that page and saves the repaired choice
only after sign-in is confirmed. For an item that asks for the master password,
enter it in the window Pateat opens; the login then retries with your choice. If
the page, vault, settings or profile changes, reload the page and review again.
Missing built-in fields and changed recipe inputs are not repaired here.

These limits apply to Pateat only and do not change anything in Bitwarden.

## Pair with a Pateat service

1. Under **Sync service**, enter the **Service address**, such as
   `https://pateat.example.com`, and a **Device name**, which the service shows
   in its device list.
2. Press **Pair this device**.
3. If you are not signed in to the service yet, Pateat opens its sign-in page in
   a new tab. Sign in there, then return to the settings page; Pateat tries
   again by itself. **Try again** and **Open sign-in page** repeat either step.
4. If the service already holds settings, choose a **Settings profile**: an
   existing one, or **New profile with this device's site settings** with a
   **New profile name**. A profile holds the sites paused until turned back on,
   the allowed sites, the sites that ask for the master password, the default
   accounts, the default cards, page behavior and whether Pateat logs in
   automatically in private windows. Devices sharing a profile share these
   choices. Choosing an existing profile replaces this device's own lists with
   the profile's. Pateat asks first (**Pair and replace**) when this device has
   paused sites, allowed sites, sites that ask for the master password, default
   accounts or default cards, has **Log in automatically only on allowed sites**
   on, or has changed page behavior defaults or site rules.

When pairing succeeds, the page says **This device is paired.** Pateat then
syncs its profile's settings and the recipes from the service and keeps a copy
on this device.

The service gives this device its own credential, which the extension keeps in
its own storage and sends only to the service. It expires after 90 days without
use. You can press **Disconnect this device** on the settings page, or revoke it
on the service's **Devices** page, for example when a computer is lost. Revoking
a lost computer stops it from reaching the service, but cannot erase the vault
copy, unlock key and recipes already on it.

### The Pateat service

The service is a small Cloudflare Worker. Its pairing and management pages are
behind Cloudflare Access; the extension reaches it with its device credential.
It stores your settings profiles, which vault field fills which part of each
site's login, and recipes, and writes a recipe with Claude for a login page that
has none. It also keeps, for one year, the page descriptions it receives, a
record of each login that followed a recipe and the problems the extension
reports; the [privacy policy](./privacy.md#your-pateat-service) lists them. It
never receives vault values or keys. Its pages are **Dashboard**, **Sites**,
**Profiles**, **Devices**, **Claude** (its Claude credentials and which models
to use), **Problems** (the warnings, errors and reasons for doing nothing that
devices reported) and **Request log**. On **Request log**, **Login history**
lists the login records already held by your service. Filter by **Site** (such
as `https://example.com`; a path is ignored) and **Result**, then choose
**Apply filters**; the count above the list names the filters it follows.
**Older** shows earlier records and **Newest** returns to the latest ones. Open
a record's **Details** for its recipe, result code and recorded times. Network
time is part of the service time. **Delete all** deletes the stored request
logs, login records and problem reports.

Today each service is run by its owner for themselves: the service at
`pateat.takuk.me` belongs to Pateat's developer and is not open to other people.
A service accepts pairing only from the extension IDs its operator lists, so
running your own means listing Pateat's ID, or the ID of your own build if you
sign it with your own key. The
[development guide](https://github.com/risu729/pateat/blob/main/docs/development.md#extension-id)
describes both. Writing recipes on a device that is not paired is planned.

## More settings

### Vault timeout

The **Vault timeout** section decides how long the vaults stay unlocked, counted
from the last login filled, passkey signed, unlock or sign-in: 1, 5, 15 or 30
minutes, 1 or 4 hours, **On system idle**, **On system lock**,
**On browser restart**, **Never** (the default) or **Custom** minutes.
**Timeout action** is **Lock** or **Log out**. The setting is synced with your
other settings, so it applies on all your devices; each device counts the time
by itself.

With **Never**, the unlock key is kept in the extension's storage in Chrome, so
the vaults unlock by themselves after Chrome restarts. The key is not protected
by your operating system's key store: anyone who can use your Chrome profile, or
read its files, can use the vaults. With any other timeout the key stays in
memory only, so restarting Chrome, or reloading or updating the extension, also
locks the vaults.

### Sites that ask for the master password

Bitwarden's master password re-prompt is honoured on the sites you list. Turn
**Ask for the master password** on in the toolbar popup on a site, or add the
site with **Ask for the master password** in the settings page's **Sites**
section, where **Include subdomains** covers its subdomains and **Stop asking**
removes it. On those sites, a login item marked for re-prompt, and its passkeys,
are used only after you enter the master password in Pateat's window. Elsewhere
such an item is used like any other. Re-prompt is checked on the login item
only: a personal detail from a linked card or identity item is filled without
asking, even when that item is marked. A marked card item filled from the
popup's **Card details** asks for the master password every time, on any site.
The list starts empty.

### Allowed sites

To let Pateat log in by itself on a few sites only, turn
**Log in automatically only on allowed sites** on in the settings page's
**Allowed sites** section and add each site with **Allow site**, where
**Allow subdomains too** covers its subdomains. Every other site is then paused,
as if you had paused it until turned back on: Pateat does not log in, fill or
send its pages by itself there, but an account you pick in the toolbar popup
still logs in. A paused site stays paused while it is allowed. With the switch
on and no site allowed, automatic login is paused everywhere. Turning the switch
off keeps the list. On a site that is not allowed, the toolbar popup offers
**Allow** followed by the site's name, which adds the site with its subdomains.
The list starts empty and off, and belongs to the settings profile, like the
paused sites.

### Page behavior

In **Page behavior**, choose **Auto** or **Fill only** for **Sign-in pages**
under **Profile defaults**. The profile default applies unless a site rule
overrides it. Under **Site rules**, enter a **Site**, optionally select
**Apply to subdomains too**, and press **Add site rule**. The most specific
matching rule wins separately for each kind of page. These settings sync with
the profile and are included in export and import. The toolbar popup changes
only its current host. A rule that also covers subdomains is edited on the
settings page, where its scope is visible.

**Fill only** fills the fields and leaves the presses to you. It fills ordinary
login fields using the default account or the only matching account. Press
**Next** or **Sign in** yourself; Pateat then fills the next known page or asks
for a continuation recipe. It does not overwrite a field you edited, press a
button or enter an authentication code. When a page takes a value only from its
on-screen keys, Pateat presses those keys, at most once in 10 minutes for the
same fields. Fields marked by the recipe as advancing or
submitting as you type also stay empty. If several accounts match, choose in the
popup; that explicit choice starts a normal login, including presses. An item
with only a passkey has no password fields to fill. Pateat leaves passkey
requests made automatically to the browser; requests you start deliberately
still follow the usual passkey checks.

Pauses, allowed sites, private-window settings and vault limits still apply.

Under **Verification while signed in**, **Fill only** uses, in a tab Pateat
logged you in to, the account whose Pateat login finished successfully in this
same tab and browser session, never another account. A login under the sign-in
pages' **Fill only**, where you pressed the buttons yourself, never enables it.
**Off** leaves the page alone. Pateat fills only empty, untouched fields, from
the page's own on-screen keys where it takes no typing. Review the form and
press its button yourself, except on the kinds of page below that only confirm
who you are.

Pateat also types the code of your authenticator app there when the login item
holds its key, and fields that send the page on as they are typed. Some pages
send themselves as soon as a code is complete. Such a page can then approve what
it asks for, also a transfer or an order, without another press from you. Choose
**Off** for a site where you do not want that. Such a value goes in once for a
page of a login; a code goes in again after you have clicked or typed on another
page in the tab, as for your next transfer. The code may run out before you
press the button, or turn out to be wrong. Type the new one then, or press
**Fill** in the popup.

When you reset a password and the site asks for the code of your authenticator
app on the way, Pateat types that code too, also without a login in the tab. It
uses the account the tab is signed in with, or else the only item that matches.
Of several, it uses the one you picked or the one whose username the page shows,
then the one the tab last tried to sign in with, then the site's default.
Otherwise choose one in the popup. It presses nothing and types no other value
there.

A page that only confirms who you are is also submitted: one with a single
field, for your password, a second password or a secret answer, whose heading or
title says that it confirms you, and whose button says no more than "Confirm",
"Continue" or the like. Pateat presses that button once per login, and only when
you came to the page by links or by its address, with no form sent and no other
button pressed on the way. It does so
[without a login of its own](#verification-without-a-login) too. It leaves the
button to you when the page names a transfer, an order, a deletion, a
cancellation, a change, a registration or a setting, shows an amount, an error
or a CAPTCHA, or when anything is unclear. A wrong value is sent once. If the
page then shows again, the site refused the value, and Pateat does not send it
again. Pateat may miss a purpose that a page names in other words or only in a
picture; set **Verification while signed in** to **Off** for a site where
nothing should be submitted.

Another kind asks for your birth date: when a site asks for nothing but your
birth date after that login, to confirm it, Pateat under **Fill only** fills it
in and also presses the page's button. It takes the birth date you linked to the
login item, or else a field of that item named as a birth date, or else the one
in your identities and secure notes when they all hold the same date. Some sites
hold another birth date; save that one in a field of the site's login item.
Pateat does this once per login. If the page shows again, shows an error or
signs you out, the site refused the date, and the page is left to you. It is
also left to you when it already shows an error, asks for anything else, or does
not clearly say that it only confirms your birth date.

An item that asks for the master password asks again for each verification page,
and fills that page once you enter it. If a master password window for another
account is already open, Pateat asks for this account after it closes. If you
close the window, Pateat leaves that page to you.

When a site asks for your passkey again after that login, Pateat under
**Fill only** answers with the same account's passkey, but only right after a
click or key press anywhere on the page, by you or by an agent. It leaves the
request to the browser on a page that shows an amount of money or names a
transfer, payment, order, withdrawal or sale, on the page right after a transfer
or order page, and when it does not know which page came before. A page that
only forwards you, with no click or key press on it, does not count as a page in
between. **Off** always leaves it to the browser. In a tab where you logged in
yourself, Pateat cannot tell such a request from a sign-in and treats it as one,
also on a transfer page.

Some sites show a page of its own for that, which waits for a press of one
button, such as "Verify". Under **Fill only** Pateat presses it once when the
page says that it only confirms who you are with your passkey, asks for nothing
else, and you came to it by a link or by its address. It then answers with the
passkey by itself, so you need not press anything. Here it does not matter that
the page before names a transfer or an order, as an account page may, when you
followed a link there.

When a verification page asks for a code sent to you by email or SMS and Pateat
is paired with a service that receives your messages, Pateat types the code in
once it arrives and presses nothing: check the page and send the code yourself.
The popup shows that Pateat waits for the code, and **Stop waiting** leaves it
to you. This is the same on a page that moves money, such as a transfer, a
payment or an order, so always read what a code approves before you send it. A
page that sends itself once the code is complete needs no press from you. Pateat
can miss the code on your
first visit, when the site sends it before its page says so; type it yourself
then. Codes in embedded forms, as a card payment's, stay with you.

Some sites have you choose pictures or checkboxes that an email names, in place
of typing a code. During a login and after it, Pateat chooses them once the
email arrives. It then also presses the page's button, once, when every choice
shows as chosen and the button only sends them. It does so only when the page
follows the login's own form, or you came to it by links or by its address, and
when the page names no other purpose. It leaves the button to you when the page
shows an amount or names a transfer, a payment or an order, shows an error, or
when you click or type on the page meanwhile. It also does when the page asks
again after a press, for that account until you close the browser: check the
pictures then, as some sites lock an account after a few wrong tries.
**Fill only** for **Sign-in pages** leaves this button to you too.

On a verification page Pateat did not log you in to, such as after you signed in
yourself, the popup shows **Fill** instead of **Log in now** while
**Verification while signed in** is **Fill only**. Choose one of the page's
matching accounts and press **Fill**: Pateat fills that account's password into
the page once, or its secret answer when the page asks for one, and presses
nothing. It works on a paused site and in a private window too, and asks for the
master password when the item requires it. An embedded form is filled only with
an account that also matches the page around it. A value you typed stays; a
value Pateat filled earlier may be replaced with the account you choose now,
also when a page script changed it without an edit. Pateat does not ask the AI
to look at a page that already has a recipe again. A page that asks for a secret
answer and has no recipe yet is described once to make one, under the normal
limits and costs, and is filled only if it comes back as a verification page;
otherwise Pateat leaves that page to you. If no answer came back, as when a
limit was reached, the popup says why, and pressing **Fill** again sends the
page again. **Fill** remembers no account and changes no setting; press it again
to fill again.

#### Verification without a login

In a tab without Pateat's login, as on a site that keeps you signed in, Pateat
also fills such a page by itself, once, when the page's header or navigation
shows the username of exactly one of its matching accounts, or when only one
account in your vaults matches the page at all. That count includes items Pateat
may not use, such as an excluded item, one outside your selected folders or
collections, or one whose custom fields you have not reviewed yet. A vault you
turned off for Pateat is not searched, and its accounts are not counted either.
It does not fill when a vault is unavailable or an item could not be checked,
when the item asks for the master password on the site, on a paused site, in an
embedded form, while a login, **Fill**, **Log in now** or account switch runs in
the tab, or while the tab still holds a Pateat login of the site, also one
restored after a browser restart; your own **Fill** or **Log in now** takes over
from it. When only one account matches and the page shows an email address or
masked number of another account, Pateat leaves the page to you. Pateat cannot
tell a page signed in to an account you have not saved, or one that shows only a
plain user name, such as `u/name`, so check the account before you press the
page's button.

Pateat also presses the button of such a page when it only confirms who you are
by a password or a secret answer, by the same rules as after its own login. You
must have come to it by a link on another page of the site in the same tab. It
presses the button again on a later visit, but not within ten minutes, and not
until you close the browser when the site refused the value. When you signed in
to the site yourself since you opened the browser, it presses the button only on
a page that shows the account's username. Pages that ask for your birth date,
your passkey or the pictures an email names need Pateat's own login in the tab.

A new verification page may be described to make a recipe, even when filling is
off. A restarted extension worker does not replay an uncertain fill; a reloaded
page is a new page. After a browser restart, Pateat needs a newly confirmed
login in the tab before it fills a verification page with that login's account.
Outside a login, Pateat fills only card forms, and only when you press **Fill**
in the popup's **Card details** or the card shortcut below, apart from the
[card checks after a login](#card-checks-after-a-login); with
**Other personal-detail forms** set to **Off** for a site, it fills no card
there. Personal details asked during a login follow the **Sign-in pages**
setting.

### Private windows

Pateat does not log in by itself in private (incognito) windows unless you turn
on **Log in automatically in private windows** on the settings page. While it is
off, a login page in a private window lists its matching accounts in the toolbar
popup, and an account you pick there still logs in. The choice is part of the
settings profile.

### Windows opened at login

When a site opens its signed-in screen in a new window, Chrome may block it,
because Pateat pressed the login button and not you.
**Allow windows during login** on the settings page lets Pateat allow that
site's windows during its own login only, and for a short time: see
[Permissions](./permissions.md#windows-opened-at-login). Chrome asks you first,
and its question names more than Pateat uses.

### Sign-in links

When a site sends you a sign-in link by email and your Pateat service receives
your mail, Pateat opens a link from the site's own domain by itself. It does the
same for the domain that all of the sign-in page's terms and privacy links lead
to: `platform.claude.com` links to `anthropic.com` and sends its mail from
there. A mail provider's domain, such as `gmail.com`, never counts.

For a link from any other domain, the toolbar icon shows **✉?** and the popup
asks first: it names the domain the mail came from. Check that domain before you
press **Open the sign-in link**; a link somebody else had sent to you could sign
you in to their account.

**Always open from this sender** opens the link and, from then on, links for
that site from that exact domain without asking, on all your devices.
**Sign-in links** on the settings page lists these senders; **Remove** makes
Pateat ask again, unless the sign-in page's terms links lead to that domain.

Pateat then opens a link from anyone who can send mail from that domain. Do not
choose this for a domain that many people send mail from, such as a mail
provider's or one that a mail delivery service shares between its customers:
somebody else there could sign you in to their account without you pressing
anything.

### AI key

Under **AI key**, you can save an **Anthropic API key** from the Claude Console.
While this device is paired, it asks Claude with this key instead of the
service's credentials: the service writes each request, and the extension sends
it to Anthropic itself. The key stays on this device and is sent to Anthropic
only, never to the service. While no service is paired, the extension writes
recipes with this key itself, with Claude's default models, and keeps them on
this device. **Daily limit (USD)** and **Monthly limit (USD)**, $5 and $100
unless you change them, stop requests at either limit. The limits are synced
with your other settings, so they apply on all your devices, and each device
counts its own key's spend. **Remove key** deletes the key.

### Export and import

Under **Export and import**, **Export to a file** saves a JSON file with what a
paired Pateat service would keep: the site settings, the item and field limits
of each vault with the vault's account and item names, the account chosen for
each site, and the recipes this device uses. It never holds vault keys or
values, the service's sign-in or the AI key. **Import from a file** on another
device first shows what the file would change, among them the sites where it
decides which of your vault items Pateat uses; press **Import** to import it.
Import only a file you exported yourself or got from someone you trust.
Importing adds the file's settings to the device's own: everything the device
has stays, and where both hold the same entry, the file's wins. A recipe
replaces one the device keeps only when the file's is newer. A paired device
uploads the imported recipes to its service at its next sync, except those the
service already holds. Save or reload the settings page before you import.

## Using Pateat

Once both steps are done, open the login page of a site that has an item in your
vault. With **Auto**, Pateat logs in when the site has a recipe for that page;
**Fill only** leaves the presses to you. When it has no recipe, Pateat sends a
sanitized description of the page to the service, and a recipe is written with
Claude. That needs an [AI key](#ai-key) on this device or Claude credentials set
up on the service, as the
[service guide](https://github.com/risu729/pateat/blob/main/services/api/README.md#claude-credentials)
describes; without either, the service still keeps the description it received.

The toolbar popup shows what Pateat did on the current page, unless you uncheck
**Show "This page" in the popup** on the settings page, which also hides
**Switch account**; the pause stays. It also lets you choose the account to log
in with when several match, pause automatic login on the site for
**10 minutes**, **1 hour** or **Until turned back on** (**Resume** ends the
pause), turn **Ask for the master password** on for a site, set its
**Page behavior** for the current host, and, when a page asks for a personal
detail such as a card's number, link the vault item that holds it and press
**Fill**. The service's **Sites** page lists every site with a recipe, a default
account or a pause, one settings profile at a time.

On a payment page, the popup's **Card details** (under **This page**, also while
it is hidden) shows the site the card goes to in large type, so you can check it
first (a non-ASCII name shows as written, with its `xn--` form beside it, only
when each part between dots holds nothing but Japanese, Chinese or Korean
script, ASCII digits and hyphens, with no ASCII letter mixed in, no character
that looks like a digit or a letter, such as `〇` or `一`, next to a digit or
hyphen, and no character that looks like a slash, such as `ノ`, between two
digits or hyphens; any other shows in its `xn--` form alone), then the inputs
Pateat fills in each part of the page, such as "Card number, Security code →
pay.example.com", and your card items, the one you last filled on this device
first. Pateat's AI judges which inputs take the card, and a frame of another
site is filled only when it is judged the page's payment provider. A card is
chosen for you when it is your only one; otherwise, in this order, when it is
the site's default card, when the page's last four digits decide it (or, when
the page shows no digits, when only one of your cards matches the card brand it
shows), or when it is your default card for all sites. When the site's default
card and the card the page's digits decide differ, none is chosen, and the popup
says so. To make the chosen card the site's default, press
**Use as default for this site**; on the site's default,
**Stop using as default for this site** clears it. Likewise,
**Use as default for all sites** makes it your default card for all sites, and
**Stop using as default for all sites** clears that. The site is the page's
registrable domain, such as `oracle.com`, never that of a payment provider's
frame. The cards mark **Default for this site** and **Default for all sites**.
On the settings page, **Cards** also chooses the default card for all sites and
lists each site's default card, up to 200 sites, with **Remove**. Default cards
sync with your settings profile; Pateat stores only which vault item it is,
never the card's name or number, and ignores a default whose item is gone,
locked or no longer allowed. Choose a card and press **Fill**: Pateat fills the
card into the page once and presses nothing. It fills nothing when an input is
hidden, nearly transparent, covered (also by something drawn over it that lets
clicks through, by an outline or shadow drawn over it, or by a label with a
background drawn over it; something drawn over it at less than half opacity,
such as a faint focus highlight, does not count, nor does a focus ring or an
underline drawn along its edges, or the background of a label drawn around it as
a filled text field) or cannot be scrolled into view, when the page around a
frame that holds an input hides that frame behind something, makes it nearly
transparent, masks it or clips it to a shape other than a rectangle, when the
site is paused, or when the form would send the card to another site, and it
takes the card details back out when the form changes after the fill. These
checks catch the usual ways of hiding an input, not every one: a page set on
hiding an input can still do so, as with a text shadow drawn over it, and a
page's own scripts can read the card details once they are filled in any case,
so fill a card only on a site you trust with it. Check the details, then submit
the form yourself. Apart from the
[card checks after a login](#card-checks-after-a-login), Pateat never fills a
card without **Fill** or the card shortcut, and nothing under the inputs or in
the page's menu offers one. When nothing can be filled, the popup says why, such
as a locked vault or a page that is still being checked.

A keyboard shortcut can fill a card without the popup. It has no key until you
set one: open `chrome://extensions/shortcuts` and give Pateat's
**Fill a card into the page's payment form** a key. On a payment page, the
shortcut fills the card the popup would choose, as above, or else the card you
last filled on this device, with the same checks as **Fill** (and the master
password for a card that asks for it). Pateat's toolbar icon then shows a green
`✓` for that tab, and its tooltip names the card and where its details went,
such as "Pateat filled Visa: Card number, Security code → pay.example.com". When
nothing was filled, the icon shows a red `!` and the tooltip says why; when the
popup could not open, it shows `?` and the tooltip asks you to click the icon.
The mark goes when the tab moves to another page or the card's vault locks.
Whether the card is still in the page is checked when the tab loads or moves,
and the mark goes at once when the page takes the details back; otherwise it
stays for up to 10 minutes. Pateat asks for no extra permission for this. The
shortcut opens the popup instead when no card is decided, when the site's
default card and the page's digits name different cards, when the page is not
ready (still being checked, paused, or showing no card form Pateat knows of),
when the card item cannot be used, and when you press it again while the card it
filled is still in the page, so a page never gets a second card this way.

To try a login that automatic conditions have stopped, choose the page and
matching account in the popup and press **Log in now**. It works on a paused
site, in a private window where automatic login is off, and on a site that is
not on the allowed sites list while
**Log in automatically only on allowed sites** is on. It also works with a
single matching account and while **This page** is hidden. This tries once
without changing the default account, resuming automatic login or remembering
the account for later logins. While the popup asks you to **Choose an account**
for the page, log in there instead: its **Make it the default** checkbox can
keep the account, so **Log in now** is hidden. It shows below that choice only
while another tab's login keeps the choice's **Log in** from starting, when it
can log in to another page or embedded form, fill a page, or use an account the
choice does not list, and once a **Log in now** request for the tab is at work,
until the popup closes. Pateat may ask the configured AI to inspect the page
again; its normal limits and costs apply. The popup shows whether it is
preparing, generating a recipe, starting or unable to continue;
**Cancel this login** stops a request that is still preparing, as when the page
never shows its sign-in form. If the page only has a sign-in link, open the
actual sign-in page first. A running login in another tab, missing site access,
a locked vault or a required master password still needs attention. On a page
classified as a verification, the popup offers **Fill** instead while
verification filling is **Fill only**. With **Off**, **Log in now** has the page
re-evaluated; it is never executed as a login merely because this button was
pressed.

With **Fill only**, **Log in now** can start one normal login, including
presses, once Pateat is waiting for you or has filled what it could. It cannot
interrupt an input or passkey operation, and the site or profile setting stays
unchanged. A confirmation page set to **Off** can be re-evaluated too; if it is
still classified as a confirmation, Pateat leaves it untouched.

On a site's page that waits for no account choice, **Switch account** in the
popup lists the site's matching accounts. **Switch to this account** logs the
tab out of the site, then logs in with that account; **Make it the default**
keeps it as the site's default account. The first switch on a site asks your
Pateat service which control logs out, and the clicks it finds are kept for the
next switch. A site you log in to through another account, such as a company or
Google sign-in, may log you out of that account too.

When you press a site's passkey button and several of your accounts have a
passkey there, Pateat signs in with the site's default account. If the page's
form or heading shows the email address of another of those accounts instead,
and no other address, Pateat opens its passkey window with that account first
and signs in only once you choose. If you press the button again after closing
that window, the same account comes first again. When a Pateat login moves on to
another page of the same site, or to a site that shares its passkeys, such as
from `chatgpt.com` to `auth.openai.com`, and that page asks for a passkey as it
loads, while the login is still running, Pateat answers with the login's own
account. The login checks the new page for only a few seconds, so a request that
comes later, such as after you typed something there, is not the login's. If
that site asks you to choose every time or has automatic login paused, Pateat
opens its passkey window with the login's account first. Otherwise, if that
page's form or heading shows another of your accounts, the window opens with
that account first, then the login's.

Some sites ask for the passkey of the account you typed after you enter your
email, on a page Pateat has no login steps for, without a passkey button. When
you sent a form with your email, username, phone number or password filled in on
that site less than a minute before, by clicking its button or pressing Enter in
it yourself, the site asks on that page or the page right after it, exactly one
passkey in your vault is one the site asks for there, and no Pateat login is
running in the tab, Pateat signs in with that passkey's item, even one with no
password. Each form you send answers one such request. Any form with an email
field counts, also a newsletter or subscribe form. A site's page can also put
its own button where you click, so that a click of yours sends its form. A page
that asks as soon as you open it, with no form of yours sent just before it,
still goes to the browser, and so does one in a frame of the page or after a
form the page sent itself. So does the request when the site names several
passkeys of your vault, when automatic login is paused or set to ask every time
on that site, and when Pateat already signed you in there in that tab.

With **Auto**, when you log out of a site yourself, Pateat logs in again on the
next login page, with the account it would use for an automatic login. To stay
logged out, pause the site first. If Pateat logged in to a site twice in the
last 10 minutes, it asks for an account instead of logging in a third time.

### Card checks after a login

Some card companies ask, once you are logged in, for the expiry date and the
security code of the card they already know. Pateat fills those two by itself.
It never fills the card number, and you press the page's button yourself.

The first time, Pateat chooses the card itself: your default card for the site,
or the one card whose name holds what the site's address and your login's name
share, such as "Example Bank Gold" for the login "Example Bank" on
`example-bank.com`. When the names do not decide it, Pateat's AI chooses from
the names of your cards ([what is sent](./privacy.md#your-pateat-service)). The
popup then says which card went in and what chose it. Pateat keeps that card for
the login once the site has taken it. Before that it tries a card the AI chose
at most twice.

When neither decides, or to use another card, open the popup, choose the card
under **Card details** and press **Fill**. From then on Pateat uses that one. It
chooses no card by itself again for a login on a site where you chose or stopped
one, or where the site refused one.

Pateat also fills that card when you open the page in a new tab where you are
still logged in. It must know whose page it is: the page shows the
username of one of your logins for it, or you have only one login for it and the
page shows that you are logged in. The AI chooses no card in such a tab, so
choose one in the popup if Pateat keeps none yet and the names do not decide it.

In a tab where Pateat filled the card once, it fills it again only after Pateat
logs you in there anew, or in a new tab. Before that, press **Fill** in the
popup.

Some of these pages also ask for the last four digits of the bank account the
card is paid from. Pateat fills them together with the other two, without
asking, when the text beside the input names the bank and exactly one item in
the login's vault account has that name. The item needs one custom field with
the whole number, named **Account number** or **口座番号** with nothing else in
the name but words such as **Bank** or the item's own name. For a Japan Post
Bank account, save the passbook's number in a field named **記号番号**: pages
that ask for that number's last digits do not get those of **口座番号**, which
differ. With both fields, Pateat fills only pages that clearly ask for the
**記号番号**. An item with a general name, such as **Main bank** or
**Joint account**, is never used. **Card details** names the item once the
digits are filled. When no single item fits, or the item asks for the master
password, the input stays empty and you enter the digits yourself.

Pateat keeps the card for one login and one site, so two logins can use a card
each. It keeps none, and says so under **Card details**, when it does not know
which login the page belongs to, when the card is in another vault account than
the login, or when the page may take a payment. It fills nothing by itself when:

- **Verification while signed in** or **Other personal-detail forms** is **Off**
  for the site, or the site is paused;
- an input already holds something;
- the page shows an amount, or names an order, a cart, a booking, a payment or a
  transfer;
- the card asks for the master password. Press **Fill** in the popup then;
- Pateat already filled the two for that login in this tab, also when you only
  reloaded the page. Press **Fill** in the popup, or use a new tab.

If the site's next page asks for the two again after you sent them, Pateat
forgets the card. It forgets one it chose itself also when the site asks again
later in the same tab. Check it in your vault, then choose it again. If you fill
another card that Pateat cannot keep, the one it kept before stays. To stop at
any time, press **Stop filling automatically** in the popup on that page. For a
card that asks for the master password it is **Stop choosing this card**.

## SSO sign-in

Keep one vault login item for the site account, and a separate item for each
identity provider account that signs in to it. The site's item can keep its own
password and passkeys. Add a Text or Hidden custom field for each SSO method:

| Field | Example value |
| --- | --- |
| `SSO` | `[Example ID] member@example.test` |
| `SSO 2` | `[Another ID] another-member` |

The brackets contain the provider label shown on the site's sign-in button. The
rest is the full username in that provider's own saved item, even when it equals
the site's username. The label can be sent with the sanitized page description
to write an SSO recipe; the username stays local. Further methods use `SSO 3`
and so on. Excluding a field from automatic filling disables that method.

For an SSO-only account with one provider, the URL form also works: leave
Password empty, put the provider account's username in Username, and set the
sole `SSO` field to the provider's origin, such as `https://login.example.test`.
Do not combine URL and bracket forms on one item. These examples describe the
format, not verified real sites.

The method is chosen only after the site account. **Sign-in method** in the
popup then lets you choose a method and, when needed, its saved provider account
and sign-in origin. Select an origin from that provider item's own saved
websites; Pateat does not guess it from the label. The mapping syncs with your
settings, so your other devices use it too, and the popup replaces or removes
it. The service's **Vaults** page lists every mapping and removes one, such as
one for a vault account you no longer connect anywhere. A URL-form method whose
page entry is not unambiguous asks you to choose the entry shown on the page.

Pateat takes the first of these that the login page offers: the passkey, `SSO`,
`SSO 2` and further numbers in order, then the site's password. It goes on to
the next one only when the page does not show the one before it, never because a
sign-in failed. After a failed or cancelled sign-in, it stops and leaves the
page to you. In the popup you can choose any method yourself, and that choice
applies only to this sign-in. A locked or changed vault or an invalid SSO field
stops the choice. When the page shows an SSO method that has no provider account
chosen yet, or a duplicate one, Pateat waits for your choice instead of trying
another.

SSO stays in the same tab and uses only the chosen provider account. That
account must sign in directly with its own password or passkey; another SSO hop
stops. Pateat can choose an exact displayed account or a recognized continuation
for that account, but stops on an unknown page, a different account, new
permissions, data sharing or account creation. It does not handle a new window
or a browser-managed identity dialog. Signing in to the provider alone is not
success: the original site must confirm the completed sign-in. An interrupted
flow is not automatically replayed.

Both the original site and the provider must allow **Auto** sign-in and be
unpaused. A one-page **Log in now** request does not override these settings for
an SSO hop. Site access, vault restrictions and master-password checks still
apply at both sites. **Fill only** does not press SSO entries or continuation
controls. Pateat does not create accounts, change provider grants or rewrite
vault items.
