import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseOxlintJson } from "../stacks/typescript/oxlint.mjs";
import { evaluateRatchet } from "../core/ratchet.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");
const INIT_BIN = path.join(PKG_ROOT, "bin", "init.mjs");
const ARCH_BIN = path.join(PKG_ROOT, "bin", "arch-check.mjs");
const WORKTREE_BIN = path.join(PKG_ROOT, "bin", "worktree.mjs");

test("preset nestjs-modular: auto-detecta @nestjs/core e bloqueia acoplamento de NestJS/Prisma no domain", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-nest-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "sample-nest", dependencies: { "@nestjs/core": "^11.0.0" } }, null, 2)
    );
    fs.mkdirSync(path.join(dir, "src", "domain", "__tests__"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "modules", "orders"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "domain", "order.ts"), "export const sum = (a: number, b: number) => a + b;\n");
    fs.writeFileSync(path.join(dir, "src", "domain", "__tests__", "order.test.ts"), 'import { sum } from "../order";\nconsole.log(sum(1, 2));\n');

    const init = spawnSync("node", [INIT_BIN, dir, "--name", "Sample Nest"], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr || init.stdout);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "guardrails.config.json"), "utf8"));
    assert.equal(cfg.stack, "typescript");
    assert.equal(cfg.preset, "nestjs-modular");

    const tsSrc = path.join(PKG_ROOT, "node_modules", "typescript");
    assert.ok(fs.existsSync(tsSrc), "Rode `npm install` antes dos testes.");
    fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    fs.symlinkSync(tsSrc, path.join(dir, "node_modules", "typescript"), process.platform === "win32" ? "junction" : "dir");

    const ok = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr || ok.stdout);

    fs.writeFileSync(
      path.join(dir, "src", "domain", "order.ts"),
      'import { Injectable } from "@nestjs/common";\nexport const x = Injectable;\n'
    );
    const fail = spawnSync("node", [ARCH_BIN], { cwd: dir, encoding: "utf8" });
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /layer-boundaries/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("oxlint + ratchet: converte diagnósticos JSON do oxlint para o contrato universal e aplica baseline", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-oxlint-"));
  try {
    const sampleOxlintOutput = JSON.stringify({
      diagnostics: [
        {
          code: "typescript(no-floating-promises)",
          filename: path.join(dir, "src", "modules", "jobs.ts"),
          message: "Promises must be awaited.",
          help: "Add `await` or attach `.catch(...)`.",
          labels: [{ span: { line: 14, column: 3 } }],
        },
      ],
    });

    const violations = parseOxlintJson(sampleOxlintOutput, dir);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "oxlint/typescript(no-floating-promises)");
    assert.equal(violations[0].file, "src/modules/jobs.ts");
    assert.equal(violations[0].line, 14);

    // Sem baseline, falha como regressão
    const first = evaluateRatchet({
      rootDir: dir,
      baselinePath: "tooling/arch-baseline.json",
      violations,
      ratchetRules: ["oxlint/typescript(no-floating-promises)"],
    });
    assert.equal(first.ok, false);

    // Atualiza baseline e reavalia -> passa com dívida = 1
    evaluateRatchet({
      rootDir: dir,
      baselinePath: "tooling/arch-baseline.json",
      violations,
      ratchetRules: ["oxlint/typescript(no-floating-promises)"],
      updateBaseline: true,
    });
    const baselined = evaluateRatchet({
      rootDir: dir,
      baselinePath: "tooling/arch-baseline.json",
      violations,
      ratchetRules: ["oxlint/typescript(no-floating-promises)"],
    });
    assert.equal(baselined.ok, true);
    assert.equal(baselined.totalDebt, 1);

    // Remove violação -> passa reportando melhoria na jardinagem
    const improved = evaluateRatchet({
      rootDir: dir,
      baselinePath: "tooling/arch-baseline.json",
      violations: [],
      ratchetRules: ["oxlint/typescript(no-floating-promises)"],
    });
    assert.equal(improved.ok, true);
    assert.equal(improved.improvements.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("orchestration/: contém README, 4 papéis e 4 playbooks preenchidos", () => {
  const required = [
    "orchestration/README.md",
    "orchestration/roles/architect.md",
    "orchestration/roles/implementer.md",
    "orchestration/roles/verifier.md",
    "orchestration/roles/gardener.md",
    "orchestration/playbooks/blast-radius.md",
    "orchestration/playbooks/statechart.md",
    "orchestration/playbooks/unslop.md",
    "orchestration/playbooks/maintain-feature-map.md",
  ];
  for (const rel of required) {
    const abs = path.join(PKG_ROOT, rel);
    assert.ok(fs.existsSync(abs), `Faltando ${rel}`);
    assert.ok(fs.readFileSync(abs, "utf8").trim().length > 80, `Arquivo vazio/curto: ${rel}`);
  }
});

test("guardrails-worktree: cria, lista e limpa git worktree isolado", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-wt-"));
  try {
    spawnSync("git", ["init", "-b", "main"], { cwd: dir });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: dir });
    spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "README.md"), "# repo\n");
    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-m", "init"], { cwd: dir });

    const created = spawnSync("node", [WORKTREE_BIN, "create", "feat-a"], { cwd: dir, encoding: "utf8" });
    assert.equal(created.status, 0, created.stderr || created.stdout);
    assert.ok(fs.existsSync(path.join(dir, ".worktrees", "feat-a", "README.md")));

    const listed = spawnSync("node", [WORKTREE_BIN, "list"], { cwd: dir, encoding: "utf8" });
    assert.equal(listed.status, 0);
    assert.match(listed.stdout, /agent\/feat-a/);

    const cleaned = spawnSync("node", [WORKTREE_BIN, "clean", "feat-a", "--delete-branch"], { cwd: dir, encoding: "utf8" });
    assert.equal(cleaned.status, 0, cleaned.stderr || cleaned.stdout);
    assert.ok(!fs.existsSync(path.join(dir, ".worktrees", "feat-a")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
