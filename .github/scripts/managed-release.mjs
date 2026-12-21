import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { releaseInputs, releaseTag, sha256 } from "./extension-release.mjs";

/** Reject the ordinary and probe builds. Check the requested APIs and site access. */
export function verifyManagedManifest(manifest, version) {
  releaseTag(version);
  assert.notEqual(version, "0.0.0");
  assert(version.split(".").every((part) => Number(part) <= 65535));
  assert.equal(manifest.version, version);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Pateat");
  assert.deepEqual(manifest.host_permissions, ["https://*/*", "http://*/*"]);
  assert.deepEqual(manifest.permissions, [
    "storage",
    "offscreen",
    "alarms",
    "idle",
    "nativeMessaging",
  ]);
  for (const field of [
    "key",
    "update_url",
    "optional_permissions",
    "optional_host_permissions",
    "externally_connectable",
    "web_accessible_resources",
  ])
    assert(!Object.hasOwn(manifest, field), `Unexpected managed manifest field: ${field}`);
  // Static injection has its own site list, independent of host_permissions.
  for (const script of manifest.content_scripts ?? []) {
    assert(!script.match_about_blank && !script.match_origin_as_fallback);
    for (const pattern of script.matches)
      assert(manifest.host_permissions.includes(pattern) || pattern === "http://localhost/*");
  }
}

function extensionId(pem) {
  try {
    const publicKey = createPublicKey(pem).export({ format: "der", type: "spki" });
    // Chromium encodes the first 128 bits of the public key hash with a…p.
    return sha256(publicKey)
      .slice(0, 32)
      .replace(/./gu, (digit) => "abcdefghijklmnop"[Number.parseInt(digit, 16)]);
  } finally {
    pem.fill(0);
  }
}

async function sign({ source, version, chrome, runChrome }) {
  const work = await mkdtemp(resolve(tmpdir(), "pateat-managed-"));
  try {
    const extension = join(work, "extension");
    await cp(source, extension, {
      recursive: true,
      async filter(path) {
        const entry = await lstat(path);
        assert(entry.isDirectory() || entry.isFile(), "Unexpected link or special file");
        assert(!/\.pem$/iu.test(path), "Unexpected key file");
        return true;
      },
    });
    verifyManagedManifest(
      JSON.parse(await readFile(join(extension, "manifest.json"), "utf8")),
      version,
    );
    // With no --pack-extension-key Chrome generates a fresh key next to the CRX.
    // Wait for Chrome helpers to close the inherited pipes before removing
    // the profile. Discard their output and keep credentials out of the environment.
    try {
      runChrome(
        chrome,
        [
          "--headless",
          "--no-first-run",
          `--user-data-dir=${join(work, "profile")}`,
          `--pack-extension=${extension}`,
        ],
        {
          cwd: work,
          env: { HOME: work, TMPDIR: work },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 60_000,
        },
      );
    } catch {
      throw new Error("Chrome failed to package the managed extension");
    }
    const id = extensionId(await readFile(`${extension}.pem`));
    // Check the framing of the trusted packer's output. The consumer separately
    // verifies the acquired artifact, including the signature and signed ID.
    const crx = await readFile(`${extension}.crx`);
    assert.equal(crx.toString("latin1", 0, 4), "Cr24");
    assert.equal(crx.readUInt32LE(4), 3);
    const headerSize = crx.readUInt32LE(8);
    assert(headerSize > 0 && crx.readUInt32LE(12 + headerSize) === 0x04034b50);
    return { id, crx };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Produce separate managed assets, without touching the ordinary extension release. */
export async function packManaged({
  source,
  destination,
  version,
  chrome,
  runChrome = execFileSync,
}) {
  await mkdir(destination);
  try {
    const { id, crx } = await sign({ source, version, chrome, runChrome });
    const name = `pateat-${version}-managed.crx`;
    const digest = sha256(crx);
    await writeFile(join(destination, name), crx);
    await writeFile(join(destination, "SHA256SUMS"), `${digest}  ${name}\n`);
    return { name, id, sha256: digest };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , command, chrome] = process.argv;
  assert(
    command === "pack" && process.argv.length === 4 && isAbsolute(chrome),
    "Expected pack /path/to/chrome",
  );
  const { version, revision } = await releaseInputs(process.env);
  await mkdir("dist", { recursive: true });
  const artifact = await packManaged({
    source: "apps/extension/.output/managed-chrome-mv3",
    destination: "dist/managed-release",
    version,
    chrome,
  });
  console.log(`Packed ${artifact.name} (${revision}, ${artifact.id}): ${artifact.sha256}.`);
}
