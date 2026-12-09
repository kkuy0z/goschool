-- GoSchool multi-escolas v1
-- Migração estrutural. Aplicar primeiro em goschool_test com backup/snapshot.
-- A escola legada é representada por Escola Estadual Newton Amaral.
-- Esta migração NÃO altera a tabela usuarios nem remove dados existentes.

CREATE TABLE IF NOT EXISTS escolas (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nome VARCHAR(180) NOT NULL,
  slug VARCHAR(120) NOT NULL,
  codigo_inep VARCHAR(20) NULL,
  municipio VARCHAR(120) NULL,
  uf CHAR(2) NULL,
  status ENUM('pendente','ativa','suspensa','rejeitada') NOT NULL DEFAULT 'pendente',
  origem ENUM('solicitacao','migracao_legada','cadastro_manual') NOT NULL DEFAULT 'solicitacao',
  aprovado_por BIGINT UNSIGNED NULL,
  aprovado_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_escolas_slug (slug),
  UNIQUE KEY uq_escolas_inep (codigo_inep),
  KEY idx_escolas_status (status),
  CONSTRAINT fk_escolas_aprovado_por FOREIGN KEY (aprovado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO escolas (nome, slug, status, origem, aprovado_em)
VALUES ('Escola Estadual Newton Amaral', 'escola-estadual-newton-amaral', 'ativa', 'migracao_legada', NOW())
ON DUPLICATE KEY UPDATE nome = VALUES(nome), status = 'ativa';

SET @escola_legada_id = (
  SELECT id FROM escolas WHERE slug = 'escola-estadual-newton-amaral' LIMIT 1
);

CREATE TABLE IF NOT EXISTS solicitacoes_escolas (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nome_escola VARCHAR(180) NOT NULL,
  codigo_inep VARCHAR(20) NULL,
  municipio VARCHAR(120) NOT NULL,
  uf CHAR(2) NOT NULL,
  nome_solicitante VARCHAR(160) NOT NULL,
  email_solicitante VARCHAR(254) NOT NULL,
  telefone VARCHAR(30) NULL,
  justificativa VARCHAR(1000) NULL,
  status ENUM('pendente','aprovada','rejeitada') NOT NULL DEFAULT 'pendente',
  analisado_por BIGINT UNSIGNED NULL,
  analisado_em DATETIME NULL,
  motivo_decisao VARCHAR(1000) NULL,
  escola_id BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_solicitacoes_escolas_status (status, criado_em),
  KEY idx_solicitacoes_escolas_email (email_solicitante),
  CONSTRAINT fk_solicitacoes_escolas_analisado_por FOREIGN KEY (analisado_por) REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT fk_solicitacoes_escolas_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS escola_usuarios (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  papel ENUM('admin_escolar','professor','aluno','responsavel','servidor') NOT NULL,
  status ENUM('pendente','ativo','suspenso','encerrado') NOT NULL DEFAULT 'pendente',
  origem ENUM('migracao_legada','convite','importacao','aprovacao_manual') NOT NULL,
  identificador_vinculo VARCHAR(80) NULL,
  validado_em DATETIME NULL,
  aprovado_por BIGINT UNSIGNED NULL,
  aprovado_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_escola_usuario (escola_id, usuario_id),
  UNIQUE KEY uq_escola_identificador_vinculo (escola_id, identificador_vinculo),
  KEY idx_escola_usuarios_usuario_status (usuario_id, status),
  KEY idx_escola_usuarios_escola_papel (escola_id, papel, status),
  CONSTRAINT fk_escola_usuarios_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_escola_usuarios_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_escola_usuarios_aprovador FOREIGN KEY (aprovado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO escola_usuarios
  (escola_id, usuario_id, papel, status, origem, validado_em, aprovado_em)
SELECT
  @escola_legada_id,
  u.id,
  CASE u.tipo
    WHEN 'adm' THEN 'admin_escolar'
    WHEN 'professor' THEN 'professor'
    ELSE 'aluno'
  END,
  'ativo',
  'migracao_legada',
  NOW(),
  NOW()
FROM usuarios u
ON DUPLICATE KEY UPDATE
  papel = VALUES(papel),
  status = 'ativo';

CREATE TABLE IF NOT EXISTS administradores_plataforma (
  usuario_id BIGINT UNSIGNED NOT NULL,
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  concedido_por BIGINT UNSIGNED NULL,
  concedido_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (usuario_id),
  CONSTRAINT fk_admin_plataforma_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_admin_plataforma_concedido_por FOREIGN KEY (concedido_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS escola_convites (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  email_destino VARCHAR(254) NOT NULL,
  papel ENUM('admin_escolar','professor','aluno','responsavel','servidor') NOT NULL,
  identificador_vinculo VARCHAR(80) NULL,
  token_hash CHAR(64) NOT NULL,
  status ENUM('pendente','aceito','expirado','revogado') NOT NULL DEFAULT 'pendente',
  criado_por BIGINT UNSIGNED NOT NULL,
  expira_em DATETIME NOT NULL,
  aceito_por BIGINT UNSIGNED NULL,
  aceito_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_escola_convites_token (token_hash),
  KEY idx_escola_convites_destino (escola_id, email_destino, status),
  KEY idx_escola_convites_expira (status, expira_em),
  CONSTRAINT fk_escola_convites_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_escola_convites_criador FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT fk_escola_convites_aceitante FOREIGN KEY (aceito_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS escola_configuracoes (
  escola_id BIGINT UNSIGNED NOT NULL,
  modulo VARCHAR(60) NOT NULL,
  configuracao JSON NOT NULL,
  atualizado_por BIGINT UNSIGNED NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (escola_id, modulo),
  CONSTRAINT fk_escola_configuracoes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_escola_configuracoes_usuario FOREIGN KEY (atualizado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS escola_turnos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  nome ENUM('manha','tarde','noite','integral') NOT NULL,
  hora_inicio TIME NULL,
  hora_fim TIME NULL,
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_escola_turno (escola_id, nome),
  CONSTRAINT fk_escola_turnos_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT chk_escola_turnos_horario CHECK ((hora_inicio IS NULL AND hora_fim IS NULL) OR (hora_inicio IS NOT NULL AND hora_fim IS NOT NULL AND hora_fim > hora_inicio))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO escola_turnos (escola_id, nome) VALUES
(@escola_legada_id, 'manha'),
(@escola_legada_id, 'tarde'),
(@escola_legada_id, 'noite'),
(@escola_legada_id, 'integral')
ON DUPLICATE KEY UPDATE ativo = 1;

CREATE TABLE IF NOT EXISTS escola_espacos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  nome VARCHAR(160) NOT NULL,
  tipo VARCHAR(80) NOT NULL DEFAULT 'sala',
  localizacao VARCHAR(180) NULL,
  capacidade INT UNSIGNED NULL,
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_por BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_escola_espaco_nome (escola_id, nome),
  CONSTRAINT fk_escola_espacos_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_escola_espacos_criador FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grade_horarios (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  turma_id BIGINT UNSIGNED NOT NULL,
  professor_id BIGINT UNSIGNED NOT NULL,
  espaco_id BIGINT UNSIGNED NULL,
  disciplina VARCHAR(100) NOT NULL,
  dia_semana ENUM('segunda','terca','quarta','quinta','sexta','sabado') NOT NULL,
  horario_inicio TIME NOT NULL,
  horario_fim TIME NOT NULL,
  vigencia_inicio DATE NOT NULL,
  vigencia_fim DATE NULL,
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  criado_por BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_grade_escola_turma_dia (escola_id, turma_id, dia_semana, horario_inicio),
  KEY idx_grade_escola_professor_dia (escola_id, professor_id, dia_semana, horario_inicio),
  KEY idx_grade_escola_espaco_dia (escola_id, espaco_id, dia_semana, horario_inicio),
  CONSTRAINT fk_grade_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_grade_turma FOREIGN KEY (turma_id) REFERENCES turmas(id) ON DELETE CASCADE,
  CONSTRAINT fk_grade_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT fk_grade_espaco FOREIGN KEY (espaco_id) REFERENCES escola_espacos(id) ON DELETE SET NULL,
  CONSTRAINT fk_grade_criador FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT chk_grade_horario CHECK (horario_fim > horario_inicio),
  CONSTRAINT chk_grade_vigencia CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS licencas_escola (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  plano VARCHAR(60) NOT NULL DEFAULT 'avaliacao',
  status ENUM('avaliacao','ativa','suspensa','encerrada') NOT NULL DEFAULT 'avaliacao',
  inicio_em DATE NOT NULL,
  fim_em DATE NULL,
  limite_usuarios INT UNSIGNED NOT NULL DEFAULT 100,
  recursos JSON NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_licencas_escola_status (escola_id, status, fim_em),
  CONSTRAINT fk_licencas_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO licencas_escola (escola_id, plano, status, inicio_em, fim_em, limite_usuarios, recursos)
VALUES (@escola_legada_id, 'legado', 'ativa', CURDATE(), NULL, 100,
        JSON_OBJECT('academico', true, 'reservas', true, 'cardapio', true, 'estoque', true, 'grade_horarios', true));

CREATE TABLE IF NOT EXISTS escola_auditoria (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  escola_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NULL,
  acao VARCHAR(100) NOT NULL,
  entidade VARCHAR(100) NOT NULL,
  entidade_id VARCHAR(80) NULL,
  detalhes JSON NULL,
  ip_hash CHAR(64) NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_escola_auditoria_escola_data (escola_id, criado_em),
  KEY idx_escola_auditoria_usuario_data (usuario_id, criado_em),
  CONSTRAINT fk_escola_auditoria_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_escola_auditoria_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Escopo institucional explícito nas tabelas pertencentes a uma escola.
ALTER TABLE turmas ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE turmas SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE turmas MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_turmas_escola (escola_id), ADD CONSTRAINT fk_turmas_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE turmas DROP INDEX uq_turma_nome_ano_turno, ADD UNIQUE KEY uq_turma_escola_nome_ano_turno (escola_id, nome, ano_letivo, turno);
ALTER TABLE turmas ADD UNIQUE KEY uq_turmas_escola_id (escola_id, id);

-- Relação institucional explícita entre usuário e turma. A associação é
-- vinculada à mesma escola tanto no usuário quanto na turma.
CREATE TABLE IF NOT EXISTS escola_usuario_turmas (
  escola_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  turma_id BIGINT UNSIGNED NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (escola_id, usuario_id, turma_id),
  KEY idx_eut_escola_turma (escola_id, turma_id),
  CONSTRAINT fk_eut_escola_usuario FOREIGN KEY (escola_id, usuario_id)
    REFERENCES escola_usuarios(escola_id, usuario_id) ON DELETE CASCADE,
  CONSTRAINT fk_eut_escola_turma FOREIGN KEY (escola_id, turma_id)
    REFERENCES turmas(escola_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Migra os vínculos legados somente quando a coluna antiga ainda existe.
SET @has_legacy_turma_id = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='usuarios' AND COLUMN_NAME='turma_id'
);
SET @legacy_turma_backfill = IF(
  @has_legacy_turma_id > 0,
  'INSERT IGNORE INTO escola_usuario_turmas (escola_id,usuario_id,turma_id) SELECT @escola_legada_id,u.id,u.turma_id FROM usuarios u JOIN turmas t ON t.id=u.turma_id AND t.escola_id=@escola_legada_id JOIN escola_usuarios eu ON eu.escola_id=@escola_legada_id AND eu.usuario_id=u.id WHERE u.turma_id IS NOT NULL',
  'SELECT 1'
);
PREPARE goschool_legacy_turma_stmt FROM @legacy_turma_backfill;
EXECUTE goschool_legacy_turma_stmt;
DEALLOCATE PREPARE goschool_legacy_turma_stmt;

ALTER TABLE academico_avaliacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_avaliacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_avaliacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_aa_escola_aluno_ano (escola_id, aluno_id, ano_letivo), ADD CONSTRAINT fk_aa_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE academico_avisos ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_avisos SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_avisos MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_avisos_escola_turma_data (escola_id, turma_id, publicado_em), ADD CONSTRAINT fk_avisos_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE academico_frequencia ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_frequencia SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_frequencia MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_af_escola_aluno_data (escola_id, aluno_id, data_aula), ADD CONSTRAINT fk_af_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE academico_frequencia DROP INDEX uq_af_aluno_disciplina_data, ADD UNIQUE KEY uq_af_escola_aluno_disciplina_data (escola_id, aluno_id, disciplina, data_aula);

ALTER TABLE academico_notificacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_notificacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_notificacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_an_escola_aluno_data (escola_id, aluno_id, criado_em), ADD CONSTRAINT fk_an_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE academico_notificacoes DROP INDEX uq_acad_notif_aluno_evento, ADD UNIQUE KEY uq_an_escola_aluno_evento (escola_id, aluno_id, chave_evento);

ALTER TABLE academico_recuperacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_recuperacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_recuperacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_ar_escola_aluno_ano (escola_id, aluno_id, ano_letivo), ADD CONSTRAINT fk_ar_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE academico_registros ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_registros SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_registros MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_acad_registros_escola (escola_id, data_registro), ADD CONSTRAINT fk_acad_registros_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE academico_turma_professores ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_turma_professores SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE academico_turma_professores MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_atp_escola_professor (escola_id, professor_id), ADD CONSTRAINT fk_atp_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE desempenho_academico ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE desempenho_academico SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE desempenho_academico MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_da_escola_aluno_ano (escola_id, aluno_id, ano_letivo), ADD CONSTRAINT fk_da_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
-- Preserve the child-side index required by the existing FK to usuarios while
-- replacing the old global uniqueness rule with school-scoped uniqueness.
ALTER TABLE desempenho_academico ADD KEY idx_da_aluno (aluno_id);
ALTER TABLE desempenho_academico DROP INDEX uq_da_aluno_disciplina_periodo_ano, ADD UNIQUE KEY uq_da_escola_aluno_disciplina_periodo_ano (escola_id, aluno_id, disciplina, periodo_letivo, ano_letivo);

ALTER TABLE academico_config_turmas ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE academico_config_turmas act JOIN turmas t ON t.id = act.turma_id SET act.escola_id = t.escola_id WHERE act.escola_id IS NULL;
ALTER TABLE academico_config_turmas MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_act_escola_ano (escola_id, ano_letivo), ADD CONSTRAINT fk_act_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE ded_importacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE ded_importacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE ded_importacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_ded_escola_criado (escola_id, criado_em), ADD CONSTRAINT fk_ded_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE cardapio_importacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE cardapio_importacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE cardapio_importacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_cardapio_import_escola (escola_id, status, criado_em), ADD CONSTRAINT fk_cardapio_import_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE refeicoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE refeicoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE refeicoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_refeicoes_escola_dia (escola_id, dia_semana, categoria), ADD CONSTRAINT fk_refeicoes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE ingredientes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE ingredientes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE ingredientes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_ingredientes_escola (escola_id, nome), ADD CONSTRAINT fk_ingredientes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE ingredientes DROP INDEX uq_ingredientes_nome, ADD UNIQUE KEY uq_ingredientes_escola_nome (escola_id, nome);

ALTER TABLE restricoes_alimentares ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE restricoes_alimentares SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE restricoes_alimentares MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_restricoes_escola (escola_id, nome), ADD CONSTRAINT fk_restricoes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE restricoes_alimentares DROP INDEX uq_restricoes_nome, ADD UNIQUE KEY uq_restricoes_escola_nome (escola_id, nome);

ALTER TABLE ingrediente_restricoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE ingrediente_restricoes ir JOIN ingredientes i ON i.id = ir.ingrediente_id SET ir.escola_id = i.escola_id WHERE ir.escola_id IS NULL;
ALTER TABLE ingrediente_restricoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_ir_escola (escola_id), ADD CONSTRAINT fk_ir_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE refeicao_ingredientes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE refeicao_ingredientes ri JOIN refeicoes r ON r.id = ri.refeicao_id SET ri.escola_id = r.escola_id WHERE ri.escola_id IS NULL;
ALTER TABLE refeicao_ingredientes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_ri_escola (escola_id), ADD CONSTRAINT fk_ri_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE usuario_restricoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE usuario_restricoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE usuario_restricoes DROP PRIMARY KEY, MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD PRIMARY KEY (escola_id, usuario_id, restricao_id), ADD KEY idx_ur_usuario_escola (usuario_id, escola_id), ADD CONSTRAINT fk_ur_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE recursos_reserva ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE recursos_reserva SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE recursos_reserva MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_recursos_escola_ativo (escola_id, ativo), ADD CONSTRAINT fk_recursos_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE recursos_reserva DROP INDEX uq_recursos_reserva_nome, ADD UNIQUE KEY uq_recursos_escola_nome (escola_id, nome);

ALTER TABLE reservas ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE reservas SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE reservas MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_reservas_escola_periodo (escola_id, recurso_id, data_inicio, data_fim), ADD CONSTRAINT fk_reservas_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE estoque_itens ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE estoque_itens SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE estoque_itens MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_estoque_escola_nome (escola_id, nome), ADD CONSTRAINT fk_estoque_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE estoque_itens DROP INDEX uq_estoque_nome, ADD UNIQUE KEY uq_estoque_escola_nome (escola_id, nome);

ALTER TABLE estoque_movimentos ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE estoque_movimentos em JOIN estoque_itens ei ON ei.id = em.item_id SET em.escola_id = ei.escola_id WHERE em.escola_id IS NULL;
ALTER TABLE estoque_movimentos MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_estoque_mov_escola_data (escola_id, data_movimentacao), ADD CONSTRAINT fk_estoque_mov_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE desperdicio_registros ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE desperdicio_registros SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE desperdicio_registros MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_desperdicio_escola_data (escola_id, data_ref), ADD CONSTRAINT fk_desperdicio_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE operacoes_importacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE operacoes_importacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE operacoes_importacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_operacoes_escola_status (escola_id, status, tipo), ADD CONSTRAINT fk_operacoes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE notificacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE notificacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE notificacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_notificacoes_escola_usuario (escola_id, usuario_id, criado_em), ADD CONSTRAINT fk_notificacoes_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;
ALTER TABLE notificacoes DROP INDEX uq_notificacoes_usuario_evento, ADD UNIQUE KEY uq_notificacoes_escola_usuario_evento (escola_id, usuario_id, chave_evento);

ALTER TABLE privacidade_solicitacoes ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE privacidade_solicitacoes SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE privacidade_solicitacoes MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_priv_solic_escola_status (escola_id, status, criado_em), ADD CONSTRAINT fk_priv_solic_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE privacidade_expurgos ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE privacidade_expurgos SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE privacidade_expurgos MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_priv_exp_escola_data (escola_id, criado_em), ADD CONSTRAINT fk_priv_exp_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

ALTER TABLE outbox_eventos ADD COLUMN escola_id BIGINT UNSIGNED NULL;
UPDATE outbox_eventos SET escola_id = @escola_legada_id WHERE escola_id IS NULL;
ALTER TABLE outbox_eventos MODIFY escola_id BIGINT UNSIGNED NOT NULL DEFAULT 1, ADD KEY idx_outbox_escola_status (escola_id, status, disponivel_em), ADD CONSTRAINT fk_outbox_escola FOREIGN KEY (escola_id) REFERENCES escolas(id) ON DELETE RESTRICT;

-- Importações e configurações do cardápio/academia/desperdício da instalação antiga
-- passam a ter cópias no namespace da escola inicial para a leitura gradual pelos serviços.
INSERT INTO escola_configuracoes (escola_id, modulo, configuracao)
SELECT @escola_legada_id, 'academico', configuracao FROM academico_config WHERE id = 1
ON DUPLICATE KEY UPDATE configuracao = VALUES(configuracao);

INSERT INTO escola_configuracoes (escola_id, modulo, configuracao)
SELECT @escola_legada_id, 'desperdicio', JSON_OBJECT('limite_taxa_percentual', limite_taxa_percentual)
FROM desperdicio_configuracoes WHERE id = 1
ON DUPLICATE KEY UPDATE configuracao = VALUES(configuracao);

-- Os recursos existentes também passam a ser espaços selecionáveis na grade.
INSERT INTO escola_espacos (escola_id, nome, tipo, localizacao, capacidade, ativo, criado_por)
SELECT @escola_legada_id, nome, 'recurso', localizacao, capacidade, ativo, criado_por
FROM recursos_reserva
ON DUPLICATE KEY UPDATE ativo = VALUES(ativo);
