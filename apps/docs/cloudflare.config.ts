import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "pateat-docs",
    compatibilityDate: "2026-11-04",
    // This Worker has no entrypoint, secrets, or service/data bindings. The pages sit in
    // the assets' `docs/` directory, so they serve at `/docs/` without an asset base path,
    // which this account does not offer (API error 100343).
    assets: { notFoundHandling: "404-page" },
    // The infra repository manages the routes to /docs and /docs/*, and a release leaves
    // them alone (docs/delivery.md). Without this line, cf opens workers.dev for a build
    // that names no route.
    workersDev: false,
    // Set explicitly: for an unset value cf sends no preview setting at deploy
    // (getSubdomainValues) and leaves it to the API.
    previewUrls: false,
    observability: { logs: { enabled: true }, traces: { enabled: true } },
  },
});
