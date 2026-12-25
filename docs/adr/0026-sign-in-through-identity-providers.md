# ADR 0026: Signing in to a site through an identity provider

Status: accepted by the owner on 2026-10-11 (12:20 UTC) as policy; the scoped
coordinator is implemented and checked with synthetic packaged fixtures,
following account choice and the local discovery / declarative generation
foundations
([2026-11-12 amendment](#amendment-2026-11-12-declarative-sso-entry-generation)).
The owner initially set it as low priority; the current implementation is
described in the
[coordinator note](#implementation-2026-11-12-scoped-coordinator).
Builds on [ADR 0022](0022-login-attempts-per-tab-and-origin.md). Amended on
2026-10-11 by [ADR 0027](0027-per-account-login-routes.md): SSO is one of a
recipe's start-page routes, chosen after a passkey route and before a password
route. Amended on 2026-10-12 by [ADR 0033](0033-no-site-specific-features.md)
(owner, 13:46 UTC): no fixed list of identity providers or of their pages; the
IdP's origin comes from the item and its pages are handled as any site's.
Amended on 2026-11-07 by [ADR 0085](0085-one-item-for-native-and-sso-login.md)
(owner, 12:51 UTC;
[amendment](#amendment-2026-11-07-one-item-for-password-and-sso)). Amended on
2026-11-18 by an agent, its waiting rule approved by the owner on 2026-11-19
(01:37 UTC): the IdP's own login is logged and goes on past its submit
([amendment](#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit)).
Amended on 2026-11-20 by an agent: the RP return waits for the RP's own evidence
and the IdP's login ends with its true state
([amendment](#amendment-2026-11-20-the-rp-return-waits-for-the-rps-evidence)),
and a return to another origin of the RP's site completes on that origin's
evidence
([amendment](#amendment-2026-11-20-a-return-to-another-origin-of-the-rps-site)).
Amended on 2026-11-28 by the owner's decision (07:42 UTC,
[amendment](#amendment-2026-11-28-an-identifier-page-before-the-idp-entry),
[#1847](https://github.com/risu729/pateat/issues/1847)): a URL-form SSO item
types its Username on a site's page that asks for an identifier alone before the
IdP's entry, and that page's recipe may be generated for it. Amended on
2026-11-29 by an agent
([amendment](#amendment-2026-11-29-a-return-on-another-site-the-rp-item-matches)):
a return may land on another site that the RP item matches. Amended on
2026-11-30 by an agent
([amendment](#amendment-2026-11-30-one-scope-check-per-idp-policy-check)): an
IdP hop's login checks its flow's scope once per policy check. Amended on
2026-12-05 by an agent
([amendment](#amendment-2026-12-05-a-pressed-idp-step-shown-again)): a finite
IdP step the flow pressed, shown again before its page moves on, waits. Amended
on 2026-12-25 by the owner's decision (02:45 UTC,
[amendment](#amendment-2026-12-25-a-sign-in-link-that-opens-a-new-tab),
[#2262](https://github.com/risu729/pateat/issues/2262)): a sign-in link beside a
login form may be an SSO entry though it opens a new tab, and its page is opened
in the same tab. Amended on 2026-12-25 by an agent
([amendment](#amendment-2026-12-25-an-idp-page-still-rendering-its-form),
[#2262](https://github.com/risu729/pateat/issues/2262)): before the IdP's own
login began, a page that shows controls but no sign-in form yet is read again
for up to 10 seconds before it ends the flow. Amended on 2026-12-25 by an agent
([amendment](#amendment-2026-12-25-a-late-announcement-with-the-next-pages-url),
[#2329](https://github.com/risu729/pateat/issues/2329)): a page announced late,
with the next page's URL, ends nothing once that next page announced. Amended on
2026-12-25 by an agent
([amendment](#amendment-2026-12-25-a-return-page-that-stays-and-proves-nothing),
[#2374](https://github.com/risu729/pateat/issues/2374)): an RP page that stays
after an IdP that showed no page ends the flow as an unconfirmed sign-in.
Researched from public documentation only; no real site or account has been
used.

Date: 2026-10-11

## Context

Many sites offer "Continue with Google" or "Sign in with Microsoft" instead of,
or next to, their own password form. The owner wants Pateat, on such a site's
login page, to press the entry the owner uses for that site and to carry on
through the identity provider (IdP), without granting anything new.

Today Pateat cannot do this. A recipe needs at least one slot and one step
(`loginRecipeSchema` in `packages/contracts/src/login.ts`), and neither
`siteDefaults` nor a vault item can say "this site signs in with Google". Links
are clicked only as a recipe's `accountSwitch`. An IdP page that is the first
login of its tab, such as a popup, already works like any other site with its
own recipe and vault item.

Public documentation of Google, Microsoft, GitHub, Okta, Auth0, Keycloak, LINE,
Apple and Yahoo! JAPAN shows:

- With an existing grant and session most IdPs return to the site without any
  page. Pages that do appear are account choosers (Google "Choose an account",
  Microsoft "Pick an account"), "Stay signed in?" (Microsoft, Okta), LINE's
  "次のアカウントでログイン" and Apple's Face ID or password check, which is
  operating system UI.
- A site can force the permission page on every sign-in with `prompt=consent`;
  it then looks the same as a first grant.
- Some sites create an account on the first return without any page, such as a
  Slack workspace whose admin set up Google Workspace sign-in.
- A content script's click carries no user activation, so SSO buttons that open
  a popup, Google's button inside its iframe, One Tap and FedCM (Chrome's own
  dialog) are out of reach (expected; not checked in Chrome).

## Decision

The owner chose, on 2026-10-11:

- **The per-site choice lives in Bitwarden.** The site gets its own item with an
  empty password, the IdP account as its username and a text or hidden custom
  field named `SSO` holding the IdP's origin:

  | Item          | URI                           | Username            | Password | Custom field                          |
  | ------------- | ----------------------------- | ------------------- | -------- | ------------------------------------- |
  | Notion        | `https://www.notion.so`       | `taro@gmail.com`    | empty    | `SSO` = `https://accounts.google.com` |
  | Google (taro) | `https://accounts.google.com` | `taro@gmail.com`    | set      | none                                  |
  | Google (work) | `https://accounts.google.com` | `taro@corp.example` | set      | none                                  |

  The IdP item used is the one matching the IdP's origin whose username equals
  the site item's username, ignoring surrounding spaces and letter case. None or
  several stop the login. The IdP origin's `siteDefaults` entry is neither used
  nor saved by such a login, so direct logins to the IdP keep their own default.
  Several site accounts are several site items, chosen as today
  ([ADR 0021](0021-account-choice-outside-settings.md)).

- **Field rules.** Exactly one `SSO` field; its value is read as a URL and
  reduced to its origin; an unreadable value or a duplicate field stops. The
  value is never filled into a page or sent to the service or a model. An
  excluded `SSO` field means no SSO. An item with `SSO` is never a candidate on
  the IdP's pages and never used by a password recipe or by recipe generation,
  even when it has a password. (Amended on 2026-11-07: an item with a password
  keeps its password login.)

- **Any IdP the item names** (ADR 0033 amendment). Pateat keeps no list of IdP
  origins; the IdP's origin is the item's `SSO` value. Before the amendment, the
  first IdPs were Google and Microsoft, with their origins fixed in Pateat.

- **On the site.** The site's recipe lists its SSO buttons or links per IdP.
  Pateat presses one only when the chosen item has `SSO` for that IdP, exactly
  one element matches, on the same path, within 10 seconds, and it navigates the
  same tab. A link is pressed only when its `href` origin is the site's or the
  IdP's; a button that submits a form only when the form's target origin is the
  site's or the IdP's. Entries that open a new window are never pressed (but
  see the
  [amendment of 2026-12-25](#amendment-2026-12-25-a-sign-in-link-that-opens-a-new-tab)).
  SSO
  that first asks for a work email or company domain on the site is out of
  scope.

- **On the IdP.** After the press, Pateat remembers the tab, the site and IdP
  origins and the username while the tab's top-level page stays on the IdP's
  origin. There it handles the IdP's pages as any site's, through the recipe
  generated for the IdP's origin and the AI's judgment, with no fixed per-IdP
  page list (ADR 0033 amendment):
  - the login form, filled from the IdP item above;
  - an account list ([ADR 0028](0028-account-chooser-login-pages.md)), where
    only the entry whose email equals the username exactly (no partial match,
    stricter than ADR 0028's masked addresses) is chosen; a list that says the
    account's details will be shared with the site stops until it has been
    checked in Chrome;
  - a page that only asks whether to stay signed in or to continue as that
    account, such as Microsoft's "Stay signed in?" or LINE's
    "次のアカウントでログイン", which is pressed through. Since 2026-11-22 a
    login of a site's own account presses a stay-signed-in question after its
    credential under the same local reading
    ([ADR 0065 amendment](0065-optional-pages-after-a-sign-in.md#amendment-2026-11-22-a-native-login-presses-yes-on-a-stay-signed-in-question)).

- **Everything else stops**: any permission page, including one forced by
  `prompt=consent`; Apple's "Share My Email / Hide My Email"; account creation
  pages on either side; chains where the IdP itself signs in through another
  IdP.

- **Success** is the site's own login check after the return.

## Alternatives

- Keep the per-site IdP and account in Pateat's settings (the service web UI).
  Rejected: the owner wants it next to the other credentials in Bitwarden.
- Short IdP names such as `google` in the field. Rejected: they cannot name a
  company's own IdP such as `https://example.okta.com` later.
- Continue through permission pages that were granted before. Rejected: a forced
  `prompt=consent` page cannot be told apart from a first grant.

## Consequences

- Until SSO logins are implemented, an item in this shape is otherwise used like
  any other item: a pick or the only match runs a password route, which stops
  with `no-route` when the item holds no password and no passkey. Before
  2026-11-07 a site with both its own item and an SSO item asked which account
  to use instead of logging in.
- A site that creates accounts without asking still does so if the item's
  username is not an account the site already knows.
- Left to implementation: the recipe shape for SSO-only sites (no slots),
  generating SSO entries (ADR 0016's input condition replaced by an item with
  `SSO`), how a generated recipe or the judge tells a stay-signed-in page apart,
  how long the remembered press stays valid, and `origin-busy` on IdP pages.
- IdP password pages that ask for the email first need recipe continuation after
  an `advance` step ([ADR 0018](0018-recipe-generation-route.md)).
- An IdP whose sign-in moves across several origins, as personal Microsoft
  accounts move from `login.microsoftonline.com` to `login.live.com`, is
  followed only on the item's origin since the ADR 0033 amendment; following
  such a move is left to implementation.
- Real-site checks need real accounts and therefore separate owner approval.

## Amendment 2026-11-07: one item for password and SSO

Accepted by the owner on 2026-11-07 (12:51 UTC) with
[ADR 0085](0085-one-item-for-native-and-sso-login.md); not implemented. The
accepted text above is kept; these parts change:

- **Item format.** The site item above, with `SSO` =
  `https://accounts.google.com`, stays the format of an SSO-only item with one
  IdP. A site account that also has its own password, or several IdPs, is one
  item with `SSO` = `[GitHub] github-user`, `SSO 2` =
  `[Google] person@example.com`, … and keeps its own Username and Password.
- **Which IdP item is used.** For the bracket form, the IdP item comes from the
  field's label and username, resolved locally to one saved IdP item and a
  permitted origin from its URIs, not from the site item's Username.
- **Field rules.** "Exactly one `SSO` field" becomes one field per method. The
  value is still never filled into a page; only its label may be sent to the
  model, to find the site's button for that IdP. "Never a candidate on the IdP's
  pages and never used by a password recipe or by recipe generation" becomes ADR
  0085's rules per route: an item with bracket-valued fields is used for its own
  password sign-in and recipe generation, with its `SSO` fields left out, and,
  as an IdP, for direct sign-in, while a chain where the IdP signs in through
  another IdP still stops.

## Implementation 2026-11-07: SSO-only items in the account choice

Implemented on 2026-11-07 for
[#1374](https://github.com/risu729/pateat/issues/1374), where Devpost's own item
and an SSO-only item both matched and the tab asked which account to use instead
of logging in. An item signs in only through an IdP when it has a usable Text or
Hidden field named `SSO` or `SSO <number>` (2 or more), in either form of ADR
0085, and no usable login password (`signsInOnlyThroughProvider` in
`apps/extension/src/vault/site-candidates.ts`). When several items match a page
with no saved default, such items are not counted (`ownLogins` in
`apps/extension/src/login/runtime/choice-save.ts`), so the site's own item logs
in. When two or more of the site's own items match, the tab asks among those
only; when every match is such an item, nothing changes. Picks, saved defaults,
the lists the tab asks later or a paused site offers, hidden usernames and the
chooser's comparisons still see every match. Until the `sso` route exists, a
pick or the only match of such an item runs the password route, which stops with
`no-route` when the item holds no password and no passkey. Since the `sso` route
exists, such items are counted again only where it can log in by itself
(`ssoRunsOn`): with SSO on, on a top-level sign-in page set to **Auto** that is
not a confirmation page, not only filled and not paused. Elsewhere they still
are not counted, so the site's own item logs in rather than the tab asking.

## Amendment 2026-11-12: declarative SSO entry generation

Implementation detail chosen by an agent within ADR 0085. A recipe document now
accepts an `sso` sibling holding its start path and up to three layouts of
`{label, target}` entries. A document may hold SSO alone or beside its native
form and chooser layouts. These entries are not `LoginStep` clicks, native route
projections or credential grants. The existing executor cannot act on them.
Native route selection is unchanged.

A dedicated `kind: "sso"` generation request contains a value-free page
observation and labels for the chosen RP account/method, never a vault-wide
label inventory, IdP username, IdP origin, item reference, comparison proof or
local mapping. A label must be one local discovery can read
([ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-12-local-method-discovery-and-mapping-validation)):
trimmed, at most 128 UTF-16 units, with no bracket, control, format, line or
paragraph separator character. Labels are compared ignoring letter case, so a
request's labels that differ only by case name one entry and the first spelling
is kept. A request names at most eight labels. The role names each one by its
index in the request and each entry by an observation-local candidate ID, so its
answer is ASCII and stays within the role's 1,024 output tokens. Local checks
require one observed button or link per label, reject an answer that names one
button for two labels, and retain no invented label or candidate in the request
log. Targets are compared canonically, so member order never tells two apart.
The role's page classification refuses consent, sharing, account creation and
unclear pages, even when a matching provider button shows. Locally, only a title
or main heading that clearly grants access, shares account data or only creates
an account refuses the page, and the chosen candidate's own label must not sign
up, register, create an account, authorize, grant, allow or agree. A page that
offers signing in beside signing up, a cookie banner's heading and a personal
detail field beside the provider buttons are left to the role. The later
coordinator must check these boundaries again on the live document. Claude
answers the request alone: Clef answers only sign-in forms with slots
([ADR 0083](0083-clef-first-for-sign-in-forms.md)), and an SSO request has none.
As with the other generation requests, a paired device with its own key makes
the call through the device-model protocol and a device without a pairing makes
it itself
([ADR 0040](0040-running-without-the-service.md)).

The service stores entries with the existing conditional revision write, spend
limits, request log and generation retry/repair windows. This is a generation
call, not a post-login judgement and does not count toward a recipe's 20
judgements a day. A request whose labels each have an entry in some layout is
answered from the stored recipe without a call. New labels join the newest SSO
layout, an entry of the same label being replaced, so asking for one label after
another grows one layout instead of a layout each. A label answered on a button
another stored label already names is kept beside it, as two of an item's
methods may sign in through one provider's button: neither replaces the other's
entry, so asking for them in turn changes the stored entries once and the retry
window below then holds. A layout that new labels join takes the call's time as
its creation time, so idle retention counts from its newest entries. Its
provenance unit is the whole layout and names the call that last changed its
entries; each earlier call's request log row keeps the layout's key. A repair,
whose entries no longer worked, adds the newest layout's entries with its new
ones as another layout, the least recently used going past three. The 10-minute
retry window of a request is keyed by its branch, `sso:` and a digest of the
recipe's stored SSO entries, at base revision 0, whatever labels it names.
Varying the labels, as with labels the page does not show, buys no further call:
one call per window until a write of new SSO entries opens it again, and a
native write, which leaves them alone, does not. A device that learns its labels
one at a time gets a call for each label the page shows, and none once they are
stored; after an abstained answer, its next label waits for the window. The
request log records the same branch, with the page `sso`, which the dashboard
does not count as a recipe generated. A device repairs a recipe's SSO entries
and its native routes once a UTC day each: `recipe_repairs` keys a repair by its
family, `native` or `sso` (migration 0038), and a device without the service
keeps the same keys.

SSO and native writes keep each other's siblings, with one bounded conditional
rebase when only the other family changed. A native-only update does not discard
a pending SSO repair. SSO entries do not run yet, so they give way to a native
route: a native write drops each SSO entry on an element the route uses, a
layout left empty and the family with its last layout, and the SSO role is never
offered such an element. A native answer of a confirm or unclear page beside SSO
entries alone is written beside them, as on a page with no recipe. Layout-key
collisions are renamed together with the generated provenance and the successful
call's inference-log layout; ordinary native and repair log scope remains
unchanged. The winning document must still match the requested recipe ID, origin
and start path. SSO targets cannot overlap native form, chooser or handler
controls. SSO layouts have their own provenance units and participate in layout
keys, removal and start-path validation; the management page lists each one's
entries, label and target, with the same control that removes a native layout.
Individual SSO layouts age under the same idle retention as native forms and
account lists: an idle family is removed while another family remains, and the
whole recipe retains its existing last-layout revocation rule. They never
acquire fill slots or a native submission.

The method chooser, local mapping UI, same-tab RP/IdP coordinator, IdP
intermediate-page handling and final RP authentication remain the next required
implementation. This amendment does not claim end-to-end, packaged-browser or
real-account compatibility.

## Implementation 2026-11-12: same-tab operation primitives

The coordinator now has separate content inspection, preparation and single-use
commit commands, a memory-only parent-flow model and a secret-free session
intent journal. An intent is durable before a commit can authorize a click;
restored intents only hold an interrupted tab and never recreate execution
authority. Inspection refuses new browsing contexts, unsafe account-creation or
permission pages, and non-HTTP destinations. IdP account comparison requires a
complete local identifier without masked or folded aliases. Continue and
stay-signed-in are finite local classifications with exact account evidence,
never authorization inferred from a Continue label alone.

The scope checks both selected vault snapshots, current source and mapping,
current top document and policy, and a synchronous recipe-cache fence after
awaited work. Each origin retains its own item's full-URI destination rule; only
the prepared RP entry may cross to the one selected IdP origin. Concurrent
requests consume an intent once. Child-attempt identity is immutable and
survives parent cancellation so late callbacks can remain excluded from IdP
default and authentication-proof writes.

These are lower-level primitives and recipe/generation adapters. Admission,
parent/child lifecycle integration and confirmed RP-return completion are still
being implemented; this checkpoint enables no automatic SSO effect. Synthetic
checks are separate evidence from packaged execution and real-account
compatibility, neither of which is claimed.

## Implementation 2026-11-12: scoped coordinator

The extension now connects the local method chooser to a same-tab coordinator.
Its parent stores the original RP account, selected method and exact IdP
account/origin in memory; the native execution map contains only the IdP child.
The child retains its ordinary account/document origin invariant, full URI rules
and credential checks. An immutable child identity suppresses IdP defaults,
account picks, authentication proofs, login history success and automatic
relogin counts even after the parent is cancelled.

The coordinator resolves the mapping before pressing an entry. Account selection
includes SSO-only items. Automatic method order is passkey, unsuffixed SSO, then
password; numbered methods require an explicit choice (since 2026-12-25, they
follow `SSO` in order when the page lacks the ones before,
[ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-12-25-the-next-method-when-the-page-lacks-one)).
A current-page manual
request offers an explicit method choice (since 2026-11-18, except where the
automatic order decides a mapped SSO entry the request's scope reaches:
[ADR 0088](0088-popup-manual-login.md#amendment-2026-11-18-a-sign-in-method-choice-for-log-in-now)).
It may use SSO only under existing automatic permission on both origins and
without a pause; its one-page grant never expands to the IdP. Frames, extra
origins, new contexts, nested SSO, consent, sharing and account creation stop
the flow.

IdP account choices require the full exact identifier. Continue and
stay-signed-in need finite local evidence tied to that identifier. Only the
original RP's positive identity or freshly observed signed-in marker completes
the parent. The URL form's username is an IdP identifier and is never treated as
the RP's own identity. Its return therefore needs an RP marker or a marker
learned by the dedicated RP-return judge. The judge uses the existing provider
abstraction and the per-recipe daily judgement limit; it receives only a
redacted RP observation and recipe/layout identity. Its marker is stored
separately from SSO entry provenance and rechecked locally. A cached verdict
alone is insufficient.

Each effect rechecks policy, pauses/private-window settings, source and selected
item, vault snapshots, session and exact document, recipe epochs and observed
destinations. Pointer events and the final click have separate single-use
authorizations; policy, vault and recipe epochs are checked again after the
pointer's awaited page tasks. Unknown acknowledgements and worker restart never
replay an entry. Persisted intents become interrupted holds. Cancellation
withdraws authority, while the child association remains available to suppress
late callbacks. Its opaque parent/attempt exclusion tag is durable without
restoring authority. An allowed RP return detaches that child and releases its
IdP origin hold while retaining submission diagnostics; it supplies no ordinary
IdP recent success, default or authentication proof. Native fill-only and
confirmation flows start no SSO effect.

Packaged synthetic checks exercise popup mapping, the actual RP entry, encrypted
IdP passwords and passkeys, finite intermediate pages, service generation/cache
and original RP completion. They also check interruption and refusal without
changing the IdP default or creating an IdP authentication proof. This evidence
does not establish real-account or installed-user-browser compatibility.

## Review hardening 2026-11-12: finite IdP actions and local labels

A prepared finite IdP action carries the selected native username and action
kind only in short-lived content-script memory. Preparation and every
pointer/final-click guard repeat the exact account reading and target
comparison. This evidence is never stored in a journal, diagnostic, mapping,
service request or recipe. An IdP operation without that expectation is refused,
and an RP entry cannot carry it.

An observed URL-form entry label passes through the same local username
redaction as the RP observation before cache lookup or generation. Only the
selected target's safe redacted label is used, while the exact locally selected
target remains bound through cached and repaired layout selection. Ambiguous or
unredactable labels stop the flow. A redacted account placeholder reads in
parentheses, as `Continue as (account)`, since a provider label never holds
brackets. Bracket-form provider labels remain the explicitly approved
public-label exception. A repaired layout executes only after current local
inspection, newest first; an old retained layout or an uninspectable new target
cannot win by array position.

A native child detaches its execution authority before a finite IdP action. On
the same document a narrow attempt cancellation withdraws pending native
mutations without cancelling SSO inspection or clicks; a different document can
still be fully cancelled. Scope checks both the original RP pause and selected
IdP pause in the original cookie partition. A pause request withdraws affected
SSO flows before awaiting persistence or popup/badge work, so a later native or
SSO grant cannot slip through that interval.

## Review hardening 2026-11-12: pause intents during method choice

A pending method choice has no parent flow to cancel yet. Before awaiting a
pause write, the runtime therefore installs a bounded local SSO intent guard for
the site's cookie partition. Both original RP and selected IdP guards
participate in the final synchronous authority fence. A successful write hands
enforcement to the persisted pause; a failed write keeps SSO blocked until a
successful explicit resume or retry. The guard is memory-only and ordinary
native pause-store behavior is unchanged. Concurrent writes retain their own
pending tokens, so one completed write cannot release another pending intent.
These guards carry no credentials or mappings.

## Review hardening 2026-11-12: in-place IdP path changes

An IdP document already held by the parent keeps reporting its existing
path-change signal after its native child finishes. For the exact active top
document, token and cookie partition, that signal requests normal re-admission
with the browser's current URL. A one-use refresh permits replacing the same
document's old native URL while its child is still awaiting a result. Concurrent
signals coalesce; they grant no click or credential authority. The refreshed
page must pass the ordinary SSO scope and finite IdP identity checks before the
old native execution is detached. Other documents and ordinary native logins
retain their existing admission rules. DOM-only transitions use the existing
page-change signals; this adds no polling or separate DOM observer.

## Review hardening 2026-11-15: refused passkeys and vault notices

A passkey the method chooser picked and the site then refused does not go back
to the password route of [ADR 0034](0034-answer-page-passkey-requests.md) rule 6
when the item has `SSO` methods. That native login ends without filling or
clicking anything, its record and origin hold are dropped, and the same top
document is asked to announce itself again. The tab's next automatic choice for
that account, once and whichever document, leaves the passkey out, so it lands
on the preferred SSO method or stops with that method's reason; an item without
a preferred SSO method still gets the password. A passkey the person picked in
the popup for a manual sign-in, and an IdP's own native login during a hop, fall
back as before: the manual request's grant has already been used, and the person
chose that route over the SSO method. The
[ADR 0085 review of 2026-11-16](0085-one-item-for-native-and-sso-login.md#review-hardening-2026-11-16-a-refused-passkey-the-person-picked)
stops the person's own pick on an item with SSO methods instead.

A vault notice cancels an active parent flow only when the settings revision or
the vault catalog differs from the one the flow started with. A status read that
changes nothing keeps the flow, as it keeps a pending method offer.

## Review hardening 2026-11-16: finite IdP steps named by the page

An IdP page is a finite step only when its own title or heading names one: an
account list (such as "Choose an account" or アカウントの選択), an account
confirmation (such as "Confirm your account" or "Continue as" the selected
account) or a stay-signed-in question. A button label such as Continue or Next
never makes a page one, so a "Verify it's you" challenge or any other page waits
for nothing and stops. Wording that shares the account with an app or grants it
access stops the flow on such a page in any tense or order: share, shares,
shared or sharing, wants to access, access to your, allow an app to, to continue
to an app, and 共有, 許可, アクセス or an app に移動 in Japanese. An account
list that names its destination app is therefore a sharing list. The IdP's own
sign-in form is still read as its native login first.

A word list cannot name every way of saying what an app receives, so an account
confirmation is also checked by what else it shows. Besides the heading that
names it, the account's identifier, the control pressed, one language picker and
a few controls that stand alone and offer another account, leaving, or the IdP's
help, privacy and terms, it may show only a few letters, such as "Not you?" or a
short footer line. Those are set aside as whole elements, never by matching
their words elsewhere, and a control inside a sentence leaves the sentence
whole. The control pressed is set aside whole only when it says no more than a
label and the account; otherwise only its label is. A language picker is a
closed dropdown or combo box showing one short choice; a list box shows every
option, so its options count. Any more text makes it no finite step, whatever it
says and wherever it is: another heading, or a link or an element that acts as a
button with any other label. Text the page shows outside its own text cannot be
counted, so it stops a confirmation outright: generated content or a list marker
whose quoted strings have letters, also on an element with no box of its own,
quotation marks set with letters, a counter in a lettered style such as
lower-alpha or upper-roman, a shadow root with letters, a visible frame, an
image that failed and shows its alternative text, an image button with
alternative text, or an input button with any other label. Only quoted strings
count in generated content, so an icon drawn with url(), a numbered counter or
the usual quotation marks do not. An image still loading shows nothing yet; the
page is read again just before the press, which catches one that fails by then.

The allowance is 16 letters. It is room for the short lines real confirmations
show, such as "Not you?" or a copyright line, not a reading of them, so a phrase
as short as "Gets your email" still passes. That is accepted: the page has
already named the account in its heading, sharing and access wording is caught
by the word list, and an app's list of what it receives does not fit in 16
letters.

An account list's entry is read as rendered, so a tile's name, account and state
lines stay apart. Receive, provide, send and get access, and 取得, 受け取, 提供
and 送信 in Japanese, count as sharing wording too. "Welcome back" and "Use this
account" are not confirmation headings, since neither names the account.
Stay-signed-in questions and account lists keep their own rules.

## Review hardening 2026-11-16: interrupted holds

An ended flow leaves an interrupted hold only when it may have spent its entry:
a click intent was made durable or pressed, or the tab had already reached the
IdP. A flow that stopped before that, as when preparing its entry failed, leaves
none. After a worker restart every flow the journal still names becomes a hold,
since what it did last is unknown; a flow that was still running is held from
the restart, not from when it was written. A hold waits only for automatic
logins on the flow's RP and IdP origins in that tab; other origins and frames
are not held. It ends when the tab's top document goes to another origin, when
the person starts a login there, when the tab closes or is replaced, or ten
minutes after it was made. The session journal keeps at most 100 records: a
fuller journal on restart keeps its newest records, and a write drops the oldest
holds instead of failing.

## Review hardening 2026-11-16: the RP return comes after the IdP

An RP page is the flow's return only once the tab has reached the IdP. Before
that, the original page and any RP page on the way to the IdP wait, and a new RP
page before the entry was pressed ends the flow. The original RP document
showing again after the IdP was reached comes back from the back/forward cache:
the person left, so the flow ends and no longer holds the RP and IdP in other
tabs.

An IdP with an existing grant and session often sends the tab straight back with
no page of its own, so no IdP document is ever seen. Once the RP entry's click
was spent, a new RP page is therefore a possible return even before the IdP was
reached. It completes only on the page's own evidence, and the RP-return judge
is not asked there. Nothing showed which IdP account signed in, and the IdP may
hold another of the person's accounts, so a bracket-form method needs the RP to
show the selected identity itself; a marker alone is not enough. A URL-form
method, which has no RP identity to compare, may complete on a native or learned
marker, but only as an unconfirmed sign-in: it saves no account choice or
default, keeps no session pick
([ADR 0063](0063-switch-accounts-from-the-popup.md)) and leaves no confirmation
proof. Without such evidence the flow keeps waiting, as on an RP page on the way
to the IdP (since 2026-12-25 for ten seconds on a page that stays, see
[the amendment](#amendment-2026-12-25-a-return-page-that-stays-and-proves-nothing)).
A page that shows the site's sign-in again (its SSO entry, a password form or a
rejected sign-in) or another account means the IdP refused at once, as a failed
silent sign-in or a revoked grant does, and ends the flow. Only an entry read as
shown counts: a page that cannot be read, as one moving on while it is read,
keeps the flow waiting. A **Log in now** the person starts on the RP also ends
it, so an RP page never waits for a flow the person has moved past; the page
that asked is not cancelled and goes on with that login. The popup offers it on
the flow's top RP page only while the flow just waits: its entry was spent and
the tab came back, or its IdP login finished, and no entry, step or admission of
the page is in flight. While the tab is at the IdP, or something is in flight,
the request is refused as a running login
([ADR 0088](0088-popup-manual-login.md)).

## Review hardening 2026-11-16: settings an SSO flow depends on

A settings change or a vault notice ends an active parent flow only when
something the flow depends on changed: either account's eligibility, item or
connection snapshot, the RP and IdP pages' sign-in permission, exclusion, allow
list or master-password ask, private-window pausing, or the two origins' saved
defaults. A newer revision that changes none of these, as another site's account
choice or a sync of unrelated settings, carries the flow over to it, and each
scope check compares the same things rather than the revision. Every effect
still checks the current settings before it acts. The IdP's own native login,
while it runs, stops on any settings change as every native login does
([ADR 0027](0027-per-account-login-routes.md)), which ends the flow with it.

## Amendment 2026-11-18: the IdP's own login is logged and goes on past its submit

Status: accepted. An agent made every decision below and implemented it. The
owner approved decision 3, that an IdP page with nothing to choose waits and
presses nothing instead of stopping the flow, on 2026-11-19 at 01:37 UTC
("wait (press nothing)"); the other decisions are the agent's.

On 2026-11-18 at 18:02 UTC, in the owner's Chrome, the flow of
[#1687](https://github.com/risu729/pateat/issues/1687) pressed "Sign in with
IBMid" on `flow.idp.hashicorp.com/login` by itself, and the tab reached
`login.ibm.com`. The local log, at every level, shows the IdP's own login start
on `/authsvc/mtfim/sps/authsvc` (`login.start`, route `password`, no
`startStep`) and its recipe use, then nothing for 83 seconds, then
`login.refused` `sso-idp-stop` on `/risk/v3.0/authz/pages/compute`, the parent's
`login.attempt` `blocked` `cancelled` with reason `sso-idp-stop` (`personMs` 0),
and `login.refused` `sso-interrupted` on the IdP's method chooser ("Verify your
identity", two method buttons, no input). The owner did not touch the IBM pages.

What the code shows (agent's reading, 2026-11-18):

- **The IdP showed its identifier step.** A new login starts only once its
  document reports a first step of the recipe ready
  (`apps/extension/src/login/runtime/admit-recipe.ts`, the check before
  `startsFor`), and a later start logs `startStep`. So the identifier input was
  ready when `login.start` was logged; the IdP did not skip it on that page.
- **The IdP's own login logged nothing.** `reportAttempt` returned at once for
  an SSO child (`attempt.ts`), so its every `login.attempt` line was dropped,
  and a page that resumes a login logs no `login.start`. A child that filled the
  identifier, advanced, filled the password and submitted, as the same recipe
  did on its own on 2026-11-17 before the method chooser, logs exactly what the
  18:02 log holds. The log therefore cannot tell that run from one that filled
  nothing, and the code cannot rule out that Pateat typed the identifier and the
  password; it makes it the likely course.
- **A step's wait is bounded.** Every fill and click waits for its elements at
  most `LOGIN_STEP_WAIT_MS` (10 seconds) in the page (`login.await`) and ends
  `elements-timeout` with the check that still failed; that line was dropped
  too.
- **A second silent path.** A step of the child whose parent's scope no longer
  held, as when the tab's URL changed before its document announced it, returned
  unauthorized without a change or a line (`allowed` in `plan-2.ts`).
- **Why `sso-idp-stop`.** The flow reads every IdP page before the tab's
  ordinary admission (`ssoAdmit` in `sso/flow.ts`). A page that reads as neither
  the IdP's sign-in form nor an account list, confirmation or stay-signed-in
  question reads `unknown` (`readSsoIdp` in `content-sso.ts`). So does an
  account confirmation whose other text is over its allowance of 16 letters
  (`CONFIRM_TEXT_LETTERS`), which is no finite step. Such a page ended the flow,
  also while the IdP's own login had just submitted. The risk check has no input
  and names no step, so it ended the flow before the child could read it.
- **The next stop in line.** A child whose result settled as unknown, or that is
  watched after a challenge ([ADR 0027](0027-per-account-login-routes.md)),
  ended the flow (`ssoChildChanged`), although the watch is how a direct login
  enters a handler on a page such as the method chooser.
- **No start at a handler.** A login starts at the first step or, under
  [ADR 0049](0049-start-at-a-later-step.md), at a later `fill` step that shows;
  never at a handler. Handlers are entered only after an effect step, when its
  result is read or during the watch.

Decisions (3 approved by the owner, the others the agent's):

1. **The child's lines are logged.** Each `login.attempt` line of the IdP's own
   login carries `ssoChild` and goes to the local log only: not to the badge,
   the first-login result, the login records or the recipe use, where the parent
   stands for the login, and not to the service as a problem line
   (`LOCAL_ONLY_FLAGS`, [ADR 0066](0066-problem-lines-sent-to-the-service.md)).
   A child the flow detaches before a finite step or on the RP return logs its
   end too (`sso-detached`, and its release as a repeat, `sso-released`), so
   every child that ends has an end line. A step its parent's scope no longer
   authorizes logs `login.refused` `sso-scope-changed` with detail `idp-step`:
   at info the first time for its document and path, and at debug for each
   repeat there. The info line goes to the service as a problem line, as every
   `login.refused` does (ADR 0066); a debug line never does. The flow's ten
   minutes bound the wait.
2. **A page that is no step belongs to the running child.** An IdP page that
   reads `unknown` while the IdP's own login runs (it has neither signed in nor
   stopped) is admitted with that login's record, so the login reads it as a
   direct login of the IdP reads its next page: its handlers, its markers, its
   wait for the site and its watch. That includes an account confirmation over
   its text allowance, which before stopped the flow: the child's ordinary
   admission acts only on its own recipe's targets, never on the page's
   confirmation control.
3. **Otherwise only a page with nothing to choose waits.** Each `unknown`
   reading says whether the page offers the person a visible control of its own:
   a button, a link, a field, a list, a frame or an element with such a role,
   with an area greater than zero (`controls`, from `offersControls` in
   `content-sso.ts`, read also when the page's observation is incomplete). An
   IdP page that reads `unknown` with no control, before the IdP's own login
   began, as an interstitial on the way to the sign-in form, or after that login
   signed in, as a page on the IdP's way back to the RP, refuses
   `sso-in-progress` and the flow waits for the tab's next page, bounded by the
   flow's ten minutes (`sso-expired`). Nothing is pressed or filled on it, and
   only the RP's own evidence completes the flow. An `unknown` page that offers
   its own choices at those times, as a browser-identity button, a link to
   another provider, a "Verify it's you" page with its Next button or a method
   chooser no login of the IdP reads, still stops the flow with `sso-idp-stop`,
   as under the
   [hardening of 2026-11-16](#review-hardening-2026-11-16-finite-idp-steps-named-by-the-page):
   the flow cannot tell which choice the person wants, and a page with choices
   does not move on by itself. So do a page that reads `unsafe` and an `unknown`
   page after the child ended `blocked`, including one the flow detached before
   a finite step. While the child runs, decision 2 holds whatever the page
   offers.
4. **A watched child keeps the flow.** Only a child that ended `blocked` ends
   the flow (`sso-idp-child-stopped`). One whose result settled as unknown or
   that is watched after a challenge keeps it: its watch may enter a handler on
   the IdP's next page, and the RP return, which needs the RP's own evidence,
   completes the flow.

Proposed on 2026-11-18, settled for `passkey` handlers on 2026-12-19 (below):
**a start at a handler**. Where the IdP shows a later state of the recipe with
no first step, as a method chooser after a remembered session, the smallest
general change is a third start beside the first step and ADR 0049's later step:
a page on the recipe's path that shows none of its first or later steps, and
shows the target of one of its handlers whose fact the item holds, starts the
login with that handler entered, as if the last effect step had just led there.
It would prefer a `passkey` handler, then the page's own passkey request
answered with the item's passkey
([ADR 0034](0034-answer-page-passkey-requests.md)), then an `authenticator` or
`totp` handler. It needs a new start kind in the attempt contract and its
record, and no recipe revision for handlers the recipe already holds; a
`passkey` handler for a button such as a security-key or platform-authenticator
method exists only where the judge named it (`passkeyButton`, which an
[ADR 0081](0081-authenticator-method-button.md) `authenticator` handler never
is), so a recipe without one needs a new revision from the judge, which is a
paid call.

Settled on 2026-12-19 by the owner (16:00 UTC, decision card "A: start from the
passkey branch"), in
[ADR 0049](0049-start-at-a-later-step.md#amendment-2026-12-19-a-start-at-a-passkey-handler):
a page that shows a recipe's `passkey` handler and none of the origin's recipes'
first or later steps starts a login at that handler, for an item that holds a
passkey for the page. The other kinds of the proposal are refused: an
`authenticator`, `totp` or `sent-code` handler needs the code or approval its
earlier steps start, which no page shown alone proves, and the page's own
passkey request without a handler is still answered only for a login that runs
(ADR 0034). The start goes through the tab's ordinary admission; an IdP page
that an SSO flow reads first (`ssoAdmit`) is not changed, and a start there was
not checked.

Checked with local runtime tests only
(`apps/extension/src/login/runtime-tests/sso-idp-later-page.test.ts`), not on
the real sites.

## Amendment 2026-11-20: the RP return waits for the RP's evidence

Status: accepted. An agent made these decisions within this ADR and implemented
them.

On 2026-11-20 from 14:33 to 14:37 UTC, in the owner's Chrome (build `1f892101`),
HCP signed in through IBMid by itself: the IdP's own login filled the email and
password, went through the risk check, picked the authenticator on the method
chooser with its handler, filled the TOTP, and the tab came back to HCP's
dashboard. The records said otherwise: the parent ended `blocked` `cancelled`
with `sso-return-unconfirmed` (`personMs` 0), the IdP's login `blocked`
`cancelled` with `sso-detached` and `sso-released` at 14:35:28, and about 40
`sso-scope-changed` `idp-step` refusals came 62 ms apart from 14:35:24.5 to
14:35:26.9, with more at 14:33:59 and 14:34:05.

What the code showed (agent's reading, 2026-11-20):

- **The return ended at the first RP page.** Once the tab had reached the IdP,
  the first RP page after it completed the flow or ended it with
  `sso-return-unconfirmed` (`ssoAdmit` in `sso/flow.ts`), also when it only
  proved nothing yet, as the RP's own callback, a page still loading or one
  whose URL the site changed in place does. An instant return already waited on
  such a page
  ([hardening of 2026-11-16](#review-hardening-2026-11-16-the-rp-return-comes-after-the-idp)).
- **The IdP's login was cancelled before the RP was read.** The RP return
  detached it and recorded it `blocked` `cancelled` before reading the page, so
  a login whose TOTP led to the sign-in was logged as cancelled.
- **A step's reads went on in a document the tab had left.** After an effect
  step, a login reads its page every 50 ms for up to three seconds
  (`reconcileBounded` in `sign-in.ts`), checking the flow's scope each time
  (`hopScope` in `plan-2.ts`). That scope needs the tab's URL to be the
  document's (`ssoScope`), so once the submission's next page committed, or the
  page changed its URL in place, every round was refused until the three seconds
  ran out: the lines after the TOTP, the password (14:33:59) and the risk check
  (14:34:05). Only the first line per document and path was info. The refusal
  itself was right, as the tab no longer showed that document; the steps on the
  method chooser and the TOTP page had been authorized.
- **The 14:34:04 line**, `reconciling` `unknown-submit` on
  `/risk/v3.0/authz/pages/compute`, is the IdP's login resuming on the risk
  check after its password submit (decision 2 of 2026-11-18): its submission's
  result is not known yet there, which is no end. It is unchanged.

Decisions:

1. **An RP page that proves nothing yet waits.** After the IdP, an RP page
   completes the flow on its own evidence as before. One that shows the site's
   sign-in, another account or a page that is never a return (`unsafe-return`: a
   permission, sharing or account creation page, also after an IdP that showed
   none) ends it with `sso-return-unconfirmed`. A page that is still loading,
   cannot be read, shows nothing yet (`blank` in the `login.observe` reading: no
   visible text, also in its shadow trees, and nothing the signed-in extractor
   would describe, as the RP's own callback or a portal still rendering in
   place) or changed its URL in place refuses `sso-in-progress` with detail
   `rp-return`, and the flow waits for the tab's next page or the page's next
   reading, bounded by its ten minutes. Any other loaded page that proves
   nothing ends the flow `sso-return-unconfirmed` once no judge can confirm it:
   none can be asked (no generation service, or a page that cannot be described
   or sent), or the judge answered for that page and path with anything but
   `signed-in`. A code or CAPTCHA page ends it too. Each of these ends it only
   while the page is still the one read: one whose URL moved meanwhile, as a
   callback replacing itself while it is described, refuses with detail
   `rp-return:unscoped` and is read again where it went. Narrowed the same day
   from "any other page waits": the packaged-extension specs end such a page
   blocked (`sso-flow.spec.ts`'s wrong-account and unidentified returns,
   `sso-generation.spec.ts`'s fresh RP document without its learned marker), and
   a ten-minute wait on a page that proves nothing is the experience the owner
   had complained of.
2. **The RP-return judge once per RP document and path**, not once per flow, and
   only on a page that shows something, so the RP's blank callback does not use
   up the question its signed-in page needs. Each question still counts toward
   the recipe's daily judgements. A `signed-in` answer has the page read again
   as a fresh return, which completes only on its own evidence or the learned
   marker and otherwise ends.
3. **The IdP's login ends with its true state.** The RP return withdraws its
   authority at once and records its end only when the flow ends:
   `authenticated` when the RP showed the sign-in, else as its state machine
   ends a login whose tab left its origin: `blocked` `left-origin` after a
   submission it awaited, `blocked` with the outcome it had while watched (as
   `challenge`) or once its result settled as unknown (`unknown-submit`), and
   `interrupted` before any step; a login that had already ended keeps its end
   (corrected by the amendment below). It is released from its IdP hold either
   way and logged once with `sso-released`, and still gives no IdP default,
   account pick or authentication proof. A login the flow detaches before a
   finite step still ends `cancelled` with `sso-detached`.
4. **A step stops reading a document the tab left.** When the flow's scope
   refuses a step of the IdP's login and the tab's URL is no longer the
   document's, the login reads that document no more (`leftDocument`) and waits
   for the tab's next page. The document is asked once to announce again
   (`login.reconnect`), so a URL it changed in place is admitted again through
   the
   [refresh of 2026-11-12](#review-hardening-2026-11-12-in-place-idp-path-changes).
   The refusal is logged once. An IdP document whose URL is no longer the tab's
   when it announces, or by the time its scope is checked, as one that answers
   that request only after the flow pressed its finite step there, refuses
   `sso-in-progress` with detail `idp:left` and ends nothing: the tab's next
   document is read instead. One that is still the tab's document, as an IdP's
   own routing replaced its URL while it was read, is asked once to announce
   again, so it is read at its new URL.

Checked with local runtime tests only
(`apps/extension/src/login/runtime-tests/sso-idp-totp-return.test.ts`), not on
the real site.

## Amendment 2026-11-20: a return to another origin of the RP's site

Status: accepted. An agent made these decisions within this ADR and within the
[same-site return of ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-18-an-rp-return-on-another-origin-of-the-same-site),
and implemented them.

In the same run (build `1f892101`), the tab came back from IBMid to
`portal.cloud.hashicorp.com`, another origin of the site of the flow's broker
page `flow.idp.hashicorp.com`, which has no recipe of its own. The flow ended
there with `sso-return-unconfirmed` five seconds after the IdP's login was
detached, with no `recipe.judge` line. What the code showed (agent's reading,
2026-11-20):

- **The RP-return judge refused any origin but the recipe's.**
  `judgeSsoCompletion` (`packages/generation/src/generate/sso-completion.ts`)
  answered `null` for a page whose origin is not the SSO recipe's, which the
  service sends as 400 and the device as no answer. The extension logs no line
  for the RP-return judge, so its absence in the log does not show it was not
  asked.
- **The RP's markers were read for the RP's origin only.** The return read the
  RP's native markers learned on the RP's own origin, never those its native
  login learned on the page's origin (ADR 0022), so a portal's marker never
  counted there.
- **A page that changes its URL in place was not read again**, the known limit
  of the amendment above, which an SPA portal's callback hits.

Decisions:

1. **The judge judges a page of the RP's site.** The RP-return judge accepts a
   page of any origin a login of the recipe's origin may move to
   (`loginMoveFits`, before a second factor), as the native completion judge
   does. The extension asks it only for a page `ssoReturnOrigin` admits, which
   also needs the RP item to match. Since 2026-11-29 it judges a page of an
   HTTPS origin of any site, as after a second factor
   ([amendment below](#amendment-2026-11-29-a-return-on-another-site-the-rp-item-matches)).
2. **Markers of the page's origin first.** The return reads the RP's native
   markers learned on the page's origin, then, on another origin of its site,
   the RP origin's own. A marker the RP-return judge learns on another origin of
   the site keeps that origin in the SSO layout (`origin`, as native markers do)
   and counts only there, in the judge's checks and in the extension's reading
   alike; one without counts on the recipe's own origin, and a recipe whose
   marker names that own origin is refused. An older extension that does not
   know the field refuses such a recipe, so the service release goes with the
   extension's.
3. **An RP page that changes its URL in place is read again.** When the tab's
   URL of a waiting RP page changes in place, or differs from its announcement
   when admitted, the page is asked to announce again (`login.reconnect`), as
   the IdP's left documents are in decision 4 above, and its admission refuses
   with detail `rp-return:moved`. A page being read is asked only after its
   reading, so a URL it replaces while its sign-in is written does not replace
   the document that write holds.
4. **One reading of an RP page at a time.** A second announcement waits for the
   reading in progress and is then read afresh, or answers `sso-completed`, so a
   flow completes once.
5. **Why the return waits is logged.** The `sso-in-progress` refusal's detail is
   `rp-return:` and its reason: `unscoped`, `unread`, `loading`, `incomplete`,
   `unobserved` (a page that shows nothing yet) or `moved`, and before the IdP
   also `code`, `captcha` or `no-evidence`. An `unsafe-return` reading now ends
   the flow on the instant path too; any other refusal of the identity check, as
   `cancelled`, is an unread page that waits.
6. **A page rendered in place is read again.** The judge's question is used once
   per RP document and path, and only once the judge is asked. A waiting RP page
   that shows nothing yet is asked, at most three times per document and never
   past the flow's ten minutes, to say once it no longer does, by the same rule
   (`login.extract.watch` with `shown`); it is then asked to announce again, so
   a portal that renders its signed-in view in the same document and at the same
   URL is read as it now shows.
7. **The site's sign-in ends the wait.** A waiting page holds the RP's and the
   IdP's origins in the tab's other logins' way for up to ten minutes, so after
   the IdP a page that is the site's sign-in ends the flow with
   `sso-return-unconfirmed`: besides a password form, one without the RP's
   evidence whose identifier input asks for the account (`signInIdentifier`: the
   page's only input to type into, as a page asking for the email first, or one
   with a password input in its form), and one the judge reads as `rejected`. An
   email input beside other inputs, as a newsletter or invite field, does not
   end it by itself: such a page goes to the judge, which refuses a page with a
   text field as `not-judgeable`, and that answer ends the flow as any other but
   `signed-in` does (decision 1 of the amendment above). Before any IdP page
   (the instant path), such a page is the RP's own way to its IdP, as one asking
   for the work email to find the provider, and waits. A rejected sign-in's
   `alert` or an invalid field is never read on a return page, as `login.state`
   reads them only after a submission in the same document.
8. **A completion that cannot be recorded ends the flow.** When the page or the
   flow's scope changes while the signed-in record is written, the parent is
   recorded `cancelled` (`sso-scope-changed`, or the reason that ended the flow
   meanwhile) and the flow ends, rather than waiting with its timer cleared.
   Once recorded, the IdP's login is released signed in at once, before the RP
   default is saved, and the flow ends whatever a later write does; a flow ended
   after its parent's record was written releases that login signed in too and
   holds nothing as interrupted. A flow ended while that record is still being
   written releases it as any ended flow does, as the record then fails its
   check and the parent is recorded `cancelled`.
9. **A restart leaves the IdP's login no hold.** The RP return stores the IdP's
   login released at once, as the flow holds both origins while it runs and its
   interrupted hold does after a worker restart; its end is still recorded with
   the flow's. After a restart that end line is not written. A released login
   holds nothing through its watch either.

The judge's change reaches service-backed devices only with a service release.
Checked with local tests only (`sso-idp-totp-return.test.ts`,
`sso-completion-backend.test.ts`), not on the real site.

## Amendment 2026-11-21: an IdP step's operation counts from its delivery

Status: accepted. An agent made these decisions within this ADR and implemented
them.

On build `0cf49d81`, the IdP's own login of an SSO flow through IBMid filled the
email and pressed Continue, then logged its password fill at 10:21:08 UTC and
ended `cancelled` (`not-authorized`) at 10:21:24, with `checkMs` 47,300 of its
80,968 ms. The flow ended `sso-idp-child-stopped`, with no `sso-scope-changed`
line. A direct login of the same recipe at 10:33 filled the password and signed
in. What the code showed (agent's reading, 2026-11-21):

- **The page's authorization came after the operation expired.** A step's
  operation is valid for 15 seconds from when the worker builds it. Before
  delivering it, the worker checks the step's policy and reads its values from
  the vault; the page then asks for its authorization, which checks the policy
  again (`allowed`) before it checks the operation (`validateLoginOperation`). A
  check that ends past the operation's 15 seconds answers `false`, which the
  page reports as `not-authorized`.
- **An IdP login's checks are the slow ones.** Each policy check of an SSO hop's
  login checks its flow's scope twice (`hopScope`), and each scope check reads
  the flow's SSO mapping from the vault again (`validate`). A fill thus waits
  for four vault reads of the mapping and its own value reads, where a direct
  login waits for its value reads only. In that run each policy check took about
  six seconds.

No change of the 2026-11-20 amendments was found on this path; the checks above
were already there on `1f892101`, where the same fill went in, presumably with
faster vault reads.

Decisions:

1. **An operation's 15 seconds count again from its delivery.** The worker
   delivers the operation it built with its time set to 15 seconds from then
   (`deliverLoginOperation`), after the step's policy check and vault reads, and
   keeps that delivered operation as the one the page's authorization,
   destination and keypad checks validate. The page's own authorization still
   checks the policy, the flow's scope and the operation at once before the step
   acts, and the page still stops a step whose operation ran out. It applies to
   every login's steps, not only an IdP's.
2. **One mapping read per policy check.** The two scope checks of one policy
   check of an SSO hop's login (`allowed`), as one page authorization makes,
   read the flow's SSO mapping from the vault once and share it (`SsoReads`);
   everything else in each scope check is read again. A shared mapping read
   under settings older than the second check's is read again there, so a save
   that only writes a choice, as an SSO method chosen in another tab, still
   stops nothing running, and any other change is checked as a scope check of
   its own would check it. Nothing is kept from one policy check to the next, so
   a vault change applies at the next check. Direct logins of the same recipe
   logged `check_ms` of 2 to 5 seconds in all. The amendment of 2026-11-22
   replaces this decision with a mapping kept for the flow.

Checked with local tests (`sso-idp-operation-time.test.ts`): one whose scope
checks and vault reads take 15 seconds or more before the page's authorization
ends, which fails without decision 1, one that counts the mapping reads per
policy check, which fails without decision 2, and one with a choice-only save
between the two scope checks. Not checked on the real site.

## Amendment 2026-11-22: an IdP page the tab leaves while it is read ends nothing

Status: accepted. An agent made these decisions within this ADR and implemented
them.

On build `c2e54686`, the IdP's own login of an SSO flow through IBMid submitted
its password at 19:26:45 UTC. The IdP's next page, a risk check
(`/risk/v3.0/authz/pages/compute`) that posts itself on at once, was refused
`sso-username-unavailable` at 19:26:54 and ended the flow (`cancelled`). The tab
moved on to the IdP's method chooser, which nothing read. On `1f892101` the same
flow passed that page, the chooser and the TOTP page. What the code showed
(agent's reading, 2026-11-21):

- **The admission of an IdP page outlasted the page.** Admitting an IdP page
  checks the flow's scope four times, two of them inside the IdP username read
  (`username`), and each scope check read the flow's SSO mapping from the vault.
  The vault's jobs run one at a time, behind the IdP login's own policy checks.
  A scope check refuses once the tab's URL is no longer the page's, so a page
  that posted itself on during those reads failed the username read, and a
  failed username read ended the flow. Only a failed first scope check was told
  apart from a page the tab had left
  ([decision 4 of 2026-11-20](#amendment-2026-11-20-the-rp-return-waits-for-the-rps-evidence)).
- **The path itself did not change** since `1f892101`; neither the amendment of
  2026-11-21 nor the hiding of usernames changed it. Slower vault reads made the
  admission longer than the risk page's stay.

Decisions:

1. **An IdP page the tab left while it was read ends nothing.** When a later
   part of an IdP page's admission fails (the master password, the username
   read, or the page's reading and its scope check after it), and the page is no
   longer the tab's document or the tab's URL is no longer the page's, the page
   refuses `sso-in-progress` with detail `idp:left`, ends nothing, and the tab's
   next page is read. One still the tab's page ends the flow as before.
   - **A closed master password ends the flow anyway.** A master password window
     the person closed, or one that could not be asked, ends the flow
     (`sso-reprompt-required`) wherever the tab went. Only a window cut off
     (`aborted`) or a page no longer the flow's counts as the tab leaving it.
   - **Once per document.** A document is refused so once; a second such failure
     of the same document ends the flow with its own reason, so a page that
     keeps changing its URL cannot keep a failure waiting.
2. **The flow keeps its SSO mapping.** It replaces decision 2 of 2026-11-21.
   Every scope check of the flow, in its policy checks, its IdP pages'
   admissions and its effects, uses one read of the flow's SSO mapping
   (`ssoMapping`) while what that read depends on is unchanged: the settings
   revision and whether a settings sync is pending, the flow's whole source
   (`work.source`: the RP account, its method and its `sourceEvidence`) and its
   IdP choice, and both accounts' vault connections as the catalog has them,
   with their snapshots, states and quarantined items. Any other of these reads
   it again. Everything else in each scope check is read again, as before: the
   tab, pauses, settings, the flow's dependencies, item eligibility, and each
   account's vault being open on its snapshot (`bindingSnapshotCurrent`),
   checked synchronously before the mapping is used and again in the check's
   fence, so a locked vault refuses as before. The mapping is kept in memory
   only, with the flow, and never stored.
   - **Dropped on a notice.** Every vault notice (a sync, a lock, a timeout or
     any other write of a vault's state) and every settings save, a choice-only
     one too, drops every flow's mapping (`dropSsoMappings`). A read under way
     when it is dropped is not used: the scope check reads the vault again.
   - **Refusals are never kept.** A read that the vault refused or that failed
     is not kept, so the next check asks the vault again, and a mapping the
     vault revoked is never served from what was kept.
   - **What it saves.** Each read of the mapping is two vault jobs (`ssoMethods`
     and `ssoCandidates`), run one at a time on the vault's lane. In a local
     runtime test of the IdP login's password fill and its submit click, the
     scope checks read it 42 times before 2026-11-21, about 21 times with
     decision 2 of 2026-11-21, and once now: two vault jobs for the flow rather
     than about 20 for each step, beside the step's own value reads.

Checked with local runtime tests (`sso-idp-interstitial.test.ts`): an IdP page
that posts itself on during its username read or during its reading, then the
method chooser and the TOTP page, which fail without decision 1, and one that
counts the mapping reads of one admission. Others end the flow on a page the tab
is still on, for an unread username, a closed master password window and an
unreadable page, and fail if every such failure counted as a leave; one ends it
on a closed window after the page posted itself on, and one at a second failure
of a document whose URL keeps changing. Checked with local runtime tests
(`sso-mapping-cache.test.ts`) that fail without decision 2 or without each of
its drops: repeated checks read the mapping once; a vault sync that changed an
account's snapshot refuses as before; a settings save that stops logins still
stops the IdP login; a choice-only save reads the mapping again and keeps the
new read, also when it lands between two scope checks; a locked vault refuses,
and its unlock reads the mapping again; a revoked mapping refuses, is asked for
again at the next check, and a read under way when it was revoked is not used.
Not checked on the real site.

## Amendment 2026-11-22: a return page kept unclear is judged again on other candidates

Status: accepted. An agent made these decisions within this ADR and implemented
them.

On build `274f5903`, an SSO flow through IBMid passed the IdP's risk check,
method chooser and TOTP page. The tab returned to the RP's portal on another
origin of its site, which showed its project dashboard signed in. The RP-return
judge answered `unclear` for `/` at 20:39:28 UTC and for
`/orgs/[id]/projects/[id]` at 20:39:39. The flow then ended
`sso-return-unconfirmed`. Each of the dashboard's links and buttons was
described only by the ID Ember.js gave its element (`ember14` to `ember149`).
Another load gives that ID to another element, so no candidate could be a
marker. Those IDs now give way to the element's text, as Mantine's do
([architecture](../architecture.md), locators).

The page's kept verdict stayed in the way. A return page is judged once per
recipe revision, path and judge prompt version. A later return then gets
`already-judged`, which ends the flow, for as long as the revision lasts. The
fix to the description could not reach the page.

- **A page kept `unclear` is judged again once its description offers other
  candidates.** The judgement's row keeps a digest of the role and locator of
  each candidate the description offered (`judgedMarkers`). A return page whose
  kept verdict is `unclear` is judged again when its digest differs. This
  matches how the native judge treats a page kept `unclear` or `challenge` for
  other inputs ([ADR 0029](0029-local-sign-in-state.md), amendments of
  2026-11-06 and 2026-11-11).
- **At most once a UTC day per page.** A return page whose links name a project,
  a count or a date offers other candidates on most visits. A retaken row also
  adds no judgement to the recipe's daily count, which counts rows (it does
  since the
  [ADR 0027 amendment of 2026-12-24](0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20);
  the rule here stays, so one such page does not spend the day's 20). So a row
  taken today is not retaken until the next UTC day. A row kept before the
  digest was recorded holds an empty one, and its page is judged again at once.
- **A retaken row whose request fails is put back.** It keeps `unclear` with its
  earlier digest, so that its page can be judged again later.
- **Other verdicts are unchanged.** A page kept `signed-in`, `rejected`,
  `challenge` or `optional` is still judged once per revision, path and prompt
  version.

## Amendment 2026-11-22: a learned RP marker is looked up among links

Status: accepted. An agent made this decision within this ADR and implemented
it.

On build `adc7572`, the RP-return judge answered `signed-in` for HCP's portal at
09:09:46 UTC and taught the marker `Access control (IAM)`, a navigation link's
text. The flow read the page again for that marker and did not find it, so it
ended `sso-return-unconfirmed`. The read looked up a text marker among buttons
only. Every other signed-in marker lookup (`markerProof`) looks among links too.
An SSO return's markers are now looked up the same way.

## Amendment 2026-11-28: an identifier page before the IdP entry

Decided by the owner on 2026-11-28 for
[#1847](https://github.com/risu729/pateat/issues/1847), on a decision card
answered at 07:42 UTC: "May Pateat advance the email page before the IdP for an
SSO item?", with the chosen option "Yes, it may, generation included". It
changes two lines of the decision above, for this identifier step only:

- "SSO that first asks for a work email or company domain on the site is out of
  scope" (**On the site**) no longer holds for a page that asks for the account
  identifier alone, with no entry for the IdP: a URL-form SSO item types its
  saved Username there and presses Continue, so the site sends the tab on toward
  the IdP. A page that asks for a company domain, or for anything but the item's
  Username, stays out of scope.
- "An item with `SSO` is never used by a password recipe or by recipe
  generation" (**Field rules**, already amended on 2026-11-07) no longer holds
  for that step: the item's native login runs such a page's recipe up to its
  Continue, and on a first visit the page may be sent for generation, a paid
  call, for the item's `username` slot alone. The `SSO` value, and the item's
  empty password, are still never typed, filled or sent.

How the offer decides, and the fence that keeps a page from being typed on
twice, are in
[ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-28-an-identifier-page-before-the-idp-entry);
the login itself, which stops after Continue, in
[ADR 0036](0036-passkey-after-the-identifier.md#amendment-a-hand-off-stops-after-the-identifier-2026-11-28-1847).
A hand-off keeps the IdP's side of the scope a flow checks: the IdP's origin
must be allowed, not excluded, with `auto` sign-in and not paused, or the page
waits for the person as before. On the mapped IdP's origin reached this way no
SSO flow runs, since a flow starts only from a pressed entry of the site: the
IdP item's own login runs there as when the person opens that page. That is the
agent's choice, keeping existing behavior, and not part of the owner's decision.

## Amendment 2026-11-29: a return on another site the RP item matches

Chosen by an agent for [#1847](https://github.com/risu729/pateat/issues/1847),
not confirmed by the owner. HCP Terraform's flow from the
`flow.idp.hashicorp.com` broker came back signed in on `app.terraform.io`,
another site, and ended `sso-forbidden-origin`. A flow's RP return may now land
on an origin of another site that the RP item matches, with the RP's scheme, as
set out in
[ADR 0085](0085-one-item-for-native-and-sso-login.md#amendment-2026-11-29-an-rp-return-on-another-site-the-rp-item-matches).
It changes decision 1 of the
[amendment of 2026-11-20 above](#amendment-2026-11-20-a-return-to-another-origin-of-the-rps-site):
the RP-return judge judges a page of an HTTPS origin of any site, or an HTTP one
for an HTTP recipe (`loginMoveFits` as after a second factor, as a native
login's moved page is judged), and the extension asks it only for a page
`ssoReturnOrigin` admits, which needs the RP item's match. Decision 2 now reads,
on any other origin, the RP's markers learned on the page's origin, then the
ones that origin's own recipes learned there, and, on another origin of the RP's
site only, the RP origin's own last, all within the wire's 24 targets: a
same-site return also reads the page origin's own recipes' markers before the RP
origin's, and another site's return never reads the RP origin's. The judge's
change reaches service-backed devices only with a service release.

## Amendment 2026-11-30: one scope check per IdP policy check

[#1879](https://github.com/risu729/pateat/issues/1879), chosen by an agent. In a
real Chrome run on `2eb76fff` (2026-11-30 06:03 UTC), each IBMid step's policy
check took 0.6 to 1.2 seconds between its `ready` and `executing` lines, where
HCP Terraform's own steps took about 0.13 seconds, and the IBMid login ended
with `checkMs` 11,000. The difference is the flow's scope check (`ssoScope`),
which an SSO hop's login made twice per policy check (`hopScope` in
`plan-2.ts`), before and after its settings read and plan. Each one reads the
tab, the pauses, the settings twice, the item's URIs and the recipe. With the
mapping kept for the flow (amendment of 2026-11-22), the second check already
did everything the first did, later.

An SSO hop's login now checks its flow's full scope once per policy check, last,
after every other await of the check, so the scope it is authorized on is the
latest. Before its settings read, after it and after its plan, it checks only
what needs no await (`hopHolds`): that the tab's flow still runs it as its own
child and the flow's synchronous scope (`ssoCurrent`). Where that fails, the
check stops there, and the full check runs at once to log why where its flow
still runs it, as it would at the end. So a child no flow owns, as one a
restarted worker restored, or one whose flow a settings save ended during its
check, plans nothing and keeps its state (`sso-watched-child.test.ts`). A policy
check of a hop's login reads the settings three times instead of five
(`sso-mapping-cache.test.ts`); in the synthetic SSO flow (`sso-flow.spec.ts`,
330 vault items, counted with local instrumentation) it made 37 scope checks
instead of 47.

## Amendment 2026-12-05: a pressed IdP step shown again

Chosen by an agent. The synthetic same-document IdP test (`sso-flow.spec.ts`)
failed in CI twice on unrelated updates
([run 47435094949](https://github.com/risu729/pateat/actions/runs/47435094949),
[run 47560277717](https://github.com/risu729/pateat/actions/runs/47560277717)):
the flow ended before the IdP's stay-signed-in page. The IdP's page answers its
sign-in in place with a new URL and a Continue. Its URL change announces the
document, and that announcement pressed Continue. The page's click handler then
waits on its own request before it navigates. Meanwhile the IdP's own login,
still awaiting its result, found the tab's URL moved (`sso-scope-changed`
`idp-step`) and asked the document to announce again. When that second
announcement was read before the navigation, it read the same Continue again.
The flow refused to press it twice (`sso-entry-already-used`) and ended with
`sso-idp-stopped`, so the next page was refused. The same race can end a real
sign-in through an IdP whose Continue waits on the network before it navigates.

A finite IdP step (account, continue or stay-signed-in) that the flow already
pressed on the same document, path and target, read again before the page moves
on, is not pressed again and ends nothing: the announcement refuses
`sso-in-progress` with detail `idp:pressed`, and the tab's next page is read. A
step that never moves the page on waits for the flow's own ten minutes
(`sso-expired`), as any IdP page that offers no step does; the press is still
never retried. Another step on the same document, as a different target, is
still pressed. An announcement read while the press is still being made, rather
than after it, still ends the flow as before: it replaces the document's live
state the press checks.

Checked with a local runtime test (`sso-moved.test.ts`), which announces the
document again after its press, and with the packaged synthetic flow
(`sso-flow.spec.ts`), where the race depends on the runner's timing; not checked
on a real site. Holding the Continue request's answer reproduced the failure
locally on every run, but nothing in the extension guarantees the second
announcement, so the packaged test does not hold it.

## Amendment 2026-12-25: a sign-in link that opens a new tab

JRE POINT's login page ([#2262](https://github.com/risu729/pateat/issues/2262))
offers signing in with a JRE ID through 「JRE IDでログイン」, a link below its
own login form with `target="_blank"`. Pressed by a person in Chrome on
2026-12-25, the rest of the login ran by itself, but Pateat never pressed the
link. The owner was asked whether Pateat should press it, opening it in the same
tab, and chose 「自動で開く」 on 2026-12-25 at 02:45 UTC. The question named
three changes: open the link in the same tab, read such links outside the login
form, and loosen the page guard only for a login page with a password field and
a link whose text ends in 「ログイン」.

- **Which link.** An `<a href>` whose rendered text ends in 「ログイン」 and
  holds no word that registers, grants or agrees (登録, 作成, 新規, 同意, 許可,
  承認, 承諾, 合意, 共有, 権限), on a page whose title or `h1` says
  「ログイン」, whose title and `h1` register nothing, and that shows exactly
  one password input, not marked `new-password` (`isSignInLink` and
  `isPasswordSignIn` in `apps/extension/src/page/sign-in-link.ts`). Only the
  RP's own entry may be one: an IdP's pages, a stay-signed-in question and the
  RP's return page are read and pressed as before.
- **In the same tab.** With `target="_blank"` and no `rel="opener"`, the page
  the link leads to gets no handle on the login page, so it cannot depend on a
  second tab. After the same two authorizations and the same rechecks as a
  click, Pateat opens the link's URL in the login page's tab instead of clicking
  the link. A named window, `rel="opener"`, a download, a script link and a form
  with a target of its own are still refused, and so is every other entry that
  opens a new tab.
- **Destinations.** Nothing changes: the URL must be on the page's own origin,
  where the item's URIs must allow it, or on the selected IdP's.
- **The page guard.** For such a link, a heading other than the title and `h1`
  may write about registering, as JRE POINT's `h2` 「…JRE POINTの新規会員登録を
  された方」 does. Wording that grants access, asks for consent or shares data
  still refuses the page in any heading or text, and so do a title or `h1` that
  registers and a sign-up form.

The agent chose, not confirmed by the owner: opening the URL rather than
changing the link's `target` and clicking it, so that the page is not changed
and only the authorized URL opens; and leaving English links out, as no real
page showed the need. **Known limits:** a page's own click handler on the link
does not run, and `rel="noreferrer"` or a `referrerpolicy` on the link is not
applied, only the page's own referrer policy.

An independent review compared this with following the new tab. The flow is
bound to one tab (its journal, documents and return), so a second tab would need
its own handover, and the person's login page would stay open behind it.

Checked in Chromium with a copy of the page's title, headings, form and links
(`content-sso-sign-in-link.browser.test.ts`), not on the real site yet.

## Amendment 2026-12-25: an IdP page still rendering its form

With the amendment above, JRE POINT's link opened the JRE ID login page in the
tab the flow is bound to, and at 05:09:15 UTC on 2026-12-25 the owner's Chrome
logged `login.refused` `sso-idp-stop` there, before any field was filled. The
line did not say what the page read as. Opened without an account in a cloud
Chromium the same day, `id.jreast.co.jp/idcs/contents/login` showed its footer's
two links and a reCAPTCHA frame 2.4 seconds after the navigation began, and the
rest of the page, which its script renders, 0.7 seconds later. (There the rest
was the site's system error, so the form itself was not seen rendering late.)
Read in between, the page is `unknown` with `controls`, which under decision 3
of the
[amendment of 2026-11-18](#amendment-2026-11-18-the-idps-own-login-is-logged-and-goes-on-past-its-submit)
ends the flow at once, as if the footer's links were the choice the page offers.

- **Read again until it settles.** Before the IdP's own login began, the flow
  asks for the page's reading with `settleMs`, the usual wait of a step (10
  seconds, `LOGIN_STEP_WAIT_MS`). An `unknown` reading is then taken again at
  each sign of a change ([ADR 0082](0082-waits-on-signals.md)) until the page
  reads as anything else, or the time ends. A sign-in form starts the IdP's own
  login, a finite step is pressed as before, an unsafe page ends the flow as
  soon as it shows, and a page that still only offers its own choices ends it
  when the time is over. A page with nothing to choose is read again too, since
  a page may clear itself before it renders its form; if the time ends there,
  the flow goes on waiting for the tab's next page as before.
- **A page that changes meanwhile ends nothing.** A page that announces again at
  a new URL is read by that announcement, and one that unloads before it
  answers, as a bot check that reloads its own URL, leaves the flow to the tab's
  next page, once per document.
- **Not once the person acts.** Their first press or key in the page, other than
  a modifier key alone, ends the
  wait with the page as it reads then, so a choice of theirs, as another
  provider's link, still ends the flow rather than being waited over.
- **Unchanged after that login began.** While it runs, an `unknown` page goes to
  it at once, and after it signed in or stopped the page is read once. A page
  announced with a passkey button is not waited for either, as it starts that
  login.
- **The log says why.** `login.refused` `sso-idp-stop` carries the reading as
  its detail: `idp:unknown`, `idp:native`, or `idp:unsafe:` and the reader's
  fixed word for it. As every detail of that line, it goes to the service with
  the problem line; it holds nothing of the page's text.

The agent chose this, not confirmed by the owner. **Cost:** a page with only its
own choices, as a browser-identity button, keeps the flow up to 10 seconds
longer before the tab shows that it stopped. Links alone could have been left
out of `controls` instead, but a link to another provider is a link too.

Checked in Chromium with a page that shows its footer and a frame before its
form (`content-sso-idp-settle.browser.test.ts`) and in the packaged extension
(`sso-flow.spec.ts`), not on the real site yet.

## Amendment 2026-12-25: a provider link that runs a script

On Mobile Suica's login page the way to JRE ID is 「ログイン（JRE ID）」, a link
whose address is `javascript:StartApplication('…')`: the page's own function
submits a form that leads to JRE ID
([#2347](https://github.com/risu729/pateat/issues/2347)). Pateat found the link
and saw that its label names the JRE ID item, but refused to press any link
whose address is not HTTP(S), and left the choice to the person
(`entry-required`).

- **Such a link may be the RP's entry, as a button may.** A `javascript:`
  address says no more about where the press leads than a button's handler does,
  so it counts as an entry with no known destination, and every rule for such a
  button holds: which entry may be pressed, and what the flow accepts after the
  press. A credential goes only to the mapped IdP's origin, as before.
- **The address must stay the same** from the check to the press.
- **It runs as a person's click does**, in the page's main world under the
  page's own policy, as every script link of a login does since
  [ADR 0051's amendment of 2026-11-21](0051-form-destinations-by-item-uri-match.md#amendment-2026-11-21-a-javascript-destination-runs-under-the-pages-policy).
- **Still refused:** any other address that is not HTTP(S), as `data:`; a script
  link for a new window; a button inside a script link, whose click from the
  extension would not run the address; and a script link on the IdP's own pages.
- **Known limit:** where the page shows a password form, only that form's
  controls and the links of the amendment about new tabs are read, so a script
  link elsewhere on the page is not found. Mobile Suica keeps its form closed
  until the person opens it.

The agent chose this, not confirmed by the owner. Checked in Chromium with
Mobile Suica's page as read on 2026-12-25
(`content-sso-script-link.browser.test.ts`) and in the packaged extension
(`sso-flow.spec.ts`), not with a real login yet.

## Amendment 2026-12-25: a late announcement with the next page's URL

Chosen by an agent. The synthetic same-document IdP test (`sso-flow.spec.ts`)
kept failing in CI ([#2329](https://github.com/risu729/pateat/issues/2329)): the
flow ended `sso-scope-changed` after its Continue was pressed. A trace of a
local failure showed why. The page before the IdP's stay-signed-in page
announced again just as the tab moved on, as the reading login had asked it to.
A top document is taken with the URL its tab shows, since a document's own URL
may have changed in place, so this late announcement was recorded with the next
page's URL. When the next page then announced while the late one's scope was
checked, the check failed, and the tab's URL still equalled the recorded one.
The flow took that for a scope that no longer held on the tab's own page, and
ended. A real sign-in whose IdP page moves on right after its press can end the
same way.

A page whose scope check fails after another document of the tab's page
announced is a page the tab left, whatever its URL says: an IdP page refuses
`sso-in-progress` with detail `idp:left`, an RP page with `rp-return:left`,
nothing ends, and the newer page is read by its own announcement. The same holds
for an IdP page whose later reading fails then, also a second time (decision 1
of
[2026-11-22](#amendment-2026-11-22-an-idp-page-the-tab-leaves-while-it-is-read-ends-nothing)
allowed one such failure per document), and for a finite step that could not be
pressed, or whose answer was lost, once the next page announced. A master
password window the person closed still ends the flow, and so does a finite step
that could not be pressed while no next page has announced, even when the tab's
URL already changed. An RP page that announces again while its scope is checked
is read by that newer announcement, as an IdP page is.

Checked with local runtime tests (`sso-idp-interstitial.test.ts`) and the
packaged synthetic flow; not on a real site.

## Amendment 2026-12-25: a return page that stays and proves nothing

Chosen by an agent. On Findy
([#2374](https://github.com/risu729/pateat/issues/2374)) GitHub was already
signed in and showed no page, and the tab came back signed in on `/home`. That
page showed neither the item's username nor a marker the recipe knows, so the
flow waited, as
[2026-11-16](#review-hardening-2026-11-16-the-rp-return-comes-after-the-idp)
says, and refused the site as `origin-busy` in other tabs. A vault sync ended it
after 229 s as `cancelled`; without one it would have waited ten minutes and
then held the site as a login that did not succeed.

**Decision.** An RP page that proves nothing before the IdP was seen still waits
at first, as it may be the RP's own page on the way to its IdP. If the tab still
shows it ten seconds later (`SSO_RETURN_SETTLE_MS`), it is read once more:

| The page then | The flow |
| --- | --- |
| shows the selected identity | is signed in |
| asks for no sign-in and is not empty, whether or not it shows a marker | is signed in, `unconfirmed` |
| shows a password form, the pressed entry or another account, or came with an HTTP status of 400 or more | ends `sso-return-unconfirmed` |
| asks for an account identifier, a code or a CAPTCHA | waits as before |
| is empty | waits, and is read again once it shows something |
| is still loading or cannot be read | is read again ten seconds later |

The unconfirmed completion is the one of
[ADR 0029](0029-local-sign-in-state.md#amendment-unconfirmed-completion-2026-10-14),
though without a judge's answer, which a login without an SSO flow needs. The
flow lets go of the RP and the IdP in other tabs, counts towards the relogin
limit ([ADR 0062](0062-log-in-again-after-a-logout.md)), and saves no account
choice, no session pick and no confirmation proof. It holds for the bracket form
too, which on a marker alone kept waiting: the account is still not confirmed,
only the wait ends. The pressed entry is not learned from it.

An entry pressed for its label alone whose IdP was never seen is never recorded
as signed in, as before: where the table says signed in, its flow ends
`sso-idp-unseen`.

An RP page that changes its URL in place while the flow waits so is asked to
announce again, as one after the IdP is, and the ten seconds start again.

**Alternatives.** Asking the RP-return judge about the page would tell a
signed-in page from one that says the sign-in failed, but sends one more page to
the service, and for a bracket-form method the result would be the same.

**Costs and limits.**

- A page that says in words that the sign-in failed, or a page on the way to the
  IdP that waits for the person or takes longer than ten seconds, is recorded as
  an unconfirmed sign-in. The IdP's page is then no longer the flow's and is
  handled as any site's, and the site's sign-in page shown again in that tab may
  start one more automatic login, up to the relogin limit.
- Other tabs of the site are still held for the ten seconds, and longer where
  the page asks for something.

Checked with local runtime tests (`sso-return-settle.test.ts`); not on Findy.

## Known limits 2026-11-16

- **A layout full of unseen markers.** An SSO layout keeps at most four
  RP-return markers. When all four are kept and a return shows none of them, the
  page is no longer sent to the RP-return judge, so no fifth marker is learned.
  A URL-form method, whose return needs a marker, then never completes on that
  layout until its recipe is revoked or ages out and is generated again. A
  bracket-form method still completes on the selected identity.
- **A portal judged while it shows part of its content** (added 2026-11-20). An
  RP page after the IdP that shows some text but not yet its signed-in view, as
  a portal still rendering or a path it routes on from, is read (and judged,
  where a judge can be asked) as it shows then, and the flow ends
  `sso-return-unconfirmed` when that proves nothing; it is not read again once
  the page completes in place. Only a page that shows nothing at all, as an
  empty root or a spinner without words or controls, waits for that. Conversely,
  an RP page whose content is only in an iframe or a canvas reads as showing
  nothing, as neither the reading nor the extractor sees into them, and waits
  until `sso-expired`.
- **An IdP on the RP's own site** (added 2026-11-20). An RP return may land on
  any origin of the RP's site but the selected IdP's own. Where the IdP shares
  that site, its other origins, as a second host of the same IdP, read as the
  RP's return too, still only where the RP item matches them. Excluding the
  IdP's whole site would forbid every same-site return for such setups.
- **Settings changes during the IdP's own login.** The IdP's native login stops
  on any settings change, as every native login does
  ([ADR 0027](0027-per-account-login-routes.md)), and the flow ends with it,
  even when the change does not touch anything the flow depends on.
