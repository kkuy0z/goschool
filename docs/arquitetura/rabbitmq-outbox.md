# Integração RabbitMQ com Outbox

Os serviços que registram eventos acadêmicos gravam na tabela `outbox_eventos` dentro da mesma transação MySQL da alteração de origem; assim, uma falha antes do commit não deixa uma mensagem órfã no RabbitMQ. Na implantação agrupada do Render, o publisher é iniciado pelo processo Core (`services/users-service/src/start-production.js`), executando `services/events-service/src/worker.js`.

## Configuração

Configure `RABBITMQ_URL` no ambiente do serviço. Opcionalmente, defina `RABBITMQ_OUTBOX_QUEUE`; o padrão é `goschool.academico.events`.

O worker é iniciado pelo script `services/users-service/src/start-production.js` na implantação agrupada. O Auth Service não inicia o publisher. A fila é durável e as mensagens são persistentes.

## Eventos publicados

- `academico.aviso.publicado`
- `academico.lancamento.salvo`
- `academico.chamada.registrada`

Cada mensagem é um JSON com `eventId`, `eventType`, `occurredAt` e `data`. O campo AMQP `messageId` recebe a chave única da Outbox.

## Entrega e idempotência

O worker usa publisher confirms. Falhas são registradas e reprogramadas com atraso exponencial, até 10 tentativas. Eventos em processamento há mais de cinco minutos podem ser recuperados após reinício.

A entrega é **pelo menos uma vez**: se o RabbitMQ confirmar a publicação e o processo cair antes de marcar o evento como enviado no MySQL, ele poderá ser publicado novamente. Consumidores devem deduplicar pelo `eventId`/AMQP `messageId` e confirmar (ack) apenas após processar a mensagem.

A fila é criada pelo publisher; consumidores podem conectar-se a ela usando a configuração de RabbitMQ do ambiente.
