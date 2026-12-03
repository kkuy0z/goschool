(() => {
  "use strict";

  if (!("serviceWorker" in navigator)) return;

  let deferredInstallPrompt = null;
  let installBanner = null;

  function removeInstallBanner() {
    installBanner?.remove();
    installBanner = null;
  }

  function showInstallBanner() {
    if (installBanner || !deferredInstallPrompt) return;

    const style = document.createElement("style");
    style.id = "goschool-pwa-install-style";
    style.textContent = `
      .goschool-pwa-install {
        position: fixed;
        z-index: 9999;
        right: 20px;
        bottom: 20px;
        display: flex;
        align-items: center;
        gap: 14px;
        width: min(440px, calc(100vw - 32px));
        padding: 16px;
        color: #f8fafc;
        background: #172b45;
        border: 1px solid #36516f;
        border-radius: 16px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, .28);
        font: 14px/1.45 system-ui, sans-serif;
      }
      .goschool-pwa-install__copy { flex: 1; min-width: 0; }
      .goschool-pwa-install__copy strong { display: block; margin-bottom: 3px; }
      .goschool-pwa-install__actions { display: flex; gap: 8px; }
      .goschool-pwa-install button {
        min-height: 38px;
        padding: 8px 12px;
        border: 0;
        border-radius: 9px;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }
      .goschool-pwa-install__confirm { color: #10243b; background: #7dd3fc; }
      .goschool-pwa-install__dismiss { color: #e2e8f0; background: #334155; }
      @media (max-width: 520px) {
        .goschool-pwa-install { right: 12px; bottom: 12px; width: calc(100vw - 24px); flex-wrap: wrap; }
        .goschool-pwa-install__actions { width: 100%; }
        .goschool-pwa-install__actions button { flex: 1; }
      }
    `;
    document.head.appendChild(style);

    const banner = document.createElement("section");
    banner.className = "goschool-pwa-install";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Instalação do GoSchool");
    banner.innerHTML = `
      <div class="goschool-pwa-install__copy">
        <strong>Tenha o GoSchool no seu dispositivo</strong>
        Acesse a plataforma como um aplicativo, direto da tela inicial.
      </div>
      <div class="goschool-pwa-install__actions">
        <button class="goschool-pwa-install__confirm" type="button">Instalar</button>
        <button class="goschool-pwa-install__dismiss" type="button" aria-label="Dispensar instalação">Agora não</button>
      </div>
    `;

    banner.querySelector(".goschool-pwa-install__confirm").addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      await promptEvent.prompt();
      await promptEvent.userChoice;
      removeInstallBanner();
    });

    banner.querySelector(".goschool-pwa-install__dismiss").addEventListener("click", () => {
      deferredInstallPrompt = null;
      removeInstallBanner();
    });

    document.body.appendChild(banner);
    installBanner = banner;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showInstallBanner();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    removeInstallBanner();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" })
      .catch((error) => console.error("[PWA] Não foi possível registrar o service worker:", error));
  });
})();
