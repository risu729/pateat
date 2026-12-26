import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { MANIFEST_KEY } from "./manifest-key";
import {
  bitwardenSdkSourceAssets,
  readBitwardenSdkSource,
  recludatClientAssets,
} from "./sdk-source";

/** CI sets PATEAT_REVISION, as for the service; a local build reads its own checkout. */
function buildRevision(): string {
  const configured = process.env["PATEAT_REVISION"];
  if (configured) return configured;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "development";
  }
}

/**
 * A release build, the one published, sets PATEAT_RELEASE=true; every other build keeps
 * debug logging on until it is turned off (ADR 0019).
 */
function releaseBuild(): boolean {
  return process.env["PATEAT_RELEASE"] === "true";
}

/** The SDK version the bundled Recludat provider pins, shown on the diagnostics page. */
function bitwardenSdkVersion(): string {
  return readBitwardenSdkSource().version;
}

/** Pages for a person, who uses none in a managed browser, and the local vault's crypto host. */
const MANAGED_WITHOUT = ["options", "popup", "diagnostics", "passkey-picker", "crypto-offscreen"];

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // The release asset name; the source is the release tag's own GitHub archive.
  zip: { artifactTemplate: "pateat-{{version}}-chrome.zip" },
  vite: () => ({
    plugins: [tailwindcss()],
    build: { cssTarget: "chrome145" },
    define: {
      PATEAT_BUILD_REVISION: JSON.stringify(buildRevision()),
      PATEAT_BITWARDEN_SDK_VERSION: JSON.stringify(bitwardenSdkVersion()),
      PATEAT_DEBUG_STAYS_ON: JSON.stringify(!releaseBuild()),
    },
  }),
  manifest: ({ mode }) => ({
    name: "Pateat",
    // Chrome picks the description from public/_locales by its own UI language; the
    // language setting cannot reach the manifest (ADR 0043).
    description: "__MSG_extDescription__",
    default_locale: "en",
    // Chrome 145 is the first with Map.prototype.getOrInsertComputed; native Temporal
    // needs 144, and the standard Uint8Array base64 and hex methods and RegExp.escape need 140.
    minimum_chrome_version: "145",
    action: {
      default_title: "Pateat",
      // Until the worker reads the vault records, show the locked icon.
      default_icon: { 16: "icon-locked/16.png", 32: "icon-locked/32.png" },
    },
    // `idle` for the vault timeout's "On system idle" and "On system lock" (ADR 0075).
    permissions: ["storage", "offscreen", "alarms", "idle"],
    // Optional, so an update never disables the extension: the settings page asks for it, to let
    // a site open windows during Pateat's login (ADR 0009 amendment of 2026-12-26). The managed
    // build has no settings page to ask from, and its release allows no such field (ADR 0093).
    ...(mode === "managed" ? {} : { optional_permissions: ["contentSettings"] }),
    // The card shortcut, like the official extension's `autofill_card`, with no suggested
    // key: the person sets one at chrome://extensions/shortcuts (ADR 0035).
    commands: { fill_card: { description: "__MSG_commandFillCard__" } },
    // Owner-approved install-time site access (ADR 0009, HTTP since ADR 0050). The login
    // content script runs on every HTTP(S) page; only non-excluded sites with a cached
    // recipe can execute. Chrome can still re-request these hosts if the user withholds
    // site access, so no redundant optional entry is declared.
    host_permissions: ["https://*/*", "http://*/*"],
    // Plain HTTP only to a self-hosted vault on this machine (ADR 0059), or to the host of a
    // managed browser (ADR 0093).
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' https: ${
        mode === "managed" ? "http://pateat.invalid" : "http://localhost:* http://127.0.0.1:*"
      }`,
    },
    // Content-script matches do not grant access to tabs.Tab.url. The synthetic
    // coordinator needs that browser-provided URL for its fail-closed recheck.
    ...(mode === "probe"
      ? {
          host_permissions: ["https://*/*", "http://127.0.0.1/*"],
        }
      : // Fixed production ID for pairing (ADR 0020). The probe build keeps its
        // path-derived ID so it never shares storage with the owner's production install. Each
        // managed release has an ID of its own (ADR 0093).
        mode === "managed"
        ? {}
        : { key: MANIFEST_KEY }),
  }),
  hooks: {
    "build:publicAssets"(wxt, files) {
      if (wxt.config.mode === "managed") files.push(...recludatClientAssets());
      for (const record of bitwardenSdkSourceAssets()) {
        const index = files.findIndex((file) => file.relativeDest === record.relativeDest);
        if (index < 0) throw new Error(`Missing SDK source notice: ${record.relativeDest}`);
        files[index] = record;
      }
    },
    "build:manifestGenerated"(wxt, manifest) {
      // The synthetic build keeps the shared login and passkey scripts on HTTPS: its own
      // scripts cover loopback HTTP, and two would announce the same document.
      if (wxt.config.mode !== "probe") return;
      for (const script of manifest.content_scripts ?? []) {
        // Only the shared scripts run on HTTPS; the probe build's own never do.
        if (!script.matches?.includes("https://*/*")) continue;
        script.matches = script.matches.filter(
          (match) => match !== "http://*/*" && match !== "http://localhost/*",
        );
      }
    },
    "entrypoints:found"(wxt, entrypoints) {
      const without = wxt.config.mode === "managed" ? MANAGED_WITHOUT : ["regex-offscreen"];
      const kept = entrypoints.filter(({ name }) => !without.includes(name));
      entrypoints.splice(0, entrypoints.length, ...kept);
      // These scripts are compatibility experiments, never production features.
      if (wxt.config.mode !== "probe") return;
      for (const name of [
        "probe-main",
        "probe-isolated",
        "login-probe",
        "passkey-probe-main",
        "passkey-probe-isolated",
      ]) {
        entrypoints.push({
          name,
          inputPath: fileURLToPath(
            new URL(`../../tests/extension/fixtures/${name}.content.ts`, import.meta.url),
          ),
          type: "content-script",
        });
      }
      entrypoints.push({
        name: "crypto-probe",
        inputPath: fileURLToPath(new URL("./probes/crypto/index.html", import.meta.url)),
        type: "unlisted-page",
      });
    },
  },
});
