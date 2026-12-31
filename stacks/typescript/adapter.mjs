// stacks/typescript/adapter.mjs
// Adapter AST TypeScript: retorna { filesAnalyzed, violations } no contrato universal de core/ratchet.mjs.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { PKG_ROOT } from "../../core/config.mjs";
import { findCycles } from "../../core/cycles.mjs";
import { toPosix } from "../../core/ratchet.mjs";
import { compilerOptionsOf, createResolver, importOf } from "./imports.mjs";
import { runOxlint } from "./oxlint.mjs";
import {
  checkDuplicateBlocks,
  checkDuplicateJsxIds,
  checkExplicitAny,
  checkFileAndFunctionSize,
  checkSkippedTests,
} from "./quality.mjs";
export { plant } from "./plant.mjs";

const SUPPRESSION = /@(?:ts-ignore|ts-nocheck|ts-expect-error)|(?:eslint|oxlint)-disable(?:-next-line|-line)?/g;

export async function loadTypeScript(rootDir) {
  for (const pkgPath of [path.join(rootDir, "package.json"), path.join(PKG_ROOT, "package.json")]) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      const entry = req.resolve("typescript");
      const mod = await import(pathToFileURL(entry).href);
      const ts = mod?.createSourceFile ? mod : mod?.default;
      if (ts?.createSourceFile) return ts;
    } catch {
      // tenta próximo candidato
    }
  }
  throw new Error("Pacote 'typescript' não encontrado no projeto alvo nem em tostes-guardrails. Instale com `npm i -D typescript`.");
}

function walkFiles(dir, exts = [".ts", ".tsx"]) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

function isTestFile(relPosix) {
  return (
    relPosix.includes("/__tests__/") ||
    /\.test\.tsx?$/.test(relPosix) ||
    /\.spec\.tsx?$/.test(relPosix) ||
    relPosix.endsWith("/setupTests.ts")
  );
}

/** Motivo escrito: depois de `--` no eslint/oxlint; no TypeScript, qualquer texto depois da diretiva. */
function hasReason(directive, restOfLine) {
  const text = restOfLine.replace(/\*\/.*$/, "");
  const reason = directive.startsWith("@ts-") ? text : (text.split(/\s--\s/)[1] ?? "");
  return /\p{L}{3,}/u.test(reason);
}

/** Camada do arquivo: a do primeiro padrão que casar em `layerPatterns`; senão, a primeira pasta de `srcDir`. */
export function createLayerOf(config) {
  const prefix = toPosix(config.srcDir).replace(/\/+$/, "") + "/";
  const patterns = Object.entries(config.layerPatterns ?? {}).flatMap(([layer, sources]) =>
    sources.map((source) => ({ layer, regex: new RegExp(source) }))
  );
  return (rel) => {
    if (!rel.startsWith(prefix)) return null;
    const inside = rel.slice(prefix.length);
    const named = patterns.find(({ regex }) => regex.test(inside));
    if (named) return named.layer;
    const segments = inside.split("/");
    return segments.length >= 2 ? segments[0] : null;
  };
}

/** Pasta logo abaixo de `dir` em que o arquivo está, ex.: `src/features/a/x.ts` → `a`. */
export function groupIn(dir, rel) {
  const prefix = toPosix(dir).replace(/\/+$/, "") + "/";
  const segments = rel.startsWith(prefix) ? rel.slice(prefix.length).split("/") : [];
  return segments.length >= 2 ? segments[0] : null;
}

/** Converte padrões simples de exclusão (prefixo de pasta, `*`, `**`) em predicado POSIX. */
export function createExcludeMatcher(patterns = []) {
  const regexes = (patterns ?? []).filter(Boolean).map((raw) => {
    const p = toPosix(String(raw)).replace(/^\.\//, "");
    if (p.endsWith("/")) {
      const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`^${escaped}`);
    }
    const escaped = p
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\//g, "(?:.*/)?")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    return new RegExp(`^${escaped}(?:/.*)?$`);
  });
  return (relPosix) => regexes.some((re) => re.test(relPosix));
}

/** Arquivos de produção (sem testes nem excluídos), já com os do `overlay`. */
export function sourceFiles({ rootDir, config, overlay = {} }) {
  const isExcluded = createExcludeMatcher(config.exclude);
  const onDisk = walkFiles(path.resolve(rootDir, config.srcDir)).map((file) => toPosix(path.relative(rootDir, file)));
  return [...new Set([...onDisk, ...Object.keys(overlay)])]
    .filter((rel) => !isTestFile(rel) && !isExcluded(rel))
    .sort();
}

/** Arquivos de teste em `srcDir` e `testDirs` (mais eventuais testes do `overlay`), respeitando `exclude`. */
export function testFiles({ rootDir, config, overlay = {} }) {
  const isExcluded = createExcludeMatcher(config.exclude);
  const dirs = [config.srcDir, ...(config.testDirs ?? [])];
  const onDisk = dirs.flatMap((dir) =>
    walkFiles(path.resolve(rootDir, dir)).map((file) => toPosix(path.relative(rootDir, file)))
  );
  return [...new Set([...onDisk, ...Object.keys(overlay)])]
    .filter((rel) => isTestFile(rel) && !isExcluded(rel))
    .sort();
}

function cycleViolations(edgesByDir) {
  const violations = [];
  for (const [dir, edges] of edgesByDir) {
    const graph = new Map([...edges].map(([group, targets]) => [group, new Set(targets.keys())]));
    for (const cycle of findCycles(graph)) {
      const { file, line } = edges.get(cycle[0]).get(cycle[1]);
      violations.push({
        rule: "no-dependency-cycles",
        file,
        line,
        message: `Ciclo em ${dir}: ${cycle.join(" → ")}.`,
        fix: "Leve o que é comum para o grupo do qual os outros já dependem, ou inverta uma das dependências.",
      });
    }
  }
  return violations;
}

/** Regras configuradas que não alcançam nenhum arquivo, e pastas que nenhuma camada protege. */
function inactiveRulesOf({ config, layersFound, edgesByDir, rootDir }) {
  const guarded = new Set([...Object.keys(config.forbiddenExternalByLayer), ...Object.keys(config.bannedCallsByLayer)]);
  const declared = Object.keys(config.layers);
  const loose = [...layersFound].filter((layer) => !(layer in config.layers)).sort();
  return [
    ...[...guarded].filter((layer) => !layersFound.has(layer)).map((layer) => `camada "${layer}": nenhum arquivo.`),
    ...(declared.length > 0 && loose.length > 0 ? [`pastas sem camada declarada em "layers": ${loose.join(", ")}.`] : []),
    ...[...edgesByDir].filter(([, edges]) => edges.size === 0).map(([dir]) => `noCyclesIn "${dir}": nenhum grupo.`),
    ...(config.requireTestsIn ?? [])
      .filter(({ dir }) => !fs.existsSync(path.resolve(rootDir, dir)))
      .map(({ dir }) => `requireTestsIn "${dir}": pasta não existe.`),
  ];
}

export async function analyze({ rootDir, config, overlay = {} }) {
  const ts = await loadTypeScript(rootDir);
  const srcRelPosix = toPosix(config.srcDir);
  const files = sourceFiles({ rootDir, config, overlay });
  const layerOf = createLayerOf(config);
  const resolve = createResolver(ts, rootDir, compilerOptionsOf(ts, rootDir, config.tsconfig));
  const edgesByDir = new Map((config.noCyclesIn ?? []).map((dir) => [dir, new Map()]));
  const layersFound = new Set();
  const violations = [];

  for (const rel of files) {
    const fileAbs = path.resolve(rootDir, rel);
    const content = overlay[rel] ?? fs.readFileSync(fileAbs, "utf8");
    const sourceFile = ts.createSourceFile(fileAbs, content, ts.ScriptTarget.Latest, true);
    const layer = layerOf(rel);
    if (layer) layersFound.add(layer);
    for (const [dir, edges] of edgesByDir) {
      const group = groupIn(dir, rel);
      if (group && !edges.has(group)) edges.set(group, new Map());
    }
    const lineOf = (pos) => sourceFile.getLineAndCharacterOfPosition(pos).line + 1;

    if (config.banSuppressionComments || config.requireSuppressionReason) {
      for (const match of content.matchAll(SUPPRESSION)) {
        const found = { file: rel, line: lineOf(match.index) };
        if (config.banSuppressionComments) {
          violations.push({
            ...found,
            rule: "no-suppression-comments",
            message: `Comentário de supressão "${match[0]}" encontrado.`,
            fix: "Corrija a causa raiz no tipo/código em vez de silenciar o verificador.",
          });
        }
        const restOfLine = content.slice(match.index + match[0].length).split("\n", 1)[0];
        if (config.requireSuppressionReason && !hasReason(match[0], restOfLine)) {
          violations.push({
            ...found,
            rule: "suppression-needs-reason",
            message: `"${match[0]}" sem motivo escrito.`,
            fix: 'Corrija a causa raiz ou escreva o motivo na mesma linha, ex.: "-- <motivo>".',
          });
        }
      }
    }

    const allowedLayerSet = layer && config.layers[layer] ? new Set(config.layers[layer]) : null;
    const forbiddenExternal = (layer && config.forbiddenExternalByLayer[layer] ? config.forbiddenExternalByLayer[layer] : []).map(
      (pat) => new RegExp(pat)
    );
    const bannedCallsRules = layer && config.bannedCallsByLayer[layer] ? config.bannedCallsByLayer[layer] : [];

    function visit(node) {
      const found = importOf(ts, node);
      if (found) {
        const { spec, typeOnly } = found;
        const line = lineOf(node.getStart(sourceFile));

        for (const bi of config.bannedImports ?? []) {
          const allow = new Set(bi.allowlist ?? []);
          if (allow.has(rel)) continue;
          if (bi.inLayer && bi.inLayer !== layer) continue;
          if (new RegExp(bi.pattern).test(spec)) {
            violations.push({
              rule: bi.rule || "banned-import",
              file: rel,
              line,
              message: `Import proibido "${spec}" em ${rel}.`,
              fix: bi.fix || "Use a camada de acesso aprovada no projeto.",
            });
          }
        }

        for (const pat of forbiddenExternal) {
          if (pat.test(spec) && !(typeOnly && config.allowExternalTypeImports)) {
            violations.push({
              rule: "layer-boundaries",
              file: rel,
              line,
              message: `Camada "${layer}" não pode importar dependência externa "${spec}".`,
              fix: `Mantenha ${srcRelPosix}/${layer}/ desacoplado desta dependência externa.`,
            });
          }
        }

        const target = resolve(spec, fileAbs);
        const targetRel = target && toPosix(path.relative(rootDir, target));
        const targetLayer = targetRel && layerOf(targetRel);
        if (allowedLayerSet && targetLayer && !allowedLayerSet.has(targetLayer)) {
          violations.push({
            rule: "layer-boundaries",
            file: rel,
            line,
            message: `Violação de camada: "${layer}" não pode importar "${targetLayer}" (${spec}).`,
            fix: `Camadas permitidas para "${layer}": [${[...allowedLayerSet].join(", ")}].`,
          });
        }
        for (const [dir, edges] of targetRel ? edgesByDir : []) {
          const [from, to] = [groupIn(dir, rel), groupIn(dir, targetRel)];
          if (from && to && from !== to && !edges.get(from).has(to)) edges.get(from).set(to, { file: rel, line });
        }
      }

      if (bannedCallsRules.length > 0 && ts.isCallExpression(node)) {
        const expr = node.expression;
        const callee = ts.isIdentifier(expr)
          ? expr.text
          : ts.isPropertyAccessExpression(expr)
            ? expr.name.text
            : null;
        if (callee) {
          for (const r of bannedCallsRules) {
            if (r.calls.includes(callee)) {
              violations.push({
                rule: r.rule,
                file: rel,
                line: lineOf(node.getStart(sourceFile)),
                message: `Uso de "${callee}" na camada "${layer}".`,
                fix: r.fix,
              });
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    if (config.banDuplicateJsxIds) {
      violations.push(...checkDuplicateJsxIds(ts, sourceFile, rel, lineOf));
    }
    if (config.noDuplicateBlocks) {
      violations.push(...checkDuplicateBlocks(content, rel, config.noDuplicateBlocks));
    }
    if (config.maxFileLines || config.maxFunctionLines) {
      violations.push(
        ...checkFileAndFunctionSize(
          ts,
          sourceFile,
          content,
          rel,
          { maxFileLines: config.maxFileLines, maxFunctionLines: config.maxFunctionLines },
          lineOf
        )
      );
    }
    if (config.banExplicitAny) {
      violations.push(...checkExplicitAny(ts, sourceFile, rel, lineOf));
    }
  }
  violations.push(...cycleViolations(edgesByDir));

  if (config.banSkippedTests) {
    for (const rel of testFiles({ rootDir, config, overlay })) {
      const fileAbs = path.resolve(rootDir, rel);
      const content = overlay[rel] ?? fs.readFileSync(fileAbs, "utf8");
      const sourceFile = ts.createSourceFile(fileAbs, content, ts.ScriptTarget.Latest, true);
      const lineOf = (pos) => sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
      violations.push(...checkSkippedTests(ts, sourceFile, rel, lineOf));
    }
  }

  for (const req of config.requireTestsIn ?? []) {
    const modDir = path.resolve(rootDir, req.dir);
    if (!fs.existsSync(modDir)) continue;

    const reqDirPosix = toPosix(req.dir).replace(/\/+$/, "");
    const exempt = new Set(req.exempt ?? []);
    const candidates = files.filter((rel) => {
      const dir = path.posix.dirname(rel);
      const inScope = req.recursive ? dir === reqDirPosix || dir.startsWith(`${reqDirPosix}/`) : dir === reqDirPosix;
      if (!inScope) return false;
      const base = path.posix.basename(rel);
      return !base.endsWith(".d.ts") && !exempt.has(base);
    });

    if (req.colocated) {
      const allTests = walkFiles(modDir, [".ts", ".tsx"])
        .map((f) => toPosix(path.relative(rootDir, f)))
        .filter((rel) => isTestFile(rel));
      const testsByDir = new Map();
      for (const testRel of allTests) {
        const d = path.posix.dirname(testRel);
        const list = testsByDir.get(d) ?? [];
        list.push({ rel: testRel, content: fs.readFileSync(path.resolve(rootDir, testRel), "utf8") });
        testsByDir.set(d, list);
      }

      for (const rel of candidates) {
        const dir = path.posix.dirname(rel);
        const mod = path.posix.basename(rel).replace(/\.tsx?$/, "");
        const siblings = testsByDir.get(dir) ?? [];
        const hasSiblingSpec = siblings.some((t) =>
          new RegExp(`/${mod}\\.(?:spec|test)\\.tsx?$`).test(`/${path.posix.basename(t.rel)}`),
        );
        const importedBySibling = siblings.some((t) =>
          new RegExp(`from\\s+["']\\.\\/${mod}(?:\\.js|\\.tsx?)?["']`).test(t.content),
        );
        if (!hasSiblingSpec && !importedBySibling) {
          violations.push({
            rule: "domain-requires-tests",
            file: rel,
            line: 1,
            message: `Módulo "${rel}" não possui teste colocado ao lado ("${dir}/${mod}.spec.ts").`,
            fix: `Crie testes unitários em "${dir}/${mod}.spec.ts" cobrindo as regras deste módulo.`,
          });
        }
      }
      continue;
    }

    const testDir = path.resolve(rootDir, req.testDir);
    const testContents = walkFiles(testDir, [".ts", ".tsx"])
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    for (const rel of candidates) {
      const mod = path.posix.basename(rel).replace(/\.tsx?$/, "");
      const importedRegex = new RegExp(`from\\s+["'][^"']*\\/${mod}(?:\\.js|\\.tsx?)?["']`);
      if (!importedRegex.test(testContents)) {
        violations.push({
          rule: "domain-requires-tests",
          file: rel,
          line: 1,
          message: `Módulo "${rel}" não é importado por nenhum teste em "${req.testDir}".`,
          fix: `Crie testes unitários em "${req.testDir}/${mod}.test.ts" cobrindo as regras deste módulo.`,
        });
      }
    }
  }

  if (config.oxlint) {
    const isExcluded = createExcludeMatcher(config.exclude);
    const oxViolations = runOxlint({ rootDir, config }).filter((v) => !isExcluded(v.file));
    violations.push(...oxViolations);
  }

  const inactiveRules = inactiveRulesOf({ config, layersFound, edgesByDir, rootDir });
  return { filesAnalyzed: files.length, violations, inactiveRules };
}
