# Video · Multi-Contract & Composable DeFi (max. 3:00)

## What the video must prove

| Bounty rule | Moment |
| --- | --- |
| 3+ contracts with real calls between them | 0:20 and 1:45 |
| Deploy order and linking in `caatinga.config.ts` | 0:50 |
| Multi-contract deploy and `ctg wire` | 1:10 |
| Cross-contract authorization tests | 1:30 |
| Composability risks, including the single admin | 2:20 |
| Consistent `ctg status` on testnet | 1:10 |
| Friction log | 2:40 |

## Script

### 0:00–0:20 · The problem
Common opening (`README.md` in this folder).

### 0:20–0:50 · Four contracts, one responsibility each
**Screen:** "Contracts and calls" diagram from `docs/architecture.md`, highlighting the `register`,
`release`, `state` and `get_plan` arrows.
> São quatro contratos.\
> *EN: There are four contracts.*
>
> O Registro guarda as regras, o Gatilho guarda o estado, o Cofre guarda o dinheiro e o Verificador checa provas.\
> *EN: The Registry stores the rules, the Trigger stores the state, the Vault holds the money and the Verifier checks proofs.*
>
> Eles se chamam de verdade: criar um plano registra no Gatilho; executar faz o Gatilho liberar o Cofre; mudar o plano pergunta ao Gatilho se ainda está ativo.\
> *EN: They really call each other: creating a plan registers it in the Trigger; executing makes the Trigger release the Vault; changing the plan asks the Trigger whether it is still active.*
>
> E os tipos que cruzam a fronteira ficam num crate compartilhado, para uma mudança quebrar a compilação, não a execução.\
> *EN: And the types that cross the boundary live in a shared crate, so a change breaks compilation, not execution.*

### 0:50–1:10 · The configuration
**Screen:** `caatinga.config.ts`, highlighting `dependsOn`, the `deployArgs` with
`${contracts.registry.contractId}` and `postDeploy`.
> O grafo tem dois ciclos: o Registro precisa do Gatilho e o Gatilho do Registro; o Cofre e o Gatilho também.\
> *EN: The graph has two cycles: the Registry needs the Trigger and the Trigger needs the Registry; so do the Vault and the Trigger.*
>
> As arestas sem ciclo vão pelos construtores, com os IDs resolvidos pelo Caatinga; as duas que fecham ciclo vão pelo `ctg wire`.\
> *EN: Acyclic edges go through the constructors, with IDs resolved by Caatinga; the two that close a cycle go through `ctg wire`.*
>
> Nenhum ID é copiado à mão.\
> *EN: No ID is copied by hand.*

### 1:10–1:30 · Deploy, wire, status
**Screen:** terminal (can be the recording of `ctg deploy --upgrade`; otherwise, only status and smoke):
```bash
npx ctg deploy --network testnet --source heranca-titular    # 4 contracts + wire + 3 reads
npx ctg status --network testnet --strict                    # 4 ✓, bindings fresh
npx ctg smoke --network testnet --source heranca-titular     # 3 reads ✔
```
> Um comando implanta os quatro na ordem certa, liga os ciclos e confere as ligações com três leituras.\
> *EN: One command deploys all four in the right order, wires the cycles and checks the links with three reads.*
>
> O status estrito fecha sem pendências.\
> *EN: The strict status passes with nothing pending.*

### 1:30–1:45 · Cross-contract authorization
**Screen:** `cargo test --manifest-path contracts/trigger/Cargo.toml` (23 ok), then the code of
`only_the_trigger_can_release_the_vault` with `matches!(res, Err(Err(_)))` highlighted.
> Só o Registro registra planos no Gatilho; só o Gatilho libera o Cofre; o guardião precisa assinar;\
> *EN: Only the Registry registers plans in the Trigger; only the Trigger releases the Vault; the guardian must sign;*
>
> e o execute não precisa de assinatura nenhuma, porque o Gatilho autoriza o Cofre por ser o chamador direto.\
> *EN: and execute needs no signature at all, because the Trigger authorizes the Vault by being the direct caller.*
>
> Os testes negativos exigem falha de autorização do host, para não passarem por acaso.\
> *EN: The negative tests require a host authorization failure, so they cannot pass by accident.*

### 1:45–2:20 · The full cycle on testnet
**Screen:** `PLAN_ID=<n> scripts/e2e-zk.sh` sped up until `execute`; then the `execute` tx on
stellar.expert showing the internal `vault.release` call.
> Na testnet: plano criado, depósito, carência antes do prazo recusada com erro 305,\
> *EN: On testnet: plan created, deposit, grace period before the deadline refused with error 305,*
>
> o keeper abre a carência, dois guardiões confirmam, e o execute chama o Cofre por dentro.\
> *EN: the keeper opens the grace period, two guardians confirm, and execute calls the Vault internally.*
>
> Os herdeiros recebem.\
> *EN: The heirs get paid.*

### 2:20–2:40 · Composability risks
**Screen:** `docs/composability-risks.md`: section 1 (upgrade), then `docs/keys.md` (admin row), then section 5 (error ranges).
> Documentamos os riscos de composição: um upgrade que muda o formato dos dados, e um upgrade malicioso.\
> *EN: We documented the composability risks: an upgrade that changes the data format, and a malicious upgrade.*
>
> O risco que ainda é nosso: um único admin pode atualizar os quatro contratos.\
> *EN: The risk that is still ours: a single admin can upgrade all four contracts.*
>
> Provamos na testnet que uma conta 2-de-3 consegue ser admin, sem mudar o contrato; os contratos reais ainda têm admin único.\
> *EN: We proved on testnet that a 2-of-3 account can be the admin, with no contract change; the real contracts still have a single admin.*
>
> E um achado real: o erro 11 da SAC chegava como se fosse o nosso erro 11. Agora cada contrato tem a própria faixa.\
> *EN: And a real finding: the SAC's error 11 arrived as if it were our error 11. Now each contract has its own range.*

**Screen (add, 3 s):** `docs/evidence/multisig-admin-20261209-012024.txt`, the four results (master, outsider and one signer rejected; two signers accepted).

### 2:40–3:00 · Friction log and close
**Screen:** `docs/friction-log.md`, items 8, 12 and 14.
> No friction log, o achado mais forte: o `ctg wire` tratava IDs de contrato como apelidos de identidade, quebrando justamente a ligação entre contratos.\
> *EN: In the friction log, the strongest finding: `ctg wire` treated contract IDs as identity aliases, breaking precisely the linking between contracts.*
>
> Mostramos a causa no código e o contorno.\
> *EN: We show the cause in the code and the workaround.*
>
> Quatro contratos, um protocolo de herança, tudo pelo Caatinga.\
> *EN: Four contracts, one inheritance protocol, all through Caatinga.*

**Cut if over time:** shrink the 1:45–2:20 block to just the `execute` tx.
