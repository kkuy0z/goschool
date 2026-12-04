# Importações de operações e privacidade — GoSchool v2.4

## Migrações

Antes de iniciar a versão atualizada, aplique no banco GoSchool:

1. `database/mysql/migration-operacoes-importacoes.sql`
2. `database/mysql/migration-privacidade-expurgo.sql`

O script `npm run test:db:bootstrap` aplica as duas migrações automaticamente no banco isolado `MYSQL_DATABASE`.

## Worker de operações

O serviço de operações possui um consumidor RabbitMQ para as filas de importação de desperdício e de movimentações de estoque.

- Fila padrão: `goschool.operacoes.import`.
- Variável opcional: `RABBITMQ_OPERATIONS_QUEUE`.
- Mensagens são persistentes e publicadas em fila durável com confirmação do broker.
- Cada importação possui um registro em `operacoes_importacoes`.
- O consumidor usa transação MySQL para aplicar todas as linhas ou reverter todas.
- O mesmo identificador de importação é idempotente: reentregas após conclusão não repetem os lançamentos.
- Há até cinco tentativas; falhas definitivas ficam registradas como `falhou`, com erro consultável.
- O consumidor tenta reconectar ao RabbitMQ quando a conexão cai.

O comando `npm run dev` inicia o worker automaticamente. Para executá-lo isoladamente, use `npm run worker:operations`.

## Endpoints

- `POST /api/desperdicio/importar-excel` — recebe uma planilha e responde HTTP 202.
- `GET /api/desperdicio/importacoes/:id` — consulta o resultado do desperdício.
- `POST /api/admin/estoque/importar-excel` — recebe movimentações e responde HTTP 202.
- `GET /api/admin/estoque/importacoes/:id` — consulta o resultado do estoque.

O arquivo deve ser .xlsx, conter cabeçalhos válidos, ter no máximo 5 MB e 5.000 linhas. A importação de estoque exige insumo já cadastrado e unidade exatamente compatível com a unidade do cadastro. Saídas que ultrapassem o saldo disponível rejeitam a transação inteira.

## Datas e unidades

A importação de estoque aceita datas em `AAAA-MM-DD` ou `DD/MM/AAAA`, e unidades `kg`, `g`, `L`, `mL`, `un` e `pacote`. O relatório utiliza a data da movimentação, não a data em que o worker processou o arquivo.

## Anonimização RF19

A tela administrativa de Privacidade / LGPD permite consultar uma prévia e executar a anonimização de uma conta de aluno inativa. A operação exige justificativa e confirmação explícita. Ela remove dados de contato e saúde, notificações e dispositivos push, anonimiza reservas e solicitações e mantém os registros acadêmicos vinculados a um identificador pseudonimizado para preservar a integridade referencial.

A instituição deve validar as obrigações legais de retenção antes de executar a operação. Registros acadêmicos legados associados somente pelo nome do aluno não são alterados automaticamente, pois nomes não são identificadores únicos; a prévia informa quantos registros exigem revisão manual. A rotina é manual; não há agendamento automático de expurgo nesta entrega.

## Proteção da conexão com MySQL

Os serviços aceitam `MYSQL_SSL=true` para negociar TLS com o MySQL, validando o certificado por padrão. Quando o provedor exigir uma CA específica, informe o PEM em `MYSQL_SSL_CA`. Não desabilite `MYSQL_SSL_REJECT_UNAUTHORIZED` em produção. Em bancos locais sem TLS, mantenha `MYSQL_SSL=false`. A criptografia em repouso depende do provedor e da configuração do armazenamento gerenciado; deve ser confirmada no Railway antes de declarar o RNF12 integralmente atendido.

## Observabilidade

O Gateway emite logs JSON de requisição sem registrar URL, identificadores ou dados pessoais. Métricas agregadas da instância ficam disponíveis em `GET /internal/metrics` somente quando `METRICS_TOKEN` estiver configurado e enviado como `Authorization: Bearer <token>`.

O worker de operações registra eventos de conexão, conclusão/falha e métricas de profundidade da fila e consumidores.
