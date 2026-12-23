import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const versionMarker = "__PATEAT_BITWARDEN_SDK_VERSION__";
const revisionMarker = "__PATEAT_BITWARDEN_SDK_REVISION__";
const providerMarker = "__PATEAT_RECLUDAT_PROVIDER_VERSION__";
const records = ["THIRD-PARTY-NOTICES.md", "legal.html"];

const providerName = "@risu729/recludat-provider";
const clientName = "@risu729/recludat-client";
const sdkName = "@bitwarden/sdk-internal";

function manifest(file: string) {
  return JSON.parse(readFileSync(file, "utf8")) as {
    name: unknown;
    version: unknown;
    dependencies?: Record<string, string>;
  };
}

// Bun records a nested version under "<dependent>/<package>" when it differs
// from the top-level one. Match the resolved package entry, not a requested range.
function lockedVersion(lock: string, name: string, key = name) {
  const prefix = `"${RegExp.escape(key)}":\\s*\\[\\s*"${RegExp.escape(name)}@`;
  return new RegExp(prefix + '([^"]+)"', "u").exec(lock)?.[1];
}

/** Resolve the SDK through the installed provider, the same path the crypto Worker uses. */
export function readBitwardenSdkSource(root = repositoryRoot): {
  version: string;
  revision: string;
  providerVersion: string;
} {
  const lock = readFileSync(path.join(root, "bun.lock"), "utf8");
  const extensionPath = path.join(root, "apps/extension/package.json");
  const extension = manifest(extensionPath);
  const resolve = createRequire(extensionPath).resolve;
  const providerVersion = lockedVersion(lock, providerName);
  if (
    !providerVersion ||
    !/^\d+\.\d+\.\d+$/u.test(providerVersion) ||
    extension.dependencies?.[providerName] !== providerVersion
  )
    throw new Error("Recludat provider manifest and bun.lock must pin the same version");
  if (
    extension.dependencies?.[clientName] !== providerVersion ||
    lockedVersion(lock, clientName) !== providerVersion
  )
    throw new Error("Recludat client manifest and bun.lock must pin the provider version");
  const manifestPath = resolve(providerName + "/package.json");
  const provider = manifest(manifestPath);
  if (provider.name !== providerName || provider.version !== providerVersion)
    throw new Error("Installed provider differs from bun.lock");
  const client = manifest(resolve(clientName + "/package.json"));
  if (client.name !== clientName || client.version !== providerVersion)
    throw new Error("Installed client differs from bun.lock");

  const pinned = provider.dependencies?.[sdkName];
  const locked =
    lockedVersion(lock, sdkName, providerName + "/" + sdkName) ?? lockedVersion(lock, sdkName);
  if (!locked || pinned !== locked)
    throw new Error("Bitwarden SDK manifest and bun.lock must pin the same version");
  const sdkPath = createRequire(manifestPath).resolve(sdkName + "/package.json");
  const sdk = manifest(sdkPath);
  const installed = path.dirname(sdkPath);
  if (sdk.name !== sdkName || sdk.version !== locked || !/^[0-9A-Za-z.+-]+$/.test(locked))
    throw new Error(`Installed SDK differs from bun.lock ${locked}; run mise run install`);
  const revision = readFileSync(path.join(installed, "VERSION"), "utf8").trim();
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Unexpected Bitwarden SDK VERSION");
  return { version: locked, revision, providerVersion };
}

/** WXT writes these resolved records into each build; the tracked files remain templates. */
export function bitwardenSdkSourceAssets(root = repositoryRoot) {
  const { version, revision, providerVersion } = readBitwardenSdkSource(root);
  return records.map((relativeDest) => {
    const template = readFileSync(path.join(root, "apps/extension/public", relativeDest), "utf8");
    if (
      !template.includes(versionMarker) ||
      !template.includes(revisionMarker) ||
      !template.includes(providerMarker)
    )
      throw new Error(`${relativeDest}: missing Bitwarden SDK source markers`);
    return {
      relativeDest,
      contents: template
        .replaceAll(versionMarker, version)
        .replaceAll(revisionMarker, revision)
        .replaceAll(providerMarker, providerVersion),
    };
  });
}

/** The managed vault's client and its notices, from the version checked above (ADR 0094). */
export function recludatClientAssets(root = repositoryRoot) {
  readBitwardenSdkSource(root);
  const resolve = createRequire(path.join(root, "apps/extension/package.json")).resolve;
  const directory = path.dirname(resolve(clientName + "/package.json"));
  return [
    { absoluteSrc: resolve(clientName + "/wasm"), relativeDest: "recludat-client.wasm" },
    {
      absoluteSrc: path.join(directory, "NOTICE.md"),
      relativeDest: "recludat-client-NOTICE.md",
    },
    { absoluteSrc: path.join(directory, "LICENSE"), relativeDest: "recludat-client-LICENSE.txt" },
  ];
}
