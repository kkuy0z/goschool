-- GoSchool multi-escolas v5
-- Fecha a integridade referencial entre registros e entidades pertencentes à mesma escola.
-- Não altera dados; constraints incompatíveis interrompem a migração para revisão.
-- Aplicar somente após v1-v4 e validar primeiro em cópia isolada.

SET @has_index = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE BINARY TABLE_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'recursos_reserva' AND BINARY INDEX_NAME=BINARY 'uq_recursos_escola_id' AND NON_UNIQUE=0);
SET @ddl = IF(@has_index=0,'ALTER TABLE recursos_reserva ADD UNIQUE KEY uq_recursos_escola_id (escola_id,id)','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_index = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE BINARY TABLE_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'refeicoes' AND BINARY INDEX_NAME=BINARY 'uq_refeicoes_escola_id' AND NON_UNIQUE=0);
SET @ddl = IF(@has_index=0,'ALTER TABLE refeicoes ADD UNIQUE KEY uq_refeicoes_escola_id (escola_id,id)','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_index = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE BINARY TABLE_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'ingredientes' AND BINARY INDEX_NAME=BINARY 'uq_ingredientes_escola_id' AND NON_UNIQUE=0);
SET @ddl = IF(@has_index=0,'ALTER TABLE ingredientes ADD UNIQUE KEY uq_ingredientes_escola_id (escola_id,id)','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_index = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE BINARY TABLE_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'restricoes_alimentares' AND BINARY INDEX_NAME=BINARY 'uq_restricoes_escola_id' AND NON_UNIQUE=0);
SET @ddl = IF(@has_index=0,'ALTER TABLE restricoes_alimentares ADD UNIQUE KEY uq_restricoes_escola_id (escola_id,id)','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_index = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE BINARY TABLE_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'estoque_itens' AND BINARY INDEX_NAME=BINARY 'uq_estoque_itens_escola_id' AND NON_UNIQUE=0);
SET @ddl = IF(@has_index=0,'ALTER TABLE estoque_itens ADD UNIQUE KEY uq_estoque_itens_escola_id (escola_id,id)','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avaliacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_aa_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avaliacoes DROP FOREIGN KEY fk_aa_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avaliacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_aa_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avaliacoes DROP FOREIGN KEY fk_aa_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_frequencia' AND BINARY CONSTRAINT_NAME=BINARY 'fk_af_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_frequencia DROP FOREIGN KEY fk_af_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_frequencia' AND BINARY CONSTRAINT_NAME=BINARY 'fk_af_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_frequencia DROP FOREIGN KEY fk_af_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_acad_avisos_prof_v1');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_acad_avisos_prof_v1','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_avisos_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_acad_avisos_turma_v1');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_acad_avisos_turma_v1','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_turma');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_avisos_turma','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_acad_avisos_aluno_v1');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_acad_avisos_aluno_v1','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_avisos DROP FOREIGN KEY fk_avisos_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_notificacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_acad_notif_aluno_v1');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_notificacoes DROP FOREIGN KEY fk_acad_notif_aluno_v1','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_notificacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_an_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_notificacoes DROP FOREIGN KEY fk_an_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_recuperacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ar_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_recuperacoes DROP FOREIGN KEY fk_ar_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_recuperacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ar_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_recuperacoes DROP FOREIGN KEY fk_ar_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_turma_professores' AND BINARY CONSTRAINT_NAME=BINARY 'fk_atp_turma');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_turma_professores DROP FOREIGN KEY fk_atp_turma','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_turma_professores' AND BINARY CONSTRAINT_NAME=BINARY 'fk_atp_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_turma_professores DROP FOREIGN KEY fk_atp_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_desempenho_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE desempenho_academico DROP FOREIGN KEY fk_desempenho_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_da_aluno');
SET @ddl = IF(@has_fk>0,'ALTER TABLE desempenho_academico DROP FOREIGN KEY fk_da_aluno','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_desempenho_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE desempenho_academico DROP FOREIGN KEY fk_desempenho_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_da_professor');
SET @ddl = IF(@has_fk>0,'ALTER TABLE desempenho_academico DROP FOREIGN KEY fk_da_professor','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'reservas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_reservas_recurso');
SET @ddl = IF(@has_fk>0,'ALTER TABLE reservas DROP FOREIGN KEY fk_reservas_recurso','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'reservas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_reservas_usuario');
SET @ddl = IF(@has_fk>0,'ALTER TABLE reservas DROP FOREIGN KEY fk_reservas_usuario','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'ingrediente_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ir_ingrediente');
SET @ddl = IF(@has_fk>0,'ALTER TABLE ingrediente_restricoes DROP FOREIGN KEY fk_ir_ingrediente','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'ingrediente_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ir_restricao');
SET @ddl = IF(@has_fk>0,'ALTER TABLE ingrediente_restricoes DROP FOREIGN KEY fk_ir_restricao','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'refeicao_ingredientes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ri_refeicao');
SET @ddl = IF(@has_fk>0,'ALTER TABLE refeicao_ingredientes DROP FOREIGN KEY fk_ri_refeicao','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'refeicao_ingredientes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ri_ingrediente');
SET @ddl = IF(@has_fk>0,'ALTER TABLE refeicao_ingredientes DROP FOREIGN KEY fk_ri_ingrediente','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'usuario_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ur_usuario');
SET @ddl = IF(@has_fk>0,'ALTER TABLE usuario_restricoes DROP FOREIGN KEY fk_ur_usuario','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'usuario_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ur_restricao');
SET @ddl = IF(@has_fk>0,'ALTER TABLE usuario_restricoes DROP FOREIGN KEY fk_ur_restricao','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'estoque_movimentos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_estoque_mov_item');
SET @ddl = IF(@has_fk>0,'ALTER TABLE estoque_movimentos DROP FOREIGN KEY fk_estoque_mov_item','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'notificacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_notificacoes_usuario');
SET @ddl = IF(@has_fk>0,'ALTER TABLE notificacoes DROP FOREIGN KEY fk_notificacoes_usuario','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avaliacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_aa_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_avaliacoes ADD CONSTRAINT fk_aa_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avaliacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_aa_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_avaliacoes ADD CONSTRAINT fk_aa_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_frequencia' AND BINARY CONSTRAINT_NAME=BINARY 'fk_af_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_frequencia ADD CONSTRAINT fk_af_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_frequencia' AND BINARY CONSTRAINT_NAME=BINARY 'fk_af_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_frequencia ADD CONSTRAINT fk_af_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_avisos ADD CONSTRAINT fk_avisos_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_escola_turma');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_avisos ADD CONSTRAINT fk_avisos_escola_turma FOREIGN KEY (escola_id,turma_id) REFERENCES turmas(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_avisos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_avisos_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_avisos ADD CONSTRAINT fk_avisos_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_notificacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_an_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_notificacoes ADD CONSTRAINT fk_an_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_recuperacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ar_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_recuperacoes ADD CONSTRAINT fk_ar_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_recuperacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ar_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_recuperacoes ADD CONSTRAINT fk_ar_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_turma_professores' AND BINARY CONSTRAINT_NAME=BINARY 'fk_atp_escola_turma');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_turma_professores ADD CONSTRAINT fk_atp_escola_turma FOREIGN KEY (escola_id,turma_id) REFERENCES turmas(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_turma_professores' AND BINARY CONSTRAINT_NAME=BINARY 'fk_atp_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_turma_professores ADD CONSTRAINT fk_atp_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_da_escola_aluno');
SET @ddl = IF(@has_fk=0,'ALTER TABLE desempenho_academico ADD CONSTRAINT fk_da_escola_aluno FOREIGN KEY (escola_id,aluno_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'desempenho_academico' AND BINARY CONSTRAINT_NAME=BINARY 'fk_da_escola_professor');
SET @ddl = IF(@has_fk=0,'ALTER TABLE desempenho_academico ADD CONSTRAINT fk_da_escola_professor FOREIGN KEY (escola_id,professor_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_config_turmas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_act_escola_turma');
SET @ddl = IF(@has_fk=0,'ALTER TABLE academico_config_turmas ADD CONSTRAINT fk_act_escola_turma FOREIGN KEY (escola_id,turma_id) REFERENCES turmas(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'reservas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_reservas_escola_recurso');
SET @ddl = IF(@has_fk=0,'ALTER TABLE reservas ADD CONSTRAINT fk_reservas_escola_recurso FOREIGN KEY (escola_id,recurso_id) REFERENCES recursos_reserva(escola_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'reservas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_reservas_escola_usuario');
SET @ddl = IF(@has_fk=0,'ALTER TABLE reservas ADD CONSTRAINT fk_reservas_escola_usuario FOREIGN KEY (escola_id,usuario_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'ingrediente_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ir_escola_ingrediente');
SET @ddl = IF(@has_fk=0,'ALTER TABLE ingrediente_restricoes ADD CONSTRAINT fk_ir_escola_ingrediente FOREIGN KEY (escola_id,ingrediente_id) REFERENCES ingredientes(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'ingrediente_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ir_escola_restricao');
SET @ddl = IF(@has_fk=0,'ALTER TABLE ingrediente_restricoes ADD CONSTRAINT fk_ir_escola_restricao FOREIGN KEY (escola_id,restricao_id) REFERENCES restricoes_alimentares(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'refeicao_ingredientes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ri_escola_refeicao');
SET @ddl = IF(@has_fk=0,'ALTER TABLE refeicao_ingredientes ADD CONSTRAINT fk_ri_escola_refeicao FOREIGN KEY (escola_id,refeicao_id) REFERENCES refeicoes(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'refeicao_ingredientes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ri_escola_ingrediente');
SET @ddl = IF(@has_fk=0,'ALTER TABLE refeicao_ingredientes ADD CONSTRAINT fk_ri_escola_ingrediente FOREIGN KEY (escola_id,ingrediente_id) REFERENCES ingredientes(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'usuario_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ur_escola_usuario');
SET @ddl = IF(@has_fk=0,'ALTER TABLE usuario_restricoes ADD CONSTRAINT fk_ur_escola_usuario FOREIGN KEY (escola_id,usuario_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'usuario_restricoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_ur_escola_restricao');
SET @ddl = IF(@has_fk=0,'ALTER TABLE usuario_restricoes ADD CONSTRAINT fk_ur_escola_restricao FOREIGN KEY (escola_id,restricao_id) REFERENCES restricoes_alimentares(escola_id,id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'estoque_movimentos' AND BINARY CONSTRAINT_NAME=BINARY 'fk_em_escola_item');
SET @ddl = IF(@has_fk=0,'ALTER TABLE estoque_movimentos ADD CONSTRAINT fk_em_escola_item FOREIGN KEY (escola_id,item_id) REFERENCES estoque_itens(escola_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'notificacoes' AND BINARY CONSTRAINT_NAME=BINARY 'fk_notificacoes_escola_usuario');
SET @ddl = IF(@has_fk=0,'ALTER TABLE notificacoes ADD CONSTRAINT fk_notificacoes_escola_usuario FOREIGN KEY (escola_id,usuario_id) REFERENCES escola_usuarios(escola_id,usuario_id) ON DELETE CASCADE ON UPDATE RESTRICT','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;


-- Remove nome legado alternativo encontrado em bancos anteriores.
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE BINARY CONSTRAINT_SCHEMA=BINARY DATABASE() AND BINARY TABLE_NAME=BINARY 'academico_config_turmas' AND BINARY CONSTRAINT_NAME=BINARY 'fk_act_turma');
SET @ddl = IF(@has_fk>0,'ALTER TABLE academico_config_turmas DROP FOREIGN KEY fk_act_turma','SELECT 1');
PREPARE goschool_v5_stmt FROM @ddl;
EXECUTE goschool_v5_stmt;
DEALLOCATE PREPARE goschool_v5_stmt;

-- A relação aluno-escola de registros legados já é criada na v3.
-- As referências de autoria continuam ligadas à identidade global por compatibilidade
-- com trilhas históricas; os serviços validam o vínculo escolar do autor na escrita.
