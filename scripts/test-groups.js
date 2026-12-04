"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const host = "127.0.0.1";
const ports = { gateway: 4100, auth: 4101, core: 4103, academic: 4107, operations: 4108 };
const targets = {
  AUTH_SERVICE_URL: `http://${host}:${ports.auth}`,
  USERS_SERVICE_URL: `http://${host}:${ports.core}`,
  NOTIFICATIONS_SERVICE_URL: `http://${host}:${ports.core}`,
  RESERVATIONS_SERVICE_URL: `http://${host}:${ports.core}`,
  SETTINGS_SERVICE_URL: `http://${host}:${ports.core}`,
  PRIVACY_SERVICE_URL: `http://${host}:${ports.core}`,
  ACADEMIC_SERVICE_URL: `http://${host}:${ports.academic}`,
  MEALS_SERVICE_URL: `http://${host}:${ports.operations}`,
  OPERATIONS_SERVICE_URL: `http://${host}:${ports.operations}`,
};

const definitions = [
  ["gateway", "services/gateway/src/server.js", ports.gateway, { GATEWAY_PORT: String(ports.gateway), ...targets }],
  ["auth", "services/auth-service/src/server.js", ports.auth, { AUTH_PORT: String(ports.auth) }],
  ["core", "services/users-service/src/group-server.js", ports.core, {}],
  ["academic", "services/academic-service/src/group-server.js", ports.academic, {}],
  ["operations", "services/operations-service/src/group-server.js", ports.operations, {}],
];

const children = [];
function start(name, file, port, extraEnv) {
  const child = spawn(process.execPath, [path.join(root, file)], {
    cwd: root,
    env: { ...process.env, PORT: "", ...extraEnv, ...(name === "gateway" || name === "auth" ? {} : { PORT: String(port) }) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.output = "";
  child.stdout.on("data", (chunk) => { child.output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { child.output += chunk.toString(); });
  children.push(child);
  child.on("error", (error) => { child.output += error.message; });
  return child;
}

async function waitForHealth(name, port, child) {
  let lastError;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${name} encerrou antes de ficar saudável.\n${child.output}`);
    }
    try {
      const response = await fetch(`http://${host}:${port}/health`);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`${name} não ficou saudável: ${lastError?.message || "timeout"}\n${child.output}`);
}

async function main() {
  try {
    for (const [name, file, port, env] of definitions) {
      const child = start(name, file, port, env);
      await waitForHealth(name, port, child);
      console.log(`[PASS] ${name}: health check na porta ${port}`);
    }

    const routes = [
      "/api/me",
      "/api/notificacoes",
      "/api/admin/turmas",
      "/api/reservas",
      "/api/configuracoes",
      "/api/privacidade/dados",
      "/api/academico/meus-dados",
      "/api/admin/academico/professores",
      "/api/admin/estoque",
      "/api/cardapio/categorias",
      "/api/admin/privacidade/solicitacoes",
    ];
    for (const route of routes) {
      const response = await fetch(`http://${host}:${ports.gateway}${route}`);
      assert.equal(response.status, 401, `Rota ${route} deveria exigir autenticação, recebeu ${response.status}`);
      console.log(`[PASS] Gateway encaminha ${route}`);
    }
  } finally {
    for (const child of children) {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    }
  }
}

main().catch((error) => {
  console.error("[test-groups] falha:", error.message);
  process.exitCode = 1;
});
