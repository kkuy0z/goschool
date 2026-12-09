const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const { createMySqlPool } = require("./mysql-config");

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const app = express();
const PORT = Number(process.env.RESERVATIONS_PORT || 4004);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";

const pool = createMySqlPool({ connectionLimit: 10 })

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
  try {
    await pool.query("SELECT 1");
    return res.json({ status: "ok", service: "reservations-service" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "reservations-service" });
  }
});

async function requireReservaAccess(req, res, next) {
  try {
    if (!req.cookies[COOKIE_NAME]) {
      return res.status(401).json({ sucesso: false, erro: "Faça login para continuar." });
    }
    if (!JWT_SECRET) {
      return res.status(503).json({
        sucesso: false,
        erro: "Autenticação não configurada.",
      });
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
      `SELECT u.id,u.nome,u.tipo,u.ativo,eu.papel,e.id AS escola_id,e.slug,
              l.status AS licenca_status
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
        erro: "As reservas desta escola ainda não foram liberadas.",
      });
    }
    if (!["professor", "admin_escolar"].includes(user.papel)) {
      return res.status(403).json({
        sucesso: false,
        erro: "Reservas disponíveis apenas para professores e administração escolar.",
      });
    }

    req.auth = claims;
    req.school = { id: Number(user.escola_id), slug: user.slug };
    const roleMap = { admin_escolar:"adm", professor:"professor", aluno:"aluno", responsavel:"responsavel", servidor:"servidor" };
    req.reservaUser = {
      id:Number(user.id),
      nome:user.nome,
      tipo:roleMap[user.papel] || user.tipo,
      papel:user.papel,
    };
    return next();
  } catch (error) {
    const invalidContext = error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError";
    return res.status(invalidContext ? 403 : 401).json({
      sucesso: false,
      erro: "Faça login e selecione uma escola ativa para acessar as reservas.",
    });
  }
}

app.get("/api/reservas/recursos", requireReservaAccess, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,localizacao,capacidade FROM recursos_reserva WHERE escola_id=? AND ativo=1 ORDER BY nome",
      [req.school.id],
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
       INNER JOIN recursos_reserva rr ON rr.id=r.recurso_id AND rr.escola_id=r.escola_id
       WHERE r.escola_id=?
       ORDER BY r.data_inicio ASC,r.id ASC`,
      [req.school.id],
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
      "SELECT id FROM recursos_reserva WHERE id=? AND escola_id=? AND ativo=1 FOR UPDATE",
      [recursoId, req.school.id],
    );
    if (!resourceRows.length) {
      await conn.rollback();
      return res
        .status(404)
        .json({ sucesso: false, erro: "Ambiente não encontrado ou inativo." });
    }
    const [conflicts] = await conn.execute(
      "SELECT id FROM reservas WHERE escola_id=? AND recurso_id=? AND status IN ('PENDENTE','CONFIRMADA') AND data_inicio < ? AND data_fim > ? LIMIT 1",
      [req.school.id, recursoId, fim, inicio],
    );
    if (conflicts.length) {
      await conn.rollback();
      return res.status(409).json({
        sucesso: false,
        erro: "Esse ambiente já está reservado nesse horário. Atualize a página e escolha outro horário.",
      });
    }
    const [result] = await conn.execute(
      "INSERT INTO reservas (escola_id,recurso_id,usuario_id,titulo,finalidade,data_inicio,data_fim,status) VALUES (?,?,?,?,?,?,?, 'CONFIRMADA')",
      [req.school.id, recursoId, req.reservaUser.id, titulo, finalidade || null, inicio, fim],
    );
    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      id: Number(result.insertId),
      mensagem: "Reserva confirmada com sucesso.",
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
      "SELECT id,usuario_id,status FROM reservas WHERE id=? AND escola_id=? LIMIT 1",
      [id, req.school.id],
    );
    const reserva = rows[0];
    if (!reserva)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Reserva não encontrada." });
    if (
      req.reservaUser.papel !== "admin_escolar" &&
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
      "UPDATE reservas SET status='CANCELADA',cancelado_por=?,cancelado_em=NOW() WHERE id=? AND escola_id=?",
      [req.reservaUser.id, id, req.school.id],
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

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Reservations Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
