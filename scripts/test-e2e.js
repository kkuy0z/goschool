"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const mysql = require("mysql2/promise");
const jwt = require("jsonwebtoken");

const ROOT = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(ROOT, ".env") });

const DATABASE = process.env.MYSQL_DATABASE || "goschool_test";

if (!/_test$/i.test(DATABASE)) {
  throw new Error(
    `Teste E2E bloqueado: MYSQL_DATABASE="${DATABASE}" não termina com "_test". Use um banco exclusivo de testes; nunca execute este teste no banco principal.`,
  );
}
const amqp = require(require.resolve("amqplib", {
  paths: [path.join(ROOT, "services/events-service")],
}));
const XLSX = require(require.resolve("xlsx", {
  paths: [path.join(ROOT, "services/operations-service")],
}));
const HOST = "127.0.0.1";
const SECRET = process.env.JWT_SECRET || "goschool-ci-only-secret-change-me";
const CSRF = "goschool-e2e-csrf-token";
const OUTBOX_QUEUE = `goschool.e2e.${process.pid}.${Date.now()}`;

const services = [
  { name: "gateway", port: 3000, env: "GATEWAY_PORT" },
  { name: "auth-service", port: 4001, env: "AUTH_PORT" },
  { name: "notifications-service", port: 4002, env: "NOTIFICATIONS_PORT" },
  { name: "users-service", port: 4003, env: "USERS_PORT" },
  { name: "reservations-service", port: 4004, env: "RESERVATIONS_PORT" },
  { name: "settings-service", port: 4005, env: "SETTINGS_PORT" },
  { name: "meals-service", port: 4006, env: "MEALS_PORT" },
  { name: "academic-service", port: 4007, env: "ACADEMIC_PORT" },
  { name: "operations-service", port: 4008, env: "OPERATIONS_PORT" },
  { name: "privacy-service", port: 4009, env: "PRIVACY_PORT" },
];

const children = [];
let db;
let admin;
let teacher;
let student;
let turmaId;
let turma2Id;
let escola2Id;
const operationsImportIds = [];
const temporaryUserIds = [];

function tokenFor(id) {
  return jwt.sign({}, SECRET, {
    issuer: "goschool-auth",
    subject: String(id),
    expiresIn: "15m",
  });
}

function schoolTokenFor(id, escolaId = 1) {
  return jwt.sign({ escolaId: Number(escolaId) }, SECRET, {
    issuer: "goschool-school-context",
    subject: String(id),
    expiresIn: "15m",
  });
}

function cookieFor(user, escolaId = 1) {
  return "goschool_session=" + user.token +
    "; goschool_active_school=" + schoolTokenFor(user.id,escolaId) +
    "; goschool_csrf=" + CSRF;
}

function envFor(service) {
  const env = {
    ...process.env,
    PORT: "",
    [service.env]: String(service.port),
    JWT_SECRET: SECRET,
    MYSQL_HOST: process.env.MYSQL_HOST || HOST,
    MYSQL_PORT: process.env.MYSQL_PORT || "3306",
    MYSQL_USER: process.env.MYSQL_USER || "root",
    MYSQL_PASSWORD: process.env.MYSQL_PASSWORD || "root",
    MYSQL_DATABASE: DATABASE,
    RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672",
    RABBITMQ_OUTBOX_QUEUE: OUTBOX_QUEUE,
    NODE_ENV: "test",
    GOSCHOOL_MULTI_TENANT_MODULES_READY: "true",
  };

  if (service.name === "gateway") {
    for (const target of services.filter((item) => item.name !== "gateway")) {
      const key = target.name.replace("-service", "").toUpperCase();
      env[key + "_SERVICE_URL"] = "http://" + HOST + ":" + target.port;
    }
  }
  return env;
}

function startServices() {
  for (const service of services) {
    const entry = path.join(ROOT, "services", service.name, "src", "server.js");
    const child = spawn(process.execPath, [entry], {
      cwd: ROOT,
      env: envFor(service),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.output = "";
    child.stdout.on("data", (chunk) => {
      child.output = (child.output + chunk.toString()).slice(-5000);
    });
    child.stderr.on("data", (chunk) => {
      child.output = (child.output + chunk.toString()).slice(-5000);
    });
    children.push({ service, child });
  }
}

async function waitForHealth(service) {
  let lastError;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://" + HOST + ":" + service.port + "/health", {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return;
      lastError = new Error("HTTP " + response.status);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const child = children.find((item) => item.service.name === service.name)?.child;
  throw new Error(
    "Serviço " + service.name + " indisponível: " + (lastError?.message || "sem resposta") +
    "\n" + (child?.output || ""),
  );
}

function startWorkers() {
  const specs = [
    {
      name: "outbox-worker",
      entry: path.join(ROOT, "services/events-service/src/worker.js"),
    },
    {
      name: "chamada-worker",
      entry: path.join(ROOT, "services/academic-service/src/workers/chamada-worker.js"),
    },
    {
      name: "cardapio-worker",
      entry: path.join(ROOT, "services/meals-service/src/workers/cardapio-worker.js"),
    },
    {
      name: "operations-worker",
      entry: path.join(ROOT, "services/operations-service/src/worker.js"),
    },
  ];

  for (const spec of specs) {
    const child = spawn(process.execPath, [spec.entry], {
      cwd: ROOT,
      env: {
        ...process.env,
        MYSQL_HOST: process.env.MYSQL_HOST || HOST,
        MYSQL_PORT: process.env.MYSQL_PORT || "3306",
        MYSQL_USER: process.env.MYSQL_USER || "root",
        MYSQL_PASSWORD: process.env.MYSQL_PASSWORD || "root",
        MYSQL_DATABASE: DATABASE,
        RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672",
        RABBITMQ_OUTBOX_QUEUE: OUTBOX_QUEUE,
        JWT_SECRET: SECRET,
        NODE_ENV: "test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.output = "";
    child.stdout.on("data", (chunk) => {
      child.output = (child.output + chunk.toString()).slice(-5000);
    });
    child.stderr.on("data", (chunk) => {
      child.output = (child.output + chunk.toString()).slice(-5000);
    });
    children.push({ service: spec, child });
  }
}

async function waitForWorker(name, expectedLog) {
  const entry = children.find((item) => item.service.name === name);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (entry.child.exitCode !== null) {
      throw new Error(name + " encerrou antes de iniciar:\n" + entry.child.output);
    }
    if (entry.child.output.includes(expectedLog)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(name + " não confirmou inicialização:\n" + entry.child.output);
}

async function connectDatabase() {
  db = await mysql.createConnection({
    host: process.env.MYSQL_HOST || HOST,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "root",
    database: DATABASE,
    connectTimeout: 10000,
  });
}

async function createFixtureUser(name, email, role) {
  await db.execute(
    "INSERT INTO usuarios (nome,email,tipo,ativo,consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo,consentimento_em) VALUES (?,?,?,1,1,SHA2(?,256),'Responsável E2E','Responsável legal',NOW()) ON DUPLICATE KEY UPDATE nome=VALUES(nome),tipo=VALUES(tipo),ativo=1,consentimento_responsavel=1,consentimento_hash=VALUES(consentimento_hash),responsavel_nome=VALUES(responsavel_nome),responsavel_vinculo=VALUES(responsavel_vinculo),consentimento_em=VALUES(consentimento_em)",
    [name, email, role, email + ":consent-e2e"],
  );
  const [rows] = await db.execute("SELECT id FROM usuarios WHERE email=? LIMIT 1", [email]);
  const userId = Number(rows[0].id);
  const schoolRole = role === "adm" ? "admin_escolar" : role;
  await db.execute(
    "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_em) VALUES(1,?,?,'ativo','migracao_legada',NOW(),NOW()) ON DUPLICATE KEY UPDATE papel=VALUES(papel),status='ativo'",
    [userId, schoolRole],
  );
  return { id: userId, token: tokenFor(userId) };
}

async function api(method, route, user, body, escolaId = 1) {
  const headers = {
    Cookie: cookieFor(user,escolaId),
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = CSRF;
  }
  const response = await fetch("http://" + HOST + ":3000" + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  return { status: response.status, data };
}

async function timedApi(method, route, user, body, limitMs, label) {
  const started = Date.now();
  const result = await api(method, route, user, body);
  const elapsed = Date.now() - started;
  assert.ok(elapsed <= limitMs, label + " excedeu " + limitMs + " ms (" + elapsed + " ms)");
  result.elapsedMs = elapsed;
  return result;
}

function expectStatus(result, expected, label) {
  assert.equal(
    result.status,
    expected,
    label + " — esperado HTTP " + expected + ", recebido " + result.status +
    "; resposta: " + JSON.stringify(result.data),
  );
}

function nextWeekday() {
  const date = new Date(Date.now() + 3 * 86400000);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function seedFixture() {
  await connectDatabase();
  admin = await createFixtureUser("CI Coordenação", "ci-e2e-admin@goschool.test", "adm");
  teacher = await createFixtureUser("CI Professor", "ci-e2e-teacher@goschool.test", "professor");
  student = await createFixtureUser("CI Aluno", "ci-e2e-student@goschool.test", "aluno");
  const [schoolRows] = await db.execute(
    "INSERT INTO escolas(nome,slug,status,origem,aprovado_em) VALUES(?,?,'ativa','cadastro_manual',NOW())",
    ["Escola CI Multi Tenant","escola-ci-"+Date.now()],
  );
  escola2Id=Number(schoolRows.insertId);
  await db.execute(
    "INSERT INTO licencas_escola(escola_id,plano,status,inicio_em,fim_em,limite_usuarios,recursos) VALUES(?,'avaliacao','avaliacao',CURDATE(),DATE_ADD(CURDATE(),INTERVAL 30 DAY),100,?)",
    [escola2Id,JSON.stringify({academico:true,reservas:true,cardapio:true,estoque:true,grade_horarios:true})],
  );
  await db.execute(
    "INSERT INTO escola_turnos(escola_id,nome) VALUES (?,'manha'),(?,'tarde'),(?,'noite'),(?,'integral')",
    [escola2Id,escola2Id,escola2Id,escola2Id],
  );
  await db.execute(
    "INSERT INTO recursos_reserva(escola_id,nome,descricao,ativo) VALUES (?,'Retroprojetor','Equipamento de projeção.',1),(?,'Multimídia','Recurso multimídia.',1),(?,'Informática','Laboratório de informática.',1)",
    [escola2Id,escola2Id,escola2Id],
  );
  await db.execute(
    "INSERT INTO escola_configuracoes(escola_id,modulo,configuracao) VALUES (?,'academico',JSON_OBJECT('mediaMinima',6,'frequenciaMinima',75)),(?,'desperdicio',JSON_OBJECT('limite_taxa_percentual',10))",
    [escola2Id,escola2Id],
  );
  await db.execute(
    "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_em) VALUES(?,?,'admin_escolar','ativo','aprovacao_manual',NOW(),NOW()) ON DUPLICATE KEY UPDATE papel='admin_escolar',status='ativo'",
    [escola2Id,admin.id],
  );
  await db.execute(
    "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_em) VALUES(?,?,'admin_escolar','ativo','aprovacao_manual',NOW(),NOW()) ON DUPLICATE KEY UPDATE papel='admin_escolar',status='ativo'",
    [escola2Id,teacher.id],
  );
}

async function testAuthAndUsers() {
  const me = await api("GET", "/api/me", admin);
  expectStatus(me, 200, "Auth: consultar sessão");
  assert.ok(me.data.usuario || me.data.user || me.data.id, "Auth: resposta deve identificar a sessão");

  const createClass = await api("POST", "/api/admin/turmas", admin, {
    nome: "CI E2E " + Date.now(),
    ano_letivo: new Date().getFullYear(),
    turno: "integral",
  });
  expectStatus(createClass, 201, "Usuários: criar turma");
  turmaId = Number(createClass.data.id);
  assert.ok(turmaId > 0);

  // A mesma identidade global é professora na escola 1 e administradora na escola 2.
  const school2Class = await api("POST","/api/admin/turmas",teacher,{
    nome:"CI E2E Outra Escola",
    ano_letivo:new Date().getFullYear(),
    turno:"integral",
  },escola2Id);
  expectStatus(school2Class,201,"Multi-escolas: criar turma na segunda escola");
  turma2Id=Number(school2Class.data.id);
  const [studentConsentBeforeRows] = await db.execute(
    "SELECT consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
    [student.id],
  );
  await db.execute("UPDATE usuarios SET email='ci-e2e-student@aluno.mg.gov.br' WHERE id=?",[student.id]);
  const crossSchoolConsentEdit = await api("POST","/api/admin/usuarios",teacher,{
    nome:"CI Aluno",
    email:"ci-e2e-student@aluno.mg.gov.br",
    tipo:"aluno",
    turma_id:turma2Id,
    consentimento:true,
    responsavelNome:"Responsável alterado na escola 2",
    responsavelVinculo:"Responsável legal",
  },escola2Id);
  expectStatus(crossSchoolConsentEdit,409,"Multi-escolas: escola não pode substituir consentimento global de aluno compartilhado");
  assert.equal(crossSchoolConsentEdit.data.codigo,"CONSENTIMENTO_GLOBAL_PROTEGIDO");
  const [studentConsentAfterRows] = await db.execute(
    "SELECT consentimento_hash,responsavel_nome,responsavel_vinculo FROM usuarios WHERE id=? LIMIT 1",
    [student.id],
  );
  assert.deepEqual(studentConsentAfterRows[0],studentConsentBeforeRows[0]);
  await db.execute("UPDATE usuarios SET email='ci-e2e-student@goschool.test' WHERE id=?",[student.id]);
  const school1Classes = await api("GET","/api/admin/turmas",admin);
  const school2Classes = await api("GET","/api/admin/turmas",teacher,undefined,escola2Id);
  expectStatus(school1Classes,200,"Multi-escolas: listar turmas da primeira escola");
  expectStatus(school2Classes,200,"Multi-escolas: listar turmas da segunda escola");
  assert.ok(school1Classes.data.turmas.some(item=>Number(item.id)===turmaId));
  assert.ok(!school1Classes.data.turmas.some(item=>Number(item.id)===turma2Id));
  assert.ok(school2Classes.data.turmas.some(item=>Number(item.id)===turma2Id));
  assert.ok(!school2Classes.data.turmas.some(item=>Number(item.id)===turmaId));
  const teacherSchool1Profile=await api("GET","/api/me",teacher);
  const teacherSchool2Profile=await api("GET","/api/me",teacher,undefined,escola2Id);
  expectStatus(teacherSchool1Profile,200,"Multi-escolas: resolver papel de professor na escola 1");
  expectStatus(teacherSchool2Profile,200,"Multi-escolas: resolver papel de administrador na escola 2");
  assert.equal(teacherSchool1Profile.data.usuario.tipo,"professor");
  assert.equal(teacherSchool2Profile.data.usuario.tipo,"adm");
  assert.equal(teacherSchool2Profile.data.usuario.papel_escolar,"admin_escolar");
  const [teacherIdentityBefore] = await db.execute(
    "SELECT nome,email FROM usuarios WHERE id=? LIMIT 1",
    [teacher.id],
  );
  const crossSchoolIdentityEdit = await api("PATCH","/api/admin/usuarios/"+teacher.id,admin,{
    nome:"Tentativa de alteração global",
    email:"alteracao-global@educacao.mg.gov.br",
    tipo:"professor",
    turma_id:turmaId,
    ativo:true,
  });
  expectStatus(crossSchoolIdentityEdit,403,"Multi-escolas: escola não pode alterar identidade global compartilhada");
  assert.equal(crossSchoolIdentityEdit.data.codigo,"IDENTIDADE_GLOBAL_PROTEGIDA");
  const [teacherIdentityAfter] = await db.execute(
    "SELECT nome,email FROM usuarios WHERE id=? LIMIT 1",
    [teacher.id],
  );
  assert.equal(teacherIdentityAfter[0].nome,teacherIdentityBefore[0].nome);
  assert.equal(teacherIdentityAfter[0].email,teacherIdentityBefore[0].email);
  await assert.rejects(
    db.execute(
      "INSERT INTO grade_horarios(escola_id,turma_id,professor_id,disciplina,dia_semana,horario_inicio,horario_fim,vigencia_inicio,criado_por) VALUES(?,?,?,'Teste de isolamento','segunda','08:00:00','09:00:00',CURRENT_DATE,?)",
      [escola2Id,turmaId,teacher.id,teacher.id],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "A grade deve rejeitar turma vinculada a outra escola.",
  );
  await assert.rejects(
    db.execute(
      "INSERT INTO grade_horarios(escola_id,turma_id,professor_id,disciplina,dia_semana,horario_inicio,horario_fim,vigencia_inicio,criado_por) VALUES(?,?,?,'Teste de isolamento','terca','08:00:00','09:00:00',CURRENT_DATE,?)",
      [escola2Id,turma2Id,student.id,teacher.id],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "A grade deve rejeitar professor sem vínculo na escola ativa.",
  );

  // Integridade referencial no banco: uma escola não pode referenciar aluno,
  // recurso, ingrediente ou item de estoque pertencente a outro tenant.
  const [school2Resource] = await db.execute(
    "SELECT id FROM recursos_reserva WHERE escola_id=? AND nome='Informática' LIMIT 1",
    [escola2Id],
  );
  assert.equal(school2Resource.length,1,"Fixture deve ter recurso de reserva na escola 2");
  await assert.rejects(
    db.execute(
      "INSERT INTO reservas(escola_id,recurso_id,usuario_id,titulo,data_inicio,data_fim,status) VALUES(?,?,?,?,DATE_ADD(NOW(),INTERVAL 3 DAY),DATE_ADD(NOW(),INTERVAL 3 DAY) + INTERVAL 1 HOUR,'CONFIRMADA')",
      [escola2Id,school2Resource[0].id,student.id,"Reserva cross-tenant E2E"],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "Reservas devem rejeitar usuário sem vínculo na escola da reserva.",
  );

  await assert.rejects(
    db.execute(
      "INSERT INTO academico_avaliacoes(escola_id,aluno_id,professor_id,disciplina,descricao,nota,nota_maxima,peso,periodo_letivo,ano_letivo) VALUES(?,?,?,'Teste','Cross tenant',8,10,1,'1º Bimestre',?)",
      [escola2Id,student.id,teacher.id,new Date().getFullYear()],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "Avaliações devem rejeitar aluno sem vínculo na escola ativa.",
  );

  const crossToken = "ci-e2e-cross-" + Date.now();
  const [crossIngredient] = await db.execute(
    "INSERT INTO ingredientes(escola_id,nome) VALUES(1,?)",
    [crossToken],
  );
  const [crossMeal] = await db.execute(
    "INSERT INTO refeicoes(escola_id,nome,categoria,criado_por) VALUES(?,?,'almoco',?)",
    [escola2Id,crossToken,teacher.id],
  );
  await assert.rejects(
    db.execute(
      "INSERT INTO refeicao_ingredientes(escola_id,refeicao_id,ingrediente_id) VALUES(?,?,?)",
      [escola2Id,crossMeal.insertId,crossIngredient.insertId],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "Receitas devem rejeitar ingredientes pertencentes a outra escola.",
  );
  await db.execute("DELETE FROM refeicoes WHERE escola_id=? AND id=?",[escola2Id,crossMeal.insertId]);
  await db.execute("DELETE FROM ingredientes WHERE escola_id=1 AND id=?",[crossIngredient.insertId]);

  const [crossStockItem] = await db.execute(
    "INSERT INTO estoque_itens(escola_id,nome,categoria) VALUES(1,?,'outros')",
    [crossToken],
  );
  await assert.rejects(
    db.execute(
      "INSERT INTO estoque_movimentos(escola_id,item_id,tipo,quantidade,criado_por,data_movimentacao) VALUES(?,?,'entrada',1,?,NOW())",
      [escola2Id,crossStockItem.insertId,teacher.id],
    ),
    (error) => error.code === "ER_NO_REFERENCED_ROW_2",
    "Movimentos de estoque devem rejeitar item pertencente a outra escola.",
  );
  await db.execute("DELETE FROM estoque_itens WHERE escola_id=1 AND id=?",[crossStockItem.insertId]);

  const crossSchoolClass = await api("GET",`/api/academico/turmas/${turmaId}/alunos`,teacher,undefined,escola2Id);
  expectStatus(crossSchoolClass,404,"Multi-escolas: bloquear acesso à turma de outra escola");

  const testEmail = "ci-e2e-created-" + Date.now() + "@aluno.mg.gov.br";
  const createdUser = await api("POST", "/api/admin/usuarios", admin, {
    nome: "Aluno temporário E2E",
    email: testEmail,
    tipo: "aluno",
    turma_id: turmaId,
    consentimento: true,
    responsavelNome: "Responsável E2E",
    responsavelVinculo: "Responsável legal",
  });
  expectStatus(createdUser, 201, "Usuários: cadastrar aluno com consentimento");
  const [newUserRows] = await db.execute("SELECT id FROM usuarios WHERE email=?", [testEmail]);
  assert.equal(newUserRows.length, 1);
  temporaryUserIds.push(Number(newUserRows[0].id));
  const usersList = await api("GET", "/api/admin/usuarios", admin);
  expectStatus(usersList, 200, "Usuários: listar cadastros");
  assert.ok(usersList.data.usuarios.some((item) => item.email === testEmail));
  const updateCreatedUser = await api("PATCH","/api/admin/usuarios/"+newUserRows[0].id,admin,{
    nome:"Aluno temporário E2E",
    email:testEmail,
    tipo:"aluno",
    turma_id:turmaId,
    ativo:true,
  });
  expectStatus(updateCreatedUser,200,"Usuários: atualizar vínculo sem alterar identidade global");
  const deleteUser = await api("DELETE", "/api/admin/usuarios/" + newUserRows[0].id, admin, {});
  expectStatus(deleteUser, 200, "Usuários: excluir cadastro temporário");

  const list = await api("GET", "/api/admin/turmas", admin);
  expectStatus(list, 200, "Usuários: listar turmas");
  assert.ok(list.data.turmas.some((item) => Number(item.id) === turmaId));

  const update = await api("PATCH", "/api/admin/turmas/" + turmaId, admin, { ativa: false });
  expectStatus(update, 200, "Usuários: desativar turma");
  const reactivate = await api("PATCH", "/api/admin/turmas/" + turmaId, admin, { ativa: true });
  expectStatus(reactivate, 200, "Usuários: reativar turma");

  await db.execute(
    "INSERT INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(1,?,?) ON DUPLICATE KEY UPDATE turma_id=VALUES(turma_id)",
    [student.id,turmaId],
  );
  await db.execute(
    "INSERT INTO escola_usuario_turmas(escola_id,usuario_id,turma_id) VALUES(1,?,?) ON DUPLICATE KEY UPDATE turma_id=VALUES(turma_id)",
    [teacher.id,turmaId],
  );
  await db.execute(
    "INSERT INTO academico_turma_professores(escola_id,turma_id,professor_id,vinculado_por) VALUES(1,?,?,?) ON DUPLICATE KEY UPDATE vinculado_por=VALUES(vinculado_por)",
    [turmaId, teacher.id, admin.id],
  );
  process.stdout.write("[PASS] Auth e Usuários: sessão, criação/listagem/atualização de turma e vínculos\n");
}

async function testSettings() {
  const saved = await api("PUT", "/api/configuracoes", student, {
    preferencias: { theme: "escuro", density: "comfortable", cardapio_view: "semanal" },
    alergias: ["Leite", "Amendoim", "Kiwi (personalizada)"],
  });
  expectStatus(saved, 200, "Configurações: salvar preferências");
  const loaded = await api("GET", "/api/configuracoes", student);
  expectStatus(loaded, 200, "Configurações: consultar preferências");
  assert.deepEqual(loaded.data.alergias, ["Leite", "Amendoim", "Kiwi (personalizada)"]);
  assert.equal(loaded.data.preferencias.theme, "escuro");
  process.stdout.write("[PASS] Configurações: gravação e leitura de preferências e alergias\n");
}

async function testMeals() {
  const categories = await api("GET", "/api/cardapio/categorias", student);
  expectStatus(categories, 200, "Cardápio: categorias");
  const week = await api("GET", "/api/cardapio/semana", student);
  expectStatus(week, 200, "Cardápio: semana");
  assert.ok(week.data.cardapio, "Cardápio semanal deve retornar os dias");
  assert.ok(!Object.prototype.hasOwnProperty.call(week.data.cardapio, "domingo"));
  assert.deepEqual(Object.keys(week.data.cardapio), [
    "segunda", "terca", "quarta", "quinta", "sexta", "sabado",
  ]);

  const meal = await api("POST", "/api/cardapio", admin, {
    nome: "Refeição CI E2E",
    descricao: "Registro temporário de integração",
    categoria: "almoco",
    dia_semana: "segunda",
    horario: "12:00",
    calorias: 500,
    proteina: 20,
    carboidrato: 50,
    alergicos: [],
    sem_alergenicos: true,
  });
  expectStatus(meal, 201, "Cardápio: cadastrar refeição");
  const detail = await api("GET", "/api/cardapio/" + meal.data.id, student);
  expectStatus(detail, 200, "Cardápio: consultar refeição");
  const crossSchoolMeal = await api("GET","/api/cardapio/"+meal.data.id,teacher,undefined,escola2Id);
  expectStatus(crossSchoolMeal,404,"Multi-escolas: bloquear refeição de outra escola");
  const updated = await api("PUT", "/api/cardapio/" + meal.data.id, admin, {
    nome: "Refeição CI E2E atualizada",
    descricao: "Validação de atualização pelo serviço de cardápio",
    categoria: "almoco",
    dia_semana: "segunda",
    horario: "12:30",
    calorias: 520,
    proteina: 22,
    carboidrato: 48,
    alergicos: [],
    sem_alergenicos: true,
  });
  expectStatus(updated, 200, "Cardápio: atualizar refeição");
  const updatedDetail = await api("GET", "/api/cardapio/" + meal.data.id, student);
  expectStatus(updatedDetail, 200, "Cardápio: consultar refeição atualizada");
  assert.equal(updatedDetail.data.cardapio.nome, "Refeição CI E2E atualizada");
  const removed = await api("DELETE", "/api/cardapio/" + meal.data.id, admin, {});
  expectStatus(removed, 200, "Cardápio: remover refeição de teste");
  process.stdout.write("[PASS] Cardápio: categorias, semana sem domingo e CRUD de refeição\n");
}

async function testReservations() {
  const resources = await api("GET", "/api/reservas/recursos", teacher);
  expectStatus(resources, 200, "Reservas: listar recursos");
  assert.ok(resources.data.recursos.length > 0, "Catálogo de recursos deve estar preenchido");
  const otherSchoolResources = await api("GET","/api/reservas/recursos",teacher,undefined,escola2Id);
  expectStatus(otherSchoolResources,200,"Multi-escolas: listar recursos da segunda escola");
  assert.ok(otherSchoolResources.data.recursos.length>0,"A segunda escola deve possuir seu próprio catálogo de recursos.");
  const firstSchoolResourceIds = resources.data.recursos.map(item=>Number(item.id));
  assert.ok(!otherSchoolResources.data.recursos.some(item=>firstSchoolResourceIds.includes(Number(item.id))),
    "Recursos da primeira escola não podem aparecer na segunda.");

  const date = nextWeekday();
  const payload = {
    recurso_id: Number(resources.data.recursos[0].id),
    titulo: "Reserva CI E2E",
    finalidade: "Teste automatizado de integração",
    data_inicio: date + " 10:00",
    data_fim: date + " 10:50",
  };
  const created = await timedApi("POST", "/api/reservas", teacher, payload, 3000, "RNF07 criação de reserva");
  expectStatus(created, 201, "Reservas: criar");
  const [confirmed] = await db.execute("SELECT status FROM reservas WHERE escola_id=1 AND id=? LIMIT 1", [created.data.id]);
  assert.equal(confirmed[0]?.status, "CONFIRMADA", "A reserva deve ser confirmada imediatamente no MySQL");
  const conflict = await api("POST", "/api/reservas", teacher, payload);
  expectStatus(conflict, 409, "Reservas: impedir conflito");
  const listed = await api("GET", "/api/reservas", teacher);
  expectStatus(listed, 200, "Reservas: listar");
  assert.ok(listed.data.reservas.some((item) => Number(item.id) === Number(created.data.id)));
  const cancelled = await api("DELETE", "/api/reservas/" + created.data.id, teacher, {});
  expectStatus(cancelled, 200, "Reservas: cancelar");
  process.stdout.write("[PASS] Reservas: catálogo, criação, conflito, listagem e cancelamento\n");
}

async function testDed() {
  const [classes] = await db.execute("SELECT nome FROM turmas WHERE id=? AND escola_id=1 LIMIT 1", [turmaId]);
  const response = await api("POST", "/api/ded/importacoes", teacher, {
    turma: classes[0].nome,
    disciplina: "Desenvolvimento de Sistemas",
    bimestre: "1º Bimestre",
    ano_letivo: new Date().getFullYear(),
    cabecalhos: ["Código", "Aluno", "Prova 1", "Total de faltas"],
    registros: [
      { "Código": "", "Aluno": "Pontuação máxima", "Prova 1": 10, "Total de faltas": 0 },
      { "Código": "", "Aluno": "CI Aluno 123456", "Prova 1": 8, "Total de faltas": 1 },
    ],
    origem: "E2E automatizado",
  });
  expectStatus(response, 201, "DED: importar registros");
  assert.equal(Number(response.data.notas_importadas), 1);
  assert.equal(Number(response.data.totais_faltas_importados), 1);

  const [grade] = await db.execute(
    "SELECT id FROM academico_avaliacoes WHERE escola_id=1 AND aluno_id=? AND disciplina=? AND descricao='Prova 1'",
    [student.id, "Desenvolvimento de Sistemas"],
  );
  assert.ok(grade.length, "DED deve persistir a nota importada");
  const [absence] = await db.execute(
    "SELECT id FROM academico_registros WHERE escola_id=1 AND aluno_id=? AND categoria='Faltas (DED)' AND criado_por=?",
    [student.id, teacher.id],
  );
  assert.ok(absence.length, "DED deve persistir o total de faltas");
  process.stdout.write("[PASS] DED: importação, correspondência de aluno, nota e faltas\n");
}

async function testCardapioWorker() {
  const importName = "ci-e2e-cardapio-" + Date.now();
  const [created] = await db.execute(
    "INSERT INTO cardapio_importacoes (escola_id,arquivo_nome,status,total_linhas,criado_por) VALUES (1,?,'recebida',1,?)",
    [importName + ".xlsx", admin.id],
  );
  const importId = Number(created.insertId);
  const connection = await amqp.connect(
    process.env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672",
  );
  const channel = await connection.createConfirmChannel();
  try {
    await channel.assertQueue("goschool.cardapio.import", { durable: true });
    const payload = {
      escolaId:1,
      importacaoId: importId,
      usuarioId: admin.id,
      rows: [{
        nome: importName,
        descricao: "Refeição temporária do teste E2E",
        categoria: "almoco",
        dia_semana: "segunda",
        horario: "12:00",
        calorias: 450,
        proteina: 18,
        carboidrato: 52,
        alergicos: [],
    sem_alergenicos: true,
      }],
    };
    channel.sendToQueue(
      "goschool.cardapio.import",
      Buffer.from(JSON.stringify(payload)),
      { persistent: true, contentType: "application/json" },
    );
    await channel.waitForConfirms();
  } finally {
    await channel.close();
    await connection.close();
  }

  let imported;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const [rows] = await db.execute(
      "SELECT status,linhas_importadas FROM cardapio_importacoes WHERE escola_id=1 AND id=?",
      [importId],
    );
    if (rows[0]?.status === "concluida") {
      imported = rows[0];
      break;
    }
    if (rows[0]?.status === "falhou") {
      throw new Error("Worker de cardápio marcou a importação como falha.");
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(imported, "Worker de cardápio deve concluir a importação");
  assert.equal(Number(imported.linhas_importadas), 1);

  const [meals] = await db.execute("SELECT id FROM refeicoes WHERE escola_id=1 AND nome=?", [importName]);
  assert.equal(meals.length, 1);
  await db.execute("DELETE FROM refeicoes WHERE escola_id=1 AND id=?", [meals[0].id]);
  await db.execute("DELETE FROM cardapio_importacoes WHERE escola_id=1 AND id=?", [importId]);
  process.stdout.write("[PASS] Worker de cardápio: RabbitMQ, importação e persistência MySQL\n");
}

async function testAcademic() {
  const teacherDashboard = await api("GET", "/api/professor/dashboard", teacher);
  expectStatus(teacherDashboard, 200, "Acadêmico: dashboard do professor");
  assert.ok(teacherDashboard.data.indicadores, "Dashboard do professor deve retornar indicadores");

  const adminDashboard = await api("GET", "/api/professor/dashboard", admin);
  expectStatus(adminDashboard, 200, "Acadêmico: dashboard do administrador");
  assert.ok(adminDashboard.data.indicadores, "Dashboard do administrador deve retornar indicadores");

  const notice = await api("POST", "/api/academico/avisos", teacher, {
    turmaId,
    disciplina: "Desenvolvimento de Sistemas",
    titulo: "Aviso CI E2E",
    mensagem: "Aviso temporário para validar o fluxo acadêmico.",
  });
  expectStatus(notice, 201, "Acadêmico: publicar aviso");
  assert.equal(Number(notice.data.destinatarios), 1);

  const callDates = [0, 1, 2, 3].map((daysAgo) =>
    new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10)
  );
  for (let index = 0; index < callDates.length; index += 1) {
    const call = await api("POST", "/api/academico/chamada", teacher, {
      turmaId,
      disciplina: "Desenvolvimento de Sistemas",
      periodoLetivo: "1º bimestre",
      data: callDates[index],
      presencas: [{ alunoId: student.id, presente: index !== 0 }],
    });
    expectStatus(call, 200, "Acadêmico: registrar chamada " + (index + 1));
  }

  const evaluation = await api("POST", "/api/academico/lancamentos", teacher, {
    alunoId: student.id,
    disciplina: "Desenvolvimento de Sistemas",
    periodoLetivo: "1º bimestre",
    avaliacao: {
      descricao: "Avaliação ponderada CI",
      nota: 4,
      notaMaxima: 10,
      peso: 1,
      data: callDates[0],
    },
  });
  expectStatus(evaluation, 201, "Acadêmico: registrar avaliação ponderada");
  assert.equal(Number(evaluation.data.frequenciaPercentual), 75);

  const parallelRecovery = await api("POST", "/api/academico/recuperacoes", teacher, {
    alunoId: student.id,
    disciplina: "Desenvolvimento de Sistemas",
    tipo: "paralela",
    periodoLetivo: "1º bimestre",
    nota: 8,
    notaMaxima: 10,
  });
  expectStatus(parallelRecovery, 201, "Acadêmico: registrar recuperação paralela");
  assert.equal(Number(parallelRecovery.data.resultado.periodos[0].media), 8);

  const deadline = Date.now() + 15000;
  let absenceNotification = false;
  let outboxPublished = false;

  while (Date.now() < deadline) {
    const [notifications] = await db.execute(
      `SELECT id
       FROM academico_notificacoes
       WHERE escola_id=1 AND aluno_id = ?
         AND tipo = 'falta_registrada'
       ORDER BY id DESC
       LIMIT 1`,
      [student.id],
    );

    const [events] = await db.execute(
      `SELECT status
       FROM outbox_eventos
       WHERE escola_id=1 AND tipo_evento = 'academico.chamada.registrada'
       ORDER BY id DESC
       LIMIT 1`,
    );

    absenceNotification = notifications.length > 0;
    outboxPublished = events[0]?.status === "enviado";

    if (absenceNotification && outboxPublished) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  assert.ok(
    absenceNotification,
    "Consumidor RabbitMQ deve registrar a notificação de falta",
  );

  assert.ok(
    outboxPublished,
    "Publisher deve confirmar o evento da Outbox dentro de 15 segundos",
  );

  const panel = await timedApi("GET", "/api/academico/painel-aluno", student, undefined, 1500, "RNF20 painel acadêmico");
  expectStatus(panel, 200, "Acadêmico: painel do aluno");
  const subjectResult = panel.data.desempenho.find((item) => item.disciplina === "Desenvolvimento de Sistemas");
  assert.ok(subjectResult, "Painel deve retornar o desempenho da disciplina");
  assert.equal(Number(subjectResult.media_anual), 8, "Recuperação paralela deve compor a média anual");
  assert.equal(Number(subjectResult.frequencia_percentual), 75);
  assert.ok(panel.data.recuperacoes.some((item) => item.tipo === "paralela"));
  assert.ok(panel.data.notificacoes.some((item) => item.titulo === "Aviso CI E2E"));

  const [attendance] = await db.execute(
    "SELECT presente FROM academico_frequencia WHERE escola_id=1 AND aluno_id=? AND disciplina=? AND data_aula=? LIMIT 1",
    [student.id, "Desenvolvimento de Sistemas", callDates[0]],
  );
  assert.equal(Number(attendance[0]?.presente), 0);

  const [events] = await db.execute(
    "SELECT id FROM outbox_eventos WHERE escola_id=1 AND tipo_evento='academico.chamada.registrada' ORDER BY id DESC LIMIT 1",
  );
  assert.ok(events.length, "Chamada deve registrar evento na Outbox");
  process.stdout.write("[PASS] Acadêmico: aviso, painel do aluno, chamada, frequência e Outbox\n");
}

async function testOperations() {
  const deniedWaste = await api("POST", "/api/desperdicio/importar-excel", student, {});
  expectStatus(deniedWaste, 403, "Desperdício: bloquear aluno");
  const deniedStock = await api("POST", "/api/admin/estoque/importar-excel", teacher, {});
  expectStatus(deniedStock, 403, "Estoque: bloquear professor");
  const itemName = "Item CI E2E " + Date.now();
  const item = await api("POST", "/api/admin/estoque/itens", admin, {
    nome: itemName,
    categoria: "teste",
    unidade: "un",
    estoque_minimo: 1,
  });
  expectStatus(item, 201, "Estoque: criar item");
  const otherSchoolStock = await api("GET","/api/admin/estoque",teacher,undefined,escola2Id);
  expectStatus(otherSchoolStock,200,"Multi-escolas: consultar estoque da segunda escola");
  assert.ok(!otherSchoolStock.data.itens.some(row=>Number(row.id)===Number(item.data.id)),
    "O estoque da primeira escola não pode aparecer na segunda.");

  const entry = await api("POST", "/api/admin/estoque/movimentos", admin, {
    item_id: item.data.id,
    tipo: "entrada",
    quantidade: 5,
    motivo: "Entrada de teste",
  });
  expectStatus(entry, 201, "Estoque: registrar entrada");
  assert.equal(Number(entry.data.estoque_atual), 5);

  const insufficient = await api("POST", "/api/admin/estoque/movimentos", admin, {
    item_id: item.data.id,
    tipo: "saida",
    quantidade: 8,
    motivo: "Teste de saldo insuficiente",
  });
  expectStatus(insufficient, 409, "Estoque: bloquear saldo insuficiente");

  const stock = await timedApi("GET", "/api/admin/estoque", admin, undefined, 1500, "RNF16 painel de insumos");
  expectStatus(stock, 200, "Estoque: consultar painel");
  assert.ok(stock.data.itens.some((row) => Number(row.id) === Number(item.data.id)));

  const invalidForm = new FormData();
  invalidForm.append(
    "arquivo",
    new Blob(["isto nao e um xlsx"], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    "arquivo-invalido.xlsx",
  );
  const validationStarted = Date.now();
  const invalidUpload = await fetch("http://" + HOST + ":3000/api/desperdicio/importar-excel", {
    method: "POST",
    headers: {
      Cookie: cookieFor(admin),
      "X-CSRF-Token": CSRF,
    },
    body: invalidForm,
    signal: AbortSignal.timeout(10000),
  });
  expectStatus({ status: invalidUpload.status, data: await invalidUpload.json() }, 400, "Desperdício: rejeitar arquivo corrompido");
  assert.ok(Date.now() - validationStarted <= 3000, "RNF08 validação básica deve terminar em até 3 segundos");

  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet([{
    data: new Date().toISOString().slice(0, 10),
    refeicao: "Teste Import E2E",
    alimentos_preparados_kg: 10,
    alimentos_descartados_kg: 1,
  }]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Desperdício");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  const form = new FormData();
  form.append(
    "arquivo",
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    "desperdicio-ci-e2e.xlsx",
  );
  const upload = await fetch("http://" + HOST + ":3000/api/desperdicio/importar-excel", {
    method: "POST",
    headers: {
      Cookie: cookieFor(admin),
      "X-CSRF-Token": CSRF,
    },
    body: form,
    signal: AbortSignal.timeout(10000),
  });
  const uploadData = await upload.json();
  expectStatus({ status: upload.status, data: uploadData }, 202, "Desperdício: receber planilha Excel");
  assert.equal(uploadData.sucesso, true);
  operationsImportIds.push(Number(uploadData.importacao_id));

  let wasteImport;
  const wasteDeadline = Date.now() + 20000;
  while (Date.now() < wasteDeadline) {
    const [rows] = await db.execute(
      "SELECT status,linhas_importadas FROM operacoes_importacoes WHERE escola_id=1 AND id=? LIMIT 1",
      [uploadData.importacao_id],
    );
    if (rows[0]?.status === "concluida") { wasteImport = rows[0]; break; }
    if (rows[0]?.status === "falhou") throw new Error("Worker de operações falhou ao importar desperdício.");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(wasteImport, "Worker deve concluir a importação de desperdício");
  assert.equal(Number(wasteImport.linhas_importadas), 1);
  const wasteStatus = await api("GET", "/api/desperdicio/importacoes/" + uploadData.importacao_id, admin);
  expectStatus(wasteStatus, 200, "Desperdício: consultar status da importação");
  assert.equal(wasteStatus.data.importacao.status, "concluida");
  const [importedWaste] = await db.execute(
    "SELECT id FROM desperdicio_registros WHERE escola_id=1 AND refeicao='Teste Import E2E'",
  );
  assert.equal(importedWaste.length, 1);

  const stockWorkbook = XLSX.utils.book_new();
  const stockSheet = XLSX.utils.json_to_sheet([{
    insumo: itemName,
    tipo: "saida",
    quantidade: 2,
    unidade: "un",
    data: new Date().toISOString().slice(0, 10),
    justificativa: "Consumo de teste E2E",
  }]);
  XLSX.utils.book_append_sheet(stockWorkbook, stockSheet, "Estoque");
  const stockBuffer = XLSX.write(stockWorkbook, { type: "buffer", bookType: "xlsx" });
  const stockForm = new FormData();
  stockForm.append(
    "arquivo",
    new Blob([stockBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    "estoque-ci-e2e.xlsx",
  );
  const stockUpload = await fetch("http://" + HOST + ":3000/api/admin/estoque/importar-excel", {
    method: "POST",
    headers: {
      Cookie: cookieFor(admin),
      "X-CSRF-Token": CSRF,
    },
    body: stockForm,
    signal: AbortSignal.timeout(10000),
  });
  const stockUploadData = await stockUpload.json();
  expectStatus({ status: stockUpload.status, data: stockUploadData }, 202, "Estoque: receber planilha Excel");
  operationsImportIds.push(Number(stockUploadData.importacao_id));

  let stockImport;
  const stockDeadline = Date.now() + 20000;
  while (Date.now() < stockDeadline) {
    const [rows] = await db.execute(
      "SELECT status,linhas_importadas FROM operacoes_importacoes WHERE escola_id=1 AND id=? LIMIT 1",
      [stockUploadData.importacao_id],
    );
    if (rows[0]?.status === "concluida") { stockImport = rows[0]; break; }
    if (rows[0]?.status === "falhou") throw new Error("Worker de operações falhou ao importar movimentações.");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(stockImport, "Worker deve concluir a importação de estoque");
  assert.equal(Number(stockImport.linhas_importadas), 1);
  const stockStatus = await api("GET", "/api/admin/estoque/importacoes/" + stockUploadData.importacao_id, admin);
  expectStatus(stockStatus, 200, "Estoque: consultar status da importação");
  assert.equal(stockStatus.data.importacao.status, "concluida");
  const [stockBalance] = await db.execute("SELECT estoque_atual FROM estoque_itens WHERE escola_id=1 AND id=? LIMIT 1", [item.data.id]);
  assert.equal(Number(stockBalance[0].estoque_atual), 3);

  const rejectedWorkbook = XLSX.utils.book_new();
  const rejectedSheet = XLSX.utils.json_to_sheet([{
    insumo: itemName,
    tipo: "saida",
    quantidade: 99,
    unidade: "un",
    data: new Date().toISOString().slice(0, 10),
    justificativa: "Teste de atomicidade",
  }]);
  XLSX.utils.book_append_sheet(rejectedWorkbook, rejectedSheet, "Estoque");
  const rejectedBuffer = XLSX.write(rejectedWorkbook, { type: "buffer", bookType: "xlsx" });
  const rejectedForm = new FormData();
  rejectedForm.append(
    "arquivo",
    new Blob([rejectedBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    "estoque-saldo-insuficiente.xlsx",
  );
  const rejectedUpload = await fetch("http://" + HOST + ":3000/api/admin/estoque/importar-excel", {
    method: "POST",
    headers: {
      Cookie: cookieFor(admin),
      "X-CSRF-Token": CSRF,
    },
    body: rejectedForm,
    signal: AbortSignal.timeout(10000),
  });
  const rejectedData = await rejectedUpload.json();
  expectStatus({ status: rejectedUpload.status, data: rejectedData }, 202, "Estoque: receber lote com saldo insuficiente");
  operationsImportIds.push(Number(rejectedData.importacao_id));
  let rejectedImport;
  const rejectedDeadline = Date.now() + 20000;
  while (Date.now() < rejectedDeadline) {
    const [rows] = await db.execute("SELECT status FROM operacoes_importacoes WHERE escola_id=1 AND id=? LIMIT 1", [rejectedData.importacao_id]);
    if (rows[0]?.status === "falhou") { rejectedImport = rows[0]; break; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(rejectedImport, "Lote inválido deve ser marcado como falha após as tentativas");
  const [unchangedBalance] = await db.execute("SELECT estoque_atual FROM estoque_itens WHERE escola_id=1 AND id=? LIMIT 1", [item.data.id]);
  assert.equal(Number(unchangedBalance[0].estoque_atual), 3, "Falha do lote não pode gerar baixa parcial");

  const waste = await timedApi("GET", "/api/desperdicio/dashboard?periodo=mes", admin, undefined, 1500, "RNF09 dashboard de desperdício");
  expectStatus(waste, 200, "Desperdício: consultar dashboard");
  assert.ok(waste.data, "Dashboard de desperdício deve retornar dados");
  process.stdout.write("[PASS] Operações: estoque, integridade do saldo e dashboard de desperdício\n");
}

async function testNotificationsAndPrivacy() {
  const [inserted] = await db.execute(
    "INSERT INTO notificacoes (escola_id,usuario_id,tipo,titulo,mensagem,chave_evento) VALUES (1,?,?,?,?,?)",
    [student.id, "sistema", "Notificação CI E2E", "Mensagem de teste.", "ci-e2e-" + Date.now()],
  );
  const notifications = await api("GET", "/api/notificacoes", student);
  expectStatus(notifications, 200, "Notificações: listar");
  assert.ok(notifications.data.notificacoes.some((item) => Number(item.id) === Number(inserted.insertId)));
  const marked = await api("PATCH", "/api/notificacoes/" + inserted.insertId + "/lida", student, {});
  expectStatus(marked, 200, "Notificações: marcar como lida");

  const exported = await api("GET", "/api/privacidade/dados", student);
  expectStatus(exported, 200, "Privacidade: exportar dados");
  assert.equal(Number(exported.data.dados_pessoais.id), student.id);
  assert.ok(Array.isArray(exported.data.reservas), "Exportação deve incluir reservas próprias");
  assert.ok(Array.isArray(exported.data.notificacoes), "Exportação deve incluir notificações próprias");
  assert.ok(Array.isArray(exported.data.dados_academicos.avaliacoes), "Exportação deve incluir avaliações do aluno");
  assert.ok(Array.isArray(exported.data.dados_academicos.frequencia), "Exportação deve incluir frequência do aluno");
  assert.ok(Array.isArray(exported.data.dados_academicos.avisos), "Exportação deve incluir avisos docentes destinados ao aluno");

  const request = await api("POST", "/api/privacidade/solicitacoes", student, {
    tipo: "correcao",
    descricao: "Solicitação automatizada de correção dos dados de teste.",
  });
  expectStatus(request, 201, "Privacidade: criar solicitação");
  const own = await api("GET", "/api/privacidade/solicitacoes", student);
  expectStatus(own, 200, "Privacidade: consultar solicitações próprias");
  assert.ok(own.data.solicitacoes.some((item) => Number(item.id) === Number(request.data.id)));

  const adminList = await api("GET", "/api/admin/privacidade/solicitacoes", admin);
  expectStatus(adminList, 200, "Privacidade: administração consultar solicitações");
  const update = await api("PATCH", "/api/admin/privacidade/solicitacoes/" + request.data.id, admin, {
    status: "em_analise",
    resposta: "",
  });
  expectStatus(update, 200, "Privacidade: atualizar análise");

  await db.execute("UPDATE usuarios SET ativo=0 WHERE id=?", [student.id]);
  const preview = await api("GET", "/api/admin/privacidade/expurgos/" + student.id + "/previa", admin);
  expectStatus(preview, 200, "Privacidade: prévia de anonimização");
  assert.equal(preview.data.ja_anonimizado, false);
  const anonymized = await api("POST", "/api/admin/privacidade/expurgos/" + student.id, admin, {
    confirmacao: "ANONIMIZAR",
    justificativa: "Teste automatizado de anonimização de conta de aluno inativa.",
  });
  expectStatus(anonymized, 200, "Privacidade: anonimizar aluno inativo");
  const [anonymousUser] = await db.execute("SELECT nome,email,ativo FROM usuarios WHERE id=? LIMIT 1", [student.id]);
  assert.ok(String(anonymousUser[0].email).includes("@anonimizado.invalid"));
  const [remainingClassLinks] = await db.execute("SELECT turma_id FROM escola_usuario_turmas WHERE escola_id=1 AND usuario_id=?",[student.id]);
  assert.equal(remainingClassLinks.length,0);
  assert.equal(Boolean(anonymousUser[0].ativo), false);
  process.stdout.write("[PASS] Notificações e Privacidade: exportação integrada, solicitações e anonimização auditada\\n");
}

async function cleanup() {
  if (db) {
    try {
      await db.execute("DELETE FROM reservas WHERE escola_id=1 AND titulo='Reserva CI E2E'");
      await db.execute("DELETE FROM academico_avisos WHERE escola_id=1 AND titulo='Aviso CI E2E'");
      await db.execute("DELETE FROM academico_notificacoes WHERE escola_id=1 AND aluno_id=?", [student?.id || 0]);
      await db.execute("DELETE FROM academico_frequencia WHERE escola_id=1 AND aluno_id=?", [student?.id || 0]);
      await db.execute("DELETE FROM academico_recuperacoes WHERE escola_id=1 AND aluno_id=?", [student?.id || 0]);
      await db.execute("DELETE FROM usuario_restricoes WHERE escola_id=1 AND usuario_id IN (?,?,?)", [admin?.id || 0,teacher?.id || 0,student?.id || 0]);
      await db.execute("DELETE FROM desempenho_academico WHERE escola_id=1 AND aluno_id=?", [student?.id || 0]);
      await db.execute("DELETE FROM notificacoes WHERE escola_id=1 AND titulo='Notificação CI E2E'");
      await db.execute("DELETE FROM desperdicio_registros WHERE escola_id=1 AND refeicao IN ('Teste CI E2E','Teste Import E2E')");
      if (operationsImportIds.length) await db.execute("DELETE FROM operacoes_importacoes WHERE escola_id=1 AND id IN (" + operationsImportIds.map(() => "?").join(",") + ")", operationsImportIds);
      await db.execute("DELETE FROM academico_avaliacoes WHERE escola_id=1 AND aluno_id=?", [student?.id || 0]);
      await db.execute("DELETE FROM academico_registros WHERE escola_id=1 AND (aluno_id=? OR (nome_aluno='CI Aluno' AND criado_por IN (?,?)))", [student?.id || 0,admin?.id || 0,teacher?.id || 0]);
      await db.execute("DELETE FROM ded_importacoes WHERE escola_id=1 AND criado_por=? AND turma LIKE 'CI E2E %'", [teacher?.id || 0]);
      await db.execute("DELETE FROM refeicoes WHERE escola_id=1 AND (nome='Refeição CI E2E' OR nome LIKE 'ci-e2e-cardapio-%')");
      await db.execute("DELETE FROM cardapio_importacoes WHERE escola_id=1 AND arquivo_nome LIKE 'ci-e2e-cardapio-%'");
      await db.execute("DELETE FROM estoque_movimentos WHERE escola_id=1 AND item_id IN (SELECT id FROM estoque_itens WHERE escola_id=1 AND nome LIKE 'Item CI E2E %')");
      await db.execute("DELETE FROM estoque_itens WHERE escola_id=1 AND nome LIKE 'Item CI E2E %'");
      await db.execute("DELETE FROM configuracoes_usuario WHERE usuario_id IN (?,?,?)", [admin?.id || 0, teacher?.id || 0, student?.id || 0]);
      const auditedUserIds=[admin?.id||0,teacher?.id||0,student?.id||0,...temporaryUserIds];
      if (auditedUserIds.some(id=>id>0)) {
        await db.execute(
          "DELETE FROM escola_auditoria WHERE escola_id=1 AND usuario_id IN ("+auditedUserIds.map(()=>"?").join(",")+")",
          auditedUserIds,
        );
      }
      if (student?.id) {
        await db.execute("DELETE FROM privacidade_expurgos WHERE usuario_id=?", [student.id]);
        await db.execute("DELETE FROM privacidade_solicitacoes WHERE escola_id=1 AND usuario_id=?", [student.id]);
        await db.execute("DELETE FROM reservas WHERE escola_id=1 AND usuario_id=?", [student.id]);
      }
      if (temporaryUserIds.length) {
        await db.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=1 AND usuario_id IN (" + temporaryUserIds.map(() => "?").join(",") + ")", temporaryUserIds);
        await db.execute("DELETE FROM escola_usuarios WHERE escola_id=1 AND usuario_id IN (" + temporaryUserIds.map(() => "?").join(",") + ")", temporaryUserIds);
        await db.execute("DELETE FROM usuarios WHERE id IN (" + temporaryUserIds.map(() => "?").join(",") + ")", temporaryUserIds);
      }
      if (turmaId) await db.execute("DELETE FROM academico_turma_professores WHERE escola_id=1 AND turma_id=?", [turmaId]);
      if (turmaId) await db.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=1 AND turma_id=?", [turmaId]);
      if (turmaId) await db.execute("DELETE FROM turmas WHERE escola_id=1 AND id=?", [turmaId]);
      if (turma2Id && escola2Id) await db.execute("DELETE FROM turmas WHERE escola_id=? AND id=?", [escola2Id,turma2Id]);
      if (escola2Id) {
        await db.execute("DELETE FROM escola_auditoria WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM escola_usuario_turmas WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM escola_usuarios WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM recursos_reserva WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM escola_configuracoes WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM escola_turnos WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM licencas_escola WHERE escola_id=?",[escola2Id]);
        await db.execute("DELETE FROM escolas WHERE id=?",[escola2Id]);
      }
      await db.execute(
        "DELETE FROM usuarios WHERE id IN (?,?,?)",
        [admin?.id || 0, teacher?.id || 0, student?.id || 0],
      );
      await db.end();
    } catch (error) {
      console.error("[WARN] Limpeza de fixtures:", error.message);
    }
  }
  for (const entry of children) entry.child.kill("SIGTERM");
  await Promise.all(children.map(({ child }) => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    const timeout = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 3000);
    child.once("exit", () => { clearTimeout(timeout); resolve(); });
  })));
}

(async () => {
  try {
    await seedFixture();
    startServices();
    await Promise.all(services.map(waitForHealth));
    process.stdout.write("[PASS] E2E: os dez serviços HTTP iniciaram\n");
    startWorkers();
    await Promise.all([
      waitForWorker("outbox-worker", "publicando eventos na fila"),
      waitForWorker("chamada-worker", "consumindo eventos da fila"),
      waitForWorker("cardapio-worker", "aguardando importações Excel"),
      waitForWorker("operations-worker", '"event":"ready"'),
    ]);
    process.stdout.write("[PASS] E2E: os quatro workers iniciaram e conectaram ao RabbitMQ\n");
    await testAuthAndUsers();
    await testSettings();
    await testMeals();
    await testCardapioWorker();
    await testReservations();
    await testAcademic();
    await testDed();
    await testOperations();
    await testNotificationsAndPrivacy();
    process.stdout.write("[PASS] E2E: todos os módulos cobertos pelo roteiro concluíram\n");
  } catch (error) {
    console.error("[FAIL] E2E GoSchool:", error);
    for (const entry of children) {
      if (entry.child.output) {
        console.error("[E2E SERVICE LOG]", entry.service.name, entry.child.output);
      }
    }
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
})();
