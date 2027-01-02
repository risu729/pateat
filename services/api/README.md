# API

This Worker is the optional private settings/recipe sync service with device
pairing, deployed at `pateat.takuk.me` and released automatically from main
([delivery](../../docs/delivery.md)). It has no vault implementation. It
generates recipes with the owner's own Claude credentials
([recipe generation](#recipe-generation)). The `pateat` D1 database was
bootstrapped on 2026-10-11, and `cloudflare.config.ts` records its ID. cf deploy
provisions declared bindings that lack an ID, so the release artifact refuses a
build without one; a routine release never creates the database implicitly. The
release applies the committed migrations to that database before activation
([delivery](../../docs/delivery.md)).

## Routes

All responses carry `Cache-Control: no-store` and `nosniff`; no route sends CORS
headers. API routes answer JSON; the owner web UI is a React app, and
`/pair/signed-in`, the Access and error pages are script-free HTML; none can be
framed. Device routes (`/v1/*`) also send `Server-Timing` with `total` from the
Worker receiving the request, before device authentication. A generation or
completion request that reached the Claude credential step adds `token` (that
step) and, once it sent the model request, `model`; a request refused at the
credential step or by the role's local checks reports `token` alone. Parse it by
metric name, as Cloudflare may add entries; no `Timing-Allow-Origin` is sent.
Contracts live in `packages/contracts/src/sync.ts`, `pairing.ts`, `manage.ts`,
`generation.ts`, `card-form.ts`, `card-choice.ts`, `code-waits.ts` and
`sign-in-report.ts`.

| Route | Purpose |
| --- | --- |
| `GET`/`HEAD /health` | Build revision probe; other methods return 405 |
| `GET /.well-known/openid-configuration` | OIDC discovery for Claude Workload Identity Federation |
| `GET /.well-known/jwks.json` | Public halves of the issuer's ES256 keys |
| `GET /v1/settings` | Device-selected profile policy plus shared bindings and `profileId`; revision 0 with `settings: null` before the first write |
| `PUT /v1/settings` | Replace settings when `expectedRevision` matches; otherwise 409 with the current state. A replacement that would grow any live profile's composed settings past 768 KiB answers 413 `settings_limit` without a write |
| `GET /v1/recipes?after=&limit=` | Latest state of recipes changed after the cursor, at most 100 per page |
| `PUT /v1/recipes/:recipeId` | Publish an active revision or a tombstone when `expectedRevision` matches |
| `POST /v1/recipes/generate` | Generate or extend this origin's recipe from one login page observation |
| `POST /v1/recipes/:recipeId/completion` | Judge the page after a recipe's final submission and learn its completion |
| `POST /v1/recipes/:recipeId/outcome` | Keep how the first login of a revision ended, as result codes only; 204 |
| `POST /v1/recipes/:recipeId/logins` | Keep one record of a login that ended: its result codes, extension build and times, with the recipe's origin; 204 |
| `POST /v1/recipes/:recipeId/use` | Mark an active recipe used because a login started on one of its revisions; 204, or 404 |
| `POST /v1/sign-ins` | Keep for an hour that Pateat signs in to an origin now, to close the site's mail about it ([sign-in notices](#fumiloginnotice)); 204 |
| `POST /v1/recipes/:recipeId/entry-block` | Block an entry recipe's head revision whose press led nowhere, for every device of the owner; 204, 400 for a recipe that is no entry, or 404 |
| `POST /v1/recipes/:recipeId/page-sample` | Log a repeat login's signed-in page for evaluation, without a model call; 201 when kept, 204 when a sample of the recipe and branch is from the last 30 days |
| `POST /v1/card-forms` | Judge one document of a payment page: its card inputs and, for the top document, what each frame is ([card judgement](#card-judgement)); nothing is stored but the request log row |
| `POST /v1/card-choices` | Choose the card for a card verification form from the names of vault items ([card choice](#card-choice)); nothing is stored but the request log row, which holds the names |
| `GET /v1/device` | The calling device's paired time, the owner's live recipe count and settings revision, and whether recipe generation would run now, for the diagnostics page |
| `DELETE /v1/device` | Revoke the calling device's own credential |
| `POST /v1/device/problems` | Keep the calling device's `warn` and `error` local log lines, and `info` lines that say why Pateat did nothing, as it lets them leave (ADR 0066), each line checked on its own; 204, or 429 past the owner's 2,000 lines in 24 hours |
| `POST /v1/code-waits` | Register a wait for a code or link sent to the person ([codes and links](#codes-and-links-sent-to-the-person)); 201 with `id` and `expires`, or 429 `code_wait_limit` past 8 live waits |
| `GET /v1/code-waits/:id` | Held until the calling device's wait has a code or link, is ambiguous, spoiled or expired, or 25 seconds pass (`waiting`), or at once as `waiting` with a `candidate` that changed since `?seen=`; 404 for another device's wait |
| `POST /v1/code-waits/:id/ack` | The device received the value; the wait and its value are deleted; 204, or 404 |
| `DELETE /v1/code-waits/:id` | The login ended; the wait is deleted; 200 with `given`, whether it held a code or link the service had given it, or 404 |
| `POST /pair` | Create a device for the signed-in owner from an allowed extension; 201 with the credential, once. An owner's later device names `profileId` or a `newProfile` name; otherwise 409 `profile_required` with the profiles |
| `GET /extension/profiles` | The owner's profiles, for the extension's profile editor; host-wide Access, and an allowlisted extension `Origin` or, as Chrome sends an extension's `GET`, no `Origin` with `Sec-Fetch-Site: none` and `Sec-Fetch-Mode: cors`; otherwise 403 `extension_not_allowed` |
| `GET`, `PUT /extension/profiles/:profileId/settings` | Read or replace another profile like `/manage/api/profiles/:profileId/settings`, with the same guards; `PUT` always needs an allowlisted extension `Origin` |
| `GET /extension/signed-in` | The page the profile editor opens when it needs a sign-in on the host-wide application |
| `GET /pair/signed-in` | The page the extension opens when pairing needs a sign-in; it asks the user to go back to Pateat's settings |
| `GET /manage/dashboard`, `/manage`, `/manage/sites`, `/manage/sites/:scheme/:host`, `/manage/profiles`, `/manage/claude`, `/manage/problems`, `/manage/request-log` | Owner web UI (React app): the dashboard of login and request speed, counts, spend and failures; devices; settings profiles; the sites list with excluded sites, unreadable and revoked recipes; one origin's default account, recipes and bindings; Claude credentials, the connection test and each role's models; the newest problem lines devices sent; the request log with filtered login history and Delete all |
| `GET /manage/assets/*` | The web UI's built script, styles and notices |
| `GET /manage/api/dashboard?range=24h\|7d\|30d` | The dashboard's aggregates over the range ending now (default `7d`; another value is 400 `bad_request`), computed in the Worker from only the owner's rows: login time (total less the person's) of the signed-in login records, apart for those that waited on the service, with the median of each part (network, the rest of the service, waiting for the site, the rest, and the person apart) and per site and extension build; model, token, pre-model and server times per role, site and build (of requests that called the model; a request answered without a call counts only as a request and, unless its outcome is `recipe`, a failure; a signed-in page sample, outcome `sampled`, is left out), the median login and model time per UTC day (null on a day without one), the 10 slowest requests, counts, every login's result with how many signed in (in total and per day), the first-login result codes apart, tokens, this UTC day's and month's spend with the limits, active recipes, recipes generated, and failures by code with their latest 20; every set of durations has `n`, and below 20 its values instead of a p90 |
| `GET /manage/api/devices` | The owner's devices with their last use, newest first |
| `POST /manage/api/devices/:deviceId/revoke` | Revoke one of the owner's devices; 204 |
| `GET /manage/api/profiles` | The Access owner's profiles |
| `POST /manage/api/profiles` | Copy an existing owned profile, with `name` and `copyFrom`; 409 `profile_name_taken` |
| `PATCH /manage/api/profiles/:profileId` | Rename a profile; 409 `profile_name_taken` when another has the name, ignoring case |
| `DELETE /manage/api/profiles/:profileId` | Delete a profile; 204, or 409 `profile_in_use` with the labels of the devices using it, or 409 `last_profile` |
| `POST /manage/api/devices/:deviceId/profile` | Assign an owned profile to an owned active device; advances the settings revision |
| `GET /manage/api/profiles/:profileId/settings` | Selected owned profile with shared bindings and owner revision; 404 for a foreign profile |
| `PUT /manage/api/profiles/:profileId/settings` | Replace them like `PUT /v1/settings`; a document with `connections` or over 768 KiB is 400 `bad_request` (a body over 776 KiB is 413 `payload_too_large`), and one that would grow any live profile's composition with the proposed shared data past 768 KiB is 413 `settings_limit` |
| `GET /manage/api/recipes` | Every recipe head with its document and each layout's last use and first page's source (`firstPage`: origin, model, time; ADR 0060), most recently written first (an entry block, ADR 0031, does not move a recipe); active heads whose document no longer validates are listed apart in `unreadable` |
| `POST /manage/api/recipes/:recipeId/revoke` | Revoke one recipe if `expectedRevision` is its head; otherwise 409 with the current head |
| `POST /manage/api/recipes/:recipeId/layouts/:layout/revoke` | Remove one layout as the next revision if `expectedRevision` is the head, revoking the recipe when it was the last; 404 for a layout the head lacks, otherwise 409 with the current head |
| `GET /manage/api/models` | The owner's model choices per role (`config`, the defaults while `saved` is false) and the models they may name (`models`): from the Models API with the owner's credential (`catalog: "models-api"`), else the pricing page (`"pricing"`), each with its efforts, rates and fast mode state (`none`, `available`, `failing`) |
| `PUT /manage/api/models` | Save `{ version: 1, config }`; a choice the list does not offer (a model, effort or speed, or fast mode while failing) answers 400 `model_unavailable` |
| `GET /manage/api/preferences` | The web UI's own preferences, the same in every browser the owner signs in with: `{ version: 1, theme }`, `theme` being `system`, `light` or `dark`; 404 `not_paired` for an identity without a paired device, whose pages keep the choice in the browser only |
| `PUT /manage/api/preferences` | Save `{ version: 1, theme }`; the last write wins |
| `GET /manage/api/logins?origin=...&outcome=...&beforeAt=...&beforeId=...` | The owner's retained login records, newest first by service time and ID, 50 at a time: site, result/cause, recipe/revision, extension build and recorded durations only. Optional `origin` is an exact canonical HTTP(S) origin; `outcome` is a login result code. Both cursor fields are required together (`beforeAt` is an integer epoch millisecond time, `beforeId` a UUID); invalid or unknown query fields are 400. The response has `entries` and `next` (the last returned time and ID when more exist, otherwise null). Filters run before the limit; records older than the one-year retention boundary are excluded. No request bodies, paths or vault values are returned |
| `GET /manage/api/request-log` | How many request log rows (`entries`), login result codes (`outcomes`), login records (`logins`) and problem lines (`problems`) the owner has, and the oldest one's time (`oldestAt`, null when none) |
| `DELETE /manage/api/request-log` | Delete every request log row, login result code, login record and problem line of the owner and the day's card judgement count (`card_form_judgements`), and clear `device_id` and `log_id` of the owner's `recipe_unit_sources` rows, and nothing else; answers how many (`deleted`, `outcomes`, `logins`, `problems`) |
| `GET /manage/api/problems` | The owner's newest 200 problem lines, newest first, with each device's label (ADR 0066) |
| `GET /manage/api/claude` | The Claude Console values for this owner and their saved WIF identifiers; 404 `not_paired` without a paired device |
| `PUT /manage/api/claude` | Replace the owner's four WIF identifiers |
| `POST /manage/api/claude/test` | Exchange one assertion and return only the outcome, never the token |

On the public host `/v1` routes require `Authorization: Bearer
pateat_device_…`; Lustret's binding uses [ManagedBrowser](#managedbrowser)
instead. The Worker stores
only the SHA-256 digest of each 256-bit device credential and derives the owner
from it; paths and bodies never name an owner. Unknown credentials return 401
`unauthorized`, revoked ones 401 `device_revoked` and ones unused for 90 days
401 `device_expired`, before any body is read. Each accepted request renews the
device's `last_used_at`, at most once a day; migration 0007 started existing
devices at their pairing time. Bodies must be `application/json` and at most 128
KiB. Synced settings are server-readable policy metadata; device-local field
policies, vault values and provider sessions are rejected by the strict schemas.
Page-permission defaults and per-host overrides (ADR 0035) are profile policy in
these same settings routes, including the extension profile editor and profile
copies; they never become shared owner bindings. A present defaults object
requires every page kind, and overrides allow at most 1,000 unique canonical
hostnames with a nonempty permission map. Default values and an empty override
list are omitted when a profile is stored. These are policy transport contracts;
runtime support is tracked in
[ADR 0035](../../docs/adr/0035-page-kinds-per-site.md). Stored documents are
revalidated on read and fail closed with a 500 `internal_error`, except an
active recipe whose document no longer validates, which devices receive as
revoked
([minimal service](../../docs/architecture.md#minimal-service)).

A profile's default cards (ADR 0035's amendment of 2026-12-11) are
`cardSiteDefaults`, at most 200, one per `site` (a registrable domain), and
`cardDefault`, the one for all sites; each names a card item by `provider`,
`server`, `userId` and `itemId` only, never its name or a value. Both are absent
while none is set.

Settings PUTs replace the selected profile's settings and the owner's shared
bindings, personal-detail links, SSO mappings, learned code senders and the
senders whose sign-in links always open at the expected owner revision. An SSO
mapping names a site item's method, its identity provider's item and that
provider's sign-in origin (ADR 0085); the management Vaults page lists them and
removes one, as nothing prunes a mapping whose account no device has any more. A
learned code sender (`codeSenders`, ADR 0092) names a registrable domain as
`site`, a `channel` (`email` or `sms`), the `sender` (a lowercase domain, or a
trimmed SMS sender of at most 32 characters) and `learnedAt`, an ISO 8601
instant; a learned keyword (delivery 9 of ADR 0092) has a `keyword` in place of
`sender`, checked by its shape alone (`codeKeywordShaped`: NFKC, 2 to 40
characters, a letter, no control character, no `[code]` or `[link]`), so a word
that the rule of what is learned (`codeKeywordAllowed`) no longer takes still
parses and is only not sent with a wait. At most 300 entries of both, one per
site, channel and sender ignoring case, and one per site, channel and keyword
after NFKC ignoring case. No page shows them. A sender whose sign-in links
always open (`linkSenders`, ADR 0092 amendment of 2026-12-24) has a registrable
domain as `site`, the mail's lowercase authenticated `domain` and `addedAt`, an
ISO 8601 instant; at most 100, one per site and domain, and 16 KiB of JSON. The
extension's settings page lists and removes them. A field whose value a site
refused (`refusedDetailValues`, ADR 0061 amendment of 2026-12-30) has the login
item's site and account, the kind of detail, the giving item's ID, field place
and revision date, and `refusedAt`; at most 50, one per field, and never the
value or a question. An omitted optional field is absent from the replacement
too: omitting `detailLinks`, `ssoMappings`, `codeSenders`, `linkSenders` or
`refusedDetailValues` removes the stored entries, as an empty list does. Callers
that change another setting must include the entries they keep. The extension's
device sync, extension profile editor and management editor send their full
edited document. This replacement rule does not enforce the combined size of
shared settings with every other profile; that remains a separate limit check.

One Cloudflare Access application covers the whole host, and a more specific
Bypass application exempts `/v1/*`, `/health`,
`/.well-known/openid-configuration`, `/.well-known/jwks.json`, which clients
call without an Access login, and the public docs at `/docs` and `/docs/*`. For
`/pair` and `/manage`, the Worker verifies the `Cf-Access-Jwt-Assertion` itself
against the team's keys, the `ACCESS_TEAM_DOMAIN` issuer and the `ACCESS_AUD`
audience. Without both secrets those routes answer 503. When the team's signing
keys cannot be fetched (an error, an answer that is not a key set, or no answer
within five seconds), owner pages answer 503 asking to try again later and the
JSON routes 503 `access_keys_unavailable`, not a refused sign-in. Pairing,
management and the extension profile editor share that one audience; the former
pairing-only audience and `ACCESS_PAIR_AUD` binding are removed
([ADR 0030 amendment](../../docs/adr/0030-pairing-without-warp.md#2026-11-07-amendment-one-access-application)).
The host-wide Owner policy permits One-time PIN sign-in without WARP. The owner
is found by token issuer and subject, never by email. The
[pairing design](../../docs/architecture.md#device-enrollment) describes the
flow.

`POST /pair` is direct pairing
([ADR 0020](../../docs/adr/0020-direct-device-pairing.md)). The extension's
background sends `{ "version": 1, "label": "…" }` with the browser's login
session. The Worker checks, in this order, the Access token, the `Origin`, the
rate limit and then the body; it creates the owner on an identity's first
pairing in the same transaction as the device (a failed pairing leaves no
owner), stores only the credential's SHA-256 and answers 201
`{ version: 1, deviceId, credential }`. `Origin` must equal
`chrome-extension://<id>` exactly for an ID in `PAIRING_EXTENSION_IDS`, a JSON
array committed in `cloudflare.config.ts` (Pateat's own production ID; a
self-hosted extension build with its own key lists its ID instead). It is not a
secret. The `PAIR_LIMITER` binding allows about 10 pairings a minute per
verified identity (issuer and subject). The body must be `application/json` and
at most 4 KiB. No CORS headers are sent, so an `OPTIONS` preflight gets 405 and
no web page can read a response; extension contexts with host access skip CORS.
Errors are `{ "error": code }`:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | Malformed JSON, an invalid label, an unknown field or another version |
| 401 | `unauthorized` | No Access token: sign in to the service first |
| 403 | `forbidden` | The Access token failed verification |
| 403 | `extension_not_allowed` | `Origin` is not a listed extension |
| 405 | `method_not_allowed` | Any method but `POST`, with `Allow: POST` |
| 413 | `payload_too_large` | The body exceeds 4 KiB |
| 415 | `unsupported_media_type` | The body is not `application/json` |
| 429 | `rate_limited` | Too many pairings by this identity, with `Retry-After: 60` |
| 500 | `internal_error` | An unexpected failure |
| 503 | `access_unavailable` | The Access secrets are missing or invalid |
| 503 | `access_keys_unavailable` | Access's signing keys could not be fetched; try again later |
| 503 | `pairing_unavailable` | `PAIRING_EXTENSION_IDS` is missing, empty or malformed |

Without an Access session, Access itself redirects to its login or answers with
its own page before the Worker runs. The extension treats a redirect, a response
that is not JSON and `401` as "sign in first" (ADR 0020).

The web UI is built from `web/` (entry `manage/index.html`) into the Worker's
static assets under `/manage`. Every request runs the Worker first, so no built
file is served before the Access check; the Worker serves the app only at its
page paths and its assets, all with a Content Security Policy that allows only
this origin's scripts and no framing. `/manage/api` answers with JSON and its
contracts are in `packages/contracts/src/manage.ts`; failures are `unauthorized`
(no token), `forbidden` (a token that fails verification, or a state-changing
request without this origin's `Origin`), `access_unavailable` (no Access
configuration) and `access_keys_unavailable` (Access's signing keys could not be
fetched). An identity that never approved a pairing has no owner and sees no
data; its settings requests answer 404 `not_paired`. Settings and recipe
revisions written here record no device as their writer. The bundle includes
GPL-3.0-only `packages/contracts` code; each page links its source and the GPL
text at the built commit, and the third-party notices served with it
(`public/manage/assets/notices.md` and the build's `licenses.md`).

Recipe revisions are immutable. A write claims the head with a conditional
statement and writes the history row in the same D1 batch, guarded by a
per-request write ID, so a losing writer changes nothing. Each head write takes
the owner's next sequence number; clients sync by passing the last `cursor` back
as `after`. A tombstone keeps its revision, and only an explicit later write can
republish the recipe. Devices revoke a recipe their chosen item cannot run with
`PUT /v1/recipes/:recipeId` and `state: "revoked"`, before generating its page
again
([ADR 0058](../../docs/adr/0058-automatic-recipe-removal.md)).

Settings replacements validate the UTF-8 JSON size of every live profile
combined with proposed shared bindings and personal-detail links, using the same
composition and schema defaults as readback. The 768 KiB limit applies to these
complete documents, not just the submitted profile: a write may not grow any of
them past it. A profile already over the limit, as stored before this check,
does not block a write that leaves it as large or makes it smaller; one whose
stored document no longer passes the schema is skipped. The owner revision
compare-and-swap protects that validation through the atomic
profile/shared-settings/device-acknowledgement batch; concurrent profile copies,
deletions, assignments or settings writes make a stale write conflict, and a
write whose `expectedRevision` is not the revision read is refused as a conflict
before the batch. A newly inserted empty profile fits whenever the selected
composition fits. Rejection is 413 `settings_limit`, with no changes to any
document, revision or device acknowledgement. The device and both profile
editors retain pending changes and explain the size refusal. Omitted
`detailLinks` clears those shared links, as settings writes replace the
document.

[Per-owner limits](../../docs/architecture.md#service-limits) live in
`src/limits.ts` and the shared recipe byte constants in `@pateat/contracts`. The
`OWNER_LIMITER` binding allows 120 requests a minute per owner on `/v1` and per
Access identity on `/manage/api`, with managed browsers counted apart. It is
checked before any body is read; over it, 429 `rate_limited` with
`Retry-After: 60`. An owner holds at most 1,000 active
recipes: a write that would add one more answers 409 `recipe_limit`. Active head
documents also share a 1.5 MiB UTF-8 byte cap, checked in the claim statement
itself on creation, republishing or a growing update. Equal and shrinking
updates and revocations always pass; tombstones and historical revisions do not
count. The shared device cache limit is 2 MiB, leaving margin for its envelope.
New recipes can initially overflow a stale device cache before later shrinking
current heads are reached. The extension saves removals and non-growing newer
heads during bounded lookahead, checkpoints its scan separately and resumes
across syncs and worker restarts without advancing past pending active changes.
A settled feed under this cap can therefore recover; see
[ADR 0013](../../docs/adr/0013-service-held-recipes-and-settings.md#amendment-durable-recovery-under-cache-pressure-2026-10-14).
The feed contains current heads, rather than every historical revision: a write
moves its recipe's head to a new increasing sequence. The same batch deletes
revisions older than the newest 10, and every earlier revision when the write
revokes the recipe. Every winning write sets the head's `last_used_at`, except a
service write that only removes layouts, and so do each accepted `/logins`
record and `/use` report while the head is active. Each layout's own last use is
kept in `recipe_layout_uses` (ADR 0060): the `/logins` record and `/use` report
of a login on it, and the service's continuation, handler and marker writes into
it; a write that drops a layout deletes its row. `GET /v1/recipes` and
`GET /manage/api/recipes` first revoke up to 50 of the owner's active recipes
whose `last_used_at` is more than 90 days old, oldest first and never an entry
recipe, as tombstones with no writing device; a write that marks one used before
its revocation lands keeps it
([ADR 0058](../../docs/adr/0058-automatic-recipe-removal.md)). The same check
then goes through up to 50 active recipes whose own `last_used_at` is within
those 90 days and removes each layout whose newer of creation and last use is
more than 90 days old, as the next revision without it, as long as another
layout stays. The write wins only while none of the removed layouts was used
since the check read their uses. A failed check is logged and the request goes
on.

`recipe_unit_sources` records which call made each unit of an active recipe
([ADR 0060](../../docs/adr/0060-recipe-layouts.md#generation-provenance)):
service-only, never synced and never in the document. A unit is named within its
layout (`layout`, null for an entry or logout recipe) by `page:<n>` (the page
whose steps start at index `n`), `handler:<i>` and `marker:<i>` (by index, as
the judge only appends them), `moved-code:<i>` (a code page on another origin,
which the judge may also name anew at its place), `list` (a chooser layout's
buttons), `account/…` or `other/…` (a chooser branch's units), `entry` or
`logout` (a logout recipe's clicks,
[ADR 0063](../../docs/adr/0063-switch-accounts-from-the-popup.md));
`packages/generation/src/units.ts` defines them and each unit's content. A row
holds the unit's `digest` (32 hex digits of the SHA-256 of that content as
canonical JSON), the recipe `revision` whose write recorded it, its `origin`
(`generated`, `judged` or `device`), the model that answered (`provider`,
`model`, `effort`, `speed`, from the call's `served` model), the prompt version,
the build, the writer device the revision records, the request log row's ID (not
a foreign key) and `created_at`, the time of the winning write. `writeRecipe`
writes the rows in the batch of the write that adds the units, only when it
wins: a generated first page or continuation page, each handler a judgement adds
(several under one log ID) and the marker it learns, a chooser's list and branch
pages, and an entry recipe. A device's active `PUT` splits each route at the
recorded pages, keeps the rows of units whose digest is unchanged, and writes
`device` rows for units it changed or added. The same batch deletes the rows of
units and layouts the document dropped, and every row of a revoked recipe.

## Claude credentials

[ADR 0015](../../docs/adr/0015-per-owner-claude-credentials.md) gives each owner
their own Claude credentials. `src/claude/` holds the only path from an owner to
a credential:

- The Worker is an OIDC issuer. `OIDC_ISSUER` is its public origin, such as
  `https://pateat.example.com` (HTTPS, no port, path or IP literal), and
  `OIDC_SIGNING_KEYS` is
  `{ "signingKeyId": "2026-10", "keys": [<private ES256 JWK>] }`.
  `mise run generate:oidc-key [kid]` prints a new value; send it straight to the
  secret that [production settings](../../docs/delivery.md#production-settings)
  names. Every listed key is published in the JWKS without `d`, and only
  `signingKeyId` signs. To rotate, add the new key, wait at least 15 minutes,
  switch `signingKeyId`, and remove the old key after five more minutes. That
  needs a private copy of the current set, since neither GitHub nor Cloudflare
  shows a stored one. Without valid settings both `/.well-known` routes answer
  503 and nothing is signed.
- The `inference_credentials` table holds one row per owner with kind `wif` and
  the identifiers of the owner's own federation rule: `fdrl_…`, the organization
  UUID, `svac_…` and `wrkspc_…`. None is a secret. The owner enters them on the
  web UI's Claude tab (`/manage/claude`) through `/manage/api/claude`, behind
  the same Access, same-origin, rate and body-size checks as the rest of
  `/manage/api`. Its test button only exchanges a token, which calls no model
  and costs nothing.
- `resolveClaudeCredential(env, ownerId)` signs a fresh assertion
  `{ iss, sub: "owner:<ownerId>", aud: "https://api.anthropic.com", iat, nbf, exp, jti }`
  that lasts five minutes. It exchanges the assertion once at
  `https://api.anthropic.com/v1/oauth/token` and returns `{ authToken }` for
  `createClaudeGenerationModel`. The `ownerId` must come from the authenticated
  request scope. Anthropic answers every denied assertion with the same 401, so
  the reason is only visible in the owner's Console authentication history.

In the owner's Claude Console (Settings → Workload identity → Connect workload →
Custom OIDC), the issuer URL is `OIDC_ISSUER`, with discovery. The federation
rule matches `subject_prefix` `owner:<ownerId>` exactly, may also match audience
`https://api.anthropic.com`, and should use the `workspace:inference` scope
where the Console offers it. On 2026-10-11 the Connect workload wizard offered
only `workspace:developer` and `org:admin`, so the owner's rule uses
`workspace:developer` with the wizard's 600-second token lifetime. That scope
also allows Files, Skills and Managed Agents in the rule's workspace; Pateat
calls only the Messages API, and each exchanged token serves one call and is
then discarded. `/manage/claude` shows these values and the saved identifiers.

## Recipe generation

[ADR 0018](../../docs/adr/0018-recipe-generation-route.md) routes, in
`packages/generation/src/generate.ts` (`@pateat/generation`, with an account
switch's logout route in `logout.ts`), which runs against D1 through
`src/recipes/backend.ts` and, for a device that holds its own key, will run
against that device's storage
([ADR 0040](../../docs/adr/0040-running-without-the-service.md)). Both answer
200 with a `status`: `recipe` or `signed-in` with the stored change,
`abstained`, `rejected`, `challenge` or `unclear`, `failed` with a code, or
`unavailable` with a reason when no model was called. A generation that fails
`invalid-output` because a check refused the model's output also names it as
`rejection`, in codes only: `{ check: "json" }` for output that was not JSON,
`{ check: "schema", issue, path }` for the first issue of the output format
(such as `max-length` at `result.alternatives`; `unknown-key` where the model
added a key, with the path ending before it), or `{ check: "plan", reason }`
with the plan check's code (such as `incompatible-role`).

- `POST /v1/recipes/generate` takes
  `{ version: 1, observation, slots, base?, branch?, signedIn?, signsInElsewhere? }`.
  Each origin and start path has one generated recipe, `gen-` and the first 32
  hex digits of the SHA-256 of the JSON `[origin, path]`; a page without `base`
  is the start of its own. The recipe holds up to three layouts
  ([ADR 0060](../../docs/adr/0060-recipe-layouts.md)); a first page writes one,
  keyed by its creation time and marked with the page's language. `base` and
  `branch` go together: `branch` names the layout continued (`<key>`, or
  `<key>:account` / `<key>:other` for a chooser's branch), and a branch the
  stored recipe does not have answers `recipe-conflict`. Without `base`, an
  active recipe is returned as is; with `base`, the page's steps are appended
  after that layout's last `advance` step, or with `base.replacesLast` take the
  place of that step when it is a click whose button stayed disabled while a
  password input opened: the page's steps must fill `password` and click the
  same element only as their last step, or the answer is `recipe-invalid`
  ([ADR 0018](../../docs/adr/0018-recipe-generation-route.md#replacing-a-disabled-final-advance)).
  A continuation whose write loses to a write of another layout, or of the
  chooser layout's other branch, is written once more onto that newer revision
  while its own layout or branch is unchanged. A stale `base` gets the current
  recipe back, a `base` whose recipe is revoked answers `recipe-revoked` while
  the revoked recipe's start page is generated again as the revision after its
  tombstone, a `base` whose recipe was not generated for this origin and its
  start path answers `recipe-conflict`. A first page on a path with no active
  recipe of its own (none, or only its tombstone) that shows exactly one of the
  origin's sign-in layouts' first page unchanged (each locator one candidate of
  the right role, an identifier field among them, and no other password input),
  read as signed out (`signedIn: false`, not `manual`) and on a path none of the
  origin's recipes names for a step, handler or passkey route, answers with that
  recipe, its path added to the recipe's `starts` (at most seven), without a
  model call; a first page on a path already in a recipe's `starts` answers with
  that recipe, and later pages, repairs, judgements and SSO requests on such a
  path are read on the recipe's start path
  ([ADR 0060](../../docs/adr/0060-recipe-layouts.md#amendment-2026-11-18-the-same-form-on-another-path-starts-the-recipe-there)).
  A first page needs room under the active recipe count limit; every generated
  page, including continuations and entry pages, needs at least 32 KiB of byte
  room before the model call. A refused write after the call also answers
  `recipe-limit`. A judge write refused for bytes keeps the page's answer
  (`challenge`, or `signed-in` once the recipe has a marker or the page is on
  another origin of the site) and is logged; only a first marker on the recipe's
  own origin refused for bytes answers `recipe-limit`. A `base` that is not a
  generated recipe ID is 400. The model maps the slots, the plan is checked with
  `validateGeneratedPage`, and the steps are stored with a conditional write. Up
  to 20 slots are accepted; a slot with a `fieldName` (and `fieldPosition` for a
  duplicate name) is a custom-field offer, and each offer names a different
  field ([ADR 0027](../../docs/adr/0027-per-account-login-routes.md)). Each
  offer the plan uses is named from the page's text for its element, such as
  `店番号` (`customSlotNames` in `packages/inference`), and the steps store that
  name instead of the request's slot ID; the model gives no names. An offer
  whose field the owner's saved bindings of the same origin and recipe ID
  already name (a `{ custom }` field of the same name, `position` and `count`)
  keeps that binding's slot name, unless the bindings give the field different
  names, the name is not a custom slot ID or equals a built-in slot or request
  slot ID, or another offer the page fills would carry it too. Every offer's
  carried name, filled on the page or not, is reserved before any page text, so
  page names are numbered apart from it
  ([ADR 0027](../../docs/adr/0027-per-account-login-routes.md#amendment-2026-10-19-slot-names-from-the-bindings)).
  Only the bindings' slot names and field references are read, and the prompt is
  unchanged. The answer that wrote the recipe adds
  `customSlots: [{ slot, offered }]` for those slots; an answer with a recipe
  another request stored has none. On a continuation, a name the `base` recipe
  already uses, compared without case, answers `failed` with `recipe-invalid`,
  whether it is carried or the name the page's text alone would give. A start
  page that offers several identifier sets (such as branch and account numbers,
  or a contract number) may get up to 3 `alternatives`, each with its own
  `slots` and `steps`, stored as further variants of the recipe's `password`
  route; the top-level `slots` and `steps` are its first variant. Each variant
  fills exactly its slots, starts on the start path and submits, so a recipe
  with alternatives is never continued. No element is filled as different slots
  in different variants, and no two variants fill the same elements. A
  continuation's answer, or a chooser branch page's, has its alternatives
  checked and dropped before its slots are named, so they name none.
  `customSlots` covers the custom slots of every variant, and the request log
  records the alternatives with the plan (on a continuation or chooser-branch
  page, only in `answer`). The answer may also name the start page's passkey
  sign-in button (`passkeyButton`); a candidate with the button role whose label
  or locator names a passkey or security key, not named like a registration and
  not used by any set or the account switch is stored as the recipe's `passkey`
  route, any other is dropped without failing the call, and a continuation's is
  dropped. The request log records the kept button. A recipe's first page that
  lists no accounts, and only it, carries `signedIn` (400 otherwise): the
  device's hint that the page shows the person signed in
  ([ADR 0035](../../docs/adr/0035-page-kinds-per-site.md)), sent to the model
  with the page. Such a page whose slots offer no `password` may carry
  `signsInElsewhere: true` (400 otherwise): the item signs in only through
  another site, so a plan that fills custom fields alone is stored as `confirm`
  whatever kind the model answered; the model is not told. A page that lists
  accounts has `slots: []`, and only such a page or a passkey-only one may (400
  otherwise): no slot, field name or value shape goes with a list, whose
  instructions say so
  ([ADR 0028](../../docs/adr/0028-account-chooser-login-pages.md#amendment-2026-10-23-sent-without-slots)).
  Every plan answers `pageKind` (`sign-in`, `confirm` or `unclear`) and
  `irreversible` (`yes`, `no` or `unclear`, for evaluation only). Each layout
  stores its first page's `pageKind` (ADR 0060): a continuation keeps the
  layout's, and a chooser branch's pages are `sign-in` whatever the model
  answers. Every layout of a recipe has the same `pageKind`, so a document
  mixing them fails validation (400 on a `PUT`), and a layout of another kind
  written by `withLoginLayout` replaces the recipe's layouts. A document also
  holds at most 20 slots over all its layouts and at most 120 KiB of JSON.
  `irreversible` is never stored on a recipe. A recipe stored without `pageKind`
  no longer validates, so it reads as revoked and its page is generated again
  rather than taken as `sign-in`.
- `POST /v1/recipes/generate` also takes
  `{ version: 1, observation, slots, repair: { recipeId, revision, layout?, step? } }`
  for a page the recipe's layouts no longer match
  ([ADR 0041](../../docs/adr/0041-repair-stale-recipes.md)): without `layout`,
  the start page of the recipe that starts on the page's path, a form or, with
  `slots: []`, a list of accounts; with `layout` and `step` together, the page
  where that layout's `step` did not show, which must follow an `advance` of a
  layout without alternatives and lists no accounts. No `base` or `branch` (400
  otherwise). An entry request takes `repair: { recipeId, revision }` for an
  entry recipe whose link or button no longer shows. A revoked recipe answers
  `recipe-revoked`; one that is not this origin's active generated recipe, or a
  layout or step the recipe does not have, `recipe-conflict`; a newer revision
  than `revision` is returned as is. A later step's page is generated as a
  continuation of the layout cut before that step. The answer is added as a new
  layout (marked with the page's language, or the stale layout's for a later
  step); with three layouts, it takes the place of the least recently used one.
  A list answered for a chooser is added to the chooser's layouts the same way.
  A start page whose kind changed, a form where a list was or the other way
  round, is written as the page's kind in the next revision. A start page that a
  layout already has, or a later step whose steps a layout already holds, writes
  nothing and returns the recipe; an answer that only adds a passkey button to a
  layout's start page is merged into that layout, and only a `sign-in` answer is
  written. Instead of the retry window, a device repairs a recipe at most once a
  UTC day, whatever came of the call: the `recipe_repairs` row is written with
  the attempt, and another repair that day answers `unavailable` with
  `repair-limit`. Spend limits, byte room and the request log apply as for a
  first page.
- `POST /v1/recipes/generate` also takes `{ version: 1, observation }` without
  `slots`: an entry request
  ([ADR 0031](../../docs/adr/0031-sign-in-entry-pages.md)) for a page without a
  login form, whose observation has no fill candidate and no `accounts`, and
  which has no other key, such as `base` or `branch` (400 otherwise). Its
  instructions are the generation role's plus one entry line, which no request
  with slots gets, and the model answers
  `{ "result": { "decision": "entry", "entry": "c2" } }` or abstains. The plan
  check accepts `entry` only for such a request and only for a `link` or
  `button` candidate whose label and locator value hold no `@`, `[email]`,
  `[masked]`, `[number]` or run of four digits, the rule of a chooser's `other`
  button (`account-text`); otherwise the call fails `invalid-output` with
  `unexpected-entry` (a request with slots), `unexpected-plan` or
  `unexpected-account-list` (an entry request answered with a plan or an account
  list), `unknown-candidate` or `incompatible-role`. The answer is stored as the
  generated recipe of the page's origin and path,
  `{ version: 1, id, revision, origin, entry: { path, target } }` with the
  candidate's locator, and returned as `recipe`; an active entry recipe there is
  returned as is. Its ID is made of `entry`, the origin and the path, apart from
  the form or list of that path, so a login or chooser recipe there does not
  refuse it; an entry stored under the path's own ID before 2026-12-25 does
  refuse a form until it is revoked. A form request answers `recipe-conflict`
  when a chooser recipe starts on its path or an entry is its `base`. The retry
  window, attempt row, spend limits, request log and revocation apply as for a
  first page; the log row has the entry request's own prompt version and records
  `{ entry }` with the candidate ID.
- `POST /v1/recipes/generate` also takes
  `{ version: 1, observation, slots: [], passkeyOnly: true, signedIn }` for a
  passkey-only start page
  ([ADR 0053](../../docs/adr/0053-passkey-only-generation.md)): no `base` or
  `branch`, and an observation with no fill candidate and no `accounts` (400
  otherwise; empty `slots` without `passkeyOnly` is 400 too). Its instructions
  are their own text, not the generation role's with a line added, and are
  logged under their own prompt version: the owner prefers instructions per page
  kind to one generalized prompt (2026-10-19), so a new kind of page gets its
  own text rather than changing the shared one. The model plans `fields: []` and
  one `submit` action on the button that signs in with an existing passkey,
  naming the same button as `passkeyButton`, or abstains. The plan check accepts
  only a `button` candidate whose label or locator names a passkey or security
  key and not a registration (the ADR 0027 word lists). The stored recipe has
  `passkeyOnly: true`, `slots: []`, one click step that submits,
  `maxSubmissions: 1` and the same button as its `passkey` route, so it has no
  `password` route. The retry window, attempt row, spend limits, request log and
  revocation apply as for a first page; it grants no passkey signing permission.
- `POST /v1/recipes/:recipeId/completion` takes
  `{ version: 1, revision, route, observation, partial?, stop?, addressOnly?, direct? }`
  for a page an effect step of that revision led to, on the recipe's origin
  ([ADR 0027](../../docs/adr/0027-per-account-login-routes.md)) or on another
  HTTPS origin that a login's tab moved to, on any route the stored recipe has:
  of its registrable domain, or, right after a credential step (a password, a
  TOTP code or a passkey answer), of any site; the service cannot see that step,
  so the extension decides when to send such a page
  ([ADR 0022](../../docs/adr/0022-login-attempts-per-tab-and-origin.md); an
  origin that is not HTTPS or is a bare public suffix answers 400). On that
  other origin the recipe's paths are not compared with the page, only markers
  learned there count, a `signed-in` marker is stored with that `origin` (or,
  when it cannot be learned, the answer is still `signed-in`), and a `challenge`
  adds no handler. `partial: true` says the description left out a disabled
  field that may not be a sign-in field
  ([ADR 0029](../../docs/adr/0029-local-sign-in-state.md)). A revision whose
  judged layout or branch has changed since other than by added handlers or
  markers, one no longer kept, or a route the stored recipe lacks, answers
  `recipe-conflict`; a write of another layout does not, and a `challenge` that
  names a handler a newer head already has brings that revision
  ([ADR 0060](../../docs/adr/0060-recipe-layouts.md#amendment-2026-12-24-a-page-is-judged-after-a-write-of-another-layout)).
  The request never names a `password` variant. On the `passkey` route, a page
  that shows a fill field of any `password` variant on any path, or its button
  on its path or a `password` route path, answers `not-judgeable`, and its path
  and every `password` route path are login paths. A page that shows one of the
  route's fill fields, of any variant (on any path), or the completion marker
  answers `not-judgeable` before any model call. An input that names itself a
  one-time code's is no fill field, even with the same locator
  ([ADR 0029](../../docs/adr/0029-local-sign-in-state.md#amendment-2026-12-25-a-code-input-with-a-sign-in-fields-locator)).
  The login paths are the step paths of every variant of the route and the
  recipe's handler paths, from the stored recipe. The judge is told which
  candidates the recipe's own elements are (`stepElements`). A `signed-in`
  marker passes `addCompletion` and is stored as `completion` in the next
  revision; one it refuses only for the marker (such as one of the recipe's own
  elements, a fifth marker or one it has) answers `signed-in` without a change.
  A `challenge` verdict that names a security-key or passkey button passes
  `addHandler` (a button of the page, not one that registers, adds, sets up,
  turns on or manages a passkey, not a step, switch, rejection or completion
  target, one handler per kind and path) and is stored as a `passkey` handler in
  the next revision. A `challenge` verdict that names a code the page does not
  say was sent to the person or comes from another source (from an authenticator
  app, or with no source said; ADR 0027, 2026-10-13), in the only input of its
  form the TOTP fill rule accepts (not limited below 6 characters) or the first
  of 6 to 8 one-digit inputs, with a button of that form or in a form that shows
  none, passes `addHandler` too (a field and button of the page, the field not
  one a route fills or another handler's, the button not a field the route
  fills, the `passkey` route's button, a switch, rejection, completion or other
  handler target, but for a `passkey` handler with a step's button,
  [ADR 0049](../../docs/adr/0049-start-at-a-later-step.md#amendment-2026-12-26-a-passkey-page-whose-button-the-form-also-has))
  and is stored as a `totp` handler; a code sent to the person by email or SMS
  is stored as a `sent-code` handler
  ([ADR 0092](../../docs/adr/0092-codes-and-links-sent-to-the-person.md)) under
  the same checks, but from 4 one-digit inputs on, and one from another source
  stores nothing. A page that takes the code itself and sends it only once its
  own button is pressed stores that handler and a `code-destination` handler
  with the code's `field`, or neither. A `challenge` verdict with `link`, a page
  that tells the person to open a mailed sign-in link, is stored as a `link`
  handler without an element, only on the `sent` route. The page may show no
  input but a search box and one for a code the opened link shows (source
  `opened-link`), which stores nothing. The handlers of one page land in the
  same next revision, and the answer carries it as `change`. The kept and
  dropped handler kinds, with the reason a handler was dropped, are logged
  without elements or values. A code the model named but the judge's own checks
  refused (its source or the TOTP fill rule, before `addHandler`) is logged the
  same way, and its request log's result carries why as `totpDropped`, or as
  `sentCodeDropped` for one sent to the person: its source when the page names
  another one or the opened sign-in link (`source-other`, `source-opened-link`),
  `unknown-field` or `unknown-submit` for an ID that is no element of the page,
  or `not-input`, `text-locator`, `not-code-field`, `code-too-short`,
  `several-code-fields`, `submit-not-button`, `submit-other-form` or
  `href-locator` (an element located by a link's path, which only a marker may
  be). A `signed-in` answer on a page that still shows the login's elements (an
  element a step or handler uses on that path, such as a `totp` handler's code
  field or button, a field any step fills, or the rejection) fails
  `addCompletion` as `login-page`, whatever the marker: the call answers
  `invalid-output` and the path keeps `challenge`.
- `stop: true` (only with the `password` route and a `branch` that names no
  chooser branch) marks the page of a `password` login's stop before its item's
  missing password
  ([ADR 0036](../../docs/adr/0036-passkey-after-the-identifier.md), owner
  2026-10-13 05:39 UTC); like the `passkey` route's name, it tells the service
  that the item has no password but a passkey. Such a page must show one of the
  route's fill fields as a password input, and not the completion marker; the
  route's other fill fields and sign-in targets do not keep it from the judge,
  but a list of accounts, a chooser recipe, another origin or a path where the
  recipe already has a `passkey` handler answers `not-judgeable` before any
  model call. The password input must match a fill target's locator exactly; a
  site that changes the field's locator is not judged (a known gap). It is
  judged with the stop's instructions, which ask only for a button that signs in
  with a passkey or security key instead of the password and name no fact of the
  account, under their own prompt version. Only a `passkey` handler is kept from
  it, through `addHandler` as above; a code is logged as not kept (`stop`), and
  `signed-in` or `rejected` stores no marker and answers `unclear`.
- `addressOnly: true` (only with the `sent` route) marks the document of that
  route's press, which submitted the address alone and keeps its form hidden
  ([ADR 0029 amendment of 2026-12-24](../../docs/adr/0029-local-sign-in-state.md#amendment-an-email-form-hidden-by-the-sent-routes-press-2026-12-24)).
  Its instructions are the usual ones, and a `challenge` keeps its handlers as
  above; any other answer is given to the login but stores no marker and leaves
  the page to be judged again. Its row is its own, so no verdict of another page
  of the path answers it. With `rejudge: true`, that decides and nothing is
  kept. Both are in the request log.
- `direct: true` (only with the `password` route, no chooser branch and none of
  `stop`, `beside` and `rejudge`) marks a code page that opened directly, with
  no step of a sign-in before it
  ([ADR 0049 amendment of 2026-12-25](../../docs/adr/0049-start-at-a-later-step.md#the-question-to-the-judge)).
  It is judged with instructions and an output schema of its own, under its own
  prompt version: `challenge` with the code only when the code finishes a
  sign-in or proves the signed-in owner's identity, else `unclear`. Only a
  `sent-code` or `totp` handler is kept from it. A page of another origin than
  the recipe's answers `not-judgeable`.

Judgements are limited once the request holds a call slot, before credentials
are resolved: `page_judgements` holds one row per recipe revision, page origin
and path, judge prompt version (its instructions and output schema; a stop's
page and a `direct` one have their own) and code source (an authenticator app's
code, a sent one, or neither; ADR 0029 amendment of 2026-11-17), so a repeat
answers `judged-signed-in` when the model answered `signed-in`, `already-judged`
when it abstained (`unclear`), and `judged-challenge`, `judged-rejected` or
`judgement-unanswered` when it judged the page `challenge` or `rejected` or the
row has no verdict, as after the request failed or while it still runs (the
row's `verdict`, ADR 0029); a row without one is taken again ten minutes after
its request began. Of two requests for the same page that pass the gate at once,
only the one that writes the row is sent; the other answers as the row does, or
`judgement-unanswered`. An abstention on a `partial` request is kept as
`partial`: another `partial` request for the path answers `already-judged`, and
one without it is judged again on the same row; that adds at most one model call
per path, as the new verdict is never `partial`.

A recipe has 200 judge requests a UTC day; the next one answers
`judgement-limit`. Each request sent to a model adds one row to
`judgement_requests`, however many model calls its fallbacks make and whatever
`page_judgements` row its verdict overwrites. One statement checks the limit and
writes the row just before the first model call, so requests running at once
never pass it together. For a paired device's own key that is before the device
is handed its first call, whether or not the device then makes it; its later
passes are not counted or refused again.
Earlier days' rows are deleted with the next one written
([ADR 0027 amendment of 2026-12-24](../../docs/adr/0027-per-account-login-routes.md#amendment-2026-12-24-every-judge-request-counts-toward-the-days-20)).

A row of another judge prompt version does not answer a repeat, so a changed
prompt judges the page again, as one that can now name a handler an earlier
prompt could not. A change to the local checks that keep a handler alone does
not; it needs a prompt change to reach pages already judged. The row is written
just before the first model request, so a request the role refuses locally
(`input-too-large`) gives the page back
([ADR 0027](../../docs/adr/0027-per-account-login-routes.md)). A stop's row is
kept as `challenge` or undecided, so it answers only later stops' pages, and a
stop's judgement counts toward the 200 a day. A page with `addressOnly` keeps
its row under the usual prompt version with `-address-only`, which answers only
a later such page with the same inputs, and only as `judged-challenge`. Rows of
older revisions or of judge prompt versions other than the current ones are
deleted once their UTC day is over.

`src/claude/calls.ts` wraps every model call. Per owner it takes one of five
call slots (`inference_locks`, freed after 90 seconds if never released; `busy`
when all are held,
[ADR 0018](../../docs/adr/0018-recipe-generation-route.md#five-calls-at-a-time)),
refuses past $100 of estimated spend a month or $50 a day (UTC, both roles
counted), and only then resolves credentials: missing, refused or failed
credentials answer `credentials-not-configured`, `credentials-rejected`,
`issuer-unavailable` or `token-exchange-failed`. Generation also re-reads the
recipe once it holds the slot, answering with a recipe another device stored
meanwhile, and refuses a page tried in the previous 10 minutes (ADR 0016),
abstentions and failures included. The attempt key is the generated recipe ID,
the path and the revision being continued (0 for a first page, the tombstone's
revision for a revoked recipe generated again), so two recipes of one origin
that lead to the same page do not block each other. A request that reaches the
model is an attempt; one the role refuses locally for its size writes no attempt
row, so its resend is refused for its size again, not `recently-tried`. Each
role asks the owner's model choices in order (`src/claude/models.ts`, saved in
`inference_model_configs` from `/manage/claude`, ADR 0014; by default Claude
Opus 5.5 then Claude Sonnet 5.5, both at effort `low`): a refusal asks the next
choice, a fast mode call that fails `rate-limited`, `provider-error` or
`timeout` asks the same model at the standard speed, a call at the standard
speed that fails `timeout` is made once more, and any other failure ends the
request. Every call runs in the same slot, checks the spend stops first, and is
charged and logged on its own. Nothing is reserved, so a stop is passed by at
most the calls running when it is crossed: a call is charged after it returns
from reported usage, or at its upper bound (64 KiB of input as tokens plus 1,024
output tokens at its rates, about $0.28 for Opus 5.5) when usage is unknown. The
`inference_log` row stores the provider, model, `effort` and `speed`, the role's
prompt version (`prompt_version`: the first 12 hex digits of the SHA-256 of its
instructions, a newline and its response format's JSON Schema, computed once per
set of instructions: the generate role has one for a form, one for an entry
request and one for a list of accounts, whose instructions add one list line),
the instructions and input as sent, the structured result, the outcome code,
usage and estimated cost. Since 2026-10-18
([ADR 0012](../../docs/adr/0012-inference-request-log.md#amendment-2026-10-18-rows-for-a-real-page-corpus))
it also records the recipe the call is for (`recipe_id`, `branch`, empty without
one), `layout` ([ADR 0060](../../docs/adr/0060-recipe-layouts.md): the layout
`branch` names, or for a recipe's first page sent to the model the key of the
layout its answer creates; null for an entry page and a first page answered
without a call), `base_revision` (the head revision when the call was made: 0
for none, the tombstone's for a revoked recipe generated again, the judged one
for the judge), `recipe_page` for generation (`first` for a page sent without a
base: a new recipe, one generated again, a list of accounts or an entry page;
`continuation` for one sent with a base, a chooser branch's pages included), for
generation `signed_in` (the request's hint), `page_kind` and `irreversible` (the
plan's answers, also for a plan the local checks refused; null when the answer
was no plan) ([ADR 0035](../../docs/adr/0035-page-kinds-per-site.md)), `build`
(`PATEAT_BUILD_REVISION`) and `observation_hash` (12 hex digits of the SHA-256
of the request's observation as JSON). `callClaude` returns the row's ID, and
once the answer's recipe write succeeds `keepLogRevision` sets `revision`; a
write refused or lost to a device leaves it null, and a failed update is logged
as `Inference log revision not kept` and never fails the request. Since the
[timings amendment](../../docs/adr/0012-inference-request-log.md#amendment-2026-10-18-request-timings),
`pre_model_ms` (from the Worker receiving the request to just before the model
call: authentication, the request limit, the route's reads, the call slot and
checks, the model configuration and the credential; a later call of the same
request includes the calls before it), `token_ms` (resolving the credential: its
D1 read, signing the assertion and the token exchange, new on every call) and
`model_ms` (the model call and its output checks) are written with the row.
`server_ms` (to the response, the recipe write included) is set on every logged
row, also one answered without a model call, by an owner-scoped update through
`waitUntil` once the route answered, so it never delays the response. It stays
null when that update failed, logged as `Inference log server time not kept`, or
when releasing the owner's call slot threw after the row was written, which
fails the request. `src/request-timing.ts` does this and adds the call's `token`
and `model` to `Server-Timing`. `answer` holds the model's own answer for every
decision, `unclear` and refused output included, before the local checks:
`{ "decision": "signed-in", "marker": "c7" }`, or a generated plan with a
passkey button the plan check dropped. A candidate or slot it names that is not
one of the request's IDs is `?`, as for a refused plan below; output the
response format refused has no answer. For `invalid-output`, the result is
`{ rejection }` when a check named it (the judge role's check of its marker
refuses without one, leaving the result empty) and, when the plan check refused
a plan, that plan as `output`: a candidate or slot that is not one of the
request's IDs becomes `?`. An unchecked string may quote the page or a field
name, so the model's text is never stored, and the Worker logs only
`Model output refused` with the role, its prompt version and the `rejection`. A
schema `path` resolves each key where the output format defines it, so a key the
format defines only in another object also ends the path as `unknown-key`; the
options of a variant are read together, so a key of a sibling option gives that
object's issue instead. For `refused`, the result is `{ refusalCategory }` with
the provider's refusal category code (for Claude, `stop_details.category`, such
as `cyber`) when it reported a short code
([ADR 0014](../../docs/adr/0014-claude-generation-provider.md)), and empty
otherwise; the provider's explanation is never stored.

A request answered without a model call is logged too
([ADR 0012](../../docs/adr/0012-inference-request-log.md#amendment-2026-10-18-requests-answered-without-a-model-call)),
by the route through `logUnsent`: one refused locally (`input-too-large`) or by
any check above, `recently-tried`, a judgement gate, `not-judgeable`, a recipe
state refusal, `incomplete-observation`, `invalid-request`, or a recipe another
request stored. Its `outcome` is the answer's code (`recipe` for a stored
recipe); `provider`, `model_id`, `result`, `answer` and the token counts are
null, the cost is 0 and nothing is charged. `request` is what the model would
have received; a judgement refused before its route is found (`recipe-revoked`,
`recipe-conflict`) has no `loginPaths`. `base_revision` is the head read when
the request arrived. A request answered the same way within 10 minutes, with the
same whole `request`, role, prompt version, origin, path, recipe, branch and
base revision, adds no row (the check and the insert are not atomic, so two
identical requests at once can both land), and past
`CLAUDE_CALL_LIMITS.unsentRowsPerDay` (500) such rows an owner's UTC day adds
none, logged as `Inference log row over the daily cap`. A failed write is logged
as `Inference log row not kept` with the role and outcome and never changes the
answer. Invalid bodies and requests answered 400 or 404 are not logged: a `base`
ID not in the `gen-…` form, a judged page of an origin no move reaches, a
missing recipe. Such a row has `server_ms` but no `pre_model_ms`, `token_ms` or
`model_ms`.

`POST /v1/recipes/:recipeId/page-sample` takes
`{ version: 1, revision, route, branch, observation }`: the signed-in page of a
login that the recipe's marker completed
([ADR 0029](../../docs/adr/0029-local-sign-in-state.md#amendment-signed-in-page-samples-2026-10-18),
owner 2026-10-18 08:05 UTC). The revision must be a kept, active revision of the
owner's recipe (404 otherwise, a tombstone, another owner's recipe and a revoked
recipe's earlier revisions included), with the route and branch, and the page on
the recipe's origin, complete, with no list of accounts and none of the password
route's fill fields, as the judge requires (400). The route then writes one
`judge` row with the outcome `sampled` (`logPageSample`): `request` is built as
the judge's request would be (`instructions`, `recipeId`, `route`, `loginPaths`
from that revision, `observation`), though the judge route answers such a page
`not-judgeable` and never sends it, under the judge's prompt version,
`base_revision` is that revision, and `provider`, `model_id`, `result`,
`answer`, `revision`, `recipe_page`, the token counts, `pre_model_ms`,
`token_ms` and `model_ms` are null, at cost 0; `server_ms` is set as on every
logged row. No model is called and no spend or judgement row is written. One
statement writes it only while the owner has no `sampled` row of the recipe and
branch from the last `PAGE_SAMPLE_INTERVAL_MS` (30 days, in
`packages/contracts/src/manage.ts`), across devices; otherwise the answer is 204
and nothing is written. Invalid bodies, 400 and 404 answers are not logged.
Sampled rows are not limited by the ten-minute rule or `unsentRowsPerDay` for
requests answered without a call, and do not count toward that daily cap; the
dashboard leaves them out, so they count neither as requests nor as failures
(agent's choices, not confirmed by the owner).

Rows older than one year are deleted whenever a request is logged and on every
`GET /v1/recipes`, because routine releases do not apply cron triggers.
`DELETE /manage/api/request-log` deletes all of the owner's rows, and the
owner's `card_form_judgements` rows, so the day's count of card judgements
starts again ([card judgement](#card-judgement)), but not the day's
`judgement_requests` rows, so no recipe gets another 200 judgements; it also
clears `device_id` and
`log_id` of the owner's `recipe_unit_sources` rows, which keep the model, prompt
version, build, revision, digest and time; a call still running then logs its
row afterwards.

`POST /v1/recipes/:recipeId/outcome` takes
`{ version: 1, revision, branch, outcome, cause?, step }`: how the first login
of that revision on a device ended
([ADR 0019](../../docs/adr/0019-local-diagnostics-and-logs.md#amendment-2026-10-18-first-login-results-for-evaluation)).
`outcome` is a `loginOutcomeSchema` code, `cause` one of
`loginOutcomeCauseSchema`'s fixed codes and `step` the attempt's step index; any
other field, a URL or free text answers 400, a body over 1 KiB 413. A recipe the
owner does not hold, a revision above its head or a revoked head's tombstone
answers 404. The `login_outcomes` row keeps the owner, recipe, branch (the
layout, ADR 0060), revision, the codes and the service's own time; the first
report of a revision is kept and any later one, from any device, is answered 204
and ignored. Its rows follow the request log's one-year retention (deleted with
the expired log rows, also on each report) and its delete-all.

`POST /v1/recipes/:recipeId/logins` takes
`{ version: 1, revision, branch, outcome, cause?, extensionBuild, totalMs, serviceMs, networkMs, personMs, pageMs }`:
one login of that revision that ended
([ADR 0055](../../docs/adr/0055-login-records-sent-to-the-service.md)). The
codes are those of `/outcome`, `extensionBuild` a 7 to 40 digit commit or
`development`, and the times whole milliseconds up to a day: `networkMs` is the
part of `serviceMs` spent to and from this service, counted only for answers
that named their `Server-Timing` `total`, and `pageMs` the time the login waited
for the site; any other field (an origin, a URL, free text, `otherMs`) answers
400, a body over 1 KiB 413. A recipe the owner does not hold, a revision above
its head, a revoked head's tombstone, or a recipe with no kept document (as
after its revocation) answers 404. Each report is one `login_timings` row: the
owner, recipe, branch (the layout), revision, the recipe's `origin` read from
the reported revision's document (or the newest kept one when that revision was
pruned), the codes, the build, the times and the service's own time. Its rows
follow the request log's one-year retention and its delete-all. The same batch
marks the recipe used (`last_used_at`) while its head is active, whichever
revision the record names, and the record's layout when the head's document has
it.

`POST /v1/recipes/:recipeId/use` takes `{ version: 1, revision, layout }`: a
login started on that revision, whatever happened after
([ADR 0058](../../docs/adr/0058-automatic-recipe-removal.md)), including the
fill-only logins and the logins that stop before an item's missing password,
which send no `/logins` record. Any other field answers 400, a body over 256
bytes 413. It sets the head's `last_used_at` to the service's time when the head
is active and the revision is at most its head, and answers 204, and marks the
layout used when the head's document has it; a recipe the owner does not hold, a
revision above its head or a revoked recipe answers 404. Nothing else is stored.

`POST /v1/recipes/:recipeId/entry-block` takes
`{ version: 1, revision, reason }`, with `reason` `left-site`, `no-sign-in` or
`sign-up`: a device pressed that revision of an entry recipe and the page after
it blocked the revision
([ADR 0031](../../docs/adr/0031-sign-in-entry-pages.md#amendment-2026-11-16-the-block-is-the-owners)).
Any other field answers 400, a body over 256 bytes 413. For the active head
revision of an entry recipe it keeps one `recipe_entry_blocks` row per recipe,
with the reason, the device and the service's time, and moves the head to the
owner's next sequence, so every device's next `GET /v1/recipes` brings the head
again with `entryBlock: { reason, blockedAt }`. The first report of a revision
wins: a repeat, from any device, changes nothing. A revision below the head,
which a newer one replaced, answers 204 and keeps nothing; a recipe the owner
does not hold, a revoked one or a revision above its head answers 404, and a
head that is no entry recipe 400. Every winning write of the recipe, a newer
revision or its revocation from a device or `/manage`, deletes the row in the
same batch, so revoking the recipe in the owner web UI ends the block and its
page is generated again. The `/manage` recipe list shows the block with the
entry. It is the owner's recipe state rather than a login record, so the
profile's `serviceReports` does not turn it off and the request log's delete-all
keeps it.

`POST /v1/device/problems` takes
`{ version: 1, extensionBuild, logId, entries }` with 1 to 100 entries
`{ seq, time, level, event, fields }`: the calling device's `warn` and `error`
local log lines, and `info` lines that say why Pateat did nothing
(`PROBLEM_INFO_LINES`), it has not sent yet
([ADR 0066](../../docs/adr/0066-problem-lines-sent-to-the-service.md)).
`extensionBuild` is the build that wrote every line, `logId` the device log's
random ID (32 hex digits), `seq` the local log's key, `time` the device's,
`level` `warn`, `error` or, for an event and outcome of `PROBLEM_INFO_LINES`,
`info`, `event` a log event name of `PROBLEM_EVENT_FIELDS`
(`packages/contracts/src/problems.ts`), never a passkey report
(`LOCAL_ONLY_EVENTS`), a fill-only login's line or an SSO hop's own login's line
(`LOCAL_ONLY_FLAGS`: `fillOnly`, `ssoChild`), and `fields` only the fields that
event lists, each of its kind (`PROBLEM_FIELD_KINDS`): codes, error names,
counts, flags, builds, recipe IDs, origins (a configured site's or an `origin:`
pseudonym), script positions and page paths. No string but a stack holds
whitespace, none `@`, `?` or `#`, only an origin `://`, and no path `;` or `=`,
so free text, a URL with a query or parameters or an email address does not
pass. Each entry is checked on its own (`problemReportEnvelopeSchema`): one that
does not pass is left out and the others are kept, so a newer extension's line
an older service does not know costs only that line; a report with no entry that
passes, or whose envelope does not pass, answers 400, and a body over 64 KiB
answers 413. Each kept line is one `problem_log` row: the owner, the device, the
log ID, `seq`, the build, the level, the event, the fields as JSON, the device's
time and the service's own time. A line whose device, log ID and `seq` are
already stored is ignored and not counted, so a retry changes nothing, and a log
made again on the device never collides with the old one's rows. A report whose
new lines would take the owner past 2,000 lines received in the last 24 hours is
refused whole with 429 and `Retry-After: 3600`; the count is read before the
insert, so two reports at once may pass it by up to one report's lines. Rows are
kept a year, like the request log (deleted with its expired rows, also on each
report), and go with the request log's Delete all.

An agent session reads them through the read-only D1 query tool, for example:

```sql
SELECT datetime(logged_at / 1000, 'unixepoch') AS at, event, level,
  json_extract(fields, '$.origin') AS origin, json_extract(fields, '$.outcome') AS outcome,
  fields, extension_build
FROM problem_log ORDER BY created_at DESC, seq DESC LIMIT 50;
```

## Card judgement

The card judgement of a payment page
([ADR 0035 amendment of 2026-12-11](../../docs/adr/0035-page-kinds-per-site.md#amendment-2026-12-11-card-details-on-payment-forms-decisions-so-far)),
in `packages/generation/src/card-form.ts` (`judgeCardForm`) and
`src/routes/card-forms.ts`, through the same backend, owner call slots, spend
stops and request log as recipe generation. `POST /v1/card-forms` takes
`{ version: 1, document, observation, frames?, deviceModel? }`: `document` is
`top` for the tab's page or `frame` for one frame's own page, described as a
login page is with its title, headings and inputs only (no `headerText`,
`nearCode`, `nearButtons` or `accounts`), whose inputs may include a
`radio-group` (the radio buttons of one `name`, located by that `name`, which no
other description holds); only a `top` document lists `frames`, up to 16, each
`{ id, parent?, origin?, title?, elementId?, name?, box, headings?, nearText? }`
(`id` as `"frame:<n>"`, `box` as `{ x, y, width, height }`) as the page around
it shows the frame element: `parent` names the listed frame it is nested in,
which must be listed before it, and then its element, headings and texts are
read from that frame's document, the top page's or another of the page's site,
and its box is offset by that frame's roughly
([ADR 0035](../../docs/adr/0035-page-kinds-per-site.md#amendment-2026-12-18-card-frames-inside-a-frame-of-the-pages-site)).
A `top` document that lists frames may have no candidates, as a page whose card
inputs are all in frames; any other document needs at least one, and no
candidate carries a login page's `split`, `characters`, `keypad` or `overlaid`,
or a judged page's `digits`.
No text of the description, a frame's included and the value of a `text`,
`label`, `accessible-name` or `password-form-text` locator, may hold a number
(`\p{Number}`): the device hides each as `[number]`, as on a signed-in page. Any
other body is 400.

It answers 200 `{ version: 1, status: "judged", purpose, details, frames? }`.
`purpose` says what the form asks for the card for: `verification` when an
account the person signed in to, or the card's issuer, asks for it to check who
they are, `payment` when the card is charged or saved to be charged, or
`unclear`
([ADR 0035](../../docs/adr/0035-page-kinds-per-site.md#amendment-2026-12-25-the-card-chosen-once-fills-a-card-verification-form)).

Its `details` name the card inputs of the document, each one at most once; each
detail is `{ candidate, field, format?, part? }` with `field` one of
`card-number`, `card-expiry`, `card-code`, `card-name`, `card-brand` and
`account-last-4` (the last four digits of the bank account the card is paid
from, the last one), `part`
a card number's digit group from 1 (no `format`) or an expiry date's `month`
(`mm`, `m`) or `year` (`yy`, `yyyy`; a select's keeps the model's, `yyyy` when
it named none, as the device matches its options by four digits or two),
`format` for `card-expiry` (a whole date's `mmyy`, `mm/yy`, `mmyyyy` or
`mm/yyyy`) and `card-name` (below), `frames` only for a `top` document, and each
frame `{ frame, role }` with `role` `same-site`, `payment-provider`, `unrelated`
or `unclear`; or
`abstained` with `no-card-form`, `ambiguous`, `insufficient-evidence` or
`unsafe-instructions`; `failed` (with `rejection` for `invalid-output`);
`unavailable`; or `model-call` for a device's own key. The role refuses an
answer as `invalid-output` with the check's code when a candidate or frame is
not the request's or is named twice, an input is one the detail's fill rule does
not admit (a holder name only in a text input, a brand only in a select or radio
group, a card number's digit group only with a `maxlength`), an input's
`autocomplete` names another detail (`autocomplete`: another card field's, or a
personal-data one such as `postal-code`, `tel` or `bday`, though a holder name's
input may be `name`, `cc-given-name` or `cc-family-name`; a sign-in one is
`sign-in-field`), a format or part does not fit the detail, a split value's
parts make no value, the inputs are in more than one form (`group`,
`several-forms`), or a frame whose `origin` is neither the page's nor of the
page's registrable domain is named `same-site` (`frame-site`). One document may
name any card detail alone, since a payment service may put the number, expiry
date and code each in its own frame; the device judges whether the page's
documents make a card (`cardFormComplete`).

A bad `account-last-4` refuses nothing: it alone is left out. That is so when
`purpose` is not `verification` or the other details are more than an expiry
date or code (`not-asked`), when its input is no text, telephone or number input
without a `maxlength` or with one of 4 (`not-input`), and when any other check
above fails for it. The request log's result carries the code as
`accountDropped`; the answer does not.

A holder name (`card-name`) in two inputs, as 姓 and 名, is kept with `part`
`family` and `given`, and any holder name's input may have a `format`: `kana`,
`half-kana`, `hiragana` or `kanji`. The role reads both from the input's own
words, not from the model, and the name itself is never sent. Inputs that do not
tell their halves are left out beside a card number, and the rest of the card is
kept. Without a card number they are refused.

Every call goes to Claude with the owner's judge models, never Clef. The owner's
card judgement requests are counted per UTC day in `card_form_judgements`, one
row each written just before its first model call, the device's own key's
included, however many calls a refusal's fallback, fast mode's retry or a
timeout's second call made; a
request answered without a call writes none, and the owner's earlier days' rows
go with the next one written. Past `CARD_FORM_JUDGEMENTS_PER_DAY` (1,000) a
request answers `unavailable` `card-form-limit` without a call. A device's own
key is checked against the count on the request's first pass only
(`deviceModel.responses` empty): once the device has paid for a call, its
request is never refused for the count. Deleting the request log
(`DELETE /manage/api/request-log`) deletes the owner's rows there too, so the
day's count starts again. Its log rows have role `card-form` (migration
`0043_inference_log_card_form` rebuilds `inference_log` for the role's `CHECK`
and creates `card_form_judgements`), no recipe columns, and the request as sent
(`{ instructions, document, observation, frames? }`). Nothing else is stored:
the device keeps the answer.

## Card choice

The choice of a card by its item's name
([ADR 0035 amendment of 2026-12-25](../../docs/adr/0035-page-kinds-per-site.md#amendment-2026-12-25-a-card-chosen-by-its-name-or-by-the-ai)),
in `packages/generation/src/card-choice.ts` (`judgeCardChoice`) and
`src/routes/card-choices.ts`, asked when the names decide no card on the device.
`POST /v1/card-choices` takes `{ version: 1, origin, login, cards,
deviceModel? }`: the page's https origin, the login item's name and 1 to 100
cards as `{ id, name }`, each ID `c1` to `c999` and used once. The device hides
long numbers and email addresses in the names (`maskedItemName`); a name that
shows four digits in a row or an `@` answers 400, as does any other field.

It answers 200 with `chosen` and one `card` ID of the request, `abstained` with
`ambiguous`, `no-match` or `unsafe-instructions`, `failed`, `unavailable`, or
`model-call` for a device's own key. An ID the request does not hold is
`invalid-output` (`unknown-card`).

It runs as the card judgement does, with the same models, and each request
counts as one of the owner's card judgements of the UTC day
(`card_form_judgements`, `card-form-limit`). Its log rows have role
`card-choice` (migration `0045_inference_log_card_choice` rebuilds
`inference_log` for the role's `CHECK`), the path `/`, and as request
`{ instructions, observation: { host, login, cards } }`, so they hold the names
as they were sent. They are deleted as every row is.

## Codes and links sent to the person

[ADR 0092](../../docs/adr/0092-codes-and-links-sent-to-the-person.md), in
`src/code-waits/` and `src/routes/code-waits.ts`. Each owner has one `CodeWaits`
Durable Object (`ctx.exports.CodeWaits`, no binding, `idFromName(ownerId)`,
SQLite storage); D1 holds nothing of it. `POST /v1/code-waits` takes
`{ site, title, channel, kind, codeLength?, choices?, sentWithinMs?, publicKey, senders? }`:
the page's registrable domain (lowercase, Public Suffix List with its private
section, no IP address), its title (at most 300 characters), `email`, `sms` or
`any`, `code`, `link` or `choice`, the code's length (4 to 10, code waits only),
the names of the page's pictures or checkboxes (`choice` waits only, 4 to 60
different names of at most 60 characters, with `email` alone), how long ago the
page that says its code was sent was requested (1 to 30,000 ms), the public
P-256 ECDH JWK the extension made for this wait, and the site's learned senders
and keywords from the owner's synced `codeSenders` as
`{ email, sms, keywords?: { email, sms }, links? }`, at most 20 of each (`links`
are the mail domains of the owner's `linkSenders` for the site): lowercase
domain names without a trailing dot, never an IP address or a bare public
suffix, trimmed SMS senders of 1 to 32 characters without control characters,
and keywords of a keyword's shape (`codeKeywordShaped`). Absent `senders` or
`keywords` is the same as none. The object stores the senders with the wait in
the clear, as they are settings the service already holds, and never logs them.
It stamps `since` with its own clock, set back by `sentWithinMs`
([ADR 0092 amendment of 2026-12-25](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-25-a-code-sent-before-its-wait));
`expires` is ten minutes after the registration. A wait is the registering
device's, and an owner holds at most 8 live waits.

`offer(source, { modelSaidYes, modelKeywords, expiresAt })` is a plain RPC
method that fumi reaches through `FumiOffer` ([below](#fumioffer)). Each wait is
matched with the senders it was registered with. It first checks the source with
Valibot (`src/code-waits/offer.ts`): an ISO timestamp or null as `receivedAt`,
bounded strings (4,096 characters for a header, 16,384 for the text), at most 20
codes of 4 to 10 ASCII letters and digits (owner, 2026-12-11 10:50 UTC), each
with fumi's `display`, and 50 `https` links of at most 2,048 characters; a
source that fails matches nothing and leaves no result. A source matches a wait
when fumi's receive time is in `[since, expires)` (none matches nothing), the
channel fits, and: for mail, the authenticated domain's (the From domain
Cloudflare authenticated, as fumi offers it) registrable domain is the site
(step 1), or the domain equals, ignoring case and a trailing dot, one of the
wait's learned `email` senders (step 2; a learned `mail.example.com` matches
neither `example.com` nor `other.example.com`, and a learned `example.com` does
not match `mail.example.com`); for SMS, which gives only codes, the text names
the site's registrable domain as a whole host name (step 1), or the sender
equals one of the wait's learned `sms` senders, both trimmed and compared
ignoring case (step 2). A text with a WebOTP line (`@site #code`) names only the
site that line gives, whatever other domains it holds; otherwise a URL or domain
in it counts, never a part of a longer name such as `notluma.com` or
`evil_luma.com`. No IP address passes as a site, a listed domain, an
authenticated domain or a link's host. Step 3 of both, for a code wait or an
`any` wait's code only, matches mail whose sender or subject, or an SMS whose
sender or text, masked as for the model check (`maskSource`, so never inside a
link or a code), holds one of the wait's learned keywords of the source's
channel (`codeKeywordIn`: after NFKC and ignoring letter case, as a whole word
with a boundary on both sides, where whitespace, punctuation (a domain's dot
included), brackets and Hiragana end a word and Han, Katakana, other letters and
digits carry it on, for every writing alike, so `SMBC` is in `【SMBC】` and
`smbc.co.jp` but not `【SMBC日興証券】`); it is sealed as `learned`, gives no
link, and an SMS whose WebOTP line names another host never meets it. Step 4,
the model check, matches a code wait that `modelSaidYes` names: mail of an
authenticated domain that is neither the site nor learned, or an SMS without a
WebOTP line (a text whose WebOTP line names another host is never asked about),
holding no learned keyword. A code wait takes the one distinct code of
`codeLength` characters (any length without one); a link wait, from mail that
passed step 1 or 2 only, the one distinct `https` link, by its normalized URL,
whose host's registrable domain is the site or a learned `email` sender itself
and that has no user name or password, and it is given that normalized URL. An
`any` wait, a `sent` login's before its next page is known
([ADR 0092, delivery 8](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#delivery-8-the-sent-route-and-the-link-page)),
takes both by those rules, a link only from mail that passed step 1 or 2, and
matches when it gets at least one; the model check is asked about it only for
its code. A link or `any` wait also takes, from mail whose authenticated domain
is exactly one of its `links`, the one link whose host's registrable domain is
the site itself, never the sender's and never a code
([ADR 0092 amendment of 2026-12-24](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-24-a-sign-in-link-from-another-domain)),
and only when the mail fits no other live wait, as a match or a candidate:
otherwise that link is left out (`withoutChosenLink`), what else matched is
given as below, and with nothing left the mail is the person's and the waits
stay `waiting`. A `choice` wait takes mail that passed step 1 or 2 and holds no
code, when its words name two or more of the wait's `choices` (`chosenIn`,
`src/code-waits/choices.ts`,
[ADR 0092 amendment of 2026-12-31](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-pictures-chosen-by-the-words-of-a-mail)):
either one line of nothing but quoted words, or one word on each line, with only
headings and empty lines between. A word that is no choice, a word given twice
or a sentence among the words makes the mail match nothing, so the person is
told of it. Such a match goes before a link wait's match of the same mail.
Exactly one matching wait is given the value (`handled`); two or more become
`ambiguous` (`not_applicable`); a matching wait that already holds a value
becomes `spoiled` (`handled`), and one already ambiguous or spoiled stays the
person's (`not_applicable`), so fumi still tells the person. Each result is kept
by `operationId` with its digest (`requestSha256`) for seven days: the same pair
again, or `receipt()`, answers it without matching again; the same `operationId`
with another hash answers `rejected` without matching or storing, as fumi's
protocol refuses a changed body under an operation, and `receipt()` answers
`not_found` for that hash. A new operation whose `expiresAt` (fumi's
`attempt.expiresAt`, or 5,000 ms after arrival) has passed when its claim would
start answers `retryable_error` with no effect and no result, so fumi may offer
the same body again. Offers run one at a time (`blockConcurrencyWhile`). If
sealing the value fails, the wait is spoiled and the source answers
`not_applicable`, as nothing of it was stored; the failure is caught so the
object is never reset.

Mail that matched no wait may still be a waiting wait's **candidate**, for the
person to say whether its link is opened (`linkCandidate`, the same amendment):
the wait takes a link, the mail was received inside it, its authenticated domain
is neither the site's, a learned sender nor one of `links`, and it holds exactly
one `https` link, without user name or password, whose host's registrable domain
is the site itself. The offer answers `not_applicable` all the same, so fumi
still tells the person. The newest mail of one domain, by its receive time,
replaces the candidate; mail of a second domain withdraws it and the wait takes
none any more, and so does the newer mail after ten changes of the candidate
(`MAX_CANDIDATE_CHANGES`), as each change costs the device one of the requests
it may send for the wait; mail that fits two waits, one that always opens its
domain's links included, is no wait's and withdraws what they hold. The wait
stays `waiting`, and `GET` answers at once
`{ status: "waiting", candidate: { seq, value } }` when the candidate's number
`seq` is above the query's `seen` (absent for none): `value` is sealed like a
value below, over `{ kind: "candidate", url, recipient, domain }`, or `null`
once withdrawn. Beside the sealed candidate the object stores the mail's domain
and receive time in the clear, only to compare the next mail with; all of it
goes when the wait gets a value, is ambiguous or spoiled, is removed, or
expires, so after ten minutes at most, and none of it is logged.

The value is stored only sealed to the wait's key: an ephemeral P-256 ECDH key,
HKDF-SHA-256 with the wait ID as salt and `pateat code-wait v1` as info, and
AES-256-GCM over `{ kind: "code", value }`, `{ kind: "link", url }` or, for an
`any` wait, `{ kind: "any", value, url }` (each `null` when the source gave
none), or `{ kind: "choice", chosen }` with the places of the named choices,
with the source's `recipient`, `sender` and `channel` (`email` or `sms`) and the
matching step that let it through (`via`: `site` for the site's own mail or an
SMS that names it, WebOTP included, `learned` for a learned sender or keyword or
for a link alone from one of `links`, `model` for the model check, from which
the extension learns the sender once its login completes) and, with `model`, the
`keywords` the model named the site by that the rule of what is learned takes
(`codeKeywordAllowed`; `modelKeywords`, at most three), which the extension
learns with the sender. A link from one of `links` is also marked
`chosen: true`. None of it is stored in the clear; `GET` answers
`{ status: "ready", value: { epk, iv, ciphertext } }`. Neither the text nor a
code, link, recipient or sender is logged. A held `GET` is woken by any change
to its wait (a value, ambiguity, spoiling, removal); 25 seconds, or the wait's
expiry if sooner, is only its bound. A hold the runtime cuts short (the object
restarted, was evicted or is overloaded: an error with `retryable` or
`overloaded` set) answers `waiting` like the bound, without an error log, and
the extension asks again. `DELETE` answers `{ given }`: true when the wait was
`ready`, so a device that stopped holding its `GET` as the value came (the
person stopped the wait or typed) can tell the person a code came, as fumi does
not for a source the service claimed. The object's alarm forgets an expired
wait's value at its expiry, keeps the wait an hour more so its `GET` answers
`expired`, then deletes it, and deletes results older than seven days.

### FumiOffer

`FumiOffer` (`src/fumi/`) is the Worker's named entrypoint that fumi's owner
`pateat` reaches over a Service Binding of the same account (fumi's
[ADR 0014](https://github.com/risu729/fumi/blob/main/docs/adr/0014-offer-sign-in-codes-and-links-to-pateat.md)),
with the methods of fumi's `RoutingOfferService`. Every answer is fumi's receipt
`{ schemaVersion: 1, operationId, result }`, with the request's `requestSha256`
when it carried one. It takes both fumi's request of before
[risu729/fumi#814](https://github.com/risu729/fumi/issues/814) and the simpler
one without `requestSha256`, `manifestSha256` and `attempt`, each optional on
its own
([amendment of 2027-01-02](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#amendment-2027-01-02-fumis-simpler-offers-and-no-caller-token)).

- `offer(request)` takes fumi's owner request (`fumi-offer-v1`): `schemaVersion`
  1, `kind` `owner`, a 64-hex `operationId`, `source`
  `{ eventId, rawSha256, receivedAt }`, `pluginId` `pateat`, `manifestVersion`
  (any string), optionally `manifestSha256`, `requestSha256` and `attempt`
  `{ generation, expiresAt }`, and
  an `input` of exactly the seven fields the manifest requests: `channel`
  (`mail` or `sms`), `from`, `to`, `subject`, `text`, `authenticatedDomain` and
  `signIn` (`{ codes: [{ value, display }], links: [{ url, host }] }`). Every
  object is strict, because fumi sends only the fields its protocol lists and
  the manifest's `offerInputFields` request; only where fumi's ADR 0014 does not
  say a field is always sent is its absence taken: a missing or `null`
  `authenticatedDomain` is `null`, and a missing `signIn.codes` or
  `signIn.links` is empty. Its digest is the SHA-256 of its canonical JSON as
  fumi sent it, without `requestSha256` and `attempt` (fumi's
  `canonicalOfferJson`: keys sorted, no number but 1), which is what fumi's
  `requestSha256` was. A request that fails the schema, cannot be made
  canonical, or carries a `requestSha256` other than its digest answers
  `rejected` and changes nothing. `FUMI_OWNER_ID` is an
  optional secret that `cloudflare.config.ts` does not declare, so releases do
  not need it (cf deploy keeps undeclared secrets); the Worker reads it with
  `Reflect.get`. While it is unset or names no row of `owners`, `FumiOffer` is
  inert: every offer answers `not_applicable` and nothing is stored. A release
  sets it when the `production` environment has a variable for it
  ([production settings](../../docs/delivery.md#production-settings)).
  Otherwise the request becomes a `CodeOffer`: the codes whose `value`, without
  the spaces and hyphens fumi keeps in a letter group (`ABC-D1E` becomes
  `ABCD1E`), is 4 to 10 ASCII letters and digits (others are dropped),
  `source.receivedAt`, the `To` header (an SMS's line) as the recipient, the
  authenticated domain as a mail's sender and the phone's `from` as an SMS's,
  the subject for mail only, and the text.
- The owner's `CodeWaits` first names, through `modelQuestions(source)`, each
  live code wait that the source matches by every rule but its sender and that
  reaches step 4. It names none for an operation that already has a result, and
  none unless some wait the source could match is still waiting or ready, so
  ordinary mail asks no model. Each named wait is asked about at once
  (`askCodeSource`, `src/code-waits/model-check.ts`) within one budget that
  starts with the first question: 3,500 ms (`MODEL_CHECK_MS`), or what is left
  before fumi's `attempt.expiresAt`, or without one 5,000 ms after the request
  arrived (`FUMI_WAIT_MS`), less 400 ms for the claim
  (`CLAIM_RESERVE_MS`) when that is less. With no budget left no model is asked,
  and an attempt already expired asks none either; then
  `offer(source, { modelSaidYes, modelKeywords, expiresAt })` matches and claims
  as above (an expired attempt answers its stored result or `retryable_error`).
- A check the budget cut short goes on in `waitUntil`, up to 15,000 ms from its
  start (`LATE_CHECK_MS`). When fumi was answered `not_applicable` and such a
  check then says `yes`, `offerLate(source, { modelSaidYes, modelKeywords })`
  gives the code to the wait it matches by the same rules. The stored result
  stays `not_applicable`
  ([amendment of 2026-12-31](../../docs/adr/0092-codes-and-links-sent-to-the-person.md#amendment-2026-12-31-a-model-check-that-answers-late)).
- Neither method asks for a token of its caller: any Worker of the account with
  a Service Binding to this entrypoint can call it. A token that fumi before
  #814 sends as the second argument is not read.
- `receipt({ schemaVersion: 1, operationId, requestSha256? })` answers the
  stored result, `not_found` when there is none, when `requestSha256` names
  another digest, or when `FUMI_OWNER_ID` names no owner, and `rejected` for a
  malformed request.
- `manifest()` answers `{ json, sha256 }`: the owner manifest's exact bytes
  (`src/fumi/manifest.ts`) and their SHA-256, which fumi's
  `GET /api/admin/routing/owner-manifest/pateat` reads and checks. Once fumi's
  owner has adopted it, fumi reads it every 5 minutes and pins new bytes by
  itself only when their `version` is above the pinned one
  ([fumi ADR 0015](https://github.com/risu729/fumi/blob/main/docs/adr/0015-name-owners-once-and-trust-their-manifests.md)):
  new bytes under the same version are refused, so every manifest change raises
  `version` (a positive integer), and a test holds each published version's
  SHA-256. The manifest is `pluginId` `pateat`, `version` `1`, `protocol`
  `fumi-offer-v1`, `mode` `exclusive`, `inputFields` `["channel"]`,
  `offerInputFields`
  `["channel", "signIn", "authenticatedDomain", "to", "from", "subject", "text"]`,
  `capabilities` `["offer"]` and `match`
  `channel == "mail" || channel == "sms"`. Its match reads only `channel`, so
  fumi evaluates it for SMS too, and it takes every source, as fumi offers
  Pateat only mail and SMS whose `signIn` holds a code or a link, and a mail
  under 15 minutes old whose subject names a one-time code though fumi found
  neither. For that one, whose lists are both empty, the answer is
  `not_applicable`.

The model check of `FumiOffer` asks whether the sender is the waiting page's
site. The question holds the wait's site and title, the channel, the sender, and
the subject (mail only) and text with every code and link masked (`maskSource`,
`src/code-waits/mask.ts`). Each is NFKC-normalized first, as fumi's extractor
reads the text, so full-width digits and letters are masked as their ASCII
forms. The links fumi offered (also HTML-escaped or percent-coded otherwise) and
every other URL (a scheme's, a `www.` host's, or a bare host followed by a path,
port, query or fragment, with balanced parentheses inside) become `[link]`; a
bare host name stays. Then each code as written (`display`) and as typed
(`value`), ignoring letter case, and its letters and digits however split by any
run of whitespace, hyphens or dashes, dots or middle dots (`482 913`,
`482 - 913`, `4 8 2 9 1 3`, `482.913`), become `[code]`. It runs through the
service's model path under the judge role, with the owner's call slots, spend
stops and Claude credential (an owner without one gets no call): Clef first
through the Workers AI binding with one yes-or-no question (yes at a probability
of 0.7 or more; below that Claude answers), then Claude with the judge's model
choices, answering `yes`, `no` or `unclear` and, with `yes`, up to three
`keywords` that name the site, copied from the masked sender or subject of a
mail or the masked sender or first line of an SMS (`createCodeSourceDecider` and
`createCodeSourceJudge` in `packages/inference/src/code-source.ts`).
`codeSourceKeywords` keeps a keyword only when it is found there as a whole word
and the rule of what is learned takes it (`codeKeywordAllowed`: 3 to 40
characters, or 2 in Chinese, Japanese or Korean writing; a letter; shaped like a
name, with an upper-case Latin letter, a digit, a dot inside or another writing
than Latin; no `[code]` or `[link]`; not a generic word of its stop list). Clef
gives none, so while the wait's site has no learned keyword on the source's
channel (`learnKeywords` of `modelQuestions`), Claude is asked beside Clef in
the same budget, once Clef's request holds a call slot, under the same
credential, slot and spend rules and logged as its own row: Clef's `yes`
decides, and takes Claude's keywords only when Claude also answered `yes` in the
budget; without it that Claude call decides, with no second one unless it found
no free slot. Only `yes` matches. An answer after the budget, a failure or an
unavailable call does not, and a call still running then goes on in `waitUntil`,
so it is charged and logged. Its request log row has the role `judge`, the
check's own prompt versions, the origin `https://<site>`, an empty path and
recipe, and as its request only the instructions and
`{ check: "code-source", site, title, channel }`: the result and the answer are
kept, with how many keywords came, never the sender, subject, text, a keyword or
a code. Two waits the model answers `yes` for are both made ambiguous, and so
are a wait matched by step 1 or 2 and another the model answers `yes` for.

### FumiLoginNotice

`FumiLoginNotice` (`src/login-notices/`) is the entrypoint of fumi's second
owner of this Worker, plugin `pateat-login-notice`
([ADR 0095](../../docs/adr/0095-close-notices-of-own-sign-ins.md)). It takes
both of fumi's request shapes, checks the request and its digest, finds the
owner and answers `receipt()` as [`FumiOffer`](#fumioffer) does, with the same
settings, and like it asks for no token of its caller. Its manifest matches mail
whose `subject` holds a word of signing in and one of a notice, and `input` is
exactly `subject`, `text` and `authenticatedDomain`. fumi notifies the person of
a matching mail whose text it cannot offer, as one over 16 KiB, so it is kept
narrow; `isSignInNotice` then decides.

`POST /v1/sign-ins` takes `{ version: 1, login, origin }`, `login` being the
login's UUID; another field answers 400 and a body over 512 bytes 413. The
owner's `CodeWaits` keeps the device, the login, the registrable domain, the
host and the first and last time in `sign_ins`, one row per host of a login. All
rows of one login on one site are one sign-in. A row is deleted an hour after
its last report. An origin without a registrable domain answers 204 and keeps
nothing.

`offer(request)` answers `handled` when the subject is a sign-in notice,
`authenticatedDomain` is of the sign-in's site, and a sign-in that no other
notice used was first or last reported between five minutes before
`source.receivedAt` (`SIGN_IN_WINDOW_MS`) and 30 seconds after it
(`SIGN_IN_LATE_MS`). When the text names hosts of the site that `login_timings`
or `sign_ins` holds, the sign-in must be to one of those. The latest one is
used, and only for this notice. Every other mail is `not_applicable`. Both
results are stored with the operation, and a new operation whose attempt expired
answers `retryable_error` and uses none. Nothing of the mail is stored or
logged.

### ManagedBrowser

`ManagedBrowser` (`src/lustret/entrypoint.ts`) serves the `/v1` routes to Pateat
in [Lustret](https://github.com/risu729/lustret)'s managed browsers
([ADR 0093](../../docs/adr/0093-recludat-managed-vault.md#amendment-settings-recipes-and-codes-in-a-managed-browser-2026-12-23)).
Only a Service Binding of the same account reaches it, and its props must be
`{ consumer: "lustret-runtime", scope: "device-v1" }`.

- Each request carries `Authorization: Bearer <token>`, an
  [OIDC token](https://developers.cloudflare.com/workers/configuration/federated-credentials/oidc-tokens/)
  that Cloudflare signs for the calling Worker, with the audience
  `pateat-api/device-v1`. Its `sub` must name the Worker `LUSTRET_WORKER_ID` of
  the account `CLOUDFLARE_ACCOUNT_ID` (`src/lustret/caller.ts`). Another or no
  token gets 403 `forbidden`. While a setting is unset every request gets 503
  `internal_error`, and so does each token while the signing keys cannot be
  read.
- `LUSTRET_OWNER_ID` names the owner. Like both settings above it is an optional
  secret that `cloudflare.config.ts` does not declare, and a release sets it
  like `FUMI_OWNER_ID`. While it is
  unset or names no row of `owners`, every device route answers 503
  `internal_error` and nothing is stored.
- The first request creates one device labelled `Lustret` in the owner's first
  profile. Its ID is derived from the owner's, so simultaneous requests create
  one row. Nobody holds its token. The 90-day idle limit does not apply, because
  there is no credential to expire.
- Once the owner revokes the device, every device route answers 401
  `device_revoked`. To allow managed browsers again, clear the row's
  `revoked_at` in D1. Its profile may have been deleted meanwhile, so set
  `profile_id` to one of the owner's profiles whose `deleted_at` is null in the
  same statement.
- `DELETE /v1/device` answers 404. The other routes behave as for a paired
  device.
- `OWNER_LIMITER` counts these requests under a key of their own.
- Limits per device hold for all managed browsers together. A recipe that one of
  them repaired is not repaired again by another on the same UTC day.
- The browsers share the device's last settings `writeId`. A browser that got no
  answer to its write can miss that the write was stored when another one wrote
  after it. It then sends its change again, against the current revision.

## Model calls a device makes with its own key

[ADR 0040](../../docs/adr/0040-running-without-the-service.md), in
`src/claude/calls.ts`. `POST /v1/recipes/generate` (recipes and entry requests),
`POST /v1/recipes/:recipeId/completion`, `POST /v1/card-forms` and
`POST /v1/card-choices` take an optional `deviceModel: { responses }` (at most
6) from a device that holds its own Anthropic API key. The route runs as usual,
but where it would call the model it answers 200
`{ version: 1, status: "model-call", call: { index, headers, body } }`: the
Messages request body (at most 160 KiB) and its `anthropic-version`,
`anthropic-beta` and `content-type` headers. The device sends it to Anthropic
and sends the request again with one more response:
`{ kind: "response", request, status, body }` (body at most 16 KiB),
`{ kind: "timeout", request }` or `{ kind: "unreachable", request }`, where
`request` is the hex SHA-256 of the body it answers. The service takes response
`index` in place of call `index`; a response whose hash does not match the body
built now is asked for again with the same index. In this mode the route first
runs without writes to learn whether another call is needed, and writes the
attempt record, log rows and recipe only in the run that has every response.

Such calls need no credential on the service and skip its spend stops. Each is
logged with `source = 'device'` (migration `0032_inference_log_source`), its
cost from the reported usage, `token_ms` and `model_ms` null, and nothing added
to `inference_spend`. The automatic stop of fast mode counts the rows of its own
source only.

## Schema and tests

`src/db/schema.ts` is the Drizzle schema. Run
`mise run //services/api:generate:migrations` after changing it and commit the
generated `migrations/`; `//services/api:check:migrations` fails when they
drift. Vitest applies the committed migrations to a local Miniflare D1 database.
Sync tests seed synthetic owners and devices directly; pairing and owner tests
sign synthetic Access tokens with keys generated per run
(`test/access-helpers.ts`) and use a synthetic extension ID. Claude credential
tests use a synthetic issuer key generated per run and a fake token endpoint;
they never reach Anthropic. Generation tests also answer the Messages API
locally with synthetic plans and judgements. The concurrency cases interleave
requests in one local runtime; they do not demonstrate hosted D1 behavior.

Adding a NOT NULL column makes Drizzle rebuild the table (create
`__new_<table>`, copy, drop, rename). D1 enforces foreign keys and no pragma
turns that off, so the rebuild fails with `SQLITE_CONSTRAINT_FOREIGNKEY` for a
table that other rows reference, such as `devices`; a table nothing references
rebuilds fine. Declare such a column with `.notNull().default(0)`, so that
Drizzle emits `ALTER TABLE ... ADD ... DEFAULT 0 NOT NULL`, then append an
`UPDATE` by hand for the real values, as `migrations/0007_device_last_used.sql`
does. The tests start from an empty database, so seed referencing rows before
trying such a migration. A new `devices` column the hosted smoke checks must set
goes into `seedOwner()` in `smoke/hosted.ts` as well.

`cloudflare.config.ts` is the production configuration and `worker-runtime.ts`
holds the compatibility settings it shares with Vitest. The credential-free
build and prebuilt dry run validate the exact `.cloudflare/output/v1/` artifact,
and the local artifact smoke test executes that bundle in workerd. None of this
demonstrates a deployed service or the service acceptance gates in
[the delivery plan](../../docs/delivery.md).

## Hosted smoke checks

After each release activates and `/health` reports its revision, the deploy job
runs `smoke/hosted.ts` against the hosted server. It checks that `/manage` and
`/manage/api/devices` are answered by Access even with a forged
`Cf-Access-Jwt-Assertion`. It then seeds two synthetic owners with IDs starting
`smoke-`, each with one device whose credential it generates and stores only as
a SHA-256 digest, through the D1 REST API with the deploy token. Pairing a
device needs an owner's Access sign-in, so the job writes the device itself;
synthetic owners get no `owner_identities` row, so no sign-in can reach them.
Over HTTPS the checks cover missing and unknown credentials, settings and recipe
round trips, owners neither seeing nor changing each other's data, and
`DELETE /v1/device` followed by `device_revoked`. Every row of every `smoke-`
owner is deleted before and after the checks, also after a failed check. A run
killed by its timeout or a cancel leaves its rows until the next release removes
them; their device credentials were never stored or printed. Cleanup removes
every `smoke-` owner, so the checks run only inside the deploy job's
`server-production` lock. A failed check fails the release. The checks never
call inference.

`test/hosted-smoke.test.ts` runs the same checks against the local Worker, so a
contract or schema change that would break them fails CI first; it also requires
`OWNER_TABLES` to list every table with an `owner_id` column, which cleanup
depends on.

The Worker bundles `packages/contracts` and `packages/inference`, which are
GPL-3.0-only, and the Apache-2.0 AI SDK. Running it is not
conveying it, but assess that combination as [LICENSING.md](../../LICENSING.md)
requires before distributing a built Worker.

The configuration records the bootstrapped D1 database; the public host
`pateat.takuk.me`, the account, credentials and Access applications are owner
settings outside the repository. The server delivery workflow runs after every
successful main CI and releases the newest tested main revision
([delivery](../../docs/delivery.md)).
