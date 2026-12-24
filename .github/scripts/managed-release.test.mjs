import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { verifyManifest } from "./extension-release.mjs";
import { packManaged, verifyManagedManifest } from "./managed-release.mjs";

const version = "0.1.0";
const ordinary = `${"c".repeat(64)}  pateat-${version}-chrome.zip\n`;
const manifest = {
  manifest_version: 3,
  name: "Pateat",
  version,
  permissions: ["storage", "offscreen", "alarms", "idle"],
  host_permissions: ["https://*/*", "http://*/*"],
};

test("only the managed build with the release version and reviewed permissions can be packed", () => {
  verifyManagedManifest(manifest, version);
  const login = { matches: ["https://*/*", "http://*/*"], js: ["login.js"] };
  const passkey = { matches: ["https://*/*", "http://localhost/*"], js: ["passkey.js"] };
  verifyManagedManifest({ ...manifest, content_scripts: [login, passkey] }, version);
  assert.throws(() => verifyManifest(manifest, version));
  assert.throws(() => verifyManagedManifest(manifest, "0.2.0"));
  for (const invalid of ["0.1", "0.1.0-beta", "0.0.0", "65536.0.0", "../0.1.0"])
    assert.throws(() => verifyManagedManifest({ ...manifest, version: invalid }, invalid));
  for (const change of [
    { name: "Probe" },
    { manifest_version: 2 },
    { key: "fixed" },
    { update_url: "https://example.org/update" },
    { permissions: manifest.permissions.slice(0, -1) },
    { permissions: [...manifest.permissions, "debugger"] },
    { permissions: [...manifest.permissions, "nativeMessaging"] },
    { host_permissions: ["https://*/*", "http://127.0.0.1/*"] },
    { optional_permissions: ["cookies"] },
    { optional_host_permissions: ["<all_urls>"] },
    { externally_connectable: { ids: ["*"] } },
    { content_scripts: [login, { ...passkey, matches: ["https://*/*", "file:///*"] }] },
    { content_scripts: [{ ...login, match_origin_as_fallback: true }] },
    { content_scripts: [{ ...passkey, match_about_blank: true }] },
    { web_accessible_resources: [{ resources: ["secret.js"], matches: ["<all_urls>"] }] },
  ])
    assert.throws(
      () => verifyManagedManifest({ ...manifest, ...change }, version),
      JSON.stringify(change),
    );
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "pateat managed "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, "build");
  await mkdir(join(source, "scripts"), { recursive: true });
  await writeFile(join(source, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(source, "scripts", "background.js"), "void 0;");
  const release = join(directory, "release");
  await mkdir(release);
  await writeFile(join(release, "SHA256SUMS"), ordinary);
  await writeFile(join(release, "notes.md"), "Ordinary.\n");
  return { source, release, version, chrome: "test-chrome" };
}
/** The release is still what the ordinary packer wrote. */
async function untouched({ release }) {
  assert.deepEqual((await readdir(release)).sort(), ["SHA256SUMS", "notes.md"]);
  assert.equal(await readFile(join(release, "SHA256SUMS"), "utf8"), ordinary);
  assert.equal(await readFile(join(release, "notes.md"), "utf8"), "Ordinary.\n");
}

// Verify CI has no browser. Stand in for Chrome's two output files, with only
// the outer framing the packager checks. A consumer must still verify the CRX.
const crx = Buffer.from("43723234030000000100000000504b0304", "hex");

function flag(args, name) {
  const prefix = `--${name}=`;
  return args.find((arg) => arg.startsWith(prefix)).slice(prefix.length);
}

test("request a fresh key and add only the CRX, its checksum and its notes", async (t) => {
  const options = await fixture(t);
  let staging;
  let id;
  function runChrome(command, args, settings) {
    assert.equal(command, options.chrome);
    assert(args.includes("--headless"));
    assert(!args.some((arg) => arg.startsWith("--pack-extension-key")));
    const input = flag(args, "pack-extension");
    staging = dirname(input);
    assert.notEqual(input, options.source);
    assert.equal(settings.cwd, staging);
    // Chrome helpers can outlive the packer and recreate the profile.
    // Wait for both inherited output pipes to close before removing it.
    assert.deepEqual(settings.stdio, ["ignore", "pipe", "pipe"]);
    assert(settings.timeout > 0 && Number.isFinite(settings.timeout));
    assert.deepEqual(Object.keys(settings.env).sort(), ["HOME", "TMPDIR"]);
    assert.equal(settings.env.HOME, staging);
    assert.equal(settings.env.TMPDIR, staging);
    assert(!existsSync(`${input}.pem`));
    assert.equal(dirname(flag(args, "user-data-dir")), staging);
    assert.deepEqual(JSON.parse(readFileSync(join(input, "manifest.json"), "utf8")), manifest);
    assert.equal(readFileSync(join(input, "scripts", "background.js"), "utf8"), "void 0;");
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const digest = createHash("sha256")
      .update(publicKey.export({ type: "spki", format: "der" }))
      .digest();
    const letters = "abcdefghijklmnop";
    id = Array.from(digest.subarray(0, 16), (byte) => letters[byte >> 4] + letters[byte & 15]).join(
      "",
    );
    writeFileSync(`${input}.pem`, privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(`${input}.crx`, crx);
  }
  const packed = await packManaged({ ...options, runChrome });
  assert(staging && !existsSync(staging));
  const name = "pateat-0.1.0-managed.crx";
  const sha256 = createHash("sha256").update(crx).digest("hex");
  assert.deepEqual(packed, { name, id, sha256 });
  const { release } = options;
  const read = (file) => readFile(join(release, file), "utf8");
  assert.deepEqual((await readdir(release)).sort(), ["SHA256SUMS", "notes.md", name]);
  assert.deepEqual(await readFile(join(release, name)), crx);
  assert.equal(await read("SHA256SUMS"), `${ordinary}${sha256}  ${name}\n`);
  const notes = await read("notes.md");
  assert(notes.startsWith("Ordinary.\n\n### Managed browser\n"));
  assert(notes.includes(`| \`${name}\` | \`${sha256}\` |`) && notes.includes(`\`${id}\``));
  // Never sign a release twice: another key would give the file another ID.
  await assert.rejects(packManaged({ ...options, runChrome }), /ordinary release first/u);
  assert.equal(await read("notes.md"), notes);
  // Nor replace the file of a pack that was interrupted before it was listed.
  await writeFile(join(release, "SHA256SUMS"), ordinary);
  await assert.rejects(packManaged({ ...options, runChrome }), { code: "EEXIST" });
  assert.equal(await read("SHA256SUMS"), ordinary);
});

test("a release of another version is not extended", async (t) => {
  const options = await fixture(t);
  const runChrome = () => assert.fail("Chrome started");
  await writeFile(join(options.release, "SHA256SUMS"), ordinary.replace(version, "0.2.0"));
  await assert.rejects(packManaged({ ...options, runChrome }), /ordinary release first/u);
  await rm(join(options.release, "SHA256SUMS"));
  await assert.rejects(packManaged({ ...options, runChrome }), { code: "ENOENT" });
});

test("failed signing and malformed output leave no key, profile or release", async (t) => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const old = Buffer.from(crx);
  old.writeUInt32LE(2, 4);
  await Promise.all(
    [undefined, old, crx.subarray(0, 12), Buffer.alloc(crx.length)].map(async (output) => {
      const options = await fixture(t);
      let staging;
      function runChrome(_command, args) {
        const input = flag(args, "pack-extension");
        staging = dirname(input);
        writeFileSync(`${input}.pem`, privateKey.export({ type: "pkcs8", format: "pem" }));
        if (!output) throw new Error("private browser diagnostics");
        writeFileSync(`${input}.crx`, output);
      }
      await assert.rejects(packManaged({ ...options, runChrome }), (error) => {
        assert.doesNotMatch(String(error), /private browser diagnostics/u);
        return true;
      });
      assert(staging && !existsSync(staging));
      await untouched(options);
    }),
  );
});

test("reject an ordinary build, key files and directory links before signing", async (t) => {
  const options = await fixture(t);
  const { source } = options;
  let called = false;
  const runChrome = () => {
    called = true;
  };
  const reject = () => assert.rejects(packManaged({ ...options, runChrome }));
  const path = join(source, "manifest.json");
  await writeFile(path, JSON.stringify({ ...manifest, key: "fixed" }));
  await reject();
  await writeFile(path, JSON.stringify(manifest));
  const key = join(source, "scripts", "unexpected.pem");
  await writeFile(key, "synthetic");
  await reject();
  await rm(key);
  await symlink(join(source, "scripts"), join(source, "alias"), "junction");
  await reject();
  assert(!called);
  await untouched(options);
});
