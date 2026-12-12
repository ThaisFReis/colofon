# Payments & Real-World Assets — stablecoin inheritance that works with probate in Brazil

> **Archived. Not part of the Zero-Knowledge & Privacy submission.** Colofon is submitted to that track only
> ([`zk-privacy.md`](../../bounties/zk-privacy.md)). This page is kept as written for reference; its `<VIDEO_URL>`
> placeholders are intentionally left unresolved because no video exists for this track.

**Bounty:** Caatinga Bounties · Payments & Real-World Assets (200 USDC)
**Repository:** [github.com/ThaisFReis/colofon](https://github.com/ThaisFReis/colofon) · **Video:** `<VIDEO_URL>`

## The problem (Latin America)

Latin Americans increasingly keep savings in dollar stablecoins, often in self-custody. In Brazil,
crypto is part of the estate like any other asset, but without the private key nobody can recover
it — not the judge, not the family. The court-appointed "digital executor" created by the STJ in 2025
(REsp 2.124.424/SP) only reaches what is on accessible devices. Meanwhile, ITCMD (inheritance tax) is
due on the value at the date of death, and probate takes months.

## What we built

An inheritance vault for Stellar assets, with no team key over the funds in daily use (on testnet a single admin can still upgrade the contracts: see `docs/keys.md`). The owner deposits USDC (here, a test asset);
if they stop checking in, a grace period opens, guardians confirm the death, and the Vault pays:

- **the estate account** (executor + heirs) — the default, so the money stays stable in USDC and
  goes through probate instead of around it. The executor is only appointed after the death, so the
  guardians designate the account then (hash of the appointing document on-chain, contest window); or
- **each heir directly**, with a zero-knowledge proof, at the address the owner registered.
  Shares nobody claims within the window are swept to the designated estate account.

It is designed to work **inside** Brazilian succession law (see the compliance document), not to
promise "inheritance without lawyers".

## Rules → evidence

| Rule | Evidence |
| --- | --- |
| At least one Stellar asset integrated with a Soroban contract | Test asset **TUSDC** (classic asset issued by `heranca-emissor`) used through its Stellar Asset Contract [`CCXRUYQF…QUSJ73`](https://stellar.expert/explorer/testnet/contract/CCXRUYQF4IL4UUKYSGI5AGSEEALQACUMGLXYI2BVV3HTPWX7EJQUSJ73); the Vault moves it with `token.transfer`. The flags of Circle's real USDC on Stellar were checked on mainnet (`auth_revocable = true`, `auth_clawback_enabled = false`) and drive the risk analysis |
| End-to-end financial transaction on testnet | **Heir plan (plan 1):** deposit 1,000 TUSDC [`392f9376…`](https://stellar.expert/explorer/testnet/tx/392f937693f7fa503243bae8d5027f8023f7b984cb7b9962601ae4ed81349ab1) → release by the Trigger [`1d38f5b9…`](https://stellar.expert/explorer/testnet/tx/1d38f5b90b9bcdb30441ca4ae41f6aef3137ac795b010a71e89c1533351d25bc) → heir 1 receives 600 [`230cd067…`](https://stellar.expert/explorer/testnet/tx/230cd0673dcda130383cc68f856df837bb952479eed3ad794637ba0820a053d2) → heir 2 receives 400 [`d99e7d36…`](https://stellar.expert/explorer/testnet/tx/d99e7d363d8e99f1168717785f876f4bb7c07b2dfc8ff741590e6cdc1c2cd943). **Designated estate (plan 2):** deposit [`86b29b14…`](https://stellar.expert/explorer/testnet/tx/86b29b14e87964de58af2c0959f9e6ad4420406e66d0dbb15b2016e3da71991a) → release [`64b5434f…`](https://stellar.expert/explorer/testnet/tx/64b5434f378bac271fc64ab5860f9e4dd4ecdb43afd3dc9cd362e9639dfc1bc5) → guardians propose [`1bada671…`](https://stellar.expert/explorer/testnet/tx/1bada67173a9c09b2292a4e963483c4ad1e44a6289fd1f75da382fb4ea55515e) and approve [`29ac95bf…`](https://stellar.expert/explorer/testnet/tx/29ac95bfef4f55fa329fc040dca835aa3779e4cbcada7c6023eb4f2f3ba959cc) the estate account → 100 TUSDC paid to it [`4c6c0e5f…`](https://stellar.expert/explorer/testnet/tx/4c6c0e5f3dbc9422cae0ee8bf0679ccd671f54d1e46af5546277e2839ce1e8c6). **Unclaimed shares (plan 4):** the keeper sweeps 100 TUSDC to the estate account [`29e6edec…`](https://stellar.expert/explorer/testnet/tx/29e6edec374630e13bf4b6bd30bf7cac4c6b984b136aa6d8d037cc24d2fb6d66) |
| Off-ramp for the estate (extra) | The estate account withdraws through Stellar's test anchor (SEP-10 + SEP-24): 14 testnet XLM, status `completed`, payment [`5d4972bb…`](https://stellar.expert/explorer/testnet/tx/5d4972bb9a487f20982e991d51948c17d7231e5950a0294e308a931854c61d28) ([log](../../evidence/anchor-withdraw.txt)). It is a script outside the app, with XLM rather than TUSDC (the anchor does not know our test asset), and the fiat leg is simulated |
| Failed payments and partial states handled | See table below |
| Transaction costs with `ctg estimate` | [`docs/costs.md`](../../costs.md): `ctg estimate deploy` for each contract (0.029 XLM total), `ctg estimate verify` (14.6% of the instruction limit) and **fees actually charged** for every lifecycle call, read from Horizon (`scripts/costs-from-horizon.py`): ≈ 0.87 XLM per plan in total |
| Caatinga for deployment and operations | `ctg deploy`/`wire`/`upgrade`/`status`/`smoke`/`generate`; every call in the scripts goes through `ctg invoke`/`ctg read` with IDs from `caatinga.artifacts.json` |
| No real funds | Testnet only; TUSDC is our own test asset |

## Failed payments and partial states

| Scenario | Behaviour | Evidence |
| --- | --- | --- |
| Heir has no trustline for the asset | The SAC refuses the transfer (#13); the **whole transaction reverts**: no nullifier, no `paid` recorded; the heir adds the trustline and claims again | testnet (plan 1 run); test `failed_payout_reverts_atomically` |
| Only one heir claimed | Partial state visible in `vault.plan_state` (`paid` < `frozen`); the others claim whenever they want | `partial_claim_leaves_the_rest_claimable` |
| Same claim sent twice | `NullifierUsed` (#109), never pays twice | testnet; `replayed_proof_is_rejected` |
| Claim before the plan is released | `NotReleased` (#107) | `claim_before_release_is_rejected` |
| Owner tries to withdraw after release | `AlreadyReleased` (#106) | `vault_refuses_withdraw_after_execution` |
| Owner cancels during the grace period | Plan back to Active (or Revoked); owner withdraws the full balance | `check_in_during_grace_cancels_and_clears_confirmations`, `revoke_lets_the_owner_withdraw_and_blocks_execution` |
| Estate already paid | `NothingToClaim` (#115) | `estate_mode_pays_the_estate_account_and_disables_zk` |
| Estate account not designated yet | `EstateNotReady` (#116); the balance stays in the Vault | `estate_not_ready_before_window_or_without_threshold` |
| A guardian swaps the proposed account | The other guardian's approval names the account, so it fails with `ProposalMismatch` (#312) | `approval_does_not_carry_over_to_a_swapped_proposal` |
| Heir never claims | After the window anyone calls `sweep`; later claims get `ClaimWindowClosed` (#117) | testnet (plan 4); `claim_zk_after_sweep_is_rejected` |
| Payouts would exceed the deposit | Capped: `paid` never exceeds `frozen` (`SharesExceeded`) | contract invariant |
| Issuer freezes the Vault (USDC is `auth_revocable`) | Claims revert until the issuer unfreezes; no loss (no clawback) | [`docs/zk-threat-model.md`](../../zk-threat-model.md) T21–T23 |
| RPC down during the process | The keeper retries with backoff and resumes | [`keeper/README.md`](../../../keeper/README.md) |

## Compliance and risk assumptions

[`docs/compliance.md`](../../compliance.md) — research with sources, not legal advice:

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
scripts/demo-keeper.sh                  # designated estate, automated by the keeper (see keeper/README.md)
scripts/demo-sweep.sh                   # unclaimed shares swept to the estate
python3 -I scripts/costs-from-horizon.py <accounts…>
cd keeper && SOURCE_SECRET=S... node tools/anchor-withdraw.mjs   # form filled in the browser
```
