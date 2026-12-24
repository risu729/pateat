import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("test-scope.sh", import.meta.url));

// A commit hook sets GIT_DIR and GIT_INDEX_FILE, which would redirect these commands.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), "pateat-test-scope-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "--quiet");
  const commit = (...paths) => {
    for (const path of paths) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), `${Math.random()}`);
    }
    git("add", "--all");
    const identity = ["-c", "user.name=test", "-c", "user.email=test@example.test"];
    git(...identity, "-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "test");
    return git("rev-parse", "HEAD");
  };
  const scope = (...args) =>
    execFileSync("bash", [script, ...args], { cwd, env, encoding: "utf8" });
  return { git, commit, scope };
}

test("changes that no suite reads skip them", (t) => {
  const { commit, scope } = repository(t);
  commit("README.md");
  for (const path of [
    "README.md",
    "docs/adr/0001-example.md",
    "apps/docs/src/index.md",
    ".github/workflows/codeql.yml",
    "hk.pkl",
  ]) {
    commit(path);
    assert.equal(scope("HEAD^1"), "required=false\n", path);
  }
});

test("any other change runs the suites, also beside one that skips", (t) => {
  const { commit, scope } = repository(t);
  commit("README.md");
  for (const path of [
    ".github/actions/setup/action.yml",
    ".github/scripts/test-scope.sh",
    ".github/workflows/actions.lock",
    ".github/workflows/ci.yml",
    "apps/extension/README.md",
    "bun.lock",
    "mise.toml",
    "packages/contracts/docs/example.ts",
    "tests/extension/login.spec.ts",
    "unknown",
  ]) {
    commit(path, "docs/plan.md");
    assert.equal(scope("HEAD^1"), "required=true\n", path);
  }
});

test("a removed or moved file counts as a change", (t) => {
  const { git, commit, scope } = repository(t);
  commit("services/api/src/index.ts", "docs/plan.md");
  git("mv", "services/api/src/index.ts", "docs/index.ts");
  commit("docs/plan.md");
  assert.equal(scope("HEAD^1"), "required=true\n");
});

test("without a commit to compare with, the suites run", (t) => {
  const { commit, scope } = repository(t);
  commit("README.md");
  for (const args of [[], [""], ["HEAD^1"], ["0".repeat(40)]])
    assert.equal(scope(...args), "required=true\n", args.join());
});
