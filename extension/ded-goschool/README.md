# Extensão GoSchool — Captura DED e DED+

Compatível com o DED+ da SEE-MG (`https://dedmais.educacao.mg.gov.br`) e com o endereço legado do Diário Escolar Digital.

## Instalação

1. Baixe ou clone a pasta `extension/ded-goschool`.
2. No Chrome ou Edge, abra a página de extensões e habilite o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione diretamente a pasta `ded-goschool`.
4. Abra a página **Importar do DED** do GoSchool e entre com uma conta de professor.
5. Na seção **Extensão GoSchool para DED**, clique em **Gerar código de conexão**.
6. Abra o menu da extensão, informe `https://goschool-7jgf.onrender.com` e cole o código temporário. O código expira em cinco minutos e só pode ser usado uma vez.

## Uso

1. Entre normalmente no DED/DED+ e abra o relatório que está autorizado a consultar.
2. Clique em **Enviar tabela ao GoSchool** e confirme o envio.
3. Na página **Importar do DED**, atualize a lista de capturas e clique em **Revisar captura**.
4. Selecione turma, disciplina e período; confira a correspondência dos alunos e os valores.
5. Somente depois clique em **Confirmar e adicionar notas**.

As capturas ficam pendentes até a revisão. O recebimento da captura, por si só, não cria notas, frequência nem registros acadêmicos. A importação de uma captura pendente é vinculada ao professor e à escola do pareamento e só pode ser confirmada uma vez.

## Segurança e privacidade

- A extensão lê somente tabelas visíveis na página atual, após clique explícito do professor.
- Não lê senha, cookies ou tokens do DED e não automatiza login, navegação ou acesso a telas restritas.
- O token GoSchool é emitido por código de uso único, armazenado no armazenamento local da extensão e enviado apenas no cabeçalho `Authorization: Bearer`.
- O servidor armazena somente o hash do token. O professor pode revogar o acesso pela API autenticada do GoSchool.
- O destino de envio é limitado aos domínios oficiais configurados do GoSchool e localhost para desenvolvimento.
- Se o envio direto falhar, a extensão oferece exportação JSON como alternativa manual.
- Use somente dados que o professor esteja autorizado a consultar e importar. A prévia não interpreta automaticamente o significado de todas as colunas; confira os valores antes de confirmar.

## Banco de dados

Antes de ativar esta versão, aplique em ambiente de teste a migração aditiva `database/mysql/migration-ded-extension-pairing.sql`. Ela cria as tabelas de pareamento, tokens e capturas pendentes; não apaga nem modifica dados acadêmicos existentes.
