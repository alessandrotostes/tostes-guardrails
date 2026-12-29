import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");
const INIT_BIN = path.join(PKG_ROOT, "bin", "init.mjs");
const ARCH_BIN = path.join(PKG_ROOT, "bin", "arch-check.mjs");
const VERIFY_BIN = path.join(PKG_ROOT, "bin", "verify-cli.mjs");

function makeTempTsProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-ts-"));
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "sample-ts", version: "1.0.0", dependencies: { react: "^19.0.0" }, scripts: { test: "node -e \"process.exit(0)\"" } }, null, 2)
  );
  fs.mkdirSync(path.join(dir, "src", "domain", "__tests__"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src", "features", "home"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "domain", "calc.ts"), "export const add = (a: number, b: number) => a + b;\n");
  fs.writeFileSync(path.join(dir, "src", "domain", "__tests__", "calc.test.ts"), 'import { add } from "../calc";\nconsole.log(add(1, 2));\n');
  fs.writeFileSync(path.join(dir, "src", "features", "home", "Home.tsx"), 'import { add } from "../../domain/calc";\nexport const Home = () => add(1, 2);\n');
  return dir;
}

function makeTempPyProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-py-"));
  fs.writeFileSync(path.join(dir, "pyproject.toml"), '[project]\nname = "sample-py"\n');
  fs.mkdirSync(path.join(dir, "src", "domain"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src", "api"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "domain", "pricing.py"), "def total(a: int, b: int) -> int:\n    return a + b\n");
  fs.writeFileSync(path.join(dir, "src", "api", "routes.py"), "from src.domain.pricing import total\n");
  fs.writeFileSync(path.join(dir, "tests", "test_pricing.py"), "from src.domain.pricing import total\nassert total(1, 2) == 3\n");
  return dir;
}

test("guardrails-init auto-detecta TypeScript/React e cria guardrails.config.json, AGENTS.md e feature-map", () => {
  const dir = makeTempTsProject();
  try {
    const res = spawnSync("node", [INIT_BIN, dir, "--name", "Sample TS"], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "guardrails.config.json"), "utf8"));
    assert.equal(cfg.stack, "typescript");
    assert.equal(cfg.preset, "react-layered");
    assert.equal(cfg.e2e.headedLocal, true);
    assert.ok(fs.existsSync(path.join(dir, "AGENTS.md")));
    assert.ok(fs.existsSync(path.join(dir, "verification", "feature-map.yaml")));

    const featRes = spawnSync("node", [VERIFY_BIN, "features"], { cwd: dir, encoding: "utf8" });
    assert.equal(featRes.status, 0, featRes.stderr);
    assert.match(featRes.stdout, /home: Tela inicial/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stack typescript: valida camadas, bloqueia useEffect e aplica ratchet universal", () => {
  const dir = makeTempTsProject();
  const tsSrc = path.join(PKG_ROOT, "node_modules", "typescript");
  assert.ok(fs.existsSync(tsSrc), "Rode `npm install` antes dos testes.");

  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.symlinkSync(tsSrc, path.join(dir, "node_modules", "typescript"), process.platform === "win32" ? "junction" : "dir");

  try {
    spawnSync("node", [INIT_BIN, dir], { encoding: "utf8" });
    const clean = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(clean.status, 0, clean.stderr || clean.stdout);
    assert.match(clean.stdout, /dívida rastreada: 0/);

    fs.writeFileSync(
      path.join(dir, "src", "features", "home", "Home.tsx"),
      'import { useEffect } from "react";\nexport const Home = () => { useEffect(() => {}, []); return null; };\n'
    );
    const failEffect = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(failEffect.status, 1);
    assert.match(failEffect.stderr, /no-imperative-effects-in-features/);

    fs.writeFileSync(
      path.join(dir, "src", "domain", "calc.ts"),
      'import { Home } from "../features/home/Home";\nexport const add = () => Home;\n'
    );
    const failLayer = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(failLayer.status, 1);
    assert.match(failLayer.stderr, /layer-boundaries/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stack python: auto-detecta Python, valida camadas, bloqueia FastAPI no domain e # type: ignore", () => {
  const dir = makeTempPyProject();
  try {
    const init = spawnSync("node", [INIT_BIN, dir, "--name", "Sample Py"], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr || init.stdout);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "guardrails.config.json"), "utf8"));
    assert.equal(cfg.stack, "python");
    assert.equal(cfg.preset, "python-layered");

    const clean = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(clean.status, 0, clean.stderr || clean.stdout);
    assert.match(clean.stdout, /dívida rastreada: 0/);

    // Viola camada + supressão
    fs.writeFileSync(
      path.join(dir, "src", "domain", "pricing.py"),
      "from fastapi import FastAPI  # type: ignore\nfrom src.api.routes import total\n"
    );
    const fail = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /layer-boundaries/);
    assert.match(fail.stderr, /no-suppression-comments/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
