#!/usr/bin/env node
/**
 * Dispatcher universal de verificação arquitetural (multi-stack).
 * Carrega `guardrails.config.json` (ou `arch.config.json`), delega a análise para
 * `stacks/<stack>/adapter.mjs` e aplica o motor único de ratchet em `core/ratchet.mjs`.
 *
 * Uso:
 *   guardrails-arch                       # valida todas as regras
 *   guardrails-arch --update-baseline     # trava redução de dívida na baseline
 *   guardrails-arch --config <arquivo>    # usa configuração customizada
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadGuardrailsConfig, PKG_ROOT } from "../core/config.mjs";
import { evaluateRatchet } from "../core/ratchet.mjs";

const ROOT = process.cwd();
const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const configIdx = process.argv.indexOf("--config");
const explicitConfig = configIdx >= 0 && process.argv[configIdx + 1] ? process.argv[configIdx + 1] : null;

async function main() {
  let config;
  try {
    config = loadGuardrailsConfig(ROOT, explicitConfig);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(2);
  }

  const adapterPath = path.join(PKG_ROOT, "stacks", config.stack, "adapter.mjs");
  let adapter;
  try {
    adapter = await import(pathToFileURL(adapterPath).href);
  } catch (err) {
    console.error(`✗ Não foi possível carregar o adapter da stack "${config.stack}" (${adapterPath}).`);
    console.error(`  Detalhe: ${err.message}`);
    process.exit(2);
  }

  let result;
  try {
    result = await adapter.analyze({ rootDir: ROOT, config });
  } catch (err) {
    console.error(`✗ Erro durante análise da stack "${config.stack}": ${err.message}`);
    process.exit(2);
  }

  const verdict = evaluateRatchet({
    rootDir: ROOT,
    baselinePath: config.baselinePath,
    violations: result.violations,
    ratchetRules: config.ratchetRules,
    filesAnalyzed: result.filesAnalyzed,
    updateBaseline: UPDATE_BASELINE,
  });

  process.exit(verdict.exitCode);
}

main();
