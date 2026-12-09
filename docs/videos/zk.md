# Video · Zero-Knowledge & Privacy (max. 3:00)

## What the video must prove

| Bounty rule | Moment |
| --- | --- |
| `ctg zk init` / `ctg zk build` | 0:45 |
| Original circuit | 0:45 |
| Verifier on testnet through Caatinga | 1:10 |
| Valid proof accepted and invalid proof rejected on-chain | 1:10 and 1:45 |
| The heir's flow in the app, no terminal | 1:25 |
| Automated rejection test | 2:15 |
| Threat model | 2:30 |
| Friction log | 2:45 |

## Script

### 0:00–0:20 · The problem
Common opening (`README.md` in this folder), ending with:
> …mas um testamento on-chain comum deixa a lista de herdeiros e as partes públicas por décadas.\
> *EN: …but an ordinary on-chain will leaves the list of heirs and their shares public for decades.*

### 0:20–0:45 · The idea
**Screen:** tree with two leaves (60% and 40%) → only the root going to the Registry → heir handing
a proof to the Vault.
> Aqui o titular publica só a raiz de uma árvore de Merkle.\
> *EN: Here the owner publishes only the root of a Merkle tree.*
>
> Cada herdeiro recebe um segredo e prova, em conhecimento zero, que tem uma folha e qual é a parte dele.\
> *EN: Each heir gets a secret and proves, in zero knowledge, that they hold a leaf and what their share is.*
>
> E o endereço do herdeiro está dentro da folha: um segredo vazado não paga ninguém além dele.\
> *EN: And the heir's address is inside the leaf: a leaked secret pays nobody but them.*

### 0:45–1:10 · Circuit and Caatinga
**Screen:** `circuits/heir_membership/main.circom`, highlighting the leaf
`Poseidon(1, secret, bps, recipient_hash)`, `root === cur[DEPTH]` and the nullifier. Then:
```bash
npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony
npx ctg estimate verify heir_membership --network testnet     # 58.3M of 400M (14.6%)
```
> O circuito é nosso.\
> *EN: The circuit is ours.*
>
> O Caatinga só aceita BLS12-381, e o Poseidon do circomlib é do BN254, então uma árvore montada fora da cadeia nunca bateria.\
> *EN: Caatinga only accepts BLS12-381, and circomlib's Poseidon is for BN254, so a tree built off-chain would never match.*
>
> Usamos o Poseidon do BLS12-381 com os mesmos parâmetros do crate oficial da Stellar, e montamos a árvore com esse crate.\
> *EN: We use Poseidon for BLS12-381 with the same parameters as Stellar's official crate, and we build the tree with that crate.*
>
> A verificação custa 15% do limite de uma transação.\
> *EN: Verification costs 15% of a transaction's limit.*

### 1:10–1:45 · Verifier, the real flow, and the heir in the app
**Screen:** `npx ctg status --network testnet --strict` (four contracts), then `PLAN_ID=<n> scripts/e2e-zk.sh`
sped up until the Trigger releases the Vault. Then the shared segment [`heir-app.md`](heir-app.md) (about 20 s).
> O verificador foi implantado pelo Caatinga junto com os outros contratos.\
> *EN: The verifier was deployed by Caatinga along with the other contracts.*
>
> O titular registra só a raiz e deposita mil TUSDC. Ele some, o keeper abre a carência, dois guardiões confirmam, e o Gatilho libera o Cofre.\
> *EN: The owner registers only the root and deposits a thousand TUSDC. They disappear, the keeper opens the grace period, two guardians confirm, and the Trigger releases the Vault.*
>
> Agora o herdeiro, sem terminal e sem carteira: escolhe o kit, o navegador gera a prova, e um clique recebe a parte, sem taxa.\
> *EN: Now the heir, with no terminal and no wallet: picks the kit, the browser builds the proof, and one click receives the share, with no fee.*
>
> É testnet, e o serviço paga a taxa enquanto o orçamento diário durar.\
> *EN: This is testnet, and the service pays the fee while its daily budget lasts.*

### 1:45–2:15 · Rejection recorded on the ledger
**Screen:** stellar.expert for tx
[`57a9742c…`](https://stellar.expert/explorer/testnet/tx/57a9742c931521e25e320d953f3b435bc0090c2536b56cab0c7cb07fb778d22d)
(Failed) → diagnostic events: `verify_proof_embedded` → `false` → `Error(Contract, #110)`.
Then the valid tx
[`46bd5f7a…`](https://stellar.expert/explorer/testnet/tx/46bd5f7a9647faeb963cae27aeb0551b10b3c6328b0a98d645c7cfc1931cbc72) (Success).
> A Stellar CLI não envia uma transação que falha na simulação.\
> *EN: The Stellar CLI does not send a transaction that fails simulation.*
>
> Para registrar a rejeição no ledger, simulamos com a prova válida e enviamos a adulterada:\
> *EN: To record the rejection on the ledger, we simulate with the valid proof and send the tampered one:*
>
> o contrato executou, o verificador disse não, erro 110, transação falha no ledger.\
> *EN: the contract ran, the verifier said no, error 110, failed transaction on the ledger.*
>
> No bloco seguinte, a prova válida pagou.\
> *EN: In the next ledger, the valid proof paid.*

### 2:15–2:30 · Tests and the bug we found
**Screen:** `scripts/test-circuit.sh` (8 "ok" lines) and the test `non_canonical_nullifier_cannot_double_claim`.
> Os testes cobrem segredo vazado, raiz, parte e destino adulterados.\
> *EN: The tests cover a leaked secret and a tampered root, share and recipient.*
>
> E o modelo de ameaças achou um bug nosso:\
> *EN: And the threat model found a bug of ours:*
>
> o nullifier somado ao módulo do corpo passava na prova com outra chave, e um herdeiro receberia duas vezes.\
> *EN: the nullifier plus the field modulus passed the proof under a different key, and an heir would be paid twice.*
>
> Corrigimos, testamos e atualizamos o contrato com `ctg upgrade`.\
> *EN: We fixed it, tested it and upgraded the contract with `ctg upgrade`.*

### 2:30–2:45 · Threat model
**Screen:** scrolling `docs/zk-threat-model.md`: "What the proof guarantees", "What the proof does not guarantee", table T1–T27.
> O modelo diz o que a prova garante e o que não garante:\
> *EN: The model says what the proof guarantees and what it does not:*
>
> se o herdeiro perder a carteira registrada, a parte fica presa, e a cerimônia de desenvolvimento só serve para testnet.\
> *EN: if an heir loses the registered wallet, the share is stuck, and the development ceremony is only fit for testnet.*
>
> E um admin único ainda pode atualizar os contratos, inclusive o verificador: está documentado, e mainnet exigiria multisig.\
> *EN: And a single admin can still upgrade the contracts, the verifier included: it is documented, and mainnet would require multisig.*

### 2:45–3:00 · Friction log and close
**Screen:** `docs/friction-log.md`, item 7.
> No friction log, o principal achado para ZK: a documentação do Caatinga não avisa que o Poseidon do circomlib não serve para BLS12-381.\
> *EN: In the friction log, the main ZK finding: Caatinga's documentation does not warn that circomlib's Poseidon does not work for BLS12-381.*
>
> Herança privada, verificável, na Stellar.\
> *EN: Private, verifiable inheritance, on Stellar.*

**Cut if over time:** the lines about the tampered root, share and recipient in 2:15–2:30 (they are in the test output), never the admin sentence.

## Before recording

- [ ] A new `PLAN_ID=<next>` for the recorded run.
- [ ] stellar.expert tabs for txs `57a9742c…` and `46bd5f7a…` open, with the events expanded.
- [ ] Do not show `.demo/` or `input.json`.
- [ ] Prepare the app segment first: [`heir-app.md`](heir-app.md).
