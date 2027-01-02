# ADR 0093: Use Recludat in a managed browser

Status: accepted by the owner on 2026-12-20 at 11:35 UTC
("you may implement it in Pateat too"). The
[managed release amendment](#amendment-managed-releases-2026-12-20)
adds a packaging tool. The extension adapter is implemented for
synthetic use with an injected client. The installed extension still uses its
local vault. The [catalog amendment](#amendment-catalog-reuse-2026-12-20)
adds session-only reuse. The
[launch amendment](#amendment-launch-authorization-without-native-messaging-2026-12-23)
removes Native Messaging. The
[service amendment](#amendment-settings-recipes-and-codes-in-a-managed-browser-2026-12-23)
gives a managed browser the ordinary service. The
[identity provider amendment](#amendment-signing-in-through-an-identity-provider-2026-12-24)
lets it sign in through one. The
[agent's account amendment](#amendment-an-agent-names-the-account-2026-12-24)
tells the agent why a sign-in waits and lets it name the account. The
[reads amendment](#amendment-fewer-reads-for-one-login-2026-12-25) leaves out
repeated reads of the vault during a login. The
[passkey amendment](#amendment-autofill-and-related-origin-passkeys-2026-12-26)
answers the two kinds of passkey request that were left to the browser. The
[cards amendment](#amendment-cards-and-identities-2026-12-26) adds cards and
identities to its vault. The
[turns amendment](#amendment-reads-of-several-tabs-take-turns-2026-12-26) lets
several tabs sign in at the same time. The
[verification pages amendment](#amendment-pages-after-the-login-2026-12-30)
fills the pages that a site shows after the login. The
[detail amendment](#amendment-the-agent-learns-which-detail-is-missing-2026-12-30)
names a detail that Pateat cannot fill from the vault. The
[platform authenticator amendment](#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30)
says when a managed browser tells sites that it has one, as every build does
since [ADR 0007](0007-existing-passkey-assertions.md) was amended that day. The
[refusal amendment](#amendment-a-passkey-request-that-is-not-answered-2026-12-30)
tells a page at once that its passkey request is not answered. The
[start amendment](#amendment-fewer-reads-before-a-login-starts-2026-12-30)
leaves out repeated reads while a page is admitted. The
[reuse amendment](#amendment-recludat-reuses-a-provider-read-for-5-seconds-2026-12-31)
lets a login notice a change of the vault up to 5 seconds late. This amends
[ADR 0001](0001-local-login-boundary.md),
[ADR 0007](0007-existing-passkey-assertions.md) and
[ADR 0021](0021-account-choice-outside-settings.md) for the managed backend
only. Amended by [ADR 0094](0094-recludat-packages.md) on 2026-12-20.

Date: 2026-12-20

## Context

A disposable browser should be able to sign in without receiving a vault
master password or a long-lived unlock key. Pateat already decides which item
and field to use for a given document. Splitting that decision between the
extension and another service could hide a competing account, drop an
exclusion or select a passkey by a saved URL instead of its RP ID.

## Decision

Keep the existing local connection. A separately provisioned, trusted Pateat
extension may instead use [Recludat](https://github.com/risu729/recludat).
The owner chose access to the whole connected vault
("basically, a design where Pateat can access everything in the vault is fine").
This supersedes the narrower candidate visibility proposed in
[issue 2142](https://github.com/risu729/pateat/issues/2142). The extension
collects all pages of one catalog before applying its own settings. It can
request values for individual operations. Pages, the browser control service
and the separate Recludat MCP have no access to this client.

Recludat owns initial enrollment, private synchronization, protected keys,
decryption, code generation and signing. The owner unlocks the account in a
separate browser during enrollment. The extension never obtains the master
password, account key, provider tokens, TOTP seeds or passkey private keys
through this adapter. The settings and recipe service remains outside the
vault path.

The owner chose "It may return passkey signatures without confirmation, and
re-entering the master password is not needed either." A selected passkey can
therefore sign without another confirmation. Pateat keeps its existing default
presence and verification flags and honors an explicit stricter setting. Neither
flag proves an interactive ceremony. Managed connections omit the master
password question even for a site with re-prompt enabled. Item choice and field
restrictions still apply.

An agent chose the
[adapter interface](../architecture.md#managed-browser-backend) and its initial
restrictions. The owner has not separately confirmed those details. This
decision authorizes neither live account access nor writes.

### Amendment: Managed releases (2026-12-20)

The owner approved the first release condition at 19:10 UTC ("the recommended
options are fine for the rest. The 0.1.0 release timing too") and the managed
packaging approach at 19:35 UTC ("that is fine. Is everything about the build
decided now?"). Publish the ordinary ZIP with its fixed extension ID and a
separate managed CRX from the same commit and version on one immutable release.
Wait for both builds and their acceptance checks before releasing `v0.1.0`.

Chrome on Linux can install a signed CRX without a store listing. Use a
fresh key for each managed release and discard it after packing. Reuse those
exact bytes on every start. The ID can change on each release, so the managed
build must obtain its settings from the service and its
[launch authorization](#amendment-launch-authorization-without-native-messaging-2026-12-23)
again on each browser start, including after restore. Keep the
ordinary build's device pairing and extension storage separate.

The signing key establishes the CRX's identity for Chrome. Anyone can create
another key. [Lustret](https://github.com/risu729/lustret) must independently
check the release source, tag, revision, pinned digest, signature, extension
ID, version and permissions. Verify a fresh install and an upgrade on a
restored profile, including that an old ID gets no answer.

The release workflow runs the
[packaging tool](../delivery.md#managed-extension-packaging) and attaches the
CRX to the same release as the ZIP. The file names and manifest checks are an
agent's implementation choices. Signing a test
extension does not authorize a managed host or a grant change.

### Amendment: Launch authorization without Native Messaging (2026-12-23)

The owner chose at 13:26 UTC not to use Native Messaging ("do not use it (the
12/16 proposal)"). The managed extension sends its requests to the
[Lustret](https://github.com/risu729/lustret) Worker itself, and the Worker
decides whether to answer. It takes the container and the browser launch from
what its own side attached to the connection, never from the request, and checks
that the request's origin is the ID of the managed release it installed. The
managed build therefore requests no `nativeMessaging` permission and has no
grant to redeem. The
[service amendment](#amendment-settings-recipes-and-codes-in-a-managed-browser-2026-12-23)
says how it reaches the settings service.

An origin does not authenticate a process. Another program in the container, or
an extension that can rewrite request headers, can send the same one. The design
relies on the fixed guest image and its fixed set of extensions. Revisit it
before adding a strongly privileged extension or letting arbitrary programs run
in the guest.

### Amendment: Settings, recipes and codes in a managed browser (2026-12-23)

At 21:21 UTC the owner chose that Pateat in Lustret's browser does the same as
in ordinary Chrome ("the same as the usual Chrome"). It reads and writes
settings and recipes, fills codes sent by mail and SMS, and may have a new site
analysed at the owner's cost. The owner chose this knowing that whoever takes
over Lustret gets both the passwords and the codes. The two rejected options
were to leave codes to the agent, and to only read settings and recipes.

The managed extension sends these requests to the Lustret Worker, as it does for
the vault. After the same launch checks, Lustret forwards them to the
`ManagedBrowser` entrypoint of `pateat-api` over a Service Binding
([API](../../services/api/README.md#managedbrowser)). No device token enters the
guest. An agent chose these details:

- The optional secret `LUSTRET_OWNER_ID` names the owner. Unset, the entrypoint
  answers nothing.
- Since 2026-12-25 the entrypoint identifies the calling Worker by the OIDC
  token that Cloudflare signs for it, and answers only `LUSTRET_WORKER_ID`.
- All managed browsers of the owner share one device, labelled `Lustret`. The
  owner sees it on the management page, can move it to another settings profile
  and can revoke it there. Revoking it stops every managed browser, and no
  request creates it again.
- A browser cannot revoke that device itself. Every other device route is the
  same as for an ordinary device.
- The per-minute request limit counts managed browsers apart from the owner's
  other devices. The spend stops of the owner apply to both together.

### Amendment: Signing in through an identity provider (2026-12-24)

The owner's choice above, that Pateat in Lustret's browser does the same as in
ordinary Chrome, covers signing in through an identity provider
([ADR 0026](0026-sign-in-through-identity-providers.md),
[ADR 0085](0085-one-item-for-native-and-sso-login.md)). An agent chose these
details:

- The extension asks Recludat for the text of the site item's allowed `SSO`
  fields, and compares usernames itself. The text and the usernames reach
  neither the service nor a page, except where the ordinary flow already gives
  the page a username. It never asks for a field the settings exclude.
- These reads are not tied to a page, unlike every other read. One flow compares
  both accounts while its tab is at either site, and neither account matches the
  other's page. Each read still checks for a ready launch, the same registration
  and the exact catalog it was chosen from. The flow checks its page, settings
  and both items before and after.
- A URL names an origin, so besides the site item's own username the extension
  asks only for those of items that have this origin among their URIs or a URI
  rule it cannot evaluate, such as a regular expression. A vault with hundreds
  of such rules can exceed the read's 15 seconds, and then nothing is used.
- A label names no account. Without a mapping saved in ordinary Chrome, which
  syncs with the settings, no username is read. The method then waits for a
  choice nobody makes, for at most ten minutes.
- An item with the wanted username and origin and an excluded `SSO` field leaves
  the search without an answer, even beside another match. The field could hold
  a URL, which rules the account out, and is not read to find out. Ordinary
  Chrome reads it locally. A saved mapping to another account still works.
- Recludat's digest of an item's custom fields and the item's revision stand for
  the encrypted item in the check that a running flow's item has not changed.

### Amendment: An agent names the account (2026-12-24)

Nobody opens the popup of a managed browser, so a sign-in that several accounts
match stopped without anyone knowing. The owner chose at 23:29 UTC that the
agent driving the browser passes the vault item's ID ("pass it by the item's
ID"), and asked at 23:30 UTC that nothing has to be named at first and that the
agent learns when a sign-in stops because several accounts match. This applies
to the managed build only. Ordinary Chrome keeps the popup.

The extension tells the browser's host why a tab waits, with the ID, name and
username of each matching item. The host gives that to the agent, so names and
usernames of matching items now leave the extension without a page showing
them. Passwords, codes and other fields do not. The agent names one of the IDs
for its browser, and Pateat asks the host for the named IDs whenever a login
page chooses its account. The requests are in the
[wire table](../architecture.md#managed-catalog-sessions). An agent chose these
details:

- Nothing is written into a page. A site could read it there, or offer an
  account of its own choosing.
- A named item that matches the page comes before the saved default and before
  an account the page names. It applies to this browser only. No default and no
  binding is saved from it.
- Several named items that match stop the sign-in, which then lists only those.
  An ID that this browser may not use, or that the vault does not hold, stops
  every new sign-in, also where a default is saved or no item matches. So
  another account never signs in instead of a mistyped one. A named item that
  belongs to another site changes nothing.
- A login keeps the account it started with. Naming another one, or a host that
  stops answering, does not end it. Without an answer no new login starts.
- A passkey request without a login is answered only with a named item's passkey
  once a named item matches the site. One that stops because several match is
  not reported to the agent.
- After a rejected password, a stopped login or two sign-ins in ten minutes, and
  on a paused site, the agent learns the reason but cannot start the login by
  naming an account. Where the password was refused on an earlier visit
  ([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-a-refused-password-is-not-sent-again)),
  naming another account of the site starts that one's login.
- Naming an account neither signs another one out nor chooses the account at an
  identity provider.

A list on a web page, from which any browser agent could choose, was rejected.
The page could not tell which agent a waiting tab belongs to, and an agent's
click there can be refused as a sign-in of its own.

The rule that a saved default is used where no account is named was replaced by
[a later amendment](#amendment-the-agent-learns-how-a-login-ended-2026-12-26).

### Amendment: Fewer reads for one login (2026-12-25)

A login in Lustret's browser took 53 seconds where ordinary Chrome took 5
([issue 2426](https://github.com/risu729/pateat/issues/2426)). Recludat reads
the whole vault from the provider for each request, in about two seconds, and
the extension made 20 such requests to fill a password and press a button. Four
of the five for each value asked only whether the vault was still the same,
which the fifth, the request for the value, checks as well. An agent chose these
details, which keep the check that a value belongs to the current vault:

- A value is read by one request. It names the revision of the catalog that the
  item was chosen from, and Recludat answers only while that revision is
  current. This holds for the connection that answers. Any other enabled
  connection is still asked before and after.
- A login checks its settings, page and account four times for each step. The
  two checks before the step's intent authorize nothing, so they use the vault
  metadata of the last read with the current settings. The other two, before the
  step's values are read and before it goes to the page, still read the vault. A
  [later amendment](#amendment-one-read-for-each-step-2026-12-30) uses that
  metadata for some of them.
  A sign-in through an identity provider checks its scope with a new read at all
  four, so it saves less.
- A login also checks its settings, page and account each time it reads its
  page, again and again while it waits. Those checks use the metadata of the
  last read too. Each used to be a request in the one queue of the connection,
  so a waiting login delayed every other request, such as a passkey signature in
  the same tab. In a test with two seconds for each request and another login
  that keeps reading, the signature ran out of time before this amendment.
  Asking for it with one request already lets it finish, after 18 seconds, and
  without the other reads it takes 8. This is the likely cause of a GitHub
  sign-in that stayed on its page
  ([issue 2437](https://github.com/risu729/pateat/issues/2437)).
- The metadata of the last read counts for 30 seconds. Then the next such check
  reads the vault again, so a login that waits minutes for a person still ends
  when its item is removed or its account is revoked.
- An item that was changed, or an account that was revoked, in those 30 seconds
  now stops the login at the next step's third check instead of the first or
  second. Since
  [a later amendment](#amendment-one-read-for-each-step-2026-12-30) that is the
  check before the step goes to its page, or the request for a fill's value. A
  login that has no step left may go on for that long. It compares the page with
  the username that it read before, and it records a sign-in that the page
  shows. It gets no new value of the changed vault.
- Lists of accounts to choose from are read again before they are shown, as the
  [catalog amendment](#amendment-catalog-reuse-2026-12-20) requires.

The same login now makes 7 requests. Reusing an answer for a second or two would
save more. It was rejected, because a login could then use an account that was
revoked just before.

## Consequences

Anyone controlling this extension, its privileged relay or the decrypting
Worker may be able to access the entire enrolled vault. Paged reads reduce
transfer size. They confer no isolation. A page can read values filled into
its own DOM. The permission to use passkeys for sign-in grants no permission
to modify vault items.

Require authenticated transport, verified caller binding, complete sync,
revocation checks and a review of the packaged extension before enabling a
managed browser. Service failure stops remote use. Never fall back to a local
connection or another account to complete an operation. See the
[remaining acceptance checks](../plan.md#phase-4-issues-and-work-as-needed).

### Amendment: Autofill and related-origin passkeys (2026-12-26)

The owner's choice of 2026-12-23, that Pateat in Lustret's browser does the same
as in ordinary Chrome, also covers a `conditional` request, as of a passkey
autofill ([ADR 0034](0034-answer-page-passkey-requests.md)), and one for another
site's RP ID ([ADR 0084](0084-passkeys-of-related-origins.md)). Until now both
went to the browser, which has no passkey. An agent chose these details:

- The rules are those of ordinary Chrome. A conditional request waits for the
  login of its page, or is answered with the one passkey that it names itself.
- The extension reads the RP's list of related origins, not Recludat. It names
  the RP ID in `relatedRpId` beside the page's origin, and only where the page
  may not use that ID anyway. Recludat refuses such a request without the name.
- Recludat does not check the list itself. It already relies on the extension
  for the page's origin, so a false list would give an extension that lies
  nothing it could not get by naming the RP's own origin.

### Amendment: Usernames on pages an item does not match (2026-12-26)

The extension compared or hid a username only while its item matched the page's
URL. Ordinary Chrome has no such limit. In Lustret's browser a login could end
on another host of the site that its item did not match, after a step such as an
identifier's "Next". It was then neither recognized by the username that the
page shows nor sent for a judgement. A frame was not sent for a recipe when
another item matched only the frame. The owner's choice of 2026-12-23, that both
browsers do the same, covers this too. An agent chose these details:

- The login runtime alone chooses whose username it reads, by the same rules in
  both browsers. The vault source no longer matches those items with the page.
  It still checks the launch, the registration, the settings, the exact catalog
  and that the page stays the same.
- The username of a login's own account can now reach the content script of a
  page on another origin of the same site, for the same comparison as in
  ordinary Chrome. That of an item that matches only a frame's URL can reach
  that frame's content script. No password or code is released this way.
- Recludat never knew the page of such a read, so nothing changes there.

### Amendment: Cards and identities (2026-12-26)

The managed vault held only logins. A login step that asked for the last digits
of a phone number, a birth date or a card's security code stopped, and so did a
card verification form after a login. Ordinary Chrome fills these. The owner
chose at 07:22 UTC that Lustret's Pateat also gets cards and identities, knowing
that whoever takes over Lustret can then read the card numbers. An agent chose
these details:

- Recludat releases a card's six fields, an identity's phone number and the
  custom fields of both. Pateat fills nothing else of an identity. The owner was
  not asked about secure notes, so the managed vault holds none.
- The catalog names which of these fields hold a value. An older Recludat does
  not. Its cards and identities are left out, as an empty field could not be
  told from a filled one.
- The runtime chooses the item by the rules of ADR 0035 and ADR 0061, and the
  vault source does not match it with the page, as cards and identities have no
  saved URI. It still checks the launch, the registration, the settings, the
  exact catalog and that the page stays the same. Such a read never gives a
  login's username, password or code.
- For a login, the managed browser ignores Bitwarden's re-prompt. For a card or
  an identity it does not: such an item gives nothing where Pateat asks for the
  master password, as nobody can type it there.
- Values that are filled can be read by the agent that controls the browser, as
  a filled username can.
- Payment forms are not filled there for now. The owner decided at 08:27 UTC
  that cards and identities first serve logins only, and that payment forms
  follow later.

### Amendment: The agent learns how a login ended (2026-12-26)

The agent of a managed browser learned about a login only while it waited for an
account. One that ended with `retry-limit`, or a sign-in form that no login
started on, left the agent waiting for nothing. A saved default was also used
without a word where several items matched, so an agent that forgot to name the
account signed in with another one. The owner called both a problem at 13:59
UTC, and at 14:08 UTC approved the following for the managed build:

- The extension also tells the host that a login runs, why it failed and why
  none started. It says nothing after a sign-in or on a page without a sign-in
  form. The owner's concern was that more answers would bring the agent useless
  ones, so only what changes its next step is sent. The states are in the
  [wire table](../architecture.md#managed-catalog-sessions).
- Several matching items stop a login that starts without a named account, also
  where a default is saved. The agent sees the default marked and first, and
  names it itself if the request points to no other account.

The owner had first suggested a popup in the page. A site could read it there,
so the browser's host shows the reasons on its own page instead.

An agent chose these details:

- A login that goes on keeps its account: on later pages, after its site was
  asked to switch accounts, on a site's next origin, and at an identity
  provider.
- If the matching items cannot be listed, the default is used as before.
  Otherwise one item whose URI cannot be evaluated would stop every site with a
  default.
- An account that the page itself shows still picks one of several items where
  no default is saved. It is the account this browser last used there.
- A tab that asks after a rejected or stopped login is not filled with the
  default where several items match.
- An identity provider's own login says only that it waits for a person. The
  site's sign-in says how both ended.
- On a page that shows no sign-in form but an identity provider's button that
  the login would press, several matching items stop the login too.
- Why a login failed or never started outlives a restart of the service worker,
  as the page does not say it again.
- A passkey request without a login still uses the default. Such a request
  comes from the agent's own click.
- A result that nobody can tell is no failure. The agent sees the page. A
  sign-in form or an error page that answers the login is one.
- A `reason` is a code of the log. It holds no text of a page, no username and
  no item name.
- `no-recipe-on-path` says after a colon why the page was not sent for a recipe,
  as `no-recipe-on-path:no-vault-match:no-item` (2026-12-30,
  [ADR 0066](0066-problem-lines-sent-to-the-service.md#amendment-why-a-page-without-a-recipe-was-not-sent-2026-12-30)).
- `reset-code-stopped` says after a colon why a page that resets a password got
  no code of an authenticator app (2027-01-02,
  [ADR 0035](0035-page-kinds-per-site.md#amendment-2027-01-02-the-code-of-an-app-on-a-page-that-resets-a-password)).
  It replaces a `failed`, as the reset is not the login that failed before it.
- A page whose address the model is already asked about counts as running
  (2026-12-29). A Slack workspace's password page was loaded again just before
  its recipe came. The agent was told `no-recipe-on-path` and left, though the
  login starts by itself once the recipe is there. The page now also hears
  another answer. It counts before it says that a form shows, as it says so
  after 10 seconds or, on a site without any recipe, never. Only a request of
  the same service worker counts, as nobody tells the answer to an earlier one.
- Another page withdraws `failed`. On one that showed the site's signed-in
  marker before the login, a login that is still watched tells it again about 3
  seconds later (2026-12-30,
  [issue 2564](https://github.com/risu729/pateat/issues/2564)): some sites show
  their sign-out link to everyone, so nothing says that the login went through.
  `failure-shown` is told again at once, on any page. The rule is in
  [ADR 0029](0029-local-sign-in-state.md#amendment-a-marker-the-page-showed-before-the-login-2026-12-30).

### Amendment: Reads of several tabs take turns (2026-12-26)

An agent opened about ten sites at the same time in Lustret's browser, and the
logins on several of them ended without a value typed
([issue 2486](https://github.com/risu729/pateat/issues/2486)). Recludat
answers one request at a time, in about two seconds or more. A read's 15 seconds
began when it was asked for, so they passed while the reads of the other tabs
ran. A read that ran out of time also dropped the metadata that the other tabs
used, and each of their checks then became a request too. The log shows logins
that waited three times 15 seconds for one value and then ended `retry-limit`.
An agent chose these details:

- The reads of all tabs and connections stand in one queue. The 15 seconds of a
  read begin with its turn.
- A tab that asks for the settings with the metadata no longer holds the queue
  of the settings store while the metadata is read. Before, no two tabs could
  share a read of it. A save of the settings still holds that queue until it has
  the metadata, which can take a few reads. The reads therefore take the stored
  settings outside of it, or both queues would wait for each other. Settings
  that were written while the metadata was read are checked with a new read of
  it.
- Reads of the metadata and those of a passkey request take turns with all other
  reads while both wait. A login that already has its values reads the metadata
  once more before it types them, and then waits for one other value at most,
  and for the passkey requests that came before it.
- A passkey request that ends while its read waits leaves the queue.
- An authenticator app's code is the last value that a step reads, after a
  password in the same form and the username that the page is compared with. A
  code that is 15 seconds old by the time of the last check is not typed. The
  fill is tried again with a new one. This and the next two points hold in every
  build.
- The 15 seconds of a step's operation start again after the check that follows
  its intent. The click that submits a typed one-time code is the exception, as
  before ([ADR 0027](0027-per-account-login-routes.md)). When that check
  takes longer, the click is not sent and the login only watches the page.
- After the last check the page has 15 seconds of its own to ask whether the
  step still holds and to do it, as before
  ([ADR 0026](0026-sign-in-through-identity-providers.md)). A slow answer can
  thus leave a code almost 30 seconds old when it is typed. A limit from the
  read of the code would fail more logins of a slow vault, so there is none.

Each value is still a request of its own, so eight logins at the same time still
take longer than one. A page asks once more, within the 15 seconds of its step,
whether the step still holds, so reads that take more than about five seconds
each can still end a login. Recludat could answer several waiting requests from
one read of the vault. That changes what a request proves, so it is left for its
own decision.

### Amendment: Pages after the login (2026-12-30)

A page that asks for a password again after the login
([ADR 0035](0035-page-kinds-per-site.md)) was never filled in Lustret's browser
([issue 2562](https://github.com/risu729/pateat/issues/2562)). The vault source
answers only a read that names its page, and only the steps of a running login,
a code on another origin of its site and a card's fill did. The username that a
sent code's recipient is compared with after the login was refused in the same
way, so such a code was not typed either. The owner's choice of 2026-12-23, that
both browsers do the same, covers these pages. An agent chose these details:

- Both reads name the page that is filled. It counts only while the fill still
  holds and the tab still shows the same document. For a sent code, that is
  while the page still shows the code's field. The source checks this as for a
  login, and also that the item matches the page and the settings allow the
  field. A read without a page is still refused.
- A login's read carries the login's ID. Here it carries the attempt ID that the
  fill's operation has. That one is a constant for a fill in a tab without
  Pateat's login, for the account that the page shows or for its only matching
  account. The source only checks that it stays the same during the read, which
  is bound to the page. Recludat never gets it.
- A verification page's fill read the vault anew at each check of its settings,
  page and account: nine times before the first value, four times after the last
  one, and eight times whenever the page asked whether it may go on. The page
  asks twice, on receipt and just before it types, so 16 times. With two seconds
  for each, the fill's 15 seconds were over before the page had its first
  answer. Now it reads the vault six times: for the announcement, for its
  account, before the values, after them and at each of the page's two
  questions. A check right after one of these reads uses the metadata that it
  returned, with the current settings, as in the
  [reads amendment](#amendment-fewer-reads-for-one-login-2026-12-25). A form
  that submits to another origin costs one more, as the page also asks about
  that destination.
- The fill's 15 seconds start when its values go to the page and no longer when
  the first one is asked for, as for a login's step. This holds in every build.
- A page is filled at most once, and that is recorded before its values are
  read. A read that runs out of time would leave the page empty for good.
  Nothing went to the page yet, so the fill makes that read once more while the
  page stays. A second one that runs out of time, or a read that fails, still
  ends the fill.
- The shape of a custom field that is offered for a new recipe is still not
  read. The recipe is asked for without it.

### Amendment: The agent learns which detail is missing (2026-12-30)

A page of a login asked for the last four digits of the phone number, and Pateat
could not fill them from the vault
([issue 2545](https://github.com/risu729/pateat/issues/2545)). The agent was
told `challenge`, for which it waits a minute, though nobody would answer. The
owner's rule that only what changes the agent's next step is sent
([above](#amendment-the-agent-learns-how-a-login-ended-2026-12-26)) asks for
more here. For any reason other than `challenge`, Lustret tells its agent to
hand over to the person, who can answer the page at once. The agent does not
type the detail, which may be a secret such as a PIN. An agent chose these
details:

- The state stays `running`, since the login is watched and signs in once the
  page is answered. The reason is `detail-unlinked:phone-last-4`, with the
  detail's name of
  [ADR 0061](0061-personal-details-during-a-login.md#the-values-pateat-knows).
  A page that takes one of several details names them all, joined with dots, as
  `detail-unlinked:birth-date.phone-last-4`. One of them is enough.
- It is sent for every kind of detail, when the login finds that Pateat cannot
  fill it from the vault. A field may still hold it, as when two fields give
  different numbers or no link to it is confirmed. The `challenge` that ends the
  same page's handling does not replace it.
- Since
  [ADR 0061's amendment](0061-personal-details-during-a-login.md#amendment-2026-12-30-a-secret-answer-and-a-whole-phone-number-without-a-link)
  of the same day, the agent is told the same when Pateat did send a value and
  the page asks again, or when no input takes the value. A secret question's
  answer and a whole phone number are sent once, so they often end so
  (`detail-unlinked:secret-answer`, `detail-unlinked:phone-number`).
- It is withdrawn once the login goes on, fails or signs in, or the tab shows
  another page. It outlives a restart of the service worker, as the watched
  login does not look for the detail again.
- It names kinds of detail only, never a value, an item or a field.
- Since 2026-12-31 the same reason is sent for a page after the login that asks
  only for the birth date
  ([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-31-a-page-that-asks-only-for-the-birth-date)),
  when no field gives one that Pateat may use, or the site refused the one that
  was submitted: the same page showed again, an error, or the sign-in page. No
  login runs then, so the state is `not_started`, and another page withdraws the
  notice.

### Amendment: A platform authenticator for sites that ask for one (2026-12-30)

Chrome in Lustret's container has no platform authenticator, so
`accounts.qantas.com` hid its passkey button
([issue 2555](https://github.com/risu729/pateat/issues/2555)). Every build now
tells the sites whose passkey requests it takes that there is one. The owner's
choice, the rules and the risks are in
[ADR 0007](0007-existing-passkey-assertions.md#amendment-a-platform-authenticator-for-sites-that-ask-for-one-2026-12-30).
An agent chose what differs in the managed build, not confirmed by the owner:

- Instead of a vault on the device, the answer needs synced settings that can be
  read and a connection the service has not revoked. The first page after a
  browser start waits for the settings sync, and gets the browser's answer after
  15 seconds.
- A managed browser has no chooser to ask with, so the browser's answer stays on
  every paused or excluded site. After repeated logins (the relogin guard) and
  on a site that asks for the account every time, the answer is true, although a
  press outside a login is then refused at once
  ([below](#amendment-a-passkey-request-that-is-not-answered-2026-12-30)).
- When a site offers to create a passkey, the browser has no authenticator for
  it, so an agent has to decline the offer. A site that insists stops there.

### Amendment: A passkey request that is not answered (2026-12-30)

A request that Pateat does not answer went to the browser. A managed browser has
no passkey and nobody at its dialog, so the page waited for good
([issue 2561](https://github.com/risu729/pateat/issues/2561)). The owner decided
on 2026-12-30 when a passkey asked again after the login is answered
([ADR 0035](0035-page-kinds-per-site.md#amendment-2026-12-30-a-passkey-asked-again-after-the-login)).
For the others an agent chose:

- The page gets `NotAllowedError` at once, as when a person closes the dialog.
  Sites handle that error, and the agent sees the page's own next step, such as
  another way to sign in.
- It covers every request outside conditional mediation that the bridge reads,
  also one to sign in and one ended by a changed setting. None of them could be
  answered later.
- A request that never reaches Pateat's passkey runtime still goes to the
  browser: one from a frame, one made through
  `CredentialsContainer.prototype.get`, and one the bridge cannot read, such as
  one that is too large. Its page can still wait for good.
- A `conditional` request still goes to the browser. It waits for a choice in a
  field and holds nothing up, and some sites show an error when it fails.
- The log keeps the reason beside the outcome `not-allowed`. The page never
  learns it.

### Amendment: Fewer reads before a login starts (2026-12-30)

A MyJCB login in Lustret's browser typed its first value after 29 seconds
([issue 2563](https://github.com/risu729/pateat/issues/2563)). Recludat had read
the whole vault ten times by then, one after another. A page announces itself
when it opens and again when its form is ready, and most of the reads only
looked something up for one of these announcements. An agent chose these
details, which follow the
[reads amendment](#amendment-fewer-reads-for-one-login-2026-12-25):

- These look-ups use the metadata of a read that began after the document
  announced itself, at most 30 seconds old: whether the account signs in without
  an identity provider, and whether the page may ask for a code. A page opened
  after a change of the vault is thus looked up in the changed vault.
- Whether the item holds a passkey for the site is looked up in the metadata of
  the last read, right after the admission's own. Signing still reads the vault
  before and after, which
  [a later amendment](#amendment-one-read-for-a-passkey-signature-2026-12-30)
  changed.
- Registering a wait for a code needs only the settings, so it reads no vault
  while metadata is held.
- The login's start still reads the vault, and so do the two checks of each step
  after its intent, which
  [a later amendment](#amendment-one-read-for-each-step-2026-12-30) changed. So
  does everything that is shown or pressed: an item with an SSO method, a list
  of accounts and a refusal are decided again from a new read. A page that is
  sent for a recipe is matched with a new read too.

In a test with two sign-in items and about two seconds for each read, the reads
before the first value fell from nine to four, and the whole login took 25
seconds instead of 38.

A change of the vault while the page is open can be missed for up to 30 seconds
when the page announces itself again. An SSO method that the item gets is then
not offered, and the login goes on with the password. A second matching account
is then not listed on a page that starts no login. The login's start finds the
accounts in a new read, as before, so it never takes one of two that match.
Loading the page again shows the change.

### Amendment: One read for each step (2026-12-30)

A login in Lustret's browser still took 21 to 26 seconds on December 30
([issue 2593](https://github.com/risu729/pateat/issues/2593)), and most of that
was the vault: 10 to 15 reads, one after another, of 1.3 to 2 seconds each.
Every step read the vault three times: after its intent, before it went to the
page, and when the page asked at once whether it may run it. An agent chose
these details. They change the
[reads amendment](#amendment-fewer-reads-for-one-login-2026-12-25) and keep what
it protects: no value of a changed vault is used, and the vault is read anew
just before a step goes to its page.

- After the intent of a step, the login uses the metadata of the last read, at
  most 30 seconds old. The request for a fill's value names that metadata's
  revision, and Recludat reads the vault for it and refuses when the vault has
  changed.
- The read before a step goes to its page stays for every step.
- The page's first question about the step uses that read, if it comes within a
  second and the settings, the page and the account still allow the step. A
  later question reads the vault anew, such as the second one on a page that
  Pateat fills without submitting.
- A press that is compared with the item's username, and one on a list of
  accounts, still read the vault after their intent. They get no second try, so
  a vault that changed a while ago must not stop them.

This is not the rejected reuse for a second or two. The page used to ask
milliseconds after the read before delivery had ended. What is lost is a change
of the vault between those two reads. The step then runs, as it did for a change
that came just after the second read. A page that is slow to ask adds up to one
second to that time. A change of the settings is still seen at the page's
question.

When the vault changed since the last read, a fill is now refused its value and
tried again with the new vault. That uses one of the login's two retries, where
the read after the intent used to notice the change first. After a retry, the
login reads the vault after the intent of each fill again, so this costs one
retry at most.

In the test of a password page with one press, a login used to read the vault's
metadata seven times: at its start and three times for each of the two steps. It
now reads it three times. The requests for the two values stay as they were.

### Amendment: One read for a passkey signature (2026-12-30)

After the amendment above, a MyJCB login with a passkey still took 25 seconds in
Lustret's browser and read the vault 12 times beside the signature
([issue 2593](https://github.com/risu729/pateat/issues/2593)). The extension
read it just before and just after Recludat signed. The request for a signature
names the revision that the passkey was chosen from. Recludat reads the vault
for it, refuses when the vault has changed, and checks once more before it
answers that the account is still enrolled with that revision. An agent chose
these details:

- The checks around a signature, and the one before the usernames of passkeys
  are read, use the metadata of the last read, at most 30 seconds old, with the
  current settings.
- The passkeys that fit a request are still looked up in a new read.
- A login that answers its page's own request checks once with a new read
  before the answer, after its intent. The check before the intent uses the
  metadata of the last read, as for any other step.
- Whether the site asks for an account every time depends on the settings and on
  the accounts picked in this browser session, not on the vault, so this check
  reads no vault while metadata is held.

When the vault changes between the look-up and Recludat's read, Recludat refuses
the signature. As with the refused check before, that request gets no signature
and is not tried again. The next request reads the vault anew. A change in the
second or so after Recludat's read no longer withdraws the signature. The
removed read after the signature could still see it. An account revoked at
Recludat meanwhile still gets none.

### Amendment: Recludat reuses a provider read for 5 seconds (2026-12-31)

A login still took about 20 seconds in Lustret's browser, and most of the rest
was Recludat reading the account from the provider for each request
([issue 2593](https://github.com/risu729/pateat/issues/2593)). On December 31 at
04:35 UTC the owner chose that Recludat uses such a read again for 5 seconds
from its start, knowing that a login then notices a change of the vault up to 5
seconds late.

The extension asks as often as before. Where the amendments above say that the
vault is read anew, the managed browser can now get the state of up to 5 seconds
earlier. That applies to an edit in another Bitwarden client. A change made
through Recludat and a revocation of the enrollment are still seen at once,
because Recludat confirms its own stored state every time
([Recludat's design](https://github.com/risu729/recludat/blob/main/docs/design.md#one-provider-read-for-5-seconds)).
The ordinary extension, which holds its own vault, does not change.

### Amendment: Catalog reuse (2026-12-20)

The owner approved reuse at 20:02 UTC ("Yes, that sounds good.").
Keep a complete, verified metadata catalog in trusted extension memory per
connection and launch. Recheck freshness and revocation on every choice,
including a default, a sole candidate or no match. Fetch all pages on first
use and after a change. Preserve Pateat's existing URL matching and selection
rules. A server-side site search could omit alternatives or credentials
without saved URIs.

The [session adapter](../architecture.md#managed-catalog-sessions) implements
this for an injected connection. It never caches released values or signatures.
Reusing one catalog saves page transfers while keeping a complete list in
memory until invalidation or shutdown. The authenticated host and checks
across all enabled connections remain prerequisites for activation.

## Alternatives

- Provision a local Bitwarden session in every disposable browser. That
  places provider credentials and a reusable unlock key in that environment.
- Ask a server to select items per URL. That duplicates the extension's
  device policy and changes the information available to account selection.
- Send private keys to the extension for signing. Keeping signing in the
  Vault lets the extension operate without those keys and confines each
  request to a WebAuthn assertion.

## Amendment: Managed client package (2026-12-20)

[ADR 0094](0094-recludat-packages.md) adds a factory that composes the
adapter with Recludat's packaged client. The separate managed host must
supply an authenticated exchange. The same authorization and acceptance
conditions apply.
