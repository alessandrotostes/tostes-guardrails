#!/usr/bin/env node
/**
 * CLI universal de verificação para humanos e agentes (multi-stack).
 * - Lê estágios customizados de `guardrails.config.json` (com fallback automático para package.json).
 * - Executa E2E com navegador visível aberto (`--headed`) fora do CI por padrão.
 * - Salva relatório estruturado em `scratch/verify-report.json`.
 *
 * Comandos:
 *   guardrails-verify check          # arch + types + unit (inner loop rápido)
 *   guardrails-verify arch           # apenas verificador arquitetural
 *   guardrails-verify unit           # apenas testes unitários
 *   guardrails-verify e2e [spec]     # E2E (navegador aberto fora do CI)
 *   guardrails-verify features       # lista verification/feature-map.yaml
 *   guardrails-verify all            # pipeline completo (arch + build + unit + e2e)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findConfigPath, loadGuardrailsConfig } from "../core/config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCH_BIN = path.join(__dirname, "arch-check.mjs");
const ROOT = process.cwd();
const REPORT_DIR = path.join(ROOT, "scratch");
const REPORT_PATH = path.join(REPORT_DIR, "verify-report.json");

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

function readPkgScripts() {
  const pkgPath = path.join(ROOT, "package.json");
  if (!fs.existsSync(pkgPath)) return {};
  return JSON.parse(fs.readFileSync(pkgPath, "utf8")).scripts ?? {};
}

function readOptionalConfig() {
  const p = findConfigPath(ROOT);
  if (!fs.existsSync(p)) return { featureMapPath: "verification/feature-map.yaml", e2e: { headedLocal: true }, stages: {} };
  return loadGuardrailsConfig(ROOT);
}

function runShell(name, commandLine) {
  const startedAt = Date.now();
  console.log(`\n▶ [${name}] ${commandLine}`);
  const res = spawnSync(commandLine, { cwd: ROOT, stdio: "inherit", shell: true });
  const durationMs = Date.now() - startedAt;
  const ok = res.status === 0;
  console.log(`${ok ? "✓" : "✗"} [${name}] ${ok ? "PASS" : "FAIL"} (${(durationMs / 1000).toFixed(2)}s)`);
  return { name, ok, exitCode: res.status ?? 1, durationMs };
}

function listFeatures(featureMapPath) {
  const abs = path.resolve(ROOT, featureMapPath);
  if (!fs.existsSync(abs)) {
    console.error(`${featureMapPath} não encontrado.`);
    process.exit(1);
  }
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
  let inFeatures = false;
  let current = null;
  for (const line of lines) {
    if (/^features:\s*$/.test(line)) {
      inFeatures = true;
      continue;
    }
    if (!inFeatures) continue;
    const keyMatch = line.match(/^  ([a-z0-9_]+):\s*$/i);
    if (keyMatch) {
      current = keyMatch[1];
      continue;
    }
    const nameMatch = line.match(/^    name:\s*"(.+)"/);
    if (nameMatch && current) console.log(`- ${current}: ${nameMatch[1]}`);
    const routeMatch = line.match(/^    route:\s*"(.+)"/);
    if (routeMatch && current) console.log(`    rota: ${routeMatch[1]}`);
    const specMatch = line.match(/^    e2e_spec:\s*"(.+)"/);
    if (specMatch && current) console.log(`    e2e:  ${specMatch[1]}`);
  }
}

function saveReport(command, steps) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const report = {
    timestamp: new Date().toISOString(),
    command,
    ok: steps.every((s) => s.ok),
    steps,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
}

function main() {
  const [, , cmd = "check", arg] = process.argv;
  const cfg = readOptionalConfig();

  if (cmd === "features") {
    listFeatures(cfg.featureMapPath);
    process.exit(0);
  }

  const scripts = readPkgScripts();
  const steps = [];
  const exec = (name, commandLine) => {
    const result = runShell(name, commandLine);
    steps.push(result);
    return result.ok;
  };

  const runArch = () => exec("arch", `node "${ARCH_BIN}"`);
  const runTypes = () => {
    if (cfg.stages?.types) return exec("types", cfg.stages.types);
    if (fs.existsSync(path.join(ROOT, "tsconfig.json"))) return exec("types", `${npxCmd} tsc --noEmit`);
    return true;
  };
  const runUnit = () => {
    if (cfg.stages?.unit) return exec("unit", cfg.stages.unit);
    if (scripts.test) return exec("unit", `${npmCmd} test`);
    return true;
  };
  const runBuild = () => {
    if (cfg.stages?.build) return exec("build", cfg.stages.build);
    if (scripts.build) return exec("build", `${npmCmd} run build`);
    return runTypes();
  };
  const runE2E = (spec) => {
    const headedFlag = !process.env.CI && cfg.e2e?.headedLocal !== false ? " --headed" : "";
    const base = cfg.e2e?.command ?? `${npxCmd} playwright test`;
    const extra = spec ? ` ${spec}` : "";
    return exec("e2e", `${base}${headedFlag}${extra}`);
  };
  const hasE2E = Boolean(cfg.e2e?.command || scripts["test:e2e"] || fs.existsSync(path.join(ROOT, "playwright.config.ts")));

  let ok = true;
  if (cmd === "arch") ok = runArch();
  else if (cmd === "unit") ok = runUnit();
  else if (cmd === "e2e") ok = runE2E(arg);
  else if (cmd === "check") ok = runArch() && runTypes() && runUnit();
  else if (cmd === "all") ok = runArch() && runBuild() && runUnit() && (hasE2E ? runE2E(arg) : true);
  else {
    console.error(`Comando desconhecido: "${cmd}". Use: check | arch | unit | e2e [spec] | features | all`);
    process.exit(2);
  }

  saveReport(cmd, steps);
  console.log("\nRelatório salvo em scratch/verify-report.json");
  process.exit(ok ? 0 : 1);
}

main();
