"use strict";
const express = require("express");
const app = express();

app.get("/health", (_req, res) => res.json({ status: "ok", service: "goschool-operations" }));
app.use(require("../../meals-service/src/server").app);
app.use(require("./server").app);

const PORT = Number(process.env.PORT || 4008);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Operations API listening on :${PORT}`));
