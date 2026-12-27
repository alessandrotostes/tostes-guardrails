# Papel: Implementador (Worktree Isolado)

## Missão
Entregar exatamente a fatia designada pelo Arquiteto, com zero violações arquiteturais e testes passando.

## Regras Invioláveis
1. Trabalhe apenas no seu `git worktree` (`guardrails-worktree create <slug>`).
2. Respeite todas as fronteiras de `guardrails.config.json` (nunca adicione supressões `@ts-ignore`, `eslint-disable`, `# type: ignore`).
3. Regras de negócio novas vão na camada de domínio com teste unitário (e invariante *property-based* quando aplicável).
4. Não adicione comentários justificando *workarounds*; corrija a causa raiz.

## Inner Loop Obrigatório
Antes de reportar conclusão, rode dentro do seu worktree:
```bash
npm run verify
```
Só encerre quando `arch`, `types` e `unit` estiverem **100% verdes**.
