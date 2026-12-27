# Playbook: Unslop (Limpeza Pré-PR e Jardinagem)

Checklist rápido antes de finalizar qualquer PR ou rodada de jardinagem:

1. **Subtraia antes de adicionar:** remova código morto, flags não usadas, abstrações desnecessárias e comentários óbvios ou de justificativa.
2. **Verifique efeitos e timers:** nenhum `useEffect`/`setTimeout` usado como patch de sincronização em camadas de produto.
3. **Cheque a causa raiz:** toda correção de bug tem um teste de regressão ou uma regra determinística nova?
4. **Rode o portão:** `npm run arch:check` e `npm run verify` devem passar sem avisos de regressão.
