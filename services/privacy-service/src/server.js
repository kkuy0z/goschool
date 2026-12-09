const path=require("path"),crypto=require("crypto");
require("dotenv").config({path:path.resolve(__dirname,"../../../.env")});
const { createMySqlPool } = require("./mysql-config");
const express=require("express"),cookieParser=require("cookie-parser"),helmet=require("helmet"),jwt=require("jsonwebtoken"),mysql=require("mysql2/promise");
const app=express(),PORT=Number(process.env.PRIVACY_PORT || 4009),JWT_SECRET=process.env.JWT_SECRET,COOKIE_NAME="goschool_session";
const pool=createMySqlPool({ connectionLimit: 8 })
app.disable("x-powered-by");app.set("trust proxy",1);app.use(helmet());app.use(express.json({limit:"2mb"}));app.use(cookieParser());
app.use((req,res,next)=>{if(["GET","HEAD","OPTIONS"].includes(req.method))return next();const c=req.cookies.goschool_csrf,h=req.get("X-CSRF-Token");if(!c||!h||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return res.status(403).json({sucesso:false,erro:"Falha na validação de segurança (CSRF). Recarregue a página e tente novamente."});next();});
app.get("/health",async(_req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ok",service:"privacy-service"});}catch{res.status(503).json({status:"degraded",service:"privacy-service"});}});
async function requireSessionUser(req,res,next) {
  let validatingSchoolContext = false;
  try {
    if(!JWT_SECRET)return res.status(503).json({sucesso:false,erro:"Autenticação não configurada."});
    const claims=jwt.verify(req.cookies[COOKIE_NAME]||"",JWT_SECRET,{issuer:"goschool-auth"});
    validatingSchoolContext = true;
    const schoolClaims=jwt.verify(req.cookies.goschool_active_school||"",JWT_SECRET,{issuer:"goschool-school-context"});
    if(String(schoolClaims.sub)!==String(claims.sub))return res.status(403).json({sucesso:false,erro:"Selecione uma escola ativa."});
    const [rows]=await pool.execute(
      `SELECT u.id,u.nome,u.email,u.tipo,u.ativo,eu.papel,e.id AS escola_id,e.slug
       FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id
       JOIN escolas e ON e.id=eu.escola_id
       JOIN licencas_escola l ON l.escola_id=e.id AND l.status IN ('avaliacao','ativa')
         AND (l.fim_em IS NULL OR l.fim_em>=CURDATE())
       WHERE u.id=? AND eu.escola_id=? AND eu.status='ativo' AND e.status='ativa'
       ORDER BY l.id DESC LIMIT 1`,
      [claims.sub,Number(schoolClaims.escolaId)],
    );
    const user=rows[0];
    if(!user||!user.ativo)return res.status(401).json({sucesso:false,erro:"Sessão inválida ou vínculo escolar inativo."});
    if(user.slug!=="escola-estadual-newton-amaral"&&process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY!=="true")
      return res.status(503).json({sucesso:false,codigo:"MODULOS_AINDA_NAO_MULTI_TENANT",erro:"O módulo de privacidade desta escola ainda não foi liberado."});
    req.auth=claims;
    req.school={id:Number(user.escola_id),slug:user.slug,papel:user.papel};
    const roleMap={admin_escolar:"adm",professor:"professor",aluno:"aluno",responsavel:"responsavel",servidor:"servidor"};
    req.sessionUser={id:Number(user.id),nome:user.nome,email:user.email,tipo:roleMap[user.papel]||"servidor",papel_escolar:user.papel};
    return next();
  }catch(error){
    const invalid=error.name==="JsonWebTokenError"||error.name==="TokenExpiredError";
    const missingSchool=validatingSchoolContext&&invalid;
    return res.status(missingSchool?403:invalid?401:503).json({
      sucesso:false,
      codigo:missingSchool?"ESCOLA_NAO_SELECIONADA":undefined,
      erro:missingSchool?"Selecione uma escola ativa para continuar.":invalid?"Faça login para continuar.":"Não foi possível validar o vínculo escolar."
    });
  }
}

async function requireAdmin(req,res,next) {
  return requireSessionUser(req,res,()=>{
    if(req.school.papel!=="admin_escolar")return res.status(403).json({sucesso:false,erro:"Apenas a administração desta escola pode gerenciar solicitações de privacidade."});
    return next();
  });
}

app.get("/api/privacidade/dados", requireSessionUser, async (req, res) => {
  try {
    const userId = Number(req.sessionUser.id);
    const [users] = await pool.execute(
      `SELECT id,nome,email,tipo,ativo,consentimento_responsavel,
              consentimento_em,responsavel_nome,responsavel_vinculo,criado_em,atualizado_em
       FROM usuarios WHERE id=? LIMIT 1`,
      [userId],
    );
    const [settings] = await pool.execute(
      "SELECT preferencias,alergias FROM configuracoes_usuario WHERE usuario_id=? LIMIT 1",
      [userId],
    );
    const [reservations] = await pool.execute(
      "SELECT id,titulo,finalidade,data_inicio,data_fim,status,criado_em FROM reservas WHERE escola_id=? AND usuario_id=? ORDER BY criado_em DESC LIMIT 1000",
      [req.school.id,userId],
    );
    const [notifications] = await pool.execute(
      "SELECT id,tipo,titulo,mensagem,chave_evento,lida_em,criado_em FROM notificacoes WHERE escola_id=? AND usuario_id=? ORDER BY criado_em DESC LIMIT 1000",
      [req.school.id,userId],
    );
    const [privacyRequests] = await pool.execute(
      "SELECT id,tipo,descricao,status,resposta,analisado_em,criado_em,atualizado_em FROM privacidade_solicitacoes WHERE escola_id=? AND usuario_id=? ORDER BY criado_em DESC LIMIT 500",
      [req.school.id,userId],
    );

    const academic = {};
    if (req.sessionUser.tipo === "aluno") {
      const [grades] = await pool.execute(
        "SELECT disciplina,descricao,nota,nota_maxima,periodo_letivo,data_avaliacao,criado_em FROM academico_avaliacoes WHERE escola_id=? AND aluno_id=? ORDER BY data_avaliacao DESC,id DESC",
        [req.school.id,userId],
      );
      const [attendance] = await pool.execute(
        "SELECT disciplina,periodo_letivo,data_aula,presente,criado_em FROM academico_frequencia WHERE escola_id=? AND aluno_id=? ORDER BY data_aula DESC",
        [req.school.id,userId],
      );
      const [performance] = await pool.execute(
        "SELECT disciplina,nota,media_minima,frequencia_percentual,risco_recuperacao,periodo_letivo,atualizado_em FROM desempenho_academico WHERE escola_id=? AND aluno_id=? ORDER BY periodo_letivo DESC,disciplina",
        [req.school.id,userId],
      );
      const [academicNotifications] = await pool.execute(
        "SELECT tipo,disciplina,titulo,mensagem,lida_em,criado_em FROM academico_notificacoes WHERE escola_id=? AND aluno_id=? ORDER BY criado_em DESC LIMIT 1000",
        [req.school.id,userId],
      );
      const [recoveries] = await pool.execute(
        "SELECT disciplina,tipo,periodo_letivo,ano_letivo,nota,nota_maxima,criado_em FROM academico_recuperacoes WHERE escola_id=? AND aluno_id=? ORDER BY criado_em DESC LIMIT 1000",
        [req.school.id,userId],
      );
      const [academicRecords] = await pool.execute(
        "SELECT disciplina,categoria,descricao,valor,valor_maximo,periodo,data_registro,observacao FROM academico_registros WHERE escola_id=? AND aluno_id=? ORDER BY data_registro DESC,id DESC LIMIT 1000",
        [req.school.id,userId],
      );
      const [notices] = await pool.execute(
        `SELECT a.disciplina,a.titulo,a.mensagem,a.publicado_em,u.nome AS professor
         FROM academico_avisos a
         LEFT JOIN usuarios u ON u.id=a.professor_id
         WHERE (a.aluno_id=? AND a.escola_id=?) OR EXISTS (SELECT 1 FROM escola_usuario_turmas eut WHERE eut.usuario_id=? AND eut.escola_id=a.escola_id AND eut.turma_id=a.turma_id)
         ORDER BY a.publicado_em DESC LIMIT 1000`,
        [userId,req.school.id,userId],
      );
      Object.assign(academic, {
        avaliacoes: grades,
        frequencia: attendance,
        desempenho: performance,
        notificacoes: academicNotifications,
        recuperacoes: recoveries,
        registros: academicRecords,
        avisos: notices,
      });
    } else if (req.sessionUser.tipo === "professor") {
      const [notices] = await pool.execute(
        "SELECT disciplina,titulo,mensagem,publicado_em FROM academico_avisos WHERE escola_id=? AND professor_id=? ORDER BY publicado_em DESC LIMIT 1000",
        [req.school.id,userId],
      );
      Object.assign(academic, { avisos_publicados: notices });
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
       FROM privacidade_solicitacoes WHERE escola_id=? AND usuario_id=? ORDER BY criado_em DESC LIMIT 50`,
      [req.school.id,req.sessionUser.id],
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
      "SELECT id FROM privacidade_solicitacoes WHERE escola_id=? AND usuario_id=? AND tipo=? AND status IN ('recebida','em_analise') LIMIT 1",
      [req.school.id,req.sessionUser.id, tipo],
    );
    if (pending.length) {
      return res.status(409).json({ sucesso: false, erro: "Você já possui uma solicitação deste tipo em andamento." });
    }
    const [result] = await pool.execute(
      "INSERT INTO privacidade_solicitacoes (escola_id,usuario_id,tipo,descricao,status) VALUES (?,?,?,?,'recebida')",
      [req.school.id,req.sessionUser.id, tipo, descricao],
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

/* RF19 — prévia e anonimização controlada de dados de alunos inativos. */
app.get("/api/admin/privacidade/expurgos/:usuarioId/previa", requireAdmin, async (req, res) => {
  const userId = Number(req.params.usuarioId);
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ sucesso: false, erro: "Identificador de usuário inválido." });
  try {
    const [users] = await pool.execute("SELECT u.id,u.nome,u.email,u.tipo,u.ativo,eu.papel AS papel_escolar FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id WHERE u.id=? AND eu.escola_id=? AND eu.status IN ('ativo','suspenso') LIMIT 1", [userId,req.school.id]);
    const user = users[0];
    if (!user) return res.status(404).json({ sucesso: false, erro: "Usuário não encontrado." });
    if (user.papel_escolar !== "aluno" || user.ativo) return res.status(409).json({ sucesso: false, erro: "A anonimização está disponível somente para contas de aluno inativas nesta escola." });
    const count = async (sql, params = [userId]) => {
      const [rows] = await pool.execute(sql, params);
      return Number(rows[0]?.total || 0);
    };
    const registros = {
      configuracoes: await count("SELECT COUNT(*) total FROM configuracoes_usuario WHERE usuario_id=?"),
      reservas: await count("SELECT COUNT(*) total FROM reservas WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]),
      notificacoes: await count("SELECT COUNT(*) total FROM notificacoes WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]),
      notificacoes_academicas: await count("SELECT COUNT(*) total FROM academico_notificacoes WHERE escola_id=? AND aluno_id=?", [req.school.id,userId]),
      dispositivos_push: await count("SELECT COUNT(*) total FROM notificacoes_push_dispositivos WHERE usuario_id=?"),
      solicitacoes_privacidade: await count("SELECT COUNT(*) total FROM privacidade_solicitacoes WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]),
      avisos_individuais: await count("SELECT COUNT(*) total FROM academico_avisos WHERE escola_id=? AND aluno_id=?", [req.school.id,userId]),
    };
    const [legacyRows] = await pool.execute(
      "SELECT COUNT(*) total FROM academico_registros WHERE escola_id=? AND (aluno_id=? OR (aluno_id IS NULL AND nome_aluno=?))",
      [req.school.id,userId,user.nome],
    );
    registros.registros_academicos_legados_por_nome = Number(legacyRows[0]?.total || 0);
    const [otherSchools] = await pool.execute("SELECT escola_id FROM escola_usuarios WHERE usuario_id=? AND escola_id<>?", [userId,req.school.id]);
    const [previous] = await pool.execute("SELECT id,criado_em FROM privacidade_expurgos WHERE escola_id=? AND usuario_id=? ORDER BY id DESC LIMIT 1", [req.school.id,userId]);
    return res.json({
      sucesso: true,
      usuario: { id: Number(user.id), nome: user.nome, email: user.email, ativo: Boolean(user.ativo) },
      registros,
      ja_anonimizado: previous.length > 0,
      outros_vinculos_escolares: otherSchools.length,
      expurgo_anterior: previous[0] || null,
      observacao: "A operação remove dados pessoais de contato e saúde, elimina notificações e inscrições push e mantém registros acadêmicos relacionais vinculados a um identificador pseudonimizado. Registros acadêmicos legados vinculados apenas por nome não são alterados automaticamente, pois nomes não são identificadores únicos e exigem revisão manual. A instituição deve validar previamente as obrigações legais de retenção.",
    });
  } catch (error) {
    console.error("[privacidade] preview anonymization:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível preparar a prévia do expurgo." });
  }
});

app.post("/api/admin/privacidade/expurgos/:usuarioId", requireAdmin, async (req, res) => {
  const userId = Number(req.params.usuarioId);
  const justificativa = String(req.body?.justificativa || "").trim();
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ sucesso: false, erro: "Identificador de usuário inválido." });
  if (req.body?.confirmacao !== "ANONIMIZAR" || justificativa.length < 20 || justificativa.length > 500) {
    return res.status(400).json({ sucesso: false, erro: "Confirme digitando ANONIMIZAR e informe uma justificativa de 20 a 500 caracteres." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [users] = await conn.execute("SELECT u.id,u.nome,u.tipo,u.ativo,eu.papel AS papel_escolar FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id WHERE u.id=? AND eu.escola_id=? AND eu.status IN ('ativo','suspenso') FOR UPDATE", [userId,req.school.id]);
    const user = users[0];
    if (!user) {
      await conn.rollback();
      return res.status(404).json({ sucesso: false, erro: "Usuário não encontrado." });
    }
    if (user.papel_escolar !== "aluno" || user.ativo) {
      await conn.rollback();
      return res.status(409).json({ sucesso: false, erro: "Somente vínculos de aluno inativos podem ser anonimizados." });
    }
    const [otherSchools] = await conn.execute("SELECT escola_id FROM escola_usuarios WHERE usuario_id=? AND escola_id<>? FOR UPDATE", [userId,req.school.id]);
    if (otherSchools.length) {
      await conn.rollback();
      return res.status(409).json({sucesso:false,erro:"Este usuário possui vínculos em outras escolas. O expurgo global exige análise da plataforma para preservar os registros das demais instituições."});
    }
    const [previous] = await conn.execute("SELECT id FROM privacidade_expurgos WHERE escola_id=? AND usuario_id=? LIMIT 1", [req.school.id,userId]);
    if (previous.length) {
      await conn.rollback();
      return res.status(409).json({ sucesso: false, erro: "Esta conta já possui um expurgo registrado." });
    }

    const [config] = await conn.execute("UPDATE configuracoes_usuario SET preferencias=JSON_OBJECT(),alergias=JSON_ARRAY() WHERE usuario_id=?", [userId]);
    const [reservations] = await conn.execute("UPDATE reservas SET titulo='Reserva anonimizada',finalidade=NULL WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]);
    const [notices] = await conn.execute("UPDATE academico_avisos SET aluno_id=NULL WHERE escola_id=? AND aluno_id=?", [req.school.id,userId]);
    const [requests] = await conn.execute("UPDATE privacidade_solicitacoes SET descricao='Solicitação anonimizada conforme procedimento de expurgo.',resposta=NULL WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]);
    const [notifications] = await conn.execute("DELETE FROM notificacoes WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]);
    const [academicNotifications] = await conn.execute("DELETE FROM academico_notificacoes WHERE escola_id=? AND aluno_id=?", [req.school.id,userId]);
    const [push] = await conn.execute("DELETE FROM notificacoes_push_dispositivos WHERE usuario_id=?", [userId]);
    const [classLinks] = await conn.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]);
    const [schoolLinks] = await conn.execute("UPDATE escola_usuarios SET status='encerrado' WHERE escola_id=? AND usuario_id=?", [req.school.id,userId]);

    const [legacyRows] = await conn.execute(
      "SELECT COUNT(*) total FROM academico_registros WHERE escola_id=? AND (aluno_id=? OR (aluno_id IS NULL AND nome_aluno=?))",
      [req.school.id,userId,user.nome],
    );
    await conn.execute(
      "UPDATE academico_registros SET nome_aluno=? WHERE escola_id=? AND aluno_id=?",
      ["Aluno anonimizado #" + userId,req.school.id,userId],
    );
    const counts = {
      registros_academicos_legados_pendentes_revisao: Number(legacyRows[0]?.total || 0),
      configuracoes_atualizadas: Number(config.affectedRows),
      reservas_anonimizadas: Number(reservations.affectedRows),
      avisos_desvinculados: Number(notices.affectedRows),
      solicitacoes_anonimizadas: Number(requests.affectedRows),
      notificacoes_removidas: Number(notifications.affectedRows),
      notificacoes_academicas_removidas: Number(academicNotifications.affectedRows),
      dispositivos_push_removidos: Number(push.affectedRows),
      vinculos_turma_encerrados: Number(classLinks.affectedRows),
      vinculos_escolares_encerrados: Number(schoolLinks.affectedRows),
    };
    await conn.execute(
      "INSERT INTO privacidade_expurgos(escola_id,usuario_id,executado_por,justificativa,registros) VALUES(?,?,?,?,?)",
      [req.school.id,userId, req.auth.sub, justificativa, JSON.stringify(counts)],
    );
    await conn.execute(
      "UPDATE usuarios SET nome=?,email=?,responsavel_nome=NULL,responsavel_vinculo=NULL,consentimento_hash=NULL,consentimento_responsavel=0,consentimento_em=NULL WHERE id=?",
      ["Aluno anonimizado #" + userId, "anonimizado+" + userId + "@anonimizado.invalid", userId],
    );
    await conn.commit();
    return res.json({ sucesso: true, mensagem: "Anonimização concluída. Registros acadêmicos relacionais foram preservados sob identificador pseudonimizado; registros legados vinculados apenas por nome exigem revisão manual.", registros: counts });
  } catch (error) {
    await conn.rollback();
    console.error("[privacidade] anonymization:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível concluir a anonimização. Nenhuma alteração parcial foi confirmada." });
  } finally {
    conn.release();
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
    const conditions = ["s.escola_id=?"];
    const params = [req.school.id];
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
       WHERE id=? AND escola_id=? AND status IN ('recebida','em_analise')`,
      [status, resposta || null, req.auth.sub, id,req.school.id],
    );
    if (!result.affectedRows) {
      const [existing] = await pool.execute(
        "SELECT id,status FROM privacidade_solicitacoes WHERE id=? AND escola_id=? LIMIT 1",
        [id,req.school.id],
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

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Privacy Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
