# heranca — crypto inheritance protocol on Stellar

Project for the Caatinga Bounties (Dec 2026). An owner leaves assets in a Vault on Stellar. If
the owner stops giving signs of life, a grace period opens in which the owner can still cancel.
Once the grace period ends and a majority of guardians confirm the death, the Vault releases the funds to:

- **the estate account** (held by the estate administrator and the heirs), the
  default mode recommended by the legal research (`docs/compliance.md`); or
- **the heirs, with a zero-knowledge proof**: only the root of a Merkle tree goes on-chain. Each
  heir proves they are in the tree and receives their share, without the list being published,
  and only at the address the owner registered for them.

A second mode, **private amounts** ([shielded pool](#private-amounts-shielded-pool)), also keeps the value from the
guardians and each heir's share from the other heirs: the owner deposits fixed-denomination notes into a pool shared
by every plan, and each heir withdraws their notes with a proof that names neither the note nor the plan.

The whole cycle of build, deploy, contract linking, upgrade and ZK uses
[Caatinga](https://github.com/Dione-b/caatinga) (`ctg`).

## Contract IDs (testnet)

Deployed and wired through Caatinga (`caatinga.config.ts`, `caatinga.artifacts.json`); the IDs below are read from that file.

| Contract | ID (explorer) | WASM hash |
| --- | --- | --- |
| `verifier` | [`CDPWXTHIWDVX54EKMDI6HA3Y3GDAQ3YCPR4RR4SZUSBG5HQ4FU7P743O`](https://stellar.expert/explorer/testnet/contract/CDPWXTHIWDVX54EKMDI6HA3Y3GDAQ3YCPR4RR4SZUSBG5HQ4FU7P743O) | `25adf4c5` |
| `registry` | [`CD3AQYHS32SURRBX4GIKWYOVUI4QTU5DIPTJ2JZGXNYZTC73LSVJTAK5`](https://stellar.expert/explorer/testnet/contract/CD3AQYHS32SURRBX4GIKWYOVUI4QTU5DIPTJ2JZGXNYZTC73LSVJTAK5) | `731f2062` |
| `vault` | [`CBGZCVYTHFZKHUU5LS7EZPZZ6BQV7BWWYBSLQKMFGOYQTR6DILBPJV7H`](https://stellar.expert/explorer/testnet/contract/CBGZCVYTHFZKHUU5LS7EZPZZ6BQV7BWWYBSLQKMFGOYQTR6DILBPJV7H) | `de62f962` |
| `trigger` | [`CAH2M3HZZSVSWIF35LXII3IQCOWGY3DRQKHQNJAMNCKCZNRTXTKZVZ4A`](https://stellar.expert/explorer/testnet/contract/CAH2M3HZZSVSWIF35LXII3IQCOWGY3DRQKHQNJAMNCKCZNRTXTKZVZ4A) | `c9d9b9ac` |
| `pool` | [`CCZ5PDFR6ITZYQBG4EUI2NLTYLRSQMADWH5CQGZAQD4QWJQH72VSS74N`](https://stellar.expert/explorer/testnet/contract/CCZ5PDFR6ITZYQBG4EUI2NLTYLRSQMADWH5CQGZAQD4QWJQH72VSS74N) | `236e8902` |
| `note_verifier` | [`CADCS53YMVYJ2QH75R7LIZLMVF7GMMMPJRZEQ4RGLTG6WL5T3FG6JONT`](https://stellar.expert/explorer/testnet/contract/CADCS53YMVYJ2QH75R7LIZLMVF7GMMMPJRZEQ4RGLTG6WL5T3FG6JONT) | `5730ba10` |
| `exit_verifier` | [`CAYDM7SBTM5RRQV5W3C4ZLMU7JNENS4JUA5QFDPQ54X6EXNCPRIZ3KYY`](https://stellar.expert/explorer/testnet/contract/CAYDM7SBTM5RRQV5W3C4ZLMU7JNENS4JUA5QFDPQ54X6EXNCPRIZ3KYY) | `6a434e96` |

`npx ctg status --network testnet --strict` on 2026-12-07: exit 0, all four deployed, bindings fresh
(see [`docs/bounties/multi-contract.md`](docs/bounties/multi-contract.md)). The last three were deployed on
2026-12-09 by `scripts/demo-pool.sh`.

## Contracts

```
            create_plan ──► register                 execute ──► release
  owner ────► Registry ─────────────► Trigger ───────────────────► Vault ───► SAC (USDC)
                 ▲  ◄──── state ───────  │                          │  │
                 └──────── get_plan ─────┴──────────────────────────┘  └──► Verifier
                                                                           (Groth16, BLS12-381)
```

| Contract | Stores | Functions |
| --- | --- | --- |
| `registry` | Plan configuration: owner, asset, destination (`Trust`, `Designated` or `Heirs`), guardians, majority, deadlines | `create_plan`, `update_plan` (only while the plan is active, asks the Trigger), `get_plan`, `set_trigger`, `bump` |
| `trigger` | State: `Active` → `Grace` → `Executed` (or `Revoked`), last check-in, confirmations | `check_in`, `start_grace`, `confirm_death`, `execute` (calls `vault.release`), `revoke`, `state`, `bump` |
| `vault` | Balance per plan, frozen total, amount paid, nullifiers | `deposit`, `withdraw` (owner, before release), `release` (Trigger only), `claim_zk`, `claim_estate`, `sweep`, `bump` |
| `verifier` | Embedded verification key (`ctg zk build --embed-vk`) | `verify_proof_embedded` |
| `pool` | Note trees per denomination, released-plans tree, root history, nullifiers, freezes | `deposit`, `mark_released` (asks the Trigger), `withdraw`, `exit`, `pause`, `freeze_plan`, `freeze_note`, `clawback` (compliance only), views, `bump`, `upgrade` |
| `note_verifier`, `exit_verifier` | Keys of `note_withdraw` and `note_exit` | `verify_proof_embedded` |

`contracts/types` (crate `heranca-types`) defines the structs and clients that cross the boundary
between contracts; a field change breaks compilation, not execution.

**Who calls what.** `start_grace`, `execute` and `bump` require no signature: anyone
(usually the keeper) can call them, and the contract only accepts when the plan rules allow it. The
Trigger authorizes the Vault by being the direct caller (`trigger.require_auth()` in `release`).

**Linking through Caatinga.** Acyclic edges go through constructors (`deployArgs` with
`${contracts.<name>.contractId}`); the two that close a cycle (Registry → Trigger and Vault → Trigger)
go through `ctg wire` (`postDeploy`), checked by three `postDeployRead`. See `caatinga.config.ts`.

## Circuit and tools

- `circuits/heir_membership/main.circom`: original circuit (2,460 non-linear constraints when compiled with `circom --O2`; 2,496 with `--O0`/`--O1`; 5 public signals).
  Leaf `Poseidon(1, secret, bps, recipient_hash)`, tree of depth 8, nullifier
  `Poseidon(2, secret, plan_id)`. The recipient inside the leaf means a leaked secret is not
  enough to receive.
- `circuits/heir_membership/poseidon255*.circom`: Poseidon for BLS12-381
- `contracts/verifier`: starts from the Groth16 verifier scaffold that `ctg zk init --minimal` generates, then
  adapted (admin, upgrade, embedded verifying key). It is not an original design; the original parts are the circuit and the vault.
  ([jmagan/poseidon-bls12381-circom](https://github.com/jmagan/poseidon-bls12381-circom), MIT, `d4f60a7`),
  with the same parameters as Stellar's `soroban-poseidon` crate.
- `tools/heir-tree`: Rust CLI that generates secrets, leaves, root and proof inputs with
  `soroban-poseidon` (the same code as the Soroban host functions). Writes secret files
  with 0600 permissions.
- `tools/seal`: encrypts the heir list (address and share, never the secrets) for the estate
  administrator or executor, and each heir's kit. See [Handing the list to the executor](#handing-the-list-to-the-executor).
- `scripts/e2e-zk.sh`: end-to-end demo on testnet. `scripts/prove-heir.sh` and
  `scripts/claim-args.mjs` generate the proof and the `claim_zk` arguments.
- `keeper/tools/anchor-withdraw.mjs`: estate off-ramp on testnet through an anchor (SEP-10 and
  SEP-24); the withdrawal form is filled in the browser.
- `app/`: web app (React) for the estate lifecycle on testnet, signed with any Stellar wallet (Varial, formerly Freighter, xBull, Albedo, LOBSTR, Hana...) through Stellar Wallets Kit. See
  [`app/README.md`](app/README.md).
- `bindings/`: TypeScript clients generated by `ctg generate`.
- `keeper/`: keeper + indexer + status API. Reads the IDs from `caatinga.artifacts.json`, calls
  `start_grace`, `execute` and `bump` on schedule, with retries and idempotency, and keeps running
  during a `ctg upgrade`. See [`keeper/README.md`](keeper/README.md).

### Generating an heir's proof

An heir turns their kit into the two files the app takes, on their own computer:
`node tools/prove/prove.mjs <kit> --out my-proof`. See [`tools/prove/README.md`](tools/prove/README.md).

### Handing the list to the executor

```bash
node tools/seal/seal.mjs keygen --out executor.pem          # the executor; sends back the public key
node tools/seal/seal.mjs seal --plan plan.json --to <public key> --out estate.json   # the owner
node tools/seal/seal.mjs open --in estate.json --key executor.pem                    # the executor
```

X25519 + HKDF-SHA256 + AES-256-GCM with `node:crypto`, no dependencies; the browser's WebCrypto
opens the same format. The package holds the
plan id, Registry ID, tree root and each heir's address and share. It is confidential and
tamper-evident but does not prove who made it, and the executor cannot recompute the root without
the heirs' secrets: the owner records the printed sha256 (for example in the will), and the
executor compares it.

Each heir gets their own kit (secret, share and Merkle path, nobody else's), sealed to their key or
as a printable envelope:

```bash
node tools/seal/seal.mjs kit --plan plan.json --heir 0 --to <public key> --out heir0.json
node tools/seal/seal.mjs kit --plan plan.json --heir 1 --print yes --out heir1.txt
```

When creating the tree, `heir-tree plan --forced-heirs <ADDRESS,...>` warns if the forced heirs get
less than half of this plan (Brazilian Civil Code arts. 1.845–1.846). It is a warning, not legal
advice, and the list never goes on-chain.

## Clean deploy (testnet)

Requirements: Node 22+, Rust 1.91.1+ with `wasm32v1-none`, Stellar CLI 23+ (28 recommended).

```bash
npm install
cargo build --release --manifest-path tools/heir-tree/Cargo.toml
stellar keys generate heranca-titular --fund --network testnet

npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony   # dev ceremony: testnet only
npm run build                                   # verifier, registry, vault, trigger
npx ctg deploy --network testnet --source heranca-titular          # whole graph + ctg wire
npx ctg generate --network testnet
npx ctg status --network testnet --strict       # everything deployed, bindings fresh
```

**Run the tests first, and install every package.** `npm test` needs `npm ci` in the root, `tools/prove`,
`keeper` and `app`. The committed verification key (`contracts/verifier/src/vk.rs`) matches the proof
fixtures in `contracts/vault/test_fixtures/`; `ctg zk build --embed-vk` generates a *new* development
ceremony and overwrites that key, so after it the vault's ZK tests fail (8 of 22) until you
`git checkout contracts/` or regenerate the fixtures with `scripts/prove-heir.sh`. Verified on a clean
clone on 2026-12-07: with the committed key, all tests pass (contracts 7 (registry, new) + 6 + 22 + 23 + 4, `tools/prove` 3,
circuit 8 cases, keeper 30, app 50).

To redeploy with new IDs while keeping the history: `ctg deploy --upgrade`. To swap the code
while keeping the ID: `ctg upgrade <contract>`.

Full demo (creates the accounts, the TUSDC test asset and a plan; takes ~1 minute):

```bash
PLAN_ID=<next Registry id> scripts/e2e-zk.sh
```

## Tests

```bash
npm test
```

| Suite | Cases | Covers |
| --- | --- | --- |
| `contracts/trigger` | 23 | Full cycle up to paying the estate; grace period before the deadline; check-in during the grace period cancels and clears confirmations; `execute` without deadline or without majority; guardian rules; **cross-contract authorization** (only the Registry registers, only the Trigger releases the Vault, guardian must sign, `execute` needs no signature); revocation and withdrawal; `update_plan` only while the plan is active; plan validation; estate designation (threshold, contest window, swapped proposal, final designation), `Trust` destination |
| `contracts/vault` | 22 | With real proofs: 60/40 payout, partial state, replay, swapped recipient, inflated share, forged or non-canonical nullifier, proof from another plan, payment failure reverting everything, TTL, estate mode, sweep of unclaimed shares; property test over 200 random share sets (never pays more than the deposit) |
| `contracts/verifier` | 6 | Verifier generated by Caatinga |
| `tools/heir-tree` | 4 | Merkle path; leaked secret with another recipient is not a leaf; forced-heir share |
| `tools/seal` | 8 | Round trip (also through WebCrypto); secrets never in the estate list, only the own one in a kit; nothing readable in the sealed file; wrong key, tampering and malformed key rejected |
| `scripts/test-circuit.sh` | 8 | The witness only exists for valid inputs: leaked secret, tampered root, share, nullifier and recipient fail |
| `contracts/pool` | 26 | With real proofs: withdrawal to a fresh payee, replay, non-canonical nullifier, swapped payee, invalid proof, old root in the history, unreleased plan, owner exit while active, estate only after the window, a note leaves once by either path, freeze of plan and note, clawback after the delay, pause, `admin` is not `compliance`, issuer freeze and clawback, on-chain roots equal the tool's, never more paid than deposited per denomination |
| `tools/pool` | 3 | A share split into the fewest notes; sparse tree equal to a full one; a leaked kit with another key gives another `pk` |
| `scripts/test-pool-circuits.sh` | 17 | The witness only exists for valid inputs: leaked kit with a thief's key, another heir's key, unreleased or frozen plan, tampered denomination, nullifier and roots |
| `keeper` | 50 | Decision by state, backoff, contract error not retried, action idempotency, WASM/ID swap in the artifacts, no resend after acceptance, when a sweep is due, API (CORS, 404, estate account, heirs root withheld), e-mail notices; pool withdrawal route (validation, one send, rejections cost no fee, budget and rate limit, keeps neither payee nor client address) |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm test` on every push, then
`ctg regression --skip-deploy` and `ctg ci run` against the published testnet contracts. It never
deploys.

## Testnet (2026-12-01)

Current IDs in `caatinga.artifacts.json` (with the history of previous ones): verifier `CDPWXTHI…743O`,
registry `CD3AQYHS…TAK5`, vault `CBGZCVYT…JV7H`, trigger `CAH2M3HZ…VZ4A`, TUSDC (SAC)
`CCXRUYQF…QUSJ73`.

`PLAN_ID=1 scripts/e2e-zk.sh` (log in `docs/evidence/e2e-zk-v2-plan1.txt`):

| Step | Result |
| --- | --- |
| `registry.create_plan` with root, 3 guardians, majority 2, 20 s deadlines | plan 1 |
| `vault.deposit` 1,000 TUSDC | ok |
| `trigger.start_grace` before the deadline | `#305 TooEarly` |
| deadline passes; the keeper opens the grace period | ok |
| guardian 1 confirms; `execute` during the grace period | `#305 TooEarly` |
| guardian 3 confirms; grace period ends; the keeper executes | Trigger → `vault.release` |
| attacker with heir 1's leaked secret tries to generate a proof for themselves | impossible: the witness does not exist |
| `claim_zk` with tampered proof | `#110 InvalidProof` |
| heir 1's `claim_zk`, sent by a third party | 600 TUSDC to the registered recipient |
| same proof again | `#109 NullifierUsed` |
| heir 2 without trustline | SAC `#13`, nothing written |
| heir 2 creates the trustline and claims | 400 TUSDC |

The rejections above show up in the RPC simulation (`stellar contract invoke` does not send a
transaction that fails simulation). To record a rejection **on the ledger**,
`keeper/tools/onchain-claim.mjs` simulates with the valid proof and sends the tampered one: transaction
[`57a9742c…`](https://stellar.expert/explorer/testnet/tx/57a9742c931521e25e320d953f3b435bc0090c2536b56cab0c7cb07fb778d22d)
failed in ledger 6065502 with `verify_proof_embedded` → `false` → `Error(Contract, #110)`, and the valid one
[`46bd5f7a…`](https://stellar.expert/explorer/testnet/tx/46bd5f7a9647faeb963cae27aeb0551b10b3c6328b0a98d645c7cfc1931cbc72)
paid in the next ledger.

## Private amounts (shielded pool)

The v1 flow hides who the heirs are until they claim, but the deposit, the plan's balance and every payout are
public. The pool hides the amounts as well. Details, limits and threats P1–P12 are in
[`docs/zk-threat-model.md`](docs/zk-threat-model.md#shielded-pool-private-amounts).

1. Each heir runs `pool-tool keygen` on their own device and gives the owner only a public key (`pk`). The spend key
   `sk` never leaves the heir.
2. The owner splits each share into notes of 1, 10, 100, 1,000 or 10,000 tokens (`pool-tool notes`) and deposits
   them. The pool stores only commitments: the Registry entry has no amount, so a guardian learns nothing about it.
3. When the Trigger executes the plan, anyone calls `pool.mark_released`. The heir proves, with `note_withdraw`, that
   a note is theirs and that its plan was released, without saying which note or plan, and chooses a fresh payee.
   The keeper pays the fee (`POST /pool/withdraw`).
4. Money is never stuck: the owner takes notes back with `exit` while the plan is active, and after the claim window
   unclaimed notes go only to the estate account. A leaked kit pays no one, because it has no `sk`.
5. A `compliance` account (2 of 3 on testnet, separate from `admin`) can freeze a plan or a note on a court order and,
   after a delay, claw a frozen note back to the account the order names. See
   [`docs/compliance.md`](docs/compliance.md#court-orders-in-the-shielded-pool).

**Testnet round, 2026-12-09** (`PLAN_A=26 scripts/demo-pool.sh`, all hashes in
[`docs/evidence/pool-testnet-20261209-200241.txt`](docs/evidence/pool-testnet-20261209-200241.txt)):

| Step | Result |
| --- | --- |
| Issuer check (Horizon) | no clawback flag, pool accepted |
| Deposits for plans 26 (110 + 100 TUSDC), 27 (10) and 28 (10) | 4 transactions; the Registry shows no amount |
| `mark_released` for plan 28, not executed | `#407 PlanNotExecuted` |
| Withdrawal of 100 TUSDC through the keeper | paid to a fresh account that spent 0 XLM; no plan id in the request |
| Tampered proof through the keeper | refused in simulation (HTTP 422) |
| Tampered proof sent to the ledger anyway | [`785e9be9…`](https://stellar.expert/explorer/testnet/tx/785e9be906346fa9b248f88eefdb4485ec104f3042fd954e1a5b55b7999cbae7) failed: `verify_proof_embedded` → `false` → `#414 InvalidProof` |
| Replay | `#412 NullifierUsed` |
| Owner `exit` on active plan 28 | 10 TUSDC back to the owner |
| Court order: `freeze_plan` 27 (2 of 3 signed) | the heir's earlier proof refused (`#410 UnknownRoot`) |
| `clawback` after the 120 s delay | 10 TUSDC to the court account |

Costs are in [`docs/costs.md`](docs/costs.md#shielded-pool-testnet-2026-12-09): a withdrawal is 0.081 XLM (paid by
the keeper) and 59.9 M CPU instructions. The refusal of a clawback *before* the delay was not captured in this run
(only by the contract test).

**Roadmap** (not done, not claimed):

- App screens: "Generate my key" for the heir, the pool withdrawal in the browser, creating a private plan.
- Seal the heir's pool kit with `tools/seal` (today `pool-tool kit` writes plain JSON with 0600 permissions).
- v1 display hygiene: hide the plan balance from guardians and "received X of Y" from heirs in the app.
- Freeze and clawback in the v1 Vault (would change a deployed interface).
- Before mainnet: MPC ceremony for both circuits, audit of the pool and of the on-chain Poseidon use, multisig and
  timelock on `upgrade`, several notes per proof, events plus an indexer instead of stored leaves, and a larger
  anonymity set than a testnet demo can show.

## Documents

- [`docs/bounties/`](docs/bounties/): one README per bounty (in English), linking each rule to the evidence.

- [`docs/architecture.md`](docs/architecture.md): contracts, calls, lifecycle, authorization and deploy (diagrams).
- [`docs/composability-risks.md`](docs/composability-risks.md): dependency upgrades, reentrancy, cross-contract authorization, links.
- [`docs/costs.md`](docs/costs.md): `ctg estimate` and fees actually charged on testnet.
- [`docs/zk-threat-model.md`](docs/zk-threat-model.md): threat model of the ZK flow.
- [`docs/audit-scope.md`](docs/audit-scope.md): what is in scope, who is trusted with what, the properties that must hold and their tests.
- [`docs/nido-integration.md`](docs/nido-integration.md): smart-account owners (passkey), session keys, and what was proven on testnet.
- [`docs/compliance.md`](docs/compliance.md): legal and risk assumptions (Brazil and US).
- [`docs/keys.md`](docs/keys.md): key management (owner, guardians, keeper, admin).
- [`docs/evidence/`](docs/evidence/): logs of the testnet demos.
- [`docs/friction-log.md`](docs/friction-log.md): what got stuck in Caatinga.
- [`docs/videos/`](docs/videos/): scripts for the four videos.

## License

GPL-3.0, see [`LICENSE`](LICENSE). The app bundles `snarkjs` (GPL-3.0) to build the heir's proof in the browser, which is why the
repository is GPL-3.0 as a whole. The Poseidon circuits keep their own MIT notice
(`circuits/heir_membership/LICENSE-poseidon255`).
