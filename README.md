# Colofon — private crypto inheritance on Stellar

**Caatinga Bounties (Dec 2026) · Zero-Knowledge & Privacy.** Video: `<VIDEO_URL>` · Rules mapped to evidence:
[`docs/bounties/zk-privacy.md`](docs/bounties/zk-privacy.md)

When someone who self-custodies crypto dies, the key dies with them. On-chain wills solve access, but they publish
the family's private life: who inherits, how much each one gets and how much there was, readable by anyone for
decades. Colofon is an inheritance protocol on Stellar where the chain enforces the rules and zero-knowledge proofs
keep that information private:

- **Guardians** confirm death without receiving the heir list. The main product (mode 1) has a public balance.
  In the experimental pool, keeping the total private requires funding from an account the guardians cannot link
  to the owner. Public denominations and timing can still identify transfers.
- **Heirs** prove their own entitlement. In mode 1, each claim publishes its share and payout address.
- **A leaked secret pays no one.** A kit written into a will that becomes a public probate record cannot be used by
  whoever reads it.
- **Money never gets stuck,** and a court can still freeze a contested inheritance.

Everything runs on testnet, built, deployed and proven with [Caatinga](https://github.com/Dione-b/caatinga) (`ctg`).
It is a prototype: no audit, and a development trusted setup.

## See the app without installing it

| Connect a wallet | Create a plan |
| --- | --- |
| [![Wallet entry screen](ux/shots/account.png)](ux/shots/account.png) | [![Plan creation form](ux/shots/create-plan.png)](ux/shots/create-plan.png) |

| Heir claim entry | Public lookup |
| --- | --- |
| [![Heir claim entry screen](ux/shots/heir-claim.png)](ux/shots/heir-claim.png) | [![Public plan lookup](ux/shots/public-lookup.png)](ux/shots/public-lookup.png) |

## What stays private

| What | Hidden from | How | Mode |
| --- | --- | --- | --- |
| Who the heirs are, how many, each share | Guardians, other heirs, the public, until each heir claims | Only a Merkle root goes on-chain; each heir proves membership with `heir_membership` | 1 |
| The link between a plan and its deposits | Observers who cannot link funding accounts, denominations or timing | Notes of fixed denominations in a pool shared by all plans; the plan records no amount | 2 |
| The link between a withdrawal and a plan | Observers who cannot correlate public transfers | Each withdrawal proves "some note, of some released plan" with `note_withdraw`, to a payee chosen at that moment | 2 |
| The heir's ability to spend | Anyone holding the kit, including owner and executor | Mode 1: the payee is inside the leaf. Mode 2: a spend key that only the heir generates and holds | 1, 2 |

What is **not** hidden is listed with the same care: see [Limits](#limits) and the
[threat model](docs/zk-threat-model.md).

## How it works

Both modes share the same lifecycle. The owner creates a plan in the **Registry**. If the owner stops checking in,
the **Trigger** opens a grace period in which the owner can still cancel. After it, a majority of guardians confirm
the death and anyone (usually the keeper) executes the plan.

### Mode 1: hidden heir list (`heir_membership`)

The owner builds a Merkle tree of heirs off-chain (`tools/heir-tree`) and publishes only its root. Each leaf is
`Poseidon(1, secret, bps, recipient_hash)`. After release, the heir proves in zero knowledge, in the browser, that they
hold a leaf, and the **Vault** pays that share to the address inside the leaf. The contract computes `plan_id` and
`recipient_hash` itself, so the caller cannot choose them, and a nullifier stops a second claim.

- Circuit: `circuits/heir_membership/main.circom`, 2,460 non-linear constraints (`--O2`), 5 public signals, depth 8.
- Shares stay hidden until each heir claims; at claim time that heir's share, amount and payee become public.
- Unclaimed shares go to the estate account after the claim window, never stuck.

### Experimental mode 2: private amounts (shielded pool)

1. Each heir runs `pool-tool keygen` on their own device and gives the owner only a public key (`pk`). The spend key
   `sk` never leaves the heir.
2. The owner splits each share into notes of 1, 10, 100, 1,000 or 10,000 tokens (`pool-tool notes`) and deposits
   them into the **pool**, which stores only commitments. The Registry entry has no amount.
3. When the Trigger executes the plan, anyone calls `pool.mark_released`. The heir proves with `note_withdraw` that a
   note is theirs and that its plan was released, without saying which note or which plan, and chooses a fresh
   payee. The keeper pays the fee (`POST /pool/withdraw`).
4. The owner takes notes back with `exit` while the plan is active; after the claim window, unclaimed notes go only to
   the estate account (`note_exit`). A leaked kit pays no one, because it has no `sk`.

The pool builds its Merkle trees on-chain with the Poseidon host function (`soroban-poseidon` 27.0.0), so a proof
always refers to the contract's own roots.

| Circuit | Non-linear constraints | Public signals |
| --- | ---: | --- |
| `note_withdraw` | 6,868 | `note_root`, `released_root`, `denom`, `nullifier`, `recipient_hash` |
| `note_exit` | 4,443 | `note_root`, `denom`, `plan_id`, `nullifier` |

### Court orders

A `compliance` account (2 of 3 on testnet, separate from the upgrade `admin`) can pause the pool and freeze a plan or a
note when a court orders it, for example in a contested inventory. After a delay, a frozen note can be clawed back to
the account the order names. Every action records the order's hash in a public event. The pool cannot find anyone's
notes by itself: freezing a note needs its secret, which the court gets from the executor's sealed list. See
[`docs/compliance.md`](docs/compliance.md#court-orders-in-the-shielded-pool).

## Proven on testnet

**Mode 1**: `PLAN_ID=1 scripts/e2e-zk.sh` (log `docs/evidence/e2e-zk-v2-plan1.txt`) and
`docs/evidence/zk-onchain-verdicts-20261209.txt`:

| Step | Result |
| --- | --- |
| Attacker with heir 1's leaked secret builds a proof for their own address | impossible: the witness does not exist |
| Tampered proof sent to the ledger | [`57a9742c…`](https://stellar.expert/explorer/testnet/tx/57a9742c931521e25e320d953f3b435bc0090c2536b56cab0c7cb07fb778d22d) failed: `verify_proof_embedded` → `false` → `#110 InvalidProof` |
| Valid proof, sent by a third party | [`46bd5f7a…`](https://stellar.expert/explorer/testnet/tx/46bd5f7a9647faeb963cae27aeb0551b10b3c6328b0a98d645c7cfc1931cbc72) paid the next ledger |
| Same proof again | `#109 NullifierUsed` |
| Heir with a passkey account, no XLM, no trustline | 600 TUSDC received, fee paid by the keeper (`docs/evidence/smart-account-heir-20261209-181639.txt`) |

**Mode 2**, 2026-12-09: `PLAN_A=26 scripts/demo-pool.sh`, every hash in
[`docs/evidence/pool-testnet-20261209-200241.txt`](docs/evidence/pool-testnet-20261209-200241.txt):

| Step | Result |
| --- | --- |
| Issuer check (Horizon) | no clawback flag, pool accepted |
| Deposits for plans 26 (110 + 100 TUSDC), 27 (10) and 28 (10) | the Registry shows no amount |
| `mark_released` for plan 28, not executed | `#407 PlanNotExecuted` |
| Withdrawal of 100 TUSDC through the keeper | [`29e1bdf9…`](https://stellar.expert/explorer/testnet/tx/29e1bdf945fe663ead999eb761760a04fad9d19a7b913ba8891c7d26c53573aa): paid to a fresh account that spent 0 XLM; no plan id in the request |
| Tampered proof sent to the ledger | [`785e9be9…`](https://stellar.expert/explorer/testnet/tx/785e9be906346fa9b248f88eefdb4485ec104f3042fd954e1a5b55b7999cbae7) failed: `verify_proof_embedded` → `false` → `#414 InvalidProof` |
| Replay | `#412 NullifierUsed` |
| Owner `exit` on active plan 28 | 10 TUSDC back to the owner |
| Court order: `freeze_plan` 27, 2 of 3 signed | the heir's earlier proof refused (`#410 UnknownRoot`) |
| `clawback` after the 120 s delay | 10 TUSDC to the court account |

The refusal of a clawback *before* the delay was not captured in that run; it is covered by the contract test.

## Contracts (testnet)

Deployed through Caatinga; IDs read from `caatinga.artifacts.json`.

| Contract | Role | ID | WASM |
| --- | --- | --- | --- |
| `registry` | Plan rules: owner, asset, destination, guardians, deadlines, heirs root | [`CD3AQYHS…TAK5`](https://stellar.expert/explorer/testnet/contract/CD3AQYHS32SURRBX4GIKWYOVUI4QTU5DIPTJ2JZGXNYZTC73LSVJTAK5) | `731f2062` |
| `trigger` | `Active` → `Grace` → `Executed` (or `Revoked`); check-in, guardian confirmations | [`CAH2M3HZ…VZ4A`](https://stellar.expert/explorer/testnet/contract/CAH2M3HZZSVSWIF35LXII3IQCOWGY3DRQKHQNJAMNCKCZNRTXTKZVZ4A) | `c9d9b9ac` |
| `vault` | Mode 1: balance per plan, `claim_zk`, estate payout, sweep | [`CBGZCVYT…JV7H`](https://stellar.expert/explorer/testnet/contract/CBGZCVYTHFZKHUU5LS7EZPZZ6BQV7BWWYBSLQKMFGOYQTR6DILBPJV7H) | `de62f962` |
| `verifier` | Groth16 key of `heir_membership` | [`CDPWXTHI…743O`](https://stellar.expert/explorer/testnet/contract/CDPWXTHIWDVX54EKMDI6HA3Y3GDAQ3YCPR4RR4SZUSBG5HQ4FU7P743O) | `25adf4c5` |
| `pool` | Mode 2: note trees, released tree, nullifiers, `withdraw`, `exit`, court orders | [`CCZ5PDFR…S74N`](https://stellar.expert/explorer/testnet/contract/CCZ5PDFR6ITZYQBG4EUI2NLTYLRSQMADWH5CQGZAQD4QWJQH72VSS74N) | `236e8902` |
| `note_verifier` | Groth16 key of `note_withdraw` | [`CADCS53Y…JONT`](https://stellar.expert/explorer/testnet/contract/CADCS53YMVYJ2QH75R7LIZLMVF7GMMMPJRZEQ4RGLTG6WL5T3FG6JONT) | `5730ba10` |
| `exit_verifier` | Groth16 key of `note_exit` | [`CAYDM7SB…3KYY`](https://stellar.expert/explorer/testnet/contract/CAYDM7SBTM5RRQV5W3C4ZLMU7JNENS4JUA5QFDPQ54X6EXNCPRIZ3KYY) | `6a434e96` |

Test asset: TUSDC, SAC `CCXRUYQF…QUSJ73`. Verification costs 58.3 M of 400 M CPU instructions (`ctg estimate verify`),
a pool withdrawal 59.9 M in total. Fees per operation are in [`docs/costs.md`](docs/costs.md).

## Repository

| Path | What |
| --- | --- |
| `circuits/heir_membership`, `circuits/note_withdraw`, `circuits/note_exit` | The three original circuits (Poseidon over BLS12-381, from [jmagan/poseidon-bls12381-circom](https://github.com/jmagan/poseidon-bls12381-circom), MIT, same parameters as Stellar's `soroban-poseidon`) |
| `contracts/` | `registry`, `trigger`, `vault`, `pool`; the three verifiers start from the scaffold of `ctg zk init` with the key embedded by `ctg zk build --embed-vk` |
| `tools/heir-tree` | Mode 1: secrets, leaves, root and proof inputs, with `soroban-poseidon` |
| `tools/pool` | Mode 2: `keygen`, `notes`, `kit`, `deposits`, proof inputs |
| `tools/prove` | An heir turns their kit into a proof on their own computer |
| `tools/seal` | Encrypts the heir list for the executor and each heir's kit (X25519 + AES-256-GCM) |
| `keeper/` | Calls `start_grace`, `execute`, `bump`; sponsors heirs' claims and pool withdrawals |
| `app/` | Web app for owner, guardians and heirs; the heir's proof is generated in the browser |
| `scripts/` | `e2e-zk.sh` and `demo-pool.sh` (testnet demos), `test-circuit.sh` and `test-pool-circuits.sh` |

## Run it

Requirements: Node 22+, Rust 1.91.1+ with `wasm32v1-none`, Stellar CLI 23+ (28 recommended), circom 2.2.2.

```bash
npm ci && (cd keeper && npm ci) && (cd tools/prove && npm ci)
npm run setup                 # compile the three local witness generators
npm test                      # circuits, contracts, tools, keeper (includes npm run test:pool)
```

The committed verification keys match the committed proof fixtures. `ctg zk build --embed-vk` runs a new development
ceremony and overwrites a key, so run the tests before it, or `git checkout contracts/` after it. With more than one
circuit, `--embed-vk` also writes every key to `contracts/verifier/src/vk.rs` (friction log #22, Caatinga issue #334):
move the file to `contracts/note_verifier` or `contracts/exit_verifier` afterwards.

Fresh deploy and demos on testnet (they spend testnet XLM only):

```bash
stellar keys generate heranca-titular --fund --network testnet
npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony   # dev ceremony: testnet only
npm run build
npx ctg deploy --network testnet --source heranca-titular
npx ctg status --network testnet --strict
PLAN_ID=<next Registry id> scripts/e2e-zk.sh     # mode 1, about 1 minute
PLAN_A=<next Registry id> scripts/demo-pool.sh   # mode 2, about 7 minutes (includes the clawback delay)
```

### Tests

| Suite | Cases | Covers |
| --- | ---: | --- |
| `scripts/test-circuit.sh` | 8 | The witness only exists for valid inputs: leaked secret with another recipient, tampered root, share, nullifier and recipient fail |
| `scripts/test-pool-circuits.sh` | 17 | Leaked kit with a thief's key, another heir's key, unreleased or frozen plan, tampered denomination, nullifier and roots |
| `contracts/vault` | 22 | With real proofs: 60/40 payout, replay, swapped recipient, inflated share, forged or **non-canonical nullifier**, proof from another plan, failed payment reverting everything; property test (never pays more than the deposit) |
| `contracts/pool` | 29 | With real proofs: fresh payee, replay, non-canonical nullifier, swapped payee, invalid proof, root history, unreleased plan, exit and estate rules, a note leaves once, freezes, delayed clawback, pause, `admin` is not `compliance`, issuer freeze and clawback, on-chain roots equal the tool's, never more paid than deposited |
| `contracts/trigger`, `registry`, `verifier` | 23, 7, 6 | Lifecycle, guardians, cross-contract authorization, plan validation |
| `tools/heir-tree`, `tools/pool`, `tools/seal`, `tools/prove` | 4, 3, 8, 3 | Paths and roots, note split, sealing, proof generation |
| `keeper` | 50 | Scheduling, idempotency, sponsored claims and pool withdrawals (no plan id; keeps no payee, only an HMAC of the IP for an hour) |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm test` on every push and never deploys.

## Limits

- **Development ceremony** (single party): testnet only. Mainnet needs an MPC ceremony (`ctg zk import-ceremony`).
- **Mode 1** reveals each heir's share, amount and payee at claim time, and the sum of claims shows what is left.
- **Mode 2** does not hide the owner's transfer into the pool, nor each withdrawal's denomination, payee and time. The
  anonymity set is only as large as the notes and released plans, which on testnet is small.
- **Trust:** a single admin key can upgrade every contract on testnet, and the `compliance` role can freeze and, with
  the executor's secrets, claw back. Neither is "non-custodial" in the strict sense; controls for mainnet are in
  [`docs/keys.md`](docs/keys.md) and [`docs/compliance.md`](docs/compliance.md).
- **Not legal advice.** The protocol does not replace a will or the probate inventory.

## Roadmap

Not done, not claimed:

- Browser flow to create a mode 1 plan with a private heir list. Today creation uses the CLI.
- Legal and user research before any pilot or mainnet launch ([open questions](docs/compliance.md#only-a-lawyer-can-settle)).
- App screens for mode 2: "Generate my key" for the heir, pool withdrawal in the browser, creating a private plan.
- Seal the pool kit with `tools/seal` (today `pool-tool kit` writes plain JSON with 0600 permissions).
- Mode 1 display hygiene: hide the plan balance from guardians and "received X of Y" from heirs in the app.
- Freeze and clawback in the v1 Vault (would change a deployed interface).
- Before mainnet: MPC ceremony, audit of the circuits and the pool, multisig and timelock on `upgrade`, several notes
  per proof, events plus an indexer instead of stored leaves. The full list is in
  [`docs/production-path.md`](docs/production-path.md).

## Documents

- [`docs/bounties/zk-privacy.md`](docs/bounties/zk-privacy.md): each bounty rule and its evidence.
- [`docs/zk-threat-model.md`](docs/zk-threat-model.md): what the proofs guarantee and don't, who sees what, threats with mitigation and evidence.
- [`docs/evidence/`](docs/evidence/): logs and transaction lists of the testnet runs.
- [`docs/costs.md`](docs/costs.md): `ctg estimate` and fees actually charged.
- [`docs/compliance.md`](docs/compliance.md): legal assumptions (Brazil and US) and court orders.
- [`docs/friction-log.md`](docs/friction-log.md): what got stuck in Caatinga.
- [`docs/production-path.md`](docs/production-path.md): what separates the prototype from a mainnet pilot.
- [`docs/architecture.md`](docs/architecture.md), [`docs/keys.md`](docs/keys.md), [`docs/heir-guide.md`](docs/heir-guide.md): architecture, key management, a guide for heirs.

## License

GPL-3.0, see [`LICENSE`](LICENSE). The app bundles `snarkjs` (GPL-3.0) to build the heir's proof in the browser, which
is why the repository is GPL-3.0 as a whole. The Poseidon circuits keep their own MIT notice
(`circuits/heir_membership/LICENSE-poseidon255`).
