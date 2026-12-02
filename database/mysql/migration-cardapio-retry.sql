-- GoSchool — estado de tentativas do worker de importação do cardápio
USE goschool;
CREATE TABLE IF NOT EXISTS cardapio_import_tentativas (
  importacao_id BIGINT UNSIGNED NOT NULL,
  tentativas INT UNSIGNED NOT NULL DEFAULT 0,
  ultimo_erro VARCHAR(1000) NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (importacao_id),
  CONSTRAINT fk_cit_importacao FOREIGN KEY (importacao_id) REFERENCES cardapio_importacoes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
