# Gestão de chaves

Nenhum segredo fica no repositório. Este documento lista cada chave, quem a guarda, o que ela
pode fazer e como trocá-la.

| Chave | Quem guarda | Pode | Não pode |
| --- | --- | --- | --- |
| **Titular** | O próprio titular (carteira, idealmente smart wallet com passkey) | Criar e mudar o plano enquanto ativo, depositar, sacar antes da liberação, fazer check-in, revogar | Mexer no plano depois da execução |
| **Guardião** | Cada guardião | Confirmar a morte durante a carência | Liberar fundos sozinho (precisa da maioria e da carência vencida) |
| **Herdeiro** | Cada herdeiro | Receber no endereço registrado; o segredo do ZK sozinho não basta | — |
| **Keeper** | O operador do keeper (qualquer pessoa pode rodar um) | Pagar taxas para `start_grace`, `execute`, `bump` | Mover fundos, mudar planos, escolher destino: essas funções não dão poder a quem chama |
| **Admin dos contratos** | Quem implantou (`heranca-titular` na testnet) | `upgrade` dos contratos, `set_trigger` uma única vez | — (é a chave mais sensível: ver abaixo) |
| **Emissor do TUSDC** | Só na testnet (`heranca-emissor`) | Emitir o ativo de teste | — |

## Keeper

- **Onde fica o segredo:** em variável de ambiente (`KEEPER_SECRET`), em secret do CI ou do
  orquestrador, ou numa identidade local do Stellar CLI (`KEEPER_IDENTITY`, guardada em
  `~/.config/stellar/identity/`, fora do repositório). O serviço não grava o segredo em disco nem
  em log; `/health` mostra só a chave pública.
- **Por que o risco é baixo:** a conta do keeper só paga taxas. Se vazar, o atacante consegue
  chamar `start_grace`/`execute`/`bump`, que qualquer pessoa já pode chamar e que o contrato só
  aceita quando as regras permitem. O prejuízo máximo é o saldo de XLM da conta.
- **Saldo:** manter na conta só o necessário para taxas e aluguel (`docs/costs.md`: ≈ 122 XLM por
  renovação semestral dos contratos na testnet). Alerta quando o saldo cair abaixo do mínimo.
- **Rotação:** gerar a chave nova (`stellar keys generate`), financiar, trocar `KEEPER_SECRET` ou
  `KEEPER_IDENTITY`, reiniciar o serviço, esvaziar a conta antiga. Nada nos contratos muda: o
  keeper não é registrado em lugar nenhum.
- **Várias instâncias:** permitido. A idempotência on-chain (`WrongState`) e a chave de ação no
  banco impedem efeitos duplicados; no pior caso, uma taxa a mais.

## Admin dos contratos

Hoje (testnet) é uma chave única. Ela pode trocar o código de qualquer contrato com
`ctg upgrade`, o que inclui um código que libera fundos. Antes da mainnet:

1. Admin multisig (ex.: 3 de 5) sem a equipe como signatária única.
2. Upgrade com prazo de espera anunciado, para o titular poder revogar e sacar antes.
3. Ou desligar o upgrade depois da auditoria.

## O que nunca vai para o git

`.gitignore` cobre: `.demo/` (segredos dos herdeiros gerados na demo), `circuits/**/input.json`
(entrada da prova com segredo), `keeper/data/` (banco e logs), `.env*`, `target/`, `node_modules/`.
A `heir-tree` grava arquivos com segredos com permissão 0600.
