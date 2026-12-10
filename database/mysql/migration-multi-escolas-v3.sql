-- GoSchool multi-escolas v3
-- Associa registros acadêmicos a alunos sem inferir identidade apenas pelo nome
-- quando a origem DED fornece matrícula.
-- Pré-requisitos: v1 e v2 aplicadas integralmente em banco isolado e validadas.
-- Registros sem correspondência permanecem preservados com aluno_id = NULL.
-- Esta migração é reexecutável: coluna, índice e FK são verificados antes da criação.

SET @schema_name = DATABASE();

-- escola_id pertence à fundação v1. Não criar tenant_id artificial em uma base parcial.
SET @has_escola_id = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND COLUMN_NAME='escola_id'
);
SET @ddl = IF(
  @has_escola_id=1,
  'SELECT 1',
  'ALTER TABLE academico_registros MODIFY escola_id BIGINT UNSIGNED NOT NULL'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_aluno_id = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND COLUMN_NAME='aluno_id'
);
SET @ddl = IF(
  @has_aluno_id=0,
  'ALTER TABLE academico_registros ADD COLUMN aluno_id BIGINT UNSIGNED NULL AFTER escola_id',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- 1) Prioridade: matrícula registrada na observação da importação DED.
-- O sufixo numérico do e-mail institucional é a matrícula (ex.: nome.7577391@aluno.mg.gov.br).
-- Só associa quando a matrícula identifica exatamente um usuário-aluno dentro da escola.
UPDATE academico_registros ar
JOIN (
  SELECT
    eu.escola_id,
    REGEXP_SUBSTR(SUBSTRING_INDEX(LOWER(TRIM(u.email)), '@', 1), '[0-9]+$') AS matricula,
    MIN(u.id) AS aluno_id
  FROM escola_usuarios eu
  JOIN usuarios u ON u.id=eu.usuario_id
  WHERE eu.papel='aluno'
    AND LOWER(TRIM(u.email)) LIKE '%@aluno.mg.gov.br'
    AND REGEXP_SUBSTR(SUBSTRING_INDEX(LOWER(TRIM(u.email)), '@', 1), '[0-9]+$') IS NOT NULL
  GROUP BY
    eu.escola_id,
    REGEXP_SUBSTR(SUBSTRING_INDEX(LOWER(TRIM(u.email)), '@', 1), '[0-9]+$')
  HAVING COUNT(DISTINCT u.id)=1
) alunos_matricula
  ON alunos_matricula.escola_id=ar.escola_id
 AND alunos_matricula.matricula COLLATE utf8mb4_unicode_ci =
     REGEXP_SUBSTR(
       REGEXP_SUBSTR(ar.observacao, 'matr[ií]cula[^0-9]*[0-9]{5,}', 1, 1, 'i'),
       '[0-9]{5,}'
     ) COLLATE utf8mb4_unicode_ci
SET ar.aluno_id=alunos_matricula.aluno_id
WHERE ar.aluno_id IS NULL
  AND REGEXP_SUBSTR(
        ar.observacao,
        'matr[ií]cula[^0-9]*[0-9]{5,}',
        1,
        1,
        'i'
      ) IS NOT NULL;

SET @goschool_v3_vinculos_matricula = ROW_COUNT();

-- 2) Fallback legado: nome normalizado, somente se não houver matrícula explícita
-- na observação e se o nome identificar exatamente um aluno naquela escola.
-- A collation explícita evita conflitos entre utf8mb4_0900_ai_ci e unicode_ci.
UPDATE academico_registros ar
JOIN (
  SELECT
    eu.escola_id,
    MIN(u.id) AS aluno_id,
    LOWER(TRIM(u.nome)) COLLATE utf8mb4_unicode_ci AS nome_normalizado
  FROM escola_usuarios eu
  JOIN usuarios u ON u.id=eu.usuario_id
  WHERE eu.papel='aluno'
  GROUP BY
    eu.escola_id,
    LOWER(TRIM(u.nome)) COLLATE utf8mb4_unicode_ci
  HAVING COUNT(DISTINCT u.id)=1
) alunos_unicos
  ON alunos_unicos.escola_id=ar.escola_id
 AND alunos_unicos.nome_normalizado=
     LOWER(TRIM(ar.nome_aluno)) COLLATE utf8mb4_unicode_ci
SET ar.aluno_id=alunos_unicos.aluno_id
WHERE ar.aluno_id IS NULL
  AND REGEXP_SUBSTR(
        ar.observacao,
        'matr[ií]cula[^0-9]*[0-9]{5,}',
        1,
        1,
        'i'
      ) IS NULL;

SET @goschool_v3_vinculos_nome = ROW_COUNT();

-- Índice: exige a definição e a ordem exatas das três colunas.
SET @has_index = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND INDEX_NAME='idx_acad_registros_escola_aluno'
);
SET @valid_index = (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND INDEX_NAME='idx_acad_registros_escola_aluno'
    AND (
      (SEQ_IN_INDEX=1 AND COLUMN_NAME='escola_id') OR
      (SEQ_IN_INDEX=2 AND COLUMN_NAME='aluno_id') OR
      (SEQ_IN_INDEX=3 AND COLUMN_NAME='data_registro')
    )
);
SET @index_parts = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND INDEX_NAME='idx_acad_registros_escola_aluno'
);
SET @ddl = IF(
  @has_index=0 OR @valid_index<>3 OR @index_parts<>3,
  'ALTER TABLE academico_registros ADD KEY idx_acad_registros_escola_aluno (escola_id,aluno_id,data_registro)',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- FK composta impede que um aluno de outra escola seja associado ao registro.
-- aluno_id NULL é permitido intencionalmente para preservar importações ainda
-- não conciliadas; a FK composta não valida uma chave que contém NULL.
SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND CONSTRAINT_NAME='fk_acad_registros_escola_aluno'
    AND CONSTRAINT_TYPE='FOREIGN KEY'
);
SET @valid_fk = (
  SELECT COUNT(*)
  FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND CONSTRAINT_NAME='fk_acad_registros_escola_aluno'
    AND REFERENCED_TABLE_NAME='escola_usuarios'
    AND (
      (ORDINAL_POSITION=1 AND COLUMN_NAME='escola_id' AND REFERENCED_COLUMN_NAME='escola_id') OR
      (ORDINAL_POSITION=2 AND COLUMN_NAME='aluno_id' AND REFERENCED_COLUMN_NAME='usuario_id')
    )
);
SET @fk_parts = (
  SELECT COUNT(*)
  FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA=@schema_name
    AND TABLE_NAME='academico_registros'
    AND CONSTRAINT_NAME='fk_acad_registros_escola_aluno'
);
SET @ddl = IF(
  @has_fk=0 OR @valid_fk<>2 OR @fk_parts<>2,
  'ALTER TABLE academico_registros ADD CONSTRAINT fk_acad_registros_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- Relatório da conciliação. Nenhum registro sem correspondência é apagado
-- ou recebe aluno_id artificialmente.
SELECT
  @goschool_v3_vinculos_matricula AS vinculados_por_matricula,
  @goschool_v3_vinculos_nome AS vinculados_por_nome_unico,
  (
    SELECT COUNT(*)
    FROM academico_registros
    WHERE aluno_id IS NULL
  ) AS registros_preservados_sem_aluno;
