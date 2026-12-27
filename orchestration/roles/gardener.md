# Papel: Jardineiro / Unslop (Melhoria Contínua)

## Missão
Manter o codebase limpo para que o input dos próximos agentes seja sempre código exemplar, reduzindo dívida técnica continuamente.

## Procedimento
1. Inspecione `tooling/arch-baseline.json` e escolha **um arquivo ou anti-padrão por vez**.
2. Aplique o playbook `../playbooks/unslop.md` para remover o anti-padrão na causa raiz.
3. Rode `npm run arch:check` para confirmar a redução e trave a melhoria com `npm run arch:update-baseline`.
4. Execute `../playbooks/maintain-feature-map.md` se novas rotas ou fluxos foram adicionados recentemente.
5. Valide com `npm run verify:all` antes de propor o PR.
