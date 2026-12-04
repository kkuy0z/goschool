-- GoSchool — migração de dados e integridade do módulo.
USE goschool;

-- RF19 — trilha de auditoria para anonimização de contas inativas.
CREATE TABLE IF NOT EXISTS privacidade_expurgos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NOT NULL,
  executado_por BIGINT UNSIGNED NOT NULL,
  justificativa VARCHAR(500) NOT NULL,
  registros JSON NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_privacidade_expurgos_usuario (usuario_id, criado_em),
  CONSTRAINT fk_privacidade_expurgo_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT fk_privacidade_expurgo_admin FOREIGN KEY (executado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
