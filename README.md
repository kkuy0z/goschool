# GoSchool

Plataforma escolar com autenticação institucional, módulos acadêmicos e operacionais e interface PWA. O backend está organizado em microsserviços Node.js/Express, com MySQL como fonte de verdade e RabbitMQ para processamento assíncrono.

## Arquitetura

O Gateway é a única entrada HTTP pública. Os serviços são separados por domínio:

- Auth e sessão institucional
- Usuários e turmas
- Reservas
- Configurações e alergias
- Cardápio e restrições alimentares
- Acadêmico e DED
- Notificações
- Estoque e desperdício
- Privacidade/LGPD

Três workers processam a Outbox, as importações do cardápio e os eventos de chamada. Consulte [services/README.md](services/README.md) e [docs/arquitetura-microsservicos.md](docs/arquitetura-microsservicos.md) para detalhes de rotas, serviços e implantação.

## Requisitos locais

- Node.js 22 ou superior
- MySQL 8
- RabbitMQ 4
- Credenciais de OAuth do Google para testar o login institucional

## Configuração

1. Copie `.env.example` para `.env`.
2. Configure as credenciais MySQL, `JWT_SECRET`, `RABBITMQ_URL`, Google OAuth e as chaves VAPID para Web Push.
3. Instale os workspaces na raiz:

```bash
npm ci
```

4. Prepare o banco de desenvolvimento aplicando o schema e as migrações correspondentes ao ambiente.
5. Inicie os dez serviços HTTP e os três workers:

```bash
npm run dev
```

O Gateway fica na porta 3000. Os serviços internos usam as portas 4001 a 4009. Todos devem compartilhar o mesmo segredo JWT e as configurações de MySQL/RabbitMQ.

## Testes automatizados

O GitHub Actions executa os testes em MySQL 8.4 e RabbitMQ 4 descartáveis, usando o banco isolado `goschool_test`.

```bash
npm ci
npm run test:db:bootstrap
npm run test:infrastructure
npm run test:authorization
npm run test:e2e
```

- O bootstrap aplica o schema base e as migrações reais em banco de teste.
- Os testes de infraestrutura verificam conexão/transação MySQL e publicação/consumo RabbitMQ.
- Os testes de autorização verificam sessão e bloqueios por perfil tanto no acesso direto quanto pelo Gateway.
- Os testes E2E iniciam os serviços e workers e percorrem os principais fluxos dos módulos por API.

A suíte não executa login Google real nem automação visual do navegador. Os testes nunca devem apontar para o banco de produção.

## API e segurança

A especificação OpenAPI está em [docs/api/openapi.json](docs/api/openapi.json). As rotas protegidas validam a sessão no próprio serviço; a interface não substitui a autorização do backend. Segredos e credenciais devem permanecer em variáveis de ambiente e nunca ser versionados.

## Implantação

O Render ainda não está configurado para a nova topologia. Antes da implantação, consulte [services/README.md](services/README.md) e configure os dez serviços HTTP e os três Background Workers, mantendo o Gateway como única entrada pública.
