import { fileURLToPath, URL } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { compatibilityDate, compatibilityFlags } from "./worker-runtime.ts";

const migrations = await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url)));

// A synthetic ES256 issuer key generated per run; it never signs for a real organization.
const issuerKey = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const { kty, crv, x, y, d } = (await crypto.subtle.exportKey(
  "jwk",
  issuerKey.privateKey,
)) as JsonWebKey;
const oidcSigningKeys = JSON.stringify({
  signingKeyId: "test-2026-10",
  keys: [{ kty, crv, alg: "ES256", kid: "test-2026-10", x, y, d }],
});

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: fileURLToPath(new URL("./src/index.ts", import.meta.url)),
      miniflare: {
        compatibilityDate,
        compatibilityFlags,
        // Local Miniflare storage only; tests never touch a provisioned database.
        // MIGRATION_DB starts empty, for applying migrations to rows written before them.
        d1Databases: ["DB", "MIGRATION_DB"],
        // A stand-in for the built web UI, so tests do not depend on a client build.
        assets: {
          directory: fileURLToPath(new URL("./test/fixtures/assets", import.meta.url)),
          binding: "ASSETS",
          routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true },
        },
        // Synthetic Access settings; tests serve their own signing keys.
        bindings: {
          TEST_MIGRATIONS: migrations,
          ACCESS_TEAM_DOMAIN: "pateat-test.cloudflareaccess.com",
          ACCESS_AUD: "pateat-test-audience",
          OIDC_ISSUER: "https://pateat.invalid",
          OIDC_SIGNING_KEYS: oidcSigningKeys,
          // A synthetic owner ID no test owner has; FumiOffer tests set their own owner's.
          FUMI_OWNER_ID: "fumi-test-owner-absent",
          // A synthetic extension ID; Pateat's own is listed only in production.
          PAIRING_EXTENSION_IDS: ["abcdefghijklmnopabcdefghijklmnop"],
        },
        // Registers the class with Miniflare, which then fills `exports.CodeWaits`; the
        // Worker itself has no such binding and reaches it through `ctx.exports`.
        durableObjects: { CODE_WAITS: { className: "CodeWaits", useSQLite: true } },
        ratelimits: {
          OWNER_LIMITER: { namespace_id: "1002", simple: { limit: 120, period: 60 } },
          PAIR_LIMITER: { namespace_id: "1003", simple: { limit: 10, period: 60 } },
        },
      },
    }),
  ],
  define: { PATEAT_BUILD_REVISION: JSON.stringify("test-revision") },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    // Set by CI's `Suites` jobs; `mise run coverage:summary` reports the result.
    coverage: {
      enabled: Boolean(process.env["PATEAT_COVERAGE"]),
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "**/*.d.ts", "**/__fixtures__/**", "**/vitest.*.ts"],
      reporter: ["json"],
      reportsDirectory: "../../coverage/api",
    },
  },
});
