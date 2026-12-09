# Zero-Knowledge & Privacy — private heir claims for a crypto inheritance protocol

**Bounty:** Caatinga Bounties · Zero-Knowledge & Privacy (350 USDC)
**Repository:** [github.com/ThaisFReis/heranca-stellar](https://github.com/ThaisFReis/heranca-stellar) · **Video:** `<VIDEO_URL>`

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
| Threat model | [`docs/zk-threat-model.md`](../zk-threat-model.md): what the proof guarantees and doesn't, trust assumptions, 27 threats with mitigation and evidence, residual privacy leaks |
| Automated invalid-proof test | `scripts/test-circuit.sh` (8 cases: leaked secret with attacker address, other heir's address, tampered root/bps/nullifier/recipient — witness does not exist); `contracts/vault` tests with real proofs: swapped recipient, inflated share, forged nullifier, **non-canonical nullifier (`n + r`)**, other plan, other heir's proof, replay |
| Reproducible deployment | [`README.md`](../../README.md#deploy-limpo-testnet) and `scripts/e2e-zk.sh` |
| Friction log | [`docs/friction-log.md`](../friction-log.md) |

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
```

## Limits (from the threat model)

Dev single-party ceremony (testnet only; mainnet needs `ctg zk import-ceremony`); share sums are not
verifiable on-chain (the Vault caps total payouts); if an heir loses the registered wallet the share
cannot be redirected after execution and only reaches the estate through `sweep` (recommend passkey smart wallets with guardian recovery); amount and address
become public at claim time.
