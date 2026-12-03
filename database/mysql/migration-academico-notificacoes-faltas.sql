-- GoSchool v2.4 — compatibilidade do consumidor de eventos de frequência
-- Execute uma vez no banco goschool quando migration-academico-v24.sql já tiver sido aplicada.
USE goschool;

ALTER TABLE academico_notificacoes
  MODIFY COLUMN tipo ENUM(
    'risco_recuperacao',
    'aviso_docente',
    'falta_registrada'
  ) NOT NULL;
