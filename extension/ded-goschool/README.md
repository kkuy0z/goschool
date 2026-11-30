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
