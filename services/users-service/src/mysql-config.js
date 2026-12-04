"use strict";

const mysql = require("mysql2/promise");

function first(...values) {
  return values.find((value) => value !== undefined && value !== null && String(value).trim() !== "");
}

function parseMysqlUrl(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!["mysql:", "mysql2:"].includes(url.protocol)) {
    throw new Error("A URL do MySQL deve usar o protocolo mysql://.");
  }
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
}

function createMySqlPool(options = {}) {
  // Local: prefere o endpoint público do Railway. Dentro do Railway: usa a URL privada.
  const railwayInternal = Boolean(process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_PRIVATE_DOMAIN);
  const urlValue = railwayInternal
    ? first(process.env.MYSQL_URL, process.env.MYSQL_PUBLIC_URL)
    : first(process.env.MYSQL_PUBLIC_URL, process.env.MYSQL_URL);
  const fromUrl = parseMysqlUrl(urlValue) || {};

  const host = first(process.env.MYSQL_HOST, process.env.MYSQLHOST, fromUrl.host);
  const port = Number(first(process.env.MYSQL_PORT, process.env.MYSQLPORT, fromUrl.port, 3306));
  const user = first(process.env.MYSQL_USER, process.env.MYSQLUSER, fromUrl.user);
  const password = first(process.env.MYSQL_PASSWORD, process.env.MYSQLPASSWORD, process.env.MYSQL_ROOT_PASSWORD, fromUrl.password);
  const database = first(process.env.MYSQL_DATABASE, process.env.MYSQLDATABASE, fromUrl.database, "goschool");

  if (!host || !user || !password || !database) {
    throw new Error("Configuração MySQL incompleta. Verifique MYSQL_URL ou MYSQL_HOST/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE.");
  }

  return mysql.createPool({
    host,
    port,
    user,
    password,
    database,
    ssl: process.env.MYSQL_SSL === "true"
      ? {
          ca: process.env.MYSQL_SSL_CA || undefined,
          rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
        }
      : undefined,
    waitForConnections: true,
    connectionLimit: options.connectionLimit || 10,
    enableKeepAlive: true,
  });
}

module.exports = { createMySqlPool };
