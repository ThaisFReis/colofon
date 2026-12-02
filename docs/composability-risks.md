# Riscos de composabilidade

Quatro contratos que chamam uns aos outros, mais a SAC do ativo. Este documento lista o que pode
dar errado **na composição**: dependências que mudam, chamadas reentrantes, autorização entre
contratos, ligações e erros que atravessam a fronteira. Riscos do fluxo ZK estão em
[`zk-threat-model.md`](zk-threat-model.md); a arquitetura, em [`architecture.md`](architecture.md).

## 1. Upgrade de uma dependência

| Risco | Exemplo | Mitigação |
| --- | --- | --- |
| **Formato de dados incompatível** | O Registro ganha um campo em `PlanConfig` e é atualizado com `ctg upgrade`; o Gatilho e o Cofre, ainda com o formato antigo, falham ao decodificar o `Plan` (structs da Soroban são mapas com chaves fixas). | Todos os contratos usam os tipos do crate `heranca-types`: uma mudança quebra a compilação de todos ao mesmo tempo. Regra operacional: mudou `heranca-types`, faz `ctg upgrade` dos quatro na mesma janela e roda `ctg regression`/`npm test`. Campos novos só com valor padrão, ou em uma struct nova versionada. |
| **Upgrade malicioso ou com bug** | Um admin comprometido troca o WASM do Gatilho por um que chama `vault.release` em qualquer plano, ou o do verificador por um que aceita qualquer prova. | Testnet: admin único (a identidade de deploy). Mainnet: admin multisig com prazo de espera, aviso aos titulares e direito de saída (`revoke` + `withdraw`) antes do upgrade valer; ou contratos congelados depois da auditoria. |
| **ID novo quebra as ligações** | `ctg deploy --upgrade` dá um ID novo ao Gatilho, mas o Registro e o Cofre continuam apontando para o antigo (`set_trigger` não troca). | Para trocar código, `ctg upgrade` (mesmo ID, ligações preservadas). Um ID novo para uma dependência exige reimplantar quem depende dela: foi o que fizemos ao introduzir o Gatilho (`ctg deploy --upgrade` no grafo inteiro, com histórico em `caatinga.artifacts.json`). |
| **Chave do circuito muda** | Mudar o circuito gera nova chave de verificação; provas antigas deixam de valer e o verificador precisa ser atualizado. | `ctg zk build --embed-vk` → `ctg build verifier` → `ctg upgrade verifier` (mesmo ID). `ctg status` acusa quando a chave mudou desde a última prova. |

## 2. Reentrada

A Soroban proíbe que um contrato seja chamado de novo enquanto já está na pilha: o host aborta a
transação. O grafo de chamadas do protocolo também não tem ciclos em tempo de execução:

| Entrada | Pilha máxima |
| --- | --- |
| `registry.create_plan` | Registro → Gatilho (`register` não chama o Registro) |
| `registry.update_plan` | Registro → Gatilho (`state`, só leitura) |
| `trigger.execute` | Gatilho → Registro (retorna) → Gatilho → Cofre → Registro (retorna) |
| `vault.claim_zk` | Cofre → Registro (retorna) → Cofre → Verificador (retorna) → Cofre → SAC |

Mesmo assim, as funções seguem "efeitos antes de interações": o Gatilho grava `Executed` antes de
chamar `vault.release`; o Cofre grava `paid`, `balance` e o nullifier antes de `transfer`.

## 3. Autorização entre contratos

| Aresta | Garantia | Teste |
| --- | --- | --- |
| Registro → `trigger.register` | `registry.require_auth()` só é satisfeito quando o Registro é o chamador direto | `only_the_registry_can_register_a_plan` |
| Gatilho → `vault.release` | `trigger.require_auth()` idem; ninguém mais libera o Cofre | `only_the_trigger_can_release_the_vault`, `only_trigger_can_release` |
| `execute` sem assinatura | O Gatilho autoriza o Cofre por ser o invocador; nenhuma conta precisa assinar | `execute_release_works_without_any_signature` |
| `confirm_death` | Exige a assinatura do próprio guardião | `confirm_death_requires_the_guardian_signature` |

Os testes negativos exigem falha **de autorização do host** (`Err(Err(_))`), não um erro de regra
do contrato, para não passarem por acidente.

## 4. Ligações (wiring)

- **Janela entre deploy e wire:** antes do `ctg wire`, o Registro não tem Gatilho
  (`create_plan` → `NotLinked`) e o Cofre não tem Gatilho (`release` → `NotLinked`). A falha é
  segura: nada é criado nem liberado. O `ctg deploy` do grafo já roda o wire em seguida.
- **Religar para outro endereço:** `set_trigger` é idempotente com o mesmo endereço e recusa
  trocar (`AlreadyLinked`). Isso impede um admin de desviar o Cofre para outro "gatilho" depois do
  deploy, ao custo de exigir reimplantação para trocar.
- **Conferência:** três `postDeployRead` checam as ligações depois de cada wire, e o `ctg smoke`
  confere de novo com três leituras próprias (`smoke.reads` no `caatinga.config.ts`).

## 5. Erros que atravessam contratos

Um erro de contrato chega ao chamador só como `Error(Contract, #n)`, sem dizer de qual contrato
veio. Nos testes, o erro 11 da SAC (saldo desautorizado) foi lido como `SharesExceeded = 11` do
Cofre. Por isso cada contrato usa uma faixa própria:

| Faixa | Contrato |
| --- | --- |
| 1–13 | SAC (ativo) |
| 101–115 | Cofre |
| 201–210 | Registro |
| 301–308 | Gatilho |

## 6. O ativo como dependência

- **Ativo arbitrário:** qualquer titular pode criar um plano com qualquer contrato de token. A
  contabilidade do Cofre é por plano e cada plano só move o próprio ativo: um token falso só
  afeta o plano que o usa.
- **Emissor:** o USDC da Circle pode congelar o saldo do Cofre (`auth_revocable`), mas não
  retirá-lo (`auth_clawback_enabled = false`, conferido em 01/12/2026). Um congelamento trava
  todos os planos naquele ativo porque o Cofre é um endereço só; para mainnet, um Cofre por plano
  ou por titular isola isso (`zk-threat-model.md`, T21–T23).
- **Pagamento que falha:** destino sem trustline ou desautorizado faz a transferência falhar, e a
  transação inteira reverte (nullifier e `paid` não ficam gravados).

## 7. Vida útil das dependências (TTL)

Se a instância ou o código de um contrato arquivar, toda chamada que passa por ele falha até
alguém restaurar a entrada. Como o Gatilho e o Cofre leem o Registro em toda operação, o Registro
é o ponto mais sensível. O keeper chama `bump` nos três contratos antes do TTL vencer (ver
[`costs.md`](costs.md): o aluguel do código e da instância é cobrado só no `bump`, não dos usuários).

## 8. IDs vindos dos artefatos

Scripts, keeper e frontend resolvem os IDs de `caatinga.artifacts.json` (ou dos bindings gerados
por `ctg generate`), nunca de valores fixos. Um artefato desatualizado apontaria para contratos
antigos: `ctg status --strict` falha nesse caso, e o histórico do arquivo permite `ctg rollback`.
