"use strict";

const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../../../.env") });
const { createMySqlPool } = require("../mysql-config");

const { startChamadaConsumer } = require("./chamada-consumer");

const pool = createMySqlPool({ connectionLimit: 5 })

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
