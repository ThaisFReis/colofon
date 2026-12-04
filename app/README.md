# Colofon · app (fase 1)

React + Vite, com seis telas: consulta pública (T3), titular/check-in (T4), criação (T5), confirmação de óbito (T12), designação (T13) e recebimento pelo espólio (T18). Visual baseado na landing aprovada, sem alterações nos arquivos de `site/`.

## Executar

Node 24+:

```sh
cd app
npm install
npm run dev -- --port 5173
```

Abra http://127.0.0.1:5173. A navegação e o número do plano ficam no fragmento da URL, por exemplo `/#tela=publico&plano=1`. Para criar um plano, conecte Freighter na **testnet**. A aplicação nunca solicita uma chave privada.

Os IDs vêm de `../caatinga.artifacts.json`, seção testnet. As leituras usam simulação sem assinatura. A assinatura e o envio utilizam Freighter, com conferência de conta e passphrase antes e depois da assinatura. Estado e elegibilidade são consultados novamente pelo contrato na simulação da ação.

A consulta inclui `estate_proposal` e `estate_of`: exige contratos com essas funções publicados. Este trabalho não faz deploy nem migra os contratos. Metadados do ativo (símbolo/precisão) vêm do contrato SAC; os valores são calculados com inteiros.

### Preview local sem dependência da carteira

O ambiente de desenvolvimento desta entrega não conseguiu acessar o registry npm nem abrir sockets locais. Para permitir revisão local, as dependências disponíveis foram ligadas por symlinks a instalações já presentes na máquina. Esses links são locais e ignorados pelo Git; use `npm install` em uma instalação limpa.

A dependência Freighter não estava disponível no cache. Enquanto ela não for instalada, é possível visualizar e consultar planos com:

```sh
cd /home/dalekthai/Documentos/Workspace/Bounties/Caatinga/heranca-fase1
COLOFON_PREVIEW=1 /home/dalekthai/.nvm/versions/node/v24.14.1/bin/node app/node_modules/vite/bin/vite.js app --port 5173 --host 127.0.0.1
```

`COLOFON_PREVIEW=1` substitui exclusivamente a integração da carteira por uma mensagem de indisponibilidade. Não simula conexão, assinatura, saldo ou transação. Não use esse modo para validar o ciclo financeiro. Não há dados fictícios exibidos como dados reais.

## Histórico

As leituras do plano não dependem do keeper. O histórico usa `/api/plans/:id/events`, com proxy de desenvolvimento para `http://127.0.0.1:8787`. Inicie o keeper conforme seu README se desejar eventos. Sem keeper, o app informa que o histórico está indisponível e mantém o resumo da rede.

O indexador passa a guardar `txHash` e `ledgerClosedAt`; linhas históricas sem metadados mostram o ledger, sem inventar hashes ou datas. O banco existente recebe duas colunas opcionais. A cobertura histórica continua limitada ao que foi indexado.

## Configuração

- `VITE_RPC_URL`: RPC **de testnet**, padrão `https://soroban-testnet.stellar.org`.
- `VITE_KEEPER_API`: endereço da API de histórico, padrão `/api`. Se externo, o servidor precisa permitir a origem.
- `VITE_SITE_URL`: endereço da landing. No padrão, Vite serve uma cópia das páginas existentes em `/site/`; o build copia `site/` para `dist/site/` sem editar o original.

Para hospedar sob subdiretório, configurar `VITE_SITE_URL` para a landing desejada. Em produção, configurar proxy `/api` para o keeper ou definir `VITE_KEEPER_API`; o proxy de Vite é apenas de desenvolvimento.

## Recuperação de transações

O hash e o método da transação assinada são guardados localmente **antes** do envio. Se a resposta do envio se perder ou a confirmação demorar, novas ações ficam bloqueadas e o app oferece consulta do hash. Não reenvia criação ou depósito automaticamente. Uma transação não encontrada exige conferir o explorador; não há botão que descarte uma transação possivelmente pendente.

O ID do plano criado é persistido antes do depósito. Se o depósito falhar ou a página for fechada, o painel permite consultar o saldo e realizar um depósito separado. A recuperação de criação pendente usa o valor retornado pela transação confirmada.

## Validação

```sh
npm test
npm run build
```

Na raiz do projeto, a regressão do keeper é `node --test keeper/test/*.test.ts` (Node 24).

Na sessão inicial, passaram os testes de domínio, a regressão do keeper, a checagem TypeScript e o build **com a carteira indisponível em modo preview**. O SDK local do Vite é 8.2.1; o manifesto solicita 8.3.8 e precisa de instalação limpa e lockfile quando o npm estiver acessível. Não houve QA visual no navegador, integração real com Freighter ou transação enviada por essas telas. O ciclo completo ainda não deve ser considerado entregue.

## Fora desta fase

Geração de kit/prova ZK, `sweep` pela interface, edição, encerramento, saque, notificações e relatório PDF. Na criação, há instruções mínimas para testamento e compartilhamento da consulta pública; a entrega cifrada completa é posterior. No recebimento, a trustline deve ser criada pelo responsável na carteira de destino.

## Continuação de 04/12 · recuperação e verificações locais

- A criação confirmada salva o ID antes de limpar o registro pendente, inclusive quando a resposta do envio se perde.
- Uma transação expirada só libera novas tentativas quando o RPC confirma `NOT_FOUND`, reteve toda a janela de validade e já fechou um ledger posterior ao vencimento. Registros antigos sem esses metadados permanecem bloqueados até confirmação.
- A recuperação usa o plano e o papel da transação original. Não consulta um número digitado posteriormente como se fosse o plano da operação.
- A troca de plano/carteira limpa as confirmações e as leituras de arquivo; respostas antigas do histórico não sobrescrevem uma consulta mais recente.
- O painel do titular fica em leitura após execução/encerramento; durante a carência, mostra o prazo correspondente em terracota.

`npm run test:ui` compila uma versão SSR com a carteira indisponível e verifica o HTML das seis telas. Isso confere campos, estados, destinatário, privacidade e bloqueios iniciais de ações; **não** comprova layout no navegador, cliques nem integração com a extensão.

As rotas da API são testadas pelo mesmo handler usado pelo servidor HTTP. Assim os testes de resposta, CORS, privacidade e plano inexistente não precisam abrir uma porta. A abertura real do servidor continua sem validação neste ambiente.

**Keeper:** além de fornecer o histórico, ele abre a carência e executa planos elegíveis. Para acompanhar o ciclo automático, execute o keeper conforme `keeper/README.md`, com uma identidade e RPC de testnet. Sem ele, um plano não muda apenas porque a página ficou aberta: outro chamador precisa enviar as ações permitidas pelo contrato.

A declaração mínima da API da carteira fica em `preview/`, incluída apenas por `tsconfig.preview.json`. O build normal precisa dos tipos do pacote oficial instalado; não usa essa declaração como substituto. `npm run build:preview` verifica e compila explicitamente o preview sem carteira.

Também há testes da codificação XDR: destino espólio e trust, quórum, prazos em segundos, IDs `u64`, valores `i128` e hash do documento como bytes. Os testes financeiros locais usam transportes simulados; não movimentam ativos.
