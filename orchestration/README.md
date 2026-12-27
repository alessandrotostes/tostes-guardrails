# Orquestração Multi-Agentes — tostes-guardrails

Esta camada define os **4 papéis** e **4 playbooks** para coordenar múltiplos agentes em paralelo sem sacrificar a qualidade arquitetural.

## Regra de Ouro
1. **Isolamento físico:** cada implementador trabalha em um `git worktree` próprio (`guardrails-worktree create <slug>`).
2. **Separação de responsabilidades:** quem escreve não é o único que valida; o Verificador executa a CLI determinística e coleta evidências.
3. **Portão único:** nenhum worktree é integrado sem `guardrails-verify check` (e `all` antes de merge).

## Fluxo Padrão
1. **[Arquiteto](roles/architect.md)** *(somente leitura)* — executa `blast-radius` + `statechart` e fatia em tarefas independentes.
2. **[Implementadores](roles/implementer.md)** *(em paralelo, 1 worktree por tarefa)* — implementam no *inner loop* (`guardrails-verify check`).
3. **[Verificador](roles/verifier.md)** *(independente)* — executa `guardrails-verify all` (com navegador aberto localmente) e valida invariantes.
4. **[Jardineiro](roles/gardener.md)** *(contínuo)* — executa `unslop`, reduz `arch-baseline.json` e mantém `feature-map.yaml`.
