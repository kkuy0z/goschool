-- GoSchool — categorias para filtros e relatórios de estoque
-- Execute uma única vez no banco goschool, após migration-turmas-estoque.sql.
USE goschool;

ALTER TABLE estoque_itens
  ADD COLUMN categoria VARCHAR(80) NOT NULL DEFAULT 'outros' AFTER nome;

CREATE INDEX idx_estoque_categoria_nome
  ON estoque_itens (categoria, nome);
