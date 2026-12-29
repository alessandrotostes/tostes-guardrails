// core/ratchet.mjs
// Motor universal de avaliação e baseline (ratchet) para qualquer stack/adapter.
// Contrato de violação: { rule: string, file: string, line: number, message: string, fix: string }
import fs from "node:fs";
import path from "node:path";

export function toPosix(p) {
  return p.split(path.sep).join("/");
}

function countByRuleAndFile(violations, ratchetSet) {
  const counts = {};
  for (const v of violations) {
    if (!ratchetSet.has(v.rule)) continue;
    counts[v.rule] ??= {};
    counts[v.rule][v.file] = (counts[v.rule][v.file] ?? 0) + 1;
  }
  const sorted = {};
  for (const rule of Object.keys(counts).sort()) {
    sorted[rule] = {};
    for (const file of Object.keys(counts[rule]).sort()) {
      sorted[rule][file] = counts[rule][file];
    }
  }
  return sorted;
}

/** Histórico de aumentos autorizados, guardado na própria baseline. */
const INCREASES = "_increases";

function readBaseline(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Baseline ilegível (${path.basename(file)}): ${err.message}`);
  }
}

const totalOf = (byFile = {}) => Object.values(byFile).reduce((sum, count) => sum + count, 0);

/** Por regra, e não por arquivo: mover um arquivo não é aumentar a dívida. */
function increasesBetween(before, after) {
  return Object.keys(after)
    .map((rule) => ({ rule, from: totalOf(before[rule]), to: totalOf(after[rule]) }))
    .filter(({ from, to }) => to > from)
    .map(({ rule, from, to }) => `${rule}: ${from} -> ${to}`);
}

function writeBaseline({ rootDir, file, current, allowIncrease, reason }) {
  const { [INCREASES]: history = [], ...before } = readBaseline(file) ?? { ...current };
  const changes = increasesBetween(before, current);
  if (changes.length > 0 && !(allowIncrease && reason?.trim())) {
    console.error("✗ A baseline não sobe sozinha:\n");
    for (const change of changes) console.error(`  ${change}`);
    console.error('\n  Corrija a causa. Se o aumento for mesmo necessário: --allow-increase --reason "<motivo>".');
    return { ok: false, exitCode: 1 };
  }
  if (changes.length > 0) {
    history.push({ date: new Date().toISOString().slice(0, 10), reason: reason.trim(), changes });
  }
  const next = history.length > 0 ? { ...current, [INCREASES]: history } : current;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(`Baseline atualizada em ${toPosix(path.relative(rootDir, file))}.`);
  return { ok: true, exitCode: 0 };
}

/**
 * Avalia violações retornadas por qualquer adapter de stack contra a baseline.
 * Retorna `{ ok, exitCode, totalDebt, improvements, regressions, hardErrors }`.
 */
export function evaluateRatchet({
  rootDir,
  baselinePath,
  violations,
  ratchetRules = [],
  filesAnalyzed = 0,
  updateBaseline = false,
  allowIncrease = false,
  reason = null,
}) {
  const baselineAbs = path.resolve(rootDir, baselinePath);
  const ratchetSet = new Set(ratchetRules);
  const currentRatchet = countByRuleAndFile(violations, ratchetSet);

  if (updateBaseline) {
    return writeBaseline({ rootDir, file: baselineAbs, current: currentRatchet, allowIncrease, reason });
  }

  const { [INCREASES]: _history, ...baseline } = readBaseline(baselineAbs) ?? {};

  const hardErrors = violations.filter((v) => !ratchetSet.has(v.rule));
  const regressions = [];
  const improvements = [];

  const allRatchetRules = new Set([...Object.keys(baseline), ...Object.keys(currentRatchet)]);
  for (const rule of allRatchetRules) {
    const baseFiles = baseline[rule] ?? {};
    const currFiles = currentRatchet[rule] ?? {};
    const allFiles = new Set([...Object.keys(baseFiles), ...Object.keys(currFiles)]);

    for (const file of allFiles) {
      const allowed = baseFiles[file] ?? 0;
      const actual = currFiles[file] ?? 0;
      if (actual > allowed) {
        const examples = violations.filter((v) => v.rule === rule && v.file === file);
        regressions.push({ rule, file, allowed, actual, examples });
      } else if (actual < allowed) {
        improvements.push({ rule, file, allowed, actual });
      }
    }
  }

  const totalDebt = Object.values(currentRatchet).reduce(
    (sum, byFile) => sum + Object.values(byFile).reduce((a, b) => a + b, 0),
    0
  );

  if (hardErrors.length === 0 && regressions.length === 0) {
    console.log(`✓ Arquitetura válida (${filesAnalyzed} arquivos analisados, 0 novas violações, dívida rastreada: ${totalDebt}).`);
    if (improvements.length > 0) {
      console.log("\n🌱 Progresso na jardinagem! Você reduziu dívida técnica nos arquivos abaixo:");
      for (const imp of improvements) {
        console.log(`  - [${imp.rule}] ${imp.file}: ${imp.allowed} -> ${imp.actual}`);
      }
      console.log("  Rode `npm run arch:update-baseline` (ou `guardrails-arch --update-baseline`) para travar essa melhoria.");
    }
    return { ok: true, exitCode: 0, totalDebt, improvements, regressions, hardErrors };
  }

  console.error("✗ Falha na verificação arquitetural:\n");

  for (const err of hardErrors) {
    console.error(`  [${err.rule}] ${err.file}:${err.line}`);
    console.error(`    Erro: ${err.message}`);
    console.error(`    Como corrigir: ${err.fix}\n`);
  }

  for (const reg of regressions) {
    console.error(`  [${reg.rule}] ${reg.file} (permitido na baseline: ${reg.allowed}, encontrado: ${reg.actual})`);
    for (const ex of reg.examples) {
      console.error(`    Linha ${ex.line}: ${ex.message}`);
    }
    console.error(`    Como corrigir: ${reg.examples[0]?.fix ?? "Remova o anti-padrão."}\n`);
  }

  return { ok: false, exitCode: 1, totalDebt, improvements, regressions, hardErrors };
}
