"use strict";

const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../../../.env") });

const mysql = require("mysql2/promise");
const { startChamadaConsumer } = require("./chamada-consumer");

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || "goschool",
  ssl: process.env.MYSQL_SSL === "true"
    ? {
        ca: process.env.MYSQL_SSL_CA || undefined,
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
      }
    : undefined,
  waitForConnections: true,
  connectionLimit: 5,
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write("[chamada-worker] " + signal + ": encerrando consumidor\n");
  await pool.end().catch(() => {});
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

startChamadaConsumer(pool).catch(async (error) => {
  console.error("[chamada-worker] falha ao iniciar consumidor:", error);
  await shutdown("ERROR");
});
