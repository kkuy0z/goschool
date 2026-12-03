(function () {
  "use strict";

  const css = `
    .gs-notification-bell{position:relative;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;flex:0 0 44px;border:1px solid var(--gs-border,#dbe3ec);border-radius:14px;background:var(--gs-card,#fff);color:var(--gs-text,#24364b);cursor:pointer;transition:background .18s,border-color .18s}
    .gs-notification-bell:hover{background:var(--gs-surface,#f1f5f9);border-color:var(--gs-primary,#2563eb)}
    .gs-notification-count{position:absolute;top:3px;right:3px;min-width:17px;height:17px;padding:0 4px;display:grid;place-items:center;border-radius:999px;background:#dc2626;color:#fff;font:700 10px/1 system-ui}
    .gs-notification-count[hidden]{display:none}
    .gs-notification-wrap{position:relative;display:inline-flex}
    .gs-notification-panel{position:absolute;z-index:1000;top:calc(100% + 10px);right:0;width:min(430px,calc(100vw - 28px));max-height:min(590px,78vh);overflow:hidden;display:flex;flex-direction:column;padding:0;border:1px solid var(--gs-border,#dbe3ec);border-radius:16px;background:var(--gs-card,#fff);color:var(--gs-text,#24364b);box-shadow:0 18px 48px #0f172a2b}
    .gs-notification-panel[hidden]{display:none}
    .gs-notification-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px 12px;border-bottom:1px solid var(--gs-border,#dbe3ec)}
    .gs-notification-title{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700}
    .gs-notification-total{padding:3px 8px;border-radius:999px;background:var(--gs-primary,#2563eb);color:#fff;font-size:10px;font-weight:700}
    .gs-notification-head button,.gs-notification-tabs button,.gs-notification-action{border:0;background:transparent;color:var(--gs-primary,#2563eb);cursor:pointer;font:inherit}
    .gs-notification-head button{font-size:12px;font-weight:600}
    .gs-notification-tabs{display:flex;gap:18px;padding:0 18px;border-bottom:1px solid var(--gs-border,#dbe3ec)}
    .gs-notification-tabs button{position:relative;padding:12px 0;color:var(--gs-muted,var(--gs-text,#24364b));font-size:12px;font-weight:600;opacity:.72}
    .gs-notification-tabs button[aria-selected=true]{color:var(--gs-primary,#2563eb);opacity:1}
    .gs-notification-tabs button[aria-selected=true]:after{position:absolute;right:0;bottom:-1px;left:0;height:2px;background:var(--gs-primary,#2563eb);content:""}
    .gs-notification-list{overflow:auto;min-height:90px}
    .gs-notification-section-label{padding:12px 18px 7px;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.62}
    .gs-notification-item{display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:10px;align-items:start;padding:13px 16px;border-bottom:1px solid var(--gs-border,#e2e8f0)}
    .gs-notification-item.unread{background:color-mix(in srgb,var(--gs-primary,#2563eb) 5%,transparent)}
    .gs-notification-icon{width:28px;height:28px;display:grid;place-items:center;border-radius:9px;background:var(--gs-surface,#f1f5f9);color:var(--gs-primary,#2563eb);font-size:14px}
    .gs-notification-copy{min-width:0}
    .gs-notification-copy strong{display:block;margin:1px 0 4px;font-size:12px;font-weight:700}
    .gs-notification-copy p{margin:0;font-size:12px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;opacity:.82}
    .gs-notification-copy time{display:block;margin-top:6px;font-size:10px;opacity:.6}
    .gs-notification-action{align-self:center;padding:5px 0;font-size:10px;font-weight:700;white-space:nowrap}
    .gs-notification-action:disabled{opacity:.45;cursor:wait}
    .gs-notification-empty,.gs-notification-error{padding:28px 16px;text-align:center;font-size:12px;opacity:.72}
    .gs-notification-footer{padding:11px 16px;text-align:center;border-top:1px solid var(--gs-border,#dbe3ec)}
    .gs-notification-footer button{border:0;background:transparent;color:var(--gs-primary,#2563eb);font-family:inherit;font-size:11px;font-weight:600;cursor:pointer}
    @media(max-width:600px){.gs-notification-bell{width:40px;height:40px;flex-basis:40px}.gs-notification-panel{position:fixed;top:72px;right:12px;width:min(430px,calc(100vw - 24px));max-height:calc(100vh - 90px)}}
  `;

  if (!document.getElementById("gs-notification-center-style")) {
    const style = document.createElement("style");
    style.id = "gs-notification-center-style";
    style.textContent = css;
    document.head.appendChild(style);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("notificationsBtn");
    if (!button || !window.Auth) return;

    const wrap = document.createElement("div");
    wrap.className = "gs-notification-wrap";
    button.parentNode.insertBefore(wrap, button);
    wrap.appendChild(button);

    const panel = document.createElement("section");
    panel.className = "gs-notification-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", "Central de notificações");
    panel.innerHTML = `
      <header class="gs-notification-head">
        <div class="gs-notification-title">Suas notificações <span class="gs-notification-total" id="gsNotificationTotal">0 novas</span></div>
        <button type="button" data-read-all>Marcar todas como lidas</button>
      </header>
      <nav class="gs-notification-tabs" aria-label="Filtrar notificações">
        <button type="button" data-filter="all" aria-selected="true">Todas</button>
        <button type="button" data-filter="unread" aria-selected="false">Não lidas</button>
        <button type="button" data-filter="read" aria-selected="false">Já lidas</button>
      </nav>
      <div class="gs-notification-list"><div class="gs-notification-empty">Carregando notificações…</div></div>
      <footer class="gs-notification-footer"><button type="button" data-refresh>Atualizar notificações</button></footer>
    `;
    wrap.appendChild(panel);

    const list = panel.querySelector(".gs-notification-list");
    const badge = document.getElementById("notificationCount");
    const total = panel.querySelector("#gsNotificationTotal");
    let items = [];
    let filter = "all";
    let loading = false;

    const dateText = value => {
      if (!value) return "";
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    };

    const isRead = item => Boolean(item.lida_em);
    const endpointFor = item => item.origem === "academico"
      ? "/api/academico/notificacoes/" + encodeURIComponent(item.id) + "/lida"
      : "/api/notificacoes/" + encodeURIComponent(item.id) + "/lida";

    function updateCount() {
      const unread = items.filter(item => !isRead(item)).length;
      badge.hidden = !unread;
      badge.textContent = unread > 99 ? "99+" : String(unread);
      total.textContent = unread + (unread === 1 ? " nova" : " novas");
    }

    function render() {
      updateCount();
      list.replaceChildren();
      const visible = items.filter(item => filter === "all" || (filter === "unread" ? !isRead(item) : isRead(item)));
      if (!visible.length) {
        const empty = document.createElement("div");
        empty.className = "gs-notification-empty";
        empty.textContent = filter === "unread" ? "Você não tem notificações novas." : filter === "read" ? "Ainda não há notificações lidas." : "Nenhuma notificação por aqui.";
        list.append(empty);
        return;
      }

      const unreadItems = visible.filter(item => !isRead(item));
      const readItems = visible.filter(item => isRead(item));
      const appendSection = (label, sectionItems) => {
        if (!sectionItems.length) return;
        const heading = document.createElement("div");
        heading.className = "gs-notification-section-label";
        heading.textContent = label;
        list.append(heading);

        sectionItems.forEach(item => {
          const row = document.createElement("article");
          row.className = "gs-notification-item" + (!isRead(item) ? " unread" : "");
          const icon = document.createElement("span");
          icon.className = "gs-notification-icon";
          icon.textContent = item.tipo === "risco_recuperacao" ? "!" : item.origem === "academico" ? "▤" : "●";

          const copy = document.createElement("div");
          copy.className = "gs-notification-copy";
          const title = document.createElement("strong");
          title.textContent = item.titulo || "Notificação";
          const body = document.createElement("p");
          body.textContent = item.mensagem || "";
          copy.append(title, body);
          if (item.criado_em) {
            const time = document.createElement("time");
            time.textContent = dateText(item.criado_em);
            copy.append(time);
          }

          row.append(icon, copy);
          if (!isRead(item)) {
            const read = document.createElement("button");
            read.type = "button";
            read.className = "gs-notification-action";
            read.textContent = "Marcar como lida";
            read.addEventListener("click", () => markRead(item, read));
            row.append(read);
          }
          list.append(row);
        });
      };

      appendSection("Novas", unreadItems);
      appendSection("Anteriores", readItems);
    }

    async function markRead(item, actionButton) {
      if (actionButton) actionButton.disabled = true;
      try {
        const response = await Auth.apiCall(endpointFor(item), {
          method: "PATCH",
          headers: { Accept: "application/json", "X-CSRF-Token": Auth.getCsrfToken?.() || "" }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso === false) throw new Error(data.erro || "Não foi possível atualizar a notificação.");
        item.lida_em = new Date().toISOString();
        render();
      } catch (error) {
        if (actionButton) {
          actionButton.disabled = false;
          actionButton.textContent = "Tentar novamente";
          actionButton.title = error.message;
        }
      }
    }

    async function markAllRead() {
      const unread = items.filter(item => !isRead(item));
      if (!unread.length) return;
      const action = panel.querySelector("[data-read-all]");
      action.disabled = true;
      for (const item of unread) await markRead(item);
      action.disabled = false;
    }

    async function load() {
      if (loading) return;
      loading = true;
      list.innerHTML = '<div class="gs-notification-empty">Carregando notificações…</div>';
      try {
        const response = await Auth.apiCall("/api/notificacoes", { headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.sucesso === false) throw new Error(data.erro || "Não foi possível carregar as notificações.");
        items = Array.isArray(data.notificacoes) ? data.notificacoes : [];
        try {
          const user = await Auth.getCurrentUser();
          if ((user?.tipo || user?.role) === "aluno") {
            const academic = await Auth.apiCall("/api/academico/painel-aluno", { headers: { Accept: "application/json" } });
            if (academic.ok) {
              const payload = await academic.json().catch(() => ({}));
              const extra = Array.isArray(payload.notificacoes) ? payload.notificacoes : [];
              items.push(...extra.map(item => ({
                ...item,
                origem: "academico",
                titulo: item.titulo || "Aviso acadêmico",
                mensagem: [item.disciplina, item.mensagem, item.professor].filter(Boolean).join(" • ")
              })));
            }
          }
        } catch (_) {}
        render();
      } catch (error) {
        list.innerHTML = "";
        const message = document.createElement("div");
        message.className = "gs-notification-error";
        message.textContent = "Não foi possível carregar as notificações. Tente novamente.";
        list.append(message);
      } finally {
        loading = false;
      }
    }

    panel.querySelectorAll("[data-filter]").forEach(tab => {
      tab.addEventListener("click", () => {
        filter = tab.dataset.filter;
        panel.querySelectorAll("[data-filter]").forEach(item => item.setAttribute("aria-selected", String(item === tab)));
        render();
      });
    });
    panel.querySelector("[data-read-all]").addEventListener("click", markAllRead);
    panel.querySelector("[data-refresh]").addEventListener("click", load);
    button.addEventListener("click", async () => {
      const open = panel.hidden;
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      if (open) await load();
    });
    document.addEventListener("click", event => {
      if (!wrap.contains(event.target)) {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
      }
    });
    load();

    // Atualiza o contador e os avisos sem exigir que a pessoa recarregue a página.
    window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 60000);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") load();
    });
  });
})();
