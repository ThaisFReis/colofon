# Custos de transação

Medido na testnet em 01/12/2026, com Caatinga 3.14.0 e Stellar CLI 28.1.0. Valores em stroops
(1 XLM = 10.000.000 stroops). A taxa de inclusão é 100 stroops no testnet; na mainnet a mediana
de inclusão para Soroban estava em 200 stroops (`getFeeStats`, mesma data). O preço do XLM em
moeda local não entra aqui: multiplique pela cotação do dia.

Fontes dos números:

- **Estimativa antes de gastar:** `ctg estimate deploy <contrato>` e `ctg estimate verify`.
- **Taxa realmente cobrada:** `scripts/costs-from-horizon.py`, que lê no Horizon a `fee_charged` de
  cada chamada da demo (`scripts/e2e-zk.sh`, plano 4) e agrupa por função.

## Deploy (`ctg estimate deploy`)

```bash
for c in verifier registry vault trigger; do
  npx ctg estimate deploy $c --network testnet --source heranca-titular
done
```

| Contrato | WASM | Taxa de recurso | Total estimado | XLM |
| --- | ---: | ---: | ---: | ---: |
| verifier | 8,3 KB | 52.639 | 52.739 | 0,0053 |
| registry | 9,9 KB | 62.161 | 62.261 | 0,0062 |
| vault | 14,6 KB | 93.938 | 94.038 | 0,0094 |
| trigger | 9,8 KB | 85.354 | 85.454 | 0,0085 |
| **Total** | | | **294.492** | **0,029** |

## Verificação da prova (`ctg estimate verify`)

```bash
npx ctg estimate verify heir_membership --network testnet
```

| Recurso | Uso | Limite por transação | % |
| --- | ---: | ---: | ---: |
| CPU | 58,3 M instruções | 400 M | 14,6% |
| Memória | 294 KB | 40.960 KB | 0,7% |

O custo depende só do número de sinais públicos (5), não do tamanho do circuito nem da
profundidade da árvore.

## Operações do ciclo de vida (taxa cobrada)

| Quem paga | Operação | Taxa cobrada | XLM |
| --- | --- | ---: | ---: |
| Titular | `registry.create_plan` (inclui `trigger.register`) | 4.431.130 | 0,443 |
| Titular | `vault.deposit` (cria o saldo do plano e o do Cofre na SAC) | 1.243.106 | 0,124 |
| Keeper (qualquer pessoa) | `trigger.start_grace` | 4.073 | 0,0004 |
| Guardião | `trigger.confirm_death` | 238.352 | 0,024 |
| Keeper (qualquer pessoa) | `trigger.execute` (inclui `vault.release`) | 6.371 | 0,0006 |
| Herdeiro ou relayer | `vault.claim_zk` (prova Groth16 + transferência) | 796.510 | 0,080 |

Por plano, no modo ZK com 2 herdeiros e 2 guardiões confirmando: **≈ 0,78 XLM no total**, sendo
0,57 do titular, 0,05 dos guardiões, 0,16 dos herdeiros e menos de 0,001 do keeper.

O `claim_estate` (modo espólio) não foi enviado à testnet nesta rodada; nos testes ele faz uma
leitura do plano e uma transferência, sem verificação de prova, então deve custar menos que o
`claim_zk`.

A maior parte de `create_plan`, `deposit` e `claim_zk` é **aluguel** (rent) das entradas novas
(plano, saldo, nullifier), pago adiantado por 180 dias, e não processamento.

## Aluguel do código e da instância dos contratos

Toda entrada na Soroban tem prazo de vida (TTL); o máximo da rede é ~180 dias. Renovar o código e
a instância de um contrato custa proporcionalmente ao tamanho do WASM:

| Contrato | `bump` cobrado (renovação até 180 dias) | XLM |
| --- | ---: | ---: |
| registry | 370.569.043 | 37,06 |
| trigger | 331.843.121 | 33,18 |
| vault | 513.706.064 | 51,37 |

Na testnet isso deu ≈ 3,4–3,5 XLM por KB de WASM por 180 dias; a taxa varia com o tamanho do
estado da rede (`rent_fee1_kb_soroban_state_size_*`), e a mainnet usa outros parâmetros (TTL
mínimo de 120 dias contra 7 no testnet). Medir de novo antes da mainnet.

**Decisão de desenho.** Na primeira versão, qualquer chamada renovava o código e a instância
quando o TTL estava abaixo de 30 dias. Na demo do plano 1, o titular pagou 33,9 XLM num
`create_plan` e o admin 37 e 51 XLM no `ctg wire`. Um herdeiro reclamando a parte poderia pagar
50 XLM sem saber por quê. A versão atual renova o código e a instância **só no `bump`**, que o
keeper chama; as chamadas dos usuários renovam apenas as entradas do próprio plano. O teste
`bump_renews_vault_and_registry_ttls` garante que um `deposit` não renova a instância.

Custo de manutenção do protocolo, nos preços medidos: ≈ 122 XLM por renovação de 180 dias para os
três contratos (≈ 250 XLM por ano), independente do número de planos. O verificador não tem
`bump`; qualquer pessoa pode renová-lo com `stellar contract extend` (operação nativa da rede).

> **Nota para o keeper:** uma chamada que só estende TTL não grava dados, e o
> `stellar contract invoke` por padrão só simula nesse caso. Use `--send=yes`.

## Reproduzir

```bash
PLAN_ID=<próximo id> scripts/e2e-zk.sh
python3 -I scripts/costs-from-horizon.py \
  $(stellar keys address heranca-titular) $(stellar keys address heranca-keeper) \
  $(stellar keys address heranca-guardiao1) $(stellar keys address heranca-guardiao3) \
  $(stellar keys address <conta do herdeiro 2 criada pela demo>)
```
