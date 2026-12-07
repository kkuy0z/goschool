-- GoSchool: adiciona o ingrediente aos registros de desperdício.
-- Execute uma vez no banco goschool antes de usar o novo ranking do painel.
USE goschool;
SET @col_exists = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'desperdicio_registros'
    AND COLUMN_NAME = 'ingrediente'
);
SET @ddl = IF(
  @col_exists = 0,
  'ALTER TABLE desperdicio_registros ADD COLUMN ingrediente VARCHAR(160) NULL AFTER refeicao',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
