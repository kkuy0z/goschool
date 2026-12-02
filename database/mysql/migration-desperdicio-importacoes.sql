-- GoSchool — histórico e processamento assíncrono de importações de desperdício.
-- Execute uma vez no banco goschool.

USE goschool;

CREATE TABLE IF NOT EXISTS desperdicio_importacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  arquivo_nome VARCHAR(255) NOT NULL,
  status ENUM('recebida','processando','concluida','falhou') NOT NULL DEFAULT 'recebida',
  total_linhas INT UNSIGNED NOT NULL DEFAULT 0,
  linhas_importadas INT UNSIGNED NOT NULL DEFAULT 0,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  erros JSON NULL,
  criado_por BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  concluido_em TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_desperdicio_import_status (status, criado_em),
  CONSTRAINT fk_di_criado_por FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
