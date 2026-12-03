# GoSchool — autenticação institucional

## Modelo de acesso
- O acesso é feito com Google OAuth 2.0, sem senha local.
- São aceitos somente e-mails dos domínios `@aluno.mg.gov.br` e `@educacao.mg.gov.br`.
- O usuário precisa estar previamente cadastrado e ativo em `usuarios`; o perfil não é escolhido na tela de login.
- A conta de aluno não recebe privilégios de escrita por autenticação. A autorização de cada operação deve ser validada no serviço responsável.

## Preparar ambiente local
1. Instale Node.js LTS e MySQL 8.
2. Na raiz do projeto, copie `.env.example` para `.env` e preencha `GOOGLE_CLIENT_ID`, `JWT_SECRET` e as credenciais MySQL. Gere um segredo aleatório forte para `JWT_SECRET`.
3. No Google Cloud Console, configure um OAuth Client ID do tipo Web e inclua `http://localhost:3000` em **Origens JavaScript autorizadas**.
4. Execute `database/schema-auth.sql` no MySQL.
5. Cadastre os usuários autorizados na tabela `goschool.usuarios`. O campo `tipo` aceita somente `aluno`, `professor` ou `adm`.
6. Na raiz, execute `npm install` e depois `npm run dev`.
7. Acesse `http://localhost:3000`.

## Serviços
- Gateway: porta 3000; serve a PWA e encaminha as requisições aos serviços internos.
- Auth Service: porta 4001; valida Google OAuth, consulta o cadastro institucional e emite a sessão JWT em cookie HttpOnly. Também mantém temporariamente os domínios ainda não extraídos.
- Notifications Service: porta 4002; gerencia a central de notificações e os dispositivos Web Push. As rotas `/api/notificacoes` são encaminhadas pelo Gateway.
- MySQL: banco compartilhado durante a migração; cada serviço acessa somente as tabelas do seu domínio.

Para iniciar os três processos localmente, configure `NOTIFICATIONS_SERVICE_URL=http://127.0.0.1:4002` e execute `npm run dev` na raiz. Em produção, crie um Web Service separado para `services/notifications-service` e configure `NOTIFICATIONS_SERVICE_URL` no Gateway, além das variáveis MySQL, JWT e VAPID no serviço de notificações. Veja `services/README.md`.

Em produção, use HTTPS e defina `NODE_ENV=production` para ativar o atributo Secure do cookie. Nunca publique o arquivo `.env` ou credenciais reais.

## Qualidade e documentação
- Os scripts de qualidade estão disponíveis na raiz: `npm run lint`, `npm run check:syntax` e `npm run format:check`.
- O workflow `.github/workflows/quality.yml` executa essas verificações em pushes e pull requests para `main`.
- A especificação OpenAPI da API está em `docs/api/openapi.json`.

## Migração adicional do estoque
Depois de aplicar `database/mysql/migration-turmas-estoque.sql`, execute uma vez `database/mysql/migration-estoque-categorias.sql` para habilitar categorias e filtros dos relatórios do estoque.
