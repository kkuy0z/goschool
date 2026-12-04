"use strict";

const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const mysql = require("mysql2/promise");
const amqp = require("amqplib");

const QUEUE = process.env.RABBITMQ_OPERATIONS_QUEUE || "goschool.operacoes.import";
const MAX_ATTEMPTS = 5;
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || "goschool",
  waitForConnections: true,
  connectionLimit: 5,
});

async function processImport(message) {
  const id = Number(message.importacaoId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Identificador de importação inválido.");

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [imports] = await conn.execute(
      "SELECT id,tipo,status,payload_json,tentativas FROM operacoes_importacoes WHERE id=? FOR UPDATE",
      [id],
    );
    const task = imports[0];
    if (!task) throw new Error("Importação não encontrada.");
    if (task.status === "concluida" || task.status === "falhou") {
      await conn.commit();
      return { terminal: true };
    }

    const payload = typeof task.payload_json === "string"
      ? JSON.parse(task.payload_json)
      : task.payload_json;
    if (!Array.isArray(payload) || payload.length === 0) {
      throw new Error("A importação não contém linhas válidas.");
    }

    await conn.execute(
      "UPDATE operacoes_importacoes SET status='processando',tentativas=tentativas+1,erros=NULL WHERE id=?",
      [id],
    );

    if (task.tipo === "desperdicio") {
      for (const row of payload) {
        await conn.execute(
          "INSERT INTO desperdicio_registros(data_ref,refeicao,alimentos_preparados_kg,alimentos_descartados_kg,criado_por) VALUES(?,?,?,?,?)",
          [row.data, row.refeicao, row.preparado, row.descartado, message.usuarioId],
        );
      }
    } else if (task.tipo === "estoque") {
      for (const row of payload) {
        const [items] = await conn.execute(
          "SELECT id,unidade,estoque_atual FROM estoque_itens WHERE LOWER(nome)=LOWER(?) AND ativo=1 LIMIT 1 FOR UPDATE",
          [row.item],
        );
        const item = items[0];
        if (!item) throw new Error("Insumo não encontrado ou inativo: " + row.item);
        if (String(item.unidade) !== String(row.unidade)) {
          throw new Error("Unidade incompatível para " + row.item + ". Cadastro: " + item.unidade + "; planilha: " + row.unidade + ".");
        }
        const delta = row.tipo === "entrada" ? row.quantidade : -row.quantidade;
        const saldo = Number(item.estoque_atual) + delta;
        if (saldo < 0) throw new Error("Saldo insuficiente para " + row.item + ". A importação inteira foi revertida.");
        await conn.execute("UPDATE estoque_itens SET estoque_atual=? WHERE id=?", [saldo, item.id]);
        await conn.execute(
          "INSERT INTO estoque_movimentos(item_id,tipo,quantidade,motivo,criado_por,data_movimentacao) VALUES(?,?,?,?,?,?)",
          [item.id, row.tipo, row.quantidade, row.justificativa || null, message.usuarioId, row.data + " 12:00:00"],
        );
      }
    } else {
      throw new Error("Tipo de importação desconhecido.");
    }

    await conn.execute(
      "UPDATE operacoes_importacoes SET status='concluida',linhas_importadas=?,concluido_em=NOW(),erros=NULL WHERE id=?",
      [payload.length, id],
    );
    await conn.commit();
    return { terminal: true };
  } catch (error) {
    await conn.rollback();
    const messageText = String(error.message || "Falha no processamento").slice(0, 1000);
    const [rows] = await pool.execute(
      "SELECT tentativas FROM operacoes_importacoes WHERE id=? LIMIT 1",
      [id],
    );
    const attempts = Number(rows[0]?.tentativas || 0) + 1;
    const terminal = attempts >= MAX_ATTEMPTS;
    await pool.execute(
      "UPDATE operacoes_importacoes SET tentativas=?,status=?,erros=?,concluido_em=IF(?=1,NOW(),NULL) WHERE id=? AND status<>'concluida'",
      [attempts, terminal ? "falhou" : "recebida", JSON.stringify([{ erro: messageText, tentativa: attempts }]), terminal ? 1 : 0, id],
    );
    if (terminal) {
      console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "import_failed", importacaoId: id, attempts, error: messageText }));
      return { terminal: true };
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function main() {
  if (!process.env.RABBITMQ_URL) throw new Error("RABBITMQ_URL não configurada.");
  const connection = await amqp.connect(process.env.RABBITMQ_URL);
  connection.on("error", (error) => console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "rabbit_connection_error", error: error.message })));
  const channel = await connection.createChannel();
  await channel.assertQueue(QUEUE, { durable: true });
  channel.prefetch(1);
  console.log(JSON.stringify({ level: "info", service: "operations-worker", event: "ready", queue: QUEUE }));
  channel.consume(QUEUE, async (msg) => {
    if (!msg) return;
    let payload;
    try {
      payload = JSON.parse(msg.content.toString("utf8"));
      await processImport(payload);
      channel.ack(msg);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "processing_error", error: error.message }));
      channel.nack(msg, false, true);
    }
  });
  const shutdown = async () => {
    try { await channel.close(); } catch {}
    try { await connection.close(); } catch {}
    await pool.end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch(async (error) => {
  console.error(JSON.stringify({ level: "fatal", service: "operations-worker", error: error.message }));
  await pool.end();
  process.exit(1);
});
