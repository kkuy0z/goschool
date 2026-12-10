"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
require("dotenv").config({ path: path.join(ROOT, ".env") });

const mysql = require("mysql2/promise");
const jwt = require("jsonwebtoken");

const SECRET = process.env.JWT_SECRET || "goschool-ci-only-secret-change-me";
const HOST = "127.0.0.1";
const DATABASE = process.env.MYSQL_DATABASE || "goschool_test";

if (!/_test$/i.test(DATABASE)) {
  throw new Error(
    `Teste de autorização bloqueado: MYSQL_DATABASE="${DATABASE}" não termina com "_test". Use um banco exclusivo de testes; nunca execute este teste no banco principal.`,
  );
}

const services = [
  { name: "gateway", directory: "gateway", port: 3000, env: "GATEWAY_PORT" },
  { name: "auth-service", directory: "auth-service", port: 4001, env: "AUTH_PORT" },
  { name: "notifications-service", directory: "notifications-service", port: 4002, env: "NOTIFICATIONS_PORT" },
  { name: "users-service", directory: "users-service", port: 4003, env: "USERS_PORT" },
  { name: "reservations-service", directory: "reservations-service", port: 4004, env: "RESERVATIONS_PORT" },
  { name: "settings-service", directory: "settings-service", port: 4005, env: "SETTINGS_PORT" },
  { name: "meals-service", directory: "meals-service", port: 4006, env: "MEALS_PORT" },
  { name: "academic-service", directory: "academic-service", port: 4007, env: "ACADEMIC_PORT" },
  { name: "operations-service", directory: "operations-service", port: 4008, env: "OPERATIONS_PORT" },
  { name: "privacy-service", directory: "privacy-service", port: 4009, env: "PRIVACY_PORT" },
];

const sessionRoutes = [
  { service: "auth-service", port: 4001, path: "/api/me" },
  { service: "notifications-service", port: 4002, path: "/api/notificacoes" },
  { service: "settings-service", port: 4005, path: "/api/configuracoes" },
  { service: "meals-service", port: 4006, path: "/api/cardapio/categorias" },
  { service: "academic-service", port: 4007, path: "/api/academico/meus-dados" },
  { service: "academic-service", port: 4007, path: "/api/professor/dashboard" },
  { service: "privacy-service", port: 4009, path: "/api/privacidade/dados" },
];

const protectedRoutes = [
  { service: "users-service", port: 4003, path: "/api/admin/turmas" },
  { service: "users-service", port: 4003, path: "/api/admin/plataforma/escolas/dashboard" },
  { service: "reservations-service", port: 4004, path: "/api/reservas" },
  { service: "academic-service", port: 4007, path: "/api/admin/academico/professores" },
  { service: "operations-service", port: 4008, path: "/api/admin/estoque" },
  { service: "privacy-service", port: 4009, path: "/api/admin/privacidade/solicitacoes" },
];

const children = [];
let db;

function tokenFor(userId) {
  return jwt.sign({}, SECRET, {
    issuer: "goschool-auth",
    subject: String(userId),
    expiresIn: "5m",
  });
}

function schoolTokenFor(userId) {
  return jwt.sign({ escolaId: 1 }, SECRET, {
    issuer: "goschool-school-context",
    subject: String(userId),
    expiresIn: "5m",
  });
}

function serviceEnvironment(service) {
  const port = service.port;
  const env = {
    ...process.env,
    PORT: "",
    [service.env]: String(port),
    JWT_SECRET: SECRET,
    MYSQL_HOST: process.env.MYSQL_HOST || HOST,
    MYSQL_PORT: process.env.MYSQL_PORT || "3306",
    MYSQL_USER: process.env.MYSQL_USER || "root",
    MYSQL_PASSWORD: process.env.MYSQL_PASSWORD || "root",
    MYSQL_DATABASE: DATABASE,
    RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672",
    NODE_ENV: "test",
  };

  // Libera os módulos multiescola somente nos processos isolados deste teste (_test).
  // A variável é herdada pelo Gateway e pelos microsserviços iniciados abaixo.
  env.GOSCHOOL_MULTI_TENANT_MODULES_READY = "true";

  if (service.name === "gateway") {
    for (const item of services.filter((entry) => entry.name !== "gateway")) {
      const key = item.name
        .replace("-service", "")
        .replace(/^auth$/, "AUTH")
        .replace(/^notifications$/, "NOTIFICATIONS")
        .replace(/^users$/, "USERS")
        .replace(/^reservations$/, "RESERVATIONS")
        .replace(/^settings$/, "SETTINGS")
        .replace(/^meals$/, "MEALS")
        .replace(/^academic$/, "ACADEMIC")
        .replace(/^operations$/, "OPERATIONS")
        .replace(/^privacy$/, "PRIVACY")
        .toUpperCase();
      env[`${key}_SERVICE_URL`] = `http://${HOST}:${item.port}`;
    }
  }
  return env;
}

function startServices() {
  for (const service of services) {
    const entry = path.join(ROOT, "services", service.directory, "src", "server.js");
    const child = spawn(process.execPath, [entry], {
      cwd: ROOT,
      env: serviceEnvironment(service),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.output = "";
    child.stdout.on("data", (chunk) => {
      child.output += chunk.toString();
      child.output = child.output.slice(-4000);
    });
    child.stderr.on("data", (chunk) => {
      child.output += chunk.toString();
      child.output = child.output.slice(-4000);
    });
    children.push({ service, child });
  }
}

async function waitForHealth(service) {
  const url = `http://${HOST}:${service.port}/health`;
  let lastError;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const child = children.find((entry) => entry.service.name === service.name)?.child;
  throw new Error(
    `Serviço ${service.name} não ficou saudável: ${lastError?.message || "sem resposta"}\n${child?.output || ""}`,
  );
}

async function seedUsers() {
  db = await mysql.createConnection({
    host: process.env.MYSQL_HOST || HOST,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "root",
    database: DATABASE,
    connectTimeout: 10000,
  });
  await db.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      nome VARCHAR(120) NOT NULL,
      email VARCHAR(254) NOT NULL,
      tipo ENUM('aluno','professor','adm') NOT NULL,
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_usuarios_email (email)
    )
  `);
  const users = {};
  for (const [role, email] of [
    ["aluno", "ci-aluno@goschool.test"],
    ["professor", "ci-professor@goschool.test"],
    ["adm", "ci-adm@goschool.test"],
  ]) {
    await db.execute(
      "INSERT INTO usuarios (nome,email,tipo,ativo,consentimento_responsavel,consentimento_hash,responsavel_nome,responsavel_vinculo,consentimento_em) VALUES (?,?,?,1,1,SHA2(?,256),'Responsável CI','Responsável legal',NOW()) ON DUPLICATE KEY UPDATE tipo=VALUES(tipo),ativo=1,consentimento_responsavel=1,consentimento_hash=VALUES(consentimento_hash),responsavel_nome=VALUES(responsavel_nome),responsavel_vinculo=VALUES(responsavel_vinculo),consentimento_em=VALUES(consentimento_em)",
      [`Teste ${role}`, email, role, email + ":consent-ci"],
    );
    const [rows] = await db.execute("SELECT id FROM usuarios WHERE email=?", [email]);
    users[role] = Number(rows[0].id);
    const papel = role === "adm" ? "admin_escolar" : role;
    await db.execute(
      "INSERT INTO escola_usuarios(escola_id,usuario_id,papel,status,origem,validado_em,aprovado_em) VALUES(1,?,?,'ativo','aprovacao_manual',NOW(),NOW()) ON DUPLICATE KEY UPDATE papel=VALUES(papel),status='ativo'",
      [users[role],papel],
    );
  }

  // A autorização escolar exige uma licença válida mesmo em um banco recém-criado.
  // Esta seed atua somente no banco *_test e não altera dados de produção.
  await db.execute(
    `INSERT INTO licencas_escola
      (escola_id, plano, status, inicio_em, fim_em, limite_usuarios, recursos)
     SELECT 1, 'avaliacao', 'avaliacao', CURDATE(), NULL, 100, JSON_OBJECT()
     WHERE NOT EXISTS (
       SELECT 1
       FROM licencas_escola
       WHERE escola_id = 1
         AND status IN ('avaliacao', 'ativa')
         AND (fim_em IS NULL OR fim_em >= CURDATE())
     )`,
  );

  return users;
}

async function request(url, token) {
  const headers = {};
  if (token) {
    const claims = jwt.decode(token);
    headers.Cookie = `goschool_session=${token}; goschool_active_school=${schoolTokenFor(claims.sub)}`;
  }
  return fetch(url, { headers, signal: AbortSignal.timeout(5000) });
}

async function testSessionBoundaries() {
  for (const route of sessionRoutes) {
    const direct = `http://${HOST}:${route.port}${route.path}`;
    const anonymous = await request(direct);
    assert.equal(anonymous.status, 401, `${route.service} deve exigir sessão em ${route.path}`);

    const throughGateway = `http://${HOST}:3000${route.path}`;
    const gatewayAnonymous = await request(throughGateway);
    assert.equal(gatewayAnonymous.status, 401, `Gateway deve exigir sessão em ${route.path}`);
    process.stdout.write(`[PASS] ${route.service}: sessão obrigatória em ${route.path}\n`);
  }
}

async function testAuthorization(users) {
  const studentToken = tokenFor(users.aluno);
  const teacherToken = tokenFor(users.professor);

  const dedPath = "/api/ded/importacoes/999999/excel";
  const dedDirect = `http://${HOST}:4007${dedPath}`;
  const dedGateway = `http://${HOST}:3000${dedPath}`;
  for (const base of [dedDirect, dedGateway]) {
    const teacherResponse = await request(base, teacherToken);
    assert.equal(
      teacherResponse.status,
      404,
      "Professor deve passar pela autorização do DED antes da consulta do arquivo inexistente",
    );
    const adminResponse = await request(base, tokenFor(users.adm));
    assert.equal(
      adminResponse.status,
      403,
      "Administrador não deve acessar importações do DED",
    );
  }
  process.stdout.write("[PASS] DED: acesso exclusivo de professor no serviço e Gateway\\n");

  for (const route of protectedRoutes) {
    const direct = `http://${HOST}:${route.port}${route.path}`;
    const anonymous = await request(direct);
    assert.equal(anonymous.status, 401, `${route.service} deve negar sessão ausente`);

    const student = await request(direct, studentToken);
    assert.equal(student.status, 403, `${route.service} deve negar aluno em rota administrativa`);

    if (route.service !== "reservations-service") {
      const teacher = await request(direct, teacherToken);
      assert.equal(teacher.status, 403, `${route.service} deve negar professor em rota exclusiva da Coordenação`);
    }

    const throughGateway = `http://${HOST}:3000${route.path}`;
    const gatewayAnonymous = await request(throughGateway);
    assert.equal(gatewayAnonymous.status, 401, `Gateway deve preservar 401 em ${route.path}`);
    const gatewayStudent = await request(throughGateway, studentToken);
    assert.equal(gatewayStudent.status, 403, `Gateway deve preservar 403 em ${route.path}`);

    process.stdout.write(`[PASS] ${route.service}: acesso direto e Gateway protegidos\n`);
  }
}

(async () => {
  try {
    const users = await seedUsers();
    startServices();
    await Promise.all(services.map(waitForHealth));
    process.stdout.write("[PASS] Saúde dos 10 serviços HTTP\n");
    await testSessionBoundaries();
    await testAuthorization(users);
    process.stdout.write("[PASS] Autorização entre serviços concluída\n");
  } finally {
    if (db) await db.end().catch(() => {});
    for (const entry of children) entry.child.kill("SIGTERM");
    await Promise.all(
      children.map(
        ({ child }) =>
          new Promise((resolve) => {
            if (child.exitCode !== null) return resolve();
            const timeout = setTimeout(() => {
              child.kill("SIGKILL");
              resolve();
            }, 3000);
            child.once("exit", () => {
              clearTimeout(timeout);
              resolve();
            });
          }),
      ),
    );
  }
})().catch((error) => {
  console.error("[FAIL] Teste de autorização dos microsserviços:", error);
  process.exitCode = 1;
});
