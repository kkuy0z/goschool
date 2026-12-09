(() => {
  "use strict";

  const currentPath = window.location.pathname;
  const pages = new Set([
    "/perfis/administrador/adm.html",
    "/perfis/administrador/escola.html",
    "/perfis/administrador/escola-configuracoes.html",
    "/perfis/administrador/usuarios.html",
    "/perfis/administrador/desperdicio.html",
    "/perfis/administrador/privacidade-admin.html",
    "/perfis/administrador/academico-admin.html",
    "/perfis/administrador/academico-vinculos.html",
  ]);

  if (!pages.has(currentPath)) return;

  const items = [
    { href: "/perfis/administrador/adm.html", icon: "▦", label: "Dashboard", group: null },
    { href: "/perfis/administrador/escola.html", icon: "⌂", label: "Minha escola", group: "Administração" },
    { href: "/perfis/administrador/escola-configuracoes.html", icon: "⚙", label: "Configuração da escola", group: "Administração" },
    { href: "/perfis/administrador/usuarios.html", icon: "♙", label: "Usuários", group: "Pessoas" },
    { href: "/perfis/compartilhado/cadastro.html", icon: "＋", label: "Cadastro institucional", group: "Pessoas" },
    { href: "/perfis/administrador/turmas.html", icon: "▤", label: "Turmas", group: "Acadêmico" },
    { href: "/perfis/administrador/academico-admin.html", icon: "▥", label: "Configuração acadêmica", group: "Acadêmico" },
    { href: "/perfis/administrador/academico-vinculos.html", icon: "⇄", label: "Vínculos de professores", group: "Acadêmico" },
    { href: "/perfis/compartilhado/cardapio.html", icon: "☷", label: "Cardápio", group: "Alimentação" },
    { href: "/perfis/administrador/estoque.html", icon: "▣", label: "Estoque", group: "Alimentação" },
    { href: "/perfis/administrador/desperdicio.html", icon: "♻", label: "Desperdício", group: "Alimentação" },
    { href: "/perfis/compartilhado/reservas.html", icon: "▣", label: "Reservas", group: "Espaços" },
    { href: "/perfis/administrador/privacidade-admin.html", icon: "⚖", label: "Privacidade e LGPD", group: "Administração" },
    { href: "/perfis/compartilhado/config.html", icon: "⚙", label: "Configurações", group: "Administração" }
  ];

  const makeLink = item => {
    const link = document.createElement("a");
    link.href = item.href;
    link.className = "menu-item";
    link.dataset.adminNavLink = item.href;
    if (item.href === currentPath) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    }
    const icon = document.createElement("span");
    icon.className = "admin-nav-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = item.icon;
    const label = document.createElement("span");
    label.textContent = item.label;
    link.append(icon, label);
    return link;
  };

  const build = () => {
    const sidebar = document.querySelector(".sidebar, .admin-shared-sidebar");
    const menu = sidebar?.querySelector(".menu");
    if (!menu || menu.dataset.grouped === "true") return;

    menu.dataset.grouped = "true";
    menu.replaceChildren();

    const dashboard = items.find(item => !item.group);
    menu.append(makeLink(dashboard));

    const groupNames = ["Pessoas", "Acadêmico", "Alimentação", "Espaços", "Administração"];
    groupNames.forEach((name, index) => {
      const groupItems = items.filter(item => item.group === name);
      const isActive = groupItems.some(item => item.href === currentPath);
      const section = document.createElement("section");
      section.className = "admin-nav-group" + (isActive ? " is-active" : "");

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "admin-nav-group-trigger";
      trigger.setAttribute("aria-expanded", String(isActive));
      trigger.setAttribute("aria-controls", "admin-nav-group-" + index);

      const title = document.createElement("span");
      title.className = "admin-nav-group-title";
      title.textContent = name;
      const arrow = document.createElement("span");
      arrow.className = "admin-nav-chevron";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "⌄";
      trigger.append(title, arrow);

      const list = document.createElement("div");
      list.className = "admin-nav-group-items";
      list.id = "admin-nav-group-" + index;
      list.hidden = !isActive;
      groupItems.forEach(item => list.append(makeLink(item)));

      trigger.addEventListener("click", () => {
        const willOpen = trigger.getAttribute("aria-expanded") !== "true";
        trigger.setAttribute("aria-expanded", String(willOpen));
        list.hidden = !willOpen;
        section.classList.toggle("is-open", willOpen);
      });

      section.append(trigger, list);
      menu.append(section);
    });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", build, { once: true });
  } else {
    build();
  }
})();