# Zero-Knowledge & Privacy — private heir claims for a crypto inheritance protocol

**Bounty:** Caatinga Bounties · Zero-Knowledge & Privacy (350 USDC)
**Repository:** [github.com/ThaisFReis/colofon](https://github.com/ThaisFReis/colofon) · **Video:** [youtu.be/4yt0iOQTC_o](https://youtu.be/4yt0iOQTC_o)

## Verify in 60 s

Open each Horizon record and compare its `successful` field. The linked run logs decode the contract errors.

| Testnet operation | Tampered proof (false) | Valid proof (true) |
| --- | --- | --- |
| Vault claim | [`57a9742c…`](https://horizon-testnet.stellar.org/transactions/57a9742c931521e25e320d953f3b435bc0090c2536b56cab0c7cb07fb778d22d) • [#110 InvalidProof](../evidence/zk-onchain-verdicts-20261209.txt) | [`46bd5f7a…`](https://horizon-testnet.stellar.org/transactions/46bd5f7a9647faeb963cae27aeb0551b10b3c6328b0a98d645c7cfc1931cbc72) |
| Experimental pool withdrawal | [`785e9be9…`](https://horizon-testnet.stellar.org/transactions/785e9be906346fa9b248f88eefdb4485ec104f3042fd954e1a5b55b7999cbae7) • [#414 InvalidProof](../evidence/pool-testnet-20261209-200241.txt) | [`03e17878…`](https://horizon-testnet.stellar.org/transactions/03e178784c2a6c3adfbe74c23571afd3a4c97dd4b5954d04583e03b8efb8fca4) |

## The problem

When someone who self-custodies crypto dies, the key dies with them. On-chain wills fix access but
create a new problem: the list of heirs and each one's share is public, often for decades.

## What we built

The owner publishes only the **root of a Merkle tree** of heirs. After the plan is released (owner
inactive → grace period → majority of guardians confirm), each heir proves in zero knowledge that
they own a leaf and what their share is, and the Vault pays them. Nobody learns who the other heirs
are or how many there are.

The heir's payout address is **inside the leaf**: a leaked secret (e.g. written in a will that
becomes a public probate record) is not enough to get paid — only the address the owner registered
for that heir can receive.

**Experimental private-amounts mode (shielded pool).** The main product is the private heir claim described above.
Its deposit, balance and payouts are public. The pool omits the plan ID from a withdrawal, but funding accounts,
denominations, payees and timing remain visible. The demo used one depositor and does not demonstrate anonymity. The owner
deposits fixed-denomination notes into a pool shared by all plans; each heir withdraws a note with a proof that names
neither the note nor the plan, to a payee chosen at withdrawal time, using a spend key that only the heir holds. Two
more original circuits, a pool contract with on-chain Poseidon Merkle trees, and a court-order role (freeze and
delayed clawback) so that a contested inheritance can still be blocked by a judge. See
[below](#experimental-mode-private-amounts-shielded-pool).

## Related work

| Project | Documented scope | Corresponding Colofon workflow |
| --- | --- | --- |
| [Nethermind, Stellar Private Payments](https://nethermindeth.github.io/stellar-private-payments/docs/introduction.html) | A shielded payment pool supports transfers with association-set proofs. | The heir proves entitlement to a share after the plan is released. |
| [OpenZeppelin, Confidential Token](https://docs.openzeppelin.com/stellar-contracts/tokens/confidential/confidential) | A SEP-41 wrapper hides transfer amounts and balances while addresses remain visible. | The owner commits to the heir list. In the main mode, the balance and claimed share are public. |
| [Remi](https://remi.ae/blog/remi-awarded-a-stellar-community-fund-grant-to-build-confidential-on-chain-settlement) | Remi describes confidential settlement for regulated remittance institutions. | The keeper sponsors an inheritance claim payable to the address committed by the owner. |
| [Legacy Suite, Crypto & NFT Will](https://www.legacysuite.com/crypto) | Testnet vaults allocate tokens and NFTs to beneficiaries by percentage on Sepolia and Polygon Amoy. | On Stellar, a guardian quorum confirms death and each heir proves their allocation against a Merkle root. |

## Circuit (original, not the template)

`circuits/heir_membership/main.circom` — 2,460 non-linear constraints with `circom --O2` (2,496 with `--O0`/`--O1`), Groth16 over BLS12-381.

| | |
| --- | --- |
| Leaf | `Poseidon(1, secret, bps, recipient_hash)` |
| Internal node | `Poseidon(left, right)`; tree depth 8 (up to 256 leaves); empty leaves = 0 |
| Nullifier | `Poseidon(2, secret, plan_id)` |
| Public signals (5) | `root`, `bps`, `plan_id`, `nullifier`, `recipient_hash` |
| Private | `secret`, `path_elements[8]`, `path_indices[8]` (each constrained to {0,1}) |

**Why this Poseidon.** Caatinga's `ctg zk` supports BLS12-381 only; circomlib's Poseidon uses
BN254 parameters, so a tree built off-chain with circomlibjs would never match the circuit. We use
`poseidon255.circom` (BLS12-381 parameters, MIT) — the same parameters as Stellar's audited
`soroban-poseidon` crate. Our off-chain tool `tools/heir-tree` builds the tree with
`soroban-poseidon` (the exact code behind the Soroban host functions), so roots match bit for bit.

**The contract builds the public signals.** `vault.claim_zk(plan_id, recipient, bps, nullifier, proof)`
reads the root from the Registry, takes `plan_id` from the call and computes
`recipient_hash = sha256(XDR(recipient))[0..31]` itself. The caller cannot choose them.

## Rules → evidence

| Rule | Evidence |
| --- | --- |
| Use `ctg zk init` / `ctg zk build` | Project scaffolded with `ctg zk init --minimal`; `ctg zk build heir_membership --embed-vk --allow-dev-ceremony`; `ctg zk prove`; `ctg zk invoke`; `ctg estimate verify` (58.3M of 400M instructions, 14.6%) |
| Original circuit | `circuits/heir_membership/main.circom` (Merkle membership + recipient-bound leaf + nullifier) |
| Verifier deployed to testnet with Caatinga | `ctg deploy` → verifier [`CDPWXTHI…743O`](https://stellar.expert/explorer/testnet/contract/CDPWXTHIWDVX54EKMDI6HA3Y3GDAQ3YCPR4RR4SZUSBG5HQ4FU7P743O), embedded VK, upgraded in place with `ctg upgrade verifier` |
| **Valid proof accepted on-chain** | [`46bd5f7a…`](https://stellar.expert/explorer/testnet/tx/46bd5f7a9647faeb963cae27aeb0551b10b3c6328b0a98d645c7cfc1931cbc72) — `vault.claim_zk` → `verify_proof_embedded` → `true` → 60% paid (plan 5); also [`230cd067…`](https://stellar.expert/explorer/testnet/tx/230cd0673dcda130383cc68f856df837bb952479eed3ad794637ba0820a053d2) and [`d99e7d36…`](https://stellar.expert/explorer/testnet/tx/d99e7d363d8e99f1168717785f876f4bb7c07b2dfc8ff741590e6cdc1c2cd943) (plan 1, 60% + 40%) |
| **Invalid proof rejected on-chain** | [`57a9742c…`](https://stellar.expert/explorer/testnet/tx/57a9742c931521e25e320d953f3b435bc0090c2536b56cab0c7cb07fb778d22d) — **failed in ledger 6065502**: diagnostic events show `verify_proof_embedded` → `false` → `Error(Contract, #110)` InvalidProof. Sent with `keeper/tools/onchain-claim.mjs` (simulates with the valid proof for footprint/resources, submits the tampered one, because `stellar contract invoke` won't submit a transaction whose simulation fails). Also via `ctg zk invoke` with a tampered `public.json` → `CAATINGA_ZK_VERIFICATION_FAILED` | Record: `docs/evidence/zk-onchain-verdicts-20261209.txt`.
| Threat model | [`docs/zk-threat-model.md`](../zk-threat-model.md): what the proof guarantees and doesn't, trust assumptions, 47 threats (T1–T32 and P1–P15) with mitigation and evidence, residual privacy leaks |
| Automated invalid-proof test | `scripts/test-circuit.sh` (8 cases: leaked secret with attacker address, other heir's address, tampered root/bps/nullifier/recipient — witness does not exist); `contracts/vault` tests with real proofs: swapped recipient, inflated share, forged nullifier, **non-canonical nullifier (`n + r`)**, other plan, other heir's proof, replay |
| Reproducible deployment | [`README.md`](../../README.md#deploy-limpo-testnet) and `scripts/e2e-zk.sh` |
| Friction log | [`docs/friction-log.md`](../friction-log.md) |
| Experimental private amounts | Two more original circuits, `contracts/pool` (29 tests with real proofs), on-chain invalid proof `785e9be9…` (#414); [section below](#experimental-mode-private-amounts-shielded-pool) |

## Experimental mode: private amounts (shielded pool)

| | `note_withdraw` (heir) | `note_exit` (owner, estate, court) |
| --- | --- | --- |
| File | `circuits/note_withdraw/main.circom` | `circuits/note_exit/main.circom` |
| Non-linear constraints | 6,868 | 4,443 |
| Public signals | `note_root`, `released_root`, `denom`, `nullifier`, `recipient_hash` | `note_root`, `denom`, `plan_id`, `nullifier` |
| Private | `secret`, `sk`, `plan_id`, note path (depth 16), released-plan path (depth 8) | `secret`, `pk`, note path |
| Proves | The note `Poseidon(1, secret, plan_id, denom, Poseidon(3, sk))` is in a recent note tree **and** its plan is in the released tree | The note is in the tree and belongs to `plan_id`; the contract picks the payee from the plan's state |

- **The pool builds the trees on-chain** (`soroban-poseidon` 27.0.0 over the Poseidon host function), so the
  roots a proof refers to are the contract's own; the off-chain tool's roots match them in a test.
- **Leaked kit ≠ payout:** the kit has the note secrets but not `sk` (case "leaked kit, thief's spend key" in
  `scripts/test-pool-circuits.sh`, 17 cases).
- **Testnet, 2026-12-09** (`docs/evidence/pool-testnet-20261209-200241.txt`):
  - Valid withdrawal sponsored by the keeper to a fresh account:
    [`29e1bdf9…`](https://stellar.expert/explorer/testnet/tx/29e1bdf945fe663ead999eb761760a04fad9d19a7b913ba8891c7d26c53573aa).
  - **Invalid proof rejected on-chain:**
    [`785e9be9…`](https://stellar.expert/explorer/testnet/tx/785e9be906346fa9b248f88eefdb4485ec104f3042fd954e1a5b55b7999cbae7)
    failed in ledger 6166789 (`verify_proof_embedded` → `false` → `#414 InvalidProof`). The valid proof for the
    same note then paid:
    [`03e17878…`](https://stellar.expert/explorer/testnet/tx/03e178784c2a6c3adfbe74c23571afd3a4c97dd4b5954d04583e03b8efb8fca4).
  - Replay refused (#412), owner exit
    ([`8d2ad285…`](https://stellar.expert/explorer/testnet/tx/8d2ad28595d859269677053427136e5875d4608c917170125115e52b827e662d)),
    court freeze by a 2-of-3 account
    ([`02ee4e6f…`](https://stellar.expert/explorer/testnet/tx/02ee4e6f49bdf8eafa46367fa21557d639cc72c4194ea93f7a0a084369bd4df1))
    and clawback after the delay
    ([`248e500b…`](https://stellar.expert/explorer/testnet/tx/248e500b52f0b0223f4971d665315373fe51def657c05b700ab870cbf25241c2)).
- **What it does not hide:** the owner's transfer into the pool, and each withdrawal's denomination, payee and time.
  The anonymity set is only as large as the notes and released plans, which on testnet is small. See the threat
  model, "Shielded pool: private amounts".
- **Caatinga friction found on the way:** `ctg zk build --embed-vk` writes every circuit's key to
  `contracts/verifier/src/vk.rs` and overwrote the deployed v1 verifier's key (friction log #22, upstream issue #334).

## A bug our threat model found (and fixed)

The first `claim_zk` converted the nullifier with `Fr::from_u256`, which reduces modulo r, but used
the raw `U256` as the storage key. Since `nullifier + r` still fits in 256 bits, the same proof
verified twice under two different keys: a 40% heir could take 80%. Fixed by requiring canonical
nullifiers (`NonCanonicalNullifier`, #112), with a test reproducing the attack; the first testnet Vault was
upgraded with `ctg upgrade vault`, and the same attempt then failed with #112.

## Testnet run (`scripts/e2e-zk.sh`, plan 1)

Real lifecycle through the Trigger contract, then ZK claims — log in
[`docs/evidence/e2e-zk-v2-plan1.txt`](../evidence/e2e-zk-v2-plan1.txt):

| Step | Result |
| --- | --- |
| `create_plan` (only the root goes on-chain) | [`ebf9de02…`](https://stellar.expert/explorer/testnet/tx/ebf9de028cf1c3ec649306f2ba04b7c7299c1247b3b27f7106be0e6be981c4c1) |
| deposit 1,000 TUSDC | [`392f9376…`](https://stellar.expert/explorer/testnet/tx/392f937693f7fa503243bae8d5027f8023f7b984cb7b9962601ae4ed81349ab1) |
| `start_grace` too early | #305 TooEarly |
| `start_grace` / guardian confirms / `execute` | [`bd292bb7…`](https://stellar.expert/explorer/testnet/tx/bd292bb7d76d0ac2e4f5c60f23ed501ee5ae0120b9d14b4fb13ea35d738a1d44) / [`0d54aaee…`](https://stellar.expert/explorer/testnet/tx/0d54aaee2823f08914be33141a9ff0d778e97b5ad680b2cb6fa7c5e5ee2e4d1c) / [`1d38f5b9…`](https://stellar.expert/explorer/testnet/tx/1d38f5b90b9bcdb30441ca4ae41f6aef3137ac795b010a71e89c1533351d25bc) |
| attacker with heir 1's leaked secret tries to prove for their own address | impossible — no witness exists |
| tampered proof / replay / heir 2 without trustline | #110 / #109 / SAC #13 (nothing recorded) |
| heir 1 (sent by a third party) / heir 2 after trustline | 600 / 400 TUSDC |

A share that is never claimed does not stay locked: after the claim window `vault.sweep` sends it to
the estate account the guardians designated ([`29e6edec…`](https://stellar.expert/explorer/testnet/tx/29e6edec374630e13bf4b6bd30bf7cac4c6b984b136aa6d8d037cc24d2fb6d66)).

## Reproduce

```bash
npm install && cargo build --release --manifest-path tools/heir-tree/Cargo.toml
npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony
npx ctg estimate verify heir_membership --network testnet
npm run build && npx ctg deploy --network testnet --source <identity>
npm test                                   # circuit, contracts, tool, keeper
PLAN_ID=<next> scripts/e2e-zk.sh           # full lifecycle + ZK claims on testnet
npx ctg zk build note_withdraw --embed-vk --allow-dev-ceremony   # then move vk.rs to contracts/note_verifier (friction #22)
npx ctg zk build note_exit --embed-vk --allow-dev-ceremony       # then move vk.rs to contracts/exit_verifier
npm run test:pool                          # pool contract, tool, 17 circuit cases
PLAN_A=<next> scripts/demo-pool.sh         # deploy + full private-amounts round on testnet
```

## Limits (from the threat model)

Dev single-party ceremony (testnet only; mainnet needs `ctg zk import-ceremony`); share sums are not
verifiable on-chain (the Vault caps total payouts); if an heir loses the registered wallet the share
cannot be redirected after execution and only reaches the estate through `sweep` (recommend passkey smart wallets with guardian recovery); amount and address
become public at claim time.
