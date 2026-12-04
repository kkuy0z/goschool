const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");

const app = express();
const PORT = Number(process.env.PORT || process.env.SETTINGS_PORT || 4005);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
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
  connectionLimit: 10,
});
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const cookieToken = req.cookies.goschool_csrf;
  const headerToken = req.get("X-CSRF-Token");
  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length ||
      !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
    return res.status(403).json({ sucesso: false, erro: "Falha na validação de segurança (CSRF). Recarregue a página e tente novamente." });
  }
  return next();
});
app.get("/health", async (_req, res) => {
  try { await pool.query("SELECT 1"); return res.json({ status: "ok", service: "settings-service" }); }
  catch { return res.status(503).json({ status: "degraded", service: "settings-service" }); }
});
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
const server = app.listen(PORT, "0.0.0.0", () => console.log(`Settings Service listening on :${PORT}`));
async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
