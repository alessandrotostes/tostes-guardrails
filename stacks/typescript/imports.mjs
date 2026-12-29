// stacks/typescript/imports.mjs
// Lê os imports de um arquivo e descobre para qual arquivo do projeto cada um aponta.
import fs from "node:fs";
import path from "node:path";

const isTypeOnlyList = (ts, bindings) =>
  Boolean(bindings) &&
  (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
  bindings.elements.length > 0 &&
  bindings.elements.every((element) => element.isTypeOnly);

/** `{ spec, typeOnly }` de `import`, `export ... from`, `import()` e `require()`; senão, null. */
export function importOf(ts, node) {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    const clause = node.importClause;
    const typeOnly = Boolean(clause?.isTypeOnly) || (!clause?.name && isTypeOnlyList(ts, clause?.namedBindings));
    return { spec: node.moduleSpecifier.text, typeOnly };
  }
  if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    return { spec: node.moduleSpecifier.text, typeOnly: node.isTypeOnly || isTypeOnlyList(ts, node.exportClause) };
  }
  if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
    const { expression } = node;
    const loads =
      expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(expression) && expression.text === "require");
    if (loads) return { spec: node.arguments[0].text, typeOnly: false };
  }
  return null;
}

/** Opções do tsconfig do projeto. O Vite declara os aliases em `tsconfig.app.json`. */
export function compilerOptionsOf(ts, rootDir, explicit) {
  const names = explicit ? [explicit] : ["tsconfig.json", "tsconfig.app.json"];
  let first = null;
  for (const name of names) {
    const file = path.join(rootDir, name);
    if (!fs.existsSync(file)) {
      if (explicit) throw new Error(`tsconfig não encontrado: ${name}.`);
      continue;
    }
    const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
    if (error) throw new Error(`${name} inválido: ${ts.flattenDiagnosticMessageText(error.messageText, " ")}`);
    const { options } = ts.parseJsonConfigFileContent(config, ts.sys, rootDir, undefined, file);
    first ??= options;
    if (options.paths) return options;
  }
  return first ?? {};
}

/** Arquivo apontado por um import que usa alias, mesmo que ele não exista (ex.: asset). */
function fromAlias(spec, { paths = {}, pathsBasePath, baseUrl }) {
  for (const [pattern, targets] of Object.entries(paths)) {
    const [prefix, suffix = ""] = pattern.split("*");
    const matches = pattern.includes("*") ? spec.startsWith(prefix) && spec.endsWith(suffix) : spec === pattern;
    if (!matches || targets.length === 0) continue;
    const rest = spec.slice(prefix.length, spec.length - suffix.length);
    return path.resolve(baseUrl ?? pathsBasePath, targets[0].replace("*", rest));
  }
  return null;
}

/** Devolve `(spec, arquivo) => caminho absoluto`, ou null quando é um pacote externo. */
export function createResolver(ts, rootDir, options) {
  const resolving = { ...options, preserveSymlinks: true };
  const cache = ts.createModuleResolutionCache(rootDir, (name) => name, resolving);
  return (spec, fromFile) => {
    const { resolvedModule } = ts.resolveModuleName(spec, fromFile, resolving, ts.sys, cache);
    if (resolvedModule) return resolvedModule.isExternalLibraryImport ? null : resolvedModule.resolvedFileName;
    return spec.startsWith(".") ? path.resolve(path.dirname(fromFile), spec) : fromAlias(spec, resolving);
  };
}
