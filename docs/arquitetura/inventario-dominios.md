# Inventário de domínios para extração

Este inventário foi levantado a partir das rotas atualmente registradas em `services/auth-service/src/server.js`. Ele serve como ordem de trabalho; não significa que os serviços abaixo já existam ou estejam ativos.

| Domínio | Rotas atuais | Serviço de destino |
| --- | --- | --- |
| Identidade e sessão | `/auth/google/callback`, `/api/auth/config`, `/api/me`, `/api/logout` | `auth-service` |
| Usuários e turmas | `/api/admin/usuarios`, `/api/admin/turmas` | `users-service` (extraído) |
| Cardápio e worker | `/api/cardapio/*` | `meals-service` |
| Reservas | `/api/reservas/*` | `reservations-service` (extraído) |
| Notificações | `/api/notificacoes/*` | `notifications-service` |
| Preferências | `/api/configuracoes/*` | `settings-service` (extraído) |
| Desperdício e estoque | `/api/desperdicio/*`, `/api/admin/estoque/*` | `operations-service` |
| Importação DED e exportação XLSX | `/api/ded/*` | `academic-service` |

## Ordem sugerida

1. Extrair cardápio, pois já possui worker dedicado.
2. Extrair reservas e notificações com seus contratos HTTP e testes.
3. Extrair configurações, desperdício e estoque.
4. Extrair importação DED (usuários/turmas já extraídos).
5. Manter autenticação no serviço de identidade; depois disso, remover do monólito apenas as rotas já migradas.
6. Só então remover dependências do serviço antigo e dividir as configurações de execução.

## Critério de conclusão por domínio

- Serviço independente com `package.json`, configuração e endpoint `/health`.
- Acesso ao banco e validação de entrada pertencem ao serviço responsável pelo domínio.
- O gateway encaminha o prefixo sem alterar o contrato HTTP existente.
- Testes cobrem sucesso, falha de dependência e autorização.
- Rotas antigas deixam de ser registradas no serviço original apenas após validação.
