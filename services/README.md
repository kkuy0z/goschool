# Serviços do GoSchool

O backend é organizado por responsabilidade, mantendo os serviços implantáveis em pastas próprias.

## Serviços implantados atualmente

| Pasta | Responsabilidade | Estado |
|---|---|---|
| `gateway/` | Entrada HTTP, proxy das APIs e entrega da PWA | Ativo |
| `auth-service/` | Autenticação Google, sessão, autorização e, temporariamente, APIs de domínios escolares | Ativo |

## Organização interna do auth-service

```text
auth-service/
  src/
    server.js                    # composição HTTP e rotas legadas
    infrastructure/
      messaging/
        outbox.js                # gravação transacional de eventos
    notifications/
      push-notifications.js      # entrega Web Push
    workers/
      cardapio-worker.js         # processamento assíncrono de importações
      chamada-consumer.js       # consumo de eventos acadêmicos e push
      outbox-worker.js           # publicação do Outbox no RabbitMQ
```

## Próximas extrações de domínio

Os seguintes serviços ainda não são processos independentes. As rotas e regras permanecem no `auth-service` até que cada extração seja concluída e validada:

- `users-service`: usuários, perfis e turmas.
- `academic-service`: notas, frequência, avisos e importação DED.
- `meals-service`: cardápio e importações.
- `reservations-service`: reservas e disponibilidade.
- `notifications-service`: central de notificações e dispositivos push.
- `settings-service`: preferências e configurações.
- `waste-service`: desperdício e estoque.

Não crie diretórios de serviço vazios nem encaminhe tráfego para serviços ainda não implantados. A extração deve incluir rotas, regras, validações, acesso a dados, variáveis de ambiente, health check, testes e configuração de deploy. Os contratos HTTP públicos devem ser preservados durante a migração.

## Execução

Os comandos atuais continuam na raiz do repositório:

- `npm run dev`: gateway e auth-service.
- `npm start`: gateway.
- `npm run start:auth`: auth-service.
- `npm run --workspace=auth-service worker:cardapio`: worker de importação do cardápio.
