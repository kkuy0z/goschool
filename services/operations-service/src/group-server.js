"use strict";
const express = require("express");
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const domains = [
  require("../../meals-service/src/server"),
  require("./server"),
];
app.get("/health", async (_req, res) => {
  try {
    await Promise.all(domains.map(({ pool }) => pool.query("SELECT 1")));
    return res.json({ status: "ok", service: "goschool-operations", database: "ok" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "goschool-operations", database: "unavailable" });
  }
});
for (const domain of domains) app.use(domain.app);

const PORT = Number(process.env.PORT || 4008);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Operations API listening on :${PORT}`));
