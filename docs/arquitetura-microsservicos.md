# Arquitetura GoSchool — migração gradual

## Estado atual

O repositório possui onze processos de backend/worker: `gateway`, `auth-service`, `notifications-service`, `users-service`, `reservations-service`, `settings-service`, `meals-service`, `academic-service`, `operations-service`, `privacy-service` e `events-service`. O domínio de notificações foi extraído para processo independente, com validação própria de sessão e CSRF, acesso ao MySQL e envio Web Push. O `users-service` já assumiu cadastro institucional, usuários e turmas. O `reservations-service` assumiu consulta, criação e cancelamento de reservas. O `settings-service` assumiu preferências e alergias do usuário. `meals-service` assumiu cardápio e restrições alimentares; `academic-service` assumiu DED, notas, frequência, avisos e chamadas; `operations-service` assumiu estoque e desperdício; `privacy-service` assumiu solicitações LGPD; `events-service` publica a Outbox no RabbitMQ. O `auth-service` ainda concentra cardápio, reservas, acadêmico/DED, configurações, desperdício e estoque, além de identidade e sessão. A arquitetura segue em migração: apenas os domínios explicitamente extraídos e roteados pelo Gateway são microsserviços ativos. A interface PWA permanece em `public/`.

A migração deve ocorrer por etapas, preservando os caminhos HTTP existentes até que cada domínio esteja migrado e validado.

## Estrutura-alvo

```text
public/                         # PWA: páginas, estilos, scripts e assets
  manifest.json
  sw.js
  pwa-register.js
services/
  gateway/                      # entrada HTTP, roteamento e arquivos da PWA
  auth-service/                 # identidade, sessão e rotas ainda não extraídas
  notifications-service/        # central de notificações e Web Push
  users-service/                # cadastro institucional, usuários e turmas
  reservations-service/          # reservas de espaços e recursos
  settings-service/              # preferências e alergias do usuário
  meals-service/                 # cardápio e importação
  academic-service/              # DED e módulos acadêmicos
  operations-service/            # estoque e desperdício
  privacy-service/               # LGPD e privacidade
  events-service/                # publicação de eventos Outbox
  users-service/                # usuários, perfis e turmas
  academic-service/             # dados acadêmicos e importação DED
  meals-service/                # cardápio e worker
  reservations-service/         # reservas
  notifications-service/        # notificações
  settings-service/             # preferências do usuário
  waste-service/                # desperdício e estoque
database/
  mysql/                        # schema e migrações versionadas
docs/
  architecture/                 # decisões e diagramas
tests/                          # testes unitários e integração
```

## Regras de extração

1. Cada serviço deve ter seu próprio `package.json`, configuração, testes e responsabilidade de domínio.
2. O gateway encaminha rotas por serviço; não contém regras de negócio nem acesso direto ao banco.
3. O serviço de autenticação é a autoridade de identidade. Serviços validam tokens e autorização; não confiam em cabeçalhos de usuário enviados pelo cliente.
4. A extração de um domínio inclui rotas, validação, consultas e migrações necessárias. Não duplicar tabelas ou lógica em dois serviços.
5. Manter contratos HTTP atuais durante a migração. Alterações incompatíveis exigem versão de API.
6. Segredos ficam em variáveis de ambiente; nunca versionar `.env` ou credenciais.
7. A PWA não armazena respostas de API, sessão, dados de alunos ou outros dados pessoais no cache offline.

## Etapas

- [x] Criar manifesto, ícone e service worker inicial para o shell público.
- [ ] Registrar o service worker em todas as páginas HTML servidas.
- [x] Organizar workers, infraestrutura de mensageria e notificações em módulos internos do auth-service.
- [x] Extrair central de notificações e Web Push para processo independente.
- [x] Configurar roteamento do Gateway para notifications-service.
- [x] Extrair usuários/turmas para users-service e remover suas rotas do auth-service.
- [x] Configurar roteamento do Gateway para users-service.
- [x] Extrair reservas para reservations-service e remover suas rotas do auth-service.
- [x] Configurar roteamento do Gateway para reservations-service.
- [x] Extrair configurações para settings-service e remover suas rotas do auth-service.
- [x] Configurar roteamento do Gateway para settings-service.
- [x] Extrair acadêmico/DED, cardápio, desperdício e estoque.
- [x] Extrair privacidade/LGPD.
- [x] Separar publisher Outbox e consumidores por domínio.
- [ ] Executar testes integrados com MySQL e RabbitMQ.
- [ ] Adicionar testes de contrato, saúde e integração.
- [ ] Validar instalação, atualização e funcionamento offline em Edge e Firefox.

## Segurança offline

O service worker mantém apenas recursos estáticos públicos. Requisições `/api/` e `/auth/` não são armazenadas. O fallback offline é a página inicial pública; autenticação e dados escolares continuam exigindo conexão.
