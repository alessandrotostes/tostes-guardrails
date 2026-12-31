// stacks/typescript/plant.mjs
// Erros conhecidos que o autoteste planta, um por regra configurada, em arquivos reais do projeto.
import fs from "node:fs";
import path from "node:path";
import { toPosix } from "../../core/ratchet.mjs";
import { createLayerOf, groupIn, loadTypeScript, sourceFiles, testFiles } from "./adapter.mjs";
import { compilerOptionsOf } from "./imports.mjs";

/** Um pacote que o padrão deveria recusar, ex.: `^@nestjs/` → `@nestjs/planted`. */
function exampleOf(pattern) {
  const literal = pattern.replace(/^\^/, "").replace(/\(\$\|\/\)$|\$$/, "").replaceAll("\\", "");
  return [literal, `${literal}planted`].find((name) => !name.endsWith("/") && new RegExp(pattern).test(name)) ?? null;
}

const withoutExtension = (rel) => rel.replace(/\.tsx?$/, "");

function relativeSpec(fromRel, toRel) {
  const spec = path.posix.relative(path.posix.dirname(fromRel), withoutExtension(toRel));
  return `${spec.startsWith(".") ? spec : `./${spec}`}.js`;
}

/** O mesmo arquivo pelo alias do tsconfig, ex.: `@/features/a`; null se nenhum alias o alcança. */
function aliasSpec(toRel, rootDir, { paths = {}, pathsBasePath, baseUrl }) {
  for (const [alias, [target]] of Object.entries(paths)) {
    if (!alias.endsWith("*") || !target?.endsWith("*")) continue;
    const base = toPosix(path.relative(rootDir, path.resolve(baseUrl ?? pathsBasePath, target.slice(0, -1))));
    const prefix = base ? `${base}/` : "";
    if (toRel.startsWith(prefix)) return `${alias.slice(0, -1)}${withoutExtension(toRel).slice(prefix.length)}.js`;
  }
  return null;
}

export async function plant({ rootDir, config }) {
  const options = compilerOptionsOf(await loadTypeScript(rootDir), rootDir, config.tsconfig);
  const layerOf = createLayerOf(config);
  const files = sourceFiles({ rootDir, config });
  const plants = [];
  const skipped = [];
  const inLayer = (layer) => files.find((rel) => layerOf(rel) === layer);
  /** A linha entra no fim, para não mexer em diretivas do início do arquivo. */
  const add = (rule, label, lines) => {
    const overlay = Object.fromEntries(
      Object.entries(lines).map(([rel, line]) => [rel, `${fs.readFileSync(path.join(rootDir, rel), "utf8")}\n${line}\n`])
    );
    plants.push({ rule, label, overlay });
  };

  for (const [layer, allowed] of Object.entries(config.layers)) {
    const from = inLayer(layer);
    if (!from) continue;
    const to = files.find((rel) => layerOf(rel) in config.layers && !allowed.includes(layerOf(rel)));
    if (!to) {
      skipped.push(`camada "${layer}": pode importar todas as que existem.`);
      continue;
    }
    const label = `"${layer}" importando "${layerOf(to)}"`;
    add("layer-boundaries", label, { [from]: `import "${relativeSpec(from, to)}";` });
    const alias = aliasSpec(to, rootDir, options);
    if (alias) add("layer-boundaries", `${label}, por alias`, { [from]: `import "${alias}";` });
  }

  for (const [layer, patterns] of Object.entries(config.forbiddenExternalByLayer)) {
    const from = inLayer(layer);
    for (const pattern of patterns) {
      const name = exampleOf(pattern);
      if (!from) skipped.push(`"${layer}" importando ${pattern}: nenhum arquivo na camada.`);
      else if (!name) skipped.push(`"${layer}" importando ${pattern}: não sei montar um exemplo deste padrão.`);
      else add("layer-boundaries", `"${layer}" importando "${name}"`, { [from]: `import "${name}";` });
    }
  }

  for (const [layer, rules] of Object.entries(config.bannedCallsByLayer)) {
    const from = inLayer(layer);
    for (const { rule, calls } of rules) {
      if (from) add(rule, `"${layer}" chamando ${calls[0]}()`, { [from]: `${calls[0]}();` });
      else skipped.push(`${rule}: nenhum arquivo na camada "${layer}".`);
    }
  }

  for (const { rule = "banned-import", pattern, inLayer: only, allowlist = [] } of config.bannedImports ?? []) {
    const from = files.find((rel) => !allowlist.includes(rel) && (!only || layerOf(rel) === only));
    const name = exampleOf(pattern);
    if (from && name) add(rule, `import de "${name}"`, { [from]: `import "${name}";` });
    else skipped.push(`${rule}: sem arquivo ou exemplo para ${pattern}.`);
  }

  if (files.length > 0) {
    if (config.banSuppressionComments) add("no-suppression-comments", "@ts-ignore", { [files[0]]: "// @ts-ignore" });
    if (config.requireSuppressionReason) {
      add("suppression-needs-reason", "eslint-disable sem motivo", { [files[0]]: "// eslint-disable-next-line no-eval" });
    }
    if (config.banDuplicateJsxIds) {
      const tsx = files.find((rel) => /\.(tsx|jsx)$/.test(rel));
      if (tsx) {
        add("no-duplicate-jsx-id", 'id="__guardrails_dup" duplicado', {
          [tsx]: 'const __guardrailsDupId = () => (<><span id="__guardrails_dup" /><span id="__guardrails_dup" /></>);',
        });
      } else {
        skipped.push("no-duplicate-jsx-id: nenhum arquivo .tsx/.jsx.");
      }
    }
    if (config.noDuplicateBlocks) {
      const minLines =
        typeof config.noDuplicateBlocks === "object" && Number.isInteger(config.noDuplicateBlocks.minLines) && config.noDuplicateBlocks.minLines >= 4
          ? config.noDuplicateBlocks.minLines
          : 12;
      const block = Array.from({ length: minLines }, (_, i) => `const __gDup${i} = ${i} + 1;`).join("\n");
      add("no-duplicate-blocks", `bloco duplicado de ${minLines} linhas`, {
        [files[0]]: `function __gDupA() {\n${block}\n}\nfunction __gDupB() {\n${block}\n}`,
      });
    }
    if (Number.isInteger(config.maxFileLines) && config.maxFileLines > 0) {
      const pad = Array.from({ length: config.maxFileLines + 1 }, (_, i) => `// pad ${i}`).join("\n");
      const shortFile = files.find(
        (rel) => fs.readFileSync(path.join(rootDir, rel), "utf8").split(/\r?\n/).length <= config.maxFileLines
      );
      if (shortFile) {
        add("max-file-lines", `arquivo acima de ${config.maxFileLines} linhas`, { [shortFile]: pad });
      } else {
        const srcPrefix = toPosix(config.srcDir).replace(/\/+$/, "");
        plants.push({
          rule: "max-file-lines",
          label: `arquivo acima de ${config.maxFileLines} linhas`,
          overlay: { [`${srcPrefix}/__guardrails_long_file.ts`]: `${pad}\nexport const __gLong = 1;\n` },
        });
      }
    }
    if (Number.isInteger(config.maxFunctionLines) && config.maxFunctionLines > 0) {
      const body = Array.from({ length: config.maxFunctionLines + 1 }, (_, i) => `  const __gLine${i} = ${i};`).join("\n");
      add("max-function-lines", `função acima de ${config.maxFunctionLines} linhas`, {
        [files[0]]: `function __guardrailsLongFn() {\n${body}\n}`,
      });
    }
    if (config.banExplicitAny) {
      const target = files.find((rel) => !rel.endsWith(".d.ts"));
      if (target) add("no-explicit-any", "tipo any explícito", { [target]: "export const __guardrailsAny: any = 0;" });
      else skipped.push("no-explicit-any: nenhum arquivo fora de .d.ts.");
    }
  }

  if (config.banSkippedTests) {
    const tests = testFiles({ rootDir, config });
    if (tests.length > 0) {
      add("no-skipped-tests", "test.skip()", { [tests[0]]: 'test.skip("__guardrails_planted", () => {});' });
    } else {
      const srcPrefix = toPosix(config.srcDir).replace(/\/+$/, "");
      plants.push({
        rule: "no-skipped-tests",
        label: "test.skip()",
        overlay: { [`${srcPrefix}/__guardrails_planted.test.ts`]: 'test.skip("__guardrails_planted", () => {});\n' },
      });
    }
  }

  for (const dir of config.noCyclesIn ?? []) {
    const byGroup = new Map(files.filter((rel) => groupIn(dir, rel)).map((rel) => [groupIn(dir, rel), rel]));
    const [a, b] = [...byGroup.values()];
    if (!b) {
      skipped.push(`no-dependency-cycles: menos de dois grupos em ${dir}.`);
      continue;
    }
    add("no-dependency-cycles", `${dir}: ${groupIn(dir, a)} ⇄ ${groupIn(dir, b)}`, {
      [a]: `import "${relativeSpec(a, b)}";`,
      [b]: `import "${relativeSpec(b, a)}";`,
    });
  }

  for (const { dir } of config.requireTestsIn ?? []) {
    if (fs.existsSync(path.resolve(rootDir, dir))) {
      plants.push({
        rule: "domain-requires-tests",
        label: `módulo sem teste em ${dir}`,
        overlay: { [`${toPosix(dir)}/guardrailsPlanted.ts`]: "export const planted = 1;\n" },
      });
    } else skipped.push(`domain-requires-tests: ${dir} não existe.`);
  }
  return { plants, skipped };
}
