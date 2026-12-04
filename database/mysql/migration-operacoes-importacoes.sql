-- GoSchool — migração de dados e integridade do módulo.
USE goschool;

-- GoSchool v2.4 — importações assíncronas de operações.
-- Aplicar depois de migration-desperdicio.sql e migration-turmas-estoque.sql.

CREATE TABLE IF NOT EXISTS operacoes_importacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tipo ENUM('desperdicio','estoque') NOT NULL,
  status ENUM('recebida','processando','concluida','falhou') NOT NULL DEFAULT 'recebida',
  payload_json LONGTEXT NOT NULL,
  total_linhas INT UNSIGNED NOT NULL DEFAULT 0,
  linhas_importadas INT UNSIGNED NOT NULL DEFAULT 0,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  erros JSON NULL,
  criado_por BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  concluido_em TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_operacoes_importacoes_status (status, tipo, criado_em),
  CONSTRAINT fk_operacoes_importacoes_usuario
    FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @column_exists = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'estoque_movimentos'
    AND column_name = 'data_movimentacao'
);
SET @ddl = IF(
  @column_exists = 0,
  'ALTER TABLE estoque_movimentos ADD COLUMN data_movimentacao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER quantidade',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
