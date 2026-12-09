(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const status = $("overview-status");
  const roleLabels = { admin_escolar: "Administrador escolar", professor: "Professor", aluno: "Aluno", responsavel: "Responsável", servidor: "Servidor" };

  function setStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
  }

  async function getJson(path) {
    const response = await window.Auth.apiCall(path, { method: "GET", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent("/escola.html");
      throw new Error("Sua sessão expirou.");
    }
    if (!response.ok || data.sucesso !== true) throw new Error(data.erro || "Não foi possível carregar os dados.");
    return data;
  }

  async function initialize() {
    const user = await window.Auth.getCurrentUser();
    if (!user) {
      window.location.href = "/perfis/compartilhado/login.html?return=" + encodeURIComponent("/escola.html");
      return;
    }
    try {
      const schoolData = await getJson("/api/escolas/ativa");
      const school = schoolData.escola;
      if (!school || !school.id) {
        window.location.replace("/perfis/compartilhado/escolher-escola.html?return=%2Fescola.html");
        return;
      }
      if (school.papel !== "admin_escolar") {
        $("school-name").textContent = school.nome;
        $("school-role").textContent = roleLabels[school.papel] || "Membro";
        setStatus("Esta visão geral é destinada à administração escolar. Seu acesso aos módulos continua disponível conforme seu perfil.", true);
        document.querySelectorAll(".action-card").forEach((card) => card.hidden = true);
        return;
      }
      $("school-name").textContent = school.nome;
      $("school-description").textContent = "Resumo administrativo da instituição selecionada.";
      $("school-role").textContent = roleLabels[school.papel] || "Administrador escolar";

      const [usersData, classesData] = await Promise.all([
        getJson("/api/admin/usuarios"),
        getJson("/api/admin/turmas")
      ]);
      const users = Array.isArray(usersData.usuarios) ? usersData.usuarios : [];
      const classes = Array.isArray(classesData.turmas) ? classesData.turmas : [];
      $("users-count").textContent = String(users.length);
      $("classes-count").textContent = String(classes.length);
      $("active-classes-count").textContent = String(classes.filter((item) => item.ativa === true || item.ativa === 1).length);
      setStatus("Informações carregadas para a escola ativa.");
    } catch (error) {
      setStatus(error.message || "Falha ao carregar a visão geral.", true);
      if (/permissão|acesso|exclusiva/i.test(error.message || "")) {
        document.querySelectorAll(".action-card").forEach((card) => card.hidden = true);
      }
    }
  }

  initialize().catch((error) => setStatus(error.message || "Não foi possível inicializar a página.", true));
})();
