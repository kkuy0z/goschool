/* GoSchool — carregamento global entre páginas */
(() => {
  "use strict";

  if (window.GoSchoolLoading) return;

  let root;
  let titleNode;
  let messageNode;
  let percentNode;
  let fillNode;
  let progress = 0;
  let progressTimer = null;
  let navigationTimer = null;
  let visible = false;

  function build() {
    if (root) return;
    root = document.createElement("div");
    root.id = "goschool-transition";
    root.setAttribute("role", "status");
    root.setAttribute("aria-live", "polite");
    root.setAttribute("aria-label", "Carregando GoSchool");
    root.innerHTML = `
      <section class="goschool-loader-card" aria-label="Carregamento do GoSchool">
        <div class="goschool-loader-brand">
          <div class="goschool-loader-emblem" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M4.5 7.5c4.3-1.3 8.1-.6 11.5 2.1v16c-3.4-2.7-7.2-3.4-11.5-2.1v-16Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M27.5 7.5c-4.3-1.3-8.1-.6-11.5 2.1v16c3.4-2.7 7.2-3.4 11.5-2.1v-16Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M16 9.7v16" stroke="currentColor" stroke-width="1.8"/>
              <path d="M8 12.1c1.7-.3 3.3 0 4.8.8M8 16c1.7-.3 3.3 0 4.8.8M24 12.1c-1.7-.3-3.3 0-4.8.8M24 16c-1.7-.3-3.3 0-4.8.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
            </svg>
          </div>
          <div class="goschool-loader-wordmark"><strong>GoSchool</strong><span>GESTÃO ESCOLAR INTEGRADA</span></div>
        </div>
        <div class="goschool-loader-orbit" aria-hidden="true">
          <div class="goschool-loader-book">
            <svg viewBox="0 0 40 40" fill="none">
              <path d="M5 9.5c5.3-1.6 10-.7 15 2.7v19c-5-3.4-9.7-4.3-15-2.7v-19Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
              <path d="M35 9.5c-5.3-1.6-10-.7-15 2.7v19c5-3.4 9.7-4.3 15-2.7v-19Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
              <path d="M20 12.2v19" stroke="currentColor" stroke-width="2"/>
            </svg>
          </div>
        </div>
        <p class="goschool-loader-eyebrow" data-loader-eyebrow>AMBIENTE DE APRENDIZAGEM</p>
        <h1 class="goschool-loader-title" data-loader-title>Preparando seu espaço</h1>
        <p class="goschool-loader-message" data-loader-message>Estamos organizando tudo para você continuar.</p>
        <div class="goschool-loader-progress-head"><span>Carregando recursos</span><span class="goschool-loader-percent" data-loader-percent>0%</span></div>
        <div class="goschool-loader-track" role="progressbar" aria-label="Progresso do carregamento" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-loader-track>
          <div class="goschool-loader-fill" data-loader-fill></div>
        </div>
        <p class="goschool-loader-foot">Conhecimento em movimento</p>
      </section>`;
    document.body.appendChild(root);
    titleNode = root.querySelector("[data-loader-title]");
    messageNode = root.querySelector("[data-loader-message]");
    percentNode = root.querySelector("[data-loader-percent]");
    fillNode = root.querySelector("[data-loader-fill]");
  }

  function setProgress(value) {
    progress = Math.max(0, Math.min(100, Math.round(value)));
    if (!root) return;
    percentNode.textContent = progress + "%";
    fillNode.style.width = progress + "%";
    root.querySelector("[data-loader-track]").setAttribute("aria-valuenow", String(progress));
  }

  function show(options = {}) {
    if (!document.body) return;
    build();
    window.clearTimeout(navigationTimer);
    window.clearInterval(progressTimer);
    visible = true;
    titleNode.textContent = options.title || "Preparando seu espaço";
    messageNode.textContent = options.message || "Estamos organizando tudo para você continuar.";
    root.querySelector("[data-loader-eyebrow]").textContent = options.eyebrow || "AMBIENTE DE APRENDIZAGEM";
    root.classList.add("is-visible");
    document.documentElement.setAttribute("data-goschool-loading", "true");
    setProgress(7);
    const started = Date.now();
    progressTimer = window.setInterval(() => {
      const elapsed = Date.now() - started;
      const next = Math.min(92, 7 + (85 * (1 - Math.exp(-elapsed / 1900))));
      setProgress(next);
      const messages = [
        "Organizando seus materiais e informações...",
        "Preparando os recursos do ambiente escolar...",
        "Quase tudo pronto. Só mais um instante..."
      ];
      const index = Math.min(2, Math.floor(elapsed / 1150));
      if (!options.message) messageNode.textContent = messages[index];
      if (progress >= 92) window.clearInterval(progressTimer);
    }, 100);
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
    show({ title: "Abrindo nova página", message: "Carregando a próxima etapa do GoSchool...", eyebrow: "TRANSIÇÃO DE PÁGINA" });
    navigationTimer = window.setTimeout(() => window.location.assign(url), 180);
  }

  window.GoSchoolLoading = { show, hide, navigate };

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download")) return;
    const rawHref = link.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(rawHref)) return;
    let destination;
    try { destination = new URL(rawHref, window.location.href); } catch { return; }
    if (destination.origin !== window.location.origin) return;
    if (destination.href === window.location.href) return;
    event.preventDefault();
    navigate(destination.href);
  }, true);

  window.addEventListener("beforeunload", () => {
    if (!visible && document.body) {
      show({ title: "Até logo!", message: "Finalizando esta etapa do GoSchool...", eyebrow: "NAVEGAÇÃO SEGURA" });
    }
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) hide();
  });
})();
