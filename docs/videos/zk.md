# Vídeo · Zero-Knowledge & Privacy (máx. 3:00)

## O que o vídeo precisa provar

| Regra do bounty | Momento |
| --- | --- |
| `ctg zk init` / `ctg zk build` | 0:45 |
| Circuito original | 0:45 |
| Verificador na testnet pelo Caatinga | 1:10 |
| Prova válida aceita e inválida rejeitada on-chain | 1:10 e 1:45 |
| Teste automatizado de rejeição | 2:15 |
| Modelo de ameaças | 2:30 |
| Friction log | 2:45 |

## Roteiro

### 0:00–0:20 · O problema
Abertura comum (`README.md` desta pasta), terminando com:
> …mas um testamento on-chain comum deixa a lista de herdeiros e as partes públicas por décadas.

### 0:20–0:45 · A ideia
**Tela:** árvore com duas folhas (60% e 40%) → só a raiz indo para o Registro → herdeiro entregando
uma prova ao Cofre.
> Aqui o titular publica só a raiz de uma árvore de Merkle. Cada herdeiro recebe um segredo e prova,
> em conhecimento zero, que tem uma folha e qual é a parte dele. E o endereço do herdeiro está dentro
> da folha: um segredo vazado não paga ninguém além dele.

### 0:45–1:10 · Circuito e Caatinga
**Tela:** `circuits/heir_membership/main.circom`, destacando a folha
`Poseidon(1, secret, bps, recipient_hash)`, `root === cur[DEPTH]` e o nullifier. Depois:
```bash
npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony
npx ctg estimate verify heir_membership --network testnet     # 58,3M de 400M (14,6%)
```
> O circuito é nosso. O Caatinga só aceita BLS12-381, e o Poseidon do circomlib é do BN254, então
> uma árvore montada fora da cadeia nunca bateria. Usamos o Poseidon do BLS12-381 com os mesmos
> parâmetros do crate oficial da Stellar, e montamos a árvore com esse crate. A verificação custa 15%
> do limite de uma transação.

### 1:10–1:45 · Verificador e o fluxo real
**Tela:** `npx ctg status --network testnet --strict` (quatro contratos), depois
`PLAN_ID=<n> scripts/e2e-zk.sh` acelerado, pausando nos resultados.
> O verificador foi implantado pelo Caatinga junto com os outros contratos. Na demo, o titular
> registra só a raiz e deposita mil TUSDC. O titular some, o keeper abre a carência, dois guardiões
> confirmam, e o Gatilho libera o Cofre. Um atacante com o segredo vazado tenta gerar uma prova para
> si: impossível. Prova adulterada: erro 110. O herdeiro recebe 60%, mesmo com outra conta enviando a
> transação. A mesma prova de novo: erro 109.

### 1:45–2:15 · Rejeição registrada no ledger
**Tela:** stellar.expert da tx
[`7df3b668…`](https://stellar.expert/explorer/testnet/tx/7df3b668a6a39b2dcb32f09db5480625ec642ef474b7c0f6606f26e815171a41)
(Failed) → eventos de diagnóstico: `verify_proof_embedded` → `false` → `Error(Contract, #110)`.
Depois a tx válida
[`3883828f…`](https://stellar.expert/explorer/testnet/tx/3883828fba57fa1531565c77d6b30c2fd4a82cbeb0e6405fe9eaea1f19dea295) (Success).
> A Stellar CLI não envia uma transação que falha na simulação. Para registrar a rejeição no ledger,
> simulamos com a prova válida e enviamos a adulterada: o contrato executou, o verificador disse
> não, erro 110, transação falha no ledger. No bloco seguinte, a prova válida pagou.

### 2:15–2:30 · Testes e o bug que achamos
**Tela:** `scripts/test-circuit.sh` (8 linhas "ok") e o teste `non_canonical_nullifier_cannot_double_claim`.
> Os testes cobrem segredo vazado, raiz, parte e destino adulterados. E o modelo de ameaças achou
> um bug nosso: o nullifier somado ao módulo do corpo passava na prova com outra chave, e um herdeiro
> receberia duas vezes. Corrigimos, testamos e atualizamos o contrato com `ctg upgrade`.

### 2:30–2:45 · Modelo de ameaças
**Tela:** `docs/zk-threat-model.md` rolando: "O que a prova garante", "O que não garante", tabela T1–T27.
> O modelo diz o que a prova garante e o que não garante: se o herdeiro perder a carteira registrada,
> a parte fica presa, e a cerimônia de desenvolvimento só serve para testnet.

### 2:45–3:00 · Friction log e fechamento
**Tela:** `docs/friction-log.md`, item 7.
> No friction log, o principal achado para ZK: a documentação do Caatinga não avisa que o Poseidon
> do circomlib não serve para BLS12-381. Herança privada, verificável, na Stellar.

**Corte se passar do tempo:** o bloco 2:30–2:45 (o modelo aparece no README do bounty).

## Antes de gravar

- [ ] `PLAN_ID=<próximo>` novo para a rodada gravada.
- [ ] Abas do stellar.expert das txs `7df3b668…` e `3883828f…` abertas, com os eventos expandidos.
- [ ] Não mostrar `.demo/` nem o `input.json`.
