const amqp = require("amqplib");

const QUEUE = process.env.RABBITMQ_OUTBOX_QUEUE || "goschool.academico.events";

const RETRY_INTERVAL_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function registrarFaltas(pool, evento) {
  const dados = evento.data || {};

  const disciplina = String(dados.disciplina || "").trim();
  const data = String(dados.data || "").trim();

  const alunosAusentes = Array.isArray(dados.alunosAusentes)
    ? [...new Set(dados.alunosAusentes.map(Number))]
    : [];

  if (!evento.eventId || !disciplina || !data) {
    throw new Error("Evento de chamada sem eventId, disciplina ou data.");
  }

  if (alunosAusentes.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Evento contém ID de aluno inválido.");
  }

  if (alunosAusentes.length === 0) {
    console.log("[chamada-consumer] chamada sem alunos ausentes.");
    return;
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    for (const alunoId of alunosAusentes) {
      const chaveEvento = `${evento.eventId}:aluno:${alunoId}`;
      const titulo = "Falta registrada";
      const mensagem = `Foi registrada uma falta em ${disciplina} na aula de ${data}.`;

      await conn.execute(
        `INSERT INTO academico_notificacoes
          (aluno_id, tipo, disciplina, titulo, mensagem, chave_evento)
         VALUES (?, 'falta_registrada', ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           titulo = VALUES(titulo),
           mensagem = VALUES(mensagem)`,
        [alunoId, disciplina, titulo, mensagem, chaveEvento],
      );
    }

    await conn.commit();

    console.log(
      `[chamada-consumer] notificações registradas: ${alunosAusentes.length}`,
    );
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function processarMensagem(pool, channel, message) {
  if (!message) return;

  let evento;

  try {
    evento = JSON.parse(message.content.toString("utf8"));
  } catch (error) {
    console.error("[chamada-consumer] mensagem JSON inválida:", error.message);
    channel.ack(message);
    return;
  }

  if (evento.eventType !== "academico.chamada.registrada") {
    channel.ack(message);
    return;
  }

  try {
    await registrarFaltas(pool, evento);
    channel.ack(message);
  } catch (error) {
    console.error(
      "[chamada-consumer] falha ao processar evento:",
      evento.eventId,
      error.message,
    );

    channel.nack(message, false, true);
  }
}

async function startChamadaConsumer(pool) {
  if (!process.env.RABBITMQ_URL) {
    console.warn(
      "[chamada-consumer] RABBITMQ_URL não configurada; consumidor não iniciado.",
    );
    return;
  }

  while (true) {
    let connection;
    let channel;

    try {
      connection = await amqp.connect(process.env.RABBITMQ_URL);
      connection.on("error", (error) => {
        console.error("[chamada-consumer] conexão RabbitMQ:", error.message);
      });

      channel = await connection.createChannel();

      await channel.assertQueue(QUEUE, { durable: true });
      await channel.prefetch(1);

      await channel.consume(QUEUE, (message) => {
        processarMensagem(pool, channel, message).catch((error) => {
          console.error("[chamada-consumer] erro inesperado:", error.message);
        });
      });

      console.log("[chamada-consumer] consumindo eventos da fila:", QUEUE);

      await new Promise((resolve) => {
        connection.once("close", resolve);
      });
    } catch (error) {
      console.error("[chamada-consumer] conexão/processamento:", error.message);
    } finally {
      try {
        if (channel) await channel.close();
      } catch {}

      try {
        if (connection) await connection.close();
      } catch {}
    }

    await sleep(RETRY_INTERVAL_MS);
  }
}

module.exports = { startChamadaConsumer };
