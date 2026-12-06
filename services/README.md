# Arquitetura de microsserviços — GoSchool

O backend está dividido por domínios executáveis. O Gateway é a única entrada HTTP pública pretendida; na configuração atual do Render, porém, os cinco processos são Web Services públicos e os quatro serviços de backend também podem ser acessados diretamente. A rede privada ainda não foi ativada. Os serviços compartilham o banco MySQL institucional e validam o cookie de sessão assinado pelo Auth Service. Eventos assíncronos usam RabbitMQ e a tabela Outbox no MySQL.

## Serviços HTTP

| Serviço | Porta local | Responsabilidade |
|---|---:|---|
| `gateway` | 3000 | PWA, aliases e roteamento HTTP |
| `auth-service` | 4001 | Google OAuth, sessão e perfil básico |
| `notifications-service` | 4002 | Central de notificações e Web Push |
| `users-service` | 4003 | Cadastro institucional, usuários e turmas |
| `reservations-service` | 4004 | Consulta, criação e cancelamento de reservas |
| `settings-service` | 4005 | Preferências e alergias do usuário |
| `meals-service` | 4006 | Cardápio, restrições alimentares e importação Excel |
| `academic-service` | 4007 | DED, notas, frequência, avisos, chamadas e painel acadêmico |
| `operations-service` | 4008 | Estoque e desperdício |
| `privacy-service` | 4009 | Dados e solicitações LGPD |

## Workers

| Worker | Diretório | Responsabilidade |
|---|---|---|
| Outbox Publisher | `services/events-service` | Publica eventos confirmados do MySQL no RabbitMQ |
| Cardápio Import Worker | `services/meals-service` | Processa planilhas do cardápio |
| Chamada Consumer | `services/academic-service` | Processa chamadas e registra notificações acadêmicas |
| Operações Import Worker | `services/operations-service` | Processa importações de estoque e desperdício |

## Rotas preservadas

O frontend continua usando os mesmos endereços. O Gateway encaminha:

- `/auth/*`, `/api/auth/*`, `/api/me`, `/api/perfil`, `/api/logout` → Auth.
- `/api/notificacoes/*` → Notifications.
- `/api/admin/usuarios/*`, `/api/admin/turmas/*` → Users.
- `/api/reservas/*` → Reservations.
- `/api/configuracoes/*` → Settings.
- `/api/cardapio/*` → Meals.
- `/api/academico/*`, `/api/ded/*`, `/api/professor/dashboard`, `/api/admin/academico/*`, `/api/usuario/alergias` → Academic.
- `/api/admin/estoque/*`, `/api/desperdicio/*` → Operations.
- `/api/privacidade/*`, `/api/admin/privacidade/*` → Privacy.

## Execução local

1. Copie `.env.example` para `.env` e preencha Google OAuth, JWT, MySQL, RabbitMQ e VAPID.
2. Execute `npm install` na raiz.
3. Execute `npm run dev` na raiz.

O comando inicia os dez processos HTTP e os quatro workers. Todos os serviços devem compartilhar o mesmo `JWT_SECRET`, as mesmas credenciais MySQL e a configuração de ambiente compatível. Os serviços HTTP expõem `/health`.

## Testes automatizados

O workflow do GitHub Actions executa os testes em containers descartáveis de MySQL 8.4 e RabbitMQ 4. O banco de testes é goschool_test; nenhum banco de produção é utilizado.

Na raiz do repositório:

- npm ci — instalação limpa de todos os workspaces.
- npm run test:db:bootstrap — aplica o schema base e as migrações reais no banco isolado.
- npm run test:infrastructure — verifica conexão, transação MySQL, publicação e consumo RabbitMQ.
- npm run test:authorization — verifica sessão obrigatória e bloqueios por perfil no acesso direto aos serviços e pelo Gateway.
- npm run test:e2e — inicia os dez serviços HTTP e os quatro workers e executa fluxos de API pelo Gateway.

A suíte E2E cobre cadastro institucional com consentimento, turmas, configurações e alergias, cardápio, importação do cardápio por worker, reservas e conflito de horário, DED, notas e frequência, Outbox, notificações, estoque, importação de desperdício e privacidade/LGPD. As fixtures são removidas ao final.

A validação é de integração/API. Google OAuth real, automação visual de navegador, instalação offline em dispositivos e deploy no Render não são simulados por essa suíte.

## Implantação no Render

A topologia implantada utiliza cinco Web Services na branch `main`, em vez de dez serviços HTTP independentes:

| Serviço | Workspace | Inicialização |
|---|---|---|
| Gateway (`goschool`) | `gateway` | `npm run start --workspace=gateway` |
| Auth (`goschool-auth`) | `auth-service` | `npm run start --workspace=auth-service` |
| Core (`goschool-core`) | `users-service` | `npm run start:production --workspace=users-service` |
| Academic (`goschool-academic`) | `academic-service` | `npm run start:production --workspace=academic-service` |
| Operations (`goschool-operations`) | `operations-service` | `npm run start:production --workspace=operations-service` |

Todos usam a raiz do repositório, `npm ci` como build command e os scripts acima como start command. Os scripts de produção agrupam os domínios e iniciam os workers:

- Core: Notifications, Users, Reservations, Settings, Privacy e Outbox Publisher.
- Academic: Academic e Chamada Consumer.
- Operations: Meals, Operations, Cardápio Import Worker e Operações Import Worker.

Configure no Gateway as variáveis `AUTH_SERVICE_URL`, `NOTIFICATIONS_SERVICE_URL`, `USERS_SERVICE_URL`, `RESERVATIONS_SERVICE_URL`, `SETTINGS_SERVICE_URL`, `MEALS_SERVICE_URL`, `ACADEMIC_SERVICE_URL`, `OPERATIONS_SERVICE_URL` e `PRIVACY_SERVICE_URL` com os endereços de rede apropriados. Os serviços devem compartilhar as credenciais MySQL e o `JWT_SECRET`; os workers também precisam de `RABBITMQ_URL`. Auth requer `GOOGLE_CLIENT_ID`; Notifications requer as variáveis VAPID.

**Atenção à exposição de rede:** a configuração atual mantém os cinco serviços como Web Services públicos. A arquitetura desejada é ter apenas o Gateway exposto publicamente. No plano gratuito do Render, Web Services não oferecem `ipAllowList`; para isolamento de rede real, migrar Auth, Core, Academic e Operations para Private Services (`pserv`) em plano compatível e na mesma região, e configurar o Gateway com os endereços internos. Até concluir e testar essa migração, não considere a rede isolada. As rotas protegidas exigem autenticação, mas isso não substitui a restrição de rede.

## Limites atuais

- Os dez domínios HTTP ainda compartilham o mesmo banco MySQL; a separação física de bancos por domínio não foi realizada.
- A implantação agrupa os domínios em cinco Web Services; os quatro workers são processos filhos iniciados pelos scripts de produção.
- Os testes E2E são testes de API pelo Gateway, não automação visual de navegador. O login Google real depende de credenciais externas e não é executado no CI.
- A instalação offline e a atualização da PWA em navegadores/dispositivos reais ainda exigem validação manual.
