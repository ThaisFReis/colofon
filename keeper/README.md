# Keeper, indexador e API de status

Serviço Node (TypeScript rodando direto no Node 24, sem build) que mantém os planos de herança
andando sem nenhum operador com poder sobre os fundos:

- **Indexador:** lê os eventos de `registry`, `trigger` e `vault` (`getEvents`) a partir de um
  cursor gravado em SQLite; descobre planos pelo `plan_created`.
- **Keeper:** a cada ciclo, para cada plano aberto, lê o estado on-chain e chama o que qualquer
  pessoa pode chamar: `trigger.start_grace` quando a inatividade vence, `trigger.execute` quando a
  carência vence com a maioria dos guardiões, e `bump` nos três contratos uma vez por dia (é aí
  que o aluguel do código e da instância é pago; ver `docs/costs.md`).
- **Avisos:** registra em log, uma vez por ocasião, quando o titular está perto do prazo de
  check-in e quando os guardiões precisam confirmar (ponto de ligação para e-mail/WhatsApp).
- **API** (somente leitura): `GET /health`, `/contracts`, `/actions`, `/plans`, `/plans/:id`,
  `/plans/:id/events`.

## Rodar

```bash
cd keeper
npm install
KEEPER_IDENTITY=heranca-keeper npm start          # identidade do Stellar CLI, ou
KEEPER_SECRET=S... npm start                      # segredo vindo do ambiente/CI
```

| Variável | Padrão | Uso |
| --- | --- | --- |
| `KEEPER_IDENTITY` / `KEEPER_SECRET` | — | Chave da conta que paga as taxas (ver `docs/keys.md`) |
| `NETWORK` | `testnet` | Rede no `caatinga.artifacts.json` |
| `RPC_URL` | RPC público da rede | Soroban RPC |
| `ARTIFACTS` | `../caatinga.artifacts.json` | De onde vêm os IDs dos contratos |
| `INTERVAL_MS` | `10000` | Intervalo entre ciclos |
| `BUMP_INTERVAL_SECS` | `86400` | Frequência do `bump` por plano |
| `PORT` | `8787` | API |
| `DB_PATH` | `data/keeper.db` | Estado local (SQLite) |
| `START_LEDGER` / `PLAN_IDS` | — | Onde começar a indexar / planos a acompanhar mesmo sem evento |

## IDs vindos dos artefatos do Caatinga

Nenhum ID está no código ou no `.env`. O keeper lê `caatinga.artifacts.json` na partida, relê a
cada ciclo e também quando o arquivo muda no disco (observa o diretório, para pegar a escrita
atômica do Caatinga). Assim:

- `ctg upgrade <contrato>` (mesmo ID, WASM novo): o keeper registra `wasm_upgraded` e segue;
- `ctg deploy --upgrade` (ID novo): o keeper registra `contract_id_changed` e passa a usar o ID novo
  sem reiniciar;
- um arquivo quebrado ou incompleto é ignorado e a versão anterior continua valendo.

## Confiabilidade

| Requisito | Como |
| --- | --- |
| **Idempotência** | (1) A decisão usa sempre o estado lido da blockchain no ciclo. (2) Cada ação tem uma chave `plano:ação:marcador` (ex.: `5:execute:<grace_started>`) reservada no SQLite antes do envio; ação concluída ou em voo não é reenviada. (3) Os contratos recusam o que não cabe: um envio duplicado, de outra instância do keeper por exemplo, termina em `WrongState`, registrado como `skipped`. |
| **Sem reenvio após aceite** | Depois que a rede aceita a transação, as retentativas acompanham o mesmo hash; só reenvia se a transação expirou (prazo de validade de 60 s) sem entrar no ledger. Teste: `invoke não reenvia uma transação já aceita…`. |
| **Retentativas** | Backoff exponencial com jitter (0,5 s, 1 s, 2 s, 4 s; 5 tentativas) para erros de rede e de RPC. Erros de contrato não se repetem: `#305 TooEarly` e `#308 ThresholdNotMet` viram `waiting` e são reavaliados no ciclo seguinte; `#304 WrongState` vira `skipped`. |
| **Falha de um plano** | Isolada: os outros planos continuam. Um ciclo que falha inteiro (RPC fora) é registrado em `/health` e o próximo ciclo recomeça do cursor. |
| **Upgrade com o serviço rodando** | Ver demo abaixo. |

## Demo (testnet)

```bash
node scripts/flaky-rpc.mjs                                     # terminal 1: proxy que "derruba" o RPC
(cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)   # terminal 2
scripts/demo-keeper.sh                                         # terminal 3
```

Resultado em 02/12/2026 01:18–01:20 UTC (plano 5, modo espólio; logs em `docs/evidence/keeper-demo.jsonl` e `docs/evidence/demo-keeper.txt`):

| Momento | O que aconteceu |
| --- | --- |
| 01:18:42 | Plano criado; o proxy derruba o RPC por 25 s |
| 01:18:42–01:19:07 | `retry` com backoff (0,5 → 1,1 → 2,4 → 4,3 s), um `tick_failed`; `/health` devolve 503 com o erro |
| 01:19:12 | RPC de volta; o keeper sozinho chama `start_grace` (inatividade vencida) |
| 01:19:14 | Dois guardiões confirmam |
| 01:19:53 | `ctg upgrade trigger` com o keeper rodando: o keeper registra `wasm_upgraded` (mesmo contractId); `trigger.version()` passa a responder 2 |
| 01:20:22 | Carência vencida; o keeper chama `execute` no contrato atualizado: Gatilho → `vault.release` |
| depois | `claim_estate`: 100 TUSDC na conta do espólio |

`start_grace` e `execute` foram enviados uma vez cada (`/actions`). Dois `bump` do Gatilho falharam
no ledger por disputa com outras escritas no mesmo contrato (`resource_limit_exceeded` logo após o
`start_grace`, `trapped` durante o upgrade); foram registrados como `failed` e refeitos no ciclo
seguinte. A chave de idempotência do `bump` é por contrato, para que a nova tentativa não repita
os que já deram certo.

## Testes

```bash
npm test     # 11 testes, sem rede
```

Decisão por estado (prazo, aviso, carência, maioria, guardião inválido), extração de erro de
contrato, backoff, não repetir erro de contrato, idempotência das ações, eventos reprocessados sem
duplicar, troca de WASM e de ID nos artefatos, arquivo de artefatos quebrado, e nenhum reenvio
depois que a transação foi aceita.
