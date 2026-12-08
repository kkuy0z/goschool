# Extensão GoSchool — Captura DED e DED+

Compatível com o DED+ da SEE-MG (`https://dedmais.educacao.mg.gov.br`) e com o endereço legado do Diário Escolar Digital.

## Instalação local
1. Extraia/abra a pasta `extension/ded-goschool`.
2. No Chrome/Edge, abra a página de extensões e habilite o modo de desenvolvedor.
3. Escolha **Carregar sem compactação** e selecione esta pasta.
4. Entre normalmente no DED ou DED+ e abra a tela/relatório que deseja consultar.

## Uso
Clique em **Exportar tabela para GoSchool**. A extensão captura somente os dados apresentados na página atual, após ação explícita do professor, e gera um JSON para conferência e importação na página **Importar do DED** do GoSchool.

A captura procura tabelas HTML e tabelas acessíveis com `role="table"` ou `role="grid"`. Se o DED+ não apresentar os dados em uma dessas estruturas, a extensão informará que não encontrou uma tabela; nesse caso será necessário ajustar o seletor com base no HTML real da tela autorizada.

## Privacidade e limites
A extensão não lê senha, cookies, tokens, não automatiza autenticação e não tenta acessar telas ou dados fora das permissões do professor. Ela não envia dados automaticamente: o arquivo fica no dispositivo até que o professor o selecione manualmente no GoSchool.

A captura não faz interpretação semântica das colunas. Confira a prévia, turma, disciplina e período antes de confirmar a importação. Use somente com autorização da escola e de acordo com as permissões institucionais.
