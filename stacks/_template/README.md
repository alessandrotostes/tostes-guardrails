# Como criar uma nova bifurcação de stack

1. Copie `stacks/_template/` para `stacks/<sua-stack>/` (ex.: `stacks/go/`, `stacks/kotlin/`).
2. Implemente `analyze({ rootDir, config })` em `adapter.mjs` devolvendo `{ filesAnalyzed, violations }`, onde cada violação segue o contrato:
   ```js
   { rule: "nome-da-regra", file: "caminho/relativo", line: 10, message: "O que falhou", fix: "Como corrigir a causa raiz" }
   ```
3. Crie um ou mais presets em `stacks/<sua-stack>/presets/<preset>.json`.
4. (Opcional) Adicione auto-detecção da stack em `core/config.mjs` (`detectStack`).
5. (Opcional) Aceite `overlay` em `analyze` e exporte `plant({ rootDir, config })` para ter o `--self-test` (veja `core/self-test.mjs`).
6. Todo o restante (`core/ratchet.mjs`, `bin/arch-check.mjs`, `bin/verify-cli.mjs`, `bin/init.mjs`) passa a funcionar automaticamente!
