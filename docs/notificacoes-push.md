# Notificações do GoSchool — requisitos v2.4

Este módulo segue os requisitos RF16, RF17, RF25, RF27 e RF28, além da RN004 e RNF21.

- **Alertas alimentares (RF16):** quando o aluno consulta o cardápio e uma refeição é incompatível com uma restrição cadastrada, o sistema grava o alerta na central interna. O envio push é complementar e depende da autorização do dispositivo.
- **Risco de recuperação (RF25/RN004):** após um lançamento acadêmico, o backend compara a nota com a média mínima definida pela administração em Configurações > Acadêmico e verifica frequência inferior a 75%. O professor não escolhe esse limite no lançamento. O alerta fica no painel do próprio aluno e é encerrado quando os indicadores deixam de apontar risco.
- **Avisos docentes (RF27/RF28):** o professor publica um aviso para uma turma vinculada ou para um aluno de suas turmas. Cada aluno recebe seu próprio registro, com docente, disciplina, data e situação de leitura.
- **Privacidade:** o aluno consulta apenas os próprios avisos e alertas. A confirmação de leitura é validada pelo backend usando a sessão autenticada.
- **Entrega confiável (RF17/RNF21):** o registro interno e o evento de envio são gravados na mesma transação MySQL por meio da Outbox. O publicador encaminha eventos persistentes ao RabbitMQ; o consumidor processa o push após a confirmação da publicação. A central interna continua disponível mesmo quando o navegador não permite push.

O backend envia avisos pelo Web Push quando registra:
- alerta alimentar relacionado a uma refeição e às restrições do aluno;
- aviso acadêmico publicado para um aluno;
- alerta acadêmico de risco de recuperação.

## 1. Banco de dados

Execute no banco MySQL usado pelo GoSchool, caso ainda não tenham sido aplicadas:

1. `database/mysql/migration-notificacoes.sql` — central interna de notificações.
2. `database/mysql/migration-academico-v24.sql` — tabelas de desempenho, avisos e notificações acadêmicas.
3. `database/mysql/migration-rabbitmq-outbox.sql` — fila de saída transacional exigida pelo RF17.
4. `database/mysql/migration-notificacoes-push.sql` — inscrições dos navegadores.

Se a migração acadêmica v2.4 já foi executada antes desta atualização, execute também `database/mysql/migration-academico-notificacoes-faltas.sql` para atualizar os tipos aceitos pela tabela acadêmica.

A tabela `notificacoes` armazena alertas alimentares; `academico_notificacoes` armazena alertas de recuperação, avisos docentes e registros de falta. A tabela de push guarda apenas as inscrições dos dispositivos.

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
- `RABBITMQ_URL`: URL de conexão do RabbitMQ. É necessária para publicar e consumir os eventos de notificação pela Outbox.

Mantenha essas variáveis somente no painel do Render. Não as coloque em arquivos versionados.

Confirme também que o comando de instalação do serviço instala as dependências de `services/auth-service/package.json`, incluindo `web-push` e `amqplib`. O processo do serviço inicia o publicador da Outbox e o consumidor da fila acadêmica.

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
