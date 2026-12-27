// stacks/typescript/adapter.mjs
// Adapter AST TypeScript: retorna { filesAnalyzed, violations } no contrato universal de core/ratchet.mjs.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { PKG_ROOT } from "../../core/config.mjs";
import { toPosix } from "../../core/ratchet.mjs";
import { runOxlint } from "./oxlint.mjs";

async function loadTypeScript(rootDir) {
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

function getLayer(relPosix, srcRelPosix) {
  const prefix = srcRelPosix.replace(/\/+$/, "") + "/";
  if (!relPosix.startsWith(prefix)) return null;
  const rest = relPosix.slice(prefix.length).split("/");
  return rest.length >= 2 ? rest[0] : null;
}

export async function analyze({ rootDir, config }) {
  const ts = await loadTypeScript(rootDir);
  const srcAbs = path.resolve(rootDir, config.srcDir);
  const srcRelPosix = toPosix(config.srcDir);
  const files = walkFiles(srcAbs);
  const violations = [];

  for (const fileAbs of files) {
    const rel = toPosix(path.relative(rootDir, fileAbs));
    if (isTestFile(rel)) continue;

    const content = fs.readFileSync(fileAbs, "utf8");
    const sourceFile = ts.createSourceFile(fileAbs, content, ts.ScriptTarget.Latest, true);
    const layer = getLayer(rel, srcRelPosix);
    const lineOf = (pos) => sourceFile.getLineAndCharacterOfPosition(pos).line + 1;

    if (config.banSuppressionComments) {
      const suppressionRegex = /@(?:ts-ignore|ts-nocheck|ts-expect-error)|eslint-disable(?:-next-line|-line)?/g;
      let match;
      while ((match = suppressionRegex.exec(content)) !== null) {
        violations.push({
          rule: "no-suppression-comments",
          file: rel,
          line: lineOf(match.index),
          message: `Comentário de supressão "${match[0]}" encontrado.`,
          fix: "Corrija a causa raiz no tipo/código em vez de silenciar o verificador.",
        });
      }
    }

    const allowedLayerSet = layer && config.layers[layer] ? new Set(config.layers[layer]) : null;
    const forbiddenExternal = (layer && config.forbiddenExternalByLayer[layer] ? config.forbiddenExternalByLayer[layer] : []).map(
      (pat) => new RegExp(pat)
    );
    const bannedCallsRules = layer && config.bannedCallsByLayer[layer] ? config.bannedCallsByLayer[layer] : [];

    function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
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
          if (pat.test(spec)) {
            violations.push({
              rule: "layer-boundaries",
              file: rel,
              line,
              message: `Camada "${layer}" não pode importar dependência externa "${spec}".`,
              fix: `Mantenha ${srcRelPosix}/${layer}/ desacoplado desta dependência externa.`,
            });
          }
        }

        if (spec.startsWith(".")) {
          const resolved = path.resolve(path.dirname(fileAbs), spec);
          const targetRel = toPosix(path.relative(rootDir, resolved));
          const targetLayer = getLayer(targetRel, srcRelPosix);
          if (allowedLayerSet && targetLayer && !allowedLayerSet.has(targetLayer)) {
            violations.push({
              rule: "layer-boundaries",
              file: rel,
              line,
              message: `Violação de camada: "${layer}" não pode importar "${targetLayer}" (${spec}).`,
              fix: `Camadas permitidas para "${layer}": [${[...allowedLayerSet].join(", ")}].`,
            });
          }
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
  }

  for (const req of config.requireTestsIn ?? []) {
    const modDir = path.resolve(rootDir, req.dir);
    const testDir = path.resolve(rootDir, req.testDir);
    if (!fs.existsSync(modDir)) continue;

    const exempt = new Set(req.exempt ?? []);
    const modules = fs
      .readdirSync(modDir, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.tsx?$/.test(d.name) && !d.name.endsWith(".d.ts") && !exempt.has(d.name))
      .map((d) => d.name.replace(/\.tsx?$/, ""));

    const testContents = walkFiles(testDir, [".ts", ".tsx"])
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    for (const mod of modules) {
      const importedRegex = new RegExp(`from\\s+["'][^"']*\\/${mod}(?:\\.js|\\.tsx?)?["']`);
      if (!importedRegex.test(testContents)) {
        violations.push({
          rule: "domain-requires-tests",
          file: toPosix(path.join(req.dir, `${mod}.ts`)),
          line: 1,
          message: `Módulo "${req.dir}/${mod}" não é importado por nenhum teste em "${req.testDir}".`,
          fix: `Crie testes unitários em "${req.testDir}/${mod}.test.ts" cobrindo as regras deste módulo.`,
        });
      }
    }
  }

  if (config.oxlint) {
    const oxViolations = runOxlint({ rootDir, config });
    violations.push(...oxViolations);
  }

  return { filesAnalyzed: files.length, violations };
}
