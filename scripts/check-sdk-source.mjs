// Exercise the same installed-metadata-to-notice path used by production and probe builds.
import fixtureProvider from "@risu729/recludat-provider/package.json" with { type: "json" };
import { build, normalizePath } from "vite";
import { bitwardenSdkSourceAssets, readBitwardenSdkSource } from "../apps/extension/sdk-source.ts";
import root from "../package.json" with { type: "json" };

const { version, revision, providerVersion } = readBitwardenSdkSource();
if (
  root.devDependencies["@risu729/recludat-provider"] !== providerVersion ||
  fixtureProvider.version !== providerVersion
)
  throw new Error("The Vaultwarden fixtures and extension must use the same provider version");
const records = bitwardenSdkSourceAssets();
for (const { relativeDest, contents } of records) {
  if (
    !contents.includes(version) ||
    !contents.includes(revision) ||
    !contents.includes(providerVersion) ||
    /__PATEAT_/.test(contents)
  )
    throw new Error(`${relativeDest}: incomplete Bitwarden SDK source notice`);
}
console.log(`SDK source notices render from installed ${version} (${revision}).`);

// Exercise the separate managed entry in memory. Normal WXT builds never import
// this factory. Fail closed on new provider implementation modules so a release
// cannot silently pull local vault operations into the managed dependency graph.
const bundles = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: { entry: "apps/extension/src/vault/recludat-client.ts", formats: ["es"] },
  },
});
const modules = [bundles]
  .flat()
  .flatMap(({ output }) =>
    output.flatMap((chunk) => (chunk.type === "chunk" ? chunk.moduleIds.map(normalizePath) : [])),
  );
if (!modules.some((id) => id.includes("/@risu729/recludat-client/")))
  throw new Error("The managed entry must use the packaged credential client");
for (const id of modules) {
  const provider = id.split("/@risu729/recludat-provider/")[1];
  if (
    id.includes("/@bitwarden/sdk-internal/") ||
    (provider &&
      !/^dist\/(?:base64|metadata|catalog|uri|errors|passkeys|passkeys\/(?:index|assertion|encoding|request|rp-id))\.js$/u.test(
        provider,
      ))
  )
    throw new Error("Unexpected local dependency in the managed entry: " + id);
}
console.log("The managed client bundle excludes provider transport and the SDK.");
