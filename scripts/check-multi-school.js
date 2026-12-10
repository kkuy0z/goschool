"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const migration = read("database/mysql/migration-multi-escolas-v1.sql");
const bootstrap = read("scripts/test-db-bootstrap.js");
const preflight = read("scripts/check-multi-school-preflight.js");
const packageJson = JSON.parse(read("package.json"));
const qualityWorkflow = read(".github/workflows/quality.yml");
const e2e = read("scripts/test-e2e.js");
const migrationV2 = read("database/mysql/migration-multi-escolas-v2.sql");
const academic = read("services/academic-service/src/server.js");
const cardapioWorker = read("services/meals-service/src/workers/cardapio-worker.js");
const operationsWorker = read("services/operations-service/src/worker.js");
const academicWorker = read("services/academic-service/src/workers/chamada-consumer.js");
const academicOutbox = read("services/academic-service/src/infrastructure/messaging/outbox.js");
const mealsOutbox = read("services/meals-service/src/infrastructure/messaging/outbox.js");
const eventsOutbox = read("services/events-service/src/outbox.js");

const migrationV3 = read("database/mysql/migration-multi-escolas-v3.sql");
const migrationV4 = read("database/mysql/migration-multi-escolas-v4.sql");
const migrationV5 = read("database/mysql/migration-multi-escolas-v5.sql");
const migrationV6 = read("database/mysql/migration-multi-escolas-v6.sql");
const migrationV1 = read("database/mysql/migration-multi-escolas-v1.sql");
const users = read("services/users-service/src/server.js");
const auth = read("services/auth-service/src/server.js");
const gateway = read("services/gateway/src/server.js");
const privacy = read("services/privacy-service/src/server.js");
const reservations = read("services/reservations-service/src/server.js");
const notifications = read("services/notifications-service/src/server.js");
const operations = read("services/operations-service/src/server.js");

const meals = read("services/meals-service/src/server.js");
const mealsWorker = read("services/meals-service/src/workers/cardapio-worker.js");
const authService = read("services/auth-service/src/server.js");
const authFrontend = read("public/assets/js/auth.js");
const schoolSelector = read("public/assets/js/school-selector.js");
const schoolPickerPage = read("public/perfis/compartilhado/escolher-escola.html");
const sharedHome = read("public/perfis/compartilhado/inicio.html");
const schoolOverview = read("public/perfis/administrador/js/escola-overview.js");
const enrollmentPage = read("public/perfis/compartilhado/cadastro.html");
const enrollmentFrontend = read("public/assets/js/cadastro.js");
const serviceWorker = read("public/sw.js");

const requiredTables = [
  "escolas",
  "solicitacoes_escolas",
  "escola_usuarios",
  "administradores_plataforma",
  "escola_convites",
  "escola_configuracoes",
  "escola_turnos",
  "escola_espacos",
  "grade_horarios",
  "licencas_escola",
  "escola_auditoria",
];

for (const table of requiredTables) {
  assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"), "Tabela ausente: " + table);
}

assert.match(migration, /Escola Estadual Newton Amaral/);
assert.match(migration, /INSERT INTO escola_usuarios[\s\S]+FROM usuarios/);
assert.match(migration, /ALTER TABLE turmas[\s\S]+escola_id[\s\S]+fk_turmas_escola/);
assert.match(migration, /CREATE TABLE IF NOT EXISTS escola_usuario_turmas/);
assert.match(migration, /REFERENCES escola_usuarios\(escola_id, usuario_id\)/);
assert.match(migration, /REFERENCES turmas\(escola_id, id\)/);
assert.match(migration, /INSERT IGNORE INTO escola_usuario_turmas[\s\S]+FROM usuarios u[\s\S]+u\.turma_id IS NOT NULL/);
assert.match(migration, /ALTER TABLE academico_avaliacoes[\s\S]+fk_aa_escola/);
assert.match(migration, /ALTER TABLE reservas[\s\S]+fk_reservas_escola/);
assert.match(migration, /ALTER TABLE refeicoes[\s\S]+fk_refeicoes_escola/);
assert.match(migration, /ALTER TABLE estoque_itens[\s\S]+fk_estoque_escola/);
assert.match(migration, /ALTER TABLE outbox_eventos[\s\S]+fk_outbox_escola/);

assert.match(bootstrap, /migration-multi-escolas-v1\.sql/);
assert.match(bootstrap, /migration-multi-escolas-v2\.sql/);
assert.match(bootstrap, /migration-multi-escolas-v3\.sql/);
assert.match(bootstrap, /migration-multi-escolas-v4\.sql/);
assert.match(bootstrap, /migration-multi-escolas-v5\.sql/);
assert.match(migrationV5, /fk_aa_escola_aluno[\s\S]+REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(migrationV5, /fk_reservas_escola_recurso[\s\S]+REFERENCES recursos_reserva\(escola_id,id\)/);
assert.match(migrationV5, /fk_ri_escola_ingrediente[\s\S]+REFERENCES ingredientes\(escola_id,id\)/);
assert.match(migrationV5, /fk_em_escola_item[\s\S]+REFERENCES estoque_itens\(escola_id,id\)/);
assert.match(migrationV5, /fk_notificacoes_escola_usuario[\s\S]+REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(migrationV4, /FOREIGN KEY \(escola_id,turma_id\) REFERENCES turmas\(escola_id,id\)/);
assert.match(migrationV4, /FOREIGN KEY \(escola_id,professor_id\) REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(migrationV4, /FOREIGN KEY \(escola_id,espaco_id\) REFERENCES escola_espacos\(escola_id,id\)/);
assert.match(migrationV4, /FOREIGN KEY \(escola_id,criado_por\) REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(e2e, /GOSCHOOL_MULTI_TENANT_MODULES_READY: "true"/);
assert.match(e2e, /INSERT INTO escolas\(nome,slug,status,origem,aprovado_em\)/);
assert.match(e2e, /school2Classes/);
assert.match(e2e, /mesma identidade global é professora na escola 1 e administradora na escola 2/);
assert.match(e2e, /teacherSchool2Profile\.data\.usuario\.papel_escolar/);
assert.match(e2e, /escolaId:1,[\s\S]+importacaoId: importId/);
assert.match(e2e, /bloquear acesso à turma de outra escola/);
assert.match(e2e, /A grade deve rejeitar turma vinculada a outra escola/);
assert.match(e2e, /A grade deve rejeitar professor sem vínculo na escola ativa/);
assert.match(e2e, /Reservas devem rejeitar usuário sem vínculo na escola da reserva/);
assert.match(e2e, /Avaliações devem rejeitar aluno sem vínculo na escola ativa/);
assert.match(e2e, /Receitas devem rejeitar ingredientes pertencentes a outra escola/);
assert.match(e2e, /Movimentos de estoque devem rejeitar item pertencente a outra escola/);
assert.match(e2e, /bloquear refeição de outra escola/);
assert.match(e2e, /listar recursos da segunda escola/);
assert.match(e2e, /consultar estoque da segunda escola/);


assert.match(migrationV3, /academico_registros ADD COLUMN aluno_id/);
assert.match(migrationV3, /REFERENCES escola_usuarios\(escola_id,usuario_id\)/);
assert.match(migrationV3, /HAVING COUNT\(DISTINCT u\.id\)=1/);
assert.match(migrationV1, /information_schema\.COLUMNS[\s\S]+COLUMN_NAME=\x27turma_id\x27/);

assert.match(migrationV2, /information_schema\.columns[\s\S]+column_name = 'turma_id'/);
assert.match(migrationV2, /CREATE TABLE IF NOT EXISTS escola_usuario_turmas/);
assert.match(bootstrap, /endsWith\("_test"\)/);
assert.match(bootstrap, /127\.0\.0\.1.*localhost.*::1/);
assert.match(preflight, /START TRANSACTION READ ONLY/);
assert.match(preflight, /LEGACY_UNIQUE_INDEXES/);
assert.match(preflight, /REQUIRED_LEGACY_TABLES/);
assert.match(preflight, /desperdicio_configuracoes/);
assert.match(preflight, /uq_turma_nome_ano_turno/);
assert.match(preflight, /migratedColumnCount !== REQUIRED_SCHOOL_TABLES.length/);
assert.match(preflight, /Migração parcial detectada/);
assert.match(preflight, /A PK legada de usuario_restricoes/);
assert.match(preflight, /Não habilite o rollout/);
assert.match(preflight, /connection\.rollback\(\)/);
assert.match(preflight, /connection\.commit\(\)/);
assert.match(preflight, /information_schema\.KEY_COLUMN_USAGE/);
assert.match(preflight, /LEFT JOIN escolas e ON e\.id=t\.escola_id/);
assert.match(preflight, /escola_usuario_turmas eut LEFT JOIN escola_usuarios/);
assert.match(preflight, /fk_grade_escola_professor/);
assert.match(preflight, /invalidGradeRows/);
assert.match(preflight, /escola-estadual-newton-amaral/);
assert.match(preflight, /Nenhum dado foi alterado/);
assert.equal(packageJson.scripts["check:multi-school:preflight"], "node scripts/check-multi-school-preflight.js --read-only");
assert.match(qualityWorkflow, /Verify multi-school schema in read-only mode[\s\S]+npm run check:multi-school:preflight/);

for (const route of [
  "/api/escolas/minhas",
  "/api/escolas/ativa",
  "/api/escolas/solicitacoes",
  "/api/escolas/convites/aceitar",
  "/api/admin/escolas/convites",
  "/api/admin/escolas/grade",
  "/api/admin/plataforma/escolas/solicitacoes",
  "/api/admin/plataforma/escolas/dashboard",
  "/api/admin/plataforma/escolas/solicitacoes/:id/analisar",
  "/api/admin/plataforma/escolas/solicitacoes/:id/solicitar-correcao",
]) {
  assert.ok(users.includes(route), "Rota institucional ausente: " + route);
}

assert.match(migrationV6, /correcao_solicitada/);
assert.match(migrationV6, /solicitacoes_escolas_historico/);
assert.match(users, /INEP_SCHOOLS_API_URL/);
assert.match(users, /requirePlatformAdmin/);
assert.match(gateway, /pathname === "\/api\/admin\/plataforma"/);
assert.match(users, /recordSchoolRequestHistory/);
assert.match(users, /goschool_active_school/);
assert.match(users, /INSERT INTO turmas \(escola_id,/);
assert.match(users, /INSERT INTO recursos_reserva\(escola_id,/);
assert.match(users, /INSERT INTO escola_configuracoes\(escola_id,modulo,configuracao\)/);
assert.match(users, /JOIN turmas t ON t\.id=g\.turma_id AND t\.escola_id=g\.escola_id JOIN escola_usuarios eu ON eu\.escola_id=g\.escola_id/);

assert.match(users, /INSERT INTO escola_usuario_turmas\(escola_id,usuario_id,turma_id\)/);
assert.match(users, /O acesso do aluno depende do consentimento/);
assert.match(users, /convite de aluno só pode ser aceito/);
assert.match(users, /CONSENTIMENTO_GLOBAL_PROTEGIDO/);
assert.match(users, /SELECT escola_id FROM escola_usuarios WHERE usuario_id=\? AND escola_id<>\?/);
assert.match(e2e, /escola não pode substituir consentimento global de aluno compartilhado/);
assert.match(e2e, /studentConsentAfterRows/);
assert.match(users, /UPDATE escola_usuarios SET papel=\?,status=\?/);
assert.match(users, /IDENTIDADE_GLOBAL_PROTEGIDA/);

// A navegação deve respeitar o papel do vínculo escolar, inclusive servidor.
assert.match(authFrontend, /servidor:\s*"Servidor"/);
assert.match(authFrontend, /responsavel:\s*"Responsável"/);
assert.match(schoolSelector, /servidor:\s*"Servidor"/);
assert.match(schoolSelector, /servidor:\s*"\/escola\.html"/);
assert.match(auth, /servidor:"\/escola\.html"/);
assert.ok(auth.includes('responsavel:"/perfis/compartilhado/inicio.html"'));
assert.ok(sharedHome.includes('servidor: "/escola.html"'));
assert.ok(schoolOverview.includes('servidor: "Servidor"'));
assert.ok(enrollmentPage.includes('<option value="servidor">Servidor</option>'));
assert.ok(enrollmentFrontend.includes("const needsClass = isStudent || role.value === 'professor'"));
assert.ok(users.includes('!["aluno","professor","adm","servidor"].includes(tipo)'));
assert.match(users, /SELECT eu\.usuario_id,eu\.papel,u\.nome,u\.email FROM escola_usuarios eu JOIN usuarios u/);
assert.doesNotMatch(users, /UPDATE usuarios SET nome=\?,email=\? WHERE id=\?/,
  "A administração escolar não pode alterar a identidade global.");
assert.match(e2e, /escola não pode alterar identidade global compartilhada/);
assert.match(e2e, /teacherIdentityAfter\[0\]\.email/);
const schoolUsersPage = read("public/perfis/administrador/usuarios.html");
assert.match(schoolUsersPage, /edicaoUsuarioNome[^>]+readonly/);
assert.match(schoolUsersPage, /edicaoUsuarioEmail[\s\S]+readonly/);
assert.match(schoolUsersPage, /Nome e e-mail identificam a conta global/);
assert.match(migration, /papel ENUM\('admin_escolar','professor','aluno','responsavel','servidor'\)/);
assert.match(users, /!\["aluno","professor","adm","servidor"\]\.includes\(tipo\)/,
  "A gestão escolar deve aceitar servidor como papel de vínculo.");
assert.match(schoolUsersPage, /<option value="servidor">Servidor<\/option>/);
assert.match(schoolUsersPage, /function atualizarCampoTurmaPorPerfil\(\)/);
assert.match(schoolUsersPage, /tipo === "aluno" \|\| tipo === "professor"/);
assert.match(users, /UPDATE escola_usuarios SET status='encerrado'/);
assert.doesNotMatch(users, /usuarios\.turma_id|UPDATE usuarios SET turma_id/,
  "O serviço de usuários não pode depender de usuarios.turma_id.");

assert.match(users, /createHash\("sha256"\)/);
assert.match(users, /administradores_plataforma/);
assert.match(users, /GOSCHOOL_MULTI_TENANT_MODULES_READY/);
assert.match(auth, /goschool-school-context/);
assert.match(auth, /escola-estadual-newton-amaral/);
assert.match(auth, /GOSCHOOL_MULTI_TENANT_MODULES_READY/);
assert.doesNotMatch(auth, /SELECT id, nome, email, tipo, ativo, turma_id/i,
  "A sessão global não pode consultar usuarios.turma_id.");
assert.match(users, /SELECT turma_id FROM escola_usuario_turmas WHERE escola_id=\? AND usuario_id=\?/,
  "A turma do usuário deve ser resolvida dentro da escola ativa.");
assert.match(gateway, /pathname\.startsWith\("\/api\/escolas\/"\)/);
assert.match(gateway, /pathname\.startsWith\("\/api\/admin\/escolas\/"\)/);

assert.doesNotMatch(privacy, /usuarios\.turma_id/,
  "O serviço de privacidade não pode depender da coluna global usuarios.turma_id.");
assert.match(privacy, /escola_usuario_turmas eut[\s\S]+eut.escola_id=a.escola_id/);
assert.match(privacy, /FROM reservas WHERE escola_id=\? AND usuario_id=\?/);
assert.match(privacy, /FROM notificacoes WHERE escola_id=\? AND usuario_id=\?/);
assert.match(privacy, /FROM academico_avaliacoes WHERE escola_id=\? AND aluno_id=\?/);
assert.match(privacy, /FROM academico_frequencia WHERE escola_id=\? AND aluno_id=\?/);
assert.match(privacy, /FROM desempenho_academico WHERE escola_id=\? AND aluno_id=\?/);
assert.match(privacy, /WHERE a.escola_id=\? AND \(a.aluno_id=\? OR EXISTS/);
assert.match(privacy, /privacidade_expurgos\(escola_id,usuario_id/);
assert.match(privacy, /UPDATE escola_usuarios SET status='encerrado'/);
assert.match(privacy, /issuer:"goschool-school-context"/);
assert.match(privacy, /s\.escola_id=\?/);
assert.match(privacy, /INSERT INTO privacidade_solicitacoes \(escola_id,usuario_id/);
assert.match(privacy, /WHERE escola_id=\? AND usuario_id=\?/);
assert.match(privacy, /vínculos em outras escolas/);
assert.doesNotMatch(privacy, /usuarios\.turma_id/);


assert.match(reservations, /goschool_active_school/);
assert.match(reservations, /issuer: "goschool-school-context"/);
assert.match(reservations, /JOIN escola_usuarios eu ON eu.usuario_id=u.id/);
assert.match(reservations, /eu\.escola_id=\?/);
assert.match(reservations, /req\.school = \{ id: Number\(user\.escola_id\)/);
assert.match(reservations, /recursos_reserva WHERE escola_id=\?/);
assert.match(reservations, /WHERE r\.escola_id=\?/);
assert.match(reservations, /reservas WHERE escola_id=\?/);
assert.match(reservations, /INSERT INTO reservas \(escola_id,/);
assert.match(reservations, /UPDATE reservas SET status='CANCELADA'[\s\S]+AND escola_id=\?/);
assert.doesNotMatch(reservations, /FROM reservas WHERE recurso_id=\?/,
  "Conflitos de reserva precisam respeitar o escopo da escola.");

assert.match(notifications, /goschool_active_school/);
assert.match(notifications, /issuer: "goschool-school-context"/);
assert.match(notifications, /JOIN escola_usuarios eu ON eu.usuario_id=u.id/);
assert.match(notifications, /eu\.escola_id=\?/);
assert.match(notifications, /req\.school = \{ id: Number\(user\.escola_id\)/);
assert.match(notifications, /FROM notificacoes WHERE escola_id=\? AND usuario_id=\?/);
assert.match(notifications, /UPDATE notificacoes SET lida_em[\s\S]+escola_id=\? AND usuario_id=\?/);

assert.match(operations, /goschool_active_school/);
assert.match(operations, /issuer: "goschool-school-context"/);
assert.match(operations, /JOIN escola_usuarios eu ON eu.usuario_id=u.id/);
assert.match(operations, /req\.school = \{ id: Number\(user\.escola_id\)/);
assert.match(operations, /estoque_itens WHERE escola_id=\?/);
assert.match(operations, /estoque_movimentos m JOIN estoque_itens i ON i\.id=m\.item_id AND i\.escola_id=m\.escola_id WHERE m\.escola_id=\?/);
assert.match(operations, /desperdicio_registros WHERE escola_id=\?/);
assert.match(operations, /operacoes_importacoes\(escola_id,/);
assert.match(operations, /escolaId: Number\(escolaId\)/);
assert.match(operationsWorker, /SELECT id,escola_id,tipo,status,payload_json,criado_por FROM operacoes_importacoes/);
assert.match(operationsWorker, /message\.escolaId != null && Number\(message\.escolaId\) !== escolaId/);
assert.match(operationsWorker, /desperdicio_registros\(escola_id,/);
assert.match(operationsWorker, /estoque_itens WHERE escola_id=\?/);
assert.match(operationsWorker, /estoque_movimentos\(escola_id,/);

assert.match(meals, /goschool_active_school/);
assert.match(meals, /issuer: "goschool-school-context"/);
assert.match(meals, /JOIN escola_usuarios eu ON eu.usuario_id=u.id/);
assert.match(meals, /req\.school = \{ id: Number\(user\.escola_id\)/);
assert.match(meals, /FROM refeicoes f WHERE f\.escola_id=\?/);
assert.match(meals, /INSERT INTO refeicoes \(escola_id,/);
assert.match(meals, /UPDATE refeicoes SET[\s\S]+AND escola_id=\?/);
assert.match(meals, /DELETE FROM refeicoes WHERE id=\? AND escola_id=\?/);

assert.match(meals, /ingrediente_restricoes\(escola_id,ingrediente_id,restricao_id\)/);
assert.match(meals, /refeicao_ingredientes\(escola_id,refeicao_id,ingrediente_id\)/);
assert.match(meals, /usuario_restricoes \(escola_id,usuario_id, restricao_id\)/);
assert.match(meals, /JOIN escola_usuarios eu ON eu\.usuario_id=u\.id AND eu\.escola_id=\?/);
assert.match(meals, /WHERE ur\.escola_id=\? AND ur\.usuario_id/);
assert.doesNotMatch(meals, /FROM refeicoes f WHERE f\.id=\? LIMIT 1/);
assert.doesNotMatch(meals, /FROM ingredientes WHERE id=\? FOR UPDATE/);

assert.match(meals, /cardapio_importacoes\(escola_id,/);
assert.match(mealsWorker, /SELECT escola_id,status,criado_por FROM cardapio_importacoes/);
assert.match(mealsWorker, /INSERT INTO refeicoes\(escola_id,/);
assert.match(mealsWorker, /WHERE id=\? AND escola_id=\?/);

assert.match(authFrontend, /ensureActiveSchool/);
assert.match(authFrontend, /escolher-escola\.html/);
assert.match(authFrontend, /includes\("\/escolher-escola"\)/);
assert.match(schoolSelector, /\/api\/escolas\/minhas/);
assert.match(schoolSelector, /\/api\/escolas\/ativa/);
assert.match(schoolSelector, /disponivel_operacional/);
assert.match(schoolPickerPage, /school-selector\.js/);
assert.match(serviceWorker, /escolher-escola\.html/);
assert.match(serviceWorker, /school-selector\.js/);


assert.match(authService, /FROM escola_usuarios eu/);
assert.match(authService, /eu\.usuario_id=\? AND eu\.status='ativo' AND e\.status='ativa'/);
assert.match(authService, /admin_escolar: "adm"/);
assert.match(authService, /SELECT DISTINCT e\.id,e\.slug,eu\.papel/);
assert.match(authService, /escolher-escola\.html/);
assert.match(authService, /schoolRole === "aluno"/);

assert.match(authFrontend, /if \(!\(await ensureActiveSchool\(\)\)\) return false/);
assert.match(schoolSelector, /admin_escolar: "\/perfis\/administrador\/adm\.html"/);
assert.match(schoolSelector, /professor: "\/perfis\/professor\/professor\.html"/);
assert.match(schoolSelector, /aluno: "\/perfis\/aluno\/aluno\.html"/);
assert.match(academic, /issuer:"goschool-school-context"/);
assert.match(academic, /escola_configuracoes WHERE escola_id=\?/);
assert.match(academic, /academico_avaliacoes\(escola_id,aluno_id/);
assert.match(academic, /academico_frequencia\(escola_id,aluno_id/);
assert.match(academic, /academico_recuperacoes\(escola_id,aluno_id/);
assert.match(academic, /academico_avisos\(escola_id,professor_id/);
assert.match(academic, /academico_notificacoes\(escola_id,aluno_id/);
assert.match(academic, /academico_registros\(escola_id,aluno_id/);
assert.match(academic, /WHERE escola_id=\? AND aluno_id=\?/);
assert.doesNotMatch(academic, /u\.tipo='aluno'|u\.tipo='professor'/,
  "O papel acadêmico deve vir do vínculo escolar, não do perfil global.");
assert.doesNotMatch(meals, /u\.tipo='aluno'/,
  "O papel de aluno no cardápio deve vir do vínculo escolar.");
assert.doesNotMatch(academic, /u\.turma_id|usuarios\.turma_id/,
  "O serviço acadêmico não pode depender da turma global do usuário.");

assert.match(cardapioWorker, /criado_por/);
assert.match(cardapioWorker, /papel='admin_escolar'/);
assert.match(operationsWorker, /criado_por/);
assert.match(operationsWorker, /papel='admin_escolar'/);
assert.match(academicWorker, /const escolaId = Number\(dados\.escolaId\)/);
assert.match(academicWorker, /eu\.escola_id=\?/);
assert.match(academicWorker, /academico_notificacoes[\s\S]+escola_id,aluno_id/);
assert.match(academicOutbox, /INSERT INTO outbox_eventos \(escola_id,chave_evento,tipo_evento,payload\)/);
assert.match(eventsOutbox, /INSERT INTO outbox_eventos \(escola_id,chave_evento,tipo_evento,payload\)/);
const eventsWorker = read("services/events-service/src/outbox-worker.js");
assert.match(eventsWorker, /SELECT id,escola_id,chave_evento/);
assert.match(eventsWorker, /payload\.escolaId.*escolaId/);
assert.match(eventsWorker, /data: \{ \.\.\.payload, escolaId \}/);

assert.match(mealsOutbox, /INSERT INTO outbox_eventos \(escola_id,chave_evento,tipo_evento,payload\)/);









const dedMigration = read("database/mysql/migration-ded-extension-pairing.sql");
const dedManifest = JSON.parse(read("extension/ded-goschool/manifest.json"));
const dedContent = read("extension/ded-goschool/content.js");
const dedWorker = read("extension/ded-goschool/service-worker.js");
const dedPopup = read("extension/ded-goschool/popup.js");
assert.ok(bootstrap.includes("migration-ded-extension-pairing.sql"));
for (const table of ["ded_extension_pairings", "ded_extension_tokens", "ded_extension_captures"]) {
  assert.ok(dedMigration.includes("CREATE TABLE IF NOT EXISTS " + table), "Tabela DED ausente: " + table);
}
assert.ok(dedMigration.includes("token_hash CHAR(64)"));
assert.ok(dedMigration.includes("consumido_em DATETIME NULL"));
assert.ok(dedMigration.includes("revogado_em DATETIME NULL"));
for (const route of [
  'app.post("/api/ded/extensao/parear"',
  'app.post("/api/ded/extensao/trocar"',
  'app.post("/api/ded/extensao/capturas"',
  'app.get("/api/ded/extensao/capturas"',
  'app.delete("/api/ded/extensao/capturas/:id"',
  'app.post("/api/ded/extensao/revogar"',
]) assert.ok(academic.includes(route), "Rota DED ausente: " + route);
const csrfBearerGuard = academic.split("\n").find((line) => line.includes("const extensionBearer"));
assert.ok(csrfBearerGuard && csrfBearerGuard.includes("/^Bearer\\s+\\S+$/i"),
  "A exceção CSRF da extensão deve reconhecer um cabeçalho Bearer válido.");
assert.ok(academic.includes("match(/^Bearer\\s+([A-Za-z0-9_-]{40,60})$/i)"));
assert.ok(academic.includes("SELECT id,dados FROM ded_extension_captures") && academic.includes("FOR UPDATE"));
assert.ok(academic.includes("UPDATE ded_extension_captures SET status='importada'") && academic.includes("await conn.commit()"));
assert.ok(academic.includes("fingerprint=SHA2"));
assert.ok(dedManifest.manifest_version === 3 && dedManifest.background?.service_worker === "service-worker.js");
assert.ok(dedManifest.content_scripts?.some((item) => item.matches?.includes("https://dedmais.educacao.mg.gov.br/*")));
assert.ok(dedContent.includes("window.confirm") && dedContent.includes("GOSCHOOL_DED_CAPTURE"));
assert.ok(dedWorker.includes('"Authorization":"Bearer "+saved.token') && dedWorker.includes("allowedDedPage"));
assert.ok(dedPopup.includes("/api/ded/extensao/trocar"));

process.stdout.write("[PASS] Verificações estáticas da fundação multi-escolas concluídas.\\n");
