# GoSchool — Plano de execução da migração multiescolas

**Branch de preparação:** `chore/preparar-migracao-multiescolas`  
**Base:** `feat/multi-school-foundation`  
**Estado:** preparação versionada; nenhuma alteração foi aplicada à Railway ou ao banco de produção.

## Objetivo

Ativar o modelo multiescolas preservando a identidade global em `usuarios`, os vínculos em `escola_usuarios`, as turmas por escola e o histórico acadêmico/operacional da escola legada.

## Migrações existentes

Executar os scripts existentes, sem concatená-los nem alterar sua ordem:

1. `database/mysql/migration-multi-escolas-v1.sql`
2. `database/mysql/migration-multi-escolas-v2.sql`
3. `database/mysql/migration-multi-escolas-v3.sql`
4. `database/mysql/migration-multi-escolas-v4.sql`
5. `database/mysql/migration-multi-escolas-v5.sql`

Use o executor versionado `npm run migrate:multi-school -- --apply`. Ele mantém uma única conexão MySQL para preservar variáveis de sessão, executa v1–v5 em ordem e registra cada etapa em `goschool_schema_migrations`. Não execute em paralelo. Os scripts contêm DDL e operações que provocam commit implícito; portanto, não presumir que um `ROLLBACK` restaure o schema. Se uma versão ficar com status `executando`, interrompa e restaure o backup antes de qualquer nova tentativa.

## Sequência operacional

### 1. Preparar a janela

- Congelar alterações de schema e deploys durante a janela.
- Registrar o commit exato que será implantado.
- Gerar backup integral do banco Railway e confirmar que o backup pode ser restaurado em uma instância isolada.
- Exportar também uma cópia lógica das tabelas críticas: `usuarios`, `turmas`, `escola_usuarios`, `escola_usuario_turmas`, tabelas acadêmicas, reservas, estoque, cardápio, `operacoes_importacoes` e `privacidade_solicitacoes`.
- Não apagar nem renomear tabelas legadas nesta implantação.

### 2. Ensaiar em cópia limpa de produção

O executor só inicia sem histórico quando não encontra tabelas multiescolas preexistentes. Isso impede reaplicar v1 sobre um banco que já recebeu as migrações manualmente, mas não tem ledger. O banco `goschool_migration_test` atual já recebeu as migrações manualmente; não execute o runner nele. Use uma nova restauração isolada com outro nome permitido de homologação, ou faça o ensaio manual mantendo a sequência e registrando cada arquivo.

- Restaurar o backup em uma instância MySQL isolada.
- Instalar dependências (`npm ci`) e configurar a conexão MySQL no `.env` da raiz.
- Conferir o destino com `npm run migrate:multi-school -- --status`.
- Aplicar v1, v2, v3, v4 e v5, nesta ordem, com `npm run migrate:multi-school -- --apply`.
- Conferir que a escola legada foi associada aos registros existentes e que os vínculos de usuários/turmas continuam íntegros.
- Executar os testes automatizados e os testes de autorização/isolamento entre escolas.
- Interromper a implantação se qualquer migração falhar; corrigir o script e repetir o ensaio desde uma cópia limpa.

### 3. Aplicar no banco de produção

Somente após aprovação explícita da janela. Para bancos fora da lista de homologação, o executor também exige `--allow-production` e a variável `GOSCHOOL_MIGRATION_BACKUP_ID` com o identificador do backup restaurável:

- Colocar a aplicação em manutenção ou bloquear operações de escrita.
- Confirmar novamente o backup e o commit de destino.
- Executar `npm run migrate:multi-school -- --allow-production --apply` com `GOSCHOOL_MIGRATION_BACKUP_ID` definido no ambiente. O executor grava o backup ID no ledger.
- Se qualquer etapa falhar, parar imediatamente. Não avançar para o próximo script nem improvisar correções diretamente em produção.
- Liberar a aplicação somente após o schema e os dados estarem consistentes.

### 4. Publicar a aplicação

- Implantar os serviços da mesma revisão que implementa o escopo por escola.
- Manter o acesso a novas escolas bloqueado até a configuração de prontidão multitenant estar validada.
- Verificar autenticação, seleção da escola ativa, autorização por papel e isolamento em consultas de cada serviço.
- Monitorar erros, latência e logs após a liberação.

### 5. Critérios de conclusão

- Todos os cinco scripts concluídos.
- Nenhum registro legado perdido ou transferido para outra escola.
- Nenhuma referência cruzada entre escolas.
- Usuários globais continuam autenticando e cada acesso à escola depende de vínculo ativo.
- Rotas de aluno, professor e administrador escolar respeitam escola ativa e papel.
- Fluxos acadêmico, reservas, cardápio, estoque, desperdício e privacidade passam nos testes.
- Backup e procedimento de restauração permanecem disponíveis.

## Tratamento das tabelas legadas

- `desperdicio_importacoes`: manter os dois registros históricos. A implementação atual grava novas importações em `operacoes_importacoes`; não há migração automática desses registros antigos.
- `desperdicio_configuracoes` e `academico_config`: manter como origem histórica; as configurações por escola são copiadas para `escola_configuracoes`.
- `avisos_academicos` e `lgpd_solicitacoes`: manter até uma remoção planejada, depois de confirmar que não há consumidores externos.
- `academico_aviso_anexos`: o escopo é herdado pelo aviso pai; não adicionar `escola_id` sem necessidade funcional.
- `administradores_plataforma` e `configuracoes_usuario`: manter globais, conforme sua finalidade.

**Regra de segurança:** este documento não autoriza execução em produção. A migração da Railway exige backup verificado e autorização explícita do responsável.
