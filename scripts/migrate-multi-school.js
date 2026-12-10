"use strict";

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const args = new Set(process.argv.slice(2));
const APPLY = args.has("--apply");
const STATUS = args.has("--status");
const CHECK = args.has("--check");
const ALLOW_PRODUCTION = args.has("--allow-production");
const MIGRATIONS = [
  "migration-multi-escolas-v1.sql",
  "migration-multi-escolas-v2.sql",
  "migration-multi-escolas-v3.sql",
  "migration-multi-escolas-v4.sql",
  "migration-multi-escolas-v5.sql",
];
const LEDGER = "goschool_schema_migrations";

function first(...values) {
  return values.find(
    (value) => value !== undefined && value !== null && String(value).trim() !== "",
  );
}

function mysqlConfig() {
  const rawUrl = first(process.env.MYSQL_PUBLIC_URL, process.env.MYSQL_URL);
  let parsed = {};
  if (rawUrl) {
    const url = new URL(rawUrl);
    if (!["mysql:", "mysql2:"].includes(url.protocol)) {
      throw new Error("A URL do banco deve usar o protocolo mysql://.");
    }
    parsed = {
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    };
  }

  const config = {
    host: first(parsed.host, process.env.MYSQL_HOST, process.env.MYSQLHOST),
    port: Number(first(parsed.port, process.env.MYSQL_PORT, process.env.MYSQLPORT, 3306)),
    user: first(parsed.user, process.env.MYSQL_USER, process.env.MYSQLUSER),
    password: first(
      parsed.password,
      process.env.MYSQL_PASSWORD,
      process.env.MYSQLPASSWORD,
      process.env.MYSQL_ROOT_PASSWORD,
    ),
    database: first(parsed.database, process.env.MYSQL_DATABASE, process.env.MYSQLDATABASE),
    multipleStatements: true,
    connectTimeout: 15000,
    charset: "utf8mb4",
    ssl:
      process.env.MYSQL_SSL === "true"
        ? {
            ca: process.env.MYSQL_SSL_CA || undefined,
            rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
          }
        : undefined,
  };

  if (!config.host || !config.user || !config.password || !config.database) {
    throw new Error(
      "Configuração MySQL incompleta. Configure MYSQL_URL ou as variáveis MYSQL* no .env.",
    );
  }
  return config;
}

async function tableExists(connection, tableName) {
  const [rows] = await connection.execute(
    "SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?",
    [tableName],
  );
  return Number(rows[0].total) > 0;
}

async function ensureFreshTarget(connection) {
  const [tables] = await connection.execute(
    "SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE()",
  );
  const existing = new Set(tables.map((row) => row.TABLE_NAME));
  const required = new Set(["usuarios", "turmas"]);
  const createdByMigrations = new Set();

  // Tables created by this migration set are not prerequisites in the legacy DB,
  // even when a later migration alters them.
  const migrationSql = MIGRATIONS.map((file) =>
    fs.readFileSync(path.resolve(__dirname, "../database/mysql", file), "utf8"),
  );

  for (const sql of migrationSql) {
    for (const match of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z0-9_]+)`?/gi,
    )) {
      createdByMigrations.add(match[1]);
    }
    for (const match of sql.matchAll(/ALTER\s+TABLE\s+`?([a-zA-Z0-9_]+)`?/gi)) {
      required.add(match[1]);
    }
  }

  for (const tableName of createdByMigrations) {
    required.delete(tableName);
  }

  const missing = [...required].filter((name) => !existing.has(name));
  if (missing.length) {
    throw new Error("Banco incompatível; tabelas-base ausentes: " + missing.join(", "));
  }

  const [schoolTables] = await connection.execute(
    "SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('escolas','escola_usuarios','escola_usuario_turmas')",
  );
  if (schoolTables.length) {
    throw new Error(
      "Schema multiescolas já existe sem histórico completo neste executor. Não reaplique v1-v5: restaure uma cópia limpa ou registre manualmente a proveniência após revisão.",
    );
  }
}

async function main() {
  const selectedModes = [APPLY, STATUS, CHECK].filter(Boolean).length;
  if (selectedModes !== 1) {
    throw new Error("Use exatamente uma opção: --status, --check ou --apply.");
  }

  const config = mysqlConfig();
  const safeDatabaseNames = new Set([
    "goschool_migration_test",
    "goschool_test",
    "goschool_dev",
    "goschool_migration_rehearsal",
  ]);
  const productionLike =
    process.env.NODE_ENV === "production" || !safeDatabaseNames.has(config.database.toLowerCase());

  if (APPLY && productionLike) {
    if (!ALLOW_PRODUCTION) {
      throw new Error(
        "Destino parece ser produção. Para prosseguir, use --allow-production somente após backup restaurável.",
      );
    }
    if (!process.env.GOSCHOOL_MIGRATION_BACKUP_ID?.trim()) {
      throw new Error(
        "Defina GOSCHOOL_MIGRATION_BACKUP_ID com o identificador do backup verificado antes de migrar produção.",
      );
    }
  }

  const connection = await mysql.createConnection(config);
  try {
    const [[identity]] = await connection.query("SELECT DATABASE() AS banco, VERSION() AS versao");
    console.log("Banco de destino:", identity.banco);
    console.log("MySQL:", identity.versao);

    if (STATUS) {
      if (!(await tableExists(connection, LEDGER))) {
        console.log("Histórico ainda não criado por este executor.");
        return;
      }
      const [rows] = await connection.query(
        "SELECT versao, arquivo, status, iniciado_em, concluido_em, backup_id FROM " +
          LEDGER +
          " ORDER BY versao",
      );
      console.table(rows);
      return;
    }

    if (CHECK) {
      if (await tableExists(connection, LEDGER)) {
        throw new Error(
          "O histórico de migrações já existe. Use --status para inspecioná-lo; não execute a pré-validação de banco legado.",
        );
      }
      await ensureFreshTarget(connection);
      console.log("Pré-validação concluída. Nenhuma tabela ou dado foi alterado.");
      return;
    }

    const ledgerAlreadyExists = await tableExists(connection, LEDGER);
    if (!ledgerAlreadyExists) await ensureFreshTarget(connection);
    await connection.query(
      "CREATE TABLE IF NOT EXISTS " +
        LEDGER +
        " (" +
        "versao INT NOT NULL PRIMARY KEY," +
        "arquivo VARCHAR(160) NOT NULL," +
        "status ENUM('executando','concluida') NOT NULL," +
        "backup_id VARCHAR(255) NULL," +
        "iniciado_em DATETIME NOT NULL," +
        "concluido_em DATETIME NULL" +
        ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
    );

    const [history] = await connection.query(
      "SELECT versao, status FROM " + LEDGER + " ORDER BY versao",
    );
    const unfinished = history.find((row) => row.status !== "concluida");
    if (unfinished) {
      throw new Error(
        "A migração v" +
          unfinished.versao +
          " ficou iniciada sem conclusão. Não tente novamente automaticamente; restaure o backup e reinicie em uma cópia limpa.",
      );
    }
    const completedVersions = history.map((row) => Number(row.versao)).sort((a, b) => a - b);
    if (completedVersions.some((version, index) => version !== index + 1)) {
      throw new Error(
        "O histórico contém versões fora de sequência. Corrija a proveniência antes de continuar.",
      );
    }

    for (let index = 0; index < MIGRATIONS.length; index += 1) {
      const version = index + 1;
      const file = MIGRATIONS[index];
      if (history.some((row) => Number(row.versao) === version)) {
        console.log("Já concluída; ignorando:", file);
        continue;
      }

      const sqlPath = path.resolve(__dirname, "../database/mysql", file);
      const sql = fs.readFileSync(sqlPath, "utf8");
      console.log("Executando:", file);

      await connection.execute(
        "INSERT INTO " +
          LEDGER +
          " (versao, arquivo, status, backup_id, iniciado_em) VALUES (?, ?, 'executando', ?, NOW())",
        [version, file, process.env.GOSCHOOL_MIGRATION_BACKUP_ID || null],
      );

      try {
        await connection.query(sql);
        await connection.execute(
          "UPDATE " + LEDGER + " SET status='concluida', concluido_em=NOW() WHERE versao=?",
          [version],
        );
        console.log("Concluída:", file);
      } catch (error) {
        console.error("Falha em", file, "-", error.message);
        console.error(
          "Execução interrompida. DDL MySQL pode fazer commit implícito; restaure o backup antes de nova tentativa.",
        );
        process.exitCode = 1;
        return;
      }
    }

    console.log(
      "Migração multiescolas v1-v5 concluída. O deploy da aplicação deve ser uma etapa separada.",
    );
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Migração não executada:", error.message);
  process.exitCode = 1;
});
