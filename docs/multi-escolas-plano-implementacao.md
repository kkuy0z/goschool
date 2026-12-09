# GoSchool — plano técnico da evolução multi-escolas

## Objetivo

Evoluir a instalação atual do GoSchool para uma plataforma SaaS multi-institucional, inicialmente direcionada a escolas de Minas Gerais, preservando os módulos e contratos existentes sempre que possível.

## Decisões de produto

- Qualquer escola poderá solicitar cadastro; a ativação dependerá da aprovação do administrador geral da plataforma.
- Usuários poderão ser vinculados por importação institucional ou por convite, sempre com validação de identidade e aprovação quando necessária.
- A comercialização inicial será por licença individual de escola.
- A arquitetura deverá permitir futura contratação centralizada por rede ou órgão público.
- O repositório principal não será alterado diretamente: o trabalho será desenvolvido na branch `feat/multi-school-foundation`.
- A primeira instituição da migração será **Escola Estadual Newton Amaral**. Ela será cadastrada como escola inicial/legada, preservando os registros atuais; município, código INEP e demais dados cadastrais serão preenchidos somente após confirmação em fonte institucional.

## Diagnóstico inicial do repositório

- O backend já está dividido em domínios Node.js/Express: Auth, Notifications, Users, Reservations, Settings, Meals, Academic, Operations e Privacy.
- MySQL é a fonte de verdade; RabbitMQ é usado para processamento assíncrono; a PWA é servida pelo Gateway.
- A autenticação atual usa Google OAuth e cookie de sessão JWT `goschool_session`.
- O modelo atual é de escola única: `usuarios` possui um único `tipo` e uma única `turma_id`; `turmas` não possui identificador de escola; as principais tabelas acadêmicas e operacionais não carregam `escola_id`.
- O login atual limita os domínios Google a `aluno.mg.gov.br` e `educacao.mg.gov.br`. Essa regra precisará ser revista para permitir convites e contas autorizadas, sem abrir cadastro público irrestrito.
- O repositório já contém migrações SQL e testes de bootstrap/E2E. A evolução deverá estender esses mecanismos e preservar os dados existentes.

## Modelo institucional proposto

### Entidades centrais

1. `escolas`: instituição, código INEP quando disponível, nome, município/UF, status de aprovação e dados de contato institucional.
2. `solicitacoes_escolas`: pedidos de cadastro aguardando análise, com histórico de aprovação/rejeição.
3. `escola_usuarios`: vínculo entre usuário global e escola, com papel institucional, status, origem da validação, datas e responsável pela aprovação.
4. `escola_convites`: convites de uso único, token armazenado como hash, validade, destinatário, escola, papel pretendido e estado.
5. `escola_configuracoes`: parâmetros e preferências que não devem ser compartilhados entre instituições.
6. `escola_turnos` e `escola_horarios`: turnos, duração de aula e intervalos configuráveis por escola.
7. `grade_horarios`: associação entre turma, professor, disciplina, espaço, dia da semana e intervalo de tempo.

### Identidade e autorização

- A conta Google identifica a pessoa; não prova, sozinha, vínculo com uma escola.
- Matrícula ou identificador funcional deve ser conferido contra uma fonte institucional autorizada ou uma lista importada por responsável autorizado.
- Matrícula nunca será usada como senha nem como único fator de autenticação.
- Convites terão token aleatório de uso único, armazenado apenas como hash, prazo de validade e vínculo à escola.
- Um usuário poderá pertencer a mais de uma escola; a escola ativa será selecionada após autenticação.
- A sessão deverá carregar o contexto da escola ativa, mas cada serviço deverá revalidar a associação ativa e o papel no backend. Não confiar em `escola_id` enviado livremente pelo frontend.
- Administrador geral da plataforma será uma permissão global separada do administrador escolar. Administrador escolar só administra a própria instituição.
- O backend deverá negar por padrão qualquer consulta ou alteração sem contexto institucional válido.

## Estratégia de migração sem perda de dados

A mudança seguirá o padrão expandir → preencher → restringir:

1. Criar as tabelas institucionais e de associação sem remover colunas atuais.
2. Criar a instituição inicial **Escola Estadual Newton Amaral** para representar a escola única atualmente utilizada.
3. Vincular usuários existentes à instituição de transição e atribuir o vínculo administrativo correspondente.
4. Adicionar `escola_id` às entidades pertencentes a uma escola, preencher os registros antigos com a instituição de transição e criar índices/foreign keys.
5. Validar contagens, chaves estrangeiras e ausência de registros sem escola.
6. Somente depois dos testes, tornar obrigatórias as colunas institucionais e alterar as consultas para exigir escopo.
7. Manter uma estratégia de rollback e backup antes de qualquer migração aplicada à produção.

A lista final de tabelas que receberão `escola_id` deverá ser confirmada após inventário completo das migrações e consultas de todos os serviços. Não executar uma migração ampla baseada apenas no inventário parcial.

## Ordem de implementação

### Fase 0 — auditoria e testes de referência
- Inventariar tabelas, rotas, consultas e jobs que leem ou gravam dados institucionais.
- Executar e registrar a suíte atual de sintaxe, bootstrap MySQL, autorização, infraestrutura e E2E.
- Identificar consultas sem filtro de usuário/turma e dependências de unicidade global.

### Fase 1 — fundação multi-escolas
- Migrações institucionais e backfill da escola legada.
- Solicitação/aprovação de escolas.
- Vínculos de usuários por escola e seleção de escola ativa.
- Papéis de administrador geral e administrador escolar.
- Middleware compartilhado para contexto e autorização institucional.
- Testes negativos de isolamento entre duas escolas.

### Fase 2 — integração dos módulos existentes
- Escopar usuários, turmas, acadêmico, avisos, reservas, cardápio, estoque, desperdício, privacidade e configurações.
- Ajustar índices únicos para incluir `escola_id` quando a unicidade for institucional.
- Garantir que jobs RabbitMQ e eventos Outbox carreguem o contexto institucional.

### Fase 3 — convites e e-mail
- Convites de usuários durante a importação do DED.
- Notificações de notas, recuperação e avisos para turma ou estudante.
- Fila, idempotência, tentativas, logs e preferências de comunicação.

### Fase 4 — turnos, grade e espaços
- Painel administrativo de turnos e intervalos.
- Grade semanal administrada exclusivamente pelo administrador escolar.
- Visualização da agenda individual do professor.
- Detecção transacional de conflitos de professor, turma e espaço.
- Cadastro de espaços integrado ao módulo de reservas.

### Fase 5 — integração DED+
- Levantar e validar os mecanismos oficialmente autorizados pela SEE-MG.
- Manter importação existente.
- Implementar sincronização de saída apenas quando houver mecanismo autorizado e estável.
- Registrar estado, usuário responsável, payload mínimo, tentativas e resposta, com prevenção de duplicidade.

### Fase 6 — licenciamento e operação comercial
- Planos/licenças por escola, status e vigência.
- Limites e recursos por plano somente após definição comercial.
- Auditoria, LGPD, backups, monitoramento, disponibilidade e documentação para contratação institucional.

## Critérios de aceite obrigatórios

- Duas escolas de teste podem ter usuários, turmas, notas, reservas e espaços com identificadores equivalentes sem compartilhar dados.
- Usuário sem vínculo ativo não acessa dados da escola.
- Administrador escolar não consegue administrar outra escola alterando parâmetros HTTP.
- Administrador geral pode aprovar escolas, sem receber automaticamente acesso irrestrito aos dados acadêmicos dos estudantes.
- Usuário com dois vínculos pode alternar escola ativa e recebe apenas dados do contexto selecionado.
- Importações e workers mantêm o contexto da escola e não cruzam registros.
- Migração da escola legada preserva contagens e relações existentes.
- Os testes atuais continuam passando, acrescidos de testes de isolamento multi-tenant.

## Riscos e decisões pendentes de validação

- Confirmar o inventário completo de tabelas e consultas antes de definir a migração final.
- Confirmar como obter e validar matrícula e identificador funcional com fontes autorizadas.
- Confirmar os requisitos institucionais e de contratação aplicáveis à SEE-MG.
- Confirmar os mecanismos de integração DED+ permitidos para gravação de notas; não presumir que a extensão atual autoriza escrita.
- Definir retenção, consentimento e comunicação por e-mail considerando estudantes menores de idade e LGPD.


## Evidências adicionais da auditoria de serviços

- `users-service`: middleware administrativo consulta apenas `usuarios.tipo='adm'`; listagem e CRUD de turmas não recebem contexto institucional; consultas de usuários percorrem a tabela global.
- `reservations-service`: listagem de recursos e reservas não filtra por escola; o middleware autentica usuário, mas não resolve vínculo institucional.
- `meals-service`: refeições, restrições e alertas são consultados em escopo global; a autenticação verifica o perfil global do usuário.
- `operations-service`: estoque e desperdício são consultados por tabelas globais; rotas administrativas usam o papel global `adm`.
- `academic-service`: notas, frequência, avisos, importações DED e vínculo professor-turma dependem de `turma_id` e de relações globais; precisam receber escopo institucional explícito.
- `notifications-service`: a central atual é por usuário e Web Push; o envio de e-mail deverá aproveitar a Outbox/RabbitMQ sem misturar destinatários entre escolas.
- `scripts/test-db-bootstrap.js`: há uma lista explícita de migrações SQL executadas no CI. Toda migração nova deverá ser adicionada a essa lista para ser exercitada automaticamente.

Esses pontos confirmam que a mudança não pode ser resolvida apenas por novas tabelas ou por um seletor no frontend. O contexto institucional precisa ser propagado e validado em cada serviço, worker e consulta SQL. A primeira implementação funcional deve começar pelo middleware/contexto institucional e pelos cadastros de escola/vínculo, acompanhados de testes com duas escolas isoladas, antes de migrar os módulos restantes.


## Progresso de implementação na branch feat/multi-school-foundation

### Fundação inicial implementada
- Migração `database/mysql/migration-multi-escolas-v1.sql` cria o cadastro institucional, solicitações, vínculos, convites com hash SHA-256, administradores globais, configurações por módulo, turnos, espaços, grade, licenças e auditoria.
- A escola legada é `Escola Estadual Newton Amaral`; os usuários existentes recebem vínculo institucional preservando seus IDs.
- As tabelas institucionais inventariadas recebem `escola_id`, índices e chaves estrangeiras. As colunas têm valor padrão da instituição legada para manter compatibilidade temporária com os inserts antigos.
- O bootstrap de banco de testes foi protegido para aceitar somente bancos com sufixo `_test` em host local; a nova migração foi incluída na lista.
- O serviço de usuários recebeu APIs de solicitação/aprovação, seleção de escola, convites, turnos, espaços e grade horária.
- O Gateway encaminha as novas rotas.
- O login seleciona automaticamente a escola única legada e impede autenticação de contas sem vínculo em instituição liberada durante a fase de transição.
- O formulário público de solicitação está em `/solicitar-escola.html`.

### Bloqueio de segurança ativo
A variável `GOSCHOOL_MULTI_TENANT_MODULES_READY` deve permanecer ausente ou diferente de `true`. Enquanto os módulos existentes não filtrarem cada consulta por `escola_id`, o backend bloqueia a seleção operacional de escolas novas. A variável só poderá ser ativada depois dos testes negativos de isolamento em todos os serviços e workers.

### Próximos trabalhos obrigatórios
- Integrar `escola_id` e contexto autenticado a Users, Academic, Reservations, Meals, Operations, Settings, Notifications e Privacy.
- Migrar workers e eventos Outbox para validar e propagar o contexto institucional.
- Criar o seletor visual de escola após a integração dos serviços.
- Criar a interface de administração geral e a gestão de licenças.
- Criar testes de integração com duas escolas, incluindo tentativas de acesso cruzado.
- Validar a migração em MySQL local de testes antes de qualquer uso em produção.

