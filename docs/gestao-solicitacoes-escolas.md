# Gestão e análise de solicitações de escolas

## Painel da administração da plataforma

- Acesso: `/admin/plataforma/escolas` ou `/plataforma.html`.
- Autorização: sessão válida e registro ativo em `administradores_plataforma`. Ser administrador de uma escola não concede acesso à administração geral.
- Indicadores: pendentes, em análise, correções solicitadas e total de escolas cadastradas.
- Filtros: pendente, em análise, correção solicitada, aprovada, rejeitada e todas.
- Ações: iniciar análise, solicitar correção, aprovar, rejeitar, consultar histórico e conferir código INEP.
- Cada transição é registrada em `solicitacoes_escolas_historico`.

## Catálogo de escolas

O formulário público e o painel usam `GET /api/escolas/catalogo?q=...`, servido pelo `users-service`. A busca é limitada ao estado MG, tem limite de requisições e cache em memória por 30 minutos.

O adaptador usa por padrão um espelho comunitário de dados abertos do INEP (`https://api.dadosabertosinep.org/v1/ideb/escolas.json?uf=MG`). Ele não é uma API oficial do INEP e pode não conter todas as escolas nem refletir a atualização mais recente. O endereço pode ser substituído por `INEP_SCHOOLS_API_URL` no ambiente do `users-service`.

O Catálogo de Escolas oficial do INEP é a referência para conferência humana:
https://www.gov.br/inep/pt-br/acesso-a-informacao/dados-abertos/inep-data/catalogo-de-escolas/

A busca é apenas uma ferramenta de apoio. Encontrar uma escola não comprova que o solicitante trabalha nela ou tem autorização para representá-la. A decisão continua manual e restrita à administração geral. Se o espelho estiver indisponível, o formulário permite preenchimento manual; o painel deve conferir o código e os dados diretamente na fonte oficial antes de aprovar.

## Fluxo de decisão

1. O solicitante informa uma escola de MG e e-mail institucional permitido.
2. A solicitação entra como `pendente`.
3. O administrador geral inicia a análise; o estado passa para `em_analise`.
4. Se faltar informação, o administrador registra `correcao_solicitada` e uma orientação no histórico. O contato com o responsável é manual nesta versão; não há envio automático de e-mail.
5. O administrador aprova ou rejeita, sempre registrando o responsável, a data e a justificativa.
6. A aprovação cria a escola, a licença inicial de avaliação, as configurações-base e um convite de uso único para o administrador escolar, quando necessário.

## Migração necessária

Aplicar `database/mysql/migration-multi-escolas-v6.sql` após v1-v5. A v6 amplia o ENUM de status e cria a trilha de auditoria. Não execute a migração em produção sem backup restaurável, teste em cópia e validação da janela de manutenção.

## Rotas

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/escolas/catalogo?q=...` | Público, com rate limit |
| GET | `/api/admin/plataforma/escolas/dashboard` | Administração geral |
| GET | `/api/admin/plataforma/escolas/solicitacoes?status=...` | Administração geral |
| GET | `/api/admin/plataforma/escolas/solicitacoes/:id/historico` | Administração geral |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/analisar` | Administração geral |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/solicitar-correcao` | Administração geral |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/aprovar` | Administração geral |
| POST | `/api/admin/plataforma/escolas/solicitacoes/:id/rejeitar` | Administração geral |

Todas as ações de escrita exigem sessão, autorização de administrador geral e validação CSRF. A aprovação e a rejeição são transacionais; o histórico é gravado junto com a alteração de estado.
