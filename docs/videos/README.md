# Vídeos (máx. 3:00 cada)

Um vídeo por bounty. Narração em português (~400 palavras, ritmo de ~150 por minuto), com
**legendas em inglês**, porque o texto dos bounties no GrantFox é em inglês.

| Vídeo | Roteiro | Demo usada |
| --- | --- | --- |
| Zero-Knowledge & Privacy | [`zk.md`](zk.md) | `scripts/e2e-zk.sh`, `keeper/tools/onchain-claim.mjs`, `scripts/test-circuit.sh` |
| Multi-Contract & Composable DeFi | [`multi-contract.md`](multi-contract.md) | `ctg deploy`/`wire`/`status`/`smoke`, testes do Gatilho, `scripts/e2e-zk.sh` |
| Payments & Real-World Assets | [`payments.md`](payments.md) | `scripts/e2e-zk.sh`, `scripts/demo-keeper.sh`, `docs/costs.md` |
| Backend, Automation & Agents | [`backend.md`](backend.md) | `scripts/flaky-rpc.mjs` + keeper + `scripts/demo-keeper.sh` |

## Abertura comum (0:00–0:20)

Os quatro vídeos abrem com o mesmo problema, para quem assistir mais de um reconhecer o projeto:

> Quando alguém que guarda a própria cripto morre, a chave vai junto. Nem o juiz recupera. Este é
> um protocolo de herança na Stellar: se o titular para de dar sinais de vida, abre-se uma carência
> em que ele ainda pode cancelar; depois, a maioria dos guardiões confirma, e o cofre paga o
> espólio ou os herdeiros.

**Tela:** frase grande "Sem a chave, nem o juiz recupera." → diagrama de quatro caixas
(Registro, Gatilho, Cofre, Verificador) de `docs/architecture.md`.

## Antes de gravar (vale para todos)

- [ ] Terminal com fonte ≥ 18 pt, tema escuro, 1920×1080; esconder o prompt longo (`PS1='$ '`).
- [ ] `npm test` passando e `npx ctg status --network testnet --strict` com saída 0.
- [ ] Rodar cada demo uma vez sem gravar. A segunda rodada, gravada, usa um `PLAN_ID` novo.
- [ ] Nunca mostrar `.demo/`, `circuits/**/input.json`, `stellar keys show` nem variáveis com `SECRET`.
- [ ] Separar as abas do stellar.expert citadas em cada roteiro.
- [ ] Gravar os blocos de terminal à parte e acelerar na edição; a narração manda no tempo.
- [ ] Cronometrar a narração em voz alta. Se passar de 2:50, cortar o bloco marcado como "corte".
