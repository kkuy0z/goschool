(() => {
  "use strict";
  const link = document.getElementById("nav-plataforma");
  if (!link) return;
  fetch("/api/admin/plataforma/escolas/dashboard", { credentials:"include", cache:"no-store" })
    .then((response) => { if (response.ok) link.style.display = "flex"; })
    .catch(() => {});
})();
