// core/package-manager.mjs
// Descobre o gerenciador de pacotes do projeto: `packageManager` no package.json, depois o lockfile, depois npm.
import fs from "node:fs";
import path from "node:path";

const LOCKFILES = {
  "yarn.lock": "yarn",
  "pnpm-lock.yaml": "pnpm",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "package-lock.json": "npm",
};
const EXEC = { npm: "npx", yarn: "yarn", pnpm: "pnpm exec", bun: "bunx" };

function detect(rootDir) {
  const pkgPath = path.join(rootDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    const declared = JSON.parse(fs.readFileSync(pkgPath, "utf8")).packageManager?.split("@")[0];
    if (declared in EXEC) return declared;
  }
  const lockfile = Object.keys(LOCKFILES).find((name) => fs.existsSync(path.join(rootDir, name)));
  return LOCKFILES[lockfile] ?? "npm";
}

export function packageManagerOf(rootDir) {
  const name = detect(rootDir);
  return {
    name,
    run: (script) => `${name} run ${script}`,
    exec: (command) => `${EXEC[name]} ${command}`,
  };
}
