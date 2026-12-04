"use strict";
const express = require("express");
const app = express();

app.get("/health", (_req, res) => res.json({ status: "ok", service: "goschool-academic" }));
app.use(require("./server").app);

const PORT = Number(process.env.PORT || 4007);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Academic API listening on :${PORT}`));
