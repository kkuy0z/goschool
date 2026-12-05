-- GoSchool v2.5 — avaliações ponderadas e recuperação
-- Execute uma vez no banco goschool, após migration-academico-v24.sql.
-- Preserva avaliações e frequências já cadastradas.

USE goschool;

-- Peso individual de cada avaliação (padrão 1 para registros existentes).
SET @peso_exists = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'academico_avaliacoes'
    AND COLUMN_NAME = 'peso'
);
SET @peso_sql = IF(
  @peso_exists = 0,
  'ALTER TABLE academico_avaliacoes ADD COLUMN peso DECIMAL(7,2) NOT NULL DEFAULT 1.00 AFTER nota_maxima',
  'SELECT ''Coluna peso já existe'' AS migration_status'
);
PREPARE peso_stmt FROM @peso_sql;
EXECUTE peso_stmt;
DEALLOCATE PREPARE peso_stmt;

-- Recuperações paralelas e finais são registros separados das avaliações comuns.
CREATE TABLE IF NOT EXISTS academico_recuperacoes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aluno_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  disciplina VARCHAR(80) NOT NULL,
  tipo ENUM('paralela','final') NOT NULL,
  periodo_letivo VARCHAR(20) NULL,
  nota DECIMAL(6,2) NOT NULL,
  nota_maxima DECIMAL(6,2) NOT NULL DEFAULT 10.00,
  aplicada_em DATE NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ar_aluno_disciplina (aluno_id, disciplina, tipo),
  KEY idx_ar_professor (professor_id, aluno_id),
  CONSTRAINT fk_ar_aluno FOREIGN KEY (aluno_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_ar_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT chk_ar_nota CHECK (
    nota >= 0 AND nota_maxima > 0 AND nota <= nota_maxima
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Regras configuráveis por turma e ano letivo. A ausência de configuração
-- específica significa herdar a configuração institucional em academico_config.
CREATE TABLE IF NOT EXISTS academico_config_turmas (
  turma_id BIGINT UNSIGNED NOT NULL,
  ano_letivo SMALLINT UNSIGNED NOT NULL,
  configuracao JSON NOT NULL,
  atualizado_por BIGINT UNSIGNED NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (turma_id, ano_letivo),
  CONSTRAINT fk_act_turma FOREIGN KEY (turma_id) REFERENCES turmas(id) ON DELETE CASCADE,
  CONSTRAINT fk_act_admin FOREIGN KEY (atualizado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Padrões do modelo acadêmico: notas 0–10, média 6, frequência mínima 75%,
-- quatro bimestres e média ponderada. Não sobrescreve regras já salvas.
UPDATE academico_config
SET configuracao = JSON_SET(
  COALESCE(configuracao, JSON_OBJECT()),
  '$.escalaNotas', 10,
  '$.mediaMinima', 6,
  '$.periodicidade', 'bimestre',
  '$.quantidadePeriodos', 4,
  '$.frequenciaMinima', 75,
  '$.calculoPeriodo', 'ponderada',
  '$.calculoAnual', 'aritmetica',
  '$.modeloRecuperacaoParalela', 'maior_nota',
  '$.modeloRecuperacaoFinal', 'media_duas',
  '$.limiteDisciplinasRecuperacaoFinal', 3
)
WHERE id = 1
  AND (configuracao IS NULL OR JSON_EXTRACT(configuracao, '$.periodicidade') IS NULL);
