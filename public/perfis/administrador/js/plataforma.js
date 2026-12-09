(() => {
  "use strict";
  const endpoint = "/api/admin/plataforma/escolas/solicitacoes";
  const list = document.getElementById("requests-list");
  const status = document.getElementById("page-status");
  const count = document.getElementById("pending-count");
  const refresh = document.getElementById("refresh-button");
  const dialog = document.getElementById("result-dialog");
  const dialogMessage = document.getElementById("dialog-message");
  const invitePanel = document.getElementById("invite-panel");
  const inviteToken = document.getElementById("invite-token");
  const copyInvite = document.getElementById("copy-invite");
  let activeToken = "";

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function readCsrfCookie() {
    const item = document.cookie.split("; ").find((part) => part.startsWith("goschool_csrf="));
    return item ? decodeURIComponent(item.slice("goschool_csrf=".length)) : "";
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (options.method && options.method !== "GET") {
      const token = readCsrfCookie();
      if (token) headers["X-CSRF-Token"] = token;
    }
    return fetch(path, { credentials: "include", cache: "no-store", ...options, headers });
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null && text !== "") element.textContent = String(text);
    return element;
  }

  function detail(parent, label, value) {
    const wrapper = node("div");
    wrapper.append(node("span", "detail-label", label), node("span", "detail-value", value || "Não informado"));
    parent.append(wrapper);
  }

  function renderRequest(request) {
    const card = node("article", "request-card");
    const top = node("div", "request-top");
    const heading = node("div");
    heading.append(node("h3", "", request.nome_escola));
    heading.append(node("p", "request-meta", [request.municipio, request.uf].filter(Boolean).join(" / ") || "Localidade não informada"));
    top.append(heading, node("span", "pending-tag", "Pendente"));
    card.append(top);

    const details = node("div", "request-details");
    detail(details, "Código INEP", request.codigo_inep);
    detail(details, "Solicitante", request.nome_solicitante);
    detail(details, "E-mail institucional", request.email_solicitante);
    detail(details, "Telefone", request.telefone);
    detail(details, "Recebida em", request.criado_em ? new Date(request.criado_em).toLocaleString("pt-BR") : "Data não informada");
    card.append(details);

    if (request.justificativa) {
      const note = node("p", "request-note", request.justificativa);
      card.append(note);
    }

    const actions = node("div", "request-actions");
    const reject = node("button", "danger-button", "Rejeitar");
    reject.type = "button";
    reject.addEventListener("click", () => rejectRequest(request.id, reject));
    const approve = node("button", "primary-button", "Aprovar escola");
    approve.type = "button";
    approve.addEventListener("click", () => approveRequest(request.id, approve));
    actions.append(reject, approve);
    card.append(actions);
    return card;
  }

  async function loadRequests() {
    refresh.disabled = true;
    list.replaceChildren();
    setStatus("Carregando solicitações...");
    try {
      const response = await api(endpoint);
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent(window.location.pathname);
        return;
      }
      if (response.status === 403) {
        count.textContent = "—";
        setStatus("Acesso restrito. Esta área é exclusiva para administradores gerais da plataforma.", true);
        list.append(node("div", "empty-state", "Sua conta não possui permissão para administrar a plataforma."));
        return;
      }
      if (!response.ok || !data.sucesso || !Array.isArray(data.solicitacoes)) {
        throw new Error(data.erro || "Não foi possível consultar as solicitações.");
      }
      count.textContent = String(data.solicitacoes.length);
      if (!data.solicitacoes.length) {
        list.append(node("div", "empty-state", ""));
        const empty = list.firstElementChild;
        empty.append(node("strong", "", "Nenhuma solicitação pendente"), node("p", "", "Quando uma escola solicitar cadastro, o pedido aparecerá aqui."));
        setStatus("Lista atualizada.");
        return;
      }
      const fragment = document.createDocumentFragment();
      data.solicitacoes.forEach((request) => fragment.append(renderRequest(request)));
      list.append(fragment);
      setStatus(data.solicitacoes.length + " solicitação(ões) aguardando análise.");
    } catch (error) {
      setStatus(error.message || "Falha ao carregar os dados.", true);
      list.append(node("div", "empty-state", "Não foi possível carregar a fila. Use Atualizar lista para tentar novamente."));
    } finally {
      refresh.disabled = false;
    }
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
      await loadRequests();
    } catch (error) {
      setStatus(error.message || "Falha ao aprovar escola.", true);
      button.disabled = false;
    }
  }

  async function rejectRequest(id, button) {
    const reason = window.prompt("Informe o motivo da rejeição (mínimo de 5 caracteres):");
    if (reason === null) return;
    if (reason.trim().length < 5) {
      setStatus("O motivo precisa ter pelo menos 5 caracteres.", true);
      return;
    }
    button.disabled = true;
    setStatus("Registrando decisão...");
    try {
      const response = await api(endpoint + "/" + encodeURIComponent(id) + "/rejeitar", {
        method: "POST",
        body: JSON.stringify({ motivo: reason.trim() })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sucesso) throw new Error(data.erro || "Não foi possível rejeitar a solicitação.");
      await loadRequests();
    } catch (error) {
      setStatus(error.message || "Falha ao rejeitar solicitação.", true);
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
  dialog.addEventListener("close", () => {
    activeToken = "";
    inviteToken.value = "";
    copyInvite.textContent = "Copiar convite";
  });
  refresh.addEventListener("click", loadRequests);

  api("/api/me").then((response) => {
    if (response.status === 401) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent(window.location.pathname);
      return;
    }
    loadRequests();
  }).catch(() => setStatus("Não foi possível verificar sua sessão. Atualize a página.", true));
})();
