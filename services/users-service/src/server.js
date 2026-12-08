const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });
const { createMySqlPool } = require("./mysql-config");

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const app = express();
const PORT = Number(process.env.USERS_PORT || 4003);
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
    return res.json({ status: "ok", service: "users-service" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "users-service" });
  }
});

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

app.get("/api/admin/turmas", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT t.id, t.nome, t.ano_letivo, t.turno, t.ativa,
             (SELECT COUNT(*) FROM usuarios u WHERE u.turma_id = t.id AND u.tipo = 'aluno') AS total_alunos
      FROM turmas t
      ORDER BY t.ano_letivo DESC, t.nome ASC
    `);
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
      "INSERT INTO turmas (nome, ano_letivo, turno) VALUES (?, ?, ?)",
      [nome, ano, turno],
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
      "UPDATE turmas SET ativa = ? WHERE id = ?",
      [ativa, id],
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM turmas WHERE id = ? LIMIT 1",
        [id],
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
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de turma inválido.",
    });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [turmas] = await connection.execute(
      "SELECT id, nome FROM turmas WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!turmas.length) {
      await connection.rollback();
      return res.status(404).json({
        sucesso: false,
        erro: "Turma não encontrada.",
      });
    }

    const [alunos] = await connection.execute(
      "SELECT COUNT(*) AS total FROM usuarios WHERE turma_id = ? AND tipo = 'aluno'",
      [id],
    );
    const totalAlunos = Number(alunos[0]?.total || 0);

    // Preserva as contas e o histórico acadêmico dos alunos; apenas remove
    // o vínculo com a turma que está sendo excluída.
    await connection.execute(
      "UPDATE usuarios SET turma_id = NULL WHERE turma_id = ?",
      [id],
    );

    // Os vínculos docentes e avisos associados são tratados pelas FKs
    // configuradas com ON DELETE CASCADE.
    const [result] = await connection.execute(
      "DELETE FROM turmas WHERE id = ?",
      [id],
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return res.status(404).json({
        sucesso: false,
        erro: "Turma não encontrada.",
      });
    }

    await connection.commit();
    return res.json({
      sucesso: true,
      alunos_desvinculados: totalAlunos,
      mensagem: totalAlunos
        ? `Turma excluída. ${totalAlunos} aluno(s) permaneceram cadastrados e ficaram sem turma vinculada.`
        : "Turma excluída com sucesso.",
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch {}
    }
    if (error.code === "ER_ROW_IS_REFERENCED_2" || error.code === "ER_NO_REFERENCED_ROW_2") {
      return res.status(409).json({
        sucesso: false,
        erro: "Não foi possível excluir esta turma porque existem outros registros vinculados a ela.",
      });
    }
    console.error("[admin/turmas] delete:", error.message);
    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível excluir a turma.",
    });
  } finally {
    connection?.release();
  }
});


app.get("/api/admin/usuarios", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         id,
         nome,
         email,
         tipo AS role,
         ativo,
         turma_id,
         (SELECT nome FROM turmas WHERE id=usuarios.turma_id) AS turma,
         ultimo_acesso
       FROM usuarios
       ORDER BY nome ASC`,
    );

    return res.json({
      sucesso: true,
      usuarios: rows.map((usuario) => ({
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        role: usuario.role,
        ativo: Boolean(usuario.ativo),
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
      `SELECT id, nome, email, tipo, ativo, turma_id
       FROM usuarios
       WHERE id = ?
       LIMIT 1`,
      [id],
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
        tipo: usuario.tipo,
        ativo: Boolean(usuario.ativo),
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
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const ativo = req.body?.ativo;
  const turmaId =
    req.body?.turma_id === null ||
    req.body?.turma_id === "" ||
    req.body?.turma_id === undefined
      ? null
      : Number(req.body.turma_id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      sucesso: false,
      erro: "Identificador de usuário inválido.",
    });
  }

  if (nome.length < 2 || nome.length > 160) {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe um nome entre 2 e 160 caracteres.",
    });
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email)
  ) {
    return res.status(400).json({
      sucesso: false,
      erro: "Use um e-mail institucional @aluno.mg.gov.br ou @educacao.mg.gov.br.",
    });
  }

  if (!["aluno", "professor", "adm"].includes(tipo)) {
    return res.status(400).json({
      sucesso: false,
      erro: "Selecione um perfil válido.",
    });
  }

  if (String(id) === String(req.auth.sub) && tipo !== "adm") {
    return res.status(403).json({
      sucesso: false,
      erro: "Não é permitido remover o próprio perfil de administrador.",
    });
  }

  if (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma válida." });
  if (tipo === "aluno" && turmaId === null)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma para o aluno." });
  if (typeof ativo !== "boolean") {
    return res.status(400).json({
      sucesso: false,
      erro: "Informe se a conta está ativa.",
    });
  }

  try {
    if (tipo === "aluno" && turmaId !== null) {
      const [turmasAtivas] = await pool.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!turmasAtivas.length)
        return res
          .status(400)
          .json({ sucesso: false, erro: "Selecione uma turma ativa." });
    }

    if (tipo === "aluno" && ativo === true) {
      const [consentRows] = await pool.execute(
        "SELECT consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
        [id],
      );
      const consentRecord = consentRows[0];
      if (
        !consentRecord ||
        (consentRecord.consentimento_responsavel !== 1 &&
          consentRecord.consentimento_responsavel !== true) ||
        !consentRecord.consentimento_hash ||
        !consentRecord.responsavel_nome ||
        !consentRecord.responsavel_vinculo
      ) {
        return res.status(400).json({
          sucesso: false,
          erro: "Não é possível ativar um aluno sem o consentimento registrado do responsável legal.",
        });
      }
    }

    const [result] = await pool.execute(
      `UPDATE usuarios
       SET nome = ?, email = ?, tipo = ?, ativo = ?, turma_id = ?
       WHERE id = ?`,
      [nome, email, tipo, ativo, tipo === "aluno" ? turmaId : null, id],
    );

    if (result.affectedRows === 0) {
      const [rows] = await pool.execute(
        "SELECT id FROM usuarios WHERE id = ? LIMIT 1",
        [id],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          sucesso: false,
          erro: "Usuário não encontrado.",
        });
      }
    }

    return res.json({
      sucesso: true,
      mensagem: "Usuário atualizado com sucesso.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        sucesso: false,
        erro: "Já existe um usuário cadastrado com esse e-mail.",
      });
    }

    console.error("[auth] Failed to update user:", error.message);

    return res.status(500).json({
      sucesso: false,
      erro: "Não foi possível atualizar o usuário.",
    });
  }
});

app.delete("/api/admin/usuarios/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res
      .status(400)
      .json({ sucesso: false, erro: "Identificador de usuário inválido." });
  }
  if (String(id) === String(req.auth.sub)) {
    return res.status(403).json({
      sucesso: false,
      erro: "Você não pode excluir a própria conta administrativa.",
    });
  }
  try {
    const [target] = await pool.execute(
      "SELECT id,tipo FROM usuarios WHERE id=? LIMIT 1",
      [id],
    );
    if (!target.length)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Usuário não encontrado." });
    if (target[0].tipo === "adm") {
      const [admins] = await pool.execute(
        "SELECT COUNT(*) AS total FROM usuarios WHERE tipo='adm' AND ativo=1",
      );
      if (Number(admins[0]?.total || 0) <= 1) {
        return res.status(409).json({
          sucesso: false,
          erro: "Não é possível excluir o único administrador ativo.",
        });
      }
    }
    const [result] = await pool.execute("DELETE FROM usuarios WHERE id=?", [
      id,
    ]);
    if (!result.affectedRows)
      return res
        .status(404)
        .json({ sucesso: false, erro: "Usuário não encontrado." });
    return res.json({ sucesso: true, mensagem: "Conta excluída com sucesso." });
  } catch (error) {
    if (
      error.code === "ER_ROW_IS_REFERENCED_2" ||
      error.code === "ER_ROW_IS_REFERENCED"
    ) {
      return res.status(409).json({
        sucesso: false,
        erro: "Este usuário possui registros vinculados e não pode ser excluído. Desative a conta para bloquear o acesso.",
      });
    }
    console.error("[auth] Failed to delete user:", error.message);
    return res
      .status(500)
      .json({ sucesso: false, erro: "Não foi possível excluir a conta." });
  }
});

app.post("/api/admin/usuarios", requireAdmin, async (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const tipo = String(req.body?.tipo || "").trim();
  const turmaId =
    req.body?.turma_id === null ||
    req.body?.turma_id === "" ||
    req.body?.turma_id === undefined
      ? null
      : Number(req.body.turma_id);

  const guardianName = String(req.body?.responsavelNome || "").trim();
  const guardianRelation = String(req.body?.responsavelVinculo || "").trim();
  const consent = req.body?.consentimento === true;

  if (nome.length < 2 || nome.length > 160) {
    return res.status(400).json({
      erro: "Informe um nome entre 2 e 160 caracteres.",
    });
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@(?:aluno|educacao)\.mg\.gov\.br$/i.test(email)
  ) {
    return res.status(400).json({
      erro: "Use um e-mail institucional @aluno.mg.gov.br ou @educacao.mg.gov.br.",
    });
  }

  if (!["aluno", "professor", "adm"].includes(tipo)) {
    return res.status(400).json({
      erro: "Selecione um perfil válido.",
    });
  }

  if (turmaId !== null && (!Number.isSafeInteger(turmaId) || turmaId <= 0))
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma válida." });
  if (tipo === "aluno" && turmaId === null)
    return res
      .status(400)
      .json({ sucesso: false, erro: "Selecione uma turma para o aluno." });
  if (
    tipo === "aluno" &&
    (!consent || guardianName.length < 2 || guardianRelation.length < 2)
  ) {
    return res.status(400).json({
      erro: "Para cadastrar aluno, registre o consentimento e os dados do responsável legal.",
    });
  }

  const consentText =
    tipo === "aluno"
      ? JSON.stringify({
          alunoEmail: email,
          guardianName,
          guardianRelation,
          consent: true,
          recordedAt: new Date().toISOString(),
        })
      : null;

  const consentHash = consentText
    ? crypto.createHash("sha256").update(consentText).digest("hex")
    : null;

  try {
    if (tipo === "aluno" || tipo === "professor") {
      if (turmaId === null)
        return res.status(400).json({
          sucesso: false,
          erro: tipo === "professor"
            ? "Selecione uma turma para vincular ao professor."
            : "Selecione uma turma para o aluno.",
        });
      const [turmasAtivas] = await pool.execute(
        "SELECT id FROM turmas WHERE id=? AND ativa=1 LIMIT 1",
        [turmaId],
      );
      if (!turmasAtivas.length)
        return res
          .status(400)
          .json({ sucesso: false, erro: "Selecione uma turma ativa." });
    }

    const [adminRows] = await pool.execute(
      "SELECT email FROM usuarios WHERE id = ? AND tipo = 'adm' LIMIT 1",
      [req.auth.sub],
    );
    if (adminRows[0]?.email && adminRows[0].email.toLowerCase() === email) {
      return res.status(409).json({
        sucesso: false,
        erro: "O e-mail informado pertence à conta administrativa. Use o e-mail institucional do aluno.",
      });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [created] = await conn.execute(
        `INSERT INTO usuarios
          (
            nome,
            email,
            tipo,
            ativo,
            turma_id,
            consentimento_responsavel,
            consentimento_em,
            responsavel_nome,
            responsavel_vinculo,
            consentimento_hash
          )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          nome,
          email,
          tipo,
          true,
          tipo === "aluno" ? turmaId : null,
          tipo === "aluno" ? true : null,
          tipo === "aluno" ? new Date() : null,
          tipo === "aluno" ? guardianName : null,
          tipo === "aluno" ? guardianRelation : null,
          consentHash,
        ],
      );

      if (tipo === "professor") {
        await conn.execute(
          "INSERT INTO academico_turma_professores (turma_id, professor_id) VALUES (?, ?)",
          [turmaId, created.insertId],
        );
      }
      await conn.commit();
    } catch (transactionError) {
      await conn.rollback();
      throw transactionError;
    } finally {
      conn.release();
    }

    return res.status(201).json({
      sucesso: true,
      mensagem:
        "Cadastro institucional criado. O usuário já pode entrar com o Google institucional.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        erro: "Já existe um cadastro com esse e-mail.",
      });
    }

    console.error("[auth] Institutional enrollment failed:", error.message);

    return res.status(500).json({
      erro: "Não foi possível concluir o cadastro. Verifique a configuração do banco.",
    });
  }
});

if (require.main === module) {
  const server = app.listen(PORT, "0.0.0.0", () => console.log(`Users Service listening on :${PORT}`));
  async function shutdown() { server.close(async () => { await pool.end(); process.exit(0); }); }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool };
