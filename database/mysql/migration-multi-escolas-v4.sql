-- GoSchool multi-escolas v4
-- Impede que a grade horária referencie turma, professor ou espaço de outra escola.
-- Migração idempotente para instalações em que v1-v3 já foram aplicadas.

SET @schema_name = DATABASE();

SET @has_index = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE BINARY TABLE_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'escola_espacos'
    AND BINARY INDEX_NAME=BINARY 'uq_escola_espacos_escola_id'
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
  WHERE BINARY TABLE_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY INDEX_NAME=BINARY 'idx_grade_escola_criador'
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
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_turma'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_turma','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_professor'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_professor','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_espaco'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_espaco','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_criador'
);
SET @ddl = IF(@has_fk>0,'ALTER TABLE grade_horarios DROP FOREIGN KEY fk_grade_criador','SELECT 1');
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;

-- A escola e a entidade relacionada passam a compor a própria FK.
SET @has_fk = (
  SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_escola_turma'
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
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_escola_professor'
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
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_escola_espaco'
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
  WHERE BINARY CONSTRAINT_SCHEMA=BINARY @schema_name AND BINARY TABLE_NAME=BINARY 'grade_horarios'
    AND BINARY CONSTRAINT_NAME=BINARY 'fk_grade_escola_criador'
);
SET @ddl = IF(
  @has_fk=0,
  'ALTER TABLE grade_horarios ADD CONSTRAINT fk_grade_escola_criador FOREIGN KEY (escola_id,criado_por) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  'SELECT 1'
);
PREPARE goschool_stmt FROM @ddl;
EXECUTE goschool_stmt;
DEALLOCATE PREPARE goschool_stmt;
