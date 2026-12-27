# Playbook: Blast Radius (Análise de Impacto)

Execute antes de alterar qualquer módulo compartilhado, contrato de API ou regra de domínio:

1. **Identifique todos os chamadores** do símbolo/arquivo alvo no repositório.
2. **Mapeie camadas afetadas** conforme `guardrails.config.json` (domínio, dados, estado, UI, testes).
3. **Consulte `verification/feature-map.yaml`** para listar quais fluxos de usuário e specs E2E tocam essa área.
4. **Defina a estratégia segura:** se houver migração de API, migre todos os chamadores e delete a API legada no mesmo ciclo (nunca deixe código morto como "mau exemplo").
