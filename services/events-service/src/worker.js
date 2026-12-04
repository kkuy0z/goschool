const path=require("path");require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const { createMySqlPool } = require("./mysql-config");
const {startOutboxWorker}=require("./outbox-worker");
const pool=createMySqlPool({ connectionLimit: 5 })
startOutboxWorker(pool);
async function shutdown(){await pool.end();process.exit(0);}process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
