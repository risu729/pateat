import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("a release sends the settings that GitHub has and leaves out the others", async (context) => {
  const workflow = await readFile(new URL("../workflows/ci.yml", import.meta.url), "utf8");
  const steps = workflow.split(/^      - /mu);
  const first = (name) => steps.findIndex((step) => step.startsWith(`name: ${name}`));
  const position = first("Collect the server's settings");
  assert(position >= 0 && position < first("Activate the exact prebuilt server"));
  const collect = steps[position];
  assert.match(collect, /^ {8}id: settings$/mu);
  assert.match(collect, /if: \$\{\{ steps\.source\.outputs\.release == 'true' \}\}/u);
  const names = [...collect.matchAll(/^ {10}(\w+): \$\{\{ (?:vars|secrets)\.(\w+) \}\}$/gmu)];
  for (const [, name, source] of names) assert.equal(name, source);
  // Actions masks only secrets in the public job log.
  assert.deepEqual(collect.match(/secrets\.\w+/gu), ["secrets.OIDC_SIGNING_KEYS"]);
  assert(!collect.includes("vars.OIDC_SIGNING_KEYS"));
  const [, script] = /^ {8}run: \|-\n([\s\S]*?)(?=^ {6}\S|$(?![\s\S]))/mu.exec(collect);
  const directory = await mkdtemp(join(tmpdir(), "pateat-settings-"));
  context.after(() => rm(directory, { recursive: true }));
  const run = async (env) => {
    const output = join(directory, "output");
    await writeFile(output, "");
    const { status, stderr } = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      env: { PATH: process.env.PATH, HOME: directory, GITHUB_OUTPUT: output, ...env },
      encoding: "utf8",
    });
    assert.equal(status, 0, stderr);
    return JSON.parse((await readFile(output, "utf8")).replace(/^json=/u, ""));
  };
  const all = Object.fromEntries(names.map(([, name]) => [name, `synthetic ${name}`]));
  assert.deepEqual(Object.keys(all), [
    "ACCESS_AUD",
    "ACCESS_TEAM_DOMAIN",
    "CLOUDFLARE_ACCOUNT_ID",
    "FUMI_OWNER_ID",
    "FUMI_WORKER_ID",
    "LUSTRET_OWNER_ID",
    "LUSTRET_WORKER_ID",
    "OIDC_ISSUER",
    "OIDC_SIGNING_KEYS",
  ]);
  assert.deepEqual(await run(all), all);
  // The keys are JSON inside the JSON.
  const keys = { ...all, OIDC_SIGNING_KEYS: '{"signingKeyId":"k","keys":[{"d":"$HOME"}]}' };
  assert.deepEqual(await run(keys), keys);
  // GitHub gives an empty string for a variable or secret that does not exist.
  const { LUSTRET_OWNER_ID: _, ...others } = all;
  assert.deepEqual(await run({ ...all, LUSTRET_OWNER_ID: "" }), others);
  const { OIDC_SIGNING_KEYS: __, ...settings } = all;
  assert.deepEqual(await run({ ...all, OIDC_SIGNING_KEYS: "" }), settings);
  assert.deepEqual(await run({}), {});
  const activations = steps.filter((step) =>
    step.startsWith("name: Activate the exact prebuilt server"),
  );
  assert.equal(activations.length, 2);
  for (const step of activations)
    assert(step.includes("secrets-json: ${{ steps.settings.outputs.json }}"));
});
