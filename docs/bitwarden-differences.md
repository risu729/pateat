# Differences from the official Bitwarden clients

This page is the one place that lists where Pateat behaves differently from the
official Bitwarden browser extension on purpose. Each entry links the official
code at a pinned commit, or Bitwarden's documentation, that shows its behavior,
says what Pateat does and where that is specified, and why. Entries are to be
reconsidered later unless they name an owner's decision. Behavior that matches
the official clients, such as matching a page URL at any length, is not listed.
Add a new difference here in the PR that introduces it.

## URI matching

Pateat's side is `createEvaluator` in
[`uri.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/uri.ts)
([Architecture](architecture.md)). Official code is pinned at
[`8246ae9`](https://github.com/bitwarden/clients/tree/8246ae9c9a484a0a69f8b27203034555fb872523).

- Regex URIs (`match` 4) are evaluated as the official clients evaluate them,
  `new RegExp(uri, "i").test(pageUrl)`
  ([login-uri.view.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/models/view/login-uri.view.ts#L177-L186)),
  but in a nested Worker stopped after 5 seconds for one page URL
  ([ADR 0056](adr/0056-regex-uris-in-a-nested-worker.md), owner's choice
  2026-10-19). The official clients run the pattern in the browser extension's
  background, for example while building the inline menu
  ([overlay.background.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/autofill/background/overlay.background.ts#L583)),
  with no timeout, input limit or pattern check; their only guard is a warning
  that the mode risks exposing credentials
  ([messages.json](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/_locales/en/messages.json#L5901-L5904)).
  A backtracking pattern takes exponentially longer as the page URL grows:
  testing `new RegExp("(a+)+$", "i")` against `https://example.com/?q=` followed
  by `a`s and a `!` doubles in time with each extra `a`, and took 18 seconds
  with 30 of them in Node 26 on 2026-10-19. Pateat holds the vault session in
  the crypto Worker, which such a pattern would block. A pattern still running
  after 5 seconds, and the patterns after it, are `regex-unevaluated` on that
  page, so their item counts as unevaluated rather than as no match, and the
  running one, when it ran for at least half the time on its own, is not tried
  again for that page URL. A pattern that finishes in the official clients may
  therefore leave its item unevaluated in Pateat.
- When equivalent domains or the organization default-match policy cannot be
  read consistently, affected URIs are reported unavailable. The official
  clients continue with Domain as the default
  ([login-uri.view.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/models/view/login-uri.view.ts#L154-L155))
  and with the page's own domain alone
  ([login-uri.view.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/models/view/login-uri.view.ts#L163-L164)).
  One string entry of a group that is not a hostname is not such a case: it is
  ignored, as the official clients effectively do.
- The official clients' device-local default match setting
  ([cipher.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/services/cipher.service.ts#L507-L512))
  is not visible to Pateat; Domain is used unless an enforced organization
  policy applies.
- On an `http:` page only a URI saved with `http://` matches, and the official
  clients' warning case never fills
  ([ADR 0050](adr/0050-http-pages-for-http-items.md)). The official extension
  fills on an `http:` page and warns first when the item's URI is saved as
  `https://` ([Bitwarden help](https://bitwarden.com/help/auto-fill-browser/)).
- A stored URI whose scheme is neither `http` nor `https`, such as
  `ftp://example.com`, never matches (`unsupported-uri-scheme`) and does not
  make its item unevaluated. The official clients read its domain with tldts for
  Domain
  ([utils.ts `getDomain`](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/platform/misc/utils.ts#L483-L517))
  and parse any `scheme://` URI with `URL` for Host
  ([utils.ts `getUrlObject`](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/platform/misc/utils.ts#L827-L850)),
  so both can match it: `ftp://example.com` gives `example.com` either way.
- A stored URI with a backslash in a bare host, such as
  `bank.example\@evil.test`, is reported invalid. The official clients match it
  as `evil.test` with Domain, which reads it with tldts
  ([utils.ts `getDomain`](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/platform/misc/utils.ts#L483-L517)),
  and as `bank.example` with Host, which reads it with `URL`
  ([utils.ts `getUrlObject`](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/platform/misc/utils.ts#L827-L850)).
  A backslash right after the scheme is also invalid: the official clients match
  `https://\bank.example` as `bank.example`, and `https:\\bank.example` or
  `https:/\bank.example` as `bank.example` with Domain but `https` with Host.
- A stored URI holding a control character, or a user name before `@` in its
  authority, is `invalid-uri` and ignored. The official clients pass it to `URL`
  ([utils.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/platform/misc/utils.ts#L827-L850)),
  which strips tabs and newlines and keeps the user name.
- A stored URI over 8192 characters is `invalid-uri`. The official clients have
  no such limit, but the Bitwarden server stores at most 10,000 encrypted
  characters for one
  ([CipherLoginModel.cs](https://github.com/bitwarden/server/blob/9129efbd1531d5d8472345638efad7ef25a7337a/src/Api/Vault/Models/CipherLoginModel.cs#L84-L86)),
  so no synced URI reaches it.

## Form destination

Official code is pinned at
[`abccf1e`](https://github.com/bitwarden/clients/tree/abccf1e342dccba06a3cc635cd4c706defa64a32).
Pateat's rule is in
[Background execution](architecture.md#background-execution).

- The official clients never check where a form submits before filling or
  auto-submitting it. `getFormActionAttribute` only resolves the action
  ([collect-autofill-content.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/collect-autofill-content.service.ts#L735-L741))
  for form-classification keywords and a debugging report
  ([qualification.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/utils/qualification.ts#L126-L130)),
  no code reads a button's `formaction`, and auto-submit clicks a submit button
  it finds or calls `requestSubmit()` without looking at the destination
  ([auto-submit-login.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/content/auto-submit-login.ts#L133-L142)).
  Pateat refuses a fill, or a click that submits a form, with `form-off-origin`
  unless the destination (for a fill the form's `action`; for a click the
  submitter's `formaction`, else the form's `action`; resolved against the
  document's base URL) has the document's origin, or is on another host of the
  document's site that the login's Bitwarden item matches under its own URI
  match detection ([ADR 0051](adr/0051-form-destinations-by-item-uri-match.md),
  owner's choice on 2026-10-19 at 01:29 UTC); cross-site destinations stay
  refused even where an equivalent domain or a "starts with" URI would match,
  and `data:`, `vbscript:` and unparsable values are refused. Injected markup on
  an admitted page, such as a dangling
  `<form action="https://attacker.example/">` or a `<base href>`, would
  otherwise receive the username and password.
- The popup's fill of a personal detail during a login
  ([ADR 0061](adr/0061-personal-details-during-a-login.md)) applies the same
  check before typing, although the person submits: the field's form `action`
  and the `formaction` of every submitter of that form, the shown button and a
  hidden default button that a pressed Enter would use included, by the login's
  item rather than the card or identity that supplies the value. The official
  clients fill personal details without checking any destination.
- A form that shows no button (ADR 0064) is submitted by Enter in its last
  field: Pateat clicks the form's default button, its first submit button in
  tree order among the form's controls, or calls `requestSubmit()` when it has
  none. The official auto-submit (only under the automatic app login policy)
  instead clicks the first submit button in the form's subtree whose words match
  its login button names, then a plain button so named, then calls
  `requestSubmit()`, walks up from the last field when there is no form, and
  never checks `disabled`
  ([auto-submit-login.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/content/auto-submit-login.ts#L111-L240)).
  Pateat reads no button words (ADR 0033; the generation role judges the buttons
  it saw), needs a `<form>`, and presses no default button that is disabled,
  associated with the form only through `form=`, or already shown when the fill
  began, which the generation role saw and did not name; the destination is
  checked as for a click.
- A `javascript:` form action is allowed for fill and click (owner's decision,
  2026-10-18 04:19 UTC), as the official clients fill such a form like any other
  (their action handling above has no case for it). Chrome refuses to run the
  `javascript:` URL itself when the content script's click submits the form (the
  isolated world's `script-src 'self'`), so only forms whose own handlers sign
  in work; `action="javascript:doLogin()"` does not.

## Submit button outside the form

Official code is pinned at
[`abccf1e`](https://github.com/bitwarden/clients/tree/abccf1e342dccba06a3cc635cd4c706defa64a32).
Pateat's rule is `besideForm` in `packages/inference/src/plan/page.ts`
([plan](plan.md#ai-evaluation-harness-progress)).

- For filled fields inside a form, the official auto-submit looks for a login
  button only inside that form and otherwise calls the form's `requestSubmit()`
  ([auto-submit-login.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/content/auto-submit-login.ts#L133-L142)).
  Pateat's generated recipe may click a button outside the form (owner's choice,
  2026-10-23 11:47 UTC). It does so only when every filled field is in that one
  form, that form holds the page's only password field and has no button the
  page's description lists (a script or icon button without a locator is not
  listed), no field outside every form is on the page (a site search box outside
  every form is no such field: the description leaves it out), and the button
  names no passkey and comes right after that form's last described element, so
  it is one the extractor keeps beside that form; other buttons outside every
  form may follow it. Sakura Internet's login button is a script `type="button"`
  just after its form: submitting the form would post nothing the page handles.
  LeetCode's "Sign In" button is a `type="button"` just after its form, followed
  by a "Sign Up" button outside the form, with a search box in the navigation
  bar (2026-11-07, [#1373](https://github.com/risu729/pateat/issues/1373)). The
  check reads order, and of words only those that name a passkey or registering,
  creating, adding, setting up or managing something (as "Create account"): on a
  page whose buttonless form is followed by a row such as "Cancel" then "Sign
  in", it accepts a plan that presses the first and refuses one that presses the
  second (known limit).

## Frames

- When a frame's URL does not match the item, the official clients ask with
  `confirm()` before filling
  ([autofill.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/autofill.service.ts#L1545-L1568),
  [insert-autofill-content.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/insert-autofill-content.service.ts#L108-L120))
  and block only autofill on page load. Pateat refuses with `frame-top-mismatch`
  unless the item matches both the frame's URL and the tab's URL
  ([ADR 0017](adr/0017-login-forms-in-frames.md)): no person is there to answer
  a prompt during an automatic login.

## Shadow roots of another extension

- The official extension's `DomQueryService` reads every closed shadow root a
  content script can reach, wherever its host sits
  ([dom-query.service.ts](https://github.com/bitwarden/clients/blob/dd4d85816be0bed40c92d0890d6e7f1a497a85e8/apps/browser/src/autofill/services/dom-query.service.ts)).
  Pateat leaves out a closed root whose host sits right under the `<body>` or
  `<html>` element and is no custom element the page defined
  ([ADR 0070 amendment of 2026-11-04](adr/0070-shadow-roots-as-page-content.md#amendment-2026-11-04-another-extensions-overlay-is-no-part-of-the-page)):
  that is where another extension draws its overlay, such as Claude in Chrome's
  "Claude is active in this tab group" buttons, which the AI judge would
  otherwise read as the site's page.

## Toolbar badge

- The official extension counts the ciphers that match the tab's full URL and
  shows `9+` above 9
  ([autofill-badge-updater.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/autofill/services/autofill-badge-updater.service.ts#L52-L66)).
  Pateat counts the items that match the tab's origin (`origin/`), so a
  StartsWith or Exact rule for a deeper path is not counted, adds items holding
  a passkey for the origin's RP IDs, and shows `99+` above 99; items Pateat may
  not use show their count in light gray instead of being counted with the rest
  ([ADR 0021](adr/0021-account-choice-outside-settings.md#site-count-badge),
  owner's decision 2026-10-13 at 14:42 UTC). On an `http:` page only items saved
  with an `http://` URI count, as for logins (see URI matching above).

## Popup display

- The official extension keeps its popup display options, such as showing cards
  and identities on the current tab page, in device storage
  ([vault-settings.state.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/services/key-state/vault-settings.state.ts#L11-L27),
  `VAULT_SETTINGS_DISK`), so each device has its own. Pateat's
  **Show "This page" in the popup** checkbox is stored in the synced settings
  document as `popupPageSection`, so every paired device follows one choice
  ([ADR 0038's amendment](adr/0038-login-status-badge.md#amendment-a-synced-setting-hides-the-popups-section-2026-10-23),
  owner's decision 2026-10-23 at 12:47 UTC).

## Passkeys

- Chrome Immediate UI (`uiMode: "immediate"`): the official extension copies
  only `mediation` from the request and drops `uiMode`
  ([webauthn-utils.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/apps/browser/src/autofill/fido2/utils/webauthn-utils.ts#L103-L128)),
  so it handles the request as a normal get and asks through its popout
  ([fido2-authenticator.service.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/common/src/platform/services/fido2/fido2-authenticator.service.ts#L283-L292)),
  even where Chrome would reject the request. Pateat also answers it as a normal
  get (owner's decision, 2026-10-19 at 20:48 UTC), but delegates where Chrome's
  guide says it rejects Immediate UI: without a user gesture, with a nonempty
  allow list, or in incognito, so the site sees the rejection it would get from
  Chrome ([ADR 0052](adr/0052-immediate-ui-stored-passkeys.md); owner's
  decision, 2026-10-19 at 22:42 UTC).
- "Always for this site": the official popout's "Use device or hardware key"
  menu adds the page's hostname to the excluded domains (`neverDomains`)
  ([fido2-use-browser-link.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/apps/browser/src/autofill/popup/fido2/fido2-use-browser-link.component.ts#L38-L73)),
  where every later `get` and `create` of that hostname goes to the browser
  ([fido2-client.service.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/common/src/platform/services/fido2/fido2-client.service.ts#L81-L101)).
  That list is stored on the device for all accounts
  ([domain-settings.service.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/common/src/autofill/services/domain-settings.service.ts#L59-L61)),
  also stops save prompts, and is edited, including adding a domain, under
  Settings > Notifications > Excluded domains
  ([excluded-domains.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/apps/browser/src/autofill/popup/settings/excluded-domains.component.ts#L137-L150)).
  Pateat has the same menu and the same exact-hostname match, but keeps the
  hostname in its own `passkeyBrowserSites` list, which is synced across the
  owner's devices; Pateat's site exclusions stop logins too, so they cannot
  stand in for it. The settings page only removes entries, and Pateat shows no
  toast before the window closes; the menu item says what it does instead
  (owner's request, 2026-10-23 at 12:15 UTC;
  [ADR 0007](adr/0007-existing-passkey-assertions.md#amendment-sites-whose-passkey-requests-go-to-the-browser-2026-10-23)).
- Related origin requests: the official extension accepts an RP ID of another
  site when `https://<RP ID>/.well-known/webauthn` lists the page's origin, for
  `get` and `create`, fetching the list on each request, accepting any `ok`
  status and a content type that contains `application/json`, and comparing
  origins as strings
  ([domain-utils.ts](https://github.com/bitwarden/clients/blob/601701362c2c858b6860a3506a99bb77cc2d7a58/libs/common/src/platform/services/fido2/domain-utils.ts#L107-L248)).
  Pateat follows the WebAuthn procedure instead: only status `200`, the content
  type `application/json` itself, origins compared as URL origins, an answer
  only over HTTPS and at most 64 KiB. It reads a list only when the vault holds
  a passkey of that RP ID, keeps it in memory for ten minutes, and applies it to
  `get` and to a login's item but not to `create`, which Pateat only refuses
  ([ADR 0084](adr/0084-passkeys-of-related-origins.md); chosen by an agent under
  the owner's rule to match the official extension, 2026-11-04).
- Platform authenticator: where the browser has none, the official extension
  makes `isUserVerifyingPlatformAuthenticatorAvailable()` answer true on every
  site while signed in, also locked, and while its passkey setting is on
  ([fido2-page-script.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/autofill/fido2/content/fido2-page-script.ts)).
  Pateat does so only where it takes the site's passkey requests, so not on
  sites it leaves to the browser or while no vault is connected, and changes the
  matching client capabilities too. The official extension can also create the
  passkey that such a site offers; Pateat leaves that to the browser
  ([ADR 0007](adr/0007-existing-passkey-assertions.md#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30);
  owner's decision, 2026-12-30 at 06:09 UTC, details by an agent).

## Master password re-prompt

The official clients ask for the master password before they fill, show or copy
the secrets of an item marked with re-prompt, and never fill such an item on
page load
([Master Password Re-prompt](https://bitwarden.com/help/master-password-re-prompt/),
checked 2026-10-14). Pateat asks only on the sites listed in its settings, in
its own chooser window before a login starts or a passkey signs; elsewhere it
uses such an item like any other, and it never asks per field
([vault adapter](architecture.md#vault-adapter); owner's decision, 2026-10-23 at
12:46 UTC). Logging in without a person is what Pateat is for, and re-prompt
protects the interface rather than the vault data. On such a site a personal
detail from another re-prompt item, as an identity or a card, is read in a login
started after that window; in another login the window asks before the read, and
the card guess never reads such a card
([ADR 0061](adr/0061-personal-details-during-a-login.md#items-with-bitwardens-re-prompt);
owner, 2026-10-23 21:50 UTC).

The separate [managed browser backend](architecture.md#managed-browser-backend)
omits re-prompt on every site, including sites on that list. It has no master
password input ([ADR 0093](adr/0093-recludat-managed-vault.md)). Only
the [managed build](architecture.md#the-managed-build) uses it. The installed
extension keeps the local rules.

A card item with re-prompt is the exception: the popup's card **Fill** asks for
the master password at every fill, on any site, before the card is read
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-popups-fill)),
since a card number is no site's login. Such a card is never filled without the
person, not even into a card verification form (below).

## Card details on payment forms

The official extension fills a card from its popup, its inline menu under a
focused input, its context menu and a keyboard shortcut, choosing the inputs by
local rules ([Bitwarden help](https://bitwarden.com/help/auto-fill-browser/)).
Pateat's side is the popup's card section and **Fill**
([ADR 0035](adr/0035-page-kinds-per-site.md#implementation-of-the-popups-fill);
owner's decisions of 2026-12-11).

- Pateat fills a card only when the person presses **Fill** in its popup or its
  card shortcut. It has no inline menu and no context menu entry, and opening a
  page never fills a card: a card item has no URIs, so anything automatic would
  give the number to any page that looks like a payment form.
- One exception, which the official extension does not have: a page that asks a
  signed-in person for a card's expiry date and security code alone. Pateat
  fills those two by itself, with the card the person chose there in the popup
  or, when they chose none, one chosen by its name or by the AI from the cards'
  names. It never fills the number or presses the button, leaves a page that
  shows an amount or names an order or payment to the person, and forgets the
  card once the site asks again
  ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)
  and its
  [later amendment](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai);
  owner, 2026-12-25 12:08 and 17:46 UTC). Where such a page also asks for the
  last four digits of the bank account the card is paid from and names the bank,
  they come from the one vault item of that name, though it is another site's
  ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-last-four-digits-of-the-bank-account-a-card-is-paid-from);
  owner, 2026-12-25 17:46 UTC).
- Pateat's AI judges which inputs take the card details, reading a page's
  description with its Japanese and English words (as カード番号, 有効期限 or
  セキュリティコード), and the device's local rules only check what it names.
  The official extension reads the inputs' attributes and English words by its
  own rules.
- Pateat fills a frame of another site than the tab's page only when the AI
  judged it the page's payment provider (or of the page's site), from the top
  page's side, and never a frame judged unrelated, as an advertisement, or
  unclear. Before it fills, each input must show in the viewport (not hidden,
  tiny, clipped or covered, and drawn at an opacity of at least 0.5 with
  everything around it; in a frame, inside the part of the frame the page around
  it leaves in view), and Pateat refuses a form or submit button that would send
  the values anywhere other than over https to the page's or the document's own
  site. Inputs outside any form and a form with a `javascript:` action get no
  destination check, and, as with any autofill, the page's own scripts can read
  what is filled.
- The values are taken back when the form changes after the fill (an input
  replaced or a new destination), and every fill logs a value-free line that
  stays on the device.
- The official extension orders cards by their last use and has no default card.
  Pateat lists them the same way, but preselects the only card, else a default
  card the person set for the site (the top page's registrable domain), else the
  one card the page's last four digits or brand decide, else the person's
  default card for all sites; the defaults sync with the settings profile and
  hold only the item's reference
  ([default cards](adr/0035-page-kinds-per-site.md#implementation-of-the-default-cards)).
- Both have a card command without a default key: the official `autofill_card`
  ([Bitwarden help](https://bitwarden.com/help/keyboard-shortcuts/)) and
  Pateat's `fill_card`. The official one, with the vault unlocked, fills the
  next card in its order of last use and moves to the following card at each
  press; with the vault locked it opens its unlock window and fills after the
  unlock. Pateat's fills the card the popup would choose, else the card last
  filled on this device, through the popup's own **Fill** and its checks, and
  then names the card and the hosts its details went to on the toolbar icon's
  badge and tooltip for the tab (owner, 2026-12-11 15:45 UTC). The official
  extension declares the `notifications` permission
  ([manifest.v3.json](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/manifest.v3.json#L49-L66));
  Pateat asks for none and shows no notification. It never moves to another
  card: a press while the first card's values are still in the page, or when no
  card is decided, the site's default and the page's digits differ, the vault is
  locked or the page is not ready, opens the popup instead
  ([keyboard shortcut](adr/0035-page-kinds-per-site.md#implementation-of-the-keyboard-shortcut)).

## Decrypted items in memory

- While a vault is unlocked, the official clients keep every decrypted item in
  memory state (decrypted again after each change), removed on lock or logout
  ([ciphers.state.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/services/key-state/ciphers.state.ts#L22-L29),
  [cipher.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/vault/services/cipher.service.ts#L239-L258)).
  Pateat's crypto Worker keeps no decrypted item between requests: each field
  listing or resolution decrypts its one item with the SDK and disposes it
  before replying ([vault adapter](architecture.md#vault-adapter); owner's
  decision 2026-10-23, which chose this over a copy narrowed to the allowed
  fields). It costs one SDK decryption per request; a login reads only a few
  fields. The one exception is each live login's username, kept beside its URI
  rules while the vault is unlocked so the toolbar popup names matching accounts
  without decrypting them again
  ([ADR 0080](adr/0080-login-usernames-kept-while-unlocked.md), owner's decision
  2026-10-25).

## Self-hosted server address

- The official clients accept any `http://` or `https://` server URL and add
  `https://` only when none is given
  ([default-environment.service.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/common/src/platform/services/default-environment.service.ts#L340-L351)).
  Pateat takes `http://` only for exactly `localhost` and `127.0.0.1`, with an
  optional port and no path; every other root must be `https://`
  (`normalizeBitwardenProfile` in
  [`environment.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/environment.ts),
  [ADR 0059](adr/0059-latest-vaultwarden-server.md), owner's choice 2026-10-19
  at 22:14 UTC). Over plain HTTP to another host the master-password hash and
  the tokens would cross the network unencrypted; loopback traffic stays on the
  machine. Lookalikes such as `localhost.` or `vault.localhost` are refused, and
  so is `[::1]`, which Chrome's extension CSP cannot name (`http://localhost`
  reaches a server listening on `::1`; leaving it out is the agent's narrowing,
  not confirmed by the owner).

## Connections and key derivation

- The official browser extension lets at most 5 accounts be logged in at once
  (`ACCOUNT_LIMIT = 5`,
  [account-switcher.service.ts](https://github.com/bitwarden/clients/blob/dd4d85816be0bed40c92d0890d6e7f1a497a85e8/apps/browser/src/auth/popup/account-switching/services/account-switcher.service.ts#L47-L74))
  and then offers no "Add account". Pateat does not cap connections; with more
  than 5, the options page warns that the official extension allows 5 accounts
  and that each unlocked vault uses more memory (`BITWARDEN_ACCOUNT_LIMIT` in
  `apps/extension/src/options/bitwarden-setup-view.tsx`, owner's choice
  2026-10-23 at 12:31 UTC). Each connection with an open vault keeps its own
  Worker with the SDK.
- The official clients run a key derivation without a time limit. Pateat runs it
  in a Worker it stops after 30 seconds, or 60 seconds for Argon2id
  (`ARGON2ID_JOB_BUDGET_MS` in `apps/extension/src/crypto/wire.ts`, owner's
  choice 2026-10-23), so a stuck Worker is reclaimed. It accepts the whole
  Argon2id range the official clients allow, memory 16–1024 MiB
  ([kdf-config.ts](https://github.com/bitwarden/clients/blob/dd4d85816be0bed40c92d0890d6e7f1a497a85e8/libs/legacy-crypto/src/models/kdf-config.ts#L71-L73)).

## Email two-step codes

- Both send one code when email becomes the chosen method and another on "Resend
  code"
  ([two-factor-auth-email.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/angular/two-factor-auth/child-components/two-factor-auth-email/two-factor-auth-email.component.ts#L76-L100)).
  The official page then names the masked address from the server's provider
  data; Pateat says only that the code went to the account's two-step email,
  because it returns no raw challenge parameters (ADR 0059).
- The official page logs a failed send and shows nothing
  ([two-factor-auth-email.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/angular/two-factor-auth/child-components/two-factor-auth-email/two-factor-auth-email.component.ts#L121-L167)).
  Pateat shows that the server is limiting code emails, that it cannot send
  them, that it refused, or that the request failed.

## Two-step sign-in timeout

Pateat's side is the settings page's Bitwarden panel
([Architecture](architecture.md#unsupported-bitwarden-sign-in-cases)). Official
code is pinned at
[`86f4156`](https://github.com/bitwarden/clients/tree/86f41566aebe5a024796df8abfb3d4d89ec509c1).

- Both end a sign-in that waits for a two-step or new-device code after 5
  minutes, counted once; a refused code keeps the same end in both. The official
  clients start the 5 minutes when the password grant answers with a challenge
  ([login-strategy.service.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/common/services/login-strategies/login-strategy.service.ts#L194-L200));
  Pateat starts them at the press of Connect or Sign in and sync, before the
  prelogin, the password derivation and the grant, so its wait is shorter by
  those seconds.
- The official two-step page shows no end time
  ([two-factor-auth.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/auth/src/angular/two-factor-auth/two-factor-auth.component.ts#L270-L285));
  Pateat's code screen says "Enter the code by 8:26 PM", because a person who
  leaves to fetch an email code otherwise cannot tell that the sign-in will end.
- When the time is up, the official extension opens a separate "Authentication
  timeout" page that says "The authentication session timed out. Please restart
  the login process." with a Log in button
  ([authentication-timeout.component.ts](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/libs/angular/src/auth/components/authentication-timeout.component.ts#L18-L25),
  [messages.json](https://github.com/bitwarden/clients/blob/86f41566aebe5a024796df8abfb3d4d89ec509c1/apps/browser/src/_locales/en/messages.json#L1901-L1906)).
  Pateat keeps the sign-in form, where the master password goes, and says next
  to it when the sign-in timed out, or that it ended early because Pateat's
  background stopped, since its waiting sign-in lives in a service worker Chrome
  can stop.

## After a logout, pausing and switching accounts

Decided by the owner on 2026-10-23
([ADR 0062](adr/0062-log-in-again-after-a-logout.md),
[ADR 0063](adr/0063-switch-accounts-from-the-popup.md)).

- The official extension never presses a button, and its "Autofill on page load"
  fills on every load without telling a logout apart
  ([Bitwarden help](https://bitwarden.com/help/auto-fill-browser/)). Pateat logs
  in again after a logout, unless the same site has logged in automatically
  twice in the last 10 minutes.
- The official extension's blocked domains turn autofill off on a site, and its
  excluded domains stop it offering to save or use passkeys there, until removed
  ([Bitwarden help](https://bitwarden.com/help/auto-fill-browser/#set-up-autofill));
  it has no timed pause. Pateat's popup pauses a registrable site's automatic
  login for 10 minutes or an hour on the device, or until turned back on, which
  is the synced site exclusion. A paused or excluded site is not turned off: an
  account picked in the popup still logs in, and a passkey request the person
  starts is answered through Pateat's chooser with the site default treated as
  unset.
- In a private window that Chrome lets the extension run in ("Allow in
  Incognito"), Pateat logs in by itself only once its own "Log in automatically
  in private windows" is turned on; until then private windows behave as paused,
  except that a passkey request the person starts is answered as in a normal
  window, since Pateat's chooser cannot open there. Pateat has not checked
  whether the official extension has such a setting.
- The official extension does not log out of sites. Pateat's popup switch logs a
  site out, clicking a logout control the page names in plain words or one its
  model finds, then logs in with the picked item.

## Verification pages

Decided by the owner on 2026-11-22 and 2026-12-10
([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2026-12-10-a-verification-with-one-matching-account)).

- The official extension's "Autofill on page load" is off by default; once
  turned on, it fills login information whenever a page matching a login's URI
  loads, whatever kind of page it is, so also a password check on a page where
  the person is already signed in
  ([Bitwarden help](https://bitwarden.com/help/auto-fill-browser/#on-page-load),
  checked 2026-12-10). It presses no button (above), and it never fills an item
  marked with re-prompt on page load ([above](#master-password-re-prompt)). The
  help page does not say which of several matching logins it fills on page load.
- Pateat tells such a page apart from a sign-in page (a `confirm` or `unclear`
  recipe) and fills it by itself only with an account it can tie to the page:
  the tab's own Pateat login, the one matching account whose username the page
  shows, or the page's only matching account when nothing on the page names
  another one. It never fills an item that asks for the master password on the
  site there. It presses nothing but the button of a page that only confirms the
  person
  ([ADR 0035](adr/0035-page-kinds-per-site.md#amendment-2027-01-01-a-page-that-confirms-the-person-without-a-login-of-pateats)).
  Otherwise the person picks the account with the popup's **Fill**. Filling a
  verification page is on by default (`confirm: fill`).

## Registration pages

Decided by the owner on 2026-12-30
([ADR 0018](adr/0018-recipe-generation-route.md#amendment-2026-12-30-a-registration-page-gets-the-saved-password)).

- The official extension has no rule that keeps a saved password out of a
  registration. It skips a field marked `new-password` unless the fill asks for
  such fields, and beside a field marked `current-password` every other password
  field of the form
  ([autofill.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/autofill.service.ts#L2729-L2866)).
  A field whose own or whose form's `id` or `name` holds a word such as
  `register` or `signup` only comes after the page's other password fields
  ([autofill.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/autofill.service.ts#L1000-L1014)).
  So a pair of unmarked fields can get the saved password, and for a new account
  the extension offers a generated one.
- Pateat fills the saved password into both password fields of a page it reads
  as a registration, marked `new-password` or not, only while both are empty,
  and by itself. It fills nothing else there, presses nothing and generates no
  password.

## TOTP keys in custom fields

Pateat's side is `isTotpSeed` in
[`totp.ts`](https://github.com/risu729/recludat/blob/main/packages/provider/src/totp.ts)
and `totpFieldReference` in `packages/contracts/src/recipes.ts`
([ADR 0027](adr/0027-per-account-login-routes.md#amendment-2026-10-23-a-totp-code-from-a-custom-field),
owner 2026-10-23). Official code is pinned at
[`8246ae9`](https://github.com/bitwarden/clients/tree/8246ae9c9a484a0a69f8b27203034555fb872523).

- The official extension fills a custom field by its name with the field's value
  as it is, whatever that value holds
  ([autofill.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/autofill/services/autofill.service.ts#L844-L893)),
  and makes TOTP codes only from the login's TOTP key
  ([autofill.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/autofill/services/autofill.service.ts#L1153)).
  Pateat never fills a Text or Hidden custom field shaped like a TOTP key as
  text and never offers it to recipe generation: it makes codes from it for the
  `totp` slot, and takes it as the item's TOTP field when the login's own TOTP
  holds no value. A key typed into a page as it is would give the second factor
  away, and a person who keeps a key in a custom field, as Bitwarden lets them,
  means it for codes.

## Allowed sites

Pateat's side is [ADR 0077](adr/0077-allowed-sites.md). The official extension
has no list of the only sites it acts on; it excludes sites one by one. Pateat
adds the list, off by default, as the owner chose for an extension that handles
personal data. A site the list leaves out is paused like an excluded site: no
automatic login there, while a pick in the popup still logs in
([ADR 0062](adr/0062-log-in-again-after-a-logout.md)).

## Vault timeout

Pateat's side is [ADR 0075](adr/0075-vault-lock-and-timeout.md) and
`apps/extension/src/vault/timeout.ts`. Official code is pinned at
[`8246ae9`](https://github.com/bitwarden/clients/tree/8246ae9c9a484a0a69f8b27203034555fb872523).

- Both offer Lock and Log out as the timeout action, and the minute presets, a
  custom number of minutes, On system lock, On browser restart and Never. The
  official browser extension also offers Immediately and does not offer On
  system idle
  ([browser-session-timeout-type.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/key-management/session-timeout/services/browser-session-timeout-type.service.ts#L13-L34)).
  Pateat leaves out Immediately and offers On system idle, both as the owner
  chose on 2026-10-23 (12:44 UTC). It acts on Chrome's `idle` state after the
  official extension's 5-minute detection interval, and on `locked` too
  ([idle.background.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/background/idle.background.ts#L15-L82)).
- The official default is On browser restart
  ([main.background.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/apps/browser/src/background/main.background.ts#L889)).
  Pateat's is Never, so a vault keeps unlocking after a restart as the owner
  required before the setting existed
  ([ADR 0006](adr/0006-atomic-local-vault-cache.md)); an agent's choice, which
  the owner confirmed on 2026-10-23 (20:40 UTC).
- The official extension counts the minutes from the last account activity it
  records
  ([vault-timeout.service.ts](https://github.com/bitwarden/clients/blob/8246ae9c9a484a0a69f8b27203034555fb872523/libs/common/src/key-management/vault-timeout/services/vault-timeout.service.ts#L84-L126)).
  Pateat counts from the last field filled, passkey signed, unlock or sign-in,
  since it has no vault view to be active in.
- The timeout acts on every vault on the device; the official extension sets it
  per account, kept on the device. Pateat's setting is synced with the settings
  profile since 2026-11-02 (owner, 10:14 UTC;
  [ADR 0024](adr/0024-settings-profiles.md)), so every device of the profile
  uses the same timeout, and each counts its time by itself.
- Log out keeps Pateat's encrypted vault cache and forgets only the unlock key
  and the sync sign-in, so the connection and its field settings stay; the
  official logout removes the account from the extension.

## Software keyboards

Accepted by the owner on 2026-10-23
([ADR 0067](adr/0067-software-keyboard-entry.md)).

- The official extension never fills a read-only or disabled field
  ([insert-autofill-content.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/insert-autofill-content.service.ts#L208-L212))
  and has no rule for a page's own keys. Pateat types a read-only field of a
  page with a keypad by pressing the key that shows each character,
  and stops without submitting when a character has no single key or the field
  does not take a press. It does the same in any input that is not read-only,
  with any value, when the page cancelled every key typed into it (owner,
  2026-12-24 and 2026-12-31).
  Such pages would otherwise always be left to the person.

## Chosen characters of a secret

Accepted by the owner on 2026-12-09
([ADR 0091](adr/0091-chosen-characters-of-a-secret.md)).

- The official extension has no rule for a page that asks for a few characters
  of a password at positions it names, such as the 1st, 2nd and 8th; it fills
  whole values only. Pateat reads the positions on the page at fill time, and
  the worker sends the page only the characters at those positions, from the
  item's password or a Hidden field. It fills nothing when the page asks for as
  many characters as the value has, for one past the value's end, or in more
  than 4 inputs; a page that asks for the 1st, 2nd and 3rd characters of a
  longer value gets those three. Such pages would otherwise always be left to
  the person.

## Waits during a fill

Accepted by the owner on 2026-11-03 ([ADR 0082](adr/0082-waits-on-signals.md)).

- The official extension waits a set 20 ms between its fill actions
  ([insert-autofill-content.service.ts](https://github.com/bitwarden/clients/blob/abccf1e342dccba06a3cc635cd4c706defa64a32/apps/browser/src/autofill/services/insert-autofill-content.service.ts)).
  Pateat waits for the page's next rendered frame instead between fields and
  between a split code's digits, and one task on a hidden page. It still waits
  25 ms after each value's characters until a signal can replace that wait.
