"use strict";

const path = require("node:path");
const dotenv = require("dotenv");
const { createMySqlPool } = require("../services/auth-service/src/mysql-config");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const REQUIRED_SCHOOL_TABLES = [
  "turmas",
  "academico_avaliacoes",
  "academico_avisos",
  "academico_frequencia",
  "academico_notificacoes",
  "academico_recuperacoes",
  "academico_registros",
  "academico_turma_professores",
  "desempenho_academico",
  "academico_config_turmas",
  "ded_importacoes",
  "cardapio_importacoes",
  "refeicoes",
  "ingredientes",
  "restricoes_alimentares",
  "ingrediente_restricoes",
  "refeicao_ingredientes",
  "usuario_restricoes",
  "recursos_reserva",
  "reservas",
  "estoque_itens",
  "estoque_movimentos",
  "desperdicio_registros",
  "operacoes_importacoes",
  "notificacoes",
  "privacidade_solicitacoes",
  "privacidade_expurgos",
  "outbox_eventos",
];

const REQUIRED_BASE_TABLES = [
  "escolas",
  "escola_usuarios",
  "escola_usuario_turmas",
  "escola_espacos",
  "grade_horarios",
];

const REQUIRED_LEGACY_TABLES = [
  "usuarios",
  "academico_config",
  "desperdicio_configuracoes",
];

const LEGACY_UNIQUE_INDEXES = [
  ["turmas", "uq_turma_nome_ano_turno"],
  ["academico_frequencia", "uq_af_aluno_disciplina_data"],
  ["academico_notificacoes", "uq_acad_notif_aluno_evento"],
  ["desempenho_academico", "uq_da_aluno_disciplina_periodo_ano"],
  ["ingredientes", "uq_ingredientes_nome"],
  ["restricoes_alimentares", "uq_restricoes_nome"],
  ["recursos_reserva", "uq_recursos_reserva_nome"],
  ["estoque_itens", "uq_estoque_nome"],
  ["notificacoes", "uq_notificacoes_usuario_evento"],
];

function report(level, message) {
  const prefix = level === "BLOCKER" ? "[BLOCKER]" : level === "WARN" ? "[WARN]" : "[PASS]";
  process.stdout.write(prefix + " " + message + "\n");
}

async function main() {
  if (!process.argv.includes("--read-only")) {
    throw new Error(
      "Este verificador é somente leitura. Execute explicitamente: npm run check:multi-school:preflight -- --read-only",
    );
  }

  const pool = createMySqlPool({ connectionLimit: 1 });
  const connection = await pool.getConnection();
  const blockers = [];
  const warnings = [];

  try {
    await connection.query("START TRANSACTION READ ONLY");

    const [[identity]] = await connection.query(
      "SELECT DATABASE() AS database_name, @@hostname AS mysql_host, VERSION() AS mysql_version",
    );
    report("PASS", "Conectado ao banco " + identity.database_name + " em " + identity.mysql_host + " (MySQL " + identity.mysql_version + ").");

    const [tableRows] = await connection.execute(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()",
    );
    const tables = new Set(tableRows.map((row) => row.TABLE_NAME));

    for (const table of REQUIRED_SCHOOL_TABLES) {
      if (!tables.has(table)) blockers.push("Tabela legada obrigatória ausente: " + table);
    }
    for (const table of REQUIRED_LEGACY_TABLES) {
      if (!tables.has(table)) blockers.push("Tabela legada obrigatória ausente: " + table);
    }

    const [columnRows] = await connection.execute(
      "SELECT TABLE_NAME,COLUMN_NAME,COLUMN_DEFAULT,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_NAME='escola_id'",
    );
    const schoolColumns = new Map(columnRows.map((row) => [row.TABLE_NAME, row]));

    const migratedColumnCount = REQUIRED_SCHOOL_TABLES.filter((table) => schoolColumns.has(table)).length;
    const hasSchoolFoundation = tables.has("escolas") || migratedColumnCount > 0;

    if (!hasSchoolFoundation) {
      for (const [table, indexName] of LEGACY_UNIQUE_INDEXES) {
        const [indexes] = await connection.execute(
          "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?",
          [table, indexName],
        );
        if (!indexes.length) blockers.push("Pré-requisito legado ausente: índice " + table + "." + indexName + ".");
      }

      const [primaryColumns] = await connection.execute(
        "SELECT COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='usuario_restricoes' AND INDEX_NAME='PRIMARY' ORDER BY SEQ_IN_INDEX",
      );
      const primaryKey = primaryColumns.map((row) => row.COLUMN_NAME).join(",");
      if (primaryKey !== "usuario_id,restricao_id") {
        blockers.push("A PK legada de usuario_restricoes não corresponde ao esperado (usuario_id,restricao_id). Encontrado: " + (primaryKey || "ausente") + ".");
      }

      for (const message of blockers) report("BLOCKER", message);
      if (blockers.length) {
        report("BLOCKER", "Pré-verificação do esquema legado reprovada. Não aplique as migrações sem reconciliar o estado do banco.");
        process.exitCode = 1;
      } else {
        report("PASS", "Esquema legado detectado; tabelas e índices que a migração substitui estão presentes.");
        report("WARN", "Nenhuma migração foi executada. Faça backup restaurável e teste a sequência completa em uma cópia antes da produção.");
      }
      await connection.rollback();
      return;
    }

    for (const table of REQUIRED_BASE_TABLES) {
      if (!tables.has(table)) blockers.push("Tabela da fundação multi-escolas ausente: " + table);
    }
    if (migratedColumnCount !== REQUIRED_SCHOOL_TABLES.length) {
      blockers.push("Migração parcial detectada: " + migratedColumnCount + "/" + REQUIRED_SCHOOL_TABLES.length + " tabelas possuem escola_id.");
    }

    if (blockers.length) {
      for (const message of blockers) report("BLOCKER", message);
      report("WARN", "As verificações dependentes do esquema completo foram interrompidas.");
      process.exitCode = 1;
      await connection.rollback();
      return;
    }

    const [schoolRows] = await connection.execute(
      "SELECT id,nome,status FROM escolas WHERE slug=?",
      ["escola-estadual-newton-amaral"],
    );

    if (schoolRows.length !== 1) {
      blockers.push("A escola legada precisa existir exatamente uma vez; encontrados: " + schoolRows.length + ".");
    } else {
      const legacySchool = schoolRows[0];
      report("PASS", "Escola legada identificada: " + legacySchool.nome + " (id=" + legacySchool.id + ", status=" + legacySchool.status + ").");
      if (legacySchool.status !== "ativa") blockers.push("A escola legada não está com status ativa.");
      if (Number(legacySchool.id) !== 1) {
        warnings.push("O id da escola legada é diferente de 1. As colunas escola_id com DEFAULT 1 exigem revisão para impedir gravações no tenant errado.");
      }
    }

    for (const table of REQUIRED_SCHOOL_TABLES) {
      const column = schoolColumns.get(table);
      if (!column) {
        blockers.push(table + ".escola_id não existe; a migração está ausente ou incompleta.");
        continue;
      }

      if (column.IS_NULLABLE === "YES") {
        warnings.push(table + ".escola_id ainda permite NULL.");
      }

      const [foreignKeys] = await connection.execute(
        "SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME='escola_id' AND REFERENCED_TABLE_NAME='escolas' AND REFERENCED_COLUMN_NAME='id'",
        [table],
      );
      if (!foreignKeys.length) {
        blockers.push(table + ".escola_id não possui FK para escolas.id.");
      }

      const [invalidRows] = await connection.query(
        "SELECT COUNT(*) AS total FROM `" + table + "` t LEFT JOIN escolas e ON e.id=t.escola_id WHERE t.escola_id IS NULL OR e.id IS NULL",
      );
      if (Number(invalidRows[0].total) > 0) {
        blockers.push(table + " possui " + invalidRows[0].total + " registro(s) sem escola válida.");
      }

      if (column.COLUMN_DEFAULT !== null && String(column.COLUMN_DEFAULT) === "1") {
        // A migration currently keeps DEFAULT 1 as a legacy compatibility fallback.
        if (schoolRows.length === 1 && Number(schoolRows[0].id) !== 1) {
          warnings.push(table + ".escola_id usa DEFAULT 1, mas a escola legada possui outro id.");
        }
      }
    }

    const [membershipIndexes] = await connection.execute(
      "SELECT INDEX_NAME,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='escola_usuarios'",
    );
    if (!membershipIndexes.some((row) => row.INDEX_NAME === "uq_escola_usuario" && Number(row.NON_UNIQUE) === 0)) {
      blockers.push("escola_usuarios não possui unicidade em (escola_id, usuario_id).");
    }

    const [eutColumns] = await connection.execute(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='escola_usuario_turmas'",
    );
    const eutColumnNames = new Set(eutColumns.map((row) => row.COLUMN_NAME));
    for (const column of ["escola_id", "usuario_id", "turma_id"]) {
      if (!eutColumnNames.has(column)) blockers.push("escola_usuario_turmas." + column + " está ausente.");
    }

    if (["escola_id", "usuario_id", "turma_id"].every((column) => eutColumnNames.has(column))) {
      const [[orphanMemberships]] = await connection.query(
        "SELECT COUNT(*) AS total FROM escola_usuario_turmas eut LEFT JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id LEFT JOIN turmas t ON t.escola_id=eut.escola_id AND t.id=eut.turma_id WHERE eu.usuario_id IS NULL OR t.id IS NULL",
      );
      if (Number(orphanMemberships.total) > 0) {
        blockers.push("Existem " + orphanMemberships.total + " vínculos escola/usuário/turma inconsistentes.");
      }
    }

    const requiredGradeConstraints = [
      "fk_grade_escola_turma",
      "fk_grade_escola_professor",
      "fk_grade_escola_espaco",
      "fk_grade_escola_criador",
    ];
    const requiredTenantConstraints = [
      "fk_aa_escola_aluno","fk_aa_escola_professor",
      "fk_af_escola_aluno","fk_af_escola_professor",
      "fk_avisos_escola_professor","fk_avisos_escola_turma","fk_avisos_escola_aluno",
      "fk_an_escola_aluno","fk_ar_escola_aluno","fk_ar_escola_professor",
      "fk_atp_escola_turma","fk_atp_escola_professor",
      "fk_da_escola_aluno","fk_da_escola_professor","fk_act_escola_turma",
      "fk_reservas_escola_recurso","fk_reservas_escola_usuario",
      "fk_ir_escola_ingrediente","fk_ir_escola_restricao",
      "fk_ri_escola_refeicao","fk_ri_escola_ingrediente",
      "fk_ur_escola_usuario","fk_ur_escola_restricao",
      "fk_em_escola_item","fk_notificacoes_escola_usuario",
      "fk_acad_registros_escola_aluno",
    ];
    const [gradeConstraints] = await connection.execute(
      "SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='grade_horarios'",
    );
    const gradeConstraintNames = new Set(gradeConstraints.map((row) => row.CONSTRAINT_NAME));
    for (const constraint of requiredGradeConstraints) {
      if (!gradeConstraintNames.has(constraint)) blockers.push("Constraint multi-escolas ausente: " + constraint + ".");
    }
    for (const constraint of requiredTenantConstraints) {
      if (!gradeConstraintNames.has(constraint)) blockers.push("Constraint composta multi-escolas ausente: " + constraint + ".");
    }

    const [[invalidGradeRows]] = await connection.query(
      "SELECT COUNT(*) AS total FROM grade_horarios g LEFT JOIN turmas t ON t.escola_id=g.escola_id AND t.id=g.turma_id LEFT JOIN escola_usuarios p ON p.escola_id=g.escola_id AND p.usuario_id=g.professor_id LEFT JOIN escola_espacos e ON e.escola_id=g.escola_id AND e.id=g.espaco_id LEFT JOIN escola_usuarios c ON c.escola_id=g.escola_id AND c.usuario_id=g.criado_por WHERE t.id IS NULL OR p.usuario_id IS NULL OR (g.espaco_id IS NOT NULL AND e.id IS NULL) OR (g.criado_por IS NOT NULL AND c.usuario_id IS NULL)",
    );
    if (Number(invalidGradeRows.total) > 0) {
      blockers.push("A grade horária possui " + invalidGradeRows.total + " referência(s) cruzando escolas ou sem vínculo escolar.");
    }

    const [duplicateStudents] = await connection.query(
      "SELECT COUNT(*) AS total FROM (SELECT eu.escola_id,LOWER(TRIM(u.nome)) AS nome_normalizado FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.papel='aluno' GROUP BY eu.escola_id,LOWER(TRIM(u.nome)) HAVING COUNT(*)>1) duplicados",
    );
    if (Number(duplicateStudents[0].total) > 0) {
      warnings.push(Number(duplicateStudents[0].total) + " grupo(s) de alunos com nomes repetidos não terão aluno_id preenchido automaticamente pela v3; precisam de conciliação manual.");
    }

    for (const message of warnings) report("WARN", message);
    for (const message of blockers) report("BLOCKER", message);

    if (blockers.length) {
      report("BLOCKER", "Validação do esquema multi-escolas reprovada. Não habilite o rollout até corrigir os bloqueios.");
      process.exitCode = 1;
    } else {
      report("PASS", "Validação estrutural do esquema multi-escolas concluída sem bloqueios.");
      report("WARN", "Este resultado não substitui backup, revisão de índices/constraints, teste de restauração ou validação funcional. Nenhum dado foi alterado.");
    }

    await connection.commit();
  } finally {
    connection.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("[FAIL] Pré-verificação multi-escolas:", error.message);
  process.exitCode = 1;
});
