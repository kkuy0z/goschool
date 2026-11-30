USE goschool;

CREATE TABLE IF NOT EXISTS ded_importacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  turma VARCHAR(160) NOT NULL,
  disciplina VARCHAR(160) NULL,
  ano_letivo SMALLINT UNSIGNED NULL,
  bimestre VARCHAR(40) NULL,
  total_registros INT UNSIGNED NOT NULL DEFAULT 0,
  dados JSON NOT NULL,
  criado_por BIGINT UNSIGNED NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ded_importacoes_usuario_data (criado_por, criado_em),
  CONSTRAINT fk_ded_importacoes_usuario FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
