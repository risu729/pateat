import { PATEAT_EXTENSION_ID } from "@pateat/contracts/extension-id";
import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { compatibilityDate, compatibilityFlags } from "./worker-runtime.ts";

export default defineConfig({
  worker: {
    name: "pateat-api",
    entrypoint,
    compatibilityDate,
    compatibilityFlags,
    env: {
      // Bootstrapped on 2026-10-11. The ID keeps cf deploy from provisioning another
      // database; the release applies committed migrations to exactly this one.
      DB: bindings.d1({ name: "pateat", id: "68342d29-6704-464c-bdb2-b749812c1f19" }),
      // Workers AI, through which the service asks Clef before Claude (ADR 0083). It bills
      // the Cloudflare account the Worker runs in.
      AI: bindings.ai(),
      // The owner web UI built from manage/index.html, read by the Worker after Access.
      ASSETS: bindings.assets(),
      // The Access team domain (`<team>.cloudflareaccess.com`) and application
      // audience tag that guard /pair and /manage. Unset values fail closed.
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
      // The public origin (`https://<host>`) and ES256 key set of the OIDC issuer that
      // owners trust for Claude Workload Identity Federation. Unset values fail closed.
      OIDC_ISSUER: bindings.secret(),
      OIDC_SIGNING_KEYS: bindings.secret(),
      // `FUMI_OWNER_ID`, the owner whose code waits fumi's offers go to (ADR 0092), is an
      // optional secret and deliberately not declared: a declared secret the Worker does
      // not hold fails the release, and cf deploy keeps undeclared secrets. The Worker
      // reads it itself (src/fumi/entrypoint.ts); unset, `FumiOffer` takes nothing.
      // Extension IDs allowed to pair (ADR 0020). Not a secret; a self-hosted extension
      // build with its own key lists its ID here instead. The contracts subpath export is
      // dependency-free, so loading this config does not pull in every schema.
      PAIRING_EXTENSION_IDS: bindings.json([PATEAT_EXTENSION_ID]),
      // Bounds pairing per signed-in identity.
      PAIR_LIMITER: bindings.rateLimit({ namespace: "1003", simple: { limit: 10, period: 60 } }),
      // Bounds device and web UI requests per owner (docs/architecture.md#service-limits).
      OWNER_LIMITER: bindings.rateLimit({
        namespace: "1002",
        simple: { limit: 120, period: 60 },
      }),
    },
    // One CodeWaits object per owner, for codes and links sent to the person (ADR 0092).
    // Reached through `ctx.exports.CodeWaits`, not a binding: a binding to a class that
    // is not provisioned yet refuses the version upload, and only a deploy provisions it.
    exports: { CodeWaits: exports.durableObject({ storage: "sqlite" }) },
    // Every request reaches the Worker first, so no built file skips the Access check.
    assets: { runWorkerFirst: true, htmlHandling: "none" },
    // The infra repository attaches the public host, and a release leaves it alone
    // (docs/delivery.md). Without this line, cf opens workers.dev for a build that
    // names no host.
    workersDev: false,
    // Set explicitly: for an unset value cf sends no preview setting at deploy
    // (getSubdomainValues) and leaves it to the API.
    previewUrls: false,
    observability: {
      enabled: true,
      // Set explicitly: cf omits an unset rate, and its default is set by the API.
      headSamplingRate: 1,
      redactQueryString: true,
      // Groups thrown errors, 5xx responses and console.error lines into the dashboard's
      // Workers Issues (docs/operations.md#server-errors). A deploy without this turns it off.
      issues: { enabled: true },
    },
  },
});
