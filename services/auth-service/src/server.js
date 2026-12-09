const { createMySqlPool } = require("./mysql-config");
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
const { OAuth2Client } = require("google-auth-library");

const app = express();
const PORT = Number(process.env.PORT || process.env.AUTH_PORT || 4001);

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim();
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const CSRF_COOKIE_NAME = "goschool_csrf";

const oauth = new OAuth2Client(CLIENT_ID || undefined);

const pool = createMySqlPool({ connectionLimit: 10 })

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



app.use("/api/", generalLimiter);
app.use("/auth/google/callback", authLimiter);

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
    papel_escolar: row.papel_escolar || null,
    escola_id: row.escola_id == null ? null : Number(row.escola_id),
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

    // Enquanto os módulos legados ainda não estiverem isolados por escola,
    // somente contas vinculadas à instituição legada podem iniciar sessão.
    // Se a migração ainda não foi aplicada no ambiente, mantém o fluxo legado.
    let defaultSchoolId = null;
    let allowedMemberships = [];
    let membershipSchemaAvailable = true;
    try {
      const [memberships] = await pool.execute(
        "SELECT DISTINCT e.id,e.slug,eu.papel FROM escola_usuarios eu " +
        "JOIN escolas e ON e.id=eu.escola_id " +
        "JOIN licencas_escola l ON l.escola_id=e.id AND l.status IN ('avaliacao','ativa') " +
        "AND (l.fim_em IS NULL OR l.fim_em>=CURDATE()) " +
        "WHERE eu.usuario_id=? AND eu.status='ativo' AND e.status='ativa'",
        [user.id],
      );
      allowedMemberships = process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY === "true"
        ? memberships
        : memberships.filter((membership) => membership.slug === "escola-estadual-newton-amaral");
      if (!allowedMemberships.length) {
        return res.status(403).json({
          erro: "Sua conta ainda não possui vínculo ativo em uma instituição liberada no GoSchool.",
        });
      }
      if (allowedMemberships.length === 1) defaultSchoolId = Number(allowedMemberships[0].id);
    } catch (membershipError) {
      if (membershipError.code !== "ER_NO_SUCH_TABLE") throw membershipError;
      membershipSchemaAvailable = false;
    }

    const schoolRoleMap = {
      admin_escolar:"adm",
      professor:"professor",
      aluno:"aluno",
      responsavel:"responsavel",
      servidor:"servidor",
    };
    const selectedMembership = allowedMemberships.length === 1 ? allowedMemberships[0] : null;
    const effectiveRole = selectedMembership
      ? schoolRoleMap[selectedMembership.papel]
      : (membershipSchemaAvailable ? null : user.tipo);
    if (selectedMembership && !effectiveRole) {
      return res.status(403).json({erro:"O vínculo escolar possui um papel não reconhecido."});
    }
    if (!membershipSchemaAvailable && !["aluno","professor","adm"].includes(user.tipo)) {
      return res.status(403).json({erro:"Perfil institucional inválido."});
    }
    if (effectiveRole === "aluno" && (
      (user.consentimento_responsavel !== 1 && user.consentimento_responsavel !== true) ||
      !user.consentimento_hash || !user.responsavel_nome || !user.responsavel_vinculo
    )) {
      return res.status(403).json({
        erro:"O cadastro do aluno ainda não possui o consentimento obrigatório do responsável legal. Procure a coordenação.",
      });
    }

    const responseUser = selectedMembership
      ? {...user,tipo:effectiveRole,papel_escolar:selectedMembership.papel,escola_id:Number(selectedMembership.id)}
      : user;

    etapa = "criacao-sessao";
    try {
      await pool.execute(
        "UPDATE usuarios SET ultimo_acesso = NOW() WHERE id = ?",
        [user.id],
      );
    } catch (accessError) {
      console.error("[auth] Falha ao registrar último acesso. Aplique a migração:",accessError.message);
    }
    issueSession(res,responseUser);
    if (defaultSchoolId) {
      const schoolContext = jwt.sign(
        {sub:String(user.id),escolaId:defaultSchoolId},
        JWT_SECRET,
        {expiresIn:"8h",issuer:"goschool-school-context"},
      );
      res.cookie("goschool_active_school",schoolContext,secureCookie());
    }

    const destinations = {
      adm:"/perfis/administrador/adm.html",
      professor:"/perfis/professor/professor.html",
      aluno:"/perfis/aluno/aluno.html",
      servidor:"/escola.html",
      responsavel:"/perfis/compartilhado/inicio.html",
    };
    return res.json({
      sucesso:true,
      usuario:publicUser(responseUser),
      destino:selectedMembership
        ? (destinations[effectiveRole] || "/perfis/compartilhado/inicio.html")
        : (membershipSchemaAvailable ? "/perfis/compartilhado/escolher-escola.html" : (destinations[user.tipo] || "/perfis/compartilhado/inicio.html")),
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
      `SELECT id,nome,email,tipo,ativo,consentimento_responsavel,
              consentimento_hash,responsavel_nome,responsavel_vinculo
       FROM usuarios
       WHERE id=?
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

    let sessionUser = user;
    try {
      const schoolClaims = jwt.verify(
        req.cookies.goschool_active_school || "",
        JWT_SECRET,
        { issuer: "goschool-school-context" },
      );
      if (String(schoolClaims.sub) === String(claims.sub)) {
        const [memberships] = await pool.execute(
          `SELECT eu.papel,eu.escola_id
           FROM escola_usuarios eu
           JOIN escolas e ON e.id=eu.escola_id AND e.status='ativa'
           JOIN licencas_escola l ON l.escola_id=e.id
           WHERE eu.usuario_id=? AND eu.escola_id=? AND eu.status='ativo'
             AND l.status IN ('avaliacao','ativa')
             AND (l.fim_em IS NULL OR l.fim_em>=CURDATE())
           ORDER BY l.id DESC LIMIT 1`,
          [claims.sub, Number(schoolClaims.escolaId)],
        );
        const membership = memberships[0];
        if (membership) {
          const schoolRole = {
            admin_escolar: "adm",
            professor: "professor",
            aluno: "aluno",
            responsavel: "responsavel",
            servidor: "servidor",
          }[membership.papel];
          if (!schoolRole) {
            return res.status(403).json({sucesso:false,erro:"O vínculo escolar possui um papel não reconhecido."});
          }
          if (schoolRole === "aluno" && (
            (user.consentimento_responsavel !== 1 && user.consentimento_responsavel !== true) ||
            !user.consentimento_hash || !user.responsavel_nome || !user.responsavel_vinculo
          )) {
            return res.status(403).json({sucesso:false,erro:"O cadastro do aluno ainda não possui o consentimento obrigatório do responsável legal."});
          }
          sessionUser = {
            ...user,
            tipo:schoolRole,
            papel_escolar:membership.papel,
            escola_id:Number(membership.escola_id),
          };
        }
      }
    } catch {
      // Sem contexto escolar selecionado, mantém o perfil global apenas
      // para permitir que o frontend abra a tela de seleção de escola.
    }

    return res.json({
      sucesso: true,
      usuario: publicUser(sessionUser),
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

  res.clearCookie("goschool_active_school", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });

  res.json({
    sucesso: true,
  });
});



app.listen(PORT, () => {
  console.log(`Auth Service listening on :${PORT}`);
  console.log(`GOOGLE_CLIENT_ID carregado: ${Boolean(CLIENT_ID)}`);
  console.log(`JWT_SECRET carregado: ${Boolean(JWT_SECRET)}`);
});
