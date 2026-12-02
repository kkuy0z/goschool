-- GoSchool: complementa o registro de movimentação de insumos (RF20-RF23).
-- Execute uma única vez no banco MySQL utilizado pelo GoSchool.

USE goschool;

ALTER TABLE estoque_itens
  ADD COLUMN categoria VARCHAR(80) NOT NULL DEFAULT 'Outros' AFTER nome;

ALTER TABLE estoque_movimentos
  ADD COLUMN data_movimento DATE NULL AFTER quantidade;

UPDATE estoque_movimentos
SET data_movimento = DATE(criado_em)
WHERE data_movimento IS NULL;

ALTER TABLE estoque_movimentos
  MODIFY COLUMN data_movimento DATE NOT NULL;

CREATE INDEX idx_estoque_mov_data_item
  ON estoque_movimentos (data_movimento, item_id);
