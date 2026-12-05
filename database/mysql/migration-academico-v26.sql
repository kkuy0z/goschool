-- GoSchool v2.6 — fechamento anual, recuperação e histórico por ano letivo
USE goschool;

SET @db = DATABASE();

-- Ano letivo explícito para não misturar registros de anos diferentes.
SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_avaliacoes' AND COLUMN_NAME='ano_letivo')=0,
  'ALTER TABLE academico_avaliacoes ADD COLUMN ano_letivo SMALLINT UNSIGNED NULL AFTER periodo_letivo',
  'SELECT ''academico_avaliacoes.ano_letivo já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_frequencia' AND COLUMN_NAME='ano_letivo')=0,
  'ALTER TABLE academico_frequencia ADD COLUMN ano_letivo SMALLINT UNSIGNED NULL AFTER periodo_letivo',
  'SELECT ''academico_frequencia.ano_letivo já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='desempenho_academico' AND COLUMN_NAME='ano_letivo')=0,
  'ALTER TABLE desempenho_academico ADD COLUMN ano_letivo SMALLINT UNSIGNED NULL AFTER periodo_letivo',
  'SELECT ''desempenho_academico.ano_letivo já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_recuperacoes' AND COLUMN_NAME='ano_letivo')=0,
  'ALTER TABLE academico_recuperacoes ADD COLUMN ano_letivo SMALLINT UNSIGNED NULL AFTER periodo_letivo',
  'SELECT ''academico_recuperacoes.ano_letivo já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Backfill do ano atual dos alunos para preservar os registros já existentes.
UPDATE academico_avaliacoes a
JOIN usuarios u ON u.id=a.aluno_id
JOIN turmas t ON t.id=u.turma_id
SET a.ano_letivo=t.ano_letivo
WHERE a.ano_letivo IS NULL;

UPDATE academico_frequencia f
JOIN usuarios u ON u.id=f.aluno_id
JOIN turmas t ON t.id=u.turma_id
SET f.ano_letivo=t.ano_letivo
WHERE f.ano_letivo IS NULL;

UPDATE desempenho_academico d
JOIN usuarios u ON u.id=d.aluno_id
JOIN turmas t ON t.id=u.turma_id
SET d.ano_letivo=t.ano_letivo
WHERE d.ano_letivo IS NULL;

UPDATE academico_recuperacoes r
JOIN usuarios u ON u.id=r.aluno_id
JOIN turmas t ON t.id=u.turma_id
SET r.ano_letivo=t.ano_letivo
WHERE r.ano_letivo IS NULL;

-- Permite histórico de desempenho por ano letivo. Cria primeiro o novo
-- índice (também atende à FK de aluno_id) antes de remover o índice anterior.
SET @has_new = (SELECT COUNT(*) FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=@db AND TABLE_NAME='desempenho_academico'
 AND INDEX_NAME='uq_da_aluno_disciplina_periodo_ano');
SET @sql = IF(@has_new=0,
 'ALTER TABLE desempenho_academico ADD UNIQUE KEY uq_da_aluno_disciplina_periodo_ano (aluno_id,disciplina,periodo_letivo,ano_letivo)',
 'SELECT ''Índice por ano já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @has_old = (SELECT COUNT(*) FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=@db AND TABLE_NAME='desempenho_academico'
 AND INDEX_NAME='uq_desempenho_aluno_disciplina_periodo');
SET @sql = IF(@has_old>0,
 'ALTER TABLE desempenho_academico DROP INDEX uq_desempenho_aluno_disciplina_periodo',
 'SELECT ''Índice antigo já removido''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_avaliacoes' AND INDEX_NAME='idx_aa_aluno_ano_disciplina')=0,
 'CREATE INDEX idx_aa_aluno_ano_disciplina ON academico_avaliacoes(aluno_id,ano_letivo,disciplina,periodo_letivo)',
 'SELECT ''Índice idx_aa_aluno_ano_disciplina já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_frequencia' AND INDEX_NAME='idx_af_aluno_ano_disciplina')=0,
 'CREATE INDEX idx_af_aluno_ano_disciplina ON academico_frequencia(aluno_id,ano_letivo,disciplina,periodo_letivo)',
 'SELECT ''Índice idx_af_aluno_ano_disciplina já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=@db AND TABLE_NAME='academico_recuperacoes' AND INDEX_NAME='idx_ar_aluno_ano_disciplina')=0,
 'CREATE INDEX idx_ar_aluno_ano_disciplina ON academico_recuperacoes(aluno_id,ano_letivo,disciplina,tipo)',
 'SELECT ''Índice idx_ar_aluno_ano_disciplina já existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
