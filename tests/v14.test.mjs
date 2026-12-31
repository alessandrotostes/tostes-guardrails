// tests/v14.test.mjs
// Cobertura das regras determinísticas de qualidade da v1.4.0:
// 1) no-duplicate-jsx-id (pega ID literal repetido na mesma árvore JSX, sem falso positivo em ternários/componentes separados)
// 2) no-duplicate-blocks (pega blocos copiados dentro do mesmo arquivo)
// 3) max-file-lines / max-function-lines (tetos de tamanho, integráveis ao ratchet)
// 4) no-explicit-any (trava `any` explícito fora de .d.ts, integrável ao ratchet)
// 5) no-skipped-tests (pega .skip / .only / xit / fit em srcDir e testDirs)
// 6) --self-test planta e valida todas as novas regras
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCH_BIN = path.join(PKG_ROOT, "bin", "arch-check.mjs");

function project(t, config, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-v14-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  };
  write("package.json", { name: "sample-v14" });
  write("guardrails.config.json", config);
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  const arch = (...args) => {
    const res = spawnSync("node", [ARCH_BIN, ...args], { cwd: dir, encoding: "utf8" });
    return { status: res.status, out: res.stdout + res.stderr };
  };
  return { dir, write, arch };
}

test("v1.4 no-duplicate-jsx-id: pega id literal duplicado na mesma árvore renderizada", (t) => {
  const { arch } = project(
    t,
    { stack: "typescript", srcDir: "src", banDuplicateJsxIds: true },
    {
      "src/Editor.tsx": `
export function Editor({ show }: { show: boolean }) {
  return (
    <div>
      {show && <span id="meta-label">A</span>}
      {show && <span id="meta-label">B</span>}
    </div>
  );
}
`,
    }
  );
  const res = arch();
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /\[no-duplicate-jsx-id\] src\/Editor\.tsx:6/);
  assert.match(res.out, /id="meta-label"/);
});

test("v1.4 no-duplicate-jsx-id: não dá falso positivo em ramos mutuamente exclusivos ou componentes distintos", (t) => {
  const { arch } = project(
    t,
    { stack: "typescript", srcDir: "src", banDuplicateJsxIds: true },
    {
      "src/Views.tsx": `
export function ViewA({ empty }: { empty: boolean }) {
  if (empty) return <div id="list">Vazio</div>;
  return <div id="list">{empty ? <span id="badge">0</span> : <span id="badge">1</span>}</div>;
}
export function ViewB() {
  return <div id="list">Outra página</div>;
}
`,
    }
  );
  const res = arch();
  assert.equal(res.status, 0, res.out);
});

test("v1.4 no-duplicate-blocks: pega bloco copiado dentro do mesmo arquivo", (t) => {
  const block = Array.from({ length: 12 }, (_, i) => `  const line${i} = value + ${i};`).join("\n");
  const { arch } = project(
    t,
    { stack: "typescript", srcDir: "src", noDuplicateBlocks: { minLines: 10 } },
    {
      "src/calc.ts": `export function a(value: number) {\n${block}\n  return line0;\n}\nexport function b(value: number) {\n${block}\n  return line0;\n}\n`,
    }
  );
  const res = arch();
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /\[no-duplicate-blocks\] src\/calc\.ts/);
});

test("v1.4 maxFileLines e maxFunctionLines: reprovam acima do limite e suportam ratchet", (t) => {
  const longBody = Array.from({ length: 12 }, (_, i) => `  const v${i} = ${i};`).join("\n");
  const { arch } = project(
    t,
    {
      stack: "typescript",
      srcDir: "src",
      maxFileLines: 15,
      maxFunctionLines: 10,
      ratchetRules: ["max-file-lines", "max-function-lines"],
    },
    {
      "src/big.ts": `export function big() {\n${longBody}\n  return v0;\n}\nexport const extra1 = 1;\nexport const extra2 = 2;\n`,
    }
  );
  const fail = arch();
  assert.equal(fail.status, 1, fail.out);
  assert.match(fail.out, /\[max-file-lines\]/);
  assert.match(fail.out, /\[max-function-lines\]/);

  // Com baseline gravada, trava a dívida legada e passa.
  assert.equal(arch("--update-baseline").status, 0);
  assert.equal(arch().status, 0);
});

test("v1.4 banExplicitAny: reprova any em código de produção, ignora .d.ts e suporta ratchet", (t) => {
  const { arch, write } = project(
    t,
    {
      stack: "typescript",
      srcDir: "src",
      banExplicitAny: true,
      ratchetRules: ["no-explicit-any"],
    },
    {
      "src/types.d.ts": "declare const legacy: any;\n",
      "src/clean.ts": "export const ok: number = 1;\n",
    }
  );
  assert.equal(arch().status, 0);

  write("src/clean.ts", "export const bad: any = 1;\n");
  const res = arch();
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /\[no-explicit-any\] src\/clean\.ts/);
  assert.match(res.out, /Linha 1: Uso explícito de "any"/);

  assert.equal(arch("--update-baseline").status, 0);
  assert.equal(arch().status, 0);
});

test("v1.4 banSkippedTests: pega .skip, .only, test.describe.skip e xit em srcDir e testDirs", (t) => {
  const { arch } = project(
    t,
    {
      stack: "typescript",
      srcDir: "src",
      banSkippedTests: true,
      testDirs: ["tests"],
    },
    {
      "src/app.ts": "export const x = 1;\n",
      "src/app.test.ts": 'it.skip("pula", () => {});\nxit("antigo", () => {});\n',
      "tests/e2e.spec.ts": 'test.describe.only("focado", () => {});\n',
    }
  );
  const res = arch();
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /\[no-skipped-tests\] src\/app\.test\.ts:1/);
  assert.match(res.out, /\[no-skipped-tests\] src\/app\.test\.ts:2/);
  assert.match(res.out, /\[no-skipped-tests\] tests\/e2e\.spec\.ts:1/);
});

test("v1.4 --self-test: planta e acusa todas as novas regras (mesmo com arquivo legado longo)", (t) => {
  const longLegacy = Array.from({ length: 30 }, (_, i) => `export const l${i} = ${i};`).join("\n") + "\n";
  const { arch } = project(
    t,
    {
      stack: "typescript",
      srcDir: "src",
      banDuplicateJsxIds: true,
      noDuplicateBlocks: { minLines: 8 },
      maxFileLines: 20,
      maxFunctionLines: 10,
      banExplicitAny: true,
      banSkippedTests: true,
      testDirs: ["tests"],
    },
    {
      "src/Legacy.tsx": longLegacy + "export const Legacy = () => <div />;\n",
      "tests/smoke.spec.ts": 'test("ok", () => {});\n',
    }
  );
  const res = arch("--self-test");
  assert.equal(res.status, 0, res.out);
  for (const rule of [
    "no-duplicate-jsx-id",
    "no-duplicate-blocks",
    "max-file-lines",
    "max-function-lines",
    "no-explicit-any",
    "no-skipped-tests",
  ]) {
    assert.match(res.out, new RegExp(`✓ \\[${rule}\\]`), res.out);
  }
});
