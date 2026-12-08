USE goschool;

-- Anexos privados dos avisos acadêmicos.
-- Os arquivos ficam no MySQL e só podem ser baixados por destinatários do aviso ou pelo professor autor.
CREATE TABLE IF NOT EXISTS academico_aviso_anexos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aviso_id BIGINT UNSIGNED NOT NULL,
  nome_arquivo VARCHAR(240) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  tamanho_bytes INT UNSIGNED NOT NULL,
  conteudo MEDIUMBLOB NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_aviso_anexos_aviso (aviso_id),
  CONSTRAINT fk_aviso_anexos_aviso FOREIGN KEY (aviso_id) REFERENCES academico_avisos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
