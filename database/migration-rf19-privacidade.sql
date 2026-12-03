-- RF19 — registro de solicitações de privacidade (LGPD).
-- Execute uma única vez no banco goschool.
USE goschool;

CREATE TABLE IF NOT EXISTS privacidade_solicitacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NULL,
  tipo ENUM('correcao','exclusao') NOT NULL,
  descricao VARCHAR(2000) NOT NULL,
  status ENUM('recebida','em_analise','atendida','indeferida') NOT NULL DEFAULT 'recebida',
  resposta TEXT NULL,
  analisado_por BIGINT UNSIGNED NULL,
  analisado_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_privacidade_usuario_status (usuario_id,status),
  KEY idx_privacidade_status_data (status,criado_em),
  CONSTRAINT fk_privacidade_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    ON DELETE SET NULL,
  CONSTRAINT fk_privacidade_analisador
    FOREIGN KEY (analisado_por) REFERENCES usuarios(id)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
