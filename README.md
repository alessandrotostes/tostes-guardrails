# tostes-guardrails

Kit CLI universal e multi-stack para aplicar **Arquitetura Executável**, **Verificação Determinística**, **Jardinagem (ratchet de dívida técnica)** e **E2E em navegador aberto** em qualquer projeto desenvolvido com agentes de IA.

---

## Créditos e Inspiração

Este repositório foi diretamente inspirado na palestra:

- **Título:** *All Code Is Slop (Except Mine)*
- **Palestrante:** [Lauren Tan (`poteto`)](https://github.com/poteto) — Time do Grok Bot (SpaceXSI)
- **Canal:** [AI Engineer](https://www.youtube.com/watch?v=O_zcc6Xl12g)
- **Referência do ecossistema citado na palestra:** [cursor/plugins — `pstack`](https://github.com/cursor/plugins/tree/main/pstack)

Os fundamentos estruturais deste kit refletem diretamente os conceitos apresentados na aula:
1. **Pirâmide Invertida da Confiança:** investir primeiro em código/arquitetura e análise estática/testes (camadas determinísticas), depois em verificação (runtime, *feature maps*, *property-based*) e deixar a prosa (`AGENTS.md`) como a menor camada.
2. **Codebase como um Jardim (*Gardening* & *Ratchet*):** impedir novas ocorrências de anti-padrões por código e reduzir dívida legada progressivamente.
3. **Mensagens de erro educativas no lugar de comentários/prosa:** substituir comentários de justificativa e *escape hatches* (`@ts-ignore`, `eslint-disable`, `# type: ignore`) por checagens executáveis que apontam a causa raiz.
4. **Verificação como novo *Code Review*:** CLI reutilizável, mapa de funcionalidades compartilhado e validação E2E em navegador visível aberto localmente.

---

## Arquitetura Universal (`core/` + `stacks/`)

```text
tostes-guardrails/
├── core/                  # Agnóstico de linguagem: princípios, config loader e motor de ratchet único
├── stacks/                # Bifurcações por ecossistema (sem precisar de branches separadas)
│   ├── typescript/        # AST TS + oxlint opcional + presets: react-layered, nextjs-app, node-api, nestjs-modular
│   ├── python/            # Adapter Python + preset: python-layered
│   └── _template/         # Molde pronto para criar novas stacks (Go, Rust, Kotlin, Flutter...)
├── orchestration/         # 4 papéis (architect, implementer, verifier, gardener) + 4 playbooks operacionais
├── bin/                   # CLIs: guardrails-init, guardrails-arch, guardrails-verify, guardrails-worktree
├── templates/             # AGENTS.md, feature-map.yaml, playwright.config.ts (headed), CI, property tests
└── tests/                 # Testes automatizados multi-stack (`npm test`)
```

---

## Como usar em qualquer projeto (em qualquer máquina)

### 1. Instalar direto do GitHub (ou fixar em uma tag, ex. `#v1.2.0`)
```bash
npm i -D github:alessandrotostes/tostes-guardrails#v1.2.0
```

### 2. Inicializar em 1 comando (com auto-detecção de stack)
```bash
npx guardrails-init . --name "Meu App"
```
Ou especificando stack e preset manualmente:
```bash
npx guardrails-init . --stack typescript --preset react-layered --name "Meu App"
npx guardrails-init . --stack python --preset python-layered --name "Minha API"
```

### 3. Comandos no dia a dia
```bash
npm run verify                       # arch + types + unit (inner loop rápido)
npm run verify:all                   # arch + build + unit + E2E em navegador aberto localmente
npm run arch:check                   # validação arquitetural + ratchet (+ oxlint se habilitado)
npm run arch:update-baseline         # trava reduções após jardinagem (não aceita aumento)
npx guardrails-arch --self-test      # planta erros conhecidos e confere se são acusados
npx guardrails-verify features       # lista verification/feature-map.yaml
npx guardrails-worktree create feat  # abre git worktree isolado para agente paralelo
npx guardrails-worktree verify feat  # valida worktree antes de integrar
npx guardrails-worktree clean feat --delete-branch
```

### 4. Verificação que não aprova no vazio (v1.2)

- **Imports:** segue os aliases do `tsconfig` (`@/...`), `export ... from`, `import()` e `require()`. Com outro arquivo de
  configuração, use `"tsconfig": "tsconfig.x.json"`.
- **Zero arquivos é erro** (saída 2), assim como baseline ou relatório do oxlint ilegível.
- **Regras sem efeito** (camada sem arquivos, pasta sem camada) aparecem como aviso; `"requireActiveRules": true` faz reprovar.
- **A baseline não sobe sozinha:** exige `--allow-increase --reason "<motivo>"`, e o motivo fica gravado nela.
- **Autoteste:** `guardrails-arch --self-test` planta em memória um erro por regra e reprova se algum passar. Nada é gravado.
  Por enquanto, só na stack TypeScript.

| Opção | Para quê | Exemplo |
|---|---|---|
| `layerPatterns` | camada fora da raiz de `srcDir` (regex a partir dela) | `{ "domain": ["^modules/[^/]+/domain/"] }` |
| `noCyclesIn` | recusa ciclo entre as subpastas | `["src/modules"]` |
| `allowExternalTypeImports` | libera `import type` de pacote proibido na camada | `true` |
| `requireSuppressionReason` | supressão sem motivo escrito na linha reprova | `true` |
| `requireActiveRules` | regra que não alcança nenhum arquivo reprova | `true` |
| `banDuplicateJsxIds` | recusa `id="..."` literal duplicado na mesma árvore JSX | `true` |
| `noDuplicateBlocks` | recusa blocos idênticos de `>= N` linhas no mesmo arquivo | `{ "minLines": 12 }` |
| `maxFileLines` | teto de linhas por arquivo (integrável ao ratchet) | `600` |
| `maxFunctionLines` | teto de linhas por função/componente (integrável ao ratchet) | `150` |
| `banExplicitAny` | recusa `any` explícito fora de `.d.ts` (integrável ao ratchet) | `true` |
| `banSkippedTests` | recusa `.skip`, `.only`, `xit`, `fit` em testes (`srcDir` + `testDirs`) | `true` |
| `testDirs` | pastas extras de testes (ex.: E2E) verificadas por `banSkippedTests` | `["tests"]` |

**Ao atualizar da 1.1:** os presets passam a recusar ciclos (`src/modules` ou `src/features`), e o `nestjs-modular` passa a
enxergar o domínio dentro dos módulos. Podem aparecer violações que já existiam. Para tratá-las aos poucos, ponha a regra em
`ratchetRules` e grave a baseline com um motivo.

### 5. Integração opcional com `oxlint` (`oxc-project/oxc`)
Adicione `"oxlint": { "enabled": true, "typeAware": false }` ao `guardrails.config.json` para rodar `oxlint --format json` em milissegundos e alimentar as violações no mesmo `tooling/arch-baseline.json` (*ratchet*).

### 6. Orquestração Multi-Agentes
Veja [orchestration/README.md](orchestration/README.md) para os briefs dos 4 papéis (`architect`, `implementer`, `verifier`, `gardener`) e os playbooks (`blast-radius`, `statechart`, `unslop`, `maintain-feature-map`).

---

## Releases

Cada merge na `main` cria uma tag e uma release, depois que os testes passam (`scripts/release.mjs`, no CI):
- se a versão do `package.json` é maior que a última tag, é ela que sai;
- senão, o número sobe a partir da última tag, pelos commits: `feat` → minor, `feat!` ou `BREAKING CHANGE:` → major, o
  restante → patch. O CI não escreve na `main`: o `package.json` com o número novo fica só na tag.

---

## Como criar uma nova bifurcação de stack

Veja [stacks/_template/README.md](stacks/_template/README.md):
1. Copie `stacks/_template/` para `stacks/<nova-stack>/`.
2. Implemente `analyze({ rootDir, config })` retornando `{ filesAnalyzed, violations }`.
3. Crie presets em `stacks/<nova-stack>/presets/`.
4. Todo o restante (`core/ratchet.mjs`, `guardrails-init`, `guardrails-verify`, `feature-map`, `AGENTS.md`) funciona automaticamente.
