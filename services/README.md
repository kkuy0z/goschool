# Arquitetura de microsserviços — GoSchool

O backend está dividido por domínios executáveis. O Gateway é a única entrada HTTP pública; os serviços internos compartilham o banco MySQL institucional e validam o cookie de sessão assinado pelo Auth Service. Eventos assíncronos usam RabbitMQ e a tabela Outbox no MySQL.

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

## Implantação no Render (etapa posterior)

Crie um Web Service para cada serviço HTTP acima, usando o repositório e a branch principal:

- Root Directory: `services/<nome-do-servico>`
- Build Command: `npm install`
- Start Command: `npm start`

Configure o Gateway como único serviço público. Os demais serviços HTTP devem receber tráfego pela rede privada do Render sempre que disponível. No Gateway, configure as variáveis `AUTH_SERVICE_URL`, `NOTIFICATIONS_SERVICE_URL`, `USERS_SERVICE_URL`, `RESERVATIONS_SERVICE_URL`, `SETTINGS_SERVICE_URL`, `MEALS_SERVICE_URL`, `ACADEMIC_SERVICE_URL`, `OPERATIONS_SERVICE_URL` e `PRIVACY_SERVICE_URL` com os endereços internos correspondentes.

Crie quatro Background Workers adicionais:

- Root Directory `services/events-service`, Start Command `npm start`.
- Root Directory `services/meals-service`, Start Command `npm run worker:cardapio`.
- Root Directory `services/academic-service`, Start Command `npm run worker:chamada`.
- Root Directory `services/operations-service`, Start Command `npm run worker`.

Todos precisam de `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `JWT_SECRET` quando aplicável, `NODE_ENV=production` e `RABBITMQ_URL` nos workers. O serviço de notificações também precisa de `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT`. O Auth Service precisa de `GOOGLE_CLIENT_ID` e `JWT_SECRET`.

**Não configure o Gateway para apontar para serviços antes de eles estarem implantados e saudáveis.** O Render ainda não foi alterado nesta etapa.

## Limites atuais

- Os domínios possuem processos HTTP próprios, mas ainda compartilham o mesmo banco MySQL; isso preserva a autoridade transacional e não representa bancos isolados por serviço.
- A autenticação valida o mesmo JWT em cada serviço, com consulta ao usuário ativo no banco.
- A suíte automatizada de integração e E2E está ativa no GitHub Actions. Ela valida os fluxos de API cobertos, mas não substitui testes exploratórios de todas as telas e regras de negócio.
- O Render ainda não foi alterado. A implantação deve ocorrer depois de configurar e verificar os dez serviços HTTP e quatro workers, com Gateway como única entrada pública.
