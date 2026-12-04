"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const entries = [
  ["gateway", "services/gateway/src/server.js"],
  ["auth", "services/auth-service/src/server.js"],
  ["core-api", "services/users-service/src/group-server.js"],
  ["academic-api", "services/academic-service/src/group-server.js"],
  ["academic-chamada-worker", "services/academic-service/src/workers/chamada-worker.js"],
  ["academic-outbox-worker", "services/events-service/src/worker.js"],
  ["operations-api", "services/operations-service/src/group-server.js"],
  ["cardapio-worker", "services/meals-service/src/workers/cardapio-worker.js"],
  ["operations-worker", "services/operations-service/src/worker.js"],
];

const children = [];
let stopping = false;

function stopAll(signal = "SIGTERM") {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill(signal);
  }
}

for (const [name, relativePath] of entries) {
  const child = spawn(process.execPath, [path.join(root, relativePath)], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(`[start-all] ${name}: ${error.message}`);
    stopAll();
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`[start-all] ${name} encerrou (code=${code}, signal=${signal}).`);
      stopAll();
      process.exitCode = code || 1;
    }
  });
}

process.on("SIGTERM", () => stopAll("SIGTERM"));
process.on("SIGINT", () => stopAll("SIGINT"));
