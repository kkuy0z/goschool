require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const mysql = require("mysql2/promise");
const amqp = require("amqplib");

const QUEUE = "goschool.desperdicio.import";
const MAX_ATTEMPTS = 5;
const RETRY_INTERVAL_MS = 5000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function validarMensagem(payload) {
  if (!Number.isSafeInteger(Number(payload?.importacaoId)) || Number(payload.importacaoId) <= 0) {
    throw new Error("Identificador da importação inválido.");
  }
  if (!Number.isSafeInteger(Number(payload?.usuarioId)) || Number(payload.usuarioId) <= 0) {
    throw new Error("Identificador do administrador inválido.");
  }
  if (!Array.isArray(payload.registros) || payload.registros.length < 1 || payload.registros.length > 5000) {
    throw new Error("Quantidade de registros inválida.");
  }
  for (const [index, row] of payload.registros.entries()) {
    const date = String(row?.data_ref || "");
    const prepared = Number(row?.alimentos_preparados_kg);
    const discarded = Number(row?.alimentos_descartados_kg);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !row?.refeicao ||
      String(row.refeicao).length > 120 ||
      !Number.isFinite(prepared) ||
      prepared <= 0 ||
      !Number.isFinite(discarded) ||
      discarded < 0 ||
      discarded > prepared
    ) {
      throw new Error("Registro inválido na linha " + (index + 2) + ".");
    }
  }
}

async function processarImportacao(pool, payload) {
  validarMensagem(payload);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [imports] = await conn.execute(
      "SELECT status FROM desperdicio_importacoes WHERE id=? FOR UPDATE",
      [Number(payload.importacaoId)],
    );
    if (!imports.length) throw new Error("Importação não encontrada.");
    if (imports[0].status === "concluida" || imports[0].status === "falhou") {
      await conn.commit();
      return;
    }

    await conn.execute(
      "UPDATE desperdicio_importacoes SET status='processando',erros=NULL WHERE id=?",
      [Number(payload.importacaoId)],
    );
    for (const row of payload.registros) {
      await conn.execute(
        `INSERT INTO desperdicio_registros
          (data_ref,refeicao,alimentos_preparados_kg,alimentos_descartados_kg,criado_por)
         VALUES (?,?,?,?,?)`,
        [
          row.data_ref,
          String(row.refeicao).trim(),
          Number(row.alimentos_preparados_kg),
          Number(row.alimentos_descartados_kg),
          Number(payload.usuarioId),
        ],
      );
    }
    await conn.execute(
      `UPDATE desperdicio_importacoes
       SET status='concluida',linhas_importadas=?,erros=NULL,concluido_em=CURRENT_TIMESTAMP
       WHERE id=?`,
      [payload.registros.length, Number(payload.importacaoId)],
    );
    await conn.commit();
    console.log("[desperdicio-consumer] importação concluída:", payload.importacaoId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function registrarFalha(pool, importacaoId, error) {
  const id = Number(importacaoId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return { tentativas: MAX_ATTEMPTS, status: "falhou" };
  }

  const [currentRows] = await pool.execute(
    "SELECT tentativas FROM desperdicio_importacoes WHERE id=? LIMIT 1",
    [id],
  );
  if (!currentRows.length) {
    return { tentativas: MAX_ATTEMPTS, status: "falhou" };
  }

  const tentativas = Number(currentRows[0].tentativas || 0) + 1;
  const status = tentativas >= MAX_ATTEMPTS ? "falhou" : "recebida";
  const mensagem = String(error?.message || "Falha no processamento").slice(0, 1000);

  await pool.execute(
    `UPDATE desperdicio_importacoes
     SET tentativas=?,status=?,erros=?,
         concluido_em=IF(?='falhou',CURRENT_TIMESTAMP,NULL)
     WHERE id=?`,
    [tentativas, status, JSON.stringify([{ erro: mensagem }]), status, id],
  );
  return { tentativas, status };
}

async function startDesperdicioConsumer(pool) {
  if (!process.env.RABBITMQ_URL) {
    console.warn("[desperdicio-consumer] RABBITMQ_URL não configurada; consumidor não iniciado.");
    return;
  }

  while (true) {
    let connection;
    let channel;
    try {
      connection = await amqp.connect(process.env.RABBITMQ_URL);
      connection.on("error", (error) => {
        console.error("[desperdicio-consumer] conexão:", error.message);
      });
      channel = await connection.createChannel();
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.prefetch(1);

      await channel.consume(QUEUE, async (message) => {
        if (!message) return;
        let payload;
        try {
          payload = JSON.parse(message.content.toString("utf8"));
        } catch (error) {
          console.error("[desperdicio-consumer] mensagem inválida:", error.message);
          channel.ack(message);
          return;
        }

        const importacaoId = Number(payload?.importacaoId);
        if (!Number.isSafeInteger(importacaoId) || importacaoId <= 0) {
          console.error("[desperdicio-consumer] mensagem sem identificador de importação.");
          channel.ack(message);
          return;
        }
        try {
          await processarImportacao(pool, payload);
          channel.ack(message);
        } catch (error) {
          console.error("[desperdicio-consumer] falha:", importacaoId, error.message);
          try {
            const tentativa = await registrarFalha(pool, importacaoId, error);
            if (tentativa.status === "falhou" || Number(tentativa.tentativas) >= MAX_ATTEMPTS) {
              channel.ack(message);
              console.error("[desperdicio-consumer] importação encerrada após tentativas:", importacaoId);
            } else {
              channel.nack(message, false, true);
            }
          } catch (registroError) {
            console.error("[desperdicio-consumer] não foi possível registrar a falha:", registroError.message);
            channel.nack(message, false, true);
          }
        }
      });

      console.log("[desperdicio-consumer] consumindo fila:", QUEUE);
      await new Promise((resolve) => connection.once("close", resolve));
    } catch (error) {
      console.error("[desperdicio-consumer] conexão/processamento:", error.message);
    } finally {
      try { if (channel) await channel.close(); } catch {}
      try { if (connection) await connection.close(); } catch {}
    }
    await sleep(RETRY_INTERVAL_MS);
  }
}

module.exports = { startDesperdicioConsumer };

if (require.main === module) {
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE || "goschool",
    waitForConnections: true,
    connectionLimit: 5,
  });
  startDesperdicioConsumer(pool).catch((error) => {
    console.error("[desperdicio-consumer] falha fatal:", error.message);
    process.exit(1);
  });
}
