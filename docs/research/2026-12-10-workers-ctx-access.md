# Cloudflare Access identity through `ctx.access`

Researched: 2026-12-10, from Cloudflare's documentation and the source of
[cloudflare/workerd at `5cedc7e`](https://github.com/cloudflare/workerd/tree/5cedc7e287e6b3d0563051714569b76c2b7e3701)
and
[cloudflare/workers-sdk at `bdc3771`](https://github.com/cloudflare/workers-sdk/tree/bdc377106c230d7aa7ecf849304315059203d92e).
Nothing was deployed or run. Hono 5 added types for `c.executionCtx.access`, and the
question was whether the service can stop verifying `Cf-Access-Jwt-Assertion` itself
([architecture: device enrollment](../architecture.md#device-enrollment)) and read the
identity from `ctx.access` instead. The owner agreed on 2026-12-10 at 05:25 UTC to keep
the service's own verification.

## What `ctx.access` is

[Cloudflare's Workers Access page](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#read-authenticated-user-identity-with-ctxaccess)
(updated 2026-11-02): when Access authenticates a request that invokes the Worker,
`ctx.access.aud` is the Access application's audience tag and
`ctx.access.getIdentity()` returns the user's identity. It is `undefined` when Access
did not authenticate the request. workerd's type comment calls `getIdentity()`
equivalent to `/cdn-cgi/access/get-identity` (`src/workerd/api/global-scope.h:318-319`).

```ts
if (!ctx.access || ctx.access.aud !== env.ACCESS_AUD) return refuse();
const identity = await ctx.access.getIdentity(); // { user_uuid, email, ... } | undefined
```

- workerd never receives or verifies the token; it gets decoded claims at most. The
  production runtime, which is not open source,
  hands workerd an `AccessInfo` with the audience and a channel to an identity service
  (`src/workerd/io/access-info.h:14-26`). That it comes from a validated token is
  Cloudflare's statement (`src/workerd/api/global-scope.h:314`), not something the open
  source shows.
- `ctx.access` has no issuer and no `sub`. `getIdentity()` returns `user_uuid`, which
  the
  [application token page](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
  describes like `sub` ("the ID of the user") without saying they are equal.
- workerd's comments say `getIdentity()` resolves to `undefined` for a service token
  (`global-scope.h:292, 321`); Cloudflare's pages do not say.
- Neither source says which Access applications can populate it. The page's
  [Access hierarchy](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#understand-access-hierarchy)
  shows that an account-wide or Worker-level application can also cover the Worker, so
  the audience check stays necessary.

## Why the service cannot use it

The Worker has Static Assets (`ASSETS` and `assets.runWorkerFirst` in
`services/api/cloudflare.config.ts`). Cloudflare's page says the internal router Worker
in front of such a Worker "does not pass `ctx.access` to the user Worker". The router
calls the user Worker through a service binding
(`packages/workers-shared/router-worker/src/worker.ts:247, 255` in workers-sdk), and
Access context does not cross service bindings. `runWorkerFirst` changes a branch inside
the router, not whether the router runs. So in production `ctx.access` is always
`undefined` here.

Local development behaves differently. With `access.dev` set, Miniflare adds its
`MF-Access-Blob` header before routing
(`packages/miniflare/src/workers/core/entry.worker.ts:709-714`), the header crosses the
assets router, and workerd parses it again at the user Worker
(`src/workerd/server/factory/worker-factory.c++:944`). The Vite plugin gives the router
the `access` setting on purpose, with a TODO about it crossing Worker boundaries
(`packages/vite-plugin-cloudflare/src/miniflare-options.ts:276-278`). A local test that
sees `ctx.access` therefore says nothing about production.

## If Cloudflare lifts the Static Assets limit

The service could then replace the JWKS fetch with `ctx.access`, after:

1. Checking in production that `getIdentity().user_uuid` equals the token's `sub`.
   Owners are found by issuer and `sub` (`owner_identities`), so a different value would
   orphan every owner.
2. Keeping the check that `ctx.access.aud` equals `ACCESS_AUD`. `ctx.access` has no
   issuer, and the owner key needs one, so the issuer would be built from
   `ACCESS_TEAM_DOMAIN`.
3. Comparing the cost and failure handling of the `getIdentity()` call with today's
   edge-cached key fetch.

`access.dev` needs `@cloudflare/vite-plugin` 1.53.0 or later (Wrangler 4.123.0 for
`wrangler dev`); the service's 2.0.0-rc.9 meets that. While it is set, every local
request is authenticated as the configured identity, so the refusal cases (no token,
another audience, a service token) need separate test setups.
