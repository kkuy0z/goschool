/* GoSchool — carregamento global com rede de conexões escolares */
(() => {
  "use strict";

  if (window.GoSchoolLoading) return;

  let root;
  let titleNode;
  let messageNode;
  let percentNode;
  let fillNode;
  let trackNode;
  let progressTimer = null;
  let navigationTimer = null;
  let visible = false;

  const stages = [
    { label: "Alunos", message: "Conectando os dados dos alunos..." },
    { label: "Professores", message: "Organizando professores e equipes..." },
    { label: "Turmas", message: "Preparando turmas e horários..." },
    { label: "Notas", message: "Reunindo notas e avaliações..." },
    { label: "Frequência", message: "Atualizando informações de frequência..." },
    { label: "Cardápio", message: "Consultando o ambiente de alimentação..." },
    { label: "Secretaria", message: "Organizando os serviços da secretaria..." },
    { label: "Comunicados", message: "Sincronizando avisos e comunicados..." }
  ];

  function build() {
    if (root) return;
    root = document.createElement("div");
    root.id = "goschool-transition";
    root.setAttribute("role", "status");
    root.setAttribute("aria-live", "polite");
    root.setAttribute("aria-label", "Carregando GoSchool");
    root.innerHTML = `
      <section class="goschool-loader-card" aria-label="Carregamento do GoSchool">
        <header class="goschool-loader-brand">
          <img class="goschool-loader-logo" src="/logo-simplificada.png" alt="Logo GoSchool">
          <div class="goschool-loader-wordmark">
            <strong>GoSchool</strong>
            <span>GESTÃO ESCOLAR INTEGRADA</span>
          </div>
        </header>

        <div class="goschool-network-wrap" aria-label="Rede de áreas que compõem a escola">
          <svg class="goschool-network" viewBox="0 0 640 370" role="img" aria-label="Rede conectando alunos, professores, turmas, notas, frequência, cardápio, secretaria e comunicados">
            <defs>
              <linearGradient id="gs-network-line" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#1688bd"/>
                <stop offset="1" stop-color="#e8ad35"/>
              </linearGradient>
              <filter id="gs-network-glow" x="-100%" y="-100%" width="300%" height="300%">
                <feGaussianBlur stdDeviation="3" result="blur"/>
                <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>
            <g class="network-links">
              <path d="M320 185 L320 42 M320 185 L500 105 M320 185 L540 185 M320 185 L500 270 M320 185 L320 330 M320 185 L140 270 M320 185 L100 185 M320 185 L140 105"/>
              <path class="network-orbit-line" d="M320 42 L500 105 L540 185 L500 270 L320 330 L140 270 L100 185 L140 105 Z"/>
            </g>
            <g class="network-nodes">
              <g class="network-node" data-node="0" transform="translate(320 42)"><circle r="17"/><text y="39">Alunos</text></g>
              <g class="network-node" data-node="1" transform="translate(500 105)"><circle r="17"/><text y="39">Professores</text></g>
              <g class="network-node" data-node="2" transform="translate(540 185)"><circle r="17"/><text y="39">Turmas</text></g>
              <g class="network-node" data-node="3" transform="translate(500 270)"><circle r="17"/><text y="39">Notas</text></g>
              <g class="network-node" data-node="4" transform="translate(320 330)"><circle r="17"/><text y="31">Frequência</text></g>
              <g class="network-node" data-node="5" transform="translate(140 270)"><circle r="17"/><text y="39">Cardápio</text></g>
              <g class="network-node" data-node="6" transform="translate(100 185)"><circle r="17"/><text y="39">Secretaria</text></g>
              <g class="network-node" data-node="7" transform="translate(140 105)"><circle r="17"/><text y="39">Comunicados</text></g>
            </g>
          </svg>
          <div class="goschool-network-core" aria-hidden="true">
            <span class="core-ring"></span>
            <img src="/logo-simplificada.png" alt="">
          </div>
        </div>

        <p class="goschool-loader-eyebrow" data-loader-eyebrow>AMBIENTE DE APRENDIZAGEM</p>
        <h1 class="goschool-loader-title" data-loader-title>Conectando sua escola</h1>
        <p class="goschool-loader-message" data-loader-message>Integrando as áreas que fazem parte do dia a dia escolar.</p>
        <div class="goschool-loader-progress-head">
          <span data-loader-stage>Iniciando conexões</span>
          <span class="goschool-loader-percent" data-loader-percent>0%</span>
        </div>
        <div class="goschool-loader-track" role="progressbar" aria-label="Progresso do carregamento" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-loader-track>
          <div class="goschool-loader-fill" data-loader-fill></div>
        </div>
        <p class="goschool-loader-foot">Tudo conectado em um só lugar</p>
      </section>`;
    document.body.appendChild(root);
    titleNode = root.querySelector("[data-loader-title]");
    messageNode = root.querySelector("[data-loader-message]");
    percentNode = root.querySelector("[data-loader-percent]");
    fillNode = root.querySelector("[data-loader-fill]");
    trackNode = root.querySelector("[data-loader-track]");
  }

  function setProgress(value) {
    const progress = Math.max(0, Math.min(100, Math.round(value)));
    if (!root) return;
    percentNode.textContent = progress + "%";
    fillNode.style.width = progress + "%";
    trackNode.setAttribute("aria-valuenow", String(progress));

    const activeCount = Math.min(stages.length, Math.floor(progress / 12.5));
    root.querySelectorAll(".network-node").forEach((node, index) => {
      node.classList.toggle("is-active", index < activeCount);
      node.classList.toggle("is-current", index === Math.min(stages.length - 1, activeCount));
    });
    const stage = stages[Math.min(stages.length - 1, Math.floor(progress / 12.5))];
    const stageNode = root.querySelector("[data-loader-stage]");
    if (stageNode) stageNode.textContent = progress >= 99 ? "Conexões concluídas" : stage.label;
    if (progress < 99 && !root.dataset.customMessage) {
      messageNode.textContent = stage.message;
    }
  }

  function show(options = {}) {
    if (!document.body) return;
    build();
    window.clearTimeout(navigationTimer);
    window.clearInterval(progressTimer);
    visible = true;
    root.dataset.customMessage = options.message ? "true" : "";
    titleNode.textContent = options.title || "Conectando sua escola";
    messageNode.textContent = options.message || "Integrando as áreas que fazem parte do dia a dia escolar.";
    root.querySelector("[data-loader-eyebrow]").textContent = options.eyebrow || "AMBIENTE DE APRENDIZAGEM";
    root.classList.add("is-visible");
    document.documentElement.setAttribute("data-goschool-loading", "true");
    setProgress(2);

    const started = Date.now();
    const duration = 5200;
    progressTimer = window.setInterval(() => {
      const elapsed = Date.now() - started;
      const ratio = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - ratio, 2);
      setProgress(2 + 98 * eased);
      if (ratio >= 1) window.clearInterval(progressTimer);
    }, 50);
  }

  function hide() {
    if (!root) return;
    window.clearInterval(progressTimer);
    visible = false;
    root.classList.remove("is-visible");
    document.documentElement.removeAttribute("data-goschool-loading");
  }

  function navigate(url) {
    if (navigationTimer) return;
    show({ title: "Abrindo nova página", message: "Conectando as informações para a próxima etapa...", eyebrow: "TRANSIÇÃO DE PÁGINA" });
    navigationTimer = window.setTimeout(() => window.location.assign(url), 180);
  }

  window.GoSchoolLoading = { show, hide, navigate };

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.hasAttribute("data-no-loading") || link.classList.contains("login-back") || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const rawHref = link.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(rawHref)) return;
    let destination;
    try { destination = new URL(rawHref, window.location.href); } catch { return; }
    if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
    event.preventDefault();
    navigate(destination.href);
  }, true);

  // Não exibir o overlay em beforeunload: esse evento também ocorre
  // ao usar Voltar/Avançar do navegador e pode deixar a tela presa no histórico.

  // Ao voltar pelo histórico, o navegador pode restaurar a página do BFCache.
  // O overlay não deve permanecer visível nessa restauração nem no histórico normal.
  window.addEventListener("pagehide", () => {
    window.clearTimeout(navigationTimer);
    navigationTimer = null;
    hide();
  });

  window.addEventListener("pageshow", () => {
    window.clearTimeout(navigationTimer);
    navigationTimer = null;
    hide();
  });

  window.addEventListener("popstate", () => {
    window.clearTimeout(navigationTimer);
    navigationTimer = null;
    hide();
  });
})();