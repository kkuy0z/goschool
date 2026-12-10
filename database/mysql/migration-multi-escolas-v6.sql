-- GoSchool multi-escolas v6
-- Workflow de análise, correção e trilha de auditoria das solicitações.
-- Aplicar após v1-v5, primeiro em banco de testes e com backup restaurável.

ALTER TABLE solicitacoes_escolas
  MODIFY COLUMN status ENUM(
    'pendente',
    'em_analise',
    'correcao_solicitada',
    'aprovada',
    'rejeitada'
  ) NOT NULL DEFAULT 'pendente';

CREATE TABLE IF NOT EXISTS solicitacoes_escolas_historico (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  solicitacao_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NULL,
  acao VARCHAR(60) NOT NULL,
  status_anterior VARCHAR(30) NULL,
  status_novo VARCHAR(30) NULL,
  observacao VARCHAR(1000) NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_solicitacoes_historico_request (solicitacao_id, criado_em, id),
  KEY idx_solicitacoes_historico_usuario (usuario_id, criado_em),
  CONSTRAINT fk_solicitacoes_historico_request
    FOREIGN KEY (solicitacao_id) REFERENCES solicitacoes_escolas(id) ON DELETE CASCADE,
  CONSTRAINT fk_solicitacoes_historico_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Preserva o estado atual dos pedidos anteriores como primeiro evento de auditoria.
INSERT INTO solicitacoes_escolas_historico
  (solicitacao_id, usuario_id, acao, status_anterior, status_novo, observacao, criado_em)
SELECT
  s.id, s.analisado_por, 'historico_inicial', NULL, s.status,
  'Registro inicial criado pela migração v6.', s.criado_em
FROM solicitacoes_escolas s
WHERE NOT EXISTS (
  SELECT 1
  FROM solicitacoes_escolas_historico h
  WHERE h.solicitacao_id = s.id
);
