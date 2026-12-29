// scripts/release.mjs
// Cria a tag da versão a cada merge na main. Roda no CI, depois dos testes, e nunca escreve na main.
// - Versão do package.json maior que a última tag: a tag vai no próprio commit.
// - Senão, sobe a partir da última tag (feat → minor, `!` ou BREAKING CHANGE → major, demais → patch),
//   e o commit com o número novo fica só na tag.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const readVersion = () => JSON.parse(fs.readFileSync("package.json", "utf8")).version;

export function nextVersion(version, messages) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  if (!parts) throw new Error(`Versão inválida no package.json: ${version}`);
  const [major, minor, patch] = parts;
  const has = (pattern) => messages.some((message) => pattern.test(message));
  if (has(/^\w+(\([^)]*\))?!:|^BREAKING CHANGE:/m)) return `${major + 1}.0.0`;
  if (has(/^feat(\([^)]*\))?:/)) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function writeVersion(version) {
  for (const file of ["package.json", "package-lock.json"]) {
    if (!fs.existsSync(file)) continue;
    const content = JSON.parse(fs.readFileSync(file, "utf8"));
    content.version = version;
    if (content.packages?.[""]) content.packages[""].version = version;
    fs.writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`);
    git("add", file);
  }
}

const tags = (...filter) => git("tag", "--list", "v*", "--sort=v:refname", ...filter).split("\n").filter(Boolean);

function isNewer(version, other) {
  const [a, b] = [version, other].map((text) => text.split(".").map(Number));
  const at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && a[at] > b[at];
}

/** Devolve a tag que contém este commit, criando-a se preciso. */
function release() {
  const [existing] = tags("--contains", "HEAD");
  if (existing) return existing;

  const last = tags().at(-1);
  let version = readVersion();
  if (last && !isNewer(version, last.slice(1))) {
    const messages = git("log", `${last}..HEAD`, "--format=%B%x00").split("\0").map((message) => message.trim());
    version = nextVersion(last.slice(1), messages);
    writeVersion(version);
    git("commit", "-m", `chore(release): v${version}`);
  }
  git("tag", `v${version}`);
  git("push", "origin", `v${version}`);
  return `v${version}`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = release();
  console.log(`Tag: ${tag}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
}
