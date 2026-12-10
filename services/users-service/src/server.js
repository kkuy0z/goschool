const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const { createMySqlPool } = require("./mysql-config");

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const app = express();
const PORT = Number(process.env.USERS_PORT || 4003);
const JWT_SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = "goschool_session";
const schoolRequestLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false, message: { sucesso: false, erro: "Muitas solicitações. Aguarde antes de enviar outro pedido." } });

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
    return res.json({ status: "ok", service: "users-service" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "users-service" });
  }
});

async function requireAdmin(req, res, next) {
  // Compatibilidade das rotas antigas: administração é sempre vinculada
  // à escola ativa, nunca ao perfil global armazenado em usuarios.tipo.
  return requireSchoolAdmin(req, res, next);
}

app.get("/api/admin/turmas", requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT t.id, t.nome, t.ano_letivo, t.turno, t.ativa,
             (SELECT COUNT(*) FROM escola_usuario_turmas eut
              JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id
              WHERE eut.escola_id=t.escola_id AND eut.turma_id=t.id
                AND eu.status='ativo' AND eu.papel='aluno') AS total_alunos
      FROM turmas t
      WHERE t.escola_id=?
      ORDER BY t.ano_letivo DESC, t.nome ASC
    `, [req.school.id]);
    return res.json({
      sucesso: true,
      turmas: rows.map((t) => ({
        ...t,
        ativa: Boolean(t.ativa),
        total_alunos: Number(t.total_alunos),
      })),
    });
  } catch (error) {
    console.error("[admin/turmas] list:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível carregar as turmas." });
  }
});

app.post("/api/admin/turmas", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const ano = Number(req.body?.ano_letivo);
  const turno = String(req.body?.turno || "integral").trim();
  if (nome.length < 2 || nome.length > 80)
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um nome de turma entre 2 e 80 caracteres.",
    });
  if (!Number.isInteger(ano) || ano < new Date().getFullYear() || ano > 2100)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe um ano letivo válido." });
  if (!["manha", "tarde", "noite", "integral"].includes(turno))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione um turno válido." });
  try {
    const [result] = await pool.execute(
      "INSERT INTO turmas (escola_id,nome, ano_letivo, turno) VALUES (?, ?, ?, ?)",
      [req.school.id, nome, ano, turno],
    );
    return res.status(201).json({
      sucesso: true,
      id: result.insertId,
      mensagem: "Turma criada com sucesso.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      return res.status(409).json({
        sucesso: false,
        erro: "Já existe uma turma com esse nome, ano e turno.",
      });
    console.error("[admin/turmas] create:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível criar a turma." });
  }
});

app.patch("/api/admin/turmas/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const ativa = req.body?.ativa;
  if (!Number.isSafeInteger(id) || id <= 0)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Identificador de turma inválido." });
  if (typeof ativa !== "boolean")
    return res
      .status(400)
      .json({ sucesso: false, erro: "Informe um status válido." });
  try {
    const [result] = await pool.execute(
      "UPDATE turmas SET ativa = ? WHERE id = ? AND escola_id = ?",
      [ativa, id, req.school.id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM turmas WHERE id = ? AND escola_id = ? LIMIT 1",
        [id, req.school.id],
      );
      if (!rows.length)
        return res
          .status(404)
          .json({ sucesso: false, erro: "Turma não encontrada." });
    }
    return res.json({
      sucesso: true,
      mensagem: ativa ? "Turma ativada." : "Turma desativada.",
    });
  } catch (error) {
    console.error("[admin/turmas] update:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível atualizar a turma." });
  }
});
app.delete("/api/admin/turmas/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ sucesso:false, erro:"Identificador de turma inválido." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [classes] = await conn.execute(
      "SELECT id,nome FROM turmas WHERE id=? AND escola_id=? FOR UPDATE",
      [id,req.school.id],
    );
    if (!classes.length) {
      await conn.rollback();
      return res.status(404).json({ sucesso:false, erro:"Turma não encontrada nesta escola." });
    }
    const [students] = await conn.execute(
      "SELECT COUNT(*) total FROM escola_usuario_turmas eut JOIN escola_usuarios eu ON eu.escola_id=eut.escola_id AND eu.usuario_id=eut.usuario_id WHERE eut.escola_id=? AND eut.turma_id=? AND eu.papel='aluno' AND eu.status='ativo'",
      [req.school.id,id],
    );
    const totalAlunos = Number(students[0]?.total || 0);

    await conn.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=? AND turma_id=?", [req.school.id,id]);
    await conn.execute("DELETE FROM academico_turma_professores WHERE escola_id=? AND turma_id=?", [req.school.id,id]);
    await conn.execute("DELETE FROM academico_config_turmas WHERE escola_id=? AND turma_id=?", [req.school.id,id]);
    await conn.execute("DELETE FROM grade_horarios WHERE escola_id=? AND turma_id=?", [req.school.id,id]);
    await conn.execute(
      "DELETE FROM academico_notificacoes WHERE escola_id=? AND chave_evento IN (SELECT CONCAT('aviso:',id) FROM academico_avisos WHERE escola_id=? AND turma_id=?)",
      [req.school.id,req.school.id,id],
    );
    await conn.execute("DELETE FROM academico_avisos WHERE escola_id=? AND turma_id=?", [req.school.id,id]);
    const [deleted] = await conn.execute("DELETE FROM turmas WHERE id=? AND escola_id=?", [id,req.school.id]);
    if (!deleted.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ sucesso:false, erro:"Turma não encontrada nesta escola." });
    }
    await conn.commit();
    return res.json({
      sucesso:true,
      alunos_desvinculados:totalAlunos,
      mensagem:totalAlunos
        ? `Turma excluída. ${totalAlunos} aluno(s) permaneceram cadastrados e foram desvinculados desta turma.`
        : "Turma excluída com sucesso.",
    });
  } catch (error) {
    await conn.rollback();
    if (error.code === "ER_ROW_IS_REFERENCED_2" || error.code === "ER_NO_REFERENCED_ROW_2") {
      return res.status(409).json({ sucesso:false, erro:"Não foi possível excluir esta turma porque existem registros vinculados que precisam ser preservados." });
    }
    console.error("[admin/turmas] delete:",error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível excluir a turma." });
  } finally {
    conn.release();
  }
});


app.get("/api/admin/usuarios", requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         u.id,
         u.nome,
         u.email,
         eu.papel AS role,
         eu.status AS vinculo_status,
         u.ativo,
         (SELECT eut.turma_id FROM escola_usuario_turmas eut
          WHERE eut.escola_id=eu.escola_id AND eut.usuario_id=u.id
          ORDER BY eut.turma_id LIMIT 1) AS turma_id,
         (SELECT t.nome FROM escola_usuario_turmas eut
          JOIN turmas t ON t.id=eut.turma_id AND t.escola_id=eut.escola_id
          WHERE eut.escola_id=eu.escola_id AND eut.usuario_id=u.id
          ORDER BY eut.turma_id LIMIT 1) AS turma,
         u.ultimo_acesso
       FROM escola_usuarios eu
       JOIN usuarios u ON u.id=eu.usuario_id
       WHERE eu.escola_id=? AND eu.status IN ('ativo','suspenso')
       ORDER BY u.nome ASC`,
      [req.school.id],
    );

    return res.json({
      sucesso: true,
      usuarios: rows.map((usuario) => ({
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        role: usuario.role === "admin_escolar" ? "adm" : usuario.role,
        ativo: Boolean(usuario.ativo) && usuario.vinculo_status === "ativo",
        turma_id: usuario.turma_id,
        turma: usuario.turma,
        ultimo_acesso: usuario.ultimo_acesso,
      })),
    });
  } catch (error) {
    console.error("[auth] Failed to list users:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível consultar os usuários.",
    });
  }
});

app.get("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de usuário inválido.",
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT u.id,u.nome,u.email,eu.papel AS tipo,eu.status AS vinculo_status,u.ativo,
         (SELECT eut.turma_id FROM escola_usuario_turmas eut
          WHERE eut.escola_id=eu.escola_id AND eut.usuario_id=u.id
          ORDER BY eut.turma_id LIMIT 1) AS turma_id
       FROM usuarios u JOIN escola_usuarios eu ON eu.usuario_id=u.id
       WHERE u.id=? AND eu.escola_id=? AND eu.status IN ('ativo','suspenso')
       LIMIT 1`,
      [id, req.school.id],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        sucesso: false,
        erro: "Usuário não encontrado.",
      });
    }

    const usuario = rows[0];

    return res.json({
      sucesso: true,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        tipo: usuario.tipo === "admin_escolar" ? "adm" : usuario.tipo,
        ativo: Boolean(usuario.ativo) && usuario.vinculo_status === "ativo",
        turma_id: usuario.turma_id,
      },
    });
  } catch (error) {
    console.error("[auth] Failed to get user:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível consultar o usuário.",
    });
  }
});

app.patch("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const nome = String(req.body?.nome || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const ativo = req.body?.ativo;
  const turmaId = req.body?.turma_id == null || req.body.turma_id === ""
    ? null : Number(req.body.turma_id);
  const papel = tipo === "adm" ? "admin_escolar" : tipo;

  if (!Number.isSafeInteger(id) || id <= 0 ||
      nome.length < 2 || nome.length > 160 ||
      email.length > 254 ||
      !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email) ||
      !["aluno","professor","adm","servidor"].includes(tipo) ||
      typeof ativo !== "boolean" ||
      (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0)) ||
      (["aluno","professor"].includes(tipo) && turmaId === null)) {
    return res.status(400).json({ sucesso:false, erro:"Confira nome, e-mail institucional, perfil, status e turma." });
  }
  if (String(id) === String(req.auth.sub) && papel !== "admin_escolar") {
    return res.status(403).json({ sucesso:false, erro:"Não é permitido remover o próprio perfil administrativo desta escola." });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [members] = await conn.execute(
      "SELECT eu.usuario_id,eu.papel,u.nome,u.email FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.escola_id=? AND eu.usuario_id=? AND eu.status IN ('ativo','suspenso') FOR UPDATE",
      [req.school.id,id],
    );
    if (!members.length) {
      await conn.rollback();
      return res.status(404).json({ sucesso:false, erro:"Usuário não encontrado nesta escola." });
    }
    // Nome e e-mail pertencem à identidade global. Um administrador escolar
    // não pode alterar credenciais que também identificam o usuário em outras escolas.
    if (nome !== String(members[0].nome || "").trim() ||
        email !== String(members[0].email || "").trim().toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({
        sucesso:false,
        codigo:"IDENTIDADE_GLOBAL_PROTEGIDA",
        erro:"Nome e e-mail pertencem à conta global e não podem ser alterados pela administração de uma escola. Atualize apenas o perfil e o vínculo escolar.",
      });
    }
    if (turmaId !== null) {
      const [classes] = await conn.execute(
        "SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 FOR UPDATE",
        [turmaId,req.school.id],
      );
      if (!classes.length) {
        await conn.rollback();
        return res.status(400).json({ sucesso:false, erro:"Selecione uma turma ativa desta escola." });
      }
    }
    if (tipo === "aluno" && ativo) {
      const [consentRows] = await conn.execute(
        "SELECT consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
        [id],
      );
      const consent = consentRows[0];
      if (!consent || !consent.consentimento_responsavel || !consent.consentimento_hash ||
          !consent.responsavel_nome || !consent.responsavel_vinculo) {
        await conn.rollback();
        return res.status(400).json({ sucesso:false, erro:"Não é possível ativar um aluno sem o consentimento registrado do responsável legal." });
      }
    }

    await conn.execute(
      "UPDATE escola_usuarios SET papel=?,status=?,atualizado_em=CURRENT_TIMESTAMP WHERE escola_id=? AND usuario_id=?",
      [papel,ativo ? "ativo" : "suspenso",req.school.id,id],
    );
    const papelAnterior=members[0].papel;
    if (papelAnterior !== papel) {
      await conn.execute(
        "DELETE FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=?",
        [req.school.id,id],
      );
      await conn.execute(
        "DELETE FROM academico_turma_professores WHERE escola_id=? AND professor_id=?",
        [req.school.id,id],
      );
    }
    if (papel === "aluno") {
      await conn.execute(
        "DELETE FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=?",
        [req.school.id,id],
      );
      if (turmaId !== null) {
        await conn.execute(
          "INSERT INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(?,?,?)",
          [req.school.id,id,turmaId],
        );
      }
    } else if (papel === "professor" && turmaId !== null) {
      await conn.execute(
        "INSERT IGNORE INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(?,?,?)",
        [req.school.id,id,turmaId],
      );
      await conn.execute(
        "INSERT IGNORE INTO academico_turma_professores(escola_id,turma_id,professor_id) VALUES(?,?,?)",
        [req.school.id,turmaId,id],
      );
    }
    await conn.commit();
    return res.json({ sucesso:true, mensagem:"Vínculo do usuário atualizado nesta escola." });
  } catch (error) {
    await conn.rollback();
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ sucesso:false, erro:"Já existe um usuário cadastrado com esse e-mail." });
    console.error("[admin/usuarios] update:",error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível atualizar o vínculo do usuário." });
  } finally {
    conn.release();
  }
});

app.delete("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ sucesso:false, erro:"Identificador de usuário inválido." });
  }
  if (String(id) === String(req.auth.sub)) {
    return res.status(403).json({ sucesso:false, erro:"Você não pode encerrar o próprio vínculo administrativo." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [members] = await conn.execute(
      "SELECT usuario_id FROM escola_usuarios WHERE escola_id=? AND usuario_id=? AND status IN ('ativo','suspenso') FOR UPDATE",
      [req.school.id,id],
    );
    if (!members.length) {
      await conn.rollback();
      return res.status(404).json({ sucesso:false, erro:"Usuário não encontrado nesta escola." });
    }
    await conn.execute(
      "UPDATE escola_usuarios SET status='encerrado',atualizado_em=CURRENT_TIMESTAMP WHERE escola_id=? AND usuario_id=?",
      [req.school.id,id],
    );
    await conn.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=?", [req.school.id,id]);
    await conn.execute("DELETE FROM academico_turma_professores WHERE escola_id=? AND professor_id=?", [req.school.id,id]);
    await conn.commit();
    return res.json({ sucesso:true, mensagem:"Acesso do usuário encerrado nesta escola. A conta global e os vínculos com outras escolas foram preservados." });
  } catch (error) {
    await conn.rollback();
    console.error("[admin/usuarios] close membership:",error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível encerrar o vínculo do usuário." });
  } finally {
    conn.release();
  }
});

app.post("/api/admin/usuarios", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const turmaId = req.body?.turma_id == null || req.body.turma_id === "" ? null : Number(req.body.turma_id);
  const guardianName = String(req.body?.responsavelNome || "").trim();
  const guardianRelation = String(req.body?.responsavelVinculo || "").trim();
  const consent = req.body?.consentimento === true;
  const papel = tipo === "adm" ? "admin_escolar" : tipo;

  if (nome.length < 2 || nome.length > 160 ||
      email.length > 254 ||
      !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email) ||
      !["aluno","professor","adm","servidor"].includes(tipo) ||
      (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0)) ||
      (["aluno","professor"].includes(tipo) && turmaId === null)) {
    return res.status(400).json({ sucesso:false, erro:"Confira nome, e-mail institucional, perfil e turma." });
  }
  if (tipo === "aluno" && (!consent || guardianName.length < 2 || guardianRelation.length < 2)) {
    return res.status(400).json({ sucesso:false, erro:"Para cadastrar aluno, registre o consentimento e os dados do responsável legal." });
  }

  const consentText = tipo === "aluno" ? JSON.stringify({
    alunoEmail:email,guardianName,guardianRelation,consent:true,recordedAt:new Date().toISOString(),
  }) : null;
  const consentHash = consentText ? crypto.createHash("sha256").update(consentText).digest("hex") : null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (turmaId !== null) {
      const [classes] = await conn.execute(
        "SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 FOR UPDATE",
        [turmaId,req.school.id],
      );
      if (!classes.length) {
        await conn.rollback();
        return res.status(400).json({ sucesso:false, erro:"Selecione uma turma ativa desta escola." });
      }
    }

    const [existing] = await conn.execute(
      "SELECT id,nome,email,ativo FROM usuarios WHERE LOWER(email)=? LIMIT 1 FOR UPDATE",
      [email],
    );
    let userId;
    if (existing.length) {
      userId = Number(existing[0].id);
      if (!existing[0].ativo) {
        await conn.rollback();
        return res.status(409).json({sucesso:false,erro:"Esta conta global está desativada. A reativação precisa ser analisada antes de vinculá-la a outra escola."});
      }
      const [membership] = await conn.execute(
        "SELECT status FROM escola_usuarios WHERE escola_id=? AND usuario_id=? FOR UPDATE",
        [req.school.id,userId],
      );
      if (membership[0]?.status === "ativo" || membership[0]?.status === "suspenso") {
        await conn.rollback();
        return res.status(409).json({ sucesso:false, erro:"Este usuário já possui vínculo cadastrado nesta escola." });
      }
      if (tipo === "aluno" && consentHash) {
        const [otherMemberships] = await conn.execute(
          "SELECT escola_id FROM escola_usuarios WHERE usuario_id=? AND escola_id<>? AND status IN ('ativo','suspenso') LIMIT 1 FOR UPDATE",
          [userId,req.school.id],
        );
        if (otherMemberships.length) {
          await conn.rollback();
          return res.status(409).json({
            sucesso:false,
            codigo:"CONSENTIMENTO_GLOBAL_PROTEGIDO",
            erro:"Esta conta já possui vínculo com outra escola. O consentimento e os dados do responsável são globais nesta versão e não podem ser substituídos por uma escola. Envie um convite para o usuário ou solicite revisão da plataforma.",
          });
        }
        await conn.execute(
          "UPDATE usuarios SET consentimento_responsavel=1,consentimento_em=NOW(),responsavel_nome=?,responsavel_vinculo=?,consentimento_hash=? WHERE id=?",
          [guardianName,guardianRelation,consentHash,userId],
        );
      }
    } else {
      const [created] = await conn.execute(
        `INSERT INTO usuarios
          (nome,email,tipo,ativo,consentimento_responsavel,consentimento_em,
           responsavel_nome,responsavel_vinculo,consentimento_hash)
         VALUES(?,?,?,?,?,?,?,?,?)`,
        [nome,email,tipo,true,tipo === "aluno" ? 1 : null,tipo === "aluno" ? new Date() : null,
         tipo === "aluno" ? guardianName : null,tipo === "aluno" ? guardianRelation : null,consentHash],
      );
      userId = Number(created.insertId);
    }

    await conn.execute(
      "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_por,aprovado_em) VALUES(?,?,?,'ativo','aprovacao_manual',NOW(),?,NOW()) ON DUPLICATE KEY UPDATE papel=VALUES(papel),status='ativo',origem='aprovacao_manual',validado_em=NOW(),aprovado_por=VALUES(aprovado_por),aprovado_em=NOW()",
      [req.school.id,userId,papel,req.auth.sub],
    );
    if (turmaId !== null) {
      await conn.execute(
        "INSERT INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(?,?,?)",
        [req.school.id,userId,turmaId],
      );
      if (tipo === "professor") {
        await conn.execute(
          "INSERT INTO academico_turma_professores(escola_id,turma_id,professor_id) VALUES(?,?,?)",
          [req.school.id,turmaId,userId],
        );
      }
    }
    await conn.commit();
    return res.status(201).json({
      sucesso:true,
      id:userId,
      mensagem:"Vínculo institucional criado nesta escola. O usuário poderá entrar com a conta Google institucional.",
    });
  } catch (error) {
    await conn.rollback();
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ sucesso:false, erro:"Já existe um cadastro com esse e-mail ou vínculo." });
    console.error("[admin/usuarios] enrollment:",error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível concluir o cadastro institucional." });
  } finally {
    conn.release();
  }
});


const ACTIVE_SCHOOL_COOKIE = "goschool_active_school";

function slugifySchoolName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 90);
}

function signActiveSchool(userId, schoolId) {
  return jwt.sign(
    { sub: String(userId), escolaId: Number(schoolId) },
    JWT_SECRET,
    { expiresIn: "8h", issuer: "goschool-school-context" },
  );
}

async function requireSession(req, res, next) {
  try {
    if (!JWT_SECRET) return res.status(503).json({ sucesso: false, erro: "Autenticação não configurada." });
    const claims = jwt.verify(req.cookies[COOKIE_NAME] || "", JWT_SECRET, { issuer: "goschool-auth" });
    const [rows] = await pool.execute(
      "SELECT id, nome, email, tipo, ativo FROM usuarios WHERE id=? LIMIT 1",
      [claims.sub],
    );
    if (!rows[0] || !rows[0].ativo) return res.status(401).json({ sucesso: false, erro: "Sessão inválida." });
    req.auth = claims;
    req.currentUser = rows[0];
    return next();
  } catch {
    return res.status(401).json({ sucesso: false, erro: "Faça login novamente." });
  }
}

async function loadActiveSchool(req) {
  const token = req.cookies[ACTIVE_SCHOOL_COOKIE] || "";
  const claims = jwt.verify(token, JWT_SECRET, { issuer: "goschool-school-context" });
  if (String(claims.sub) !== String(req.auth.sub)) throw new Error("SCHOOL_CONTEXT_INVALID");
  const [rows] = await pool.execute(
    "SELECT e.id, e.nome, e.slug, e.status AS escola_status, eu.papel, eu.status AS vinculo_status, " +
    "l.status AS licenca_status, l.fim_em " +
    "FROM escola_usuarios eu JOIN escolas e ON e.id=eu.escola_id " +
    "LEFT JOIN licencas_escola l ON l.escola_id=e.id AND l.status IN ('avaliacao','ativa') " +
    "AND (l.fim_em IS NULL OR l.fim_em>=CURDATE()) " +
    "WHERE eu.usuario_id=? AND eu.escola_id=? AND eu.status='ativo' AND e.status='ativa' " +
    "ORDER BY l.id DESC LIMIT 1",
    [req.auth.sub, Number(claims.escolaId)],
  );
  if (!rows[0] || !rows[0].licenca_status) throw new Error("SCHOOL_ACCESS_DENIED");
  if (rows[0].slug !== "escola-estadual-newton-amaral" &&
      process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY !== "true") {
    throw new Error("MULTI_TENANT_ROLLOUT_PENDING");
  }
  return rows[0];
}

async function requireActiveSchool(req, res, next) {
  return requireSession(req, res, async () => {
    try {
      req.school = await loadActiveSchool(req);
      const [classRows] = await pool.execute(
        "SELECT turma_id FROM escola_usuario_turmas WHERE escola_id=? AND usuario_id=? ORDER BY turma_id LIMIT 1",
        [req.school.id, req.auth.sub],
      );
      req.currentUser.turma_id = classRows[0]?.turma_id ?? null;
      return next();
    } catch (error) {
      const rolloutPending = error.message === "MULTI_TENANT_ROLLOUT_PENDING";
      return res.status(rolloutPending ? 503 : 403).json({
        sucesso: false,
        codigo: rolloutPending ? "MODULOS_AINDA_NAO_MULTI_TENANT" :
          error.message === "SCHOOL_CONTEXT_INVALID" ? "CONTEXTO_ESCOLA_INVALIDO" : "ESCOLA_NAO_SELECIONADA_OU_SEM_ACESSO",
        erro: rolloutPending
          ? "A liberação operacional desta escola depende da conclusão dos filtros de isolamento dos módulos."
          : "Selecione uma escola ativa à qual sua conta esteja vinculada.",
      });
    }
  });
}

async function requireSchoolAdmin(req, res, next) {
  return requireActiveSchool(req, res, async () => {
    if (!["admin_escolar"].includes(req.school.papel)) {
      return res.status(403).json({ sucesso: false, erro: "Apenas a administração desta escola pode executar esta ação." });
    }
    return next();
  });
}

async function requirePlatformAdmin(req, res, next) {
  return requireSession(req, res, async () => {
    try {
      const [rows] = await pool.execute(
        "SELECT 1 FROM administradores_plataforma WHERE usuario_id=? AND ativo=1 LIMIT 1",
        [req.auth.sub],
      );
      if (!rows.length) return res.status(403).json({ sucesso: false, erro: "Ação exclusiva da administração geral da plataforma." });
      return next();
    } catch (error) {
      console.error("[plataforma] autorização:", error.message);
      return res.status(503).json({ sucesso: false, erro: "Estrutura institucional ainda não foi migrada." });
    }
  });
}


const schoolCatalogLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });
const INEP_SCHOOLS_API_URL = process.env.INEP_SCHOOLS_API_URL || "https://api.dadosabertosinep.org/v1/ideb/escolas.json?uf=MG";
let inepSchoolsCache = { expiresAt: 0, rows: [] };

function normalizeSearchText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function pickSchoolValue(record, keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record[key] !== null && String(record[key]).trim() !== "") {
      return String(record[key]).trim();
    }
  }
  return "";
}

function normalizeInepSchool(record) {
  const codigo = pickSchoolValue(record, ["CO_ENTIDADE","co_entidade","CO_ESCOLA","co_escola","codigo_inep","codigo_escola","codigo","id"]).replace(/\D/g, "");
  const nome = pickSchoolValue(record, ["NO_ENTIDADE","no_entidade","NO_ESCOLA","no_escola","nome_escola","nome","escola"]);
  const municipio = pickSchoolValue(record, ["NO_MUNICIPIO","no_municipio","municipio","nome_municipio"]);
  const uf = pickSchoolValue(record, ["SG_UF","sg_uf","UF","uf","sigla_uf"]).toUpperCase() || "MG";
  if (!codigo || codigo.length !== 8 || !nome || uf !== "MG") return null;
  return {
    codigo_inep: codigo,
    nome,
    municipio,
    uf,
    rede: pickSchoolValue(record, ["TP_DEPENDENCIA","tp_dependencia","rede","dependencia_administrativa"]),
    situacao: pickSchoolValue(record, ["TP_SITUACAO_FUNCIONAMENTO","tp_situacao_funcionamento","situacao_funcionamento","situacao"]),
    fonte: "Espelho comunitário de dados abertos do INEP (consulta auxiliar)",
  };
}

async function getInepSchools() {
  if (inepSchoolsCache.expiresAt > Date.now() && inepSchoolsCache.rows.length) return inepSchoolsCache.rows;
  const response = await fetch(INEP_SCHOOLS_API_URL, {
    headers: { Accept: "application/json", "User-Agent": "GoSchool/1.0 (consulta de catálogo escolar)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("INEP_CATALOG_UNAVAILABLE");
  const payload = await response.json();
  const candidates = Array.isArray(payload) ? payload :
    payload?.escolas || payload?.data || payload?.results || payload?.items || payload?.records || [];
  if (!Array.isArray(candidates) || !candidates.length) throw new Error("INEP_CATALOG_EMPTY");
  const rows = candidates.map(normalizeInepSchool).filter(Boolean);
  if (!rows.length) throw new Error("INEP_CATALOG_SCHEMA_UNSUPPORTED");
  inepSchoolsCache = { expiresAt: Date.now() + 30 * 60 * 1000, rows };
  return rows;
}

const validSchoolRequestStatuses = ["pendente", "em_analise", "correcao_solicitada", "aprovada", "rejeitada"];
async function recordSchoolRequestHistory(conn, requestId, userId, action, previousStatus, nextStatus, note = null) {
  await conn.execute(
    "INSERT INTO solicitacoes_escolas_historico(solicitacao_id,usuario_id,acao,status_anterior,status_novo,observacao) VALUES(?,?,?,?,?,?)",
    [requestId, userId || null, action, previousStatus || null, nextStatus || null, note],
  );
}

app.get("/api/escolas/csrf", (_req, res) => {
  const token = crypto.randomBytes(32).toString("hex");
  res.cookie("goschool_csrf", token, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000,
  });
  return res.json({ sucesso: true, csrfToken: token });
});


app.get("/api/escolas/catalogo", schoolCatalogLimiter, async (req, res) => {
  const query = String(req.query.q || "").trim();
  const municipio = String(req.query.municipio || "").trim();
  if (query.length < 3) return res.status(400).json({ sucesso:false, erro:"Digite ao menos 3 caracteres do nome ou código INEP." });
  try {
    const schools = await getInepSchools();
    const q = normalizeSearchText(query);
    const city = normalizeSearchText(municipio);
    const matches = schools.filter((school) => {
      const digits = query.replace(/\D/g, "");
      const codeMatch = digits.length > 0 && school.codigo_inep.includes(digits);
      const nameMatch = normalizeSearchText(school.nome).includes(q);
      const cityMatch = !city || normalizeSearchText(school.municipio).includes(city);
      return (codeMatch || nameMatch) && cityMatch;
    }).slice(0, 20);
    return res.json({
      sucesso:true,
      escolas:matches,
      total_encontrado:matches.length,
      fonte:"Espelho comunitário de dados abertos do INEP; consulta auxiliar sujeita à atualização da base de origem.",
      catalogo_oficial_url:"https://www.gov.br/inep/pt-br/acesso-a-informacao/dados-abertos/inep-data/catalogo-de-escolas/",
    });
  } catch (error) {
    console.error("[escolas] catálogo INEP:", error.message);
    return res.status(503).json({
      sucesso:false,
      codigo:"CATALOGO_INEP_INDISPONIVEL",
      erro:"A consulta ao catálogo público do INEP está indisponível. Você ainda pode preencher os dados manualmente; a administração fará a conferência.",
      catalogo_oficial_url:"https://www.gov.br/inep/pt-br/acesso-a-informacao/dados-abertos/inep-data/catalogo-de-escolas/",
    });
  }
});

app.post("/api/escolas/solicitacoes", schoolRequestLimiter, async (req, res) => {
  const nomeEscola = String(req.body?.nome_escola || "").trim();
  const municipio = String(req.body?.municipio || "").trim();
  const uf = String(req.body?.uf || "").trim().toUpperCase();
  const nomeSolicitante = String(req.body?.nome_solicitante || "").trim();
  const email = String(req.body?.email_solicitante || "").trim().toLowerCase();
  const codigoInep = String(req.body?.codigo_inep || "").trim() || null;
  const telefone = String(req.body?.telefone || "").trim() || null;
  const justificativa = String(req.body?.justificativa || "").trim() || null;
  if (nomeEscola.length < 3 || nomeEscola.length > 180 ||
      municipio.length < 2 || municipio.length > 120 ||
      uf !== "MG" ||
      nomeSolicitante.length < 2 || nomeSolicitante.length > 160 ||
      !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/.test(email) || email.length > 254 ||
      (codigoInep && !/^\d{8}$/.test(codigoInep)) ||
      (telefone && telefone.length > 30) ||
      (justificativa && justificativa.length > 1000)) {
    return res.status(400).json({ sucesso: false, erro: "Confira os dados da escola e do responsável pelo pedido." });
  }
  try {
    const [existing] = await pool.execute(
      "SELECT id FROM solicitacoes_escolas WHERE LOWER(email_solicitante)=? AND status='pendente' LIMIT 1",
      [email],
    );
    if (existing.length) return res.status(409).json({ sucesso: false, erro: "Já existe uma solicitação pendente para este e-mail." });
    const [created] = await pool.execute(
      "INSERT INTO solicitacoes_escolas(nome_escola,codigo_inep,municipio,uf,nome_solicitante,email_solicitante,telefone,justificativa) VALUES(?,?,?,?,?,?,?,?)",
      [nomeEscola,codigoInep,municipio,uf,nomeSolicitante,email,telefone,justificativa],
    );
    await pool.execute(
      "INSERT INTO solicitacoes_escolas_historico(solicitacao_id,usuario_id,acao,status_anterior,status_novo,observacao) VALUES(?,NULL,'solicitacao_recebida',NULL,'pendente','Solicitação recebida pelo formulário público.')",
      [created.insertId],
    );
    return res.status(201).json({
      sucesso: true,
      solicitacao_id: Number(created.insertId),
      mensagem: "Solicitação recebida. A ativação depende da análise da administração da plataforma.",
    });
  } catch (error) {
    console.error("[escolas] solicitação:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Não foi possível registrar a solicitação." });
  }
});

app.get("/api/escolas/minhas", requireSession, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT e.id,e.nome,e.slug,e.status,eu.papel,eu.status AS vinculo_status," +
      "EXISTS(SELECT 1 FROM licencas_escola l WHERE l.escola_id=e.id AND l.status IN ('avaliacao','ativa') AND (l.fim_em IS NULL OR l.fim_em>=CURDATE())) AS licenca_valida " +
      "FROM escola_usuarios eu JOIN escolas e ON e.id=eu.escola_id " +
      "WHERE eu.usuario_id=? AND eu.status='ativo' ORDER BY e.nome",
      [req.auth.sub],
    );
    return res.json({
      sucesso: true,
      escolas: rows.map((row) => ({
        ...row,
        id: Number(row.id),
        licenca_valida: Boolean(row.licenca_valida),
        disponivel_operacional:
          row.slug === "escola-estadual-newton-amaral" ||
          process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY === "true",
      })),
    });
  } catch (error) {
    console.error("[escolas] vínculos:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Estrutura multi-escolas indisponível. Aplique a migração institucional no banco de testes." });
  }
});

app.post("/api/escolas/ativa", requireSession, async (req, res) => {
  const escolaId = Number(req.body?.escola_id);
  if (!Number.isSafeInteger(escolaId) || escolaId <= 0) {
    return res.status(400).json({ sucesso: false, erro: "Selecione uma escola válida." });
  }
  try {
    const [rows] = await pool.execute(
      "SELECT e.id,e.nome,e.slug,eu.papel,l.status AS licenca_status " +
      "FROM escola_usuarios eu JOIN escolas e ON e.id=eu.escola_id " +
      "JOIN licencas_escola l ON l.escola_id=e.id " +
      "WHERE eu.usuario_id=? AND eu.escola_id=? AND eu.status='ativo' AND e.status='ativa' " +
      "AND l.status IN ('avaliacao','ativa') AND (l.fim_em IS NULL OR l.fim_em>=CURDATE()) " +
      "ORDER BY l.id DESC LIMIT 1",
      [req.auth.sub, escolaId],
    );
    if (!rows.length) return res.status(403).json({ sucesso: false, erro: "Sua conta não possui vínculo ativo e licença válida nesta escola." });
    if (rows[0].papel === "aluno") {
      const [consentRows] = await pool.execute(
        "SELECT consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
        [req.auth.sub],
      );
      const consent = consentRows[0];
      if (!consent || !consent.consentimento_responsavel || !consent.consentimento_hash ||
          !consent.responsavel_nome || !consent.responsavel_vinculo) {
        return res.status(403).json({sucesso:false,erro:"O acesso do aluno depende do consentimento registrado do responsável legal."});
      }
    }
    if (rows[0].slug !== "escola-estadual-newton-amaral" &&
        process.env.GOSCHOOL_MULTI_TENANT_MODULES_READY !== "true") {
      return res.status(503).json({
        sucesso: false,
        codigo: "MODULOS_AINDA_NAO_MULTI_TENANT",
        erro: "A escola foi cadastrada, mas a liberação operacional depende da conclusão dos filtros de isolamento dos módulos.",
      });
    }
    res.cookie(ACTIVE_SCHOOL_COOKIE, signActiveSchool(req.auth.sub, escolaId), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 8 * 60 * 60 * 1000,
    });
    return res.json({ sucesso: true, escola: { id: Number(rows[0].id), nome: rows[0].nome, slug: rows[0].slug, papel: rows[0].papel } });
  } catch (error) {
    console.error("[escolas] seleção:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Não foi possível selecionar a escola. Verifique a migração institucional." });
  }
});

app.get("/api/escolas/ativa", requireSession, async (req, res) => {
  try {
    const school = await loadActiveSchool(req);
    return res.json({ sucesso: true, escola: { id: Number(school.id), nome: school.nome, slug: school.slug, papel: school.papel } });
  } catch {
    return res.status(404).json({ sucesso: false, escola: null, mensagem: "Nenhuma escola ativa selecionada." });
  }
});

app.post("/api/escolas/convites/aceitar", requireSession, async (req, res) => {
  const token = String(req.body?.token || "").trim();
  if (token.length < 32 || token.length > 256) return res.status(400).json({ sucesso: false, erro: "Convite inválido." });
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [invites] = await conn.execute(
      "SELECT id,escola_id,email_destino,papel,identificador_vinculo,status,expira_em FROM escola_convites WHERE token_hash=? FOR UPDATE",
      [tokenHash],
    );
    const invite = invites[0];
    if (!invite || invite.status !== "pendente" || new Date(invite.expira_em).getTime() <= Date.now()) {
      await conn.rollback();
      return res.status(410).json({ sucesso: false, erro: "Este convite é inválido, expirou ou já foi utilizado." });
    }
    if (String(invite.email_destino).toLowerCase() !== String(req.currentUser.email).toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({ sucesso: false, erro: "Entre com a conta Google correspondente ao e-mail do convite." });
    }
    // O papel é definido por escola; não se compara com usuarios.tipo global.
    if (invite.papel === "aluno") {
      const [consentRows] = await conn.execute(
        "SELECT consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
        [req.currentUser.id],
      );
      const consent=consentRows[0];
      if (!consent || !consent.consentimento_responsavel || !consent.consentimento_hash ||
          !consent.responsavel_nome || !consent.responsavel_vinculo) {
        await conn.rollback();
        return res.status(403).json({sucesso:false,erro:"O convite de aluno só pode ser aceito após o registro do consentimento do responsável legal."});
      }
    }
    await conn.execute(
      "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,identificador_vinculo,validado_em,aprovado_em) " +
      "VALUES(?,?,?,'ativo','convite',?,NOW(),NOW()) " +
      "ON DUPLICATE KEY UPDATE papel=VALUES(papel),status='ativo',origem='convite',identificador_vinculo=VALUES(identificador_vinculo),validado_em=NOW()",
      [invite.escola_id,req.currentUser.id,invite.papel,invite.identificador_vinculo],
    );
    await conn.execute("UPDATE escola_convites SET status='aceito',aceito_por=?,aceito_em=NOW() WHERE id=?", [req.currentUser.id,invite.id]);
    await conn.commit();
    return res.json({ sucesso: true, escola_id: Number(invite.escola_id), papel: invite.papel, mensagem: "Vínculo institucional ativado." });
  } catch (error) {
    await conn.rollback();
    console.error("[escolas] aceitar convite:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível aceitar o convite." });
  } finally {
    conn.release();
  }
});

app.post("/api/admin/escolas/convites", requireSchoolAdmin, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const papel = String(req.body?.papel || "").trim();
  const identificador = String(req.body?.identificador_vinculo || "").trim() || null;
  const validadeDias = Number(req.body?.validade_dias || 7);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      !["professor","aluno","servidor"].includes(papel) ||
      (identificador && identificador.length > 80) ||
      !Number.isInteger(validadeDias) || validadeDias < 1 || validadeDias > 30) {
    return res.status(400).json({ sucesso: false, erro: "Informe e-mail, papel e validade do convite corretamente." });
  }
  try {
    const [users] = await pool.execute("SELECT id FROM usuarios WHERE LOWER(email)=? AND ativo=1 LIMIT 1", [email]);
    if (!users.length) return res.status(404).json({ sucesso: false, erro: "Cadastre ou importe o usuário antes de enviar o convite. A matrícula não substitui a validação da identidade." });
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await pool.execute(
      "INSERT INTO escola_convites(escola_id,email_destino,papel,identificador_vinculo,token_hash,criado_por,expira_em) VALUES(?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL ? DAY))",
      [req.school.id,email,papel,identificador,tokenHash,req.auth.sub,validadeDias],
    );
    return res.status(201).json({
      sucesso: true,
      convite: { email, papel, validade_dias: validadeDias, token },
      mensagem: "Convite criado. O token é exibido uma única vez; encaminhe-o ao destinatário por canal institucional seguro.",
    });
  } catch (error) {
    console.error("[escolas] criar convite:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível criar o convite." });
  }
});

app.get("/api/admin/escolas/turnos", requireActiveSchool, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,hora_inicio,hora_fim,ativo FROM escola_turnos WHERE escola_id=? ORDER BY FIELD(nome,'manha','tarde','noite','integral')",
      [req.school.id],
    );
    return res.json({ sucesso: true, turnos: rows });
  } catch (error) {
    console.error("[escolas] turnos:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Não foi possível consultar os turnos." });
  }
});

app.put("/api/admin/escolas/turnos/:nome", requireSchoolAdmin, async (req, res) => {
  const nome = String(req.params.nome || "");
  const inicio = String(req.body?.hora_inicio || "");
  const fim = String(req.body?.hora_fim || "");
  if (!["manha","tarde","noite","integral"].includes(nome) ||
      !/^\d{2}:\d{2}(:\d{2})?$/.test(inicio) ||
      !/^\d{2}:\d{2}(:\d{2})?$/.test(fim) || inicio >= fim) {
    return res.status(400).json({ sucesso: false, erro: "Informe um turno e horários válidos." });
  }
  try {
    const [result] = await pool.execute(
      "UPDATE escola_turnos SET hora_inicio=?,hora_fim=? WHERE escola_id=? AND nome=?",
      [inicio.length === 5 ? inicio + ":00" : inicio,fim.length === 5 ? fim + ":00" : fim,req.school.id,nome],
    );
    if (!result.affectedRows) return res.status(404).json({ sucesso: false, erro: "Turno não encontrado." });
    return res.json({ sucesso: true, mensagem: "Horário do turno atualizado." });
  } catch (error) {
    console.error("[escolas] atualizar turno:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível atualizar o turno." });
  }
});

app.get("/api/admin/escolas/espacos", requireActiveSchool, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id,nome,tipo,localizacao,capacidade,ativo FROM escola_espacos WHERE escola_id=? ORDER BY nome",
      [req.school.id],
    );
    return res.json({ sucesso: true, espacos: rows });
  } catch (error) {
    console.error("[escolas] espaços:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Não foi possível consultar os espaços." });
  }
});

app.post("/api/admin/escolas/espacos", requireSchoolAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const tipo = String(req.body?.tipo || "sala").trim();
  const localizacao = String(req.body?.localizacao || "").trim() || null;
  const capacidade = req.body?.capacidade == null || req.body.capacidade === "" ? null : Number(req.body.capacidade);
  if (nome.length < 2 || nome.length > 160 || tipo.length < 2 || tipo.length > 80 ||
      (localizacao && localizacao.length > 180) ||
      (capacidade !== null && (!Number.isInteger(capacidade) || capacidade < 1 || capacidade > 10000))) {
    return res.status(400).json({ sucesso: false, erro: "Informe os dados do espaço corretamente." });
  }
  try {
    const [created] = await pool.execute(
      "INSERT INTO escola_espacos(escola_id,nome,tipo,localizacao,capacidade,criado_por) VALUES(?,?,?,?,?,?)",
      [req.school.id,nome,tipo,localizacao,capacidade,req.auth.sub],
    );
    return res.status(201).json({ sucesso: true, id: Number(created.insertId), mensagem: "Espaço cadastrado." });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ sucesso: false, erro: "Já existe um espaço com esse nome nesta escola." });
    console.error("[escolas] cadastrar espaço:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível cadastrar o espaço." });
  }
});

app.get("/api/escolas/grade", requireActiveSchool, async (req, res) => {
  try {
    let sql = "SELECT g.id,g.turma_id,t.nome AS turma,g.professor_id,u.nome AS professor,g.espaco_id,e.nome AS espaco,g.disciplina,g.dia_semana,g.horario_inicio,g.horario_fim,g.vigencia_inicio,g.vigencia_fim FROM grade_horarios g JOIN turmas t ON t.id=g.turma_id AND t.escola_id=g.escola_id JOIN escola_usuarios eu ON eu.escola_id=g.escola_id AND eu.usuario_id=g.professor_id AND eu.papel='professor' AND eu.status='ativo' JOIN usuarios u ON u.id=g.professor_id LEFT JOIN escola_espacos e ON e.id=g.espaco_id AND e.escola_id=g.escola_id WHERE g.escola_id=? AND g.ativo=1";
    const params = [req.school.id];
    if (req.school.papel === "professor") {
      sql += " AND g.professor_id=?";
      params.push(req.auth.sub);
    } else if (req.school.papel === "aluno" && req.currentUser.turma_id) {
      sql += " AND g.turma_id=?";
      params.push(req.currentUser.turma_id);
    }
    sql += " ORDER BY FIELD(g.dia_semana,'segunda','terca','quarta','quinta','sexta','sabado'),g.horario_inicio";
    const [rows] = await pool.execute(sql, params);
    return res.json({ sucesso: true, grade: rows });
  } catch (error) {
    console.error("[escolas] grade:", error.message);
    return res.status(503).json({ sucesso: false, erro: "Não foi possível consultar a grade horária." });
  }
});

app.post("/api/admin/escolas/grade", requireSchoolAdmin, async (req, res) => {
  const turmaId = Number(req.body?.turma_id);
  const professorId = Number(req.body?.professor_id);
  const espacoId = req.body?.espaco_id == null || req.body.espaco_id === "" ? null : Number(req.body.espaco_id);
  const disciplina = String(req.body?.disciplina || "").trim();
  const dia = String(req.body?.dia_semana || "");
  const inicio = String(req.body?.horario_inicio || "");
  const fim = String(req.body?.horario_fim || "");
  const vigenciaInicio = String(req.body?.vigencia_inicio || new Date().toISOString().slice(0,10));
  const vigenciaFim = req.body?.vigencia_fim ? String(req.body.vigencia_fim) : null;
  if (!Number.isSafeInteger(turmaId) || turmaId <= 0 ||
      !Number.isSafeInteger(professorId) || professorId <= 0 ||
      (espacoId !== null && (!Number.isSafeInteger(espacoId) || espacoId <= 0)) ||
      disciplina.length < 2 || disciplina.length > 100 ||
      !["segunda","terca","quarta","quinta","sexta","sabado"].includes(dia) ||
      !/^\d{2}:\d{2}(:\d{2})?$/.test(inicio) || !/^\d{2}:\d{2}(:\d{2})?$/.test(fim) || inicio >= fim ||
      !/^\d{4}-\d{2}-\d{2}$/.test(vigenciaInicio) ||
      (vigenciaFim && (!/^\d{4}-\d{2}-\d{2}$/.test(vigenciaFim) || vigenciaFim < vigenciaInicio))) {
    return res.status(400).json({ sucesso: false, erro: "Confira turma, professor, disciplina, dia, horário e vigência." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [classes] = await conn.execute("SELECT id FROM turmas WHERE id=? AND escola_id=? AND ativa=1 FOR UPDATE", [turmaId,req.school.id]);
    const [teachers] = await conn.execute(
      "SELECT eu.usuario_id FROM escola_usuarios eu JOIN usuarios u ON u.id=eu.usuario_id WHERE eu.escola_id=? AND eu.usuario_id=? AND eu.papel='professor' AND eu.status='ativo' AND u.ativo=1 FOR UPDATE",
      [req.school.id,professorId],
    );
    if (!classes.length || !teachers.length) {
      await conn.rollback();
      return res.status(400).json({ sucesso: false, erro: "A turma ou o professor não pertence a esta escola." });
    }
    if (espacoId !== null) {
      const [spaces] = await conn.execute("SELECT id FROM escola_espacos WHERE id=? AND escola_id=? AND ativo=1 FOR UPDATE", [espacoId,req.school.id]);
      if (!spaces.length) {
        await conn.rollback();
        return res.status(400).json({ sucesso: false, erro: "O espaço não pertence a esta escola ou está inativo." });
      }
    }
    const [conflicts] = await conn.execute(
      "SELECT id FROM grade_horarios WHERE escola_id=? AND ativo=1 AND dia_semana=? " +
      "AND (vigencia_fim IS NULL OR vigencia_fim>=?) AND (? IS NULL OR vigencia_inicio<=?) " +
      "AND horario_inicio<? AND horario_fim>? " +
      "AND (turma_id=? OR professor_id=? OR (? IS NOT NULL AND espaco_id=?)) LIMIT 1 FOR UPDATE",
      [req.school.id,dia,vigenciaInicio,vigenciaFim,vigenciaFim,fim,inicio,turmaId,professorId,espacoId,espacoId],
    );
    if (conflicts.length) {
      await conn.rollback();
      return res.status(409).json({ sucesso: false, erro: "Conflito de horário: turma, professor ou espaço já possui aula nesse intervalo." });
    }
    const [created] = await conn.execute(
      "INSERT INTO grade_horarios(escola_id,turma_id,professor_id,espaco_id,disciplina,dia_semana,horario_inicio,horario_fim,vigencia_inicio,vigencia_fim,criado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [req.school.id,turmaId,professorId,espacoId,disciplina,dia,inicio.length===5?inicio+":00":inicio,fim.length===5?fim+":00":fim,vigenciaInicio,vigenciaFim,req.auth.sub],
    );
    await conn.execute(
      "INSERT INTO escola_auditoria(escola_id,usuario_id,acao,entidade,entidade_id) VALUES(?,?,?,?,?)",
      [req.school.id,req.auth.sub,"grade.criada","grade_horarios",String(created.insertId)],
    );
    await conn.commit();
    return res.status(201).json({ sucesso: true, id: Number(created.insertId), mensagem: "Aula adicionada à grade." });
  } catch (error) {
    await conn.rollback();
    console.error("[escolas] cadastrar grade:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível cadastrar a aula." });
  } finally {
    conn.release();
  }
});



app.get("/api/admin/plataforma/escolas/dashboard", requirePlatformAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute("SELECT status,COUNT(*) AS total FROM solicitacoes_escolas GROUP BY status");
    const indicadores = Object.fromEntries(validSchoolRequestStatuses.map((status) => [status, 0]));
    for (const row of rows) indicadores[row.status] = Number(row.total);
    const [schools] = await pool.execute("SELECT COUNT(*) AS total FROM escolas");
    return res.json({ sucesso:true, indicadores, escolas_cadastradas:Number(schools[0]?.total || 0) });
  } catch (error) {
    console.error("[plataforma] dashboard:", error.message);
    return res.status(503).json({ sucesso:false, erro:"Não foi possível carregar os indicadores da plataforma." });
  }
});

app.get("/api/admin/plataforma/escolas/solicitacoes", requirePlatformAdmin, async (req, res) => {
  const status = String(req.query.status || "pendente");
  if (status !== "todas" && !validSchoolRequestStatuses.includes(status)) {
    return res.status(400).json({ sucesso:false, erro:"Filtro de situação inválido." });
  }
  try {
    const where = status === "todas" ? "" : "WHERE s.status=?";
    const params = status === "todas" ? [] : [status];
    const [rows] = await pool.execute(
      "SELECT s.id,s.nome_escola,s.codigo_inep,s.municipio,s.uf,s.nome_solicitante,s.email_solicitante,s.telefone,s.justificativa,s.status,s.criado_em,s.analisado_em,s.motivo_decisao,s.escola_id,u.nome AS analisado_por_nome " +
      "FROM solicitacoes_escolas s LEFT JOIN usuarios u ON u.id=s.analisado_por " + where + " ORDER BY s.criado_em DESC LIMIT 250",
      params,
    );
    return res.json({ sucesso:true, solicitacoes:rows, filtro:status });
  } catch (error) {
    console.error("[plataforma] listar solicitações:", error.message);
    return res.status(503).json({ sucesso:false, erro:"Não foi possível consultar as solicitações." });
  }
});

app.get("/api/admin/plataforma/escolas/solicitacoes/:id/historico", requirePlatformAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) return res.status(400).json({ sucesso:false, erro:"Solicitação inválida." });
  try {
    const [rows] = await pool.execute(
      "SELECT h.id,h.acao,h.status_anterior,h.status_novo,h.observacao,h.criado_em,u.nome AS responsavel " +
      "FROM solicitacoes_escolas_historico h LEFT JOIN usuarios u ON u.id=h.usuario_id WHERE h.solicitacao_id=? ORDER BY h.criado_em ASC,h.id ASC",
      [requestId],
    );
    return res.json({ sucesso:true, historico:rows });
  } catch (error) {
    console.error("[plataforma] histórico:", error.message);
    return res.status(503).json({ sucesso:false, erro:"Não foi possível consultar o histórico da solicitação." });
  }
});

app.post("/api/admin/plataforma/escolas/solicitacoes/:id/analisar", requirePlatformAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) return res.status(400).json({ sucesso:false, erro:"Solicitação inválida." });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT status FROM solicitacoes_escolas WHERE id=? FOR UPDATE", [requestId]);
    if (!rows.length || !["pendente","em_analise","correcao_solicitada"].includes(rows[0].status)) {
      await conn.rollback();
      return res.status(409).json({ sucesso:false, erro:"A solicitação não está disponível para análise." });
    }
    const previous = rows[0].status;
    await conn.execute("UPDATE solicitacoes_escolas SET status='em_analise',analisado_por=?,analisado_em=NOW(),motivo_decisao=NULL WHERE id=?", [req.auth.sub,requestId]);
    await recordSchoolRequestHistory(conn,requestId,req.auth.sub,"analise_iniciada",previous,"em_analise",null);
    await conn.commit();
    return res.json({ sucesso:true, mensagem:"Solicitação marcada como em análise." });
  } catch (error) {
    await conn.rollback();
    console.error("[plataforma] iniciar análise:", error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível iniciar a análise." });
  } finally { conn.release(); }
});

app.post("/api/admin/plataforma/escolas/solicitacoes/:id/solicitar-correcao", requirePlatformAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  const motivo = String(req.body?.motivo || "").trim();
  if (!Number.isSafeInteger(requestId) || requestId <= 0 || motivo.length < 5 || motivo.length > 1000) {
    return res.status(400).json({ sucesso:false, erro:"Informe uma solicitação e descreva a correção necessária (5 a 1.000 caracteres)." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT status FROM solicitacoes_escolas WHERE id=? FOR UPDATE", [requestId]);
    if (!rows.length || !["pendente","em_analise","correcao_solicitada"].includes(rows[0].status)) {
      await conn.rollback();
      return res.status(409).json({ sucesso:false, erro:"A solicitação não pode receber pedido de correção nesta situação." });
    }
    const previous = rows[0].status;
    await conn.execute("UPDATE solicitacoes_escolas SET status='correcao_solicitada',analisado_por=?,analisado_em=NOW(),motivo_decisao=? WHERE id=?", [req.auth.sub,motivo,requestId]);
    await recordSchoolRequestHistory(conn,requestId,req.auth.sub,"correcao_solicitada",previous,"correcao_solicitada",motivo);
    await conn.commit();
    return res.json({ sucesso:true, mensagem:"Pedido de correção registrado. O responsável deverá ser contatado pelo e-mail informado." });
  } catch (error) {
    await conn.rollback();
    console.error("[plataforma] solicitar correção:", error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível registrar o pedido de correção." });
  } finally { conn.release(); }
});

app.post("/api/admin/plataforma/escolas/solicitacoes/:id/aprovar", requirePlatformAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    return res.status(400).json({ sucesso: false, erro: "Solicitação inválida." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [requests] = await conn.execute(
      "SELECT * FROM solicitacoes_escolas WHERE id=? AND status IN ('pendente','em_analise') FOR UPDATE",
      [requestId],
    );
    const request = requests[0];
    if (!request) {
      await conn.rollback();
      return res.status(404).json({ sucesso: false, erro: "Solicitação não encontrada ou já analisada." });
    }
    const slug = slugifySchoolName(request.nome_escola) + "-" + request.id;
    const [createdSchool] = await conn.execute(
      "INSERT INTO escolas(nome,slug,codigo_inep,municipio,uf,status,origem,aprovado_por,aprovado_em) VALUES(?,?,?,?,?,'ativa','solicitacao',?,NOW())",
      [request.nome_escola,slug,request.codigo_inep,request.municipio,request.uf,req.auth.sub],
    );
    const schoolId = Number(createdSchool.insertId);
    await conn.execute(
      "INSERT INTO licencas_escola(escola_id,plano,status,inicio_em,fim_em,limite_usuarios,recursos) VALUES(?,'avaliacao','avaliacao',CURDATE(),DATE_ADD(CURDATE(),INTERVAL 30 DAY),100,?)",
      [schoolId,JSON.stringify({academico:true,reservas:true,cardapio:true,estoque:true,grade_horarios:true})],
    );
    await conn.execute(
      "INSERT INTO escola_turnos(escola_id,nome) VALUES " +
      "(?,'manha'),(?,'tarde'),(?,'noite'),(?,'integral')",
      [schoolId,schoolId,schoolId,schoolId],
    );
    await conn.execute(
      "INSERT INTO recursos_reserva(escola_id,nome,descricao,localizacao,ativo) VALUES " +
      "(?,'Retroprojetor','Equipamento para projeção de apresentações.',NULL,1)," +
      "(?,'Multimídia','Recurso multimídia para atividades pedagógicas.',NULL,1)," +
      "(?,'Informática','Laboratório e recursos de informática.',NULL,1)",
      [schoolId,schoolId,schoolId],
    );
    await conn.execute(
      "INSERT INTO escola_configuracoes(escola_id,modulo,configuracao) VALUES " +
      "(?,'academico',JSON_OBJECT('mediaMinima',6,'frequenciaMinima',75,'periodicidade','bimestre','calculoAnual','aritmetica','modeloRecuperacaoParalela','maior_nota','modeloRecuperacaoFinal','media_duas','limiteDisciplinasRecuperacaoFinal',3,'pesosPeriodos',JSON_ARRAY(1,1,1,1)))," +
      "(?,'desperdicio',JSON_OBJECT('limite_taxa_percentual',10))",
      [schoolId,schoolId],
    );
    const [existingUser] = await conn.execute(
      "SELECT id,tipo FROM usuarios WHERE LOWER(email)=? AND ativo=1 LIMIT 1",
      [String(request.email_solicitante).toLowerCase()],
    );
    let inviteToken = null;
    if (existingUser[0]?.tipo === "adm") {
      await conn.execute(
        "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_por,aprovado_em) VALUES(?,?, 'admin_escolar','ativo','aprovacao_manual',NOW(),?,NOW())",
        [schoolId,existingUser[0].id,req.auth.sub],
      );
    } else {
      inviteToken = crypto.randomBytes(32).toString("base64url");
      const tokenHash = crypto.createHash("sha256").update(inviteToken).digest("hex");
      await conn.execute(
        "INSERT INTO escola_convites(escola_id,email_destino,papel,token_hash,criado_por,expira_em) VALUES(?,?,'admin_escolar',?,?,DATE_ADD(NOW(),INTERVAL 7 DAY))",
        [schoolId,request.email_solicitante,tokenHash,req.auth.sub],
      );
    }
    await conn.execute(
      "UPDATE solicitacoes_escolas SET status='aprovada',analisado_por=?,analisado_em=NOW(),escola_id=?,motivo_decisao=NULL WHERE id=?",
      [req.auth.sub,schoolId,requestId],
    );
    await recordSchoolRequestHistory(conn,requestId,req.auth.sub,"escola_aprovada",request.status,"aprovada","Escola aprovada e instituição criada.");
    await conn.execute(
      "INSERT INTO escola_auditoria(escola_id,usuario_id,acao,entidade,entidade_id) VALUES(?,?,?,?,?)",
      [schoolId,req.auth.sub,"escola.aprovada","escolas",String(schoolId)],
    );
    await conn.commit();
    return res.status(201).json({
      sucesso: true,
      escola: { id: schoolId, nome: request.nome_escola, slug },
      convite_administrador: inviteToken ? { email: request.email_solicitante, token: inviteToken, validade_dias: 7 } : null,
      mensagem: inviteToken
        ? "Escola aprovada. Encaminhe o convite de uso único ao responsável por canal institucional seguro."
        : "Escola aprovada e vinculada à conta administrativa solicitante.",
    });
  } catch (error) {
    await conn.rollback();
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ sucesso: false, erro: "Código INEP ou identificador institucional já cadastrado." });
    console.error("[plataforma] aprovar escola:", error.message);
    return res.status(500).json({ sucesso: false, erro: "Não foi possível aprovar a escola." });
  } finally {
    conn.release();
  }
});

app.post("/api/admin/plataforma/escolas/solicitacoes/:id/rejeitar", requirePlatformAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  const motivo = String(req.body?.motivo || "").trim();
  if (!Number.isSafeInteger(requestId) || requestId <= 0 || motivo.length < 5 || motivo.length > 1000) {
    return res.status(400).json({ sucesso:false, erro:"Informe uma solicitação e um motivo de rejeição válido." });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT status FROM solicitacoes_escolas WHERE id=? FOR UPDATE", [requestId]);
    if (!rows.length || !["pendente","em_analise","correcao_solicitada"].includes(rows[0].status)) {
      await conn.rollback();
      return res.status(409).json({ sucesso:false, erro:"Solicitação não encontrada ou já encerrada." });
    }
    const previous = rows[0].status;
    await conn.execute("UPDATE solicitacoes_escolas SET status='rejeitada',analisado_por=?,analisado_em=NOW(),motivo_decisao=? WHERE id=?", [req.auth.sub,motivo,requestId]);
    await recordSchoolRequestHistory(conn,requestId,req.auth.sub,"escola_rejeitada",previous,"rejeitada",motivo);
    await conn.commit();
    return res.json({ sucesso:true, mensagem:"Solicitação rejeitada e decisão registrada no histórico." });
  } catch (error) {
    await conn.rollback();
    console.error("[plataforma] rejeitar escola:", error.message);
    return res.status(500).json({ sucesso:false, erro:"Não foi possível rejeitar a escola." });
  } finally { conn.release(); }
});

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Users Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
