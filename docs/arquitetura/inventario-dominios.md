# Inventário atual de domínios GoSchool

Este documento descreve os serviços que existem atualmente no repositório. Os dez domínios HTTP estão implementados e são agrupados em cinco processos no Render.

| Domínio | Serviço / arquivo | Implantação |
| --- | --- | --- |
| Identidade e sessão | `auth-service` | Processo Auth |
| Usuários e turmas | `users-service` | Core |
| Notificações e Web Push | `notifications-service` | Core |
| Reservas | `reservations-service` | Core |
| Preferências e alergias | `settings-service` | Core |
| Privacidade e LGPD | `privacy-service` | Core |
| Cardápio e importação | `meals-service` | Operations |
| DED, notas, frequência, avisos e chamadas | `academic-service` | Academic |
| Estoque e desperdício | `operations-service` | Operations |

## Processos de produção

- Gateway: `services/gateway/src/server.js`.
- Auth: `services/auth-service/src/server.js`.
- Core: `services/users-service/src/start-production.js`, que inicia Notifications, Users, Reservations, Settings, Privacy e o publisher Outbox.
- Academic: `services/academic-service/src/start-production.js`, que inicia Academic e o consumidor de chamadas.
- Operations: `services/operations-service/src/start-production.js`, que inicia Meals, Operations e os workers de importação.

## Comunicação e segurança

O frontend deve acessar as APIs pelo Gateway. Cada domínio também valida a sessão e as permissões no backend; a ocultação de links na interface não substitui autorização de servidor.

**Pendência de rede:** no Render, os cinco processos ainda estão definidos como Web Services públicos. Para que o Gateway seja efetivamente o único ponto público, migrar os quatro serviços de backend para Private Services (`pserv`) em plano compatível, na mesma região, e configurar no Gateway os endereços internos obtidos pelo Render. Não declarar essa restrição concluída antes de validar a implantação e os health checks.

## Critérios de qualidade

- Cada domínio mantém validação de entrada, autenticação e autorização no servidor.
- O Gateway preserva os caminhos HTTP usados pela PWA.
- Testes cobrem sucesso, falha de dependência e autorização.
- Os scripts agrupados iniciam e encerram os processos filhos corretamente.
- A documentação de implantação deve refletir os arquivos e scripts efetivamente usados em produção.
