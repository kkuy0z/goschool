"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");

const scripts = [
  path.resolve(__dirname, "group-server.js"),
  path.resolve(__dirname, "../../meals-service/src/workers/cardapio-worker.js"),
  path.resolve(__dirname, "worker.js"),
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

for (const script of scripts) {
  const child = spawn(process.execPath, [script], { stdio: "inherit", env: process.env });
  children.push(child);
  child.on("error", (error) => {
    console.error("[operations-start] falha ao iniciar processo:", error.message);
    stopAll();
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`[operations-start] processo encerrou (code=${code}, signal=${signal}).`);
      stopAll();
      process.exitCode = code || 1;
    }
  });
}

process.on("SIGTERM", () => stopAll("SIGTERM"));
process.on("SIGINT", () => stopAll("SIGINT"));
