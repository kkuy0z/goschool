/* =========================================================
   GoSchool — Configurações
   Preferências, alergias, notificações e segurança.
   Preferências e alergias são persistidas por usuário no servidor.
   ========================================================= */
(function () {
  "use strict";

  const STORAGE_PREFIX = "goschool_config_v1";
  const DEFAULTS = {
    density: "comfortable",
    theme: "claro",
    cardapio_view: "semanal",
    show_allergens: true,
    highlight_restrictions: true,
    push_enabled: false,
  };

  const ALLERGENS = [
    { category: "Leite e ovos", items: ["Leite", "Ovos"] },
    { category: "Cereais", items: ["Trigo", "Glúten", "Centeio", "Cevada", "Aveia"] },
    { category: "Amendoim, castanhas e sementes", items: ["Amendoim", "Castanhas", "Castanha de caju", "Castanha-do-pará", "Amêndoas", "Nozes", "Avelã", "Pistache", "Macadâmia", "Pecã", "Pinoli", "Gergelim"] },
    { category: "Soja e leguminosas", items: ["Soja"] },
    { category: "Peixes e frutos do mar", items: ["Peixes", "Crustáceos", "Camarão", "Caranguejo", "Lagosta", "Moluscos"] },
    { category: "Outras restrições", items: ["Lactose", "Mostarda", "Aipo", "Látex", "Abóbora"] }
  ];

  let currentUser = null;
  let preferences = { ...DEFAULTS };
  let selectedAllergens = [];

  function userKey(suffix) {
    const id = currentUser && (currentUser.id || currentUser.email);
    return STORAGE_PREFIX + ":" + (id ? String(id).toLowerCase() : "local") + ":" + suffix;
  }

  function readStorage(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      console.warn("[Config] Não foi possível ler o armazenamento local.", error);
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error("[Config] Não foi possível salvar no armazenamento local.", error);
      showStatus("Não foi possível salvar neste navegador.", "error");
      return false;
    }
  }

  function showStatus(message, type) {
    let status = document.getElementById("configStatus");
    if (!status) {
      status = document.createElement("div");
      status.id = "configStatus";
      status.className = "config-toast";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      document.body.appendChild(status);
    }
    status.textContent = message;
    status.dataset.type = type || "success";
    status.classList.add("visible");
    window.clearTimeout(showStatus.timer);
    showStatus.timer = window.setTimeout(() => status.classList.remove("visible"), 3200);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  async function init() {
    if (!window.Auth) {
      showStatus("O módulo de autenticação não foi carregado.", "error");
      return;
    }

    const authenticated = await Auth.init({
      requireAuth: true,
      allowedRoles: ["aluno", "professor", "adm"]
    });
    if (!authenticated) return;

    currentUser = typeof Auth.getCurrentUser === "function" ? await Auth.getCurrentUser() : null;
    preferences = { ...DEFAULTS };
    selectedAllergens = [];
    try {
      const response = await Auth.apiCall("/api/configuracoes", { headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível carregar as configurações.");
      preferences = { ...DEFAULTS, ...(data.preferencias || {}) };
      selectedAllergens = Array.isArray(data.alergias) ? data.alergias : [];
    } catch (error) {
      console.error("[Config] Falha ao carregar configurações do servidor.", error);
      showStatus(error.message || "Não foi possível carregar suas configurações. Tente novamente.", "error");
    }

    if (preferences.theme && window.GoSchoolTheme) window.GoSchoolTheme.set(preferences.theme);

    const academicTab = document.getElementById("tab-academico");
    const role = String(currentUser?.tipo || "").trim().toLowerCase();
    const academicPanel = document.getElementById("panel-academico");
    if (role !== "adm") {
      academicTab?.remove();
      academicPanel?.remove();
    } else {
      if (academicTab) {
        academicTab.hidden = false;
        academicTab.style.display = "";
        academicTab.removeAttribute("aria-hidden");
      }
      if (academicPanel) {
        academicPanel.hidden = true;
        academicPanel.style.display = "";
        academicPanel.setAttribute("aria-hidden", "true");
      }
    }

    initTabs();
    initAcademicSettings();
    initTopbar();
    initPreferences();
    initAllergens();
    initNotifications();
    initSecurity();
    initPrivacy();
    initProfileFallback();
    initAdminSettings();
    applyPreferences();
    syncControls();
    updateSecurityInfo();
    updateSidebarUser();

    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    if (["perfil", "preferencias", "alergias", "notificacoes", "seguranca", "administracao"].includes(tab)) {
      switchTab(tab);
    }
  }

  function initTabs() {
    const tabs = document.getElementById("configTabs");
    if (!tabs) return;

    const buttons = Array.from(tabs.querySelectorAll('[role="tab"][data-tab]')).filter((button) => !button.hidden);

    buttons.forEach((button) => {
      button.type = "button";
      button.addEventListener("click", () => switchTab(button.dataset.tab));
    });

    tabs.addEventListener("keydown", (event) => {
      const index = buttons.indexOf(document.activeElement);
      if (index < 0 || !buttons.length) return;

      let next = index;
      if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
      else if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = buttons.length - 1;
      else return;

      event.preventDefault();
      buttons[next].focus();
      switchTab(buttons[next].dataset.tab);
    });

    // Garante que o painel inicial corresponda ao botão marcado como ativo.
    const selected = buttons.find((button) => button.getAttribute("aria-selected") === "true")
      || buttons[0];
    if (selected) switchTab(selected.dataset.tab, false);
  }

  function switchTab(tab, updateUrl = true) {
    if (tab === "academico" && String(currentUser?.tipo || "").trim().toLowerCase() !== "adm") return;
    const button = document.querySelector('.config-tab-btn[data-tab="' + tab + '"]');
    const panel = document.getElementById("panel-" + tab);

    // Evita esconder todos os painéis caso exista um nome inválido na URL.
    if (!button || !panel) return;

    document.querySelectorAll(".config-tab-btn").forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
    });

    document.querySelectorAll(".config-tab-panel").forEach((item) => {
      const active = item === panel;
      item.hidden = !active;
      item.classList.toggle("active", active);
      item.setAttribute("aria-hidden", String(!active));
    });

    if (updateUrl) {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url);
    }
  }


  function initTopbar() {
    const name = currentUser && (currentUser.nome || currentUser.name);
    const nameEl = document.getElementById("userName");
    if (nameEl && name) nameEl.textContent = name;
    const back = document.getElementById("configBack");
    if (back) {
      const home = {
        aluno: "/perfis/aluno/aluno.html",
        professor: "/perfis/professor/professor.html",
        adm: "/perfis/administrador/adm.html"
      };
      back.href = home[currentUser?.tipo] || "/";
    }
    document.getElementById("btn-logout")?.addEventListener("click", () => Auth.logout());
  }

  function initSidebar() {
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("sidebarOverlay");
    const hamburger = document.getElementById("hamburgerBtn");
    const close = () => {
      sidebar?.classList.remove("open");
      if (overlay) {
        overlay.classList.remove("open");
        overlay.hidden = true;
      }
      hamburger?.setAttribute("aria-expanded", "false");
    };
    hamburger?.addEventListener("click", () => {
      const open = sidebar.classList.toggle("open");
      if (overlay) {
        overlay.hidden = !open;
        overlay.classList.toggle("open", open);
      }
      hamburger.setAttribute("aria-expanded", String(open));
    });
    overlay?.addEventListener("click", close);
    document.querySelectorAll(".menu-item").forEach((item) => {
      item.addEventListener("click", () => {
        if (window.innerWidth < 768) close();
      });
    });
    document.getElementById("btn-logout")?.addEventListener("click", () => Auth.logout());
  }

  function initPreferences() {
    document.querySelectorAll('input[name="theme"]').forEach((radio) => {
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        const themeMap = { light: "claro", dark: "escuro", system: "sistema" };
        const theme = themeMap[radio.value] || "claro";
        preferences.theme = theme;
        if (window.GoSchoolTheme) window.GoSchoolTheme.set(theme);
        savePreferences();
      });
    });

    const map = {
      prefDensidade: "density",
      prefCardapioView: "cardapio_view"
    };
    Object.entries(map).forEach(([id, key]) => {
      document.getElementById(id)?.addEventListener("change", (event) => {
        preferences[key] = event.target.value;
        applyPreferences();
        savePreferences();
      });
    });

    document.querySelectorAll("#panel-preferencias .toggle-switch input").forEach((input) => {
      input.addEventListener("change", () => {
        const key = input.closest(".toggle-switch")?.dataset.pref;
        if (!key) return;
        preferences[key] = input.checked;
        savePreferences();
      });
    });
  }

  function applyPreferences() {
    const root = document.documentElement;
    root.dataset.density = preferences.density;
    if (window.GoSchoolPrefs && typeof window.GoSchoolPrefs.setDensity === "function") window.GoSchoolPrefs.setDensity(preferences.density);
    root.classList.remove("density-comfortable", "density-compact", "density-spacious");
    root.classList.add("density-" + preferences.density);
  }

  function syncControls() {
    const theme = preferences.theme || (window.GoSchoolTheme ? window.GoSchoolTheme.get() : "claro");
    const themeValue = theme === "escuro" ? "dark" : theme === "sistema" ? "system" : "light";
    const themeRadio = document.querySelector('input[name="theme"][value="' + themeValue + '"]');
    if (themeRadio) themeRadio.checked = true;

    const ids = {
      prefDensidade: "density",
      prefIdioma: "language",
      prefCardapioView: "cardapio_view"
    };
    Object.entries(ids).forEach(([id, key]) => {
      const element = document.getElementById(id);
      if (element) element.value = preferences[key];
    });
    document.querySelectorAll("#panel-preferencias .toggle-switch input").forEach((input) => {
      const key = input.closest(".toggle-switch")?.dataset.pref;
      if (key in preferences) input.checked = Boolean(preferences[key]);
    });
    document.querySelectorAll("#panel-notificacoes .toggle-switch input").forEach((input) => {
      const key = input.closest(".toggle-switch")?.dataset.pref;
      if (key in preferences) input.checked = Boolean(preferences[key]);
    });
  }

  async function savePreferences(successMessage = "Preferências salvas.") {
    try {
      const response = await Auth.apiCall("/api/configuracoes", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ preferencias: preferences, alergias: selectedAllergens })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível salvar as configurações.");
      showStatus(successMessage, "success");
      return true;
    } catch (error) {
      console.error("[Config] Falha ao salvar configurações.", error);
      showStatus(error.message || "Não foi possível salvar suas preferências. Tente novamente.", "error");
      return false;
    }
  }

  function initAllergens() {
    const grid = document.getElementById("alergenosGrid");
    if (!grid) return;

    const predefined = new Set(ALLERGENS.flatMap((group) => group.items));
    const normalize = (value) => String(value || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").trim().toLocaleLowerCase("pt-BR");
    const customInput = document.getElementById("novaAlergia");
    const addCustomButton = document.getElementById("btnAdicionarAlergia");
    const customList = document.getElementById("alergiasPersonalizadasLista");

    function customAllergens() {
      return selectedAllergens.filter((name) => !predefined.has(name));
    }

    function renderCustomAllergens() {
      if (!customList) return;
      customList.innerHTML = customAllergens().map((name) => `
        <span class="alergia-personalizada-tag">
          <span>${escapeHtml(name)}</span>
          <button type="button" data-remove-allergy="${escapeHtml(name)}" aria-label="Remover ${escapeHtml(name)}">×</button>
        </span>
      `).join("");
    }

    function addCustomAllergen() {
      const name = String(customInput?.value || "").trim().replace(/\\s+/g, " ");
      if (name.length < 2 || name.length > 100) {
        showStatus("Informe uma alergia com pelo menos 2 caracteres.", "error");
        customInput?.focus();
        return;
      }
      if (selectedAllergens.some((item) => normalize(item) === normalize(name))) {
        showStatus("Essa alergia já está na sua lista.", "error");
        customInput?.select();
        return;
      }
      selectedAllergens.push(name);
      if (customInput) customInput.value = "";
      renderCustomAllergens();
      customInput?.focus();
    }

    renderCustomAllergens();
    addCustomButton?.addEventListener("click", addCustomAllergen);
    customInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        addCustomAllergen();
      }
    });
    customList?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-allergy]");
      if (!button) return;
      const name = button.dataset.removeAllergy;
      selectedAllergens = selectedAllergens.filter((item) => item !== name);
      renderCustomAllergens();
    });

    grid.innerHTML = ALLERGENS.map((group) => `
      <section class="alergenos-categoria">
        <h4 class="alergenos-categoria-titulo">${escapeHtml(group.category)}</h4>
        <div class="alergenos-lista">
          ${group.items.map((name) => `
            <label class="alergeno-item">
              <input type="checkbox" value="${escapeHtml(name)}" ${selectedAllergens.includes(name) ? "checked" : ""}>
              <span class="alergeno-nome">${escapeHtml(name)}</span>
            </label>
          `).join("")}
        </div>
      </section>
    `).join("");

    const saveButton = document.getElementById("btnSalvarAlergias");
    saveButton?.addEventListener("click", async () => {
      const previousAllergens = [...selectedAllergens];
      selectedAllergens = [
        ...Array.from(grid.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value),
        ...customAllergens()
      ];
      if (saveButton.disabled) return;
      saveButton.disabled = true;
      const text = saveButton.querySelector(".btn-text");
      const loading = saveButton.querySelector(".btn-loading");
      if (text) text.hidden = true;
      if (loading) loading.hidden = false;
      try {
        const saved = await savePreferences("Alergias salvas com sucesso.");
        if (!saved) {
          selectedAllergens = previousAllergens;
          grid.querySelectorAll('input[type="checkbox"]').forEach((input) => {
            input.checked = previousAllergens.includes(input.value);
          });
          renderCustomAllergens();
        }
      } finally {
        saveButton.disabled = false;
        if (text) text.hidden = false;
        if (loading) loading.hidden = true;
      }
    });
  }

  function initNotifications() {
    carregarNotificacoes();
  }

  async function carregarNotificacoes() {
    const container = document.getElementById("notificationInbox");
    if (!container) return;
    try {
      const response = await Auth.apiCall("/api/notificacoes", { headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível carregar as notificações.");

      const items = Array.isArray(data.notificacoes) ? [...data.notificacoes] : [];
      if (String(currentUser?.tipo || "") === "aluno") {
        const academicResponse = await Auth.apiCall("/api/academico/painel-aluno", { headers: { Accept: "application/json" } });
        if (academicResponse.ok) {
          const academicData = await academicResponse.json().catch(() => ({}));
          const academicItems = Array.isArray(academicData.notificacoes) ? academicData.notificacoes : [];
          items.push(...academicItems.map((item) => ({
            ...item,
            origem: "academico",
            mensagem: [item.disciplina, item.mensagem, item.professor].filter(Boolean).join(" • ")
          })));
        }
      }

      items.sort((a, b) => new Date(b.criado_em || 0) - new Date(a.criado_em || 0));
      if (!items.length) {
        container.innerHTML = '<p class="config-section-desc">Você não tem notificações por enquanto.</p>';
        return;
      }

      container.innerHTML = items.map((item) => {
        const dataTexto = item.criado_em ? new Date(item.criado_em).toLocaleString("pt-BR") : "";
        const id = Number(item.id);
        const endpoint = item.origem === "academico"
          ? "/api/academico/notificacoes/" + id + "/lida"
          : "/api/notificacoes/" + id + "/lida";
        const action = !item.lida_em
          ? '<button type="button" class="btn-secondary" data-notification-read="' + id + '" data-notification-endpoint="' + endpoint + '">Marcar como lida</button>'
          : '<span>✓ Lida</span>';
        return '<article class="config-option" style="display:block;margin:12px 0;padding:16px;border-radius:12px">' +
          '<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><strong>' + escapeHtml(item.titulo) + '</strong>' + action + '</div>' +
          '<p>' + escapeHtml(item.mensagem) + '</p><small>' + escapeHtml(dataTexto) + '</small></article>';
      }).join("");

      container.querySelectorAll("[data-notification-read]").forEach((button) => {
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const result = await Auth.apiCall(button.dataset.notificationEndpoint, {
              method: "PATCH",
              headers: { Accept: "application/json" }
            });
            const body = await result.json().catch(() => ({}));
            if (!result.ok || body.sucesso !== true) throw new Error(body.erro || "Não foi possível atualizar.");
            await carregarNotificacoes();
          } catch (error) {
            button.disabled = false;
            showStatus(error.message || "Erro ao marcar como lida.", "error");
          }
        });
      });
    } catch (error) {
      container.innerHTML = '<p class="config-section-desc">Não foi possível carregar as notificações. Tente novamente.</p>';
      console.error("[Config] Falha ao carregar notificações.", error);
    }
  }

  async function requestNotificationPermission() {
    if (!("Notification" in window)) {
      showStatus("Este navegador não oferece suporte a notificações.", "error");
      return false;
    }
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") {
      showStatus("Notificações bloqueadas. Altere a permissão nas configurações do navegador.", "error");
      return false;
    }
    const permission = await Notification.requestPermission();
    updateNotificationPermissionStatus();
    if (permission !== "granted") {
      showStatus("Permissão para notificações não concedida.", "error");
      return false;
    }
    return true;
  }

  function urlBase64ToUint8Array(value) {
    const padding = "=".repeat((4 - value.length % 4) % 4);
    const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  }

  async function activatePushNotifications() {
    const allowed = await requestNotificationPermission();
    if (!allowed || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      showStatus("Este navegador não oferece suporte completo a avisos automáticos.", "error");
      return false;
    }
    try {
      const keyResponse = await Auth.apiCall("/api/notificacoes/push/public-key", { headers: { Accept: "application/json" } });
      const keyData = await keyResponse.json().catch(() => ({}));
      if (!keyResponse.ok || !keyData.publicKey) throw new Error(keyData.erro || "Avisos automáticos ainda não configurados.");
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
        });
      }
      const response = await Auth.apiCall("/api/notificacoes/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível ativar os avisos.");
      updateNotificationPermissionStatus();
      showStatus("Avisos automáticos ativados neste dispositivo.");
      return true;
    } catch (error) {
      console.error("[Config] Falha ao ativar push:", error);
      showStatus(error.message || "Não foi possível ativar os avisos automáticos.", "error");
      return false;
    }
  }

  async function deactivatePushNotifications() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) return;
      await Auth.apiCall("/api/notificacoes/push/subscribe", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ endpoint: subscription.endpoint })
      });
      await subscription.unsubscribe();
      updateNotificationPermissionStatus();
    } catch (error) {
      console.error("[Config] Falha ao desativar push:", error);
    }
  }

  function updateNotificationPermissionStatus() {
    const status = document.getElementById("notificationPermissionStatus");
    if (!status) return;
    if (!("Notification" in window)) {
      status.textContent = "Seu navegador não oferece suporte a notificações push.";
    } else if (Notification.permission === "granted") {
      status.textContent = "Permissão concedida. Ative os avisos automáticos para este dispositivo.";
    } else if (Notification.permission === "denied") {
      status.textContent = "Permissão bloqueada no navegador. Libere-a nas configurações do site para receber notificações.";
    } else {
      status.textContent = "O navegador ainda não recebeu sua autorização para mostrar notificações.";
    }
  }

  async function sendTestNotification() {
    const allowed = await requestNotificationPermission();
    if (!allowed) return;
    try {
      const activated = await activatePushNotifications();
      if (!activated) return;
      const response = await Auth.apiCall("/api/notificacoes/push/test", {
        method: "POST",
        headers: { Accept: "application/json" }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível enviar o aviso de teste.");
      showStatus("Aviso de teste enviado. Confira as notificações deste dispositivo.");
    } catch (error) {
      console.error("[Config] Falha ao enviar aviso de teste:", error);
      showStatus(error.message || "Não foi possível enviar o aviso de teste.", "error");
    }
  }

  function initPrivacy() {
    const status = document.getElementById("privacidadeFeedback");
    const formStatus = document.getElementById("privacidadeStatus");
    const history = document.getElementById("privacidadeHistorico");
    const exportButton = document.getElementById("btnExportarDados");
    const form = document.getElementById("formPrivacidade");
    const privacyModal = document.getElementById("modalSolicitacaoPrivacidade");
    const openPrivacyModal = document.getElementById("btnAbrirSolicitacaoPrivacidade");
    const cancelPrivacyModal = document.getElementById("btnCancelarSolicitacaoPrivacidade");
    const say = (message) => { if (status) status.textContent = message; };
    const sayForm = (message) => { if (formStatus) formStatus.textContent = message; };

    openPrivacyModal?.addEventListener("click", () => {
      sayForm("");
      privacyModal?.showModal();
    });
    cancelPrivacyModal?.addEventListener("click", () => privacyModal?.close());
    privacyModal?.addEventListener("click", (event) => {
      if (event.target === privacyModal) privacyModal.close();
    });

    exportButton?.addEventListener("click", async () => {
      exportButton.disabled = true;
      say("Preparando seus dados...");
      try {
        const response = await Auth.apiCall("/api/privacidade/dados", { headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível preparar seus dados. Tente novamente.");
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "goschool-meus-dados.json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        say("Seu arquivo com os dados disponíveis foi preparado.");
      } catch (error) { say(error.message || "Não foi possível exportar os dados."); }
      finally { exportButton.disabled = false; }
    });

    async function loadRequests() {
      if (!history) return;
      try {
        const response = await Auth.apiCall("/api/privacidade/solicitacoes", { headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível carregar suas solicitações. Tente novamente.");
        if (!Array.isArray(data.solicitacoes) || !data.solicitacoes.length) {
          history.textContent = "Você ainda não possui solicitações de privacidade.";
          return;
        }
        history.replaceChildren();
        const title = document.createElement("h3");
        title.textContent = "Minhas solicitações";
        history.appendChild(title);
        const list = document.createElement("ul");
        data.solicitacoes.forEach((item) => {
          const li = document.createElement("li");
          const date = item.criado_em ? new Date(item.criado_em).toLocaleString("pt-BR") : "Data indisponível";
          const tipoLabel = item.tipo === "correcao" ? "Correção de dados" : "Encerramento da conta";
          const statusLabel = ({ recebida: "Recebida", em_analise: "Em análise", atendida: "Atendida", indeferida: "Indeferida" })[item.status] || item.status;
          li.className = "privacy-history-item";
          li.textContent = tipoLabel + " — " + statusLabel + " — " + date;
          list.appendChild(li);
        });
        history.appendChild(list);
      } catch (error) { history.textContent = error.message || "Não foi possível carregar o histórico."; }
    }

    const closeAccountButton = document.getElementById("btnExcluirConta");
    const closeAccountModal = document.getElementById("modalEncerrarConta");
    const cancelCloseAccount = document.getElementById("btnCancelarEncerramento");
    const confirmCloseAccount = document.getElementById("btnConfirmarEncerramento");

    closeAccountButton?.addEventListener("click", () => closeAccountModal?.showModal());
    cancelCloseAccount?.addEventListener("click", () => closeAccountModal?.close());
    closeAccountModal?.addEventListener("click", (event) => {
      if (event.target === closeAccountModal) closeAccountModal.close();
    });

    confirmCloseAccount?.addEventListener("click", async () => {
      confirmCloseAccount.disabled = true;
      say("Registrando solicitação de encerramento...");
      try {
        const response = await Auth.apiCall("/api/privacidade/solicitacoes", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            tipo: "exclusao",
            descricao: "Solicito o encerramento da minha conta e a exclusão ou anonimização dos dados pessoais que não precisem ser mantidos por obrigação legal."
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível registrar a solicitação.");
        closeAccountModal?.close();
        say(data.mensagem || "Solicitação de encerramento registrada.");
        await loadRequests();
      } catch (error) {
        say(error.message || "Erro ao solicitar encerramento da conta.");
      } finally {
        confirmCloseAccount.disabled = false;
      }
    });

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = document.getElementById("btnEnviarPrivacidade");
      const tipo = document.getElementById("privacidadeTipo")?.value;
      const descricao = document.getElementById("privacidadeDescricao")?.value.trim() || "";
      if (descricao.length < 10 || descricao.length > 2000) {
        sayForm("Descreva o pedido em pelo menos 10 caracteres.");
        return;
      }
      if (button) button.disabled = true;
      try {
        const response = await Auth.apiCall("/api/privacidade/solicitacoes", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ tipo, descricao })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível registrar o pedido.");
        form.reset();
        privacyModal?.close();
        say(data.mensagem || "Solicitação registrada.");
        await loadRequests();
      } catch (error) { sayForm(error.message || "Erro ao registrar solicitação."); }
      finally { if (button) button.disabled = false; }
    });
    loadRequests();
  }

  function initSecurity() {
    document.getElementById("btnSecurityLogout")?.addEventListener("click", async () => {
      if (window.confirm("Deseja encerrar sua sessão neste dispositivo?")) {
        await Auth.logout();
      }
    });
  }

  function updateSecurityInfo() {
    const email = document.getElementById("securityEmail");
    if (email) email.textContent = (currentUser && currentUser.email) || "Conta institucional autenticada";
  }

  function updateSidebarUser() {
    const name = currentUser && (currentUser.nome || currentUser.name);
    const label = name ? "Olá, " + name.split(" ")[0] + "!" : "Olá, Usuário!";
    const sidebarName = document.getElementById("sidebarUserName");
    const headerName = document.getElementById("userName");
    const avatar = document.getElementById("userAvatar");
    if (sidebarName) sidebarName.textContent = label;
    if (headerName && name) headerName.textContent = name;
    if (avatar && name) avatar.textContent = name.charAt(0).toUpperCase();
  }


  function initAcademicSettings() {
    if (String(currentUser?.tipo || "").trim().toLowerCase() !== "adm") return;
    const cfgForm = document.getElementById("academicoCfgForm");
    const regForm = document.getElementById("academicoRegForm");
    if (!cfgForm || !regForm) return;
    const el = (id) => document.getElementById(id);
    const show = (id, message) => { const node = el(id); if (node) node.textContent = message; };

    async function carregarRegras() {
      try {
        const response = await Auth.apiCall("/api/academico/configuracao", { headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso === false) throw new Error(data.erro || "Não foi possível carregar as regras acadêmicas.");
        const cfg = data.configuracao || {};
        el("academicoEscala").value = cfg.escalaNotas ?? 10;
        el("academicoMediaMinima").value = cfg.mediaMinima ?? 6;
        el("academicoFreq").value = cfg.frequencia || "aulas";
        el("academicoLimite").value = cfg.limiteFaltas ?? "";
        el("academicoRec").value = cfg.criteriosRecuperacao || "";
        el("academicoCampos").value = Array.isArray(cfg.campos) ? cfg.campos.join("\n") : "";
      } catch (error) { show("academicoCfgMsg", error.message || "Erro ao carregar as regras."); }
    }

    cfgForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = el("academicoSalvarRegras");
      if (button) button.disabled = true;
      const configuracao = {
        escalaNotas: el("academicoEscala").value,
        mediaMinima: el("academicoMediaMinima").value,
        frequencia: el("academicoFreq").value,
        limiteFaltas: el("academicoLimite").value,
        criteriosRecuperacao: el("academicoRec").value,
        campos: el("academicoCampos").value.split("\n").map((value) => value.trim()).filter(Boolean)
      };
      try {
        const response = await Auth.apiCall("/api/academico/configuracao", { method: "PUT", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ configuracao }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso === false) throw new Error(data.erro || "Não foi possível salvar as regras.");
        show("academicoCfgMsg", "Regras salvas com sucesso.");
      } catch (error) { show("academicoCfgMsg", error.message || "Erro ao salvar as regras."); }
      finally { if (button) button.disabled = false; }
    });

    regForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = el("academicoRegistrar");
      if (button) button.disabled = true;
      const body = {
        nome_aluno: el("academicoNome").value.trim(),
        disciplina: el("academicoDisc").value.trim(),
        categoria: el("academicoTipo").value.trim(),
        descricao: el("academicoDesc").value.trim(),
        valor: el("academicoValor").value,
        valor_maximo: el("academicoMax").value,
        periodo: el("academicoPeriodo").value.trim(),
        data_registro: el("academicoData").value,
        observacao: el("academicoObs").value.trim()
      };
      try {
        const response = await Auth.apiCall("/api/academico/registros", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso === false) throw new Error(data.erro || "Não foi possível registrar o dado acadêmico.");
        show("academicoRegMsg", "Registro salvo com sucesso.");
        regForm.reset();
      } catch (error) { show("academicoRegMsg", error.message || "Erro ao registrar o dado acadêmico."); }
      finally { if (button) button.disabled = false; }
    });

    carregarRegras();
  }

  function initAdminSettings() {
    const panel = document.getElementById("panel-administracao");
    if (!panel || !currentUser || currentUser.tipo !== "adm") return;
    const body = document.getElementById("adminUsuariosTabela");
    const status = document.getElementById("adminUsuariosStatus");
    const button = document.getElementById("btnAtualizarUsuarios");
    const roleLabels = { adm: "Administrador", professor: "Professor", aluno: "Aluno" };

    async function carregarUsuarios() {
      if (button) button.disabled = true;
      if (status) status.textContent = "Consultando usuários no servidor...";
      if (body) body.innerHTML = '<tr><td colspan="4">Carregando...</td></tr>';
      try {
        const response = await fetch("/api/admin/usuarios", { credentials: "same-origin", headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true || !Array.isArray(data.usuarios)) {
          throw new Error(data.erro || "Não foi possível consultar a lista.");
        }
        body.innerHTML = data.usuarios.map((user) => {
          const safe = (value) => escapeHtml(value == null ? "" : value);
          const role = roleLabels[user.role] || user.role || "—";
          return '<tr><td>' + safe(user.nome) + '</td><td>' + safe(user.email) + '</td><td>' + safe(role) + '</td><td><span class="admin-config-status ' + (user.ativo ? "ativo" : "inativo") + '">' + (user.ativo ? "Ativo" : "Inativo") + '</span></td></tr>';
        }).join("") || '<tr><td colspan="4">Nenhum usuário encontrado.</td></tr>';
        if (status) status.textContent = data.usuarios.length + " usuário(s) carregado(s) do backend.";
      } catch (error) {
        if (body) body.innerHTML = '<tr><td colspan="4">Lista indisponível.</td></tr>';
        if (status) status.textContent = error.message || "Erro ao carregar usuários.";
      } finally {
        if (button) button.disabled = false;
      }
    }
    button?.addEventListener("click", carregarUsuarios);
    carregarUsuarios();
  }

  function initProfileFallback() {
    const form = document.getElementById("formPerfil");
    const name = document.getElementById("perfilNome");
    const email = document.getElementById("perfilEmail");
    const role = document.getElementById("perfilRole");
    const turma = document.getElementById("perfilTurma");
    const saveButton = document.getElementById("btnSalvarPerfil");

    if (name) name.value = currentUser?.nome || "";
    if (email) {
      email.value = currentUser?.email || "";
      email.readOnly = true;
      email.title = "E-mail institucional usado no login; alteração somente pela administração.";
    }
    if (turma) {
      turma.disabled = true;
      turma.title = "O vínculo de turma é definido pela administração.";
    }
    if (role) {
      const labels = { aluno: "Aluno", professor: "Professor", adm: "Administrador" };
      role.value = labels[currentUser?.tipo] || currentUser?.tipo || "";
    }

    if (!form || !name) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saveButton?.disabled) return;
      const nome = name.value.trim().replace(/\s+/g, " ");
      if (nome.length < 2 || nome.length > 120) {
        showStatus("Informe um nome entre 2 e 120 caracteres.", "error");
        name.focus();
        return;
      }

      if (saveButton) saveButton.disabled = true;
      const text = saveButton?.querySelector(".btn-text");
      const loading = saveButton?.querySelector(".btn-loading");
      if (text) text.hidden = true;
      if (loading) loading.hidden = false;

      try {
        const response = await Auth.apiCall("/api/perfil", {
          method: "PUT",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ nome })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso !== true) {
          throw new Error(data.erro || "Não foi possível salvar o perfil.");
        }
        if (currentUser) currentUser.nome = data.usuario?.nome || nome;
        name.value = data.usuario?.nome || nome;
        updateSidebarUser();
        showStatus(data.mensagem || "Nome atualizado com sucesso.", "success");
      } catch (error) {
        showStatus(error.message || "Erro ao salvar o perfil.", "error");
      } finally {
        if (saveButton) saveButton.disabled = false;
        if (text) text.hidden = false;
        if (loading) loading.hidden = true;
      }
    });
  }

  window.Config = {
    init,
    switchTab,
    getPreferences: () => ({ ...preferences }),
    getAllergens: () => [...selectedAllergens],
    sendTestNotification
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
