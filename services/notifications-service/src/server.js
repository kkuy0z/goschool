"use strict";

const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const { createMySqlPool } = require("./mysql-config");
const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const pushNotifications = require("./push-notifications");

const app = express();
const PORT = Number(process.env.NOTIFICATIONS_PORT || 4002);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const CSRF_COOKIE_NAME = "goschool_csrf";

const pool = createMySqlPool({ connectionLimit: 8 });

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "256kb" }));
app.use(cookieParser());

app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();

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

async function requireSessionUser(req, res, next) {
  try {
    if (!req.cookies[COOKIE_NAME]) {
      return res.status(401).json({ sucesso: false, erro: "Faça login para continuar." });
    }
    if (!JWT_SECRET) {
      return res.status(503).json({ sucesso: false, erro: "Autenticação não configurada." });
    }
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const schoolClaims = jwt.verify(
      req.cookies.goschool_active_school || "",
      JWT_SECRET,
      { issuer: "goschool-school-context" },
    );
    if (String(schoolClaims.sub) !== String(claims.sub)) {
      return res.status(403).json({
        sucesso: false,
        codigo: "CONTEXTO_ESCOLA_INVALIDO",
        erro: "Selecione novamente a escola para continuar.",
      });
    }

    const [rows] = await pool.execute(
      `SELECT u.id,u.nome,u.email,u.tipo,u.ativo,eu.papel,e.id AS escola_id,e.slug
       FROM usuarios u
       JOIN escola_usuarios eu ON eu.usuario_id=u.id
       JOIN escolas e ON e.id=eu.escola_id
       JOIN licencas_escola l ON l.escola_id=e.id
       WHERE u.id=? AND eu.escola_id=? AND eu.status='ativo'
         AND e.status='ativa' AND l.status IN ('avaliacao','ativa')
         AND (l.fim_em IS NULL OR l.fim_em>=CURDATE())
       ORDER BY l.id DESC LIMIT 1`,
      [claims.sub, Number(schoolClaims.escolaId)],
    );
    const user = rows[0];
    if (!user || !user.ativo) {
      return res.status(401).json({
        sucesso: false,
        erro: "Sessão inválida ou vínculo escolar inativo.",
      });
    }
    if (
      user.slug !== "escola-estadual-newton-amaral" &&
      process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY !== "true"
    ) {
      return res.status(503).json({
        sucesso: false,
        codigo: "MODULOS_AINDA_NAO_MULTI_TENANT",
        erro: "As notificações desta escola ainda não foram liberadas.",
      });
    }
    const roleMap = { admin_escolar:"adm", professor:"professor", aluno:"aluno", responsavel:"responsavel", servidor:"servidor" };
    req.sessionUser = {
      id:Number(user.id),
      nome:user.nome,
      email:user.email,
      tipo:roleMap[user.papel] || user.tipo,
      papel:user.papel,
    };
    req.school = { id: Number(user.escola_id), slug: user.slug };
    return next();
  } catch (error) {
    const invalidToken = error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError";
    return res.status(invalidToken ? 403 : 503).json({
      sucesso: false,
      erro: invalidToken
        ? "Faça login e selecione uma escola ativa para continuar."
        : "Não foi possível validar o vínculo escolar.",
    });
  }
}

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.json({ status: "ok", service: "notifications-service", database: "ok" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "notifications-service", database: "unavailable" });
  }
});

app.get("/api/notificacoes/push/public-key", requireSessionUser, (_req, res) => {
  const publicKey = pushNotifications.getPublicKey();
  if (!publicKey) {
    return res.status(503).json({
      sucesso: false,
      erro: "Notificações automáticas ainda não foram configuradas.",
    });
  }
  return res.json({ sucesso: true, publicKey });
});

app.post("/api/notificacoes/push/subscribe", requireSessionUser, async (req, res) => {
  const subscription = req.body?.subscription;
  const endpoint = String(subscription?.endpoint || "");
  const p256dh = String(subscription?.keys?.p256dh || "");
  const auth = String(subscription?.keys?.auth || "");
  if (
    !endpoint.startsWith("https://") ||
    endpoint.length > 2048 ||
    !p256dh ||
    !auth ||
    p256dh.length > 255 ||
    auth.length > 255
  ) {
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
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível ativar os avisos neste dispositivo.",
    });
  }
});

app.delete("/api/notificacoes/push/subscribe", requireSessionUser, async (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  if (!endpoint || endpoint.length > 2048) {
    return res.status(400).json({ sucesso: false, erro: "Dispositivo inválido." });
  }
  try {
    await pool.execute(
      "DELETE FROM notificacoes_push_dispositivos WHERE usuario_id=? AND endpoint=?",
      [req.sessionUser.id, endpoint],
    );
    return res.json({ sucesso: true });
  } catch (error) {
    console.error("[push] unsubscribe:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível desativar os avisos neste dispositivo.",
    });
  }
});

app.post("/api/notificacoes/push/test", requireSessionUser, async (req, res) => {
  if (!pushNotifications.getPublicKey()) {
    return res.status(503).json({
      sucesso: false,
      erro: "Os avisos automáticos ainda não foram configurados.",
    });
  }
  try {
    const result = await pushNotifications.sendToUser(pool, req.sessionUser.id, {
      title: "GoSchool",
      body: "Os avisos automáticos estão funcionando neste dispositivo.",
      tag: "goschool-push-test",
      url: "/config.html",
    });
    if (!result.configured) {
      return res.status(503).json({
        sucesso: false,
        erro: "Os avisos automáticos ainda não estão configurados.",
      });
    }
    if (!result.total) {
      return res.status(409).json({
        sucesso: false,
        erro: "Este dispositivo ainda não está inscrito para receber avisos.",
      });
    }
    if (!result.sent) {
      return res.status(502).json({
        sucesso: false,
        erro: "O navegador recusou o envio. Confira a permissão e tente ativar os avisos novamente.",
      });
    }
    return res.json({ sucesso: true, dispositivos: result.sent });
  } catch (error) {
    console.error("[push] test:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível enviar o aviso de teste.",
    });
  }
});

app.get("/api/notificacoes", requireSessionUser, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,tipo,titulo,mensagem,lida_em,criado_em FROM notificacoes WHERE escola_id=? AND usuario_id=? ORDER BY criado_em DESC,id DESC LIMIT 100",
      [req.school.id, req.sessionUser.id],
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

app.patch("/api/notificacoes/:id/lida", requireSessionUser, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de notificação inválido.",
    });
  }
  try {
    const [result] = await pool.execute(
      "UPDATE notificacoes SET lida_em=COALESCE(lida_em,NOW()) WHERE id=? AND escola_id=? AND usuario_id=?",
      [id, req.school.id, req.sessionUser.id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM notificacoes WHERE id=? AND escola_id=? AND usuario_id=? LIMIT 1",
        [id, req.school.id, req.sessionUser.id],
      );
      if (!rows.length) {
        return res.status(404).json({
          sucesso: false,
          erro: "Notificação não encontrada.",
        });
      }
    }
    return res.json({ sucesso: true });
  } catch (error) {
    console.error("[notificacoes] PATCH:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível atualizar a notificação. Confira se a migração foi aplicada.",
    });
  }
});

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Notifications Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
