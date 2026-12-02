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

`circuits/heir_membership/main.circom` — 2,460 constraints, Groth16 over BLS12-381.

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
| **Valid proof accepted on-chain** | [`3883828f…`](https://stellar.expert/explorer/testnet/tx/3883828fba57fa1531565c77d6b30c2fd4a82cbeb0e6405fe9eaea1f19dea295) — `vault.claim_zk` → `verify_proof_embedded` → `true` → 60% paid (plan 2); also [`9f83d90a…`](https://stellar.expert/explorer/testnet/tx/9f83d90a11f9b98529975e709f5c24210657f30e45af1b77f6b63af871eca6bb) and [`e420c268…`](https://stellar.expert/explorer/testnet/tx/e420c26800238d27a83809a5280e669401329ed68654f5a2dc7dd029cac808ed) (plan 4, 60% + 40%) |
| **Invalid proof rejected on-chain** | [`7df3b668…`](https://stellar.expert/explorer/testnet/tx/7df3b668a6a39b2dcb32f09db5480625ec642ef474b7c0f6606f26e815171a41) — **failed in ledger 6030493**: diagnostic events show `verify_proof_embedded` → `false` → `Error(Contract, #110)` InvalidProof. Sent with `keeper/tools/onchain-claim.mjs` (simulates with the valid proof for footprint/resources, submits the tampered one, because `stellar contract invoke` won't submit a transaction whose simulation fails). Also via `ctg zk invoke` with a tampered `public.json` → `CAATINGA_ZK_VERIFICATION_FAILED` |
| Threat model | [`docs/zk-threat-model.md`](../zk-threat-model.md): what the proof guarantees and doesn't, trust assumptions, 27 threats with mitigation and evidence, residual privacy leaks |
| Automated invalid-proof test | `scripts/test-circuit.sh` (8 cases: leaked secret with attacker address, other heir's address, tampered root/bps/nullifier/recipient — witness does not exist); `contracts/vault` tests with real proofs: swapped recipient, inflated share, forged nullifier, **non-canonical nullifier (`n + r`)**, other plan, other heir's proof, replay |
| Reproducible deployment | [`README.md`](../../README.md#deploy-limpo-testnet) and `scripts/e2e-zk.sh` |
| Friction log | [`docs/friction-log.md`](../friction-log.md) |

## A bug our threat model found (and fixed)

The first `claim_zk` converted the nullifier with `Fr::from_u256`, which reduces modulo r, but used
the raw `U256` as the storage key. Since `nullifier + r` still fits in 256 bits, the same proof
verified twice under two different keys: a 40% heir could take 80%. Fixed by requiring canonical
nullifiers (`NonCanonicalNullifier`, #112), with a test reproducing the attack; the testnet Vault was
upgraded with `ctg upgrade vault` and the same attempt now fails with #112.

## Testnet run (`scripts/e2e-zk.sh`, plan 4)

Real lifecycle through the Trigger contract, then ZK claims — log in
[`docs/evidence/e2e-zk-plan4.txt`](../evidence/e2e-zk-plan4.txt):

| Step | Result |
| --- | --- |
| `create_plan` (only the root goes on-chain) | [`989d5df4…`](https://stellar.expert/explorer/testnet/tx/989d5df4fcf25ed048f000d2c2d8d270f48991176ff98e0ede23537982d53af4) |
| deposit 1,000 TUSDC | [`3c3dd485…`](https://stellar.expert/explorer/testnet/tx/3c3dd48555ac6bf9bde23b55f8818f1043da4ed2ad154c6fc2869a7f84755fed) |
| `start_grace` too early | #305 TooEarly |
| `start_grace` / guardian confirms / `execute` | [`fcd26dbd…`](https://stellar.expert/explorer/testnet/tx/fcd26dbd9d8b427abae40a749383d2fb1b56353e652c95992d7939937e01b98f) / [`4e3a6eac…`](https://stellar.expert/explorer/testnet/tx/4e3a6eac6da657c8654ca2df2dcfe6b422a674812a4a0133afcdcd38be4bb45d) / [`40f473eb…`](https://stellar.expert/explorer/testnet/tx/40f473ebad683ccdf4e985c1fbd06f67b724e165caff6b08b98b893217a6d2b2) |
| attacker with heir 1's leaked secret tries to prove for their own address | impossible — no witness exists |
| tampered proof / replay / heir 2 without trustline | #110 / #109 / SAC #13 (nothing recorded) |
| heir 1 (sent by a third party) / heir 2 after trustline | 600 / 400 TUSDC |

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
is stuck after execution (recommend passkey smart wallets with guardian recovery); amount and address
become public at claim time.
