# Video · Payments & Real-World Assets (max. 3:00)

## What the video must prove

| Bounty rule | Moment |
| --- | --- |
| Stellar asset integrated with a Soroban contract | 0:45 |
| End-to-end financial transaction on testnet | 0:45 and 1:30 |
| Failures and partial states handled | 1:10 |
| Costs with `ctg estimate` | 2:00 |
| Caatinga in deploy and operation | 0:45 |
| Compliance and risk assumptions | 2:25 |
| No real funds | 0:45 |

## Script

### 0:00–0:20 · The problem
Common opening (`README.md` in this folder), with one addition:
> Na América Latina, cada vez mais gente guarda poupança em dólar digital, em autocustódia.\
> *EN: In Latin America, more and more people keep their savings in digital dollars, in self-custody.*
>
> Isto é um problema de pagamento: liquidar um ativo sob condição, para vários beneficiários, sem deixar pagamento pela metade.\
> *EN: This is a payment problem: settling an asset under a condition, for several beneficiaries, without leaving a payment half done.*

### 0:20–0:45 · Inside probate, not against it
**Screen:** the two possible destinations: estate account (default) and heirs with a ZK proof.
> O protocolo não promete herança sem advogado.\
> *EN: The protocol does not promise inheritance without a lawyer.*
>
> O padrão é pagar a conta do espólio, do inventariante com os herdeiros:\
> *EN: The default is to pay the estate account, held by the estate administrator with the heirs:*
>
> o dinheiro fica estável em dólar enquanto o inventário corre, e a partilha segue a lei.\
> *EN: the money stays stable in dollars while probate runs, and the split follows the law.*
>
> Pagar direto a cada herdeiro existe como exceção.\
> *EN: Paying each heir directly exists as an exception.*

### 0:45–1:10 · The money moving
**Screen:** `PLAN_ID=<n> scripts/e2e-zk.sh` sped up: TUSDC issuance, trustlines, `create_plan`,
`deposit`. Tab with the TUSDC SAC contract on stellar.expert.
> Usamos um ativo de teste, o TUSDC, pelo Stellar Asset Contract: nenhum fundo real.\
> *EN: We use a test asset, TUSDC, through the Stellar Asset Contract: no real funds.*
>
> Tudo pelo Caatinga: deploy, ligação e cada chamada com os IDs dos artefatos.\
> *EN: Everything through Caatinga: deploy, linking and every call with the IDs from the artifacts.*
>
> O titular deposita mil TUSDC.\
> *EN: The owner deposits a thousand TUSDC.*
>
> Ele some, o keeper abre a carência, os guardiões confirmam, e o cofre é liberado.\
> *EN: They disappear, the keeper opens the grace period, the guardians confirm, and the vault is released.*

### 1:10–1:30 · Failures and partial states
**Screen:** the parts of the demo with `#13`, `#109` and the partial state; then the "Failed payments and
partial states" table in `docs/archive/other-tracks/payments-rwa.md`.
> O herdeiro dois não tem trustline: a transferência falha, a transação inteira volta, nada fica gravado.\
> *EN: Heir two has no trustline: the transfer fails, the whole transaction reverts, nothing is written.*
>
> Ele cria a trustline e recebe.\
> *EN: They create the trustline and get paid.*
>
> Enquanto isso, o estado parcial fica visível: o cofre sabe quanto já pagou.\
> *EN: Meanwhile, the partial state stays visible: the vault knows how much it has already paid.*
>
> Repetir um pagamento dá erro 109.\
> *EN: Repeating a payment returns error 109.*
>
> E o pagamento nunca passa do depositado.\
> *EN: And payouts never exceed the amount deposited.*

**Optional insert (10 s, only if the cut below is taken):** [`heir-app.md`](heir-app.md), shots 0:10-0:20: the heir with no wallet receives the
share and the page shows the asset and amount. Say that the receiving account must already exist and accept the asset.

### 1:30–2:00 · Designated estate
**Screen:** final part of `scripts/demo-keeper.sh` (plan with a designated estate) and the `claim_estate` tx
[`4c6c0e5f…`](https://stellar.expert/explorer/testnet/tx/4c6c0e5f3dbc9422cae0ee8bf0679ccd671f54d1e46af5546277e2839ce1e8c6).
> Depois do óbito, os guardiões indicam a conta do espólio, com o hash do documento que nomeia o responsável:\
> *EN: After the death, the guardians designate the estate account, with the hash of the document appointing whoever controls it:*
>
> passado o prazo de contestação, qualquer pessoa aciona o pagamento, e a conta recebe tudo de uma vez.\
> *EN: once the contest window passes, anyone can trigger the payment, and the account receives everything at once.*

### 2:00–2:25 · Costs
**Screen:** `npx ctg estimate deploy vault ...` and the table in `docs/costs.md`.
> Pelo `ctg estimate`, implantar os quatro contratos custa três centésimos de XLM.\
> *EN: According to `ctg estimate`, deploying all four contracts costs three hundredths of an XLM.*
>
> Medimos a taxa realmente cobrada em cada chamada: cerca de 0,87 XLM por plano inteiro.\
> *EN: We measured the fee actually charged on each call: about 0.87 XLM for a whole plan.*
>
> E achamos um problema: o aluguel do código do contrato, até 51 XLM, podia cair no colo de um herdeiro.\
> *EN: And we found a problem: the contract code rent, up to 51 XLM, could land on an heir.*
>
> Agora só o keeper paga esse aluguel.\
> *EN: Now only the keeper pays that rent.*

### 2:25–2:50 · Compliance
**Screen:** `docs/compliance.md`, product assumptions and the Central Bank table.
> As premissas jurídicas estão documentadas com fontes:\
> *EN: The legal assumptions are documented with sources:*
>
> o plano é ato unilateral e revogável, por causa do artigo 426 do Código Civil;\
> *EN: the plan is a unilateral, revocable act, because of article 426 of the Brazilian Civil Code;*
>
> o ITCMD é estimado, nunca calculado como final;\
> *EN: the ITCMD (state inheritance and gift tax) is estimated, never presented as final;*
>
> e, pelas regras do Banco Central, o app não guarda chaves, não cobra sobre o valor e não converte para reais.\
> *EN: and, under Central Bank rules, the app holds no keys, charges no fee on the amount and does not convert to reais.*
>
> Não afirmamos validade legal: a confirmação dos guardiões não vale como certidão de óbito.\
> *EN: We do not claim legal validity: the guardians' confirmation is not a death certificate.*

**Screen (add):** the section "What this project does not claim" in `docs/compliance.md`.

### 2:50–3:00 · Close
> Herança em stablecoin, pronta para o inventário, na Stellar.\
> *EN: Stablecoin inheritance, ready for probate, on Stellar.*

**Cut if over time:** the 1:30–2:00 block (estate mode appears in the Backend video); that frees room for the heir insert above.
