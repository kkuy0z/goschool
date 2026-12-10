"use strict";

const mysql = require("mysql2/promise");
const fs = require("node:fs");
const path = require("node:path");

const database = process.env.MYSQL_DATABASE || "goschool_test";
const host = process.env.MYSQL_HOST || "127.0.0.1";
if (!/^[a-zA-Z0-9_]+$/.test(database)) {
  throw new Error("MYSQL_DATABASE contém caracteres inválidos.");
}
if (!database.toLowerCase().endsWith("_test")) {
  throw new Error("Proteção ativada: o bootstrap só pode executar em bancos com sufixo _test.");
}
if (!["127.0.0.1", "localhost", "::1"].includes(host.toLowerCase())) {
  throw new Error("Proteção ativada: o bootstrap só pode conectar a um MySQL local. Não use Railway/produção.");
}

const migrations = [
  "database/schema-auth.sql",
  "database/mysql/migration-turmas-estoque.sql",
  "database/mysql/migration-estoque-categorias.sql",
  "database/mysql/migration-reservas.sql",
  "database/mysql/migration-configuracoes-usuario.sql",
  "database/mysql/migration-cardapio.sql",
  "database/mysql/migration-cardapio-admin.sql",
  "database/mysql/migration-cardapio-image.sql",
  "database/mysql/migration-cardapio-segunda-sabado.sql",
  "database/mysql/migration-cardapio-retry.sql",
  "database/mysql/migration-academico.sql",
  "database/mysql/migration-academico-v24.sql",
  "database/mysql/migration-academico-v25.sql",
  "database/mysql/migration-academico-v26.sql",
  "database/mysql/migration-academico-notificacoes-faltas.sql",
  "database/mysql/migration-academico-aviso-anexos.sql",
  "database/mysql/migration-ded-importacoes.sql",
  "database/mysql/migration-notificacoes.sql",
  "database/mysql/migration-notificacoes-push.sql",
  "database/mysql/migration-desperdicio.sql",
  "database/mysql/migration-desperdicio-ingredientes.sql",
  "database/mysql/migration-operacoes-importacoes.sql",
  "database/mysql/migration-rabbitmq-outbox.sql",
  "database/migration-rf19-privacidade.sql",
  "database/mysql/migration-privacidade-expurgo.sql",
  "database/mysql/migration-ultimo-acesso.sql",
  "database/mysql/migration-multi-escolas-v1.sql",
  "database/mysql/migration-multi-escolas-v2.sql",
  "database/mysql/migration-multi-escolas-v3.sql",
  "database/mysql/migration-multi-escolas-v4.sql",
  "database/mysql/migration-multi-escolas-v5.sql",
  "database/mysql/migration-multi-escolas-v6.sql",
  "database/mysql/migration-ded-extension-pairing.sql",
];

function statementsFrom(source) {
  const cleaned = source
    .replace(/^\s*--.*$/gm, "")
    .replace(/CREATE DATABASE IF NOT EXISTS goschool[\s\S]*?;/i, "")
    .replace(/^\s*USE\s+[a-zA-Z0-9_]+\s*;\s*$/gim, "");
  return cleaned.split(";").map((statement) => statement.trim()).filter(Boolean);
}

async function main() {
  const connection = await mysql.createConnection({
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "root",
    connectTimeout: 15000,
  });

  try {
    await connection.query(
      "CREATE DATABASE IF NOT EXISTS \`" + database + "\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    await connection.changeUser({ database });
    await connection.query(
      "CREATE TABLE IF NOT EXISTS goschool_test_schema_migrations (arquivo VARCHAR(255) NOT NULL PRIMARY KEY, aplicado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
    );

    for (const file of migrations) {
      const [existing] = await connection.execute(
        "SELECT arquivo FROM goschool_test_schema_migrations WHERE arquivo=? LIMIT 1",
        [file],
      );
      if (existing.length) {
        process.stdout.write("[SKIP] " + file + "\n");
        continue;
      }

      const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
      const statements = statementsFrom(source);
      for (let index = 0; index < statements.length; index += 1) {
        try {
          await connection.query(statements[index]);
        } catch (error) {
          throw new Error(
            "Falha em " + file + ", comando " + (index + 1) + ": " + error.message +
            "\nSQL: " + statements[index].slice(0, 500),
            { cause: error },
          );
        }
      }

      await connection.execute(
        "INSERT INTO goschool_test_schema_migrations (arquivo) VALUES (?)",
        [file],
      );
      process.stdout.write("[PASS] Migração aplicada: " + file + "\n");
    }

    const [tables] = await connection.query(
      "SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema=?",
      [database],
    );
    process.stdout.write(
      "[PASS] Banco isolado " + database + ": " + Number(tables[0].total) + " tabelas disponíveis\n",
    );
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("[FAIL] Preparação do banco de testes:", error);
  process.exitCode = 1;
});
