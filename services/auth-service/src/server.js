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
const { startChamadaConsumer } = require("./workers/chamada-consumer");
const { OAuth2Client } = require("google-auth-library");
const pushNotifications = require("./notifications/push-notifications");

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

app.get("/api/admin/turmas", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT t.id, t.nome, t.ano_letivo, t.turno, t.ativa,
             (SELECT COUNT(*) FROM usuarios u WHERE u.turma_id = t.id AND u.tipo = 'aluno') AS total_alunos
      FROM turmas t
      ORDER BY t.ano_letivo DESC, t.nome ASC
    `);
    return res.json({
      sucesso: true,
      turmas: rows.map((t) => ({
        ...t,
        ativa: Boolean(t.ativa),
        total_alunos: Number(t.total_alunos),
      })),
    });
  } catch (error) {
    console.error("[admin/turmas] list:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível carregar as turmas." });
  }
});

app.post("/api/admin/turmas", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const ano = Number(req.body?.ano_letivo);
  const turno = String(req.body?.turno || "integral").trim();
  if (nome.length < 2 || nome.length > 80)
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um nome de turma entre 2 e 80 caracteres.",
    });
  if (!Number.isInteger(ano) || ano < new Date().getFullYear() || ano > 2100)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe um ano letivo válido." });
  if (!["manha", "tarde", "noite", "integral"].includes(turno))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione um turno válido." });
  try {
    const [result] = await pool.execute(
      "INSERT INTO turmas (nome, ano_letivo, turno) VALUES (?, ?, ?)",
      [nome, ano, turno],
    );
    return res.status(201).json({
      sucesso: true,
      id: result.insertId,
      mensagem: "Turma criada com sucesso.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      return res.status(409).json({
        sucesso: false,
        erro: "Já existe uma turma com esse nome, ano e turno.",
      });
    console.error("[admin/turmas] create:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível criar a turma." });
  }
});

app.patch("/api/admin/turmas/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const ativa = req.body?.ativa;
  if (!Number.isSafeInteger(id) || id <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Identificador de turma inválido." });
  if (typeof ativa !== "boolean")
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe um status válido." });
  try {
    const [result] = await pool.execute(
      "UPDATE turmas SET ativa = ? WHERE id = ?",
      [ativa, id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM turmas WHERE id = ? LIMIT 1",
        [id],
      );
      if (!rows.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada." });
    }
    return res.json({
      sucesso: true,
      mensagem: ativa ? "Turma ativada." : "Turma desativada.",
    });
  } catch (error) {
    console.error("[admin/turmas] update:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível atualizar a turma." });
  }
});

app.get("/api/admin/usuarios", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         id,
         nome,
         email,
         tipo AS role,
         ativo,
         turma_id,
         (SELECT nome FROM turmas WHERE id=usuarios.turma_id) AS turma,
         ultimo_acesso
       FROM usuarios
       ORDER BY nome ASC`,
    );

    return res.json({
      sucesso: true,
      usuarios: rows.map((usuario) => ({
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        role: usuario.role,
        ativo: Boolean(usuario.ativo),
        turma_id: usuario.turma_id,
        turma: usuario.turma,
        ultimo_acesso: usuario.ultimo_acesso,
      })),
    });
  } catch (error) {
    console.error("[auth] Failed to list users:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível consultar os usuários.",
    });
  }
});

app.get("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de usuário inválido.",
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT id, nome, email, tipo, ativo, turma_id
       FROM usuarios
       WHERE id = ?
       LIMIT 1`,
      [id],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        sucesso: false,
        erro: "Usuário não encontrado.",
      });
    }

    const usuario = rows[0];

    return res.json({
      sucesso: true,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        tipo: usuario.tipo,
        ativo: Boolean(usuario.ativo),
        turma_id: usuario.turma_id,
      },
    });
  } catch (error) {
    console.error("[auth] Failed to get user:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível consultar o usuário.",
    });
  }
});

app.patch("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const nome = String(req.body?.nome || "").trim();
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const ativo = req.body?.ativo;
  const turmaId =
    req.body?.turma_id === null ||
    req.body?.turma_id === "" ||
    req.body?.turma_id === undefined
      ? null
      : Number(req.body.turma_id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de usuário inválido.",
    });
  }

  if (nome.length < 2 || nome.length > 160) {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um nome entre 2 e 160 caracteres.",
    });
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email)
  ) {
    return res.status(400).json({
      sucesso: false,
      erro: "Use um e-mail institucional @aluno.mg.gov.br ou @educacao.mg.gov.br.",
    });
  }

  if (!["aluno", "professor", "adm"].includes(tipo)) {
    return res.status(400).json({
      sucesso: false,
      erro: "Selecione um perfil válido.",
    });
  }

  if (String(id) === String(req.auth.sub) && tipo !== "adm") {
    return res.status(403).json({
      sucesso: false,
      erro: "Não é permitido remover o próprio perfil de administrador.",
    });
  }

  if (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma válida." });
  if (tipo === "aluno" && turmaId === null)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma para o aluno." });
  if (typeof ativo !== "boolean") {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe se a conta está ativa.",
    });
  }

  try {
    if (tipo === "aluno" && turmaId !== null) {
      const [turmasAtivas] = await pool.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!turmasAtivas.length)
        return res
          .status(400)
          .json({ sucesso: false, erro: "Selecione uma turma ativa." });
    }

    if (tipo === "aluno" && ativo === true) {
      const [consentRows] = await pool.execute(
        "SELECT consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
        [id],
      );
      const consentRecord = consentRows[0];
      if (
        !consentRecord ||
        (consentRecord.consentimento_responsavel !== 1 &&
          consentRecord.consentimento_responsavel !== true) ||
        !consentRecord.consentimento_hash ||
        !consentRecord.responsavel_nome ||
        !consentRecord.responsavel_vinculo
      ) {
        return res.status(400).json({
          sucesso: false,
          erro: "Não é possível ativar um aluno sem o consentimento registrado do responsável legal.",
        });
      }
    }

    const [result] = await pool.execute(
      `UPDATE usuarios
       SET nome = ?, email = ?, tipo = ?, ativo = ?, turma_id = ?
       WHERE id = ?`,
      [nome, email, tipo, ativo, tipo === "aluno" ? turmaId : null, id],
    );

    if (result.affectedRows === 0) {
      const [rows] = await pool.execute(
        "SELECT id FROM usuarios WHERE id = ? LIMIT 1",
        [id],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          sucesso: false,
          erro: "Usuário não encontrado.",
        });
      }
    }

    return res.json({
      sucesso: true,
      mensagem: "Usuário atualizado com sucesso.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        sucesso: false,
        erro: "Já existe um usuário cadastrado com esse e-mail.",
      });
    }

    console.error("[auth] Failed to update user:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível atualizar o usuário.",
    });
  }
});

app.delete("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Identificador de usuário inválido." });
  }
  if (String(id) === String(req.auth.sub)) {
    return res.status(403).json({
      sucesso: false,
      erro: "Você não pode excluir a própria conta administrativa.",
    });
  }
  try {
    const [target] = await pool.execute(
      "SELECT id,tipo FROM usuarios WHERE id=? LIMIT 1",
      [id],
    );
    if (!target.length)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Usuário não encontrado." });
    if (target[0].tipo === "adm") {
      const [admins] = await pool.execute(
        "SELECT COUNT(*) AS total FROM usuarios WHERE tipo='adm' AND ativo=1",
      );
      if (Number(admins[0]?.total || 0) <= 1) {
        return res.status(409).json({
          sucesso: false,
          erro: "Não é possível excluir o único administrador ativo.",
        });
      }
    }
    const [result] = await pool.execute("DELETE FROM usuarios WHERE id=?", [
      id,
    ]);
    if (!result.affectedRows)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Usuário não encontrado." });
    return res.json({ sucesso: true, mensagem: "Conta excluída com sucesso." });
  } catch (error) {
    if (
      error.code === "ER_ROW_IS_REFERENCED_2" ||
      error.code === "ER_ROW_IS_REFERENCED"
    ) {
      return res.status(409).json({
        sucesso: false,
        erro: "Este usuário possui registros vinculados e não pode ser excluído. Desative a conta para bloquear o acesso.",
      });
    }
    console.error("[auth] Failed to delete user:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível excluir a conta." });
  }
});

app.post("/api/admin/usuarios", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const turmaId =
    req.body?.turma_id === null ||
    req.body?.turma_id === "" ||
    req.body?.turma_id === undefined
      ? null
      : Number(req.body.turma_id);

  const guardianName = String(req.body?.responsavelNome || "").trim();
  const guardianRelation = String(req.body?.responsavelVinculo || "").trim();
  const consent = req.body?.consentimento === true;

  if (nome.length < 2 || nome.length > 160) {
    return res.status(400).json({
      erro: "Informe um nome entre 2 e 160 caracteres.",
    });
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email)
  ) {
    return res.status(400).json({
      erro: "Use um e-mail institucional @aluno.mg.gov.br ou @educacao.mg.gov.br.",
    });
  }

  if (!["aluno", "professor", "adm"].includes(tipo)) {
    return res.status(400).json({
      erro: "Selecione um perfil válido.",
    });
  }

  if (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma válida." });
  if (tipo === "aluno" && turmaId === null)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma para o aluno." });
  if (
    tipo === "aluno" &&
    (!consent || guardianName.length < 2 || guardianRelation.length < 2)
  ) {
    return res.status(400).json({
      erro: "Para cadastrar aluno, registre o consentimento e os dados do responsável legal.",
    });
  }

  const consentText =
    tipo === "aluno"
      ? JSON.stringify({
          alunoEmail: email,
          guardianName,
          guardianRelation,
          consent: true,
          recordedAt: new Date().toISOString(),
        })
      : null;

  const consentHash = consentText
    ? crypto.createHash("sha256").update(consentText).digest("hex")
    : null;

  try {
    if (tipo === "aluno") {
      const [turmasAtivas] = await pool.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!turmasAtivas.length)
        return res
          .status(400)
          .json({ sucesso: false, erro: "Selecione uma turma ativa." });
    }

    const [adminRows] = await pool.execute(
      "SELECT email FROM usuarios WHERE id = ? AND tipo = 'adm' LIMIT 1",
      [req.auth.sub],
    );
    if (adminRows[0]?.email && adminRows[0].email.toLowerCase() === email) {
      return res.status(409).json({
        sucesso: false,
        erro: "O e-mail informado pertence à conta administrativa. Use o e-mail institucional do aluno.",
      });
    }

    await pool.execute(
      `INSERT INTO usuarios
        (
          nome,
          email,
          tipo,
          ativo,
          turma_id,
          consentimento_responsavel,
          consentimento_em,
          responsavel_nome,
          responsavel_vinculo,
          consentimento_hash
        )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        nome,
        email,
        tipo,
        true,
        tipo === "aluno" ? turmaId : null,
        tipo === "aluno" ? true : null,
        tipo === "aluno" ? new Date() : null,
        tipo === "aluno" ? guardianName : null,
        tipo === "aluno" ? guardianRelation : null,
        consentHash,
      ],
    );

    return res.status(201).json({
      sucesso: true,
      mensagem:
        "Cadastro institucional criado. O usuário já pode entrar com o Google institucional.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        erro: "Já existe um cadastro com esse e-mail.",
      });
    }

    console.error("[auth] Institutional enrollment failed:", error.message);

    return res.status(500).json({
      erro: "Não foi possível concluir o cadastro. Verifique a configuração do banco.",
    });
  }
});

const DIAS_CARDAPIO = [
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado",
];
const CATEGORIAS_CARDAPIO = ["cafe_manha", "almoco", "lanche"];
const ALERGENICOS_CARDAPIO = [
  "Glúten",
  "Leite",
  "Ovos",
  "Peixe",
  "Crustáceos",
  "Moluscos",
  "Amendoim",
  "Soja",
  "Castanhas",
  "Aipo",
  "Mostarda",
  "Gergelim",
  "Sulfitos",
  "Lupino",
  "Abóbora",
];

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

function normalizarTermoAlergia(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("pt-BR");
}

async function registrarAlertasAlergia(usuarioId, refeicoes) {
  const [restrictionRows] = await pool.execute(
    "SELECT r.id,r.nome FROM usuario_restricoes ur JOIN restricoes_alimentares r ON r.id=ur.restricao_id WHERE ur.usuario_id=? AND r.ativo=1",
    [usuarioId],
  );
  const restrictions = new Set(
    restrictionRows
      .map((row) => normalizarTermoAlergia(row.nome))
      .filter(Boolean),
  );
  if (!restrictions.size)
    return refeicoes.map((item) => ({ ...item, alertaAlergia: false }));

  const mealIds = refeicoes
    .map((item) => Number(item.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const linked = new Map();
  if (mealIds.length) {
    const [linkedRows] = await pool.execute(
      "SELECT ri.refeicao_id,ra.nome FROM refeicao_ingredientes ri JOIN ingrediente_restricoes ir ON ir.ingrediente_id=ri.ingrediente_id JOIN restricoes_alimentares ra ON ra.id=ir.restricao_id AND ra.ativo=1 WHERE ri.refeicao_id IN (" +
        mealIds.map(() => "?").join(",") +
        ")",
      mealIds,
    );
    for (const row of linkedRows) {
      const key = Number(row.refeicao_id);
      if (!linked.has(key)) linked.set(key, []);
      linked.get(key).push(row.nome);
    }
  }

  const resultado = refeicoes.map((item) => {
    let legacyAllergens = item.alergicos;
    try {
      if (typeof legacyAllergens === "string")
        legacyAllergens = JSON.parse(legacyAllergens);
    } catch {
      legacyAllergens = [];
    }
    if (!Array.isArray(legacyAllergens)) legacyAllergens = [];
    const alergicos = [
      ...new Set([...legacyAllergens, ...(linked.get(Number(item.id)) || [])]),
    ];
    const alertaAlergia = alergicos.some((nome) =>
      restrictions.has(normalizarTermoAlergia(nome)),
    );
    return { ...item, alertaAlergia, alergicos };
  });

  for (const refeicao of resultado.filter((item) => item.alertaAlergia)) {
    const titulo = "Atenção: alergênico no cardápio";
    const mensagem =
      "A refeição '" +
      String(refeicao.nome || "Refeição").slice(0, 180) +
      "' contém ingrediente incompatível com uma restrição alimentar registrada. Confira os ingredientes antes de consumir.";
    const chave =
      "cardapio:" + refeicao.id + ":" + (refeicao.dia_semana || "sem-dia");
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [created] = await conn.execute(
        "INSERT IGNORE INTO notificacoes (usuario_id,tipo,titulo,mensagem,chave_evento) VALUES (?,?,?,?,?)",
        [usuarioId, "alergia", titulo, mensagem, chave],
      );
      if (created.affectedRows) {
        await enqueueOutboxEvent(conn, {
          chaveEvento: "push:alergia:" + usuarioId + ":" + refeicao.id + ":" + (refeicao.dia_semana || "sem-dia"),
          tipoEvento: "notificacao.push.solicitada",
          payload: {
            usuarioId: Number(usuarioId),
            titulo,
            mensagem,
            tag: chave,
            url: "/aluno.html",
          },
        });
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
  return resultado;
}

function normalizarRefeicao(row) {
  let alergicos = row.alergicos;
  if (typeof alergicos === "string") {
    try {
      alergicos = JSON.parse(alergicos);
    } catch {
      alergicos = [];
    }
  }
  return {
    ...row,
    alertaAlergia: Boolean(row.alertaAlergia),
    calorias: row.calorias === null ? null : Number(row.calorias),
    proteina: row.proteina === null ? null : Number(row.proteina),
    carboidrato: row.carboidrato === null ? null : Number(row.carboidrato),
    alergicos: Array.isArray(alergicos) ? alergicos : [],
    horario: row.horario ? String(row.horario).slice(0, 5) : null,
  };
}

async function autenticarCardapio(req, res, next) {
  try {
    if (!JWT_SECRET)
      return res.status(503).json({ erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id, tipo, ativo FROM usuarios WHERE id = ? LIMIT 1",
      [claims.sub],
    );
    const user = rows[0];
    if (!user || !user.ativo)
      return res
        .status(401)
        .json({ erro: "Sessão inválida ou conta inativa." });
    req.cardapioUser = user;
    return next();
  } catch {
    return res
      .status(401)
      .json({ erro: "Faça login para acessar o cardápio." });
  }
}

function exigirAdminCardapio(req, res, next) {
  if (req.cardapioUser?.tipo !== "adm")
    return res
      .status(403)
      .json({ erro: "Apenas administradores podem alterar o cardápio." });
  return next();
}

function validarDadosRefeicao(body) {
  const nome = String(body?.nome || "").trim();
  const categoria = String(body?.categoria || "").trim();
  if (nome.length < 2 || nome.length > 180)
    return "Informe um nome entre 2 e 180 caracteres.";
  if (!CATEGORIAS_CARDAPIO.includes(categoria)) return "Categoria inválida.";
  if (body.dia_semana && !DIAS_CARDAPIO.includes(body.dia_semana))
    return "Dia da semana inválido.";
  for (const campo of ["calorias", "proteina", "carboidrato"]) {
    if (
      body[campo] !== null &&
      body[campo] !== undefined &&
      body[campo] !== "" &&
      (!Number.isFinite(Number(body[campo])) || Number(body[campo]) < 0)
    )
      return "Os valores nutricionais devem ser números positivos.";
  }
  if (body.imagem && String(body.imagem).length > 1500000)
    return "A imagem excede o limite permitido.";
  if (
    body.imagem &&
    !/^https?:\/\//i.test(String(body.imagem)) &&
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i.test(
      String(body.imagem),
    )
  )
    return "Informe uma URL HTTP/HTTPS ou selecione uma imagem JPG, PNG ou WebP.";
  if (
    body.alergicos !== undefined &&
    (!Array.isArray(body.alergicos) ||
      body.alergicos.some((x) => typeof x !== "string" || x.length > 80))
  )
    return "Lista de alergênicos inválida.";
  return null;
}

function valoresRefeicao(body, userId) {
  return [
    String(body.nome).trim(),
    String(body.descricao || "").trim() || null,
    body.categoria,
    body.dia_semana || null,
    body.horario || null,
    body.calorias === "" || body.calorias == null
      ? null
      : Number(body.calorias),
    body.proteina === "" || body.proteina == null
      ? null
      : Number(body.proteina),
    body.carboidrato === "" || body.carboidrato == null
      ? null
      : Number(body.carboidrato),
    body.imagem || null,
    JSON.stringify(body.alergicos || []),
    String(body.observacoes || "").trim() || null,
    userId,
  ];
}

app.use("/api/cardapio", autenticarCardapio);

app.get("/api/cardapio/categorias", async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT nome FROM restricoes_alimentares WHERE ativo=1 ORDER BY nome",
    );
    const alergicos = [
      ...new Map(
        [...ALERGENICOS_CARDAPIO, ...rows.map((row) => String(row.nome).trim())]
          .filter(Boolean)
          .map((nome) => [
            nome
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .toLowerCase(),
            nome,
          ]),
      ).values(),
    ];
    res.json({ sucesso: true, alergicos });
  } catch (e) {
    console.error("[cardapio] alergênicos:", e.message);
    res.json({ sucesso: true, alergicos: ALERGENICOS_CARDAPIO });
  }
});

app.post(
  "/api/cardapio/admin/alergenicos",
  exigirAdminCardapio,
  async (req, res) => {
    const nome = String(req.body?.nome || "")
      .trim()
      .replace(/\s+/g, " ");
    if (nome.length < 2 || nome.length > 120)
      return res.status(400).json({
        sucesso: false,
        erro: "Informe um alergênico entre 2 e 120 caracteres.",
      });
    try {
      const [existing] = await pool.execute(
        "SELECT id FROM restricoes_alimentares WHERE LOWER(nome)=LOWER(?) LIMIT 1",
        [nome],
      );
      if (existing.length)
        return res.status(409).json({
          sucesso: false,
          erro: "Esse alergênico já está cadastrado.",
        });
      const [result] = await pool.execute(
        "INSERT INTO restricoes_alimentares(nome,descricao) VALUES(?,?)",
        [nome, "Alergênico do cardápio"],
      );
      res.status(201).json({ sucesso: true, id: result.insertId, nome });
    } catch (e) {
      console.error("[cardapio] cadastrar alergênico:", e.message);
      res.status(e.code === "ER_DUP_ENTRY" ? 409 : 500).json({
        sucesso: false,
        erro:
          e.code === "ER_DUP_ENTRY"
            ? "Esse alergênico já está cadastrado."
            : "Não foi possível cadastrar o alergênico.",
      });
    }
  },
);

app.get("/api/cardapio/hoje", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT f.* FROM refeicoes f WHERE f.dia_semana = ? ORDER BY f.horario, f.id",
      [diaAtualCardapio()],
    );
    const cardapio = await registrarAlertasAlergia(
      req.cardapioUser.id,
      rows.map(normalizarRefeicao),
    );
    res.json({ sucesso: true, cardapio });
  } catch (e) {
    console.error("[cardapio] hoje:", {
      message: e.message,
      code: e.code,
      errno: e.errno,
      sqlMessage: e.sqlMessage,
      sqlState: e.sqlState,
      stack: e.stack,
    });
    res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar o cardápio de hoje.",
    });
  }
});

app.get("/api/cardapio/semana", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT f.* FROM refeicoes f ORDER BY FIELD(f.dia_semana,'segunda','terca','quarta','quinta','sexta','sabado'), f.horario, f.id",
    );
    const normalizadas = await registrarAlertasAlergia(
      req.cardapioUser.id,
      rows.map(normalizarRefeicao),
    );
    const cardapio = Object.fromEntries(DIAS_CARDAPIO.map((dia) => [dia, []]));
    normalizadas.forEach((item) => {
      const dia = String(item.dia_semana || "").trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(cardapio, dia)) {
        cardapio[dia].push(item);
      }
    });
    res.json({ sucesso: true, cardapio });
  } catch (e) {
    console.error("[cardapio] semana:", {
      message: e.message,
      code: e.code,
      errno: e.errno,
      sqlMessage: e.sqlMessage,
      sqlState: e.sqlState,
      stack: e.stack,
    });
    res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar o cardápio semanal.",
    });
  }
});

app.get("/api/cardapio/:id([0-9]+)", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res.status(400).json({ sucesso: false, erro: "ID inválido." });
  try {
    const [rows] = await pool.execute(
      "SELECT f.* FROM refeicoes f WHERE f.id=? LIMIT 1",
      [id],
    );
    if (!rows.length)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Refeição não encontrada." });
    const [cardapio] = await registrarAlertasAlergia(
      req.cardapioUser.id,
      rows.map(normalizarRefeicao),
    );
    res.json({ sucesso: true, cardapio });
  } catch (e) {
    console.error("[cardapio] detalhe:", e.message);
    res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível consultar a refeição." });
  }
});

app.post("/api/cardapio", exigirAdminCardapio, async (req, res) => {
  const erro = validarDadosRefeicao(req.body);
  if (erro) return res.status(400).json({ sucesso: false, erro });
  try {
    const values = valoresRefeicao(req.body, req.cardapioUser.id);
    const [result] = await pool.execute(
      "INSERT INTO refeicoes (nome,descricao,categoria,dia_semana,horario,calorias,proteina,carboidrato,imagem,alergicos,observacoes,criado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      values,
    );
    res.status(201).json({
      sucesso: true,
      id: result.insertId,
      mensagem: "Refeição cadastrada.",
    });
  } catch (e) {
    console.error("[cardapio] criar:", e.message);
    res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível cadastrar a refeição." });
  }
});

app.put("/api/cardapio/:id", exigirAdminCardapio, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res.status(400).json({ sucesso: false, erro: "ID inválido." });
  const erro = validarDadosRefeicao(req.body);
  if (erro) return res.status(400).json({ sucesso: false, erro });
  try {
    const values = valoresRefeicao(req.body, req.cardapioUser.id);
    const [result] = await pool.execute(
      "UPDATE refeicoes SET nome=?,descricao=?,categoria=?,dia_semana=?,horario=?,calorias=?,proteina=?,carboidrato=?,imagem=?,alergicos=?,observacoes=? WHERE id=?",
      [...values.slice(0, 11), id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute("SELECT id FROM refeicoes WHERE id=?", [
        id,
      ]);
      if (!rows.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Refeição não encontrada." });
    }
    res.json({ sucesso: true, mensagem: "Refeição atualizada." });
  } catch (e) {
    console.error("[cardapio] atualizar:", e.message);
    res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível atualizar a refeição." });
  }
});

app.delete("/api/cardapio/:id", exigirAdminCardapio, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res.status(400).json({ sucesso: false, erro: "ID inválido." });
  try {
    const [result] = await pool.execute("DELETE FROM refeicoes WHERE id=?", [
      id,
    ]);
    if (!result.affectedRows)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Refeição não encontrada." });
    res.json({ sucesso: true, mensagem: "Refeição excluída." });
  } catch (e) {
    console.error("[cardapio] excluir:", e.message);
    res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível excluir a refeição." });
  }
});

const uploadCardapioExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("arquivo");
const CARDAPIO_IMPORT_QUEUE = "goschool.cardapio.import";
const normalizarCabecalhoImportacao = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
app.post(
  "/api/cardapio/admin/importar-excel",
  autenticarCardapio,
  exigirAdminCardapio,
  (req, res, next) => {
    uploadCardapioExcel(req, res, (error) => {
      if (error)
        return res.status(400).json({
          sucesso: false,
          erro:
            error.code === "LIMIT_FILE_SIZE"
              ? "A planilha deve ter até 5 MB."
              : "Arquivo Excel inválido.",
        });
      return next();
    });
  },
  async (req, res) => {
    if (!req.file)
      return res
        .status(400)
        .json({ sucesso: false, erro: "Selecione uma planilha .xlsx." });
    if (!/\\.xlsx$/i.test(req.file.originalname))
      return res
        .status(400)
        .json({ sucesso: false, erro: "Envie um arquivo .xlsx." });
    let rows;
    try {
      const workbook = XLSX.read(req.file.buffer, {
        type: "buffer",
        cellDates: true,
      });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet)
        return res.status(400).json({
          sucesso: false,
          erro: "A planilha não contém uma aba com dados.",
        });
      rows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
    } catch {
      return res.status(400).json({
        sucesso: false,
        erro: "Não foi possível ler o arquivo Excel. Verifique se ele não está corrompido.",
      });
    }
    if (!rows.length || rows.length > 5000)
      return res.status(400).json({
        sucesso: false,
        erro: "A planilha deve conter de 1 a 5.000 refeições.",
      });
    const aliases = {
      nome: ["nome", "refeicao", "prato"],
      categoria: ["categoria", "refeicaotipo", "tipo"],
      dia_semana: ["diasemana", "dia"],
      horario: ["horario"],
      descricao: ["descricao"],
      calorias: ["calorias", "kcal"],
      proteina: ["proteina"],
      carboidrato: ["carboidrato"],
      imagem: ["imagem", "urlimagem"],
      alergicos: ["alergicos", "alergenicos", "alergias"],
      observacoes: ["observacoes", "observacao"],
    };
    const headers = Object.keys(rows[0] || {});
    const mapped = Object.fromEntries(
      headers.map((h) => [normalizarCabecalhoImportacao(h), h]),
    );
    const missing = ["nome", "categoria", "dia_semana"].filter(
      (key) => !aliases[key].some((alias) => mapped[alias]),
    );
    if (missing.length)
      return res.status(400).json({
        sucesso: false,
        erro: "Cabeçalhos obrigatórios ausentes: nome, categoria e dia_semana.",
      });
    const normalizeDay = (value) =>
      normalizarCabecalhoImportacao(value).replace("terç", "terc");
    const categories = new Set(["cafe_manha", "almoco", "lanche"]);
    const days = new Set([
      "segunda",
      "terca",
      "quarta",
      "quinta",
      "sexta",
      "sabado",
      "domingo",
    ]);
    const parsed = [];
    const errors = [];
    const get = (row, key) => {
      const h = aliases[key]
        .map(normalizarCabecalhoImportacao)
        .find((x) => mapped[x]);
      return h ? row[mapped[h]] : "";
    };
    rows.forEach((row, index) => {
      const item = {
        nome: String(get(row, "nome") || "").trim(),
        categoria:
          {
            cafe: "cafe_manha",
            cafedamanha: "cafe_manha",
            cafeamanha: "cafe_manha",
            almoco: "almoco",
            lanche: "lanche",
          }[normalizarCabecalhoImportacao(get(row, "categoria"))] || "",
        dia_semana: normalizeDay(get(row, "dia_semana")),
        horario: String(get(row, "horario") || "").trim(),
        descricao: String(get(row, "descricao") || "").trim(),
        calorias: get(row, "calorias"),
        proteina: get(row, "proteina"),
        carboidrato: get(row, "carboidrato"),
        imagem: String(get(row, "imagem") || "").trim(),
        alergicos: String(get(row, "alergicos") || "").trim(),
        observacoes: String(get(row, "observacoes") || "").trim(),
      };
      if (
        item.nome.length < 2 ||
        item.nome.length > 180 ||
        !categories.has(item.categoria) ||
        !days.has(item.dia_semana)
      ) {
        errors.push({
          linha: index + 2,
          erro: "Nome, categoria ou dia da semana inválido.",
        });
      } else parsed.push(item);
    });
    if (errors.length)
      return res.status(400).json({
        sucesso: false,
        erro: "A planilha contém dados inválidos.",
        erros: errors.slice(0, 30),
      });
    let connection, channel, importacaoId;
    try {
      const [created] = await pool.execute(
        "INSERT INTO cardapio_importacoes(arquivo_nome,status,total_linhas,criado_por) VALUES(?,'recebida',?,?)",
        [
          req.file.originalname.slice(0, 255),
          parsed.length,
          req.cardapioUser.id,
        ],
      );
      importacaoId = Number(created.insertId);
      if (!process.env.RABBITMQ_URL)
        throw new Error("RABBITMQ_URL não configurada.");
      connection = await amqp.connect(process.env.RABBITMQ_URL);
      channel = await connection.createConfirmChannel();
      await channel.assertQueue(CARDAPIO_IMPORT_QUEUE, { durable: true });
      const payload = Buffer.from(
        JSON.stringify({
          importacaoId,
          usuarioId: req.cardapioUser.id,
          rows: parsed,
        }),
        "utf8",
      );
      channel.sendToQueue(CARDAPIO_IMPORT_QUEUE, payload, {
        persistent: true,
        contentType: "application/json",
        messageId: "cardapio-import-" + importacaoId,
      });
      await channel.waitForConfirms();
      return res.status(202).json({
        sucesso: true,
        importacaoId,
        mensagem: "Importação recebida e enfileirada para processamento.",
      });
    } catch (error) {
      if (importacaoId) {
        await pool
          .execute(
            "UPDATE cardapio_importacoes SET status='falhou',erros=?,concluido_em=CURRENT_TIMESTAMP WHERE id=?",
            [
              JSON.stringify([
                { erro: "Não foi possível encaminhar a tarefa à fila." },
              ]),
              importacaoId,
            ],
          )
          .catch(() => {});
      }
      console.error("[cardapio] enfileirar importação:", error.message);
      return res.status(503).json({
        sucesso: false,
        erro: "Não foi possível iniciar a importação. Tente novamente mais tarde.",
      });
    } finally {
      if (channel) await channel.close().catch(() => {});
      if (connection) await connection.close().catch(() => {});
    }
  },
);

app.get(
  "/api/cardapio/admin/importacoes",
  autenticarCardapio,
  exigirAdminCardapio,
  async (_req, res) => {
    try {
      const [rows] = await pool.execute(
        "SELECT id,arquivo_nome,status,total_linhas,linhas_importadas,erros,criado_em,concluido_em FROM cardapio_importacoes ORDER BY id DESC LIMIT 100",
      );
      return res.json({
        sucesso: true,
        importacoes: rows.map((row) => ({
          ...row,
          id: Number(row.id),
          total_linhas: Number(row.total_linhas),
          linhas_importadas: Number(row.linhas_importadas),
        })),
      });
    } catch (error) {
      console.error("[cardapio] histórico de importações:", error.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Não foi possível carregar o histórico. Confira a migração de cardápio.",
      });
    }
  },
);

app.get(
  "/api/cardapio/admin/ingredientes",
  exigirAdminCardapio,
  async (_req, res) => {
    try {
      const [rows] = await pool.execute(
        "SELECT id,nome,ativo FROM ingredientes ORDER BY nome",
      );
      res.json({ sucesso: true, ingredientes: rows });
    } catch (e) {
      console.error("[cardapio] ingredientes:", e.message);
      res.status(500).json({
        sucesso: false,
        erro: "Não foi possível consultar os ingredientes.",
      });
    }
  },
);

app.post(
  "/api/cardapio/admin/ingredientes",
  exigirAdminCardapio,
  async (req, res) => {
    const nome = String(req.body?.nome || "").trim();
    if (nome.length < 2 || nome.length > 120)
      return res.status(400).json({
        sucesso: false,
        erro: "Informe um ingrediente entre 2 e 120 caracteres.",
      });
    try {
      const [r] = await pool.execute(
        "INSERT INTO ingredientes(nome) VALUES(?)",
        [nome],
      );
      res.status(201).json({ sucesso: true, id: r.insertId });
    } catch (e) {
      res.status(e.code === "ER_DUP_ENTRY" ? 409 : 500).json({
        sucesso: false,
        erro:
          e.code === "ER_DUP_ENTRY"
            ? "Ingrediente já cadastrado."
            : "Não foi possível cadastrar o ingrediente.",
      });
    }
  },
);

app.get("/api/cardapio/minhas-restricoes", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.id, r.nome, ur.observacao
       FROM usuario_restricoes ur
       INNER JOIN restricoes_alimentares r ON r.id = ur.restricao_id
       WHERE ur.usuario_id = ? AND r.ativo = 1
       ORDER BY r.nome`,
      [req.cardapioUser.id],
    );
    return res.json({ sucesso: true, restricoes: rows });
  } catch (error) {
    console.error("[cardapio] minhas restrições:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar suas alergias.",
    });
  }
});

app.put("/api/cardapio/minhas-restricoes", async (req, res) => {
  const ids = Array.isArray(req.body?.restricaoIds)
    ? req.body.restricaoIds.map(Number)
    : null;
  if (!ids || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione alergias válidas." });
  }
  const uniqueIds = [...new Set(ids)];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (uniqueIds.length) {
      const placeholders = uniqueIds.map(() => "?").join(",");
      const [validas] = await conn.execute(
        `SELECT id FROM restricoes_alimentares WHERE ativo = 1 AND id IN (${placeholders})`,
        uniqueIds,
      );
      if (validas.length !== uniqueIds.length) {
        await conn.rollback();
        return res.status(400).json({
          sucesso: false,
          erro: "Uma ou mais alergias selecionadas não estão disponíveis.",
        });
      }
    }
    await conn.execute("DELETE FROM usuario_restricoes WHERE usuario_id = ?", [
      req.cardapioUser.id,
    ]);
    for (const id of uniqueIds) {
      await conn.execute(
        "INSERT INTO usuario_restricoes (usuario_id, restricao_id) VALUES (?, ?)",
        [req.cardapioUser.id, id],
      );
    }
    await conn.commit();
    return res.json({
      sucesso: true,
      restricoes: uniqueIds,
      mensagem: "Alergias salvas com sucesso.",
    });
  } catch (error) {
    await conn.rollback();
    console.error("[cardapio] salvar restrições:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível salvar suas alergias." });
  } finally {
    conn.release();
  }
});

app.get("/api/cardapio/restricoes", async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,descricao FROM restricoes_alimentares WHERE ativo=1 ORDER BY nome",
    );
    res.json({ sucesso: true, restricoes: rows });
  } catch (e) {
    res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar as restrições alimentares.",
    });
  }
});

app.get(
  "/api/cardapio/admin/restricoes",
  exigirAdminCardapio,
  async (_req, res) => {
    try {
      const [rows] = await pool.execute(
        "SELECT id,nome,descricao,ativo FROM restricoes_alimentares ORDER BY nome",
      );
      res.json({ sucesso: true, restricoes: rows });
    } catch (e) {
      console.error("[cardapio] restrições:", e.message);
      res.status(500).json({
        sucesso: false,
        erro: "Não foi possível consultar as restrições alimentares.",
      });
    }
  },
);


app.get("/api/cardapio/admin/alunos", exigirAdminCardapio, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,email FROM usuarios WHERE tipo='aluno' AND ativo=1 ORDER BY nome",
    );
    return res.json({ sucesso: true, alunos: rows });
  } catch (e) {
    console.error("[cardapio] alunos para restrições:", e.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível carregar os alunos." });
  }
});

app.get("/api/cardapio/admin/alunos/:id/restricoes", exigirAdminCardapio, async (req, res) => {
  const alunoId = Number(req.params.id);
  if (!Number.isSafeInteger(alunoId) || alunoId <= 0)
    return res.status(400).json({ sucesso: false, erro: "Aluno inválido." });
  try {
    const [alunos] = await pool.execute(
      "SELECT id FROM usuarios WHERE id=? AND tipo='aluno' AND ativo=1 LIMIT 1",
      [alunoId],
    );
    if (!alunos.length) return res.status(404).json({ sucesso: false, erro: "Aluno não encontrado." });
    const [rows] = await pool.execute(
      "SELECT r.id,r.nome,ur.observacao FROM usuario_restricoes ur JOIN restricoes_alimentares r ON r.id=ur.restricao_id WHERE ur.usuario_id=? AND r.ativo=1 ORDER BY r.nome",
      [alunoId],
    );
    return res.json({ sucesso: true, restricoes: rows });
  } catch (e) {
    console.error("[cardapio] restrições do aluno:", e.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar as restrições do aluno." });
  }
});

app.put("/api/cardapio/admin/alunos/:id/restricoes", exigirAdminCardapio, async (req, res) => {
  const alunoId = Number(req.params.id);
  const ids = Array.isArray(req.body?.restricaoIds) ? req.body.restricaoIds.map(Number) : null;
  if (!Number.isSafeInteger(alunoId) || alunoId <= 0 || !ids ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
    return res.status(400).json({ sucesso: false, erro: "Informe um aluno e restrições válidos." });
  const uniqueIds = [...new Set(ids)];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [alunos] = await conn.execute(
      "SELECT id FROM usuarios WHERE id=? AND tipo='aluno' AND ativo=1 FOR UPDATE",
      [alunoId],
    );
    if (!alunos.length) {
      await conn.rollback();
      return res.status(404).json({ sucesso: false, erro: "Aluno não encontrado." });
    }
    if (uniqueIds.length) {
      const [validas] = await conn.execute(
        "SELECT id FROM restricoes_alimentares WHERE ativo=1 AND id IN (" + uniqueIds.map(() => "?").join(",") + ")",
        uniqueIds,
      );
      if (validas.length !== uniqueIds.length) {
        await conn.rollback();
        return res.status(400).json({ sucesso: false, erro: "Uma ou mais restrições não estão disponíveis." });
      }
    }
    await conn.execute("DELETE FROM usuario_restricoes WHERE usuario_id=?", [alunoId]);
    for (const restricaoId of uniqueIds) {
      await conn.execute(
        "INSERT INTO usuario_restricoes(usuario_id,restricao_id) VALUES(?,?)",
        [alunoId, restricaoId],
      );
    }
    await conn.commit();
    return res.json({ sucesso: true, mensagem: "Restrições do aluno atualizadas.", restricaoIds: uniqueIds });
  } catch (e) {
    await conn.rollback();
    console.error("[cardapio] salvar restrições do aluno:", e.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível salvar as restrições do aluno." });
  } finally {
    conn.release();
  }
});

app.post(
  "/api/cardapio/admin/restricoes",
  exigirAdminCardapio,
  async (req, res) => {
    const nome = String(req.body?.nome || "").trim(),
      descricao = String(req.body?.descricao || "").trim();
    if (nome.length < 2 || nome.length > 120)
      return res.status(400).json({
        sucesso: false,
        erro: "Informe uma restrição entre 2 e 120 caracteres.",
      });
    try {
      const [r] = await pool.execute(
        "INSERT INTO restricoes_alimentares(nome,descricao) VALUES(?,?)",
        [nome, descricao || null],
      );
      res.status(201).json({ sucesso: true, id: r.insertId });
    } catch (e) {
      res.status(e.code === "ER_DUP_ENTRY" ? 409 : 500).json({
        sucesso: false,
        erro:
          e.code === "ER_DUP_ENTRY"
            ? "Restrição já cadastrada."
            : "Não foi possível cadastrar a restrição.",
      });
    }
  },
);

app.put(
  "/api/cardapio/admin/ingredientes/:id/restricoes",
  exigirAdminCardapio,
  async (req, res) => {
    const id = Number(req.params.id),
      restricoes = Array.isArray(req.body?.restricaoIds)
        ? req.body.restricaoIds.map(Number)
        : null;
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !restricoes ||
      restricoes.some((x) => !Number.isSafeInteger(x) || x < 1)
    )
      return res.status(400).json({
        sucesso: false,
        erro: "Informe ingredientes e restrições válidos.",
      });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [ingredient] = await conn.execute(
        "SELECT id FROM ingredientes WHERE id=? FOR UPDATE",
        [id],
      );
      if (!ingredient.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Ingrediente não encontrado." });
      }
      await conn.execute(
        "DELETE FROM ingrediente_restricoes WHERE ingrediente_id=?",
        [id],
      );
      for (const rid of [...new Set(restricoes)])
        await conn.execute(
          "INSERT INTO ingrediente_restricoes(ingrediente_id,restricao_id) VALUES(?,?)",
          [id, rid],
        );
      await conn.commit();
      return res.json({ sucesso: true });
    } catch (e) {
      await conn.rollback();
      console.error("[estoque] movimento:", e.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Não foi possível registrar o movimento.",
      });
    } finally {
      conn.release();
    }
  },
);

async function requireDedAccess(req, res, next) {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const user = rows[0];
    if (!user || !user.ativo)
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    if (!["professor", "adm"].includes(user.tipo))
      return res.status(403).json({
        sucesso: false,
        erro: "Importação do DED disponível apenas para professores e administração.",
      });
    req.dedUser = user;
    next();
  } catch {
    return res.status(401).json({
      sucesso: false,
      erro: "Faça login no GoSchool para importar dados.",
    });
  }
}

app.post("/api/ded/importacoes", requireDedAccess, async (req, res) => {
  const body = req.body || {};
  const turma = String(body.turma || "").trim();
  const disciplina = String(body.disciplina || "").trim();
  const bimestre = String(body.bimestre || "").trim();
  const ano =
    body.ano_letivo == null || body.ano_letivo === ""
      ? null
      : Number(body.ano_letivo);
  const headers = Array.isArray(body.cabecalhos)
    ? body.cabecalhos.map((x) => String(x || "").trim())
    : [];
  const records = Array.isArray(body.registros) ? body.registros : [];

  if (!turma || turma.length > 160)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe uma turma válida." });
  if (
    !disciplina ||
    disciplina.length > 160 ||
    bimestre.length > 40 ||
    (ano !== null && (!Number.isInteger(ano) || ano < 2000 || ano > 2100))
  )
    return res.status(400).json({
      sucesso: false,
      erro: "Informe disciplina, período e ano letivo válidos.",
    });
  if (
    !headers.length ||
    headers.length > 100 ||
    headers.some((h) => !h || h.length > 160) ||
    new Set(headers).size !== headers.length
  )
    return res
      .status(400)
      .json({ sucesso: false, erro: "Cabeçalhos inválidos ou duplicados." });
  if (!records.length || records.length > 3000)
    return res.status(400).json({
      sucesso: false,
      erro: "A importação deve conter de 1 a 3.000 registros.",
    });
  for (const row of records) {
    if (!row || typeof row !== "object" || Array.isArray(row))
      return res
        .status(400)
        .json({ sucesso: false, erro: "Formato de registro inválido." });
    for (const header of headers) {
      const value = row[header] == null ? "" : row[header];
      if (
        !["string", "number", "boolean"].includes(typeof value) ||
        String(value).length > 2000
      )
        return res.status(400).json({
          sucesso: false,
          erro: "Valor inválido ou muito longo em uma das colunas.",
        });
    }
  }

  const normalizar = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const numero = (value) => {
    const text = String(value ?? "")
      .trim()
      .replace(",", ".");
    if (!text || text === "-") return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  };
  const studentColumn = headers[1] || "";
  const studentRows = [];
  const maximaRow =
    records.find((row) => {
      const cells = Object.values(row).map((v) => String(v ?? "").trim());
      return (
        !cells.some((v) => /\d{6,}\s*$/.test(v)) &&
        headers.some(
          (h) =>
            /projeto|prova|feira|avalia|nota/i.test(h) &&
            numero(row[h]) !== null,
        )
      );
    }) || null;

  for (const row of records) {
    const rawStudent = String(row[studentColumn] || "").trim();
    const match = rawStudent.match(/^(.+?)\s+(\d{6,})$/);
    if (!match) continue; // Ignora cabeçalhos auxiliares e a linha de pontuação máxima.
    const matricula = match[2];
    const email = String(row.email || row.Email || "")
      .trim()
      .toLowerCase();
    studentRows.push({ row, nome: match[1].trim(), matricula, email });
  }
  if (!studentRows.length)
    return res.status(400).json({
      sucesso: false,
      erro: "Não encontrei linhas de alunos com matrícula no fim da segunda coluna.",
    });

  const dados = {
    cabecalhos: headers,
    registros: records,
    origem: typeof body.origem === "string" ? body.origem.slice(0, 1000) : "",
    extraido_em:
      typeof body.extraido_em === "string" ? body.extraido_em.slice(0, 80) : "",
    titulo_pagina:
      typeof body.titulo_pagina === "string"
        ? body.titulo_pagina.slice(0, 240)
        : "",
  };
  if (Buffer.byteLength(JSON.stringify(dados), "utf8") > 2 * 1024 * 1024)
    return res
      .status(413)
      .json({ sucesso: false, erro: "O arquivo excede o limite de 2 MB." });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [turmas] = await conn.execute(
      "SELECT id FROM turmas WHERE LOWER(TRIM(nome))=LOWER(TRIM(?)) AND (? IS NULL OR ano_letivo=?) LIMIT 1",
      [turma, ano, ano],
    );
    if (!turmas.length) {
      await conn.rollback();
      return res.status(400).json({
        sucesso: false,
        erro: "A turma informada não foi encontrada. Use o nome cadastrado no GoSchool.",
      });
    }
    const turmaId = turmas[0].id;

    const [alunos] = await conn.execute(
      "SELECT id,nome,email,turma_id FROM usuarios WHERE tipo='aluno' AND ativo=1 AND turma_id=?",
      [turmaId],
    );
    const porMatricula = new Map();
    const porNome = new Map();
    const nomesDuplicados = new Set();
    for (const aluno of alunos) {
      const local = String(aluno.email || "")
        .toLowerCase()
        .split("@")[0];
      const matriculaEmail = local.split(".").pop();
      if (/^\d{6,}$/.test(matriculaEmail))
        porMatricula.set(matriculaEmail, aluno);

      const nomeNormalizado = normalizar(aluno.nome);
      if (nomeNormalizado) {
        if (porNome.has(nomeNormalizado)) nomesDuplicados.add(nomeNormalizado);
        else porNome.set(nomeNormalizado, aluno);
      }
    }

    const [importResult] = await conn.execute(
      "INSERT INTO ded_importacoes (turma,disciplina,ano_letivo,bimestre,total_registros,dados,criado_por) VALUES (?,?,?,?,?,?,?)",
      [
        turma,
        disciplina,
        ano,
        bimestre || null,
        studentRows.length,
        JSON.stringify(dados),
        req.dedUser.id,
      ],
    );
    const importacaoId = importResult.insertId;
    let notasImportadas = 0;
    let faltasImportadas = 0;
    const naoEncontrados = [];

    for (const item of studentRows) {
      // A matrícula é o identificador principal. Se ela não estiver no e-mail
      // cadastrado, tenta o nome completo apenas quando ele é único na turma.
      const nomeNormalizado = normalizar(item.nome);
      const aluno =
        porMatricula.get(item.matricula) ||
        (!nomesDuplicados.has(nomeNormalizado)
          ? porNome.get(nomeNormalizado)
          : null);
      if (!aluno) {
        naoEncontrados.push({ nome: item.nome, matricula: item.matricula });
        continue;
      }

      for (const header of headers) {
        const chave = normalizar(header);
        if (
          !chave ||
          /total de notas|total de faltas|total notas|total faltas/.test(chave)
        )
          continue;
        const nota = numero(item.row[header]);
        if (nota === null) continue;
        const notaMaxima = numero(maximaRow?.[header]);
        if (
          notaMaxima === null ||
          notaMaxima <= 0 ||
          nota < 0 ||
          nota > notaMaxima
        )
          continue;

        await conn.execute(
          "INSERT INTO academico_avaliacoes (aluno_id,professor_id,disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao) VALUES (?,?,?,?,?,?,?,NULL)",
          [
            aluno.id,
            req.dedUser.id,
            disciplina,
            header.slice(0, 160),
            nota,
            notaMaxima,
            (bimestre || (ano ? String(ano) : "DED")).slice(0, 20),
          ],
        );
        notasImportadas++;
      }

      const faltasHeader = headers.find((h) => /total\s+de\s+faltas/i.test(h));
      const faltas = faltasHeader ? numero(item.row[faltasHeader]) : null;
      if (faltas !== null && Number.isInteger(faltas) && faltas >= 0) {
        await conn.execute(
          "INSERT INTO academico_registros (nome_aluno,disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao,criado_por) VALUES (?,?,?,?,?,NULL,?,NULL,?,?)",
          [
            aluno.nome,
            disciplina,
            "Faltas (DED)",
            "Total de faltas informado na exportação do DED",
            faltas,
            bimestre || (ano ? String(ano) : null),
            "Importação DED #" + importacaoId + "; matrícula " + item.matricula,
            req.dedUser.id,
          ],
        );
        faltasImportadas++;
      }
    }

    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      importacaoId,
      total_registros: studentRows.length,
      notas_importadas: notasImportadas,
      totais_faltas_importados: faltasImportadas,
      alunos_nao_encontrados: naoEncontrados,
    });
  } catch (e) {
    await conn.rollback();
    console.error("[DED] importar notas/faltas:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível importar notas e faltas. Nenhuma alteração foi confirmada.",
    });
  } finally {
    conn.release();
  }
});

app.get(
  "/api/ded/importacoes/:id/excel",
  requireDedAccess,
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res
        .status(400)
        .json({ sucesso: false, erro: "Identificador inválido." });
    try {
      const [rows] = await pool.execute(
        "SELECT id,turma,disciplina,ano_letivo,bimestre,total_registros,dados,criado_por,criado_em FROM ded_importacoes WHERE id=? LIMIT 1",
        [id],
      );
      const item = rows[0];
      if (!item)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Importação não encontrada." });
      if (
        req.dedUser.tipo !== "adm" &&
        String(item.criado_por) !== String(req.dedUser.id)
      )
        return res.status(403).json({
          sucesso: false,
          erro: "Você só pode baixar importações que realizou.",
        });
      const data =
        typeof item.dados === "string" ? JSON.parse(item.dados) : item.dados;
      const headers = Array.isArray(data.cabecalhos) ? data.cabecalhos : [];
      const records = Array.isArray(data.registros) ? data.registros : [];
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.json_to_sheet(records, {
        header: headers,
        skipHeader: false,
      });
      XLSX.utils.book_append_sheet(workbook, worksheet, "Dados DED");
      const metadata = [
        ["Campo", "Valor"],
        ["Importação", item.id],
        ["Turma", item.turma],
        ["Disciplina", item.disciplina || ""],
        ["Ano letivo", item.ano_letivo || ""],
        ["Bimestre / período", item.bimestre || ""],
        ["Registros", item.total_registros],
        ["Data da importação", item.criado_em],
        ["Página de origem", data.origem || ""],
        ["Título da página", data.titulo_pagina || ""],
        [
          "Aviso",
          "Dados exportados da tabela visível do DED; confira os valores e o significado de cada coluna.",
        ],
      ];
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet(metadata),
        "Metadados",
      );
      const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="goschool-ded-import-${id}.xlsx"`,
      );
      return res.send(buffer);
    } catch (e) {
      console.error("[DED] gerar Excel:", e.message);
      return res
        .status(500)
        .json({ sucesso: false, erro: "Não foi possível gerar o Excel." });
    }
  },
);

async function requireAcademicAdmin(req, res, next) {
  try {
    const claims = jwt.verify(
      req.cookies[COOKIE_NAME] || "",
      JWT_SECRET || "",
      { issuer: "goschool-auth" },
    );
    const [rows] = await pool.execute(
      "SELECT id,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const u = rows[0];
    if (!u || !u.ativo)
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    if (u.tipo !== "adm")
      return res.status(403).json({
        sucesso: false,
        erro: "Somente a administração pode alterar regras e registrar dados acadêmicos.",
      });
    req.academicAdmin = u;
    next();
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login como administrador." });
  }
}
app.get(
  "/api/academico/configuracao",
  requireAcademicAdmin,
  async (_req, res) => {
    try {
      const [r] = await pool.execute(
        "SELECT configuracao,atualizado_em FROM academico_config WHERE id=1",
      );
      const raw = r[0]?.configuracao;
      res.json({
        sucesso: true,
        configuracao: raw
          ? typeof raw === "string"
            ? JSON.parse(raw)
            : raw
          : {
              escalaNotas: 10,
              mediaMinima: 6,
              frequencia: "aulas",
              limiteFaltas: null,
              criteriosRecuperacao: "",
              campos: [],
            },
        atualizado_em: r[0]?.atualizado_em || null,
      });
    } catch (e) {
      console.error("[academico] config", e.message);
      res
        .status(500)
        .json({ sucesso: false, erro: "Falha ao carregar configuração." });
    }
  },
);
app.put(
  "/api/academico/configuracao",
  requireAcademicAdmin,
  async (req, res) => {
    const c = req.body?.configuracao;
    if (!c || typeof c !== "object" || Array.isArray(c))
      return res
        .status(400)
        .json({ sucesso: false, erro: "Configuração inválida." });
    const escalaNotas = Number(c.escalaNotas),
      mediaMinima = Number(c.mediaMinima ?? 6),
      limiteFaltas =
        c.limiteFaltas === "" || c.limiteFaltas == null
          ? null
          : Number(c.limiteFaltas);
    if (!Number.isFinite(escalaNotas) || escalaNotas <= 0 || escalaNotas > 1000)
      return res
        .status(400)
        .json({ sucesso: false, erro: "Escala de notas inválida." });
    if (!Number.isFinite(mediaMinima) || mediaMinima <= 0 || mediaMinima > 10)
      return res
        .status(400)
        .json({ sucesso: false, erro: "Média mínima inválida. Use um valor entre 0 e 10." });
    if (
      limiteFaltas !== null &&
      (!Number.isInteger(limiteFaltas) ||
        limiteFaltas < 0 ||
        limiteFaltas > 10000)
    )
      return res
        .status(400)
        .json({ sucesso: false, erro: "Limite de faltas inválido." });
    const configuracao = {
      escalaNotas,
      mediaMinima,
      frequencia: ["aulas", "periodos", "dias"].includes(c.frequencia)
        ? c.frequencia
        : "aulas",
      limiteFaltas,
      criteriosRecuperacao: String(c.criteriosRecuperacao || "").slice(0, 2000),
      campos: Array.isArray(c.campos)
        ? c.campos
            .slice(0, 30)
            .map((x) => String(x).trim().slice(0, 100))
            .filter(Boolean)
        : [],
    };
    try {
      await pool.execute(
        "INSERT INTO academico_config(id,configuracao,atualizado_por) VALUES(1,?,?) ON DUPLICATE KEY UPDATE configuracao=VALUES(configuracao),atualizado_por=VALUES(atualizado_por)",
        [JSON.stringify(configuracao), req.academicAdmin.id],
      );
      res.json({ sucesso: true, configuracao });
    } catch (e) {
      console.error("[academico] save", e.message);
      res
        .status(500)
        .json({ sucesso: false, erro: "Falha ao salvar configuração." });
    }
  },
);
app.post("/api/academico/registros", requireAcademicAdmin, async (req, res) => {
  const b = req.body || {},
    nome = String(b.nome_aluno || "").trim(),
    disciplina = String(b.disciplina || "").trim(),
    categoria = String(b.categoria || "").trim(),
    descricao = String(b.descricao || "").trim(),
    valor = b.valor === "" || b.valor == null ? null : Number(b.valor),
    max =
      b.valor_maximo === "" || b.valor_maximo == null
        ? null
        : Number(b.valor_maximo);
  if (
    nome.length < 3 ||
    nome.length > 200 ||
    !disciplina ||
    disciplina.length > 160 ||
    !categoria ||
    categoria.length > 80 ||
    !descricao ||
    descricao.length > 240
  )
    return res.status(400).json({
      sucesso: false,
      erro: "Preencha nome completo, disciplina, tipo e descrição.",
    });
  if (
    (valor !== null && !Number.isFinite(valor)) ||
    (max !== null && (!Number.isFinite(max) || max <= 0))
  )
    return res.status(400).json({ sucesso: false, erro: "Valor inválido." });
  try {
    const [r] = await pool.execute(
      "INSERT INTO academico_registros(nome_aluno,disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao,criado_por) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        nome,
        disciplina,
        categoria,
        descricao,
        valor,
        max,
        String(b.periodo || "").slice(0, 80) || null,
        b.data_registro || null,
        String(b.observacao || "").slice(0, 2000) || null,
        req.academicAdmin.id,
      ],
    );
    res.status(201).json({ sucesso: true, id: r.insertId });
  } catch (e) {
    console.error("[academico] registro", e.message);
    res
      .status(500)
      .json({ sucesso: false, erro: "Falha ao registrar informação." });
  }
});
app.get("/api/academico/meus-dados", async (req, res) => {
  try {
    const claims = jwt.verify(
      req.cookies[COOKIE_NAME] || "",
      JWT_SECRET || "",
      { issuer: "goschool-auth" },
    );
    const [u] = await pool.execute(
      "SELECT nome,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    if (!u[0] || !u[0].ativo || u[0].tipo !== "aluno")
      return res
        .status(403)
        .json({ sucesso: false, erro: "Área exclusiva do aluno." });
    const [rows] = await pool.execute(
      "SELECT disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao FROM academico_registros WHERE LOWER(TRIM(nome_aluno))=LOWER(TRIM(?)) ORDER BY data_registro DESC,id DESC",
      [u[0].nome],
    );
    res.json({ sucesso: true, registros: rows });
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para consultar seus dados." });
  }
});

/* Gerenciamento de turmas */
app.get("/api/admin/turmas", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT t.id, t.nome, t.ano_letivo, t.turno, t.ativa,
             COUNT(u.id) AS total_alunos
      FROM turmas t
      LEFT JOIN usuarios u ON u.turma_id = t.id AND u.tipo = 'aluno'
      GROUP BY t.id, t.nome, t.ano_letivo, t.turno, t.ativa
      ORDER BY t.ano_letivo DESC, t.nome ASC
    `);
    return res.json({
      sucesso: true,
      turmas: rows.map((t) => ({
        ...t,
        id: Number(t.id),
        ano_letivo: Number(t.ano_letivo),
        total_alunos: Number(t.total_alunos),
        ativa: Boolean(t.ativa),
      })),
    });
  } catch (error) {
    console.error("[turmas] listagem:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível carregar as turmas." });
  }
});

app.post("/api/admin/turmas", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const ano = Number(req.body?.ano_letivo);
  const turno = String(req.body?.turno || "integral")
    .trim()
    .toLowerCase();
  if (nome.length < 1 || nome.length > 80) {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um nome de turma entre 1 e 80 caracteres.",
    });
  }
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe um ano letivo válido." });
  }
  if (!["manha", "tarde", "noite", "integral"].includes(turno)) {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione um turno válido." });
  }
  try {
    const [result] = await pool.execute(
      "INSERT INTO turmas (nome, ano_letivo, turno) VALUES (?, ?, ?)",
      [nome, ano, turno],
    );
    return res.status(201).json({
      sucesso: true,
      id: Number(result.insertId),
      mensagem: "Turma criada com sucesso.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        sucesso: false,
        erro: "Já existe uma turma com esse nome, ano e turno.",
      });
    }
    console.error("[turmas] criação:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível criar a turma. Verifique se a migração de turmas foi aplicada.",
    });
  }
});

app.patch("/api/admin/turmas/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const ativa = req.body?.ativa;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof ativa !== "boolean") {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe uma turma e um status válidos." });
  }
  try {
    const [result] = await pool.execute(
      "UPDATE turmas SET ativa = ? WHERE id = ?",
      [ativa, id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM turmas WHERE id = ? LIMIT 1",
        [id],
      );
      if (!rows.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada." });
    }
    return res.json({
      sucesso: true,
      mensagem: ativa ? "Turma ativada." : "Turma desativada.",
    });
  } catch (error) {
    console.error("[turmas] atualização:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível atualizar a turma." });
  }
});

/* Dados do painel do professor: consultas reais do banco, sem depender de rotas antigas de reservas de refeição. */
async function requireDashboardUser(req, res, next) {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id, tipo, ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const user = rows[0];
    if (!user || !user.ativo)
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    if (!["professor", "adm"].includes(user.tipo))
      return res.status(403).json({
        sucesso: false,
        erro: "Acesso exclusivo de professor e administração.",
      });
    req.dashboardUser = user;
    return next();
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para acessar o painel." });
  }
}

app.get("/api/professor/dashboard", requireDashboardUser, async (req, res) => {
  try {
    const [alunosRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM usuarios WHERE tipo='aluno' AND ativo=1",
    );
    const [reservasHojeRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM reservas WHERE data_inicio >= CURDATE() AND data_inicio < DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND status NOT IN ('CANCELADA','REJEITADA','ERRO') AND (?='adm' OR usuario_id=?)",
      [req.dashboardUser.tipo, req.dashboardUser.id],
    );
    const [pendentesRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM reservas WHERE status='PENDENTE' AND (?='adm' OR usuario_id=?)",
      [req.dashboardUser.tipo, req.dashboardUser.id],
    );
    const [refeicoesRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM refeicoes WHERE dia_semana=?",
      [diaAtualCardapio()],
    );
    const [reservas] = await pool.execute(
      `SELECT r.id, r.titulo, r.finalidade,
              DATE_FORMAT(r.data_inicio, '%Y-%m-%dT%H:%i:%s') AS data_inicio,
              r.status, rr.nome AS recurso_nome
       FROM reservas r
       INNER JOIN recursos_reserva rr ON rr.id=r.recurso_id
       WHERE (?='adm' OR r.usuario_id=?)
       ORDER BY r.data_inicio DESC, r.id DESC
       LIMIT 5`,
      [req.dashboardUser.tipo, req.dashboardUser.id],
    );
    return res.json({
      sucesso: true,
      indicadores: {
        alunos: Number(alunosRows[0]?.total || 0),
        reservasHoje: Number(reservasHojeRows[0]?.total || 0),
        reservasPendentes: Number(pendentesRows[0]?.total || 0),
        refeicoesHoje: Number(refeicoesRows[0]?.total || 0),
      },
      reservas: reservas.map((r) => ({
        ...r,
        id: Number(r.id),
        status: String(r.status || "").toLowerCase(),
      })),
    });
  } catch (error) {
    console.error("[professor/dashboard]:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar os dados do painel. Verifique se as migrações de reservas e cardápio foram aplicadas.",
    });
  }
});

/* Restrições alimentares cadastradas pelo próprio aluno. */
app.get("/api/usuario/alergias", async (req, res) => {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [users] = await pool.execute(
      "SELECT id, tipo, ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const user = users[0];
    if (!user || !user.ativo)
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    if (user.tipo !== "aluno")
      return res.status(403).json({
        sucesso: false,
        erro: "Consulta disponível apenas para alunos.",
      });
    const [rows] = await pool.execute(
      `SELECT r.nome, ur.observacao
       FROM usuario_restricoes ur
       INNER JOIN restricoes_alimentares r ON r.id=ur.restricao_id
       WHERE ur.usuario_id=? AND r.ativo=1
       ORDER BY r.nome`,
      [user.id],
    );
    return res.json({
      sucesso: true,
      alergias: rows.map((row) => ({
        nome: row.nome,
        observacao: row.observacao || null,
      })),
    });
  } catch (error) {
    console.error("[usuario/alergias]:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível consultar suas restrições alimentares.",
    });
  }
});

/* Reservas de ambientes e recursos escolares. */
async function requireReservaAccess(req, res, next) {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id,nome,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const user = rows[0];
    if (!user || !user.ativo)
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    if (!["professor", "adm"].includes(user.tipo))
      return res.status(403).json({
        sucesso: false,
        erro: "Reservas disponíveis apenas para professores e administração.",
      });
    req.reservaUser = user;
    return next();
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para acessar as reservas." });
  }
}

app.get("/api/reservas/recursos", requireReservaAccess, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,localizacao,capacidade FROM recursos_reserva WHERE ativo=1 ORDER BY nome",
    );
    return res.json({
      sucesso: true,
      recursos: rows.map((x) => ({
        ...x,
        id: Number(x.id),
        capacidade: x.capacidade == null ? null : Number(x.capacidade),
      })),
    });
  } catch (error) {
    console.error("[reservas/recursos]:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar os ambientes. Verifique se a migração de reservas foi aplicada.",
    });
  }
});

app.get("/api/reservas", requireReservaAccess, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.id,r.recurso_id,r.usuario_id,r.titulo,r.finalidade,
              DATE_FORMAT(r.data_inicio,'%Y-%m-%dT%H:%i:%s') AS data_inicio,
              DATE_FORMAT(r.data_fim,'%Y-%m-%dT%H:%i:%s') AS data_fim,
              r.status,u.nome AS usuario_nome,rr.nome AS recurso_nome
       FROM reservas r
       INNER JOIN usuarios u ON u.id=r.usuario_id
       INNER JOIN recursos_reserva rr ON rr.id=r.recurso_id
       ORDER BY r.data_inicio ASC,r.id ASC`,
    );
    return res.json({
      sucesso: true,
      reservas: rows.map((x) => ({
        ...x,
        id: Number(x.id),
        recurso_id: Number(x.recurso_id),
        usuario_id: Number(x.usuario_id),
      })),
    });
  } catch (error) {
    console.error("[reservas/listar]:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar as reservas. Verifique se a migração de reservas foi aplicada.",
    });
  }
});

app.post("/api/reservas", requireReservaAccess, async (req, res) => {
  const recursoId = Number(req.body?.recurso_id);
  const titulo = String(req.body?.titulo || "").trim();
  const finalidade = String(req.body?.finalidade || "").trim();
  const normalizarData = (value) => {
    const raw = String(value || "")
      .trim()
      .replace("T", " ");
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(raw)) return null;
    return raw.length === 16 ? raw + ":00" : raw;
  };
  const inicio = normalizarData(req.body?.data_inicio);
  const fim = normalizarData(req.body?.data_fim);
  if (!Number.isSafeInteger(recursoId) || recursoId <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione um ambiente válido." });
  if (titulo.length < 3 || titulo.length > 180)
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um título entre 3 e 180 caracteres.",
    });
  if (finalidade.length > 2000)
    return res.status(400).json({
      sucesso: false,
      erro: "A finalidade deve ter até 2.000 caracteres.",
    });
  if (!inicio || !fim)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe data e horário válidos." });
  const inicioDate = new Date(inicio.replace(" ", "T") + "-03:00");
  const fimDate = new Date(fim.replace(" ", "T") + "-03:00");
  if (
    Number.isNaN(inicioDate.getTime()) ||
    Number.isNaN(fimDate.getTime()) ||
    fimDate <= inicioDate
  )
    return res.status(400).json({
      sucesso: false,
      erro: "O horário final deve ser posterior ao inicial.",
    });
  if (inicioDate < new Date())
    return res.status(400).json({
      sucesso: false,
      erro: "Não é possível reservar um horário que já passou.",
    });
  if (
    [0, 6].includes(inicioDate.getDay()) ||
    inicioDate.toDateString() !== fimDate.toDateString()
  )
    return res.status(400).json({
      sucesso: false,
      erro: "As reservas devem ocorrer em um dia útil e não podem atravessar a meia-noite.",
    });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [resourceRows] = await conn.execute(
      "SELECT id FROM recursos_reserva WHERE id=? AND ativo=1 FOR UPDATE",
      [recursoId],
    );
    if (!resourceRows.length) {
      await conn.rollback();
      return res
        .status(404)
        .json({ sucesso: false, erro: "Ambiente não encontrado ou inativo." });
    }
    const [conflicts] = await conn.execute(
      "SELECT id FROM reservas WHERE recurso_id=? AND status IN ('PENDENTE','CONFIRMADA') AND data_inicio < ? AND data_fim > ? LIMIT 1",
      [recursoId, fim, inicio],
    );
    if (conflicts.length) {
      await conn.rollback();
      return res.status(409).json({
        sucesso: false,
        erro: "Esse ambiente já está reservado nesse horário. Atualize a página e escolha outro horário.",
      });
    }
    const [result] = await conn.execute(
      "INSERT INTO reservas (recurso_id,usuario_id,titulo,finalidade,data_inicio,data_fim,status) VALUES (?,?,?,?,?,?, 'PENDENTE')",
      [recursoId, req.reservaUser.id, titulo, finalidade || null, inicio, fim],
    );
    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      id: Number(result.insertId),
      mensagem: "Solicitação de reserva registrada.",
    });
  } catch (error) {
    await conn.rollback();
    console.error("[reservas/criar]:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível registrar a reserva." });
  } finally {
    conn.release();
  }
});

app.delete("/api/reservas/:id", requireReservaAccess, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Identificador de reserva inválido." });
  try {
    const [rows] = await pool.execute(
      "SELECT id,usuario_id,status FROM reservas WHERE id=? LIMIT 1",
      [id],
    );
    const reserva = rows[0];
    if (!reserva)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Reserva não encontrada." });
    if (
      req.reservaUser.tipo !== "adm" &&
      String(reserva.usuario_id) !== String(req.reservaUser.id)
    )
      return res.status(403).json({
        sucesso: false,
        erro: "Você só pode cancelar reservas que solicitou.",
      });
    if (!["PENDENTE", "CONFIRMADA"].includes(reserva.status))
      return res.status(409).json({
        sucesso: false,
        erro: "Esta reserva não pode mais ser cancelada.",
      });
    await pool.execute(
      "UPDATE reservas SET status='CANCELADA',cancelado_por=?,cancelado_em=NOW() WHERE id=?",
      [req.reservaUser.id, id],
    );
    return res.json({ sucesso: true, mensagem: "Reserva cancelada." });
  } catch (error) {
    console.error("[reservas/cancelar]:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível cancelar a reserva." });
  }
});

/* APIs de configurações, estoque e desperdício */
async function requireSessionUser(req, res, next) {
  try {
    if (!JWT_SECRET)
      return res
        .status(503)
        .json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id,nome,email,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    if (!rows[0] || !rows[0].ativo)
      return res
        .status(401)
        .json({ sucesso: false, erro: "Sessão inválida ou conta inativa." });
    req.sessionUser = rows[0];
    return next();
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para continuar." });
  }
}

const DEFAULT_USER_PREFERENCES = {
  density: "comfortable",
  theme: "claro",
  cardapio_view: "semanal",
  show_allergens: true,
  highlight_restrictions: true,
  push_enabled: false,
};
/* Módulo acadêmico v2.4 — escopo por ID e turma, nunca por nome. */
function requireAcademicStaff(req, res, next) {
  return requireSessionUser(req, res, () => {
    if (!["professor", "adm"].includes(req.sessionUser.tipo)) {
      return res.status(403).json({
        sucesso: false,
        erro: "Acesso exclusivo de professor ou administração.",
      });
    }
    return next();
  });
}
function requireAcademicTeacher(req, res, next) {
  return requireSessionUser(req, res, () => {
    if (req.sessionUser.tipo !== "professor") {
      return res.status(403).json({
        sucesso: false,
        erro: "Esta operação é exclusiva do perfil Professor.",
      });
    }
    return next();
  });
}

async function professorPodeAcessarAluno(conn, professorId, alunoId) {
  const [rows] = await conn.execute(
    `SELECT u.id,u.turma_id
     FROM usuarios u
     JOIN turmas t ON t.id=u.turma_id AND t.ativa=1
     JOIN academico_turma_professores tp
       ON tp.turma_id=u.turma_id AND tp.professor_id=?
     WHERE u.id=? AND u.tipo='aluno' AND u.ativo=1
     LIMIT 1`,
    [professorId, alunoId],
  );
  return rows[0] || null;
}

app.get("/api/academico/turmas", requireAcademicStaff, async (req, res) => {
  try {
    const [rows] =
      req.sessionUser.tipo === "professor"
        ? await pool.execute(
            "SELECT t.id,t.nome,t.ano_letivo,t.turno FROM turmas t JOIN academico_turma_professores tp ON tp.turma_id=t.id WHERE t.ativa=1 AND tp.professor_id=? ORDER BY t.ano_letivo DESC,t.nome",
            [req.sessionUser.id],
          )
        : await pool.execute(
            "SELECT id,nome,ano_letivo,turno FROM turmas WHERE ativa=1 ORDER BY ano_letivo DESC,nome",
          );
    return res.json({ sucesso: true, turmas: rows });
  } catch (e) {
    console.error("[academico] turmas:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar as turmas vinculadas ao professor.",
    });
  }
});

app.get(
  "/api/academico/turmas/:id/alunos",
  requireAcademicStaff,
  async (req, res) => {
    const turmaId = Number(req.params.id);
    if (!Number.isSafeInteger(turmaId) || turmaId <= 0)
      return res.status(400).json({ sucesso: false, erro: "Turma inválida." });
    try {
      const [turmas] = await pool.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!turmas.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      if (req.sessionUser.tipo === "professor") {
        const [vinculo] = await pool.execute(
          "SELECT 1 FROM academico_turma_professores WHERE turma_id=? AND professor_id=? LIMIT 1",
          [turmaId, req.sessionUser.id],
        );
        if (!vinculo.length)
          return res.status(403).json({
            sucesso: false,
            erro: "Esta turma não está vinculada ao seu perfil. Peça à administração para realizar o vínculo.",
          });
      }
      const [rows] = await pool.execute(
        "SELECT id,nome FROM usuarios WHERE turma_id=? AND tipo='aluno' AND ativo=1 ORDER BY nome",
        [turmaId],
      );
      return res.json({
        sucesso: true,
        alunos: rows.map((x) => ({ id: Number(x.id), nome: x.nome })),
      });
    } catch (e) {
      console.error("[academico] alunos:", e.message);
      return res
        .status(500)
        .json({ sucesso: false, erro: "Não foi possível carregar os alunos." });
    }
  },
);

app.get("/api/admin/academico/professores", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,email FROM usuarios WHERE tipo='professor' AND ativo=1 ORDER BY nome",
    );
    return res.json({
      sucesso: true,
      professores: rows.map((x) => ({
        id: Number(x.id),
        nome: x.nome,
        email: x.email,
      })),
    });
  } catch (e) {
    console.error("[academico] professores:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível carregar os professores.",
    });
  }
});
app.get(
  "/api/admin/academico/turmas/:id/professores",
  requireAdmin,
  async (req, res) => {
    const turmaId = Number(req.params.id);
    if (!Number.isSafeInteger(turmaId) || turmaId <= 0)
      return res.status(400).json({ sucesso: false, erro: "Turma inválida." });
    try {
      const [rows] = await pool.execute(
        "SELECT u.id,u.nome,u.email FROM academico_turma_professores tp JOIN usuarios u ON u.id=tp.professor_id WHERE tp.turma_id=? ORDER BY u.nome",
        [turmaId],
      );
      return res.json({
        sucesso: true,
        professores: rows.map((x) => ({
          id: Number(x.id),
          nome: x.nome,
          email: x.email,
        })),
      });
    } catch (e) {
      console.error("[academico] professores da turma:", e.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Não foi possível carregar os vínculos. Confira a migração acadêmica v2.4.",
      });
    }
  },
);

app.put(
  "/api/admin/academico/turmas/:id/professores",
  requireAdmin,
  async (req, res) => {
    const turmaId = Number(req.params.id);
    const ids = Array.isArray(req.body?.professorIds)
      ? [...new Set(req.body.professorIds.map(Number))]
      : null;
    if (
      !Number.isSafeInteger(turmaId) ||
      turmaId <= 0 ||
      !ids ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
    ) {
      return res.status(400).json({
        sucesso: false,
        erro: "Turma ou lista de professores inválida.",
      });
    }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [turmas] = await conn.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 FOR UPDATE",
        [turmaId],
      );
      if (!turmas.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      }
      if (ids.length) {
        const [teachers] = await conn.execute(
          "SELECT id FROM usuarios WHERE tipo='professor' AND ativo=1 AND id IN (" +
            ids.map(() => "?").join(",") +
            ")",
          ids,
        );
        if (teachers.length !== ids.length) {
          await conn.rollback();
          return res.status(400).json({
            sucesso: false,
            erro: "A lista contém usuário que não é professor ativo.",
          });
        }
      }
      await conn.execute(
        "DELETE FROM academico_turma_professores WHERE turma_id=?",
        [turmaId],
      );
      for (const professorId of ids) {
        await conn.execute(
          "INSERT INTO academico_turma_professores(turma_id,professor_id,vinculado_por) VALUES(?,?,?)",
          [turmaId, professorId, req.auth.sub],
        );
      }
      await conn.commit();
      return res.json({
        sucesso: true,
        mensagem: "Vínculos de professores atualizados.",
      });
    } catch (e) {
      await conn.rollback();
      console.error("[academico] vínculo professor/turma:", e.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Não foi possível atualizar os vínculos.",
      });
    } finally {
      conn.release();
    }
  },
);

/* Chamada em lote: rota consolidada abaixo, com payload `presencas`. */

app.post(
  "/api/academico/lancamentos",
  requireAcademicTeacher,
  async (req, res) => {
    const b = req.body || {};
    const alunoId = Number(b.alunoId);
    const disciplina = String(b.disciplina || "").trim();
    const periodo = String(b.periodoLetivo || "").trim();
    const nota = Number(b.nota);
    let mediaMinima = 6;
    let risco = false;
    const frequencia = Number(b.frequenciaPercentual);
    const avaliacao =
      b.avaliacao && typeof b.avaliacao === "object" ? b.avaliacao : null;
    if (
      !Number.isSafeInteger(alunoId) ||
      alunoId <= 0 ||
      !disciplina ||
      disciplina.length > 80 ||
      !periodo ||
      periodo.length > 20 ||
      !Number.isFinite(nota) ||
      nota < 0 ||
      nota > 10 ||
      !Number.isFinite(frequencia) ||
      frequencia < 0 ||
      frequencia > 100
    ) {
      return res.status(400).json({
        sucesso: false,
        erro: "Informe aluno, disciplina, período, nota e frequência válidos. A nota deve estar entre zero e a média mínima configurada.",
      });
    }
    if (
      avaliacao &&
      (!String(avaliacao.descricao || "").trim() ||
        String(avaliacao.descricao).length > 160 ||
        !Number.isFinite(Number(avaliacao.nota)) ||
        !Number.isFinite(Number(avaliacao.notaMaxima)) ||
        Number(avaliacao.nota) < 0 ||
        Number(avaliacao.notaMaxima) <= 0 ||
        Number(avaliacao.nota) > Number(avaliacao.notaMaxima))
    ) {
      return res
        .status(400)
        .json({ sucesso: false, erro: "Dados da avaliação inválidos." });
    }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [configRows] = await conn.execute(
        "SELECT configuracao FROM academico_config WHERE id=1 LIMIT 1",
      );
      let configuracaoAcademica = configRows[0]?.configuracao || {};
      if (typeof configuracaoAcademica === "string") {
        configuracaoAcademica = JSON.parse(configuracaoAcademica);
      }
      mediaMinima = Number(configuracaoAcademica.mediaMinima ?? 6);
      if (!Number.isFinite(mediaMinima) || mediaMinima <= 0 || mediaMinima > 10) {
        throw new Error("A média mínima institucional está inválida. Peça à administração para revisar as regras acadêmicas.");
      }
      risco = nota < mediaMinima || frequencia < 75;
      const [student] =
        req.sessionUser.tipo === "adm"
          ? await conn.execute(
              "SELECT id,turma_id FROM usuarios WHERE id=? AND tipo='aluno' AND ativo=1 LIMIT 1",
              [alunoId],
            )
          : [
              await professorPodeAcessarAluno(
                conn,
                req.sessionUser.id,
                alunoId,
              ).then((x) => (x ? [x] : [])),
            ];
      if (!student.length) {
        await conn.rollback();
        return res.status(403).json({
          sucesso: false,
          erro: "Aluno não encontrado ou fora das suas turmas.",
        });
      }
      await conn.execute(
        "INSERT INTO desempenho_academico(aluno_id,professor_id,disciplina,nota,media_minima,frequencia_percentual,risco_recuperacao,periodo_letivo) VALUES(?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE professor_id=VALUES(professor_id),nota=VALUES(nota),media_minima=VALUES(media_minima),frequencia_percentual=VALUES(frequencia_percentual),risco_recuperacao=VALUES(risco_recuperacao)",
        [
          alunoId,
          req.sessionUser.id,
          disciplina,
          nota,
          mediaMinima,
          frequencia,
          risco,
          periodo,
        ],
      );
      if (avaliacao) {
        await conn.execute(
          "INSERT INTO academico_avaliacoes(aluno_id,professor_id,disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao) VALUES(?,?,?,?,?,?,?,?)",
          [
            alunoId,
            req.sessionUser.id,
            disciplina,
            String(avaliacao.descricao).trim(),
            Number(avaliacao.nota),
            Number(avaliacao.notaMaxima),
            periodo,
            avaliacao.data || null,
          ],
        );
      }
      if (Array.isArray(b.frequencias)) {
        for (const f of b.frequencias) {
          if (
            !f ||
            !/^\d{4}-\d{2}-\d{2}$/.test(String(f.data || "")) ||
            typeof f.presente !== "boolean"
          ) {
            throw new Error(
              "Registro de frequência inválido. Use data no formato AAAA-MM-DD e presença verdadeiro/falso.",
            );
          }
          await conn.execute(
            "INSERT INTO academico_frequencia(aluno_id,professor_id,disciplina,periodo_letivo,data_aula,presente) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE professor_id=VALUES(professor_id),periodo_letivo=VALUES(periodo_letivo),presente=VALUES(presente)",
            [
              alunoId,
              req.sessionUser.id,
              disciplina,
              periodo,
              f.data,
              f.presente,
            ],
          );
        }
      }
      const eventKey =
        "risco:" +
        alunoId +
        ":" +
        disciplina.toLocaleLowerCase("pt-BR") +
        ":" +
        periodo;
      if (risco) {
        const tituloRisco = "Atenção: risco de recuperação";
        const mensagemRisco =
          "Sua nota ou frequência em " +
          disciplina +
          " está abaixo do limite de atenção. Consulte seu professor.";
        const [createdRisk] = await conn.execute(
          "INSERT IGNORE INTO academico_notificacoes(aluno_id,tipo,disciplina,titulo,mensagem,chave_evento) VALUES(?,'risco_recuperacao',?,?,?,?)",
          [alunoId, disciplina, tituloRisco, mensagemRisco, eventKey],
        );
        if (createdRisk.affectedRows) {
          await enqueueOutboxEvent(conn, {
            chaveEvento: "push:" + eventKey,
            tipoEvento: "notificacao.push.solicitada",
            payload: {
              usuarioId: Number(alunoId),
              titulo: tituloRisco,
              mensagem: mensagemRisco,
              tag: eventKey,
              url: "/aluno.html",
            },
          });
        }
      } else {
        // Remove o alerta ativo quando o lançamento deixa de indicar risco.
        await conn.execute(
          "DELETE FROM academico_notificacoes WHERE aluno_id=? AND tipo='risco_recuperacao' AND chave_evento=?",
          [alunoId, eventKey],
        );
      }
      await enqueueOutboxEvent(conn, {
        chaveEvento: "academico.lancamento:" + crypto.randomUUID(),
        tipoEvento: "academico.lancamento.salvo",
        payload: {
          alunoId,
          professorId: Number(req.sessionUser.id),
          disciplina,
          periodoLetivo: periodo,
          riscoRecuperacao: risco,
        },
      });
      await conn.commit();
      return res.json({
        sucesso: true,
        riscoRecuperacao: risco,
        mensagem: risco
          ? "Lançamento salvo; o aluno foi sinalizado para acompanhamento."
          : "Lançamento acadêmico salvo.",
      });
    } catch (e) {
      await conn.rollback();
      console.error("[academico] lançamento:", e.message);
      return res.status(400).json({
        sucesso: false,
        erro: e.message.startsWith("Registro de frequência")
          ? e.message
          : "Não foi possível salvar o lançamento acadêmico.",
      });
    } finally {
      conn.release();
    }
  },
);

app.get("/api/academico/painel-aluno", async (req, res) => {
  try {
    const claims = jwt.verify(
      req.cookies[COOKIE_NAME] || "",
      JWT_SECRET || "",
      { issuer: "goschool-auth" },
    );
    const [users] = await pool.execute(
      "SELECT id,tipo,ativo,turma_id FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const aluno = users[0];
    if (!aluno || !aluno.ativo || aluno.tipo !== "aluno")
      return res
        .status(403)
        .json({ sucesso: false, erro: "Área exclusiva do aluno." });
    const [desempenho] = await pool.execute(
      "SELECT disciplina,nota,media_minima,frequencia_percentual,risco_recuperacao,periodo_letivo,atualizado_em FROM desempenho_academico WHERE aluno_id=? ORDER BY periodo_letivo DESC,disciplina",
      [aluno.id],
    );
    const [avaliacoes] = await pool.execute(
      "SELECT disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao FROM academico_avaliacoes WHERE aluno_id=? ORDER BY data_avaliacao DESC,id DESC",
      [aluno.id],
    );
    const [frequencias] = await pool.execute(
      "SELECT disciplina,periodo_letivo,COUNT(*) aulas, SUM(presente=1) presencas, ROUND(100*SUM(presente=1)/COUNT(*),2) percentual FROM academico_frequencia WHERE aluno_id=? GROUP BY disciplina,periodo_letivo ORDER BY periodo_letivo DESC,disciplina",
      [aluno.id],
    );
    const [avisos] = await pool.execute(
      "SELECT n.id,n.tipo,n.disciplina,n.titulo,n.mensagem,n.lida_em,n.criado_em,u.nome AS professor FROM academico_notificacoes n LEFT JOIN usuarios u ON u.id=(SELECT a.professor_id FROM academico_avisos a WHERE CONCAT('aviso:',a.id)=n.chave_evento LIMIT 1) WHERE n.aluno_id=? ORDER BY n.criado_em DESC,n.id DESC LIMIT 100",
      [aluno.id],
    );
    // Não incluir registros legados vinculados por nome: nomes não são identificadores
    // únicos e poderiam expor dados acadêmicos de outro estudante.
    return res.json({
      sucesso: true,
      desempenho,
      avaliacoes,
      frequencias,
      notificacoes: avisos,
    });
  } catch (e) {
    console.error("[academico] painel aluno:", e.message);
    return res.status(401).json({
      sucesso: false,
      erro: "Não foi possível carregar o painel acadêmico. Confira a migração v2.4 e sua sessão.",
    });
  }
});

app.post("/api/academico/avisos", requireAcademicTeacher, async (req, res) => {
  const b = req.body || {};
  const turmaId =
    b.turmaId == null || b.turmaId === "" ? null : Number(b.turmaId);
  const alunoId =
    b.alunoId == null || b.alunoId === "" ? null : Number(b.alunoId);
  const disciplina = String(b.disciplina || "").trim();
  const titulo = String(b.titulo || "").trim();
  const mensagem = String(b.mensagem || "").trim();
  if (
    (!turmaId && !alunoId) ||
    (turmaId && alunoId) ||
    (turmaId && (!Number.isSafeInteger(turmaId) || turmaId <= 0)) ||
    (alunoId && (!Number.isSafeInteger(alunoId) || alunoId <= 0)) ||
    !disciplina ||
    disciplina.length > 80 ||
    titulo.length < 3 ||
    titulo.length > 180 ||
    mensagem.length < 3 ||
    mensagem.length > 4000
  ) {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um destinatário (turma ou aluno), disciplina, título e mensagem válidos.",
    });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (turmaId) {
      const [activeClass] = await conn.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!activeClass.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      }
      if (req.sessionUser.tipo === "professor") {
        const [vinculo] = await conn.execute(
          "SELECT 1 FROM academico_turma_professores WHERE turma_id=? AND professor_id=? LIMIT 1",
          [turmaId, req.sessionUser.id],
        );
        if (!vinculo.length) {
          await conn.rollback();
          return res.status(403).json({
            sucesso: false,
            erro: "Esta turma não está vinculada ao seu perfil.",
          });
        }
      }
    }
    let students;
    if (turmaId) {
      const [rows] = await conn.execute(
        "SELECT id FROM usuarios WHERE turma_id=? AND tipo='aluno' AND ativo=1",
        [turmaId],
      );
      students = rows;
    } else {
      const [rows] = await conn.execute(
        "SELECT id,turma_id FROM usuarios WHERE id=? AND tipo='aluno' AND ativo=1",
        [alunoId],
      );
      students = rows;
      if (req.sessionUser.tipo === "professor" && rows[0]) {
        const allowed = await professorPodeAcessarAluno(
          conn,
          req.sessionUser.id,
          alunoId,
        );
        if (!allowed) {
          await conn.rollback();
          return res.status(403).json({
            sucesso: false,
            erro: "O aluno não pertence às suas turmas.",
          });
        }
      }
    }
    if (!students.length) {
      await conn.rollback();
      return res.status(404).json({
        sucesso: false,
        erro: "Nenhum aluno ativo encontrado para o destinatário.",
      });
    }
    const [created] = await conn.execute(
      "INSERT INTO academico_avisos(professor_id,turma_id,aluno_id,disciplina,titulo,mensagem,importante) VALUES(?,?,?,?,?,?,1)",
      [req.sessionUser.id, turmaId, alunoId, disciplina, titulo, mensagem],
    );
    for (const student of students) {
      const avisoChave = "aviso:" + created.insertId;
      const [createdNotification] = await conn.execute(
        "INSERT IGNORE INTO academico_notificacoes(aluno_id,tipo,disciplina,titulo,mensagem,chave_evento) VALUES(?,'aviso_docente',?,?,?,?)",
        [student.id, disciplina, titulo, mensagem, avisoChave],
      );
      if (createdNotification.affectedRows) {
        await enqueueOutboxEvent(conn, {
          chaveEvento: "push:aviso:" + created.insertId + ":" + student.id,
          tipoEvento: "notificacao.push.solicitada",
          payload: {
            usuarioId: Number(student.id),
            titulo,
            mensagem,
            tag: avisoChave,
            url: "/aluno.html",
          },
        });
      }
    }
    await enqueueOutboxEvent(conn, {
      chaveEvento: "academico.aviso:" + created.insertId,
      tipoEvento: "academico.aviso.publicado",
      payload: {
        avisoId: Number(created.insertId),
        professorId: Number(req.sessionUser.id),
        turmaId: turmaId ? Number(turmaId) : null,
        alunoId: alunoId ? Number(alunoId) : null,
        destinatarios: students.length,
      },
    });
    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      avisoId: Number(created.insertId),
      destinatarios: students.length,
      mensagem: "Aviso publicado.",
    });
  } catch (e) {
    await conn.rollback();
    console.error("[academico] aviso:", e.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível publicar o aviso." });
  } finally {
    conn.release();
  }
});

app.patch("/api/academico/notificacoes/:id/lida", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Notificação inválida." });
  try {
    const claims = jwt.verify(
      req.cookies[COOKIE_NAME] || "",
      JWT_SECRET || "",
      { issuer: "goschool-auth" },
    );
    const [r] = await pool.execute(
      "UPDATE academico_notificacoes SET lida_em=COALESCE(lida_em,NOW()) WHERE id=? AND aluno_id=? AND EXISTS(SELECT 1 FROM usuarios WHERE id=? AND tipo='aluno' AND ativo=1)",
      [id, claims.sub, claims.sub],
    );
    if (!r.affectedRows)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Notificação não encontrada." });
    return res.json({ sucesso: true });
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para continuar." });
  }
});

/* Inscrição de dispositivos para receber avisos mesmo com o site fechado. */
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

app.get("/api/configuracoes", requireSessionUser, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT preferencias,alergias FROM configuracoes_usuario WHERE usuario_id=? LIMIT 1",
      [req.sessionUser.id],
    );
    const row = rows[0] || {};
    const p =
      typeof row.preferencias === "string"
        ? JSON.parse(row.preferencias)
        : row.preferencias || {};
    const a =
      typeof row.alergias === "string"
        ? JSON.parse(row.alergias)
        : row.alergias || [];
    return res.json({
      sucesso: true,
      preferencias: { ...DEFAULT_USER_PREFERENCES, ...p },
      alergias: Array.isArray(a) ? a : [],
    });
  } catch (e) {
    console.error("[configuracoes] GET:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Falha ao carregar configurações. Confira a migração de configurações do usuário.",
    });
  }
});
app.put("/api/configuracoes", requireSessionUser, async (req, res) => {
  const p = req.body?.preferencias;
  if (!p || typeof p !== "object" || Array.isArray(p))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Preferências inválidas." });
  const prefs = {
    density: ["comfortable", "compact", "spacious"].includes(p.density)
      ? p.density
      : "comfortable",
    theme: ["claro", "escuro", "sistema"].includes(p.theme) ? p.theme : "claro",
    cardapio_view: ["diario", "semanal"].includes(p.cardapio_view)
      ? p.cardapio_view
      : "semanal",
    show_allergens: p.show_allergens !== false,
    highlight_restrictions: p.highlight_restrictions !== false,
    push_enabled: p.push_enabled === true,
    reminder_enabled: p.reminder_enabled !== false,
    allergy_alert_enabled: p.allergy_alert_enabled !== false,
    weekly_summary_enabled: p.weekly_summary_enabled === true,
  };
  const allergies = Array.isArray(req.body?.alergias)
    ? [
        ...new Set(
          req.body.alergias
            .filter((x) => typeof x === "string")
            .map((x) => x.trim().slice(0, 100))
            .filter(Boolean),
        ),
      ].slice(0, 100)
    : [];
  try {
    await pool.execute(
      "INSERT INTO configuracoes_usuario(usuario_id,preferencias,alergias) VALUES(?,?,?) ON DUPLICATE KEY UPDATE preferencias=VALUES(preferencias),alergias=VALUES(alergias)",
      [req.sessionUser.id, JSON.stringify(prefs), JSON.stringify(allergies)],
    );
    return res.json({
      sucesso: true,
      preferencias: prefs,
      alergias: allergies,
    });
  } catch (e) {
    console.error("[configuracoes] PUT:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Falha ao salvar configurações. Confira a migração de configurações do usuário.",
    });
  }
});

app.get("/api/admin/estoque", requireAdmin, async (req, res) => {
  const periodos = { hoje: 0, semana: 7, mes: 30, ano: 365 };
  const periodo = Object.prototype.hasOwnProperty.call(periodos, req.query.periodo)
    ? req.query.periodo
    : "mes";
  const categoria = String(req.query.categoria || "todos").trim().slice(0, 80);
  const periodoSql = periodos[periodo] === 0
    ? "DATE(m.criado_em)=CURDATE()"
    : "m.criado_em>=DATE_SUB(NOW(),INTERVAL " + periodos[periodo] + " DAY)";
  const categoriaSql = categoria === "todos" ? "" : " AND i.categoria=?";
  const params = categoria === "todos" ? [] : [categoria];
  try {
    const [items] = await pool.execute(
      "SELECT id,nome,categoria,unidade,estoque_atual,estoque_minimo,ativo FROM estoque_itens ORDER BY nome",
    );
    const [moves] = await pool.execute(
      "SELECT m.id,m.tipo,m.quantidade,m.motivo,m.criado_em,i.nome AS item_nome,i.categoria,i.unidade FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id WHERE " + periodoSql + categoriaSql + " ORDER BY m.criado_em DESC LIMIT 200",
      params,
    );
    const [mt] = await pool.execute(
      "SELECT m.tipo,COALESCE(SUM(m.quantidade),0) total FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id WHERE " + periodoSql + categoriaSql + " GROUP BY m.tipo",
      params,
    );
    const totals = { entrada: 0, saida: 0, perda: 0 };
    mt.forEach((x) => (totals[x.tipo] = Number(x.total)));
    totals.total = totals.entrada + totals.saida + totals.perda;
    const [chartRows] = await pool.execute(
      "SELECT i.id,i.nome,i.unidade,i.estoque_atual,SUM(CASE WHEN m.tipo='entrada' THEN m.quantidade ELSE 0 END) entradas,SUM(CASE WHEN m.tipo='saida' THEN m.quantidade ELSE 0 END) saidas,SUM(CASE WHEN m.tipo='perda' THEN m.quantidade ELSE 0 END) perdas FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id WHERE " + periodoSql + categoriaSql + " GROUP BY i.id,i.nome,i.unidade,i.estoque_atual ORDER BY i.nome",
      params,
    );
    const [w] = await pool.execute(
      "SELECT COALESCE(SUM(alimentos_preparados_kg),0) preparado,COALESCE(SUM(alimentos_descartados_kg),0) descartado FROM desperdicio_registros WHERE data_ref>=DATE_SUB(CURDATE(),INTERVAL 30 DAY)",
    );
    const prep = Number(w[0]?.preparado || 0),
      discard = Number(w[0]?.descartado || 0),
      active = items.filter((x) => Boolean(x.ativo));
    return res.json({
      sucesso: true,
      periodo,
      categoria,
      categorias: [...new Set(items.map((x) => x.categoria).filter(Boolean))].sort(),
      itens: items.map((x) => ({
        ...x,
        id: Number(x.id),
        ativo: Boolean(x.ativo),
        estoque_atual: Number(x.estoque_atual),
        estoque_minimo: Number(x.estoque_minimo),
      })),
      movimentos: moves.map((x) => ({
        ...x,
        quantidade: Number(x.quantidade),
      })),
      graficos: {
        labels: chartRows.map((x) => x.nome + " (" + x.unidade + ")"),
        entradas: chartRows.map((x) => Number(x.entradas)),
        saidas: chartRows.map((x) => Number(x.saidas)),
        perdas: chartRows.map((x) => Number(x.perdas)),
        taxaSaida: chartRows.map((x) => {
          const disponivel = Number(x.estoque_atual) + Number(x.saidas) + Number(x.perdas);
          return disponivel > 0 ? Number(((Number(x.saidas) / disponivel) * 100).toFixed(1)) : 0;
        }),
        taxaDesperdicio: chartRows.map((x) => {
          const disponivel = Number(x.estoque_atual) + Number(x.saidas) + Number(x.perdas);
          return disponivel > 0 ? Number(((Number(x.perdas) / disponivel) * 100).toFixed(1)) : 0;
        }),
      },
      resumo: {
        itens: items.length,
        baixo: active.filter(
          (x) => Number(x.estoque_atual) <= Number(x.estoque_minimo),
        ).length,
        saldo: active.filter((x) => Number(x.estoque_atual) > 0).length,
        desperdicioPercentual: prep
          ? Number(((discard / prep) * 100).toFixed(1))
          : 0,
        usoPercentual: chartRows.length
          ? Number((chartRows.reduce((sum, x) => {
              const disponivel = Number(x.estoque_atual) + Number(x.saidas) + Number(x.perdas);
              return sum + (disponivel > 0 ? (Number(x.saidas) / disponivel) * 100 : 0);
            }, 0) / chartRows.length).toFixed(1))
          : 0,
        movimentos: totals,
      },
    });
  } catch (e) {
    console.error("[estoque] GET:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Falha ao consultar estoque. Confira as migrações de estoque.",
    });
  }
});
app.post("/api/admin/estoque/itens", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim(),
    categoria = String(req.body?.categoria || "outros").trim(),
    unidade = String(req.body?.unidade || "un"),
    min = Number(req.body?.estoque_minimo ?? 0);
  if (
    nome.length < 2 ||
    nome.length > 160 ||
    !categoria ||
    categoria.length > 80 ||
    !["kg", "g", "L", "mL", "un", "pacote"].includes(unidade) ||
    !Number.isFinite(min) ||
    min < 0
  )
    return res.status(400).json({
      sucesso: false,
      erro: "Informe nome, unidade e estoque mínimo válidos.",
    });
  try {
    const [r] = await pool.execute(
      "INSERT INTO estoque_itens(nome,categoria,unidade,estoque_minimo) VALUES(?,?,?,?)",
      [nome, categoria, unidade, min],
    );
    return res.status(201).json({
      sucesso: true,
      id: Number(r.insertId),
      mensagem: "Item cadastrado.",
    });
  } catch (e) {
    return res.status(e.code === "ER_DUP_ENTRY" ? 409 : 500).json({
      sucesso: false,
      erro:
        e.code === "ER_DUP_ENTRY"
          ? "Já existe um item com esse nome."
          : "Não foi possível cadastrar o item.",
    });
  }
});
app.post("/api/admin/estoque/movimentos", requireAdmin, async (req, res) => {
  const itemId = Number(req.body?.item_id),
    qty = Number(req.body?.quantidade),
    type = String(req.body?.tipo || ""),
    reason = String(req.body?.motivo || "")
      .trim()
      .slice(0, 240);
  if (
    !Number.isSafeInteger(itemId) ||
    itemId <= 0 ||
    !["entrada", "saida", "perda"].includes(type) ||
    !Number.isFinite(qty) ||
    qty <= 0
  )
    return res.status(400).json({
      sucesso: false,
      erro: "Informe item, tipo e quantidade válidos.",
    });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      "SELECT id,estoque_atual FROM estoque_itens WHERE id=? AND ativo=1 FOR UPDATE",
      [itemId],
    );
    if (!rows.length) {
      await conn.rollback();
      return res
        .status(404)
        .json({ sucesso: false, erro: "Item não encontrado ou inativo." });
    }
    const newBalance =
      Number(rows[0].estoque_atual) + (type === "entrada" ? qty : -qty);
    if (newBalance < 0) {
      await conn.rollback();
      return res
        .status(409)
        .json({ sucesso: false, erro: "Saldo insuficiente para essa saída." });
    }
    await conn.execute("UPDATE estoque_itens SET estoque_atual=? WHERE id=?", [
      newBalance,
      itemId,
    ]);
    await conn.execute(
      "INSERT INTO estoque_movimentos(item_id,tipo,quantidade,motivo,criado_por) VALUES(?,?,?,?,?)",
      [itemId, type, qty, reason || null, req.auth.sub],
    );
    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      mensagem: "Movimentação registrada.",
      estoque_atual: newBalance,
    });
  } catch (e) {
    await conn.rollback();
    console.error("[estoque] movimento:", e.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Falha ao registrar movimentação." });
  } finally {
    conn.release();
  }
});

function inicioPeriodoDesperdicio(periodo) {
  if (periodo === "hoje") return "CURDATE()";
  if (periodo === "mes") return "DATE_SUB(CURDATE(),INTERVAL 1 MONTH)";
  if (periodo === "ano") return "DATE_SUB(CURDATE(),INTERVAL 1 YEAR)";
  return "DATE_SUB(CURDATE(),INTERVAL 7 DAY)";
}
app.get("/api/desperdicio/dashboard", requireAdmin, async (req, res) => {
  const periodo = ["hoje", "semana", "mes", "ano"].includes(req.query.periodo)
    ? req.query.periodo
    : "semana";
  try {
    const [rows] = await pool.execute(
      "SELECT data_ref,refeicao,alimentos_preparados_kg,alimentos_descartados_kg FROM desperdicio_registros WHERE data_ref >= " +
        inicioPeriodoDesperdicio(periodo) +
        " ORDER BY data_ref ASC",
    );
    const prepared = rows.reduce(
        (s, r) => s + Number(r.alimentos_preparados_kg),
        0,
      ),
      discarded = rows.reduce(
        (s, r) => s + Number(r.alimentos_descartados_kg),
        0,
      );
    const byDay = new Map(),
      byMeal = new Map();
    rows.forEach((r) => {
      const day =
          r.data_ref instanceof Date
            ? r.data_ref.toISOString().slice(0, 10)
            : String(r.data_ref).slice(0, 10),
        meal = String(r.refeicao);
      byDay.set(
        day,
        (byDay.get(day) || 0) + Number(r.alimentos_descartados_kg),
      );
      byMeal.set(
        meal,
        (byMeal.get(meal) || 0) + Number(r.alimentos_descartados_kg),
      );
    });
    const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      meals = [...byMeal.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
      rate = prepared ? (discarded / prepared) * 100 : 0;
    const [limits] = await pool.execute(
      "SELECT limite_taxa_percentual FROM desperdicio_configuracoes WHERE id=1",
    );
    const limit = Number(limits[0]?.limite_taxa_percentual ?? 10);
    return res.json({
      sucesso: true,
      kpis: {
        totalDesperdicio: Number(discarded.toFixed(3)),
        refeicoesServidas: rows.length,
        taxaDesperdicio: Number(rate.toFixed(1)),
        economiaEstimada: 0,
      },
      graficos: {
        evolucao: {
          labels: days.map((x) => x[0].slice(5)),
          data: days.map((x) => Number(x[1].toFixed(3))),
        },
        distribuicao: {
          labels: meals.map((x) => x[0]),
          data: meals.map((x) => Number(x[1].toFixed(3))),
        },
      },
      alertas:
        rows.length && rate > limit
          ? [
              {
                nivel: "alerta",
                mensagem:
                  "A taxa de desperdício (" +
                  rate.toFixed(1) +
                  "%) ultrapassou o limite de " +
                  limit.toFixed(1) +
                  "%.",
              },
            ]
          : [],
      tabelas: {
        ingredientes: meals.map((x) => ({
          nome: x[0],
          kg: Number(x[1].toFixed(3)),
          percentual: discarded
            ? Number(((x[1] / discarded) * 100).toFixed(1))
            : 0,
        })),
      },
      resumo: {
        maiorDesperdicio: meals[0]?.[0] || "--",
        menorDesperdicio: meals.length ? meals[meals.length - 1][0] : "--",
      },
    });
  } catch (e) {
    console.error("[desperdicio] dashboard:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Falha ao consultar desperdício. Confira a migração de desperdício.",
    });
  }
});
const uploadDesperdicio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("arquivo");
app.post(
  "/api/desperdicio/importar-excel",
  requireAdmin,
  (req, res, next) =>
    uploadDesperdicio(req, res, (e) =>
      e
        ? res.status(400).json({
            sucesso: false,
            erro: "Arquivo inválido ou maior que 5 MB.",
          })
        : next(),
    ),
  async (req, res) => {
    if (!req.file)
      return res
        .status(400)
        .json({ sucesso: false, erro: "Selecione uma planilha Excel." });
    let records;
    try {
      const wb = XLSX.read(req.file.buffer, {
          type: "buffer",
          cellDates: true,
        }),
        sheet = wb.Sheets[wb.SheetNames[0]];
      records = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
    } catch {
      return res
        .status(400)
        .json({ sucesso: false, erro: "Não foi possível ler a planilha." });
    }
    const norm = (x) =>
      String(x || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
    const value = (row, aliases) => {
      const key = Object.keys(row).find((k) => aliases.includes(norm(k)));
      return key ? row[key] : undefined;
    };
    const valid = [],
      errors = [];
    records.forEach((row, i) => {
      const raw = value(row, ["data", "dataref", "dataregistro", "dia"]),
        date =
          raw instanceof Date
            ? raw.toISOString().slice(0, 10)
            : String(raw || "")
                .trim()
                .slice(0, 10);
      const meal = String(
        value(row, ["refeicao", "prato", "alimento", "nome"]) || "",
      ).trim();
      const prepared = Number(
        value(row, [
          "alimentospreparadoskg",
          "preparadokg",
          "quantidadepreparadakg",
          "preparado",
          "produzido",
        ]),
      );
      const discarded = Number(
        value(row, [
          "alimentosdescartadoskg",
          "descartadokg",
          "quantidadedescartadakg",
          "descartado",
          "desperdicio",
        ]),
      );
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !meal ||
        !Number.isFinite(prepared) ||
        prepared <= 0 ||
        !Number.isFinite(discarded) ||
        discarded < 0 ||
        discarded > prepared
      )
        errors.push({
          linha: i + 2,
          erro: "Data, refeição, preparado ou descartado inválido.",
        });
      else
        valid.push([
          date,
          meal.slice(0, 120),
          prepared,
          discarded,
          req.auth.sub,
        ]);
    });
    if (errors.length)
      return res.status(400).json({
        sucesso: false,
        erro: "A planilha contém linhas inválidas.",
        erros: errors.slice(0, 20),
      });
    if (!valid.length)
      return res
        .status(400)
        .json({ sucesso: false, erro: "A planilha não contém registros." });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of valid)
        await conn.execute(
          "INSERT INTO desperdicio_registros(data_ref,refeicao,alimentos_preparados_kg,alimentos_descartados_kg,criado_por) VALUES(?,?,?,?,?)",
          row,
        );
      await conn.commit();
      return res.json({
        sucesso: true,
        mensagem: valid.length + " registro(s) importado(s).",
      });
    } catch (e) {
      await conn.rollback();
      console.error("[desperdicio] import:", e.message);
      return res.status(500).json({
        sucesso: false,
        erro: "Falha ao gravar os registros importados.",
      });
    } finally {
      conn.release();
    }
  },
);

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
  startChamadaConsumer(pool);
});
