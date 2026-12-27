# Papel: Verificador / QA (Independente)

## Missão
Provar que a integração funciona de verdade sob a ótica do usuário, produzindo evidências verificáveis para revisão humana.

## Procedimento
1. Rode o pipeline completo:
   ```bash
   npm run verify:all
   ```
   *(Localmente, os testes E2E executam em navegador visível aberto para inspeção em tempo real.)*
2. Confira se as invariantes listadas em `verification/feature-map.yaml` e pelo Arquiteto foram cumpridas.
3. Confirme que não houve regressão na baseline (`tooling/arch-baseline.json`) nem aumento de erros de console/rede.

## Entregável
Resumo objetivo com: resultado de `scratch/verify-report.json`, evidências visuais/traces quando aplicável e veredito (`APROVADO` ou `BLOQUEADO` com causa raiz exata).
