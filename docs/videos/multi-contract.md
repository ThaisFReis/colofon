# Vídeo · Multi-Contract & Composable DeFi (máx. 3:00)

## O que o vídeo precisa provar

| Regra do bounty | Momento |
| --- | --- |
| 3+ contratos com chamadas reais entre si | 0:20 e 1:45 |
| Ordem de deploy e ligação no `caatinga.config.ts` | 0:50 |
| Deploy multi-contrato e `ctg wire` | 1:10 |
| Testes de autorização entre contratos | 1:30 |
| Riscos de composabilidade | 2:20 |
| `ctg status` consistente na testnet | 1:10 |
| Friction log | 2:40 |

## Roteiro

### 0:00–0:20 · O problema
Abertura comum (`README.md` desta pasta).

### 0:20–0:50 · Quatro contratos, uma responsabilidade cada
**Tela:** diagrama "Contratos e chamadas" de `docs/architecture.md`, destacando as setas
`register`, `release`, `state` e `get_plan`.
> São quatro contratos. O Registro guarda as regras, o Gatilho guarda o estado, o Cofre guarda o
> dinheiro e o Verificador checa provas. Eles se chamam de verdade: criar um plano registra no
> Gatilho; executar faz o Gatilho liberar o Cofre; mudar o plano pergunta ao Gatilho se ainda está
> ativo. E os tipos que cruzam a fronteira ficam num crate compartilhado, para uma mudança quebrar a
> compilação, não a execução.

### 0:50–1:10 · A configuração
**Tela:** `caatinga.config.ts`, destacando `dependsOn`, os `deployArgs` com
`${contracts.registry.contractId}` e o `postDeploy`.
> O grafo tem dois ciclos: o Registro precisa do Gatilho e o Gatilho do Registro; o Cofre e o
> Gatilho também. As arestas sem ciclo vão pelos construtores, com os IDs resolvidos pelo Caatinga;
> as duas que fecham ciclo vão pelo `ctg wire`. Nenhum ID é copiado à mão.

### 1:10–1:30 · Deploy, wire, status
**Tela:** terminal (pode ser a gravação do `ctg deploy --upgrade`; senão, só status e smoke):
```bash
npx ctg deploy --network testnet --source heranca-titular    # 4 contratos + wire + 3 leituras
npx ctg status --network testnet --strict                    # 4 ✓, bindings fresh
npx ctg smoke --network testnet --source heranca-titular     # 3 reads ✔
```
> Um comando implanta os quatro na ordem certa, liga os ciclos e confere as ligações com três
> leituras. O status estrito fecha sem pendências.

### 1:30–1:45 · Autorização entre contratos
**Tela:** `cargo test --manifest-path contracts/trigger/Cargo.toml` (13 ok), depois o código de
`only_the_trigger_can_release_the_vault` com o `matches!(res, Err(Err(_)))` destacado.
> Só o Registro registra planos no Gatilho; só o Gatilho libera o Cofre; o guardião precisa assinar;
> e o execute não precisa de assinatura nenhuma, porque o Gatilho autoriza o Cofre por ser o chamador
> direto. Os testes negativos exigem falha de autorização do host, para não passarem por acaso.

### 1:45–2:20 · O ciclo completo na testnet
**Tela:** `PLAN_ID=<n> scripts/e2e-zk.sh` acelerado até o `execute`; depois a tx `execute` no
stellar.expert mostrando a chamada interna `vault.release`.
> Na testnet: plano criado, depósito, carência antes do prazo recusada com erro 305, o keeper abre a
> carência, dois guardiões confirmam, e o execute chama o Cofre por dentro. Os herdeiros recebem.

### 2:20–2:40 · Riscos de composição
**Tela:** `docs/composability-risks.md`: seções 1 (upgrade), 2 (reentrada, tabela de pilhas) e 5
(faixas de erro).
> Documentamos os riscos de composição: upgrade de uma dependência que muda o formato dos dados,
> upgrade malicioso, reentrada, que a Soroban proíbe e que nosso grafo nem tenta. E um achado real:
> o erro 11 da SAC chegava como se fosse o nosso erro 11. Agora cada contrato tem a própria faixa.

### 2:40–3:00 · Friction log e fechamento
**Tela:** `docs/friction-log.md`, itens 8, 12 e 14.
> No friction log, o achado mais forte: o `ctg wire` tratava IDs de contrato como apelidos de
> identidade, quebrando justamente a ligação entre contratos. Mostramos a causa no código e o
> contorno. Quatro contratos, um protocolo de herança, tudo pelo Caatinga.

**Corte se passar do tempo:** reduzir o bloco 1:45–2:20 para só a tx `execute`.
