# Ativação das notificações automáticas (Web Push)

O backend envia avisos pelo Web Push quando registra:
- alerta alimentar relacionado a uma refeição e às restrições do aluno;
- aviso acadêmico publicado para um aluno;
- alerta acadêmico de risco de recuperação.

## 1. Banco de dados

Execute uma vez, no banco MySQL usado pelo GoSchool:

`database/mysql/migration-notificacoes-push.sql`

A tabela `notificacoes` existente continua sendo usada para a central interna. A nova tabela guarda apenas as inscrições dos navegadores.

## 2. Chaves VAPID

Gere um par de chaves em uma máquina com Node.js:

```bash
npx web-push generate-vapid-keys
```

Guarde as duas chaves geradas. Não publique a chave privada no GitHub nem no frontend.

## 3. Variáveis no Render

No serviço Render que executa `services/auth-service`, adicione:

- `VAPID_PUBLIC_KEY`: chave pública gerada.
- `VAPID_PRIVATE_KEY`: chave privada gerada.
- `VAPID_SUBJECT`: endereço de contato no formato `mailto:seu-email-de-contato`.

Mantenha essas variáveis somente no painel do Render. Não as coloque em arquivos versionados.

Confirme também que o comando de instalação do serviço instala as dependências de `services/auth-service/package.json`, incluindo `web-push`.

## 4. Publicação e ativação

1. Publique a versão mais recente do GoSchool no Render.
2. Execute a migração SQL no mesmo banco utilizado pelo serviço.
3. Abra o GoSchool em HTTPS, entre em Configurações > Notificações e ative os avisos automáticos.
4. Repita a ativação em cada navegador/dispositivo que deverá receber avisos.
5. Use o botão de teste para confirmar o recebimento.

A inscrição é por navegador e por usuário. Se o usuário limpar os dados do navegador ou revogar a permissão, deverá ativar novamente.

## Observações

- O envio real depende das três variáveis VAPID e da migração SQL.
- O navegador precisa permitir notificações e oferecer suporte a Service Worker e Push API.
- O teste envia uma notificação ao usuário autenticado e inscrito.
- Erros 404/410 do provedor desativam automaticamente inscrições expiradas.
- O sistema não envia push retroativo para avisos criados antes da inscrição.
