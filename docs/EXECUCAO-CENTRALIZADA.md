# Execução centralizada do GoSchool

O GoSchool pode ser executado em um único computador servidor. Os demais computadores acessam a interface pelo navegador, sem instalar Node.js ou dependências.

## Requisitos do computador servidor

- Windows 10/11, Linux ou macOS compatível com Docker.
- Docker Desktop (Windows/macOS) ou Docker Engine + Docker Compose Plugin (Linux).
- Conexão de rede para acessar o MySQL Railway e o RabbitMQ CloudAMQP.
- Porta TCP 3000 liberada na rede local (ou a porta definida em GOSCHOOL_PORT).

## Preparação

1. Clone o repositório no computador servidor.
2. Na pasta raiz, execute `Copy-Item .env.docker.example .env` no PowerShell para criar o arquivo de configuração.
3. Preencha o arquivo `.env` com as credenciais do MySQL Railway, URL AMQPS do CloudAMQP, Google Client ID, JWT_SECRET e chaves VAPID quando aplicáveis.
4. Não compartilhe nem versione o arquivo `.env`.
5. No Google Cloud Console, configure a origem JavaScript autorizada correspondente ao endereço usado pelos computadores clientes. Para autenticação e cookies Secure, publique por HTTPS com certificado válido.

## Iniciar

Na pasta raiz do projeto, no PowerShell:

```powershell
.\\goschool.ps1 start
```

Esse comando não exige Node.js instalado no computador servidor: utiliza apenas o Docker Desktop e o Docker Compose. Ele constrói a imagem e inicia Gateway, nove serviços HTTP e três workers em segundo plano. Os processos são reiniciados automaticamente pelo Docker quando encerram inesperadamente.

A interface ficará disponível em `http://IP-DO-SERVIDOR:3000` na rede local. Substitua o IP pelo endereço IPv4 do computador servidor.

## Operação

```powershell
.\\goschool.ps1 logs
.\\goschool.ps1 status
.\\goschool.ps1 stop
```

- `logs`: acompanha os logs dos serviços.
- `status`: mostra estado e healthchecks.
- `stop`: encerra e remove os containers sem apagar imagens ou dados do MySQL/RabbitMQ externos.

Também é possível usar diretamente `docker compose up --build -d`, `docker compose logs -f`, `docker compose ps` e `docker compose down`.

## Observações de segurança e operação

- O arquivo `.env` contém credenciais e deve permanecer apenas no servidor.
- Não exponha diretamente as portas dos microsserviços; somente o Gateway publica uma porta.
- Para uso fora da rede local, utilize domínio e HTTPS com proxy reverso/firewall adequadamente configurados. Não encaminhe a porta HTTP 3000 diretamente à internet.
- Este Compose utiliza MySQL Railway e RabbitMQ CloudAMQP externos. Ele não cria, migra, limpa ou altera o banco de produção.
- O computador servidor precisa permanecer ligado e conectado para que os demais computadores utilizem o sistema.
