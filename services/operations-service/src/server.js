const path=require("path");const crypto=require("crypto");
require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const express=require("express"),cookieParser=require("cookie-parser"),helmet=require("helmet"),jwt=require("jsonwebtoken"),mysql=require("mysql2/promise"),multer=require("multer"),XLSX=require("xlsx");
const app=express(),PORT=Number(process.env.PORT||process.env.OPERATIONS_PORT||4008),JWT_SECRET=process.env.JWT_SECRET,COOKIE_NAME="goschool_session";
const pool=mysql.createPool({host:process.env.MYSQL_HOST||"127.0.0.1",port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE||"goschool",waitForConnections:true,connectionLimit:10});
app.disable("x-powered-by");app.set("trust proxy",1);app.use(helmet());app.use(express.json({limit:"2mb"}));app.use(cookieParser());
app.use((req,res,next)=>{if(["GET","HEAD","OPTIONS"].includes(req.method))return next();const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});next();});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"operations-service"});}catch{res.status(503).json({status:"degraded",service:"operations-service"});}});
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


const server=app.listen(PORT,"0.0.0.0",()=>console.log(`Operations Service listening on :${PORT}`));
async function shutdown(){server.close(async()=>{await pool.end();process.exit(0);});}
process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
