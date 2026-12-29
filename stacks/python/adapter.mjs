// stacks/python/adapter.mjs
// Adapter Python (zero dependências externas): valida fronteiras de camadas,
// pacotes externos proibidos, chamadas banidas, supressões (# type: ignore, # noqa) e cobertura de testes.
import fs from "node:fs";
import path from "node:path";
import { toPosix } from "../../core/ratchet.mjs";

function walkPy(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__pycache__" || entry.name === ".venv" || entry.name === "venv") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkPy(full));
    else if (entry.name.endsWith(".py")) out.push(full);
  }
  return out;
}

function isTestFile(relPosix) {
  const base = path.basename(relPosix);
  return relPosix.includes("/tests/") || base.startsWith("test_") || base.endsWith("_test.py");
}

function getLayer(relPosix, srcRelPosix) {
  const prefix = srcRelPosix.replace(/\/+$/, "") + "/";
  if (!relPosix.startsWith(prefix)) return null;
  const rest = relPosix.slice(prefix.length).split("/");
  return rest.length >= 2 ? rest[0] : null;
}

export function analyze({ rootDir, config }) {
  const srcAbs = path.resolve(rootDir, config.srcDir);
  const srcRelPosix = toPosix(config.srcDir);
  const files = walkPy(srcAbs).filter((file) => !isTestFile(toPosix(path.relative(rootDir, file))));
  const violations = [];
  const layerNames = new Set(Object.keys(config.layers ?? {}));

  for (const fileAbs of files) {
    const rel = toPosix(path.relative(rootDir, fileAbs));
    const lines = fs.readFileSync(fileAbs, "utf8").split(/\r?\n/);
    const layer = getLayer(rel, srcRelPosix);
    const allowedLayerSet = layer && config.layers[layer] ? new Set(config.layers[layer]) : null;
    const forbiddenExternal = (layer && config.forbiddenExternalByLayer[layer] ? config.forbiddenExternalByLayer[layer] : []).map(
      (pat) => new RegExp(pat)
    );
    const bannedCallsRules = layer && config.bannedCallsByLayer[layer] ? config.bannedCallsByLayer[layer] : [];

    lines.forEach((lineText, idx) => {
      const line = idx + 1;

      if (config.banSuppressionComments) {
        const sup = lineText.match(/#\s*(?:type:\s*ignore|noqa|pylint:\s*disable)/);
        if (sup) {
          violations.push({
            rule: "no-suppression-comments",
            file: rel,
            line,
            message: `Comentário de supressão "${sup[0].trim()}" encontrado.`,
            fix: "Corrija a causa raiz no código/tipagem em vez de silenciar o verificador.",
          });
        }
      }

      const impMatch = lineText.match(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/);
      if (impMatch) {
        const mod = impMatch[1] || impMatch[2];
        for (const pat of forbiddenExternal) {
          if (pat.test(mod)) {
            violations.push({
              rule: "layer-boundaries",
              file: rel,
              line,
              message: `Camada "${layer}" não pode importar dependência externa "${mod}".`,
              fix: `Mantenha ${srcRelPosix}/${layer}/ desacoplado de frameworks/I/O.`,
            });
          }
        }

        const segments = mod.replace(/^\.+/, "").split(".");
        const targetLayer = segments.find((s) => layerNames.has(s)) ?? null;
        if (allowedLayerSet && targetLayer && !allowedLayerSet.has(targetLayer)) {
          violations.push({
            rule: "layer-boundaries",
            file: rel,
            line,
            message: `Violação de camada: "${layer}" não pode importar "${targetLayer}" (${mod}).`,
            fix: `Camadas permitidas para "${layer}": [${[...allowedLayerSet].join(", ")}].`,
          });
        }
      }

      for (const r of bannedCallsRules) {
        for (const call of r.calls) {
          const escaped = call.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp(`\\b${escaped}\\s*\\(`).test(lineText)) {
            violations.push({
              rule: r.rule,
              file: rel,
              line,
              message: `Uso de "${call}()" na camada "${layer}".`,
              fix: r.fix,
            });
          }
        }
      }
    });
  }

  for (const req of config.requireTestsIn ?? []) {
    const modDir = path.resolve(rootDir, req.dir);
    const testDir = path.resolve(rootDir, req.testDir);
    if (!fs.existsSync(modDir)) continue;

    const exempt = new Set(req.exempt ?? ["__init__.py", "types.py"]);
    const modules = fs
      .readdirSync(modDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith(".py") && !exempt.has(d.name))
      .map((d) => d.name.replace(/\.py$/, ""));

    const testContents = walkPy(testDir)
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    for (const mod of modules) {
      if (!new RegExp(`\\b${mod}\\b`).test(testContents)) {
        violations.push({
          rule: "domain-requires-tests",
          file: toPosix(path.join(req.dir, `${mod}.py`)),
          line: 1,
          message: `Módulo "${req.dir}/${mod}.py" não é referenciado em "${req.testDir}".`,
          fix: `Crie testes em "${req.testDir}/test_${mod}.py" cobrindo este módulo.`,
        });
      }
    }
  }

  return { filesAnalyzed: files.length, violations };
}
