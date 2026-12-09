const amqp = require("amqplib");
const pushNotifications = require("../notifications/push-notifications");

const QUEUE = process.env.RABBITMQ_OUTBOX_QUEUE || "goschool.academico.events";
const RETRY_INTERVAL_MS = 5000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function registrarFaltas(pool, evento) {
  const dados = evento.data || {};
  const escolaId = Number(dados.escolaId);
  const disciplina = String(dados.disciplina || "").trim();
  const data = String(dados.data || "").trim();
  const alunosAusentes = Array.isArray(dados.alunosAusentes)
    ? [...new Set(dados.alunosAusentes.map(Number))]
    : [];

  if (!evento.eventId || !Number.isSafeInteger(escolaId) || escolaId <= 0 || !disciplina || !data) {
    throw new Error("Evento de chamada sem eventId, escolaId, disciplina ou data.");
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

    // Confere os destinatários no MESMO banco e na mesma transação antes
    // de inserir. Eventos antigos podem referenciar alunos já excluídos.
    const placeholders = alunosAusentes.map(() => "?").join(",");
    const [usuarios] = await conn.execute(
      `SELECT u.id FROM usuarios u
       JOIN escola_usuarios eu ON eu.usuario_id=u.id
       WHERE eu.escola_id=? AND eu.status='ativo' AND eu.papel='aluno'
         AND u.ativo=1 AND u.id IN (${placeholders}) FOR UPDATE`,
      [escolaId,...alunosAusentes],
    );
    const idsExistentes = new Set(usuarios.map((usuario) => Number(usuario.id)));
    const idsAusentes = alunosAusentes.filter((id) => !idsExistentes.has(id));

    if (idsAusentes.length) {
      console.warn(
        "[chamada-consumer] ignorando destinatários inexistentes no banco conectado:",
        idsAusentes.join(", "),
        "evento:",
        evento.eventId,
      );
    }

    const destinatariosValidos = alunosAusentes.filter((id) => idsExistentes.has(id));
    for (const alunoId of destinatariosValidos) {
      const chaveEvento = `${evento.eventId}:aluno:${alunoId}`;
      const titulo = "Falta registrada";
      const mensagem = `Foi registrada uma falta em ${disciplina} na aula de ${data}.`;

      await conn.execute(
        `INSERT INTO academico_notificacoes
          (escola_id,aluno_id,tipo,disciplina,titulo,mensagem,chave_evento)
         VALUES (?,?,'falta_registrada',?,?,?,?)
         ON DUPLICATE KEY UPDATE
           titulo = VALUES(titulo),
           mensagem = VALUES(mensagem)`,
        [escolaId,alunoId,disciplina,titulo,mensagem,chaveEvento],
      );
    }

    await conn.commit();
    console.log(
      `[chamada-consumer] notificações registradas: ${destinatariosValidos.length}; destinatários ignorados: ${idsAusentes.length}`,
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
      const escolaId = Number(dados.escolaId);
      if (!Number.isSafeInteger(escolaId) || escolaId <= 0) {
        throw new Error("Evento push sem escolaId válido.");
      }
      const [memberships] = await pool.execute(
        "SELECT 1 FROM escola_usuarios WHERE escola_id=? AND usuario_id=? AND status='ativo' LIMIT 1",
        [escolaId,usuarioId],
      );
      if (!memberships.length) {
        channel.ack(message);
        return;
      }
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
    channel.ack(message);
  } catch (error) {
    console.error(
      "[chamada-consumer] falha ao processar evento:",
      evento.eventId || "sem-event-id",
      error.code || "",
      error.message,
    );

    // Violação de FK é permanente para este evento (destinatário removido
    // ou referência inválida). Reenfileirar causaria loop infinito.
    if (error.code === "ER_NO_REFERENCED_ROW_2" || error.code === "ER_NO_REFERENCED_ROW") {
      console.error("[chamada-consumer] evento confirmado para interromper repetição de FK.");
      channel.ack(message);
      return;
    }

    // Falhas transitórias (ex.: indisponibilidade do MySQL) podem ser tentadas novamente.
    channel.nack(message, false, true);
  }
}

async function startChamadaConsumer(pool) {
  if (!process.env.RABBITMQ_URL) {
    console.warn("[chamada-consumer] RABBITMQ_URL não configurada; consumidor não iniciado.");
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
      await new Promise((resolve) => connection.once("close", resolve));
    } catch (error) {
      console.error("[chamada-consumer] conexão/processamento:", error.message);
    } finally {
      try { if (channel) await channel.close(); } catch {}
      try { if (connection) await connection.close(); } catch {}
    }
    await sleep(RETRY_INTERVAL_MS);
  }
}

module.exports = { startChamadaConsumer };
