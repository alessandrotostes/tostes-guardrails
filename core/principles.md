# Princípios Universais — tostes-guardrails

Este núcleo define os fundamentos independentes de linguagem ou framework para desenvolver com agentes de IA em alta velocidade e alta qualidade (baseado na Pirâmide Invertida da Confiança).

## 1. Pirâmide Invertida da Confiança (onde investir esforço)
1. **Código e Arquitetura (Base determinística):** fronteiras claras por diretório, APIs seguras por padrão, remoção de recursos que exigem nuance em código de produto.
2. **Análise Estática e Testes (Determinístico):** verificadores de camada, linters educativos, tipos, testes unitários e *property-based testing* de invariantes.
3. **Verificação em Runtime e Provas:** `feature-map.yaml`, CLI reutilizável e validação E2E em **navegador aberto localmente** (`headless: false` fora do CI).
4. **Prosa (Topo — menor camada):** `AGENTS.md` enxuto apenas com decisões que exigem julgamento.

## 2. Regra de Jardinagem (*Ratchet*)
- Toda correção recorrente de agente vira uma regra determinística.
- Projetos legados usam `tooling/arch-baseline.json` para travar a dívida atual: **nenhuma violação nova entra**; cada limpeza reduz a régua permanentemente (`--update-baseline`).

## 3. Sem Rotas de Fuga
- Comentários de supressão (`@ts-ignore`, `eslint-disable`, `# type: ignore`, `# noqa`, `//nolint`) são banidos por padrão. Corrija a causa raiz.

## 4. Fundamentos Antes de Automação
- Nunca automatize um *inner loop* instável. Só escale agentes em background depois que `verify` e `verify:all` estiverem verdes e determinísticos.
