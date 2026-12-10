(() => {
  "use strict";
  const endpoint = "/api/admin/plataforma/escolas/solicitacoes";
  const list = document.getElementById("requests-list");
  const status = document.getElementById("page-status");
  const countPending = document.getElementById("pending-count");
  const countReview = document.getElementById("review-count");
  const countCorrection = document.getElementById("correction-count");
  const countSchools = document.getElementById("schools-count");
  const refresh = document.getElementById("refresh-button");
  const statusFilter = document.getElementById("status-filter");
  const dialog = document.getElementById("result-dialog");
  const dialogMessage = document.getElementById("dialog-message");
  const invitePanel = document.getElementById("invite-panel");
  const inviteToken = document.getElementById("invite-token");
  const copyInvite = document.getElementById("copy-invite");
  const historyDialog = document.getElementById("history-dialog");
  const historyContent = document.getElementById("history-content");
  let activeToken = "";

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  async function ensureCsrf() {
    const response = await fetch("/api/escolas/csrf", { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.csrfToken) throw new Error("Não foi possível iniciar a validação de segurança. Atualize a página.");
    return data.csrfToken;
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (options.method && options.method !== "GET") headers["X-CSRF-Token"] = await ensureCsrf();
    return fetch(path, { credentials: "include", cache: "no-store", ...options, headers });
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null && text !== "") element.textContent = String(text);
    return element;
  }

  function detail(parent, label, value) {
    const wrapper = node("div", "request-detail");
    wrapper.append(node("span", "detail-label", label), node("span", "detail-value", value || "Não informado"));
    parent.append(wrapper);
  }

  function statusLabel(value) {
    return ({
      pendente: "Pendente",
      em_analise: "Em análise",
      correcao_solicitada: "Correção solicitada",
      aprovada: "Aprovada",
      rejeitada: "Rejeitada"
    })[value] || value || "Indefinida";
  }

  function actionButton(label, className, handler) {
    const button = node("button", className, label);
    button.type = "button";
    button.addEventListener("click", () => handler(button));
    return button;
  }

  async function verifySchool(request, button) {
    if (!request.codigo_inep) {
      setStatus("Esta solicitação não informou um código INEP.", true);
      return;
    }
    button.disabled = true;
    setStatus("Conferindo o código INEP na base pública...");
    try {
      const response = await fetch("/api/escolas/catalogo?q=" + encodeURIComponent(request.codigo_inep), { credentials: "include", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível consultar o catálogo.");
      const match = (data.escolas || []).find((school) => school.codigo_inep === String(request.codigo_inep));
      if (match) {
        setStatus("Código INEP localizado: " + match.nome + " — " + (match.municipio || "município não informado") + "/MG. A conferência não substitui a validação do responsável.");
      } else {
        setStatus("O código não foi localizado na base consultada. Confira o código e valide a instituição manualmente.", true);
      }
    } catch (error) {
      setStatus(error.message || "Falha ao consultar o catálogo INEP.", true);
    } finally {
      button.disabled = false;
    }
  }

  function renderRequest(request) {
    const card = node("article", "request-card");
    const top = node("div", "request-top");
    const heading = node("div");
    heading.append(node("h3", "", request.nome_escola));
    heading.append(node("p", "request-meta", [request.municipio, request.uf].filter(Boolean).join(" / ") || "Localidade não informada"));
    const tag = node("span", "status-tag status-" + request.status, statusLabel(request.status));
    top.append(heading, tag);
    card.append(top);

    const details = node("div", "request-details");
    detail(details, "Código INEP", request.codigo_inep);
    detail(details, "Solicitante", request.nome_solicitante);
    detail(details, "E-mail institucional", request.email_solicitante);
    detail(details, "Telefone", request.telefone);
    detail(details, "Recebida em", request.criado_em ? new Date(request.criado_em).toLocaleString("pt-BR") : "Data não informada");
    detail(details, "Analisada por", request.analisado_por_nome);
    card.append(details);

    if (request.justificativa) card.append(node("p", "request-note", request.justificativa));
    if (request.motivo_decisao) card.append(node("p", "request-note decision-note", "Observação da análise: " + request.motivo_decisao));

    const actions = node("div", "request-actions");
    actions.append(actionButton("Ver histórico", "secondary-button", (button) => loadHistory(request.id, button)));
    if (request.codigo_inep) actions.append(actionButton("Conferir INEP", "secondary-button", (button) => verifySchool(request, button)));

    if (["pendente", "em_analise", "correcao_solicitada"].includes(request.status)) {
      if (request.status === "pendente" || request.status === "correcao_solicitada") {
        actions.append(actionButton("Iniciar análise", "secondary-button", (button) => markUnderReview(request.id, button)));
      }
      actions.append(actionButton("Solicitar correção", "secondary-button", (button) => requestCorrection(request.id, button)));
      actions.append(actionButton("Rejeitar", "danger-button", (button) => rejectRequest(request.id, button)));
      if (["pendente", "em_analise"].includes(request.status)) {
        actions.append(actionButton("Aprovar escola", "primary-button", (button) => approveRequest(request.id, button)));
      }
    }
    card.append(actions);
    return card;
  }

  async function loadDashboard() {
    const response = await api("/api/admin/plataforma/escolas/dashboard");
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível carregar os indicadores.");
    const values = data.indicadores || {};
    countPending.textContent = String(values.pendente ?? 0);
    countReview.textContent = String(values.em_analise ?? 0);
    countCorrection.textContent = String(values.correcao_solicitada ?? 0);
    countSchools.textContent = String(data.escolas_cadastradas ?? 0);
  }

  async function loadRequests() {
    refresh.disabled = true;
    list.replaceChildren();
    setStatus("Carregando solicitações...");
    try {
      const selectedStatus = statusFilter.value;
      const response = await api(endpoint + "?status=" + encodeURIComponent(selectedStatus));
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent(window.location.pathname);
        return;
      }
      if (response.status === 403) {
        setStatus("Acesso restrito. Esta área é exclusiva para administradores gerais da plataforma.", true);
        list.append(node("div", "empty-state", "Sua conta não possui permissão para administrar a plataforma."));
        return;
      }
      if (!response.ok || !data.sucesso || !Array.isArray(data.solicitacoes)) throw new Error(data.erro || "Não foi possível consultar as solicitações.");
      if (!data.solicitacoes.length) {
        const empty = node("div", "empty-state");
        empty.append(node("strong", "", "Nenhuma solicitação nesta situação"), node("p", "", "Quando houver novos pedidos, eles aparecerão nesta lista."));
        list.append(empty);
        setStatus("Lista atualizada.");
        return;
      }
      const fragment = document.createDocumentFragment();
      data.solicitacoes.forEach((request) => fragment.append(renderRequest(request)));
      list.append(fragment);
      setStatus(data.solicitacoes.length + " solicitação(ões) exibida(s).");
    } catch (error) {
      setStatus(error.message || "Falha ao carregar os dados.", true);
      list.append(node("div", "empty-state", "Não foi possível carregar a fila. Use Atualizar lista para tentar novamente."));
    } finally {
      refresh.disabled = false;
    }
  }

  async function refreshAll() {
    try {
      await loadDashboard();
    } catch (error) {
      setStatus(error.message || "Não foi possível carregar os indicadores.", true);
    }
    await loadRequests();
  }

  async function performAction(id, suffix, body, button, successMessage) {
    button.disabled = true;
    setStatus("Salvando decisão...");
    try {
      const response = await api(endpoint + "/" + encodeURIComponent(id) + "/" + suffix, {
        method: "POST",
        body: JSON.stringify(body || {})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível registrar a ação.");
      setStatus(data.mensagem || successMessage || "Ação registrada.");
      await refreshAll();
    } catch (error) {
      setStatus(error.message || "Falha ao registrar a ação.", true);
      button.disabled = false;
    }
  }

  async function markUnderReview(id, button) {
    await performAction(id, "analisar", {}, button, "Solicitação marcada como em análise.");
  }

  async function requestCorrection(id, button) {
    const reason = window.prompt("Descreva exatamente o que o responsável precisa corrigir (mínimo de 5 caracteres):");
    if (reason === null) return;
    if (reason.trim().length < 5) {
      setStatus("A orientação precisa ter pelo menos 5 caracteres.", true);
      return;
    }
    await performAction(id, "solicitar-correcao", { motivo: reason.trim() }, button, "Pedido de correção registrado.");
  }

  async function rejectRequest(id, button) {
    const reason = window.prompt("Informe o motivo da rejeição (mínimo de 5 caracteres):");
    if (reason === null) return;
    if (reason.trim().length < 5) {
      setStatus("O motivo precisa ter pelo menos 5 caracteres.", true);
      return;
    }
    await performAction(id, "rejeitar", { motivo: reason.trim() }, button, "Solicitação rejeitada.");
  }

  async function approveRequest(id, button) {
    if (!window.confirm("Aprovar esta escola e criar sua licença inicial de avaliação?")) return;
    button.disabled = true;
    setStatus("Aprovando escola...");
    try {
      const response = await api(endpoint + "/" + encodeURIComponent(id) + "/aprovar", { method: "POST", body: "{}" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível aprovar a escola.");
      activeToken = data.convite_administrador?.token || "";
      inviteToken.value = activeToken;
      invitePanel.hidden = !activeToken;
      copyInvite.hidden = !activeToken;
      dialogMessage.textContent = data.mensagem || "A escola foi aprovada.";
      if (typeof dialog.showModal === "function") dialog.showModal();
      await refreshAll();
    } catch (error) {
      setStatus(error.message || "Falha ao aprovar escola.", true);
      button.disabled = false;
    }
  }

  async function loadHistory(id, button) {
    button.disabled = true;
    historyContent.replaceChildren(node("p", "page-status", "Carregando histórico..."));
    try {
      const response = await api(endpoint + "/" + encodeURIComponent(id) + "/historico");
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível consultar o histórico.");
      historyContent.replaceChildren();
      if (!data.historico.length) {
        historyContent.append(node("p", "page-status", "Nenhum evento registrado."));
      } else {
        data.historico.forEach((event) => {
          const item = node("article", "history-item");
          item.append(node("strong", "", statusLabel(event.status_novo) + " · " + event.acao));
          item.append(node("small", "", (event.responsavel || "Solicitante") + " · " + new Date(event.criado_em).toLocaleString("pt-BR")));
          if (event.observacao) item.append(node("p", "", event.observacao));
          historyContent.append(item);
        });
      }
      if (typeof historyDialog.showModal === "function") historyDialog.showModal();
    } catch (error) {
      historyContent.replaceChildren(node("p", "page-status error", error.message || "Falha ao carregar histórico."));
      if (typeof historyDialog.showModal === "function") historyDialog.showModal();
    } finally {
      button.disabled = false;
    }
  }

  copyInvite.addEventListener("click", async () => {
    if (!activeToken) return;
    try {
      await navigator.clipboard.writeText(activeToken);
      copyInvite.textContent = "Convite copiado";
    } catch {
      inviteToken.focus();
      inviteToken.select();
      setStatus("Selecione e copie o token manualmente.", true);
    }
  });
  document.getElementById("close-result").addEventListener("click", () => dialog.close());
  document.getElementById("close-history").addEventListener("click", () => historyDialog.close());
  dialog.addEventListener("close", () => {
    activeToken = "";
    inviteToken.value = "";
    copyInvite.textContent = "Copiar convite";
  });
  refresh.addEventListener("click", refreshAll);
  statusFilter.addEventListener("change", loadRequests);

  api("/api/me").then((response) => {
    if (response.status === 401) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent(window.location.pathname);
      return;
    }
    refreshAll();
  }).catch(() => setStatus("Não foi possível verificar sua sessão. Atualize a página.", true));
})();