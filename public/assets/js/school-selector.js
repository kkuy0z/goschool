(() => {
  "use strict";

  const list = document.getElementById("school-list");
  const status = document.getElementById("status");
  const params = new URLSearchParams(window.location.search);
  const requestedReturn = params.get("return") || "/perfis/compartilhado/inicio.html";
  const returnUrl = requestedReturn.startsWith("/") && !requestedReturn.startsWith("//")
    ? requestedReturn
    : "/perfis/compartilhado/inicio.html";

  function roleLabel(role) {
    return ({
      admin_escolar: "Administrador escolar",
      professor: "Professor",
      aluno: "Aluno",
      responsavel: "Responsável",
      servidor: "Servidor",
    })[role] || "Membro da escola";
  }

  function showMessage(message) {
    status.textContent = message;
  }

  async function initialize() {
    const user = await window.Auth.getCurrentUser();
    if (!user) {
      window.location.href = "/perfis/compartilhado/login.html?return=" +
        encodeURIComponent(returnUrl);
      return;
    }

    const response = await fetch("/api/escolas/minhas", {
      credentials: "include",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.escolas)) {
      list.textContent = "Não foi possível carregar os vínculos escolares.";
      showMessage(data.erro || "Tente novamente mais tarde.");
      return;
    }

    const schools = data.escolas.filter((school) =>
      school.status === "ativa" &&
      school.licenca_valida &&
      school.disponivel_operacional
    );

    if (!schools.length) {
      list.textContent = "Nenhuma escola está liberada para acesso nesta conta.";
      showMessage("Confirme se seu vínculo foi aprovado ou se a escola já foi liberada para uso.");
      return;
    }

    list.replaceChildren();
    for (const school of schools) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "school-option";

      const details = document.createElement("span");
      const name = document.createElement("span");
      name.className = "school-name";
      name.textContent = school.nome;
      const role = document.createElement("span");
      role.className = "school-role";
      role.textContent = roleLabel(school.papel);
      details.append(name, role);

      const action = document.createElement("span");
      action.className = "school-action";
      action.textContent = "Selecionar →";
      button.append(details, action);

      button.addEventListener("click", async () => {
        button.disabled = true;
        showMessage("Validando acesso...");
        try {
          const selected = await window.Auth.apiCall("/api/escolas/ativa", {
            method: "POST",
            body: JSON.stringify({ escola_id: Number(school.id) }),
          });
          const result = await selected.json().catch(() => ({}));
          if (!selected.ok || !result.sucesso) {
            showMessage(result.erro || "Não foi possível selecionar esta escola.");
            button.disabled = false;
            return;
          }
          const roleDestinations = {
            admin_escolar: "/perfis/administrador/adm.html",
            professor: "/perfis/professor/professor.html",
            aluno: "/perfis/aluno/aluno.html",
            servidor: "/escola.html",
          };
          window.location.replace(roleDestinations[result.escola?.papel] || returnUrl);
        } catch {
          showMessage("Não foi possível conectar ao serviço de escolas.");
          button.disabled = false;
        }
      });

      list.append(button);
    }
  }

  initialize().catch(() => {
    list.textContent = "Não foi possível carregar suas escolas.";
    showMessage("Atualize a página e tente novamente.");
  });
})();
