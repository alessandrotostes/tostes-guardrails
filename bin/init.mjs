#!/usr/bin/env node
/**
 * Instalador universal em 1 comando com auto-detecção de stack.
 *
 * Uso:
 *   guardrails-init [diretorio-alvo] [--stack typescript|python] [--preset <nome>] [--name "Meu App"]
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { detectStack, listStacks, PKG_ROOT } from "../core/config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  let targetDir = process.cwd();
  let stack = null;
  let preset = null;
  let appName = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--stack" && argv[i + 1]) stack = argv[++i];
    else if (a === "--preset" && argv[i + 1]) preset = argv[++i];
    else if (a === "--name" && argv[i + 1]) appName = argv[++i];
    else if (!a.startsWith("-")) targetDir = path.resolve(process.cwd(), a);
  }

  const detected = detectStack(targetDir);
  const finalStack = stack || detected.stack;
  const finalPreset = preset || (stack && stack !== detected.stack ? defaultPresetFor(stack) : detected.preset);

  return {
    targetDir,
    stack: finalStack,
    preset: finalPreset,
    appName: appName || path.basename(targetDir),
  };
}

function defaultPresetFor(stack) {
  const dir = path.join(PKG_ROOT, "stacks", stack, "presets");
  if (!fs.existsSync(dir)) return "default";
  const first = fs.readdirSync(dir).find((f) => f.endsWith(".json"));
  return first ? first.replace(/\.json$/, "") : "default";
}

function copyIfMissing(src, dest, replacements = {}) {
  if (fs.existsSync(dest)) {
    console.log(`  • mantido (já existe): ${dest}`);
    return false;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let content = fs.readFileSync(src, "utf8");
  for (const [k, v] of Object.entries(replacements)) {
    content = content.replaceAll(`{{${k}}}`, v);
  }
  fs.writeFileSync(dest, content, "utf8");
  console.log(`  ✓ criado: ${dest}`);
  return true;
}

function wirePackageJson(targetDir) {
  const pkgPath = path.join(targetDir, "package.json");
  if (!fs.existsSync(pkgPath)) return;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.scripts ??= {};

  const desired = {
    "arch:check": "guardrails-arch",
    "arch:update-baseline": "guardrails-arch --update-baseline",
    verify: "guardrails-verify check",
    "verify:all": "guardrails-verify all",
  };

  let changed = false;
  for (const [k, v] of Object.entries(desired)) {
    if (!pkg.scripts[k]) {
      pkg.scripts[k] = v;
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    console.log(`  ✓ scripts adicionados em ${pkgPath}`);
  }
}

function main() {
  const { targetDir, stack, preset, appName } = parseArgs(process.argv.slice(2));
  const available = listStacks();
  if (!available.includes(stack)) {
    console.error(`✗ Stack desconhecida: "${stack}". Disponíveis: ${available.join(", ")}.`);
    process.exit(2);
  }

  const presetFile = path.join(PKG_ROOT, "stacks", stack, "presets", `${preset}.json`);
  if (!fs.existsSync(presetFile)) {
    console.error(`✗ Preset "${preset}" não encontrado em stacks/${stack}/presets/.`);
    process.exit(2);
  }

  console.log(`\nAplicando tostes-guardrails em: ${targetDir} (stack: ${stack}, preset: ${preset})\n`);
  fs.mkdirSync(targetDir, { recursive: true });

  const cfgPath = path.join(targetDir, "guardrails.config.json");
  if (!fs.existsSync(cfgPath)) {
    const cfg = {
      stack,
      preset,
      baselinePath: "tooling/arch-baseline.json",
      e2e: { headedLocal: true },
    };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");
    console.log(`  ✓ criado: ${cfgPath}`);
  } else {
    console.log(`  • mantido (já existe): ${cfgPath}`);
  }

  const templatesDir = path.join(PKG_ROOT, "templates");
  copyIfMissing(path.join(templatesDir, "AGENTS.md"), path.join(targetDir, "AGENTS.md"), {
    APP_NAME: appName,
    STACK: stack,
    PRESET: preset,
  });
  copyIfMissing(
    path.join(templatesDir, "feature-map.yaml"),
    path.join(targetDir, "verification", "feature-map.yaml"),
    { APP_NAME: appName }
  );

  wirePackageJson(targetDir);

  if (fs.existsSync(path.join(targetDir, "src"))) {
    console.log("\nGerando baseline inicial (tooling/arch-baseline.json)...");
    const archBin = path.join(__dirname, "arch-check.mjs");
    const res = spawnSync("node", [archBin, "--update-baseline"], { cwd: targetDir, stdio: "inherit" });
    if (res.status !== 0) {
      console.log("  • Baseline não gerada automaticamente (verifique dependências da stack).");
    }
  }

  console.log("\nPronto! Próximos passos:");
  console.log("  1. Preencha `verification/feature-map.yaml` com rotas/fluxos e invariantes.");
  console.log("  2. Rode `guardrails-verify check` (ou `npm run verify`) no inner loop.");
}

main();
