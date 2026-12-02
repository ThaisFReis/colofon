# Compliance e premissas de risco

Versão de 01/12/2026, para testnet. Este documento resume pesquisa jurídica com fontes; **não é
parecer**. Os pontos da seção "Só um advogado fecha" precisam de assessoria no Brasil e nos EUA
antes de qualquer uso com dinheiro real.

## Premissas do produto

1. **Não substitui testamento nem inventário.** O protocolo resolve o acesso (a chave) e prepara o
   inventário. A herança continua sujeita à lei de sucessões de cada país.
2. **Ato unilateral e revogável.** O plano é declarado só pelo titular, que pode mudá-lo ou
   cancelá-lo enquanto estiver ativo. Os herdeiros não assinam nem aceitam nada em vida.
3. **Conta do espólio por padrão.** Os fundos liberados vão para uma conta controlada pelo
   inventariante (Brasil) ou executor (EUA) e pelos herdeiros. A distribuição direta é exceção.
4. **Não custodial.** Nenhuma pessoa da equipe tem chave sobre os fundos, escolhe guardiões ou
   cobra sobre o valor guardado. Funções de manutenção (`start_grace`, `execute`, `bump`) podem ser
   chamadas por qualquer pessoa.
5. **Sem conversão para reais dentro do app.** O saque em moeda local é feito pelo herdeiro numa
   prestadora autorizada que ele escolher. O app mostra caminhos, não intermedeia.
6. **Testnet.** Só ativos de teste. Nenhum fundo real.

## Brasil

### Sucessões

| Tema | Situação | Consequência no produto |
| --- | --- | --- |
| Saisine (CC art. 1.784) e legítima de 50% (arts. 1.845–1.846) | Confirmados | A herança passa aos herdeiros na morte e precisa ser inventariada. O app alerta quando a divisão fere a legítima |
| **Vedação ao pacto sucessório (CC art. 426)**: "não pode ser objeto de contrato a herança de pessoa viva" | Confirmado; alcance discutido na doutrina | Por isso a premissa 2: o plano é declaração unilateral e revogável, sem aceite dos herdeiros |
| **Forma do testamento** (arts. 1.857 e 1.862) | Confirmado | Pagar direto aos herdeiros conforme o plano pode ser lido como disposição de última vontade sem forma legal. Distribuição direta só com testamento público que a preveja, ou após formal de partilha ou acordo homologado |
| Colação e adiantamento de legítima (arts. 544, 2.002) | Confirmado em fonte secundária | Pagamentos desiguais entram no relatório para a partilha conferir |
| Dívidas do espólio antes da partilha | Não verificado no texto da lei | Outra razão para a conta do espólio ser o padrão |
| Inventariante digital (STJ, REsp 2.124.424/SP, 3ª Turma, 09/09/2025) | Confirmado | Trata de aparelhos, não de carteiras. O protocolo não substitui a decisão judicial; o relatório serve de prova |
| Reforma do Código Civil (PL 4/2025) | Em tramitação no Senado (última movimentação localizada: 30/06/2026) | Não usar como base. O whitepaper deve deixar de citá-la como "reforço" |

### Tributos

| Tema | Situação |
| --- | --- |
| ITCMD | Progressividade obrigatória pela EC 132/2023; teto de 8% pela Resolução do Senado 9/1992; LC 227/2026 traz normas gerais sem fixar alíquotas. Estados ainda adaptando leis. Competência pode ser do estado do inventário, não só do domicílio. **O relatório dá estimativa com ressalvas, nunca valor final** |
| IR na transmissão | Art. 23 da Lei 9.532/1997 permite valor de mercado ou valor da declaração. STJ (2ª Turma, out/2025) afastou IRPF na transmissão pelo valor histórico, num caso de cotas de fundo; aplicar a cripto é analogia |
| DeCripto (IN RFB 2.291/2025) | Envio mensal desde 01/07/2026 por exchanges, inclusive estrangeiras que atuam no Brasil. Não obriga o titular do cofre; o titular continua declarando no IR |

### Prestadora de serviços de ativos virtuais (Banco Central)

- A Lei 14.478/2022 (art. 5º) e a Res. BCB 520/2025 (art. 4º) alcançam quem executa, **em nome de
  terceiros**, troca, transferência, custódia ou administração de ativos virtuais ou de
  instrumentos que dão controle sobre eles.
- Nenhuma norma localizada exclui software, autocustódia, protocolo descentralizado ou contrato
  inteligente. A Res. 520 define contrato inteligente e menciona finanças descentralizadas e
  autocustódia, mas não cria exceção.
- As resoluções 519, 520 e 521 estão em vigor desde 02/02/2026. O prazo de 270 dias para quem já
  operava pedir autorização terminou por volta de 30/10/2026. Projeto novo não tem transição, e a
  prestadora precisa ter sede e administração no Brasil.
- Em setembro de 2026 o BCB propôs comunicar ao Coaf transferências de US$ 10 mil ou mais de e para
  carteiras autocustodiadas (Voto BCB 107/2026).

**Leitura:** com as premissas 4 e 5, a tese de não enquadramento é defensável, mas não há
manifestação do BCB que a confirme. O que aumenta o risco, e como o produto responde:

| Fator | Risco | Resposta no desenho |
| --- | --- | --- |
| Conversão para reais via anchor | Alto (troca e câmbio, Res. 521) | Fora do app; o herdeiro usa prestadora autorizada por conta própria |
| Chave de admin com upgrade | Alto (controle de instrumento) | Testnet: admin único, documentado. Mainnet: multisig com prazo de espera, sem a equipe como signatária única, ou contratos imutáveis |
| Keeper operado pela equipe | Médio | Funções públicas; qualquer pessoa pode rodar o keeper (código aberto) |
| Taxa sobre o valor guardado | Médio | Não cobrar sobre o valor custodiado |
| Guardiões indicados pela equipe | Médio | O titular escolhe; a equipe não pode ser guardiã |
| Front-end que monta a transação | Baixo a médio | Código aberto, sem chaves de sessão; o contrato pode ser usado por outras interfaces |

### LGPD

Nada pessoal fica on-chain em texto aberto: os herdeiros aparecem só como uma raiz de Merkle.
Hashes ainda podem ser dado pessoal pseudonimizado. Dados de herdeiros e guardiões fora da cadeia
ficam criptografados e sob controle do titular; registrar base legal e tratamento antes da mainnet.

## Estados Unidos

| Tema | Situação | Consequência no produto |
| --- | --- | --- |
| Estate tax de não residente | O espólio precisa declarar (Form 706-NA) se os bens situados nos EUA passarem de US$ 60 mil; tecnicamente é um crédito de US$ 13 mil (IRC §2102), não uma "isenção". Não há tratado de estate tax Brasil–EUA | Avisar brasileiros com ativos ligados aos EUA |
| **Situs de cripto** | Sem regra do IRS. O USDC poderia ser bem americano se tratado como dívida da Circle (IRC §2104(c), Reg. §20.2104-1); mas o regulamento diz que moeda não é dívida, e os termos da Circle falam em "stored value" e direito de resgate. BTC em autocustódia tende a ficar fora. Ativos em exchange americana: risco maior | **Nunca prometer** que o ativo "fica fora dos EUA" ou que autocustódia elimina o imposto |
| Base de custo | Step-up para o valor de mercado na data do óbito (IRC §1014) | O relatório registra a cotação da data do óbito |
| Acesso de fiduciários (RUFADAA) | Adotada em ~46–47 estados. Nenhuma fonte diz se um contrato inteligente é "custodian" ou se o plano é "online tool" | O testamento do titular deve citar o protocolo como instrução de acesso |
| Validade como transferência fora do inventário | Nenhuma lei estadual de transfer-on-death para cripto; nenhum precedente sobre contrato inteligente como substituto de testamento | O plano não é testamento. Conta do espólio sob o executor nomeado como padrão para usuários com bens nos EUA |
| FinCEN (FIN-2019-G001) e OFAC (guia de 2021) | Confirmados como referências | Software sem poder sobre fundos; triagem de endereços sancionados no front-end |
| Privacidade dos herdeiros | O executor precisa identificar herdeiros no processo | Revelar a lista ao executor por canal criptografado, nunca on-chain |
| **Chave ou segredo em documento público** | Testamento e documentos do probate costumam virar registro público do tribunal; a prática recomendada é nunca pôr chaves no testamento | O testamento só cita o plano (contrato e `plan_id`). E mesmo que o segredo do herdeiro vaze, ele não basta: o destino de cada herdeiro está na folha da árvore (`docs/zk-threat-model.md`, T27) |

## Emissor do ativo (USDC da Circle na Stellar)

Conferido na mainnet em 01/12/2026 (Horizon, emissor `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`,
SAC `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`):

| Flag | Valor | Efeito |
| --- | --- | --- |
| `auth_revocable` | true | A Circle pode congelar o saldo do Cofre; os pagamentos param até ela liberar |
| `auth_clawback_enabled` | false | A Circle não pode retirar o USDC do Cofre |
| `auth_immutable` | false | As flags podem mudar no futuro |
| Assinatura da conta emissora | multisig 2 de 4 | Nenhuma chave sozinha altera as flags |

Como o Cofre guarda os planos num endereço só, um bloqueio atinge todos. Recomendação para
mainnet: um Cofre por plano ou por titular. Detalhes em `docs/zk-threat-model.md` (T21–T23).

## Só um advogado fecha

**Brasil**
- Se a equipe, sem poder sobre fundos e sem taxa, "executa em nome de terceiros" (Res. 520, art. 4º); consulta formal ao BCB.
- Alcance do art. 426 do CC sobre um plano on-chain unilateral e revogável.
- Como amarrar a distribuição direta a um testamento público.
- Competência e base do ITCMD para cripto e bens no exterior.
- Se algum elemento do produto configura valor mobiliário (CVM).

**EUA**
- Se o USDC é dívida (§2104(c)) ou moeda/stored value para fins de situs.
- Se o protocolo é "custodian" ou "online tool" na lei do estado de domicílio.
- O que o executor precisa apresentar (letters testamentary) e como a conta do espólio reconhece essa autoridade.

## Fontes

- Código Civil: https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm
- Lei 9.532/1997: https://www.planalto.gov.br/ccivil_03/leis/l9532.htm
- Lei 14.478/2022: https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14478.htm
- Decreto 11.563/2023: https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/decreto/d11563.htm
- Res. BCB 520/2025: https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20BCB&numero=520
- Res. BCB 519/2025 (PDF): https://www.migalhas.com.br/arquivos/2025/11/9E23FD675329EB_Resolucao519.pdf
- Res. BCB 521/2025: https://www.legisweb.com.br/legislacao/?id=486182
- Voto BCB 157/2025: https://normativos.bcb.gov.br/Votos/BCB/2025157/Voto_do_BC_157_2025.pdf
- Voto BCB 107/2026: https://normativos.bcb.gov.br/Votos/BCB/2026107/Voto_do_BC_107_2026.pdf
- LGPD: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm
- STJ, inventariante digital: https://www.migalhas.com.br/depeso/441819/bem-digital-e-inventariante-digital-acordao-e-resp-2-124-424-sp
- STJ, valor histórico: https://www.conjur.com.br/2025-nov-17/heranca-transmitida-com-valor-historico-nao-e-tributada-pelo-irpf-diz-stj//?print=1
- DeCripto: https://www.mattosfilho.com.br/unico/decripto-receita-federal-ocde/
- ITCMD progressivo: https://www.capitalaberto.com.br/conteudo-de-marca/freitas-ferraz-advogados/2026/08/planejamento-patrimonial-e-sucessorio-diante-do-itcmd-progressivo
- PL 4/2025: https://www25.senado.leg.br/web/atividade/materias/-/materia/166998
- IRS, estate tax de não residentes: https://www.irs.gov/businesses/small-businesses-self-employed/estate-tax-for-nonresidents-not-citizens-of-the-united-states
- IRC §2102, §2104, §2106, §1014: https://www.law.cornell.edu/uscode/text/26/2104
- Reg. §20.2104-1: https://www.law.cornell.edu/cfr/text/26/20.2104-1
- Tratados de estate tax: https://www.irs.gov/businesses/small-businesses-self-employed/estate-gift-tax-treaties-international
- Termos do USDC: https://www.circle.com/pt-br/legal/usdc-terms
- RUFADAA (ULC): https://www.uniformlaws.org/acts/catalog/current/f
- FinCEN FIN-2019-G001: https://www.fincen.gov/resources/statutes-regulations/guidance/application-fincens-regulations-certain-business-models
- OFAC, guia para moedas virtuais: https://ofac.treasury.gov/recent-actions/20211015
- Flags de ativos na Stellar: https://developers.stellar.org/docs/tokens/control-asset-access
