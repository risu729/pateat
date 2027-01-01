# Privacy policy

::: warning Draft
This policy is a draft written for Pateat's first public release and the Chrome
Web Store listing. It describes the extension as it is built today, has not been
reviewed by a lawyer, and is not in effect yet.
:::

Pateat is a Chrome extension that logs in to websites with the accounts in your
own Bitwarden vault. It is developed by [risu729](https://github.com/risu729) as
open source software; its source code is on
[GitHub](https://github.com/risu729/pateat). Questions about this policy can be
sent to [pateat@takuk.me](mailto:pateat@takuk.me).

Pateat has no analytics, advertising or tracking, and the developer receives no
data from the extension. Data leaves your device only to reach the services
below: your Bitwarden server, the Pateat service you pair with, which runs on
Cloudflare and uses Anthropic's Claude, Anthropic directly if you save your own
Anthropic API key, and the websites you log in to.

## On your device

Pateat stores the following in the extension's own storage in Chrome. Websites
cannot read it, and removing the extension deletes it.

- **Your vault, encrypted.** A copy of each connected Bitwarden vault, as
  Bitwarden encrypts it.
- **The unlock key.** A key that decrypts that copy while the vault is unlocked.
  With the vault timeout **Never**, it is kept in the extension's storage so
  that the vault unlocks by itself after Chrome restarts; your operating
  system's key store does not protect it. With any other timeout it is kept in
  memory only. **Lock** and **Log out** remove it.
- **The Bitwarden sync sign-in**, which lets Pateat sync the vault again without
  your master password. Your master password and verification codes are never
  stored. When you unlock a vault, or enter the master password for an item
  marked with re-prompt, Pateat checks it on your device and sends it nowhere.
- **Your Anthropic API key**, if you save one, with what it spent today and this
  month. It is stored without encryption and sent only to Anthropic.
- **Recipes written on this device** while no service is paired, and, for its
  own requests to Claude, which pages it asked about and when, so that it keeps
  to the same retry and judgement limits as the service.
- **Each connection's details**: its name, the Bitwarden server, your email
  address and the device identifier Pateat uses with Bitwarden.
- **Settings and recipes** synced with your Pateat service, among them the item
  and field limits you set for each vault and which vault item holds each
  personal detail a site asked for, the vault timeout, the language and theme,
  and the AI key's spend limits; and the pairing credential for the service.
- **Your last card fills**: for each card item, its vault connection and item ID
  and when you last filled it from the popup on this device, which orders the
  popup's cards. Never the card's number or name, and never sent anywhere.
- **Cards chosen for you**: for which logins Pateat chooses no card by itself
  any more, the item IDs of the cards it tried or kept for a login by itself and
  how it chose them, and which card its AI chose. The site, the login and the
  names are kept only as hashes, and none of it is sent anywhere.
- **Login progress**: for each tab and site, how far a login went, which account
  you picked, the sites you paused for 10 minutes or an hour, and when Pateat
  last logged in to each site, kept so that a login is not repeated or resumed
  by mistake. For the page it logged in on and the last three pages of that tab,
  it also keeps the path, whether an amount of money shows, hashes of the words
  that name a transfer, an order or the like, and whether something was pressed,
  until the browser closes, so that it does not answer a passkey request where
  money may move.
- **Pages that led to a code**: the address of up to 100 pages after a login
  that led to a page asking for a code sent to you, without the query string and
  with parts of the path that look like IDs, tokens or email addresses replaced
  by `[id]`, so that Pateat waits for the code in time on your next visit. It
  keeps no text of the page and nothing from a private window, and sends this
  nowhere.
- **Export files**, only when you export: Pateat saves the file where Chrome
  saves downloads. It holds what your Pateat service would keep of the settings,
  with the names of vault accounts and items, and the recipes, never vault keys
  or values, the service's sign-in or your Anthropic API key. Pateat sends it
  nowhere; an imported file is read on the device it is imported on.
- **A diagnostics log** of what Pateat did, for bug reports. It records sites,
  page addresses with their parameter names but not their values, and tab IDs,
  and never vault values. Entries are kept for at most 14 days. Its warnings,
  errors and the reasons Pateat did nothing are also sent to your Pateat
  service, as described below; the rest stays on your device unless you download
  it and share it yourself. Before saving or copying the logs, you can limit
  them to a recent time window or to those warnings, errors and reasons. The
  preview shows how many of the retained entries it includes; filtering does not
  delete entries.

Vault values are decrypted only on your device, by the official Bitwarden SDK
running in the extension. Apart from the SSO provider labels described below, a
value leaves the extension only into a login page of a site where that item may
be used: a site that matches the item's website in your vault, or one you chose
the item for. A personal detail from an identity or card item, such as a card
number, which has no website, goes only into the site of the login item you
linked it to, after you confirmed the link in the popup. A card's expiry date
and security code also go in by themselves on a page of that site that asks for
those two after a login, from the card you chose there or, when you chose none,
one Pateat chose by its name; its number never does.
When such a page also asks for the last four digits of the bank account the card
is paid from and names the bank, those four digits go in too, from the one item
of your vault with that bank's name, although its website is another one. The
rest of the account number never leaves the extension. A
card you fill from the popup's **Card details** goes only into the payment page
you pressed **Fill** on, into the inputs Pateat's AI judged to take it. Pateat
refuses to fill when the inputs' form, or a submit button of it, would send the
card anywhere other than over HTTPS to the page's own site or that of the
payment frame that holds the input. Inputs outside any form, and a form whose
action is a `javascript:` URL, get no such destination check: the page's own
scripts decide where they send them. As with any autofill, the page's own
scripts can read what Pateat filled.

## SSO methods

Saved SSO mappings stay on this device. They contain references to the chosen
site and provider items, the provider's sign-in origin and evidence used to
detect a changed item. They do not store decrypted SSO fields, labels, usernames
or username-comparison proofs. Interrupted operations leave a session record
with opaque account/document references and operation identifiers; that record
does not restore permission to act.

When a site shows an error after Pateat submitted the password of an item that
also has an SSO method, this device keeps the site's address, the item's
identifiers and the time the item was last changed, so that Pateat does not
submit that password by itself again. It keeps neither the password nor the
username, and nothing from a private window. The entry goes when that password
is submitted again, as after you choose the account in the popup.

To write or repair an SSO entry recipe, Pateat sends the selected method's
bracketed provider label with the sanitized site-page description to the paired
service and Anthropic, or directly to Anthropic when you use your own key
without a pairing. For a URL-form method, the label comes from the selected page
control after the same local username redaction as the page description. The
service retains the request under the request-log rules below. The rest of the
SSO field, the provider username, comparison proofs and saved mapping are not
sent. The provider account's credentials are used only on its permitted sign-in
origin.

When local evidence cannot confirm the return to the original site, Pateat can
also send that page's sanitized description to Anthropic through the same path.
A learned completion marker is stored with the recipe; each later sign-in must
show fresh local evidence before it is marked successful.

## Your Bitwarden server

Pateat talks to the Bitwarden server you chose (Bitwarden Cloud US, Bitwarden
Cloud EU, your own Bitwarden server or Vaultwarden) directly from your browser,
the way Bitwarden's own apps do: to look up your account's key settings, to sign
in with your email, a hash derived from your master password, any verification
code you enter and a device identifier and name (so Pateat appears in
Bitwarden's list of your devices), to ask the server to email you a verification
code when you choose that method, to sync your encrypted vault, and to read the
server's version for the diagnostics page. Bitwarden's
[privacy policy](https://bitwarden.com/privacy/) covers what that server keeps.

## Your Pateat service

Pateat syncs its settings and recipes with a Pateat service that you pair it
with. Each service is run by its owner, who can read what it stores; today every
service is used only by the person who runs it. The extension sends the service:

- **The device name** you enter when pairing, and the settings profile you chose
  or the name of a new one. The service also records when the device paired and
  when it was last used, and identifies you by the account you signed in to the
  service with.
- **Settings**: for each settings profile, the sites you excluded, the sites you
  allowed and whether only they are used, the sites that ask for the master
  password, the sites whose passkey requests you hand to the browser, the
  default account for each site, which vault accounts, groups, items and fields
  Pateat may use, a fingerprint (hash) of each item's encrypted custom fields
  when you last reviewed them, and whether the popup shows **This page**; and,
  for all profiles, which vault field fills which part of a site's login and
  which vault item and field gives each personal detail a site asks for, and the
  mail domains whose sign-in links you chose to always open, each with its site,
  and which fields held a phone number or an answer to a secret question that a
  site refused, so that Pateat does not send it again. Default accounts, item
  and field limits and field choices are identified by vault item and account
  IDs, with the item's, the connection's and the selected groups' names and the
  names of custom fields. A personal-detail link is identified by item and
  account IDs and the field (a custom field by its name) only, with no item
  name, and with the site's secret question in normalized form when you
  confirmed one. A refused field is identified by the site, item and account
  IDs, its place in the item, and when the item was last changed. No vault
  values are sent.
- **Page descriptions**, when a site has no recipe yet, its recipe no longer
  matches the page, a login needs the next page described, or a page that asks
  for a code opens before any login and the recipe does not know it, which the
  request then says. Pateat describes a login page, a page that lists accounts
  to choose from, a page that asks for a personal detail, and a page that only
  offers a way to the sign-in page, such as a site's home page with a
  **Sign in** button. A description holds the site's address without its query
  string or fragment, with parts of the path that look like IDs, tokens or email
  addresses replaced by `[id]`; the page's title, language and headings; for its
  form fields, checkboxes, buttons and links, their labels, names, placeholders,
  descriptions, input hints (such as an expected length or `autocomplete`
  value), their `id`, `name`, `data-testid` and `data-test` attributes, and
  their text; and the text of up to 8 accounts the page lists, such as
  `Taro [email] Last used`. A page's on-screen keyboard is described by its
  container's `id`, `data-testid` or class, never its keys, and a choice list by
  its label, never its options. Field values, hidden fields, the page's HTML and
  screenshots are never sent.
- **What is hidden before sending**: email addresses, masked text and long
  numbers in the page's text are replaced with placeholders, and so are your
  usernames for that site wherever they appear in it. A link or button whose
  address or name holds such a username is left out, and a page whose path holds
  one is not sent. A username stays visible when it is shorter than three
  characters, when only the part of an email address before the `@` is shown,
  when it is part of the site's host name (such as `taro.example.com`), when you
  excluded it from Pateat, or when the vault holding it could not be read. The
  `id`, `name` and `data-test` attribute values of a login page's controls are
  sent as the page has them. Other names shown on the page, such as a display
  name, cannot be detected and are sent as shown.
- **What the login needs from your vault**, alongside the description of a login
  page, a page that asks for a personal detail or a page after a login: the
  names of the custom fields that could fill the page and, for the username and
  for text custom fields, their shape: the length, which kinds of characters
  occur (such as digits or letters) and whether it is an email address. The
  values themselves are never sent, nor any shape of a hidden field. A page that
  lists accounts or only leads to the sign-in page is sent without them.
- **Signed-in pages.** After a login, the page shown is described the same way,
  together with its header text, the addresses of its links, any open dialog and
  the texts near a code field or the buttons, or one that says a code was sent,
  with every number replaced, so
  that the service can judge whether the login worked. Once a site's recipe
  works, each device still sends its signed-in page at most once every 30 days,
  to check later that the recipe keeps signing in. During a login with an item
  that holds a passkey for the site, a sign-in page with a passkey button the
  recipe does not know is sent the same way, so that the service can find the
  button; this tells the service that the item holds a passkey.
- **Names of your cards**, only when a page asks for a card's expiry date and
  security code after a login, you chose no card there, and the names do not
  decide one on your device. Pateat then sends the site's address without its
  path, the name of the login item and the names of the card items in the same
  vault account, so that Pateat's AI can choose the card. Numbers of four or
  more digits and email addresses in a name are replaced with placeholders. The
  cards' numbers, brands, last digits and other values are never sent, nor
  anything the page shows. Nothing is sent for a site you paused or excluded, or
  where **Other personal-detail forms** is **Off**. Each such question is sent
  once, unless it got no answer.
- **Account switch pages**: when you switch accounts from the toolbar popup and
  the site has no stored way to log out yet, the signed-in page is described
  with its title and the labels and `id`, `name` and `data-testid` attributes of
  its buttons and links in its header, navigation, account menu and any open
  dialog or menu, and elsewhere only those whose name says it logs out, with
  every number removed and the same hiding as above. No heading or other text of
  the page is sent. The service finds the control that logs out, and keeps the
  clicks as the site's logout recipe.
- **Recipe use**: when a login on a recipe starts, including one that only
  fills, the recipe, its revision and the layout used, so that the service knows
  the recipe is still in use.
- **Login records**
  ([ADR 0055](https://github.com/risu729/pateat/blob/main/docs/adr/0055-login-records-sent-to-the-service.md)):
  when a login that follows a recipe ends, how it ended (a fixed code such as
  signed in or blocked, and why), the extension's version and how long it took,
  split into the time spent waiting for the service, for the network, for the
  site, and for you, such as while you typed a verification code. No address,
  page text, username or value is sent with a record, but the service knows the
  site from the recipe, so these records show when and on which sites you log
  in.
- **Sign-ins**
  ([ADR 0095](https://github.com/risu729/pateat/blob/main/docs/adr/0095-close-notices-of-own-sign-ins.md)):
  each time Pateat signs you in to a site, or you submit what it filled, the
  site's address without its path and a random ID of the login, as it happens.
  When an email archive is connected to the service, the service uses it to
  close the site's email about that sign-in without notifying you. It is deleted
  after about an hour.
- **Waiting for a code**
  ([ADR 0092](https://github.com/risu729/pateat/blob/main/docs/adr/0092-codes-and-links-sent-to-the-person.md)):
  when a login may lead to a code or sign-in link sent to you, which includes
  most logins with a password, the site and the page's title, with the senders,
  words and link domains learned for that site, so that the service can pick the
  matching email or SMS when an email and SMS archive is connected to it. The
  code or link comes back encrypted to a key only this browser holds, and the
  service deletes it when the login ends, at the latest ten minutes after the
  wait began. When nothing else tells whose code it is, a model of Cloudflare or
  Anthropic is asked whether the message names the site, from the site, the
  title, the sender, and the subject and text with every code and link hidden.
  When a page asks for a code after the login, or when you press a button there
  that may send one, Pateat waits in the same way but does not send the page's
  title. When a page has you choose the pictures or checkboxes that an email
  names, during a login or after it, Pateat sends the names of all of them with
  the site, without the page's title, so that the service can compare them with
  the email. They are deleted with the wait. The names are those of the
  pictures, such as "Kite", or the words beside the checkboxes. On a page that
  shows an amount or names a transfer, a payment or an order, only names of
  pictures are sent, and the amount is not. Nothing is sent when one of the
  names itself shows an amount, an email address or a number of five or more
  digits, or names a transfer, a payment or an order. When a page that
  says it sent you a code opens before any login, and a login could start there,
  Pateat waits as for a login, and also sends how many seconds ago the page was
  opened, 30 at most, so that a code sent just before is found.
- **Problem reports**
  ([ADR 0066](https://github.com/risu729/pateat/blob/main/docs/adr/0066-problem-lines-sent-to-the-service.md)):
  automatically, each warning and error line of the diagnostics log, and each
  line that says why Pateat did nothing on a page, with its time, the
  extension's build and the log's random ID. A line holds only fixed codes,
  error names and positions in Pateat's own code, counts, flags, recipe IDs, tab
  IDs, the sites a passkey was asked for, and sites: a site you have not set up
  is sent as a code the service cannot turn back into the site. For some lines
  written before a login submitted anything, it holds the page's path, with IDs,
  tokens and email addresses replaced as in a page description; a username in
  such a path is not hidden. Values, page text and query strings are never sent.

Login records, sign-ins and problem reports are sent by default. They can be
turned off together for all your devices in the settings page's
**Reports to the service** section; nothing logged while they are off is sent
later.

The service stores the recipes it writes, with which model wrote each part,
when, and from which device's request, until that part is removed. It removes a
recipe, or one of its alternative layouts, that has not been used for 90 days,
and keeps a record that a removed recipe existed. It keeps the page descriptions
and names of cards it receives, with Claude's answer when Claude was asked, the
login records and the problem reports, to show you on its dashboard, to evaluate
and improve recipe writing, and to find and fix Pateat's failures. These are
kept for one year. There is no scheduled removal: older entries are removed when
a later page description, login record, problem report or recipe sync reaches
the service. It also keeps, for each page Claude judged, the site, the page's
path, when and with what result, until the site's recipe changes; the time of
each request to judge a page of a recipe, until the next such request on a later
day (UTC); and, for ten minutes, the site and path of each recipe it was asked
to write, to avoid writing the same one twice.

The developer may publish reviewed page descriptions from the developer's own
service, which holds only the developer's own logins, as evaluation data, with
names and shapes from the vault replaced by made-up ones. Nothing from anyone
else's service is published.

The device credential the service gives the extension expires after 90 days
without use.

## Cloudflare

A Pateat service runs on Cloudflare: its code on Cloudflare Workers, its data in
Cloudflare D1, and the sign-in to its pairing and management pages through
Cloudflare Access. Everything the extension sends to the service passes through
and is stored at Cloudflare, under the terms of the service owner's Cloudflare
account, and Cloudflare keeps the service's request logs, with the query part of
each address removed.

## Anthropic

To write a recipe, judge a login or choose a card, your Pateat service sends the
page description and what the login needs from your vault, or the names of your
cards, as above, to Claude,
Anthropic's AI model, using the Claude credentials its owner set up, under the
terms of that owner's Anthropic account. The owner chooses the Claude model on
the service's **Claude** page; without a choice the service uses Claude Opus
5.5, and asks Claude Sonnet 5.5 once when Opus 5.5 declines a request.

If you saved an Anthropic API key on your device, the service instead hands the
request it wrote back to the extension, which sends it to Anthropic with your
key, and sends Anthropic's answer back to the service, which keeps it as above.
Anthropic then handles the request under the terms of the account the key
belongs to. The key is never sent to the service.

With a key and no service paired, the extension writes the request itself and
sends it to Anthropic with your key, using Claude Opus 5.5 and, when it
declines, Claude Sonnet 5.5. To choose a card, that request holds the names of
your login item and cards, with long numbers and email addresses replaced as
above. The recipe and the choice stay on your device, and nothing about the
request is logged.

Apart from SSO provider labels, Pateat never sends Anthropic vault values, login
records, problem reports or the signed-in pages sent once every 30 days.

## The websites you log in to

To log in, Pateat fills your username, password, one-time codes and other vault
fields into the site's login form, and answers the site's passkey requests with
a passkey signature. The site receives these as it would from you, under its own
privacy policy. On a plain HTTP page, which Pateat uses only for items saved
with an `http://` address, what it fills travels unencrypted
([permissions](./permissions.md#plain-http-pages)).

## Connection information

The services above, and the websites you log in to, receive your IP address and
other connection information whenever Pateat contacts them, as for any web
request. They may keep it in their own operational logs under their own
policies; Pateat cannot delete it there.

## Deleting your data

- **On your device**: delete a vault connection on the settings page, or remove
  the extension from Chrome. Removing the extension does not revoke its device
  on the service; disconnect it on the settings page first, or revoke it on the
  service's **Devices** page.
- **On the service**: its pages let you remove excluded sites, allowed sites,
  default accounts and field choices, and revoke recipes and their layouts,
  though a revoked recipe leaves a record that it was revoked. Sites that ask
  for the master password are removed in the extension. **Delete all** on the
  **Request log** page deletes every stored page description, name of a card,
  login record and problem report, and removes the device and request from the
  record of which model wrote each recipe part. A settings profile no device
  uses, other than the last one, can be deleted on the **Profiles** page, which
  deletes its site settings, default accounts and item and field limits; the
  profile's name stays for the devices that used it. Disconnecting or revoking a
  device stops it from syncing but keeps its record. These have no delete
  control: personal-detail links, device records, deleted profiles' names, the
  records of judged pages, judge requests and recipe repairs, the record of
  which model wrote each recipe part, and the record of spending on Claude. The
  service's owner can delete them from its database.
- **Your Anthropic API key**: **Remove key** on the settings page deletes the
  key from your device; its spend count stays until you remove the extension.
- **On a lost device**: revoking it on the service stops it from reaching the
  service, but cannot erase the vault copy, unlock key and recipes already on
  it.
- **At Bitwarden, Cloudflare and Anthropic**: under their own policies.

## Chrome Web Store Limited Use

The use and transfer of information that Pateat receives complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies),
including the
[Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
requirements. In particular:

- Pateat uses the authentication information and website content it handles only
  to provide and improve its single purpose: logging you in to the sites you
  choose and showing you what it did.
- It transfers that information only as this policy describes, for that purpose:
  vault sign-in and sync to your Bitwarden server; your username, password,
  one-time codes, personal details, other vault fields and passkey signatures to
  the site you log in to; settings, page descriptions, login records and problem
  reports to the Pateat service you paired with, which runs on Cloudflare; and
  page descriptions, with the names of custom fields, the shape of usernames and
  text fields and selected SSO provider labels, and the names of a login item
  and your card items when Pateat's AI chooses a card, to Anthropic, through
  that service or, with your own Anthropic API key, directly from your device.
- It does not sell user data, does not use or transfer it for advertising, and
  does not use or transfer it to determine creditworthiness or for lending.
- The developer receives and reads no data from other people's use of Pateat. A
  Pateat service's owner can read what their own service stores; today every
  service is used only by the person who runs it, so that is their own data.

## Changes

Changes to this policy are made in Pateat's public repository, where its history
shows every earlier version. Send questions to
[pateat@takuk.me](mailto:pateat@takuk.me).
