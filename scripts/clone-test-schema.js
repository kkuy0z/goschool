require("dotenv").config();

const mysql = require("mysql2/promise");

const SOURCE_DB = "railway";
const TARGET_DB = "goschool_test";

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    multipleStatements: false,
    connectTimeout: 20000,
  });

  try {
    const [databases] = await connection.query(
      `SELECT SCHEMA_NAME
       FROM information_schema.SCHEMATA
       WHERE SCHEMA_NAME IN (?, ?)`,
      [SOURCE_DB, TARGET_DB],
    );

    const existing = databases.map((item) => item.SCHEMA_NAME);

    if (!existing.includes(SOURCE_DB) || !existing.includes(TARGET_DB)) {
      throw new Error("Banco de origem ou destino não encontrado.");
    }

    const [targetTables] = await connection.query(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ?`,
      [TARGET_DB],
    );

    if (targetTables.length > 0) {
      throw new Error(`O banco ${TARGET_DB} não está vazio. Nenhuma alteração foi realizada.`);
    }

    const [tables] = await connection.query(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ?
         AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME`,
      [SOURCE_DB],
    );

    if (tables.length === 0) {
      throw new Error("Nenhuma tabela encontrada no banco de origem.");
    }

    console.log(`Origem: ${SOURCE_DB}`);
    console.log(`Destino: ${TARGET_DB}`);
    console.log(`Tabelas encontradas: ${tables.length}`);
    console.log("Iniciando cópia da estrutura...");

    await connection.query("SET FOREIGN_KEY_CHECKS = 0");

    let copied = 0;

    for (const { TABLE_NAME: tableName } of tables) {
      const [result] = await connection.query(
        `SHOW CREATE TABLE \`${SOURCE_DB}\`.\`${tableName}\``,
      );

      let ddl = result[0]["Create Table"];

      ddl = ddl.replace(/^CREATE TABLE `[^`]+`/i, `CREATE TABLE \`${TARGET_DB}\`.\`${tableName}\``);

      await connection.query(ddl);

      copied++;
      console.log(`[${copied}/${tables.length}] ${tableName}`);
    }

    await connection.query("SET FOREIGN_KEY_CHECKS = 1");

    const [verification] = await connection.query(
      `SELECT COUNT(*) AS total
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ?
         AND TABLE_TYPE = 'BASE TABLE'`,
      [TARGET_DB],
    );

    console.log("\nCópia concluída.");
    console.log(`Tabelas copiadas: ${copied}`);
    console.log(`Tabelas verificadas: ${verification[0].total}`);

    if (Number(verification[0].total) !== tables.length) {
      throw new Error("A quantidade de tabelas não corresponde à origem.");
    }
  } finally {
    try {
      await connection.query("SET FOREIGN_KEY_CHECKS = 1");
    } catch {}

    await connection.end();
  }
}

main().catch((error) => {
  console.error("\nERRO:", error.message);
  process.exitCode = 1;
});
