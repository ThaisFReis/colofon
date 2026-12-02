# Modelo de ameaças: prova de herdeiro (ZK)

Escopo: o circuito `circuits/heir_membership/main.circom`, o verificador Groth16 gerado pelo
Caatinga (`contracts/verifier`), o `vault.claim_zk` e a ferramenta off-chain `tools/heir-tree`.
Os demais riscos do protocolo (gatilho, guardiões, inventário) ficam no whitepaper.

Estado: testnet, dezembro de 2026. Cerimônia de desenvolvimento, sem auditoria.

## O problema que o ZK resolve

Num testamento on-chain comum, a lista de herdeiros e as partes de cada um ficam públicas
desde a criação do plano, às vezes por décadas. Aqui o titular publica só uma raiz de Merkle.
Depois da liberação, cada herdeiro prova que está na árvore e recebe sua parte, sem revelar quem
são os outros nem quantos são.

## Construção

| Elemento | Definição |
| --- | --- |
| Folha | `Poseidon₄(1, secret, bps, recipient_hash)`: o destino de cada herdeiro é fixado pelo titular na criação do plano |
| Nó interno | `Poseidon₂(esq, dir)` |
| Folha vazia | `0` |
| Árvore | profundidade 8 (até 256 folhas) |
| Nullifier | `Poseidon₃(2, secret, plan_id)` |
| Destino | `recipient_hash = primeiros 31 bytes de sha256(XDR do Address)` |
| Sinais públicos (nesta ordem) | `root`, `bps`, `plan_id`, `nullifier`, `recipient_hash` |
| Privados | `secret`, `path_elements[8]`, `path_indices[8]` |
| Tamanho | 2.460 restrições, curva BLS12-381, Groth16 |

O Poseidon usa os parâmetros do corpo escalar do BLS12-381 gerados com o script de referência
(`poseidon255.circom`, de jmagan/poseidon-bls12381-circom), que são os mesmos do crate
`soroban-poseidon`, auditado pela Halborn em março de 2026. A ferramenta off-chain calcula a
árvore com esse crate, portanto com o mesmo código das funções de host da Soroban.

No `claim_zk(plan_id, recipient, bps, nullifier, proof)`, o **contrato** monta os sinais públicos:
a raiz é lida do Registro, o `plan_id` vem do argumento e o `recipient_hash` é calculado a partir
do `recipient`. Quem chama só escolhe `bps`, `nullifier` e a prova. Antes de pagar, o Cofre
exige plano liberado, `1 ≤ bps ≤ 10.000`, nullifier na forma canônica e ainda não usado, prova
válida e soma paga ≤ total congelado. Os efeitos são gravados antes da transferência.

## O que a prova garante

Supondo a cerimônia honesta e o Poseidon resistente a colisões:

1. **Pertencimento.** Quem reclama conhece um `secret` e uma parte `bps` cuja folha está na árvore
   comprometida no Registro para aquele plano.
2. **Parte correta.** O `bps` pago é o que foi comprometido na folha. Inflar a parte invalida a prova.
3. **Uma vez por folha.** O nullifier é determinístico (segredo + plano). Uma segunda prova da mesma
   folha gera o mesmo nullifier, que o Cofre recusa.
4. **Destino fixado pelo titular.** O `recipient_hash` faz parte da folha e é calculado pelo
   contrato a partir do `recipient`. Só o endereço que o titular registrou para aquele herdeiro
   recebe. Isso fecha dois ataques: copiar a prova do mempool e trocar o destino, e usar um
   segredo vazado para gerar uma prova com outro destino.
5. **Prova presa ao plano.** Uma prova do plano 1 não vale no plano 2, mesmo com a mesma raiz,
   porque o `plan_id` e o nullifier entram nos sinais públicos.
6. **Sem vazamento do segredo.** A prova é de conhecimento zero: não revela `secret`, posição na
   árvore nem os irmãos do caminho.

## O que a prova não garante

- **Que o herdeiro ainda controla o endereço registrado.** Receber exige o segredo **e** o endereço
  que o titular registrou. Se o herdeiro perder a carteira, a parte fica presa até o titular
  atualizar o plano (enquanto ativo); depois da morte, não há como trocar o destino. Por isso o
  destino recomendado é uma smart wallet com passkey e recuperação por guardiões.
- **Sigilo do segredo por si só.** Um segredo vazado não paga ninguém além do herdeiro, mas revela
  o nullifier antes da hora e permite a quem o tiver acionar o saque *para o herdeiro*.
- **Que as partes somam 100%.** Ninguém consegue verificar isso on-chain, porque a lista é secreta.
  A ferramenta `heir-tree` recusa planos que não somam 10.000 bps, mas um titular com outra
  ferramenta pode comprometer folhas que somam mais. O Cofre impede que o total pago passe do
  congelado (`SharesExceeded`); nesse caso quem reclama por último fica sem a parte.
- **Que o titular morreu.** Isso cabe ao Gatilho (inatividade, carência e guardiões), não à prova.
- **Que o herdeiro é quem diz ser.** A prova não é identidade civil, nem substitui inventário.

## Premissas de confiança

| Premissa | Situação atual | Para mainnet |
| --- | --- | --- |
| Cerimônia Groth16 | Dev, uma parte (`ctg zk build --allow-dev-ceremony`). Quem guardou o *toxic waste* consegue forjar provas para qualquer raiz. | MPC com várias partes, importada com `ctg zk import-ceremony`. O Caatinga bloqueia mainnet com cerimônia de dev. |
| Parâmetros do Poseidon | Gerados para o BLS12-381 com o script de referência (128 bits de segurança) e auditados no `soroban-poseidon`. O circuito é um repositório pequeno de terceiro (MIT). | Revisão independente do circuito e dos parâmetros. |
| Verificador | Código gerado pelo Caatinga, com a chave embutida. O admin pode fazer `upgrade` e trocar o WASM por um que aceite qualquer prova. | Admin multisig com prazo de espera, ou upgrade desativado depois da auditoria. |
| Cofre e Registro | O admin pode fazer `upgrade` e, portanto, mover todo o saldo. | Idem: multisig, prazo de espera e direito de saída do titular. |
| Emissor do ativo | A Circle pode congelar (não retirar) o USDC do Cofre: `auth_revocable = true`, `auth_clawback_enabled = false`. | Sem mitigação on-chain; isolar com um Cofre por plano (T21–T23). |
| Gatilho | Contrato `trigger`: libera só depois de inatividade + carência + maioria dos guardiões; o titular cancela com um check-in. `start_grace`/`execute` podem ser chamados por qualquer pessoa. Guardiões em conluio ainda precisam esperar inatividade e carência sem nenhum check-in do titular. | Prazos longos (ex.: 90 + 30 dias) e notificações em vários canais pelo keeper. |

## Ameaças e mitigações

| # | Ameaça | Vetor | Mitigação | Evidência |
| --- | --- | --- | --- | --- |
| T1 | Prova forjada | Prova que não corresponde a nenhuma folha | Verificação Groth16 on-chain com a chave embutida | `malformed_proof_point_is_rejected`; rejeitada **no ledger** na tx `7df3b668…` (`#110`) |
| T2 | Front-running | Copiar a prova do mempool e trocar o destino | `recipient_hash` calculado pelo contrato entra nos sinais públicos e na folha | `proof_with_swapped_recipient_is_rejected` |
| T3 | Replay | Reenviar a mesma prova | Nullifier gravado antes do pagamento | `replayed_proof_is_rejected`; testnet `#109` |
| T4 | Maleabilidade do Groth16 | Re-randomizar uma prova válida (gera outra prova válida para os mesmos sinais) | Inútil aqui: os sinais (e o nullifier) são os mesmos, então cai em T3 | — |
| T5 | **Aliasing de corpo no nullifier** | Enviar `nullifier + r`: o `Fr` reduz módulo r e a prova vale, mas a chave de armazenamento é outra | O Cofre exige nullifier canônico (`< r`), erro `NonCanonicalNullifier` | `non_canonical_nullifier_cannot_double_claim`; testnet `#112` |
| T6 | Aliasing na raiz | Plano com raiz `≥ r` | O Registro recusa raiz não canônica (`InvalidRoot`) | teste `create_plan_rejects_non_canonical_root` |
| T7 | Parte inflada | Declarar `bps` maior que o comprometido | `bps` é sinal público ligado à folha | `proof_with_inflated_share_is_rejected` |
| T8 | Nullifier forjado | Trocar o nullifier para driblar o controle de replay | O nullifier é restrito a `Poseidon(2, secret, plan_id)` | `proof_with_forged_nullifier_is_rejected` |
| T9 | Prova de outro plano | Reusar a prova num plano com a mesma raiz | `plan_id` nos sinais públicos | `proof_from_another_plan_is_rejected` |
| T10 | Nó interno usado como folha | Segunda pré-imagem entre níveis da árvore | Folha usa Poseidon de 3 entradas (`t=4`) e nó usa de 2 (`t=3`): permutações com parâmetros diferentes, mais a etiqueta `1` | Construção |
| T11 | Nullifier igual a uma folha | Se `plan_id = bps`, nullifier e folha teriam a mesma pré-imagem | Etiquetas de domínio diferentes (`1` folha, `2` nullifier) | Construção |
| T12 | Reclamar uma folha vazia | Provar pertencimento de uma folha `0` | Exigiria achar `secret` com `Poseidon₄(1, secret, bps, recipient_hash) = 0` (pré-imagem) | Construção |
| T13 | Caminho mal formado | `path_indices` fora de `{0,1}` para misturar esquerda e direita | Restrição `b·(b−1) = 0` em cada índice | Construção |
| T14 | Soma das partes > 100% | Titular compromete folhas demais | Teto `paid ≤ frozen` no Cofre | Construção; `SharesExceeded` |
| T15 | Pagamento que falha no meio | Destino sem trustline ou desautorizado | Transação atômica: se a transferência falha, o nullifier não é gravado e o herdeiro tenta de novo | `failed_payout_reverts_atomically`; testnet SAC `#13` |
| T16 | Claim antes da morte | Reclamar com o plano ativo | `NotReleased`; só o Gatilho libera, e só após inatividade + carência + maioria dos guardiões | `claim_before_release_is_rejected`; crate `trigger` (13 testes, incluindo `only_the_trigger_can_release_the_vault`) |
| T17 | Plano parado por anos | O TTL máximo da rede (~180 dias) é menor que a vida de um plano; plano, estado no Cofre ou instância arquivam e `release`/`claim` param até alguém restaurar | Toda chamada renova o TTL do que toca; `bump(plan_id)` no Cofre e no Registro, sem autorização, para o keeper chamar periodicamente. Entrada arquivada não some nem volta "vazia": precisa ser restaurada (com taxa), então o nullifier nunca é esquecido | `bump_renews_vault_and_registry_ttls`, `bump_extends_plan_ttl` |
| T18 | Ativo malicioso | Plano criado com um contrato de token falso | Contabilidade isolada por plano: um token falso só afeta o próprio plano; a Soroban proíbe reentrada | Construção |
| T19 | Colisão do destino | Dois endereços com o mesmo `recipient_hash` | sha256 truncado a 248 bits: ~124 bits contra colisão | Construção |
| T20 | Erro de outro contrato confundido com erro do Cofre | O erro 11 da SAC era lido como `SharesExceeded` | Faixas próprias: Cofre 101–112, Registro 201–203 | Achado no `failed_payout_reverts_atomically` |
| T21 | Emissor congela o Cofre | O USDC da Circle na Stellar tem `auth_revocable = true` (conferido na mainnet em 01/12/2026; emissor `GA5ZSEJY…KZVN`, multisig 2 de 4). A Circle pode desautorizar o saldo do contrato Cofre na SAC, e todo `claim`/`withdraw` reverte enquanto durar o bloqueio | Não há como impedir on-chain. O dinheiro não é perdido (`auth_clawback_enabled = false`): volta a ser pagável quando o emissor reautorizar. Documentar no app; ver T22 | Consulta ao Horizon |
| T22 | Um bloqueio atinge todos os planos | O Cofre guarda os fundos de todos os planos num único endereço: um bloqueio motivado por um titular trava os herdeiros de todos | Recomendação para mainnet: um Cofre por plano (fábrica) ou por titular, para isolar bloqueios e upgrades | Decisão de arquitetura pendente |
| T23 | Ativo com clawback | Se o emissor tiver `auth_clawback_enabled`, pode retirar o saldo do Cofre; a contabilidade (`frozen`) fica maior que o saldo real e os últimos `claim` revertem para sempre | O USDC da Circle não tem clawback hoje, mas `auth_immutable = false` permite ativar no futuro (só para trustlines novas). Recomendação: o app alertar ou recusar ativos com clawback; checar a flag do emissor no `create_plan` via off-chain | Consulta ao Horizon |
| T24 | Resto de arredondamento | `total × bps / 10.000` trunca; frações de stroop ficam no Cofre sem dono (no máximo 1 stroop por herdeiro) | Aceito: valor desprezível. No modo ZK não dá para saber quem é o "último" herdeiro para entregar o resto | Construção |
| T25 | Mesmo plano em dois Cofres | Se o titular implantar outro Cofre apontando para o mesmo Registro e depositar de novo, cada herdeiro reclama nos dois (o nullifier é por Cofre) | Sem vítima: o dinheiro extra é do próprio titular, que já conhece os segredos. Para fechar, o Registro pode gravar o Cofre autorizado de cada plano | Auditoria |
| T26 | `verify_proof` público com chave do chamador | Quem integrar o verificador usando `verify_proof` aceita provas feitas com qualquer chave | O Cofre usa só `verify_proof_embedded`. `verify_proof` fica porque o `ctg zk invoke` sem `--embed-vk` precisa dele; não é usado por nenhum contrato do protocolo | `vault.claim_zk` |
| T27 | Segredo vazado | O segredo do herdeiro aparece num documento público (testamento protocolado no probate, que é registro público na maioria dos estados dos EUA) ou é roubado | A folha inclui o `recipient_hash` do herdeiro; com outro destino a folha não está na árvore e o witness não existe | `scripts/test-circuit.sh` (casos "segredo vazado"); testnet plano 3; `leaked_secret_with_other_recipient_is_not_a_leaf` |

## Vazamentos residuais de privacidade

O que continua público, mesmo com ZK:

- **Na criação:** titular, ativo e valores depositados (são transações comuns).
- **No saque:** a parte (`bps`) de quem reclamou, o valor, o endereço de destino e o horário.
  Somando as partes já reclamadas, dá para saber quanto falta e, no fim, quantos herdeiros houve.
  O destino é fixado na criação do plano: se o herdeiro quiser um endereço só para isso, deve
  informá-lo ao titular antes.
- **Para os próprios herdeiros:** cada herdeiro recebe os irmãos do seu caminho. Como a subárvore
  vazia tem hash conhecido, ele consegue saber quais regiões da árvore estão ocupadas e estimar
  quantos herdeiros existem. Melhoria: preencher as folhas vazias com valores aleatórios em vez
  de `0` (o circuito não muda; só a ferramenta).
- **Correlação:** o relayer, a taxa e o horário podem ligar o saque a uma pessoa.

Os segredos têm 248 bits aleatórios, então a raiz e as folhas não revelam nada por força bruta.

## Riscos operacionais

| Risco | Efeito | Mitigação |
| --- | --- | --- |
| Herdeiro perde o segredo | Perde a parte para sempre | Futuro: modo híbrido em que os guardiões reemitem a folha antes da execução |
| Segredo vazado (ex.: escrito num testamento que vira público no probate dos EUA) | Não permite receber: o destino está na folha. No máximo, alguém aciona o saque para o próprio herdeiro | O testamento só precisa citar o plano (contrato e `plan_id`), nunca o segredo |
| Herdeiro perde a carteira registrada | A parte fica presa | Smart wallet com passkey e recuperação por guardiões; o titular atualiza o destino enquanto o plano está ativo |
| Titular conhece todos os segredos | Poderia reclamar tudo depois da liberação | Aceitável: o dinheiro é dele até a execução, e a liberação exige o Gatilho |
| `plan.json` com segredos em disco | Vazamento | Fica em `.demo/` (fora do git); em produção os segredos vão só para os envelopes |

## Achado corrigido durante esta análise

**T5, aliasing de corpo no nullifier (gravidade alta).** A primeira versão do `claim_zk` convertia
o nullifier com `Fr::from_u256`, que reduz módulo r, mas usava o valor original como chave de
armazenamento. Como `nullifier + r` ainda cabe em 256 bits, a mesma prova valia duas vezes. Um
herdeiro com 40% podia reclamar 80% antes dos outros; o teto `paid ≤ frozen` limitava o total,
mas não protegia a parte de cada um. A correção exige forma canônica. O teste reproduz o ataque,
e o contrato na testnet foi atualizado com `ctg upgrade vault` (mesmo ID). A mesma tentativa
agora falha com `Error(Contract, #112)`.

## Antes da mainnet

1. Cerimônia MPC importada com `ctg zk import-ceremony`.
2. Auditoria do circuito, do Cofre e dos parâmetros do Poseidon.
3. Upgrades com multisig e prazo de espera, ou congelados.
4. Um Cofre por plano (ou por titular) para isolar bloqueios do emissor, e alerta para ativos com clawback.
5. Keeper chamando `bump` nos planos ativos antes de o TTL vencer.
6. Folhas vazias aleatórias na ferramenta.
7. Fluxo de entrega dos segredos (envelopes, advogado, carta de instruções criptografada), nunca dentro do testamento.
