# Arquitetura GoSchool — microsserviços

O backend é composto por dez domínios HTTP e quatro workers. O Gateway é a única entrada HTTP pública pretendida pela arquitetura. Na configuração atual do Render, os cinco processos ainda são Web Services com endpoints públicos; portanto, os serviços internos continuam alcançáveis diretamente pela internet até que a rede seja restringida. A interface PWA permanece em `public/`.

## Serviços HTTP

| Serviço | Porta local | Responsabilidade |
|---|---:|---|
| `gateway` | 3000 | Entrada HTTP, arquivos PWA e roteamento |
| `auth-service` | 4001 | Google OAuth, sessão JWT e perfil básico |
| `notifications-service` | 4002 | Central de notificações e Web Push |
| `users-service` | 4003 | Cadastro institucional, usuários e turmas |
| `reservations-service` | 4004 | Recursos, reservas e conflitos de horário |
| `settings-service` | 4005 | Preferências e alergias |
| `meals-service` | 4006 | Cardápio, restrições e importações |
| `academic-service` | 4007 | DED, notas, frequência, avisos e chamadas |
| `operations-service` | 4008 | Estoque e desperdício |
| `privacy-service` | 4009 | Exportação de dados e solicitações LGPD |

## Workers

| Worker | Entrada | Responsabilidade |
|---|---|---|
| Outbox Publisher | `services/events-service/src/worker.js` | Publicar eventos confirmados no RabbitMQ (iniciado pelo processo Core) |
| Cardápio Import Worker | `services/meals-service/src/workers/cardapio-worker.js` | Consumir importações de planilhas do cardápio |
| Chamada Consumer | `services/academic-service/src/workers/chamada-worker.js` | Consumir eventos acadêmicos e registrar notificações de falta |
| Operações Import Worker | `services/operations-service/src/worker.js` | Consumir importações de estoque e desperdício |

## Comunicação e persistência

- O Auth Service autentica por Google OAuth institucional e emite o cookie de sessão JWT.
- Cada serviço valida o JWT, consulta o usuário no MySQL e aplica as permissões do próprio domínio. Rotas de escrita também validam CSRF.
- O MySQL permanece como fonte de verdade para usuários, reservas, notas, frequência, estoque e demais registros.
- A tabela `outbox_eventos` registra eventos na mesma transação dos dados de origem.
- O processo Core inicia `services/events-service/src/worker.js`, que publica eventos confirmados no RabbitMQ. O Auth Service não inicia esse worker na implantação agrupada. Consumidores processam as mensagens com confirmação e reentrega em falhas.
- O Gateway preserva os caminhos HTTP usados pela PWA e encaminha cada domínio ao serviço correspondente.

## Rotas do Gateway

- `/auth/*`, `/api/auth/*`, `/api/me`, `/api/perfil`, `/api/logout` → Auth.
- `/api/notificacoes/*` → Notifications.
- `/api/admin/usuarios/*`, `/api/admin/turmas/*` → Users.
- `/api/reservas/*` → Reservations.
- `/api/configuracoes/*` → Settings.
- `/api/cardapio/*` → Meals.
- `/api/academico/*`, `/api/ded/*`, `/api/professor/dashboard`, `/api/admin/academico/*`, `/api/usuario/alergias` → Academic.
- `/api/admin/estoque/*`, `/api/desperdicio/*` → Operations.
- `/api/privacidade/*`, `/api/admin/privacidade/*` → Privacy.

## Validação automatizada

O workflow `.github/workflows/quality.yml` executa instalação limpa com `npm ci`, aplica as migrações reais em MySQL 8.4 isolado, testa MySQL e RabbitMQ, inicia os serviços e workers, valida autorização e executa fluxos E2E por meio do Gateway.

Comandos disponíveis na raiz:

- `npm run test:db:bootstrap`
- `npm run test:infrastructure`
- `npm run test:authorization`
- `npm run test:e2e`

A suíte E2E cobre os principais fluxos de Auth/sessão, usuários e consentimento, configurações, cardápio e importação por worker, reservas, DED, chamadas, Outbox, notificações, estoque, importação de desperdício e privacidade.

## Implantação agrupada

Embora existam dez domínios HTTP no código, a implantação atual no Render agrupa esses domínios em cinco Web Services públicos:

- Gateway e Auth permanecem independentes.
- Core reúne Notifications, Users, Reservations, Settings e Privacy, além do Outbox Publisher.
- Academic inicia o serviço acadêmico e o consumidor de chamadas.
- Operations reúne Meals e Operations, além dos workers de importação do cardápio e de operações.

Os scripts `start:production` iniciam o servidor agrupado e os workers correspondentes. O workflow `quality.yml` executa `npm run test:groups` para validar os cinco processos agrupados.

A configuração atual mantém os cinco serviços como Web Services públicos. O Gateway é o ponto de entrada pretendido, mas Auth, Core, Academic e Operations também podem ser acessados diretamente por seus domínios públicos. Os planos gratuitos do Render não permitem usar `ipAllowList` em Web Services e serviços privados (`pserv`) exigem plano compatível. Não afirmar que a rede está isolada até migrar os quatro serviços para `pserv` em uma região compartilhada e configurar o Gateway com seus endereços internos. O Auth também pode ser privado porque o frontend acessa suas rotas por meio do Gateway; confirmar e atualizar qualquer URI de origem OAuth externa antes da migração.

## Limites e próximas etapas

- Os dez serviços HTTP ainda compartilham o mesmo banco MySQL. A separação física de bancos por domínio não foi realizada; a integridade transacional atual continua centralizada.
- Os testes E2E são testes de API pelo Gateway, não automação visual de navegador. O login Google real depende de credenciais externas e não é executado no CI.
- A instalação offline e atualização da PWA em navegadores/dispositivos reais ainda exigem validação manual.
- A implantação atual usa cinco Web Services públicos agrupados. O hardening de rede permanece pendente até a migração dos quatro serviços de backend para Private Services em plano compatível e a validação do tráfego interno pelo Gateway.
