# Arquitetura

Quatro contratos Soroban, um crate de tipos compartilhados e ferramentas off-chain. Cada contrato
tem uma responsabilidade: o **Registro** guarda as regras, o **Gatilho** guarda o estado, o **Cofre**
guarda o dinheiro e o **Verificador** checa provas.

## Contratos e chamadas

```mermaid
flowchart LR
    T([Titular]) -- create_plan / update_plan --> R[Registro]
    T -- deposit / withdraw --> V[Cofre]
    T -- check_in / revoke --> G[Gatilho]
    Gu([Guardiões]) -- confirm_death --> G
    K([Keeper / qualquer pessoa]) -- start_grace / execute / bump --> G
    H([Herdeiro ou relayer]) -- claim_zk --> V
    E([Qualquer pessoa]) -- claim_estate --> V

    R -- "register (só o Registro)" --> G
    R -. "state (update_plan só se Active)" .-> G
    G -. get_plan .-> R
    G -- "release (só o Gatilho)" --> V
    V -. get_plan .-> R
    V -. verify_proof_embedded .-> Z[Verificador Groth16]
    V -- transfer --> S[(SAC do ativo)]
```

Linhas cheias mudam estado; pontilhadas são leituras. Nenhuma chamada volta para um contrato que
já está na pilha (a Soroban proíbe reentrada).

| Contrato | Responsabilidade | Estado | Chama |
| --- | --- | --- | --- |
| `registry` | Regras do plano | `Plan { owner, config }`; `config` = ativo, raiz dos herdeiros ou conta do espólio, guardiões, maioria, prazos | `trigger.register`, `trigger.state` |
| `trigger` | Ciclo de vida | `PlanStatus { state, last_check_in, grace_started, confirmations }` | `registry.get_plan`, `vault.release` |
| `vault` | Dinheiro | Por plano: `balance`, `frozen`, `paid`, `released`; nullifiers usados | `registry.get_plan`, `verifier.verify_proof_embedded`, SAC `transfer` |
| `verifier` | Prova | Chave de verificação embutida (`ctg zk build --embed-vk`) | — |

`contracts/types` (`heranca-types`) define `PlanConfig`, `Plan`, `PlanState`, `PlanStatus`, `Proof`
e os clientes `RegistryClient`, `TriggerClient`, `VaultClient`, `VerifierClient`. Os contratos não
importam uns aos outros: dois `#[contract]` no mesmo WASM colidiriam nas funções exportadas.

## Ciclo de vida do plano

```mermaid
stateDiagram-v2
    [*] --> Active: registry.create_plan → trigger.register
    Active --> Active: check_in (titular)
    Active --> Grace: start_grace (qualquer um, após inactivity_secs)
    Grace --> Active: check_in (titular) — apaga as confirmações
    Grace --> Grace: confirm_death (guardião)
    Grace --> Executed: execute (qualquer um, após grace_secs e com threshold confirmações) → vault.release
    Active --> Revoked: revoke (titular)
    Grace --> Revoked: revoke (titular)
    Executed --> [*]: claim_zk por herdeiro / claim_estate
    Revoked --> [*]: vault.withdraw (titular)
```

## Sequência de uma herança (modo ZK)

```mermaid
sequenceDiagram
    actor T as Titular
    participant R as Registro
    participant G as Gatilho
    participant V as Cofre
    participant Z as Verificador
    actor K as Keeper
    actor Gu as Guardiões
    actor H as Herdeiro

    T->>R: create_plan(owner, config com raiz da árvore)
    R->>G: register(plan_id)
    T->>V: deposit(plan_id, valor)
    Note over T: titular para de fazer check-in
    K->>G: start_grace(plan_id)
    Gu->>G: confirm_death (2 de 3)
    Note over G: carência vence
    K->>G: execute(plan_id)
    G->>R: get_plan
    G->>V: release(plan_id)
    H->>V: claim_zk(plan_id, destino, bps, nullifier, prova)
    V->>R: get_plan (raiz)
    V->>Z: verify_proof_embedded(prova, sinais montados pelo Cofre)
    V->>H: transfer(total × bps / 10.000)
```

## Autorização

| Função | Quem autoriza | Como |
| --- | --- | --- |
| `registry.create_plan`, `update_plan` | titular | `owner.require_auth()` |
| `registry.set_trigger`, `vault.set_trigger`, `*.upgrade` | admin | `admin.require_auth()` |
| `trigger.register` | Registro | `registry.require_auth()`: satisfeito porque o Registro é o chamador direto |
| `trigger.check_in`, `revoke` | titular | `owner.require_auth()` (lido do Registro) |
| `trigger.confirm_death` | guardião | `guardian.require_auth()` + está na lista + sem voto duplicado |
| `trigger.start_grace`, `execute`, `bump` | ninguém | as regras do plano decidem; o keeper é substituível |
| `vault.deposit` | depositante | `from.require_auth()` |
| `vault.withdraw` | titular | `owner.require_auth()`, só antes da liberação |
| `vault.release` | Gatilho | `trigger.require_auth()`: satisfeito só quando o Gatilho é o chamador direto |
| `vault.claim_zk` | a prova | destino dentro da folha; nullifier canônico e não usado |
| `vault.claim_estate` | ninguém | destino fixo no plano |

Os testes de autorização entre contratos estão em `contracts/trigger/src/test.rs`
(`only_the_registry_can_register_a_plan`, `only_the_trigger_can_release_the_vault`,
`confirm_death_requires_the_guardian_signature`, `execute_release_works_without_any_signature`).

## Deploy e ligação pelo Caatinga

```mermaid
flowchart TB
    subgraph "ctg deploy (ordem do dependsOn)"
        R1[registry<br/>admin] --> V1
        Z1[verifier<br/>admin] --> V1[vault<br/>admin, registry, verifier]
        R1 --> G1
        V1 --> G1[trigger<br/>admin, registry, vault]
    end
    subgraph "ctg wire (postDeploy)"
        W1[registry.set_trigger]
        W2[vault.set_trigger]
    end
    subgraph "postDeployRead"
        C1[registry.trigger ∋ trigger]
        C2[vault.links ∋ trigger]
        C3[trigger.vault ∋ vault]
    end
    G1 --> W1 & W2 --> C1 & C2 & C3
```

- Arestas sem ciclo vão pelo construtor: `deployArgs` com `${contracts.<nome>.contractId}`,
  resolvido de `caatinga.artifacts.json` depois que a dependência é implantada.
- As duas arestas que fecham ciclo (Registro → Gatilho e Cofre → Gatilho) vão pelo `ctg wire`.
  `set_trigger` é idempotente com o mesmo endereço e recusa trocar depois de gravado.
- Nenhum ID é copiado à mão: tudo sai de `caatinga.artifacts.json`, que guarda também o histórico
  dos IDs anteriores.
- `ctg status --network testnet --strict` confere implantação e bindings.

## Off-chain

| Peça | Papel |
| --- | --- |
| `circuits/heir_membership` | Circuito Circom (BLS12-381), compilado por `ctg zk build` |
| `tools/heir-tree` | Monta a árvore de herdeiros com `soroban-poseidon` (mesmo hash das funções de host) |
| `scripts/e2e-zk.sh` | Demo ponta a ponta na testnet |
| `bindings/` | Clientes TypeScript gerados por `ctg generate` |
| `keeper/` | Indexa eventos, chama `start_grace`, `execute` e `bump` nos prazos, expõe API de status; lê os IDs dos artefatos |

Riscos de composição: [`composability-risks.md`](composability-risks.md). Custos:
[`costs.md`](costs.md).
