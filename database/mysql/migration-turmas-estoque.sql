USE goschool;

CREATE TABLE IF NOT EXISTS turmas (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nome VARCHAR(80) NOT NULL,
  ano_letivo SMALLINT UNSIGNED NOT NULL,
  turno ENUM('manha','tarde','noite','integral') NOT NULL DEFAULT 'integral',
  ativa BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_turma_nome_ano_turno (nome, ano_letivo, turno)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS turma_id BIGINT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS idx_usuarios_turma (turma_id),
  ADD CONSTRAINT fk_usuarios_turma FOREIGN KEY (turma_id) REFERENCES turmas(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS estoque_itens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nome VARCHAR(160) NOT NULL,
  unidade ENUM('kg','g','L','mL','un','pacote') NOT NULL DEFAULT 'un',
  estoque_atual DECIMAL(12,3) NOT NULL DEFAULT 0,
  estoque_minimo DECIMAL(12,3) NOT NULL DEFAULT 0,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_estoque_nome (nome),
  CONSTRAINT chk_estoque_atual CHECK (estoque_atual >= 0),
  CONSTRAINT chk_estoque_minimo CHECK (estoque_minimo >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS estoque_movimentos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  item_id BIGINT UNSIGNED NOT NULL,
  tipo ENUM('entrada','saida','perda') NOT NULL,
  quantidade DECIMAL(12,3) NOT NULL,
  motivo VARCHAR(240) NULL,
  criado_por BIGINT UNSIGNED NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_estoque_mov_data (criado_em),
  KEY idx_estoque_mov_item (item_id, criado_em),
  CONSTRAINT fk_estoque_mov_item FOREIGN KEY (item_id) REFERENCES estoque_itens(id),
  CONSTRAINT fk_estoque_mov_usuario FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT chk_estoque_mov_quantidade CHECK (quantidade > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
