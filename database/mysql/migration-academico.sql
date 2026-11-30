USE goschool;
CREATE TABLE IF NOT EXISTS academico_config (
 id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
 configuracao JSON NOT NULL,
 atualizado_por BIGINT UNSIGNED NULL,
 atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CONSTRAINT fk_academico_config_usuario FOREIGN KEY(atualizado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS academico_registros (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 nome_aluno VARCHAR(200) NOT NULL,
 disciplina VARCHAR(160) NOT NULL,
 categoria VARCHAR(80) NOT NULL,
 descricao VARCHAR(240) NOT NULL,
 valor DECIMAL(8,2) NULL,
 valor_maximo DECIMAL(8,2) NULL,
 periodo VARCHAR(80) NULL,
 data_registro DATE NULL,
 observacao TEXT NULL,
 criado_por BIGINT UNSIGNED NOT NULL,
 criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY idx_academico_aluno(nome_aluno),
 KEY idx_academico_data(data_registro),
 CONSTRAINT fk_academico_registro_usuario FOREIGN KEY(criado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;