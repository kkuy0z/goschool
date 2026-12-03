# Arquitetura GoSchool — migração gradual

## Estado atual

O repositório possui dois serviços implantados: `gateway` e `auth-service`. O `auth-service` foi organizado internamente em `infrastructure/`, `notifications/` e `workers/`, mas ainda concentra as rotas HTTP de autenticação, usuários, cardápio, reservas, notificações, configurações, desperdício, estoque e importação DED em `src/server.js`. Portanto, a arquitetura está em uma etapa de transição: a separação de pastas e responsabilidades internas foi iniciada, mas os domínios ainda não são todos microsserviços independentes. A interface PWA permanece em `public/`.

A migração deve ocorrer por etapas, preservando os caminhos HTTP existentes até que cada domínio esteja migrado e validado.

## Estrutura-alvo

```text
public/                         # PWA: páginas, estilos, scripts e assets
  manifest.json
  sw.js
  pwa-register.js
services/
  gateway/                      # entrada HTTP, roteamento e arquivos da PWA
  auth-service/                 # identidade, sessão e autorização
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
- [ ] Extrair domínios do backend em processos independentes e mover dependências.
- [ ] Configurar roteamento do gateway para cada serviço.
- [ ] Adicionar testes de contrato, saúde e integração.
- [ ] Validar instalação, atualização e funcionamento offline em Edge e Firefox.

## Segurança offline

O service worker mantém apenas recursos estáticos públicos. Requisições `/api/` e `/auth/` não são armazenadas. O fallback offline é a página inicial pública; autenticação e dados escolares continuam exigindo conexão.
