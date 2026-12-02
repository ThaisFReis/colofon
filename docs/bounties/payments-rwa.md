# Payments & Real-World Assets — stablecoin inheritance that works with probate in Brazil

**Bounty:** Caatinga Bounties · Payments & Real-World Assets (200 USDC)
**Repository:** [github.com/ThaisFReis/heranca-stellar](https://github.com/ThaisFReis/heranca-stellar) · **Video:** `<VIDEO_URL>`

## The problem (Latin America)

Latin Americans increasingly keep savings in dollar stablecoins, often in self-custody. In Brazil,
crypto is part of the estate like any other asset, but without the private key nobody can recover
it — not the judge, not the family. The court-appointed "digital executor" created by the STJ in 2025
(REsp 2.124.424/SP) only reaches what is on accessible devices. Meanwhile, ITCMD (inheritance tax) is
due on the value at the date of death, and probate takes months.

## What we built

A non-custodial inheritance vault for Stellar assets. The owner deposits USDC (here, a test asset);
if they stop checking in, a grace period opens, guardians confirm the death, and the Vault pays:

- **the estate account** (executor + heirs) — the default, so the money stays stable in USDC and
  goes through probate instead of around it; or
- **each heir directly**, with a zero-knowledge proof, at the address the owner registered.

It is designed to work **inside** Brazilian succession law (see the compliance document), not to
promise "inheritance without lawyers".

## Rules → evidence

| Rule | Evidence |
| --- | --- |
| At least one Stellar asset integrated with a Soroban contract | Test asset **TUSDC** (classic asset issued by `heranca-emissor`) used through its Stellar Asset Contract [`CCXRUYQF…QUSJ73`](https://stellar.expert/explorer/testnet/contract/CCXRUYQF4IL4UUKYSGI5AGSEEALQACUMGLXYI2BVV3HTPWX7EJQUSJ73); the Vault moves it with `token.transfer`. The flags of Circle's real USDC on Stellar were checked on mainnet (`auth_revocable = true`, `auth_clawback_enabled = false`) and drive the risk analysis |
| End-to-end financial transaction on testnet | **ZK mode (plan 4):** deposit 1,000 TUSDC [`3c3dd485…`](https://stellar.expert/explorer/testnet/tx/3c3dd48555ac6bf9bde23b55f8818f1043da4ed2ad154c6fc2869a7f84755fed) → release by the Trigger [`40f473eb…`](https://stellar.expert/explorer/testnet/tx/40f473ebad683ccdf4e985c1fbd06f67b724e165caff6b08b98b893217a6d2b2) → heir 1 receives 600 [`9f83d90a…`](https://stellar.expert/explorer/testnet/tx/9f83d90a11f9b98529975e709f5c24210657f30e45af1b77f6b63af871eca6bb) → heir 2 receives 400 [`e420c268…`](https://stellar.expert/explorer/testnet/tx/e420c26800238d27a83809a5280e669401329ed68654f5a2dc7dd029cac808ed). **Estate mode (plan 5):** deposit [`648ac7bc…`](https://stellar.expert/explorer/testnet/tx/648ac7bc967e628b3188e793cb62b62a5897563b4adabedad5d3531f25865404) → release [`75c704b9…`](https://stellar.expert/explorer/testnet/tx/75c704b92fb8903b7be391fb45f0ae21b3a6723419d53a537bc68a6fddc56b72) → 100 TUSDC to the estate account [`4ff4d3c9…`](https://stellar.expert/explorer/testnet/tx/4ff4d3c974f57c62c1d6be887f7fe8e24d72c1d7da0aa5bc99e0d78f97765b09) |
| Failed payments and partial states handled | See table below |
| Transaction costs with `ctg estimate` | [`docs/costs.md`](../costs.md): `ctg estimate deploy` for each contract (0.029 XLM total), `ctg estimate verify` (14.6% of the instruction limit) and **fees actually charged** for every lifecycle call, read from Horizon (`scripts/costs-from-horizon.py`): ≈ 0.78 XLM per plan in total |
| Caatinga for deployment and operations | `ctg deploy`/`wire`/`upgrade`/`status`/`smoke`/`generate`; every call in the scripts goes through `ctg invoke`/`ctg read` with IDs from `caatinga.artifacts.json` |
| No real funds | Testnet only; TUSDC is our own test asset |

## Failed payments and partial states

| Scenario | Behaviour | Evidence |
| --- | --- | --- |
| Heir has no trustline for the asset | The SAC refuses the transfer (#13); the **whole transaction reverts**: no nullifier, no `paid` recorded; the heir adds the trustline and claims again | testnet (plan 4 run); test `failed_payout_reverts_atomically` |
| Only one heir claimed | Partial state visible in `vault.plan_state` (`paid` < `frozen`); the others claim whenever they want | `partial_claim_leaves_the_rest_claimable` |
| Same claim sent twice | `NullifierUsed` (#109), never pays twice | testnet; `replayed_proof_is_rejected` |
| Claim before the plan is released | `NotReleased` (#107) | `claim_before_release_is_rejected` |
| Owner tries to withdraw after release | `AlreadyReleased` (#106) | `vault_refuses_withdraw_after_execution` |
| Owner cancels during the grace period | Plan back to Active (or Revoked); owner withdraws the full balance | `check_in_during_grace_cancels_and_clears_confirmations`, `revoke_lets_the_owner_withdraw_and_blocks_execution` |
| Estate already paid | `NothingToClaim` (#115) | `estate_mode_pays_the_estate_account_and_disables_zk` |
| Payouts would exceed the deposit | Capped: `paid` never exceeds `frozen` (`SharesExceeded`) | contract invariant |
| Issuer freezes the Vault (USDC is `auth_revocable`) | Claims revert until the issuer unfreezes; no loss (no clawback) | [`docs/zk-threat-model.md`](../zk-threat-model.md) T21–T23 |
| RPC down during the process | The keeper retries with backoff and resumes | [`keeper/README.md`](../../keeper/README.md) |

## Compliance and risk assumptions

[`docs/compliance.md`](../compliance.md) — research with sources, not legal advice:

- **Brazil:** probate is still required (saisine, art. 1.784 CC; forced heirship of 50%); the plan is
  a **unilateral, revocable** act to stay clear of art. 426 CC (no contracts over a living person's
  estate); direct payouts only as an exception (testament form rules); ITCMD progressive (EC 132/2023,
  8% cap by Senate Resolution 9/1992) — the report gives estimates, never final values; Central Bank
  VASP rules (Law 14.478/2022, BCB Res. 519–521/2025) — the design keeps no keys over funds, charges
  no fee on custody and **does no BRL conversion in-app**.
- **US:** non-resident estate tax (US$60k filing threshold) and the open question of crypto/USDC
  situs; RUFADAA; the plan is not a will; never put keys or secrets in a will, since probate filings
  become public records — our recipient-bound leaves make a leaked heir secret useless.

## Reproduce

```bash
npm install && npm run build
npx ctg deploy --network testnet --source <identity>
PLAN_ID=<next> scripts/e2e-zk.sh        # creates accounts + TUSDC, full lifecycle, ZK payouts, failure cases
scripts/demo-keeper.sh                  # estate mode, automated by the keeper (see keeper/README.md)
python3 -I scripts/costs-from-horizon.py <accounts…>
```
