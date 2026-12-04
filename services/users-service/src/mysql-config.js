"use strict";
const mysql = require("mysql2/promise");
function first(...values) { return values.find((value) => value !== undefined && value !== null && String(value).trim() !== ""); }
function parseMysqlUrl(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!["mysql:", "mysql2:"].includes(url.protocol)) throw new Error("A URL do MySQL deve usar mysql://.");
  return { host:url.hostname, port:Number(url.port||3306), user:decodeURIComponent(url.username), password:decodeURIComponent(url.password), database:decodeURIComponent(url.pathname.replace(/^\//,"")) };
}
function createMySqlPool(options={}) {
  const insideRailway=Boolean(process.env.RAILWAY_ENVIRONMENT_ID||process.env.RAILWAY_PRIVATE_DOMAIN);
  const urlValue=insideRailway?first(process.env.MYSQL_URL,process.env.MYSQL_PUBLIC_URL):first(process.env.MYSQL_PUBLIC_URL,process.env.MYSQL_URL);
  const parsed=parseMysqlUrl(urlValue)||{};
  const host=first(parsed.host,process.env.MYSQL_HOST,process.env.MYSQLHOST);
  const port=Number(first(parsed.port,process.env.MYSQL_PORT,process.env.MYSQLPORT,3306));
  const user=first(parsed.user,process.env.MYSQL_USER,process.env.MYSQLUSER);
  const password=first(parsed.password,process.env.MYSQL_PASSWORD,process.env.MYSQLPASSWORD,process.env.MYSQL_ROOT_PASSWORD);
  const database=first(parsed.database,process.env.MYSQL_DATABASE,process.env.MYSQLDATABASE,"goschool");
  if(!host||!user||!password||!database) throw new Error("Configuração MySQL incompleta. Verifique MYSQL_PUBLIC_URL/MYSQL_URL ou as variáveis MYSQL*.");
  return mysql.createPool({host,port,user,password,database,ssl:process.env.MYSQL_SSL==="true"?{ca:process.env.MYSQL_SSL_CA||undefined,rejectUnauthorized:process.env.MYSQL_SSL_REJECT_UNAUTHORIZED!=="false"}:undefined,waitForConnections:true,connectionLimit:options.connectionLimit||10,enableKeepAlive:true});
}
module.exports={createMySqlPool};
