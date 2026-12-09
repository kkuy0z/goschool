const amqp = require("amqplib");

const QUEUE = process.env.RABBITMQ_OUTBOX_QUEUE || "goschool.academico.events";
const MAX_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 1000;
const RETRY_INTERVAL_MS = 3000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function claimNextEvent(pool) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.execute(
      `SELECT id,escola_id,chave_evento,tipo_evento,payload,criado_em,tentativas
       FROM outbox_eventos
       WHERE (
         (status IN ('pendente','falha') AND disponivel_em <= NOW() AND tentativas < ?)
         OR
         (status='processando' AND atualizado_em < DATE_SUB(NOW(), INTERVAL 5 MINUTE) AND tentativas < ?)
       )
       ORDER BY id
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      [MAX_ATTEMPTS, MAX_ATTEMPTS],
    );

    if (!rows.length) {
      await conn.commit();
      return null;
    }

    const event = rows[0];
    await conn.execute(
      "UPDATE outbox_eventos SET status='processando',tentativas=tentativas+1,ultimo_erro=NULL WHERE id=?",
      [event.id],
    );
    await conn.commit();

    return { ...event, tentativas: Number(event.tentativas) + 1 };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function publishConfirmed(channel, event) {
  const payload =
    typeof event.payload === "string"
      ? JSON.parse(event.payload)
      : event.payload;
  const escolaId = Number(event.escola_id);
  if (!Number.isSafeInteger(escolaId) || escolaId <= 0) {
    throw new Error("Evento Outbox sem escola_id válido.");
  }
  if (payload?.escolaId != null && Number(payload.escolaId) !== escolaId) {
    throw new Error("O escolaId do payload diverge do escopo do Outbox.");
  }
  const message = {
    eventId: event.chave_evento,
    eventType: event.tipo_evento,
    occurredAt: event.criado_em,
    data: { ...payload, escolaId },
  };

  await new Promise((resolve, reject) => {
    channel.sendToQueue(
      QUEUE,
      Buffer.from(JSON.stringify(message)),
      {
        persistent: true,
        contentType: "application/json",
        messageId: event.chave_evento,
        type: event.tipo_evento,
        timestamp: Math.floor(Date.now() / 1000),
      },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}

async function markSent(pool, id) {
  await pool.execute(
    "UPDATE outbox_eventos SET status='enviado',enviado_em=NOW(),ultimo_erro=NULL WHERE id=?",
    [id],
  );
}

async function markFailed(pool, event, error) {
  const message = String(error?.message || "Falha ao publicar evento").slice(
    0,
    1000,
  );
  await pool.execute(
    `UPDATE outbox_eventos
     SET status='falha',
         ultimo_erro=?,
         disponivel_em=DATE_ADD(NOW(), INTERVAL LEAST(300, POW(2, ?)) SECOND)
     WHERE id=?`,
    [message, event.tentativas, event.id],
  );
}

async function runOutboxWorker(pool) {
  if (!process.env.RABBITMQ_URL) {
    console.warn("[outbox] RABBITMQ_URL não configurada; worker não iniciado.");
    return;
  }

  let connection = null;
  let channel = null;

  async function connect() {
    if (channel) return;

    connection = await amqp.connect(process.env.RABBITMQ_URL);
    connection.on("error", (error) => {
      console.error("[outbox] conexão RabbitMQ:", error.message);
    });
    channel = await connection.createConfirmChannel();
    await channel.assertQueue(QUEUE, { durable: true });
    console.log("[outbox] publicando eventos na fila:", QUEUE);
  }

  async function disconnect() {
    const oldChannel = channel;
    const oldConnection = connection;
    channel = null;
    connection = null;
    try {
      if (oldChannel) await oldChannel.close();
    } catch {}
    try {
      if (oldConnection) await oldConnection.close();
    } catch {}
  }

  while (true) {
    try {
      await connect();
      const event = await claimNextEvent(pool);
      if (!event) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }

      try {
        await publishConfirmed(channel, event);
        await markSent(pool, event.id);
        console.log("[outbox] evento enviado:", event.chave_evento);
      } catch (error) {
        await markFailed(pool, event, error);
        console.error(
          "[outbox] falha ao publicar evento:",
          event.chave_evento,
          error.message,
        );
        await disconnect();
      }
    } catch (error) {
      console.error("[outbox] worker aguardando dependência:", error.message);
      await disconnect();
      await sleep(RETRY_INTERVAL_MS);
    }
  }
}

let started = false;

function startOutboxWorker(pool) {
  if (started) return;
  started = true;
  runOutboxWorker(pool).catch((error) => {
    console.error("[outbox] falha inesperada:", error.message);
  });
}

module.exports = { startOutboxWorker };
