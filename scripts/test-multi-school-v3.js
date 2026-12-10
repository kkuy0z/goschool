"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(
  path.resolve(__dirname, "../database/mysql/migration-multi-escolas-v3.sql"),
  "utf8",
);

assert.match(migration, /matr\[ií\]cula\[\^0-9\]\*\[0-9\]\{5,\}/i);
assert.match(migration, /SUBSTRING_INDEX\(LOWER\(TRIM\(u\.email\)\), '@', 1\)/);
assert.match(migration, /LIKE '%@aluno\.mg\.gov\.br'/);
assert.match(migration, /HAVING COUNT\(DISTINCT u\.id\)=1/);
assert.match(migration, /alunos_matricula[\s\S]+alunos_matricula\.matricula/);
assert.match(migration, /HAVING COUNT\(DISTINCT u\.id\)=1[\s\S]+\) alunos_unicos/);
assert.match(migration, /COLLATE utf8mb4_unicode_ci/);
assert.match(migration, /WHERE ar\.aluno_id IS NULL[\s\S]+REGEXP_SUBSTR/);
assert.match(migration, /FOREIGN KEY \(escola_id,aluno_id\) REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(migration, /registros_preservados_sem_aluno/);
assert.match(migration, /vinculados_por_matricula/);
assert.match(migration, /vinculados_por_nome_unico/);
assert.doesNotMatch(migration, /INSERT\s+INTO\s+usuarios/i);
assert.doesNotMatch(migration, /DELETE\s+FROM\s+academico_registros/i);
assert.doesNotMatch(migration, /UPDATE\s+usuarios/i);

process.stdout.write("[PASS] Migração multi-escolas v3: conciliação por matrícula, fallback nominal seguro e preservação de registros sem aluno.\n");
