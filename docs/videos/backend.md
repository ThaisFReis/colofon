# Vídeo · Backend, Automation & Agents (máx. 3:00)

## O que o vídeo precisa provar

| Regra do bounty | Momento |
| --- | --- |
| Contrato implantado pelo Caatinga | 0:40 |
| IDs resolvidos pelos artefatos, não fixos | 0:40 |
| Operação contínua após upgrade de contrato (ao vivo) | 1:50 |
| Erros, retentativas e idempotência | 1:05 e 2:20 |
| Gestão de chaves sem segredos no repo | 2:35 |
| Serviço executável | 0:40 |

## Montagem da tela

Três painéis lado a lado (tmux ou três janelas):

| Painel | Comando |
| --- | --- |
| Esquerda | `node scripts/flaky-rpc.mjs` |
| Centro | `cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 node --no-warnings src/main.ts \| jq -c '{t:.t[11:19],event,action,plan_id,what,attempt,kind}'` |
| Direita | `scripts/demo-keeper.sh` |

## Roteiro

### 0:00–0:20 · O problema
Abertura comum (`README.md` desta pasta), terminando com:
> Herança tem prazos. Alguém precisa agir quando o titular some e quando a carência acaba.

### 0:20–0:40 · Por que um keeper sem poder
**Tela:** tabela "Autorização" de `docs/architecture.md`, linha "`start_grace`, `execute`, `bump` | ninguém".
> Nos nossos contratos, abrir a carência e executar não exigem permissão: qualquer pessoa pode
> chamar, e o contrato só aceita quando as regras deixam. O keeper é esse "qualquer pessoa", só que
> confiável. A conta dele só paga taxas; se a chave vazar, o atacante não move um centavo.

### 0:40–1:05 · Subindo o serviço
**Tela:** painel do centro iniciando: `artifacts_loaded` com os IDs; `curl localhost:8787/health | jq`.
> O serviço lê os IDs dos contratos dos artefatos do Caatinga, nunca do código. Indexa os eventos,
> guarda o cursor em SQLite e expõe uma API de status.

### 1:05–1:35 · O RPC cai
**Tela:** painel da direita derruba o RPC; no centro, as linhas `retry` com 0,5 → 1,1 → 2,4 → 4,3 s,
`tick_failed`; `curl /health` → 503. O RPC volta; logo depois `action_done start_grace`.
> Derrubamos o RPC por 25 segundos. O keeper repete com espera crescente, o health mostra o erro, e
> quando o RPC volta ele retoma sozinho: o prazo do titular venceu, e ele abre a carência.

### 1:35–1:50 · Guardiões
**Tela:** painel da direita: dois `confirm_death`.
> Dois de três guardiões confirmam.

### 1:50–2:20 · Upgrade com o serviço rodando
**Tela:** painel da direita: `ctg upgrade trigger` (mesmo contract ID, WASM novo);
centro: `artifact_change wasm_upgraded`; `ctg read trigger.version` → 2. Depois `action_done execute`.
> Agora, com o keeper rodando, atualizamos o contrato Gatilho pelo Caatinga. Mesmo endereço, código
> novo. O keeper percebe pelo arquivo de artefatos, sem reiniciar, e quando a carência vence executa
> no contrato atualizado. O Cofre paga a conta do espólio.

### 2:20–2:35 · Idempotência
**Tela:** `curl localhost:8787/actions | jq` filtrado pelo plano: `start_grace` e `execute` com
`attempts: 1`; depois o teste `invoke não reenvia uma transação já aceita…`.
> Cada ação crítica foi enviada uma vez. A decisão vem sempre do estado na blockchain, cada ação tem
> uma chave reservada antes do envio, e o próprio contrato recusa duplicatas. Na primeira rodada
> achamos um bug nosso: uma falha depois do envio fazia reenviar. Agora a retentativa acompanha o
> mesmo hash, e há um teste para isso.

### 2:35–2:50 · Chaves
**Tela:** `docs/keys.md`, tabela de chaves e seção do keeper; `.gitignore`.
> A chave do keeper fica em variável de ambiente ou no Stellar CLI, nunca no repositório, e trocar
> não exige mexer nos contratos.

### 2:50–3:00 · Fechamento
> Um keeper que qualquer um pode rodar, que sobrevive a queda de RPC e a upgrade de contrato.

**Corte se passar do tempo:** o bloco 2:35–2:50.

## Antes de gravar

- [ ] Rodar a demo uma vez sem gravar (o plano novo leva ~2 min: inatividade 30 s + carência 60 s).
- [ ] O `ctg upgrade trigger` só troca o WASM se o código mudou: antes de gravar, aumentar o número
      em `trigger.version()` (ex.: 2 → 3) e ajustar a narração.
- [ ] `jq` no painel do centro deixa o log legível.
