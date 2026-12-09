# Compliance and risk assumptions

Version of 04/12/2026, for testnet. This document summarizes legal research with sources; **it is not
a legal opinion**. The points in the section "Only a lawyer can settle" need legal advice in Brazil and the US
before any use with real money.

## Product assumptions

1. **It does not replace a will or the probate inventory (inventário).** The protocol solves access (the key) and prepares the
   inventory. The inheritance remains subject to each country's succession law.
2. **Unilateral and revocable act.** The plan is declared by the owner alone, who can change or
   cancel it while it is active. The heirs do not sign or accept anything during the owner's lifetime.
3. **Estate account (conta do espólio) by default.** Released funds go to an account controlled by the
   estate administrator (inventariante) in Brazil or the executor in the US, and by the heirs. Because
   that person is only appointed after the death, the guardians designate the account then (see
   "Designation after death"). A revocable living trust can be fixed in advance. Direct distribution is
   the exception, and unclaimed shares go to the estate account.
4. **No custody in daily operation, with one open exception.** No team member holds a key over the
   funds in normal use, chooses guardians or charges a fee on the amount held. Maintenance functions
   (`start_grace`, `execute`, `bump`) can be called by anyone. **Exception (testnet today):** a single
   admin key (`heranca-titular`) can `upgrade` the code of every contract, including code that releases
   funds. While that holds, the product must not be called "non-custodial" without this sentence. See
   `docs/keys.md`, "Contract admin", for the controls required before mainnet. **Second exception
   (shielded pool only):** the `compliance` role can freeze plans and notes and, after a delay, claw a
   frozen note back to the account named in a court order (see "Court orders in the shielded pool").
5. **No conversion to reais inside the app.** The heir cashes out in local currency at an
   authorized provider of their choice. The app shows options; it does not act as an intermediary.
6. **Testnet.** Test assets only. No real funds.

## Designation after death

| Element | What it is | What it is not |
| --- | --- | --- |
| Who designates | The owner's guardians, by the plan's quorum, only after execution | A court. The contracts do not know whether anyone was appointed |
| Document hash | SHA-256 of the document that gives authority over the account (termo de compromisso de inventariante, BR; letters testamentary, US). The file never goes on-chain | A verification. Nothing checks the file's content, authenticity or that it names that account; anyone holding a copy can compare the hash |
| Contest window | Any guardian can drop the proposal before it is final | A remedy for heirs, who have no on-chain role. Their remedy is in court, against persons, not against the transaction |
| Finality | After the window the account cannot be changed | Reversible by a later court order |

Consequences:

- **Colluding guardians** who reach the quorum, with nobody contesting, can name their own account. The
  owner should choose guardians who are not all interested in the estate; for mainnet, consider
  requiring the estate administrator's own signature.
- **Timing.** The appointment can take weeks. The funds wait in the Vault; nothing expires for estate plans.
- **Unclaimed shares** (direct distribution) go to the estate account after the claim window, so they
  enter the probate inventory instead of staying locked. An heir who missed the window must then claim
  from the estate. The window should be long enough for that not to be a trap.

## Court orders in the shielded pool

The shielded pool (`contracts/pool`, private amounts) has a `compliance` role so that a court order can be
obeyed: a freeze during a contested inventory (partilha contestada), an attachment (penhora), or an order to pay
into a court account (conta judicial). The v1 Vault has no such role; adding one would change a deployed interface,
so it stays on the roadmap, and plans that may need it should use the pool.

| Element | How it works |
| --- | --- |
| Who signs | A `compliance` account set in the pool's constructor, separate from `admin` (who can upgrade). On testnet it is a Stellar account with three signers and threshold 2. For mainnet, identified signers (for example the operator's legal officer and outside counsel) |
| What is recorded | Every call carries `order_hash`, the SHA-256 of the order document, and emits a public `court_order` event. The document never goes on-chain. Nothing checks that the hash matches a real order: it is a public commitment that anyone holding a copy can compare |
| Freeze | Immediate and reversible (`unfreeze_*`, with a new `order_hash`). The whole pool (`pause`), a plan, or one note. Freezing a plan does not stop the others: their heirs rebuild proofs against the new root |
| Clawback | Only for a plan or note already frozen, and only after `clawback_delay` has passed since the freeze. The delay (120 s on testnet) is meant to be days on mainnet, so that the order can be challenged in court before the money moves. Pays the account named in the order and spends the note for good |
| What the court must provide | To freeze a plan: only the plan id. To freeze or claw back a note: the note's secret, which reaches the court through the sealed list the owner left with the executor. The pool cannot find anyone's notes by itself |

Recorded on testnet on 2026-12-09 (`docs/evidence/pool-testnet-20261209-200241.txt`): the 2-of-3 account froze a
plan, a proof the heir had built before the freeze was refused, and after the delay the note was clawed back to a
court account. The refusal of a clawback *before* the delay is covered by the contract test only.

**Risks this role adds** (also in `docs/zk-threat-model.md`, P8): the signers can freeze any plan without a real
order, and together with the executor (who holds the note secrets) they can move notes through a clawback. The
public event, the delay and the separation from `admin` make abuse visible and contestable; they do not prevent
it. While this role exists, the pool is not "non-custodial" in the strict sense.

## Brazil

### Succession

| Topic | Status | Consequence for the product |
| --- | --- | --- |
| Saisine (CC art. 1.784) and 50% forced heirship share (legítima) (arts. 1.845–1.846) | Confirmed | The inheritance passes to the heirs at death and must go through the probate inventory. The `heir-tree` command-line tool warns when the forced heirs it is given get less than half of the plan; it cannot see the rest of the estate |
| **Ban on succession pacts (pacto sucessório) (CC art. 426)**: "the inheritance of a living person cannot be the object of a contract" | Confirmed; scope debated in legal scholarship | Hence assumption 2: the plan is a unilateral and revocable declaration, with no acceptance by the heirs |
| **Form of the will** (arts. 1.857 and 1.862) | Confirmed | Paying the heirs directly according to the plan may be read as a last-will disposition without legal form. Direct distribution only with a public will (testamento público) that provides for it, or after a formal partition (formal de partilha) or a court-approved settlement (acordo homologado) |
| Collation and advance on the forced heirship share (colação, adiantamento de legítima) (arts. 544, 2.002) | Confirmed in a secondary source | Unequal payments go into the report so the partition (partilha) can account for them |
| Estate debts before the partition | Not verified in the text of the law | Another reason for the estate account to be the default |
| Digital estate administrator (inventariante digital) (STJ, REsp 2.124.424/SP, 3rd Panel, 09/09/2025) | Confirmed | It concerns devices, not wallets. The protocol does not replace the court decision; the report serves as evidence |
| Civil Code reform (PL 4/2025) | Pending in the Senate (last action found: 30/06/2026) | Do not rely on it. The whitepaper should stop citing it as "support" |

### Taxes

| Topic | Status |
| --- | --- |
| ITCMD (state inheritance and gift tax) | Progressive rates required by EC 132/2023; 8% cap under Senate Resolution 9/1992; LC 227/2026 sets general rules without fixing rates. States are still adapting their laws. Jurisdiction may belong to the state where the probate inventory runs, not only the state of domicile. **The report gives an estimate with caveats, never a final amount** |
| Income tax (IR) on transfer | Art. 23 of Law 9.532/1997 allows market value or the value declared in the tax return. The STJ (2nd Panel, Oct/2025) ruled out individual income tax (IRPF) on transfer at historical cost, in a case involving fund shares; applying it to crypto is an analogy |
| DeCripto (IN RFB 2.291/2025) | Monthly reporting since 01/07/2026 by exchanges, including foreign ones operating in Brazil. It does not bind the vault owner; the owner still declares it in their income tax return |

### Virtual asset service provider (Central Bank)

- Law 14.478/2022 (art. 5) and BCB Res. 520/2025 (art. 4) cover anyone who performs, **on behalf of
  third parties**, exchange, transfer, custody or administration of virtual assets or of
  instruments that give control over them.
- No rule found excludes software, self-custody, decentralized protocols or smart
  contracts. Res. 520 defines smart contract and mentions decentralized finance and
  self-custody, but creates no exception.
- Resolutions 519, 520 and 521 have been in force since 02/02/2026. The 270-day deadline for those already
  operating to apply for authorization ended around 30/10/2026. A new project has no transition period, and the
  provider must have its headquarters and management in Brazil.
- In September 2026 the BCB proposed reporting to Coaf transfers of US$ 10 thousand or more to and from
  self-custodied wallets (Voto BCB 107/2026).

**Reading:** with assumption 5 and **without** the admin exception in assumption 4, the argument that the project
falls outside the rule would be defensible, but no BCB statement confirms it. With a single admin that can
replace the code that moves funds, the argument does not hold today: it depends on the mainnet controls
(multisig without the team as sole signer, timelock, or frozen contracts). What increases the risk, and how the product responds:

| Factor | Risk | Design response |
| --- | --- | --- |
| Conversion to reais via an anchor | High (exchange and foreign exchange, Res. 521) | Outside the app; the heir uses an authorized provider on their own. `keeper/tools/anchor-withdraw.mjs` is a testnet demonstration against Stellar's test anchor, not a service |
| Admin key with upgrade | High (control of an instrument) | Testnet: single admin, documented. Mainnet: multisig with a timelock, without the team as sole signer, or immutable contracts |
| Keeper operated by the team | Medium | Public functions; anyone can run the keeper (open source) |
| Fee on the amount held | Medium | Do not charge on the amount held in custody |
| Guardians appointed by the team | Medium | The owner chooses; the team cannot be a guardian |
| Front end that builds the transaction | Low to medium | Open source, no session keys; the contract can be used by other interfaces |

### LGPD

No personal data is kept on-chain in plain text: the heirs appear only as a Merkle root.
Hashes, including the hash of the appointing document, can still be pseudonymized personal data.
Off-chain:

- the heir list and the heir kits are encrypted by `tools/seal` and stay under the owner's control
  (a printed kit is **not** encrypted);
- `plan.json`, which holds every heir secret, is a local file with owner-only permissions, not encrypted;
- **e-mail notices are optional, and then whoever runs the keeper holds the contacts in a plain file.**
  That operator processes personal data: it needs a legal basis, consent from the guardians and a way
  to delete it.

Record the legal basis and processing before mainnet.

## United States

| Topic | Status | Consequence for the product |
| --- | --- | --- |
| Nonresident estate tax | The estate must file (Form 706-NA) if US-situs assets exceed US$ 60 thousand; technically it is a US$ 13 thousand credit (IRC §2102), not an "exemption". There is no Brazil–US estate tax treaty | Warn Brazilians with US-linked assets |
| **Crypto situs** | No IRS rule. USDC could be a US asset if treated as a debt of Circle (IRC §2104(c), Reg. §20.2104-1); but the regulation says currency is not debt, and Circle's terms speak of "stored value" and a redemption right. Self-custodied BTC tends to fall outside. Assets on a US exchange: higher risk | **Never promise** that the asset "stays outside the US" or that self-custody eliminates the tax |
| Cost basis | Step-up to market value on the date of death (IRC §1014) | The report records the price on the date of death |
| Fiduciary access (RUFADAA) | Adopted in ~46–47 states. No source says whether a smart contract is a "custodian" or whether the plan is an "online tool" | The owner's will should cite the protocol as an access instruction |
| Validity as a non-probate transfer | No state transfer-on-death law for crypto; no precedent on a smart contract as a will substitute | The plan is not a will. Estate account under the named executor as the default for users with US assets |
| FinCEN (FIN-2019-G001) and OFAC (2021 guidance) | Confirmed as references | Software with no power over funds; screening of sanctioned addresses in the front end |
| Heir privacy | The executor must identify heirs in the proceedings | Disclose the list to the executor over an encrypted channel, never on-chain |
| **Key or secret in a public document** | Wills and probate documents usually become public court records; recommended practice is never to put keys in a will | The will only cites the plan (contract and `plan_id`). And even if an heir's secret leaks, it is not enough: each heir's destination is in the tree leaf (`docs/zk-threat-model.md`, T27) |

## Asset issuer (Circle's USDC on Stellar)

Checked on mainnet on 01/12/2026 (Horizon, issuer `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`,
SAC `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`):

| Flag | Value | Effect |
| --- | --- | --- |
| `auth_revocable` | true | Circle can freeze the Vault's balance; payments stop until it lifts the freeze |
| `auth_clawback_enabled` | false | Circle cannot withdraw the USDC from the Vault |
| `auth_immutable` | false | The flags can change in the future |
| Issuer account signing | 2-of-4 multisig | No single key can change the flags |

Since the Vault holds all plans at a single address, a freeze hits all of them. Recommendation for
mainnet: one Vault per plan or per owner. Details in `docs/zk-threat-model.md` (T21–T23).

## What this project does not claim

- **Legal validity.** A guardians' confirmation of death is not a legal event. In Brazil the death
  certificate (certidão de óbito) and the probate inventory (extrajudicial under Lei 11.441/2007 when
  there is consensus) are what count; the protocol only moves test assets according to on-chain rules.
- **Compulsory heirs.** Nothing here overrides the legitimate share of compulsory heirs (CC arts. 1.845–1.846).
- **KYC/AML.** There is no identity verification of owner, guardians or heirs.
- **Tax.** ITCMD and the declaration to the Receita Federal are not calculated or filed.
- **Service-provider status.** Whether the operator would be a virtual asset service provider was not
  verified with the regulator.
- **Real funds.** Testnet and test assets only; no audit; development ceremony.

## Only a lawyer can settle

**Brazil**
- Whether the team, with no power over funds and no fee, "performs on behalf of third parties" (Res. 520, art. 4); formal inquiry to the BCB.
- Scope of CC art. 426 over a unilateral and revocable on-chain plan.
- How to tie direct distribution to a public will.
- Jurisdiction and tax base of the ITCMD for crypto and assets abroad.
- Whether any element of the product is a security (CVM).
- Whether holding the `compliance` role (freeze and clawback on court order) makes the operator a custodian or a
  virtual asset service provider, and which orders it must or may obey without a direct court summons.

**US**
- Whether USDC is debt (§2104(c)) or currency/stored value for situs purposes.
- Whether the protocol is a "custodian" or an "online tool" under the law of the state of domicile.
- What the executor must present (letters testamentary) and how the estate account recognizes that authority.

## Sources

- Civil Code: https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm
- Law 9.532/1997: https://www.planalto.gov.br/ccivil_03/leis/l9532.htm
- Law 14.478/2022: https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14478.htm
- Decree 11.563/2023: https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/decreto/d11563.htm
- BCB Res. 520/2025: https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20BCB&numero=520
- BCB Res. 519/2025 (PDF): https://www.migalhas.com.br/arquivos/2025/11/9E23FD675329EB_Resolucao519.pdf
- BCB Res. 521/2025: https://www.legisweb.com.br/legislacao/?id=486182
- Voto BCB 157/2025: https://normativos.bcb.gov.br/Votos/BCB/2025157/Voto_do_BC_157_2025.pdf
- Voto BCB 107/2026: https://normativos.bcb.gov.br/Votos/BCB/2026107/Voto_do_BC_107_2026.pdf
- LGPD: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm
- STJ, digital estate administrator: https://www.migalhas.com.br/depeso/441819/bem-digital-e-inventariante-digital-acordao-e-resp-2-124-424-sp
- STJ, historical cost: https://www.conjur.com.br/2025-nov-17/heranca-transmitida-com-valor-historico-nao-e-tributada-pelo-irpf-diz-stj//?print=1
- DeCripto: https://www.mattosfilho.com.br/unico/decripto-receita-federal-ocde/
- Progressive ITCMD: https://www.capitalaberto.com.br/conteudo-de-marca/freitas-ferraz-advogados/2026/08/planejamento-patrimonial-e-sucessorio-diante-do-itcmd-progressivo
- PL 4/2025: https://www25.senado.leg.br/web/atividade/materias/-/materia/166998
- IRS, estate tax for nonresidents: https://www.irs.gov/businesses/small-businesses-self-employed/estate-tax-for-nonresidents-not-citizens-of-the-united-states
- IRC §2102, §2104, §2106, §1014: https://www.law.cornell.edu/uscode/text/26/2104
- Reg. §20.2104-1: https://www.law.cornell.edu/cfr/text/26/20.2104-1
- Estate tax treaties: https://www.irs.gov/businesses/small-businesses-self-employed/estate-gift-tax-treaties-international
- USDC terms: https://www.circle.com/pt-br/legal/usdc-terms
- RUFADAA (ULC): https://www.uniformlaws.org/acts/catalog/current/f
- FinCEN FIN-2019-G001: https://www.fincen.gov/resources/statutes-regulations/guidance/application-fincens-regulations-certain-business-models
- OFAC, guidance for virtual currencies: https://ofac.treasury.gov/recent-actions/20211015
- Asset flags on Stellar: https://developers.stellar.org/docs/tokens/control-asset-access
