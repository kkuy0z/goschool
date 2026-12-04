"use strict";
const express = require("express");
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const academic = require("./server");
app.get("/health", async (_req, res) => {
  try {
    await academic.pool.query("SELECT 1");
    return res.json({ status: "ok", service: "goschool-academic", database: "ok" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "goschool-academic", database: "unavailable" });
  }
});
app.use(academic.app);

const PORT = Number(process.env.PORT || 4007);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Academic API listening on :${PORT}`));
