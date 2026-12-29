// stacks/typescript/oxlint.mjs
// Integração opcional com oxlint (oxc-project/oxc) convertendo diagnósticos JSON
// para o contrato universal do core/ratchet.mjs.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { toPosix } from "../../core/ratchet.mjs";

/**
 * Converte a saída JSON do `oxlint --format json` em violações no formato universal
 * `{ rule, file, line, message, fix }`.
 */
export function parseOxlintJson(rawOutput, rootDir) {
  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    // Sem relatório não há medição: aprovar aqui esconderia uma falha do próprio oxlint.
    throw new Error(`Relatório do oxlint vazio ou ilegível: ${String(rawOutput).slice(0, 200)}`);
  }
  const diagnostics = Array.isArray(parsed) ? parsed : parsed?.diagnostics;
  if (!Array.isArray(diagnostics)) throw new Error("Relatório do oxlint sem a lista de diagnósticos.");
  const violations = [];

  for (const d of diagnostics) {
    const code = d.code || d.rule_id || "unknown";
    const rule = code.startsWith("oxlint/") ? code : `oxlint/${code}`;
    const filename = d.filename || d.file || "";
    const rel = filename
      ? toPosix(path.isAbsolute(filename) ? path.relative(rootDir, filename) : filename)
      : "unknown";
    const firstLabel = Array.isArray(d.labels) && d.labels.length > 0 ? d.labels[0] : null;
    const line = firstLabel?.span?.line ?? d.line ?? 1;
    const message = d.message || `Violação ${rule}`;
    const fix = d.help || "Corrija o diagnóstico reportado pelo oxlint (ou rode `npx oxlint --fix`).";
    violations.push({ rule, file: rel, line, message, fix });
  }

  return violations;
}

/**
 * Executa `oxlint --format json` quando habilitado em `guardrails.config.json`.
 */
export function runOxlint({ rootDir, config }) {
  const opt = config.oxlint;
  if (!opt) return [];
  const opts = typeof opt === "object" ? opt : {};
  if (opts.enabled === false) return [];

  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const args = ["oxlint", "--format", "json"];
  if (opts.typeAware) args.push("--type-aware");
  if (Array.isArray(opts.args)) args.push(...opts.args);
  args.push(config.srcDir || "src");

  const res = spawnSync(npxCmd, args, {
    cwd: rootDir,
    encoding: "utf8",
    shell: process.platform === "win32",
  });

  const combined = (res.stdout || "").trim();
  if (!combined && res.status !== 0 && res.stderr) {
    throw new Error(`Falha ao executar oxlint: ${res.stderr.trim()}`);
  }
  return parseOxlintJson(combined, rootDir);
}
