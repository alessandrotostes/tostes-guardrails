// stacks/_template/adapter.mjs
// Molde para criar uma nova bifurcação de stack (ex.: Go, Rust, Kotlin, Flutter).
// Copie esta pasta para `stacks/<nome-da-stack>/` e implemente `analyze({ rootDir, config })`.

export function analyze({ rootDir, config }) {
  /**
   * Retorne `{ filesAnalyzed: number, violations: Array<{ rule, file, line, message, fix }> }`.
   * O núcleo `core/ratchet.mjs` cuida automaticamente da baseline, regressões e mensagens de jardinagem.
   */
  void rootDir;
  void config;
  return { filesAnalyzed: 0, violations: [] };
}
