const path=require("path");const crypto=require("crypto");
require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const { createMySqlPool } = require("./mysql-config");
const express=require("express"),cookieParser=require("cookie-parser"),helmet=require("helmet"),jwt=require("jsonwebtoken"),mysql=require("mysql2/promise"),multer=require("multer"),XLSX=require("xlsx"),amqp=require("amqplib");
const app=express(),PORT=Number(process.env.OPERATIONS_PORT || 4008),JWT_SECRET=process.env.JWT_SECRET,COOKIE_NAME="goschool_session";
const pool=createMySqlPool({ connectionLimit: 10 })
app.disable("x-powered-by");app.set("trust proxy",1);app.use(helmet());app.use(express.json({limit:"2mb"}));app.use(cookieParser());
app.use((req,res,next)=>{if(["GET","HEAD","OPTIONS"].includes(req.method))return next();const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});next();});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"operations-service"});}catch{res.status(503).json({status:"degraded",service:"operations-service"});}});
async function requireAdmin(req, res, next) {
  try {
    if (!req.cookies[COOKIE_NAME]) {
      return res.status(401).json({ sucesso: false, erro: "Faça login para continuar." });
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
      return res.status(503).json({ sucesso: false, codigo: "MODULOS_AINDA_NAO_MULTI_TENANT", erro: "O módulo de operações desta escola ainda não foi liberado." });
    }
    if (user.papel !== "admin_escolar") {
      return res.status(403).json({ sucesso: false, erro: "Apenas a administração desta escola pode acessar estoque e desperdício." });
    }
    req.auth = claims;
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

app.get("/api/admin/estoque", requireAdmin, async (req, res) => {
  const periodos = { hoje: 0, semana: 7, mes: 30, ano: 365 };
  const periodo = Object.prototype.hasOwnProperty.call(periodos, req.query.periodo)
    ? req.query.periodo
    : "mes";
  const categoria = String(req.query.categoria || "todos").trim().slice(0, 80);
  const periodoSql = periodos[periodo] === 0
    ? "DATE(m.data_movimentacao)=CURDATE()"
    : "m.data_movimentacao>=DATE_SUB(NOW(),INTERVAL " + periodos[periodo] + " DAY)";
  const categoriaSql = categoria === "todos" ? "" : " AND i.categoria=?";
  const params = categoria === "todos" ? [] : [categoria];
  try {
    const [items] = await pool.execute(
      "SELECT id,nome,categoria,unidade,estoque_atual,estoque_minimo,ativo FROM estoque_itens WHERE escola_id=? ORDER BY nome",
      [req.school.id],
    );
    const [moves] = await pool.execute(
      "SELECT m.id,m.tipo,m.quantidade,m.motivo,m.data_movimentacao AS criado_em,i.nome AS item_nome,i.categoria,i.unidade FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id AND i.escola_id=m.escola_id WHERE m.escola_id=? AND " + periodoSql + categoriaSql + " ORDER BY m.data_movimentacao DESC LIMIT 200",
      [req.school.id, ...params],
    );
    const [mt] = await pool.execute(
      "SELECT m.tipo,COALESCE(SUM(m.quantidade),0) total FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id AND i.escola_id=m.escola_id WHERE m.escola_id=? AND " + periodoSql + categoriaSql + " GROUP BY m.tipo",
      [req.school.id, ...params],
    );
    const totals = { entrada: 0, saida: 0, perda: 0 };
    mt.forEach((x) => (totals[x.tipo] = Number(x.total)));
    totals.total = totals.entrada + totals.saida + totals.perda;
    const [chartRows] = await pool.execute(
      "SELECT i.id,i.nome,i.unidade,i.estoque_atual,SUM(CASE WHEN m.tipo='entrada' THEN m.quantidade ELSE 0 END) entradas,SUM(CASE WHEN m.tipo='saida' THEN m.quantidade ELSE 0 END) saidas,SUM(CASE WHEN m.tipo='perda' THEN m.quantidade ELSE 0 END) perdas FROM estoque_movimentos m JOIN estoque_itens i ON i.id=m.item_id AND i.escola_id=m.escola_id WHERE m.escola_id=? AND " + periodoSql + categoriaSql + " GROUP BY i.id,i.nome,i.unidade,i.estoque_atual ORDER BY i.nome",
      [req.school.id, ...params],
    );
    const [w] = await pool.execute(
      "SELECT COALESCE(SUM(alimentos_preparados_kg),0) preparado,COALESCE(SUM(alimentos_descartados_kg),0) descartado FROM desperdicio_registros WHERE escola_id=? AND data_ref>=DATE_SUB(CURDATE(),INTERVAL 30 DAY)",
      [req.school.id],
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
        taxaSaidaDesperdicio: chartRows.map((x) => {
          const disponivel = Number(x.estoque_atual) + Number(x.saidas) + Number(x.perdas);
          const totalSaida = Number(x.saidas) + Number(x.perdas);
          return disponivel > 0 ? Number(((totalSaida / disponivel) * 100).toFixed(1)) : 0;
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
    const [existing] = await pool.execute(
      "SELECT id,nome,categoria,unidade,estoque_atual,estoque_minimo FROM estoque_itens WHERE escola_id=? AND LOWER(TRIM(nome))=LOWER(TRIM(?)) LIMIT 1",
      [req.school.id, nome],
    );
    if (existing.length) {
      return res.status(200).json({
        sucesso: true,
        ja_cadastrado: true,
        id: Number(existing[0].id),
        mensagem: "Este item já está cadastrado. Selecione-o em Registrar movimentação.",
      });
    }
    const [r] = await pool.execute(
      "INSERT INTO estoque_itens(escola_id,nome,categoria,unidade,estoque_minimo) VALUES(?,?,?,?,?)",
      [req.school.id, nome, categoria, unidade, min],
    );
    return res.status(201).json({
      sucesso: true,
      id: Number(r.insertId),
      mensagem: "Item cadastrado.",
    });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY") {
      const [existing] = await pool.execute(
        "SELECT id FROM estoque_itens WHERE escola_id=? AND LOWER(TRIM(nome))=LOWER(TRIM(?)) LIMIT 1",
        [req.school.id, nome],
      );
      if (existing.length) {
        return res.status(200).json({
          sucesso: true,
          ja_cadastrado: true,
          id: Number(existing[0].id),
          mensagem: "Este item já está cadastrado. Selecione-o em Registrar movimentação.",
        });
      }
    }
    console.error("[estoque] cadastro de item:", e.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível cadastrar o item.",
    });
  }
});
app.post("/api/admin/estoque/movimentos", requireAdmin, async (req, res) => {
  const itemId = Number(req.body?.item_id),
    qty = Number(req.body?.quantidade),
    typeInformado = String(req.body?.tipo || ""),
    type = typeInformado === "desperdicio" ? "perda" : typeInformado,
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
      "SELECT id,estoque_atual FROM estoque_itens WHERE id=? AND escola_id=? AND ativo=1 FOR UPDATE",
      [itemId, req.school.id],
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
    await conn.execute("UPDATE estoque_itens SET estoque_atual=? WHERE id=? AND escola_id=?", [
      newBalance,
      itemId,
      req.school.id,
    ]);
    await conn.execute(
      "INSERT INTO estoque_movimentos(escola_id,item_id,tipo,quantidade,motivo,criado_por,data_movimento,data_movimentacao) VALUES(?,?,?,?,?,?,NOW(),NOW())",
      [req.school.id, itemId, type, qty, reason || "Não informado", req.auth.sub],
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

function normalizarRefeicaoGrafico(value) {
  const original = String(value || "").trim();
  const normalized = original
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/\\s+/g, " ");

  // Unifica "Manhã" e "Café da manhã" em uma única categoria no gráfico.
  if (normalized === "manha" || normalized === "cafe da manha") {
    return "Manhã";
  }

  return original;
}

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
      "SELECT data_ref,refeicao,alimentos_preparados_kg,alimentos_descartados_kg FROM desperdicio_registros WHERE escola_id=? AND data_ref >= " +
        inicioPeriodoDesperdicio(periodo) +
        " ORDER BY data_ref ASC",
      [req.school.id],
    );
    const [ingredientRows] = await pool.execute(
      "SELECT ingrediente AS nome, refeicao, " +
        "SUM(alimentos_preparados_kg) AS preparado, " +
        "SUM(alimentos_descartados_kg) AS kg, " +
        "ROUND(SUM(alimentos_descartados_kg) / NULLIF(SUM(alimentos_preparados_kg), 0) * 100, 1) AS percentual " +
        "FROM desperdicio_registros WHERE escola_id=? AND data_ref >= " + inicioPeriodoDesperdicio(periodo) +
        " AND ingrediente IS NOT NULL AND TRIM(ingrediente) <> '' " +
        "GROUP BY ingrediente, refeicao ORDER BY kg DESC LIMIT 100",
      [req.school.id],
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
        meal = normalizarRefeicaoGrafico(r.refeicao);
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
      "SELECT configuracao FROM escola_configuracoes WHERE escola_id=? AND modulo='desperdicio' LIMIT 1",
      [req.school.id],
    );
    const rawWasteConfig = limits[0]?.configuracao;
    const wasteConfig = typeof rawWasteConfig === "string" ? JSON.parse(rawWasteConfig || "{}") : rawWasteConfig || {};
    const limit = Number(wasteConfig.limite_taxa_percentual ?? 10);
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
        ingredientes: ingredientRows.map((item) => ({
          nome: String(item.nome),
          refeicao: String(item.refeicao),
          preparado: Number(Number(item.preparado).toFixed(3)),
          kg: Number(Number(item.kg).toFixed(3)),
          percentual: Number(Number(item.percentual).toFixed(1)),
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
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("arquivo");

const OPERATIONS_QUEUE = process.env.RABBITMQ_OPERATIONS_QUEUE || "goschool.operacoes.import";
const allowedUnits = new Set(["kg", "g", "L", "mL", "un", "pacote"]);

function normalizeHeader(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function readSheet(file) {
  const filename = String(file.originalname || "").toLowerCase();
  if (!filename.endsWith(".xlsx") || file.buffer.length < 4 ||
      file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
    throw new Error("Envie um arquivo Excel .xlsx válido.");
  }
  const workbook = XLSX.read(file.buffer, { type: "buffer", cellDates: true });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!firstSheet) throw new Error("A planilha não possui uma aba de dados.");
  const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: "", raw: false });
  if (!rows.length) throw new Error("A planilha está vazia.");
  if (rows.length > 5000) throw new Error("A planilha excede o limite de 5.000 linhas.");
  return rows;
}

function valueFrom(row, aliases) {
  const key = Object.keys(row).find((name) => aliases.includes(normalizeHeader(name)));
  return key ? row[key] : undefined;
}

function normalizeDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const raw = String(value || "").trim();
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const normalized = iso ? iso[1] : br ? br[3] + "-" + br[2] + "-" + br[1] : "";
  if (!normalized) return "";
  const [year, month, day] = normalized.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? normalized
    : "";
}

function parseNumber(value) {
  if (typeof value === "number") return value;
  return Number(String(value ?? "").trim().replace(",", "."));
}

async function enqueueOperationsImport(tipo, rows, usuarioId, escolaId) {
  const [created] = await pool.execute(
    "INSERT INTO operacoes_importacoes(escola_id,tipo,status,payload_json,total_linhas,criado_por) VALUES(?,?, 'recebida',?,?,?)",
    [escolaId, tipo, JSON.stringify(rows), rows.length, usuarioId],
  );
  const importacaoId = Number(created.insertId);
  let connection;
  let channel;
  try {
    if (!process.env.RABBITMQ_URL) throw new Error("RabbitMQ não está configurado.");
    connection = await amqp.connect(process.env.RABBITMQ_URL);
    channel = await connection.createConfirmChannel();
    await channel.assertQueue(OPERATIONS_QUEUE, { durable: true });
    channel.sendToQueue(
      OPERATIONS_QUEUE,
      Buffer.from(JSON.stringify({ importacaoId, usuarioId: Number(usuarioId), escolaId: Number(escolaId) })),
      {
        persistent: true,
        contentType: "application/json",
        messageId: "operacoes-importacao:" + importacaoId,
        type: "operacoes.importacao.solicitada",
      },
    );
    await channel.waitForConfirms();
    return importacaoId;
  } catch (error) {
    await pool.execute(
      "UPDATE operacoes_importacoes SET status='falhou',erros=?,concluido_em=NOW() WHERE id=? AND escola_id=?",
      [JSON.stringify([{ erro: "Não foi possível confirmar o envio ao RabbitMQ." }]), importacaoId, escolaId],
    );
    throw error;
  } finally {
    try { if (channel) await channel.close(); } catch {}
    try { if (connection) await connection.close(); } catch {}
  }
}

function uploadError(req, res, next) {
  uploadExcel(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        sucesso: false,
        erro: "Arquivo inválido ou maior que 5 MB.",
      });
    }
    return next();
  });
}

async function handleWasteSpreadsheet(req, res) {
  try {
    if (!req.file) return res.status(400).json({ sucesso: false, erro: "Selecione uma planilha Excel." });
    const records = readSheet(req.file);
    const valid = [];
    const errors = [];
    records.forEach((row, index) => {
      const date = normalizeDate(valueFrom(row, ["data", "dataref", "dataregistro", "dia"]));
      const meal = String(valueFrom(row, ["refeicao", "prato"]) || "").trim();
      const ingredient = String(valueFrom(row, ["ingrediente", "insumo", "item"]) || "").trim();
      const prepared = parseNumber(valueFrom(row, ["alimentospreparadoskg", "preparadokg", "quantidadepreparadakg", "preparado", "produzido"]));
      const discarded = parseNumber(valueFrom(row, ["alimentosdescartadoskg", "descartadokg", "quantidadedescartadakg", "descartado", "desperdicio"]));
      if (!date || !meal || meal.length > 120 || ingredient.length > 160 || !Number.isFinite(prepared) || prepared <= 0 || !Number.isFinite(discarded) || discarded < 0 || discarded > prepared) {
        errors.push({ linha: index + 2, erro: "Data, refeição, preparado ou descartado inválido." });
      } else {
        valid.push({ data: date, refeicao: meal, ingrediente: ingredient || null, preparado: prepared, descartado: discarded });
      }
    });
    if (errors.length) return res.status(400).json({ sucesso: false, erro: "A planilha contém linhas inválidas.", erros: errors.slice(0, 30) });
    const id = await enqueueOperationsImport("desperdicio", valid, req.auth.sub, req.school.id);
    return res.status(202).json({
      sucesso: true,
      importacao_id: id,
      status: "recebida",
      total_linhas: valid.length,
      mensagem: "Planilha recebida e encaminhada para processamento. Consulte o status da importação.",
    });
  } catch (error) {
    console.error("[desperdicio] import handler:", error.stack || error.message);
    if (res.headersSent) return;
    const clientError = /arquivo|planilha|vazia|linhas|xlsx/i.test(error.message || "");
    return res.status(clientError ? 400 : 503).json({
      sucesso: false,
      erro: clientError ? error.message : "Não foi possível encaminhar a importação. Tente novamente.",
    });
  }
}

async function handleStockSpreadsheet(req, res) {
  try {
    if (!req.file) return res.status(400).json({ sucesso: false, erro: "Selecione uma planilha Excel." });
    const records = readSheet(req.file);
    const valid = [];
    const errors = [];
    records.forEach((row, index) => {
      const item = String(valueFrom(row, ["insumo", "item", "ingrediente", "nome"]) || "").trim();
      const rawType = normalizeHeader(valueFrom(row, ["tipo", "tipomovimentacao", "movimentacao"]));
      const type = ["entrada", "abastecimento", "recebimento"].includes(rawType)
        ? "entrada"
        : ["saida", "saidaconsumo", "consumo", "saidauso"].includes(rawType)
          ? "saida"
          : ["perda", "desperdicio", "saidadesperdicio", "descarte", "vencido"].includes(rawType)
            ? "perda"
            : "";
      const quantity = parseNumber(valueFrom(row, ["quantidade", "volume", "qtd"]));
      const unitRaw = String(valueFrom(row, ["unidade", "unidadedemedida"]) || "").trim();
      const unit = unitRaw.toLowerCase() === "ml" ? "mL" : unitRaw.toLowerCase() === "l" ? "L" : unitRaw.toLowerCase() === "kg" ? "kg" : unitRaw.toLowerCase() === "g" ? "g" : unitRaw.toLowerCase() === "unidade" ? "un" : unitRaw;
      const date = normalizeDate(valueFrom(row, ["data", "datamovimentacao", "dataregistro"]));
      const justification = String(valueFrom(row, ["justificativa", "motivo", "observacao"]) || "").trim();
      if (!item || item.length > 160 || !type || !Number.isFinite(quantity) || quantity <= 0 || !allowedUnits.has(unit) || !date || justification.length > 240) {
        errors.push({ linha: index + 2, erro: "Insumo, tipo, quantidade, unidade, data ou justificativa inválidos." });
      } else {
        valid.push({ item, tipo: type, quantidade: quantity, unidade: unit, data: date, justificativa: justification });
      }
    });
    if (errors.length) return res.status(400).json({ sucesso: false, erro: "A planilha contém linhas inválidas.", erros: errors.slice(0, 30) });
    const id = await enqueueOperationsImport("estoque", valid, req.auth.sub, req.school.id);
    return res.status(202).json({
      sucesso: true,
      importacao_id: id,
      status: "recebida",
      total_linhas: valid.length,
      mensagem: "Planilha recebida e encaminhada para processamento. Consulte o status da importação.",
    });
  } catch (error) {
    console.error("[estoque] import handler:", error.stack || error.message);
    if (res.headersSent) return;
    const clientError = /arquivo|planilha|vazia|linhas|xlsx/i.test(error.message || "");
    return res.status(clientError ? 400 : 503).json({
      sucesso: false,
      erro: clientError ? error.message : "Não foi possível encaminhar a importação. Tente novamente.",
    });
  }
}

app.post("/api/desperdicio/importar-excel", requireAdmin, uploadError, handleWasteSpreadsheet);
app.post("/api/admin/estoque/importar-excel", requireAdmin, uploadError, handleStockSpreadsheet);

async function getImportStatus(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ sucesso: false, erro: "Identificador de importação inválido." });
  }
  try {
    const [rows] = await pool.execute(
      "SELECT id,tipo,status,total_linhas,linhas_importadas,tentativas,erros,criado_em,atualizado_em,concluido_em FROM operacoes_importacoes WHERE id=? AND escola_id=? LIMIT 1",
      [id, req.school.id],
    );
    if (!rows.length) return res.status(404).json({ sucesso: false, erro: "Importação não encontrada." });
    const row = rows[0];
    return res.json({
      sucesso: true,
      importacao: {
        ...row,
        id: Number(row.id),
        total_linhas: Number(row.total_linhas),
        linhas_importadas: Number(row.linhas_importadas),
        tentativas: Number(row.tentativas),
        erros: typeof row.erros === "string" ? JSON.parse(row.erros) : row.erros || [],
      },
    });
  } catch (error) {
    console.error("[operacoes] import status:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar a importação." });
  }
}

app.get("/api/desperdicio/importacoes/:id", requireAdmin, getImportStatus);
app.get("/api/admin/estoque/importacoes/:id", requireAdmin, getImportStatus);

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Operations Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
