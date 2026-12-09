-- GoSchool multi-escolas v3
-- Identifica o aluno proprietário de cada registro acadêmico sem depender de nome global.
-- Compatível com bases em que a v1/v2 já foram aplicadas parcialmente.

SET @schema_name = DATABASE();

SET @has_aluno_id = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=@schema_name AND TABLE_NAME='academico_registros' AND COLUMN_NAME='aluno_id'
);
SET @ddl = IF(
  @has_aluno_id=0,
  'ALTER TABLE academico_registros ADD COLUMN aluno_id BIGINT UNSIGNED NULL AFTER escola_id',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- Backfill apenas quando o nome identifica exatamente um aluno dentro da escola.
UPDATE academico_registros ar
JOIN (
  SELECT eu.escola_id, MIN(u.id) AS aluno_id, LOWER(TRIM(u.nome)) COLLATE utf8mb4_unicode_ci AS nome_normalizado
  FROM escola_usuarios eu
  JOIN usuarios u ON u.id=eu.usuario_id
  WHERE eu.papel='aluno'
  GROUP BY eu.escola_id, LOWER(TRIM(u.nome)) COLLATE utf8mb4_unicode_ci
  HAVING COUNT(*)=1
) alunos_unicos
  ON alunos_unicos.escola_id=ar.escola_id
 AND alunos_unicos.nome_normalizado=LOWER(TRIM(ar.nome_aluno)) COLLATE utf8mb4_unicode_ci
SET ar.aluno_id=alunos_unicos.aluno_id
WHERE ar.aluno_id IS NULL;

SET @has_index = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name AND TABLE_NAME='academico_registros'
    AND INDEX_NAME='idx_acad_registros_escola_aluno'
);
SET @ddl = IF(
  @has_index=0,
  'ALTER TABLE academico_registros ADD KEY idx_acad_registros_escola_aluno (escola_id,aluno_id,data_registro)',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA=@schema_name AND TABLE_NAME='academico_registros'
    AND CONSTRAINT_NAME='fk_acad_registros_escola_aluno'
    AND REFERENCED_TABLE_NAME='escola_usuarios'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE academico_registros ADD CONSTRAINT fk_acad_registros_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;
