const path=require("path");require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const mysql=require("mysql2/promise");const {startOutboxWorker}=require("./outbox-worker");
const pool=mysql.createPool({host:process.env.MYSQL_HOST||"127.0.0.1",port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE||"goschool",
  ssl: process.env.MYSQL_SSL === "true"
    ? {
        ca: process.env.MYSQL_SSL_CA || undefined,
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
      }
    : undefined,waitForConnections:true,connectionLimit:5});
startOutboxWorker(pool);
async function shutdown(){await pool.end();process.exit(0);}process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
