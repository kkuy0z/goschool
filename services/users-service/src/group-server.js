"use strict";
const express = require("express");
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const domains = [
  require("../../notifications-service/src/server"),
  require("./server"),
  require("../../reservations-service/src/server"),
  require("../../settings-service/src/server"),
  require("../../privacy-service/src/server"),
];

app.get("/health", async (_req, res) => {
  try {
    await Promise.all(domains.map(({ pool }) => pool.query("SELECT 1")));
    return res.json({ status: "ok", service: "goschool-core", database: "ok" });
  } catch {
    return res.status(503).json({ status: "degraded", service: "goschool-core", database: "unavailable" });
  }
});
for (const domain of domains) app.use(domain.app);

const PORT = Number(process.env.PORT || 4003);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Core API listening on :${PORT}`));
