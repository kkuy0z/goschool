const path=require("path");
const crypto=require("crypto");
require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const { createMySqlPool } = require("./mysql-config");
const express=require("express");
const cookieParser=require("cookie-parser");
const helmet=require("helmet");
const jwt=require("jsonwebtoken");
const rateLimit=require("express-rate-limit");
const multer=require("multer");
const XLSX=require("xlsx");
const {enqueueOutboxEvent}=require("./infrastructure/messaging/outbox");
const app=express();
const PORT=Number(process.env.ACADEMIC_PORT || 4007);
const JWT_SECRET=process.env.JWT_SECRET;
const COOKIE_NAME="goschool_session";
const pool=createMySqlPool({ connectionLimit: 10 })
const noticeAttachmentTypes = {".pdf":["application/pdf"],".png":["image/png"],".jpg":["image/jpeg"],".jpeg":["image/jpeg"],".webp":["image/webp"],".txt":["text/plain"],".docx":["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],".xlsx":["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],".pptx":["application/vnd.openxmlformats-officedocument.presentationml.presentation"]};
const uploadNoticeAttachments = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname || "").toLowerCase();
    const mimeTypes = noticeAttachmentTypes[extension];
    if (!mimeTypes || !mimeTypes.includes(file.mimetype)) {
      return callback(new Error("Formato não permitido. Use PDF, imagens, TXT, DOCX, XLSX ou PPTX."));
    }
    return callback(null, true);
  },
}).array("anexos", 5);

function handleNoticeAttachments(req, res, next) {
  uploadNoticeAttachments(req, res, (error) => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Cada anexo pode ter no máximo 10 MB."
      : error.code === "LIMIT_FILE_COUNT"
        ? "Envie no máximo 5 anexos por aviso."
        : error.message || "Não foi possível receber os anexos.";
    return res.status(400).json({ sucesso: false, erro: message });
  });
}


const generalLimiter=rateLimit({windowMs:60*1000,max:120,standardHeaders:true,legacyHeaders:false,message:{sucesso:false,erro:"Muitas requisições. Aguarde um instante."}});
const heavyWriteLimiter=rateLimit({windowMs:60*1000,max:15,standardHeaders:true,legacyHeaders:false,message:{sucesso:false,erro:"Limite atingido. Aguarde 1 minuto."}});
app.disable("x-powered-by");app.set("trust proxy",1);app.use(helmet());app.use(express.json({limit:"2mb"}));app.use(cookieParser());
app.use("/api/",generalLimiter);
app.use("/api/ded/importacoes",heavyWriteLimiter);
app.use((req,res,next)=>{if(["GET","HEAD","OPTIONS"].includes(req.method))return next();const extensionBearer=req.path==="/api/ded/extensao/capturas"&&/^Bearer\\s+\\S+$/i.test(req.get("Authorization")||"");if(req.path==="/api/ded/extensao/trocar"||extensionBearer)return next();const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});return next();});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"academic-service"});}catch{res.status(503).json({status:"degraded",service:"academic-service"});}});

// Mantém o indicador de refeições do painel alinhado ao calendário de São Paulo.
function diaAtualCardapio() {
  const dia = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date()).toLowerCase();

  return {
    monday: "segunda",
    tuesday: "terca",
    wednesday: "quarta",
    thursday: "quinta",
    friday: "sexta",
    saturday: "sabado",
  }[dia] || null;
}

async function requireAdmin(req, res, next) {
  return requireAcademicAdmin(req,res,next);
}

async function requireDedAccess(req, res, next) {
  return requireSessionUser(req, res, () => {
    if (req.sessionUser.tipo !== "professor") {
      return res.status(403).json({ sucesso:false, erro:"Importação do DED disponível apenas para professores." });
    }
    req.dedUser = req.sessionUser;
    return next();
  });
}

async function dedTeacherHasClass(db, req, turmaId) {
  const [links] = await db.execute(
    "SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",
    [req.school.id,turmaId,req.dedUser.id],
  );
  return links.length > 0;
}

const dedExtensionPairLimiter=rateLimit({windowMs:15*60*1000,max:10,standardHeaders:true,legacyHeaders:false,message:{sucesso:false,erro:"Muitas tentativas de pareamento. Aguarde e tente novamente."}});
const dedExtensionTokenLimiter=rateLimit({windowMs:60*1000,max:30,standardHeaders:true,legacyHeaders:false,message:{sucesso:false,erro:"Limite de envios da extensão atingido."}});
const hashDedSecret=(value)=>crypto.createHash("sha256").update(String(value)).digest("hex");
const allowedDedHosts=new Set(["dedmais.educacao.mg.gov.br","www.diarioescolardigital.educacao.mg.gov.br"]);
function dedOriginAllowed(value){
  try { const url=new URL(value); return url.protocol==="https:"&&(allowedDedHosts.has(url.hostname)||url.hostname.endsWith(".dedmais.educacao.mg.gov.br")); }
  catch { return false; }
}
app.post("/api/ded/extensao/parear",dedExtensionPairLimiter,requireDedAccess,async(req,res)=>{
  const code=crypto.randomBytes(24).toString("base64url");
  try {
    await pool.execute(
      "INSERT INTO ded_extension_pairings (code_hash,usuario_id,escola_id,expira_em) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 5 MINUTE))",
      [hashDedSecret(code),req.sessionUser.id,req.school.id],
    );
    return res.status(201).json({sucesso:true,codigo:code,expira_em_segundos:300,orientacao:"Informe este código uma única vez na extensão GoSchool. Não compartilhe o código."});
  } catch(error) {
    console.error("[DED extension] criar pareamento:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível iniciar o pareamento da extensão."});
  }
});
app.post("/api/ded/extensao/trocar",dedExtensionPairLimiter,async(req,res)=>{
  const code=String(req.body?.codigo||"").trim();
  if(!/^[A-Za-z0-9_-]{30,40}$/.test(code))return res.status(400).json({sucesso:false,erro:"Código de pareamento inválido ou expirado."});
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const [rows]=await conn.execute(
      "SELECT p.id,p.usuario_id,p.escola_id,u.ativo,eu.papel,eu.status AS vinculo_status FROM ded_extension_pairings p JOIN usuarios u ON u.id=p.usuario_id JOIN escola_usuarios eu ON eu.usuario_id=p.usuario_id AND eu.escola_id=p.escola_id WHERE p.code_hash=? AND p.consumido_em IS NULL AND p.expira_em>UTC_TIMESTAMP() LIMIT 1 FOR UPDATE",
      [hashDedSecret(code)],
    );
    const pairing=rows[0];
    if(!pairing||!pairing.ativo||pairing.papel!=="professor"||pairing.vinculo_status!=="ativo"){
      await conn.rollback();
      return res.status(401).json({sucesso:false,erro:"Código inválido, expirado ou sem permissão de professor."});
    }
    const token=crypto.randomBytes(32).toString("base64url");
    await conn.execute("UPDATE ded_extension_pairings SET consumido_em=UTC_TIMESTAMP() WHERE id=?",[pairing.id]);
    await conn.execute(
      "INSERT INTO ded_extension_tokens (token_hash,usuario_id,escola_id,expira_em) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 90 DAY))",
      [hashDedSecret(token),pairing.usuario_id,pairing.escola_id],
    );
    await conn.commit();
    return res.status(201).json({sucesso:true,token,expira_em_dias:90});
  }catch(error){
    await conn.rollback();
    console.error("[DED extension] trocar pareamento:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível concluir o pareamento."});
  }finally{conn.release();}
});
async function requireDedExtensionToken(req,res,next){
  const match=String(req.get("Authorization")||"").match(/^Bearer\s+([A-Za-z0-9_-]{40,60})$/i);
  if(!match)return res.status(401).json({sucesso:false,erro:"Token da extensão ausente."});
  try{
    const [rows]=await pool.execute(
      "SELECT t.id,t.usuario_id,t.escola_id,u.nome,u.ativo,eu.papel,eu.status AS vinculo_status,e.status AS escola_status,l.status AS licenca_status FROM ded_extension_tokens t JOIN usuarios u ON u.id=t.usuario_id JOIN escola_usuarios eu ON eu.usuario_id=t.usuario_id AND eu.escola_id=t.escola_id JOIN escolas e ON e.id=t.escola_id JOIN licencas_escola l ON l.escola_id=t.escola_id AND l.status IN ('avaliacao','ativa') AND (l.fim_em IS NULL OR l.fim_em>=CURDATE()) WHERE t.token_hash=? AND t.revogado_em IS NULL AND t.expira_em>UTC_TIMESTAMP() ORDER BY l.id DESC LIMIT 1",
      [hashDedSecret(match[1])],
    );
    const token=rows[0];
    if(!token||!token.ativo||token.papel!=="professor"||token.vinculo_status!=="ativo"||token.escola_status!=="ativa"){
      return res.status(401).json({sucesso:false,erro:"Token expirado, revogado ou sem permissão ativa."});
    }
    req.dedExtension={id:Number(token.id),usuarioId:Number(token.usuario_id),escolaId:Number(token.escola_id),nome:token.nome};
    await pool.execute("UPDATE ded_extension_tokens SET ultimo_uso_em=UTC_TIMESTAMP() WHERE id=?",[token.id]);
    return next();
  }catch(error){
    console.error("[DED extension] validar token:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível validar a extensão."});
  }
}
app.post("/api/ded/extensao/capturas",dedExtensionTokenLimiter,requireDedExtensionToken,async(req,res)=>{
  const body=req.body||{};
  const headers=Array.isArray(body.cabecalhos)?body.cabecalhos.map(v=>String(v||"").trim()):[];
  const records=Array.isArray(body.registros)?body.registros:[];
  if(body.schema!=="goschool-ded-v1"||!dedOriginAllowed(body.origem)||!headers.length||headers.length>100||headers.some(h=>!h||h.length>160)||new Set(headers).size!==headers.length||!records.length||records.length>3000){
    return res.status(400).json({sucesso:false,erro:"Captura inválida. Confira a origem, os cabeçalhos e a quantidade de linhas."});
  }
  const sanitizedRecords=[];
  for(const row of records){
    if(!row||typeof row!=="object"||Array.isArray(row)||headers.some(h=>!["string","number","boolean"].includes(typeof(row[h]??""))||String(row[h]??"").length>2000)){
      return res.status(400).json({sucesso:false,erro:"A captura contém uma linha ou valor inválido."});
    }
    sanitizedRecords.push(Object.fromEntries(headers.map(h=>[h,row[h]??""])));
  }
  const sourceUrl=new URL(body.origem);
  const capture={
    schema:body.schema,origem:sourceUrl.origin+sourceUrl.pathname,extraido_em:typeof body.extraido_em==="string"?body.extraido_em.slice(0,80):"",
    titulo_pagina:typeof body.titulo_pagina==="string"?body.titulo_pagina.slice(0,240):"",
    sistema_origem:typeof body.sistema_origem==="string"?body.sistema_origem.slice(0,20):"DED",
    cabecalhos:headers,registros:sanitizedRecords,
  };
  const serialized=JSON.stringify(capture);
  if(Buffer.byteLength(serialized,"utf8")>2*1024*1024)return res.status(413).json({sucesso:false,erro:"A captura excede o limite de 2 MB."});
  const fingerprint=hashDedSecret(JSON.stringify({
    escola_id:req.dedExtension.escolaId,
    usuario_id:req.dedExtension.usuarioId,
    schema:capture.schema,
    origem:capture.origem,
    titulo_pagina:capture.titulo_pagina,
    cabecalhos:capture.cabecalhos,
    registros:capture.registros,
  }));
  try{
    const [result]=await pool.execute(
      "INSERT INTO ded_extension_captures (escola_id,usuario_id,token_id,fingerprint,dados,total_registros,status) VALUES (?,?,?,?,?,?,'pendente') ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)",
      [req.dedExtension.escolaId,req.dedExtension.usuarioId,req.dedExtension.id,fingerprint,serialized,records.length],
    );
    const [rows]=await pool.execute("SELECT id,status,criado_em FROM ded_extension_captures WHERE id=? AND escola_id=? LIMIT 1",[result.insertId,req.dedExtension.escolaId]);
    return res.status(201).json({sucesso:true,captura_id:Number(result.insertId),status:rows[0]?.status||"pendente",duplicada:result.affectedRows===0,total_registros:records.length,orientacao:"Captura recebida para revisão. Nenhuma nota ou falta foi importada."});
  }catch(error){
    console.error("[DED extension] receber captura:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível receber a captura."});
  }
});
app.get("/api/ded/extensao/capturas",requireDedAccess,async(req,res)=>{
  try{
    const [rows]=await pool.execute(
      "SELECT id,total_registros,status,criado_em FROM ded_extension_captures WHERE escola_id=? AND usuario_id=? AND status='pendente' ORDER BY id DESC LIMIT 50",
      [req.school.id,req.sessionUser.id],
    );
    return res.json({sucesso:true,capturas:rows});
  }catch(error){
    console.error("[DED extension] listar capturas:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível listar as capturas pendentes."});
  }
});
app.get("/api/ded/extensao/capturas/:id",requireDedAccess,async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({sucesso:false,erro:"Identificador de captura inválido."});
  try{
    const [rows]=await pool.execute(
      "SELECT id,dados,total_registros,status,criado_em FROM ded_extension_captures WHERE id=? AND escola_id=? AND usuario_id=? LIMIT 1",
      [id,req.school.id,req.sessionUser.id],
    );
    if(!rows.length)return res.status(404).json({sucesso:false,erro:"Captura não encontrada nesta escola."});
    return res.json({sucesso:true,captura:{id:Number(rows[0].id),dados:typeof rows[0].dados==="string"?JSON.parse(rows[0].dados):rows[0].dados,total_registros:rows[0].total_registros,status:rows[0].status,criado_em:rows[0].criado_em}});
  }catch(error){
    console.error("[DED extension] consultar captura:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível abrir a captura."});
  }
});
app.delete("/api/ded/extensao/capturas/:id",requireDedAccess,async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({sucesso:false,erro:"Identificador de captura inválido."});
  try{
    const [result]=await pool.execute(
      "UPDATE ded_extension_captures SET status='descartada',dados=JSON_OBJECT(),fingerprint=SHA2(CONCAT(fingerprint,':discarded:',id,':',UTC_TIMESTAMP(6)),256) WHERE id=? AND escola_id=? AND usuario_id=? AND status='pendente'",
      [id,req.school.id,req.sessionUser.id],
    );
    if(!result.affectedRows)return res.status(404).json({sucesso:false,erro:"Captura pendente não encontrada."});
    return res.json({sucesso:true,descartada:true});
  }catch(error){
    console.error("[DED extension] descartar captura:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível descartar a captura."});
  }
});
app.post("/api/ded/extensao/revogar",requireDedAccess,async(req,res)=>{
  const id=Number(req.body?.token_id);
  try{
    const [result]=await pool.execute(
      "UPDATE ded_extension_tokens SET revogado_em=UTC_TIMESTAMP() WHERE usuario_id=? AND escola_id=? AND revogado_em IS NULL AND (?=0 OR id=?)",
      [req.sessionUser.id,req.school.id,Number.isSafeInteger(id)&&id>0?id:0,Number.isSafeInteger(id)&&id>0?id:0],
    );
    return res.json({sucesso:true,revogados:result.affectedRows});
  }catch(error){
    console.error("[DED extension] revogar token:",error.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível revogar o acesso da extensão."});
  }
});

app.get("/api/ded/alunos", requireDedAccess, async (req, res) => {
  try {
    const turma = String(req.query.turma || "").trim();
    const ano = req.query.ano_letivo == null || req.query.ano_letivo === "" ? null : Number(req.query.ano_letivo);
    if (!turma || turma.length > 160 || (ano !== null && (!Number.isInteger(ano) || ano < 2000 || ano > 2100))) {
      return res.status(400).json({ sucesso: false, erro: "Informe uma turma e um ano letivo válidos." });
    }
    const [turmas] = await pool.execute(
      "SELECT id,nome,ano_letivo FROM turmas WHERE escola_id=? AND LOWER(TRIM(nome))=LOWER(TRIM(?)) AND (? IS NULL OR ano_letivo=?) LIMIT 1",
      [req.school.id,turma, ano, ano],
    );
    if (!turmas.length) return res.status(404).json({ sucesso: false, erro: "Turma não encontrada." });
    if (!(await dedTeacherHasClass(pool,req,Number(turmas[0].id)))) return res.status(403).json({sucesso:false,erro:"Esta turma não está vinculada ao seu perfil de professor."});
    const [alunos] = await pool.execute(
      "SELECT u.id,u.nome,u.email FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 ORDER BY u.nome",
      [req.school.id,turmas[0].id],
    );
    const estudantes = alunos.map((aluno) => {
      const local = String(aluno.email || "").toLowerCase().split("@")[0];
      const matricula = local.split(".").pop();
      return { id: aluno.id, nome: aluno.nome, matricula: /^\d{6,}$/.test(matricula) ? matricula : null };
    });
    return res.json({ sucesso: true, turma: turmas[0].nome, ano_letivo: turmas[0].ano_letivo, total: estudantes.length, alunos: estudantes });
  } catch (error) {
    console.error("[ded] erro ao listar alunos da turma:", error);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível carregar os alunos da turma." });
  }
});

app.post("/api/ded/importacoes/preview", requireDedAccess, async (req, res) => {
  const body = req.body || {};
  const turma = String(body.turma || "").trim();
  const ano = body.ano_letivo == null || body.ano_letivo === "" ? null : Number(body.ano_letivo);
  const headers = Array.isArray(body.cabecalhos) ? body.cabecalhos.map((x) => String(x || "").trim()) : [];
  const records = Array.isArray(body.registros) ? body.registros : [];
  if (!turma || !headers.length || !records.length || records.length > 3000 ||
      (ano !== null && (!Number.isInteger(ano) || ano < 2000 || ano > 2100))) {
    return res.status(400).json({ sucesso: false, erro: "Informe turma, ano e arquivo DED válidos." });
  }
  const normalizar = (value) => String(value || "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
  const acharColuna = (termos) => headers.find((h) => termos.includes(normalizar(h)));
  const colunaMatricula = acharColuna(["matricula", "nº matricula", "numero matricula", "registro academico"]);
  const colunaNome = acharColuna(["estudante", "aluno", "nome", "nome do aluno"]) || headers[1];
  if (!colunaNome) return res.status(400).json({ sucesso: false, erro: "Não encontrei a coluna de nome do estudante." });
  const [turmas] = await pool.execute(
    "SELECT id FROM turmas WHERE escola_id=? AND LOWER(TRIM(nome))=LOWER(TRIM(?)) AND (? IS NULL OR ano_letivo=?) LIMIT 1",
    [req.school.id,turma, ano, ano],
  );
  if (!turmas.length) return res.status(404).json({ sucesso: false, erro: "Turma não encontrada para o ano informado." });
  if (!(await dedTeacherHasClass(pool,req,Number(turmas[0].id)))) return res.status(403).json({sucesso:false,erro:"Esta turma não está vinculada ao seu perfil de professor."});
  const [alunos] = await pool.execute(
    "SELECT u.id,u.nome,u.email FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1",
    [req.school.id,turmas[0].id],
  );
  const porMatricula = new Map();
  const matriculasDuplicadas = new Set();
  const porNome = new Map();
  const nomesDuplicados = new Set();
  for (const aluno of alunos) {
    const local = String(aluno.email || "").toLowerCase().split("@")[0];
    const matriculaEmail = local.split(".").pop();
    if (/^\d{6,}$/.test(matriculaEmail)) {
      if (porMatricula.has(matriculaEmail)) matriculasDuplicadas.add(matriculaEmail);
      else porMatricula.set(matriculaEmail, aluno);
    }
    const nome = normalizar(aluno.nome);
    if (nome) {
      if (porNome.has(nome)) nomesDuplicados.add(nome);
      else porNome.set(nome, aluno);
    }
  }
  const correspondencias = [];
  for (const row of records) {
    let nome = String(row[colunaNome] || "").trim();
    let matricula = colunaMatricula ? String(row[colunaMatricula] || "").trim() : "";
    if (!matricula) {
      const parsed = nome.match(/^(.+?)\s+(\d{6,})$/);
      if (parsed) { nome = parsed[1].trim(); matricula = parsed[2]; }
    }
    if (!nome && !matricula) continue;
    let aluno = null;
    let metodo = null;
    if (matricula && /^\d{6,}$/.test(matricula) && !matriculasDuplicadas.has(matricula)) {
      aluno = porMatricula.get(matricula) || null;
      if (aluno) metodo = "matricula";
    }
    if (!aluno) {
      const chaveNome = normalizar(nome);
      if (chaveNome && !nomesDuplicados.has(chaveNome)) {
        aluno = porNome.get(chaveNome) || null;
        if (aluno) metodo = "nome";
      }
    }
    correspondencias.push({
      nome_ded: nome || "(sem nome)",
      matricula: matricula || null,
      encontrado: Boolean(aluno),
      aluno_id: aluno?.id ?? null,
      aluno_nome: aluno?.nome ?? null,
      metodo,
      motivo: aluno ? null : (matricula && matriculasDuplicadas.has(matricula) ? "Matrícula duplicada no cadastro" : "Aluno não encontrado na turma"),
    });
  }
  return res.json({
    sucesso: true,
    total_registros: correspondencias.length,
    encontrados: correspondencias.filter((x) => x.encontrado).length,
    nao_encontrados: correspondencias.filter((x) => !x.encontrado).length,
    correspondencias,
  });
});

app.post("/api/ded/importacoes", requireDedAccess, async (req, res) => {
  const body = req.body || {};
  const capturaId = body.captura_id == null || body.captura_id === "" ? null : Number(body.captura_id);
  if (capturaId !== null && (!Number.isSafeInteger(capturaId) || capturaId <= 0)) return res.status(400).json({sucesso:false,erro:"Captura de origem inválida."});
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
  const colunaNormalizada = (termos) =>
    headers.find((header) => termos.includes(normalizar(header)));
  const studentColumn =
    colunaNormalizada(["estudante", "aluno", "nome", "nome do aluno"]) ||
    headers[1] ||
    "";
  const matriculaColumn = colunaNormalizada([
    "matricula",
    "n matricula",
    "numero matricula",
    "registro academico",
    "ra",
  ]);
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
    const rawMatricula = matriculaColumn
      ? String(row[matriculaColumn] ?? "").trim()
      : "";
    const match = rawStudent.match(/^(.+?)\s+(\d{6,})$/);
    const nome = (match ? match[1] : rawStudent).trim();
    const matricula = (/^\d{6,}$/.test(rawMatricula)
      ? rawMatricula
      : match?.[2]) || "";
    if (!nome || !matricula) continue; // Aceita matrícula em coluna própria ou ao final do nome.
    const email = String(row.email || row.Email || "")
      .trim()
      .toLowerCase();
    studentRows.push({ row, nome, matricula, email });
  }
  if (!studentRows.length)
    return res.status(400).json({
      sucesso: false,
      erro: "Não encontrei registros com nome e matrícula. Verifique se o arquivo contém as colunas de estudante e matrícula.",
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

    if (capturaId !== null) {
      const [capturas] = await conn.execute(
        "SELECT id,dados FROM ded_extension_captures WHERE id=? AND escola_id=? AND usuario_id=? AND status='pendente' LIMIT 1 FOR UPDATE",
        [capturaId,req.school.id,req.dedUser.id],
      );
      if (!capturas.length) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Esta captura já foi utilizada ou não pertence à sua conta nesta escola."});
      }
      const dadosCaptura=typeof capturas[0].dados==="string"?JSON.parse(capturas[0].dados):capturas[0].dados;
      if(JSON.stringify(headers)!==JSON.stringify(dadosCaptura.cabecalhos)||JSON.stringify(records)!==JSON.stringify(dadosCaptura.registros)){
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Os dados enviados diferem da captura original. Reabra a captura e tente novamente."});
      }
    }

    const [turmas] = await conn.execute(
      "SELECT id,ano_letivo FROM turmas WHERE escola_id=? AND LOWER(TRIM(nome))=LOWER(TRIM(?)) AND (? IS NULL OR ano_letivo=?) LIMIT 1",
      [req.school.id,turma, ano, ano],
    );
    if (!turmas.length) {
      await conn.rollback();
      return res.status(400).json({
        sucesso: false,
        erro: "A turma informada não foi encontrada. Use o nome cadastrado no GoSchool.",
      });
    }
    const turmaId = Number(turmas[0].id);
    if (!(await dedTeacherHasClass(conn,req,turmaId))) {
      await conn.rollback();
      return res.status(403).json({sucesso:false,erro:"Esta turma não está vinculada ao seu perfil de professor."});
    }
    const anoLetivo = Number(ano || turmas[0].ano_letivo);
    if (!Number.isInteger(anoLetivo) || anoLetivo < 2000 || anoLetivo > 2100) {
      await conn.rollback();
      return res.status(400).json({ sucesso: false, erro: "A turma não possui ano letivo válido." });
    }
    const config = await loadAcademicConfig(conn, req.school.id, turmaId, anoLetivo);

    const [alunos] = await conn.execute(
      "SELECT u.id,u.nome,u.email,eut.turma_id FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1",
      [req.school.id,turmaId],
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
      "INSERT INTO ded_importacoes (escola_id,turma,disciplina,ano_letivo,bimestre,total_registros,dados,criado_por) VALUES (?,?,?,?,?,?,?,?)",
      [
        req.school.id,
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
          /total de notas|total de faltas|total notas|total faltas|media final|resultado final/.test(chave)
        ) continue;

        // O DED pode exportar a nota diretamente em colunas como "1º BIMESTRE".
        // Nesse formato, cada valor já está na escala escolar de 0 a 10.
        const periodMatch = chave.match(/^([1-4])\s*(?:º|°|o)?\s*(bimestre|trimestre)$/i);
        const periodoDaColuna = periodMatch
          ? normalizeAcademicPeriod(periodMatch[1] + "º " + periodMatch[2].toLowerCase(), config)
          : null;
        if (periodMatch && !periodoDaColuna) continue;

        const nota = numero(item.row[header]);
        if (nota === null || nota < 0) continue;
        const notaMaxima = periodMatch ? 10 : numero(maximaRow?.[header]);
        if (notaMaxima === null || notaMaxima <= 0 || nota > notaMaxima) continue;

        const periodoInformado = periodoDaColuna ||
          normalizeAcademicPeriod(bimestre, config);
        if (!periodoInformado) continue;

        const descricao = periodMatch
          ? ("Importação DED • " + periodoInformado).slice(0, 160)
          : header.slice(0, 160);

        // Reimportar a mesma planilha atualiza a nota DED existente em vez de duplicá-la.
        const [existing] = await conn.execute(
          "SELECT id FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? AND disciplina=? AND descricao=? AND periodo_letivo=? AND ano_letivo=? ORDER BY id DESC LIMIT 1",
          [req.school.id,aluno.id, disciplina, descricao, periodoInformado, anoLetivo],
        );
        if (existing.length) {
          await conn.execute(
            "UPDATE academico_avaliacoes SET professor_id=?,nota=?,nota_maxima=?,peso=1,data_avaliacao=NULL WHERE id=? AND escola_id=?",
            [req.dedUser.id, nota, notaMaxima, existing[0].id,req.school.id],
          );
        } else {
          await conn.execute(
            "INSERT INTO academico_avaliacoes (escola_id,aluno_id,professor_id,disciplina,descricao,nota,nota_maxima,peso,periodo_letivo,ano_letivo,data_avaliacao) VALUES (?,?,?,?,?,?,?,1,?,?,NULL)",
            [req.school.id,aluno.id, req.dedUser.id, disciplina, descricao, nota, notaMaxima, periodoInformado, anoLetivo],
          );
        }
        notasImportadas++;
      }

      const faltasHeader = headers.find((h) => /total\s+de\s+faltas/i.test(h));
      const faltas = faltasHeader ? numero(item.row[faltasHeader]) : null;
      if (faltas !== null && Number.isInteger(faltas) && faltas >= 0) {
        await conn.execute(
          "INSERT INTO academico_registros (escola_id,aluno_id,nome_aluno,disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao,criado_por) VALUES (?,?,?,?,?,?,?,NULL,?,NULL,?,?)",
          [
            req.school.id,
            aluno.id,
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

    if (capturaId !== null) {
      await conn.execute(
        "UPDATE ded_extension_captures SET status='importada' WHERE id=? AND escola_id=? AND usuario_id=? AND status='pendente'",
        [capturaId,req.school.id,req.dedUser.id],
      );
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
        "SELECT id,turma,disciplina,ano_letivo,bimestre,total_registros,dados,criado_por,criado_em FROM ded_importacoes WHERE id=? AND escola_id=? LIMIT 1",
        [id,req.school.id],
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
  return requireSessionUser(req,res,() => {
    if (req.sessionUser.papel_escolar !== "admin_escolar") {
      return res.status(403).json({sucesso:false,erro:"Somente a administração desta escola pode executar esta ação."});
    }
    req.academicAdmin=req.sessionUser;
    return next();
  });
}
app.get(
  "/api/academico/configuracao",
  requireAcademicAdmin,
  async (req, res) => {
    try {
      const [r] = await pool.execute(
        "SELECT configuracao,atualizado_em FROM escola_configuracoes WHERE escola_id=? AND modulo='academico' LIMIT 1",
        [req.school.id],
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
              frequenciaMinima: 75,
              periodicidade: "bimestre",
              quantidadePeriodos: 4,
              calculoPeriodo: "ponderada",
              calculoAnual: "aritmetica",
              modeloRecuperacaoParalela: "maior_nota",
              modeloRecuperacaoFinal: "media_duas",
              limiteDisciplinasRecuperacaoFinal: 3,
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
    const quantidadePeriodos = Number(c.quantidadePeriodos ?? 4);
    const frequenciaMinima = Number(c.frequenciaMinima ?? 75);
    const periodicidade = c.periodicidade === "trimestre" ? "trimestre" : "bimestre";
    if (![3, 4].includes(quantidadePeriodos) ||
        (periodicidade === "bimestre" && quantidadePeriodos !== 4) ||
        (periodicidade === "trimestre" && quantidadePeriodos !== 3)) {
      return res.status(400).json({ sucesso: false, erro: "A quantidade deve ser 4 bimestres ou 3 trimestres." });
    }
    if (!Number.isFinite(frequenciaMinima) || frequenciaMinima < 0 || frequenciaMinima > 100) {
      return res.status(400).json({ sucesso: false, erro: "A frequência mínima deve ficar entre 0 e 100%." });
    }
    const pesosPeriodos = Array.isArray(c.pesosPeriodos)
      ? c.pesosPeriodos.map(Number)
      : Array(quantidadePeriodos).fill(1);
    if (pesosPeriodos.length !== quantidadePeriodos ||
        pesosPeriodos.some((weight) => !Number.isFinite(weight) || weight <= 0 || weight > 100)) {
      return res.status(400).json({ sucesso: false, erro: "Informe um peso positivo de até 100 para cada período letivo." });
    }
    const configuracao = {
      escalaNotas: 10,
      mediaMinima,
      frequencia: "aulas",
      frequenciaMinima,
      periodicidade,
      quantidadePeriodos,
      calculoPeriodo: "ponderada",
      calculoAnual: ["aritmetica", "ponderada"].includes(c.calculoAnual) ? c.calculoAnual : "aritmetica",
      pesosPeriodos,
      modeloRecuperacaoParalela: ["maior_nota", "substituicao"].includes(c.modeloRecuperacaoParalela) ? c.modeloRecuperacaoParalela : "maior_nota",
      modeloRecuperacaoFinal: ["media_duas", "nota_minima"].includes(c.modeloRecuperacaoFinal) ? c.modeloRecuperacaoFinal : "media_duas",
      limiteDisciplinasRecuperacaoFinal: Math.min(30, Math.max(0, Number(c.limiteDisciplinasRecuperacaoFinal ?? 3))),
      limiteFaltas,
      criteriosRecuperacao: String(c.criteriosRecuperacao || "").slice(0, 2000),
      campos: Array.isArray(c.campos) ? c.campos.slice(0, 30).map((x) => String(x).trim().slice(0, 100)).filter(Boolean) : [],
    };
    try {
      await pool.execute(
        "INSERT INTO escola_configuracoes(escola_id,modulo,configuracao,atualizado_por) VALUES(?,'academico',?,?) ON DUPLICATE KEY UPDATE configuracao=VALUES(configuracao),atualizado_por=VALUES(atualizado_por)",
        [req.school.id,JSON.stringify(configuracao), req.academicAdmin.id],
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
app.get("/api/academico/opcoes-registro", requireAcademicAdmin, async (req, res) => {
  try {
    const results = await Promise.all([
      pool.execute("SELECT u.id,u.nome,t.nome AS turma,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id WHERE eut.escola_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 ORDER BY t.nome,u.nome",[req.school.id]),
      pool.execute("SELECT disciplina FROM academico_avaliacoes WHERE escola_id=? AND disciplina IS NOT NULL AND TRIM(disciplina)<>'' UNION SELECT disciplina FROM academico_registros WHERE escola_id=? AND disciplina IS NOT NULL AND TRIM(disciplina)<>'' ORDER BY disciplina",[req.school.id,req.school.id]),
      pool.execute("SELECT DISTINCT categoria FROM academico_registros WHERE escola_id=? AND categoria IS NOT NULL AND TRIM(categoria)<>'' ORDER BY categoria",[req.school.id]),
      pool.execute("SELECT configuracao FROM escola_configuracoes WHERE escola_id=? AND modulo='academico' LIMIT 1",[req.school.id]),
    ]);
    const students = results[0][0], disciplines = results[1][0], categories = results[2][0], configRows = results[3][0];
    const raw = configRows[0] && configRows[0].configuracao;
    const config = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : {};
    const count = config.periodicidade === "trimestre" ? 3 : 4;
    const unit = count === 3 ? "trimestre" : "bimestre";
    const periods = Array.from({length:count}, (_, i) => (i + 1) + "º " + unit);
    return res.json({
      sucesso:true,
      alunos:students.map(x => ({id:Number(x.id),nome:x.nome,turma:x.turma || "Sem turma",ano_letivo:x.ano_letivo || null})),
      disciplinas:disciplines.map(x => x.disciplina),
      categorias:categories.map(x => x.categoria),
      periodos:periods,
      escalaNotas:10,
    });
  } catch (e) {
    console.error("[academico] opções de registro:",e.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível carregar as opções do banco de dados."});
  }
});
app.post("/api/academico/registros", requireAcademicAdmin, async (req, res) => {
  const b = req.body || {},
    alunoId = Number(b.aluno_id),
    nomeInformado = String(b.nome_aluno || "").trim(),
    disciplina = String(b.disciplina || "").trim(),
    categoria = String(b.categoria || "").trim(),
    descricao = String(b.descricao || "").trim(),
    valor = b.valor === "" || b.valor == null ? null : Number(b.valor),
    max =
      b.valor_maximo === "" || b.valor_maximo == null
        ? null
        : Number(b.valor_maximo);
  if (
    !Number.isSafeInteger(alunoId) || alunoId <= 0 || nomeInformado.length > 200 ||
    !disciplina || disciplina.length > 160 || !categoria || categoria.length > 80 ||
    !descricao || descricao.length > 240
  )
    return res.status(400).json({sucesso:false,erro:"Selecione um aluno e preencha disciplina, tipo e descrição."});
  if (
    (valor !== null && !Number.isFinite(valor)) ||
    (max !== null && (!Number.isFinite(max) || max <= 0))
  )
    return res.status(400).json({ sucesso: false, erro: "Valor inválido." });
  try {
    const [studentRows] = await pool.execute("SELECT u.nome FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.escola_id=? AND eu.usuario_id=? AND eu.papel='aluno' AND eu.status='ativo' AND u.ativo=1 LIMIT 1",[req.school.id,alunoId]);
    if (!studentRows.length) return res.status(400).json({sucesso:false,erro:"O aluno selecionado não existe ou está inativo."});
    const nome = studentRows[0].nome;
    const [r] = await pool.execute(
      "INSERT INTO academico_registros(escola_id,aluno_id,nome_aluno,disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao,criado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        req.school.id,
        alunoId,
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
app.get("/api/academico/meus-dados", requireSessionUser, async (req, res) => {
  try {
    const aluno=req.sessionUser;
    if (aluno.tipo !== "aluno") return res.status(403).json({sucesso:false,erro:"Área exclusiva do aluno."});
    const [rows] = await pool.execute(
      "SELECT disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao FROM academico_registros WHERE escola_id=? AND aluno_id=? ORDER BY data_registro DESC,id DESC",
      [req.school.id,aluno.id],
    );
    res.json({ sucesso: true, registros: rows });
  } catch {
    return res
      .status(401)
      .json({ sucesso: false, erro: "Faça login para consultar seus dados." });
  }
});

/* Gerenciamento de turmas */
/* Dados do painel do professor: consultas reais do banco, sem depender de rotas antigas de reservas de refeição. */
async function requireDashboardUser(req, res, next) {
  return requireSessionUser(req,res,() => {
    if (!["professor","adm"].includes(req.sessionUser.tipo)) return res.status(403).json({sucesso:false,erro:"Acesso exclusivo de professor e administração escolar."});
    req.dashboardUser=req.sessionUser;
    return next();
  });
}

app.get("/api/professor/dashboard", requireDashboardUser, async (req, res) => {
  try {
    const [alunosRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.escola_id=? AND eu.papel='aluno' AND eu.status='ativo' AND u.ativo=1",
      [req.school.id],
    );
    const [reservasHojeRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM reservas WHERE escola_id=? AND data_inicio >= CURDATE() AND data_inicio < DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND status NOT IN ('CANCELADA','REJEITADA','ERRO') AND (?='adm' OR usuario_id=?)",
      [req.school.id,req.dashboardUser.tipo, req.dashboardUser.id],
    );
    const [pendentesRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM reservas WHERE escola_id=? AND status='PENDENTE' AND (?='adm' OR usuario_id=?)",
      [req.school.id,req.dashboardUser.tipo, req.dashboardUser.id],
    );
    const [refeicoesRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM refeicoes WHERE escola_id=? AND dia_semana=?",
      [req.school.id,diaAtualCardapio()],
    );
    const [reservas] = await pool.execute(
      `SELECT r.id, r.titulo, r.finalidade,
              DATE_FORMAT(r.data_inicio, '%Y-%m-%dT%H:%i:%s') AS data_inicio,
              r.status, rr.nome AS recurso_nome
       FROM reservas r
       INNER JOIN recursos_reserva rr ON rr.id=r.recurso_id AND rr.escola_id=r.escola_id
       WHERE r.escola_id=? AND (?='adm' OR r.usuario_id=?)
       ORDER BY r.data_inicio DESC, r.id DESC
       LIMIT 5`,
      [req.school.id,req.dashboardUser.tipo, req.dashboardUser.id],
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
app.get("/api/usuario/alergias", requireSessionUser, async (req, res) => {
  try {
    const user=req.sessionUser;
    if (user.tipo !== "aluno") return res.status(403).json({sucesso:false,erro:"Consulta disponível apenas para alunos."});
    const [rows] = await pool.execute(
      `SELECT r.nome, ur.observacao
       FROM usuario_restricoes ur
       INNER JOIN restricoes_alimentares r ON r.id=ur.restricao_id AND r.escola_id=ur.escola_id
       WHERE ur.escola_id=? AND ur.usuario_id=? AND r.ativo=1
       ORDER BY r.nome`,
      [req.school.id,user.id],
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
async function requireSessionUser(req, res, next) {
  let validatingSchoolContext = false;
  try {
    if (!JWT_SECRET) return res.status(503).json({ sucesso:false, erro:"Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, { issuer:"goschool-auth" });
    const [users] = await pool.execute(
      "SELECT id,nome,email,tipo,ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    const user = users[0];
    if (!user || !user.ativo) return res.status(401).json({ sucesso:false, erro:"Sessão inválida ou conta inativa." });

    validatingSchoolContext = true;
    const schoolClaims = jwt.verify(req.cookies.goschool_active_school || "", JWT_SECRET, { issuer:"goschool-school-context" });
    if (String(schoolClaims.sub) !== String(claims.sub)) {
      return res.status(403).json({ sucesso:false, codigo:"CONTEXTO_ESCOLA_INVALIDO", erro:"Selecione novamente a escola ativa." });
    }
    const [memberships] = await pool.execute(
      "SELECT e.id,e.nome,e.slug,eu.papel,eu.status AS vinculo_status,l.status AS licenca_status " +
      "FROM escola_usuarios eu JOIN escolas e ON e.id=eu.escola_id " +
      "JOIN licencas_escola l ON l.escola_id=e.id AND l.status IN ('avaliacao','ativa') " +
      "AND (l.fim_em IS NULL OR l.fim_em>=CURDATE()) " +
      "WHERE eu.usuario_id=? AND eu.escola_id=? AND eu.status='ativo' AND e.status='ativa' " +
      "ORDER BY l.id DESC LIMIT 1",
      [claims.sub,Number(schoolClaims.escolaId)],
    );
    const school = memberships[0];
    if (!school) return res.status(403).json({ sucesso:false, erro:"Sua conta não possui vínculo ativo e licença válida nesta escola." });
    if (school.slug !== "escola-estadual-newton-amaral" && process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY !== "true") {
      return res.status(503).json({ sucesso:false, codigo:"MODULOS_AINDA_NAO_MULTI_TENANT", erro:"Os módulos ainda não foram liberados para esta escola." });
    }
    const roleMap = { admin_escolar:"adm", professor:"professor", aluno:"aluno", responsavel:"responsavel", servidor:"servidor" };
    const [classRows] = await pool.execute(
      "SELECT turma_id FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=? ORDER BY turma_id",
      [school.id,claims.sub],
    );
    req.auth = claims;
    req.school = school;
    req.sessionUser = {
      ...user,
      tipo:roleMap[school.papel] || "servidor",
      papel_escolar:school.papel,
      escola_id:Number(school.id),
      turma_id:classRows[0] ? Number(classRows[0].turma_id) : null,
      turma_ids:classRows.map(row=>Number(row.turma_id)),
    };
    return next();
  } catch (error) {
    const invalidToken = error.name === "JsonWebTokenError" || error.name === "TokenExpiredError";
    const missingSchool = validatingSchoolContext && invalidToken;
    return res.status(missingSchool ? 403 : 401).json({
      sucesso:false,
      codigo:missingSchool ? "ESCOLA_NAO_SELECIONADA" : undefined,
      erro:missingSchool ? "Selecione uma escola ativa para continuar." : "Faça login para continuar.",
    });
  }
}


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
    if (!["professor", "adm"].includes(req.sessionUser.tipo)) {
      return res.status(403).json({
        sucesso: false,
        erro: "Acesso exclusivo de professor ou administração.",
      });
    }
    return next();
  });
}

async function professorPodeAcessarAluno(conn, escolaId, professorId, alunoId) {
  const [rows] = await conn.execute(
    `SELECT u.id,eut.turma_id
     FROM escola_usuario_turmas eut
     JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id
     JOIN usuarios u ON u.id=eut.usuario_id
     JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id AND t.ativa=1
     JOIN academico_turma_professores tp ON tp.escola_id=eut.escola_id
       AND tp.turma_id=eut.turma_id AND tp.professor_id=?
     WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo'
       AND eu.papel='aluno' AND u.ativo=1
     LIMIT 1`,
    [professorId,escolaId,alunoId],
  );
  return rows[0] || null;
}

function parseAcademicConfig(raw) {
  let value = raw || {};
  if (typeof value === "string") value = JSON.parse(value);
  return {
    escalaNotas: 10,
    mediaMinima: Number(value.mediaMinima ?? 6),
    frequenciaMinima: Number(value.frequenciaMinima ?? 75),
    periodicidade: value.periodicidade === "trimestre" ? "trimestre" : "bimestre",
    quantidadePeriodos: value.periodicidade === "trimestre" ? 3 : 4,
    calculoAnual: ["aritmetica", "ponderada"].includes(value.calculoAnual) ? value.calculoAnual : "aritmetica",
    modeloRecuperacaoParalela: ["maior_nota", "substituicao"].includes(value.modeloRecuperacaoParalela) ? value.modeloRecuperacaoParalela : "maior_nota",
    modeloRecuperacaoFinal: ["media_duas", "nota_minima"].includes(value.modeloRecuperacaoFinal) ? value.modeloRecuperacaoFinal : "media_duas",
    limiteDisciplinasRecuperacaoFinal: Math.max(0, Math.min(30, Math.floor(Number(value.limiteDisciplinasRecuperacaoFinal ?? 3)))),
    pesosPeriodos: Array.isArray(value.pesosPeriodos) ? value.pesosPeriodos : [],
  };
}
function academicPeriods(config) {
  return config.periodicidade === "trimestre"
    ? ["1º trimestre", "2º trimestre", "3º trimestre"]
    : ["1º bimestre", "2º bimestre", "3º bimestre", "4º bimestre"];
}
function normalizeAcademicPeriod(value, config) {
  const input=String(value||"").trim();
  return academicPeriods(config).find((period) =>
    period.localeCompare(input,"pt-BR",{sensitivity:"base"})===0
  ) || null;
}
async function loadAcademicConfig(conn, escolaId, turmaId = null, anoLetivo = null) {
  const [schoolRows] = await conn.execute(
    "SELECT configuracao FROM escola_configuracoes WHERE escola_id=? AND modulo='academico' LIMIT 1",
    [escolaId],
  );
  let raw = schoolRows[0]?.configuracao || {};
  if (turmaId && anoLetivo) {
    const [classRows] = await conn.execute(
      "SELECT configuracao FROM academico_config_turmas WHERE escola_id=? AND turma_id=? AND ano_letivo=? LIMIT 1",
      [escolaId,turmaId,anoLetivo],
    );
    if (classRows[0]?.configuracao) raw = classRows[0].configuracao;
  }
  return parseAcademicConfig(raw);
}
async function recomputeStudentSubject(conn, escolaId, alunoId, disciplina, anoLetivo, config, professorId = null) {
  const periods = academicPeriods(config);
  const periodResults = [];
  for (let index = 0; index < periods.length; index++) {
    const periodo = periods[index];
    const [gradeRows] = await conn.execute(
      `SELECT COALESCE(SUM((nota/nota_maxima)*10*peso)/NULLIF(SUM(peso),0),0) AS media, COUNT(*) AS total
       FROM academico_avaliacoes
       WHERE escola_id=? AND aluno_id=? AND disciplina=? AND periodo_letivo=? AND ano_letivo=?`,
      [escolaId,alunoId, disciplina, periodo, anoLetivo],
    );
    const [attendanceRows] = await conn.execute(
      `SELECT COUNT(*) AS total, COALESCE(SUM(presente=1),0) AS presencas
       FROM academico_frequencia
       WHERE escola_id=? AND aluno_id=? AND disciplina=? AND periodo_letivo=? AND ano_letivo=?`,
      [escolaId,alunoId, disciplina, periodo, anoLetivo],
    );
    const [recoveryRows] = await conn.execute(
      `SELECT nota,nota_maxima FROM academico_recuperacoes
       WHERE escola_id=? AND aluno_id=? AND disciplina=? AND tipo='paralela'
         AND periodo_letivo=? AND ano_letivo=?
       ORDER BY criado_em DESC,id DESC LIMIT 1`,
      [escolaId,alunoId, disciplina, periodo, anoLetivo],
    );
    const totalAvaliacoes = Number(gradeRows[0]?.total || 0);
    const original = totalAvaliacoes ? Number(Number(gradeRows[0].media).toFixed(2)) : null;
    const totalAulas = Number(attendanceRows[0]?.total || 0);
    const presencas = Number(attendanceRows[0]?.presencas || 0);
    const frequencia = totalAulas ? Number((presencas * 100 / totalAulas).toFixed(2)) : null;
    const recovery = recoveryRows[0] ? Number((Number(recoveryRows[0].nota) / Number(recoveryRows[0].nota_maxima) * 10).toFixed(2)) : null;
    const elegivel = frequencia !== null && frequencia >= config.frequenciaMinima;
    let efetiva = original;
    if (original !== null && recovery !== null && elegivel) {
      efetiva = config.modeloRecuperacaoParalela === "substituicao"
        ? recovery
        : Math.max(original, recovery);
    }
    if (original !== null) {
      let actorId = professorId;
      if (!actorId) {
        const [actorRows] = await conn.execute(
          "SELECT professor_id FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? AND disciplina=? AND periodo_letivo=? AND ano_letivo=? ORDER BY id DESC LIMIT 1",
          [escolaId,alunoId, disciplina, periodo, anoLetivo],
        );
        actorId = Number(actorRows[0]?.professor_id || 0);
      }
      if (!actorId) throw new Error("Não foi possível identificar o professor responsável pela avaliação.");
      await conn.execute(
        `INSERT INTO desempenho_academico
          (escola_id,aluno_id,professor_id,disciplina,nota,media_minima,frequencia_percentual,risco_recuperacao,periodo_letivo,ano_letivo)
         VALUES(?,?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
          professor_id=IF(VALUES(professor_id)>0,VALUES(professor_id),professor_id),
          nota=VALUES(nota),media_minima=VALUES(media_minima),
          frequencia_percentual=VALUES(frequencia_percentual),
          risco_recuperacao=VALUES(risco_recuperacao)`,
        [escolaId,alunoId, actorId, disciplina, original, config.mediaMinima, frequencia ?? 100,
          original < config.mediaMinima || (frequencia !== null && frequencia < config.frequenciaMinima),
          periodo, anoLetivo],
      );
    }
    periodResults.push({ periodo, mediaOriginal: original, media: efetiva, frequencia, aulas: totalAulas, recuperacao: recovery, elegivelRecuperacao: elegivel });
  }
  const graded = periodResults.map((item, index) => ({ ...item, peso: Number(config.pesosPeriodos[index]) > 0 ? Number(config.pesosPeriodos[index]) : 1 })).filter(item => item.media !== null);
  let mediaAnual = null;
  if (graded.length) {
    const numerator = graded.reduce((sum, item) => sum + item.media * (config.calculoAnual === "ponderada" ? item.peso : 1), 0);
    const denominator = graded.reduce((sum, item) => sum + (config.calculoAnual === "ponderada" ? item.peso : 1), 0);
    mediaAnual = Number((numerator / denominator).toFixed(2));
  }
  const [annualAttendance] = await conn.execute(
    `SELECT COUNT(*) AS total,COALESCE(SUM(presente=1),0) AS presencas
     FROM academico_frequencia
     WHERE escola_id=? AND aluno_id=? AND disciplina=? AND ano_letivo=?`,
    [escolaId,alunoId, disciplina, anoLetivo],
  );
  const annualClasses = Number(annualAttendance[0]?.total || 0);
  const annualPresence = Number(annualAttendance[0]?.presencas || 0);
  const frequenciaAnual = annualClasses ? Number((annualPresence * 100 / annualClasses).toFixed(2)) : null;
  const [finalRows] = await conn.execute(
    `SELECT nota,nota_maxima FROM academico_recuperacoes
     WHERE escola_id=? AND aluno_id=? AND disciplina=? AND tipo='final' AND ano_letivo=?
     ORDER BY criado_em DESC,id DESC LIMIT 1`,
    [escolaId,alunoId, disciplina, anoLetivo],
  );
  const notaRecuperacaoFinal = finalRows[0]
    ? Number((Number(finalRows[0].nota) / Number(finalRows[0].nota_maxima) * 10).toFixed(2))
    : null;
  const elegivelFinal = frequenciaAnual !== null && frequenciaAnual >= config.frequenciaMinima;
  let resultadoFinal = mediaAnual;
  if (mediaAnual !== null && notaRecuperacaoFinal !== null && elegivelFinal) {
    resultadoFinal = config.modeloRecuperacaoFinal === "nota_minima"
      ? (notaRecuperacaoFinal >= config.mediaMinima ? Math.max(mediaAnual, config.mediaMinima) : Math.max(mediaAnual, notaRecuperacaoFinal))
      : Number(((mediaAnual + notaRecuperacaoFinal) / 2).toFixed(2));
  }
  return {
    periodos: periodResults,
    mediaAnual,
    frequenciaAnual,
    aulasAnuais: annualClasses,
    notaRecuperacaoFinal,
    resultadoFinal,
    elegivelRecuperacaoFinal: elegivelFinal,
    situacao: mediaAnual === null ? "sem_notas" :
      (frequenciaAnual === null ? "frequencia_pendente" : (frequenciaAnual < config.frequenciaMinima ? "reprovado_frequencia" :
      (resultadoFinal >= config.mediaMinima ? "aprovado" : (notaRecuperacaoFinal !== null ? "reprovado" : "recuperacao_final")))),
  };
}

app.get("/api/academico/turmas", requireAcademicStaff, async (req, res) => {
  try {
    const [rows] =
      req.sessionUser.tipo === "professor"
        ? await pool.execute(
            "SELECT t.id,t.nome,t.ano_letivo,t.turno FROM turmas t JOIN academico_turma_professores tp ON tp.turma_id=t.id AND tp.escola_id=t.escola_id WHERE t.escola_id=? AND t.ativa=1 AND tp.escola_id=? AND tp.professor_id=? ORDER BY t.ano_letivo DESC,t.nome",
            [req.school.id,req.school.id,req.sessionUser.id],
          )
        : await pool.execute(
            "SELECT id,nome,ano_letivo,turno FROM turmas WHERE escola_id=? AND ativa=1 ORDER BY ano_letivo DESC,nome",
            [req.school.id],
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
        "SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 LIMIT 1",
        [turmaId,req.school.id],
      );
      if (!turmas.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      if (req.sessionUser.tipo === "professor") {
        const [vinculo] = await pool.execute(
          "SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",
          [req.school.id,turmaId, req.sessionUser.id],
        );
        if (!vinculo.length)
          return res.status(403).json({
            sucesso: false,
            erro: "Esta turma não está vinculada ao seu perfil. Peça à administração para realizar o vínculo.",
          });
      }
      const [rows] = await pool.execute(
        "SELECT u.id,u.nome FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 ORDER BY u.nome",
        [req.school.id,turmaId],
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

app.get("/api/admin/academico/professores", requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT u.id,u.nome,u.email FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.escola_id=? AND eu.papel='professor' AND eu.status='ativo' AND u.ativo=1 ORDER BY u.nome",
      [req.school.id],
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
        "SELECT u.id,u.nome,u.email FROM academico_turma_professores tp JOIN usuarios u ON u.id=tp.professor_id WHERE tp.escola_id=? AND tp.turma_id=? ORDER BY u.nome",
        [req.school.id,turmaId],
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
        "SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 FOR UPDATE",
        [turmaId,req.school.id],
      );
      if (!turmas.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      }
      if (ids.length) {
        const [teachers] = await conn.execute(
          "SELECT u.id FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id AND eu.escola_id=? AND eu.papel='professor' AND eu.status='ativo' WHERE u.ativo=1 AND u.id IN (" +
            ids.map(() => "?").join(",") +
            ")",
          [req.school.id,...ids],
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
        "DELETE FROM academico_turma_professores WHERE escola_id=? AND turma_id=?",
        [req.school.id,turmaId],
      );
      await conn.execute(
        "DELETE eut FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.papel='professor'",
        [req.school.id,turmaId],
      );
      for (const professorId of ids) {
        await conn.execute(
          "INSERT INTO academico_turma_professores(escola_id,turma_id,professor_id) VALUES(?,?,?)",
          [req.school.id,turmaId, professorId],
        );
        await conn.execute(
          "INSERT IGNORE INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(?,?,?)",
          [req.school.id,professorId,turmaId],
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
    let periodo = String(b.periodoLetivo || "").trim();
    const avaliacao = b.avaliacao && typeof b.avaliacao === "object" ? b.avaliacao : null;
    const descricao = String(avaliacao?.descricao || "").trim();
    const nota = Number(avaliacao?.nota);
    const notaMaxima = Number(avaliacao?.notaMaxima);
    const peso = Number(avaliacao?.peso ?? 1);
    if (!Number.isSafeInteger(alunoId) || alunoId <= 0 ||
        !disciplina || disciplina.length > 80 ||
        !periodo || periodo.length > 20 ||
        !descricao || descricao.length > 160 ||
        !Number.isFinite(nota) || nota < 0 ||
        !Number.isFinite(notaMaxima) || notaMaxima <= 0 || nota > notaMaxima ||
        !Number.isFinite(peso) || peso <= 0 || peso > 100) {
      return res.status(400).json({ sucesso: false, erro: "Dados da avaliação inválidos." });
    }
    if (avaliacao.data && !/^\d{4}-\d{2}-\d{2}$/.test(String(avaliacao.data))) {
      return res.status(400).json({ sucesso: false, erro: "Data da avaliação inválida." });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [students] = req.sessionUser.tipo === "adm"
        ? await conn.execute(
            "SELECT u.id,eut.turma_id,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 LIMIT 1",
            [req.school.id,alunoId],
          )
        : await conn.execute(
            "SELECT u.id,eut.turma_id,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id JOIN academico_turma_professores tp ON tp.escola_id=eut.escola_id AND tp.turma_id=eut.turma_id AND tp.professor_id=? WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 AND t.ativa=1 LIMIT 1",
            [req.sessionUser.id,req.school.id,alunoId],
          );
      if (!students.length) {
        await conn.rollback();
        return res.status(403).json({ sucesso: false, erro: "Aluno não encontrado ou fora das suas turmas." });
      }
      const anoLetivo = Number(students[0].ano_letivo);
      if (!Number.isInteger(anoLetivo) || anoLetivo < 2000 || anoLetivo > 2100) {
        throw new Error("A turma do aluno não possui ano letivo válido.");
      }
      const config = await loadAcademicConfig(conn, req.school.id, Number(students[0].turma_id), anoLetivo);
      const periodoNormalizado=normalizeAcademicPeriod(periodo,config);
      if (!periodoNormalizado) {
        await conn.rollback();
        return res.status(400).json({ sucesso: false, erro: "O período informado não corresponde à periodicidade configurada pela escola." });
      }
      periodo=periodoNormalizado;
      if (notaMaxima > 10) {
        // A nota é normalizada para a escala institucional de 0 a 10 na apuração.
      }
      await conn.execute(
        "INSERT INTO academico_avaliacoes(escola_id,aluno_id,professor_id,disciplina,descricao,nota,nota_maxima,peso,periodo_letivo,ano_letivo,data_avaliacao) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        [req.school.id,alunoId, req.sessionUser.id, disciplina, descricao, nota, notaMaxima, peso, periodo, anoLetivo, avaliacao.data || null],
      );
      const resultado = await recomputeStudentSubject(conn, req.school.id, alunoId, disciplina, anoLetivo, config, Number(req.sessionUser.id));
      const periodoAtual = resultado.periodos.find((x) => x.periodo === periodo);
      const eventKey = "risco:" + alunoId + ":" + disciplina.toLocaleLowerCase("pt-BR") + ":" + periodo + ":" + anoLetivo;
      const risco = periodoAtual && periodoAtual.media !== null &&
        (periodoAtual.media < config.mediaMinima ||
         (periodoAtual.frequencia !== null && periodoAtual.frequencia < config.frequenciaMinima));
      if (risco) {
        const titulo = "Atenção: risco de recuperação";
        const mensagem = "Sua média ou frequência em " + disciplina + " está abaixo do limite configurado para " + periodo + ".";
        const [created] = await conn.execute(
          "INSERT IGNORE INTO academico_notificacoes(escola_id,aluno_id,tipo,disciplina,titulo,mensagem,chave_evento) VALUES(?,?,'risco_recuperacao',?,?,?,?)",
          [req.school.id,alunoId, disciplina, titulo, mensagem, eventKey],
        );
        if (created.affectedRows) {
          await enqueueOutboxEvent(conn, {
            chaveEvento: "push:" + eventKey,
            tipoEvento: "notificacao.push.solicitada",
            payload: { escolaId:Number(req.school.id),usuarioId: alunoId, titulo, mensagem, tag: eventKey, url: "/aluno.html" },
          });
        }
      } else {
        await conn.execute(
          "DELETE FROM academico_notificacoes WHERE escola_id=? AND aluno_id=? AND tipo='risco_recuperacao' AND chave_evento=?",
          [req.school.id,alunoId, eventKey],
        );
      }
      await enqueueOutboxEvent(conn, {
        chaveEvento: "academico.avaliacao:" + crypto.randomUUID(),
        tipoEvento: "academico.avaliacao.registrada",
        payload: { escolaId:Number(req.school.id),alunoId, professorId: Number(req.sessionUser.id), disciplina, periodoLetivo: periodo, anoLetivo, mediaPeriodo: periodoAtual?.media ?? null },
      });
      await conn.commit();
      return res.status(201).json({
        sucesso: true,
        anoLetivo,
        mediaPeriodo: periodoAtual?.media ?? null,
        frequenciaPercentual: periodoAtual?.frequencia,
        mediaAnual: resultado.mediaAnual,
        mensagem: "Avaliação registrada. Média do período: " + (periodoAtual?.media === null ? "aguardando avaliações" : periodoAtual.media.toFixed(2)) + ".",
      });
    } catch (e) {
      await conn.rollback();
      console.error("[academico] avaliação:", e.message);
      return res.status(500).json({ sucesso: false, erro: "Não foi possível registrar a avaliação." });
    } finally {
      conn.release();
    }
  },
);

app.get("/api/academico/regras", requireAcademicStaff, async (req, res) => {
  const turmaId = req.query.turmaId ? Number(req.query.turmaId) : null;
  try {
    if (turmaId && req.sessionUser.tipo === "professor") {
      const [access] = await pool.execute(
        "SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",
        [req.school.id,turmaId, req.sessionUser.id],
      );
      if (!access.length) return res.status(403).json({sucesso:false,erro:"Turma fora dos seus vínculos."});
    }
    let year = null;
    if (turmaId) {
      const [classes] = await pool.execute("SELECT ano_letivo FROM turmas WHERE id=? AND escola_id=? AND ativa=1 LIMIT 1",[turmaId,req.school.id]);
      if (!classes.length) return res.status(404).json({sucesso:false,erro:"Turma não encontrada."});
      year = Number(classes[0].ano_letivo);
    }
    const conn = await pool.getConnection();
    try {
      const config = await loadAcademicConfig(conn,req.school.id,turmaId,year);
      return res.json({sucesso:true,configuracao:config,periodos:academicPeriods(config)});
    } finally { conn.release(); }
  } catch(e) {
    console.error("[academico] regras:",e.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível carregar as regras acadêmicas."});
  }
});

app.get("/api/academico/turmas/:id/configuracao", requireAcademicAdmin, async (req,res) => {
  const turmaId=Number(req.params.id);
  if(!Number.isSafeInteger(turmaId)||turmaId<=0) return res.status(400).json({sucesso:false,erro:"Turma inválida."});
  try {
    const [rows]=await pool.execute("SELECT t.ano_letivo,c.configuracao FROM turmas t LEFT JOIN academico_config_turmas c ON c.escola_id=t.escola_id AND c.turma_id=t.id AND c.ano_letivo=t.ano_letivo WHERE t.id=? AND t.escola_id=? LIMIT 1",[turmaId,req.school.id]);
    if(!rows.length) return res.status(404).json({sucesso:false,erro:"Turma não encontrada."});
    const conn=await pool.getConnection();
    try {
      const global=await loadAcademicConfig(conn,req.school.id,null,null);
      const config=rows[0].configuracao ? parseAcademicConfig(rows[0].configuracao) : global;
      return res.json({sucesso:true,anoLetivo:Number(rows[0].ano_letivo),personalizada:!!rows[0].configuracao,configuracao:config,periodos:academicPeriods(config)});
    } finally {conn.release();}
  } catch(e) {console.error("[academico] config turma:",e.message);return res.status(500).json({sucesso:false,erro:"Falha ao carregar regras da turma."});}
});
app.put("/api/academico/turmas/:id/configuracao", requireAcademicAdmin, async (req,res) => {
  const turmaId=Number(req.params.id), c=req.body?.configuracao;
  if(!Number.isSafeInteger(turmaId)||turmaId<=0||!c||typeof c!=="object"||Array.isArray(c))
    return res.status(400).json({sucesso:false,erro:"Turma ou configuração inválida."});
  try {
    const [classes]=await pool.execute("SELECT ano_letivo FROM turmas WHERE id=? AND escola_id=? AND ativa=1 LIMIT 1",[turmaId,req.school.id]);
    if(!classes.length) return res.status(404).json({sucesso:false,erro:"Turma não encontrada ou inativa."});
    const [globalRows]=await pool.execute("SELECT configuracao FROM escola_configuracoes WHERE escola_id=? AND modulo='academico' LIMIT 1",[req.school.id]);
    const base=parseAcademicConfig(globalRows[0]?.configuracao);
    const merged={...base,...c,escalaNotas:10};
    const expectedPeriods = merged.periodicidade === "trimestre" ? 3 : 4;
    const weights = Array.isArray(merged.pesosPeriodos) ? merged.pesosPeriodos.map(Number) : Array(expectedPeriods).fill(1);
    if (weights.length !== expectedPeriods || weights.some((weight) => !Number.isFinite(weight) || weight <= 0 || weight > 100)) {
      return res.status(400).json({sucesso:false,erro:"Informe um peso positivo de até 100 para cada período."});
    }
    merged.pesosPeriodos = weights;
    const config=parseAcademicConfig(merged);
    if(!Number.isFinite(config.mediaMinima)||config.mediaMinima<0||config.mediaMinima>10||
       !Number.isFinite(config.frequenciaMinima)||config.frequenciaMinima<0||config.frequenciaMinima>100)
      return res.status(400).json({sucesso:false,erro:"Média ou frequência mínima inválida."});
    await pool.execute(
      "INSERT INTO academico_config_turmas(escola_id,turma_id,ano_letivo,configuracao,atualizado_por) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE configuracao=VALUES(configuracao),atualizado_por=VALUES(atualizado_por)",
      [req.school.id,turmaId,Number(classes[0].ano_letivo),JSON.stringify(merged),req.academicAdmin.id],
    );
    return res.json({sucesso:true,configuracao:config,mensagem:"Regras específicas da turma salvas."});
  } catch(e) {console.error("[academico] salvar config turma:",e.message);return res.status(500).json({sucesso:false,erro:"Não foi possível salvar as regras da turma."});}
});
app.delete("/api/academico/turmas/:id/configuracao", requireAcademicAdmin, async (req,res) => {
  const turmaId=Number(req.params.id);
  if(!Number.isSafeInteger(turmaId)||turmaId<=0)return res.status(400).json({sucesso:false,erro:"Turma inválida."});
  try {
    await pool.execute("DELETE FROM academico_config_turmas WHERE escola_id=? AND turma_id=?",[req.school.id,turmaId]);
    return res.json({sucesso:true,mensagem:"A turma voltou a utilizar as regras gerais da escola."});
  } catch(e) {console.error("[academico] remover config turma:",e.message);return res.status(500).json({sucesso:false,erro:"Não foi possível restaurar as regras gerais."});}
});

app.post("/api/academico/recuperacoes", requireAcademicTeacher, async (req, res) => {
  const b = req.body || {};
  const alunoId = Number(b.alunoId);
  const disciplina = String(b.disciplina || "").trim();
  const tipo = String(b.tipo || "");
  let periodo = tipo === "paralela" ? String(b.periodoLetivo || "").trim() : null;
  const nota = Number(b.nota);
  const notaMaxima = Number(b.notaMaxima ?? 10);
  if (!Number.isSafeInteger(alunoId) || alunoId <= 0 ||
      !disciplina || disciplina.length > 80 ||
      !["paralela","final"].includes(tipo) ||
      (tipo === "paralela" && (!periodo || periodo.length > 20)) ||
      !Number.isFinite(nota) || nota < 0 ||
      !Number.isFinite(notaMaxima) || notaMaxima <= 0 || nota > notaMaxima) {
    return res.status(400).json({ sucesso: false, erro: "Dados da recuperação inválidos." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [students] = req.sessionUser.tipo === "adm"
      ? await conn.execute("SELECT u.id,eut.turma_id,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 LIMIT 1",[req.school.id,alunoId])
      : await conn.execute("SELECT u.id,eut.turma_id,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id JOIN academico_turma_professores tp ON tp.escola_id=eut.escola_id AND tp.turma_id=eut.turma_id AND tp.professor_id=? WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 AND t.ativa=1 LIMIT 1",[req.sessionUser.id,req.school.id,alunoId]);
    if (!students.length) {
      await conn.rollback();
      return res.status(403).json({ sucesso:false, erro:"Aluno não encontrado ou fora das suas turmas." });
    }
    const anoLetivo=Number(students[0].ano_letivo);
    const config=await loadAcademicConfig(conn, req.school.id, Number(students[0].turma_id), anoLetivo);
    if (tipo==="paralela") {
      const periodoNormalizado=normalizeAcademicPeriod(periodo,config);
      if (!periodoNormalizado) {
        await conn.rollback();
        return res.status(400).json({sucesso:false,erro:"Período letivo inválido para a configuração atual."});
      }
      periodo=periodoNormalizado;
    }
    const [attendance]=await conn.execute(
      tipo==="paralela"
        ? "SELECT COUNT(*) total,COALESCE(SUM(presente=1),0) presencas FROM academico_frequencia WHERE escola_id=? AND aluno_id=? AND disciplina=? AND periodo_letivo=? AND ano_letivo=?"
        : "SELECT COUNT(*) total,COALESCE(SUM(presente=1),0) presencas FROM academico_frequencia WHERE escola_id=? AND aluno_id=? AND disciplina=? AND ano_letivo=?",
      tipo==="paralela" ? [req.school.id,alunoId,disciplina,periodo,anoLetivo] : [req.school.id,alunoId,disciplina,anoLetivo],
    );
    const total=Number(attendance[0]?.total||0);
    const frequency=total ? Number((Number(attendance[0].presencas)*100/total).toFixed(2)) : 100;
    if (!total || frequency < config.frequenciaMinima) {
      await conn.rollback();
      return res.status(409).json({sucesso:false,erro:"Recuperação bloqueada: frequência de "+frequency.toFixed(2)+"% abaixo do mínimo de "+config.frequenciaMinima+"%."});
    }
    const current=await recomputeStudentSubject(conn,req.school.id,alunoId,disciplina,anoLetivo,config,Number(req.sessionUser.id));
    if (tipo==="paralela") {
      const item=current.periodos.find(x=>x.periodo===periodo);
      if (!item || item.mediaOriginal===null) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Não é possível registrar recuperação sem avaliações no período."});
      }
      if (item.mediaOriginal >= config.mediaMinima) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"O aluno já atingiu a média mínima neste período."});
      }
    } else {
      if (current.mediaAnual===null || current.mediaAnual>=config.mediaMinima) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Recuperação final disponível apenas quando a média anual está abaixo da mínima."});
      }
      const [countRows]=await conn.execute(
        "SELECT COUNT(DISTINCT disciplina) total FROM academico_recuperacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=? AND tipo='final'",
        [req.school.id,alunoId,anoLetivo],
      );
      const [already]=await conn.execute(
        "SELECT 1 FROM academico_recuperacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=? AND tipo='final' AND disciplina=? LIMIT 1",
        [req.school.id,alunoId,anoLetivo,disciplina],
      );
      if (!already.length && Number(countRows[0]?.total||0)>=config.limiteDisciplinasRecuperacaoFinal) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Limite de disciplinas para recuperação final já atingido ("+config.limiteDisciplinasRecuperacaoFinal+")."});
      }
    }
    await conn.execute(
      "INSERT INTO academico_recuperacoes(escola_id,aluno_id,professor_id,disciplina,tipo,periodo_letivo,ano_letivo,nota,nota_maxima) VALUES(?,?,?,?,?,?,?,?,?)",
      [req.school.id,alunoId,req.sessionUser.id,disciplina,tipo,periodo,anoLetivo,nota,notaMaxima],
    );
    const updated=await recomputeStudentSubject(conn,req.school.id,alunoId,disciplina,anoLetivo,config,Number(req.sessionUser.id));
    await enqueueOutboxEvent(conn,{
      chaveEvento:"academico.recuperacao:"+crypto.randomUUID(),
      tipoEvento:"academico.recuperacao.registrada",
      payload:{escolaId:Number(req.school.id),alunoId,professorId:Number(req.sessionUser.id),disciplina,tipo,periodoLetivo:periodo,anoLetivo,nota},
    });
    await conn.commit();
    return res.status(201).json({sucesso:true,resultado:updated,mensagem:"Recuperação registrada e resultado recalculado."});
  } catch(e) {
    await conn.rollback();
    console.error("[academico] recuperação:",e.message);
    return res.status(500).json({sucesso:false,erro:"Não foi possível registrar a recuperação."});
  } finally { conn.release(); }
});

app.get("/api/academico/painel-aluno", requireSessionUser, async (req, res) => {
  const conn=await pool.getConnection();
  try {
    const aluno=req.sessionUser;
    if(aluno.tipo!=="aluno")
      return res.status(403).json({sucesso:false,erro:"Área exclusiva do aluno."});
    const [classes]=await conn.execute(
      "SELECT t.id AS turma_id,t.ano_letivo FROM escola_usuario_turmas eut JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id WHERE eut.escola_id=? AND eut.usuario_id=? AND t.ativa=1 ORDER BY t.ano_letivo DESC,t.id LIMIT 1",
      [req.school.id,aluno.id],
    );
    const turmaId=classes[0] ? Number(classes[0].turma_id) : null;
    const anoLetivo=Number(classes[0]?.ano_letivo||new Date().getFullYear());
    const config=await loadAcademicConfig(conn,req.school.id,turmaId,anoLetivo);
    const [subjects]=await conn.execute(
      `SELECT disciplina FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=?
       UNION SELECT disciplina FROM academico_frequencia WHERE escola_id=? AND aluno_id=? AND ano_letivo=?
       UNION SELECT disciplina FROM academico_recuperacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=? ORDER BY disciplina`,
      [req.school.id,aluno.id,anoLetivo,req.school.id,aluno.id,anoLetivo,req.school.id,aluno.id,anoLetivo],
    );
    const desempenho=[];
    for(const row of subjects){
      const result=await recomputeStudentSubject(conn,req.school.id,Number(aluno.id),row.disciplina,anoLetivo,config,null);
      desempenho.push({
        disciplina:row.disciplina,
        nota:result.resultadoFinal ?? result.mediaAnual,
        media_anual:result.mediaAnual,
        resultado_final:result.resultadoFinal,
        media_minima:config.mediaMinima,
        frequencia_percentual:result.frequenciaAnual,
        risco_recuperacao:result.situacao!=="aprovado",
        situacao:result.situacao,
        periodo_letivo:config.periodicidade,
        periodos:result.periodos,
        recuperacao_final:result.notaRecuperacaoFinal,
        elegivel_recuperacao_final:result.elegivelRecuperacaoFinal,
        ano_letivo:anoLetivo,
      });
    }
    const [avaliacoes]=await conn.execute(
      "SELECT disciplina,descricao,nota,nota_maxima,peso,periodo_letivo,data_avaliacao FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=? ORDER BY data_avaliacao DESC,id DESC",
      [req.school.id,aluno.id,anoLetivo],
    );
    const [frequencias]=await conn.execute(
      "SELECT disciplina,periodo_letivo,COUNT(*) aulas,SUM(presente=1) presencas,ROUND(100*SUM(presente=1)/COUNT(*),2) percentual FROM academico_frequencia WHERE escola_id=? AND aluno_id=? AND ano_letivo=? GROUP BY disciplina,periodo_letivo ORDER BY periodo_letivo,disciplina",
      [req.school.id,aluno.id,anoLetivo],
    );
    const [recuperacoes]=await conn.execute(
      "SELECT disciplina,tipo,periodo_letivo,nota,nota_maxima,criado_em FROM academico_recuperacoes WHERE escola_id=? AND aluno_id=? AND ano_letivo=? ORDER BY criado_em DESC,id DESC",
      [req.school.id,aluno.id,anoLetivo],
    );
    const [avisos]=await conn.execute(
      `SELECT n.id,n.tipo,n.disciplina,n.titulo,n.mensagem,n.lida_em,n.criado_em,
        u.nome AS professor,
        (SELECT a.id FROM academico_avisos a WHERE a.escola_id=n.escola_id AND CONCAT('aviso:',a.id)=n.chave_evento LIMIT 1) AS aviso_id,
        (SELECT JSON_ARRAYAGG(JSON_OBJECT('id',an.id,'nome',an.nome_arquivo,'mimeType',an.mime_type,'tamanho',an.tamanho_bytes))
         FROM academico_aviso_anexos an
         WHERE an.aviso_id=(SELECT a2.id FROM academico_avisos a2 WHERE a2.escola_id=n.escola_id AND CONCAT('aviso:',a2.id)=n.chave_evento LIMIT 1)) AS anexos
       FROM academico_notificacoes n
       LEFT JOIN usuarios u ON u.id=(SELECT a.professor_id FROM academico_avisos a WHERE a.escola_id=n.escola_id AND CONCAT('aviso:',a.id)=n.chave_evento LIMIT 1)
       WHERE n.escola_id=? AND n.aluno_id=? ORDER BY n.criado_em DESC,n.id DESC LIMIT 100`,
      [req.school.id,aluno.id],
    );
    return res.json({
      sucesso:true,anoLetivo,configuracao:{mediaMinima:config.mediaMinima,frequenciaMinima:config.frequenciaMinima,periodicidade:config.periodicidade},
      desempenho,avaliacoes,frequencias,recuperacoes,notificacoes:avisos,
    });
  } catch(e) {
    console.error("[academico] painel aluno:",e.message);
    return res.status(401).json({sucesso:false,erro:"Não foi possível carregar os dados acadêmicos. Confira sua sessão e a migração acadêmica v2.6."});
  } finally { conn.release(); }
});

app.post("/api/academico/avisos", requireAcademicTeacher, handleNoticeAttachments, async (req, res) => {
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
        "SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 LIMIT 1",
        [turmaId,req.school.id],
      );
      if (!activeClass.length) {
        await conn.rollback();
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada ou inativa." });
      }
      if (req.sessionUser.tipo === "professor") {
        const [vinculo] = await conn.execute(
          "SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",
          [req.school.id,turmaId, req.sessionUser.id],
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
        "SELECT u.id FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1",
        [req.school.id,turmaId],
      );
      students = rows;
    } else {
      const [rows] = await conn.execute(
        "SELECT u.id,eut.turma_id FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.usuario_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 LIMIT 1",
        [req.school.id,alunoId],
      );
      students = rows;
      if (req.sessionUser.tipo === "professor" && rows[0]) {
        const allowed = await professorPodeAcessarAluno(
          conn,
          req.school.id,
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
      "INSERT INTO academico_avisos(escola_id,professor_id,turma_id,aluno_id,disciplina,titulo,mensagem,importante) VALUES(?,?,?,?,?,?,?,1)",
      [req.school.id,req.sessionUser.id, turmaId, alunoId, disciplina, titulo, mensagem],
    );
    for (const file of req.files || []) {
      const safeName = path.basename(file.originalname || "anexo").replace(/[\r\n"]/g, "_").slice(0, 240) || "anexo";
      await conn.execute(
        "INSERT INTO academico_aviso_anexos(aviso_id,nome_arquivo,mime_type,tamanho_bytes,conteudo) VALUES(?,?,?,?,?)",
        [created.insertId, safeName, file.mimetype, file.size, file.buffer],
      );
    }
    for (const student of students) {
      const avisoChave = "aviso:" + created.insertId;
      const [createdNotification] = await conn.execute(
        "INSERT IGNORE INTO academico_notificacoes(escola_id,aluno_id,tipo,disciplina,titulo,mensagem,chave_evento) VALUES(?,?,'aviso_docente',?,?,?,?)",
        [req.school.id,student.id, disciplina, titulo, mensagem, avisoChave],
      );
      if (createdNotification.affectedRows) {
        await enqueueOutboxEvent(conn, {
          chaveEvento: "push:aviso:" + created.insertId + ":" + student.id,
          tipoEvento: "notificacao.push.solicitada",
          payload: {
            escolaId:Number(req.school.id),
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
        escolaId:Number(req.school.id),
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


app.get("/api/academico/avisos/:avisoId/anexos/:anexoId", requireSessionUser, async (req, res) => {
  const avisoId = Number(req.params.avisoId);
  const anexoId = Number(req.params.anexoId);
  if (!Number.isSafeInteger(avisoId) || avisoId <= 0 || !Number.isSafeInteger(anexoId) || anexoId <= 0)
    return res.status(400).json({ sucesso: false, erro: "Anexo inválido." });
  try {
    const user=req.sessionUser;
    const [rows] = await pool.execute(
      `SELECT an.nome_arquivo,an.mime_type,an.conteudo,a.professor_id
       FROM academico_aviso_anexos an
       INNER JOIN academico_avisos a ON a.id=an.aviso_id
       WHERE an.id=? AND a.id=? AND a.escola_id=? LIMIT 1`,
      [anexoId, avisoId,req.school.id],
    );
    const attachment = rows[0];
    if (!attachment) return res.status(404).json({ sucesso: false, erro: "Anexo não encontrado." });
    let allowed = user.tipo === "professor" && Number(attachment.professor_id) === Number(user.id);
    if (user.tipo === "aluno") {
      const [access] = await pool.execute(
        "SELECT 1 FROM academico_notificacoes WHERE escola_id=? AND aluno_id=? AND chave_evento=? LIMIT 1",
        [req.school.id,user.id, "aviso:" + avisoId],
      );
      allowed = access.length > 0;
    }
    if (!allowed) return res.status(403).json({ sucesso: false, erro: "Você não tem acesso a este anexo." });
    const filename = String(attachment.nome_arquivo || "anexo").replace(/[\r\n"]/g, "_");
    res.setHeader("Content-Type", attachment.mime_type || "application/octet-stream");
    res.setHeader("Content-Length", attachment.conteudo.length);
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(filename));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(attachment.conteudo);
  } catch {
    return res.status(401).json({ sucesso: false, erro: "Faça login para acessar o anexo." });
  }
});

app.patch("/api/academico/notificacoes/:id/lida", requireSessionUser, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Notificação inválida." });
  try {
    if (req.sessionUser.tipo !== "aluno") return res.status(403).json({sucesso:false,erro:"Ação exclusiva do aluno."});
    const [r] = await pool.execute(
      "UPDATE academico_notificacoes SET lida_em=COALESCE(lida_em,NOW()) WHERE id=? AND escola_id=? AND aluno_id=?",
      [id,req.school.id,req.sessionUser.id],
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

app.get(
  "/api/academico/turmas/:id/notas",
  requireAcademicTeacher,
  async (req, res) => {
    const turmaId=Number(req.params.id);
    const disciplina=String(req.query.disciplina||"").trim();
    let periodo=String(req.query.periodo||"").trim();
    if(!Number.isSafeInteger(turmaId)||turmaId<=0||!disciplina||disciplina.length>80||!periodo||periodo.length>20)
      return res.status(400).json({sucesso:false,erro:"Informe turma, disciplina e período válidos."});
    const conn=await pool.getConnection();
    try{
      const [classes]=await conn.execute("SELECT id,ano_letivo FROM turmas WHERE id=? AND escola_id=? AND ativa=1 LIMIT 1",[turmaId,req.school.id]);
      if(!classes.length)return res.status(404).json({sucesso:false,erro:"Turma não encontrada ou inativa."});
      if(req.sessionUser.tipo==="professor"){
        const [access]=await conn.execute("SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",[req.school.id,turmaId,req.sessionUser.id]);
        if(!access.length)return res.status(403).json({sucesso:false,erro:"Turma fora dos seus vínculos."});
      }
      const anoLetivo=Number(classes[0].ano_letivo);
      const config=await loadAcademicConfig(conn,req.school.id,turmaId,anoLetivo);
      const periodoNormalizado=normalizeAcademicPeriod(periodo,config);
      if(!periodoNormalizado)
        return res.status(400).json({sucesso:false,erro:"Período incompatível com as regras da turma."});
      periodo=periodoNormalizado;
      const [students]=await conn.execute("SELECT u.id,u.nome FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 ORDER BY u.nome",[req.school.id,turmaId]);
      const notas=[];
      for(const student of students){
        const result=await recomputeStudentSubject(conn,req.school.id,Number(student.id),disciplina,anoLetivo,config,null);
        const period=result.periodos.find(item=>item.periodo===periodo);
        const [count]=await conn.execute(
          "SELECT COUNT(*) total FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? AND disciplina=? AND periodo_letivo=? AND ano_letivo=?",
          [req.school.id,Number(student.id),disciplina,periodo,anoLetivo],
        );
        notas.push({
          aluno:student.nome,
          nota:period?.mediaOriginal ?? null,
          notaEfetiva:period?.media ?? null,
          media_minima:config.mediaMinima,
          frequencia_percentual:period?.frequencia ?? null,
          avaliacoes:Number(count[0]?.total||0),
          mediaAnual:result.mediaAnual,
          resultadoFinal:result.resultadoFinal,
          situacao:result.situacao,
        });
      }
      return res.json({sucesso:true,anoLetivo,notas});
    }catch(e){
      console.error("[academico] notas turma:",e.message);
      return res.status(500).json({sucesso:false,erro:"Não foi possível consultar as notas."});
    }finally{conn.release();}
  },
);
app.post("/api/academico/chamada", requireAcademicTeacher, async (req, res) => {
  const turmaId = Number(req.body?.turmaId);
  const disciplina = String(req.body?.disciplina || "").trim();
  let periodo = String(req.body?.periodoLetivo || "").trim();
  const data = String(req.body?.data || "");
  const presencas = req.body?.presencas;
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
    if (req.sessionUser.tipo === "professor") {
      const [access] = await conn.execute(
        "SELECT 1 FROM academico_turma_professores WHERE escola_id=? AND turma_id=? AND professor_id=? LIMIT 1",
        [req.school.id,turmaId, req.sessionUser.id],
      );
      if (!access.length) {
        await conn.rollback();
        return res
          .status(403)
          .json({ sucesso: false, erro: "Turma fora dos seus vínculos." });
      }
    }
    const ids = presencas.map((p) => Number(p.alunoId));
    const [students] = await conn.execute(
      "SELECT u.id,t.ano_letivo FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id JOIN usuarios u ON u.id=eut.usuario_id JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.status='ativo' AND eu.papel='aluno' AND u.ativo=1 AND t.ativa=1 AND u.id IN (" +
        ids.map(() => "?").join(",") +
        ")",
      [req.school.id,turmaId, ...ids],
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
        "INSERT INTO academico_frequencia(escola_id,aluno_id,professor_id,disciplina,periodo_letivo,ano_letivo,data_aula,presente) VALUES(?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE professor_id=VALUES(professor_id),periodo_letivo=VALUES(periodo_letivo),ano_letivo=VALUES(ano_letivo),presente=VALUES(presente)",
        [
          req.school.id,
          Number(p.alunoId),
          req.sessionUser.id,
          disciplina,
          periodo,
          Number(students.find((student) => Number(student.id) === Number(p.alunoId))?.ano_letivo),
          data,
          p.presente,
        ],
      );

    const config = await loadAcademicConfig(conn, req.school.id, turmaId, Number(students[0]?.ano_letivo));
    const periodoNormalizado=normalizeAcademicPeriod(periodo,config);
    if (!periodoNormalizado) {
      await conn.rollback();
      return res.status(400).json({ sucesso: false, erro: "Período incompatível com a configuração acadêmica." });
    }
    periodo=periodoNormalizado;
    for (const p of presencas) {
      const student = students.find((row) => Number(row.id) === Number(p.alunoId));
      await recomputeStudentSubject(
        conn,
        req.school.id,
        Number(p.alunoId),
        disciplina,
        Number(student.ano_letivo),
        config,
        Number(req.sessionUser.id),
      );
    }
    await enqueueOutboxEvent(conn, {
      chaveEvento: "academico.chamada:" + crypto.randomUUID(),
      tipoEvento: "academico.chamada.registrada",
      payload: {
        escolaId:Number(req.school.id),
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

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Academic Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
