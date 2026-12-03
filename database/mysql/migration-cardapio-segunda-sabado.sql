-- Restringe os dias válidos do cardápio a segunda-feira até sábado.
USE goschool;

-- Registros antigos de domingo deixam de participar do cardápio semanal.
UPDATE refeicoes SET dia_semana = NULL WHERE dia_semana = 'domingo';

ALTER TABLE refeicoes
  MODIFY dia_semana ENUM('segunda','terca','quarta','quinta','sexta','sabado') NULL;
