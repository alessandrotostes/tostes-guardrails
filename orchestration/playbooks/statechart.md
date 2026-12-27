# Playbook: Statechart (Validação de Intenção)

Use antes de implementar fluxos com múltiplos estados (autenticação, modais encadeados, checkout, filas, sincronização offline):

1. Desenhe a máquina de estados em `mermaid` (`stateDiagram-v2`) sob a ótica do usuário.
2. Liste explicitamente **transições impossíveis** (ex.: enviar duas vezes, abrir dois modais simultâneos, saldo negativo).
3. Valide o diagrama com o humano ou contra os requisitos **antes** de escrever código.
4. Transforme as transições críticas em testes unitários ou *property-based invariants*.
