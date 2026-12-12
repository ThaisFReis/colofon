# Compliance and risk assumptions

Updated 2026-12-10 for the testnet prototype. This document summarizes legal research with sources; **it is not
a legal opinion**. The points in the section "Only a lawyer can settle" need legal advice in Brazil and the US
before any use with real money.

## Who holds the keys

| Role in the testnet demo | Control and visibility |
| --- | --- |
| Plan owner and upgrade admin | The owner account (`heranca-titular`) also controls the contract upgrade key. An upgrade can change the rules governing funds. |
| Pool compliance | The three signing identities are `heranca-compliance`, `heranca-compliance-2` and `heranca-compliance-3`. Two signatures authorize a court-order operation. These are local demo key aliases. The run does not establish independent human custody. |
| Keeper | The project team operates the demo keeper. Anyone can run one. When relaying a pool withdrawal, its operator sees the client IP, denomination, destination and submission time. If email notices are enabled, the operator also holds the configured contacts. |

The public `order_hash` commits to the order document off-chain. In the demo the script hashes the text
`court order, demo <timestamp>`. A matching hash establishes which bytes were referenced. The contract does
not authenticate a court or determine the legal validity of the order.

Sources: [demo script](../scripts/demo-pool.sh), [recorded testnet accounts and transactions](evidence/pool-testnet-20261209-200241.txt)
and [pool visibility by role](zk-threat-model.md#who-sees-what-pool).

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
so it stays on the roadmap. The pool is experimental and its court-order workflow still needs legal and operational validation.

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
| ITCMD (state inheritance and gift tax) | For inheritance of movable or intangible assets, LC 227/2026 generally points to the deceased’s domicile in Brazil, regardless of asset location. Cross-border cases require the applicable statutory rule. Confirm state law, effective dates, valuation and any deductions for the actual estate. The report provides an estimate. [LC 227/2026, arts. 148, 152–153 and 159](https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp227.htm) |
| Income tax (IR) on transfer | Art. 23 of Law 9.532/1997 allows market value or the value declared in the tax return. The STJ (2nd Panel, Oct/2025) ruled out individual income tax (IRPF) on transfer at historical cost, in a case involving fund shares; applying it to crypto is an analogy |
| DeCripto (IN RFB 2.291/2025) | Reporting can also apply to individuals or entities operating without a Brazilian exchange when monthly operations exceed BRL 35,000. Confirm whether a given operation is reportable, who must report it and what separate income-tax declarations apply. [Ministry of Finance guidance](https://www.gov.br/fazenda/pt-br/assuntos/noticias/2025/novembro/receita-federal-atualiza-regulamentacao-de-criptoativos-para-adapta-la-ao-padrao-internacional) |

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
- Resolution BCB 591/2026 added reporting to Coaf for virtual asset transfers to or from self-custodied
  wallets at or above the equivalent of USD 10,000 by institutions within the Circular’s scope.
  Applicability to any proposed Colofon operator or payout depends on the regulated parties and the flow.
  [Consolidated Circular 3,978, art. 49(V)](https://normativos.bcb.gov.br/Lists/Normativos/Attachments/50905/Circ_3978_v6_L.pdf#page=19)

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
  The notice service processes personal data. Before a pilot or mainnet, identify the controller and any processors,
  select and document a lawful basis per purpose, and define retention, deletion, access and security controls.
  Consent is one possible basis under article 7. Confirm the basis for the actual notice workflow. [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm)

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

### Brazilian review against the lawyer agenda

The December 2026 analysis supplied to the project covers the legal agenda as desk research. The table
records its findings and their application to the current design. The final column identifies decisions
that still need validation before a pilot or mainnet. The agenda item IDs are preserved.

| Item | What the analysis answers | What still needs validation |
| --- | --- | --- |
| 1.1 · Succession pact | A unilateral, revocable Mode 1 plan has a plausible argument under Civil Code art. 426. Testamentary form is a separate question. | Confirm whether that characterization holds for the actual agreement and whether the heir’s early public-key contribution in experimental Mode 2 changes it. |
| 1.2 · Public will | A formal succession instrument should govern eligibility and shares. The analysis proposes referencing the contract and plan ID as technical access information and keeping secrets out of the will. | Obtain a clause reviewed by a succession lawyer and tested with a notary. Confirm when a will, formal partition or court-approved agreement permits direct payment. |
| 1.3 · Forced heirship | The plan tree covers only its own balance. Assessing the reserved share requires the wider estate, liabilities and prior gifts subject to collation. | Agree on how the estate inventories and reconciles the assets before direct distributions. |
| 1.4 · Guardians and proof of death | Guardian votes release the protocol on-chain. A document hash can link the record to a copy supplied off-chain. | Define who verifies the death certificate and the connection to the owner before release. Confirm the legal and evidentiary effect of the proposed process. |
| 1.5 · Incapacity | Inactivity alone cannot distinguish death from incapacity. The prototype has no dedicated curator role in Mode 1. | Confirm the curator’s powers and any required judicial authorization. Design and validate a way to prevent premature release and preserve access to the owner’s funds. |
| 1.6 · Executor documentation | The current hash commits to a document, with the Brazilian instrument used as an example. The STJ digital-estate incident concerns identification of digital assets. [REsp 2.124.424/SP](https://scon.stj.jus.br/SCON/pesquisar.jsp?O=JT&b=ACOR&livre=2124424) | Agree on sufficient proof of appointment and authority over the destination account for judicial and extrajudicial probate, and how to authenticate it. |
| 2.1 · Probate disclosure | Public ledger privacy and disclosure to the estate, court and tax authorities are distinct. Omission from probate can create succession and tax exposure. | Set the minimum inventory data, recipients and handover process. Validate disclosure and filing duties for the case. |
| 2.2 · Sealed list | A sealed handover is a candidate for controlled access to the experimental pool’s note secrets. Loss of access or collusion affects recovery and abuse risk. | Validate who can hold and release the material, including estates without a will. Review key recovery, separation of duties and encryption of local files. |
| 2.3 · LGPD | A hash can remain personal data when it can be linked to someone. The notice service processes guardian contact details. [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm) | Determine the actual processing roles and lawful basis, and test access controls, retention and deletion for off-chain data. Assess remaining linkage on the public chain. |
| 2.4 · Printed kits | Exposure can disclose private information even when the payout proof binds the destination or the pool kit lacks the spending key. | Review the warning and delivery procedure with counsel and a notary, including liability and the handling of any exposed kit. |
| 3.1 · Acting for third parties | Unilateral upgrade authority and relayer operations are relevant when assessing control and services provided to others. [Resolution BCB 520](https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?numero=520&tipo=resolu%C3%A7%C3%A3o+bcb) | Identify the proposed operating entity and its actual powers, assess authorization with regulatory counsel and decide whether and when to consult the BCB. |
| 3.2 · Compliance keys and custody | The pool’s pause, freeze and clawback powers add control. They matter even when the intended use is judicial. | Assess custody and authorization for each mode, operator and signer under the proposed governance. |
| 3.3 · Court orders | The hash attests to a document’s bytes when compared with a copy. Delivery, authenticity and authority must be assessed off-chain. | Confirm formal service, applicable deadlines, scope of each order, review and challenge procedures, signer authority and the records to retain. |
| 3.4 · Open pool and AML | The analysis identifies a provenance risk in open deposits. Binding deposits to a plan would address part of that risk. [Pool threat model](zk-threat-model.md) | Determine who falls within AML and reporting rules. Establish whether the proposed controls cover identification, transaction monitoring and provenance before enabling the experimental pool for real assets. |
| 3.5 · Self-custody reporting | The earlier proposal became an amendment to Circular 3,978 through Resolution BCB 591/2026. The rule applies to covered institutions and qualifying transfers. [Art. 49(V)](https://normativos.bcb.gov.br/Lists/Normativos/Attachments/50905/Circ_3978_v6_L.pdf#page=19) | Determine the responsible institution, whether a particular heir payment or later intermediary transfer qualifies, and how it is valued and reported. |
| 3.6 · Securities | The analysis sees limited securities risk for the described inheritance workflow without pooled investment returns, a project token or a fee on balances. [CVM Guidance 40](https://conteudo.cvm.gov.br/legislacao/pareceres-orientacao/pare040.html) | Review the actual commercial model and supported assets. Reassess if fees, token rights, returns or the marketing change. |
| 4.1 · ITCMD | LC 227/2026 sets general domicile and market-value rules. The analysis found no single official crypto price feed for the product to apply. [LC 227/2026](https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp227.htm) | Obtain state-specific advice on applicable law and effective dates, valuation date and evidence, deductions and the actual filing. |
| 4.2 · Assets abroad | For a deceased person domiciled in Brazil, the general Brazilian rule for movable assets applies regardless of asset location. US estate-tax situs is a separate analysis. [LC 227/2026, art. 159](https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp227.htm) | Confirm each cross-border case with Brazilian and US advisers, including USDC’s issuer and legal characterization, situs, and filing duties. |

### Product and field research

The analysis provides examples for interviews, including probate discovery and possible evidence for court
orders. It contains no user or market evidence on demand for inheritance access versus privacy, current
firm practices, willingness to offer the product to clients, willingness to pay, or what a court would
accept for this protocol. Validate the first four with practitioners and the last with counsel and court
practice. Preserve the public testnet demo as a technical example in those discussions.

### United States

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
