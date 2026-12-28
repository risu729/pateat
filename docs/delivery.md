# CI and server delivery

Status: CI and guarded server delivery after main CI are implemented, and the
service has been released automatically to `pateat.takuk.me` since 2026-10-11.
Main pushes update the [extension release PR](#extension-releases). Merging
that PR triggers tagging, packing and publication. A manual dry run only
packs the artifacts. The first release,
[v0.1.0](https://github.com/risu729/pateat/releases/tag/v0.1.0), was published
on 2026-12-24 with the ZIP and the
[managed extension](#managed-extension-packaging). Chrome Web Store
publishing if its policies allow and a mode without the service are planned
for [phase 3](plan.md#phase-3-public-release).

## Current foundation workflows

`ci.yml` runs the complete mise/hk graph on every main push and on manual runs,
and on every PR except for
[the tests that its change cannot affect](#changes-that-skip-the-long-tests). It
is split over these jobs (times from two runs of one PR on 2026-12-24):

| Job | Runs | When | Time |
| --- | --- | --- | --- |
| `Verify` | `mise run check` with `PATEAT_SKIP_E2E=1`, `PATEAT_SKIP_ORDERS=1`, `PATEAT_SKIP_COMPONENTS=1`, `PATEAT_SKIP_SERVICE=1` and `PATEAT_COVERAGE=1`: hk's static checks, every typecheck, every other unit test (with [coverage](development.md#test-coverage)) and the server build checks, without a browser, with hk's findings and failed steps also reported as GitHub annotations and in the job summary (`--github-annotations`, added when `GITHUB_ACTIONS` is set); on a main push it also packs the server and docs artifacts | always | 3 to 4 minutes |
| `Suites (options)` | `mise run test:suites:options`: the Chromium component suite `//tests/options:test` beside `//packages/contracts:test:orders`, the walks over every order of events of the small logins (with coverage) | unless the change [cannot affect it](#changes-that-skip-the-long-tests) | about 2.5 minutes |
| `Suites (service)` | `mise run test:suites:service`: the service's tests (`//services/api:test`) beside the Chromium component suites `//apps/extension:test:dom` and `//tests/manage:test` (with coverage) | as above | 2 to 2.5 minutes |
| `Orders and components` | rejects failed, cancelled or unexpectedly skipped `Suites` runs; the ruleset requires this name | skipped on matrix success | seconds |
| `Browser (1/5)` to `(5/5)` | `mise run //tests/extension:test` with `PATEAT_E2E_SHARD=<n>/5`, the packaged-extension Playwright suite, three tests at a time | as above | 2.5 to 4 minutes |
| `Browser` | rejects failed, cancelled or unexpectedly skipped browser runs | skipped on matrix success | seconds |
| `Deploy tested server` | releases the tested server (below) | main push after all verification jobs succeeded | about 1 minute |
| `Deploy tested docs` | releases the tested docs website ([docs website delivery](#docs-website-delivery)) | main push after all verification jobs succeeded | about 1 minute expected |

Rules and their reasons:

- No workflow-level path filters: a skipped workflow reports no required checks.
- The four `PATEAT_SKIP_*` variables only move work into parallel jobs; a local
  `mise run check` without them runs everything. The order walks, the Chromium
  component suites and the service's tests leave `Verify` because beside its
  unit tests they compete for the four CPUs. For example, each walk took about
  50 s there and hit Vitest's 5 s test timeout
  ([run 40034957203](https://github.com/risu729/pateat/actions/runs/40034957203)).
  With the variables set, `Verify` also leaves out the extension builds, which
  only the moved suites read.
- In a local `mise run check`, the long suites take turns instead: the order
  walks start after the unit tests and every component suite but
  `//tests/options:test`, which CI runs beside them, and the Playwright suite
  starts after the walks. On a busy machine they ran past their time limits side
  by side, which failed tests that a run on their own passed
  ([#2403](https://github.com/risu729/pateat/issues/2403)). The default limits
  leave room for a machine a few times slower than CI's, since they only stop a
  test that hangs.
- The component suites start after the builds and run side by side, each on a
  port of its own.
- The Playwright suite runs as five shards with three workers each, split by
  test (`fullyParallel`). `tests/extension/shard-reporter.ts` deals the tests
  out in turn, keeping a `serial` or `default` mode suite together, because
  Playwright's contiguous ranges put all 21 `login-generation.spec.ts` tests in
  one shard
  ([run 39795207166](https://github.com/risu729/pateat/actions/runs/39795207166)).
- Browsers are installed without `--with-deps`: the `ubuntu-26.04` image already
  has every library Chromium links and the tests are headless, while apt once
  spent 8 to 9.5 minutes fetching fonts and `xvfb` from a slow Azure mirror.
  `Verify` and the shard that holds `vaultwarden.spec.ts` run the pinned
  Vaultwarden and Mailpit images from `ghcr.io` with the runner's Docker
  ([Vaultwarden test server](development.md#vaultwarden-test-server)).
- No Windows job (owner, 2026-10-12): the tests drive Playwright's Chromium, no
  extension code branches on the platform, and no Pateat defect was ever found
  only on Windows. Installed Chrome on Windows is covered by the real-Chrome
  checks.
- A newer push to a PR cancels its older run; each main push finishes its own
  run, otherwise frequent merges would cancel every main run before it could
  deploy. A main run can still end `cancelled` when its waiting
  `Deploy tested server` job is replaced by a later one (see below); that is
  expected.
- Linux jobs pin `ubuntu-26.04`. Check the individual browser shards when the
  `Browser` guard skips. Both deploy jobs depend on the suites directly.
- `.github/actions/setup` holds the mise install (`jdx/mise-action` with the
  pinned mise version, which runs `mise install --locked` because `mise.lock`
  exists) and, with `browser: "true"`, the browser install, for every job in
  `ci.yml`, `pricing.yml` and `release.yml` that runs mise; the first `mise run`
  or `mise exec` of the job then makes the frozen aube install. Jobs call it as
  `uses: $/.github/actions/setup`, GitHub's
  [self-repository syntax](https://github.blog/changelog/2026-07-30-reference-same-repository-actions-with-self-repository-syntax/),
  which loads it from the running commit and lets
  `.github/workflows/actions.lock` record the actions it uses; arbitre flags the
  `./` form.

### Changes that skip the long tests

The `Suites` and `Browser` jobs of a pull request end after a few seconds when
the change cannot affect them, which frees seven runners for other pull
requests. [`test-scope.sh`](../.github/scripts/test-scope.sh) compares the merge
commit with its base. It lists the files that cannot change their results, such
as `docs/`, `apps/docs/`, `hk.pkl` and the workflows other than `ci.yml`.
Tailwind scans these files too in the settings component suite, but they can
only add rules for class names that no tested page has. A change to any other
file runs the tests. `Verify` runs on every pull request, and a main push always
runs every job in full, so the server is only released after the whole set.

Of the 412 commits on main from 2026-11-24 to 2026-12-24, 50 changed only listed
files. Until 2026-11-06 a `Changes` job with dorny/paths-filter decided this.
The owner removed it after it hung for 10 minutes on a main push, failed
`CI Check` and stopped that deployment
([run 42060813609](https://github.com/risu729/pateat/actions/runs/42060813609)).
Each job now decides for itself with one local `git diff`, so no other job can
hold it up. The owner suggested running only what a change affects on 2026-12-24
(11:24 UTC).

### Other workflows

- `codeql.yml` analyzes TypeScript/JavaScript and Actions on every PR, every
  main push and weekly. Like CI, only a newer PR push cancels a running
  analysis, so every main commit keeps its own result. It needs no Actions
  cache: dependency caching is off by default in advanced setup and its TRAP
  cache is disabled, so the workflow sets `cache-mode: none`.
- [`mise-audit.yml`](../.github/workflows/mise-audit.yml) checks tool versions
  across the monorepo on PRs that change `mise*.toml`, `mise.lock` or the audit
  workflow. It also runs on every main push, daily and on manual dispatch.
  The optional `Audit mise tools` job warns on findings and uploads SARIF to
  code scanning. Agents adding or updating tools should review those alerts.
  An incomplete audit fails the job without replacing the previous report.
- `pricing.yml` refreshes the committed Claude rates daily (ADR 0014). The
  `Refresh Claude rates` job, with a read-only token, runs the pricing task and
  hands a changed file to the `Propose the change` job. `Propose the change`
  runs no repository code. It uses the bot App's token
  ([extension releases](#extension-releases)) from the `release` environment to
  commit the file to `pricing/claude-rates` through the contents API, so GitHub
  signs the commit, and to open the PR, or to close a stale one when the page
  lists main's rates again. The new PR, or the new commit on an open one, starts
  CI because the App's token made it; the job token's would not, and the
  repository does not let GitHub Actions create or approve pull requests (owner,
  2026-11-07 13:25 UTC: "use the bot app for the automatic pricing updates"). A
  PR from a fork with the same branch name is ignored.
- `release.yml` maintains the extension release PR and publishes merged ones
  ([extension releases](#extension-releases)).

GitHub Code Quality is not used: since its
[2026-07-20 general availability](https://github.blog/changelog/2026-06-16-github-code-quality-generally-available-july-20-2026)
it is a paid product for GitHub Team and Enterprise Cloud organizations, and
this repository is user-owned. On 2026-10-11 the owner removed its ruleset rule
here and in the other active risu729 repositories. See [merging](#merging).

A main-push `Verify` job packages the production Worker output that it built and
checked, with repository, revision, run ID and per-file hashes, plus the
committed top-level D1 migration files (`services/api/migrations/*.sql`) and the
D1 database ID recorded in the build, and uploads it as `server-<sha>`
(overwritten when "Re-run all jobs" packs the revision again). The `pateat`
database was bootstrapped on 2026-10-11 in the owner's account with an APAC
location hint, and its ID is in `cloudflare.config.ts`; packing refuses a build
whose `DB` binding has no ID, because cf deploy would provision a new database.
The deploy job of the same run downloads that artifact, so no later run, attempt
or branch can substitute another one; a failed deployment is retried with
"Re-run failed jobs" (the artifact stays) or "Re-run all jobs"; a retry of a
revision that is already live repeats the release, so the readback and smoke
checks run again. The service browser tests in the browser shards build their
own copy of the Worker output. The setup order below sets the release
credentials last, after pairing works through Access; the typed-code enrollment
did when the owner paired on 2026-10-11. Installed Chrome first paired directly
with the deployed service on 2026-10-11
([device enrollment](architecture.md#device-enrollment)). A deployment also
needs the `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` settings; the owner pages and
pairing answer 503 without either, and cf refuses to deploy without both.
Artifact tests reject tampering and mismatched provenance.

### Production settings

The owner decided these on 2026-10-11, following the kogane repository:

- Host: the Worker serves only `pateat.takuk.me`, which the infra repository
  [attaches](#hostnames-and-routes); `workers.dev` and version preview URLs stay
  off (`cloudflare.config.ts`).
- Access: one Access application covers the whole host, so a new route is
  protected by default. Its reusable Owner policy admits the owner's One-time
  PIN sign-in; WARP is not a requirement. A more specific Access application
  with a Bypass policy exempts `/v1/*` (device credentials), `/health` (release
  check), `/.well-known/openid-configuration` and `/.well-known/jwks.json`
  (anonymous Workload Identity Federation metadata), and `/docs` and `/docs/*`
  (public docs). The Worker verifies the Access token itself on pairing,
  management and the extension profile editor. `POST /pair` must not be added to
  the Bypass application: it needs the owner's Access session.
- Pairing shares the host-wide Access application with `/manage` and
  `/extension/profiles`. On 2026-11-07 the owner approved removing the redundant
  "pateat pair" application: both applications already used the same Owner
  policy, so the former pairing-only audience no longer provided a separate
  permission boundary
  ([ADR 0030 amendment](adr/0030-pairing-without-warp.md#2026-11-07-amendment-one-access-application)).
  The Worker accepts `ACCESS_AUD` only and no longer declares `ACCESS_PAIR_AUD`.
  The sign-in tab stays at `/pair/signed-in`; signing in there creates no
  device. Remove the child Access application before releasing this cleanup: the
  existing Worker already accepts the parent audience, whereas leaving the child
  would make Access issue an audience the updated Worker rejects. An obsolete
  stored secret does not restore acceptance. If old path-scoped cookies cause a
  redirect loop, see the [operations runbook](operations.md). After signing in
  on a vendor's machine, end the Access session at
  `https://<team domain>/cdn-cgi/access/logout`.
- Pairing extension IDs: `PAIRING_EXTENSION_IDS` is a committed JSON variable in
  `cloudflare.config.ts` that lists Pateat's production extension ID. It is not
  a secret, workflows do not synchronize it, and it needs no GitHub environment
  variable or Worker secret; a release deploys the committed list.
- Worker settings: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `OIDC_ISSUER`,
  `FUMI_OWNER_ID`, `FUMI_WORKER_ID`, `CLOUDFLARE_ACCOUNT_ID`,
  `LUSTRET_WORKER_ID` and `LUSTRET_OWNER_ID` are not secret. Their source is a
  variable of the same name in the `production` environment, declared in the
  private `infra` repository, and every release sends them to the Worker
  ([handbook](https://github.com/risu729/handbook/blob/main/development/worker-settings.md)).
  Change a value there. A release leaves out a name without a variable, and the
  Worker keeps the value it holds, so removing a variable does not remove the
  setting. The Worker stores them as secrets, as it did when the first of them
  were set by hand on 2026-10-11 and 2026-12-11. The job log shows the values.
  That was weighed on 2026-12-25: the first three are visible to anyone who
  opens the service without a sign-in, and an owner ID is a UUID, which can show
  when the owner was created and gives no access. Neither does the account ID,
  which the job log showed before, or the ID of a Worker.
- Owner IDs: `FUMI_OWNER_ID` names the owner whose code waits and sign-ins
  fumi's offers go to
  ([ADR 0092](adr/0092-codes-and-links-sent-to-the-person.md),
  [ADR 0095](adr/0095-close-notices-of-own-sign-ins.md)), and `LUSTRET_OWNER_ID`
  the owner of [`ManagedBrowser`](../services/api/README.md#managedbrowser).
  Both are optional and not declared in `cloudflare.config.ts`: a release sends
  each declared secret that it has no value for as an `inherit` binding, which
  the API refuses for a secret the Worker does not hold. While one is unset or
  names no owner, `FumiOffer` and `FumiLoginNotice` answer `not_applicable` and
  `ManagedBrowser` answers 503.
- Lustret's Worker: `LUSTRET_WORKER_ID` is the ID of the one Worker that
  `ManagedBrowser` answers, and `CLOUDFLARE_ACCOUNT_ID`, which the release also
  deploys with, names the issuer of its token. Both are optional and undeclared
  like the owner IDs. While one is unset, `ManagedBrowser` answers 503. A Worker
  that is deleted and created again gets a new ID.
- fumi's Worker: `FUMI_WORKER_ID` is the ID of the one Worker that offers codes
  to `FumiOffer` and sign-in notices to `FumiLoginNotice`, optional and
  undeclared like the others. The check also needs `CLOUDFLARE_ACCOUNT_ID`.
  While one is unset, every offer fails: no code or link reaches Pateat, and no
  sign-in notice is closed.
- Worker secret: the source of `OIDC_SIGNING_KEYS` is the secret of the same
  name in the `production` environment, and every release overwrites the
  Worker's value with it (owner, 2026-12-25 03:16 UTC, for every repository at
  06:20 UTC). The environment does not have it yet, so the Worker keeps the
  value set by hand during bootstrap. That value was not copied, because
  Cloudflare never shows a stored secret again. Replace it with
  `mise run --no-deps generate:oidc-key <new kid> | gh secret set OIDC_SIGNING_KEYS --repo risu729/pateat --env production`,
  and the next release sends it. GitHub does not show a stored secret either, so
  this command cannot publish the old key beside the new one: after each such
  replacement Claude may refuse tokens until it reads the new key. The
  [rotation](../services/api/README.md#claude-credentials) without that gap
  allows at least 15 minutes for it and needs a private copy of the current set.
  Do not set the keys on Cloudflare: the next release would overwrite them, and
  an edit in the dashboard can make `cf` refuse that release. A release fails
  when neither GitHub nor the Worker has them, because `cloudflare.config.ts`
  declares them.
- A new Worker: cf refuses to create one without its declared secrets, so the
  first deploy passes the four declared ones at once with
  `cf deploy --prebuilt --mode production --secrets-file <file>` (JSON) and
  deletes the file afterwards. With several accounts visible to the login, cf
  also needs `CLOUDFLARE_ACCOUNT_ID`.
- Delivery: the `Deploy tested server` job of `ci.yml` releases automatically
  after all three verification suites pass on a main push (the owner chose this
  single workflow on 2026-10-12; it replaced a separate `deploy-server.yml`
  started by `workflow_run`).
- Preview: there is no preview deployment for now. Without the owner web UI
  there is nothing to review in a browser: the routes outside Access are
  `/health`, the OIDC discovery documents and the device-authenticated `/v1/*`,
  which the Worker tests cover, and a useful preview would need its own D1
  database and Access setup. Add a `worker-preview` deployment with a separate
  preview D1 binding, as biwa does for its docs, when the owner web UI exists.
  The web UI now exists; adding the preview is not scheduled yet.

The deploy job has no enable switch: the owner decided on 2026-10-11 that every
successful main-push CI run starts a release. Until the production credentials
exist, each run fails at the job's first step without changing anything. Set the
release credentials last: first bootstrap the Worker, then its
[Custom Domain](#hostnames-and-routes), the Access applications and the Worker
secrets, and verify pairing through Access; otherwise a release would apply
migrations and then fail to activate a missing Worker. Then set the `production`
environment variables `CLOUDFLARE_ACCOUNT_ID`, `SERVER_WORKER=pateat-api` and
`SERVER_HEALTH_URL=https://pateat.takuk.me/health`; the account ID is not a
secret. Add the variables of the [Worker settings](#production-settings) there
too. Put the `CLOUDFLARE_API_TOKEN` secret in the `production` environment only.
The owner chose on 2026-10-11 to use this one token for both the migrations and
the deployment, as in kogane, because both run in the same job. It is an Account
API token, not a user API token, so it does not depend on one person's login,
and its scope is as narrow as Cloudflare allows (owner decision, 2026-10-11).
The token created on 2026-10-11 is "pateat-github-actions-production" with
Individual Workers Editor on `pateat-api` only and D1 Write for the whole
account, because the dashboard offers no per-database D1 scope. The release
limits itself to the recorded database ID. The `production` environment accepts
deployments only from `main` (Deployment branches and tags: selected branch rule
`main`, set by the owner on 2026-10-11), so a workflow on another branch cannot
read the token. This repository does not supply or provision them.

Each main push releases its own tested revision, but only when that revision is
ahead of the live server. Main often gains merges faster than CI finishes, so
releases can reach the lock out of order, and the lock keeps only one waiting
job: a job that arrives later cancels the one already waiting, whichever
revision it holds. The server can therefore stay on an older revision until the
next main push releases; re-running the cancelled deploy job releases that
revision if it is still ahead of the live one. Inside the non-cancelling lock
the job compares the revision with the one `/health` reports and releases only
one that is ahead of it, so the server never moves back; an identical or older
revision is skipped with a note in the step summary, except that a retry (run
attempt 2 or later) of the live revision repeats the release. When `/health`
gives no revision, only the current main head may be released. A live revision
that is not on main fails the run instead of skipping, and every later run fails
the same way: the owner puts a main revision live by hand (a local `cf deploy`
of that checkout with the production token), after which the next main push
releases normally. (The earlier `workflow_run` design released the newest main
revision whose CI had passed, which needed a run lookup, and `workflow_dispatch`
with a CI run ID for retries and replacements. The owner dropped both on
2026-10-12: the job releases its own run's artifact, a retry is a re-run, and no
dispatch replaces a live revision outside main.) A waiting release that is
cancelled makes its run show as cancelled even though verification passed. The
job fails before any change when the token is empty or the account ID is not a
32-character hex ID. It restores only the hashed artifact of its own run
(revision, run ID, event, branch, per-file and migration digests, Worker name,
the account ID and a health URL on the public host), applies the
released migrations, deploys through the pinned action without rebuilding, and
verifies returned deployment IDs and the hosted revision; it tries `/health` up
to 30 times, 2 seconds apart, while the new version propagates. The action
creates the 100% deployment and then reads it back from the Cloudflare API
within a fixed 30 seconds; it never repeats an upload or activation itself, and
a late or missing answer fails with `deployment_readback_pending`. On
2026-10-12, three of four releases between 12:26 and 12:54 UTC failed in
activation: ffa712f and e199920 with `deployment_readback_pending` (about 31.5 s
after the upload; the passing releases read the deployment back about 3 s after
it), and 0a73b56 with `504 Gateway Timeout` on the version upload (no version or
deployment was created). The action prints no HTTP statuses, so the reason for
the missing readback (error 10336 "not visible yet" or no timely answer) is not
confirmed. The job therefore runs the activation a second time, right away, when
the first one fails. Until 2026-11-06 it first waited 30 seconds; the owner
removed that fixed wait (in 100 main runs from 2026-10-20 the retry ran once, in
[run 41823239311](https://github.com/risu729/pateat/actions/runs/41823239311),
and passed). The retry must pass the same strict readback, and when both fail
the job fails (check `/health` before re-running; a re-run is safe in either
case). The retry runs after any failed first activation, including a readback
that found a different current deployment, which the action alone would refuse;
only an out-of-band change (a dashboard rollback, a manual `cf deploy`) within
that window can cause it, and the retry then deploys the newest released build
over it. The lock serializes releases, so a retry never re-activates an older
version. Before `cf d1 migrations apply`, it reads the database by the recorded
ID and requires the name `pateat`; afterwards no migration may remain unapplied.
A failed migration stops the release before activation. Before the first public
release, migrations need not be additive and the previously serving Worker need
not keep running on the new schema
([compatibility before 1.0](development.md#compatibility-before-10));
cf compares applied migrations by name only, so an applied migration file is
never edited. `cf d1 migrations` is a preview command of the pinned beta cf;
recheck this step when cf is updated. Only the activation is retried
automatically, once; otherwise the next successful main CI run releases its
revision if that is ahead of the live one, or re-run the failed main run's jobs.
A release [names no hostname](#hostnames-and-routes). The complete service
release gates below remain planned, including automatic promotion/failure
acknowledgement.

## Extension releases

`release.yml` ("Extension release") releases the extension the way biwa does
with release-plz (owner, 2026-11-03 03:19 UTC:
"make the release workflow run on merge, like biwa's"), with
[release-please](https://github.com/googleapis/release-please-action):

1. Every push to main runs the `Release PR` job, which opens or updates one
   release PR. It raises `version` in the root `package.json` and in
   `apps/extension/package.json` (x.y.z) and adds the release's section to
   `CHANGELOG.md`, from the Conventional Commit titles since the last release:
   `feat` and breaking changes raise the minor version and `fix`, `perf` and
   `revert` the patch version, while 0.x lasts (`bump-minor-pre-major`). Commits
   that touch only `services/`, `apps/docs/`, `docs/` or `tests/` are left out,
   since the service and the docs website deploy on their own.
   `release-please-config.json` and `.release-please-manifest.json` hold the
   settings and the last released version; `bootstrap-sha` is where the history
   starts. `bun.lock` keeps the old workspace version, which installs accept.
2. Merging the release PR is the release. On that push the same job tags
   `v<version>` at the merge commit and creates a draft GitHub Release with the
   changelog section. The owner authorized an agent to merge the release PR
   ("I think an agent may merge the release-please PR"), and on 2026-12-26
   08:50 UTC chose that later releases are published without asking once CI
   passes. Review it under the [merge rules](#merging) and check both builds
   before merging: a dry run on the head that is merged.
3. The `Pack` job (read-only token) checks out that commit, installs the locked
   tools and dependencies, runs `mise run check:sdk-source` and
   `mise run //apps/extension:zip` with `PATEAT_RELEASE=true`, the release build
   ([ADR 0019](adr/0019-local-diagnostics-and-logs.md#amendment-debug-logging-stays-on-before-publishing)),
   then `.github/scripts/extension-release.mjs pack`, adds the
   [managed CRX](#managed-extension-packaging), and checks that the packed tag
   is the one release-please made.
4. The `Publish release` job, which alone holds `contents: write` and never
   checks out or runs repository code, downloads the packed files, checks
   `SHA256SUMS` and that the release text names this commit and tag, attaches
   the ZIP, the CRX and `SHA256SUMS` to the draft, appends the release text to
   it and publishes it as the latest release. If `Pack` or `Publish release`
   fails, the release stays a draft with its tag; fix the cause and re-run the
   failed jobs. Immutable releases are on, so a published release's tag and
   files can no longer change; the files go onto the draft before it is
   published, never after.

The release PR and the tag are made with the bot GitHub App's token, because a
PR or tag made with `GITHUB_TOKEN` starts no workflow and the release PR would
get no checks. The App's client ID is the repository variable
`BOT_APP_CLIENT_ID`, which a job's `if` can read (an environment's variables
come only after the job starts), and its private key is the `release`
environment's secret `BOT_PRIVATE_KEY`; the App needs contents and pull requests
write access to this repository. The `release` environment accepts only `main`,
so a workflow on another branch cannot read the key (owner, 2026-11-07 13:25
UTC). `pricing.yml` uses the same App and environment for its rates PR. Until
the variable is set, the `Release PR` job is skipped. The App is
`risu729-pateat-bot` (App ID 5594177), owned by risu729, private, with no
webhook, Contents and Pull requests read and write, and installed on this
repository only. The owner renamed it from `pateat-release-bot` on 2026-12-18
17:52 UTC (2026-12-19 02:52 JST); its ID, client ID, key and installation did
not change. It was created on 2026-11-03 from the owner's PC at the owner's
request, its private key went straight into the secret and the downloaded file
was deleted. Its first run,
[41630408709](https://github.com/risu729/pateat/actions/runs/41630408709), made
the token and finished the `Release PR` job. To replace the key, generate a new
one on the App's page, set it with
`gh secret set BOT_PRIVATE_KEY --env release`, and delete the old key there.
Nothing uploads to the Chrome Web Store. The only signing key is the one Chrome
makes for each managed CRX, which the job deletes.

Started by hand with the `dry-run` input, on any branch, the workflow only runs
`Pack` for that branch and keeps the files as the run's artifact. Use it to
check a release's files before merging its release PR.

The pack script refuses a dirty checkout, another revision than
`PATEAT_REVISION`, and a manifest that is not the production build of that
version (fixed `key`, HTTP(S) host access, no required or optional
`nativeMessaging`). It writes to
`dist/extension-release/`:

- `pateat-<version>-chrome.zip`: the built extension.
- `pateat-<version>-managed.crx`: the
  [managed build](#managed-extension-packaging).
- `SHA256SUMS`: the SHA-256 of both.
- `notes.md`: the release text, with links to the revision and the run, the
  tag's "Source code" archives that GitHub attaches to every release, the
  matching Recludat provider archive, and the Bitwarden SDK source at the commit
  the bundled package's `VERSION` names.

The release attaches no source archive of its own: like most GPL projects, its
source is the repository at the release tag, with `bun.lock` pinning the other
packages, and the provider and SDK source archives (owner, 2026-11-03 12:45 UTC:
"there is no need to provide more than is common, so make the distributed files
as small as possible"; [release source](sdk-source.md#release-source)). Releases
are never deleted (owner, 2026-11-03 12:34 UTC, "keep them forever").

### Managed extension packaging

The
[managed release decision](adr/0093-recludat-managed-vault.md#amendment-managed-releases-2026-12-20)
requires the regular ZIP and a separate CRX on the same release. The `Pack` job
builds both from the same revision. After the ordinary pack it runs
`mise run //apps/extension:build:managed`, whose output is
`apps/extension/.output/chrome-mv3-managed/`, and the
[managed packer](../.github/scripts/managed-release.mjs) with the runner's
Chrome:

```sh
mise exec -- node .github/scripts/managed-release.mjs pack /opt/google/chrome/chrome
```

To pack by hand, use a clean, disposable Linux checkout with
`PATEAT_RELEASE=true`, an isolated temporary filesystem and the absolute path to
a trusted Chrome binary. Run the ordinary pack first.

The CLI uses the same checkout and version checks as the ZIP packer. It
requires the managed MV3 manifest, with no `nativeMessaging`, fixed key or
update URL. It rejects symbolic links, special files and names
ending in `.pem`. It stages a private copy and asks Chrome to pack it with
a fresh key. It removes the temporary copy, key and profile before it adds
`pateat-<version>-managed.crx` to `dist/extension-release/`, with its line in
`SHA256SUMS` and its extension ID in `notes.md`. It refuses a release that has a
managed file already. Never upload the staging area.

In three isolated Linux runs on 2026-12-20, Chrome Stable 159.0.8154.112
installed a synthetic MV3 extension packaged this way. The installed ID
matched the packer's prediction each time and differed between runs.
These runs exercised no real account or managed login.

Some Chrome helpers outlived the packer and recreated an empty profile
directory after cleanup. Capturing the helper output streams privately
lets the pack step wait for them to close before removing the work area.
On 2026-12-21, three more isolated packs with the same Chrome version
left no profile or key and passed independent CRX signature and ID checks.
The workflow must still use a disposable filesystem.

A clean checkout cannot establish the source of ignored `.output` files, so the
job starts from an empty runner without a cache. `Publish release` downloads the
draft's files again and checks them before it publishes. Before the first
release, run the dry run, inspect its managed bundle and complete the
[managed browser checks](plan.md#phase-4-issues-and-work-as-needed). The packer
checks only the format of its output. Lustret verifies the signature, the ID and
the digest it pinned.

## Repository configuration

Follow Kogane/Kuebiko: public repository, main default branch, squash-only
merges, automatic branch deletion, auto-merge and update-branch available, web
commit signoff required, issues enabled, discussions/wiki/projects/downloads
disabled. Apply their default-branch rules: prohibit
deletion/force-push/creation, require linear history, signatures and PRs, zero
required approvals, dismiss earlier approvals when a commit is pushed, required
`Verify`, `Orders and components` and `Browser` from GitHub Actions, and a
CodeQL rule from [codeql.yml](../.github/workflows/codeql.yml) that blocks every
new alert a PR introduces, of any severity or level (no Code Quality rule). The
repository administrator bypass works only through a PR, never as a direct push;
do not weaken rules just because the first PR has no CI. Pateat, Kogane, Kuebiko
and Fumi share this policy with repository-specific check names. The owner's
other active repositories run the same `codeql.yml` (owner, 2026-11-07 13:25
UTC: "match CodeQL with the others. Match the approval on push too. Match the
admin bypass to PRs only").

The initial main commit has an empty tree. The owner authorized the
documentation PR's bypass merge. Missing required checks are not passing checks.
Normal implementation merges must use real checks; M1 must configure the
aggregate job and scanning/quality services or explicitly resolve unavailable
integrations before normal merges. Required checks must not remain permanent
bypass requirements.

Use read-only workflow permissions by default and prohibit Actions from creating
or approving PRs. Require every action to be pinned to a full commit SHA
(`sha_pinning_required`), as in all the owner's active repositories (owner,
2026-11-07 13:25 UTC: "sha_pinning_required may be turned on everywhere").
Require workflow approval for all external fork contributors; retain Actions
artifacts/logs for 90 days, using Kuebiko as the reference for these settings.
Kogane currently requires approval only for first-time contributors. Enable
secret scanning/push protection and security updates consistently with existing
repositories where GitHub supports them. Immutable releases are enabled, as in
Kuebiko, before the first release (owner, 2026-11-07 13:21 UTC: "enable
immutable releases"). No deployment credentials are created for this PR.

### Merging

Merge an authorized PR with an ordinary squash merge once CI, CodeQL and the
required independent review pass. Before merging, read the PR's description and
comments: a question to the owner or a hold that is still open there blocks the
merge (added after the owner found PRs called mergeable whose descriptions held
open questions, 2026-10-18 02:12 UTC). A merge that releases the service to
production, including the paid calls the release starts within the spending
caps, needs no separate owner confirmation (owner, 2026-10-19 04:43 UTC,
answering a request to merge and release a change that re-judged pages:
"no need to ask from now on"). Normal merges do not use
the administrator bypass, except for a PR blocked only by unsigned commits
(owner, 2026-10-19 01:01 UTC: "i allow bypass merging for PRs with unsigned
commits"). Implementation is not deferred to later or follow-up work unless it
is very large (owner, 2026-10-19 21:00 UTC:
"basically stop putting implementation off unless it is very large").

### Branch cleanup

A branch whose contents are not needed, for example because they are already
squash-merged into `main` or were superseded, may be deleted without asking the
owner each time (owner, 2026-11-02 07:01 UTC: "branches may be deleted, always,
when their contents are not needed"). The branch of an open PR, including a
parked one, still holds needed contents and stays.

### Issue labels

Label each issue when opening it. When you encounter an issue missing a
type or applicable area, infer it from the report and affected code and
add it without asking. Use existing labels and preserve other assignments.
Choose one primary type and the most specific applicable area. Add
`type: security` alongside a more specific type when both apply.
Describe accessibility barriers in the issue itself. Keep issue categories
off pull requests. Release Please manages its own release state through
labels such as `autorelease: pending`.

| Label | Use |
| --- | --- |
| `type: security` | Security risks, fixes and hardening |
| `type: bug` | Pateat does something wrong, or nothing where it should act |
| `type: feature` | New behaviour or a change to how Pateat works |
| `type: refactor` | Code change with no change in behaviour |
| `type: docs` | Documentation only |
| `type: task` | Maintenance or tracking work that is none of the above |
| `area: extension` | `apps/extension`, including content scripts, worker, popup, options and provider integration |
| `area: service` | `services/api`: API, `/manage` and server-side inference |
| `area: ci` | GitHub Actions, build and release |
| `area: dependencies` | Dependency management and updates |
| `area: vault` | Vault access, credential storage and synchronization |
| `area: inference` | Model providers, recipe generation and page judgments |
| `status: needs real chrome` | Waiting for a check in the owner's real Chrome |
| `status: needs log` | Waiting for the diagnostics log of the failed attempt |
| `status: needs decision` | Waiting for the owner's decision |
| `resolution: not reproducible` | Closed: a check on a later build did not show the problem |
| `resolution: duplicate` | Closed: the same problem is tracked in another issue |
| `resolution: by design` | Closed: the behaviour is intended |
| `resolution: won't fix` | Closed: the owner decided not to change it |

An issue in `packages/contracts` gets the area of the side it breaks, or both.
Remove a `status:` label once its wait ends. Close an issue as not reproducible
only after a recorded check failed to show the problem: add
`resolution: not reproducible`, close it as "not planned", and comment with the
build (commit link), where it was checked (real Chrome or cloud Chromium) and
what was seen. An issue that only waits for a log keeps `status: needs log` and
stays open.

## Complete-service CI requirements

- Trigger on every PR and main push; no top-level path filter may leave the
  required checks pending. Keep the browser guard independent of the shard
  count.
- Install immutable-pinned Actions, exact mise tools and frozen dependencies.
  Run the hk/mise verification graph, documentation links, lint, formatting,
  type checks, unit/runtime tests, extension packaging and relevant browser
  acceptance tests. CodeQL requirements are configured explicitly.
- Test Worker contracts, Access identity validation, device pairing/revocation,
  owner-scoped settings/recipe access and D1 locally. Verify that service login
  cannot authenticate or unlock a vault. Mock providers and use dummy accounts;
  PR CI needs no production, vault or inference secrets. Untrusted
  PR code is never run under a credential-bearing pull_request_target workflow.
- Test spending accumulation and refusal of new inference at the configured
  monthly limit, including missing usage, failed calls and concurrent in-flight
  requests. Document possible overshoot; strict cost reservations are not a
  release requirement. Provider/model failures must not trigger automatic
  fallback. Verify local saved-recipe execution with an unavailable service or
  exhausted inference budget.
- Run cf under Node; use the committed typed config and Vite build. Credential-
  free build/dry-run verifies generated output. Do not allow automatic project
  detection to create config or install dependencies in CI.
- Cache dependencies by platform/tool versions/lockfile; do not cache vault
  data, tokens, authenticated browser profiles or private captures. Bound
  diagnostic artifacts and scrub page values. Verify package/action updates
  through Renovate.

## Complete-service build and release requirements

Use cloudflare.config.ts as the maintained configuration. Pin cf and the
Cloudflare Vite plugin together. cf requires Node >=22.18; aube is the package
manager and Node the runtime. See [research](research/2026-10-10-feasibility.md)
for the typed-config/test-harness compatibility gate.

1. Inside trusted main CI, produce a production-mode `.cloudflare/output/v1/`
   artifact and validate that exact output before `Verify` can pass. Archive it
   unchanged with migration SQL from the same tested revision. Record commit,
   workflow run, mode, tool versions and digests. A main-only deployment
   consumes that artifact, verifies its provenance/digests, and never rebuilds
   inside deploy. Never promote an arbitrary PR artifact into a privileged
   workflow.
2. Serialize production migrations, deployment, readback and smoke checks with
   GitHub concurrency and `cancel-in-progress: false`. Inside the lock, before
   the first mutation, compare the intended revision with the live one and skip
   anything not ahead of it; concurrency does not guarantee source-revision
   ordering. Once mutation starts, finish/reconcile the release instead of
   cancelling it for a newer run. Provision the Worker/D1/routing and scoped
   credentials in a distinct initial bootstrap operation. Keep resource-creation
   permissions separate from routine releases. Resource names, account
   IDs and pairing are M6 inputs. The D1 database was bootstrapped early, on
   2026-10-11, and its ID is in the config. The initial service bootstrap
   includes Access identity configuration and a verified device
   pairing/revocation flow. Do not distribute a universal service credential
   with the extension. D1 initially stores private settings in server-readable
   form; vault credentials and decryption keys remain local.
3. Apply D1 migrations using the caller's task and the production token above.
   cf migrations take a database ID and default to remote execution; use
   explicit local mode in tests. Verify target identity before execution. From
   version 1.0 on, migrations must be additive and
   backward-compatible, and the previous Worker must still run against the new
   schema; before it, neither is required
   ([compatibility before 1.0](development.md#compatibility-before-10)).
4. Use the owner's deployment action, at a reviewed release tag locked in
   `.github/workflows/actions.lock`, with prebuilt output, matching production
   build/mode, exact Worker/account identity, and the normal versions strategy.
   Set `deploy-triggers: true` explicitly so the same tested build also applies
   its workers.dev setting and any triggers it declares. Review the complete
   trigger configuration whenever it changes.
5. Require the action's exact deployment-ID readback plus hosted smoke tests:
   expected source revision, invalid-identity/device rejection, revoked-device
   rejection, tenant separation, D1 access, synthetic settings/recipe round
   trip, and cleanup. Exercise Access and device authorization through their
   intended entry points; an internal handler test does not establish deployed
   Access behavior. A version upload alone is not a successful release. Keep
   inference mocked during routine smoke checks.

As of research, reuse
[wrangler-deploy-action v2.2.1](https://github.com/risu729/wrangler-deploy-action/releases/tag/v2.2.1),
commit `6a93154ef1c550b760d8582bcf59d8d4a0710788`. Recheck the release and
inputs when writing workflows. Caller tasks own migrations and hosted
application tests; the action owns deployment and deployment readback.

The hosted smoke checks are in
[services/api/README.md](../services/api/README.md#hosted-smoke-checks). They
obtain owners and devices without a person and without changing Access: the
deploy job, which already holds D1 write access for migrations, inserts
synthetic owners and device rows into D1 and then uses those devices through the
hosted `/v1` routes. Issuing a device through Access is therefore not exercised
by a hosted check, so that part of item 5 stays open. It is covered by Worker
tests with synthetic Access tokens and by pairing in the owner's Chrome;
automating it would need an Access service token that the Worker accepts as an
owner, which is a separate owner decision.

## Failure and rollback

Use the [operations runbook](operations.md) for current triage, retry commands
and recovery limits. A failed run does not pause future automatic releases; the
promotion/failure-acknowledgement gate remains unimplemented.

If migrations fail, do not deploy. If activation/readback/smoke checks fail
(after the one automatic activation retry described above), leave the release
failed, retain sanitized evidence, and stop automatic further promotion. Restore
a retained compatible build artifact through the same scoped action, producing a
new version ID, and repeat readback/smoke checks. The action does not accept an
old version ID as a substitute for Build Output. Additive schema is retained; do
not run automatic destructive down-migrations. A bad recipe has its own revision
rollback/revocation and does not require replacing the whole Worker.

Document actual deployed IDs, schema version and smoke result in release output,
not a manually maintained duplicate state file. Real-model checks and spending
are separately controlled with bounded requests and explicit budget
configuration. The configured monthly spending threshold uses accumulated
reported or estimated cost; it does not promise an exact invoice ceiling. Direct
extension inference, Access-free service authentication, E2EE settings sync and
remote MCP are later options with their own acceptance gates, not dependencies
of the initial release.

## Docs website delivery

The separate `pateat-docs` Worker serves only static assets at
`https://pateat.takuk.me/docs/` and `/docs/ja/`. Its exact `/docs` and `/docs/*`
[routes](#hostnames-and-routes) take precedence over the API Worker's Custom
Domain without capturing other paths. The build is described in
[development](development.md#docs-website).
[Cloudflare documents this route precedence](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/#interaction-with-routes).
The pages sit in a `docs/` directory of the Worker's assets instead of using an
[asset base path](https://developers.cloudflare.com/workers/static-assets/routing/advanced/serving-a-subdirectory/):
the first bootstrap on 2026-11-07 at 06:39 UTC failed with Cloudflare API error
100343, "A non-root assets.base_path is not enabled for this account", after
uploading the assets and before creating the Worker or its routes.

Every CI run packages and checks the docs without credentials. A trusted
main-push Verify job archives the tested output as `docs-<sha>`, recording
repository, revision, run ID and file digests. After verification succeeds,
`Deploy tested docs` downloads that artifact from the same run, verifies its
provenance, asset-only configuration and digests, and deploys that exact output
with the pinned deployment action. A failed activation is repeated once right
away with the same inputs, as for the server. No build or PR artifact is
promoted inside the credential-bearing job. The docs lock is separate from the
server lock; an old run that acquires it after main advanced skips release. The
action's deployment readback must return deployment and version IDs. Then the
public `revision.json` must name the released revision and the English and
Japanese installation pages must carry their `<html lang>`, all retried together
up to 30 times, 2 seconds apart, while the version propagates.

The owner saved the Access change on 2026-11-07 at 03:43 UTC, as recorded in
[issue 1322](https://github.com/risu729/pateat/issues/1322). The `pateat bypass`
application covers `/v1/*`, `/health`, `/.well-known/openid-configuration`,
`/.well-known/jwks.json`, `/docs` and `/docs/*`. At that time, pairing still had
its own `pateat pair` application on `/pair`; the owner approved consolidating
it into the host-wide application later that day (see
[Production settings](#production-settings)). A cookie-free check at 03:44 UTC
found `/docs`, `/docs/` and `/docs/guide` reaching the API's JSON 404 without an
Access page, `/manage` still returning Access 403, and `/health` returning 200.
That Access change deployed no docs routes; the
[bootstrap](#docs-bootstrap) did.

### Docs bootstrap

The owner authorized deployment in
[issue 1322](https://github.com/risu729/pateat/issues/1322), and the bootstrap
is done: the first release through CI passed on 2026-11-08 at 04:39 UTC
([run 42446736217](https://github.com/risu729/pateat/actions/runs/42446736217)),
and every main push since releases its docs. The steps below stay for setting it
up again. Without its credential in the `docs` environment, the deploy job fails
at its first step without checking out code or changing Cloudflare. It uses no
enable switch and leaves the API Worker's separate production job and token
unchanged.

The Worker must exist before its token is created: the Account API token form
only lists existing Workers under Specified Workers (checked by the owner's
local session on 2026-11-07 at 03:46 UTC; owner decision at 03:47 UTC). After
this change merges, the owner's local session uses the pinned toolchain and its
own Cloudflare login, with the intended account selected, and runs from the
repository:

```sh
mise run //apps/docs:bootstrap
```

The task builds and checks the docs, then executes this command in `apps/docs`:

```sh
node ../../node_modules/cf/bin/cf deploy --prebuilt --mode production
```

It creates `pateat-docs`. The infra repository then adds only the exact `/docs`
and `/docs/*` routes. These two routes replace the issue's broader `/docs*`
proposal so paths such as `/docs-other` still reach the API. The
[prebuilt cf command](https://developers.cloudflare.com/cf/projects/#deploy-a-prebuilt-build)
does not rebuild or run automatic project configuration. Check the public
English `https://pateat.takuk.me/docs/` and Japanese `/docs/ja/` pages after the
routes exist.

Only then, in the owner's Chrome:

1. Create the **Account API token** `pateat-github-actions-docs`, never a user
   token.
2. Set **Individual Workers Editor**, **Specified Workers = pateat-docs**.
3. Open the GitHub environment `docs`, which GitHub creates without rules on the
   first main run that names it, and restrict it to branch `main` first. Then
   add secret `CLOUDFLARE_API_TOKEN` containing this token and variable
   `CLOUDFLARE_ACCOUNT_ID` containing the account ID that holds `pateat-docs`,
   the same value as the `production` environment's `CLOUDFLARE_ACCOUNT_ID`. The
   same secret name in the separate environment does not reuse the service's
   production token.

Later main pushes deploy through CI. Keep the docs credential separate from the
API credential.

### Docs previews

Pull requests get no hosted preview (owner, 2026-12-24 14:17 UTC, replacing the
request of 2026-10-23 for one per pull request). Agents review this repository's
pull requests and can serve the built site locally with
`mise run //apps/docs:preview`. A hosted preview needs a Cloudflare token in a
workflow that a pull request triggers. On `pull_request`, the workflow file
itself comes from the pull request, so an edit to it could read the token.

## Hostnames and routes

The owner decided on 2026-12-25 that the infra repository manages where the two
Workers are reached: the Custom Domain `pateat.takuk.me` of `pateat-api`, and
the exact routes `/docs` and `/docs/*` of `pateat-docs`, which take precedence
over it without capturing `/docs-other`. Neither `cloudflare.config.ts` names a
hostname or a route, and the
[artifact](../.github/scripts/server-artifact.mjs)
[checks](../.github/scripts/docs-artifact.mjs) refuse a build that does. cf
1.4.0 calls the Custom Domain and route endpoints only for a build that names
one, so a release leaves the attached ones alone, and the domain guard of the
deployment action has nothing to check.

Both configurations set `workersDev: false`, because cf otherwise opens
workers.dev for a build that names no hostname. They also disable preview URLs.

Before that, both Workers declared their hostnames, and releases applied them:
on 2026-11-11 the owner chose routine `deploy-triggers: true` for both instead
of the separate manually dispatched workflow from
[PR #1439](https://github.com/risu729/pateat/pull/1439). The four production
action calls keep that setting, so a release applies the workers.dev setting
and any trigger of another kind. Neither Worker declares schedules, Queue
consumers or Workflows. A later addition of one is a release-affecting
configuration change and needs review with the credential scope that authorizes
it.

The API and docs production credentials are separate. Neither needs permission
for DNS, Custom Domains or routes to release. Before migrations or upload, the
server job makes one read-only account-token verification request with its
production secret. The request refuses redirects, times out after 10 seconds and
limits the response to 16 KiB. It logs only HTTP status, numeric Cloudflare
error codes and a validated token ID/status; a failed verification or non-active
token stops the release. No response body, message, header or credential is
logged. It does not prove what the token may do. If a release fails for a
missing permission, record the exact denied operation and make the necessary
reviewed infrastructure policy change within the owner-approved scope.
