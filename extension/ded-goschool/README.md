# Extensão GoSchool — Captura DED

Protótipo inicial para Chrome/Edge. A extensão só captura a tabela visível quando o professor clica no botão. Não lê senha, cookies, nem tenta acessar telas/permissões que o usuário não possui.

## Instalação local
1. Extraia/abra a pasta `extension/ded-goschool`.
2. No Chrome/Edge, abra a página de extensões e habilite o modo de desenvolvedor.
3. Escolha **Carregar sem compactação** e selecione esta pasta.
4. Entre no DED normalmente e abra a tela do relatório desejado.
5. Clique em **Exportar tabela para GoSchool**. O arquivo JSON contém os cabeçalhos e valores da tabela selecionada (atualmente, a primeira tabela de dados encontrada).

## Importação no GoSchool
Na página **Importar do DED**, selecione o JSON exportado. O GoSchool guarda a importação e permite baixar um Excel (.xlsx) com uma aba de dados e outra de metadados.

A captura não mapeia semanticamente colunas nem verifica se a frequência detalhada está disponível. Confira a prévia e os dados antes de importar. Use somente com autorização da escola e de acordo com as permissões do professor.


## Testar sem conta no DED (ambiente simulado)
1. Carregue a extensão normalmente em `chrome://extensions` ou `edge://extensions` usando a pasta `extension/ded-goschool`.
2. Abra o ambiente de demonstração: https://goschool-7jgf.onrender.com/ded-simulador.html
3. A página contém uma tabela de notas com estudantes e matrículas inteiramente fictícios.
4. Clique em **Exportar tabela para GoSchool** (botão flutuante da extensão) e baixe o JSON.
5. No GoSchool, entre como professor, abra **Importar do DED**, selecione a turma de teste, disciplina, ano e período, carregue o JSON e confira a prévia.

O simulador não autentica no DED, não imita telas de login, não acessa dados reais e não grava notas automaticamente. Faça o teste de importação somente em uma turma/ambiente de homologação; não confirme a importação de registros fictícios em uma turma real.
