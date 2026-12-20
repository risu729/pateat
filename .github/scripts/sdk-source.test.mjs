import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  bitwardenSdkSourceAssets,
  readBitwardenSdkSource,
} from "../../apps/extension/sdk-source.ts";

const initialVersion = "0.2.0-main.9000";
const initialRevision = "a".repeat(40);
const initialProviderVersion = "1.0.0";
const provider = "@risu729/recludat-provider";
const client = "@risu729/recludat-client";
const noticeNames = ["THIRD-PARTY-NOTICES.md", "legal.html"];

async function fixture(t, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), "pateat-sdk-source-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const extension = join(root, "apps/extension");
  const installedProvider = join(root, "node_modules", provider);
  const installedClient = join(root, "node_modules", client);
  const installed = join(installedProvider, "node_modules/@bitwarden/sdk-internal");
  const publicDirectory = join(extension, "public");
  await Promise.all([
    mkdir(installedClient, { recursive: true }),
    mkdir(installed, { recursive: true }),
    mkdir(publicDirectory, { recursive: true }),
  ]);
  const metadata = async ({
    providerVersion = initialProviderVersion,
    lockedProvider = initialProviderVersion,
    providerName = provider,
    installedVersionOfProvider = initialProviderVersion,
    clientVersion = providerVersion,
    lockedClient = lockedProvider,
    installedVersionOfClient = installedVersionOfProvider,
    manifestVersion = initialVersion,
    nestedVersion,
    lockedVersion = initialVersion,
    installedVersion = initialVersion,
    revision = initialRevision,
  } = {}) => {
    await Promise.all([
      writeFile(
        join(extension, "package.json"),
        JSON.stringify({
          dependencies: { [provider]: providerVersion, [client]: clientVersion },
        }),
      ),
      writeFile(
        join(installedClient, "package.json"),
        JSON.stringify({ name: client, version: installedVersionOfClient }),
      ),
      writeFile(
        join(installedProvider, "package.json"),
        JSON.stringify({
          name: providerName,
          version: installedVersionOfProvider,
          dependencies: { "@bitwarden/sdk-internal": manifestVersion },
        }),
      ),
      writeFile(
        join(root, "bun.lock"),
        JSON.stringify({
          packages: {
            [provider]: [`${provider}@${lockedProvider}`],
            [client]: [`${client}@${lockedClient}`],
            "@bitwarden/sdk-internal": [`@bitwarden/sdk-internal@${lockedVersion}`],
            [`${provider}/@bitwarden/sdk-internal`]: nestedVersion
              ? [`@bitwarden/sdk-internal@${nestedVersion}`]
              : undefined,
          },
        }),
      ),
      writeFile(
        join(installed, "package.json"),
        JSON.stringify({ name: "@bitwarden/sdk-internal", version: installedVersion }),
      ),
      writeFile(join(installed, "VERSION"), `${revision}\n`),
    ]);
  };
  await metadata(overrides);
  await Promise.all(
    noticeNames.map(async (name) => {
      const template = await readFile(
        new URL(`../../apps/extension/public/${name}`, import.meta.url),
        "utf8",
      );
      await writeFile(join(publicDirectory, name), template);
    }),
  );
  return { root, metadata, publicDirectory };
}

test("SDK notices follow the nested provider SDK when another version is hoisted", async (t) => {
  const hoisted = "0.2.0-main.8999";
  const { root } = await fixture(t, { lockedVersion: hoisted, nestedVersion: initialVersion });
  const testSdk = join(root, "node_modules/@bitwarden/sdk-internal");
  await mkdir(testSdk, { recursive: true });
  await writeFile(
    join(testSdk, "package.json"),
    JSON.stringify({ name: "@bitwarden/sdk-internal", version: hoisted }),
  );
  await writeFile(join(testSdk, "VERSION"), "c".repeat(40));
  assert.deepEqual(readBitwardenSdkSource(root), {
    version: initialVersion,
    revision: initialRevision,
    providerVersion: initialProviderVersion,
  });
});

test("SDK source notices follow a dependency upgrade without editing templates", async (t) => {
  const { root, metadata, publicDirectory } = await fixture(t);
  const templates = await Promise.all(
    noticeNames.map((name) => readFile(join(publicDirectory, name), "utf8")),
  );
  assert.deepEqual(readBitwardenSdkSource(root), {
    version: initialVersion,
    revision: initialRevision,
    providerVersion: initialProviderVersion,
  });
  const before = bitwardenSdkSourceAssets(root);
  const nextVersion = "0.2.0-main.9001";
  const nextRevision = "b".repeat(40);
  const nextProvider = "1.1.0";
  await metadata({
    providerVersion: nextProvider,
    lockedProvider: nextProvider,
    installedVersionOfProvider: nextProvider,
    manifestVersion: nextVersion,
    lockedVersion: nextVersion,
    installedVersion: nextVersion,
    revision: nextRevision,
  });
  assert.deepEqual(readBitwardenSdkSource(root), {
    version: nextVersion,
    revision: nextRevision,
    providerVersion: nextProvider,
  });
  const after = bitwardenSdkSourceAssets(root);
  assert.deepEqual(
    after.map(({ relativeDest }) => relativeDest),
    noticeNames,
  );
  for (const [index, { contents }] of after.entries()) {
    assert(before[index].contents.includes(initialVersion));
    assert(
      before[index].contents.includes(
        `/recludat/archive/refs/tags/v${initialProviderVersion}.tar.gz`,
      ),
    );
    assert(contents.includes(nextVersion));
    assert(
      contents.includes(
        `https://github.com/risu729/recludat/archive/refs/tags/v${nextProvider}.tar.gz`,
      ),
    );
    assert(!contents.includes(`/recludat/archive/refs/tags/v${initialProviderVersion}.tar.gz`));
    assert(
      contents.includes(`https://github.com/bitwarden/sdk-internal/archive/${nextRevision}.tar.gz`),
    );
    assert(
      contents.includes(
        `https://github.com/bitwarden/sdk-internal/blob/${nextRevision}/crates/bitwarden-wasm-internal/README.md`,
      ),
    );
    assert(!contents.includes(initialVersion));
    assert(!contents.includes(initialRevision));
    assert(!contents.includes("__PATEAT_BITWARDEN_SDK_"));
    assert(!contents.includes("__PATEAT_RECLUDAT_PROVIDER_VERSION__"));
  }
  assert.deepEqual(
    await Promise.all(noticeNames.map((name) => readFile(join(publicDirectory, name), "utf8"))),
    templates,
  );
});

for (const [description, metadata, expected] of [
  ["provider pin differs from the lock", { lockedProvider: "1.1.0" }, /manifest and bun.lock/u],
  ["provider pin is a range", { providerVersion: "^1.0.0" }, /manifest and bun.lock/u],
  ["provider name is wrong", { providerName: "another-package" }, /Installed provider differs/u],
  [
    "installed provider differs from the lock",
    { installedVersionOfProvider: "1.1.0" },
    /Installed provider differs/u,
  ],
  [
    "client and provider pin different versions",
    { clientVersion: "1.1.0", lockedClient: "1.1.0", installedVersionOfClient: "1.1.0" },
    /Recludat client manifest and bun.lock/u,
  ],
  [
    "client pin differs from the lock",
    { lockedClient: "1.1.0" },
    /Recludat client manifest and bun.lock/u,
  ],
  [
    "installed client differs from the lock",
    { installedVersionOfClient: "1.1.0" },
    /Installed client differs/u,
  ],
  [
    "the nested SDK differs despite a matching hoisted lock entry",
    { nestedVersion: "0.2.0-main.9001" },
    /SDK manifest and bun.lock/u,
  ],
  [
    "manifest differs from the lock",
    { manifestVersion: "0.2.0-main.9001" },
    /manifest and bun.lock/u,
  ],
  [
    "manifest uses an unpinned range",
    { manifestVersion: `^${initialVersion}` },
    /manifest and bun.lock/u,
  ],
  [
    "installed package differs from the lock",
    { installedVersion: "0.2.0-main.9001" },
    /Installed SDK differs/u,
  ],
  ["installed package has no version", { installedVersion: null }, /Installed SDK differs/u],
  ["VERSION is empty", { revision: "" }, /Unexpected Bitwarden SDK VERSION/u],
  ["VERSION is abbreviated", { revision: "abcdef1" }, /Unexpected Bitwarden SDK VERSION/u],
  [
    "VERSION has non-hexadecimal characters",
    { revision: "g".repeat(40) },
    /Unexpected Bitwarden SDK VERSION/u,
  ],
  [
    "VERSION contains extra lines",
    { revision: `${initialRevision}\nunexpected` },
    /Unexpected Bitwarden SDK VERSION/u,
  ],
]) {
  test(`SDK source metadata rejects when ${description}`, async (t) => {
    const { root } = await fixture(t, metadata);
    assert.throws(() => readBitwardenSdkSource(root), expected);
    assert.throws(() => bitwardenSdkSourceAssets(root), expected);
  });
}

for (const [name, expected] of [
  [provider, /provider manifest and bun.lock/u],
  [client, /client manifest and bun.lock/u],
  ["@bitwarden/sdk-internal", /SDK manifest and bun.lock/u],
]) {
  test(`SDK source metadata rejects a missing lock entry for ${name}`, async (t) => {
    const { root } = await fixture(t);
    const path = join(root, "bun.lock");
    const lock = await readFile(path, "utf8");
    await writeFile(path, lock.replace(`"${name}":`, '"unrelated":'));
    assert.throws(() => readBitwardenSdkSource(root), expected);
  });
}

for (const marker of [
  "__PATEAT_BITWARDEN_SDK_VERSION__",
  "__PATEAT_BITWARDEN_SDK_REVISION__",
  "__PATEAT_RECLUDAT_PROVIDER_VERSION__",
]) {
  test(`SDK notices reject a template missing ${marker}`, async (t) => {
    const { root, publicDirectory } = await fixture(t);
    const path = join(publicDirectory, "legal.html");
    const original = await readFile(path, "utf8");
    await writeFile(path, original.replaceAll(marker, ""));
    assert.throws(() => bitwardenSdkSourceAssets(root), /legal.html: missing/u);
  });
}
