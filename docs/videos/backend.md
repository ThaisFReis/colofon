# Video · Backend, Automation & Agents (max. 3:00)

## What the video must prove

| Bounty rule | Moment |
| --- | --- |
| Contract deployed through Caatinga | 0:40 |
| IDs resolved from the artifacts, not hardcoded | 0:40 |
| Continuous operation after a contract upgrade (live) | 1:50 |
| Errors, retries and idempotency | 1:05 and 2:20 |
| Key management with no secrets in the repo | 2:35 |
| Fee sponsorship with budget and limits | 2:35 |
| Runnable service | 0:40 |

## Screen layout

Three panes side by side (tmux or three windows):

| Pane | Command |
| --- | --- |
| Left | `node scripts/flaky-rpc.mjs` |
| Center | `cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 node --no-warnings src/main.ts \| jq -c '{t:.t[11:19],event,action,plan_id,what,attempt,kind}'` |
| Right | `scripts/demo-keeper.sh` |

## Script

### 0:00–0:20 · The problem
Common opening (`README.md` in this folder), ending with:
> Herança tem prazos.\
> *EN: Inheritance has deadlines.*
>
> Alguém precisa agir quando o titular some e quando a carência acaba.\
> *EN: Someone has to act when the owner disappears and when the grace period ends.*

### 0:20–0:40 · Why a keeper with no power
**Screen:** "Authorization" table in `docs/architecture.md`, row "`start_grace`, `execute`, `bump` | nobody".
> Nos nossos contratos, abrir a carência e executar não exigem permissão: qualquer pessoa pode chamar, e o contrato só aceita quando as regras deixam.\
> *EN: In our contracts, opening the grace period and executing require no permission: anyone can call, and the contract only accepts when the rules allow it.*
>
> O keeper é esse "qualquer pessoa", só que confiável.\
> *EN: The keeper is that "anyone", only reliable.*
>
> A conta dele só paga taxas; se a chave vazar, o atacante não move um centavo.\
> *EN: Its account only pays fees; if the key leaks, the attacker cannot move a cent.*

### 0:40–1:05 · Starting the service
**Screen:** center pane starting up: `artifacts_loaded` with the IDs; `curl localhost:8787/health | jq`.
> O serviço lê os IDs dos contratos dos artefatos do Caatinga, nunca do código.\
> *EN: The service reads the contract IDs from Caatinga's artifacts, never from the code.*
>
> Indexa os eventos, guarda o cursor em SQLite e expõe uma API de status.\
> *EN: It indexes the events, stores the cursor in SQLite and exposes a status API.*

### 1:05–1:35 · The RPC goes down
**Screen:** the right pane takes the RPC down; in the center, the `retry` lines with the recorded delays 398 → 1059 → 2483 → 4127 ms (`docs/evidence/keeper-demo-v2.jsonl`),
`tick_failed`; `curl /health` → 503. The RPC comes back; shortly after, `action_done start_grace`.
> Derrubamos o RPC por 25 segundos.\
> *EN: We take the RPC down for 25 seconds.*
>
> O keeper repete com espera crescente, o health mostra o erro, e quando o RPC volta ele retoma sozinho:\
> *EN: The keeper retries with increasing delays, health shows the error, and when the RPC returns it resumes on its own:*
>
> o prazo do titular venceu, e ele abre a carência.\
> *EN: the owner's deadline has passed, and it opens the grace period.*

### 1:35–1:50 · Guardians
**Screen:** right pane: two `confirm_death`.
> Dois de três guardiões confirmam.\
> *EN: Two out of three guardians confirm.*

### 1:50–2:20 · Upgrade with the service running
**Screen:** right pane: `ctg upgrade trigger` (same contract ID, new WASM);
center: `artifact_change wasm_upgraded`; `ctg read trigger.version` → 3. Then `action_done execute`.
> Agora, com o keeper rodando, atualizamos o contrato Gatilho pelo Caatinga.\
> *EN: Now, with the keeper running, we upgrade the Trigger contract through Caatinga.*
>
> Mesmo endereço, código novo.\
> *EN: Same address, new code.*
>
> O keeper percebe pelo arquivo de artefatos, sem reiniciar, e quando a carência vence executa no contrato atualizado.\
> *EN: The keeper notices through the artifacts file, without restarting, and when the grace period ends it executes on the upgraded contract.*
>
> O Cofre paga a conta do espólio.\
> *EN: The Vault pays the estate account.*

### 2:20–2:35 · Idempotency
**Screen:** `curl localhost:8787/actions | jq` filtered by the plan: `start_grace` and `execute` with
`attempts: 1`; then the test `invoke does not resend an accepted transaction when reading the result fails`.
> Cada ação crítica foi enviada uma vez.\
> *EN: Each critical action was sent once.*
>
> A decisão vem sempre do estado na blockchain, cada ação tem uma chave reservada antes do envio, e o próprio contrato recusa duplicatas.\
> *EN: The decision always comes from the on-chain state, each action has a key reserved before sending, and the contract itself refuses duplicates.*
>
> Achamos um bug nosso: uma falha depois do envio fazia reenviar. Agora a retentativa acompanha o mesmo hash.\
> *EN: We found a bug of ours: a failure after submission caused a resend. Now the retry follows the same hash.*
>
> E matar o processo no meio do ciclo e reiniciar não duplica nada: está no teste de queda e reinício.\
> *EN: And killing the process mid-cycle and restarting duplicates nothing: see the crash-and-restart test.*

**Screen (add):** `docs/evidence/keeper-crash-restart.txt` (2 tests passing).

### 2:35–2:50 · Sponsored claim and keys
**Screen:** `curl localhost:8787/sponsor | jq` (`enabled`, `remaining_stroops`), then `docs/keys.md`.
> O mesmo serviço paga a taxa do claim do herdeiro: com orçamento diário, limite de uso, simulação antes de enviar e uma ação por nullifier.\
> *EN: The same service pays the heir's claim fee: with a daily budget, rate limits, simulation before sending and one action per nullifier.*
>
> Ele só paga a conta que está dentro da prova, e vem desligado por padrão.\
> *EN: It only pays the account inside the proof, and it is off by default.*
>
> A chave do keeper fica em variável de ambiente ou no Stellar CLI, nunca no repositório.\
> *EN: The keeper's key lives in an environment variable or in the Stellar CLI, never in the repository.*

### 2:50–3:00 · Close
> Um keeper que qualquer um pode rodar, que sobrevive a queda de RPC e a upgrade de contrato.\
> *EN: A keeper anyone can run, that survives an RPC outage and a contract upgrade.*
>
> É um keeper confiável e verificável, não um sistema de produção completo: só testnet.\
> *EN: It is a reliable, verifiable keeper, not a complete production system: testnet only.*

**Cut if over time:** the keys sentence in 2:35–2:50 (it stays in `docs/keys.md`, which the submission links), not the sponsor lines.

## Before recording

- [ ] Run the demo once without recording (a new plan takes ~2 min: 30 s inactivity + 60 s grace period).
- [ ] `ctg upgrade trigger` only swaps the WASM if the code changed: before recording, bump the number
      in `trigger.version()` (e.g. 3 → 4) and adjust the narration.
- [ ] `jq` in the center pane keeps the log readable.
- [ ] For the 2:35 shot, start this keeper with `KEEPER_SPONSOR_DAILY_STROOPS=5000000`, otherwise `/sponsor` shows `enabled: false`.
