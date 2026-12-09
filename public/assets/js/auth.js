// GoSchool - Shared Authentication Module
// Handles cookie-based JWT authentication, CSRF tokens, and role-based access

const Auth = (function () {
  "use strict";

  // Configuration
  const API_BASE = "";
  const LOGIN_URL = "/perfis/compartilhado/login.html";
  const CSRF_COOKIE_NAME = "goschool_csrf";
  // Caminhos reais das páginas (arquivos servidos pela pasta public).
  const PROTECTED_PATHS = {
    "/perfis/aluno/aluno.html": "aluno",
    "/perfis/professor/professor.html": "professor",
    "/perfis/professor/academico-professor.html": "professor",
    "/perfis/professor/ded-importar.html": "professor",
    "/perfis/administrador/adm.html": "adm",
    "/perfis/administrador/academico-admin.html": "adm",
    "/perfis/administrador/academico-vinculos.html": "adm",
    "/perfis/administrador/desperdicio.html": "adm",
    "/perfis/administrador/estoque.html": "adm",
    "/perfis/administrador/privacidade-admin.html": "adm",
    "/perfis/administrador/turmas.html": "adm",
    "/perfis/administrador/usuarios.html": "adm",
    "/perfis/compartilhado/reservas.html": ["professor", "adm"]
  };

  // State
  let currentUser = null;
  let authPromise = null;
  let csrfToken = null;
  let currentSchool = null;

  // Utility: Get cookie by name
  function getCookie(name) {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) return parts.pop().split(";").shift();
    return null;
  }

  // Utility: Set cookie
  function setCookie(name, value, options = {}) {
    const defaults = {
      path: "/",
      sameSite: "lax",
      secure: window.location.protocol === "https:",
    };
    const opts = { ...defaults, ...options };
    let cookieStr = `${name}=${value}`;
    if (opts.maxAge) cookieStr += `; Max-Age=${opts.maxAge}`;
    if (opts.path) cookieStr += `; Path=${opts.path}`;
    if (opts.sameSite) cookieStr += `; SameSite=${opts.sameSite}`;
    if (opts.secure) cookieStr += `; Secure`;
    if (opts.domain) cookieStr += `; Domain=${opts.domain}`;
    document.cookie = cookieStr;
  }

  // Get CSRF token (from cookie or fetch)
  function getCsrfToken() {
    // O cookie é a fonte da verdade: ele pode ser renovado pelo servidor.
    const cookieToken = getCookie(CSRF_COOKIE_NAME || "csrf_token");
    if (cookieToken) {
      csrfToken = cookieToken;
      return csrfToken;
    }
    return csrfToken;
  }

  // Add CSRF token to headers
  function addCsrfHeaders(headers = {}) {
    const token = getCsrfToken();
    if (token) {
      headers["X-CSRF-Token"] = token;
    }
    return headers;
  }

  // Verify session with /api/me
  async function verifySession() {
    try {
      const res = await fetch(`${API_BASE}/api/me`, {
        method: "GET",
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        if (data.sucesso && data.usuario) {
          currentUser = data.usuario;
          return currentUser;
        }
      }
    } catch (e) {
      console.warn("[Auth] Session verification failed:", e);
    }
    currentUser = null;
    return null;
  }

  // Get current user (with caching)
  async function getCurrentUser() {
    if (currentUser) return currentUser;
    if (authPromise) return authPromise;

    authPromise = verifySession();
    try {
      return await authPromise;
    } finally {
      authPromise = null;
    }
  }

  // Check if user has required role
  function hasRole(requiredRoles) {
    if (!currentUser) return false;
    const roles = Array.isArray(requiredRoles)
      ? requiredRoles
      : [requiredRoles];
    const currentRole = String(currentUser.tipo || "").trim().toLowerCase();
    return roles.some((role) => String(role || "").trim().toLowerCase() === currentRole);
  }

  // Require authentication - redirect to login if not authenticated
  async function requireAuth(allowedRoles = null) {
    let user = await getCurrentUser();
    if (!user) {
      redirectToLogin();
      return false;
    }
    if (!(await ensureActiveSchool())) return false;
    user = await verifySession();
    if (!user) {
      redirectToLogin();
      return false;
    }
    if (allowedRoles && !hasRole(allowedRoles)) {
      // User authenticated but not authorized for the active school.
      showUnauthorized();
      return false;
    }
    return true;
  }

  // Redirect to login page
  function redirectToLogin() {
    const returnUrl = encodeURIComponent(
      window.location.pathname + window.location.search,
    );
    window.location.href = `${LOGIN_URL}?return=${returnUrl}`;
  }

  // Show unauthorized message
  function showUnauthorized() {
    const isAdmin = currentUser?.tipo === "adm";
    const returnUrl = isAdmin ? "/perfis/administrador/adm.html" : LOGIN_URL;
    const actionLabel = isAdmin ? "Ir para o painel administrativo" : "Voltar ao login";
    document.body.innerHTML = `
      <main class="gs-denied-page">
        <section class="gs-denied-card" role="alert" aria-labelledby="gs-denied-title">
          <div class="gs-denied-icon" aria-hidden="true">
            <svg viewBox="0 0 64 64" fill="none">
              <path d="M32 5 54 14v16c0 14-9 23-22 29C19 53 10 44 10 30V14L32 5Z" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/>
              <path d="M22 32h20M32 22v20" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
            </svg>
          </div>
          <span class="gs-denied-eyebrow">GOSCHOOL · ACESSO</span>
          <h1 id="gs-denied-title">Acesso não autorizado</h1>
          <p class="gs-denied-description">Esta página não está disponível para o perfil atual. Se você acredita que isso é um erro, retorne ao painel e tente novamente.</p>
          <div class="gs-denied-profile"><span>Perfil conectado</span><strong>${currentUser?.tipo || "Desconhecido"}</strong></div>
          <a class="gs-denied-action" href="${returnUrl}">${actionLabel}<span aria-hidden="true">→</span></a>
          <a class="gs-denied-secondary" href="/">Voltar à página inicial</a>
        </section>
      </main>
      <style>
        html,body{width:100%;min-width:0;min-height:100%;margin:0!important;padding:0!important}
        body{overflow-x:hidden}
        .gs-denied-page{width:100%;min-height:100vh;min-height:100svh;display:grid;place-items:center;box-sizing:border-box;padding:24px;background:radial-gradient(ellipse at top,#dff2ff 0%,#edf6fc 48%,#f7fbff 100%);color:#183653;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
        .gs-denied-card{width:min(100%,480px);margin:auto;box-sizing:border-box;padding:clamp(26px,5vw,44px);border:1px solid #dbeaf5;border-radius:24px;background:#fff;box-shadow:0 24px 70px #16456a16;text-align:center}
        .gs-denied-icon{display:grid;place-items:center;width:88px;height:88px;margin:0 auto 22px;border-radius:26px;background:linear-gradient(145deg,#e2f5ff,#f0f9ff);color:#078ac4}
        .gs-denied-icon svg{width:48px;height:48px}
        .gs-denied-eyebrow{color:#078ac4;font-size:.72rem;font-weight:800;letter-spacing:.16em}
        .gs-denied-card h1{margin:12px 0;font-size:clamp(1.6rem,5vw,2rem);letter-spacing:-.035em}
        .gs-denied-description{margin:0;color:#6b8298;line-height:1.7}
        .gs-denied-profile{display:flex;justify-content:space-between;gap:12px;margin:24px 0;padding:14px 16px;border:1px solid #dbeaf5;border-radius:12px;background:#f5faff;text-align:left;font-size:.9rem}
        .gs-denied-profile span{color:#6b8298}.gs-denied-profile strong{text-transform:uppercase;color:#183653}
        .gs-denied-action{display:flex;align-items:center;justify-content:center;gap:12px;min-height:48px;padding:0 18px;border-radius:11px;background:#078ac4;color:#fff;text-decoration:none;font-weight:750;transition:background .15s,transform .15s}
        .gs-denied-action:hover{background:#066f9f;transform:translateY(-1px)}
        .gs-denied-secondary{display:inline-block;margin-top:18px;color:#6b8298;font-size:.9rem;text-decoration:none}
        .gs-denied-secondary:hover{color:#078ac4;text-decoration:underline}
        @media(prefers-color-scheme:dark){.gs-denied-page{background:radial-gradient(ellipse at top,#142d3f,#0b0f14 65%);color:#f1f5f9}.gs-denied-card{background:#151b23;border-color:#303b49}.gs-denied-icon{background:#1b3447;color:#67c9f6}.gs-denied-description,.gs-denied-profile span,.gs-denied-secondary{color:#aebccc}.gs-denied-profile{background:#0e141c;border-color:#303b49}.gs-denied-profile strong{color:#f1f5f9}}
      </style>`;
    throw new Error("Unauthorized");
  }

  // Logout - clear session
  async function logout() {
    try {
      // Call logout endpoint if exists (optional)
      await fetch(`${API_BASE}/api/logout`, {
        method: "POST",
        credentials: "include",
        headers: addCsrfHeaders({ "Content-Type": "application/json" }),
      }).catch(() => {});
    } finally {
      // Clear cookies
      document.cookie.split(";").forEach((c) => {
        const name = c.trim().split("=")[0];
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
      });
      currentUser = null;
      currentSchool = null;
      csrfToken = null;
      window.location.href = LOGIN_URL;
    }
  }

  async function ensureActiveSchool() {
    if (currentSchool) return true;
    try {
      const response = await fetch(`${API_BASE}/api/escolas/ativa`, {
        credentials: "include",
        cache: "no-store",
      });
      if (response.ok) {
        const data = await response.json();
        currentSchool = data.escola || null;
        return Boolean(currentSchool);
      }
      const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/perfis/compartilhado/escolher-escola.html?return=${returnUrl}`;
      return false;
    } catch {
      return false;
    }
  }

  // Initialize auth on page load
  async function init(options = {}) {
    const {
      requireAuth: needAuth = true,
      allowedRoles = null,
      autoFetchCsrf = true,
    } = options;

    // Check if current path requires auth
    const path = window.location.pathname.toLowerCase();
    const requiredRole = PROTECTED_PATHS[path];

    if (needAuth && (allowedRoles || requiredRole)) {
      const authenticated = await requireAuth(allowedRoles || requiredRole);
      if (!authenticated) return false;
    }

    if (currentUser) {
      const schoolReady = await ensureActiveSchool();
      if (!schoolReady) return false;
      updateUserUI();
    }

    return true;
  }

  // Update UI elements with user info
  function updateUserUI() {
    if (!currentUser) return;

    // Update user name/role in sidebar
    const userElements = document.querySelectorAll(
      "[data-auth-user], .usuario span, #saudacao-usuario",
    );
    userElements.forEach((el) => {
      if (el.id === "saudacao-usuario") {
        el.textContent = `Olá, ${currentUser.nome}!`;
      } else if (el.dataset.authUser === "name" || el.id === "sidebarUserName" || el.closest(".usuario")) {
        el.textContent = currentUser.nome;
      } else if (el.dataset.authUser === "role") {
        const roleLabels = {
          aluno: "Aluno",
          professor: "Professor",
          adm: "Administrador",
          servidor: "Servidor",
          responsavel: "Responsável",
        };
        el.textContent = roleLabels[currentUser.tipo] || currentUser.tipo;
      }
    });

    // Exibe a troca de escola junto às informações da conta, quando houver área de usuário.
    const userContainer = document.querySelector(".usuario");
    if (userContainer && currentSchool && !userContainer.querySelector(".gs-school-switch")) {
      const switchLink = document.createElement("a");
      switchLink.className = "gs-school-switch";
      switchLink.href = "/perfis/compartilhado/escolher-escola.html?return=" +
        encodeURIComponent(window.location.pathname + window.location.search);
      switchLink.textContent = "Trocar escola · " + currentSchool.nome;
      switchLink.style.display = "block";
      switchLink.style.marginTop = "6px";
      switchLink.style.fontSize = "0.78rem";
      switchLink.style.color = "inherit";
      switchLink.style.textDecoration = "underline";
      userContainer.appendChild(switchLink);
    }

    // Update user email if element exists
    const emailElements = document.querySelectorAll('[data-auth-user="email"]');
    emailElements.forEach((el) => (el.textContent = currentUser.email));

    // Show/hide elements based on role
    document.querySelectorAll("[data-auth-role]").forEach((el) => {
      const allowedRoles = el.dataset.authRole.split(",");
      if (hasRole(allowedRoles)) {
        el.style.display = "";
      } else {
        el.style.display = "none";
      }
    });
  }

  // Make authenticated API calls
  async function apiCall(url, options = {}) {
    const defaultOptions = {
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...addCsrfHeaders(),
      },
    };

    const mergedOptions = {
      ...defaultOptions,
      ...options,
      headers: {
        ...defaultOptions.headers,
        ...(options.headers || {}),
      },
    };

    // FormData precisa que o navegador defina o Content-Type com o boundary.
    if (typeof FormData !== "undefined" && options.body instanceof FormData) {
      delete mergedOptions.headers["Content-Type"];
    }

    // Para operações de escrita, sincroniza o token com o cookie atual.
    if (
      ["POST", "PUT", "DELETE", "PATCH"].includes(
        (options.method || "GET").toUpperCase(),
      )
    ) {
      await fetch(`${API_BASE}/api/me`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      }).catch(() => {});
      csrfToken = getCookie(CSRF_COOKIE_NAME || "csrf_token");
      mergedOptions.headers = addCsrfHeaders(mergedOptions.headers);
    }

    return fetch(`${API_BASE}${url}`, mergedOptions);
  }

  // Public API
  return {
    getCurrentUser,
    getActiveSchool: () => currentSchool,
    ensureActiveSchool,
    verifySession,
    requireAuth,
    logout,
    hasRole,
    getCsrfToken,
    apiCall,
    init,
    updateUserUI,
    // For backward compatibility
    isAuthenticated: () => !!currentUser,
    getUserRole: () => currentUser?.tipo,
    getUserEmail: () => currentUser?.email,
  };
})();

// Disponibiliza o módulo para os scripts clássicos do frontend.
window.Auth = Auth;

// Auto-initialize if not in login page
if (
  typeof window !== "undefined" &&
  !window.location.pathname.includes("/login") &&
  !window.location.pathname.includes("/escolher-escola")
) {
  document.addEventListener("DOMContentLoaded", () => {
    Auth.init({ requireAuth: true });
  });
}

// Export for module systems
if (typeof module !== "undefined" && module.exports) {
  module.exports = Auth;
}
