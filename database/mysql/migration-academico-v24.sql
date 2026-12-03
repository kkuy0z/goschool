-- GoSchool v2.4 — módulo acadêmico relacional
-- Execute uma vez no banco goschool. Mantém as tabelas legadas academico_registros/academico_config.
USE goschool;

CREATE TABLE IF NOT EXISTS academico_turma_professores (
  turma_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  vinculado_por BIGINT UNSIGNED NULL,
  vinculado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (turma_id, professor_id),
  KEY idx_atp_professor (professor_id, turma_id),
  CONSTRAINT fk_atp_turma FOREIGN KEY (turma_id) REFERENCES turmas(id) ON DELETE CASCADE,
  CONSTRAINT fk_atp_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_atp_admin FOREIGN KEY (vinculado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS desempenho_academico (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aluno_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  disciplina VARCHAR(80) NOT NULL,
  nota DECIMAL(6,2) NOT NULL,
  media_minima DECIMAL(6,2) NOT NULL DEFAULT 60.00,
  frequencia_percentual DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  risco_recuperacao BOOLEAN NOT NULL DEFAULT FALSE,
  periodo_letivo VARCHAR(20) NOT NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_desempenho_aluno_disciplina_periodo (aluno_id, disciplina, periodo_letivo),
  KEY idx_desempenho_professor (professor_id, aluno_id),
  CONSTRAINT fk_da_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_da_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT chk_da_nota CHECK (nota >= 0),
  CONSTRAINT chk_da_media CHECK (media_minima > 0),
  CONSTRAINT chk_da_frequencia CHECK (frequencia_percentual BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academico_avaliacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aluno_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  disciplina VARCHAR(80) NOT NULL,
  descricao VARCHAR(160) NOT NULL,
  nota DECIMAL(6,2) NOT NULL,
  nota_maxima DECIMAL(6,2) NOT NULL,
  periodo_letivo VARCHAR(20) NOT NULL,
  data_avaliacao DATE NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_aa_aluno_periodo (aluno_id, periodo_letivo, disciplina),
  KEY idx_aa_professor (professor_id, aluno_id),
  CONSTRAINT fk_aa_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_aa_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT chk_aa_nota CHECK (nota >= 0 AND nota_maxima > 0 AND nota <= nota_maxima)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academico_frequencia (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aluno_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  disciplina VARCHAR(80) NOT NULL,
  periodo_letivo VARCHAR(20) NOT NULL,
  data_aula DATE NOT NULL,
  presente BOOLEAN NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_af_aluno_disciplina_data (aluno_id, disciplina, data_aula),
  KEY idx_af_aluno_periodo (aluno_id, periodo_letivo, disciplina),
  KEY idx_af_professor (professor_id, aluno_id),
  CONSTRAINT fk_af_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_af_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academico_avisos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  professor_id BIGINT UNSIGNED NOT NULL,
  turma_id BIGINT UNSIGNED NULL,
  aluno_id BIGINT UNSIGNED NULL,
  disciplina VARCHAR(80) NOT NULL,
  titulo VARCHAR(180) NOT NULL,
  mensagem TEXT NOT NULL,
  importante BOOLEAN NOT NULL DEFAULT TRUE,
  publicado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_aviso_turma_data (turma_id, publicado_em),
  KEY idx_aviso_aluno_data (aluno_id, publicado_em),
  CONSTRAINT fk_avisos_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT fk_avisos_turma FOREIGN KEY (turma_id) REFERENCES turmas(id) ON DELETE CASCADE,
  CONSTRAINT fk_avisos_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academico_notificacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aluno_id BIGINT UNSIGNED NOT NULL,
  tipo ENUM('risco_recuperacao','aviso_docente','falta_registrada') NOT NULL,
  disciplina VARCHAR(80) NULL,
  titulo VARCHAR(180) NOT NULL,
  mensagem VARCHAR(1000) NOT NULL,
  chave_evento VARCHAR(190) NOT NULL,
  lida_em TIMESTAMP NULL DEFAULT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_acad_notif_aluno_evento (aluno_id, chave_evento),
  KEY idx_acad_notif_aluno_data (aluno_id, criado_em),
  CONSTRAINT fk_an_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
