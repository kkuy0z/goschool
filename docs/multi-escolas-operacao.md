# Operação multi-escolas — GoSchool

## Estado desta etapa

A branch `feat/multi-school-foundation` contém a fundação institucional inicial:

- Migração `migration-multi-escolas-v1.sql`.
- Cadastro da Escola Estadual Newton Amaral como instituição legada.
- Formulário público `/solicitar-escola.html`, com proteção CSRF e limite de cinco solicitações por hora por origem.
- Vínculo dos usuários existentes à escola, preservando `usuarios.id` e os dados atuais.
- Estrutura de solicitações, aprovação da plataforma, vínculos, convites de uso único, configurações por módulo, turnos, espaços, grade e licenças.
- Coluna `escola_id` com FK nas tabelas institucionais inventariadas.
- Rotas iniciais de solicitação, seleção de escola, convites, turnos, espaços, grade e aprovação da plataforma.
- Painel da administração geral para analisar solicitações, solicitar correções, aprovar/rejeitar e consultar histórico (migração v6).
- Gateway encaminhando as rotas institucionais ao serviço de usuários.

**Importante:** esta é a fundação e o primeiro conjunto de APIs. A migração de dados, por si só, não torna os módulos legados multi-tenant. As consultas de acadêmico, cardápio, reservas, estoque, desperdício, notificações e privacidade ainda precisam ser atualizadas para filtrar pelo contexto institucional. O código bloqueia a seleção operacional de qualquer escola diferente da Newton Amaral enquanto `GOSCHOOL_MULTI_TENANT_MODULES_READY` não estiver definido como `true`. Não habilite essa variável até concluir a integração dos módulos e os testes de isolamento. Não fazer deploy em produção nesta etapa.

## Banco de dados

O arquivo de migração deve ser aplicado primeiro em um banco local de testes, com backup/snapshot disponível. O bootstrap foi restringido para aceitar apenas bancos cujo nome termine em `_test` e hosts locais (`127.0.0.1`, `localhost` ou `::1`).

O arquivo `.env` do projeto pode apontar para Railway/produção. Não altere essa configuração para executar o bootstrap. Use variáveis de ambiente temporárias apontando para um MySQL local e banco como `goschool_test`.

Comandos de verificação após o bootstrap:

```sql
USE goschool_test;

SELECT id, nome, slug, status
FROM escolas;

SELECT e.nome AS escola, eu.papel, eu.status, COUNT(*) AS usuarios
FROM escola_usuarios eu
JOIN escolas e ON e.id = eu.escola_id
GROUP BY e.id, e.nome, eu.papel, eu.status
ORDER BY eu.papel;

SELECT TABLE_NAME, COUNT(*) AS possui_escola_id
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND COLUMN_NAME = 'escola_id'
GROUP BY TABLE_NAME
ORDER BY TABLE_NAME;
```

## Rotas iniciais

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/api/escolas/csrf` | Emitir cookie CSRF para o formulário público |
| GET | `/solicitar-escola.html` | Formulário público de solicitação de cadastro |
| POST | `/api/escolas/solicitacoes` | Solicitar cadastro de uma escola |
| GET | `/api/escolas/minhas` | Listar escolas vinculadas ao usuário |
| POST | `/api/escolas/ativa` | Selecionar escola, após validar vínculo e licença |
| GET | `/api/escolas/ativa` | Consultar contexto ativo |
| POST | `/api/escolas/convites/aceitar` | Aceitar convite autenticado, de uso único |
| POST | `/api/admin/escolas/convites` | Criar convite na escola ativa |
| GET/PUT | `/api/admin/escolas/turnos` | Consultar e ajustar turnos |
| GET/POST | `/api/admin/escolas/espacos` | Consultar e cadastrar espaços |
| GET | `/api/escolas/grade` | Consultar grade conforme vínculo |
| POST | `/api/admin/escolas/grade` | Criar aula e validar conflitos |
| GET | `/api/admin/plataforma/escolas/solicitacoes` | Listar solicitações (admin geral) |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/aprovar` | Aprovar e criar instituição/licença |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/rejeitar` | Rejeitar solicitação |
| GET | `/api/escolas/catalogo?q=...` | Buscar escolas em MG na base auxiliar INEP |
| GET | `/api/admin/plataforma/escolas/dashboard` | Indicadores da administração geral |
| GET | `/api/admin/plataforma/escolas/solicitacoes/:id/historico` | Histórico de auditoria |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/analisar` | Iniciar análise |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/solicitar-correcao` | Registrar pedido de correção |

O cookie `goschool_active_school` é assinado pelo servidor e não é aceito como prova isolada: a API revalida o vínculo, o status da escola e a licença no banco. A variável `GOSCHOOL_MULTI_TENANT_MODULES_READY=true` é uma chave de liberação operacional e deve permanecer desativada até que todos os serviços estejam escopados.

## Primeiro administrador geral da plataforma

A migração **não** transforma automaticamente qualquer administrador escolar em administrador geral. Depois de confirmar a conta institucional autorizada que deverá administrar a plataforma, execute no banco de testes:

```sql
INSERT INTO administradores_plataforma (usuario_id, ativo)
SELECT id, 1
FROM usuarios
WHERE LOWER(email) = LOWER('EMAIL_INSTITUCIONAL_AUTORIZADO')
LIMIT 1
ON DUPLICATE KEY UPDATE ativo = 1;
```

Substitua o texto pelo e-mail autorizado. Não use uma conta de estudante. Faça o mesmo em produção somente após aprovação formal, backup e revisão de acesso.

## Critérios para liberar a segunda escola

1. Todas as rotas de cada serviço validam a escola ativa e o papel institucional no backend.
2. Todas as consultas SQL de leitura, escrita, atualização e exclusão filtram por `escola_id`.
3. Relações entre turma, aluno, professor, reserva, espaço, refeição e estoque validam que os dois lados pertencem à mesma escola.
4. Workers e eventos Outbox carregam e validam `escola_id`.
5. Testes automatizados criam duas escolas e tentam acesso cruzado por ID, URL, payload e evento.
6. A suíte existente continua passando e os testes de isolamento passam.
7. Somente então o seletor de escola deve ser habilitado em todas as telas e a segunda escola poderá operar.

## Observação sobre DED+

A importação existente permanece. A sincronização de escrita para o DED+ não deve ser habilitada sem documentação e autorização oficial do mecanismo de integração.


A gestão da fila e os limites da consulta ao catálogo estão descritos em `docs/gestao-solicitacoes-escolas.md`. A v6 é necessária para o fluxo de análise e histórico. O espelho comunitário INEP é auxiliar e não substitui a conferência no Catálogo oficial; pedidos de correção ainda exigem contato manual com o solicitante.
