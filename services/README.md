# Serviços do GoSchool

Cada pasta em `services/` representa um processo executável e implantável de forma independente. O Gateway é a única entrada HTTP pública.

## Serviços ativos

| Serviço | Porta local | Responsabilidade | Estado |
|---|---:|---|---|
| `gateway` | 3000 | PWA, aliases e roteamento HTTP | Ativo |
| `auth-service` | 4001 | Google OAuth, sessão, identidade e rotas ainda não extraídas | Ativo |
| `notifications-service` | 4002 | Central de notificações, leitura e Web Push | Implementado; requer novo serviço no Render |
| `users-service` | 4003 | Cadastro institucional, usuários e turmas | Extraído; requer novo serviço no Render |
| `reservations-service` | 4004 | Consulta, criação e cancelamento de reservas | Extraído; requer novo serviço no Render |
| `settings-service` | 4005 | Preferências e alergias do usuário | Extraído; requer novo serviço no Render |
| `meals-service` | 4006 | Cardápio, alergias alimentares e importação Excel | Extraído; requer novo serviço no Render |
| `academic-service` | 4007 | DED, notas, frequência, avisos e chamadas | Extraído; requer novo serviço no Render |
| `operations-service` | 4008 | Estoque e desperdício | Extraído; requer novo serviço no Render |
| `privacy-service` | 4009 | Solicitações de privacidade e dados LGPD | Extraído; requer novo serviço no Render |
| `events-service` | Worker | Publicação Outbox para RabbitMQ | Extraído; requer worker dedicado no Render |

## Estrutura atual

```text
services/
  gateway/
    src/server.js
  auth-service/
    src/server.js
    src/infrastructure/messaging/outbox.js
    src/notifications/push-notifications.js
    src/workers/
      cardapio-worker.js
      chamada-consumer.js
      outbox-worker.js
  notifications-service/
    package.json
    src/
      server.js
      push-notifications.js
```

## Rotas

- `/api/notificacoes` e subrotas são encaminhadas ao `notifications-service`.
- `/api/admin/usuarios` e `/api/admin/turmas` são encaminhadas ao `users-service`; as rotas correspondentes foram removidas do `auth-service`.
- `/api/reservas` e subrotas são encaminhadas ao `reservations-service`; as rotas correspondentes foram removidas do `auth-service`.
- `/api/configuracoes` e subrotas são encaminhadas ao `settings-service`; as rotas correspondentes foram removidas do `auth-service`.
- `/api/cardapio` é encaminhada ao `meals-service`; o worker de importações Excel acompanha o domínio.
- `/api/academico`, `/api/ded`, `/api/professor/dashboard`, `/api/admin/academico` e `/api/usuario/alergias` são encaminhadas ao `academic-service`.
- `/api/admin/estoque` e `/api/desperdicio` são encaminhadas ao `operations-service`.
- `/api/privacidade` e `/api/admin/privacidade` são encaminhadas ao `privacy-service`.
- `events-service` publica a Outbox no RabbitMQ; `academic-service` consome eventos de chamada e `meals-service` processa importações.
- As demais rotas ainda não extraídas continuam no `auth-service`.
- Os caminhos públicos foram preservados para não exigir alterações na PWA.

## Configuração local

Na raiz, configure no `.env`:

```env
GATEWAY_PORT=3000
AUTH_PORT=4001
AUTH_SERVICE_URL=http://127.0.0.1:4001
NOTIFICATIONS_PORT=4002
NOTIFICATIONS_SERVICE_URL=http://127.0.0.1:4002\nUSERS_PORT=4003\nUSERS_SERVICE_URL=http://127.0.0.1:4003\nRESERVATIONS_PORT=4004\nRESERVATIONS_SERVICE_URL=http://127.0.0.1:4004\nSETTINGS_PORT=4005\nSETTINGS_SERVICE_URL=http://127.0.0.1:4005
JWT_SECRET=mesmo-segredo-forte-usado-pelo-auth-service
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=goschool
MYSQL_PASSWORD=sua-senha
MYSQL_DATABASE=goschool
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:contato@seudominio.com
```

Instale dependências na raiz com `npm install` e execute `npm run dev` para iniciar Gateway, Auth e Notifications. Os três processos precisam usar o mesmo `JWT_SECRET`, banco institucional e configuração de cookies.

## Render

O Gateway precisa das variáveis `NOTIFICATIONS_SERVICE_URL`, `USERS_SERVICE_URL` `RESERVATIONS_SERVICE_URL` e `SETTINGS_SERVICE_URL` apontando para as URLs internas/privadas dos Web Services correspondentes. Crie os serviços com Root Directory `services/notifications-service` e `services/users-service`, Build Command `npm install` e Start Command `npm start`. Ambos precisam das variáveis MySQL, `JWT_SECRET` e `NODE_ENV=production`; notificações também precisa das variáveis VAPID. Não exponha o serviço diretamente ao público; o tráfego deve passar pelo Gateway.

## Próximas extrações

Ainda permanecem no Auth Service: acadêmico/DED, cardápio, reservas, configurações, desperdício e estoque. Identidade e sessão também permanecem nele. Cada domínio deve ser migrado com autorização, validação, testes e roteamento antes de ser considerado um microsserviço ativo. Não encaminhar tráfego para serviços que ainda não estejam implementados.
