USE goschool;

-- Credenciais de pareamento de uso único para a extensão DED.
CREATE TABLE IF NOT EXISTS ded_extension_pairings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code_hash CHAR(64) NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  escola_id BIGINT UNSIGNED NOT NULL,
  expira_em DATETIME NOT NULL,
  consumido_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ded_extension_pairing_hash (code_hash),
  KEY idx_ded_extension_pairing_user (usuario_id, escola_id, expira_em),
  CONSTRAINT fk_ded_ext_pair_user FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_ded_ext_pair_school FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tokens aleatórios de alta entropia; somente o SHA-256 é persistido.
CREATE TABLE IF NOT EXISTS ded_extension_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token_hash CHAR(64) NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  escola_id BIGINT UNSIGNED NOT NULL,
  expira_em DATETIME NOT NULL,
  ultimo_uso_em DATETIME NULL,
  revogado_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ded_extension_token_hash (token_hash),
  KEY idx_ded_extension_token_scope (usuario_id, escola_id, revogado_em, expira_em),
  CONSTRAINT fk_ded_ext_token_user FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_ded_ext_token_school FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Capturas ficam pendentes até conferência manual no painel do professor.
CREATE TABLE IF NOT EXISTS ded_extension_captures (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  token_id BIGINT UNSIGNED NULL,
  fingerprint CHAR(64) NOT NULL,
  dados JSON NOT NULL,
  total_registros INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('pendente','em_revisao','importada','descartada') NOT NULL DEFAULT 'pendente',
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ded_extension_capture_fingerprint (escola_id, fingerprint),
  KEY idx_ded_extension_capture_user (escola_id, usuario_id, status, criado_em),
  CONSTRAINT fk_ded_ext_capture_school FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_ded_ext_capture_user FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_ded_ext_capture_token FOREIGN KEY (token_id) REFERENCES ded_extension_tokens(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
