// tests/exclude-globs.test.mjs
// O que cada padrão de `exclude` alcança: `*` fica numa pasta só, `**` atravessa quantas houver.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadGuardrailsConfig } from "../core/config.mjs";
import { analyze, createExcludeMatcher } from "../stacks/typescript/adapter.mjs";

const CASES = [
  // `**/` no começo: nenhuma, uma ou várias pastas antes
  ["**/generated/**", "generated/a.ts", true],
  ["**/generated/**", "src/generated/a.ts", true],
  ["**/generated/**", "src/api/generated/a.ts", true],
  ["**/generated/**", "src/api/v1/generated/x/y/a.ts", true],
  ["**/generated/**", "src/api/regenerated/a.ts", false],
  ["**/generated/**", "src/generated.ts", false],
  // `**/` no meio
  ["src/**/*.gen.ts", "src/a.gen.ts", true],
  ["src/**/*.gen.ts", "src/a/b/c.gen.ts", true],
  ["src/**/*.gen.ts", "src/a/b/c.ts", false],
  ["src/**/*.gen.ts", "lib/a/b/c.gen.ts", false],
  // `**` no fim
  ["src/api/**", "src/api/v1/x/a.ts", true],
  ["src/api/**", "src/apis/a.ts", false],
  // `*` não atravessa pasta
  ["src/*.gen.ts", "src/a.gen.ts", true],
  ["src/*.gen.ts", "src/a/b.gen.ts", false],
  ["src/*/generated", "src/api/generated/a.ts", true],
  ["src/*/generated", "src/api/v1/generated/a.ts", false],
  // pasta com barra no fim, com e sem curinga
  ["src/gen/", "src/gen/x/a.ts", true],
  ["src/gen/", "src/genx/a.ts", false],
  ["**/generated/", "src/api/v1/generated/a.ts", true],
  // sem curinga, o ponto é só um ponto
  ["src/gen", "src/genx/a.ts", false],
  ["./src/a.ts", "src/a.ts", true],
  ["src/a.ts", "src/abts", false],
];

for (const [pattern, file, expected] of CASES) {
  test(`exclude: "${pattern}" ${expected ? "ignora" : "não ignora"} ${file}`, () => {
    assert.equal(createExcludeMatcher([pattern])(file), expected);
  });
}

test("exclude: código gerado em subpasta funda não é acusado, e o restante continua sendo", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tostes-guardrails-exclude-"));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content, "utf8");
  };
  const suppressed = "// @ts-ignore\nexport const a = 1;\n";
  write(
    "guardrails.config.json",
    JSON.stringify({
      stack: "typescript",
      srcDir: "src",
      exclude: ["**/generated/**"],
      layers: { api: ["api"] },
      banSuppressionComments: true,
    }),
  );
  write("src/api/v1/generated/client.ts", suppressed);
  write("src/api/v1/client.ts", suppressed);

  const { filesAnalyzed, violations } = await analyze({ rootDir: dir, config: loadGuardrailsConfig(dir) });
  assert.equal(filesAnalyzed, 1);
  assert.deepEqual(
    violations.map(({ rule, file }) => [rule, file]),
    [["no-suppression-comments", "src/api/v1/client.ts"]],
  );
});
