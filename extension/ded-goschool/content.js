(() => {
  if (window.__goschoolDedCaptureLoaded) return;
  window.__goschoolDedCaptureLoaded = true;

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Exportar tabela para GoSchool";
  Object.assign(button.style, {
    position: "fixed", right: "18px", bottom: "18px", zIndex: "2147483647",
    padding: "12px 16px", border: "0", borderRadius: "10px",
    background: "#2563eb", color: "#fff", font: "600 14px system-ui",
    boxShadow: "0 4px 18px #0005", cursor: "pointer"
  });
  button.addEventListener("click", () => {
    const tables = [...document.querySelectorAll("table")].filter(t => t.querySelectorAll("tr").length > 1);
    if (!tables.length) {
      alert("Não encontrei uma tabela com linhas de dados nesta página do DED.");
      return;
    }
    const chosen = tables.length === 1 ? tables[0] : tables[0];
    const matrix = [...chosen.querySelectorAll("tr")].map(tr =>
      [...tr.querySelectorAll("th,td")].map(cell => cell.innerText.replace(/\\s+/g, " ").trim())
    ).filter(row => row.some(Boolean));
    if (matrix.length < 2) {
      alert("A tabela não contém linhas suficientes para exportação.");
      return;
    }
    const headers = matrix[0].map((h, i) => h || "Coluna " + (i + 1));
    const rows = matrix.slice(1).map(row => Object.fromEntries(headers.map((h, i) => [h, row[i] || ""])));
    const payload = {
      schema: "goschool-ded-v1",
      origem: location.href,
      extraido_em: new Date().toISOString(),
      titulo_pagina: document.title,
      cabecalhos: headers,
      registros: rows
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "ded-tabela-" + new Date().toISOString().slice(0,10) + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    alert("Arquivo JSON exportado. Revise-o antes de importar no GoSchool.");
  });
  document.documentElement.append(button);
})();