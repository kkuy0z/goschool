"use strict";
const express = require("express");
const app = express();

app.get("/health", (_req, res) => res.json({ status: "ok", service: "goschool-core" }));
app.use(require("../../notifications-service/src/server").app);
app.use(require("./server").app);
app.use(require("../../reservations-service/src/server").app);
app.use(require("../../settings-service/src/server").app);
app.use(require("../../privacy-service/src/server").app);

const PORT = Number(process.env.PORT || 4003);
app.listen(PORT, "0.0.0.0", () => console.log(`GoSchool Core API listening on :${PORT}`));
