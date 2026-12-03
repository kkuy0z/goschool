const amqp = require("amqplib");
const pushNotifications = require("../notifications/push-notifications");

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

  try {
    if (evento.eventType === "notificacao.push.solicitada") {
      const dados = evento.data || {};
      const usuarioId = Number(dados.usuarioId);
      if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0 || !dados.titulo || !dados.mensagem) {
        throw new Error("Evento de notificação sem destinatário ou conteúdo válido.");
      }
      // A notificação já está persistida no MySQL pela transação de origem.
      // O push é complementar: falhas não removem o aviso da central interna.
      await pushNotifications.sendToUser(pool, usuarioId, {
        title: String(dados.titulo).slice(0, 180),
        body: String(dados.mensagem).slice(0, 1000),
        tag: String(dados.tag || evento.eventId).slice(0, 190),
        url: String(dados.url || "/aluno.html"),
      });
      channel.ack(message);
      return;
    }

    if (evento.eventType === "academico.chamada.registrada") {
      await registrarFaltas(pool, evento);
    }
    // Eventos que não pertencem a este consumidor são confirmados sem ação.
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
