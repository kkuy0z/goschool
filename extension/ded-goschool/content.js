(() => {
  if (window.__goschoolDedCaptureLoaded) return;
  window.__goschoolDedCaptureLoaded = true;

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Exportar tabela para GoSchool";
  button.setAttribute("aria-label", "Exportar tabela visível do DED para GoSchool");
  Object.assign(button.style, {
    position: "fixed", right: "18px", bottom: "18px", zIndex: "2147483647",
    padding: "12px 16px", border: "0", borderRadius: "10px",
    background: "#2563eb", color: "#fff", font: "600 14px system-ui",
    boxShadow: "0 4px 18px #0005", cursor: "pointer"
  });

  const isVisible = (element) => {
    if (!element || !element.isConnected) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" &&
      element.getClientRects().length > 0;
  };

  const readRows = (container) => {
    const rows = [...container.querySelectorAll('tr, [role="row"]')]
      .filter(isVisible)
      .map((row) => {
        const cells = [...row.querySelectorAll(
          ':scope > th, :scope > td, :scope > [role="columnheader"], :scope > [role="cell"], :scope > [role="gridcell"]'
        )];
        return cells.map((cell) => (cell.innerText || cell.textContent || "").replace(/\\s+/g, " ").trim());
      })
      .filter((row) => row.some(Boolean) && row.length > 0);

    return rows;
  };

  const findDataTables = () => {
    const candidates = [...document.querySelectorAll(
      "table, [role=table], [role=grid], mat-table, .mat-mdc-table"
    )].filter(isVisible);

    return candidates
      .map((element) => ({ element, rows: readRows(element) }))
      .filter((item) => item.rows.length > 1)
      .sort((a, b) => b.rows.length - a.rows.length);
  };

  button.addEventListener("click", () => {
    const tables = findDataTables();
    if (!tables.length) {
      alert("Não encontrei uma tabela de dados visível nesta tela. Abra o relatório/tela de notas ou frequência no DED+ e tente novamente.");
      return;
    }

    let chosen = tables[0];
    if (tables.length > 1) {
      const options = tables.map(({ element, rows }, i) => {
        const preview = rows[0].join(" · ").replace(/\\s+/g, " ").slice(0, 90);
        return (i + 1) + " — " + (preview || element.getAttribute("aria-label") || "Tabela") +
          " (" + rows.length + " linhas)";
      }).join("\\n");
      const answer = prompt("Há várias tabelas visíveis. Digite o número da tabela que deseja exportar:\\n" + options, "1");
      const index = Number(answer) - 1;
      if (answer === null || !Number.isInteger(index) || index < 0 || index >= tables.length) return;
      chosen = tables[index];
    }

    const matrix = chosen.rows;
    if (matrix.length < 2) {
      alert("A tabela selecionada não contém linhas suficientes para exportação.");
      return;
    }

    const columnCount = Math.max(...matrix.map((row) => row.length));
    const headers = Array.from({ length: columnCount }, (_, i) =>
      matrix[0][i] || "Coluna " + (i + 1)
    );
    const records = matrix.slice(1).map((row) =>
      Object.fromEntries(headers.map((header, i) => [header, row[i] || ""]))
    );

    const payload = {
      schema: "goschool-ded-v1",
      origem: location.href,
      extraido_em: new Date().toISOString(),
      titulo_pagina: document.title,
      sistema_origem: location.hostname === "dedmais.educacao.mg.gov.br" ||
        location.hostname.endsWith(".dedmais.educacao.mg.gov.br") ? "DED+" : "DED",
      cabecalhos: headers,
      registros: records
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "goschool-ded-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    alert("Arquivo exportado. Confira os dados na página Importar do DED do GoSchool antes de confirmar.");
  });

  (document.body || document.documentElement).append(button);
})();
