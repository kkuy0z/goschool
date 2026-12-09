const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const { createMySqlPool } = require("./mysql-config");
const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const XLSX = require("xlsx");
const amqp = require("amqplib");
const { enqueueOutboxEvent } = require("./infrastructure/messaging/outbox");

const app = express();
const PORT = Number(process.env.MEALS_PORT || 4006);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const pool = createMySqlPool({ connectionLimit: 10 })
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use((req,res,next)=>{
  if(["GET","HEAD","OPTIONS"].includes(req.method)) return next();
  const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");
  if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))
    return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});
  return next();
});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"meals-service"});}catch{res.status(503).json({status:"degraded",service:"meals-service"});}});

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

async function registrarAlertasAlergia(usuarioId, escolaId, refeicoes) {
  // Restrições cadastradas pela coordenação são globais: entram na avaliação
  // de todos os alunos, independentemente de associação individual.
  const [restrictionRows] = await pool.execute(
    "SELECT id,nome FROM restricoes_alimentares WHERE escola_id=? AND ativo=1",
    [escolaId],
  );
  const [settingsRows] = await pool.execute(
    "SELECT alergias FROM configuracoes_usuario WHERE usuario_id=? LIMIT 1",
    [usuarioId],
  );
  let configuredAllergies = settingsRows[0]?.alergias || [];
  try {
    if (typeof configuredAllergies === "string")
      configuredAllergies = JSON.parse(configuredAllergies);
  } catch {
    configuredAllergies = [];
  }
  if (!Array.isArray(configuredAllergies)) configuredAllergies = [];

  const restrictions = new Set(
    [
      ...restrictionRows.map((row) => row.nome),
      ...configuredAllergies.filter((name) => typeof name === "string"),
    ]
      .map(normalizarTermoAlergia)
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
      "SELECT ri.refeicao_id,ra.nome FROM refeicao_ingredientes ri JOIN ingrediente_restricoes ir ON ir.ingrediente_id=ri.ingrediente_id AND ir.escola_id=ri.escola_id JOIN restricoes_alimentares ra ON ra.id=ir.restricao_id AND ra.escola_id=ri.escola_id AND ra.ativo=1 WHERE ri.escola_id=? AND ri.refeicao_id IN (" +
        mealIds.map(() => "?").join(",") +
        ")",
      [escolaId, ...mealIds],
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
        "INSERT IGNORE INTO notificacoes (escola_id,usuario_id,tipo,titulo,mensagem,chave_evento) VALUES (?,?,?,?,?,?)",
        [escolaId, usuarioId, "alergia", titulo, mensagem, chave],
      );
      if (created.affectedRows) {
        await enqueueOutboxEvent(conn, {
          chaveEvento: "push:alergia:" + usuarioId + ":" + refeicao.id + ":" + (refeicao.dia_semana || "sem-dia"),
          tipoEvento: "notificacao.push.solicitada",
          payload: {
            escolaId: Number(escolaId),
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

const HORARIOS_CARDAPIO = { cafe_manha: '09:30', almoco: '11:25', lanche: '15:30' };

function horarioDaCategoria(categoria) {
  return HORARIOS_CARDAPIO[categoria] || null;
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
    horario: horarioDaCategoria(row.categoria),
  };
}

async function autenticarCardapio(req, res, next) {
  try {
    if (!req.cookies[COOKIE_NAME]) {
      return res.status(401).json({ sucesso: false, erro: "Faça login para acessar o cardápio." });
    }
    if (!JWT_SECRET) {
      return res.status(503).json({ sucesso: false, erro: "Autenticação não configurada." });
    }
    const claims = jwt.verify(req.cookies[COOKIE_NAME], JWT_SECRET, {
      issuer: "goschool-auth",
    });
    const schoolClaims = jwt.verify(
      req.cookies.goschool_active_school || "",
      JWT_SECRET,
      { issuer: "goschool-school-context" },
    );
    if (String(schoolClaims.sub) !== String(claims.sub)) {
      return res.status(403).json({ sucesso: false, codigo: "CONTEXTO_ESCOLA_INVALIDO", erro: "Selecione novamente a escola." });
    }
    const [rows] = await pool.execute(
      `SELECT u.id,u.tipo,u.ativo,eu.papel,e.id AS escola_id,e.slug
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
      return res.status(401).json({ sucesso: false, erro: "Sessão inválida ou vínculo escolar inativo." });
    }
    if (user.slug !== "escola-estadual-newton-amaral" &&
        process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY !== "true") {
      return res.status(503).json({ sucesso: false, codigo: "MODULOS_AINDA_NAO_MULTI_TENANT", erro: "O cardápio desta escola ainda não foi liberado." });
    }
    const roleMap = { admin_escolar:"adm", professor:"professor", aluno:"aluno", responsavel:"responsavel", servidor:"servidor" };
    req.cardapioUser = { id:Number(user.id), tipo:roleMap[user.papel] || user.tipo, papel:user.papel };
    req.school = { id: Number(user.escola_id), slug: user.slug };
    return next();
  } catch (error) {
    const invalidToken = error.name === "JsonWebTokenError" || error.name === "TokenExpiredError";
    return res.status(invalidToken ? 403 : 503).json({
      sucesso: false,
      erro: invalidToken ? "Faça login e selecione uma escola ativa." : "Não foi possível validar o vínculo escolar.",
    });
  }
}

function exigirAdminCardapio(req, res, next) {
  if (req.cardapioUser?.papel !== "admin_escolar") {
    return res.status(403).json({
      sucesso: false,
      erro: "Apenas a administração desta escola pode alterar o cardápio.",
    });
  }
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
    !Array.isArray(body.alergicos) ||
    body.alergicos.some((x) => typeof x !== "string" || !x.trim() || x.length > 80) ||
    (body.alergicos.length === 0 && body.sem_alergenicos !== true) ||
    (body.sem_alergenicos === true && body.alergicos.length > 0)
  )
    return "Selecione os alergênicos ou declare que a refeição não possui alergênicos.";
  return null;
}

function valoresRefeicao(body, userId) {
  return [
    String(body.nome).trim(),
    String(body.descricao || "").trim() || null,
    body.categoria,
    body.dia_semana || null,
    horarioDaCategoria(body.categoria),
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

app.get("/api/cardapio/categorias", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT nome FROM restricoes_alimentares WHERE escola_id=? AND ativo=1 ORDER BY nome",
      [req.school.id],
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
        "SELECT id FROM restricoes_alimentares WHERE escola_id=? AND LOWER(nome)=LOWER(?) LIMIT 1",
        [req.school.id, nome],
      );
      if (existing.length)
        return res.status(409).json({
          sucesso: false,
          erro: "Esse alergênico já está cadastrado.",
        });
      const [result] = await pool.execute(
        "INSERT INTO restricoes_alimentares(escola_id,nome,descricao) VALUES(?,?,?)",
        [req.school.id, nome, "Alergênico do cardápio"],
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
      "SELECT f.* FROM refeicoes f WHERE f.escola_id=? AND f.dia_semana = ? ORDER BY f.horario, f.id",
      [req.school.id, diaAtualCardapio()],
    );
    const cardapio = await registrarAlertasAlergia(
      req.cardapioUser.id,
      req.school.id,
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
      "SELECT f.* FROM refeicoes f WHERE f.escola_id=? ORDER BY FIELD(f.dia_semana,'segunda','terca','quarta','quinta','sexta','sabado'), f.horario, f.id",
      [req.school.id],
    );
    const normalizadas = await registrarAlertasAlergia(
      req.cardapioUser.id,
      req.school.id,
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
      "SELECT f.* FROM refeicoes f WHERE f.id=? AND f.escola_id=? LIMIT 1",
      [id, req.school.id],
    );
    if (!rows.length)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Refeição não encontrada." });
    const [cardapio] = await registrarAlertasAlergia(
      req.cardapioUser.id,
      req.school.id,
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
      "INSERT INTO refeicoes (escola_id,nome,descricao,categoria,dia_semana,horario,calorias,proteina,carboidrato,imagem,alergicos,observacoes,criado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [req.school.id, ...values],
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
      "UPDATE refeicoes SET nome=?,descricao=?,categoria=?,dia_semana=?,horario=?,calorias=?,proteina=?,carboidrato=?,imagem=?,alergicos=?,observacoes=? WHERE id=? AND escola_id=?",
      [...values.slice(0, 11), id, req.school.id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute("SELECT id FROM refeicoes WHERE id=? AND escola_id=?", [
        id,
        req.school.id,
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
    const [result] = await pool.execute("DELETE FROM refeicoes WHERE id=? AND escola_id=?", [
      id,
      req.school.id,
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
        horario: horarioDaCategoria(
          {
            cafe: "cafe_manha",
            cafedamanha: "cafe_manha",
            cafeamanha: "cafe_manha",
            almoco: "almoco",
            lanche: "lanche",
          }[normalizarCabecalhoImportacao(get(row, "categoria"))] || "",
        ),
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
        "INSERT INTO cardapio_importacoes(escola_id,arquivo_nome,status,total_linhas,criado_por) VALUES(?,?,'recebida',?,?)",
        [
          req.school.id,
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
          escolaId: req.school.id,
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
            "UPDATE cardapio_importacoes SET status='falhou',erros=?,concluido_em=CURRENT_TIMESTAMP WHERE id=? AND escola_id=?",
            [
              JSON.stringify([
                { erro: "Não foi possível encaminhar a tarefa à fila." },
              ]),
              importacaoId,
              req.school.id,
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
        "SELECT id,arquivo_nome,status,total_linhas,linhas_importadas,erros,criado_em,concluido_em FROM cardapio_importacoes WHERE escola_id=? ORDER BY id DESC LIMIT 100",
        [req.school.id],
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
      // Corrige ingredientes antigos cadastrados antes da associação automática.
      // Só associa termos inequívocos; "farinha" isoladamente não implica trigo.
      const normalizarIngrediente = (valor) =>
        String(valor || "")
          .normalize("NFD")
          .replace(/[\\u0300-\\u036f]/g, "")
          .toLocaleLowerCase("pt-BR")
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      const aliasesConhecidos = {
        leite: ["leite", "leites", "leite em po", "leite condensado", "leite evaporado", "leite integral", "leite desnatado", "queijo", "queijos", "iogurte", "coalhada", "requeijao", "creme de leite", "manteiga", "chantilly", "caseina", "soro do leite"],
        ovos: ["ovo", "ovos", "clara de ovo", "gema de ovo"],
        gluten: ["gluten", "trigo", "farinha de trigo", "cevada", "centeio", "malte"],
        peixes: ["peixe", "peixes", "atum", "sardinha", "tilapia", "salmao", "bacalhau"],
      };
      const nomesRestricao = {
        leite: ["leite", "leites", "leite e derivados"],
        ovos: ["ovo", "ovos"],
        gluten: ["gluten", "trigo"],
        peixes: ["peixe", "peixes"],
      };
      const [ingredientsToRepair] = await pool.execute(
        "SELECT id,nome FROM ingredientes WHERE escola_id=? AND ativo=1",
        [req.school.id],
      );
      const [activeRestrictions] = await pool.execute(
        "SELECT id,nome FROM restricoes_alimentares WHERE escola_id=? AND ativo=1",
        [req.school.id],
      );
      for (const ingredient of ingredientsToRepair) {
        const ingredientName = normalizarIngrediente(ingredient.nome);
        for (const [category, aliases] of Object.entries(aliasesConhecidos)) {
          if (!aliases.includes(ingredientName)) continue;
          const matchingRestriction = activeRestrictions.find((restriction) => {
            const restrictionName = normalizarIngrediente(restriction.nome);
            return nomesRestricao[category].includes(restrictionName) ||
              aliases.includes(restrictionName);
          });
          if (matchingRestriction) {
            await pool.execute(
              "INSERT IGNORE INTO ingrediente_restricoes(escola_id,ingrediente_id,restricao_id) VALUES(?,?,?)",
              [req.school.id, ingredient.id, matchingRestriction.id],
            );
          }
        }
      }

      const [rows] = await pool.execute(
        "SELECT i.id,i.nome,i.ativo,ra.id AS restricao_id,ra.nome AS restricao_nome FROM ingredientes i LEFT JOIN ingrediente_restricoes ir ON ir.ingrediente_id=i.id AND ir.escola_id=i.escola_id LEFT JOIN restricoes_alimentares ra ON ra.id=ir.restricao_id AND ra.escola_id=ir.escola_id AND ra.ativo=1 WHERE i.escola_id=? ORDER BY i.nome,ra.nome",
        [req.school.id],
      );
      const grouped = new Map();
      for (const row of rows) {
        if (!grouped.has(Number(row.id))) grouped.set(Number(row.id), { id: Number(row.id), nome: row.nome, ativo: row.ativo, restricoes: [] });
        if (row.restricao_nome) grouped.get(Number(row.id)).restricoes.push({ id: Number(row.restricao_id), nome: row.restricao_nome });
      }
      res.json({ sucesso: true, ingredientes: [...grouped.values()] });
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
    const nome = String(req.body?.nome || "").trim().replace(/\s+/g, " ");
    if (nome.length < 2 || nome.length > 120)
      return res.status(400).json({
        sucesso: false,
        erro: "Informe um ingrediente entre 2 e 120 caracteres.",
      });

    const normalizar = (valor) =>
      String(valor || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const contemTermo = (texto, termo) => {
      const base = " " + normalizar(texto) + " ";
      const alvo = " " + normalizar(termo) + " ";
      return alvo.trim().length > 0 && base.includes(alvo);
    };
    const compartilhaPalavraRelevante = (primeiro, segundo) => {
      const ignorar = new Set(["com", "sem", "dos", "das", "por", "para", "uma", "uns", "umas"]);
      const palavras = (valor) => normalizar(valor).split(" ").filter((p) => p.length >= 3 && !ignorar.has(p));
      const palavrasSegundo = new Set(palavras(segundo));
      return palavras(primeiro).some((palavra) => palavrasSegundo.has(palavra));
    };

    const aliases = {
      leite: ["leite", "leites", "leite em po", "leite condensado", "leite evaporado", "leite integral", "leite desnatado", "queijo", "queijos", "iogurte", "coalhada", "requeijao", "creme de leite", "manteiga", "chantilly", "caseina", "soro do leite"],
      ovos: ["ovo", "ovos", "clara de ovo", "gema de ovo"],
      gluten: ["gluten", "trigo", "farinha de trigo", "cevada", "centeio", "malte"],
      amendoim: ["amendoim", "pasta de amendoim"],
      soja: ["soja", "tofu", "proteina de soja", "shoyu", "molho shoyu"],
      peixes: ["peixe", "peixes", "atum", "sardinha", "tilapia", "salmao", "bacalhau"],
      crustaceos: ["crustaceo", "crustaceos", "camarao", "caranguejo", "lagosta", "siri"],
      moluscos: ["molusco", "moluscos", "lula", "polvo", "mexilhao", "ostra", "marisco"],
      gergelim: ["gergelim", "tahine", "pasta de gergelim"],
      castanhas: ["castanha", "castanhas", "nozes", "amendoas", "avelas", "pistache", "macadamia", "peca", "pinoli"],
      mostarda: ["mostarda"],
      aipo: ["aipo", "salsao"],
    };
    const canonicos = {
      leite: "leite", ovos: "ovos", gluten: "gluten", amendoim: "amendoim",
      soja: "soja", peixes: "peixes", crustaceos: "crustaceos",
      moluscos: "moluscos", gergelim: "gergelim", castanhas: "castanhas",
      mostarda: "mostarda", aipo: "aipo",
    };
    const nomeNormalizado = normalizar(nome);
    const categoriasDetectadas = Object.entries(aliases)
      .filter(([, termos]) => termos.some((termo) => normalizar(termo) === nomeNormalizado))
      .map(([categoria]) => categoria);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [insert] = await conn.execute(
        "INSERT INTO ingredientes(escola_id,nome) VALUES(?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)",
        [req.school.id, nome],
      );

      // Consulta o cadastro real, incluindo todas as restrições personalizadas.
      const [restricoesCadastradas] = await conn.execute(
        "SELECT id,nome FROM restricoes_alimentares WHERE escola_id=? AND ativo=1",
        [req.school.id],
      );
      const associadas = new Map();

      for (const restricao of restricoesCadastradas) {
        const nomeRestricao = normalizar(restricao.nome);
        if (!nomeRestricao) continue;

        // Compara palavras/frases completas: "ovo" não corresponde a "novo".
        // Aceita também restrições compostas, como "Leite e derivados".
        const correspondenciaDireta =
          contemTermo(nome, restricao.nome) ||
          contemTermo(restricao.nome, nome) ||
          compartilhaPalavraRelevante(nome, restricao.nome);

        const correspondenciaPorAlias = categoriasDetectadas.some((categoria) =>
          nomeRestricao === canonicos[categoria] ||
          aliases[categoria].some((termo) => normalizar(termo) === nomeRestricao),
        );

        if (correspondenciaDireta || correspondenciaPorAlias) {
          await conn.execute(
            "INSERT IGNORE INTO ingrediente_restricoes(escola_id,ingrediente_id,restricao_id) VALUES(?,?,?)",
            [req.school.id, insert.insertId, restricao.id],
          );
          associadas.set(Number(restricao.id), restricao.nome);
        }
      }

      // Mantém o catálogo padrão para alergênicos conhecidos ainda não cadastrados.
      const nomesPadrao = {
        leite: "Leite", ovos: "Ovos", gluten: "Glúten", amendoim: "Amendoim",
        soja: "Soja", peixes: "Peixes", crustaceos: "Crustáceos",
        moluscos: "Moluscos", gergelim: "Gergelim", castanhas: "Castanhas",
        mostarda: "Mostarda", aipo: "Aipo",
      };
      for (const categoria of categoriasDetectadas) {
        const equivalente = restricoesCadastradas.find((item) => {
          const atual = normalizar(item.nome);
          return atual === canonicos[categoria] ||
            aliases[categoria].some((termo) => normalizar(termo) === atual);
        });
        if (equivalente) continue;

        const nomeRestricao = nomesPadrao[categoria];
        const [created] = await conn.execute(
          "INSERT INTO restricoes_alimentares(escola_id,nome,descricao) VALUES(?,?,?)",
          [req.school.id, nomeRestricao, "Alergênico identificado automaticamente no cadastro do ingrediente."],
        );
        await conn.execute(
          "INSERT IGNORE INTO ingrediente_restricoes(escola_id,ingrediente_id,restricao_id) VALUES(?,?,?)",
          [req.school.id, insert.insertId, created.insertId],
        );
        associadas.set(Number(created.insertId), nomeRestricao);
      }

      await conn.commit();
      return res.status(201).json({
        sucesso: true,
        id: insert.insertId,
        nome,
        existente: insert.affectedRows === 0 || insert.affectedRows === 2,
        restricoes: [...associadas.values()],
      });
    } catch (error) {
      await conn.rollback();
      console.error("[cardapio] cadastrar ingrediente e vincular restrições:", error.message);
      return res.status(error.code === "ER_DUP_ENTRY" ? 409 : 500).json({
        sucesso: false,
        erro: error.code === "ER_DUP_ENTRY"
          ? "Ingrediente já cadastrado."
          : "Não foi possível cadastrar o ingrediente e associar suas restrições.",
      });
    } finally {
      conn.release();
    }
  },
);

app.get("/api/cardapio/admin/refeicoes/:id/ingredientes", exigirAdminCardapio, async (req, res) => {
  const mealId = Number(req.params.id);
  if (!Number.isSafeInteger(mealId) || mealId < 1) return res.status(400).json({ sucesso: false, erro: "Refeição inválida." });
  try {
    const [rows] = await pool.execute("SELECT ingrediente_id FROM refeicao_ingredientes WHERE escola_id=? AND refeicao_id=?", [req.school.id, mealId]);
    return res.json({ sucesso: true, ingredienteIds: rows.map(row => Number(row.ingrediente_id)) });
  } catch (error) {
    console.error("[cardapio] consultar ingredientes da refeição:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar os ingredientes da refeição." });
  }
});

app.put("/api/cardapio/admin/refeicoes/:id/ingredientes", exigirAdminCardapio, async (req, res) => {
  const mealId = Number(req.params.id);
  const ids = Array.isArray(req.body?.ingredienteIds) ? req.body.ingredienteIds.map(Number) : null;
  if (!Number.isSafeInteger(mealId) || mealId < 1 || !ids || ids.some(id => !Number.isSafeInteger(id) || id < 1))
    return res.status(400).json({ sucesso: false, erro: "Informe uma refeição e ingredientes válidos." });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [meal] = await conn.execute("SELECT id FROM refeicoes WHERE id=? AND escola_id=? FOR UPDATE", [mealId, req.school.id]);
    if (!meal.length) { await conn.rollback(); return res.status(404).json({ sucesso: false, erro: "Refeição não encontrada." }); }
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length) {
      const [found] = await conn.execute("SELECT id FROM ingredientes WHERE escola_id=? AND id IN (" + uniqueIds.map(() => "?").join(",") + ")", [req.school.id, ...uniqueIds]);
      if (found.length !== uniqueIds.length) { await conn.rollback(); return res.status(400).json({ sucesso: false, erro: "Um ou mais ingredientes não existem." }); }
    }
    await conn.execute("DELETE FROM refeicao_ingredientes WHERE escola_id=? AND refeicao_id=?", [req.school.id, mealId]);
    for (const ingredientId of uniqueIds) await conn.execute("INSERT INTO refeicao_ingredientes(escola_id,refeicao_id,ingrediente_id) VALUES(?,?,?)", [req.school.id, mealId, ingredientId]);
    await conn.commit();
    return res.json({ sucesso: true, ingredienteIds: uniqueIds });
  } catch (error) {
    await conn.rollback();
    console.error("[cardapio] salvar ingredientes da refeição:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível salvar os ingredientes da refeição." });
  } finally { conn.release(); }
});

app.get("/api/cardapio/minhas-restricoes", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.id, r.nome, ur.observacao
       FROM usuario_restricoes ur
       INNER JOIN restricoes_alimentares r ON r.id = ur.restricao_id AND r.escola_id=ur.escola_id
       WHERE ur.escola_id=? AND ur.usuario_id = ? AND r.ativo = 1
       ORDER BY r.nome`,
      [req.school.id, req.cardapioUser.id],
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
        `SELECT id FROM restricoes_alimentares WHERE escola_id=? AND ativo = 1 AND id IN (${placeholders})`,
        [req.school.id, ...uniqueIds],
      );
      if (validas.length !== uniqueIds.length) {
        await conn.rollback();
        return res.status(400).json({
          sucesso: false,
          erro: "Uma ou mais alergias selecionadas não estão disponíveis.",
        });
      }
    }
    await conn.execute("DELETE FROM usuario_restricoes WHERE escola_id=? AND usuario_id = ?", [
      req.school.id,
      req.cardapioUser.id,
    ]);
    for (const id of uniqueIds) {
      await conn.execute(
        "INSERT INTO usuario_restricoes (escola_id,usuario_id, restricao_id) VALUES (?, ?, ?)",
        [req.school.id, req.cardapioUser.id, id],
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

app.get("/api/cardapio/restricoes", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,descricao FROM restricoes_alimentares WHERE escola_id=? AND ativo=1 ORDER BY nome",
      [req.school.id],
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
  async (req, res) => {
    try {
      const [rows] = await pool.execute(
        "SELECT id,nome,descricao,ativo FROM restricoes_alimentares WHERE escola_id=? ORDER BY nome",
        [req.school.id],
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


app.get("/api/cardapio/admin/alunos", exigirAdminCardapio, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT u.id,u.nome,u.email FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id AND eu.escola_id=? AND eu.status='ativo' AND eu.papel='aluno' WHERE u.ativo=1 ORDER BY u.nome",
      [req.school.id],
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
      "SELECT u.id FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id AND eu.escola_id=? AND eu.status='ativo' AND eu.papel='aluno' WHERE u.id=? AND u.ativo=1 LIMIT 1",
      [req.school.id, alunoId],
    );
    if (!alunos.length) return res.status(404).json({ sucesso: false, erro: "Aluno não encontrado." });
    const [rows] = await pool.execute(
      "SELECT r.id,r.nome,ur.observacao FROM usuario_restricoes ur JOIN restricoes_alimentares r ON r.id=ur.restricao_id AND r.escola_id=ur.escola_id WHERE ur.escola_id=? AND ur.usuario_id=? AND r.ativo=1 ORDER BY r.nome",
      [req.school.id, alunoId],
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
      "SELECT u.id FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id AND eu.escola_id=? AND eu.status='ativo' AND eu.papel='aluno' WHERE u.id=? AND u.ativo=1 FOR UPDATE",
      [req.school.id, alunoId],
    );
    if (!alunos.length) {
      await conn.rollback();
      return res.status(404).json({ sucesso: false, erro: "Aluno não encontrado." });
    }
    if (uniqueIds.length) {
      const [validas] = await conn.execute(
        "SELECT id FROM restricoes_alimentares WHERE escola_id=? AND ativo=1 AND id IN (" + uniqueIds.map(() => "?").join(",") + ")",
        [req.school.id, ...uniqueIds],
      );
      if (validas.length !== uniqueIds.length) {
        await conn.rollback();
        return res.status(400).json({ sucesso: false, erro: "Uma ou mais restrições não estão disponíveis." });
      }
    }
    await conn.execute("DELETE FROM usuario_restricoes WHERE escola_id=? AND usuario_id=?", [req.school.id, alunoId]);
    for (const restricaoId of uniqueIds) {
      await conn.execute(
        "INSERT INTO usuario_restricoes(escola_id,usuario_id,restricao_id) VALUES(?,?,?)",
        [req.school.id, alunoId, restricaoId],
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
        "INSERT INTO restricoes_alimentares(escola_id,nome,descricao) VALUES(?,?,?)",
        [req.school.id, nome, descricao || null],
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
        "SELECT id FROM ingredientes WHERE id=? AND escola_id=? FOR UPDATE",
        [id, req.school.id],
      );
      if (!ingredient.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Ingrediente não encontrado." });
      }
      await conn.execute(
        "DELETE FROM ingrediente_restricoes WHERE ingrediente_id=? AND escola_id=?",
        [id, req.school.id],
      );
      for (const rid of [...new Set(restricoes)])
        await conn.execute(
          "INSERT INTO ingrediente_restricoes(escola_id,ingrediente_id,restricao_id) VALUES(?,?,?)",
          [req.school.id, id, rid],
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

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Meals Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
