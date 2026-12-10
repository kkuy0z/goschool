# Fundação multi-escolas do GoSchool

## Ordem das migrações

Execute as migrações manualmente, nesta ordem, em um banco de testes isolado:

1. `database/mysql/migration-multi-escolas-v1.sql`
2. `database/mysql/migration-multi-escolas-v2.sql`
3. `database/mysql/migration-multi-escolas-v3.sql`
4. `database/mysql/migration-multi-escolas-v4.sql`
5. `database/mysql/migration-multi-escolas-v5.sql`
6. `database/mysql/migration-multi-escolas-v6.sql`

A v1 cria o escopo institucional e as chaves compostas iniciais. A v2 garante a associação escola/usuário/turma em instalações nas quais a coluna legada `usuarios.turma_id` já foi removida. A v3 adiciona `academico_registros.aluno_id`, faz backfill somente quando o nome identifica um único aluno na escola e cria a FK composta para o vínculo escolar. A v4 substitui as FKs globais da grade horária por FKs compostas que impedem associar turma, professor, espaço ou criador de outra escola. A v5 fecha as relações entre escola, alunos/professores, turmas, reservas, recursos, refeições, ingredientes, restrições, estoque e notificações usando chaves estrangeiras compostas.

A v5 mantém as regras de exclusão restritiva para referências compostas. Isso evita que uma exclusão defina `escola_id` como NULL e preserve registros órfãos. A v6 adiciona os estados `em_analise` e `correcao_solicitada` ao fluxo de solicitações e cria a trilha de auditoria, preservando o estado atual dos pedidos existentes. Constraints incompatíveis ou dados legados inconsistentes interrompem a migração; não remova linhas para forçar a aplicação.

As migrações alteram estruturas e dados e não devem ser executadas diretamente em produção sem backup, validação do estado atual e janela de manutenção. Não presuma que a configuração local do aplicativo aponta para o banco de testes.

## Validação antes da liberação

Na raiz do projeto, execute:

```bash
npm run check:syntax
npm run check:pwa
npm run test:db:bootstrap
npm run check:multi-school:preflight
npm run test:authorization
npm run test:e2e
npm run check:multi-school
```

O bootstrap de testes exige um banco de teste cujo nome termine em `_test` e conexão local. Os testes E2E criam duas escolas e verificam o isolamento de turmas, cardápio, recursos de reserva e estoque, além de rejeitar referências entre escolas no banco.

## Auditoria somente leitura do banco

Antes de planejar a janela de migração, configure as variáveis `MYSQL_*` para o banco que será auditado e execute:

```bash
npm run check:multi-school:preflight
```

O comando abre uma transação explicitamente somente leitura e identifica três situações:

- **Esquema legado:** verifica a presença das tabelas e dos índices antigos que a v1 substitui.
- **Migração completa:** verifica colunas `escola_id`, FKs para `escolas`, vínculos de usuário/turma, constraints compostas da v4 e v5, registros órfãos e ambiguidades no vínculo acadêmico por nome.
- **Migração parcial:** interrompe a validação e lista bloqueios; não tenta completar nem corrigir automaticamente o banco.

O verificador não executa DDL, INSERT, UPDATE ou DELETE. Ele não substitui backup restaurável nem teste de migração em uma cópia do banco.

**Atenção:** a v1 contém operações `ALTER TABLE` que não são idempotentes. Se uma execução anterior falhou depois de aplicar parte do DDL, não execute a v1 novamente às cegas. Faça primeiro a auditoria somente leitura e reconcilie o estado de cada coluna, índice e constraint com os arquivos de migração.

## Liberação operacional

Mantenha `GOSCHOOL_MULTI_TENANT_MODULES_READY` diferente de `true` até que:

- todas as migrações tenham sido aplicadas e verificadas;
- os testes de banco, autorização e E2E estejam aprovados;
- os serviços HTTP e workers estejam usando o contexto da escola ativa;
- a revisão das consultas e dos eventos assíncronos esteja concluída.

A variável de liberação não substitui as verificações de autorização e isolamento implementadas nos serviços. Ela é uma trava adicional de rollout.


## Identidade global e consentimento do responsável

`usuarios` continua sendo a identidade global da pessoa. Nome, e-mail e os dados/registro de consentimento do responsável ainda não possuem escopo por escola no esquema atual. Por isso, uma administração escolar não pode substituir o consentimento de uma conta que já tenha vínculo ativo ou suspenso em outra escola: a API retorna HTTP 409 (`CONSENTIMENTO_GLOBAL_PROTEGIDO`). Para adicionar uma identidade já compartilhada, use o fluxo de convite; alterações de consentimento global exigem revisão pela administração da plataforma. O teste E2E verifica que a tentativa é bloqueada e que hash e dados do responsável permanecem inalterados.

Essa proteção é uma contenção segura para o modelo atual, não uma declaração de que o consentimento global atende a todos os cenários jurídicos ou operacionais. Uma evolução futura pode introduzir consentimento por escola com histórico e política de retenção próprios.
