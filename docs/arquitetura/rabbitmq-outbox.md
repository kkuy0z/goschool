# Integração RabbitMQ com Outbox

O serviço de autenticação publica eventos acadêmicos usando a tabela `outbox_eventos`. O evento é inserido na mesma transação MySQL da alteração acadêmica; assim, uma falha antes do commit não deixa uma mensagem órfã no RabbitMQ.

## Configuração

Configure `RABBITMQ_URL` no ambiente do serviço. Opcionalmente, defina `RABBITMQ_OUTBOX_QUEUE`; o padrão é `goschool.academico.events`.

O worker é iniciado junto com `services/auth-service/src/server.js`. A fila é durável e as mensagens são persistentes.

## Eventos publicados

- `academico.aviso.publicado`
- `academico.lancamento.salvo`
- `academico.chamada.registrada`

Cada mensagem é um JSON com `eventId`, `eventType`, `occurredAt` e `data`. O campo AMQP `messageId` recebe a chave única da Outbox.

## Entrega e idempotência

O worker usa publisher confirms. Falhas são registradas e reprogramadas com atraso exponencial, até 10 tentativas. Eventos em processamento há mais de cinco minutos podem ser recuperados após reinício.

A entrega é **pelo menos uma vez**: se o RabbitMQ confirmar a publicação e o processo cair antes de marcar o evento como enviado no MySQL, ele poderá ser publicado novamente. Consumidores devem deduplicar pelo `eventId`/AMQP `messageId` e confirmar (ack) apenas após processar a mensagem.

A fila é criada pelo publisher; consumidores podem conectar-se a ela usando a configuração de RabbitMQ do ambiente.
