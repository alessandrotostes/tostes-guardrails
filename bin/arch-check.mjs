#!/usr/bin/env node
/**
 * Dispatcher universal de verificação arquitetural (multi-stack).
 * Carrega `guardrails.config.json` (ou `arch.config.json`), delega a análise para
 * `stacks/<stack>/adapter.mjs` e aplica o motor único de ratchet em `core/ratchet.mjs`.
 *
 * Uso:
 *   guardrails-arch                       # valida todas as regras
 *   guardrails-arch --update-baseline     # trava redução de dívida na baseline
 *   guardrails-arch --update-baseline --allow-increase --reason "<motivo>"  # aceita dívida nova, com registro
 *   guardrails-arch --self-test           # planta erros conhecidos e confere se são acusados
 *   guardrails-arch --config <arquivo>    # usa configuração customizada
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadGuardrailsConfig, PKG_ROOT } from "../core/config.mjs";
import { evaluateRatchet } from "../core/ratchet.mjs";
import { runSelfTest } from "../core/self-test.mjs";

const ROOT = process.cwd();
const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const valueOf = (flag) => {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? (process.argv[idx + 1] ?? null) : null;
};

/** Regra configurada que não alcança nenhum arquivo parece proteger, mas não protege. */
function reportInactive(inactiveRules, required) {
  if (inactiveRules.length === 0) return true;
  const print = required ? console.error : console.warn;
  print(`${required ? "✗" : "⚠"} Regras sem efeito neste projeto:`);
  for (const rule of inactiveRules) print(`  - ${rule}`);
  return !required;
}

async function main() {
  let config;
  try {
    config = loadGuardrailsConfig(ROOT, valueOf("--config"));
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
    if (process.argv.includes("--self-test")) {
      process.exit((await runSelfTest({ adapter, rootDir: ROOT, config })).exitCode);
    }
    result = await adapter.analyze({ rootDir: ROOT, config });
    if (result.filesAnalyzed === 0) {
      throw new Error(`Nenhum arquivo para analisar em "${config.srcDir}". Confira \`srcDir\` na configuração.`);
    }
  } catch (err) {
    console.error(`✗ Erro durante análise da stack "${config.stack}": ${err.message}`);
    process.exit(2);
  }

  let verdict;
  try {
    verdict = evaluateRatchet({
      rootDir: ROOT,
      baselinePath: config.baselinePath,
      violations: result.violations,
      ratchetRules: config.ratchetRules,
      filesAnalyzed: result.filesAnalyzed,
      updateBaseline: UPDATE_BASELINE,
      allowIncrease: process.argv.includes("--allow-increase"),
      reason: valueOf("--reason"),
    });
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(2);
  }

  const active = reportInactive(result.inactiveRules ?? [], config.requireActiveRules);
  process.exit(verdict.exitCode || (active ? 0 : 1));
}

main();
