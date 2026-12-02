# Vídeo · Payments & Real-World Assets (máx. 3:00)

## O que o vídeo precisa provar

| Regra do bounty | Momento |
| --- | --- |
| Ativo Stellar integrado a contrato Soroban | 0:45 |
| Transação financeira ponta a ponta na testnet | 0:45 e 1:30 |
| Falhas e estados parciais tratados | 1:10 |
| Custos com `ctg estimate` | 2:00 |
| Caatinga no deploy e na operação | 0:45 |
| Premissas de compliance e risco | 2:25 |
| Sem fundos reais | 0:45 |

## Roteiro

### 0:00–0:20 · O problema
Abertura comum (`README.md` desta pasta), com um acréscimo:
> Na América Latina, cada vez mais gente guarda poupança em dólar digital, em autocustódia.

### 0:20–0:45 · Dentro do inventário, não contra ele
**Tela:** os dois destinos possíveis: conta do espólio (padrão) e herdeiros com prova ZK.
> O protocolo não promete herança sem advogado. O padrão é pagar a conta do espólio, do
> inventariante com os herdeiros: o dinheiro fica estável em dólar enquanto o inventário corre, e a
> partilha segue a lei. Pagar direto a cada herdeiro existe como exceção.

### 0:45–1:10 · O dinheiro andando
**Tela:** `PLAN_ID=<n> scripts/e2e-zk.sh` acelerado: emissão do TUSDC, trustlines, `create_plan`,
`deposit`. Aba do contrato SAC do TUSDC no stellar.expert.
> Usamos um ativo de teste, o TUSDC, pelo Stellar Asset Contract: nenhum fundo real. Tudo pelo
> Caatinga: deploy, ligação e cada chamada com os IDs dos artefatos. O titular deposita mil TUSDC.
> Ele some, o keeper abre a carência, os guardiões confirmam, e o cofre é liberado.

### 1:10–1:30 · Falhas e estados parciais
**Tela:** os trechos da demo com `#13`, `#109` e o estado parcial; depois a tabela "Failed payments and
partial states" de `docs/bounties/payments-rwa.md`.
> O herdeiro dois não tem trustline: a transferência falha, a transação inteira volta, nada fica
> gravado. Ele cria a trustline e recebe. Enquanto isso, o estado parcial fica visível: o cofre sabe
> quanto já pagou. Repetir um pagamento dá erro 109. E o pagamento nunca passa do depositado.

### 1:30–2:00 · Modo espólio
**Tela:** trecho final de `scripts/demo-keeper.sh` (plano em modo espólio) e a tx `claim_estate`
[`4ff4d3c9…`](https://stellar.expert/explorer/testnet/tx/4ff4d3c974f57c62c1d6be887f7fe8e24d72c1d7da0aa5bc99e0d78f97765b09).
> No modo espólio, depois da execução, qualquer pessoa aciona o pagamento, e o destino é fixo: a
> conta do espólio recebe tudo de uma vez.

### 2:00–2:25 · Custos
**Tela:** `npx ctg estimate deploy vault ...` e a tabela de `docs/costs.md`.
> Pelo `ctg estimate`, implantar os quatro contratos custa três centésimos de XLM. Medimos a taxa
> realmente cobrada em cada chamada: cerca de 0,78 XLM por plano inteiro. E achamos um problema: o
> aluguel do código do contrato, até 51 XLM, podia cair no colo de um herdeiro. Agora só o keeper
> paga esse aluguel.

### 2:25–2:50 · Compliance
**Tela:** `docs/compliance.md`, premissas do produto e a tabela do Banco Central.
> As premissas jurídicas estão documentadas com fontes: o plano é ato unilateral e revogável, por
> causa do artigo 426 do Código Civil; o ITCMD é estimado, nunca calculado como final; e, pelas
> regras do Banco Central, o app não guarda chaves, não cobra sobre o valor e não converte para
> reais.

### 2:50–3:00 · Fechamento
> Herança em stablecoin, pronta para o inventário, na Stellar.

**Corte se passar do tempo:** o bloco 1:30–2:00 (o modo espólio aparece no vídeo do Backend).
