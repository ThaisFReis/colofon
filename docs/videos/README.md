# Videos (max. 3:00 each)

One video per bounty. Narration in Portuguese (pt-BR, ~400 words, at about 150 per minute), with
**English subtitles**, because the bounty texts on GrantFox are in English. In the scripts, each
narration line is followed by its English subtitle line (marked *EN*).

| Video | Script | Demo used |
| --- | --- | --- |
| Zero-Knowledge & Privacy | [`zk.md`](zk.md) | `scripts/e2e-zk.sh`, `keeper/tools/onchain-claim.mjs`, `scripts/test-circuit.sh` |
| Multi-Contract & Composable DeFi | [`multi-contract.md`](multi-contract.md) | `ctg deploy`/`wire`/`status`/`smoke`, Trigger tests, `scripts/e2e-zk.sh` |
| Payments & Real-World Assets | [`payments.md`](payments.md) | `scripts/e2e-zk.sh`, `scripts/demo-keeper.sh`, `docs/costs.md` |
| Backend, Automation & Agents | [`backend.md`](backend.md) | `scripts/flaky-rpc.mjs` + keeper + `scripts/demo-keeper.sh` |
| Shared: the heir in the app | [`heir-app.md`](heir-app.md) | the app + keeper with the sponsor on |

## Common opening (0:00–0:20)

All four videos open with the same problem, so that anyone watching more than one recognizes the
project:

> Quando alguém que guarda a própria cripto morre, a chave vai junto.\
> *EN: When someone who holds their own crypto dies, the key goes with them.*
>
> Nem o juiz recupera.\
> *EN: Not even a judge can recover it.*
>
> Este é um protocolo de herança na Stellar: se o titular para de dar sinais de vida, abre-se uma carência\
> *EN: This is an inheritance protocol on Stellar: if the owner stops giving signs of life, a grace period opens*
>
> em que ele ainda pode cancelar; depois, a maioria dos guardiões confirma, e o cofre paga o espólio ou os herdeiros.\
> *EN: in which they can still cancel; then a majority of guardians confirms, and the vault pays the estate or the heirs.*

**Screen:** large sentence "Without the key, not even a judge can recover it." → four-box diagram
(Registry, Trigger, Vault, Verifier) from `docs/architecture.md`.

## Before recording (applies to all)

- [ ] Terminal with font ≥ 18 pt, dark theme, 1920×1080; hide the long prompt (`PS1='$ '`).
- [ ] `npm test` passing and `npx ctg status --network testnet --strict` exiting with 0.
- [ ] Run each demo once without recording. The second, recorded run uses a new `PLAN_ID`.
- [ ] Never show `.demo/`, `circuits/**/input.json`, `stellar keys show` or variables containing `SECRET`.
- [ ] Open ahead of time the stellar.expert tabs cited in each script.
- [ ] Record the terminal blocks separately and speed them up in editing; the narration sets the timing.
- [ ] Time the narration out loud. If it goes past 2:50, cut the block marked as "cut".
