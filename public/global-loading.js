(() => {
  "use strict";

  if (window.__goSchoolLoadingInstalled) return;
  window.__goSchoolLoadingInstalled = true;

  const style = document.createElement("style");
  style.textContent = `
    #gs-data-loader {
      position: fixed;
      z-index: 99999;
      top: 18px;
      left: 50%;
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 206px;
      padding: 11px 16px;
      border: 1px solid rgba(14, 143, 199, .22);
      border-radius: 16px;
      background: rgba(255, 255, 255, .94);
      box-shadow: 0 12px 36px rgba(11, 35, 65, .16);
      color: #0b2341;
      font: 600 13px/1.3 "Open Sans", system-ui, sans-serif;
      opacity: 0;
      visibility: hidden;
      transform: translate(-50%, -12px) scale(.96);
      transition: opacity .22s ease, transform .22s ease, visibility .22s;
      pointer-events: none;
      backdrop-filter: blur(12px);
    }
    #gs-data-loader.gs-visible {
      opacity: 1;
      visibility: visible;
      transform: translate(-50%, 0) scale(1);
    }
    #gs-data-loader .gs-loader-mark {
      position: relative;
      display: grid;
      width: 34px;
      height: 34px;
      flex: 0 0 34px;
      place-items: center;
      border-radius: 11px;
      background: linear-gradient(145deg, #0b6994, #38b6ff);
      color: #fff;
      font: 800 13px/1 "League Spartan", system-ui, sans-serif;
      letter-spacing: -.7px;
      box-shadow: 0 4px 12px rgba(14, 143, 199, .28);
    }
    #gs-data-loader .gs-loader-mark::after {
      content: "";
      position: absolute;
      inset: -4px;
      border: 2px solid transparent;
      border-top-color: #38b6ff;
      border-right-color: rgba(56, 182, 255, .35);
      border-radius: 14px;
      animation: gs-loader-spin .85s linear infinite;
    }
    #gs-data-loader .gs-loader-copy { display: grid; gap: 2px; }
    #gs-data-loader .gs-loader-title { font-weight: 750; letter-spacing: .01em; }
    #gs-data-loader .gs-loader-subtitle { color: #668097; font-size: 11px; font-weight: 500; }
    #gs-data-loader .gs-loader-dots::after {
      content: "";
      display: inline-block;
      width: 14px;
      text-align: left;
      animation: gs-loader-dots 1.15s steps(4, end) infinite;
    }
    html[data-theme="escuro"] #gs-data-loader {
      background: rgba(15, 23, 42, .94);
      border-color: rgba(56, 189, 248, .28);
      color: #f8fafc;
      box-shadow: 0 12px 36px rgba(0, 0, 0, .36);
    }
    html[data-theme="escuro"] #gs-data-loader .gs-loader-subtitle { color: #94a3b8; }
    @keyframes gs-loader-spin { to { transform: rotate(360deg); } }
    @keyframes gs-loader-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75%,100% { content: "..."; } }
    @media (prefers-reduced-motion: reduce) {
      #gs-data-loader, #gs-data-loader * { animation: none !important; transition: none !important; }
    }
    @media (max-width: 480px) {
      #gs-data-loader { top: 12px; min-width: 190px; padding: 9px 13px; }
    }
  `;
  document.head.appendChild(style);

  const loader = document.createElement("div");
  loader.id = "gs-data-loader";
  loader.setAttribute("role", "status");
  loader.setAttribute("aria-live", "polite");
  loader.innerHTML = '<span class="gs-loader-mark" aria-hidden="true">GS</span><span class="gs-loader-copy"><span class="gs-loader-title">GoSchool</span><span class="gs-loader-subtitle">Atualizando informações<span class="gs-loader-dots"></span></span></span>';
  document.body.appendChild(loader);

  const originalFetch = window.fetch.bind(window);
  let pending = 0;
  let showTimer = null;
  let hideTimer = null;

  function isDashboardDataRequest(input) {
    try {
      const rawUrl = typeof input === "string" ? input : input.url;
      const url = new URL(rawUrl, window.location.href);
      return url.origin === window.location.origin && /\/api(?:\/|\?|$)/i.test(url.pathname + url.search);
    } catch (_) {
      return false;
    }
  }

  window.fetch = function (...args) {
    if (!isDashboardDataRequest(args[0])) return originalFetch(...args);

    pending++;
    clearTimeout(hideTimer);
    if (!loader.classList.contains("gs-visible") && !showTimer) {
      showTimer = setTimeout(() => {
        showTimer = null;
        if (pending > 0) loader.classList.add("gs-visible");
      }, 180);
    }

    return originalFetch(...args).finally(() => {
      pending = Math.max(0, pending - 1);
      if (pending === 0) {
        clearTimeout(showTimer);
        showTimer = null;
        hideTimer = setTimeout(() => loader.classList.remove("gs-visible"), 220);
      }
    });
  };
})();