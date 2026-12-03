const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");

dotenv.config({
  path: path.resolve(__dirname, "../../../.env"),
});

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");
const multer = require("multer");
const XLSX = require("xlsx");
const amqp = require("amqplib");
const { enqueueOutboxEvent } = require("./infrastructure/messaging/outbox");
const { startOutboxWorker } = require("./workers/outbox-worker");
const pushNotifications = require("./notifications/push-notifications");
const { OAuth2Client } = require("google-auth-library");

const app = express();
const PORT = Number(process.env.PORT || process.env.AUTH_PORT || 4001);

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim();
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const CSRF_COOKIE_NAME = "goschool_csrf";

const oauth = new OAuth2Client(CLIENT_ID || undefined);

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || "goschool",
  waitForConnections: true,
  connectionLimit: 10,
});

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

function issueCsrfCookie(res) {
  const csrfToken = crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000,
  });
  return csrfToken;
}

app.use((req, res, next) => {
  const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  if (safeMethods.has(req.method)) return next();

  if (req.path === "/auth/google/callback") return next();

  const cookieToken = req.cookies[CSRF_COOKIE_NAME];
  const headerToken = req.get("X-CSRF-Token");

  if (
    !cookieToken ||
    !headerToken ||
    cookieToken.length !== headerToken.length ||
    !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))
  ) {
    return res.status(403).json({
      sucesso: false,
      erro: "Falha na validação de segurança (CSRF). Recarregue a página e tente novamente.",
    });
  }

  return next();
});

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { sucesso: false, erro: "Muitas requisições. Aguarde um instante." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    sucesso: false,
    erro: "Muitas tentativas de login. Tente novamente mais tarde.",
  },
});

const heavyWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { sucesso: false, erro: "Limite atingido. Aguarde 1 minuto." },
});

app.use("/api/", generalLimiter);
app.use("/auth/google/callback", authLimiter);
app.use("/api/ded/importacoes", heavyWriteLimiter);

const allowedDomains = new Set(["aluno.mg.gov.br", "educacao.mg.gov.br"]);

function secureCookie() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000,
  };
}

function issueSession(res, user) {
  if (!JWT_SECRET) {
    throw new Error("JWT_SECRET não está configurado.");
  }

  const token = jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      role: user.tipo,
    },
    JWT_SECRET,
    {
      expiresIn: "8h",
      issuer: "goschool-auth",
    },
  );

  res.cookie(COOKIE_NAME, token, secureCookie());
  issueCsrfCookie(res);
}

function publicUser(row) {
  return {
    id: row.id,
    nome: row.nome,
    email: row.email,
    tipo: row.tipo,
  };
}

function isAuthConfigured() {
  return Boolean(CLIENT_ID && JWT_SECRET);
}

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "auth-service",
  });
});

app.get("/api/auth/config", (_req, res) => {
  if (!CLIENT_ID) {
    return res.status(503).json({
      erro: "Login institucional não configurado.",
    });
  }

  return res.json({
    clientId: CLIENT_ID,
  });
});

app.post("/auth/google/callback", async (req, res) => {
  let etapa = "validacao-inicial";

  try {
    if (!isAuthConfigured()) {
      return res.status(503).json({
        erro: "Autenticação não configurada no servidor.",
      });
    }

    const credential = req.body?.credential;

    if (
      typeof credential !== "string" ||
      credential.length === 0 ||
      credential.length > 10000
    ) {
      return res.status(400).json({
        erro: "Credencial inválida.",
      });
    }

    etapa = "validacao-google";

    const ticket = await oauth.verifyIdToken({
      idToken: credential,
      audience: CLIENT_ID,
    });

    const claims = ticket.getPayload();

    if (!claims?.email || claims.email_verified !== true) {
      return res.status(401).json({
        erro: "Conta Google não verificada.",
      });
    }

    const email = claims.email.toLowerCase();
    const domain = email.split("@").pop();

    if (!allowedDomains.has(domain)) {
      return res.status(403).json({
        erro: "Use sua conta Google institucional.",
      });
    }

    etapa = "consulta-usuario";

    const [rows] = await pool.execute(
      `SELECT id, nome, email, tipo, ativo, consentimento_responsavel,
              consentimento_hash, responsavel_nome, responsavel_vinculo
       FROM usuarios
       WHERE LOWER(email) = ?
       LIMIT 1`,
      [email],
    );

    const user = rows[0];

    if (!user || !user.ativo) {
      return res.status(403).json({
        erro: "Conta não habilitada. Procure a coordenação para realizar seu cadastro institucional.",
      });
    }

    if (
      user.tipo === "aluno" &&
      (
        user.consentimento_responsavel !== 1 &&
        user.consentimento_responsavel !== true ||
        !user.consentimento_hash ||
        !user.responsavel_nome ||
        !user.responsavel_vinculo
      )
    ) {
      return res.status(403).json({
        erro: "O cadastro do aluno ainda não possui o consentimento obrigatório do responsável legal. Procure a coordenação.",
      });
    }

    if (!["aluno", "professor", "adm"].includes(user.tipo)) {
      return res.status(403).json({
        erro: "Perfil institucional inválido.",
      });
    }

    etapa = "criacao-sessao";
    try {
      await pool.execute(
        "UPDATE usuarios SET ultimo_acesso = NOW() WHERE id = ?",
        [user.id],
      );
    } catch (accessError) {
      console.error(
        "[auth] Falha ao registrar último acesso. Aplique a migração:",
        accessError.message,
      );
    }
    issueSession(res, user);

    return res.json({
      sucesso: true,
      usuario: publicUser(user),
      destino:
        user.tipo === "adm"
          ? "/adm.html"
          : user.tipo === "professor"
            ? "/professor.html"
            : "/aluno.html",
    });
  } catch (error) {
    console.error("[auth] Google sign-in failed:", {
      etapa,
      name: error.name,
      code: error.code,
      message: error.message,
    });

    const status = etapa === "validacao-google" ? 401 : 500;

    return res.status(status).json({
      erro:
        status === 401
          ? "Não foi possível validar a credencial Google."
          : "Falha interna no serviço de autenticação.",
    });
  }
});

app.get("/api/me", async (req, res) => {
  try {
    if (!JWT_SECRET) {
      return res.status(503).json({
        erro: "Autenticação não configurada.",
      });
    }

    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });

    const [rows] = await pool.execute(
      `SELECT id, nome, email, tipo, ativo, turma_id
       FROM usuarios
       WHERE id = ?
       LIMIT 1`,
      [claims.sub],
    );

    const user = rows[0];

    if (!user || !user.ativo) {
      return res.status(401).json({
        sucesso: false,
      });
    }

    if (!req.cookies[CSRF_COOKIE_NAME]) {
      issueCsrfCookie(res);
    }

    return res.json({
      sucesso: true,
      usuario: publicUser(user),
    });
  } catch {
    return res.status(401).json({
      sucesso: false,
    });
  }
});

app.put("/api/perfil", async (req, res) => {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const nome = String(req.body?.nome || "")
      .trim()
      .replace(/\s+/g, " ");
    if (nome.length < 2 || nome.length > 120) {
      return res.status(400).json({
        sucesso: false,
        erro: "Informe um nome entre 2 e 120 caracteres.",
      });
    }
    const [rows] = await pool.execute(
      "SELECT id, ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    if (!rows[0] || !rows[0].ativo)
      return res
        .status(401)
        .json({ sucesso: false, erro: "Sessão inválida ou conta inativa." });
    await pool.execute("UPDATE usuarios SET nome=? WHERE id=?", [
      nome,
      claims.sub,
    ]);
    return res.json({
      sucesso: true,
      usuario: { nome },
      mensagem: "Nome atualizado com sucesso.",
    });
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res
        .status(401)
        .json({ sucesso: false, erro: "Faça login novamente." });
    }
    console.error("[perfil] PUT:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível salvar os dados do perfil.",
    });
  }
});

app.post("/api/logout", (_req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });

  res.clearCookie(CSRF_COOKIE_NAME, {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });

  res.json({
    sucesso: true,
  });
});

async function requireAdmin(req, res, next) {
  try {
    if (!JWT_SECRET) {
      return res.status(503).json({
        erro: "Autenticação não configurada.",
      });
    }

    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });

    const [rows] = await pool.execute(
      `SELECT id, tipo, ativo
       FROM usuarios
       WHERE id = ?
       LIMIT 1`,
      [claims.sub],
    );

    const user = rows[0];

    if (!user || !user.ativo) {
      return res.status(401).json({
        erro: "Sessão inválida ou conta inativa.",
      });
    }

    if (user.tipo !== "adm") {
      return res.status(403).json({
        erro: "Apenas a Coordenação pode cadastrar usuários.",
      });
    }

    req.auth = claims;
    return next();
  } catch {
    return res.status(401).json({
      erro: "Faça login com uma conta administrativa.",
    });
  }
}

function diaAtualCardapio() {
  const dia = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "America/Sao_Paulo",
  })
    .format(new Date())
    .toLowerCase();
  return {
    monday: "segunda",
    tuesday: "terca",
    wednesday: "quarta",
    thursday: "quinta",
    friday: "sexta",
    saturday: "sabado",
  }[dia];
}


app.get("/api/notificacoes/push/public-key", requireSessionUser, (_req, res) => {
  const publicKey = pushNotifications.getPublicKey();
  if (!publicKey) return res.status(503).json({ sucesso: false, erro: "Notificações automáticas ainda não foram configuradas." });
  return res.json({ sucesso: true, publicKey });
});

app.post("/api/notificacoes/push/subscribe", requireSessionUser, async (req, res) => {
  const subscription = req.body?.subscription;
  const endpoint = String(subscription?.endpoint || "");
  const p256dh = String(subscription?.keys?.p256dh || "");
  const auth = String(subscription?.keys?.auth || "");
  if (!endpoint.startsWith("https://") || endpoint.length > 2048 || !p256dh || !auth || p256dh.length > 255 || auth.length > 255) {
    return res.status(400).json({ sucesso: false, erro: "Inscrição do navegador inválida." });
  }
  try {
    await pool.execute(
      "INSERT INTO notificacoes_push_dispositivos (usuario_id,endpoint,p256dh,auth,ativo) VALUES (?,?,?,?,1) ON DUPLICATE KEY UPDATE usuario_id=VALUES(usuario_id),p256dh=VALUES(p256dh),auth=VALUES(auth),ativo=1",
      [req.sessionUser.id, endpoint, p256dh, auth],
    );
    return res.json({ sucesso: true });
  } catch (error) {
    console.error("[push] subscription:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível ativar os avisos neste dispositivo." });
  }
});

app.delete("/api/notificacoes/push/subscribe", requireSessionUser, async (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  if (!endpoint || endpoint.length > 2048) return res.status(400).json({ sucesso: false, erro: "Dispositivo inválido." });
  try {
    await pool.execute("DELETE FROM notificacoes_push_dispositivos WHERE usuario_id=? AND endpoint=?", [req.sessionUser.id, endpoint]);
    return res.json({ sucesso: true });
  } catch (error) {
    console.error("[push] unsubscribe:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível desativar os avisos neste dispositivo." });
  }
});

app.post("/api/notificacoes/push/test", requireSessionUser, async (req, res) => {
  if (!pushNotifications.getPublicKey()) {
    return res.status(503).json({ sucesso: false, erro: "Os avisos automáticos ainda não foram configurados." });
  }
  try {
    const resultado = await pushNotifications.sendToUser(pool, req.sessionUser.id, {
      title: "GoSchool",
      body: "Os avisos automáticos estão funcionando neste dispositivo.",
      tag: "goschool-push-test",
      url: "/config.html"
    });
    if (!resultado.configured) {
      return res.status(503).json({ sucesso: false, erro: "Os avisos automáticos ainda não estão configurados." });
    }
    if (!resultado.total) {
      return res.status(409).json({ sucesso: false, erro: "Este dispositivo ainda não está inscrito para receber avisos." });
    }
    if (!resultado.sent) {
      return res.status(502).json({ sucesso: false, erro: "O navegador recusou o envio. Confira a permissão e tente ativar os avisos novamente." });
    }
    return res.json({ sucesso: true, dispositivos: resultado.sent });
  } catch (error) {
    console.error("[push] test:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível enviar o aviso de teste." });
  }
});


/* Notificações persistentes: cada usuário só consulta e altera as próprias. */
app.get("/api/notificacoes", requireSessionUser, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,tipo,titulo,mensagem,lida_em,criado_em FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC,id DESC LIMIT 100",
      [req.sessionUser.id],
    );
    return res.json({
      sucesso: true,
      notificacoes: rows.map((item) => ({ ...item, id: Number(item.id) })),
    });
  } catch (error) {
    console.error("[notificacoes] GET:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar as notificações. Confira se a migração de notificações foi aplicada.",
    });
  }
});

app.patch(
  "/api/notificacoes/:id/lida",
  requireSessionUser,
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        sucesso: false,
        erro: "Identificador de notificação inválido.",
      });
    }
    try {
      const [result] = await pool.execute(
        "UPDATE notificacoes SET lida_em=COALESCE(lida_em,NOW()) WHERE id=? AND usuario_id=?",
        [id, req.sessionUser.id],
      );
      if (!result.affectedRows) {
        const [rows] = await pool.execute(
          "SELECT id FROM notificacoes WHERE id=? AND usuario_id=? LIMIT 1",
          [id, req.sessionUser.id],
        );
        if (!rows.length)
          return res
            .status(404)
            .json({ sucesso: false, erro: "Notificação não encontrada." });
      }
      return res.json({ sucesso: true });
    } catch (error) {
      console.error("[notificacoes] PATCH:", error.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Não foi possível atualizar a notificação. Confira se a migração foi aplicada.",
      });
    }
  },
);

/* RF19 — privacidade e direitos do titular */
app.get("/api/privacidade/dados", requireSessionUser, async (req, res) => {
  try {
    const [users] = await pool.execute(
      `SELECT id,nome,email,tipo,ativo,turma_id,consentimento_responsavel,
              consentimento_em,responsavel_nome,responsavel_vinculo,criado_em,atualizado_em
       FROM usuarios WHERE id=? LIMIT 1`,
      [req.sessionUser.id],
    );
    const [settings] = await pool.execute(
      "SELECT preferencias,alergias FROM configuracoes_usuario WHERE usuario_id=? LIMIT 1",
      [req.sessionUser.id],
    );
    const row = settings[0] || {};
    const parseJson = (value, fallback) => {
      if (!value) return fallback;
      if (typeof value !== "string") return value;
      try { return JSON.parse(value); } catch { return fallback; }
    };
    return res.json({
      sucesso: true,
      exportado_em: new Date().toISOString(),
      dados_pessoais: users[0] || null,
      configuracoes: {
        preferencias: parseJson(row.preferencias, {}),
        alergias: parseJson(row.alergias, []),
      },
      observacao: "Esta exportação reúne os dados pessoais disponíveis no serviço de autenticação e configurações. Registros acadêmicos e operacionais podem estar em outros serviços e devem ser solicitados à instituição.",
    });
  } catch (error) {
    console.error("[privacidade] export:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar seus dados." });
  }
});

app.get("/api/privacidade/solicitacoes", requireSessionUser, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id,tipo,descricao,status,criado_em,atualizado_em
       FROM privacidade_solicitacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50`,
      [req.sessionUser.id],
    );
    return res.json({ sucesso: true, solicitacoes: rows });
  } catch (error) {
    console.error("[privacidade] list:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar suas solicitações. Verifique a migração RF19." });
  }
});

app.post("/api/privacidade/solicitacoes", requireSessionUser, async (req, res) => {
  const tipo = String(req.body?.tipo || "").trim().toLowerCase();
  const descricao = String(req.body?.descricao || "").trim();
  if (!["correcao", "exclusao"].includes(tipo)) {
    return res.status(400).json({ sucesso: false, erro: "Tipo de solicitação inválido." });
  }
  if (descricao.length < 10 || descricao.length > 2000) {
    return res.status(400).json({ sucesso: false, erro: "Descreva sua solicitação em 10 a 2.000 caracteres." });
  }
  try {
    const [pending] = await pool.execute(
      "SELECT id FROM privacidade_solicitacoes WHERE usuario_id=? AND tipo=? AND status IN ('recebida','em_analise') LIMIT 1",
      [req.sessionUser.id, tipo],
    );
    if (pending.length) {
      return res.status(409).json({ sucesso: false, erro: "Você já possui uma solicitação deste tipo em andamento." });
    }
    const [result] = await pool.execute(
      "INSERT INTO privacidade_solicitacoes (usuario_id,tipo,descricao,status) VALUES (?,?,?,'recebida')",
      [req.sessionUser.id, tipo, descricao],
    );
    return res.status(201).json({
      sucesso: true,
      id: result.insertId,
      mensagem: "Solicitação registrada. A instituição deverá analisar o pedido e responder pelo canal oficial.",
    });
  } catch (error) {
    console.error("[privacidade] create:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível registrar a solicitação. Verifique a migração RF19." });
  }
});

/* RF19 — administração das solicitações de privacidade */
app.get("/api/admin/privacidade/solicitacoes", requireAdmin, async (req, res) => {
  const status = String(req.query.status || "").trim();
  const tipo = String(req.query.tipo || "").trim();
  const statuses = ["recebida", "em_analise", "atendida", "indeferida"];
  if (status && !statuses.includes(status)) {
    return res.status(400).json({ sucesso: false, erro: "Filtro de status inválido." });
  }
  if (tipo && !["correcao", "exclusao"].includes(tipo)) {
    return res.status(400).json({ sucesso: false, erro: "Filtro de tipo inválido." });
  }
  try {
    const conditions = [];
    const params = [];
    if (status) { conditions.push("s.status = ?"); params.push(status); }
    if (tipo) { conditions.push("s.tipo = ?"); params.push(tipo); }
    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const [rows] = await pool.execute(
      `SELECT s.id,s.usuario_id,s.tipo,s.descricao,s.status,s.resposta,
              s.analisado_por,s.analisado_em,s.criado_em,s.atualizado_em,
              u.nome AS usuario_nome,u.email AS usuario_email,
              a.nome AS analisador_nome
       FROM privacidade_solicitacoes s
       LEFT JOIN usuarios u ON u.id=s.usuario_id
       LEFT JOIN usuarios a ON a.id=s.analisado_por
       ${where}
       ORDER BY CASE s.status WHEN 'recebida' THEN 0 WHEN 'em_analise' THEN 1 ELSE 2 END,
                s.criado_em DESC
       LIMIT 200`,
      params,
    );
    return res.json({ sucesso: true, solicitacoes: rows });
  } catch (error) {
    console.error("[admin/privacidade] list:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível carregar as solicitações. Verifique a migração RF19." });
  }
});

app.patch("/api/admin/privacidade/solicitacoes/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || "").trim();
  const resposta = String(req.body?.resposta || "").trim();
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ sucesso: false, erro: "Identificador de solicitação inválido." });
  }
  if (!["em_analise", "atendida", "indeferida"].includes(status)) {
    return res.status(400).json({ sucesso: false, erro: "Selecione um status válido." });
  }
  if (resposta.length > 2000 || (status !== "em_analise" && resposta.length < 3)) {
    return res.status(400).json({ sucesso: false, erro: "Informe uma resposta de até 2.000 caracteres. Para concluir ou indeferir, a resposta deve ter pelo menos 3 caracteres." });
  }
  try {
    const [result] = await pool.execute(
      `UPDATE privacidade_solicitacoes
       SET status=?, resposta=?, analisado_por=?, analisado_em=NOW()
       WHERE id=? AND status IN ('recebida','em_analise')`,
      [status, resposta || null, req.auth.sub, id],
    );
    if (!result.affectedRows) {
      const [existing] = await pool.execute(
        "SELECT id,status FROM privacidade_solicitacoes WHERE id=? LIMIT 1",
        [id],
      );
      if (!existing.length) {
        return res.status(404).json({ sucesso: false, erro: "Solicitação não encontrada." });
      }
      return res.status(409).json({ sucesso: false, erro: "Esta solicitação já foi finalizada e não pode ser alterada." });
    }
    return res.json({ sucesso: true, mensagem: "Análise da solicitação atualizada." });
  } catch (error) {
    console.error("[admin/privacidade] update:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível atualizar a solicitação." });
  }
});

app.get(
  "/api/academico/turmas/:id/notas",
  requireAcademicTeacher,
  async (req, res) => {
    const turmaId = Number(req.params.id),
      disciplina = String(req.query.disciplina || "").trim(),
      periodo = String(req.query.periodo || "").trim();
    if (
      !Number.isSafeInteger(turmaId) ||
      turmaId <= 0 ||
      !disciplina ||
      disciplina.length > 80 ||
      !periodo ||
      periodo.length > 20
    )
      return res.status(400).json({
        sucesso: false,
        erro: "Informe turma, disciplina e período válidos.",
      });
    try {
      const [access] = await pool.execute(
        "SELECT 1 FROM academico_turma_professores WHERE turma_id=? AND professor_id=? LIMIT 1",
        [turmaId, req.sessionUser.id],
      );
      if (!access.length)
        return res
          .status(403)
          .json({ sucesso: false, erro: "Turma fora dos seus vínculos." });
      const [rows] = await pool.execute(
        "SELECT u.nome,d.nota,d.media_minima,d.frequencia_percentual,(SELECT COUNT(*) FROM academico_avaliacoes a WHERE a.aluno_id=u.id AND a.disciplina=d.disciplina AND a.periodo_letivo=d.periodo_letivo) AS avaliacoes FROM usuarios u JOIN desempenho_academico d ON d.aluno_id=u.id AND d.disciplina=? AND d.periodo_letivo=? WHERE u.tipo='aluno' AND u.ativo=1 AND u.turma_id=? UNION ALL SELECT u.nome,NULL,NULL,NULL,(SELECT COUNT(*) FROM academico_avaliacoes a WHERE a.aluno_id=u.id AND a.disciplina=? AND a.periodo_letivo=?) AS avaliacoes FROM usuarios u WHERE u.tipo='aluno' AND u.ativo=1 AND u.turma_id=? AND EXISTS(SELECT 1 FROM academico_avaliacoes a WHERE a.aluno_id=u.id AND a.disciplina=? AND a.periodo_letivo=?) AND NOT EXISTS(SELECT 1 FROM desempenho_academico d WHERE d.aluno_id=u.id AND d.disciplina=? AND d.periodo_letivo=?) ORDER BY nome",
        [
          disciplina,
          periodo,
          turmaId,
          disciplina,
          periodo,
          turmaId,
          disciplina,
          periodo,
          disciplina,
          periodo,
        ],
      );
      return res.json({
        sucesso: true,
        notas: rows.map((r) => ({
          aluno: r.nome,
          nota: r.nota,
          media_minima: r.media_minima,
          frequencia_percentual: r.frequencia_percentual,
          avaliacoes: Number(r.avaliacoes),
        })),
      });
    } catch (e) {
      console.error("[academico] notas turma:", e.message);
      return res
        .status(500)
        .json({ sucesso: false, erro: "Não foi possível consultar as notas." });
    }
  },
);
app.post("/api/academico/chamada", requireAcademicTeacher, async (req, res) => {
  const turmaId = Number(req.body?.turmaId),
    disciplina = String(req.body?.disciplina || "").trim(),
    periodo = String(req.body?.periodoLetivo || "").trim(),
    data = String(req.body?.data || ""),
    presencas = req.body?.presencas;
  if (
    !Number.isSafeInteger(turmaId) ||
    turmaId <= 0 ||
    !disciplina ||
    disciplina.length > 80 ||
    !periodo ||
    periodo.length > 20 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data) ||
    !Array.isArray(presencas) ||
    !presencas.length ||
    presencas.length > 250 ||
    presencas.some(
      (p) =>
        !Number.isSafeInteger(Number(p?.alunoId)) ||
        Number(p.alunoId) <= 0 ||
        typeof p.presente !== "boolean",
    ) ||
    new Set(presencas.map((p) => Number(p.alunoId))).size !== presencas.length
  )
    return res
      .status(400)
      .json({ sucesso: false, erro: "Dados da chamada inválidos." });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [access] = await conn.execute(
      "SELECT 1 FROM academico_turma_professores WHERE turma_id=? AND professor_id=? LIMIT 1",
      [turmaId, req.sessionUser.id],
    );
    if (!access.length) {
      await conn.rollback();
      return res
        .status(403)
        .json({ sucesso: false, erro: "Turma fora dos seus vínculos." });
    }
    const ids = presencas.map((p) => Number(p.alunoId));
    const [students] = await conn.execute(
      "SELECT id FROM usuarios WHERE tipo='aluno' AND ativo=1 AND turma_id=? AND id IN (" +
        ids.map(() => "?").join(",") +
        ")",
      [turmaId, ...ids],
    );
    if (students.length !== ids.length) {
      await conn.rollback();
      return res.status(400).json({
        sucesso: false,
        erro: "A lista contém aluno que não pertence à turma.",
      });
    }
    for (const p of presencas)
      await conn.execute(
        "INSERT INTO academico_frequencia(aluno_id,professor_id,disciplina,periodo_letivo,data_aula,presente) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE professor_id=VALUES(professor_id),periodo_letivo=VALUES(periodo_letivo),presente=VALUES(presente)",
        [
          Number(p.alunoId),
          req.sessionUser.id,
          disciplina,
          periodo,
          data,
          p.presente,
        ],
      );
    await enqueueOutboxEvent(conn, {
      chaveEvento: "academico.chamada:" + crypto.randomUUID(),
      tipoEvento: "academico.chamada.registrada",
      payload: {
        turmaId,
        professorId: Number(req.sessionUser.id),
        disciplina,
        periodoLetivo: periodo,
        data,
        alunosAusentes: presencas
          .filter((p) => !p.presente)
          .map((p) => Number(p.alunoId)),
        totalRegistros: presencas.length,
      },
    });
    await conn.commit();
    return res.json({
      sucesso: true,
      mensagem: "Chamada salva para " + presencas.length + " aluno(s).",
      quantidade: presencas.length,
    });
  } catch (e) {
    await conn.rollback();
    console.error("[academico] chamada:", e.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível salvar a chamada." });
  } finally {
    conn.release();
  }
});

app.listen(PORT, () => {
  console.log(`Auth Service listening on :${PORT}`);
  console.log(`GOOGLE_CLIENT_ID carregado: ${Boolean(CLIENT_ID)}`);
  console.log(`JWT_SECRET carregado: ${Boolean(JWT_SECRET)}`);
  startOutboxWorker(pool);
});
