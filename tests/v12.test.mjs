import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseOxlintJson } from "../stacks/typescript/oxlint.mjs";
import { runSelfTest } from "../core/self-test.mjs";
import { packageManagerOf } from "../core/package-manager.mjs";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCH_BIN = path.join(PKG_ROOT, "bin", "arch-check.mjs");
const BASELINE = "tooling/arch-baseline.json";
const REACT = { stack: "typescript", preset: "react-layered" };
const NEST = { stack: "typescript", preset: "nestjs-modular" };

/** Projeto temporário com os arquivos dados; o TypeScript vem do próprio kit. */
function project(t, config, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-v12-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof content === "string" ? content : JSON.stringify(content));
  };
  write("package.json", { name: "sample" });
  write("guardrails.config.json", config);
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  const arch = (...args) => {
    const res = spawnSync("node", [ARCH_BIN, ...args], { cwd: dir, encoding: "utf8" });
    return { status: res.status, out: res.stdout + res.stderr };
  };
  return { dir, write, arch };
}

const aliases = (moduleResolution) => ({
  compilerOptions: { module: "esnext", moduleResolution, paths: { "@/*": ["./src/*"] } },
});
const fails = ({ status, out }, pattern) => {
  assert.equal(status, 1, out);
  assert.match(out, pattern);
};
const passes = ({ status, out }) => assert.equal(status, 0, out);

// ---------- imports ----------

for (const [name, line] of Object.entries({
  "import com alias": 'import { a } from "@/features/a";',
  "import relativo": 'import { a } from "../features/a";',
  "import relativo do index de uma pasta": 'import { a } from "../features";',
  "import só de tipo": 'import type { a } from "@/features/a";',
  "export ... from": 'export { a } from "@/features/a";',
  "import()": 'export const a = () => import("@/features/a");',
  "require()": 'export const a = require("@/features/a");',
})) {
  test(`camadas: pega ${name}`, (t) => {
    const { arch } = project(t, REACT, {
      "tsconfig.json": aliases("bundler"),
      "src/features/a.ts": "export const a = 1;\n",
      "src/features/index.ts": 'export * from "./a";\n',
      "src/utils/u.ts": `${line}\n`,
    });
    fails(arch(), /\[layer-boundaries\] src\/utils\/u\.ts:1/);
  });
}

test("camadas: alias declarado só em tsconfig.app.json, como o Vite gera", (t) => {
  const { arch } = project(t, REACT, {
    "tsconfig.json": { files: [], references: [{ path: "./tsconfig.app.json" }] },
    "tsconfig.app.json": aliases("bundler"),
    "src/features/a.ts": "export const a = 1;\n",
    "src/utils/u.ts": 'import { a } from "@/features/a";\n',
  });
  fails(arch(), /layer-boundaries/);
});

test("camadas: alias permitido e pacote externo com @ não são confundidos", (t) => {
  const { arch } = project(t, REACT, {
    "tsconfig.json": aliases("bundler"),
    "src/utils/u.ts": "export const u = 1;\n",
    "src/features/a.ts": 'import { u } from "@/utils/u";\nimport { q } from "@tanstack/react-query";\nexport const a = [u, q];\n',
  });
  passes(arch());
});

// ---------- domínio dentro dos módulos ----------

const nested = "src/modules/orders/domain/order.ts";

test("nestjs-modular: domínio dentro do módulo não conhece o framework", (t) => {
  const { arch, write } = project(t, NEST, { [nested]: "export const total = 1;\n" });
  passes(arch());
  write(nested, 'import { Injectable } from "@nestjs/common";\nexport const x = Injectable;\n');
  fails(arch(), /\[layer-boundaries\] src\/modules\/orders\/domain\/order\.ts:1/);
});

test("nestjs-modular: domínio não importa o restante do módulo, que pode importar o domínio", (t) => {
  const { arch, write } = project(t, NEST, {
    [nested]: "export const total = 1;\n",
    "src/modules/orders/orders.service.ts": 'import { total } from "./domain/order.js";\nexport const s = total;\n',
  });
  passes(arch());
  write(nested, 'import { s } from "../orders.service.js";\nexport const total = s;\n');
  fails(arch(), /"domain" não pode importar "modules"/);
});

test("allowExternalTypeImports libera só o import de tipo", (t) => {
  const { arch, write } = project(t, { ...NEST, allowExternalTypeImports: true }, {
    [nested]: 'import type { Order } from "@prisma/client";\nimport { type User } from "@prisma/client";\nexport type X = Order | User;\n',
  });
  passes(arch());
  write(nested, 'import { type Order, PrismaClient } from "@prisma/client";\nexport const x = PrismaClient as Order;\n');
  fails(arch(), /layer-boundaries/);
});

// ---------- ciclos ----------

test("ciclos: recusa ciclo entre features, mesmo passando por uma terceira", (t) => {
  const { arch, write } = project(t, REACT, {
    "tsconfig.json": aliases("bundler"),
    "src/features/a/index.ts": 'import { b } from "@/features/b";\nexport const a = b;\n',
    "src/features/b/index.ts": 'import { c } from "../c/deep/c";\nexport const b = c;\n',
    "src/features/c/deep/c.ts": "export const c = 1;\n",
  });
  passes(arch());
  write("src/features/c/deep/c.ts", 'import type { a } from "@/features/a";\nexport const c = 1 as typeof a;\n');
  const result = arch();
  fails(result, /no-dependency-cycles/);
  assert.match(result.out, /a → b → c → a/);
});

test("ciclos: um ciclo tolerado na baseline não esconde outro que se junta a ele", (t) => {
  const { arch, write } = project(t, { ...REACT, ratchetRules: ["no-dependency-cycles"] }, {
    "src/features/a/index.ts": 'import "../b/index";\n',
    "src/features/b/index.ts": 'import "../a/index";\n',
    "src/features/c/index.ts": 'import "../a/index";\n',
  });
  passes(arch("--update-baseline"));
  passes(arch());
  write("src/features/a/other.ts", 'import "../c/index";\n');
  fails(arch(), /c → a → c/);
});

// ---------- nada medido não é aprovação ----------

test("zero arquivos analisados é erro, também ao gravar a baseline", (t) => {
  const { arch, dir } = project(t, { ...REACT, srcDir: "srcc" }, { "src/features/a.ts": "export const a = 1;\n" });
  assert.equal(arch().status, 2);
  assert.match(arch().out, /Nenhum arquivo/);
  assert.equal(arch("--update-baseline").status, 2);
  assert.ok(!fs.existsSync(path.join(dir, BASELINE)));
});

test("só arquivos de teste também é zero", (t) => {
  const { arch } = project(t, REACT, { "src/features/a.test.ts": "export const a = 1;\n" });
  assert.equal(arch().status, 2);
});

test("regra sem nenhum arquivo é avisada, e reprova com requireActiveRules", (t) => {
  const files = { "src/features/a.ts": "export const a = 1;\n" };
  const lenient = project(t, REACT, files).arch();
  passes(lenient);
  assert.match(lenient.out, /sem efeito/);
  assert.match(lenient.out, /camada "domain"/);
  fails(project(t, { ...REACT, requireActiveRules: true }, files).arch(), /camada "domain"/);
});

test("oxlint: saída vazia ou ilegível é erro, lista vazia é aprovação", () => {
  assert.throws(() => parseOxlintJson("", "/x"), /oxlint/);
  assert.throws(() => parseOxlintJson("Killed", "/x"), /oxlint/);
  assert.throws(() => parseOxlintJson("{}", "/x"), /oxlint/);
  assert.deepEqual(parseOxlintJson('{"diagnostics":[]}', "/x"), []);
});

// ---------- a régua não afrouxa sozinha ----------

const silenced = (n) => "// @ts-ignore\n".repeat(n) + "export const a = 1;\n";

test("baseline: recusa subir sem motivo, e registra o motivo quando sobe", (t) => {
  const { arch, write, dir } = project(t, REACT, { "src/features/a.ts": silenced(1) });
  const read = () => JSON.parse(fs.readFileSync(path.join(dir, BASELINE), "utf8"));
  passes(arch("--update-baseline"));
  write("src/features/a.ts", silenced(2));
  fails(arch("--update-baseline"), /no-suppression-comments: 1 -> 2/);
  fails(arch("--update-baseline", "--allow-increase"), /--reason/);
  assert.equal(read()["no-suppression-comments"]["src/features/a.ts"], 1);

  passes(arch("--update-baseline", "--allow-increase", "--reason", "tipo quebrado na lib X"));
  assert.equal(read()["no-suppression-comments"]["src/features/a.ts"], 2);
  assert.deepEqual(
    read()._increases.map(({ reason, changes }) => ({ reason, changes })),
    [{ reason: "tipo quebrado na lib X", changes: ["no-suppression-comments: 1 -> 2"] }],
  );
  passes(arch());

  write("src/features/a.ts", silenced(0));
  passes(arch("--update-baseline"));
  assert.equal(read()._increases.length, 1, "o histórico permanece");
});

test("baseline: mover o arquivo não conta como aumento", (t) => {
  const { arch, write, dir } = project(t, REACT, { "src/features/a.ts": silenced(1) });
  passes(arch("--update-baseline"));
  fs.rmSync(path.join(dir, "src/features/a.ts"));
  write("src/features/b.ts", silenced(1));
  passes(arch("--update-baseline"));
  passes(arch());
});

test("baseline ilegível é erro", (t) => {
  const { arch, write } = project(t, REACT, { "src/features/a.ts": silenced(0) });
  write(BASELINE, "<<<<<<< HEAD");
  assert.equal(arch().status, 2);
  assert.equal(arch("--update-baseline").status, 2);
});

test("requireSuppressionReason: supressão sem motivo escrito reprova mesmo na baseline", (t) => {
  const { arch, write } = project(t, { ...REACT, requireSuppressionReason: true }, {
    "src/features/a.ts": "// eslint-disable-next-line no-eval -- entrada fixa deste arquivo\nexport const a = 1;\n",
  });
  passes(arch("--update-baseline"));
  passes(arch());
  write("src/features/a.ts", "// eslint-disable-next-line no-eval\nexport const a = 1;\n");
  fails(arch(), /suppression-needs-reason/);
});

// ---------- autoteste ----------

test("--self-test: planta os erros, vê que são pegos e não altera o projeto", (t) => {
  const files = {
    "tsconfig.json": aliases("bundler"),
    "src/domain/d.ts": "export const d = 1;\n",
    "src/domain/__tests__/d.test.ts": 'import { d } from "../d";\n',
    "src/utils/u.ts": "export const u = 1;\n",
    "src/features/a/index.ts": 'import { b } from "@/features/b";\nexport const a = b;\n',
    "src/features/b/index.ts": "export const b = 1;\n",
  };
  const { arch, dir } = project(t, REACT, files);
  const { status, out } = arch("--self-test");
  assert.equal(status, 0, out);
  for (const rule of ["layer-boundaries", "no-dependency-cycles", "no-suppression-comments", "no-imperative-effects-in-features", "domain-requires-tests"]) {
    assert.match(out, new RegExp(`✓ \\[${rule}\\]`), rule);
  }
  assert.match(out, /alias/);
  for (const [rel, content] of Object.entries(files)) {
    if (typeof content === "string") assert.equal(fs.readFileSync(path.join(dir, rel), "utf8"), content);
  }
});

test("--self-test: reprova quando o adapter não acusa o erro plantado", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const blind = {
    analyze: () => ({ violations: [{ rule: "r" }] }),
    plant: () => ({ plants: [{ rule: "r", label: "x", overlay: {} }], skipped: [] }),
  };
  assert.equal((await runSelfTest({ adapter: blind, rootDir: ".", config: {} })).exitCode, 1);
});

test("--self-test: diz o que não conseguiu testar", (t) => {
  const { arch } = project(t, { ...REACT, forbiddenExternalByLayer: { domain: ["^(a|b)+c"] } }, {
    "src/domain/d.ts": "export const d = 1;\n",
    "src/domain/__tests__/d.test.ts": 'import { d } from "../d";\n',
  });
  const result = arch("--self-test");
  passes(result);
  assert.match(result.out, /não testado: .*\(a\|b\)/);
});

test("--self-test: sem nada para plantar, reprova", (t) => {
  const { arch } = project(t, { stack: "typescript", banSuppressionComments: false }, { "src/a.ts": "export const a = 1;\n" });
  fails(arch("--self-test"), /Nenhuma regra/);
});

// ---------- gerenciador de pacotes ----------

test("usa o gerenciador de pacotes do projeto", (t) => {
  const { dir, write } = project(t, REACT, {});
  assert.equal(packageManagerOf(dir).run("test"), "npm run test");
  write("yarn.lock", "");
  assert.equal(packageManagerOf(dir).run("test"), "yarn run test");
  assert.equal(packageManagerOf(dir).exec("tsc --noEmit"), "yarn tsc --noEmit");
  write("package.json", { name: "sample", packageManager: "pnpm@10.0.0" });
  assert.equal(packageManagerOf(dir).exec("tsc --noEmit"), "pnpm exec tsc --noEmit");
});
