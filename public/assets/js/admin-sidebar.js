(() => {
  "use strict";
  const links = [
    ["/perfis/administrador/adm.html","▦","Dashboard"],
    ["/perfis/administrador/usuarios.html","♙","Usuários"],
    ["/perfis/compartilhado/cadastro.html","＋","Cadastro institucional"],
    ["/perfis/compartilhado/cardapio.html","☷","Cardápio"],
    ["/perfis/compartilhado/reservas.html","▣","Reservas"],
    ["/perfis/administrador/desperdicio.html","♻","Desperdício"],
    ["/perfis/administrador/turmas.html","▤","Turmas"],
    ["/perfis/administrador/estoque.html","▣","Estoque"],
    ["/perfis/administrador/ded-importar.html","⇧","Importar do DED"],
    ["/perfis/administrador/academico-professor.html","▦","Área acadêmica"],
    ["/perfis/administrador/academico-admin.html","⚙","Configuração acadêmica"],
    ["/perfis/administrador/academico-vinculos.html","⇄","Vínculos de professores"],
    ["/perfis/compartilhado/config.html","⚙","Configurações"]
  ];
  const path = location.pathname;
  // A sidebar administrativa é exibida apenas nas páginas que usam este layout.
  const paginasComSidebar = [
    "/perfis/administrador/adm.html",
    "/perfis/administrador/usuarios.html",
    "/perfis/administrador/desperdicio.html",
    "/perfis/administrador/turmas.html",
    "/perfis/administrador/estoque.html",
    "/perfis/administrador/academico-admin.html",
    "/perfis/administrador/academico-professor.html",
    "/perfis/administrador/academico-vinculos.html",
    "/perfis/administrador/ded-importar.html",
    "/perfis/compartilhado/reservas.html"
  ];
  if (!paginasComSidebar.includes(path)) return;
  const isReservations = path === "/perfis/compartilhado/reservas.html";
  const mount = () => {
    if (document.querySelector(".admin-shared-sidebar")) return;
    document.body.classList.add("admin-sidebar-enabled");
    const active = links.find(([href]) => href === path)?.[0];
    const sidebar = document.createElement("aside");
    sidebar.className = "admin-shared-sidebar";
    sidebar.id = "sidebar";
    sidebar.setAttribute("aria-label","Navegação principal");
    sidebar.innerHTML = '<div class="logo"><a href="/perfis/administrador/adm.html" aria-label="GoSchool - início do painel"><img src="/logo-simplificada.png" alt="GoSchool"></a></div><nav class="menu">' +
      links.map(([href,icon,label]) => '<a href="'+href+'" class="menu-item'+(href===active?' active':'')+'"'+(href===active?' aria-current="page"':'')+'><span aria-hidden="true">'+icon+'</span><span>'+label+'</span></a>').join("") +
      '</nav><div class="sidebar-bottom"><div class="usuario"><div class="usuario-icon" aria-hidden="true">♙</div><span id="adminSidebarUser">Administrador</span></div><button id="adminSidebarLogout" class="sair" type="button"><span aria-hidden="true">↪</span><span>Sair</span></button></div>';
    document.body.prepend(sidebar);
    const overlay=document.createElement("div");overlay.className="admin-sidebar-overlay";overlay.id="sidebarOverlay";overlay.hidden=true;document.body.append(overlay);
    let toggle=document.getElementById("hamburgerBtn");
    if(!toggle){toggle=document.createElement("button");toggle.type="button";toggle.id="hamburgerBtn";toggle.className="admin-sidebar-toggle";toggle.setAttribute("aria-label","Abrir menu");toggle.setAttribute("aria-expanded","false");toggle.setAttribute("aria-controls","sidebar");toggle.textContent="☰";document.body.append(toggle);}
    const close=()=>{sidebar.classList.remove("open");overlay.hidden=true;document.body.classList.remove("menu-open");toggle.setAttribute("aria-expanded","false");toggle.setAttribute("aria-label","Abrir menu");};
    toggle.addEventListener("click",()=>{const open=!sidebar.classList.contains("open");sidebar.classList.toggle("open",open);overlay.hidden=!open;document.body.classList.toggle("menu-open",open);toggle.setAttribute("aria-expanded",String(open));toggle.setAttribute("aria-label",open?"Fechar menu":"Abrir menu");});
    overlay.addEventListener("click",close);
    sidebar.querySelectorAll(".menu-item").forEach(a=>a.addEventListener("click",()=>{if(innerWidth<=760)close();}));
    document.getElementById("adminSidebarLogout").addEventListener("click",()=>{if(window.Auth?.logout)Auth.logout();else location.href="/perfis/compartilhado/login.html";});
    if(window.Auth?.verifySession){Auth.verifySession().then(user=>{const el=document.getElementById("adminSidebarUser");if(el&&user?.nome)el.textContent=user.nome;}).catch(()=>{});}
    window.addEventListener("resize",()=>{if(innerWidth>760)close();});
  };
  if(isReservations){
    const previous=window.addEventListener;
    const check=()=>{if(window.Auth?.verifySession)Auth.verifySession().then(u=>{if(u?.tipo==="adm"||u?.role==="adm")mount();}).catch(()=>{});};
    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",check,{once:true});else check();
  } else if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",mount,{once:true}); else mount();
})();