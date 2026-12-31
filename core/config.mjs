// core/config.mjs
// Carregamento e merge de `guardrails.config.json` (com retrocompatibilidade para `arch.config.json`)
// e resolução de stacks/presets em `stacks/<stack>/`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PKG_ROOT = path.resolve(__dirname, "..");

export function listStacks() {
  const stacksDir = path.join(PKG_ROOT, "stacks");
  if (!fs.existsSync(stacksDir)) return [];
  return fs
    .readdirSync(stacksDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
    .map((d) => d.name)
    .sort();
}

export function detectStack(targetDir) {
  if (fs.existsSync(path.join(targetDir, "pyproject.toml")) || fs.existsSync(path.join(targetDir, "requirements.txt"))) {
    return { stack: "python", preset: "python-layered" };
  }
  const pkgPath = path.join(targetDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    if (deps["@nestjs/core"]) return { stack: "typescript", preset: "nestjs-modular" };
    if (deps.next) return { stack: "typescript", preset: "nextjs-app" };
    if (deps.react) return { stack: "typescript", preset: "react-layered" };
    return { stack: "typescript", preset: "node-api" };
  }
  return { stack: "typescript", preset: "react-layered" };
}

export function findConfigPath(rootDir, explicitPath = null) {
  if (explicitPath) return path.resolve(rootDir, explicitPath);
  const candidates = [
    path.join(rootDir, "guardrails.config.json"),
    path.join(rootDir, "arch.config.json"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

function mergeMap(base = {}, override = {}) {
  const merged = { ...base };
  for (const [k, v] of Object.entries(override ?? {})) {
    if (v === null) delete merged[k];
    else merged[k] = v;
  }
  return merged;
}

export function loadGuardrailsConfig(rootDir, explicitPath = null) {
  const cfgPath = findConfigPath(rootDir, explicitPath);
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Arquivo de configuração não encontrado: ${path.relative(rootDir, cfgPath)}. Rode guardrails-init primeiro.`);
  }
  const userCfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const stack = userCfg.stack ?? "typescript";
  const presetName = userCfg.preset;

  let baseCfg = {};
  if (presetName) {
    const presetCandidates = [
      path.join(PKG_ROOT, "stacks", stack, "presets", `${presetName}.json`),
      path.join(PKG_ROOT, "presets", `${presetName}.json`),
    ];
    const presetFile = presetCandidates.find((p) => fs.existsSync(p));
    if (!presetFile) {
      throw new Error(`Preset "${presetName}" não encontrado na stack "${stack}".`);
    }
    baseCfg = JSON.parse(fs.readFileSync(presetFile, "utf8"));
  }

  return {
    stack,
    srcDir: "src",
    exclude: [],
    baselinePath: "tooling/arch-baseline.json",
    featureMapPath: "verification/feature-map.yaml",
    e2e: { headedLocal: true },
    stages: {},
    layers: {},
    layerPatterns: {},
    noCyclesIn: [],
    allowExternalTypeImports: false,
    requireSuppressionReason: false,
    requireActiveRules: false,
    forbiddenExternalByLayer: {},
    bannedImports: [],
    bannedCallsByLayer: {},
    banSuppressionComments: true,
    banDuplicateJsxIds: false,
    noDuplicateBlocks: false,
    maxFileLines: null,
    maxFunctionLines: null,
    banExplicitAny: false,
    banSkippedTests: false,
    testDirs: [],
    requireTestsIn: [],
    ratchetRules: [],
    ...baseCfg,
    ...userCfg,
    e2e: { headedLocal: true, ...(baseCfg.e2e ?? {}), ...(userCfg.e2e ?? {}) },
    stages: mergeMap(baseCfg.stages, userCfg.stages),
    layers: mergeMap(baseCfg.layers, userCfg.layers),
    layerPatterns: mergeMap(baseCfg.layerPatterns, userCfg.layerPatterns),
    forbiddenExternalByLayer: mergeMap(baseCfg.forbiddenExternalByLayer, userCfg.forbiddenExternalByLayer),
    bannedCallsByLayer: mergeMap(baseCfg.bannedCallsByLayer, userCfg.bannedCallsByLayer),
  };
}
