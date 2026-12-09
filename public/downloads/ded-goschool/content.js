(() => {
  if (window.__goschoolDedCaptureLoaded) return;
  window.__goschoolDedCaptureLoaded = true;

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Enviar tabela ao GoSchool";
  button.setAttribute("aria-label", "Exportar tabela visível do DED para GoSchool");
  Object.assign(button.style, {
    position: "fixed",
    right: "18px",
    bottom: "18px",
    zIndex: "2147483647",
    padding: "12px 16px",
    border: "0",
    borderRadius: "10px",
    background: "#2563eb",
    color: "#fff",
    font: "600 14px system-ui",
    boxShadow: "0 4px 18px #0005",
    cursor: "pointer"
  });

  const normalizeText = (value) =>
    String(value || "").replace(/\s+/g, " ").trim();

  const isVisible = (element) => {
    if (!element || !element.isConnected) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" &&
      style.visibility !== "hidden" &&
      element.getClientRects().length > 0;
  };

  const readRows = (container) => {
    const rows = [...container.querySelectorAll('tr, [role="row"]')]
      .filter(isVisible)
      .map((row) => {
        const cells = [...row.querySelectorAll(
          ':scope > th, :scope > td, :scope > [role="columnheader"], :scope > [role="cell"], :scope > [role="gridcell"]'
        )];
        return cells.map((cell) => normalizeText(cell.innerText || cell.textContent));
      })
      .filter((row) => row.some(Boolean));

    return rows;
  };

  const findDataTables = () => {
    const candidates = [...document.querySelectorAll(
      "table, [role='table'], [role='grid'], mat-table, .mat-mdc-table"
    )].filter(isVisible);

    return candidates
      .map((element) => ({ element, rows: readRows(element) }))
      .filter((item) => item.rows.length > 1)
      .sort((a, b) => b.rows.length - a.rows.length);
  };

  button.addEventListener("click", () => {
    const tables = findDataTables();

    if (!tables.length) {
      alert("Não encontrei uma tabela de dados visível nesta tela. Abra o relatório de notas ou frequência no DED/DED+ e tente novamente.");
      return;
    }

    let chosen = tables[0];

    if (tables.length > 1) {
      const options = tables.map(({ element, rows }, index) => {
        const preview = normalizeText(rows[0].join(" · ")).slice(0, 90);
        const label = preview || element.getAttribute("aria-label") || "Tabela";
        return (index + 1) + " — " + label + " (" + rows.length + " linhas)";
      }).join("\n");

      const answer = prompt(
        "Há várias tabelas visíveis. Digite o número da tabela que deseja exportar:\n" + options,
        "1"
      );

      if (answer === null) return;
      const index = Number(answer) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= tables.length) return;
      chosen = tables[index];
    }

    const matrix = chosen.rows;
    const columnCount = Math.max(...matrix.map((row) => row.length));
    const headers = Array.from({ length: columnCount }, (_, index) =>
      matrix[0][index] || "Coluna " + (index + 1)
    );

    const records = matrix.slice(1).map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index] || ""]))
    );

    const payload = {
      schema: "goschool-ded-v1",
      origem: location.origin + location.pathname,
      extraido_em: new Date().toISOString(),
      titulo_pagina: document.title,
      sistema_origem: location.hostname.includes("dedmais.educacao.mg.gov.br") ? "DED+" : "DED",
      cabecalhos: headers,
      registros: records
    };

    if (!window.confirm("Enviar esta captura (" + records.length + " linhas) para o GoSchool conectado? Ela ficará pendente para sua revisão; nenhuma nota será importada agora.")) return;

    chrome.runtime.sendMessage({ type: "GOSCHOOL_DED_CAPTURE", payload }, (response) => {
      if (chrome.runtime.lastError || !response || !response.sucesso) {
        const reason = chrome.runtime.lastError?.message || response?.erro || "Extensão não conectada.";
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "goschool-ded-" + new Date().toISOString().slice(0, 10) + ".json";
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        alert("Não foi possível enviar ao GoSchool (" + reason + "). Um arquivo JSON foi salvo como alternativa; importe-o manualmente.");
        return;
      }
      if (response.data.status === "importada") {
        alert("Esta tabela já foi importada anteriormente. O GoSchool não criou uma nova importação.");
      } else if (response.data.duplicada) {
        alert("Esta tabela já foi recebida e continua pendente no GoSchool. Abra a página de importação para revisá-la.");
      } else {
        alert("Captura #" + response.data.captura_id + " recebida pelo GoSchool e aguardando sua revisão. Nenhuma nota ou falta foi importada.");
      }
    });
  });

  (document.body || document.documentElement).append(button);
})();