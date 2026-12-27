#!/usr/bin/env node
/**
 * Gerenciador leve de git worktrees para isolar múltiplos agentes em paralelo.
 *
 * Uso:
 *   guardrails-worktree create <slug> [--base <branch>]  # cria .worktrees/<slug> na branch agent/<slug>
 *   guardrails-worktree list                             # lista worktrees ativos
 *   guardrails-worktree verify <slug>                    # roda guardrails-verify check dentro do worktree
 *   guardrails-worktree clean <slug> [--delete-branch]   # remove worktree (e opcionalmente a branch)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERIFY_BIN = path.join(__dirname, "verify-cli.mjs");
const ROOT = process.cwd();
const WORKTREES_DIR = path.join(ROOT, ".worktrees");

function sanitizeSlug(raw) {
  if (!raw || !/^[a-z0-9][a-z0-9-_]{0,48}$/i.test(raw)) {
    console.error('✗ Slug inválido. Use apenas letras, números, "-" ou "_" (ex.: auth-refactor).');
    process.exit(2);
  }
  return raw.toLowerCase();
}

function runGit(args, cwd = ROOT) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    console.error(`✗ git ${args.join(" ")} falhou:\n${res.stderr || res.stdout}`);
    process.exit(res.status ?? 1);
  }
  return (res.stdout || "").trim();
}

function main() {
  const [, , cmd, rawSlug, ...rest] = process.argv;

  if (cmd === "list") {
    const out = runGit(["worktree", "list"]);
    console.log(out);
    process.exit(0);
  }

  if (cmd === "create") {
    const slug = sanitizeSlug(rawSlug);
    const baseIdx = rest.indexOf("--base");
    const baseBranch = baseIdx >= 0 && rest[baseIdx + 1] ? rest[baseIdx + 1] : "HEAD";
    const wtPath = path.join(WORKTREES_DIR, slug);
    const branch = `agent/${slug}`;

    if (fs.existsSync(wtPath)) {
      console.error(`✗ Worktree já existe em ${wtPath}`);
      process.exit(1);
    }

    fs.mkdirSync(WORKTREES_DIR, { recursive: true });
    runGit(["worktree", "add", "-b", branch, wtPath, baseBranch]);
    console.log(`✓ Worktree criado: ${wtPath} (branch: ${branch})`);
    process.exit(0);
  }

  if (cmd === "verify") {
    const slug = sanitizeSlug(rawSlug);
    const wtPath = path.join(WORKTREES_DIR, slug);
    if (!fs.existsSync(wtPath)) {
      console.error(`✗ Worktree não encontrado: ${wtPath}`);
      process.exit(1);
    }
    const res = spawnSync("node", [VERIFY_BIN, "check"], { cwd: wtPath, stdio: "inherit" });
    process.exit(res.status ?? 1);
  }

  if (cmd === "clean") {
    const slug = sanitizeSlug(rawSlug);
    const wtPath = path.join(WORKTREES_DIR, slug);
    const deleteBranch = rest.includes("--delete-branch");
    const branch = `agent/${slug}`;

    runGit(["worktree", "remove", "--force", wtPath]);
    console.log(`✓ Worktree removido: ${wtPath}`);
    if (deleteBranch) {
      runGit(["branch", "-D", branch]);
      console.log(`✓ Branch removida: ${branch}`);
    }
    process.exit(0);
  }

  console.error("Uso: guardrails-worktree <create|list|verify|clean> [slug] [--base <branch>] [--delete-branch]");
  process.exit(2);
}

main();
