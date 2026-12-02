# heranca — protocolo de herança cripto na Stellar

Projeto para os Caatinga Bounties (dez/2026). Um titular deixa ativos num Cofre na Stellar. Se
ele deixar de dar sinais de vida, abre-se uma carência em que ele ainda pode cancelar. Vencida a
carência e confirmada a morte pela maioria dos guardiões, o Cofre libera os fundos para:

- **a conta do espólio** (inventariante + herdeiros), o modo padrão recomendado pela pesquisa
  jurídica (`docs/compliance.md`); ou
- **os herdeiros, com prova de conhecimento zero**: on-chain fica só a raiz de uma árvore de
  Merkle. Cada herdeiro prova que está na árvore e recebe sua parte, sem que a lista seja
  publicada, e só no endereço que o titular registrou para ele.

Todo o ciclo de build, deploy, ligação entre contratos, upgrade e ZK usa o
[Caatinga](https://github.com/Dione-b/caatinga) (`ctg`).

## Contratos

```
            create_plan ──► register                 execute ──► release
  titular ──► Registro ─────────────► Gatilho ───────────────────► Cofre ──► SAC (USDC)
                 ▲  ◄──── state ───────  │                          │  │
                 └──────── get_plan ─────┴──────────────────────────┘  └──► Verificador
                                                                           (Groth16, BLS12-381)
```

| Contrato | Guarda | Funções |
| --- | --- | --- |
| `registry` | Configuração do plano: titular, ativo, raiz dos herdeiros ou conta do espólio, guardiões, maioria, prazos | `create_plan`, `update_plan` (só com o plano ativo, pergunta ao Gatilho), `get_plan`, `set_trigger`, `bump` |
| `trigger` | Estado: `Active` → `Grace` → `Executed` (ou `Revoked`), último check-in, confirmações | `check_in`, `start_grace`, `confirm_death`, `execute` (chama `vault.release`), `revoke`, `state`, `bump` |
| `vault` | Saldo por plano, total congelado, valor pago, nullifiers | `deposit`, `withdraw` (titular, antes da liberação), `release` (só o Gatilho), `claim_zk`, `claim_estate`, `bump` |
| `verifier` | Chave de verificação embutida (`ctg zk build --embed-vk`) | `verify_proof_embedded` |

`contracts/types` (crate `heranca-types`) define as structs e os clientes que cruzam a fronteira
entre contratos; uma mudança de campo quebra a compilação, não a execução.

**Quem chama o quê.** `start_grace`, `execute` e `bump` não exigem assinatura: qualquer pessoa
(em geral o keeper) pode chamar, e o contrato só aceita quando as regras do plano permitem. O
Gatilho autoriza o Cofre por ser o chamador direto (`trigger.require_auth()` no `release`).

**Ligação pelo Caatinga.** As arestas sem ciclo vão pelos construtores (`deployArgs` com
`${contracts.<nome>.contractId}`); as duas que fecham ciclo (Registro → Gatilho e Cofre → Gatilho)
vão pelo `ctg wire` (`postDeploy`), conferidas por três `postDeployRead`. Ver `caatinga.config.ts`.

## Circuito e ferramentas

- `circuits/heir_membership/main.circom`: circuito original (2.460 restrições, 5 sinais públicos).
  Folha `Poseidon(1, secret, bps, recipient_hash)`, árvore de profundidade 8, nullifier
  `Poseidon(2, secret, plan_id)`. O destino dentro da folha faz com que um segredo vazado não
  baste para receber.
- `circuits/heir_membership/poseidon255*.circom`: Poseidon para BLS12-381
  ([jmagan/poseidon-bls12381-circom](https://github.com/jmagan/poseidon-bls12381-circom), MIT, `d4f60a7`),
  com os mesmos parâmetros do crate `soroban-poseidon` da Stellar.
- `tools/heir-tree`: CLI em Rust que gera segredos, folhas, raiz e entradas da prova com o
  `soroban-poseidon` (o mesmo código das funções de host da Soroban). Grava arquivos de segredos
  com permissão 0600.
- `scripts/e2e-zk.sh`: demo ponta a ponta na testnet. `scripts/prove-heir.sh` e
  `scripts/claim-args.mjs` geram a prova e os argumentos do `claim_zk`.
- `bindings/`: clientes TypeScript gerados por `ctg generate`.
- `keeper/`: keeper + indexador + API de status. Lê os IDs de `caatinga.artifacts.json`, chama
  `start_grace`, `execute` e `bump` nos prazos, com retentativas e idempotência, e segue rodando
  durante um `ctg upgrade`. Ver [`keeper/README.md`](keeper/README.md).

## Deploy limpo (testnet)

Requisitos: Node 22+, Rust 1.91.1+ com `wasm32v1-none`, Stellar CLI 23+ (28 recomendado).

```bash
npm install
cargo build --release --manifest-path tools/heir-tree/Cargo.toml
stellar keys generate heranca-titular --fund --network testnet

npx ctg zk build heir_membership --embed-vk --allow-dev-ceremony   # cerimônia de dev: só testnet
npm run build                                   # verifier, registry, vault, trigger
npx ctg deploy --network testnet --source heranca-titular          # grafo inteiro + ctg wire
npx ctg generate --network testnet
npx ctg status --network testnet --strict       # tudo implantado, bindings fresh
```

Para reimplantar com IDs novos guardando o histórico: `ctg deploy --upgrade`. Para trocar o código
mantendo o ID: `ctg upgrade <contrato>`.

Demo completa (cria as contas, o ativo de teste TUSDC e um plano; leva ~1 minuto):

```bash
PLAN_ID=<próximo id do Registro> scripts/e2e-zk.sh
```

## Testes

```bash
npm test
```

| Conjunto | Casos | Cobre |
| --- | --- | --- |
| `contracts/trigger` | 13 | Ciclo completo até pagar o espólio; carência antes do prazo; check-in na carência cancela e zera confirmações; `execute` sem prazo ou sem maioria; regras de guardião; **autorização entre contratos** (só o Registro registra, só o Gatilho libera o Cofre, guardião precisa assinar, `execute` não precisa de assinatura); revogação e saque; `update_plan` só com o plano ativo; validação do plano |
| `contracts/vault` | 17 | Com provas reais: pagamento 60/40, estado parcial, replay, destino trocado, parte inflada, nullifier forjado ou não canônico, prova de outro plano, falha de pagamento revertendo tudo, TTL, modo espólio |
| `contracts/verifier` | 6 | Verificador gerado pelo Caatinga |
| `tools/heir-tree` | 3 | Caminho de Merkle; segredo vazado com outro destino não é folha |
| `scripts/test-circuit.sh` | 8 | O witness só existe para entradas válidas: segredo vazado, raiz, parte, nullifier e destino adulterados falham |
| `keeper` | 11 | Decisão por estado, backoff, erro de contrato não repetido, idempotência das ações, troca de WASM/ID nos artefatos, nenhum reenvio após aceite |

## Testnet (01/12/2026)

IDs atuais em `caatinga.artifacts.json` (com o histórico dos anteriores): verifier `CDPWXTHI…743O`,
registry `CAJDHGOM…D5CN`, vault `CDNKCY36…QKGJ`, trigger `CASKTPS4…VKOV`, TUSDC (SAC)
`CCXRUYQF…QUSJ73`.

`PLAN_ID=1 scripts/e2e-zk.sh` (log em `.demo/`):

| Passo | Resultado |
| --- | --- |
| `registry.create_plan` com raiz, 3 guardiões, maioria 2, prazos de 20 s | plano 1 |
| `vault.deposit` 1.000 TUSDC | ok |
| `trigger.start_grace` antes do prazo | `#305 TooEarly` |
| prazo vence; o keeper abre a carência | ok |
| guardião 1 confirma; `execute` durante a carência | `#305 TooEarly` |
| guardião 3 confirma; carência vence; o keeper executa | Gatilho → `vault.release` |
| atacante com o segredo vazado do herdeiro 1 tenta gerar prova para si | impossível: o witness não existe |
| `claim_zk` com prova adulterada | `#110 InvalidProof` |
| `claim_zk` do herdeiro 1, enviado por terceiro | 600 TUSDC ao destino registrado |
| mesma prova de novo | `#109 NullifierUsed` |
| herdeiro 2 sem trustline | `#13` da SAC, nada gravado |
| herdeiro 2 cria a trustline e reclama | 400 TUSDC |

As rejeições acima aparecem na simulação do RPC (o `stellar contract invoke` não envia uma
transação que falha na simulação). Para registrar uma rejeição **no ledger**,
`keeper/tools/onchain-claim.mjs` simula com a prova válida e envia a adulterada: a transação
[`7df3b668…`](https://stellar.expert/explorer/testnet/tx/7df3b668a6a39b2dcb32f09db5480625ec642ef474b7c0f6606f26e815171a41)
falhou no ledger 6030493 com `verify_proof_embedded` → `false` → `Error(Contract, #110)`, e a válida
[`3883828f…`](https://stellar.expert/explorer/testnet/tx/3883828fba57fa1531565c77d6b30c2fd4a82cbeb0e6405fe9eaea1f19dea295)
pagou no ledger seguinte.

## Documentos

- [`docs/bounties/`](docs/bounties/): um README por bounty (em inglês), ligando cada regra à evidência.

- [`docs/architecture.md`](docs/architecture.md): contratos, chamadas, ciclo de vida, autorização e deploy (diagramas).
- [`docs/composability-risks.md`](docs/composability-risks.md): upgrades de dependências, reentrada, autorização entre contratos, ligações.
- [`docs/costs.md`](docs/costs.md): `ctg estimate` e taxas realmente cobradas na testnet.
- [`docs/zk-threat-model.md`](docs/zk-threat-model.md): modelo de ameaças do fluxo ZK.
- [`docs/compliance.md`](docs/compliance.md): premissas jurídicas e de risco (Brasil e EUA).
- [`docs/keys.md`](docs/keys.md): gestão de chaves (titular, guardiões, keeper, admin).
- [`docs/evidence/`](docs/evidence/): logs das demos na testnet.
- [`docs/friction-log.md`](docs/friction-log.md): o que travou no Caatinga.
- [`docs/videos/`](docs/videos/): roteiros dos quatro vídeos.
