-- GoSchool multi-escolas v4
-- Impede que a grade horária referencie turma, professor ou espaço de outra escola.
-- Migração idempotente para instalações em que v1-v3 já foram aplicadas.

-- INFORMATION_SCHEMA usa utf8mb3_tolower_ci no MySQL 8.0.46.
-- Normalize a variável para evitar conflito com a collation padrão do schema.
SET @schema_name = CONVERT(DATABASE() USING utf8mb3) COLLATE utf8mb3_tolower_ci;

SET @has_index = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name AND TABLE_NAME='escola_espacos'
    AND INDEX_NAME='uq_escola_espacos_escola_id'
);
SET @ddl = IF(
  @has_index=0,
  'ALTER TABLE escola_espacos ADD UNIQUE KEY uq_escola_espacos_escola_id (escola_id,id)',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_index = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND INDEX_NAME='idx_grade_escola_criador'
);
SET @ddl = IF(
  @has_index=0,
  'ALTER TABLE grade_horarios ADD KEY idx_grade_escola_criador (escola_id,criado_por)',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- Remove as FKs globais criadas pela versão inicial.
SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_turma'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_turma','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_professor'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_professor','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_espaco'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_espaco','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_criador'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_criador','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- A escola e a entidade relacionada passam a compor a própria FK.
SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_escola_turma'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE grade_horarios ADD CONSTRAINT fk_grade_escola_turma FOREIGN KEY (escola_id,turma_id) REFERENCES turmas(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_escola_professor'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE grade_horarios ADD CONSTRAINT fk_grade_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_escola_espaco'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE grade_horarios ADD CONSTRAINT fk_grade_escola_espaco FOREIGN KEY (escola_id,espaco_id) REFERENCES escola_espacos(escola_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA=@schema_name AND TABLE_NAME='grade_horarios'
    AND CONSTRAINT_NAME='fk_grade_escola_criador'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE grade_horarios ADD CONSTRAINT fk_grade_escola_criador FOREIGN KEY (escola_id,criado_por) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;
