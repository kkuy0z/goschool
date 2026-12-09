"use strict";

const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const mysql = require("mysql2/promise");
const amqp = require("amqplib");

const QUEUE = process.env.RABBITMQ_OPERATIONS_QUEUE || "goschool.operacoes.import";
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 3000;
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || "goschool",
  waitForConnections: true,
  connectionLimit: 5,
});

let stopping = false;
let activeConnection = null;
let activeChannel = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function processImport(message) {
  const id = Number(message.importacaoId);
  if (!Number.isSafeInteger(id) || id <= 0) return { terminal: true };

  let escolaId = Number(message.escolaId) || null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [imports] = await conn.execute(
      "SELECT id,escola_id,tipo,status,payload_json,criado_por FROM operacoes_importacoes WHERE id=? FOR UPDATE",
      [id],
    );
    const task = imports[0];
    if (!task || task.status === "concluida" || task.status === "falhou") {
      await conn.commit();
      return { terminal: true };
    }

    escolaId = Number(task.escola_id);
    if (!Number.isSafeInteger(escolaId) || escolaId <= 0 ||
        (message.escolaId != null && Number(message.escolaId) !== escolaId)) {
      throw new Error("Contexto escolar da importação inválido.");
    }
    const usuarioId=Number(message.usuarioId);
    if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0 ||
        Number(task.criado_por) !== usuarioId) {
      throw new Error("O usuário do evento não corresponde ao criador da importação.");
    }
    const [memberships] = await conn.execute(
      "SELECT 1 FROM escola_usuarios WHERE escola_id=? AND usuario_id=? AND papel='admin_escolar' AND status='ativo' LIMIT 1",
      [escolaId,usuarioId],
    );
    if (!memberships.length) throw new Error("O criador não possui acesso administrativo ativo nesta escola.");

    const payload = typeof task.payload_json === "string"
      ? JSON.parse(task.payload_json)
      : task.payload_json;
    if (!Array.isArray(payload) || payload.length === 0) {
      throw new Error("A importação não contém linhas válidas.");
    }

    await conn.execute(
      "UPDATE operacoes_importacoes SET status='processando',tentativas=tentativas+1,erros=NULL WHERE id=? AND escola_id=?",
      [id, escolaId],
    );

    if (task.tipo === "desperdicio") {
      for (const row of payload) {
        await conn.execute(
          "INSERT INTO desperdicio_registros(escola_id,data_ref,refeicao,ingrediente,alimentos_preparados_kg,alimentos_descartados_kg,criado_por) VALUES(?,?,?,?,?,?,?)",
          [escolaId, row.data, row.refeicao, row.ingrediente || null, row.preparado, row.descartado, message.usuarioId],
        );
      }
    } else if (task.tipo === "estoque") {
      for (const row of payload) {
        const [items] = await conn.execute(
          "SELECT id,unidade,estoque_atual FROM estoque_itens WHERE escola_id=? AND LOWER(nome)=LOWER(?) AND ativo=1 LIMIT 1 FOR UPDATE",
          [escolaId, row.item],
        );
        const item = items[0];
        if (!item) throw new Error("Insumo não encontrado ou inativo: " + row.item);
        if (String(item.unidade) !== String(row.unidade)) {
          throw new Error("Unidade incompatível para " + row.item + ". Cadastro: " + item.unidade + "; planilha: " + row.unidade + ".");
        }
        const delta = row.tipo === "entrada" ? row.quantidade : -row.quantidade;
        const saldo = Number(item.estoque_atual) + delta;
        if (saldo < 0) throw new Error("Saldo insuficiente para " + row.item + ". A importação inteira foi revertida.");
        await conn.execute("UPDATE estoque_itens SET estoque_atual=? WHERE id=? AND escola_id=?", [saldo, item.id, escolaId]);
        await conn.execute(
          "INSERT INTO estoque_movimentos(escola_id,item_id,tipo,quantidade,motivo,criado_por,data_movimentacao) VALUES(?,?,?,?,?,?,?)",
          [escolaId, item.id, row.tipo, row.quantidade, row.justificativa || null, message.usuarioId, row.data + " 12:00:00"],
        );
      }
    } else {
      throw new Error("Tipo de importação desconhecido.");
    }

    await conn.execute(
      "UPDATE operacoes_importacoes SET status='concluida',linhas_importadas=?,concluido_em=NOW(),erros=NULL WHERE id=? AND escola_id=?",
      [payload.length, id, escolaId],
    );
    await conn.commit();
    console.log(JSON.stringify({ level: "info", service: "operations-worker", event: "import_completed", importacaoId: id, type: task.tipo, rows: payload.length }));
    return { terminal: true };
  } catch (error) {
    await conn.rollback();
    const messageText = String(error.message || "Falha no processamento").slice(0, 1000);
    const [rows] = await pool.execute(
      "SELECT tentativas FROM operacoes_importacoes WHERE id=? AND escola_id=? LIMIT 1",
      [id, escolaId],
    );
    const attempts = Number(rows[0]?.tentativas || 0) + 1;
    const terminal = attempts >= MAX_ATTEMPTS;
    await pool.execute(
      "UPDATE operacoes_importacoes SET tentativas=?,status=?,erros=?,concluido_em=IF(?=1,NOW(),NULL) WHERE id=? AND escola_id=? AND status<>'concluida'",
      [attempts, terminal ? "falhou" : "recebida", JSON.stringify([{ erro: messageText, tentativa: attempts }]), terminal ? 1 : 0, id, escolaId],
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

async function consumeConnection() {
  const connection = await amqp.connect(process.env.RABBITMQ_URL);
  activeConnection = connection;
  connection.on("error", (error) => {
    console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "rabbit_connection_error", error: error.message }));
  });
  const connectionClosed = new Promise((resolve) => connection.once("close", resolve));
  const channel = await connection.createChannel();
  activeChannel = channel;
  channel.on("error", (error) => {
    console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "rabbit_channel_error", error: error.message }));
  });
  const channelClosed = new Promise((resolve) => channel.once("close", resolve));
  await channel.assertQueue(QUEUE, { durable: true });
  channel.prefetch(1);
  console.log(JSON.stringify({ level: "info", service: "operations-worker", event: "ready", queue: QUEUE }));
  const metricsTimer = setInterval(async () => {
    try {
      const queueStats = await channel.checkQueue(QUEUE);
      console.log(JSON.stringify({
        level: "info",
        service: "operations-worker",
        event: "queue_metrics",
        messages_ready: queueStats.messageCount,
        consumers: queueStats.consumerCount,
      }));
    } catch {}
  }, 60000);
  await channel.consume(QUEUE, async (msg) => {
    if (!msg) return;
    let payload;
    try {
      payload = JSON.parse(msg.content.toString("utf8"));
    } catch (error) {
      console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "invalid_message", error: error.message }));
      channel.nack(msg, false, false);
      return;
    }
    try {
      await processImport(payload);
      channel.ack(msg);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "processing_error", importacaoId: payload.importacaoId || null, error: error.message }));
      try { channel.nack(msg, false, true); } catch {}
    }
  });
  await Promise.race([connectionClosed, channelClosed]);
  clearInterval(metricsTimer);
  activeChannel = null;
  activeConnection = null;
}

async function main() {
  if (!process.env.RABBITMQ_URL) throw new Error("RABBITMQ_URL não configurada.");
  while (!stopping) {
    try {
      await consumeConnection();
    } catch (error) {
      console.error(JSON.stringify({ level: "error", service: "operations-worker", event: "connection_retry", error: error.message }));
      try { if (activeChannel) await activeChannel.close(); } catch {}
      try { if (activeConnection) await activeConnection.close(); } catch {}
      activeChannel = null;
      activeConnection = null;
    }
    if (!stopping) await sleep(RETRY_DELAY_MS);
  }
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  try { if (activeChannel) await activeChannel.close(); } catch {}
  try { if (activeConnection) await activeConnection.close(); } catch {}
  await pool.end();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

main().catch(async (error) => {
  console.error(JSON.stringify({ level: "fatal", service: "operations-worker", error: error.message }));
  await pool.end();
  process.exit(1);
});
