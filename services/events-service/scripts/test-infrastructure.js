"use strict";

const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");
const amqp = require("amqplib");
const { randomUUID } = require("node:crypto");

async function testMySQL() {
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "goschool_test",
    connectTimeout: 10000,
  });

  try {
    await connection.query(
      "CREATE TEMPORARY TABLE goschool_integration_probe (id VARCHAR(36) PRIMARY KEY, payload VARCHAR(120) NOT NULL)",
    );
    await connection.beginTransaction();
    const id = randomUUID();
    await connection.execute(
      "INSERT INTO goschool_integration_probe (id, payload) VALUES (?, ?)",
      [id, "mysql-integration-ok"],
    );
    const [rows] = await connection.execute(
      "SELECT payload FROM goschool_integration_probe WHERE id = ?",
      [id],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].payload, "mysql-integration-ok");
    await connection.rollback();
    process.stdout.write("[PASS] MySQL: conexão, escrita, leitura e rollback\n");
  } finally {
    await connection.end();
  }
}

async function testRabbitMQ() {
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672";
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `goschool.integration.${randomUUID()}`;

  try {
    await channel.assertQueue(queue, { durable: false, exclusive: true, autoDelete: true });
    const received = new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Timeout aguardando mensagem RabbitMQ")),
        10000,
      );
      timeout.unref?.();
      channel.consume(
        queue,
        (message) => {
          if (!message) return;
          clearTimeout(timeout);
          const content = message.content.toString("utf8");
          channel.ack(message);
          resolve(content);
        },
        { noAck: false },
      ).catch(reject);
    });

    const payload = JSON.stringify({
      event: "goschool.integration",
      id: randomUUID(),
      sentAt: new Date().toISOString(),
    });
    channel.sendToQueue(queue, Buffer.from(payload), { persistent: false });
    await channel.waitForConfirms();
    assert.equal(await received, payload);
    process.stdout.write("[PASS] RabbitMQ: publicação, confirmação e consumo\n");
  } finally {
    await channel.deleteQueue(queue).catch(() => {});
    await channel.close().catch(() => {});
    await connection.close().catch(() => {});
  }
}

(async () => {
  await testMySQL();
  await testRabbitMQ();
})().catch((error) => {
  console.error("[FAIL] Testes de infraestrutura:", error);
  process.exitCode = 1;
});
