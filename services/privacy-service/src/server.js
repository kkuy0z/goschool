const path=require("path"),crypto=require("crypto");
require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const express=require("express"),cookieParser=require("cookie-parser"),helmet=require("helmet"),jwt=require("jsonwebtoken"),mysql=require("mysql2/promise");
const app=express(),PORT=Number(process.env.PORT||process.env.PRIVACY_PORT||4009),JWT_SECRET=process.env.JWT_SECRET,COOKIE_NAME="goschool_session";
const pool=mysql.createPool({host:process.env.MYSQL_HOST||"127.0.0.1",port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE||"goschool",waitForConnections:true,connectionLimit:8});
app.disable("x-powered-by");app.set("trust proxy",1);app.use(helmet());app.use(express.json({limit:"2mb"}));app.use(cookieParser());
app.use((req,res,next)=>{if(["GET","HEAD","OPTIONS"].includes(req.method))return next();const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});next();});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"privacy-service"});}catch{res.status(503).json({status:"degraded",service:"privacy-service"});}});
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

async function requireSessionUser(req,res,next){
  try{
    if(!JWT_SECRET)return res.status(503).json({sucesso:false,erro:"Autenticação não configurada."});
    const claims=jwt.verify(req.cookies[COOKIE_NAME]||"",JWT_SECRET,{issuer:"goschool-auth"});
    const [rows]=await pool.execute("SELECT id,nome,email,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",[claims.sub]);
    if(!rows[0]||!rows[0].ativo)return res.status(401).json({sucesso:false,erro:"Sessão inválida ou conta inativa."});
    req.sessionUser=rows[0];return next();
  }catch{return res.status(401).json({sucesso:false,erro:"Faça login para continuar."});}
}

app.get("/api/privacidade/dados", requireSessionUser, async (req, res) => {
  try {
    const userId = Number(req.sessionUser.id);
    const [users] = await pool.execute(
      `SELECT id,nome,email,tipo,ativo,turma_id,consentimento_responsavel,
              consentimento_em,responsavel_nome,responsavel_vinculo,criado_em,atualizado_em
       FROM usuarios WHERE id=? LIMIT 1`,
      [userId],
    );
    const [settings] = await pool.execute(
      "SELECT preferencias,alergias FROM configuracoes_usuario WHERE usuario_id=? LIMIT 1",
      [userId],
    );
    const [reservations] = await pool.execute(
      "SELECT id,titulo,finalidade,data_inicio,data_fim,status,criado_em FROM reservas WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 1000",
      [userId],
    );
    const [notifications] = await pool.execute(
      "SELECT id,tipo,titulo,mensagem,chave_evento,lida_em,criado_em FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 1000",
      [userId],
    );
    const [privacyRequests] = await pool.execute(
      "SELECT id,tipo,descricao,status,resposta,analisado_em,criado_em,atualizado_em FROM privacidade_solicitacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 500",
      [userId],
    );

    const academic = {};
    if (req.sessionUser.tipo === "aluno") {
      const [grades] = await pool.execute(
        "SELECT disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao,criado_em FROM academico_avaliacoes WHERE aluno_id=? ORDER BY data_avaliacao DESC,id DESC",
        [userId],
      );
      const [attendance] = await pool.execute(
        "SELECT disciplina,periodo_letivo,data_aula,presente,criado_em FROM academico_frequencia WHERE aluno_id=? ORDER BY data_aula DESC",
        [userId],
      );
      const [performance] = await pool.execute(
        "SELECT disciplina,nota,media_minima,frequencia_percentual,risco_recuperacao,periodo_letivo,atualizado_em FROM desempenho_academico WHERE aluno_id=? ORDER BY periodo_letivo DESC,disciplina",
        [userId],
      );
      const [academicNotifications] = await pool.execute(
        "SELECT tipo,disciplina,titulo,mensagem,lida_em,criado_em FROM academico_notificacoes WHERE aluno_id=? ORDER BY criado_em DESC LIMIT 1000",
        [userId],
      );
      const [notices] = await pool.execute(
        `SELECT a.disciplina,a.titulo,a.mensagem,a.publicado_em,u.nome AS professor
         FROM academico_avisos a
         LEFT JOIN usuarios u ON u.id=a.professor_id
         WHERE a.aluno_id=? OR a.turma_id=(SELECT turma_id FROM usuarios WHERE id=?)
         ORDER BY a.publicado_em DESC LIMIT 1000`,
        [userId, userId],
      );
      Object.assign(academic, {
        avaliacoes: grades,
        frequencia: attendance,
        desempenho: performance,
        notificacoes: academicNotifications,
        avisos: notices,
      });
    } else if (req.sessionUser.tipo === "professor") {
      const [grades] = await pool.execute(
        "SELECT aluno_id,disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao,criado_em FROM academico_avaliacoes WHERE professor_id=? ORDER BY criado_em DESC LIMIT 2000",
        [userId],
      );
      const [attendance] = await pool.execute(
        "SELECT aluno_id,disciplina,periodo_letivo,data_aula,presente,criado_em FROM academico_frequencia WHERE professor_id=? ORDER BY data_aula DESC LIMIT 2000",
        [userId],
      );
      const [notices] = await pool.execute(
        "SELECT id,turma_id,aluno_id,disciplina,titulo,mensagem,publicado_em FROM academico_avisos WHERE professor_id=? ORDER BY publicado_em DESC LIMIT 1000",
        [userId],
      );
      Object.assign(academic, { avaliacoes_lancadas: grades, frequencia_lancada: attendance, avisos_publicados: notices });
    }

    const parseJson = (value, fallback) => {
      if (!value) return fallback;
      if (typeof value !== "string") return value;
      try { return JSON.parse(value); } catch { return fallback; }
    };
    const row = settings[0] || {};
    return res.json({
      sucesso: true,
      exportado_em: new Date().toISOString(),
      dados_pessoais: users[0] || null,
      configuracoes: {
        preferencias: parseJson(row.preferencias, {}),
        alergias: parseJson(row.alergias, []),
      },
      reservas: reservations,
      notificacoes: notifications,
      dados_academicos: academic,
      solicitacoes_privacidade: privacyRequests,
      observacao: "A exportação reúne os dados pessoais e registros associados à conta autenticada disponíveis nos módulos integrados do GoSchool. Registros operacionais agregados e dados de terceiros não são incluídos.",
    });
  } catch (error) {
    console.error("[privacidade] export:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível consultar todos os dados associados à conta. Verifique se as migrações dos módulos foram aplicadas." });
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


const server=app.listen(PORT,"0.0.0.0",()=>console.log(`Privacy Service listening on :${PORT}`));
async function shutdown(){server.close(async()=>{await pool.end();process.exit(0);});}
process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
