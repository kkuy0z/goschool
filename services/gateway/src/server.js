const path = require("path");
const dotenv = require("dotenv");

// Caminho relativo à estrutura services/gateway/src/server.js
dotenv.config({
  path: path.resolve(__dirname, "../../../.env"),
});

const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const helmet = require("helmet");

const app = express();
const PORT = Number(process.env.PORT || process.env.GATEWAY_PORT || 3000);
// Render fornece host:porta pela rede privada. Em desenvolvimento, mantém os alvos locais.
const serviceTarget = (urlKey, hostportKey, fallback) =>
  process.env[urlKey] ||
  (process.env[hostportKey] ? `http://${process.env[hostportKey]}` : fallback);

const authTarget = serviceTarget("AUTH_SERVICE_URL", "AUTH_SERVICE_HOSTPORT", "http://127.0.0.1:4001");
const notificationsTarget = serviceTarget("NOTIFICATIONS_SERVICE_URL", "NOTIFICATIONS_SERVICE_HOSTPORT", "http://127.0.0.1:4003");
const usersTarget = serviceTarget("USERS_SERVICE_URL", "USERS_SERVICE_HOSTPORT", "http://127.0.0.1:4003");
const reservationsTarget = serviceTarget("RESERVATIONS_SERVICE_URL", "RESERVATIONS_SERVICE_HOSTPORT", "http://127.0.0.1:4003");
const settingsTarget = serviceTarget("SETTINGS_SERVICE_URL", "SETTINGS_SERVICE_HOSTPORT", "http://127.0.0.1:4003");
const mealsTarget = serviceTarget("MEALS_SERVICE_URL", "MEALS_SERVICE_HOSTPORT", "http://127.0.0.1:4008");
const academicTarget = serviceTarget("ACADEMIC_SERVICE_URL", "ACADEMIC_SERVICE_HOSTPORT", "http://127.0.0.1:4007");
const operationsTarget = serviceTarget("OPERATIONS_SERVICE_URL", "OPERATIONS_SERVICE_HOSTPORT", "http://127.0.0.1:4008");
const privacyTarget = serviceTarget("PRIVACY_SERVICE_URL", "PRIVACY_SERVICE_HOSTPORT", "http://127.0.0.1:4003");

app.disable("x-powered-by");
// Cabeçalhos de segurança sem impor CSP que bloquearia recursos externos já usados pelo frontend.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
}));

// Métricas por instância e logs estruturados sem URL, identificadores ou dados pessoais.
const requestMetrics = { total: 0, byStatus: {}, totalDurationMs: 0, maxDurationMs: 0 };
app.get("/internal/metrics", (req, res) => {
  const token = process.env.METRICS_TOKEN;
  if (!token) return res.status(404).end();
  const authorization = req.get("Authorization") || "";
  if (authorization !== "Bearer " + token) return res.status(401).json({ erro: "Não autorizado." });
  return res.json({
    service: "gateway",
    uptime_seconds: Math.floor(process.uptime()),
    requests_total: requestMetrics.total,
    requests_by_status: requestMetrics.byStatus,
    request_duration_average_ms: requestMetrics.total
      ? Number((requestMetrics.totalDurationMs / requestMetrics.total).toFixed(2))
      : 0,
    request_duration_max_ms: Number(requestMetrics.maxDurationMs.toFixed(2)),
    memory_bytes: process.memoryUsage(),
  });
});

app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    requestMetrics.total += 1;
    const status = String(res.statusCode);
    requestMetrics.byStatus[status] = (requestMetrics.byStatus[status] || 0) + 1;
    requestMetrics.totalDurationMs += durationMs;
    requestMetrics.maxDurationMs = Math.max(requestMetrics.maxDurationMs, durationMs);
    console.log(JSON.stringify({
      level: res.statusCode >= 500 ? "error" : "info",
      service: "gateway",
      event: "http_request",
      method: req.method,
      status: res.statusCode,
      duration_ms: Number(durationMs.toFixed(2)),
    }));
  });
  next();
});

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "gateway",
  });
});

const authPaths = [
  "/api/auth",
  "/api/admin",
  "/api/configuracoes",
  "/api/reservas",
  "/api/desperdicio",
  "/api/me",
  "/api/perfil",
  "/api/privacidade",
  "/api/logout",
  "/auth",
];


const usersProxy = createProxyMiddleware({
  target: usersTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/admin/turmas" ||
      pathname.startsWith("/api/admin/turmas/") ||
      pathname === "/api/admin/usuarios" ||
      pathname.startsWith("/api/admin/usuarios/") ||
      pathname === "/api/escolas" ||
      pathname.startsWith("/api/escolas/") ||
      pathname === "/api/admin/escolas" ||
      pathname.startsWith("/api/admin/escolas/") ||
      pathname === "/api/admin/plataforma" ||
      pathname.startsWith("/api/admin/plataforma/");
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") {
        res.status(502).json({ erro: "Serviço de usuários indisponível." });
      }
    },
  },
});


const reservationsProxy = createProxyMiddleware({
  target: reservationsTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/reservas" || pathname.startsWith("/api/reservas/");
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") {
        res.status(502).json({ erro: "Serviço de reservas indisponível." });
      }
    },
  },
});


const settingsProxy = createProxyMiddleware({
  target: settingsTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/configuracoes" || pathname.startsWith("/api/configuracoes/");
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") {
        res.status(502).json({ erro: "Serviço de configurações indisponível." });
      }
    },
  },
});


const mealsProxy = createProxyMiddleware({
  target: mealsTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/cardapio" || pathname.startsWith("/api/cardapio/");
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") res.status(502).json({ erro: "Serviço de cardápio indisponível." });
    },
  },
});


const academicProxy = createProxyMiddleware({
  target: academicTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/academico" || pathname.startsWith("/api/academico/") ||
      pathname === "/api/ded" || pathname.startsWith("/api/ded/") ||
      pathname === "/api/professor/dashboard" ||
      pathname === "/api/admin/academico" || pathname.startsWith("/api/admin/academico/") ||
      pathname === "/api/usuario/alergias";
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") res.status(502).json({ erro: "Serviço acadêmico indisponível." });
    },
  },
});


const operationsProxy = createProxyMiddleware({
  target: operationsTarget, changeOrigin: true, ws: false,
  pathFilter: (p) => { const x=p.split("?")[0]; return x==="/api/desperdicio"||x.startsWith("/api/desperdicio/")||x==="/api/admin/estoque"||x.startsWith("/api/admin/estoque/"); },
  on:{error:(_e,_q,res)=>{if(res&&typeof res.status==="function")res.status(502).json({erro:"Serviço de operações indisponível."});}}
});
const privacyProxy = createProxyMiddleware({
  target: privacyTarget, changeOrigin: true, ws: false,
  pathFilter: (p) => { const x=p.split("?")[0]; return x==="/api/privacidade"||x.startsWith("/api/privacidade/")||x==="/api/admin/privacidade"||x.startsWith("/api/admin/privacidade/"); },
  on:{error:(_e,_q,res)=>{if(res&&typeof res.status==="function")res.status(502).json({erro:"Serviço de privacidade indisponível."});}}
});

const authProxy = createProxyMiddleware({
  target: authTarget,
  changeOrigin: true,
  ws: false,

  // Inclui tanto a rota exata quanto suas subrotas.
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];

    return authPaths.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    );
  },

  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") {
        res.status(502).json({
          erro: "Serviço de autenticação indisponível.",
        });
      }
    },
  },
});

const notificationsProxy = createProxyMiddleware({
  target: notificationsTarget,
  changeOrigin: true,
  ws: false,
  pathFilter: (requestPath) => {
    const pathname = requestPath.split("?")[0];
    return pathname === "/api/notificacoes" || pathname.startsWith("/api/notificacoes/");
  },
  on: {
    error: (_error, _req, res) => {
      if (res && typeof res.status === "function") {
        res.status(502).json({ erro: "Serviço de notificações indisponível." });
      }
    },
  },
});

// Notificações são encaminhadas ao serviço próprio antes das rotas legadas de auth.
app.use(notificationsProxy);
app.use(usersProxy);
app.use(reservationsProxy);
app.use(settingsProxy);
app.use(mealsProxy);
app.use(academicProxy);
app.use(operationsProxy);
app.use(privacyProxy);
app.use(authProxy);

// O frontend é organizado por perfil dentro de public/perfis. Estas rotas
// preservam os endereços antigos usados pelos menus e encaminham cada painel.
const pageAliases = new Map([
  ["/Aluno", "/perfis/aluno/aluno.html"],
  ["/aluno.html", "/perfis/aluno/aluno.html"],
  ["/Professor", "/perfis/professor/professor.html"],
  ["/professor.html", "/perfis/professor/professor.html"],
  ["/academico-professor.html", "/perfis/professor/academico-professor.html"],
  ["/ded-importar.html", "/perfis/professor/ded-importar.html"],
  ["/Admin", "/perfis/administrador/adm.html"],
  ["/adm.html", "/perfis/administrador/adm.html"],
  ["/plataforma.html", "/perfis/administrador/plataforma.html"],
  ["/admin/plataforma/escolas", "/perfis/administrador/plataforma.html"],
  ["/escola.html", "/perfis/administrador/escola.html"],
  ["/escola-configuracoes.html", "/perfis/administrador/escola-configuracoes.html"],
  ["/academico-admin.html", "/perfis/administrador/academico-admin.html"],
  ["/academico-vinculos.html", "/perfis/administrador/academico-vinculos.html"],
  ["/estoque.html", "/perfis/administrador/estoque.html"],
  ["/privacidade-admin.html", "/perfis/administrador/privacidade-admin.html"],
  ["/turmas.html", "/perfis/administrador/turmas.html"],
  ["/usuarios.html", "/perfis/administrador/usuarios.html"],
  ["/desperdicio.html", "/perfis/administrador/desperdicio.html"],
  ["/Admin/usuarios", "/perfis/administrador/usuarios.html"],
  ["/usuarios", "/perfis/administrador/usuarios.html"],
  ["/Cardapio", "/perfis/compartilhado/cardapio.html"],
  ["/cardapio.html", "/perfis/compartilhado/cardapio.html"],
  ["/Reservas", "/perfis/compartilhado/reservas.html"],
  ["/reservas.html", "/perfis/compartilhado/reservas.html"],
  ["/Configuracoes", "/perfis/compartilhado/config.html"],
  ["/config.html", "/perfis/compartilhado/config.html"],
  ["/Desperdicio", "/perfis/administrador/desperdicio.html"],
  ["/Cadastro", "/perfis/compartilhado/cadastro.html"],
  ["/cadastro.html", "/perfis/compartilhado/cadastro.html"],
  ["/login", "/perfis/compartilhado/login.html"],
  ["/login.html", "/perfis/compartilhado/login.html"],
  ["/solicitar-escola.html", "/perfis/compartilhado/solicitar-escola.html"],
  ["/inicio.html", "/perfis/compartilhado/inicio.html"],
  ["/privacy-policy.html", "/perfis/compartilhado/privacy-policy.html"],
]);

// Redireciona os endereços antigos das páginas para os novos diretórios.
app.get([...pageAliases.keys()], (req, res) => {
  const aliasPath = req.path.endsWith("/") ? req.path.slice(0, -1) : req.path;
  const destination = pageAliases.get(aliasPath);
  if (!destination) return res.status(404).end();
  return res.redirect(308, destination + req.url.slice(req.path.length));
});

// Arquivos estáticos legados continuam acessíveis pelos caminhos antigos.
const staticFileAliases = new Map([
  ["adm.css", "/perfis/administrador/css/adm.css"],
  ["admin-nav-groups.css", "/perfis/administrador/css/admin-nav-groups.css"],
  ["admin-nav-groups.js", "/perfis/administrador/js/admin-nav-groups.js"],
  ["desperdicio.css", "/perfis/administrador/css/desperdicio.css"],
  ["desperdicio.js", "/perfis/administrador/js/desperdicio.js"],
  ["usuarios.css", "/perfis/administrador/css/usuarios.css"],
  ["aluno.css", "/perfis/aluno/css/aluno.css"],
  ["professor.css", "/perfis/professor/css/professor.css"],
  ...["admin-sidebar.css","cadastro.css","cardapio.css","config.css","design-system.css","global-theme.css","inicio.css","login.css","reservas.css","sidebar-theme.css"].map(name => [name, `/assets/css/${name}`]),
  ...["admin-sidebar.js","api.js","auth.js","cadastro.js","cardapio.js","config.js","global-loading.js","notifications-center.js","preferences.js","pwa-register.js","reservas.js","theme.js"].map(name => [name, `/assets/js/${name}`]),
]);

// Menus antigos e links relativos entre páginas são encaminhados para a nova estrutura.
app.use((req, _res, next) => {
  const pathname = req.path;
  const isCanonicalProfilePage =
    pathname.startsWith("/perfis/") && pathname.toLowerCase().endsWith(".html");
  if (isCanonicalProfilePage) return next();

  const basename = pathname.split("/").pop();
  const target = staticFileAliases.get(basename);
  if (target) {
    req.url = target + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
    return next();
  }
  if (pathname.endsWith(".html") && !pageAliases.has(pathname)) {
    const destination = [...pageAliases.entries()].find(([oldPath]) => oldPath.endsWith(".html") && oldPath.slice(1) === basename)?.[1];
    if (destination) {
      req.url = destination + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
      return next();
    }
  }

  // Os caminhos canônicos /assets e /perfis são servidos sem reescrita.
  // Reescrever caminhos de CSS dentro de /perfis removia diretórios válidos
  // e fazia o Express procurar arquivos em locais inexistentes.
  next();
});

// A antiga página individual de usuário não existe mais.
// O detalhe é exibido pela tela de gestão de usuários.
app.get(/^\/Admin\/usuario\/(\d+)\/?$/, (req, res) => {
  const query = new URLSearchParams({ editar: req.params[0] });
  return res.redirect(308, `/perfis/administrador/usuarios.html?${query.toString()}`);
});

app.use(
  express.static(path.resolve(__dirname, "../../../public"), {
    extensions: ["html"],
  }),
);

app.get("/", (_req, res) => {
  res.sendFile(path.resolve(__dirname, "../../../public/perfis/compartilhado/inicio.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Gateway listening on :${PORT}`);
  console.log(`Auth Service target: ${authTarget}`);
  console.log(`Notifications Service target: ${notificationsTarget}`);
  console.log(`Users Service target: ${usersTarget}`);
  console.log(`Reservations Service target: ${reservationsTarget}`);
  console.log(`Settings Service target: ${settingsTarget}`);
  console.log(`Meals Service target: ${mealsTarget}`);
  console.log(`Academic Service target: ${academicTarget}`);
  console.log(`Operations Service target: ${operationsTarget}`);
  console.log(`Privacy Service target: ${privacyTarget}`);
});
