# Extensão GoSchool — Captura DED e DED+

Compatível com o DED+ da SEE-MG (`https://dedmais.educacao.mg.gov.br`) e com o endereço legado do Diário Escolar Digital.

## Instalação no Chrome ou Edge
1. Extraia o arquivo ZIP.
2. Abra `chrome://extensions` ou `edge://extensions`.
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação**.
5. Selecione a pasta extraída que contém o `manifest.json`.

## Uso
Entre normalmente no DED ou DED+, abra a tela/relatório desejado e clique em **Exportar tabela para GoSchool**. A extensão captura tabelas HTML e tabelas acessíveis (`role="table"` ou `role="grid"`) que estejam visíveis na tela e gera um JSON para a página **Importar do DED** do GoSchool.

Se a tela não apresentar os dados em uma dessas estruturas, a extensão informará que não encontrou uma tabela. Nesse caso, o seletor precisará ser ajustado com base no HTML real da tela autorizada.

## Privacidade e limites
A extensão não lê senha, cookies ou tokens, não automatiza autenticação e não acessa telas ou dados fora das permissões do professor. Ela não envia dados automaticamente: o arquivo fica no dispositivo até que o professor o selecione manualmente no GoSchool.

A captura não interpreta semanticamente as colunas. Confira a prévia, turma, disciplina e período antes de confirmar a importação. Use somente com autorização da escola e de acordo com as permissões institucionais.
