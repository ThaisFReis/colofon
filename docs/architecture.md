# Architecture

Four Soroban contracts, one shared types crate and off-chain tools. Each contract has one
responsibility: the **Registry** stores the rules, the **Trigger** stores the state, the **Vault**
holds the money and the **Verifier** checks proofs.

## Contracts and calls

```mermaid
flowchart LR
    T([Owner]) -- create_plan / update_plan --> R[Registry]
    T -- deposit / withdraw --> V[Vault]
    T -- check_in / revoke --> G[Trigger]
    Gu([Guardians]) -- confirm_death --> G
    K([Keeper / anyone]) -- start_grace / execute / bump --> G
    H([Heir or relayer]) -- claim_zk --> V
    E([Anyone]) -- claim_estate / sweep --> V
    G -- propose / approve / contest estate --> T
    V -- estate_of --> T

    R -- "register (Registry only)" --> G
    R -. "state (update_plan only if Active)" .-> G
    G -. get_plan .-> R
    G -- "release (Trigger only)" --> V
    V -. get_plan .-> R
    V -. verify_proof_embedded .-> Z[Groth16 Verifier]
    V -- transfer --> S[(Asset SAC)]
```

Solid lines change state; dotted lines are reads. No call goes back into a contract that is already
on the stack (Soroban forbids reentrancy).

| Contract | Responsibility | State | Calls |
| --- | --- | --- | --- |
| `registry` | Plan rules | `Plan { owner, config }`; `config` = asset, destination (`Trust`, `Designated` or `Heirs`), guardians, majority, deadlines | `trigger.register`, `trigger.state` |
| `trigger` | Lifecycle | `PlanStatus { state, last_check_in, grace_started, confirmations }` | `registry.get_plan`, `vault.release` |
| `vault` | Money | Per plan: `balance`, `frozen`, `paid`, `released`; used nullifiers | `registry.get_plan`, `verifier.verify_proof_embedded`, SAC `transfer` |
| `verifier` | Proof | Embedded verification key (`ctg zk build --embed-vk`) | — |

`contracts/types` (`heranca-types`) defines `PlanConfig`, `Plan`, `PlanState`, `PlanStatus`, `Proof`
and the clients `RegistryClient`, `TriggerClient`, `VaultClient`, `VerifierClient`. The contracts do
not import each other: two `#[contract]` in the same WASM would collide on the exported functions.

## Plan lifecycle

```mermaid
stateDiagram-v2
    [*] --> Active: registry.create_plan → trigger.register
    Active --> Active: check_in (owner)
    Active --> Grace: start_grace (anyone, after inactivity_secs)
    Grace --> Active: check_in (owner) — clears the confirmations
    Grace --> Grace: confirm_death (guardian)
    Grace --> Executed: execute (anyone, after grace_secs and with threshold confirmations) → vault.release
    Active --> Revoked: revoke (owner)
    Grace --> Revoked: revoke (owner)
    Executed --> [*]: claim_zk per heir (rest swept) / claim_estate
    Revoked --> [*]: vault.withdraw (owner)
```

## Sequence of an inheritance (ZK mode)

```mermaid
sequenceDiagram
    actor T as Owner
    participant R as Registry
    participant G as Trigger
    participant V as Vault
    participant Z as Verifier
    actor K as Keeper
    actor Gu as Guardians
    actor H as Heir

    T->>R: create_plan(owner, config with the tree root)
    R->>G: register(plan_id)
    T->>V: deposit(plan_id, amount)
    Note over T: the owner stops checking in
    K->>G: start_grace(plan_id)
    Gu->>G: confirm_death (2 of 3)
    Note over G: grace period ends
    K->>G: execute(plan_id)
    G->>R: get_plan
    G->>V: release(plan_id)
    H->>V: claim_zk(plan_id, recipient, bps, nullifier, proof)
    V->>R: get_plan (root)
    V->>Z: verify_proof_embedded(proof, signals built by the Vault)
    V->>H: transfer(total × bps / 10,000)
```

## Authorization

| Function | Who authorizes | How |
| --- | --- | --- |
| `registry.create_plan`, `update_plan` | owner | `owner.require_auth()` |
| `registry.set_trigger`, `vault.set_trigger`, `*.upgrade` | admin | `admin.require_auth()` |
| `trigger.register` | Registry | `registry.require_auth()`: satisfied because the Registry is the direct caller |
| `trigger.check_in`, `revoke` | owner | `owner.require_auth()` (read from the Registry) |
| `trigger.confirm_death` | guardian | `guardian.require_auth()` + is on the list + no duplicate vote |
| `trigger.start_grace`, `execute`, `bump` | nobody | the plan rules decide; the keeper is replaceable |
| `vault.deposit` | depositor | `from.require_auth()` |
| `vault.withdraw` | owner | `owner.require_auth()`, only before release |
| `vault.release` | Trigger | `trigger.require_auth()`: satisfied only when the Trigger is the direct caller |
| `vault.claim_zk` | the proof | recipient inside the leaf; canonical, unused nullifier |
| `trigger.propose_estate`, `approve_estate`, `contest_estate` | a guardian | only after execution; approval names the exact account and document hash |
| `vault.claim_estate` | nobody | pays `trigger.estate_of`: the trust account, or the designated one after the contest window |
| `vault.sweep` | nobody | heir plans only, after the claim window; pays the unclaimed rest to the designated account |

The cross-contract authorization tests are in `contracts/trigger/src/test.rs`
(`only_the_registry_can_register_a_plan`, `only_the_trigger_can_release_the_vault`,
`confirm_death_requires_the_guardian_signature`, `execute_release_works_without_any_signature`).

## Deploy and linking through Caatinga

```mermaid
flowchart TB
    subgraph "ctg deploy (dependsOn order)"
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

- Acyclic edges go through the constructor: `deployArgs` with `${contracts.<name>.contractId}`,
  resolved from `caatinga.artifacts.json` after the dependency is deployed.
- The two edges that close a cycle (Registry → Trigger and Vault → Trigger) go through `ctg wire`.
  `set_trigger` is idempotent with the same address and refuses to change once written.
- No ID is copied by hand: everything comes from `caatinga.artifacts.json`, which also keeps the
  history of previous IDs.
- `ctg status --network testnet --strict` checks deployment and bindings.

## Off-chain

| Component | Role |
| --- | --- |
| `circuits/heir_membership` | Circom circuit (BLS12-381), compiled by `ctg zk build` |
| `tools/heir-tree` | Builds the heir tree with `soroban-poseidon` (same hash as the host functions) |
| `scripts/e2e-zk.sh` | End-to-end demo on testnet |
| `bindings/` | TypeScript clients generated by `ctg generate` |
| `keeper/` | Indexes events, calls `start_grace`, `execute` and `bump` on schedule, exposes a status API; reads the IDs from the artifacts |

Composability risks: [`composability-risks.md`](composability-risks.md). Costs:
[`costs.md`](costs.md).
