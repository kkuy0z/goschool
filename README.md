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

Quatro workers processam a Outbox, as importações do cardápio, os eventos de chamada e as importações de estoque e desperdício. Consulte [services/README.md](services/README.md) e [docs/arquitetura-microsservicos.md](docs/arquitetura-microsservicos.md) para detalhes de rotas, serviços e implantação.

## Requisitos para executar em outro computador

- Node.js 22 ou superior (inclui npm).
- Acesso à internet.
- Uma instância MySQL acessível pela rede (por exemplo, Railway).
- Uma instância RabbitMQ acessível pela rede (por exemplo, CloudAMQP).
- Credenciais OAuth do Google para testar o login institucional.

**Não é necessário instalar Docker, MySQL ou RabbitMQ no computador de demonstração** quando o banco e a fila já estiverem hospedados. O computador precisa apenas do Node.js/npm e de um arquivo `.env` apontando para os serviços remotos.

## Configuração

1. Copie `.env.example` para `.env`.
2. Substitua todos os valores de exemplo pelas credenciais reais do MySQL hospedado, RabbitMQ hospedado, `JWT_SECRET`, Google OAuth e chaves VAPID.
3. Não compartilhe nem envie o arquivo `.env` ao GitHub. Ele contém credenciais privadas.
4. Instale todos os workspaces na raiz:

```bash
npm ci
```

5. Prepare o banco aplicando o schema e as migrações correspondentes ao ambiente.
6. Inicie os dez serviços HTTP e os quatro workers:

```bash
npm run dev
```

O Gateway fica na porta 3000. Os serviços internos usam as portas 4001 a 4009. Todos devem compartilhar o mesmo segredo JWT e as configurações de MySQL/RabbitMQ. Para acessar a demonstração em outro computador, basta executar o mesmo procedimento nesse computador e usar o endereço de rede do computador que está hospedando o Gateway; os serviços remotos de banco e fila não precisam ser instalados novamente.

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

A especificação OpenAPI está em [docs/api/openapi.json](docs/api/openapi.json). As rotas protegidas validam a sessão no próprio serviço; a interface não substitui a autorização do backend. Segredos e credenciais devem permanecer em variáveis de ambiente e nunca ser versionados. As importações de planilhas usam SheetJS 0.20.3 da distribuição oficial; não substitua essa dependência pelo pacote npm público 0.18.5, que permanece vulnerável.

## Implantação

O Render ainda não está configurado para a nova topologia. Antes da implantação, consulte [services/README.md](services/README.md) e configure os dez serviços HTTP e os quatro Background Workers, mantendo o Gateway como única entrada pública.
