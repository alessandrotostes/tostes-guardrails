# Playbook: Maintain Feature Map

Mantenha `verification/feature-map.yaml` sempre sincronizado com o produto real:

1. Compare as rotas definidas no roteador da aplicação com as chaves em `verification/feature-map.yaml`.
2. Para cada nova rota/tela/fluxo: adicione `name`, `route`, `entry_point`, `files`, `e2e_spec` e pelo menos 2 `invariants`.
3. Remova rotas deletadas para evitar que agentes alucinem funcionalidades antigas.
4. Valide rodando `npx guardrails-verify features`.
