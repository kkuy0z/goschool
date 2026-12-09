(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const turnLabels = { manha: "Manhã", tarde: "Tarde", noite: "Noite", integral: "Integral" };
  const typeLabels = { sala: "Sala", laboratorio: "Laboratório", auditorio: "Auditório", quadra: "Quadra", biblioteca: "Biblioteca", outro: "Outro" };
  let csrfToken = "";

  function message(text, error = false) {
    $("page-status").textContent = text;
    $("page-status").classList.toggle("error", error);
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.method && options.method !== "GET") {
      if (!csrfToken && window.Auth?.getCsrfToken) csrfToken = await window.Auth.getCsrfToken();
      if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
      if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    }
    const response = await window.Auth.apiCall(path, { ...options, headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent("/escola-configuracoes.html");
      throw new Error("Sua sessão expirou.");
    }
    if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível concluir a operação.");
    return data;
  }

  function formatTime(value) {
    return String(value || "").slice(0, 5);
  }

  function renderTurns(turns) {
    const root = $("turns-list");
    root.replaceChildren();
    if (!turns.length) {
      root.append(Object.assign(document.createElement("div"), { className: "loading-card", textContent: "Nenhum turno configurado para esta escola." }));
      return;
    }
    turns.forEach((turn) => {
      const card = document.createElement("form");
      card.className = "turn-card";
      card.dataset.turn = turn.nome;
      const header = document.createElement("div");
      header.className = "turn-name";
      const title = document.createElement("h3");
      title.textContent = turnLabels[turn.nome] || turn.nome;
      const state = document.createElement("span");
      state.className = "turn-state" + (turn.ativo ? "" : " inactive");
      state.textContent = turn.ativo ? "Ativo" : "Inativo";
      header.append(title, state);
      const fields = document.createElement("div");
      fields.className = "turn-fields";
      [["Início", "hora_inicio", formatTime(turn.hora_inicio)], ["Término", "hora_fim", formatTime(turn.hora_fim)]].forEach(([label, name, value]) => {
        const wrapper = document.createElement("div");
        wrapper.className = "field";
        const caption = document.createElement("label");
        caption.textContent = label;
        const input = document.createElement("input");
        input.type = "time";
        input.name = name;
        input.value = value;
        input.required = true;
        caption.htmlFor = "turn-" + turn.nome + "-" + name;
        input.id = caption.htmlFor;
        wrapper.append(caption, input);
        fields.append(wrapper);
      });
      const button = document.createElement("button");
      button.className = "primary-button";
      button.type = "submit";
      button.textContent = "Salvar horário";
      card.append(header, fields, button);
      card.addEventListener("submit", async (event) => {
        event.preventDefault();
        const start = card.elements.hora_inicio.value;
        const end = card.elements.hora_fim.value;
        if (!start || !end || start >= end) {
          message("O horário de término deve ser posterior ao início.", true);
          return;
        }
        button.disabled = true;
        try {
          const result = await request("/api/admin/escolas/turnos/" + encodeURIComponent(turn.nome), {
            method: "PUT",
            body: JSON.stringify({ hora_inicio: start, hora_fim: end })
          });
          message(result.mensagem || "Horário atualizado.");
        } catch (error) {
          message(error.message, true);
        } finally {
          button.disabled = false;
        }
      });
      root.append(card);
    });
  }

  function renderSpaces(spaces) {
    const root = $("spaces-list");
    root.replaceChildren();
    $("spaces-count").textContent = spaces.length + (spaces.length === 1 ? " espaço" : " espaços");
    if (!spaces.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Nenhum espaço cadastrado nesta escola.";
      root.append(empty);
      return;
    }
    spaces.forEach((space) => {
      const item = document.createElement("article");
      item.className = "space-item";
      const info = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = space.nome;
      const meta = document.createElement("small");
      const parts = [space.localizacao, space.capacidade ? "Capacidade: " + space.capacidade : null, space.ativo ? "Ativo" : "Inativo"].filter(Boolean);
      meta.textContent = parts.join(" · ");
      info.append(name, meta);
      const type = document.createElement("span");
      type.className = "space-type";
      type.textContent = typeLabels[space.tipo] || space.tipo || "Outro";
      item.append(info, type);
      root.append(item);
    });
  }

  async function loadData() {
    message("Carregando configurações da escola...");
    try {
      const [active, turns, spaces] = await Promise.all([
        request("/api/escolas/ativa"),
        request("/api/admin/escolas/turnos"),
        request("/api/admin/escolas/espacos")
      ]);
      if (!active.escola || active.escola.papel !== "admin_escolar") {
        message("Acesso restrito. Somente o administrador da escola ativa pode alterar estas configurações.", true);
        document.querySelectorAll(".settings-section").forEach((section) => section.hidden = true);
        return;
      }
      $("school-name").textContent = active.escola.nome;
      renderTurns(Array.isArray(turns.turnos) ? turns.turnos : []);
      renderSpaces(Array.isArray(spaces.espacos) ? spaces.espacos : []);
      message("Configurações carregadas para a escola ativa.");
    } catch (error) {
      message(error.message || "Não foi possível carregar as configurações.", true);
    }
  }

  $("space-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("space-submit");
    const capacity = $("space-capacity").value.trim();
    const payload = {
      nome: $("space-name").value.trim(),
      tipo: $("space-type").value,
      localizacao: $("space-location").value.trim() || null,
      capacidade: capacity ? Number(capacity) : null
    };
    if (payload.nome.length < 2) {
      message("Informe um nome com pelo menos 2 caracteres.", true);
      return;
    }
    button.disabled = true;
    try {
      const result = await request("/api/admin/escolas/espacos", { method: "POST", body: JSON.stringify(payload) });
      form.reset();
      const data = await request("/api/admin/escolas/espacos");
      renderSpaces(Array.isArray(data.espacos) ? data.espacos : []);
      message(result.mensagem || "Espaço cadastrado.");
    } catch (error) {
      message(error.message || "Não foi possível cadastrar o espaço.", true);
    } finally {
      button.disabled = false;
    }
  });


  $("invite-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("invite-submit");
    const payload = {
      email: $("invite-email").value.trim().toLowerCase(),
      papel: $("invite-role").value,
      identificador_vinculo: $("invite-identifier").value.trim() || null,
      validade_dias: Number($("invite-validity").value)
    };
    if (!payload.email) {
      message("Informe o e-mail da conta que receberá o convite.", true);
      return;
    }
    button.disabled = true;
    $("invite-result").hidden = true;
    try {
      const result = await request("/api/admin/escolas/convites", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      const invite = result.convite || {};
      if (!invite.token) throw new Error("O convite foi criado, mas o serviço não retornou o token de confirmação.");
      $("invite-token").value = invite.token;
      $("invite-summary").textContent = "Convite para " + invite.email + " · perfil " + invite.papel + " · validade de " + invite.validade_dias + " dias.";
      $("invite-result").hidden = false;
      $("invite-result").scrollIntoView({ behavior: "smooth", block: "nearest" });
      $("invite-form").reset();
      message(result.mensagem || "Convite gerado. Copie o token agora.");
    } catch (error) {
      message(error.message || "Não foi possível gerar o convite.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("copy-invite").addEventListener("click", async () => {
    const token = $("invite-token").value;
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      $("copy-invite").textContent = "Token copiado";
    } catch {
      $("invite-token").focus();
      $("invite-token").select();
      message("Selecione e copie o token manualmente.", true);
    }
  });

  async function initialize() {
    if (!window.Auth) {
      message("O módulo de autenticação não foi carregado. Atualize a página.", true);
      return;
    }
    const user = await window.Auth.getCurrentUser();
    if (!user) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent("/escola-configuracoes.html");
      return;
    }
    // A autorização é por papel na escola ativa, não pelo tipo global da conta.
    if (!(await window.Auth.init({ requireAuth: false }))) return;
    await loadData();
  }

  initialize().catch((error) => message(error.message || "Falha ao inicializar a página.", true));
})();
