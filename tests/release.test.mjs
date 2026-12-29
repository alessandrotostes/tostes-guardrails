import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { nextVersion } from "../scripts/release.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/release.mjs");

test("nextVersion: o maior tipo de commit decide a versão", () => {
  assert.equal(nextVersion("1.2.0", ["Merge pull request #1", "fix: x"]), "1.2.1");
  assert.equal(nextVersion("1.2.3", ["docs: x"]), "1.2.4");
  assert.equal(nextVersion("1.2.3", ["fix: x", "feat(core): y"]), "1.3.0");
  assert.equal(nextVersion("1.2.3", ["feat!: y"]), "2.0.0");
  assert.equal(nextVersion("1.2.3", ["fix: x\n\nBREAKING CHANGE: y"]), "2.0.0");
  assert.equal(nextVersion("1.2.3", ["fix: feat: não é feat"]), "1.2.4");
  assert.throws(() => nextVersion("1.2", []), /1\.2/);
});

/** Repositório com remoto próprio, para exercitar commit, tag e push de verdade. */
function repository(t, version) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [remote, dir] = [path.join(root, "remote.git"), path.join(root, "work")];
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("remote", "add", "origin", remote);
  const lock = { name: "x", version, lockfileVersion: 3, packages: { "": { name: "x", version } } };
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version }));
  fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify(lock));
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
    git("push", "-q", "origin", "main");
  };
  const release = () => {
    const output = path.join(root, "output");
    fs.writeFileSync(output, "");
    const res = spawnSync("node", [SCRIPT], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output } });
    return { status: res.status, out: res.stdout + res.stderr, output: fs.readFileSync(output, "utf8") };
  };
  const published = (ref) => execFileSync("git", ["rev-parse", ref], { cwd: remote, encoding: "utf8" }).trim();
  return { dir, git, commit, release, published };
}

test("versão nova no package.json: cria a tag no próprio commit, sem commit extra", (t) => {
  const { git, commit, release, published } = repository(t, "1.2.0");
  commit("feat: x");
  const { status, out, output } = release();
  assert.equal(status, 0, out);
  assert.equal(output, "tag=v1.2.0\n");
  assert.equal(published("v1.2.0"), git("rev-parse", "HEAD"));
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
});

test("versão já lançada: sobe a versão só na tag, sem escrever na main", (t) => {
  const { git, commit, release, published } = repository(t, "1.2.0");
  commit("feat: x");
  release();
  commit("feat: y");
  const main = git("rev-parse", "HEAD");
  const { status, out, output } = release();
  assert.equal(status, 0, out);
  assert.equal(output, "tag=v1.3.0\n");
  assert.equal(published("main"), main);
  assert.equal(published("v1.3.0^"), main);
  assert.equal(JSON.parse(git("show", "v1.3.0:package.json")).version, "1.3.0");
  assert.equal(JSON.parse(git("show", "v1.3.0:package-lock.json")).packages[""].version, "1.3.0");

  git("reset", "-q", "--hard", main);
  commit("fix: z");
  assert.equal(release().output, "tag=v1.3.1\n", "conta a partir da última tag, e só os commits novos");
});

test("versão escolhida à mão no package.json vale quando é maior que a última tag", (t) => {
  const { dir, commit, release } = repository(t, "1.2.0");
  commit("feat: x");
  release();
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.10.0" }));
  commit("fix: y");
  assert.equal(release().output, "tag=v1.10.0\n");
});

test("rodar de novo no mesmo commit devolve a mesma tag, sem criar outra", (t) => {
  const { git, commit, release } = repository(t, "1.2.0");
  commit("feat: x");
  release();
  assert.equal(release().output, "tag=v1.2.0\n");
  commit("fix: y");
  const main = git("rev-parse", "HEAD");
  release();
  git("reset", "-q", "--hard", main);
  assert.equal(release().output, "tag=v1.2.1\n");
  assert.equal(git("tag"), "v1.2.0\nv1.2.1");
});
