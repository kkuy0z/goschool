-- GoSchool: registra a data/hora do último login institucional bem-sucedido.
-- Execute uma única vez no banco goschool antes de depender do indicador no painel.
USE goschool;

ALTER TABLE usuarios
  ADD COLUMN ultimo_acesso TIMESTAMP NULL DEFAULT NULL;
