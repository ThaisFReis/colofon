# Transaction costs

Measured on testnet on 01/12/2026, with Caatinga 3.14.0 and Stellar CLI 28.1.0. Values in stroops
(1 XLM = 10,000,000 stroops). The inclusion fee is 100 stroops on testnet; on mainnet the median
inclusion fee for Soroban was 200 stroops (`getFeeStats`, same date). The XLM price in
local currency is not included here: multiply by the day's rate.

Sources of the numbers:

- **Estimate before spending:** `ctg estimate deploy <contract>` and `ctg estimate verify`.
- **Fee actually charged:** `scripts/costs-from-horizon.py`, which reads from Horizon the `fee_charged` of
  each demo call (`scripts/e2e-zk.sh`, plan 4) and groups it by function.

## Deploy (`ctg estimate deploy`)

```bash
for c in verifier registry vault trigger; do
  npx ctg estimate deploy $c --network testnet --source heranca-titular
done
```

| Contract | WASM | Resource fee | Estimated total | XLM |
| --- | ---: | ---: | ---: | ---: |
| verifier | 8.3 KB | 52,639 | 52,739 | 0.0053 |
| registry | 11.0 KB | 63,864 | 63,964 | 0.0064 |
| vault | 16.8 KB | 96,675 | 96,775 | 0.0097 |
| trigger | 15.9 KB | 87,818 | 87,918 | 0.0088 |
| **Total** | | | **301,396** | **0.030** |

## Proof verification (`ctg estimate verify`)

```bash
npx ctg estimate verify heir_membership --network testnet
```

| Resource | Usage | Per-transaction limit | % |
| --- | ---: | ---: | ---: |
| CPU | 58.3 M instructions | 400 M | 14.6% |
| Memory | 294 KB | 40,960 KB | 0.7% |

The cost depends only on the number of public signals (5), not on the circuit size or the
tree depth.

## Lifecycle operations (fee charged)

| Who pays | Operation | Fee charged | XLM |
| --- | --- | ---: | ---: |
| Owner | `registry.create_plan` (includes `trigger.register`) | 4,986,134 | 0.499 |
| Owner | `vault.deposit` (creates the plan's balance and the Vault's balance in the SAC) | 1,588,825 | 0.159 |
| Keeper (anyone) | `trigger.start_grace` | 4,134 | 0.0004 |
| Guardian | `trigger.confirm_death` | 245,639 | 0.025 |
| Keeper (anyone) | `trigger.execute` (includes `vault.release`) | 6,467 | 0.0006 |
| Heir or relayer | `vault.claim_zk` (Groth16 proof + transfer) | 819,963 | 0.082 |
| Guardian | `trigger.propose_estate` | 1,803,478 | 0.180 |
| Guardian | `trigger.approve_estate` | 246,302 | 0.025 |
| Keeper (anyone) | `vault.claim_estate` | 9,845 | 0.0010 |
| Keeper (anyone) | `vault.sweep` | 9,849 | 0.0010 |
| Owner | `trigger.check_in` (the periodic sign of life) | 4,180 | 0.0004 |
| Owner | `registry.update_plan` | 6,428 | 0.0006 |
| Owner | `trigger.revoke` | 4,126 | 0.0004 |
| Owner | `vault.withdraw` | 9,024 | 0.0009 |
| Keeper (anyone) | `bump` on registry, trigger and vault (each) | 1,827 / 3,402 / 2,368 | 0.0002 / 0.0003 / 0.0002 |

Measured on 2026-12-07 on testnet (plan 16, created and revoked only for this measurement): `check_in` ×2,
`update_plan`, `revoke` and the three `bump`s; `withdraw` and the claims come from the earlier demo runs. Each
figure is the fee charged on the transaction (from Horizon through `scripts/costs-from-horizon.py`, median
over the calls seen), and it excludes the rent of new entries (none of these operations creates one). A
yearly check-in therefore costs the owner about 0.0004 XLM; the periodic cost of the plan is the keeper's `bump`,
a fraction of a thousandth of an XLM per contract per day.

Per plan, with 2 heirs and 2 guardians confirming: **≈ 0.87 XLM in total**, of which 0.66 is paid by
the owner, 0.05 by the guardians, 0.16 by the heirs and less than 0.001 by the keeper. With a
designated estate instead of heir proofs it is ≈ 0.91 XLM: the heirs pay nothing, and the guardians
pay 0.25 (confirmations plus designation).

Most of the cost of `create_plan`, `deposit` and `claim_zk` is **rent** for the new entries
(plan, balance, nullifier), paid upfront for 180 days, not processing.

## Rent for the contracts' code and instance

Measured on the first testnet deployment (smaller WASM files); the current ones are somewhat larger. For today's
prices, see "Quote of 2026-12-09" below.

Every entry on Soroban has a time to live (TTL); the network maximum is ~180 days. Renewing the code and
the instance of a contract costs in proportion to the WASM size:

| Contract | `bump` charged (renewal up to 180 days) | XLM |
| --- | ---: | ---: |
| registry | 370,569,043 | 37.06 |
| trigger | 331,843,121 | 33.18 |
| vault | 513,706,064 | 51.37 |

On testnet this came to ≈ 3.4–3.5 XLM per KB of WASM per 180 days; the rate varies with the size of
the network state (`rent_fee1_kb_soroban_state_size_*`), and mainnet uses other parameters (minimum
TTL of 120 days versus 7 on testnet). Measure again before mainnet.

**Design decision.** In the first version, any call renewed the code and the instance
when the TTL was below 30 days. In the plan 1 demo, the owner paid 33.9 XLM for a
`create_plan` and the admin paid 37 and 51 XLM in `ctg wire`. An heir claiming their share could pay
50 XLM without knowing why. The current version renews the code and the instance **only in `bump`**, which the
keeper calls; user calls renew only the entries of their own plan. The test
`bump_renews_vault_and_registry_ttls` ensures that a `deposit` does not renew the instance.

Protocol maintenance cost, at the measured prices: ≈ 122 XLM per 180-day renewal for the
three contracts (≈ 250 XLM per year), regardless of the number of plans. The verifier has no
`bump`, so the keeper renews it with the native `ExtendFootprintTtl` operation (the same as `stellar contract extend`)
when fewer than ≈ 30 days are left. Measured on testnet: extending the verifier from about 7 days to 3,000,000
ledgers (≈ 173 days) charged 330,209,845 stroops (33.02 XLM). Add it to the yearly figure above, ≈ 66 XLM a year.

### Quote of 2026-12-09 (testnet, protocol 30): higher than the figures above

`node keeper/tools/rent-quote.mjs` asks the network, by simulation only, what extending each entry to the maximum TTL
would cost today, and scales it to a full 180-day period. Nothing is signed or sent.

| Contract | Code (bytes) | Code, XLM per 180 days | Instance, XLM per 180 days |
| --- | ---: | ---: | ---: |
| verifier | 8,380 | 44.46 | 0.15 |
| registry | 11,320 | 56.64 | 0.23 |
| vault | 17,324 | 81.57 | 0.30 |
| trigger | 16,336 | 71.98 | 0.25 |
| **Total** | | **254.65** | **0.93** |

So the fixed cost of keeping the four contracts alive is **≈ 256 XLM per 180 days, ≈ 518 XLM a year, ≈ 43 XLM a month**
at today's testnet prices, against ≈ 316 XLM a year measured earlier. Code is ≈ 4.5–5.4 XLM per KB per 180 days,
instances ≈ 0.8: the instance storage is negligible and the code is the whole bill. Testnet prices move with the size
of the network state; mainnet has its own parameters and was not measured.

**Smaller WASM barely helps.** Removing every `///` doc comment from the contracts shrinks the four files from 52,986
to 45,162 bytes (−14.8%): the comments end up in the `contractspecv0` section, 36–41% of the registry, trigger and
vault files. But a simulated upload of each file is only 1.2–2.7% cheaper (for example vault 3.178 → 3.104 XLM, a
fresh copy of the current file against the version without comments; `node keeper/tools/upload-quote.mjs <files>`).
The rent of code follows the executable part, not the bytes of the interface description. The release profile
already uses `opt-level = "z"`, LTO, one codegen unit, `panic = "abort"` and stripped symbols, and `stellar contract
optimize` finds nothing left to remove. Not deployed: an upgrade costs fees and a new code entry for a 2–3% saving.

**What would actually lower the bill** (none of it done; each needs a decision):

- **Fewer contracts.** The code is the bill, so two contracts instead of four would cost roughly half. It conflicts
  with the multi-contract design this project is judged on.
- **Let unused code expire and restore it on demand.** An archived entry is restored for the network's minimum TTL
  (120,960 ledgers ≈ 7 days on testnet), about 4% of a 180-day extension. With rare activity this cuts the fixed
  cost; with activity every week it saves nothing, because the code must stay live anyway. Not tested: an entry can
  only be archived after its TTL runs out, so this needs weeks on testnet.
- **Charge for it.** The fixed cost per plan falls as plans grow (≈ 0.04 XLM a month per plan at 1,000 plans); a
  small fee at `create_plan` could fund the keeper's renewals. This is a business and legal decision.

> **Note for the keeper:** a call that only extends the TTL writes no data, and
> `stellar contract invoke` only simulates by default in that case. Use `--send=yes`.

## Shielded pool (testnet, 2026-12-09)

Fees charged in the run recorded in `docs/evidence/pool-testnet-20261209-200241.txt` (read from Horizon), and CPU
instructions from the RPC diagnostics of each transaction. Same network conditions as the 2026-12-09 rent quote
above, so these deploy figures are not comparable with the 2026-12-01 table at the top.

| Who pays | Operation | Fee charged | XLM | CPU |
| --- | --- | ---: | ---: | ---: |
| Deployer | Upload + create `note_verifier` (8.3 KB) | 14,856,156 | 1.486 | |
| Deployer | Upload + create `exit_verifier` (8.2 KB) | 14,807,954 | 1.481 | |
| Deployer | Upload + create `pool` (45.4 KB) | 69,628,601 | 6.963 | |
| Owner | `pool.deposit`, 1 note | 6,460,538 | 0.646 | 34.9 M |
| Owner | `pool.deposit`, 2 notes | 7,364,380 | 0.736 | 68.5 M |
| Owner | `pool.deposit`, 1 note, into a tree that already had notes | 1,142,870 | 0.114 | 34.9 M |
| Keeper (anyone) | `pool.mark_released`, first plan | 8,689,873 | 0.869 | 21.9 M |
| Keeper (anyone) | `pool.mark_released`, next plan | 1,864,542 | 0.186 | 21.9 M |
| Keeper (sponsoring the heir) | `pool.withdraw` | 810,006 | 0.081 | 59.9 M |
| Keeper | `pool.withdraw` with a tampered proof, failed on the ledger | 29,348 | 0.003 | 59.4 M |
| Owner | `pool.exit` | 811,350 | 0.081 | 57.0 M |
| Compliance (2 of 3) | `pool.freeze_plan` | 1,244,618 | 0.124 | 19.2 M |
| Compliance (2 of 3) | `pool.clawback` | 810,849 | 0.081 | 55.9 M |

The first write to a tree or to the released tree pays for creating its persistent entries; later writes pay much
less. Each inserted note costs about 35 M instructions (16 Poseidon hashes on-chain), so a deposit is capped at 8
notes per call, well under the 400 M limit. The heir pays nothing: the keeper's budget covers the withdrawal.

`ctg estimate verify` for the pool circuits (fitted to the public-signal count only):

| Circuit | Public signals | CPU | Memory |
| --- | ---: | ---: | ---: |
| `note_withdraw` | 5 | 58.3 M (14.6%) | 294 KB |
| `note_exit` | 4 | 54.7 M (13.7%) | 294 KB |

The measured `withdraw` (59.9 M) is the verification plus the root lookups, the nullifier write and the transfer.

## Reproduce

```bash
PLAN_ID=<next id> scripts/e2e-zk.sh
python3 -I scripts/costs-from-horizon.py \
  $(stellar keys address heranca-titular) $(stellar keys address heranca-keeper) \
  $(stellar keys address heranca-guardiao1) $(stellar keys address heranca-guardiao3) \
  $(stellar keys address <account of heir 2 created by the demo>)
```

Shielded pool: `PLAN_A=<next id> scripts/demo-pool.sh`; the transaction list and CPU figures in the evidence file
were read back from Horizon and the RPC (`getTransaction`, `core_metrics.cpu_insn`).
