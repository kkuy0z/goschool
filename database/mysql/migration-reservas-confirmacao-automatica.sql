-- GoSchool — Remover o estado PENDENTE das reservas de ambientes.
-- Converte reservas antigas para confirmadas e elimina PENDENTE do ENUM.
-- Execute uma vez no banco MySQL utilizado pelo GoSchool.

USE goschool;

UPDATE reservas
SET status = 'CONFIRMADA'
WHERE status = 'PENDENTE';

ALTER TABLE reservas
MODIFY COLUMN status ENUM(
  'CONFIRMADA',
  'REJEITADA',
  'CANCELADA',
  'ERRO'
) NOT NULL DEFAULT 'CONFIRMADA';
