import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare(), tailwindcss()],
  oxc: { jsx: { runtime: "automatic" } },
  environments: {
    // The Worker build. Its Build Output manifest lists no JavaScript module besides the
    // entry, and cf deploy uploads only listed modules, so a dynamic import (@vercel/oidc
    // in @ai-sdk/gateway 4.0.176, from ai 7.1.15) must stay inside the one entry module.
    ssr: { build: { rolldownOptions: { output: { codeSplitting: false } } } },
    // The owner web UI (manage/index.html) becomes the Worker's static assets, all
    // under /manage, with the notices of the dependencies it bundles.
    client: {
      build: {
        cssTarget: "chrome145",
        assetsDir: "manage/assets",
        license: { fileName: "manage/assets/licenses.md" },
        rollupOptions: { input: "manage/index.html" },
      },
    },
  },
  define: {
    PATEAT_BUILD_REVISION: JSON.stringify(process.env["PATEAT_REVISION"] ?? "development"),
  },
});
