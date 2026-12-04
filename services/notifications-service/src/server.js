"use strict";

const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");
const pushNotifications = require("./push-notifications");

const app = express();
const PORT = Number(process.env.PORT || process.env.NOTIFICATIONS_PORT || 4002);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const CSRF_COOKIE_NAME = "goschool_csrf";

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || "goschool",
  ssl: process.env.MYSQL_SSL === "true"
    ? {
        ca: process.env.MYSQL_SSL_CA || undefined,
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
      }
    : undefined,
  waitForConnections: true,
  connectionLimit: 8,
  enableKeepAlive: true,
});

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
    if (!JWT_SECRET) {
      return res.status(503).json({ sucesso: false, erro: "Autenticação não configurada." });
    }
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const [rows] = await pool.execute(
      "SELECT id,nome,email,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    if (!rows[0] || !rows[0].ativo) {
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida ou conta inativa." });
    }
    req.sessionUser = rows[0];
    return next();
  } catch {
    return res.status(401).json({ sucesso: false, erro: "Faça login para continuar." });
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
      "UPDATE notificacoes SET lida_em=COALESCE(lida_em,NOW()) WHERE id=? AND usuario_id=?",
      [id, req.sessionUser.id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM notificacoes WHERE id=? AND usuario_id=? LIMIT 1",
        [id, req.sessionUser.id],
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

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Notifications Service listening on :${PORT}`);
});

async function shutdown(signal) {
  console.log(`[notifications-service] ${signal}: encerrando...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
