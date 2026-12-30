// tests/v13.test.mjs
// Cobertura das melhorias da v1.3.0 (100% retrocompatíveis):
// 1) exclude para código gerado (ex.: src/generated/**)
// 2) remoção explícita de regras herdadas de preset via null (evita falsos avisos de regras sem efeito)
// 3) requireTestsIn com recursive: true e colocated: true (*.spec.ts ao lado do módulo)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadGuardrailsConfig } from "../core/config.mjs";
import { analyze } from "../stacks/typescript/adapter.mjs";

function makeTempProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tostes-guardrails-v13-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content, null, 2), "utf8");
  }
  return dir;
}

test("v1.3.0 exclude: ignora código gerado (src/generated/**) sem afetar o restante de src/", async () => {
  const dir = makeTempProject({
    "guardrails.config.json": {
      stack: "typescript",
      srcDir: "src",
      exclude: ["src/generated/**"],
      layers: { domain: ["domain"] },
      banSuppressionComments: true,
    },
    "src/generated/prisma/client.ts": "// @ts-nocheck\n/* eslint-disable */\nexport const prisma = {};\n",
    "src/domain/pricing.ts": "export const total = (a: number) => a;\n",
  });

  const config = loadGuardrailsConfig(dir);
  const res = await analyze({ rootDir: dir, config });
  assert.equal(res.filesAnalyzed, 1);
  assert.equal(res.violations.length, 0);
});

test("v1.3.0 preset override com null: remove chave herdada do preset sem quebrar chaves mantidas", async () => {
  const dir = makeTempProject({
    "guardrails.config.json": {
      stack: "typescript",
      preset: "nextjs-app",
      layers: {
        domain: null,
        features: null,
        services: null,
        lib: ["lib"],
        hooks: ["hooks", "lib"],
        components: ["components", "hooks", "lib"],
        app: ["app", "components", "hooks", "lib"],
      },
      forbiddenExternalByLayer: { domain: null },
      bannedCallsByLayer: { features: null },
      noCyclesIn: [],
      requireTestsIn: [],
    },
    "src/lib/api.ts": "export const api = () => null;\n",
    "src/hooks/use-api.ts": "import { api } from '../lib/api';\nexport const useApi = () => api();\n",
    "src/components/btn.tsx": "import { useApi } from '../hooks/use-api';\nexport const Btn = () => useApi();\n",
    "src/app/page.tsx": "import { Btn } from '../components/btn';\nexport default function Page() { return Btn(); }\n",
  });

  const config = loadGuardrailsConfig(dir);
  assert.equal("domain" in config.forbiddenExternalByLayer, false);
  assert.equal("features" in config.bannedCallsByLayer, false);
  const res = await analyze({ rootDir: dir, config });
  assert.equal(res.violations.length, 0);
  assert.deepEqual(res.inactiveRules, []);
});

test("v1.3.0 requireTestsIn (recursive + colocated): exige *.spec.ts em subpastas de src/domain/**", async () => {
  const dir = makeTempProject({
    "guardrails.config.json": {
      stack: "typescript",
      srcDir: "src",
      layers: { domain: ["domain"] },
      requireTestsIn: [
        { dir: "src/domain", recursive: true, colocated: true, exempt: ["index.ts", "domain-error.ts"] },
      ],
    },
    "src/domain/shared/domain-error.ts": "export class DomainError extends Error {}\n",
    "src/domain/pricing/pricing.ts": "export const calc = (x: number) => x;\n",
    "src/domain/pricing/pricing.spec.ts": "import { calc } from './pricing';\nconsole.log(calc(1));\n",
    "src/domain/billing/billing.ts": "export const bill = (x: number) => x;\n",
  });

  const config = loadGuardrailsConfig(dir);
  const res = await analyze({ rootDir: dir, config });
  assert.equal(res.violations.length, 1);
  assert.equal(res.violations[0].rule, "domain-requires-tests");
  assert.equal(res.violations[0].file, "src/domain/billing/billing.ts");
});
