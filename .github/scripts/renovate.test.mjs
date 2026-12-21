import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const config = JSON.parse(await readFile(".github/renovate.json", "utf8"));
const manifests = {
  "package.json": JSON.parse(await readFile("package.json", "utf8")),
  "services/api/package.json": JSON.parse(await readFile("services/api/package.json", "utf8")),
};
const plugin = "@cloudflare/vite-plugin";
const rules = config.packageRules.filter((rule) => rule.matchPackageNames?.includes(plugin));

test("the Vite plugin takes stable releases only, without a series filter or workaround", () => {
  assert.equal(rules.length, 1);
  const [rule] = rules;
  assert.equal(rule.ignoreUnstable, true);
  assert.equal(rule.respectLatest, undefined);
  assert.equal(rule.allowedVersions, undefined);
  assert.equal(rule.followTag, undefined);
  assert.equal(rule.rollbackPrs, undefined);
  assert.equal(rule.matchUpdateTypes, undefined);
  assert.equal(rule.commitMessageAction, undefined);
  // Keep release age and candidate filtering owned by the shared preset.
  assert.equal(rule.minimumReleaseAge, undefined);
  assert.equal(rule.internalChecksFilter, undefined);
});

test("both manifests pin the same stable Vite plugin release", () => {
  const pins = Object.values(manifests).map((manifest) => manifest.devDependencies[plugin]);
  assert.match(pins[0], /^\d+\.\d+\.\d+$/u);
  assert.deepEqual(new Set(pins).size, 1, pins.join(", "));
});
