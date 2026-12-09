-- GoSchool multi-escolas v2
-- Torna explícita a associação de usuários às turmas por escola.
-- Compatível com instalações nas quais usuarios.turma_id já foi removida.

SET @eut_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'turmas'
    AND index_name = 'uq_turmas_escola_id'
);
SET @eut_index_sql = IF(
  @eut_index_exists = 0,
  'ALTER TABLE turmas ADD UNIQUE KEY uq_turmas_escola_id (escola_id, id)',
  'SELECT 1'
);
PREPARE eut_index_stmt FROM @eut_index_sql;
EXECUTE eut_index_stmt;
DEALLOCATE PREPARE eut_index_stmt;

CREATE TABLE IF NOT EXISTS escola_usuario_turmas (
  escola_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  turma_id BIGINT UNSIGNED NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (escola_id, usuario_id, turma_id),
  KEY idx_eut_escola_turma (escola_id, turma_id),
  CONSTRAINT fk_eut_escola_usuario FOREIGN KEY (escola_id, usuario_id)
    REFERENCES escola_usuarios(escola_id, usuario_id) ON DELETE CASCADE,
  CONSTRAINT fk_eut_escola_turma FOREIGN KEY (escola_id, turma_id)
    REFERENCES turmas(escola_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @legacy_class_column_exists = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'usuarios'
    AND column_name = 'turma_id'
);
SET @legacy_class_backfill_sql = IF(
  @legacy_class_column_exists > 0,
  'INSERT IGNORE INTO escola_usuario_turmas (escola_id, usuario_id, turma_id)
   SELECT t.escola_id, u.id, u.turma_id
   FROM usuarios u
   JOIN turmas t ON t.id = u.turma_id
   JOIN escola_usuarios eu ON eu.escola_id = t.escola_id AND eu.usuario_id = u.id
   WHERE u.turma_id IS NOT NULL',
  'SELECT 1'
);
PREPARE eut_backfill_stmt FROM @legacy_class_backfill_sql;
EXECUTE eut_backfill_stmt;
DEALLOCATE PREPARE eut_backfill_stmt;
