import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { appendFile, cp, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { releaseInputs, releasePath, releaseTag, sha256 } from "./extension-release.mjs";

/** Reject the ordinary and probe builds. Check the requested APIs and site access. */
export function verifyManagedManifest(manifest, version) {
  releaseTag(version);
  assert.notEqual(version, "0.0.0");
  assert(version.split(".").every((part) => Number(part) <= 65535));
  assert.equal(manifest.version, version);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Pateat");
  assert.deepEqual(manifest.host_permissions, ["https://*/*", "http://*/*"]);
  assert.deepEqual(manifest.permissions, ["storage", "offscreen", "alarms", "idle"]);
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

/** The part of the release text for the managed file. */
function managedNotes({ name, id, sha256: digest }) {
  return `
### Managed browser

\`${name}\` is the build for the browsers of
[Lustret](https://github.com/risu729/lustret). It works in no other browser. Its signing key
was made for this file and discarded. Its extension ID is \`${id}\`. The Recludat source above
also covers its \`@risu729/recludat-client\`.

| File | SHA-256 |
| ---- | ------- |
| \`${name}\` | \`${digest}\` |
`;
}

/**
 * Sign the managed build and add it to the release that `extension-release.mjs pack` just
 * wrote: the file, its line in the one checksum list, and its part of the release text.
 */
export async function packManaged({ source, release, version, chrome, runChrome = execFileSync }) {
  // The ordinary release of this version, and no managed file yet.
  const list = join(release, "SHA256SUMS");
  const ordinary = new RegExp(`^[0-9a-f]{64}  pateat-${RegExp.escape(version)}-chrome\\.zip\\n$`);
  assert.match(await readFile(list, "utf8"), ordinary, "Pack the ordinary release first");
  const { id, crx } = await sign({ source, version, chrome, runChrome });
  const packed = { name: `pateat-${version}-managed.crx`, id, sha256: sha256(crx) };
  await writeFile(join(release, packed.name), crx, { flag: "wx" });
  await appendFile(list, `${packed.sha256}  ${packed.name}\n`);
  await appendFile(join(release, "notes.md"), managedNotes(packed));
  return packed;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , command, chrome] = process.argv;
  assert(
    command === "pack" && process.argv.length === 4 && isAbsolute(chrome),
    "Expected pack /path/to/chrome",
  );
  const { version, revision } = await releaseInputs(process.env);
  const artifact = await packManaged({
    source: "apps/extension/.output/chrome-mv3-managed",
    release: releasePath,
    version,
    chrome,
  });
  console.log(`Packed ${artifact.name} (${revision}, ${artifact.id}): ${artifact.sha256}.`);
}
