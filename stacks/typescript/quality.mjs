// stacks/typescript/quality.mjs
// Regras determinísticas de qualidade de código em AST TypeScript/JSX:
// - no-duplicate-jsx-id: `id="..."` literal repetido na mesma árvore JSX renderizada
// - no-duplicate-blocks: blocos idênticos de >= N linhas copiados dentro do mesmo arquivo
// - max-file-lines / max-function-lines: limites de tamanho de arquivo e função
// - no-explicit-any: uso de `any` explícito (integrável ao ratchet)
// - no-skipped-tests: `.skip` / `.only` / `xit` / `fit` esquecidos em arquivos de teste

const TRIVIAL_LINES = new Set(["{", "}", ");", ")}", "];", "},", "</>", "});", "});", "return (", ");"]);

/**
 * Coleta IDs literais por subárvore JSX.
 * Em ternários (`cond ? A : B`), os ramos são mutuamente exclusivos:
 * um mesmo `id` em A e em B não colide, mas duplicatas dentro de A (ou fora + dentro de A) colidem.
 */
function collectJsxIds(ts, sourceFile, node, lineOf) {
  if (ts.isConditionalExpression(node)) {
    const t = collectJsxIds(ts, sourceFile, node.whenTrue, lineOf);
    const f = collectJsxIds(ts, sourceFile, node.whenFalse, lineOf);
    const merged = new Map();
    const keys = new Set([...t.keys(), ...f.keys()]);
    for (const k of keys) {
      const a = t.get(k) ?? [];
      const b = f.get(k) ?? [];
      // Preserva o ramo com mais ocorrências para detecção de duplicata interna ou com irmãos externos.
      merged.set(k, a.length >= b.length ? [...a] : [...b]);
    }
    return merged;
  }

  // Não mistura IDs de funções/componentes aninhados distintos no mesmo escopo de árvore.
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
    return new Map();
  }

  const ids = new Map();
  if (
    ts.isJsxAttribute(node) &&
    node.name.getText(sourceFile) === "id" &&
    node.initializer &&
    ts.isStringLiteral(node.initializer)
  ) {
    const value = node.initializer.text.trim();
    if (value) ids.set(value, [lineOf(node.getStart(sourceFile))]);
    return ids;
  }

  ts.forEachChild(node, (child) => {
    const sub = collectJsxIds(ts, sourceFile, child, lineOf);
    for (const [k, lines] of sub) {
      const prev = ids.get(k);
      if (prev) prev.push(...lines);
      else ids.set(k, [...lines]);
    }
  });
  return ids;
}

/** Detecta `id="..."` literal duplicado na mesma árvore JSX renderizada. */
export function checkDuplicateJsxIds(ts, sourceFile, rel, lineOf) {
  if (!/\.(tsx|jsx)$/.test(rel)) return [];
  const violations = [];
  const reported = new Set();

  function inspectJsxRoot(root) {
    const ids = collectJsxIds(ts, sourceFile, root, lineOf);
    for (const [id, lines] of ids) {
      if (lines.length <= 1) continue;
      const sorted = [...lines].sort((a, b) => a - b);
      for (const dupLine of sorted.slice(1)) {
        const key = `${id}:${dupLine}`;
        if (reported.has(key)) continue;
        reported.add(key);
        violations.push({
          rule: "no-duplicate-jsx-id",
          file: rel,
          line: dupLine,
          message: `Atributo JSX id="${id}" duplicado na mesma árvore renderizada (já declarado na linha ${sorted[0]}).`,
          fix: "Remova o bloco JSX duplicado ou use IDs únicos (ou `useId()`).",
        });
      }
    }
  }

  function visit(node) {
    // Avalia cada raiz JSX (retorno de componente, expressão JSX em variável ou callback de render).
    const isJsxRoot =
      (ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isJsxSelfClosingElement(node)) &&
      !ts.isJsxElement(node.parent) &&
      !ts.isJsxFragment(node.parent) &&
      !ts.isJsxExpression(node.parent) &&
      !ts.isConditionalExpression(node.parent) &&
      !ts.isBinaryExpression(node.parent);

    if (isJsxRoot) {
      inspectJsxRoot(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

/** Detecta blocos copiados (>= minLines linhas normalizadas) dentro do mesmo arquivo. */
export function checkDuplicateBlocks(content, rel, opt) {
  if (!opt) return [];
  const minLines = typeof opt === "object" && Number.isInteger(opt.minLines) && opt.minLines >= 4 ? opt.minLines : 12;
  const raw = content.split(/\r?\n/);
  const norm = raw
    .map((line, i) => ({ line: i + 1, text: line.trim() }))
    .filter(
      ({ text }) =>
        text.length > 0 &&
        !text.startsWith("//") &&
        !text.startsWith("/*") &&
        !text.startsWith("*") &&
        !text.startsWith("import ") &&
        !TRIVIAL_LINES.has(text)
    );

  if (norm.length < minLines * 2) return [];

  const seen = new Map();
  const hits = [];
  for (let i = 0; i <= norm.length - minLines; i++) {
    const sig = norm
      .slice(i, i + minLines)
      .map((x) => x.text)
      .join("\n");
    if (seen.has(sig)) {
      const first = seen.get(sig);
      // Evita sobreposição com o próprio bloco original.
      if (i - first.index >= minLines) {
        hits.push({ firstLine: first.line, dupLine: norm[i].line, dupIdx: i });
      }
    } else {
      seen.set(sig, { index: i, line: norm[i].line });
    }
  }

  // Agrupa janelas contíguas ou sobrepostas em uma única violação por bloco duplicado.
  const grouped = [];
  for (const hit of hits) {
    const last = grouped[grouped.length - 1];
    if (last && hit.dupIdx <= last.lastIdx + minLines) {
      last.lastIdx = Math.max(last.lastIdx, hit.dupIdx);
      last.span = last.lastIdx - last.startIdx + minLines;
    } else {
      grouped.push({ firstLine: hit.firstLine, dupLine: hit.dupLine, startIdx: hit.dupIdx, lastIdx: hit.dupIdx, span: minLines });
    }
  }

  return grouped.map((g) => ({
    rule: "no-duplicate-blocks",
    file: rel,
    line: g.dupLine,
    message: `Bloco duplicado (~${g.span} linhas), igual ao da linha ${g.firstLine}.`,
    fix: "Remova a duplicação acidental ou extraia o trecho comum para uma função/componente reutilizável.",
  }));
}

/** Verifica tetos de tamanho de arquivo (`maxFileLines`) e função (`maxFunctionLines`). */
export function checkFileAndFunctionSize(ts, sourceFile, content, rel, { maxFileLines, maxFunctionLines }, lineOf) {
  const violations = [];

  if (Number.isInteger(maxFileLines) && maxFileLines > 0) {
    const totalLines = content.split(/\r?\n/).length;
    if (totalLines > maxFileLines) {
      violations.push({
        rule: "max-file-lines",
        file: rel,
        line: 1,
        message: `Arquivo com ${totalLines} linhas excede o limite de ${maxFileLines}.`,
        fix: "Divida responsabilidades coesas em módulos menores.",
      });
    }
  }

  if (Number.isInteger(maxFunctionLines) && maxFunctionLines > 0) {
    function visit(node) {
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        ts.isMethodDeclaration(node)
      ) {
        const start = lineOf(node.getStart(sourceFile));
        const end = lineOf(node.getEnd());
        const span = end - start + 1;
        if (span > maxFunctionLines) {
          let name = node.name?.getText(sourceFile);
          if (!name && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
            name = node.parent.name.text;
          }
          violations.push({
            rule: "max-function-lines",
            file: rel,
            line: start,
            message: `Função "${name || "<anônima>"}" com ${span} linhas excede o limite de ${maxFunctionLines}.`,
            fix: "Extraia sub-funções ou sub-componentes com responsabilidade única.",
          });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }

  return violations;
}

/** Detecta uso explícito de `any` em código de produção (ignora `.d.ts`). */
export function checkExplicitAny(ts, sourceFile, rel, lineOf) {
  if (rel.endsWith(".d.ts")) return [];
  const violations = [];
  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      violations.push({
        rule: "no-explicit-any",
        file: rel,
        line: lineOf(node.getStart(sourceFile)),
        message: 'Uso explícito de "any" encontrado.',
        fix: "Substitua `any` por um tipo explícito, genérico ou `unknown` com narrowing.",
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return violations;
}

const SKIPPED_IDENTIFIERS = new Set(["xit", "xtest", "xdescribe", "fit", "fdescribe"]);
const TEST_ROOTS = new Set(["it", "test", "describe", "suite", "context"]);

function isSkippedOrFocusedCall(ts, sourceFile, expr) {
  if (ts.isIdentifier(expr) && SKIPPED_IDENTIFIERS.has(expr.text)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    const prop = expr.name.text;
    if (prop !== "skip" && prop !== "only") return null;
    // Aceita `it.skip(...)`, `test.only(...)`, `describe.skip(...)`, `test.describe.skip(...)`, `test.describe.only(...)`.
    let base = expr.expression;
    while (ts.isPropertyAccessExpression(base)) {
      if (base.name.text === "describe" || base.name.text === "concurrent" || base.name.text === "serial") {
        base = base.expression;
      } else {
        return null;
      }
    }
    if (ts.isIdentifier(base) && TEST_ROOTS.has(base.text)) {
      return expr.getText(sourceFile);
    }
  }
  return null;
}

/** Detecta testes pulados (`.skip`, `xit`, `xtest`, `xdescribe`) ou focados (`.only`, `fit`, `fdescribe`). */
export function checkSkippedTests(ts, sourceFile, rel, lineOf) {
  const violations = [];
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const hit = isSkippedOrFocusedCall(ts, sourceFile, node.expression);
      if (hit) {
        violations.push({
          rule: "no-skipped-tests",
          file: rel,
          line: lineOf(node.getStart(sourceFile)),
          message: `Teste pulado ou focado "${hit}(...)" encontrado.`,
          fix: "Remova `.skip`/`.only` antes de integrar: testes pulados ou focados escondem regressões.",
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return violations;
}
